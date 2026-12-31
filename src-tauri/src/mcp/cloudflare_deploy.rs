use crate::mcp::McpStatus;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use uuid::Uuid;

pub const DEFAULT_CF_API_BASE: &str = "https://api.cloudflare.com/client/v4";
pub const WORKER_SCRIPT_NAME: &str = "nitirekso-mcp-relay";
pub const WORKER_COMPATIBILITY_DATE: &str = "2025-05-01";
pub const DO_BINDING_NAME: &str = "MCP_RELAY_DO";
pub const DO_CLASS_NAME: &str = "McpRelaySession";
pub const RELAY_WORKER_BUNDLE: &str = include_str!("relay_worker_bundle.mjs");

/// Informasi ringkas hasil deploy Worker Cloudflare milik pengguna.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeployedWorkerInfo {
    pub relay_url: String,
    pub account_id: String,
    pub subdomain: String,
    pub updated_existing: bool,
    pub health_verified: bool,
}

/// Hasil deploy otomatis Cloudflare Relay yang dikembalikan ke frontend Settings.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudflareDeployResult {
    pub relay_url: String,
    pub account_id: String,
    pub subdomain: String,
    pub updated_existing: bool,
    pub health_verified: bool,
    pub status: McpStatus,
}

fn format_cf_errors(body: &Value) -> String {
    let errors = body
        .get("errors")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|e| {
                    let msg = e.get("message").and_then(|m| m.as_str())?;
                    match e.get("code").and_then(|c| c.as_i64()) {
                        Some(code) => Some(format!("[{}] {}", code, msg)),
                        None => Some(msg.to_string()),
                    }
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    if errors.is_empty() {
        "Respons error tidak dikenal dari Cloudflare API.".to_string()
    } else {
        errors.join("; ")
    }
}

fn build_worker_metadata(include_migration: bool) -> Value {
    let mut meta = json!({
        "main_module": "index.js",
        "compatibility_date": WORKER_COMPATIBILITY_DATE,
        "bindings": [
            {
                "type": "durable_object_namespace",
                "name": DO_BINDING_NAME,
                "class_name": DO_CLASS_NAME
            }
        ]
    });

    if include_migration {
        meta["migrations"] = json!({
            "new_tag": "v1",
            "new_sqlite_classes": [DO_CLASS_NAME]
        });
    }

    meta
}

/// Membangun payload RFC 2046 `multipart/form-data` tanpa dependensi eksternal.
fn build_multipart_worker_body(metadata_json: &str, script_js: &str) -> (String, Vec<u8>) {
    let boundary = format!("----nitirekso-cf-{}", Uuid::new_v4().simple());
    let mut body = Vec::with_capacity(metadata_json.len() + script_js.len() + 512);

    body.extend_from_slice(
        format!(
            "--{}\r\nContent-Disposition: form-data; name=\"metadata\"; filename=\"metadata.json\"\r\nContent-Type: application/json\r\n\r\n",
            boundary
        )
        .as_bytes(),
    );
    body.extend_from_slice(metadata_json.as_bytes());
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(
        format!(
            "--{}\r\nContent-Disposition: form-data; name=\"index.js\"; filename=\"index.js\"\r\nContent-Type: application/javascript+module\r\n\r\n",
            boundary
        )
        .as_bytes(),
    );
    body.extend_from_slice(script_js.as_bytes());
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(format!("--{}--\r\n", boundary).as_bytes());
    let content_type = format!("multipart/form-data; boundary={}", boundary);
    (content_type, body)
}

async fn read_cf_json(resp: reqwest::Response) -> (reqwest::StatusCode, Value) {
    let status = resp.status();
    let json_body = resp.json::<Value>().await.unwrap_or_else(|_| json!({}));
    (status, json_body)
}

fn check_cf_response(
    status: reqwest::StatusCode,
    body: &Value,
    context: &str,
    auth_error_msg: &str,
) -> Result<(), String> {
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(auth_error_msg.to_string());
    }
    if !status.is_success() || !body.get("success").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Err(format!("{}: {}", context, format_cf_errors(body)));
    }
    Ok(())
}

async fn upload_worker_script(
    client: &reqwest::Client,
    script_url: &str,
    auth_header: &str,
    include_migration: bool,
) -> Result<(reqwest::StatusCode, Value), String> {
    let metadata_json = serde_json::to_string(&build_worker_metadata(include_migration))
        .map_err(|e| format!("Gagal serialisasi metadata Worker: {}", e))?;
    let (content_type, multipart_body) =
        build_multipart_worker_body(&metadata_json, RELAY_WORKER_BUNDLE);

    let resp = client
        .put(script_url)
        .header(reqwest::header::AUTHORIZATION, auth_header)
        .header(reqwest::header::CONTENT_TYPE, content_type)
        .body(multipart_body)
        .send()
        .await
        .map_err(|e| format!("Gagal mengunggah Worker ke Cloudflare: {}", e))?;
    Ok(read_cf_json(resp).await)
}

fn is_missing_do_migration_error(body: &Value) -> bool {
    let msg = format_cf_errors(body).to_lowercase();
    msg.contains("durable object") || msg.contains("migration") || msg.contains("mcprelaysession")
}

/// Men-deploy Worker `nitirekso-mcp-relay` ke akun Cloudflare pengguna via REST API v4.
/// Token hanya dipakai sementara di memori dan tidak pernah ditulis ke disk atau log.
pub async fn deploy_relay_to_cloudflare(
    api_token: &str,
    api_base_url: Option<&str>,
    verify_health: bool,
) -> Result<DeployedWorkerInfo, String> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("API Token Cloudflare tidak boleh kosong.".to_string());
    }

    let base = api_base_url
        .unwrap_or(DEFAULT_CF_API_BASE)
        .trim()
        .trim_end_matches('/');

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {}", e))?;

    let auth_header = format!("Bearer {}", token);

    // 1. Deteksi otomatis Account ID pengguna
    let accounts_resp = client
        .get(format!("{}/accounts", base))
        .header(reqwest::header::AUTHORIZATION, &auth_header)
        .send()
        .await
        .map_err(|e| format!("Gagal menghubungi Cloudflare API: {}", e))?;
    let (acc_status, acc_json) = read_cf_json(accounts_resp).await;
    check_cf_response(
        acc_status,
        &acc_json,
        "Gagal membaca akun Cloudflare",
        "API Token Cloudflare tidak valid atau tidak memiliki izin Accounts/Workers.",
    )?;
    let account_id = acc_json
        .get("result")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|a| a.get("id"))
        .and_then(|id| id.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "Tidak ditemukan akun Cloudflare pada token ini. Pastikan memakai template Edit Cloudflare Workers."
                .to_string()
        })?
        .to_string();

    // 2. Deteksi otomatis subdomain workers.dev
    let sub_resp = client
        .get(format!("{}/accounts/{}/workers/subdomain", base, account_id))
        .header(reqwest::header::AUTHORIZATION, &auth_header)
        .send()
        .await
        .map_err(|e| format!("Gagal memeriksa subdomain workers.dev: {}", e))?;
    let (sub_status, sub_json) = read_cf_json(sub_resp).await;
    if sub_status.as_u16() == 404 {
        return Err(
            "Subdomain workers.dev belum aktif di akun Cloudflare kamu. Buka Workers & Pages di dashboard Cloudflare, pilih paket Free, buat subdomain workers.dev, lalu coba lagi."
                .to_string(),
        );
    }
    check_cf_response(
        sub_status,
        &sub_json,
        "Gagal membaca subdomain workers.dev",
        "API Token Cloudflare tidak memiliki izin membaca Workers subdomain. Gunakan template Edit Cloudflare Workers.",
    )?;
    let subdomain = sub_json
        .get("result")
        .and_then(|v| v.get("subdomain"))
        .and_then(|s| s.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "Subdomain workers.dev belum dikonfigurasi di akun Cloudflare kamu. Buka Workers & Pages lalu buat subdomain terlebih dahulu."
                .to_string()
        })?
        .to_string();

    // 3. Cek apakah script sudah pernah dipasang (migrasi SQLite DO hanya dikirim pada deploy perdana)
    let script_url = format!(
        "{}/accounts/{}/workers/scripts/{}",
        base, account_id, WORKER_SCRIPT_NAME
    );
    let check_resp = client
        .get(&script_url)
        .header(reqwest::header::AUTHORIZATION, &auth_header)
        .send()
        .await
        .map_err(|e| format!("Gagal memeriksa status Worker di Cloudflare: {}", e))?;
    let script_exists = match check_resp.status().as_u16() {
        200 => true,
        404 => false,
        401 | 403 => {
            return Err(
                "API Token Cloudflare tidak memiliki izin Workers Scripts. Gunakan template Edit Cloudflare Workers."
                    .to_string(),
            );
        }
        code => {
            return Err(format!(
                "Gagal memeriksa status Worker di Cloudflare (HTTP {}).",
                code
            ));
        }
    };

    // 4. Upload Worker bundle sebagai ES module + Durable Object SQLite binding.
    // Bila script lama ada tetapi belum memiliki migrasi Durable Object SQLite, coba ulang sekali dengan migrasi v1.
    let (mut put_status, mut put_json) =
        upload_worker_script(&client, &script_url, &auth_header, !script_exists).await?;
    if script_exists
        && (!put_status.is_success()
            || !put_json
                .get("success")
                .and_then(|v| v.as_bool())
                .unwrap_or(false))
        && is_missing_do_migration_error(&put_json)
    {
        (put_status, put_json) =
            upload_worker_script(&client, &script_url, &auth_header, true).await?;
    }
    check_cf_response(
        put_status,
        &put_json,
        "Gagal memasang Worker di Cloudflare",
        "API Token Cloudflare tidak memiliki izin mengunggah Worker. Gunakan template Edit Cloudflare Workers.",
    )?;

    // 5. Aktifkan rute publik workers.dev pada script
    let enable_resp = client
        .post(format!("{}/subdomain", script_url))
        .header(reqwest::header::AUTHORIZATION, &auth_header)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&json!({ "enabled": true }))
        .send()
        .await
        .map_err(|e| format!("Gagal mengaktifkan subdomain Worker: {}", e))?;
    let (enable_status, enable_json) = read_cf_json(enable_resp).await;
    check_cf_response(
        enable_status,
        &enable_json,
        "Worker terunggah tetapi gagal mengaktifkan URL workers.dev",
        "API Token Cloudflare tidak memiliki izin mengaktifkan subdomain workers.dev.",
    )?;

    let relay_url = format!("https://{}.{}.workers.dev", WORKER_SCRIPT_NAME, subdomain);

    // 6. Verifikasi health check singkat (propagasi edge Cloudflare bisa butuh 1-2 detik)
    let mut health_verified = false;
    if verify_health {
        let health_url = format!("{}/health", relay_url);
        for _ in 0..3 {
            if let Ok(resp) = client.get(&health_url).send().await {
                if resp.status().is_success() {
                    health_verified = true;
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
    }

    Ok(DeployedWorkerInfo {
        relay_url,
        account_id,
        subdomain,
        updated_existing: script_exists,
        health_verified,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Bytes;
    use axum::extract::State;
    use axum::http::{HeaderMap, StatusCode};
    use axum::routing::{get, post};
    use axum::{Json, Router};
    use std::sync::{Arc, Mutex};
    use tokio::net::TcpListener;

    #[derive(Clone)]
    struct MockCfState {
        expected_token: String,
        subdomain_exists: bool,
        script_exists: bool,
        captured_put_body: Arc<Mutex<Option<String>>>,
        subdomain_enabled: Arc<Mutex<bool>>,
    }

    fn is_authorized(headers: &HeaderMap, expected: &str) -> bool {
        headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .map(|v| v == format!("Bearer {}", expected))
            .unwrap_or(false)
    }

    async fn spawn_mock_cf(state: MockCfState) -> String {
        let app = Router::new()
            .route(
                "/accounts",
                get(|State(s): State<MockCfState>, headers: HeaderMap| async move {
                    if !is_authorized(&headers, &s.expected_token) {
                        return (
                            StatusCode::UNAUTHORIZED,
                            Json(json!({ "success": false, "errors": [{ "code": 10000, "message": "Authentication error" }] })),
                        );
                    }
                    (
                        StatusCode::OK,
                        Json(json!({ "success": true, "result": [{ "id": "acc-12345" }] })),
                    )
                }),
            )
            .route(
                "/accounts/{acc}/workers/subdomain",
                get(|State(s): State<MockCfState>, headers: HeaderMap| async move {
                    if !is_authorized(&headers, &s.expected_token) {
                        return (
                            StatusCode::UNAUTHORIZED,
                            Json(json!({ "success": false, "errors": [{ "message": "Unauthorized" }] })),
                        );
                    }
                    if !s.subdomain_exists {
                        return (
                            StatusCode::NOT_FOUND,
                            Json(json!({ "success": false, "errors": [{ "code": 10007, "message": "Subdomain not found" }] })),
                        );
                    }
                    (
                        StatusCode::OK,
                        Json(json!({ "success": true, "result": { "subdomain": "budi-trader" } })),
                    )
                }),
            )
            .route(
                "/accounts/{acc}/workers/scripts/{name}",
                get(|State(s): State<MockCfState>, headers: HeaderMap| async move {
                    if !is_authorized(&headers, &s.expected_token) {
                        return (
                            StatusCode::UNAUTHORIZED,
                            Json(json!({ "success": false, "errors": [{ "message": "Unauthorized" }] })),
                        );
                    }
                    if s.script_exists {
                        (StatusCode::OK, Json(json!({ "success": true })))
                    } else {
                        (
                            StatusCode::NOT_FOUND,
                            Json(json!({ "success": false, "errors": [{ "code": 10007, "message": "Script not found" }] })),
                        )
                    }
                })
                .put(
                    |State(s): State<MockCfState>, headers: HeaderMap, body: Bytes| async move {
                        if !is_authorized(&headers, &s.expected_token) {
                            return (
                                StatusCode::UNAUTHORIZED,
                                Json(json!({ "success": false, "errors": [{ "message": "Unauthorized" }] })),
                            );
                        }
                        let text = String::from_utf8_lossy(&body).to_string();
                        *s.captured_put_body.lock().unwrap() = Some(text);
                        (
                            StatusCode::OK,
                            Json(json!({ "success": true, "result": { "id": WORKER_SCRIPT_NAME } })),
                        )
                    },
                ),
            )
            .route(
                "/accounts/{acc}/workers/scripts/{name}/subdomain",
                post(
                    |State(s): State<MockCfState>, headers: HeaderMap, Json(payload): Json<Value>| async move {
                        if !is_authorized(&headers, &s.expected_token) {
                            return (
                                StatusCode::UNAUTHORIZED,
                                Json(json!({ "success": false, "errors": [{ "message": "Unauthorized" }] })),
                            );
                        }
                        if payload.get("enabled").and_then(|v| v.as_bool()) == Some(true) {
                            *s.subdomain_enabled.lock().unwrap() = true;
                        }
                        (
                            StatusCode::OK,
                            Json(json!({ "success": true, "result": { "enabled": true } })),
                        )
                    },
                ),
            )
            .with_state(state);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{}", addr)
    }

    #[tokio::test]
    async fn test_first_deploy_includes_sqlite_migration_and_enables_subdomain() {
        let state = MockCfState {
            expected_token: "cf-tok-valid".to_string(),
            subdomain_exists: true,
            script_exists: false,
            captured_put_body: Arc::new(Mutex::new(None)),
            subdomain_enabled: Arc::new(Mutex::new(false)),
        };
        let base = spawn_mock_cf(state.clone()).await;

        let info = deploy_relay_to_cloudflare("cf-tok-valid", Some(&base), false)
            .await
            .unwrap();
        assert_eq!(info.account_id, "acc-12345");
        assert_eq!(info.subdomain, "budi-trader");
        assert!(!info.updated_existing);
        assert_eq!(
            info.relay_url,
            "https://nitirekso-mcp-relay.budi-trader.workers.dev"
        );
        assert!(*state.subdomain_enabled.lock().unwrap());

        let body = state.captured_put_body.lock().unwrap().clone().unwrap();
        assert!(body.contains("new_sqlite_classes"));
        assert!(body.contains("McpRelaySession"));
        assert!(body.contains("MCP_RELAY_DO"));
        assert!(body.contains("X-Nitirekso-Token-Hash"));
    }

    #[tokio::test]
    async fn test_redeploy_omits_migrations_field() {
        let state = MockCfState {
            expected_token: "cf-tok-valid".to_string(),
            subdomain_exists: true,
            script_exists: true,
            captured_put_body: Arc::new(Mutex::new(None)),
            subdomain_enabled: Arc::new(Mutex::new(false)),
        };
        let base = spawn_mock_cf(state.clone()).await;

        let info = deploy_relay_to_cloudflare("cf-tok-valid", Some(&base), false)
            .await
            .unwrap();
        assert!(info.updated_existing);
        let body = state.captured_put_body.lock().unwrap().clone().unwrap();
        assert!(!body.contains("\"migrations\""));
    }

    #[tokio::test]
    async fn test_invalid_token_returns_clear_error() {
        let state = MockCfState {
            expected_token: "cf-tok-valid".to_string(),
            subdomain_exists: true,
            script_exists: false,
            captured_put_body: Arc::new(Mutex::new(None)),
            subdomain_enabled: Arc::new(Mutex::new(false)),
        };
        let base = spawn_mock_cf(state).await;

        let err = deploy_relay_to_cloudflare("cf-tok-salah", Some(&base), false)
            .await
            .unwrap_err();
        assert!(err.contains("tidak valid"));
    }

    #[tokio::test]
    async fn test_missing_workers_subdomain_returns_clear_error() {
        let state = MockCfState {
            expected_token: "cf-tok-valid".to_string(),
            subdomain_exists: false,
            script_exists: false,
            captured_put_body: Arc::new(Mutex::new(None)),
            subdomain_enabled: Arc::new(Mutex::new(false)),
        };
        let base = spawn_mock_cf(state).await;

        let err = deploy_relay_to_cloudflare("cf-tok-valid", Some(&base), false)
            .await
            .unwrap_err();
        assert!(err.contains("workers.dev"));
    }

    #[tokio::test]
    async fn test_redeploy_collision_with_non_do_script_retries_with_migration() {
        let put_attempts = Arc::new(Mutex::new(Vec::<String>::new()));
        let attempts_clone = put_attempts.clone();
        let app = Router::new()
            .route(
                "/accounts",
                get(|| async {
                    (
                        StatusCode::OK,
                        Json(json!({ "success": true, "result": [{ "id": "acc-12345" }] })),
                    )
                }),
            )
            .route(
                "/accounts/{acc}/workers/subdomain",
                get(|| async {
                    (
                        StatusCode::OK,
                        Json(json!({ "success": true, "result": { "subdomain": "budi-trader" } })),
                    )
                }),
            )
            .route(
                "/accounts/{acc}/workers/scripts/{name}",
                get(|| async { (StatusCode::OK, Json(json!({ "success": true }))) }).put(
                    move |body: Bytes| {
                        let attempts_clone = attempts_clone.clone();
                        async move {
                            let text = String::from_utf8_lossy(&body).to_string();
                            let mut guard = attempts_clone.lock().unwrap();
                            guard.push(text.clone());
                            if guard.len() == 1 {
                                (
                                    StatusCode::BAD_REQUEST,
                                    Json(json!({
                                        "success": false,
                                        "errors": [{ "code": 10064, "message": "Cannot bind Durable Object namespace without migration" }]
                                    })),
                                )
                            } else {
                                (
                                    StatusCode::OK,
                                    Json(json!({ "success": true, "result": { "id": WORKER_SCRIPT_NAME } })),
                                )
                            }
                        }
                    },
                ),
            )
            .route(
                "/accounts/{acc}/workers/scripts/{name}/subdomain",
                post(|| async { (StatusCode::OK, Json(json!({ "success": true }))) }),
            );

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let info = deploy_relay_to_cloudflare("cf-tok-valid", Some(&format!("http://{}", addr)), false)
            .await
            .unwrap();
        assert!(info.updated_existing);
        assert!(!info.health_verified);
        let attempts = put_attempts.lock().unwrap();
        assert_eq!(attempts.len(), 2);
        assert!(!attempts[0].contains("\"migrations\""));
        assert!(attempts[1].contains("new_sqlite_classes"));
    }
}
