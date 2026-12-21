use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use specta::{Type, specta};
use std::{
    collections::BTreeMap,
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    sync::LazyLock,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::sync::Semaphore;

const MAX_BYTES: usize = 20 * 1024 * 1024;
static JOBS: Semaphore = Semaphore::const_new(4);
static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("artwork HTTP client")
});

#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum ArtworkSlot {
    Grid,
    Hero,
    Logo,
    Icon,
}

impl ArtworkSlot {
    fn name(self) -> &'static str {
        match self {
            Self::Grid => "grid",
            Self::Hero => "hero",
            Self::Logo => "logo",
            Self::Icon => "icon",
        }
    }
}

fn directory(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(root
        .join("library/artwork")
        .join(format!("{:x}", Sha256::digest(id.as_bytes()))))
}

fn files(dir: &Path) -> BTreeMap<String, String> {
    ["grid", "hero", "logo", "icon", "cover", "screenshot"]
        .into_iter()
        .filter_map(|name| {
            let path = dir.join(format!("{name}.png"));
            path.is_file()
                .then(|| (name.into(), path.to_string_lossy().into_owned()))
        })
        .collect()
}

fn save(path: &Path, bytes: Vec<u8>) -> Result<(), String> {
    if bytes.len() > MAX_BYTES {
        return Err("Maximum image size is 20 MB".into());
    }
    let mut reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "Choose a valid PNG, JPEG, WebP or ICO image up to 8192 pixels per side")?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let temp = path.with_file_name(format!("{}.png", uuid::Uuid::new_v4()));
    let result = image
        .save(&temp)
        .map_err(|e| e.to_string())
        .and_then(|_| fs::rename(&temp, path).map_err(|e| e.to_string()));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

fn allowed(url: &Url, custom: bool) -> bool {
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https"
        && url.port().is_none()
        && if custom {
            host == "cdn2.steamgriddb.com" || host == "cdn.steamgriddb.com"
        } else {
            [
                "fitgirl-repacks.site",
                "imageban.ru",
                "wp.com",
                "jpg5.su",
                "fastpic.ru",
                "fastpic.org",
                "postimg.cc",
                "imgur.com",
                "ibb.co",
                "imgbox.com",
                "imagebam.com",
                "imgpile.com",
                "imgspice.com",
                "pixhost.to",
                "imgchest.com",
                "jpegbay.com",
                "imgbb.com",
            ]
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
        }
}

async fn download(path: PathBuf, source: String, custom: bool) -> Result<(), String> {
    let url = Url::parse(&source).map_err(|e| e.to_string())?;
    if !allowed(&url, custom) {
        return Err("Unsupported artwork source".into());
    }
    let _job = JOBS.acquire().await.unwrap();
    if !custom && path.is_file() {
        return Ok(());
    }
    let mut response = CLIENT
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err("Image exceeds 20 MB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    tokio::task::spawn_blocking(move || save(&path, bytes))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta]
pub async fn library_artwork(
    app: AppHandle,
    id: String,
) -> Result<BTreeMap<String, String>, String> {
    Ok(files(&directory(&app, &id)?))
}

#[tauri::command]
#[specta]
pub async fn cache_artwork(
    app: AppHandle,
    id: String,
    cover: String,
    screenshot: String,
    offline: bool,
) -> Result<(), String> {
    let dir = directory(&app, &id)?;
    use fit_launcher_scraping::db;
    let screenshot = if screenshot.is_empty()
        && !dir.join("screenshot.png").is_file()
        && id.starts_with("https://")
    {
        db::open_connection(&app)
            .and_then(|conn| db::get_game_by_hash(&conn, db::hash_url(&id)))
            .ok()
            .flatten()
            .and_then(|game| game.secondary_images.into_iter().next())
            .unwrap_or_default()
    } else {
        screenshot
    };
    let mut result = Ok(());
    for (name, url) in [("cover", cover), ("screenshot", screenshot)] {
        let path = dir.join(format!("{name}.png"));
        if !url.is_empty() && !path.is_file() {
            if let Some(manager) =
                app.try_state::<std::sync::Arc<fit_launcher_cache::CacheManager>>()
                && let Ok(cached) = fit_launcher_cache::cached_image_path(&manager, &url).await
                && cached
                    .metadata()
                    .is_ok_and(|meta| meta.len() <= MAX_BYTES as u64)
            {
                let target = path.clone();
                let _job = JOBS.acquire().await.unwrap();
                if let Ok(Ok(())) = tokio::task::spawn_blocking(move || {
                    save(&target, fs::read(cached).map_err(|e| e.to_string())?)
                })
                .await
                {
                    continue;
                }
            }
            if !offline && let Err(error) = download(path, url, false).await {
                result = Err(error);
            }
        }
    }
    result
}

#[tauri::command]
#[specta]
pub async fn set_artwork(
    app: AppHandle,
    id: String,
    slot: ArtworkSlot,
    url: Option<String>,
    bytes: Option<Vec<u8>>,
) -> Result<(), String> {
    let path = directory(&app, &id)?.join(format!("{}.png", slot.name()));
    if let Some(url) = url {
        return download(path, url, true).await;
    }
    if let Some(bytes) = bytes {
        let _job = JOBS.acquire().await.unwrap();
        return tokio::task::spawn_blocking(move || save(&path, bytes))
            .await
            .map_err(|e| e.to_string())?;
    }
    if path.is_file() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn export(dir: &Path, destination: &Path, title: &str, id: &str) -> Result<(), String> {
    let available = files(dir);
    if available.is_empty() {
        return Err("No artwork saved yet".into());
    }
    fs::create_dir(destination).map_err(|e| e.to_string())?;
    let mut assets = BTreeMap::new();
    for (slot, fallback) in [
        ("grid", "cover"),
        ("hero", "screenshot"),
        ("icon", ""),
        ("logo", ""),
    ] {
        if let Some(path) = available
            .get(slot)
            .or_else(|| available.get(fallback))
            .or_else(|| {
                if slot == "hero" {
                    available.get("cover")
                } else {
                    None
                }
            })
        {
            let name = format!("{slot}.png");
            fs::copy(path, destination.join(&name)).map_err(|e| e.to_string())?;
            assets.insert(slot, name);
        }
    }
    let manifest = serde_json::json!({"version":1,"title":title,"id":id,"artwork":assets});
    fs::write(destination.join("artwork.json"), manifest.to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
#[specta]
pub async fn export_artwork(app: AppHandle, id: String, title: String) -> Result<String, String> {
    let dir = directory(&app, &id)?;
    let destination = app
        .path()
        .download_dir()
        .map_err(|e| e.to_string())?
        .join(format!("Fit-Artwork-{}", uuid::Uuid::new_v4()));
    export(&dir, &destination, &title, &id)?;
    Ok(destination.to_string_lossy().into_owned())
}

#[derive(Deserialize, Serialize, Type)]
pub struct ArtworkGame {
    id: u32,
    name: String,
}
#[derive(Deserialize, Serialize, Type)]
pub struct ArtworkChoice {
    url: String,
    thumb: String,
    width: u32,
    height: u32,
}

#[derive(Deserialize)]
struct Response<T> {
    success: bool,
    data: Vec<T>,
}

async fn steamgrid_response(path: &str, key: &str) -> Result<reqwest::Response, String> {
    CLIENT
        .get(format!("https://www.steamgriddb.com/api/v2/{path}"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| {
            "Could not connect to SteamGridDB. Check your connection and try again.".into()
        })
}

async fn parse_response<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
) -> Result<Vec<T>, String> {
    match response.status().as_u16() {
        401 | 403 => Err("SteamGridDB denied access. Check your API key.".into()),
        429 => Err("SteamGridDB rate limit reached. Try again later.".into()),
        200 => {
            let result = response
                .json::<Response<T>>()
                .await
                .map_err(|_| "Invalid SteamGridDB response")?;
            if !result.success {
                return Err("SteamGridDB rejected the request.".into());
            }
            Ok(result.data)
        }
        _ => Err(format!("SteamGridDB returned {}", response.status())),
    }
}

async fn request<T: serde::de::DeserializeOwned>(path: &str) -> Result<Vec<T>, String> {
    let key = fit_launcher_integrations::credentials::steamgrid_key()?;
    let response = steamgrid_response(path, &key).await?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(vec![]);
    }
    parse_response(response).await
}

#[tauri::command]
#[specta]
pub async fn steamgrid_test_key(api_key: Option<String>) -> Result<(), String> {
    let key = match api_key {
        Some(key) => key,
        None => fit_launcher_integrations::credentials::steamgrid_key()?,
    };
    let response = steamgrid_response("search/autocomplete/Portal", key.trim()).await?;
    parse_response::<ArtworkGame>(response).await.map(|_| ())
}

#[tauri::command]
#[specta]
pub async fn artwork_search(query: String) -> Result<Vec<ArtworkGame>, String> {
    let mut url = Url::parse("https://www.steamgriddb.com/").unwrap();
    url.path_segments_mut().unwrap().push(query.trim());
    request(&format!("search/autocomplete{}", url.path())).await
}

#[tauri::command]
#[specta]
pub async fn artwork_choices(game: u32, slot: ArtworkSlot) -> Result<Vec<ArtworkChoice>, String> {
    let kind = match slot {
        ArtworkSlot::Hero => "heroes",
        ArtworkSlot::Grid => "grids",
        ArtworkSlot::Icon => "icons",
        ArtworkSlot::Logo => "logos",
    };
    request(&format!(
        "{kind}/game/{game}?types=static&nsfw=false&humor=false"
    ))
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn key_test_requires_a_successful_api_response() {
        let response = |status: u16, body: &'static str| {
            tauri::http::Response::builder()
                .status(status)
                .body(body)
                .unwrap()
                .into()
        };
        let valid = r#"{"success":true,"data":[]}"#;
        assert!(
            parse_response::<ArtworkGame>(response(200, valid))
                .await
                .is_ok()
        );
        for status in [401, 403, 404, 429, 500] {
            assert!(
                parse_response::<ArtworkGame>(response(status, valid))
                    .await
                    .is_err()
            );
        }
        for body in ["<html>", r#"{"success":false,"data":[]}"#] {
            assert!(
                parse_response::<ArtworkGame>(response(200, body))
                    .await
                    .is_err()
            );
        }
    }

    #[test]
    fn rejects_untrusted_artwork_hosts() {
        for url in [
            "http://cdn2.steamgriddb.com/grid.png",
            "https://cdn2.steamgriddb.com.example.com/grid.png",
            "https://imageban.ru@localhost/image.png",
            "file:///image.png",
        ] {
            let url = Url::parse(url).unwrap();
            assert!(!allowed(&url, true) && !allowed(&url, false));
        }
        assert!(allowed(
            &Url::parse("https://cdn2.steamgriddb.com/grid/a.png").unwrap(),
            true
        ));
        assert!(allowed(
            &Url::parse("https://i2.imageban.ru/out/cover.jpg").unwrap(),
            false
        ));
    }

    #[test]
    fn saves_multi_size_ico_as_full_resolution_png() {
        use image::codecs::ico::{IcoEncoder, IcoFrame};
        let frames = [16, 256].map(|size| {
            let pixels = vec![128; (size * size * 4) as usize];
            IcoFrame::as_png(&pixels, size, size, image::ExtendedColorType::Rgba8).unwrap()
        });
        let mut bytes = Vec::new();
        IcoEncoder::new(&mut bytes).encode_images(&frames).unwrap();
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = dir.join("icon.png");
        save(&path, bytes).unwrap();
        let saved = fs::read(&path).unwrap();
        assert_eq!(
            image::guess_format(&saved).unwrap(),
            image::ImageFormat::Png
        );
        let icon = image::load_from_memory(&saved).unwrap().to_rgba8();
        assert_eq!(icon.dimensions(), (256, 256));
        assert_eq!(icon.get_pixel(0, 0).0, [128; 4]);
        fs::remove_dir_all(dir).unwrap();
    }

    fn png(width: u32) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(width, 2)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        bytes.into_inner()
    }

    #[test]
    fn overrides_and_exports_are_independent_of_defaults() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let output = dir.join("export");
        assert!(export(&dir, &output, "Game", "local://a").is_err());
        save(&dir.join("cover.png"), png(1)).unwrap();
        save(&dir.join("screenshot.png"), png(2)).unwrap();
        for name in ["grid", "hero", "icon", "logo"] {
            save(&dir.join(format!("{name}.png")), png(3)).unwrap();
        }
        let grid = dir.join("grid.png");
        save(&grid, png(4)).unwrap();
        assert!(save(&grid, vec![1, 2, 3]).is_err());
        export(&dir, &output, "Game", "local://a").unwrap();
        let data: serde_json::Value =
            serde_json::from_slice(&fs::read(output.join("artwork.json")).unwrap()).unwrap();
        assert_eq!(data["artwork"].as_object().unwrap().len(), 4);
        assert_eq!(
            image::image_dimensions(output.join("grid.png")).unwrap(),
            (4, 2)
        );
        fs::remove_file(grid).unwrap();
        fs::remove_file(dir.join("hero.png")).unwrap();
        let reset = dir.join("reset");
        export(&dir, &reset, "Game", "local://a").unwrap();
        assert_eq!(
            image::image_dimensions(reset.join("grid.png")).unwrap(),
            (1, 2)
        );
        assert_eq!(
            image::image_dimensions(reset.join("hero.png")).unwrap(),
            (2, 2)
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
