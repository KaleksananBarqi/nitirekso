pub mod audit;
pub mod cloudflare_deploy;
pub mod config;
pub mod core;
pub mod http_server;
pub mod privacy;
pub mod relay_client;
pub mod tools;

use audit::{McpAuditEntry, McpAuditLog};
use config::{
    load_or_create_config, load_or_create_token, normalize_custom_relay_url, rotate_token_on_disk,
    save_config, McpLocalConfig,
};
use http_server::{start_local_server, LocalServerHandle, McpToolBackend};
use relay_client::{start_relay_client, RelayClientHandle, RelayClientParams, StatusCallback};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter, Manager};

/// Deserializer untuk field JSON opsional yang membedakan field hilang (`None`), `null` (`Some(None)`), dan string (`Some(Some(val))`).
pub(crate) fn deserialize_double_option<'de, D>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RelayState {
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub supported: bool,
    pub local_enabled: bool,
    pub local_running: bool,
    pub port: u16,
    pub local_endpoint: String,
    pub remote_enabled: bool,
    pub relay_state: RelayState,
    pub relay_url: String,
    pub custom_relay_url: Option<String>,
    pub effective_relay_url: String,
    pub relay_id: String,
    pub remote_endpoint: String,
    pub mask_usd: bool,
    pub allow_write: bool,
    pub auth_token: String,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMcpConfigPayload {
    pub local_enabled: Option<bool>,
    pub port: Option<u16>,
    pub remote_enabled: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub custom_relay_url: Option<Option<String>>,
    pub mask_usd: Option<bool>,
    pub allow_write: Option<bool>,
}

/// State runtime terpusat untuk MCP Bridge Desktop.
pub struct McpRuntimeState {
    data_dir: PathBuf,
    config: Arc<RwLock<McpLocalConfig>>,
    auth_token: Arc<RwLock<String>>,
    audit: Arc<Mutex<McpAuditLog>>,
    local_server: Mutex<Option<LocalServerHandle>>,
    /// Hook status, handle lifecycle, dan generasi task untuk `relay_client`.
    pub relay_state: Arc<RwLock<RelayState>>,
    relay_handle: Mutex<Option<RelayClientHandle>>,
    relay_generation: Arc<AtomicU64>,
    last_error: Arc<RwLock<Option<String>>>,
    app_handle: Mutex<Option<AppHandle>>,
}

impl McpRuntimeState {
    pub fn new(data_dir: PathBuf) -> Self {
        let mut startup_err = None;
        let cfg = match load_or_create_config(&data_dir) {
            Ok(c) => c,
            Err(e) => {
                log::warn!("[mcp:config] Gagal memuat konfigurasi MCP: {}", e);
                startup_err = Some(e);
                McpLocalConfig::default()
            }
        };

        let token = match load_or_create_token(&data_dir) {
            Ok(t) => t,
            Err(e) => {
                log::warn!("[mcp:config] Gagal memuat token MCP: {}", e);
                if startup_err.is_none() {
                    startup_err = Some(e);
                }
                config::generate_auth_token()
            }
        };

        Self {
            data_dir,
            config: Arc::new(RwLock::new(cfg)),
            auth_token: Arc::new(RwLock::new(token)),
            audit: Arc::new(Mutex::new(McpAuditLog::new())),
            local_server: Mutex::new(None),
            relay_state: Arc::new(RwLock::new(RelayState::Disconnected)),
            relay_handle: Mutex::new(None),
            relay_generation: Arc::new(AtomicU64::new(0)),
            last_error: Arc::new(RwLock::new(startup_err)),
            app_handle: Mutex::new(None),
        }
    }

    pub fn set_app_handle(&self, app: AppHandle) {
        if let Ok(mut guard) = self.app_handle.lock() {
            *guard = Some(app);
        }
    }

    fn current_app_handle(&self) -> Option<AppHandle> {
        self.app_handle.lock().ok().and_then(|g| g.clone())
    }

    pub fn emit_status_changed(&self) {
        if let Some(app) = self.current_app_handle() {
            let _ = app.emit("mcp:status-changed", self.get_status());
        }
    }

    pub fn get_status(&self) -> McpStatus {
        let cfg = self
            .config
            .read()
            .map(|c| c.clone())
            .unwrap_or_default();
        let token = self
            .auth_token
            .read()
            .map(|t| t.clone())
            .unwrap_or_default();
        let local_running = self
            .local_server
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false);
        let relay_state = self
            .relay_state
            .read()
            .map(|r| *r)
            .unwrap_or(RelayState::Disconnected);
        let last_error = self.last_error.read().ok().and_then(|e| e.clone());

        let effective_relay_url = cfg.effective_relay_url();
        let local_endpoint = cfg.local_endpoint();
        let remote_endpoint = cfg.remote_endpoint();

        McpStatus {
            supported: true,
            local_enabled: cfg.local_enabled,
            local_running,
            port: cfg.port,
            local_endpoint,
            remote_enabled: cfg.remote_enabled,
            relay_state,
            relay_url: cfg.relay_url,
            custom_relay_url: cfg.custom_relay_url,
            effective_relay_url,
            relay_id: cfg.relay_id,
            remote_endpoint,
            mask_usd: cfg.mask_usd,
            allow_write: cfg.allow_write,
            auth_token: token,
            last_error,
        }
    }

    fn set_last_error(&self, err: Option<String>) {
        if let Ok(mut guard) = self.last_error.write() {
            *guard = err;
        }
    }

    async fn stop_local_server(&self) {
        if let Ok(mut guard) = self.local_server.lock() {
            if let Some(mut handle) = guard.take() {
                handle.shutdown();
            }
        }
    }

    async fn start_local_server_with_port(&self, port: u16) -> Result<(), String> {
        let Some(app_handle) = self.current_app_handle() else {
            return Err("AppHandle belum tersedia untuk menyalakan server MCP.".to_string());
        };
        let handle = start_local_server(
            port,
            self.config.clone(),
            self.auth_token.clone(),
            self.audit.clone(),
            McpToolBackend::Tauri(app_handle),
        )
        .await?;
        if let Ok(mut guard) = self.local_server.lock() {
            *guard = Some(handle);
        }
        Ok(())
    }

    fn make_relay_status_callback(&self) -> StatusCallback {
        let app_opt = self.current_app_handle();
        Arc::new(move || {
            if let Some(app) = app_opt.as_ref() {
                if let Some(state) = app.try_state::<McpRuntimeState>() {
                    state.emit_status_changed();
                }
            }
        })
    }

    fn stop_relay_signal_only(&self) -> (u64, Option<RelayClientHandle>) {
        let next_gen = self.relay_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let handle = self.relay_handle.lock().ok().and_then(|mut g| {
            let mut h = g.take()?;
            h.signal_shutdown();
            Some(h)
        });
        (next_gen, handle)
    }

    async fn stop_relay_and_wait(&self) {
        let (stop_gen, handle_opt) = self.stop_relay_signal_only();
        if let Some(mut handle) = handle_opt {
            handle.shutdown_and_wait().await;
        }
        // Jangan menimpa status bila koneksi baru sudah dimulai selama proses menunggu.
        if self.relay_generation.load(Ordering::SeqCst) == stop_gen {
            if let Ok(mut state) = self.relay_state.write() {
                *state = RelayState::Disconnected;
            }
        }
    }

    fn start_relay_with_config(&self, effective_relay_url: String, relay_id: String) {
        let Some(app_handle) = self.current_app_handle() else {
            log::warn!("[mcp:relay] AppHandle belum tersedia untuk menyalakan relay client.");
            return;
        };
        let my_generation = self.relay_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let params = RelayClientParams {
            effective_relay_url,
            relay_id,
            config: self.config.clone(),
            auth_token: self.auth_token.clone(),
            audit: self.audit.clone(),
            backend: McpToolBackend::Tauri(app_handle),
            relay_state: self.relay_state.clone(),
            last_error: self.last_error.clone(),
            generation: self.relay_generation.clone(),
            my_generation,
            on_status_change: self.make_relay_status_callback(),
        };
        let handle = start_relay_client(params);
        if let Ok(mut guard) = self.relay_handle.lock() {
            if let Some(mut prev) = guard.replace(handle) {
                prev.signal_shutdown();
            }
        }
    }

    /// Menyalakan server HTTP lokal dan/atau client WebSocket relay sesuai konfigurasi.
    pub async fn start_services_if_enabled(&self) {
        let (local_enabled, port, remote_enabled, effective_relay_url, relay_id) = self
            .config
            .read()
            .map(|c| {
                (
                    c.local_enabled,
                    c.port,
                    c.remote_enabled,
                    c.effective_relay_url(),
                    c.relay_id.clone(),
                )
            })
            .unwrap_or_else(|_| {
                (
                    false,
                    config::DEFAULT_MCP_PORT,
                    false,
                    config::DEFAULT_RELAY_URL.to_string(),
                    String::new(),
                )
            });

        if local_enabled {
            match self.start_local_server_with_port(port).await {
                Ok(()) => {
                    self.set_last_error(None);
                    log::info!("[mcp:http] Server lokal aktif di 127.0.0.1:{}/mcp", port);
                }
                Err(e) => {
                    self.set_last_error(Some(e.clone()));
                    log::warn!("[mcp:http] Gagal menyalakan server lokal: {}", e);
                }
            }
        }

        let should_start_relay = remote_enabled && !effective_relay_url.trim().is_empty();
        if should_start_relay {
            self.start_relay_with_config(effective_relay_url, relay_id);
        }

        if local_enabled || should_start_relay {
            self.emit_status_changed();
        }
    }

    /// Alias kompatibilitas untuk startup: menyalakan layanan lokal dan relay bila aktif.
    pub async fn start_local_if_enabled(&self) {
        self.start_services_if_enabled().await;
    }

    /// Memperbarui konfigurasi MCP lokal dan menerapkan perubahan lifecycle server & relay.
    pub async fn apply_config_update(
        &self,
        payload: UpdateMcpConfigPayload,
    ) -> Result<McpStatus, String> {
        let (mut next_cfg, prev_enabled, prev_port, prev_remote_enabled, prev_relay_url) = {
            let guard = self
                .config
                .read()
                .map_err(|e| format!("Gagal membaca konfigurasi MCP: {}", e))?;
            (
                guard.clone(),
                guard.local_enabled,
                guard.port,
                guard.remote_enabled,
                guard.effective_relay_url(),
            )
        };

        if let Some(local_enabled) = payload.local_enabled {
            next_cfg.local_enabled = local_enabled;
        }
        if let Some(port) = payload.port {
            if port < 1024 {
                return Err("Port MCP lokal harus antara 1024 dan 65535.".to_string());
            }
            next_cfg.port = port;
        }
        if let Some(custom_opt) = payload.custom_relay_url {
            next_cfg.custom_relay_url = normalize_custom_relay_url(custom_opt)?;
            if next_cfg.custom_relay_url.is_none() && next_cfg.relay_url.trim().is_empty() {
                next_cfg.remote_enabled = false;
            }
        }
        if let Some(remote_enabled) = payload.remote_enabled {
            next_cfg.remote_enabled = remote_enabled;
        }
        if let Some(mask_usd) = payload.mask_usd {
            next_cfg.mask_usd = mask_usd;
        }
        if let Some(allow_write) = payload.allow_write {
            next_cfg.allow_write = allow_write;
        }

        if next_cfg.remote_enabled && next_cfg.effective_relay_url().is_empty() {
            return Err(
                "Isi URL Relay Cloudflare milik kamu terlebih dahulu sebelum mengaktifkan Remote MCP."
                    .to_string(),
            );
        }

        let need_restart = next_cfg.local_enabled && (!prev_enabled || prev_port != next_cfg.port);
        let need_stop = !next_cfg.local_enabled && prev_enabled;

        if need_stop {
            self.stop_local_server().await;
            self.set_last_error(None);
        } else if need_restart {
            self.stop_local_server().await;
            if let Err(err) = self.start_local_server_with_port(next_cfg.port).await {
                self.set_last_error(Some(err.clone()));
                self.emit_status_changed();
                return Err(err);
            }
            self.set_last_error(None);
        }

        let next_relay_url = next_cfg.effective_relay_url();
        let next_remote_enabled = next_cfg.remote_enabled;
        let next_relay_id = next_cfg.relay_id.clone();

        save_config(&self.data_dir, &next_cfg)?;
        {
            let mut guard = self
                .config
                .write()
                .map_err(|e| format!("Gagal menyimpan state konfigurasi MCP: {}", e))?;
            *guard = next_cfg;
        }

        let relay_url_changed = prev_relay_url != next_relay_url;
        if !next_remote_enabled && prev_remote_enabled {
            self.stop_relay_and_wait().await;
        } else if next_remote_enabled && (!prev_remote_enabled || relay_url_changed) {
            self.stop_relay_and_wait().await;
            self.start_relay_with_config(next_relay_url, next_relay_id);
        }

        self.emit_status_changed();
        Ok(self.get_status())
    }

    pub async fn rotate_token(&self) -> Result<McpStatus, String> {
        let new_token = rotate_token_on_disk(&self.data_dir)?;
        {
            let mut guard = self
                .auth_token
                .write()
                .map_err(|e| format!("Gagal memperbarui token MCP di memori: {}", e))?;
            *guard = new_token;
        }

        let (remote_enabled, effective_relay_url, relay_id) = self
            .config
            .read()
            .map(|c| (c.remote_enabled, c.effective_relay_url(), c.relay_id.clone()))
            .unwrap_or_else(|_| (false, config::DEFAULT_RELAY_URL.to_string(), String::new()));

        if remote_enabled && !effective_relay_url.trim().is_empty() {
            // Tunggu koneksi WebSocket lama tertutup penuh agar DO tidak menolak tokenHash baru dengan 401.
            self.stop_relay_and_wait().await;
            self.start_relay_with_config(effective_relay_url, relay_id);
        }

        self.emit_status_changed();
        Ok(self.get_status())
    }

    /// Men-deploy Worker `nitirekso-mcp-relay` ke akun Cloudflare pengguna via REST API v4,
    /// menyimpan URL hasil deploy, dan langsung menyalakan Remote MCP.
    pub async fn deploy_cloudflare_relay(
        &self,
        api_token: String,
    ) -> Result<cloudflare_deploy::CloudflareDeployResult, String> {
        let deployed =
            cloudflare_deploy::deploy_relay_to_cloudflare(&api_token, None, true).await?;
        drop(api_token);

        let status = self
            .apply_config_update(UpdateMcpConfigPayload {
                custom_relay_url: Some(Some(deployed.relay_url.clone())),
                remote_enabled: Some(true),
                ..Default::default()
            })
            .await?;

        Ok(cloudflare_deploy::CloudflareDeployResult {
            relay_url: deployed.relay_url,
            account_id: deployed.account_id,
            subdomain: deployed.subdomain,
            updated_existing: deployed.updated_existing,
            health_verified: deployed.health_verified,
            status,
        })
    }

    pub fn get_audit_logs(&self) -> Vec<McpAuditEntry> {
        self.audit
            .lock()
            .map(|log| log.list())
            .unwrap_or_default()
    }

    pub fn clear_audit_logs(&self) {
        if let Ok(mut log) = self.audit.lock() {
            log.clear();
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.local_server.lock() {
            if let Some(mut handle) = guard.take() {
                handle.shutdown();
            }
        }
        let _ = self.stop_relay_signal_only();
        if let Ok(mut state) = self.relay_state.write() {
            *state = RelayState::Disconnected;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_update_mcp_config_payload_double_option_deserialization() {
        let omitted: UpdateMcpConfigPayload = serde_json::from_str(r#"{}"#).unwrap();
        assert_eq!(omitted.custom_relay_url, None);

        let explicit_null: UpdateMcpConfigPayload =
            serde_json::from_str(r#"{"customRelayUrl": null}"#).unwrap();
        assert_eq!(explicit_null.custom_relay_url, Some(None));

        let explicit_value: UpdateMcpConfigPayload =
            serde_json::from_str(r#"{"customRelayUrl": "https://x.dev"}"#).unwrap();
        assert_eq!(
            explicit_value.custom_relay_url,
            Some(Some("https://x.dev".to_string()))
        );
    }

    #[tokio::test]
    async fn test_apply_config_requires_user_relay_url_for_remote_mcp() {
        let dir = std::env::temp_dir().join(format!(
            "nitirekso-mcp-state-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let state = McpRuntimeState::new(dir.clone());

        let err = state
            .apply_config_update(UpdateMcpConfigPayload {
                remote_enabled: Some(true),
                ..Default::default()
            })
            .await
            .unwrap_err();
        assert!(err.contains("URL Relay Cloudflare"));

        let saved = state
            .apply_config_update(UpdateMcpConfigPayload {
                custom_relay_url: Some(Some("https://relay-saya.workers.dev".to_string())),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(saved.effective_relay_url, "https://relay-saya.workers.dev");
        assert!(!saved.remote_endpoint.is_empty());

        let cleared = state
            .apply_config_update(UpdateMcpConfigPayload {
                custom_relay_url: Some(None),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(cleared.effective_relay_url, "");
        assert_eq!(cleared.remote_endpoint, "");
        assert!(!cleared.remote_enabled);

        state.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
