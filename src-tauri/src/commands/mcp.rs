use crate::models::MutationResult;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    use super::MutationResult;
    use crate::mcp::audit::McpAuditEntry;
    use crate::mcp::cloudflare_deploy::CloudflareDeployResult;
    use crate::mcp::{McpRuntimeState, McpStatus, UpdateMcpConfigPayload};
    use tauri::State;

    #[tauri::command]
    pub fn get_mcp_status(state: State<'_, McpRuntimeState>) -> Result<McpStatus, String> {
        Ok(state.get_status())
    }

    #[tauri::command]
    pub async fn update_mcp_config(
        state: State<'_, McpRuntimeState>,
        payload: UpdateMcpConfigPayload,
    ) -> Result<MutationResult<McpStatus>, String> {
        match state.apply_config_update(payload).await {
            Ok(status) => Ok(MutationResult::success(status)),
            Err(err) => Ok(MutationResult::fail(err)),
        }
    }

    #[tauri::command]
    pub async fn rotate_mcp_token(
        state: State<'_, McpRuntimeState>,
    ) -> Result<MutationResult<McpStatus>, String> {
        match state.rotate_token().await {
            Ok(status) => Ok(MutationResult::success(status)),
            Err(err) => Ok(MutationResult::fail(err)),
        }
    }

    #[tauri::command]
    pub fn get_mcp_audit_logs(
        state: State<'_, McpRuntimeState>,
    ) -> Result<Vec<McpAuditEntry>, String> {
        Ok(state.get_audit_logs())
    }

    #[tauri::command]
    pub fn clear_mcp_audit_logs(
        state: State<'_, McpRuntimeState>,
    ) -> Result<MutationResult<()>, String> {
        state.clear_audit_logs();
        Ok(MutationResult::ok_unit())
    }

    #[tauri::command]
    pub async fn deploy_mcp_cloudflare_relay(
        state: State<'_, McpRuntimeState>,
        api_token: String,
    ) -> Result<MutationResult<CloudflareDeployResult>, String> {
        match state.deploy_cloudflare_relay(api_token).await {
            Ok(result) => Ok(MutationResult::success(result)),
            Err(err) => Ok(MutationResult::fail(err)),
        }
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile {
    use super::MutationResult;
    use serde::{Deserialize, Serialize};

    const DEFAULT_RELAY_URL: &str = "";
    const MOBILE_UNSUPPORTED_MSG: &str = "MCP Bridge hanya tersedia di aplikasi desktop.";

    #[derive(Debug, Clone, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct McpStatus {
        pub supported: bool,
        pub local_enabled: bool,
        pub local_running: bool,
        pub port: u16,
        pub local_endpoint: String,
        pub remote_enabled: bool,
        pub relay_state: String,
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

    /// Deserializer untuk membedakan field hilang (`None`), `null` (`Some(None)`), dan string (`Some(Some(val))`).
    fn deserialize_double_option<'de, D>(
        deserializer: D,
    ) -> Result<Option<Option<String>>, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        Ok(Some(Option::<String>::deserialize(deserializer)?))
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

    #[derive(Debug, Clone, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct McpAuditEntry {
        pub timestamp_ms: i64,
        pub source: String,
        pub tool_name: String,
        pub status: String,
        pub duration_ms: u64,
        pub summary: String,
    }

    #[tauri::command]
    pub fn get_mcp_status() -> Result<McpStatus, String> {
        Ok(McpStatus {
            supported: false,
            local_enabled: false,
            local_running: false,
            port: 47850,
            local_endpoint: "http://127.0.0.1:47850/mcp".to_string(),
            remote_enabled: false,
            relay_state: "disconnected".to_string(),
            relay_url: DEFAULT_RELAY_URL.to_string(),
            custom_relay_url: None,
            effective_relay_url: DEFAULT_RELAY_URL.to_string(),
            relay_id: String::new(),
            remote_endpoint: String::new(),
            mask_usd: true,
            allow_write: false,
            auth_token: String::new(),
            last_error: None,
        })
    }

    #[tauri::command]
    pub async fn update_mcp_config(
        _payload: UpdateMcpConfigPayload,
    ) -> Result<MutationResult<McpStatus>, String> {
        Ok(MutationResult::fail(MOBILE_UNSUPPORTED_MSG))
    }

    #[tauri::command]
    pub async fn rotate_mcp_token() -> Result<MutationResult<McpStatus>, String> {
        Ok(MutationResult::fail(MOBILE_UNSUPPORTED_MSG))
    }

    #[tauri::command]
    pub fn get_mcp_audit_logs() -> Result<Vec<McpAuditEntry>, String> {
        Ok(Vec::new())
    }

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

    #[tauri::command]
    pub fn clear_mcp_audit_logs() -> Result<MutationResult<()>, String> {
        Ok(MutationResult::fail(MOBILE_UNSUPPORTED_MSG))
    }

    #[tauri::command]
    pub async fn deploy_mcp_cloudflare_relay(
        _api_token: String,
    ) -> Result<MutationResult<CloudflareDeployResult>, String> {
        Ok(MutationResult::fail(MOBILE_UNSUPPORTED_MSG))
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use desktop::*;
#[cfg(any(target_os = "android", target_os = "ios"))]
pub use mobile::*;
