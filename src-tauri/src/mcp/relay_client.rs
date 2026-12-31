use super::audit::{McpAuditLog, McpAuditStatus, McpSource};
use super::config::McpLocalConfig;
use super::core::handle_json_rpc;
use super::http_server::McpToolBackend;
use super::tools::ToolExecutionContext;
use super::RelayState;
use crate::db::DbState;
use crate::vault::VaultState;
use futures_util::{SinkExt, StreamExt};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;
use tauri::Manager;
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;

pub const TOKEN_HASH_HEADER: &str = "X-Nitirekso-Token-Hash";
pub const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);
pub const MAX_BACKOFF_MS: u64 = 30_000;
const CLOSE_FLUSH_TIMEOUT: Duration = Duration::from_secs(2);
const RELAY_ID_MAX_LEN: usize = 128;

pub type StatusCallback = Arc<dyn Fn() + Send + Sync>;

/// Parameter untuk menyalakan client WebSocket outbound menuju Managed Relay.
pub struct RelayClientParams {
    pub effective_relay_url: String,
    pub relay_id: String,
    pub config: Arc<RwLock<McpLocalConfig>>,
    pub auth_token: Arc<RwLock<String>>,
    pub audit: Arc<Mutex<McpAuditLog>>,
    pub backend: McpToolBackend,
    pub relay_state: Arc<RwLock<RelayState>>,
    pub last_error: Arc<RwLock<Option<String>>>,
    pub generation: Arc<AtomicU64>,
    pub my_generation: u64,
    pub on_status_change: StatusCallback,
}

/// Pegangan lifecycle untuk menghentikan task WebSocket relay secara bersih.
pub struct RelayClientHandle {
    pub shutdown_tx: Option<oneshot::Sender<()>>,
    pub task: Option<JoinHandle<()>>,
}

impl RelayClientHandle {
    /// Mengirim sinyal shutdown agar task mengirim frame WebSocket Close sebelum keluar.
    pub fn signal_shutdown(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }

    /// Mengirim sinyal shutdown lalu menunggu task berhenti secara bersih (dengan timeout).
    pub async fn shutdown_and_wait(&mut self) {
        self.signal_shutdown();
        if let Some(task) = self.task.take() {
            if tokio::time::timeout(CLOSE_FLUSH_TIMEOUT + Duration::from_secs(1), task)
                .await
                .is_err()
            {
                log::warn!("[mcp:relay] Timeout menunggu task WebSocket relay berhenti.");
            }
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RelayIncomingFrame {
    #[serde(rename = "type")]
    frame_type: String,
    correlation_id: Option<String>,
    bearer_token: Option<String>,
    body: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RelayOutgoingFrame {
    #[serde(rename = "type")]
    frame_type: &'static str,
    correlation_id: String,
    status: u16,
    content_type: &'static str,
    body: String,
}

/// Menghitung SHA-256 lowercase hex (64 karakter) dari token mentah.
pub fn compute_token_hash(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

fn is_valid_relay_id(relay_id: &str) -> bool {
    if relay_id.is_empty() || relay_id.len() > RELAY_ID_MAX_LEN {
        return false;
    }
    relay_id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Membangun URL WebSocket relay (`wss://` atau `ws://`) ke `/connect/<relay_id>`.
pub fn build_ws_connect_url(effective_relay_url: &str, relay_id: &str) -> Result<String, String> {
    let id = relay_id.trim();
    if !is_valid_relay_id(id) {
        return Err("Relay ID tidak valid (hanya huruf, angka, '-', '_').".to_string());
    }

    let trimmed = effective_relay_url.trim().trim_end_matches('/');
    let (ws_scheme, rest) = if trimmed.len() >= 8 && trimmed[..8].eq_ignore_ascii_case("https://") {
        ("wss://", &trimmed[8..])
    } else if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("http://") {
        ("ws://", &trimmed[7..])
    } else {
        return Err("URL relay wajib menggunakan skema https:// atau http://.".to_string());
    };

    if rest.is_empty() || rest.starts_with('/') {
        return Err("URL relay tidak memiliki host yang valid.".to_string());
    }

    Ok(format!("{}{}/connect/{}", ws_scheme, rest, id))
}

/// Menghitung durasi dasar exponential backoff sebelum jitter (maksimal 30 detik).
pub fn base_backoff_ms(attempt: u32) -> u64 {
    match attempt {
        0 => 1_000,
        1 => 2_000,
        2 => 4_000,
        3 => 8_000,
        4 => 16_000,
        _ => MAX_BACKOFF_MS,
    }
}

/// Menambahkan jitter hingga -20% agar durasi reconnect tetap di bawah batas 30 detik.
pub fn backoff_with_jitter(attempt: u32) -> Duration {
    let base = base_backoff_ms(attempt);
    let max_jitter = base / 5;
    let jitter = rand::thread_rng().gen_range(0..=max_jitter);
    Duration::from_millis((base - jitter).min(MAX_BACKOFF_MS))
}

/// Membandingkan token Bearer mentah secara constant-time untuk defense-in-depth.
pub fn verify_raw_token_constant_time(expected: &str, provided: &str) -> bool {
    let a = expected.as_bytes();
    let b = provided.as_bytes();
    if a.is_empty() || a.len() != b.len() {
        return false;
    }
    a.ct_eq(b).into()
}

fn update_status(
    params: &RelayClientParams,
    next_state: RelayState,
    next_error: Option<String>,
) {
    if params.generation.load(Ordering::SeqCst) != params.my_generation {
        return;
    }

    let mut changed = false;
    if let Ok(mut state_guard) = params.relay_state.write() {
        if *state_guard != next_state {
            *state_guard = next_state;
            changed = true;
        }
    }
    if let Ok(mut err_guard) = params.last_error.write() {
        if *err_guard != next_error {
            *err_guard = next_error;
            changed = true;
        }
    }

    if changed {
        (params.on_status_change)();
    }
}

fn build_unauthorized_frame(correlation_id: String) -> RelayOutgoingFrame {
    RelayOutgoingFrame {
        frame_type: "mcp_response",
        correlation_id,
        status: 401,
        content_type: "application/json",
        body: json!({
            "jsonrpc": "2.0",
            "id": null,
            "error": {
                "code": -32001,
                "message": "Unauthorized"
            }
        })
        .to_string(),
    }
}

fn record_unauthorized_audit(audit: &Mutex<McpAuditLog>, started: Instant) {
    if let Ok(mut log) = audit.lock() {
        log.record(
            McpSource::Relay,
            "(unauthorized)",
            McpAuditStatus::Denied,
            started.elapsed().as_millis() as u64,
            "invalid bearer token",
        );
    }
}

async fn handle_incoming_text(
    text: &str,
    params: &RelayClientParams,
    outbound_tx: &mpsc::Sender<Message>,
) {
    if text == "pong" {
        return;
    }

    let frame: RelayIncomingFrame = match serde_json::from_str(text) {
        Ok(f) => f,
        Err(_) => return,
    };

    if frame.frame_type != "mcp_request" {
        return;
    }

    let Some(correlation_id) = frame.correlation_id.filter(|id| !id.is_empty()) else {
        return;
    };

    let started = Instant::now();
    let expected_token = params
        .auth_token
        .read()
        .map(|g| g.clone())
        .unwrap_or_default();
    let token_ok = frame
        .bearer_token
        .as_deref()
        .map(|provided| verify_raw_token_constant_time(&expected_token, provided))
        .unwrap_or(false);

    if !token_ok {
        record_unauthorized_audit(&params.audit, started);
        if let Ok(json_str) = serde_json::to_string(&build_unauthorized_frame(correlation_id)) {
            let _ = outbound_tx.send(Message::Text(json_str.into())).await;
        }
        return;
    }

    let raw_body = frame.body.unwrap_or_default();
    let (mask_usd, allow_write) = params
        .config
        .read()
        .map(|c| (c.mask_usd, c.allow_write))
        .unwrap_or((true, false));

    let audit = params.audit.clone();
    let backend = params.backend.clone();
    let outbound = outbound_tx.clone();

    // Jalankan handler JSON-RPC di blocking pool agar heartbeat dan shutdown tetap responsif.
    tokio::spawn(async move {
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
                handle_json_rpc(&ctx, &audit, McpSource::Relay, &raw_body)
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
                handle_json_rpc(&ctx, &audit, McpSource::Relay, &raw_body)
            }
        })
        .await;

        let out_frame = match result {
            Ok(core_resp) => {
                let body = match core_resp.body {
                    Some(val) => serde_json::to_string(&val).unwrap_or_else(|_| "{}".to_string()),
                    None => String::new(),
                };
                RelayOutgoingFrame {
                    frame_type: "mcp_response",
                    correlation_id,
                    status: core_resp.http_status,
                    content_type: "application/json",
                    body,
                }
            }
            Err(_) => RelayOutgoingFrame {
                frame_type: "mcp_response",
                correlation_id,
                status: 500,
                content_type: "application/json",
                body: json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": {
                        "code": -32603,
                        "message": "Internal error executing MCP request"
                    }
                })
                .to_string(),
            },
        };

        if let Ok(json_str) = serde_json::to_string(&out_frame) {
            let _ = outbound.send(Message::Text(json_str.into())).await;
        }
    });
}

async fn sleep_or_shutdown(delay: Duration, shutdown_rx: &mut oneshot::Receiver<()>) -> bool {
    tokio::select! {
        _ = tokio::time::sleep(delay) => false,
        _ = &mut *shutdown_rx => true,
    }
}

async fn run_relay_loop(params: RelayClientParams, mut shutdown_rx: oneshot::Receiver<()>) {
    let ws_url = match build_ws_connect_url(&params.effective_relay_url, &params.relay_id) {
        Ok(url) => url,
        Err(err) => {
            log::warn!("[mcp:relay] URL relay tidak valid: {}", err);
            update_status(&params, RelayState::Error, Some(err));
            let _ = shutdown_rx.await;
            update_status(&params, RelayState::Disconnected, None);
            return;
        }
    };

    let mut attempt: u32 = 0;

    loop {
        if shutdown_rx.try_recv().is_ok() {
            update_status(&params, RelayState::Disconnected, None);
            return;
        }

        let token = params
            .auth_token
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();
        let token_hash = compute_token_hash(&token);

        let mut request = match ws_url.as_str().into_client_request() {
            Ok(req) => req,
            Err(err) => {
                let msg = format!("Gagal membuat request WebSocket relay: {}", err);
                log::warn!("[mcp:relay] {}", msg);
                update_status(&params, RelayState::Error, Some(msg));
                let _ = shutdown_rx.await;
                update_status(&params, RelayState::Disconnected, None);
                return;
            }
        };

        match HeaderValue::from_str(&token_hash) {
            Ok(val) => {
                request.headers_mut().insert(TOKEN_HASH_HEADER, val);
            }
            Err(err) => {
                let msg = format!("Gagal menyusun header hash token: {}", err);
                update_status(&params, RelayState::Error, Some(msg));
                let _ = shutdown_rx.await;
                update_status(&params, RelayState::Disconnected, None);
                return;
            }
        }

        let connecting_state = if attempt == 0 {
            RelayState::Connecting
        } else {
            RelayState::Reconnecting
        };
        update_status(&params, connecting_state, None);

        match connect_async(request).await {
            Ok((ws_stream, _)) => {
                attempt = 0;
                update_status(&params, RelayState::Connected, None);
                log::info!("[mcp:relay] Terhubung ke {}", ws_url);

                let (mut sink, mut stream) = ws_stream.split();
                let (outbound_tx, mut outbound_rx) = mpsc::channel::<Message>(64);
                let mut heartbeat = tokio::time::interval(HEARTBEAT_INTERVAL);
                heartbeat.tick().await;

                let mut should_exit = false;
                let mut disconnect_reason: Option<String> = None;

                loop {
                    tokio::select! {
                        _ = &mut shutdown_rx => {
                            let _ = tokio::time::timeout(
                                CLOSE_FLUSH_TIMEOUT,
                                async {
                                    let _ = sink.send(Message::Close(None)).await;
                                    let _ = sink.flush().await;
                                }
                            ).await;
                            should_exit = true;
                            break;
                        }
                        _ = heartbeat.tick() => {
                            if let Err(err) = sink.send(Message::Text("ping".into())).await {
                                disconnect_reason = Some(format!("Heartbeat relay gagal: {}", err));
                                break;
                            }
                        }
                        Some(out_msg) = outbound_rx.recv() => {
                            if let Err(err) = sink.send(out_msg).await {
                                disconnect_reason = Some(format!("Gagal mengirim respons relay: {}", err));
                                break;
                            }
                        }
                        incoming = stream.next() => {
                            match incoming {
                                Some(Ok(Message::Text(text))) => {
                                    handle_incoming_text(text.as_str(), &params, &outbound_tx).await;
                                }
                                Some(Ok(Message::Ping(payload))) => {
                                    if let Err(err) = sink.send(Message::Pong(payload)).await {
                                        disconnect_reason = Some(format!("Gagal membalas ping relay: {}", err));
                                        break;
                                    }
                                }
                                Some(Ok(Message::Pong(_))) => {}
                                Some(Ok(Message::Close(_))) => {
                                    disconnect_reason = Some("Koneksi relay ditutup oleh server.".to_string());
                                    break;
                                }
                                Some(Ok(_)) => {}
                                Some(Err(err)) => {
                                    disconnect_reason = Some(format!("Koneksi relay terputus: {}", err));
                                    break;
                                }
                                None => {
                                    disconnect_reason = Some("Stream relay berakhir.".to_string());
                                    break;
                                }
                            }
                        }
                    }
                }

                if should_exit {
                    update_status(&params, RelayState::Disconnected, None);
                    log::info!("[mcp:relay] Koneksi relay ditutup bersih.");
                    return;
                }

                let delay = backoff_with_jitter(attempt);
                attempt = attempt.saturating_add(1);
                update_status(&params, RelayState::Reconnecting, disconnect_reason);
                if sleep_or_shutdown(delay, &mut shutdown_rx).await {
                    update_status(&params, RelayState::Disconnected, None);
                    return;
                }
            }
            Err(err) => {
                let msg = format!("Gagal terhubung ke relay: {}", err);
                log::warn!("[mcp:relay] {}", msg);
                update_status(&params, RelayState::Error, Some(msg));
                let delay = backoff_with_jitter(attempt);
                attempt = attempt.saturating_add(1);
                if sleep_or_shutdown(delay, &mut shutdown_rx).await {
                    update_status(&params, RelayState::Disconnected, None);
                    return;
                }
            }
        }
    }
}

/// Menyalakan task background WebSocket client ke Managed Relay dan mengembalikan handle shutdown.
pub fn start_relay_client(params: RelayClientParams) -> RelayClientHandle {
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let task = tokio::spawn(run_relay_loop(params, shutdown_rx));
    RelayClientHandle {
        shutdown_tx: Some(shutdown_tx),
        task: Some(task),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;
    use rusqlite::Connection;
    use tokio::net::TcpListener;
    use tokio_tungstenite::accept_hdr_async;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    fn make_test_params(
        relay_url: String,
        relay_id: &str,
        token: &str,
        states: Arc<Mutex<Vec<RelayState>>>,
    ) -> RelayClientParams {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        let relay_state = Arc::new(RwLock::new(RelayState::Disconnected));
        let state_reader = relay_state.clone();
        let cb: StatusCallback = Arc::new(move || {
            let s = *state_reader.read().unwrap();
            states.lock().unwrap().push(s);
        });

        RelayClientParams {
            effective_relay_url: relay_url,
            relay_id: relay_id.to_string(),
            config: Arc::new(RwLock::new(McpLocalConfig::default())),
            auth_token: Arc::new(RwLock::new(token.to_string())),
            audit: Arc::new(Mutex::new(McpAuditLog::new())),
            backend: McpToolBackend::Memory(Arc::new(Mutex::new(conn))),
            relay_state,
            last_error: Arc::new(RwLock::new(None)),
            generation: Arc::new(AtomicU64::new(1)),
            my_generation: 1,
            on_status_change: cb,
        }
    }

    #[test]
    fn test_compute_token_hash_matches_known_sha256_lowercase() {
        let hash = compute_token_hash("abc");
        assert_eq!(
            hash,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(hash.len(), 64);
    }

    #[test]
    fn test_build_ws_connect_url_converts_scheme_and_trims_slashes() {
        assert_eq!(
            build_ws_connect_url("https://mcp-relay.nitirekso.workers.dev/", "relay-123").unwrap(),
            "wss://mcp-relay.nitirekso.workers.dev/connect/relay-123"
        );
        assert_eq!(
            build_ws_connect_url("http://127.0.0.1:8787///", "dev_id").unwrap(),
            "ws://127.0.0.1:8787/connect/dev_id"
        );
        assert_eq!(
            build_ws_connect_url("HTTPS://RELAY.EXAMPLE.DEV", "abc-99").unwrap(),
            "wss://RELAY.EXAMPLE.DEV/connect/abc-99"
        );
        assert!(build_ws_connect_url("ftp://relay.example.dev", "abc").is_err());
        assert!(build_ws_connect_url("https://relay.example.dev", "").is_err());
        assert!(build_ws_connect_url("https://relay.example.dev", "bad/id").is_err());
    }

    #[test]
    fn test_base_backoff_ms_schedule_caps_at_30s() {
        assert_eq!(base_backoff_ms(0), 1_000);
        assert_eq!(base_backoff_ms(1), 2_000);
        assert_eq!(base_backoff_ms(2), 4_000);
        assert_eq!(base_backoff_ms(3), 8_000);
        assert_eq!(base_backoff_ms(4), 16_000);
        assert_eq!(base_backoff_ms(5), 30_000);
        assert_eq!(base_backoff_ms(20), 30_000);

        for attempt in 0..8 {
            let d = backoff_with_jitter(attempt);
            assert!(d.as_millis() <= MAX_BACKOFF_MS as u128);
            assert!(d.as_millis() >= (base_backoff_ms(attempt) * 4 / 5) as u128);
        }
    }

    #[tokio::test]
    async fn test_relay_client_handshake_roundtrip_auth_notification_and_clean_shutdown() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let token = "f".repeat(64);
        let expected_hash = compute_token_hash(&token);
        let relay_id = "test-relay-01";
        let states = Arc::new(Mutex::new(Vec::new()));
        let params = make_test_params(format!("http://{}", addr), relay_id, &token, states.clone());
        let audit_ref = params.audit.clone();
        let state_ref = params.relay_state.clone();

        let (seen_hash_tx, seen_hash_rx) = oneshot::channel::<String>();
        let (seen_path_tx, seen_path_rx) = oneshot::channel::<String>();
        let (scenarios_done_tx, scenarios_done_rx) = oneshot::channel::<()>();
        let (close_seen_tx, close_seen_rx) = oneshot::channel::<bool>();

        let token_for_server = token.clone();
        let server_task = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut hash_sender = Some(seen_hash_tx);
            let mut path_sender = Some(seen_path_tx);

            let mut ws = accept_hdr_async(tcp, |req: &Request, resp: Response| {
                if let Some(tx) = path_sender.take() {
                    let _ = tx.send(req.uri().path().to_string());
                }
                let hdr = req
                    .headers()
                    .get(TOKEN_HASH_HEADER)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                if let Some(tx) = hash_sender.take() {
                    let _ = tx.send(hdr);
                }
                Ok(resp)
            })
            .await
            .unwrap();

            // 1. Kirim request valid: tools/list
            let list_req = json!({
                "type": "mcp_request",
                "correlationId": "corr-list",
                "bearerToken": token_for_server,
                "body": r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#
            });
            ws.send(Message::Text(list_req.to_string().into()))
                .await
                .unwrap();
            let list_resp_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
            let list_resp: serde_json::Value = serde_json::from_str(&list_resp_raw).unwrap();
            assert_eq!(list_resp["type"], "mcp_response");
            assert_eq!(list_resp["correlationId"], "corr-list");
            assert_eq!(list_resp["status"], 200);
            assert_eq!(list_resp["contentType"], "application/json");
            let list_body: serde_json::Value =
                serde_json::from_str(list_resp["body"].as_str().unwrap()).unwrap();
            assert_eq!(list_body["result"]["tools"].as_array().unwrap().len(), 7);

            // 2. Kirim request valid: ping (tool call untuk memastikan audit log source=relay)
            let call_req = json!({
                "type": "mcp_request",
                "correlationId": "corr-call",
                "bearerToken": token_for_server,
                "body": r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_trade_meta","arguments":{}}}"#
            });
            ws.send(Message::Text(call_req.to_string().into()))
                .await
                .unwrap();
            let call_resp_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
            let call_resp: serde_json::Value = serde_json::from_str(&call_resp_raw).unwrap();
            assert_eq!(call_resp["correlationId"], "corr-call");
            assert_eq!(call_resp["status"], 200);

            // 3. Defense-in-depth: bearerToken salah wajib ditolak 401
            let bad_req = json!({
                "type": "mcp_request",
                "correlationId": "corr-bad",
                "bearerToken": "0".repeat(64),
                "body": r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_balances","arguments":{}}}"#
            });
            ws.send(Message::Text(bad_req.to_string().into()))
                .await
                .unwrap();
            let bad_resp_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
            let bad_resp: serde_json::Value = serde_json::from_str(&bad_resp_raw).unwrap();
            assert_eq!(bad_resp["correlationId"], "corr-bad");
            assert_eq!(bad_resp["status"], 401);
            let bad_body: serde_json::Value =
                serde_json::from_str(bad_resp["body"].as_str().unwrap()).unwrap();
            assert!(bad_body.get("error").is_some());
            assert!(!bad_resp_raw.contains("balances"));

            // 4. Notifikasi MCP wajib langsung dibalas 202 tanpa menggantung
            let notif_req = json!({
                "type": "mcp_request",
                "correlationId": "corr-notif",
                "bearerToken": token_for_server,
                "body": r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#
            });
            ws.send(Message::Text(notif_req.to_string().into()))
                .await
                .unwrap();
            let notif_resp_raw = tokio::time::timeout(Duration::from_secs(2), ws.next())
                .await
                .expect("notifikasi tidak boleh timeout")
                .unwrap()
                .unwrap()
                .into_text()
                .unwrap();
            let notif_resp: serde_json::Value = serde_json::from_str(&notif_resp_raw).unwrap();
            assert_eq!(notif_resp["correlationId"], "corr-notif");
            assert_eq!(notif_resp["status"], 202);
            assert_eq!(notif_resp["body"], "");

            let _ = scenarios_done_tx.send(());

            // 5. Tunggu frame Close bersih dari client
            let saw_close = matches!(
                tokio::time::timeout(Duration::from_secs(2), ws.next()).await,
                Ok(Some(Ok(Message::Close(_))))
            );
            let _ = close_seen_tx.send(saw_close);
        });

        let mut handle = start_relay_client(params);

        let seen_path = tokio::time::timeout(Duration::from_secs(3), seen_path_rx)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(seen_path, "/connect/test-relay-01");

        let seen_hash = tokio::time::timeout(Duration::from_secs(3), seen_hash_rx)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(seen_hash, expected_hash);

        // Tunggu server menyelesaikan semua skenario sebelum shutdown
        tokio::time::timeout(Duration::from_secs(5), scenarios_done_rx)
            .await
            .unwrap()
            .unwrap();
        handle.shutdown_and_wait().await;

        let saw_close = tokio::time::timeout(Duration::from_secs(3), close_seen_rx)
            .await
            .unwrap()
            .unwrap();
        assert!(saw_close, "client wajib mengirim frame WebSocket Close saat shutdown");
        server_task.await.unwrap();

        assert_eq!(*state_ref.read().unwrap(), RelayState::Disconnected);
        let transitions = states.lock().unwrap().clone();
        assert!(transitions.contains(&RelayState::Connecting));
        assert!(transitions.contains(&RelayState::Connected));
        assert_eq!(transitions.last(), Some(&RelayState::Disconnected));

        let logs = audit_ref.lock().unwrap().list();
        assert!(logs.iter().all(|e| e.source == McpSource::Relay));
        assert!(logs.iter().any(|e| e.tool_name == "get_trade_meta" && e.status == McpAuditStatus::Ok));
        assert!(logs.iter().any(|e| e.status == McpAuditStatus::Denied));
    }
}
