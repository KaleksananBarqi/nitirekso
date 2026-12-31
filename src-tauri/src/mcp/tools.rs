use super::privacy::{
    compute_performance_summary, privacy_mode_label, project_balance, project_trade_detail,
    project_trade_summary,
};
use crate::db::repositories::trades::{PlannedRiskPatch, TradeJournalPatch};
use crate::db::repositories::{balances, reviews, trades};
use crate::models::{
    ChecklistInputItem, CreateReviewDocumentPayload, TradeFilter, UpdateReviewDocumentPayload,
};
use crate::vault::VaultState;
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub const READ_TOOLS: &[&str] = &[
    "list_trades",
    "get_trade",
    "get_trade_meta",
    "get_performance_summary",
    "get_balances",
    "list_review_documents",
    "get_review_document",
];

pub const WRITE_TOOLS: &[&str] = &[
    "update_trade_journal",
    "create_review_document",
    "update_review_document",
];

const DEFAULT_LIST_LIMIT: i64 = 50;
const MAX_LIST_LIMIT: i64 = 200;

pub fn is_read_tool(name: &str) -> bool {
    READ_TOOLS.contains(&name)
}

pub fn is_write_tool(name: &str) -> bool {
    WRITE_TOOLS.contains(&name)
}

pub fn is_known_tool(name: &str) -> bool {
    is_read_tool(name) || is_write_tool(name)
}

/// Konteks eksekusi tool MCP yang terisolasi dari modul kredensial, AI, backup, dan settings mentah.
pub struct ToolExecutionContext<'a> {
    pub conn: &'a Mutex<Connection>,
    pub vault: Option<&'a VaultState>,
    pub app_handle: Option<&'a AppHandle>,
    pub mask_usd: bool,
    pub allow_write: bool,
}

#[derive(Debug, Clone)]
pub enum ToolError {
    UnknownTool(String),
    WriteDisabled(String),
    InvalidParams(String),
    ExecutionError(String),
}

/// Mengembalikan definisi tool MCP sesuai kebijakan `allow_write`.
pub fn tool_definitions(allow_write: bool) -> Vec<Value> {
    let mut defs = vec![
        json!({
            "name": "list_trades",
            "description": "Daftar transaksi jurnal trading nitirekso dengan filter opsional. path screenshot selalu diganti hasScreenshot.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exchange": { "type": "string" },
                    "symbol": { "type": "string" },
                    "from": { "type": "integer", "description": "Epoch milidetik awal (exitTime)" },
                    "to": { "type": "integer", "description": "Epoch milidetik akhir (exitTime)" },
                    "setupTag": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 50 },
                    "offset": { "type": "integer", "minimum": 0, "default": 0 }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "get_trade",
            "description": "Detail lengkap satu transaksi termasuk jurnal, planned risk, checklist, dan tag.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "get_trade_meta",
            "description": "Daftar simbol, setup tag, emotion tag, custom tag, template checklist, dan total trade.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        }),
        json!({
            "name": "get_performance_summary",
            "description": "Ringkasan statistik performa (win rate, totalR, avgR, expectancyR, breakdown setup/emosi/grade; netPnl/profitFactor hanya bila maskUsd nonaktif).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exchange": { "type": "string" },
                    "symbol": { "type": "string" },
                    "from": { "type": "integer" },
                    "to": { "type": "integer" },
                    "setupTag": { "type": "string" }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "get_balances",
            "description": "Daftar saldo bursa. Saat Mode Privasi MCP aktif, seluruh nilai angka disamarkan menjadi null.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        }),
        json!({
            "name": "list_review_documents",
            "description": "Daftar dokumen review/evaluasi periodik (weekly, monthly, free).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "periodType": { "type": "string", "enum": ["weekly", "monthly", "free", "all"] }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "get_review_document",
            "description": "Isi lengkap satu dokumen review/evaluasi.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        }),
    ];

    if allow_write {
        defs.push(json!({
            "name": "update_trade_journal",
            "description": "Memperbarui catatan jurnal dan planned risk trade secara parsial tanpa mengubah angka eksekusi maupun screenshotPath.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tradeId": { "type": "integer" },
                    "setupTag": { "type": ["string", "null"] },
                    "preTradeThesis": { "type": ["string", "null"] },
                    "postTradeReview": { "type": ["string", "null"] },
                    "emotionTag": { "type": ["string", "null"] },
                    "executionGrade": { "type": ["string", "null"] },
                    "tags": { "type": "array", "items": { "type": "string" } },
                    "checklist": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "label": { "type": "string" },
                                "checked": { "type": "boolean" }
                            },
                            "required": ["label", "checked"],
                            "additionalProperties": false
                        }
                    },
                    "plannedRisk": {
                        "type": "object",
                        "properties": {
                            "plannedStop": { "type": ["number", "null"] },
                            "plannedTarget": { "type": ["number", "null"] },
                            "riskAmount": { "type": ["number", "null"] },
                            "plannedRr": { "type": ["number", "null"] }
                        },
                        "additionalProperties": false
                    }
                },
                "required": ["tradeId"],
                "additionalProperties": false
            }
        }));
        defs.push(json!({
            "name": "create_review_document",
            "description": "Membuat dokumen evaluasi/review baru (weekly, monthly, atau free).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "periodType": { "type": "string", "enum": ["weekly", "monthly", "free"] },
                    "periodStart": { "type": ["integer", "null"] },
                    "periodEnd": { "type": ["integer", "null"] },
                    "title": { "type": "string" },
                    "contentMd": { "type": "string" },
                    "tags": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["periodType", "title", "contentMd"],
                "additionalProperties": false
            }
        }));
        defs.push(json!({
            "name": "update_review_document",
            "description": "Memperbarui dokumen evaluasi/review yang sudah ada.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" },
                    "periodType": { "type": "string", "enum": ["weekly", "monthly", "free"] },
                    "periodStart": { "type": ["integer", "null"] },
                    "periodEnd": { "type": ["integer", "null"] },
                    "title": { "type": "string" },
                    "contentMd": { "type": "string" },
                    "tags": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        }));
    }

    defs
}

fn require_object(args: &Value) -> Result<&Map<String, Value>, ToolError> {
    args.as_object()
        .ok_or_else(|| ToolError::InvalidParams("Argumen tool harus berupa objek JSON.".to_string()))
}

fn opt_string(map: &Map<String, Value>, key: &str) -> Result<Option<String>, ToolError> {
    match map.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa string.",
            key
        ))),
    }
}

fn opt_i64(map: &Map<String, Value>, key: &str) -> Result<Option<i64>, ToolError> {
    match map.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n.as_i64().map(Some).ok_or_else(|| {
            ToolError::InvalidParams(format!("Parameter '{}' harus berupa bilangan bulat.", key))
        }),
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa bilangan bulat.",
            key
        ))),
    }
}

fn req_i64(map: &Map<String, Value>, key: &str) -> Result<i64, ToolError> {
    opt_i64(map, key)?
        .ok_or_else(|| ToolError::InvalidParams(format!("Parameter '{}' wajib diisi.", key)))
}

fn req_string_allow_empty(map: &Map<String, Value>, key: &str) -> Result<String, ToolError> {
    match map.get(key) {
        Some(Value::String(s)) => Ok(s.clone()),
        _ => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' wajib berupa string.",
            key
        ))),
    }
}

fn parse_double_opt_string(
    map: &Map<String, Value>,
    key: &str,
) -> Result<Option<Option<String>>, ToolError> {
    match map.get(key) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => Ok(Some(Some(s.clone()))),
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa string atau null.",
            key
        ))),
    }
}

fn parse_double_opt_f64(
    map: &Map<String, Value>,
    key: &str,
) -> Result<Option<Option<f64>>, ToolError> {
    match map.get(key) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::Number(n)) => match n.as_f64() {
            Some(v) if v.is_finite() => Ok(Some(Some(v))),
            _ => Err(ToolError::InvalidParams(format!(
                "Parameter '{}' harus berupa angka valid.",
                key
            ))),
        },
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa angka atau null.",
            key
        ))),
    }
}

fn parse_double_opt_i64(
    map: &Map<String, Value>,
    key: &str,
) -> Result<Option<Option<i64>>, ToolError> {
    match map.get(key) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::Number(n)) => n.as_i64().map(|v| Some(Some(v))).ok_or_else(|| {
            ToolError::InvalidParams(format!("Parameter '{}' harus berupa integer atau null.", key))
        }),
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa integer atau null.",
            key
        ))),
    }
}

fn parse_string_vec(map: &Map<String, Value>, key: &str) -> Result<Option<Vec<String>>, ToolError> {
    match map.get(key) {
        None => Ok(None),
        Some(Value::Array(items)) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                match item.as_str() {
                    Some(s) => out.push(s.to_string()),
                    None => {
                        return Err(ToolError::InvalidParams(format!(
                            "Setiap elemen '{}' harus berupa string.",
                            key
                        )))
                    }
                }
            }
            Ok(Some(out))
        }
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa array string.",
            key
        ))),
    }
}

fn parse_checklist(
    map: &Map<String, Value>,
    key: &str,
) -> Result<Option<Vec<ChecklistInputItem>>, ToolError> {
    match map.get(key) {
        None => Ok(None),
        Some(Value::Array(items)) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let obj = item.as_object().ok_or_else(|| {
                    ToolError::InvalidParams(
                        "Setiap item checklist harus berupa objek { label, checked }.".to_string(),
                    )
                })?;
                let label = obj
                    .get("label")
                    .and_then(Value::as_str)
                    .ok_or_else(|| {
                        ToolError::InvalidParams("Checklist item wajib memiliki 'label'.".to_string())
                    })?
                    .to_string();
                let checked = obj.get("checked").and_then(Value::as_bool).ok_or_else(|| {
                    ToolError::InvalidParams("Checklist item wajib memiliki 'checked'.".to_string())
                })?;
                out.push(ChecklistInputItem { label, checked });
            }
            Ok(Some(out))
        }
        Some(_) => Err(ToolError::InvalidParams(format!(
            "Parameter '{}' harus berupa array checklist.",
            key
        ))),
    }
}

fn parse_trade_filter(map: &Map<String, Value>, apply_limit: bool) -> Result<TradeFilter, ToolError> {
    let limit = if apply_limit {
        let requested = opt_i64(map, "limit")?.unwrap_or(DEFAULT_LIST_LIMIT);
        Some(requested.clamp(1, MAX_LIST_LIMIT))
    } else {
        None
    };
    let offset = if apply_limit {
        Some(opt_i64(map, "offset")?.unwrap_or(0).max(0))
    } else {
        None
    };

    Ok(TradeFilter {
        exchange: opt_string(map, "exchange")?,
        symbol: opt_string(map, "symbol")?,
        from: opt_i64(map, "from")?,
        to: opt_i64(map, "to")?,
        setup_tag: opt_string(map, "setupTag")?,
        limit,
        offset,
    })
}

fn emit_data_changed(app_handle: Option<&AppHandle>) {
    if let Some(app) = app_handle {
        let _ = app.emit("mcp:data-changed", ());
    }
}

/// Mengeksekusi satu tool MCP berdasarkan allowlist dan mode privasi aktif.
/// Mengembalikan pasangan `(payload_json, ringkasan_audit_aman)`.
pub fn execute_tool(
    ctx: &ToolExecutionContext<'_>,
    name: &str,
    args: Value,
) -> Result<(Value, String), ToolError> {
    if !is_known_tool(name) {
        return Err(ToolError::UnknownTool(format!(
            "Tool '{}' tidak terdaftar atau diblokir oleh kebijakan keamanan MCP.",
            name
        )));
    }

    if is_write_tool(name) && !ctx.allow_write {
        return Err(ToolError::WriteDisabled(format!(
            "WriteDisabled: Tool '{}' membutuhkan Allow Journal Write aktif di Settings MCP.",
            name
        )));
    }

    let args_obj = if args.is_null() {
        Value::Object(Map::new())
    } else {
        args
    };
    let map = require_object(&args_obj)?;

    match name {
        "list_trades" => {
            let filter = parse_trade_filter(map, true)?;
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let rows = trades::list_trades(&conn, &filter)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let items: Vec<_> = rows
                .iter()
                .map(|d| project_trade_summary(d, ctx.mask_usd))
                .collect();
            let count = items.len();
            let summary = format!(
                "limit={} offset={} count={}",
                filter.limit.unwrap_or(DEFAULT_LIST_LIMIT),
                filter.offset.unwrap_or(0),
                count
            );
            Ok((
                json!({
                    "privacyMode": privacy_mode_label(ctx.mask_usd),
                    "count": count,
                    "trades": items,
                }),
                summary,
            ))
        }
        "get_trade" => {
            let id = req_i64(map, "id")?;
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let detail = trades::get_trade(&conn, id)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            match detail {
                Some(d) => {
                    let projected = project_trade_detail(&d, ctx.mask_usd);
                    Ok((
                        json!({
                            "privacyMode": privacy_mode_label(ctx.mask_usd),
                            "trade": projected,
                        }),
                        format!("id={}", id),
                    ))
                }
                None => Err(ToolError::ExecutionError(format!(
                    "Transaksi #{} tidak ditemukan.",
                    id
                ))),
            }
        }
        "get_trade_meta" => {
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let meta = trades::get_trade_meta(&conn)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let summary = format!("totalTrades={}", meta.total_trades);
            Ok((
                serde_json::to_value(meta)
                    .map_err(|e| ToolError::ExecutionError(e.to_string()))?,
                summary,
            ))
        }
        "get_performance_summary" => {
            let filter = parse_trade_filter(map, false)?;
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let rows = trades::list_trades(&conn, &filter)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let perf = compute_performance_summary(&rows, ctx.mask_usd);
            let summary = format!("totalTrades={}", perf.total_trades);
            Ok((
                serde_json::to_value(perf)
                    .map_err(|e| ToolError::ExecutionError(e.to_string()))?,
                summary,
            ))
        }
        "get_balances" => {
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let raw = balances::get_all_balances(&conn)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let projected: Vec<_> = raw
                .iter()
                .map(|b| project_balance(b, ctx.mask_usd))
                .collect();
            let count = projected.len();
            Ok((
                json!({
                    "privacyMode": privacy_mode_label(ctx.mask_usd),
                    "note": if ctx.mask_usd {
                        Some("Nominal saldo disamarkan oleh Mode Privasi MCP (r_multiple_only).")
                    } else {
                        None
                    },
                    "balances": projected,
                }),
                format!("count={} masked={}", count, ctx.mask_usd),
            ))
        }
        "list_review_documents" => {
            let period_type = opt_string(map, "periodType")?;
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let docs = reviews::list_review_documents(&conn, period_type.as_deref())
                .map_err(ToolError::ExecutionError)?;
            let count = docs.len();
            Ok((
                json!({
                    "count": count,
                    "documents": docs,
                }),
                format!("count={}", count),
            ))
        }
        "get_review_document" => {
            let id = req_i64(map, "id")?;
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let doc = reviews::get_review_document(&conn, id)
                .map_err(ToolError::ExecutionError)?;
            match doc {
                Some(d) => Ok((json!({ "document": d }), format!("id={}", id))),
                None => Err(ToolError::ExecutionError(format!(
                    "Dokumen evaluasi #{} tidak ditemukan.",
                    id
                ))),
            }
        }
        "update_trade_journal" => {
            let trade_id = req_i64(map, "tradeId")?;
            let planned_risk = match map.get("plannedRisk") {
                None => None,
                Some(Value::Null) => None,
                Some(Value::Object(pr)) => Some(PlannedRiskPatch {
                    planned_stop: parse_double_opt_f64(pr, "plannedStop")?,
                    planned_target: parse_double_opt_f64(pr, "plannedTarget")?,
                    risk_amount: parse_double_opt_f64(pr, "riskAmount")?,
                    planned_rr: parse_double_opt_f64(pr, "plannedRr")?,
                }),
                Some(_) => {
                    return Err(ToolError::InvalidParams(
                        "Parameter 'plannedRisk' harus berupa objek JSON.".to_string(),
                    ))
                }
            };

            let patch = TradeJournalPatch {
                setup_tag: parse_double_opt_string(map, "setupTag")?,
                pre_trade_thesis: parse_double_opt_string(map, "preTradeThesis")?,
                post_trade_review: parse_double_opt_string(map, "postTradeReview")?,
                emotion_tag: parse_double_opt_string(map, "emotionTag")?,
                execution_grade: parse_double_opt_string(map, "executionGrade")?,
                tags: parse_string_vec(map, "tags")?,
                checklist: parse_checklist(map, "checklist")?,
                planned_risk,
            };

            let mut conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let before = trades::get_trade(&conn, trade_id).ok().flatten();
            let updated = trades::update_trade_journal_only(&mut conn, trade_id, &patch)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            if !updated {
                return Err(ToolError::ExecutionError(format!(
                    "Transaksi #{} tidak ditemukan.",
                    trade_id
                )));
            }
            let after = trades::get_trade(&conn, trade_id)
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?
                .ok_or_else(|| {
                    ToolError::ExecutionError("Transaksi gagal dimuat setelah diperbarui.".to_string())
                })?;

            if let Some(vault) = ctx.vault {
                let _ = vault.emit_trade_update_diff_if_connected(
                    &conn,
                    trade_id,
                    before.as_ref(),
                    Some(&after),
                );
            }
            drop(conn);
            emit_data_changed(ctx.app_handle);

            let projected = project_trade_detail(&after, ctx.mask_usd);
            Ok((
                json!({
                    "ok": true,
                    "privacyMode": privacy_mode_label(ctx.mask_usd),
                    "trade": projected,
                }),
                format!("tradeId={}", trade_id),
            ))
        }
        "create_review_document" => {
            let payload = CreateReviewDocumentPayload {
                period_type: req_string_allow_empty(map, "periodType")?,
                period_start: opt_i64(map, "periodStart")?,
                period_end: opt_i64(map, "periodEnd")?,
                title: req_string_allow_empty(map, "title")?,
                content_md: req_string_allow_empty(map, "contentMd")?,
                tags: parse_string_vec(map, "tags")?,
            };
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let doc = reviews::create_review_document(&conn, &payload)
                .map_err(ToolError::ExecutionError)?;
            if let Some(vault) = ctx.vault {
                let _ = vault.emit_review_document_if_connected(&conn, doc.id);
            }
            drop(conn);
            emit_data_changed(ctx.app_handle);

            let doc_id = doc.id;
            Ok((json!({ "ok": true, "document": doc }), format!("id={}", doc_id)))
        }
        "update_review_document" => {
            let id = req_i64(map, "id")?;
            let payload = UpdateReviewDocumentPayload {
                period_type: opt_string(map, "periodType")?,
                period_start: parse_double_opt_i64(map, "periodStart")?,
                period_end: parse_double_opt_i64(map, "periodEnd")?,
                title: opt_string(map, "title")?,
                content_md: match map.get("contentMd") {
                    None => None,
                    Some(Value::String(s)) => Some(s.clone()),
                    Some(_) => {
                        return Err(ToolError::InvalidParams(
                            "Parameter 'contentMd' harus berupa string.".to_string(),
                        ))
                    }
                },
                tags: parse_string_vec(map, "tags")?,
            };
            let conn = ctx
                .conn
                .lock()
                .map_err(|e| ToolError::ExecutionError(e.to_string()))?;
            let doc = reviews::update_review_document(&conn, id, &payload)
                .map_err(ToolError::ExecutionError)?;
            if let Some(vault) = ctx.vault {
                let _ = vault.emit_review_document_if_connected(&conn, doc.id);
            }
            drop(conn);
            emit_data_changed(ctx.app_handle);

            Ok((json!({ "ok": true, "document": doc }), format!("id={}", id)))
        }
        _ => Err(ToolError::UnknownTool(format!(
            "Tool '{}' tidak dikenal.",
            name
        ))),
    }
}
