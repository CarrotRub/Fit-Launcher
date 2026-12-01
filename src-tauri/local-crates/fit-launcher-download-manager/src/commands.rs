use crate::{manager::DownloadManager, types::*};
use fit_launcher_ddl::DirectLink;
use fit_launcher_scraping::structs::Game;
#[cfg(windows)]
use fit_launcher_ui_automation::controller_manager::ControllerManager;
use fit_launcher_ui_automation::{
    InstallationError,
    api::{
        InstallationManager,
        types::{SETUP_EXECUTABLE_NAMES, find_setup_in},
    },
    errors::ExtractError,
    extract_archive,
};
use specta::specta;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::State;
#[cfg_attr(not(windows), allow(unused))]
use tracing::{error, info};
use uuid::Uuid;

#[tauri::command]
#[specta]
pub async fn dm_all_jobs(dm: State<'_, Arc<DownloadManager>>) -> Result<Vec<Job>, String> {
    Ok(dm.all_jobs().await)
}

#[tauri::command]
#[specta]
pub async fn dm_aria2_status(
    dm: State<'_, Arc<DownloadManager>>,
) -> Result<Aria2StatusEvent, String> {
    Ok(dm.aria2_status())
}

#[tauri::command]
#[specta]
pub async fn dm_add_ddl_job(
    dm: State<'_, Arc<DownloadManager>>,
    files: Vec<DirectLink>,
    target: String,
    game: Game,
) -> Result<JobId, String> {
    let path = std::path::PathBuf::from(target);
    let job_id = dm
        .add_ddl_job(files, path, game)
        .await
        .map_err(|e| e.to_string())?;

    // Only register download for early UAC if auto-install is enabled
    #[cfg(windows)]
    {
        let settings = fit_launcher_config::commands::get_installation_settings();
        if settings.auto_install
            && let Ok(uuid) = Uuid::parse_str(&job_id)
            && let Err(e) = ControllerManager::global().register_download(uuid)
        {
            error!("Failed to register download with controller: {}", e);
        }
    }

    Ok(job_id)
}

#[tauri::command]
#[specta]
pub async fn dm_add_torrent_job(
    dm: State<'_, Arc<DownloadManager>>,
    magnet: String,
    files_list: Vec<usize>,
    target: String,
    game: Game,
) -> Result<JobId, String> {
    let path = std::path::PathBuf::from(target);
    let job_id = dm
        .add_torrent_job(magnet, files_list, path, game)
        .await
        .map_err(|e| e.to_string())?;

    // Only register download for early UAC if auto-install is enabled
    #[cfg(windows)]
    {
        let settings = fit_launcher_config::commands::get_installation_settings();
        if settings.auto_install
            && let Ok(uuid) = Uuid::parse_str(&job_id)
            && let Err(e) = ControllerManager::global().register_download(uuid)
        {
            error!("Failed to register download with controller: {}", e);
        }
    }

    Ok(job_id)
}

#[tauri::command]
#[specta]
pub async fn dm_pause(dm: State<'_, Arc<DownloadManager>>, job_id: String) -> Result<(), String> {
    dm.pause(&job_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
#[specta]
pub async fn dm_resume(dm: State<'_, Arc<DownloadManager>>, job_id: String) -> Result<(), String> {
    dm.resume(&job_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
#[specta]
pub async fn dm_remove(dm: State<'_, Arc<DownloadManager>>, job_id: String) -> Result<(), String> {
    dm.remove(&job_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
#[specta]
pub async fn dm_save_now(dm: State<'_, Arc<DownloadManager>>) -> Result<(), String> {
    dm.save_now().await.map_err(|e| e.to_string())
}

#[tauri::command]
#[specta]
pub async fn dm_load_from_disk(dm: State<'_, Arc<DownloadManager>>) -> Result<(), String> {
    dm.load_from_disk().await.map_err(|e| e.to_string())
}

/// Resolve an installer from this job's own output, including older torrent jobs
/// whose saved job directory does not match aria2's actual torrent directory.
fn resolve_torrent_setup(
    download_root: &Path,
    job_path: &Path,
    recorded_files: impl IntoIterator<Item = PathBuf>,
    torrent_directory: Option<&str>,
) -> Option<PathBuf> {
    let root = download_root.canonicalize().ok()?;
    let mut candidates = Vec::new();
    if let Some(setup) = find_setup_in(job_path) {
        candidates.push(setup);
    }
    candidates.extend(recorded_files.into_iter().filter(|path| {
        path.file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| {
                SETUP_EXECUTABLE_NAMES
                    .iter()
                    .any(|setup| name.eq_ignore_ascii_case(setup))
            })
    }));
    if let Some(setup) = torrent_directory.and_then(|name| find_setup_in(&download_root.join(name)))
    {
        candidates.push(setup);
    }
    candidates.into_iter().find(|path| {
        path.is_file()
            && path
                .canonicalize()
                .is_ok_and(|resolved| resolved.starts_with(&root))
    })
}

#[tauri::command]
#[specta]
pub async fn dm_run_automate_setup_install(
    state: tauri::State<'_, InstallationManager>,
    app_handle: tauri::AppHandle,
    job: Job,
) -> Result<Uuid, InstallationError> {
    info!(
        "Starting installation process for: {}",
        &job.metadata.game_title
    );
    // Parse the download ID if valid UUID, otherwise None (though it should be valid for our downloads)
    let download_id = Uuid::parse_str(&job.id).ok();
    let recorded_files = job
        .status
        .iter()
        .flat_map(|status| status.per_file.values())
        .flat_map(|status| &status.files)
        .filter(|file| file.selected)
        .map(|file| PathBuf::from(&file.path));
    let torrent_directory = job
        .torrent
        .as_ref()
        .and_then(|torrent| fit_launcher_torrent::torrent_directory_name(&torrent.torrent_bytes));
    let setup = resolve_torrent_setup(
        &job.metadata.target_path,
        &job.job_path,
        recorded_files,
        torrent_directory.as_deref(),
    )
    .ok_or_else(|| {
        InstallationError::IOError(format!(
            "Setup executable not found in the downloaded files for {}.",
            job.metadata.game_title
        ))
    })?;
    let id = state
        .create_job(job.game, job.job_path, download_id, Some(setup))
        .await;

    // Get the job data we need before spawning
    // This avoids Send issues by extracting Send-safe data first
    let manager = state.inner().clone();

    // Use spawn_blocking because the installer uses Windows-specific blocking I/O
    // that contains raw pointers (HANDLE) which aren't Send
    tokio::task::spawn_blocking(move || {
        let rt = tokio::runtime::Handle::current();
        rt.block_on(async move {
            manager.start_job(id, app_handle).await;
        });
    });

    Ok(id)
}

#[tauri::command]
#[specta]
pub async fn dm_clean_job(
    state: tauri::State<'_, InstallationManager>,
    dm: State<'_, Arc<DownloadManager>>,
    job_id: String,
    installation_id: Uuid,
) -> Result<(), InstallationError> {
    dm.remove(&job_id).await.map_err(|e| e.to_string()).unwrap();
    //todo: bbetter error handling
    state.clean_job(installation_id).await;

    Ok(())
}

#[tauri::command]
#[specta]
pub async fn dm_extract_and_install(
    manager: tauri::State<'_, InstallationManager>,
    app_handle: tauri::AppHandle,
    job: Job,
    auto_clean: bool,
) -> Result<Uuid, ExtractError> {
    let list = job.job_path.read_dir()?;
    let mut groups: HashMap<String, Vec<PathBuf>> = HashMap::new();

    for entry in list.flatten() {
        if entry
            .metadata()
            .map_err(|e| InstallationError::IOError(e.to_string()))?
            .is_dir()
        {
            continue;
        }

        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".rar") {
            continue;
        }

        let group = name.split_once(".part").map(|(g, _)| g).unwrap_or(&name);
        groups.entry(group.into()).or_default().push(entry.path());
    }

    for paths in groups.values_mut() {
        // pick a random path is fine,`extract_archive` computes
        // first archive name internally
        if let Some(first) = paths.first() {
            info!("Extracting {first:?} in-place...");
            extract_archive(first)?;
        }
    }

    if auto_clean {
        let mut set = tokio::task::JoinSet::new();
        for rar in groups.into_values().flatten() {
            set.spawn(tokio::fs::remove_file(rar));
        }
        set.join_all().await;
    }

    // Parse the download ID if valid UUID
    let download_id = Uuid::parse_str(&job.id).ok();
    let id = manager
        .create_job(job.game, job.job_path.clone(), download_id, None)
        .await;

    // Use spawn_blocking because the installer uses Windows-specific blocking I/O
    // that contains raw pointers (HANDLE) which aren't Send
    let manager_clone = manager.inner().clone();
    tokio::task::spawn_blocking(move || {
        let rt = tokio::runtime::Handle::current();
        rt.block_on(async move {
            manager_clone.start_job(id, app_handle).await;
        });
    });

    Ok(id)
}

#[cfg(test)]
mod setup_path_tests {
    use super::*;

    #[test]
    fn finds_setup_in_the_torrent_directory_when_the_job_directory_is_missing() {
        let base = std::env::temp_dir().join(format!("fit-setup-test-{}", Uuid::new_v4()));
        let root = base.join("downloads");
        let torrent_folder = root.join("Torrent Name");
        let unrelated_folder = base.join("unrelated");
        std::fs::create_dir_all(&torrent_folder).unwrap();
        std::fs::create_dir_all(&unrelated_folder).unwrap();
        let expected = torrent_folder.join("setup.exe");
        let unrelated = unrelated_folder.join("setup.exe");
        std::fs::write(&expected, []).unwrap();
        std::fs::write(&unrelated, []).unwrap();

        let missing = root.join("job-uuid");
        let torrent = b"d4:infod5:filesld6:lengthi1e4:pathl9:setup.exeeee4:name12:Torrent Name12:piece lengthi16384e6:pieces20:00000000000000000000ee";
        let directory = fit_launcher_torrent::torrent_directory_name(torrent);
        let from_metadata =
            resolve_torrent_setup(&root, &missing, [unrelated.clone()], directory.as_deref());
        let from_recorded_files = resolve_torrent_setup(&root, &missing, [expected.clone()], None);
        let outside = resolve_torrent_setup(&root, &missing, [unrelated], None);

        std::fs::remove_dir_all(&base).unwrap();

        assert_eq!(from_metadata, Some(expected.clone()));
        assert_eq!(from_recorded_files, Some(expected));
        assert_eq!(outside, None);
    }
}
