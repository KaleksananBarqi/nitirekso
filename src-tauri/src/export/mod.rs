pub mod document;

use crate::models::{TradeDetail, TradeFilter};
use crate::db::repositories::trades::list_trades;
use rusqlite::Connection;
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

pub type ExportFormat = String; // "csv" | "json" | "pdf"

fn format_date_time(timestamp_ms: i64) -> String {
    let secs = (timestamp_ms / 1000).max(0) as u64;
    let days = secs / 86400;
    let z = days + 719468;
    let era = z / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + (era as i64) * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let final_y = if m <= 2 { y + 1 } else { y };

    let rem_secs = secs % 86400;
    let hours = rem_secs / 3600;
    let mins = (rem_secs % 3600) / 60;
    let seconds = rem_secs % 60;

    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        final_y, m, d, hours, mins, seconds
    )
}

fn csv_escape(val: &str) -> String {
    if val.contains(',') || val.contains('"') || val.contains('\n') || val.contains('\r') {
        format!("\"{}\"", val.replace('"', "\"\""))
    } else {
        val.to_string()
    }
}

fn sanitize_file_label(raw: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
        if out.len() >= 64 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

pub fn build_export_filename(format: &str, file_label: Option<&str>, now_secs: u64) -> String {
    let ext = match format {
        "csv" => "csv",
        "json" => "json",
        "pdf" | "html" => "html",
        _ => "txt",
    };

    if let Some(label) = file_label.map(sanitize_file_label).filter(|s| !s.is_empty()) {
        format!("nitirekso-trades-{}.{}", label, ext)
    } else {
        format!("trading-journal-{}.{}", now_secs, ext)
    }
}

pub fn to_csv(trades: &[TradeDetail]) -> String {
    to_csv_with_options(trades, false)
}

pub fn to_csv_with_options(trades: &[TradeDetail], hide_usd: bool) -> String {
    let bom = "\u{FEFF}";
    let headers: Vec<&str> = if hide_usd {
        vec![
            "ID",
            "Exchange",
            "Symbol",
            "Direction",
            "Entry Price",
            "Exit Price",
            "Entry Time",
            "Exit Time",
            "Leverage",
            "Margin Mode",
            "Outcome",
            "Setup Tag",
            "Emotion Tag",
            "Execution Grade",
            "Tags",
            "Planned Stop",
            "Planned Target",
            "Planned RR",
            "R Multiple",
            "Pre-Trade Thesis",
            "Post-Trade Review",
            "Screenshot",
        ]
    } else {
        vec![
            "ID",
            "Exchange",
            "Symbol",
            "Direction",
            "Entry Price",
            "Exit Price",
            "Entry Time",
            "Exit Time",
            "Size",
            "Leverage",
            "Margin Mode",
            "Realized PnL",
            "Fee Open",
            "Fee Close",
            "Funding Fee",
            "Setup Tag",
            "Emotion Tag",
            "Execution Grade",
            "Tags",
            "Planned Stop",
            "Planned Target",
            "Risk Amount",
            "Planned RR",
            "R Multiple",
            "Pre-Trade Thesis",
            "Post-Trade Review",
            "Screenshot",
        ]
    };

    let mut rows = vec![headers.join(",")];

    for d in trades {
        let t = &d.trade;
        let j = d.journal.as_ref();
        let pr = d.planned_risk.as_ref();

        let tags_str = d
            .tags
            .iter()
            .map(|tg| tg.name.as_str())
            .collect::<Vec<_>>()
            .join("; ");

        let row_values: Vec<String> = if hide_usd {
            let outcome = if t.realized_pnl > 0.0 {
                "Profit"
            } else if t.realized_pnl < 0.0 {
                "Loss"
            } else {
                "BreakEven"
            };
            vec![
                t.id.to_string(),
                t.exchange.clone(),
                t.symbol.clone(),
                t.direction.clone(),
                t.entry_price.to_string(),
                t.exit_price.to_string(),
                format_date_time(t.entry_time),
                format_date_time(t.exit_time),
                t.leverage.to_string(),
                t.margin_mode.clone().unwrap_or_default(),
                outcome.to_string(),
                j.and_then(|x| x.setup_tag.clone()).unwrap_or_default(),
                j.and_then(|x| x.emotion_tag.clone()).unwrap_or_default(),
                j.and_then(|x| x.execution_grade.clone()).unwrap_or_default(),
                tags_str,
                pr.and_then(|x| x.planned_stop).map(|v| v.to_string()).unwrap_or_default(),
                pr.and_then(|x| x.planned_target).map(|v| v.to_string()).unwrap_or_default(),
                pr.and_then(|x| x.planned_rr).map(|v| v.to_string()).unwrap_or_default(),
                d.r_multiple.map(|v| format!("{:.2}R", v)).unwrap_or_default(),
                j.and_then(|x| x.pre_trade_thesis.clone()).unwrap_or_default(),
                j.and_then(|x| x.post_trade_review.clone()).unwrap_or_default(),
                j.and_then(|x| x.screenshot_path.clone()).unwrap_or_default(),
            ]
        } else {
            vec![
                t.id.to_string(),
                t.exchange.clone(),
                t.symbol.clone(),
                t.direction.clone(),
                t.entry_price.to_string(),
                t.exit_price.to_string(),
                format_date_time(t.entry_time),
                format_date_time(t.exit_time),
                t.size.to_string(),
                t.leverage.to_string(),
                t.margin_mode.clone().unwrap_or_default(),
                t.realized_pnl.to_string(),
                t.fee_open.to_string(),
                t.fee_close.to_string(),
                t.funding_fee.to_string(),
                j.and_then(|x| x.setup_tag.clone()).unwrap_or_default(),
                j.and_then(|x| x.emotion_tag.clone()).unwrap_or_default(),
                j.and_then(|x| x.execution_grade.clone()).unwrap_or_default(),
                tags_str,
                pr.and_then(|x| x.planned_stop).map(|v| v.to_string()).unwrap_or_default(),
                pr.and_then(|x| x.planned_target).map(|v| v.to_string()).unwrap_or_default(),
                pr.and_then(|x| x.risk_amount).map(|v| v.to_string()).unwrap_or_default(),
                pr.and_then(|x| x.planned_rr).map(|v| v.to_string()).unwrap_or_default(),
                d.r_multiple.map(|v| format!("{:.2}R", v)).unwrap_or_default(),
                j.and_then(|x| x.pre_trade_thesis.clone()).unwrap_or_default(),
                j.and_then(|x| x.post_trade_review.clone()).unwrap_or_default(),
                j.and_then(|x| x.screenshot_path.clone()).unwrap_or_default(),
            ]
        };

        let escaped_row: Vec<String> = row_values.iter().map(|s| csv_escape(s)).collect();
        rows.push(escaped_row.join(","));
    }

    format!("{}{}", bom, rows.join("\r\n"))
}

pub fn to_json(trades: &[TradeDetail]) -> Result<String, String> {
    serde_json::to_string_pretty(trades).map_err(|e| format!("Gagal serialize JSON: {}", e))
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn to_html_report(trades: &[TradeDetail]) -> String {
    to_html_report_with_options(trades, false)
}

pub fn to_html_report_with_options(trades: &[TradeDetail], hide_usd: bool) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;

    let mut total_pnl = 0.0;
    let mut total_r = 0.0;
    let mut r_count = 0usize;
    let mut table_rows = String::new();

    for d in trades {
        let t = &d.trade;
        total_pnl += t.realized_pnl;
        if let Some(r) = d.r_multiple {
            total_r += r;
            r_count += 1;
        }
        let j = d.journal.as_ref();
        let tags_str = d
            .tags
            .iter()
            .map(|tg| format!("#{}", tg.name))
            .collect::<Vec<_>>()
            .join(" ");

        let pnl_color = if t.realized_pnl >= 0.0 { "#16a34a" } else { "#dc2626" };
        let r_str = d.r_multiple.map(|r| format!("{:.2}R", r)).unwrap_or_else(|| "-".to_string());
        let pnl_cell = if hide_usd {
            if t.realized_pnl > 0.0 {
                "Profit".to_string()
            } else if t.realized_pnl < 0.0 {
                "Loss".to_string()
            } else {
                "Impas".to_string()
            }
        } else {
            format!("${:.2}", t.realized_pnl)
        };

        table_rows.push_str(&format!(
            "<tr>\
                <td>{}</td>\
                <td><strong>{}</strong></td>\
                <td>{}</td>\
                <td style=\"color: {}; font-weight: bold; text-align: right;\">{}</td>\
                <td style=\"text-align: right;\">{}</td>\
                <td>{}</td>\
                <td>{}</td>\
                <td>{}</td>\
                <td>{}</td>\
                <td>{}</td>\
            </tr>",
            format_date_time(t.exit_time),
            escape_html(&t.symbol),
            escape_html(&t.direction),
            pnl_color,
            pnl_cell,
            r_str,
            escape_html(&j.and_then(|x| x.setup_tag.clone()).unwrap_or_default()),
            escape_html(&j.and_then(|x| x.emotion_tag.clone()).unwrap_or_default()),
            escape_html(&j.and_then(|x| x.execution_grade.clone()).unwrap_or_default()),
            escape_html(&tags_str),
            escape_html(&j.and_then(|x| x.post_trade_review.clone()).unwrap_or_default()),
        ));
    }

    let summary_color = if hide_usd {
        if total_r >= 0.0 { "#16a34a" } else { "#dc2626" }
    } else if total_pnl >= 0.0 {
        "#16a34a"
    } else {
        "#dc2626"
    };
    let pnl_col_header = if hide_usd { "Hasil" } else { "Realized PnL" };
    let summary_html = if hide_usd {
        format!(
            "Total R-Multiple ({} trade R valid): <span style=\"color: {};\">{:+.2}R</span> (Mode Privasi: nominal USD disembunyikan)",
            r_count, summary_color, total_r
        )
    } else {
        format!(
            "Total Net P&amp;L: <span style=\"color: {};\">${:.2}</span>",
            summary_color, total_pnl
        )
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<title>Trading Journal Report</title>
<style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 11px; color: #1e293b; margin: 0; padding: 24px; }}
    h1 {{ font-size: 20px; margin: 0 0 6px 0; color: #0f172a; }}
    .meta {{ font-size: 11px; color: #64748b; margin-bottom: 20px; }}
    table {{ width: 100%; border-collapse: collapse; margin-top: 10px; }}
    th {{ background: #f8fafc; text-align: left; padding: 8px 10px; font-size: 10px; text-transform: uppercase; border-bottom: 2px solid #e2e8f0; color: #475569; }}
    td {{ padding: 8px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }}
    .summary {{ margin-top: 24px; font-size: 14px; font-weight: bold; padding: 12px; background: #f8fafc; border-radius: 6px; border: 1px solid #e2e8f0; }}
</style>
</head>
<body>
    <h1>Trading Journal Report</h1>
    <div class="meta">Total {} transaksi · Diekspor pada {}</div>
    <table>
        <thead>
            <tr>
                <th>Waktu Exit</th>
                <th>Simbol</th>
                <th>Posisi</th>
                <th style="text-align: right;">{}</th>
                <th style="text-align: right;">R-Multiple</th>
                <th>Setup</th>
                <th>Emosi</th>
                <th>Grade</th>
                <th>Tags</th>
                <th>Review</th>
            </tr>
        </thead>
        <tbody>
            {}
        </tbody>
    </table>
    <div class="summary">
        {}
    </div>
</body>
</html>"#,
        trades.len(),
        format_date_time(now),
        pnl_col_header,
        table_rows,
        summary_html
    )
}

pub fn export_journal_to_file(
    app: &tauri::AppHandle,
    conn: &Connection,
    format: &str,
    filter: Option<&TradeFilter>,
    hide_usd: bool,
    file_label: Option<&str>,
) -> Result<String, String> {
    let default_filter = TradeFilter::default();
    let effective_filter = filter.unwrap_or(&default_filter);
    let trades = list_trades(conn, effective_filter)
        .map_err(|e| format!("Gagal mengambil data trade: {}", e))?;

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let default_name = build_export_filename(format, file_label, now_secs);

    let (bytes, _mime): (Vec<u8>, &str) = match format {
        "csv" => (to_csv_with_options(&trades, hide_usd).into_bytes(), "text/csv"),
        "json" => (to_json(&trades)?.into_bytes(), "application/json"),
        "pdf" | "html" => (to_html_report_with_options(&trades, hide_usd).into_bytes(), "text/html"),
        other => return Err(format!("Format ekspor '{}' tidak didukung.", other)),
    };

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = app;
        let mut dialog = rfd::FileDialog::new()
            .set_title(&format!("Simpan Ekspor Journal ({})", format.to_uppercase()))
            .set_file_name(&default_name);

        dialog = match format {
            "csv" => dialog.add_filter("CSV (UTF-8)", &["csv"]),
            "json" => dialog.add_filter("JSON Document", &["json"]),
            "pdf" => dialog.add_filter("HTML / PDF Report", &["html", "pdf"]),
            _ => dialog,
        };

        let target_path = dialog
            .save_file()
            .ok_or_else(|| "Ekspor dibatalkan oleh pengguna.".to_string())?;

        fs::write(&target_path, &bytes)
            .map_err(|e| format!("Gagal menulis file ekspor: {}", e))?;

        let path_str = target_path.to_string_lossy().to_string();
        log::info!("[export] Ekspor ({}) berhasil ke: {}", format, path_str);
        Ok(path_str)
    }

    #[cfg(target_os = "android")]
    {
        let staging_dir = crate::app_paths::get_app_cache_dir().join("exports");
        let _ = fs::create_dir_all(&staging_dir);
        let temp_file = staging_dir.join(&default_name);
        fs::write(&temp_file, &bytes)
            .map_err(|e| format!("Gagal menulis file ekspor sementara: {}", e))?;

        let saved_res = crate::android_bridge::save_to_media_store(
            app,
            &temp_file,
            &default_name,
            _mime,
            "downloads",
        );
        if format == "pdf" {
            let html_str = String::from_utf8_lossy(&bytes);
            if let Err(e) = crate::android_bridge::print_html_document(
                app,
                &html_str,
                &default_name,
            ) {
                log::warn!("[export] Dialog Print/PDF Android gagal ({}), fallback ke Share Sheet", e);
                let _ = crate::android_bridge::share_file(
                    app,
                    &temp_file,
                    _mime,
                    "Ekspor Jurnal (PDF/HTML)",
                );
            }
        } else {
            let _ = crate::android_bridge::share_file(
                app,
                &temp_file,
                _mime,
                &format!("Ekspor Jurnal ({})", format.to_uppercase()),
            );
        }
        saved_res
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, bytes, _mime);
        Err("Ekspor file belum didukung di iOS.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{PlannedRisk, Trade};

    fn sample_trade() -> TradeDetail {
        TradeDetail {
            trade: Trade {
                id: 7,
                exchange: "bybit".to_string(),
                external_id: None,
                symbol: "BTCUSDT".to_string(),
                direction: "long".to_string(),
                entry_price: 90000.0,
                exit_price: 92000.0,
                entry_time: 1733529600000,
                exit_time: 1733533200000,
                size: 0.25,
                leverage: 10.0,
                margin_mode: Some("isolated".to_string()),
                realized_pnl: 500.0,
                pnl_source: "manual".to_string(),
                fee_open: 4.5,
                fee_close: 4.5,
                fee_open_maker: None,
                fee_close_maker: None,
                funding_fee: 1.2,
                created_at: 1733533200000,
                updated_at: 1733533200000,
            },
            journal: None,
            planned_risk: Some(PlannedRisk {
                trade_id: 7,
                planned_stop: Some(89000.0),
                planned_target: Some(93000.0),
                risk_amount: Some(250.0),
                planned_rr: Some(3.0),
            }),
            checklist: vec![],
            tags: vec![],
            r_multiple: Some(2.0),
        }
    }

    #[test]
    fn test_csv_escape() {
        assert_eq!(csv_escape("normal"), "normal");
        assert_eq!(csv_escape("with,comma"), "\"with,comma\"");
        assert_eq!(csv_escape("with\"quote"), "\"with\"\"quote\"");
    }

    #[test]
    fn test_to_csv_privacy_mode_hides_usd_columns() {
        let trades = vec![sample_trade()];
        let full_csv = to_csv_with_options(&trades, false);
        assert!(full_csv.contains("Realized PnL"));
        assert!(full_csv.contains("500"));
        assert!(full_csv.contains("Risk Amount"));

        let private_csv = to_csv_with_options(&trades, true);
        assert!(!private_csv.contains("Realized PnL"));
        assert!(!private_csv.contains("Fee Open"));
        assert!(!private_csv.contains("Funding Fee"));
        assert!(!private_csv.contains("Risk Amount"));
        assert!(!private_csv.contains(",0.25,"));
        assert!(private_csv.contains("Outcome"));
        assert!(private_csv.contains("Profit"));
        assert!(private_csv.contains("2.00R"));
    }

    #[test]
    fn test_build_export_filename() {
        assert_eq!(
            build_export_filename("csv", Some("2026-12-07_2026-12-13"), 123),
            "nitirekso-trades-2026-12-07_2026-12-13.csv"
        );
        assert_eq!(
            build_export_filename("pdf", None, 999),
            "trading-journal-999.html"
        );
    }
}
