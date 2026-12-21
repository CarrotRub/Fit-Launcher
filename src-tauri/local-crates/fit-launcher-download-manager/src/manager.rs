use crate::aria2::Aria2WsClient;
use crate::debouncer::SaveDebouncer;
use crate::error::DownloadManagerError;
use crate::persistence::{load_jobs, save_jobs_atomic};
use crate::types::*;
use anyhow::{Context, Result};
use aria2_ws::response::Status;
use chrono::Utc;
use fit_launcher_ddl::DirectLink;
use fit_launcher_scraping::structs::Game;
use fit_launcher_torrent::model::FileInfo;
use fit_launcher_torrent::{FitLauncherConfigAria2, LibrqbitSession};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::RwLock as StdRwLock;
use std::time::{Duration, Instant};
use tauri::{Emitter, State};
use tokio::sync::{Mutex, RwLock};
use tracing::{debug, error, info};
use uuid::Uuid;

/// Debounce time for saving to disk
const SAVE_DEBOUNCE_MS: u64 = 400;

/// Minimum time between emissions for the same job (in milliseconds)
const EMIT_THROTTLE_MS: u64 = 250;

/// Download Manager
///
/// Note: Index were wrote to keep things fast for lookups and reconciling
///
/// If any contributor intends on adding something, please, make sure that you add an Index if needed.
pub struct DownloadManager {
    pub aria: Arc<tokio::sync::Mutex<Aria2WsClient>>,

    /// Lock order: read job data under jobs lock then immediatly release lock before RPC
    jobs: Arc<RwLock<HashMap<JobId, Job>>>,
    save: Arc<SaveDebouncer>,
    // Serialize queue mutations with aria2 recovery and idle shutdown.
    lifecycle: Mutex<()>,

    /// gid -> JobId index
    gid_index: RwLock<HashMap<Gid, JobId>>,
    /// infohash -> JobId index
    infohash_index: RwLock<HashMap<String, JobId>>,
    /// Track last emission time per job to throttle events
    last_emit: RwLock<HashMap<JobId, Instant>>,
    persist_path: PathBuf,
    tauri_handle: tauri::AppHandle,
    pub aria_cfg: FitLauncherConfigAria2,
    /// Librqbit session owned here to regenerate metadata when needed
    torrent_session: Arc<LibrqbitSession>,
    aria_status: StdRwLock<Aria2StatusEvent>,
}

//todo: make it DRY

impl DownloadManager {
    pub fn new(
        aria: Arc<tokio::sync::Mutex<Aria2WsClient>>,
        handle: tauri::AppHandle,
        aria_cfg: FitLauncherConfigAria2,
        librqbit_state: State<'_, LibrqbitSession>,
    ) -> Arc<Self> {
        let persist_path = directories::BaseDirs::new()
            .expect("Could not determine base directories")
            .config_dir()
            .join("com.fitlauncher.carrotrub")
            .join("manager.json");

        let jobs = Arc::new(RwLock::new(HashMap::new()));

        let save = SaveDebouncer::new(
            jobs.clone(),
            persist_path.clone(),
            Duration::from_millis(SAVE_DEBOUNCE_MS),
        );
        let librqbit_sess = Arc::new(librqbit_state.clone().inner().to_owned());
        Arc::new(Self {
            aria,
            jobs,
            save,
            lifecycle: Mutex::new(()),
            gid_index: RwLock::new(HashMap::new()),
            infohash_index: RwLock::new(HashMap::new()),
            last_emit: RwLock::new(HashMap::new()),
            persist_path,
            tauri_handle: handle,
            aria_cfg,
            torrent_session: librqbit_sess,
            aria_status: StdRwLock::new(Aria2StatusEvent {
                state: Aria2ConnState::Reconnecting,
                message: None,
            }),
        })
    }

    pub async fn request_save_debounced(&self) {
        self.save.request_save().await;
    }

    pub async fn is_empty(&self) -> bool {
        self.jobs.read().await.is_empty()
    }

    pub async fn shutdown_if_empty(&self) {
        let _lifecycle = self.lifecycle.lock().await;
        self.shutdown_if_empty_locked().await;
    }

    async fn shutdown_if_empty_locked(&self) {
        if self.is_empty().await {
            self.aria.lock().await.shutdown_if_owned().await;
            self.emit_aria2_status(Aria2ConnState::Idle, None);
        }
    }

    pub fn emit_aria2_status(&self, state: Aria2ConnState, message: Option<String>) {
        let status = Aria2StatusEvent { state, message };
        match self.aria_status.write() {
            Ok(mut current) => *current = status.clone(),
            Err(e) => *e.into_inner() = status.clone(),
        }
        let _ = self.tauri_handle.emit("download::aria2_status", status);
    }

    pub fn aria2_status(&self) -> Aria2StatusEvent {
        self.aria_status
            .read()
            .map(|s| s.clone())
            .unwrap_or_else(|e| e.into_inner().clone())
    }

    pub fn emit_manager_error(&self, kind: &str, message: String, job_id: Option<String>) {
        let _ = self.tauri_handle.emit(
            "download::manager_error",
            ManagerErrorEvent {
                kind: kind.to_string(),
                message,
                job_id,
            },
        );
    }

    /// Emit job_updated event only if enough time has passed since last emission
    /// Always emits for state changes (Active/Paused/Complete), throttles progress updates
    async fn emit_job_updated_throttled(&self, job: &Job, force: bool) {
        let job_id = job.id.clone();
        let should_emit = if force {
            true
        } else {
            let mut last_emit = self.last_emit.write().await;
            let now = Instant::now();
            let should = last_emit
                .get(&job_id)
                .map(|last| now.duration_since(*last).as_millis() >= EMIT_THROTTLE_MS as u128)
                .unwrap_or(true);

            if should {
                last_emit.insert(job_id.clone(), now);
            }
            should
        };

        if should_emit {
            let _ = self.tauri_handle.emit("download::job_updated", job.clone());
        }
    }

    /// Load persisted jobs and rebuild indicess. (guys lock order: jobs -> gid_index -> infohash_index)
    pub async fn load_from_disk(self: &Arc<Self>) -> Result<()> {
        let _lifecycle = self.lifecycle.lock().await;
        let map = load_jobs(&self.persist_path).await.context("load jobs")?;

        let restored_jobs: Vec<Job> = {
            let mut jobs_lock = self.jobs.write().await;
            let mut idx_lock = self.gid_index.write().await;
            let mut idx_hash = self.infohash_index.write().await;

            jobs_lock.clear();
            idx_lock.clear();
            idx_hash.clear();

            for (id, mut job) in map.into_iter() {
                if job.state != DownloadState::Complete {
                    job.state = DownloadState::Paused;
                    if let Some(status) = job.status.as_mut() {
                        status.state = DownloadState::Paused;
                    }
                }

                for g in job.gids.iter() {
                    idx_lock.insert(g.clone(), id.clone());
                }
                if let Some(t) = &job.torrent {
                    idx_hash.insert(t.info_hash.clone(), id.clone());
                }

                jobs_lock.insert(id.clone(), job);
            }

            jobs_lock.values().cloned().collect()
        };

        info!("Loaded {} jobs from disk", restored_jobs.len());

        for job in restored_jobs.iter() {
            let _ = self.tauri_handle.emit("download::job_updated", job.clone());
        }
        let _ = self
            .tauri_handle
            .emit("download::manager_ready", restored_jobs.len());

        for job in &restored_jobs {
            if job.state != DownloadState::Paused {
                continue;
            }
            for gid in &job.gids {
                if let Err(error) = self.aria.lock().await.pause(gid).await {
                    debug!("Could not pause restored gid {gid}: {error}");
                }
            }
        }

        Ok(())
    }

    /// Immediate save (no debounce) safe to call from anywhere.
    pub async fn save_now(&self) -> Result<()> {
        let snapshot: HashMap<_, _> = self.jobs.read().await.clone();
        save_jobs_atomic(self.persist_path.clone(), &snapshot)
            .await
            .context("save jobs")?;
        Ok(())
    }

    pub async fn add_ddl_job(
        self: &Arc<Self>,
        files: Vec<DirectLink>,
        target: PathBuf,
        game: Game,
    ) -> Result<JobId> {
        // Use UUID as folder name to avoid unicode/ASCII issues with installer controller
        // The installer controller has issues with certain unicode characters, but setup.exe
        // doesn't care about its parent folder name - only the final install path matters
        //todo: fix here use same uuid logic
        let job_id = generate_deterministic_job_id(&game, &target);
        let folder_name = job_id.to_string();
        let dir = target.join(folder_name);

        let mut job = Job::new_ddl(files.clone(), target.clone(), game, dir.clone());

        let _lifecycle = self.lifecycle.lock().await;

        // prepare add_uri calls with cfg (do RPC calls outside of job locks plz)
        let cfg = self.aria_cfg.clone();

        let dir_str = Some(dir.to_string_lossy().to_string());

        let mut gids: Vec<String> = Vec::with_capacity(files.len());
        for f in files.iter() {
            let filename = f.filename.clone();
            let url = f.url.clone();
            let aria_guard = self.aria.lock().await;
            let gid = aria_guard
                .add_uri(vec![url], dir_str.clone(), Some(filename), cfg.clone())
                .await?;
            gids.push(gid);
        }
        info!("All direct links have successfully start !");

        // register job & indices
        job.id = job_id.to_string();
        job.gids = gids.clone();
        job.state = DownloadState::Active;
        job.metadata.updated_at = Utc::now();

        {
            // again (srry it's annoying but it's very important to keep the same lock order to avoid any infinite lock) maintain lock order: jobs -> gid_index -> infohash_index
            let mut jobs = self.jobs.write().await;
            let mut gid_idx = self.gid_index.write().await;
            for g in gids.iter() {
                gid_idx.insert(g.clone(), job.id.clone());
            }
            jobs.insert(job.id.clone(), job.clone());
        }

        self.emit_job_updated_throttled(&job, true).await;

        self.request_save_debounced().await;
        Ok(job.id)
    }

    pub async fn add_torrent_job(
        self: &Arc<Self>,
        magnet: String,
        files_list: Vec<usize>,
        target: PathBuf,
        game: Game,
    ) -> Result<JobId> {
        let meta = self
            .torrent_session
            .get_metadata_only(magnet.clone())
            .await
            .context("librqbit: get metadata")?;

        let bytes = meta.torrent_bytes.to_vec();

        let info_hash = meta.info_hash.clone().as_string();
        let mut files = Vec::new();
        if let Some(multi) = &meta.info.files {
            for (i, file) in multi.iter().enumerate() {
                let file_path = file
                    .path
                    .iter()
                    .map(|part| std::str::from_utf8(part).unwrap_or("<invalid utf8>"))
                    .collect::<std::path::PathBuf>();

                files.push(FileInfo {
                    file_name: file_path,
                    length: file.length,
                    file_index: i,
                });
            }
        } else if let Some(length) = meta.info.length {
            let file_name = meta
                .info
                .name
                .as_ref()
                .map(|name_bytes| std::str::from_utf8(name_bytes).unwrap_or("unnamed"))
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("unnamed"));

            files.push(FileInfo {
                file_name,
                length,
                file_index: 0,
            });
        }

        let selected_files: Vec<FileInfo> = files_list
            .iter()
            .filter_map(|&i| files.get(i).cloned())
            .collect();

        // Use UUID as folder name to avoid unicode/ASCII issues with installer controller
        // This ensures consistency with DDL downloads and avoids any character encoding problems
        let job_id = generate_deterministic_job_id(&game, &target);
        let folder_name = job_id.to_string();
        let job_path = target.join(&folder_name);

        let mut job = Job::new_torrent(
            bytes.clone(),
            files_list.clone(),
            info_hash.clone(),
            magnet.clone(),
            target.clone(),
            job_path,
            selected_files,
            game,
        );

        let dir = Some(target.to_string_lossy().to_string());

        let _lifecycle = self.lifecycle.lock().await;
        let _cfg = self.aria_cfg.clone();
        let aria_guard = self.aria.lock().await;

        let gid = aria_guard
            .add_torrent(bytes.clone(), dir.clone(), files_list.clone())
            .await?;

        job.id = job_id.to_string();
        job.gids = vec![gid.clone()];
        job.state = DownloadState::Active;
        job.metadata.updated_at = Utc::now();

        {
            let mut jobs = self.jobs.write().await;
            let mut gid_idx = self.gid_index.write().await;
            gid_idx.insert(gid.clone(), job.id.clone());
            if let Some(t) = &job.torrent {
                let mut idx_hash = self.infohash_index.write().await;
                idx_hash.insert(t.info_hash.clone(), job.id.clone());
            }
            jobs.insert(job.id.clone(), job.clone());
        }

        self.emit_job_updated_throttled(&job, true).await;
        self.request_save_debounced().await;
        Ok(job.id)
    }

    pub async fn pause(&self, job_id: &str) -> Result<()> {
        let _lifecycle = self.lifecycle.lock().await;
        // clone gids while holding the job lock, then do RPC outside
        let (gids, job_snapshot): (Option<Vec<Gid>>, Option<Job>) = {
            let mut jobs = self.jobs.write().await;
            if let Some(job) = jobs.get_mut(job_id) {
                if job.state == DownloadState::Complete {
                    return Ok(());
                }
                let g = job.gids.clone();
                job.state = DownloadState::Paused;
                // Keep last status; clearing strands the job at 0% if its gid drops off tell_active.
                if let Some(s) = job.status.as_mut() {
                    s.state = DownloadState::Paused;
                }
                job.metadata.updated_at = Utc::now();
                let snap = job.clone();

                self.request_save_debounced().await;
                (Some(g), Some(snap))
            } else {
                (None, None)
            }
        };

        if let Some(job) = job_snapshot {
            self.emit_job_updated_throttled(&job, true).await;
        }

        if let Some(gids) = gids {
            let mut dead_gids: Vec<Gid> = Vec::new();
            for gid in gids {
                let aria_guard = self.aria.lock().await;
                if let Err(e) = aria_guard.pause(&gid).await {
                    let msg = e.to_string();
                    // Daemon restart leaves stale gids; prune silently instead of toasting.
                    if msg.contains("is not found") {
                        debug!("pause: gid {} no longer in aria2, pruning", gid);
                        dead_gids.push(gid);
                    } else if msg.contains("cannot be paused now") {
                        // gid is alive but already in a non-pausable state (complete, paused, errored).
                        debug!("pause: gid {} not pausable, skipping", gid);
                    } else {
                        error!("aria pause failed for gid {}: {:?}", gid, e);
                        self.emit_manager_error(
                            "pause",
                            format!("Pause failed for gid {}: {}", gid, e),
                            Some(job_id.to_string()),
                        );
                    }
                }
            }

            if !dead_gids.is_empty() {
                self.prune_dead_gids(job_id, &dead_gids).await;
            }
        }

        Ok(())
    }

    /// Drop dead gids from job, gid_index, and per-file aggregate.
    async fn prune_dead_gids(&self, job_id: &str, dead: &[Gid]) {
        let snap = {
            let mut jobs = self.jobs.write().await;
            let Some(job) = jobs.get_mut(job_id) else {
                return;
            };
            job.gids.retain(|g| !dead.contains(g));
            if let Some(s) = job.status.as_mut() {
                for g in dead {
                    s.per_file.remove(g);
                }
            }
            job.metadata.updated_at = Utc::now();
            job.clone()
        };
        {
            let mut idx = self.gid_index.write().await;
            for g in dead {
                idx.remove(g);
            }
        }
        self.emit_job_updated_throttled(&snap, true).await;
        self.request_save_debounced().await;
    }

    /// Prune jobs against aria2's live gid set; respawn any that lost all gids.
    pub async fn reconcile_after_reconnect(self: &Arc<Self>) {
        use std::collections::HashSet;

        let _lifecycle = self.lifecycle.lock().await;

        let live: HashSet<String> = {
            let aria_guard = self.aria.lock().await;
            match aria_guard.list_all().await {
                Ok(s) => s.into_iter().map(|st| st.gid).collect(),
                Err(e) => {
                    error!("reconcile: list_all failed: {:?}", e);
                    return;
                }
            }
        };

        let mut respawn_targets: Vec<JobId> = Vec::new();
        let mut prune_targets: Vec<(JobId, Vec<Gid>)> = Vec::new();
        {
            let jobs = self.jobs.read().await;
            for (id, job) in jobs.iter() {
                let dead: Vec<Gid> = job
                    .gids
                    .iter()
                    .filter(|g| !live.contains(*g))
                    .cloned()
                    .collect();
                if dead.is_empty() {
                    continue;
                }
                let surviving = job.gids.len() - dead.len();
                prune_targets.push((id.clone(), dead));
                if surviving == 0
                    && matches!(
                        job.state,
                        DownloadState::Active | DownloadState::Waiting | DownloadState::Error
                    )
                {
                    respawn_targets.push(id.clone());
                }
            }
        }

        for (id, dead) in prune_targets {
            self.prune_dead_gids(&id, &dead).await;
        }

        for id in respawn_targets {
            info!("reconcile: respawning orphaned job {}", id);
            if let Err(e) = self.resume_locked(&id).await {
                error!("reconcile: respawn failed for {}: {:?}", id, e);
            }
        }
    }

    #[allow(unused)]
    pub async fn resume(self: &Arc<Self>, job_id: &str) -> Result<()> {
        let _lifecycle = self.lifecycle.lock().await;
        self.resume_locked(job_id).await
    }

    async fn resume_locked(self: &Arc<Self>, job_id: &str) -> Result<()> {
        if let Err(e) = fit_launcher_ui_automation::controller_manager::ControllerManager::global()
            .ensure_running()
        {
            error!("ControllerManager failed to start: {:?}", e);
        }
        // Read job metadata under the jobs lock, then release it before RPC.
        let job_opt = {
            let jobs = self.jobs.read().await;
            jobs.get(job_id).cloned()
        };

        let job = match job_opt {
            Some(j) if j.state != DownloadState::Complete => j,
            _ => return Ok(()),
        };

        let mut any_resumed = false;

        for gid in job.gids.clone() {
            let aria_guard = self.aria.lock().await;
            match aria_guard.resume(&gid).await {
                Ok(_) => any_resumed = true,
                Err(e) => {
                    error!("Failed to resume gid {}: {:?}", gid, e);
                }
            }
        }

        if any_resumed {
            let job_snapshot = {
                let mut jobs_lock = self.jobs.write().await;
                if let Some(j) = jobs_lock.get_mut(job_id) {
                    j.state = DownloadState::Active;
                    j.metadata.updated_at = Utc::now();
                    Some(j.clone())
                } else {
                    None
                }
            };

            if let Some(job) = job_snapshot {
                self.emit_job_updated_throttled(&job, true).await;
            }
            self.request_save_debounced().await;
            self.emit_aria2_status(Aria2ConnState::Connected, None);
            return Ok(());
        }

        match job.source {
            DownloadSource::Ddl => self.resume_ddl(&job).await?,
            DownloadSource::Torrent => self.resume_torrent(&job).await?,
        }

        Ok(())
    }

    async fn resume_ddl(&self, job: &Job) -> Result<()> {
        if let Some(ddl) = &job.ddl {
            println!("Resume: {:#?}", job);
            let cfg = self.aria_cfg.clone();
            let dir = Some(
                job.metadata
                    .target_path
                    .join(&job.id)
                    .to_string_lossy()
                    .to_string(),
            );
            let mut new_gids = Vec::with_capacity(ddl.files.len());

            let mut respawn_errors: Vec<String> = Vec::new();
            for f in ddl.files.iter() {
                let aria_guard = self.aria.lock().await;
                match aria_guard
                    .add_uri(
                        vec![f.url.clone()],
                        dir.clone(),
                        Some(f.filename.clone()),
                        cfg.clone(),
                    )
                    .await
                {
                    Ok(gid) => new_gids.push(gid),
                    Err(e) => {
                        error!("Failed to respawn DDL gid for {}: {:?}", job.id, e);
                        respawn_errors.push(format!("{}: {}", f.filename, e));
                    }
                }
            }

            if new_gids.is_empty() && !respawn_errors.is_empty() {
                self.emit_manager_error(
                    "resume",
                    format!("Could not resume DDL job: {}", respawn_errors.join("; ")),
                    Some(job.id.clone()),
                );
            } else if !respawn_errors.is_empty() {
                self.emit_manager_error(
                    "resume_partial",
                    format!("Some files failed to resume: {}", respawn_errors.join("; ")),
                    Some(job.id.clone()),
                );
            }

            if !new_gids.is_empty() {
                let job_snapshot = {
                    let mut jobs = self.jobs.write().await;
                    if let Some(j) = jobs.get_mut(&job.id) {
                        // Replace stale gids; appending leaks dead entries into gid_index across restarts.
                        let old_gids = std::mem::take(&mut j.gids);
                        j.gids = new_gids.clone();

                        let mut gid_idx = self.gid_index.write().await;
                        for g in old_gids.iter() {
                            gid_idx.remove(g);
                            if let Some(s) = j.status.as_mut() {
                                s.per_file.remove(g);
                            }
                        }
                        for g in j.gids.iter() {
                            gid_idx.insert(g.clone(), j.id.clone());
                        }

                        j.state = DownloadState::Active;
                        j.metadata.updated_at = Utc::now();
                        Some(j.clone())
                    } else {
                        None
                    }
                };

                if let Some(job) = job_snapshot {
                    self.emit_job_updated_throttled(&job, true).await;
                }
                self.request_save_debounced().await;
                self.emit_aria2_status(Aria2ConnState::Connected, None);
            }
        }
        Ok(())
    }

    async fn resume_torrent(&self, job: &Job) -> Result<()> {
        let torrent_bytes = job.torrent.as_ref().map(|t| t.torrent_bytes.clone());

        let magnet = job.torrent.as_ref().map(|t| t.magnet.clone());
        let files_list = job
            .torrent
            .as_ref()
            .map(|t| t.file_indices.clone())
            .unwrap_or_default();
        let dir = Some(job.metadata.target_path.to_string_lossy().to_string());

        let torrent_bytes = match torrent_bytes {
            Some(b) => b,
            None => {
                if let Some(m) = magnet.clone() {
                    match self.torrent_session.get_metadata_only(m.clone()).await {
                        Ok(meta) => meta.torrent_bytes.to_vec(),
                        Err(e) => {
                            error!("Cannot regenerate torrent for job {}: {:?}", job.id, e);
                            return Err(DownloadManagerError::TorrentInitError(format!(
                                "No torrent bytes available to respawn job {}",
                                job.id
                            ))
                            .into());
                        }
                    }
                } else {
                    error!("No torrent bytes or magnet for job {}", job.id);
                    return Err(DownloadManagerError::TorrentInitError(format!(
                        "No torrent bytes available to respawn job {}",
                        job.id
                    ))
                    .into());
                }
            }
        };

        let aria_guard = self.aria.lock().await;
        match aria_guard.add_torrent(torrent_bytes, dir, files_list).await {
            Ok(new_gid) => {
                let job_snapshot = {
                    let mut jobs = self.jobs.write().await;
                    if let Some(j) = jobs.get_mut(&job.id) {
                        // Drop stale gids before installing the new one to keep gid_index clean across restarts.
                        let old_gids = std::mem::take(&mut j.gids);
                        j.gids = vec![new_gid.clone()];
                        j.state = DownloadState::Active;
                        j.metadata.updated_at = Utc::now();
                        let mut gid_idx = self.gid_index.write().await;
                        for g in old_gids.iter() {
                            gid_idx.remove(g);
                            if let Some(s) = j.status.as_mut() {
                                s.per_file.remove(g);
                            }
                        }
                        gid_idx.insert(new_gid, j.id.clone());
                        if let Some(t) = &j.torrent {
                            let mut ih = self.infohash_index.write().await;
                            ih.insert(t.info_hash.clone(), j.id.clone());
                        }
                        Some(j.clone())
                    } else {
                        None
                    }
                };

                if let Some(job) = job_snapshot {
                    self.emit_job_updated_throttled(&job, true).await;
                }
                self.request_save_debounced().await;
                self.emit_aria2_status(Aria2ConnState::Connected, None);
            }
            Err(e) => {
                error!("Failed to respawn torrent for job {}: {:?}", job.id, e);
                self.emit_manager_error(
                    "resume",
                    format!("Could not resume torrent job: {}", e),
                    Some(job.id.clone()),
                );
                return Err(e.into());
            }
        }

        Ok(())
    }

    pub async fn remove(&self, job_id: &str) -> Result<()> {
        let _lifecycle = self.lifecycle.lock().await;
        // Remove job under lock and capture gids to remove outside
        let remove_result: Option<Vec<Gid>> = {
            let mut jobs = self.jobs.write().await;
            if let Some(job) = jobs.remove(job_id) {
                let gids = job.gids.clone();

                let mut gid_idx = self.gid_index.write().await;
                for gid in gids.iter() {
                    gid_idx.remove(gid);
                }
                if let Some(t) = job.torrent {
                    let mut ih = self.infohash_index.write().await;
                    ih.remove(&t.info_hash);
                }


                // Clean up throttle tracking
                let mut last_emit = self.last_emit.write().await;
                last_emit.remove(job_id);
                
                #[cfg(windows)]
                if let Ok(uuid) = Uuid::parse_str(job_id) {
                    let _ =
                        fit_launcher_ui_automation::controller_manager::ControllerManager::global()
                            .cancel_download(uuid);
                    // Also try to shutdown if we just cancelled the last thing keeping it alive
                    let _ =
                        fit_launcher_ui_automation::controller_manager::ControllerManager::global()
                            .shutdown_if_idle();
                }

                let _ = self
                    .tauri_handle
                    .emit("download::job_removed", job_id.to_string());
                Some(gids)
            } else {
                None
            }
        };

        if let Some(gids) = remove_result {
            for gid in gids {
                let aria_guard = self.aria.lock().await;
                if let Err(e) = aria_guard.remove(&gid).await {
                    debug!("Failed to remove gid {} from aria2: {:?}", gid, e);
                }
            }
            self.shutdown_if_empty_locked().await;
            self.request_save_debounced().await;
        }

        Ok(())
    }

    /// Convert an aria2 Status update vector into calls to apply_status_raw
    pub async fn on_aria2_update(&self, statuses: Vec<Status>) {
        for status in statuses {
            let fs = FileStatus {
                gid: Some(status.gid.clone()),
                status: status.status.clone().into(),
                total_length: status.total_length,
                completed_length: status.completed_length,
                download_speed: status.download_speed,
                upload_speed: status.upload_speed,
                files: status.files.clone(),
                info_hash: status.info_hash.clone(),
            };
            if let Err(e) = self.apply_file_status(&status.gid, fs).await {
                error!("apply_file_status failed for gid {}: {:?}", status.gid, e);
            }
        }
    }

    pub async fn apply_status_raw(&self, gid: &str, raw: Value) -> Result<()> {
        let fs = FileStatus {
            gid: raw.get("gid").and_then(|v| v.as_str()).map(String::from),
            status: raw
                .get("status")
                .and_then(|v| v.as_str())
                .map(|s| s.into())
                .unwrap_or_default(),
            total_length: raw
                .get("totalLength")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse().ok())
                .unwrap_or(0),
            completed_length: raw
                .get("completedLength")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse().ok())
                .unwrap_or(0),
            download_speed: raw
                .get("downloadSpeed")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse().ok())
                .unwrap_or(0),
            upload_speed: raw
                .get("uploadSpeed")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse().ok())
                .unwrap_or(0),
            files: raw
                .get("files")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| serde_json::from_value(v.clone()).ok())
                        .collect()
                })
                .unwrap_or_default(),
            info_hash: raw
                .get("infoHash")
                .and_then(|v| v.as_str())
                .map(String::from),
        };
        self.apply_file_status(gid, fs).await
    }

    pub async fn apply_file_status(&self, gid: &str, fs: FileStatus) -> Result<()> {
        let job_id_opt = {
            let idx = self.gid_index.read().await;
            idx.get(gid).cloned()
        };

        if let Some(job_id) = job_id_opt {
            let mut job_infohash_to_insert: Option<(String, JobId)> = None;

            let (job_snapshot, state_changed) = {
                let mut jobs = self.jobs.write().await;
                if let Some(job) = jobs.get_mut(&job_id) {
                    let old_state = job.state.clone();
                    let mut agg = job.status.clone().unwrap_or_default();

                    agg.per_file.insert(gid.to_string(), fs.clone());
                    agg.total_length = agg.per_file.values().map(|s| s.total_length).sum();
                    agg.completed_length = agg.per_file.values().map(|s| s.completed_length).sum();
                    agg.download_speed = agg.per_file.values().map(|s| s.download_speed).sum();
                    agg.upload_speed = agg.per_file.values().map(|s| s.upload_speed).sum();
                    agg.progress_percentage = if agg.total_length > 0 {
                        (agg.completed_length as f64 / agg.total_length as f64) * 100.0
                    } else {
                        0.0
                    };

                    let expected_parts = job.ddl.as_ref().map_or(1, |ddl| ddl.files.len());
                    let all_complete = old_state == DownloadState::Complete
                        || all_parts_complete(&job.gids, expected_parts, &agg);
                    let any_active = agg
                        .per_file
                        .values()
                        .any(|s| s.status == DownloadState::Active);
                    agg.state = if all_complete {
                        DownloadState::Complete
                    } else if old_state == DownloadState::Paused {
                        DownloadState::Paused
                    } else if any_active {
                        DownloadState::Active
                    } else {
                        DownloadState::Waiting
                    };

                    job.status = Some(agg.clone());
                    job.state = agg.state.clone();
                    job.metadata.updated_at = Utc::now();

                    if let Some(info_hash) = fs.info_hash.clone() {
                        if let Some(t) = job.torrent.as_mut() {
                            t.info_hash = info_hash.clone();
                        } else {
                            job.torrent = Some(TorrentJob {
                                torrent_bytes: Vec::new(),
                                file_indices: Vec::new(),
                                info_hash: info_hash.clone(),
                                torrent_files: Vec::new(),
                                magnet: String::new(),
                            });
                        }
                        job_infohash_to_insert = Some((info_hash, job.id.clone()));
                    }

                    let state_changed = old_state != job.state;
                    (Some(job.clone()), state_changed)
                } else {
                    self.gid_index.write().await.remove(gid);
                    (None, false)
                }
            };

            if let Some((h, id)) = job_infohash_to_insert {
                self.infohash_index.write().await.insert(h, id);
            }

            if let Some(js) = job_snapshot {
                self.emit_job_updated_throttled(&js, state_changed).await;
                if state_changed && js.state == DownloadState::Complete {
                    let _ = self
                        .tauri_handle
                        .emit("download::job_completed", js.clone());
                }
            }

            self.request_save_debounced().await;
        } else {
            debug!("Received update for unknown gid: {}", gid);
        }

        Ok(())
    }

    /// Return a snapshot of all jobs
    pub async fn all_jobs(&self) -> Vec<Job> {
        self.jobs.read().await.values().cloned().collect()
    }
}

fn all_parts_complete(gids: &[Gid], expected_parts: usize, status: &AggregatedStatus) -> bool {
    expected_parts > 0
        && gids.len() == expected_parts
        && status.total_length > 0
        && gids.iter().all(|gid| {
            status
                .per_file
                .get(gid)
                .is_some_and(|file| file.status == DownloadState::Complete)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completion_requires_every_expected_part() {
        let gids: Vec<Gid> = vec!["part-1".into(), "part-2".into()];
        let complete = FileStatus {
            status: DownloadState::Complete,
            total_length: 10,
            completed_length: 10,
            ..Default::default()
        };
        let mut progress = AggregatedStatus {
            total_length: 10,
            completed_length: 10,
            per_file: HashMap::from([(gids[0].clone(), complete.clone())]),
            ..Default::default()
        };

        assert!(!all_parts_complete(&gids, 2, &progress));
        assert!(!all_parts_complete(&gids[..1], 2, &progress));

        progress.per_file.insert(gids[1].clone(), complete);
        assert!(all_parts_complete(&gids, 2, &progress));

        progress.total_length = 0;
        assert!(!all_parts_complete(&gids, 2, &progress));
    }
}
