//! Tauri commands for scraping operations.
//!
//! These are thin adapters that delegate to core logic modules.

use futures::{StreamExt as _, stream};
use specta::specta;
use std::time::Instant;
use tauri::AppHandle;
use tracing::info;

use crate::db::{self, SearchResult};
use crate::discovery::try_high_res_img;
use crate::errors::ScrapingError;
use crate::parser::parse_game_from_article;
use crate::structs::Game;

// ============================================================================
// Game Data Commands
// ============================================================================

#[tauri::command]
#[specta]
pub fn get_newly_added_games(app: AppHandle) -> Result<Vec<Game>, ScrapingError> {
    let conn = db::open_connection(&app)?;
    db::get_games_by_category(&conn, "newly_added")
}

#[tauri::command]
#[specta]
pub fn clear_game_cache(app: AppHandle) -> Result<(), ScrapingError> {
    let conn = db::open_connection(&app)?;
    db::clear_game_cache(&conn)?;
    info!("Game cache cleared");
    Ok(())
}

#[tauri::command]
#[specta]
pub fn get_popular_games(app: AppHandle) -> Result<Vec<Game>, ScrapingError> {
    let conn = db::open_connection(&app)?;
    db::get_games_by_category(&conn, "popular")
}

#[tauri::command]
#[specta]
pub fn get_recently_updated_games(app: AppHandle) -> Result<Vec<Game>, ScrapingError> {
    let conn = db::open_connection(&app)?;
    db::get_games_by_category(&conn, "recently_updated")
}

#[tauri::command]
#[specta]
pub fn get_discovery_games(app: AppHandle) -> Result<Vec<Game>, ScrapingError> {
    let conn = db::open_connection(&app)?;
    db::get_games_by_category(&conn, "discovery")
}

#[tauri::command]
#[specta]
pub fn get_singular_game_local(app: AppHandle, url: &str) -> Result<Game, ScrapingError> {
    let conn = db::open_connection(&app)?;
    let url_hash = db::hash_url(url);

    match db::get_game_by_hash(&conn, url_hash)? {
        Some(game) => Ok(game),
        None => Err(ScrapingError::IOError(format!(
            "Game not found in cache: {}",
            url
        ))),
    }
}

// ============================================================================
// Scraping Commands
// ============================================================================

/// unique 16 bytes text ID for a game URL
#[tauri::command]
#[specta]
pub fn hash_url(url: &str) -> String {
    let hash = db::hash_url(url) as u64;
    format!("{hash:016x}")
}

#[tauri::command]
#[specta]
pub async fn get_singular_game_info(
    app: tauri::AppHandle,
    game_link: String,
) -> Result<(), ScrapingError> {
    use fit_launcher_config::client::dns::CUSTOM_DNS_CLIENT;
    use scraper::Html;

    let start_time = Instant::now();
    let url = game_link.clone();
    let url_hash = db::hash_url(&url);

    let conn = db::open_connection(&app)?;

    // Clean up expired cache entries (24 hours)
    const CACHE_EXPIRY_SECS: i64 = 60 * 60 * 24;
    if let Ok(deleted) = db::cleanup_expired_games(&conn, CACHE_EXPIRY_SECS)
        && deleted > 0
    {
        info!("Cleaned up {} expired game cache entries", deleted);
    }

    // Check if we have a valid cached version
    if db::is_game_cache_valid(&conn, url_hash, CACHE_EXPIRY_SECS)? {
        info!("Using cached game info for {}", url_hash);
        return Ok(());
    }

    // Fetch fresh data
    let response = CUSTOM_DNS_CLIENT
        .read()
        .await
        .get(&url)
        .send()
        .await
        .map_err(|e| ScrapingError::HttpStatusCodeError(e.to_string()))?;

    let body = response
        .text()
        .await
        .map_err(|e| ScrapingError::HttpStatusCodeError(e.to_string()))?;

    let mut game = tokio::task::spawn_blocking(move || -> Result<Game, ScrapingError> {
        let doc = Html::parse_document(&body);
        let article = doc
            .select(&scraper::Selector::parse("article").unwrap())
            .next()
            .ok_or(ScrapingError::ArticleNotFound(game_link))?;
        Ok(parse_game_from_article(article))
    })
    .await
    .unwrap()?;

    // Try enhance image quality
    game.secondary_images = stream::iter(game.secondary_images.clone())
        .map(|s| async move { try_high_res_img(&s).await })
        .buffer_unordered(5)
        .collect::<Vec<_>>()
        .await;

    // Write to cache
    db::upsert_game(&conn, url_hash, &game)?;

    info!(
        "Game data cached for {} in {:#?}",
        url_hash,
        start_time.elapsed()
    );

    Ok(())
}

// ============================================================================
// Search Commands
// ============================================================================

#[tauri::command]
#[specta]
pub async fn rebuild_search_index(app: AppHandle) -> Result<(), ScrapingError> {
    crate::sitemap::build_search_index(&app).await
}

#[tauri::command]
#[specta]
pub fn get_search_index_path_cmd(app: AppHandle) -> String {
    db::get_db_path(&app).to_string_lossy().to_string()
}

#[tauri::command]
#[specta]
pub async fn query_search_index(
    app: AppHandle,
    query: String,
) -> Result<Vec<SearchResult>, ScrapingError> {
    let db_path = db::get_db_path(&app);

    if !db_path.exists() {
        return Err(ScrapingError::IOError(format!(
            "Search database not found at {}",
            db_path.display()
        )));
    }

    tokio::task::spawn_blocking(move || {
        let conn = db::open_connection_at(&db_path)?;
        db::query_fts(&conn, &query, 25)
    })
    .await
    .map_err(|e| ScrapingError::IOError(e.to_string()))?
}

#[derive(serde::Deserialize)]
struct CoverPost {
    slug: String,
    content: CoverContent,
}

#[derive(serde::Deserialize)]
struct CoverContent {
    rendered: String,
}

fn cover_urls(posts: Vec<CoverPost>, requested: &[String]) -> Vec<(String, String)> {
    let images = scraper::Selector::parse("img[src]").unwrap();
    posts
        .into_iter()
        .filter_map(|post| {
            if !requested.contains(&post.slug) {
                return None;
            }
            let doc = scraper::Html::parse_fragment(&post.content.rendered);
            let src = doc.select(&images).find_map(|img| {
                let src = img.value().attr("src")?;
                let src = src
                    .strip_prefix("https://i0.wp.com/")
                    .map(|path| format!("https://{}", path.split('?').next().unwrap_or_default()))
                    .unwrap_or_else(|| src.to_owned());
                let url = reqwest::Url::parse(&src).ok()?;
                let host = url.host_str()?;
                ((host.ends_with(".imageban.ru") && url.path().starts_with("/out/"))
                    || ((host.ends_with(".fastpic.ru") || host.ends_with(".fastpic.org"))
                        && url.path().starts_with("/big/")))
                .then_some(src)
            })?;
            Some((post.slug, src))
        })
        .collect()
}

// Resolve missing cover metadata in one request. The client fetches only thumbnails.
#[tauri::command]
#[specta]
pub async fn search_cover_urls(
    app: AppHandle,
    slugs: Vec<String>,
) -> Result<Vec<(String, String)>, ScrapingError> {
    use fit_launcher_config::client::dns::CUSTOM_DNS_CLIENT;
    if slugs.is_empty()
        || slugs.len() > 10
        || slugs
            .iter()
            .any(|s| s.is_empty() || s.len() > 200 || s.contains(','))
    {
        return Err(ScrapingError::GeneralError("Invalid cover batch".into()));
    }
    let client = CUSTOM_DNS_CLIENT.read().await.clone();
    let posts = client
        .get("https://fitgirl-repacks.site/wp-json/wp/v2/posts")
        .query(&[
            ("slug", slugs.join(",").as_str()),
            ("_fields", "slug,content.rendered"),
        ])
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await?
        .error_for_status()?
        .json::<Vec<CoverPost>>()
        .await?;
    let path = db::get_db_path(&app);
    tokio::task::spawn_blocking(move || {
        let covers = cover_urls(posts, &slugs);
        if let Ok(conn) = db::open_connection_at(&path) {
            for (slug, src) in &covers {
                if let Err(err) = conn.execute(
                    "UPDATE games SET img = ?1 WHERE href = ?2 AND (img IS NULL OR img = '')",
                    rusqlite::params![src, format!("https://fitgirl-repacks.site/{slug}/")],
                ) {
                    tracing::warn!("Could not cache search cover metadata: {err}");
                }
            }
        }
        covers
    })
    .await
    .map_err(|err| ScrapingError::IOError(err.to_string()))
}

#[cfg(test)]
mod cover_tests {
    use super::*;

    #[test]
    fn resolves_only_requested_covers() {
        let posts = ["first", "other"].map(|slug| CoverPost {
            slug: slug.into(),
            content: CoverContent { rendered: "<img src='https://i0.wp.com/i2.imageban.ru/out/2022/11/23/cover.jpg?resize=150%2C200'>".into() },
        });
        assert_eq!(
            cover_urls(posts.into(), &["first".into()]),
            vec![(
                "first".into(),
                "https://i2.imageban.ru/out/2022/11/23/cover.jpg".into()
            )]
        );
    }
}
