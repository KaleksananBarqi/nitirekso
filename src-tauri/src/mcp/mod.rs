pub mod audit;
pub mod config;
pub mod core;
pub mod http_server;
pub mod privacy;
pub mod tools;

use audit::{McpAuditEntry, McpAuditLog};
use config::{
    load_or_create_config, load_or_create_token, normalize_custom_relay_url, rotate_token_on_disk,
    save_config, McpLocalConfig,
};
use http_server::{start_local_server, LocalServerHandle, McpToolBackend};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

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
    /// Hook status & kanal shutdown untuk `relay_client` (Ticket 4).
    pub relay_state: Arc<RwLock<RelayState>>,
    pub relay_shutdown: Mutex<Option<oneshot::Sender<()>>>,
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
            relay_shutdown: Mutex::new(None),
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

    /// Menyalakan server HTTP lokal saat startup bila `local_enabled == true`.
    pub async fn start_local_if_enabled(&self) {
        let (enabled, port) = self
            .config
            .read()
            .map(|c| (c.local_enabled, c.port))
            .unwrap_or((false, config::DEFAULT_MCP_PORT));
        if !enabled {
            return;
        }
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
        self.emit_status_changed();
    }

    /// Memperbarui konfigurasi MCP lokal dan menerapkan perubahan lifecycle server.
    pub async fn apply_config_update(
        &self,
        payload: UpdateMcpConfigPayload,
    ) -> Result<McpStatus, String> {
        let (mut next_cfg, prev_enabled, prev_port) = {
            let guard = self
                .config
                .read()
                .map_err(|e| format!("Gagal membaca konfigurasi MCP: {}", e))?;
            (guard.clone(), guard.local_enabled, guard.port)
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
        if let Some(remote_enabled) = payload.remote_enabled {
            next_cfg.remote_enabled = remote_enabled;
        }
        if let Some(custom_opt) = payload.custom_relay_url {
            next_cfg.custom_relay_url = normalize_custom_relay_url(custom_opt)?;
        }
        if let Some(mask_usd) = payload.mask_usd {
            next_cfg.mask_usd = mask_usd;
        }
        if let Some(allow_write) = payload.allow_write {
            next_cfg.allow_write = allow_write;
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

        save_config(&self.data_dir, &next_cfg)?;
        {
            let mut guard = self
                .config
                .write()
                .map_err(|e| format!("Gagal menyimpan state konfigurasi MCP: {}", e))?;
            *guard = next_cfg;
        }

        // TODO(Ticket 4): Sinkronisasi lifecycle relay_client berdasarkan `remote_enabled`.
        self.emit_status_changed();
        Ok(self.get_status())
    }

    pub fn rotate_token(&self) -> Result<McpStatus, String> {
        let new_token = rotate_token_on_disk(&self.data_dir)?;
        {
            let mut guard = self
                .auth_token
                .write()
                .map_err(|e| format!("Gagal memperbarui token MCP di memori: {}", e))?;
            *guard = new_token;
        }
        self.emit_status_changed();
        Ok(self.get_status())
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
        if let Ok(mut relay_tx) = self.relay_shutdown.lock() {
            if let Some(tx) = relay_tx.take() {
                let _ = tx.send(());
            }
        }
        if let Ok(mut state) = self.relay_state.write() {
            *state = RelayState::Disconnected;
        }
    }
}
