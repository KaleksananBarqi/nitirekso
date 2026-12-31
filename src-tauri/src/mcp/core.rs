use super::audit::{McpAuditLog, McpAuditStatus, McpSource};
use super::http_server::McpToolBackend;
use super::tools::{execute_tool, tool_definitions, ToolError, ToolExecutionContext};
use crate::db::DbState;
use crate::vault::VaultState;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::Manager;

pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";
pub const JSONRPC_PARSE_ERROR: i64 = -32700;
pub const JSONRPC_INVALID_REQUEST: i64 = -32600;
pub const JSONRPC_METHOD_NOT_FOUND: i64 = -32601;
pub const JSONRPC_INVALID_PARAMS: i64 = -32602;
pub const JSONRPC_INTERNAL_ERROR: i64 = -32603;
pub const MCP_ERR_WRITE_DISABLED: i64 = -32001;

/// Hasil dispatcher JSON-RPC yang dipakai bersama oleh transport HTTP lokal dan relay WebSocket.
#[derive(Debug, Clone)]
pub struct McpCoreResponse {
    pub http_status: u16,
    pub body: Option<Value>,
}

fn ok_response(id: Value, result: Value) -> McpCoreResponse {
    McpCoreResponse {
        http_status: 200,
        body: Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result,
        })),
    }
}

fn error_response(id: Value, code: i64, message: impl Into<String>, data: Option<Value>) -> McpCoreResponse {
    let mut err = json!({
        "code": code,
        "message": message.into(),
    });
    if let Some(d) = data {
        err["data"] = d;
    }
    McpCoreResponse {
        http_status: 200,
        body: Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": err,
        })),
    }
}

fn record_audit(
    audit: &Mutex<McpAuditLog>,
    source: McpSource,
    tool_name: &str,
    status: McpAuditStatus,
    started: Instant,
    summary: &str,
) {
    if let Ok(mut log) = audit.lock() {
        log.record(
            source,
            tool_name,
            status,
            started.elapsed().as_millis() as u64,
            summary,
        );
    }
}

/// Dispatcher JSON-RPC 2.0 untuk protokol MCP (Streamable HTTP maupun Managed Relay).
pub fn handle_json_rpc(
    ctx: &ToolExecutionContext<'_>,
    audit: &Mutex<McpAuditLog>,
    source: McpSource,
    raw_body: &str,
) -> McpCoreResponse {
    let req: Value = match serde_json::from_str(raw_body) {
        Ok(v) => v,
        Err(_) => {
            return error_response(Value::Null, JSONRPC_PARSE_ERROR, "Parse error: JSON tidak valid.", None);
        }
    };

    let Some(obj) = req.as_object() else {
        return error_response(Value::Null, JSONRPC_INVALID_REQUEST, "Invalid Request: objek JSON diharapkan.", None);
    };

    let jsonrpc_ok = obj.get("jsonrpc").and_then(Value::as_str) == Some("2.0");
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        return error_response(
            obj.get("id").cloned().unwrap_or(Value::Null),
            JSONRPC_INVALID_REQUEST,
            "Invalid Request: field 'method' wajib ada.",
            None,
        );
    };
    if !jsonrpc_ok {
        return error_response(
            obj.get("id").cloned().unwrap_or(Value::Null),
            JSONRPC_INVALID_REQUEST,
            "Invalid Request: 'jsonrpc' harus bernilai '2.0'.",
            None,
        );
    }

    let id = obj.get("id").cloned();
    let params = obj.get("params").cloned().unwrap_or_else(|| json!({}));

    // Notifikasi MCP tidak memiliki `id` dan dijawab 202 tanpa body.
    if method == "notifications/initialized" || (method.starts_with("notifications/") && id.is_none()) {
        return McpCoreResponse {
            http_status: 202,
            body: None,
        };
    }

    let req_id = id.unwrap_or(Value::Null);
    match method {
        "initialize" => ok_response(
            req_id,
            json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {
                    "tools": {
                        "listChanged": false
                    }
                },
                "serverInfo": {
                    "name": "nitirekso-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }),
        ),
        "ping" => ok_response(req_id, json!({})),
        "tools/list" => ok_response(
            req_id,
            json!({
                "tools": tool_definitions(ctx.allow_write)
            }),
        ),
        "tools/call" => {
            let started = Instant::now();
            let Some(tool_name) = params.get("name").and_then(Value::as_str) else {
                record_audit(
                    audit,
                    source,
                    "(missing)",
                    McpAuditStatus::Error,
                    started,
                    "missing tool name",
                );
                return error_response(
                    req_id,
                    JSONRPC_INVALID_PARAMS,
                    "Invalid params: 'name' wajib diisi.",
                    None,
                );
            };
            let tool_args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));

            match execute_tool(ctx, tool_name, tool_args) {
                Ok((payload, summary)) => {
                    record_audit(audit, source, tool_name, McpAuditStatus::Ok, started, &summary);
                    let text = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
                    ok_response(
                        req_id,
                        json!({
                            "content": [{ "type": "text", "text": text }],
                            "structuredContent": payload,
                            "isError": false
                        }),
                    )
                }
                Err(ToolError::UnknownTool(msg)) => {
                    record_audit(audit, source, tool_name, McpAuditStatus::Denied, started, "unknown/blocked tool");
                    error_response(
                        req_id,
                        JSONRPC_METHOD_NOT_FOUND,
                        msg,
                        Some(json!({ "code": "UnknownTool" })),
                    )
                }
                Err(ToolError::WriteDisabled(msg)) => {
                    record_audit(audit, source, tool_name, McpAuditStatus::Denied, started, "WriteDisabled");
                    error_response(
                        req_id,
                        MCP_ERR_WRITE_DISABLED,
                        msg,
                        Some(json!({ "code": "WriteDisabled" })),
                    )
                }
                Err(ToolError::InvalidParams(msg)) => {
                    record_audit(audit, source, tool_name, McpAuditStatus::Error, started, "invalid params");
                    error_response(req_id, JSONRPC_INVALID_PARAMS, msg, None)
                }
                Err(ToolError::ExecutionError(msg)) => {
                    record_audit(audit, source, tool_name, McpAuditStatus::Error, started, "execution error");
                    error_response(req_id, JSONRPC_INTERNAL_ERROR, msg, None)
                }
            }
        }
        _ => error_response(
            req_id,
            JSONRPC_METHOD_NOT_FOUND,
            format!("Method '{}' tidak didukung.", method),
            None,
        ),
    }
}

/// Menjalankan dispatcher JSON-RPC di blocking pool agar transport async tetap responsif.
pub async fn dispatch_json_rpc_async(
    backend: McpToolBackend,
    audit: Arc<Mutex<McpAuditLog>>,
    source: McpSource,
    raw_body: String,
    mask_usd: bool,
    allow_write: bool,
) -> Result<McpCoreResponse, tokio::task::JoinError> {
    tokio::task::spawn_blocking(move || match backend {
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
            handle_json_rpc(&ctx, &audit, source, &raw_body)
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
            handle_json_rpc(&ctx, &audit, source, &raw_body)
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;
    use crate::db::repositories::{balances, trades};
    use crate::models::{AccountBalance, ChecklistInputItem, JournalInput, PlannedRiskInput, TradeInput};
    use rusqlite::{params, Connection};

    fn setup_db() -> (Mutex<Connection>, i64) {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();

        let input = TradeInput {
            exchange: "binance".to_string(),
            external_id: Some("sync-exec-99".to_string()),
            symbol: "BTCUSDT".to_string(),
            direction: "long".to_string(),
            entry_price: 65000.0,
            exit_price: 67000.0,
            entry_time: 1_700_000_000_000,
            exit_time: 1_700_003_600_000,
            size: 0.2,
            leverage: 10.0,
            margin_mode: Some("isolated".to_string()),
            realized_pnl: 400.0,
            fee_open: 6.5,
            fee_close: 6.7,
            funding_fee: -1.2,
        };
        let journal = JournalInput {
            setup_tag: Some("Breakout".to_string()),
            pre_trade_thesis: Some("Breakout 1H".to_string()),
            post_trade_review: Some("Eksekusi awal".to_string()),
            emotion_tag: Some("Tenang".to_string()),
            execution_grade: Some("B".to_string()),
            screenshot_path: Some("/abs/secret/chart-99.png".to_string()),
            tags: Some(vec!["London".to_string()]),
            checklist: Some(vec![ChecklistInputItem {
                label: "SL terpasang".to_string(),
                checked: true,
            }]),
        };
        let risk = PlannedRiskInput {
            planned_stop: Some(64000.0),
            planned_target: Some(68000.0),
            risk_amount: Some(200.0),
            planned_rr: Some(3.0),
        };
        let trade_id = trades::create_trade(&mut conn, &input, Some(&journal), Some(&risk)).unwrap();
        conn.execute(
            "UPDATE trades SET fee_open_maker = 0.4, fee_close_maker = 0.5, pnl_source = 'exchange_reported' WHERE id = ?1",
            params![trade_id],
        )
        .unwrap();

        balances::upsert_balances(
            &mut conn,
            &[AccountBalance {
                exchange: "binance".to_string(),
                asset: "USDT".to_string(),
                total: 5000.0,
                available: 4200.0,
                unrealized_pnl: 120.0,
                updated_at: 1_700_003_600_000,
            }],
        )
        .unwrap();

        (Mutex::new(conn), trade_id)
    }

    #[test]
    fn test_forbidden_and_unknown_tools_are_rejected() {
        let (conn, _) = setup_db();
        let audit = Mutex::new(McpAuditLog::new());
        let ctx = ToolExecutionContext {
            conn: &conn,
            vault: None,
            app_handle: None,
            mask_usd: true,
            allow_write: true,
        };

        for bad_tool in ["delete_trade", "get_credentials", "get_settings", "delete_review_document"] {
            let body = json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": { "name": bad_tool, "arguments": {} }
            })
            .to_string();
            let resp = handle_json_rpc(&ctx, &audit, McpSource::Local, &body);
            assert_eq!(resp.http_status, 200);
            let json = resp.body.unwrap();
            assert_eq!(json["error"]["code"], JSONRPC_METHOD_NOT_FOUND);
        }

        let logs = audit.lock().unwrap().list();
        assert_eq!(logs.len(), 4);
        assert!(logs.iter().all(|e| e.status == McpAuditStatus::Denied));
    }

    #[test]
    fn test_write_tools_hidden_and_denied_when_allow_write_false() {
        let (conn, trade_id) = setup_db();
        let audit = Mutex::new(McpAuditLog::new());
        let ctx = ToolExecutionContext {
            conn: &conn,
            vault: None,
            app_handle: None,
            mask_usd: true,
            allow_write: false,
        };

        // tools/list hanya menampilkan 7 tool baca
        let list_resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
        );
        let tools = list_resp.body.unwrap()["result"]["tools"].as_array().unwrap().clone();
        assert_eq!(tools.len(), 7);
        assert!(!tools.iter().any(|t| t["name"] == "update_trade_journal"));

        // Panggilan langsung update_trade_journal wajib ditolak WriteDisabled dan dicatat denied
        let call_body = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "update_trade_journal",
                "arguments": { "tradeId": trade_id, "postTradeReview": "hack" }
            }
        })
        .to_string();
        let resp = handle_json_rpc(&ctx, &audit, McpSource::Local, &call_body);
        let json = resp.body.unwrap();
        assert_eq!(json["error"]["code"], MCP_ERR_WRITE_DISABLED);
        assert_eq!(json["error"]["data"]["code"], "WriteDisabled");

        let logs = audit.lock().unwrap().list();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].status, McpAuditStatus::Denied);
        assert_eq!(logs[0].tool_name, "update_trade_journal");
    }

    #[test]
    fn test_update_trade_journal_via_mcp_preserves_execution_and_screenshot() {
        let (conn, trade_id) = setup_db();
        let audit = Mutex::new(McpAuditLog::new());
        let ctx = ToolExecutionContext {
            conn: &conn,
            vault: None,
            app_handle: None,
            mask_usd: true,
            allow_write: true,
        };

        let call_body = json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": {
                "name": "update_trade_journal",
                "arguments": {
                    "tradeId": trade_id,
                    "postTradeReview": "Disiplin penuh",
                    "executionGrade": "A",
                    "tags": ["London", "APlus"]
                }
            }
        })
        .to_string();
        let resp = handle_json_rpc(&ctx, &audit, McpSource::Relay, &call_body);
        let json = resp.body.unwrap();
        assert!(json.get("error").is_none());
        let sc = &json["result"]["structuredContent"];
        assert_eq!(sc["ok"], true);
        assert_eq!(sc["privacyMode"], "r_multiple_only");
        assert!(sc["trade"]["realizedPnl"].is_null());
        assert_eq!(sc["trade"]["journal"]["hasScreenshot"], true);
        assert!(sc["trade"]["journal"].get("screenshotPath").is_none());
        assert!(!json.to_string().contains("chart-99.png"));

        // Cek langsung ke DB bahwa kolom eksekusi & screenshot_path tetap utuh 100%
        let saved = trades::get_trade(&conn.lock().unwrap(), trade_id).unwrap().unwrap();
        assert_eq!(saved.trade.entry_price, 65000.0);
        assert_eq!(saved.trade.exit_price, 67000.0);
        assert_eq!(saved.trade.size, 0.2);
        assert_eq!(saved.trade.realized_pnl, 400.0);
        assert_eq!(saved.trade.fee_open, 6.5);
        assert_eq!(saved.trade.fee_close, 6.7);
        assert_eq!(saved.trade.fee_open_maker, Some(0.4));
        assert_eq!(saved.trade.fee_close_maker, Some(0.5));
        assert_eq!(saved.trade.funding_fee, -1.2);
        assert_eq!(saved.trade.external_id.as_deref(), Some("sync-exec-99"));
        assert_eq!(saved.trade.pnl_source, "exchange_reported");
        assert_eq!(
            saved.journal.unwrap().screenshot_path.as_deref(),
            Some("/abs/secret/chart-99.png")
        );

        // Pastikan audit log tidak menyimpan isi teks jurnal maupun path screenshot
        let logs = audit.lock().unwrap().list();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].status, McpAuditStatus::Ok);
        assert!(!logs[0].summary.contains("Disiplin penuh"));
        assert!(!logs[0].summary.contains("chart-99.png"));
    }

    #[test]
    fn test_read_tools_mask_usd_and_review_crud_roundtrip() {
        let (conn, trade_id) = setup_db();
        let audit = Mutex::new(McpAuditLog::new());
        let ctx = ToolExecutionContext {
            conn: &conn,
            vault: None,
            app_handle: None,
            mask_usd: true,
            allow_write: true,
        };

        // get_balances tersamar
        let bal_resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_balances","arguments":{}}}"#,
        );
        let bal_sc = &bal_resp.body.unwrap()["result"]["structuredContent"];
        assert_eq!(bal_sc["privacyMode"], "r_multiple_only");
        assert!(bal_sc["balances"][0]["total"].is_null());
        assert!(bal_sc["balances"][0]["available"].is_null());
        assert!(bal_sc["balances"][0]["unrealizedPnl"].is_null());

        // get_trade tersamar & tanpa path screenshot
        let trade_resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "get_trade", "arguments": { "id": trade_id } }
            })
            .to_string(),
        );
        let t_json = trade_resp.body.unwrap();
        let t_sc = &t_json["result"]["structuredContent"]["trade"];
        assert_eq!(t_sc["entryPrice"], 65000.0);
        assert_eq!(t_sc["exitPrice"], 67000.0);
        assert_eq!(t_sc["rMultiple"], 2.0);
        assert_eq!(t_sc["leverage"], 10.0);
        assert!(t_sc["size"].is_null());
        assert!(t_sc["realizedPnl"].is_null());
        assert!(t_sc["plannedRisk"]["riskAmount"].is_null());
        assert!(!t_json.to_string().contains("chart-99.png"));

        // get_performance_summary
        let perf_resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_performance_summary","arguments":{}}}"#,
        );
        let p_sc = &perf_resp.body.unwrap()["result"]["structuredContent"];
        assert_eq!(p_sc["totalTrades"], 1);
        assert_eq!(p_sc["totalR"], 2.0);
        assert!(p_sc["netPnl"].is_null());
        assert!(p_sc["profitFactor"].is_null());

        // create & update review document
        let create_resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            &json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "create_review_document",
                    "arguments": {
                        "periodType": "weekly",
                        "title": "Evaluasi Minggu 1",
                        "contentMd": "# Catatan",
                        "tags": ["Mingguan"]
                    }
                }
            })
            .to_string(),
        );
        let doc_id = create_resp.body.unwrap()["result"]["structuredContent"]["document"]["id"]
            .as_i64()
            .unwrap();

        let upd_resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            &json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "update_review_document",
                    "arguments": {
                        "id": doc_id,
                        "contentMd": "# Catatan Diperbarui"
                    }
                }
            })
            .to_string(),
        );
        assert_eq!(
            upd_resp.body.unwrap()["result"]["structuredContent"]["document"]["contentMd"],
            "# Catatan Diperbarui"
        );
    }

    #[test]
    fn test_notification_returns_202_no_body() {
        let (conn, _) = setup_db();
        let audit = Mutex::new(McpAuditLog::new());
        let ctx = ToolExecutionContext {
            conn: &conn,
            vault: None,
            app_handle: None,
            mask_usd: true,
            allow_write: false,
        };
        let resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        );
        assert_eq!(resp.http_status, 202);
        assert!(resp.body.is_none());
    }

    #[test]
    fn test_update_trade_journal_rejects_null_planned_risk() {
        let (conn, trade_id) = setup_db();
        let audit = Mutex::new(McpAuditLog::new());
        let ctx = ToolExecutionContext {
            conn: &conn,
            vault: None,
            app_handle: None,
            mask_usd: true,
            allow_write: true,
        };
        let resp = handle_json_rpc(
            &ctx,
            &audit,
            McpSource::Local,
            &json!({
                "jsonrpc": "2.0",
                "id": 99,
                "method": "tools/call",
                "params": {
                    "name": "update_trade_journal",
                    "arguments": {
                        "tradeId": trade_id,
                        "plannedRisk": null
                    }
                }
            })
            .to_string(),
        );
        let body = resp.body.unwrap();
        assert_eq!(body["error"]["code"], -32602);
    }
}
