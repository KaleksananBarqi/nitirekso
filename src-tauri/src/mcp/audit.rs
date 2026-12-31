use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::time::{SystemTime, UNIX_EPOCH};

pub const AUDIT_LOG_CAPACITY: usize = 50;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum McpSource {
    Local,
    Relay,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum McpAuditStatus {
    Ok,
    Denied,
    Error,
}

/// Satu baris catatan audit in-memory (tanpa token maupun payload sensitif).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpAuditEntry {
    pub timestamp_ms: i64,
    pub source: McpSource,
    pub tool_name: String,
    pub status: McpAuditStatus,
    pub duration_ms: u64,
    pub summary: String,
}

/// Ring buffer in-memory dengan kapasitas tetap 50 entri terakhir.
#[derive(Debug, Default)]
pub struct McpAuditLog {
    entries: VecDeque<McpAuditEntry>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn truncate_summary(raw: &str, max_chars: usize) -> String {
    let cleaned = raw.replace(['\r', '\n'], " ");
    let mut out = String::new();
    for (idx, ch) in cleaned.chars().enumerate() {
        if idx >= max_chars {
            out.push_str("...");
            break;
        }
        out.push(ch);
    }
    out
}

impl McpAuditLog {
    pub fn new() -> Self {
        Self {
            entries: VecDeque::with_capacity(AUDIT_LOG_CAPACITY),
        }
    }

    pub fn record(
        &mut self,
        source: McpSource,
        tool_name: impl Into<String>,
        status: McpAuditStatus,
        duration_ms: u64,
        summary: impl AsRef<str>,
    ) {
        if self.entries.len() >= AUDIT_LOG_CAPACITY {
            self.entries.pop_front();
        }
        self.entries.push_back(McpAuditEntry {
            timestamp_ms: now_ms(),
            source,
            tool_name: tool_name.into(),
            status,
            duration_ms,
            summary: truncate_summary(summary.as_ref(), 160),
        });
    }

    /// Mengembalikan salinan log dari yang paling baru ke paling lama.
    pub fn list(&self) -> Vec<McpAuditEntry> {
        self.entries.iter().rev().cloned().collect()
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_audit_ring_buffer_caps_at_50_entries() {
        let mut log = McpAuditLog::new();
        for i in 0..65 {
            log.record(
                if i % 2 == 0 {
                    McpSource::Local
                } else {
                    McpSource::Relay
                },
                format!("list_trades_{}", i),
                McpAuditStatus::Ok,
                i as u64,
                format!("summary {}", i),
            );
        }

        let entries = log.list();
        assert_eq!(entries.len(), 50);
        // Urutan terbaru di depan
        assert_eq!(entries[0].tool_name, "list_trades_64");
        assert_eq!(entries[49].tool_name, "list_trades_15");

        log.clear();
        assert!(log.list().is_empty());
    }
}
