//! Full-text search implementation using SQLite FTS5.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::errors::ScrapingError;

#[derive(Debug, Serialize, Deserialize, Type, Clone)]
pub struct SearchIndexEntry {
    pub slug: String,
    pub title: String,
    pub href: String,
}

/// Replace the index in one transaction so searches can keep using the previous index.
pub fn replace_fts_entries(
    conn: &Connection,
    entries: &[SearchIndexEntry],
) -> Result<(), ScrapingError> {
    let tx = conn.unchecked_transaction()?;
    tx.execute_batch(
        r#"
        CREATE VIRTUAL TABLE IF NOT EXISTS games_fts USING fts5(
            slug,
            title,
            href,
            tokenize = 'porter unicode61'
        );
        DELETE FROM games_fts;
        "#,
    )?;

    {
        let mut stmt =
            tx.prepare("INSERT INTO games_fts (slug, title, href) VALUES (?1, ?2, ?3)")?;

        for entry in entries {
            stmt.execute(params![&entry.slug, &entry.title, &entry.href])?;
        }
    }

    tx.commit()?;
    Ok(())
}

#[derive(Debug, Serialize, Type)]
pub struct SearchResult {
    pub slug: String,
    pub title: String,
    pub href: String,
    pub img: Option<String>,
}

/// Query the FTS index using BM25 ranking.
pub fn query_fts(
    conn: &Connection,
    query: &str,
    limit: usize,
) -> Result<Vec<SearchResult>, ScrapingError> {
    let fts_query = query
        .split_whitespace()
        .filter(|term| term.chars().any(char::is_alphanumeric))
        .map(|term| format!(r#""{}"*"#, term.replace('"', r#""""#)))
        .collect::<Vec<_>>()
        .join(" ");
    if fts_query.is_empty() {
        return Ok(Vec::new());
    }

    let mut stmt = conn.prepare(
        "SELECT games_fts.slug, games_fts.title, games_fts.href, games.img
         FROM games_fts LEFT JOIN games ON games.href = games_fts.href
         WHERE games_fts MATCH ?1
         ORDER BY games_fts.rank
         LIMIT ?2",
    )?;

    let results = stmt
        .query_map(params![&fts_query, limit as i64], |row| {
            Ok(SearchResult {
                slug: row.get(0)?,
                title: row.get(1)?,
                href: row.get(2)?,
                img: row.get(3)?,
            })
        })?
        .filter_map(|r| r.ok())
        .collect();

    Ok(results)
}

/// Get all games as search index entries (for building FTS from games table).
pub fn get_all_games_for_search(conn: &Connection) -> Result<Vec<SearchIndexEntry>, ScrapingError> {
    let mut stmt = conn.prepare("SELECT slug, title, href FROM games ORDER BY title")?;

    let entries = stmt
        .query_map([], |row| {
            Ok(SearchIndexEntry {
                slug: row.get(0)?,
                title: row.get(1)?,
                href: row.get(2)?,
            })
        })?
        .filter_map(|r| r.ok())
        .collect();

    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_user_input_as_literal_prefixes() {
        let conn = Connection::open_in_memory().unwrap();
        let entries = [SearchIndexEntry {
            slug: "titanfall-2".into(),
            title: "Titanfall 2".into(),
            href: "https://example.test/titanfall-2/".into(),
        }];
        replace_fts_entries(&conn, &entries).unwrap();
        conn.execute_batch("CREATE TABLE games (href TEXT PRIMARY KEY, img TEXT)")
            .unwrap();
        assert!(query_fts(&conn, "titan 2", 25).unwrap()[0].img.is_none());
        conn.execute(
            "INSERT INTO games VALUES (?1, 'cover.jpg')",
            [&entries[0].href],
        )
        .unwrap();
        assert_eq!(
            query_fts(&conn, "titan 2", 25).unwrap()[0].img.as_deref(),
            Some("cover.jpg")
        );
        assert_eq!(query_fts(&conn, "Titanfall: \"2\"", 25).unwrap().len(), 1);
        assert!(query_fts(&conn, r#""!*"#, 25).unwrap().is_empty());

        replace_fts_entries(&conn, &[]).unwrap();
        assert!(query_fts(&conn, "titan", 25).unwrap().is_empty());
    }
}
