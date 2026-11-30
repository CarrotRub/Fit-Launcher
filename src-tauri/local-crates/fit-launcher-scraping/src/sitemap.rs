//! Sitemap downloading and parsing.
//!
//! Downloads sitemaps from FitGirl Repacks and stores game URLs directly in the games table.

use std::time::Duration;

use fit_launcher_config::client::dns::CUSTOM_DNS_CLIENT;
use regex::Regex;
use reqwest::Client;
use scraper::{Html, Selector};
use tauri::AppHandle;
use tracing::{info, warn};

use crate::db::{self, SearchIndexEntry};
use crate::errors::ScrapingError;

const BASE_URL: &str = "https://fitgirl-repacks.site/sitemap_index.xml";
const MAX_CONCURRENT: usize = 4;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);

/// Download all sitemaps and store game URLs in the games table.
pub async fn download_all_sitemaps(app: &AppHandle) -> Result<(), ScrapingError> {
    let client = CUSTOM_DNS_CLIENT.read().await.clone();
    let sitemap_index = fetch_sitemap(&client, BASE_URL).await?;

    let re = Regex::new(r"https://fitgirl-repacks\.site/post-sitemap(?:\d*)\.xml")?;
    let mut urls: Vec<String> = re
        .find_iter(&sitemap_index)
        .map(|m| m.as_str().to_string())
        .collect();

    urls.sort_by(|a, b| b.cmp(a)); // Reverse order: newest sitemaps first
    urls.dedup();

    if urls.is_empty() {
        return Err(ScrapingError::GeneralError(
            "The sitemap index did not contain any game sitemaps.".into(),
        ));
    }

    info!("Found {} sitemap files to process", urls.len());

    // Open database connection
    let conn = db::open_connection(app)?;

    // Check how many games we already have
    let existing_count = db::get_game_count(&conn)?;
    info!("Database has {} existing games", existing_count);

    // Process sitemaps concurrently
    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT));
    let mut tasks = Vec::new();

    for sitemap_url in urls {
        let client = client.clone();
        let permit = sem.clone().acquire_owned().await?;
        let app_clone = app.clone();

        tasks.push(tokio::task::spawn(async move {
            let _permit = permit;
            let result = async {
                let entries = download_and_parse_sitemap(&client, &sitemap_url).await?;
                let source = extract_filename(&sitemap_url);
                let stubs: Vec<_> = entries
                    .into_iter()
                    .map(|entry| {
                        (
                            db::hash_url(&entry.href),
                            entry.href,
                            entry.slug,
                            entry.title,
                        )
                    })
                    .collect();
                let conn = db::open_connection(&app_clone)?;
                let count = db::batch_insert_sitemap_stubs(&conn, &stubs, Some(&source))?;
                info!("Added {count} games from {source}");
                Ok::<_, ScrapingError>(())
            }
            .await;
            if let Err(ref error) = result {
                warn!("Failed to process {sitemap_url}: {error}");
            }
            result
        }));
    }

    let mut downloaded = false;
    let mut first_error = None;
    for result in futures::future::join_all(tasks).await {
        match result {
            Ok(Ok(())) => downloaded = true,
            Ok(Err(error)) => {
                first_error.get_or_insert(error);
            }
            Err(error) => {
                first_error.get_or_insert(ScrapingError::GeneralError(error.to_string()));
            }
        }
    }
    if !downloaded && let Some(error) = first_error {
        return Err(error);
    }

    // Log final count
    let final_count = db::get_game_count(&conn)?;
    info!(
        "Sitemap download complete. Total games in database: {}",
        final_count
    );

    Ok(())
}

async fn fetch_sitemap(client: &Client, url: &str) -> Result<String, ScrapingError> {
    fn request_error(error: reqwest::Error) -> ScrapingError {
        if let Some(status) = error.status() {
            ScrapingError::HttpStatusCodeError(status.to_string())
        } else if error.is_timeout() {
            ScrapingError::TimeoutError(error.to_string())
        } else {
            ScrapingError::from(error)
        }
    }

    client
        .get(url)
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(request_error)?
        .text()
        .await
        .map_err(request_error)
}

/// Download and parse a sitemap XML file, returning extracted game URLs.
async fn download_and_parse_sitemap(
    client: &Client,
    url: &str,
) -> Result<Vec<SearchIndexEntry>, ScrapingError> {
    let content = fetch_sitemap(client, url).await?;
    let entries = parse_sitemap_content(&content)?;
    if entries.is_empty() {
        return Err(ScrapingError::GeneralError(format!(
            "The sitemap at {url} did not contain any game URLs."
        )));
    }
    Ok(entries)
}

/// Parse sitemap XML content and extract game URLs.
fn parse_sitemap_content(content: &str) -> Result<Vec<SearchIndexEntry>, ScrapingError> {
    let doc = Html::parse_document(content);

    let url_selector =
        Selector::parse("url").map_err(|e| ScrapingError::SelectorError(format!("{:?}", e)))?;
    let loc_selector =
        Selector::parse("loc").map_err(|e| ScrapingError::SelectorError(format!("{:?}", e)))?;

    let mut entries = Vec::new();

    for url_node in doc.select(&url_selector) {
        if let Some(loc_node) = url_node.select(&loc_selector).next() {
            let url_text = loc_node.text().collect::<String>().trim().to_string();
            if !url_text.is_empty()
                && let Some((slug, title)) = extract_slug_and_title(&url_text)
            {
                entries.push(SearchIndexEntry {
                    slug,
                    title,
                    href: url_text,
                });
            }
        }
    }

    Ok(entries)
}

fn extract_filename(url: &str) -> String {
    url.split('/')
        .next_back()
        .unwrap_or("unknown.xml")
        .to_string()
}

/// Extract slug and title from a game URL.
pub fn extract_slug_and_title(url: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = url.split('/').collect();

    if parts.len() >= 4 {
        let slug = parts[3].to_string();
        if slug.is_empty() {
            return None;
        }

        let title = slug
            .replace('-', " ")
            .split_whitespace()
            .map(|word| {
                let mut chars = word.chars();
                match chars.next() {
                    None => String::new(),
                    Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                }
            })
            .collect::<Vec<String>>()
            .join(" ");

        return Some((slug, title));
    }
    None
}

/// Build search index (FTS) from the games table.
pub async fn build_search_index(app: &AppHandle) -> Result<(), ScrapingError> {
    let start = std::time::Instant::now();
    let app_clone = app.clone();

    tokio::task::spawn_blocking(move || -> Result<(), ScrapingError> {
        let conn = db::open_connection(&app_clone)?;

        // Get all games from database
        let entries = db::get_all_games_for_search(&conn)?;

        if entries.is_empty() {
            return Err(ScrapingError::EmptySearchCatalog(
                "The game catalog is empty. Restart Fit Launcher to sync it again.".into(),
            ));
        }

        info!("Building search index from {} games", entries.len());

        // Initialize FTS and insert entries
        db::replace_fts_entries(&conn, &entries)?;

        info!("Search index built in {:?}", start.elapsed());
        Ok(())
    })
    .await
    .map_err(|e| ScrapingError::IOError(e.to_string()))??;

    Ok(())
}
