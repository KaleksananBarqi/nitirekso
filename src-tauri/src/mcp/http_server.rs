use super::audit::{McpAuditLog, McpSource};
use super::config::McpLocalConfig;
use super::core::handle_json_rpc;
use super::tools::ToolExecutionContext;
use crate::db::DbState;
use crate::vault::VaultState;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
#[cfg(test)]
use rusqlite::Connection;
use serde_json::json;
use std::sync::{Arc, Mutex, RwLock};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Manager};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tower_http::limit::RequestBodyLimitLayer;

pub const MAX_MCP_BODY_BYTES: usize = 256 * 1024;

/// Sumber koneksi DB untuk server HTTP (Tauri di runtime, SQLite in-memory di test).
#[derive(Clone)]
pub enum McpToolBackend {
    Tauri(AppHandle),
    #[cfg(test)]
    Memory(Arc<Mutex<Connection>>),
}

#[derive(Clone)]
pub struct LocalServerState {
    pub port: u16,
    pub config: Arc<RwLock<McpLocalConfig>>,
    pub auth_token: Arc<RwLock<String>>,
    pub audit: Arc<Mutex<McpAuditLog>>,
    pub backend: McpToolBackend,
}

pub struct LocalServerHandle {
    pub port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
    task: Option<JoinHandle<()>>,
}

impl LocalServerHandle {
    pub fn shutdown(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

impl Drop for LocalServerHandle {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn is_valid_host(host: &str, expected_port: u16) -> bool {
    let normalized = host.trim().to_ascii_lowercase();
    normalized == format!("127.0.0.1:{}", expected_port)
        || normalized == format!("localhost:{}", expected_port)
}

fn is_valid_origin(origin: &str) -> bool {
    let normalized = origin.trim().to_ascii_lowercase();
    if normalized == "tauri://localhost" || normalized == "https://tauri.localhost" {
        return true;
    }
    let Some(rest) = normalized.strip_prefix("http://") else {
        return false;
    };
    // Pastikan tidak ada path dan authority tepat loopback tanpa suffix domain seperti localhost.evil.com
    let authority = rest.split('/').next().unwrap_or("");
    if rest.contains('/') || rest.contains('?') || rest.contains('#') {
        return false;
    }
    if authority == "127.0.0.1" || authority == "localhost" {
        return true;
    }
    if let Some(port_str) = authority.strip_prefix("127.0.0.1:") {
        return !port_str.is_empty() && port_str.bytes().all(|b| b.is_ascii_digit());
    }
    if let Some(port_str) = authority.strip_prefix("localhost:") {
        return !port_str.is_empty() && port_str.bytes().all(|b| b.is_ascii_digit());
    }
    false
}

/// Verifikasi Bearer token secara constant-time untuk mencegah timing attack.
pub fn verify_bearer_token_constant_time(expected: &str, auth_header: &str) -> bool {
    let Some(provided) = auth_header
        .trim()
        .strip_prefix("Bearer ")
        .or_else(|| auth_header.trim().strip_prefix("bearer "))
    else {
        return false;
    };
    let a = expected.as_bytes();
    let b = provided.trim().as_bytes();
    if a.is_empty() || a.len() != b.len() {
        return false;
    }
    a.ct_eq(b).into()
}

async fn handle_health() -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "server": "nitirekso-mcp",
            "version": env!("CARGO_PKG_VERSION")
        })),
    )
        .into_response()
}

async fn handle_mcp_post(
    State(state): State<LocalServerState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // 1. Validasi Host header (anti DNS rebinding)
    let host_ok = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(|h| is_valid_host(h, state.port))
        .unwrap_or(false);
    if !host_ok {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Host tidak diizinkan." })),
        )
            .into_response();
    }

    // 2. Validasi Origin header bila dikirim oleh browser/webview
    if let Some(origin_val) = headers.get(header::ORIGIN) {
        let origin_ok = origin_val
            .to_str()
            .ok()
            .map(is_valid_origin)
            .unwrap_or(false);
        if !origin_ok {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Origin tidak diizinkan." })),
            )
                .into_response();
        }
    }

    // 3. Validasi Bearer token constant-time
    let expected_token = state
        .auth_token
        .read()
        .map(|g| g.clone())
        .unwrap_or_default();
    let token_ok = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .map(|h| verify_bearer_token_constant_time(&expected_token, h))
        .unwrap_or(false);
    if !token_ok {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Token Bearer tidak valid atau tidak ada." })),
        )
            .into_response();
    }

    let raw_body = match std::str::from_utf8(&body) {
        Ok(s) => s.to_string(),
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Body permintaan harus UTF-8 valid." })),
            )
                .into_response();
        }
    };

    let (mask_usd, allow_write) = state
        .config
        .read()
        .map(|c| (c.mask_usd, c.allow_write))
        .unwrap_or((true, false));

    let audit = state.audit.clone();
    let backend = state.backend.clone();

    let result = tokio::task::spawn_blocking(move || match backend {
        McpToolBackend::Tauri(app_handle) => {
            let db = app_handle.state::<DbState>();
            let vault = app_handle.state::<VaultState>();
            let ctx = ToolExecutionContext {
                conn: &db.conn,
                vault: Some(&vault),
                app_handle: Some(&app_handle),
                mask_usd,
                allow_write,
            };
            handle_json_rpc(&ctx, &audit, McpSource::Local, &raw_body)
        }
        #[cfg(test)]
        McpToolBackend::Memory(conn) => {
            let ctx = ToolExecutionContext {
                conn: &conn,
                vault: None,
                app_handle: None,
                mask_usd,
                allow_write,
            };
            handle_json_rpc(&ctx, &audit, McpSource::Local, &raw_body)
        }
    })
    .await;

    match result {
        Ok(core_resp) => {
            let status = StatusCode::from_u16(core_resp.http_status).unwrap_or(StatusCode::OK);
            match core_resp.body {
                Some(json_val) => (status, Json(json_val)).into_response(),
                None => status.into_response(),
            }
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Gagal mengeksekusi permintaan MCP." })),
        )
            .into_response(),
    }
}

pub fn build_router(state: LocalServerState) -> Router {
    Router::new()
        .route("/health", get(handle_health))
        .route("/mcp", post(handle_mcp_post))
        .layer(RequestBodyLimitLayer::new(MAX_MCP_BODY_BYTES))
        .with_state(state)
}

/// Menyalakan server HTTP lokal MCP yang terikat ketat ke `127.0.0.1:<port>`.
pub async fn start_local_server(
    port: u16,
    config: Arc<RwLock<McpLocalConfig>>,
    auth_token: Arc<RwLock<String>>,
    audit: Arc<Mutex<McpAuditLog>>,
    backend: McpToolBackend,
) -> Result<LocalServerHandle, String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|e| format!("Gagal mengikat port 127.0.0.1:{}: {}", port, e))?;
    let bound_port = listener
        .local_addr()
        .map_err(|e| format!("Gagal membaca alamat lokal server MCP: {}", e))?
        .port();

    let state = LocalServerState {
        port: bound_port,
        config,
        auth_token,
        audit,
        backend,
    };
    let router = build_router(state);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    let task = tokio::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(err) = server.await {
            log::warn!("[mcp:http] Server lokal berhenti dengan error: {}", err);
        }
    });

    Ok(LocalServerHandle {
        port: bound_port,
        shutdown_tx: Some(shutdown_tx),
        task: Some(task),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;

    async fn spawn_test_server(token: &str) -> (LocalServerHandle, reqwest::Client, String) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let cfg = Arc::new(RwLock::new(McpLocalConfig::default()));
        let tok = Arc::new(RwLock::new(token.to_string()));
        let audit = Arc::new(Mutex::new(McpAuditLog::new()));
        let handle = start_local_server(
            0,
            cfg,
            tok,
            audit,
            McpToolBackend::Memory(Arc::new(Mutex::new(conn))),
        )
        .await
        .unwrap();
        let base = format!("http://127.0.0.1:{}", handle.port);
        let client = reqwest::Client::new();
        (handle, client, base)
    }

    #[tokio::test]
    async fn test_http_server_security_gates() {
        let token = "a".repeat(64);
        let (mut handle, client, base) = spawn_test_server(&token).await;

        // 1. /health -> 200 tanpa token
        let health = client.get(format!("{}/health", base)).send().await.unwrap();
        assert_eq!(health.status(), StatusCode::OK);
        let health_json: serde_json::Value = health.json().await.unwrap();
        assert_eq!(health_json["ok"], true);

        let init_body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;

        // 2. Tanpa token -> 401
        let no_auth = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .body(init_body)
            .send()
            .await
            .unwrap();
        assert_eq!(no_auth.status(), StatusCode::UNAUTHORIZED);

        // 3. Token salah -> 401
        let bad_auth = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", "b".repeat(64)))
            .body(init_body)
            .send()
            .await
            .unwrap();
        assert_eq!(bad_auth.status(), StatusCode::UNAUTHORIZED);

        // 4. Origin jahat -> 403
        let evil_origin = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .header("origin", "https://evil.example")
            .header("authorization", format!("Bearer {}", token))
            .body(init_body)
            .send()
            .await
            .unwrap();
        assert_eq!(evil_origin.status(), StatusCode::FORBIDDEN);

        // 5. Origin subdomain palsu localhost.evil.example -> 403
        let spoof_origin = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .header("origin", "http://localhost.evil.example")
            .header("authorization", format!("Bearer {}", token))
            .body(init_body)
            .send()
            .await
            .unwrap();
        assert_eq!(spoof_origin.status(), StatusCode::FORBIDDEN);

        // 6. Host header jahat -> 403
        let bad_host = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .header("host", "evil.example:47850")
            .header("authorization", format!("Bearer {}", token))
            .body(init_body)
            .send()
            .await
            .unwrap();
        assert_eq!(bad_host.status(), StatusCode::FORBIDDEN);

        // 7. Body > 256 KB -> 413
        let huge_body = "x".repeat(MAX_MCP_BODY_BYTES + 128);
        let too_large = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", token))
            .body(huge_body)
            .send()
            .await
            .unwrap();
        assert_eq!(too_large.status(), StatusCode::PAYLOAD_TOO_LARGE);

        // 8. Token valid + Origin lokal -> 200
        let ok = client
            .post(format!("{}/mcp", base))
            .header("content-type", "application/json")
            .header("origin", "http://localhost:5173")
            .header("authorization", format!("Bearer {}", token))
            .body(init_body)
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        let ok_json: serde_json::Value = ok.json().await.unwrap();
        assert_eq!(ok_json["jsonrpc"], "2.0");
        assert_eq!(ok_json["id"], 1);

        handle.shutdown();
    }
}
