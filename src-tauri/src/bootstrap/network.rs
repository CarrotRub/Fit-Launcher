use fit_launcher_config::client::dns::CUSTOM_DNS_CLIENT;
use specta::specta;
use std::time::Duration;
use tokio::sync::OnceCell;

static OFFLINE: OnceCell<bool> = OnceCell::const_new();

async fn catalog_unavailable(request: reqwest::RequestBuilder, timeout: Duration) -> bool {
    !request
        .timeout(timeout)
        .send()
        .await
        .is_ok_and(|response| response.status().is_success())
}

#[tauri::command]
#[specta]
pub async fn started_offline() -> bool {
    *OFFLINE
        .get_or_init(|| async {
            let request = CUSTOM_DNS_CLIENT
                .read()
                .await
                .get("https://fitgirl-repacks.site/sitemap_index.xml");
            catalog_unavailable(request, Duration::from_secs(3)).await
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stalled_catalog_starts_offline() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let request = client.get(format!("http://{}", listener.local_addr().unwrap()));
        assert!(catalog_unavailable(request, Duration::from_millis(50)).await);
    }
}
