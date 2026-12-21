use chrono::{DateTime, NaiveDate};
use fit_launcher_library::structs::ExecutableInfo;
use specta::specta;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs, io};

fn dir_size(path: impl Into<PathBuf>) -> io::Result<u64> {
    fn dir_size(mut dir: fs::ReadDir) -> io::Result<u64> {
        dir.try_fold(0, |acc, file| {
            let file = file?;
            let size = match file.metadata()? {
                data if data.is_dir() => dir_size(fs::read_dir(file.path())?)?,
                data => data.len(),
            };
            Ok(acc + size)
        })
    }

    dir_size(fs::read_dir(path.into())?)
}

#[tauri::command]
#[specta]
pub async fn steam_shortcut_id(path: String) -> Result<Option<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || fit_launcher_library::steam::shortcut_id(&path))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta]
pub async fn remove_steam_shortcut(path: String, expected: u32) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fit_launcher_library::steam::remove_shortcut(&path, expected)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta]
pub async fn add_steam_shortcut(
    app: tauri::AppHandle,
    title: String,
    path: String,
    id: String,
    expected: Option<u32>,
) -> Result<bool, String> {
    let artwork = fit_launcher_artwork::library_artwork(app, id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        fit_launcher_library::steam::add_shortcut(&title, &path, artwork, expected)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta]
pub async fn available_game_executables(paths: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .filter(|path| std::path::Path::new(path).is_file())
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
#[specta]
pub fn executable_info_discovery(
    path_to_exe: String,
    path_to_folder: PathBuf,
) -> Option<ExecutableInfo> {
    let metadata = fs::metadata(&path_to_exe).ok()?;
    if !metadata.is_file() {
        return None;
    }

    let executable_disk_size = dir_size(path_to_folder).unwrap_or(metadata.len());

    fn system_time_to_naive_date(system_time: SystemTime) -> Option<NaiveDate> {
        let duration_since_epoch = system_time.duration_since(UNIX_EPOCH).ok()?;
        DateTime::from_timestamp(duration_since_epoch.as_secs() as i64, 0)
            .map(|naive_date_time| naive_date_time.date_naive())
    }

    // Get the installed date (creation time or fallback to modified time)
    let executable_installed_date = Some(
        metadata
            .created()
            .ok()
            .and_then(system_time_to_naive_date)
            .or_else(|| metadata.modified().ok().and_then(system_time_to_naive_date))
            .unwrap_or_else(|| NaiveDate::from_ymd_opt(1970, 1, 1).unwrap())
            .to_string(),
    );

    // Get the last opened date (accessed time)
    let executable_last_opened_date = Some(
        metadata
            .accessed()
            .ok()
            .and_then(system_time_to_naive_date)
            .unwrap_or_else(|| NaiveDate::from_ymd_opt(1970, 1, 1).unwrap())
            .to_string(),
    );

    // Set the executable play time (placeholder value as it can't be determined from metadata)
    let executable_play_time = 0;

    Some(ExecutableInfo {
        executable_path: path_to_exe,
        executable_last_opened_date,
        executable_play_time,
        executable_installed_date,
        executable_disk_size,
    })
}
