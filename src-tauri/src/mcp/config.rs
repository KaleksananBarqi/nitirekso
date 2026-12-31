use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use uuid::Uuid;

pub const DEFAULT_MCP_PORT: u16 = 47850;
pub const DEFAULT_RELAY_URL: &str = "";
const LEGACY_SHARED_RELAY_URL: &str = "https://mcp-relay.nitirekso.workers.dev";
pub const CONFIG_FILE_NAME: &str = "mcp-config.json";
pub const TOKEN_FILE_NAME: &str = "mcp-token.bin";
pub const KEY_FILE_NAME: &str = "mcp-key.bin";
const NONCE_LEN: usize = 12;

/// Konfigurasi lokal MCP Bridge per perangkat (tidak disinkronkan ke Sync Vault).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpLocalConfig {
    #[serde(default)]
    pub local_enabled: bool,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub remote_enabled: bool,
    #[serde(default = "default_relay_url")]
    pub relay_url: String,
    #[serde(default)]
    pub custom_relay_url: Option<String>,
    #[serde(default = "default_relay_id")]
    pub relay_id: String,
    #[serde(default = "default_mask_usd")]
    pub mask_usd: bool,
    #[serde(default)]
    pub allow_write: bool,
}

fn default_port() -> u16 {
    DEFAULT_MCP_PORT
}

fn default_relay_url() -> String {
    DEFAULT_RELAY_URL.to_string()
}

fn default_relay_id() -> String {
    Uuid::new_v4().to_string()
}

fn default_mask_usd() -> bool {
    true
}

impl Default for McpLocalConfig {
    fn default() -> Self {
        Self {
            local_enabled: false,
            port: DEFAULT_MCP_PORT,
            remote_enabled: false,
            relay_url: DEFAULT_RELAY_URL.to_string(),
            custom_relay_url: None,
            relay_id: Uuid::new_v4().to_string(),
            mask_usd: true,
            allow_write: false,
        }
    }
}

impl McpLocalConfig {
    /// Menghasilkan URL relay efektif: `custom_relay_url` tanpa trailing slash jika terisi.
    pub fn effective_relay_url(&self) -> String {
        if let Some(custom) = self.custom_relay_url.as_deref() {
            let trimmed = custom.trim().trim_end_matches('/');
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        self.relay_url.trim().trim_end_matches('/').to_string()
    }

    pub fn local_endpoint(&self) -> String {
        format!("http://127.0.0.1:{}/mcp", self.port)
    }

    pub fn remote_endpoint(&self) -> String {
        let effective = self.effective_relay_url();
        if effective.is_empty() {
            String::new()
        } else {
            format!("{}/r/{}/mcp", effective, self.relay_id)
        }
    }
}

/// Memvalidasi URL relay kustom bila diisi (wajib `https://` atau loopback lokal).
pub fn normalize_custom_relay_url(raw: Option<String>) -> Result<Option<String>, String> {
    let Some(value) = raw else {
        return Ok(None);
    };
    let trimmed = value.trim().trim_end_matches('/').to_string();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let parsed = reqwest::Url::parse(&trimmed)
        .map_err(|_| "Custom Relay URL tidak valid.".to_string())?;
    let host = parsed.host_str().unwrap_or("");
    if host.is_empty() {
        return Err("Custom Relay URL tidak memiliki host yang valid.".to_string());
    }
    let scheme = parsed.scheme();
    let is_https = scheme == "https";
    let is_local_http = scheme == "http"
        && matches!(host, "127.0.0.1" | "localhost" | "::1" | "[::1]");
    if !is_https && !is_local_http {
        return Err(
            "Custom Relay URL wajib memakai https:// (atau http://127.0.0.1/localhost/[::1] untuk pengembangan lokal)."
                .to_string(),
        );
    }
    Ok(Some(trimmed))
}

/// Membangkitkan Bearer token acak 256-bit (32 byte hex lowercase).
pub fn generate_auth_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn write_file_secure(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Gagal membuat direktori konfigurasi MCP: {}", e))?;
    }

    let tmp_path = path.with_extension("tmp");
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }

    let mut file = options
        .open(&tmp_path)
        .map_err(|e| format!("Gagal membuka file sementara MCP: {}", e))?;
    file.write_all(bytes)
        .map_err(|e| format!("Gagal menulis file MCP: {}", e))?;
    file.sync_all()
        .map_err(|e| format!("Gagal menyinkronkan file MCP ke disk: {}", e))?;
    drop(file);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
    }

    fs::rename(&tmp_path, path)
        .map_err(|e| format!("Gagal menyimpan file MCP secara atomik: {}", e))?;
    Ok(())
}

pub fn load_or_create_key(dir: &Path) -> Result<[u8; 32], String> {
    let key_path = dir.join(KEY_FILE_NAME);
    if key_path.exists() {
        let raw = fs::read(&key_path)
            .map_err(|e| format!("Gagal membaca kunci lokal MCP: {}", e))?;
        let key: [u8; 32] = raw
            .try_into()
            .map_err(|_| "Panjang kunci lokal MCP tidak valid (harus 32 byte).".to_string())?;
        return Ok(key);
    }

    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    write_file_secure(&key_path, &key)?;
    Ok(key)
}

pub fn encrypt_token_bytes(key: &[u8; 32], token: &str) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| format!("Gagal inisialisasi AES-256-GCM: {}", e))?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, token.as_bytes())
        .map_err(|e| format!("Gagal mengenkripsi token MCP: {}", e))?;

    let mut out = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_token_bytes(key: &[u8; 32], blob: &[u8]) -> Result<String, String> {
    if blob.len() <= NONCE_LEN {
        return Err("Data token MCP terenkripsi terlalu pendek atau rusak.".to_string());
    }
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| format!("Gagal inisialisasi AES-256-GCM: {}", e))?;
    let nonce = Nonce::from_slice(&blob[..NONCE_LEN]);
    let plaintext = cipher
        .decrypt(nonce, &blob[NONCE_LEN..])
        .map_err(|_| "Gagal mendekripsi token MCP (kunci tidak cocok atau data diubah).".to_string())?;
    String::from_utf8(plaintext)
        .map_err(|_| "Isi token MCP hasil dekripsi bukan UTF-8 valid.".to_string())
}

pub fn save_encrypted_token(dir: &Path, key: &[u8; 32], token: &str) -> Result<(), String> {
    let blob = encrypt_token_bytes(key, token)?;
    write_file_secure(&dir.join(TOKEN_FILE_NAME), &blob)
}

pub fn load_or_create_token(dir: &Path) -> Result<String, String> {
    let key = load_or_create_key(dir)?;
    let token_path = dir.join(TOKEN_FILE_NAME);
    if token_path.exists() {
        let blob = fs::read(&token_path)
            .map_err(|e| format!("Gagal membaca file token MCP: {}", e))?;
        return decrypt_token_bytes(&key, &blob);
    }

    let token = generate_auth_token();
    save_encrypted_token(dir, &key, &token)?;
    Ok(token)
}

pub fn rotate_token_on_disk(dir: &Path) -> Result<String, String> {
    let key = load_or_create_key(dir)?;
    let token = generate_auth_token();
    save_encrypted_token(dir, &key, &token)?;
    Ok(token)
}

pub fn load_or_create_config(dir: &Path) -> Result<McpLocalConfig, String> {
    let path = dir.join(CONFIG_FILE_NAME);
    if path.exists() {
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Gagal membaca konfigurasi lokal MCP: {}", e))?;
        let mut cfg: McpLocalConfig = serde_json::from_str(&raw)
            .map_err(|e| format!("Format mcp-config.json tidak valid: {}", e))?;
        if cfg.relay_url.trim().trim_end_matches('/') == LEGACY_SHARED_RELAY_URL {
            cfg.relay_url = DEFAULT_RELAY_URL.to_string();
            cfg.remote_enabled = if cfg.custom_relay_url.as_deref().map(str::trim).unwrap_or("").is_empty() {
                false
            } else {
                cfg.remote_enabled
            };
            save_config(dir, &cfg)?;
        }
        if cfg.relay_id.trim().is_empty() {
            cfg.relay_id = Uuid::new_v4().to_string();
            save_config(dir, &cfg)?;
        }
        return Ok(cfg);
    }

    let cfg = McpLocalConfig::default();
    save_config(dir, &cfg)?;
    Ok(cfg)
}

pub fn save_config(dir: &Path, config: &McpLocalConfig) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(config)
        .map_err(|e| format!("Gagal serialisasi konfigurasi MCP: {}", e))?;
    write_file_secure(&dir.join(CONFIG_FILE_NAME), &json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nitirekso-mcp-cfg-test-{}-{}",
            label,
            Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_config_defaults_and_endpoints() {
        let dir = make_temp_dir("defaults");
        let cfg = load_or_create_config(&dir).unwrap();
        assert!(!cfg.local_enabled);
        assert_eq!(cfg.port, 47850);
        assert!(!cfg.remote_enabled);
        assert_eq!(cfg.relay_url, "");
        assert!(cfg.custom_relay_url.is_none());
        assert!(cfg.mask_usd);
        assert!(!cfg.allow_write);
        assert!(!cfg.relay_id.is_empty());
        assert_eq!(cfg.local_endpoint(), "http://127.0.0.1:47850/mcp");
        assert_eq!(cfg.effective_relay_url(), "");
        assert_eq!(cfg.remote_endpoint(), "");

        let mut custom = cfg.clone();
        custom.custom_relay_url = Some("  https://relay.contoh.dev/// ".to_string());
        assert_eq!(custom.effective_relay_url(), "https://relay.contoh.dev");
        assert_eq!(
            custom.remote_endpoint(),
            format!("https://relay.contoh.dev/r/{}/mcp", cfg.relay_id)
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_token_is_encrypted_at_rest_and_rotates_cleanly() {
        let dir = make_temp_dir("token");
        let first = load_or_create_token(&dir).unwrap();
        assert_eq!(first.len(), 64);

        // Pastikan file di disk bukan plaintext token
        let raw_disk = fs::read(dir.join(TOKEN_FILE_NAME)).unwrap();
        assert!(!raw_disk.windows(first.len()).any(|w| w == first.as_bytes()));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.join(TOKEN_FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
            let key_mode = fs::metadata(dir.join(KEY_FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(key_mode, 0o600);
        }

        // Memuat ulang harus mengembalikan token yang sama
        let reloaded = load_or_create_token(&dir).unwrap();
        assert_eq!(reloaded, first);

        // Rotasi harus menghasilkan token baru dan langsung bertahan di disk
        let rotated = rotate_token_on_disk(&dir).unwrap();
        assert_eq!(rotated.len(), 64);
        assert_ne!(rotated, first);
        assert_eq!(load_or_create_token(&dir).unwrap(), rotated);

        // Modifikasi ciphertext harus gagal didekripsi
        let mut tampered = fs::read(dir.join(TOKEN_FILE_NAME)).unwrap();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xFF;
        fs::write(dir.join(TOKEN_FILE_NAME), tampered).unwrap();
        assert!(load_or_create_token(&dir).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_normalize_custom_relay_url() {
        assert_eq!(normalize_custom_relay_url(None).unwrap(), None);
        assert_eq!(
            normalize_custom_relay_url(Some("   ".to_string())).unwrap(),
            None
        );
        assert_eq!(
            normalize_custom_relay_url(Some("https://my-relay.workers.dev/".to_string())).unwrap(),
            Some("https://my-relay.workers.dev".to_string())
        );
        assert_eq!(
            normalize_custom_relay_url(Some("https://mcp-relay.example.com".to_string())).unwrap(),
            Some("https://mcp-relay.example.com".to_string())
        );
        assert_eq!(
            normalize_custom_relay_url(Some("http://127.0.0.1:8787/".to_string())).unwrap(),
            Some("http://127.0.0.1:8787".to_string())
        );
        assert_eq!(
            normalize_custom_relay_url(Some("http://localhost:8787".to_string())).unwrap(),
            Some("http://localhost:8787".to_string())
        );
        assert_eq!(
            normalize_custom_relay_url(Some("http://[::1]:8787".to_string())).unwrap(),
            Some("http://[::1]:8787".to_string())
        );
        assert!(normalize_custom_relay_url(Some("http://localhost.evil.com".to_string())).is_err());
        assert!(normalize_custom_relay_url(Some("http://127.0.0.1.evil.com".to_string())).is_err());
        assert!(normalize_custom_relay_url(Some("http://example.com".to_string())).is_err());
        assert!(normalize_custom_relay_url(Some("http://evil.example".to_string())).is_err());
        assert!(normalize_custom_relay_url(Some("http://localhost@evil.com".to_string())).is_err());
        assert!(normalize_custom_relay_url(Some("ftp://relay.example".to_string())).is_err());
    }
}
