use crate::db::repositories::reviews::get_review_document;
use crate::db::repositories::trades::list_trades;
use crate::media::{get_media_record, read_media_bytes_for_sync};
use crate::models::{ReviewDocument, TradeFilter};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rusqlite::Connection;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone)]
pub struct PeriodSummary {
    pub total_trades: usize,
    pub wins: usize,
    pub losses: usize,
    pub break_even: usize,
    pub win_rate_pct: Option<f64>,
    pub net_pnl_total: f64,
    pub profit_factor: Option<f64>,
    pub total_r: Option<f64>,
    pub expectancy_r: Option<f64>,
    pub trades_with_r: usize,
}

#[derive(Debug, Clone)]
pub struct ResolvedMedia {
    pub sha256: String,
    pub ext: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}

fn format_date_ymd_utc(timestamp_ms: i64) -> String {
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
    format!("{:04}-{:02}-{:02}", final_y, m, d)
}

fn sanitize_doc_filename(title: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in title.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
        if out.len() >= 56 {
            break;
        }
    }
    let clean = out.trim_matches('-').to_string();
    if clean.is_empty() {
        "evaluasi-nitirekso".to_string()
    } else {
        clean
    }
}

pub fn compute_period_summary(conn: &Connection, doc: &ReviewDocument) -> Option<PeriodSummary> {
    if doc.period_start.is_none() && doc.period_end.is_none() {
        return None;
    }

    let filter = TradeFilter {
        from: doc.period_start,
        to: doc.period_end,
        ..Default::default()
    };
    let trades = list_trades(conn, &filter).ok()?;
    let total_trades = trades.len();
    let mut wins = 0usize;
    let mut losses = 0usize;
    let mut break_even = 0usize;
    let mut gross_profit = 0.0f64;
    let mut gross_loss = 0.0f64;
    let mut net_pnl_total = 0.0f64;
    let mut r_sum = 0.0f64;
    let mut trades_with_r = 0usize;

    for d in &trades {
        let net = d.trade.realized_pnl - d.trade.fee_open - d.trade.fee_close - d.trade.funding_fee;
        net_pnl_total += net;
        if net > 0.0 {
            wins += 1;
            gross_profit += net;
        } else if net < 0.0 {
            losses += 1;
            gross_loss += net.abs();
        } else {
            break_even += 1;
        }

        if let Some(r) = d.r_multiple {
            if r.is_finite() {
                r_sum += r;
                trades_with_r += 1;
            }
        }
    }

    let directional = wins + losses;
    let win_rate_pct = if directional > 0 {
        Some((wins as f64 / directional as f64) * 100.0)
    } else {
        None
    };
    let profit_factor = if gross_loss > 0.0 {
        Some(gross_profit / gross_loss)
    } else if gross_profit > 0.0 {
        Some(f64::INFINITY)
    } else {
        None
    };
    let total_r = if trades_with_r > 0 { Some(r_sum) } else { None };
    let expectancy_r = if trades_with_r > 0 {
        Some(r_sum / (trades_with_r as f64))
    } else {
        None
    };

    Some(PeriodSummary {
        total_trades,
        wins,
        losses,
        break_even,
        win_rate_pct,
        net_pnl_total,
        profit_factor,
        total_r,
        expectancy_r,
        trades_with_r,
    })
}

fn collect_media_map(
    conn: &Connection,
    db_path: &Path,
    content_md: &str,
) -> HashMap<String, ResolvedMedia> {
    let mut map = HashMap::new();
    let prefix = "nitirekso-media://";
    let mut cursor = content_md;
    while let Some(pos) = cursor.find(prefix) {
        let after = &cursor[pos + prefix.len()..];
        let sha: String = after
            .chars()
            .take_while(|c| c.is_ascii_hexdigit())
            .collect();
        if sha.len() == 64 && !map.contains_key(&sha) {
            if let Some(rec) = get_media_record(conn, &sha) {
                if let Ok(Some(bytes)) = read_media_bytes_for_sync(db_path, &rec.sha256, &rec.ext) {
                    map.insert(
                        sha.clone(),
                        ResolvedMedia {
                            sha256: rec.sha256,
                            ext: rec.ext,
                            mime: rec.mime,
                            bytes,
                        },
                    );
                }
            }
        }
        cursor = after;
    }
    map
}

fn period_label_text(doc: &ReviewDocument, override_label: Option<&str>) -> String {
    if let Some(custom) = override_label {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let kind = match doc.period_type.as_str() {
        "weekly" => "Evaluasi Mingguan",
        "monthly" => "Evaluasi Bulanan",
        _ => "Catatan Bebas",
    };
    match (doc.period_start, doc.period_end) {
        (Some(s), Some(e)) => format!("{} ({} s/d {})", kind, format_date_ymd_utc(s), format_date_ymd_utc(e)),
        (Some(s), None) => format!("{} (mulai {})", kind, format_date_ymd_utc(s)),
        _ => kind.to_string(),
    }
}

pub fn render_review_markdown(
    doc: &ReviewDocument,
    summary: Option<&PeriodSummary>,
    hide_usd: bool,
    period_label_override: Option<&str>,
) -> String {
    let mut out = String::new();
    out.push_str(&format!("# {}\n\n", doc.title));
    out.push_str(&format!("- **Periode**: {}\n", period_label_text(doc, period_label_override)));
    if !doc.tags.is_empty() {
        let tags_line = doc
            .tags
            .iter()
            .map(|t| format!("#{}", t))
            .collect::<Vec<_>>()
            .join(" ");
        out.push_str(&format!("- **Tag**: {}\n", tags_line));
    }
    out.push('\n');

    if let Some(s) = summary {
        out.push_str("## Ringkasan Performa Periode\n\n");
        let wr = s
            .win_rate_pct
            .map(|v| format!("{:.1}%", v))
            .unwrap_or_else(|| "-".to_string());
        let pf = s
            .profit_factor
            .map(|v| if v.is_infinite() { "∞".to_string() } else { format!("{:.2}", v) })
            .unwrap_or_else(|| "-".to_string());
        let tr = s
            .total_r
            .map(|v| format!("{:+.2}R", v))
            .unwrap_or_else(|| "-".to_string());
        let er = s
            .expectancy_r
            .map(|v| format!("{:+.2}R", v))
            .unwrap_or_else(|| "-".to_string());

        out.push_str(&format!("- **Total Trade**: {} ({}W / {}L / {} flat)\n", s.total_trades, s.wins, s.losses, s.break_even));
        out.push_str(&format!("- **Win Rate**: {}\n", wr));
        out.push_str(&format!("- **Profit Factor**: {}\n", pf));
        out.push_str(&format!("- **Total R-Multiple**: {} ({} valid)\n", tr, s.trades_with_r));
        out.push_str(&format!("- **Expectancy (R)**: {}\n", er));
        if !hide_usd {
            out.push_str(&format!("- **P&L Bersih**: {:+.2} USDT\n", s.net_pnl_total));
        }
        out.push('\n');
    }

    out.push_str("---\n\n");
    out.push_str(&doc.content_md);
    if !doc.content_md.ends_with('\n') {
        out.push('\n');
    }
    out
}

#[derive(Debug, Clone)]
enum MdBlock {
    Heading { level: u8, text: String },
    Paragraph(String),
    BulletItem(String),
    NumberedItem { index: usize, text: String },
    TaskItem { checked: bool, text: String },
    Quote(String),
    CodeBlock(String),
    HorizontalRule,
    Image { alt: String, src: String },
}

fn parse_md_blocks(md: &str) -> Vec<MdBlock> {
    let mut blocks = Vec::new();
    let mut in_code = false;
    let mut code_lines: Vec<String> = Vec::new();
    let mut numbered_counter = 0usize;

    for raw_line in md.lines() {
        let trimmed = raw_line.trim();
        if trimmed.starts_with("```") {
            if in_code {
                blocks.push(MdBlock::CodeBlock(code_lines.join("\n")));
                code_lines.clear();
                in_code = false;
            } else {
                in_code = true;
            }
            numbered_counter = 0;
            continue;
        }
        if in_code {
            code_lines.push(raw_line.to_string());
            continue;
        }

        if trimmed.is_empty() {
            numbered_counter = 0;
            continue;
        }
        if trimmed == "---" || trimmed == "***" || trimmed == "___" {
            blocks.push(MdBlock::HorizontalRule);
            numbered_counter = 0;
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("### ") {
            blocks.push(MdBlock::Heading { level: 3, text: rest.trim().to_string() });
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("## ") {
            blocks.push(MdBlock::Heading { level: 2, text: rest.trim().to_string() });
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("# ") {
            blocks.push(MdBlock::Heading { level: 1, text: rest.trim().to_string() });
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("- [ ] ") {
            blocks.push(MdBlock::TaskItem { checked: false, text: rest.trim().to_string() });
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("- [x] ").or_else(|| trimmed.strip_prefix("- [X] ")) {
            blocks.push(MdBlock::TaskItem { checked: true, text: rest.trim().to_string() });
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* ")) {
            blocks.push(MdBlock::BulletItem(rest.trim().to_string()));
            continue;
        }
        if let Some(dot_pos) = trimmed.find(". ") {
            if dot_pos > 0 && dot_pos <= 3 && trimmed[..dot_pos].chars().all(|c| c.is_ascii_digit()) {
                numbered_counter += 1;
                blocks.push(MdBlock::NumberedItem {
                    index: numbered_counter,
                    text: trimmed[dot_pos + 2..].trim().to_string(),
                });
                continue;
            }
        }
        if let Some(rest) = trimmed.strip_prefix("> ") {
            blocks.push(MdBlock::Quote(rest.trim().to_string()));
            continue;
        }
        if trimmed.starts_with("![") && trimmed.ends_with(')') {
            if let Some(mid) = trimmed.find("](") {
                let alt = trimmed[2..mid].to_string();
                let src = trimmed[mid + 2..trimmed.len() - 1].trim().to_string();
                blocks.push(MdBlock::Image { alt, src });
                continue;
            }
        }

        numbered_counter = 0;
        blocks.push(MdBlock::Paragraph(trimmed.to_string()));
    }

    if in_code && !code_lines.is_empty() {
        blocks.push(MdBlock::CodeBlock(code_lines.join("\n")));
    }

    blocks
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[derive(Debug, Clone)]
struct InlineRun {
    text: String,
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    code: bool,
}

fn strip_markdown_inline_runs(input: &str) -> Vec<InlineRun> {
    // Tokenisasi ringan untuk **bold**, *italic*, <u>underline</u>, ~~strike~~, `code`
    let mut runs = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0usize;
    let mut buf = String::new();

    let flush_plain = |buf: &mut String, runs: &mut Vec<InlineRun>| {
        if !buf.is_empty() {
            runs.push(InlineRun {
                text: std::mem::take(buf),
                bold: false,
                italic: false,
                underline: false,
                strike: false,
                code: false,
            });
        }
    };

    while i < chars.len() {
        let rest: String = chars[i..].iter().collect();
        if rest.starts_with("**") {
            if let Some(end) = rest[2..].find("**") {
                flush_plain(&mut buf, &mut runs);
                runs.push(InlineRun {
                    text: rest[2..2 + end].to_string(),
                    bold: true,
                    italic: false,
                    underline: false,
                    strike: false,
                    code: false,
                });
                i += 4 + rest[2..2 + end].chars().count();
                continue;
            }
        }
        if rest.starts_with("~~") {
            if let Some(end) = rest[2..].find("~~") {
                flush_plain(&mut buf, &mut runs);
                runs.push(InlineRun {
                    text: rest[2..2 + end].to_string(),
                    bold: false,
                    italic: false,
                    underline: false,
                    strike: true,
                    code: false,
                });
                i += 4 + rest[2..2 + end].chars().count();
                continue;
            }
        }
        if rest.starts_with("<u>") {
            if let Some(end) = rest[3..].find("</u>") {
                flush_plain(&mut buf, &mut runs);
                runs.push(InlineRun {
                    text: rest[3..3 + end].to_string(),
                    bold: false,
                    italic: false,
                    underline: true,
                    strike: false,
                    code: false,
                });
                i += 7 + rest[3..3 + end].chars().count();
                continue;
            }
        }
        if rest.starts_with('`') {
            if let Some(end) = rest[1..].find('`') {
                flush_plain(&mut buf, &mut runs);
                runs.push(InlineRun {
                    text: rest[1..1 + end].to_string(),
                    bold: false,
                    italic: false,
                    underline: false,
                    strike: false,
                    code: true,
                });
                i += 2 + rest[1..1 + end].chars().count();
                continue;
            }
        }
        if rest.starts_with('*') && !rest.starts_with("**") {
            if let Some(end) = rest[1..].find('*') {
                flush_plain(&mut buf, &mut runs);
                runs.push(InlineRun {
                    text: rest[1..1 + end].to_string(),
                    bold: false,
                    italic: true,
                    underline: false,
                    strike: false,
                    code: false,
                });
                i += 2 + rest[1..1 + end].chars().count();
                continue;
            }
        }
        buf.push(chars[i]);
        i += 1;
    }
    flush_plain(&mut buf, &mut runs);
    if runs.is_empty() {
        runs.push(InlineRun {
            text: String::new(),
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            code: false,
        });
    }
    runs
}

fn inline_runs_to_html(input: &str) -> String {
    let mut out = String::new();
    for run in strip_markdown_inline_runs(input) {
        let mut chunk = escape_xml(&run.text);
        if run.code {
            chunk = format!("<code>{}</code>", chunk);
        }
        if run.bold {
            chunk = format!("<strong>{}</strong>", chunk);
        }
        if run.italic {
            chunk = format!("<em>{}</em>", chunk);
        }
        if run.underline {
            chunk = format!("<u>{}</u>", chunk);
        }
        if run.strike {
            chunk = format!("<s>{}</s>", chunk);
        }
        out.push_str(&chunk);
    }
    out
}

pub fn render_review_html(
    doc: &ReviewDocument,
    summary: Option<&PeriodSummary>,
    hide_usd: bool,
    media_map: &HashMap<String, ResolvedMedia>,
    period_label_override: Option<&str>,
) -> String {
    let mut body = String::new();

    if let Some(s) = summary {
        let wr = s.win_rate_pct.map(|v| format!("{:.1}%", v)).unwrap_or_else(|| "-".to_string());
        let pf = s
            .profit_factor
            .map(|v| if v.is_infinite() { "∞".to_string() } else { format!("{:.2}", v) })
            .unwrap_or_else(|| "-".to_string());
        let tr = s.total_r.map(|v| format!("{:+.2}R", v)).unwrap_or_else(|| "-".to_string());
        let er = s.expectancy_r.map(|v| format!("{:+.2}R", v)).unwrap_or_else(|| "-".to_string());

        let pnl_tile = if hide_usd {
            String::new()
        } else {
            let cls = if s.net_pnl_total >= 0.0 { "profit" } else { "loss" };
            format!(
                "<div class=\"stat\"><span class=\"lbl\">P&amp;L Bersih</span><strong class=\"{}\">{:+.2} USDT</strong></div>",
                cls, s.net_pnl_total
            )
        };

        body.push_str(&format!(
            "<section class=\"summary-card\">\
                <div class=\"summary-title\">Ringkasan Performa Periode</div>\
                <div class=\"stats-grid\">\
                    <div class=\"stat\"><span class=\"lbl\">Total Trade</span><strong>{} ({}W/{}L)</strong></div>\
                    <div class=\"stat\"><span class=\"lbl\">Win Rate</span><strong>{}</strong></div>\
                    <div class=\"stat\"><span class=\"lbl\">Profit Factor</span><strong>{}</strong></div>\
                    <div class=\"stat\"><span class=\"lbl\">Total R</span><strong>{}</strong></div>\
                    <div class=\"stat\"><span class=\"lbl\">Expectancy (R)</span><strong>{}</strong></div>\
                    {}\
                </div>\
            </section>",
            s.total_trades, s.wins, s.losses, wr, pf, tr, er, pnl_tile
        ));
    }

    for block in parse_md_blocks(&doc.content_md) {
        match block {
            MdBlock::Heading { level, text } => {
                let tag = match level {
                    1 => "h2",
                    2 => "h3",
                    _ => "h4",
                };
                body.push_str(&format!("<{0}>{1}</{0}>\n", tag, inline_runs_to_html(&text)));
            }
            MdBlock::Paragraph(text) => {
                body.push_str(&format!("<p>{}</p>\n", inline_runs_to_html(&text)));
            }
            MdBlock::BulletItem(text) => {
                body.push_str(&format!("<ul><li>{}</li></ul>\n", inline_runs_to_html(&text)));
            }
            MdBlock::NumberedItem { index, text } => {
                body.push_str(&format!(
                    "<p class=\"num-item\"><span class=\"num\">{}.</span> {}</p>\n",
                    index,
                    inline_runs_to_html(&text)
                ));
            }
            MdBlock::TaskItem { checked, text } => {
                let mark = if checked { "&#9745;" } else { "&#9744;" };
                body.push_str(&format!(
                    "<p class=\"task-item\"><span>{}</span> {}</p>\n",
                    mark,
                    inline_runs_to_html(&text)
                ));
            }
            MdBlock::Quote(text) => {
                body.push_str(&format!("<blockquote>{}</blockquote>\n", inline_runs_to_html(&text)));
            }
            MdBlock::CodeBlock(code) => {
                body.push_str(&format!("<pre><code>{}</code></pre>\n", escape_xml(&code)));
            }
            MdBlock::HorizontalRule => {
                body.push_str("<hr />\n");
            }
            MdBlock::Image { alt, src } => {
                let img_src = if let Some(sha) = src.strip_prefix("nitirekso-media://") {
                    if let Some(m) = media_map.get(sha) {
                        format!("data:{};base64,{}", m.mime, BASE64.encode(&m.bytes))
                    } else {
                        String::new()
                    }
                } else if src.starts_with("data:image/") {
                    src
                } else {
                    String::new()
                };

                if !img_src.is_empty() {
                    body.push_str(&format!(
                        "<figure><img src=\"{}\" alt=\"{}\" /></figure>\n",
                        img_src,
                        escape_xml(&alt)
                    ));
                }
            }
        }
    }

    let tags_html = if doc.tags.is_empty() {
        String::new()
    } else {
        let pills = doc
            .tags
            .iter()
            .map(|t| format!("<span class=\"tag\">#{}</span>", escape_xml(t)))
            .collect::<Vec<_>>()
            .join(" ");
        format!("<div class=\"tags\">{}</div>", pills)
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<title>{title}</title>
<style>
  @page {{ margin: 16mm; }}
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #141416; background: #FAF8F4; margin: 0; padding: 32px; line-height: 1.6; }}
  .doc {{ max-width: 760px; margin: 0 auto; background: #FFFFFF; border: 1px solid #DDD6C8; border-radius: 12px; padding: 32px 36px; }}
  .kicker {{ font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #7C5819; }}
  h1 {{ font-size: 24px; margin: 6px 0 6px 0; color: #141416; }}
  .meta {{ font-size: 12px; color: #57534E; margin-bottom: 16px; }}
  .tags {{ margin-bottom: 16px; display: flex; flex-wrap: wrap; gap: 6px; }}
  .tag {{ font-size: 11px; background: #EFE8D8; color: #6B4B12; padding: 2px 8px; border-radius: 6px; }}
  .summary-card {{ background: #F6F3EC; border: 1px solid #DDD6C8; border-radius: 10px; padding: 14px 16px; margin-bottom: 22px; }}
  .summary-title {{ font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #57534E; margin-bottom: 10px; }}
  .stats-grid {{ display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }}
  .stat {{ background: #FAF8F4; border: 1px solid #E8E3D8; border-radius: 8px; padding: 8px 10px; }}
  .stat .lbl {{ display: block; font-size: 10px; color: #57534E; }}
  .stat strong {{ font-size: 13px; color: #141416; }}
  .stat strong.profit {{ color: #047857; }}
  .stat strong.loss {{ color: #B91C1C; }}
  h2 {{ font-size: 18px; margin: 20px 0 8px 0; border-bottom: 1px solid #E8E3D8; padding-bottom: 4px; }}
  h3 {{ font-size: 15px; margin: 16px 0 6px 0; }}
  h4 {{ font-size: 13px; margin: 14px 0 4px 0; }}
  p {{ margin: 0 0 10px 0; font-size: 13px; }}
  ul {{ margin: 4px 0 8px 0; padding-left: 20px; font-size: 13px; }}
  .num-item, .task-item {{ margin: 4px 0; font-size: 13px; }}
  blockquote {{ margin: 12px 0; padding: 8px 14px; border-left: 3px solid #7C5819; background: #FAF8F4; color: #44403C; font-size: 13px; }}
  pre {{ background: #F0ECE3; padding: 10px 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; }}
  code {{ font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: #F0ECE3; padding: 1px 4px; border-radius: 4px; }}
  hr {{ border: none; border-top: 1px solid #DDD6C8; margin: 18px 0; }}
  figure {{ margin: 14px 0; }}
  figure img {{ max-width: 100%; border-radius: 8px; border: 1px solid #DDD6C8; }}
  @media print {{
    body {{ background: #FFFFFF; padding: 0; }}
    .doc {{ border: none; padding: 0; max-width: 100%; }}
  }}
</style>
</head>
<body>
  <article class="doc">
    <div class="kicker">nitirekso · Niti Transaksi, Rekso Evaluasi</div>
    <h1>{title}</h1>
    <div class="meta">{period}</div>
    {tags}
    {body}
  </article>
</body>
</html>"#,
        title = escape_xml(&doc.title),
        period = escape_xml(&period_label_text(doc, period_label_override)),
        tags = tags_html,
        body = body,
    )
}

// ---------------------------------------------------------------------------
// Minimal Zero-Dependency OOXML (.docx) + Stored ZIP Writer
// ---------------------------------------------------------------------------

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn build_stored_zip(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut archive = Vec::new();
    let mut central_dir = Vec::new();

    for (name, data) in entries {
        let name_bytes = name.as_bytes();
        let crc = crc32(data);
        let size = data.len() as u32;
        let offset = archive.len() as u32;

        // Local file header
        archive.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        archive.extend_from_slice(&20u16.to_le_bytes()); // version needed
        archive.extend_from_slice(&0u16.to_le_bytes()); // flags
        archive.extend_from_slice(&0u16.to_le_bytes()); // method: STORE
        archive.extend_from_slice(&0u16.to_le_bytes()); // mod time
        archive.extend_from_slice(&0u16.to_le_bytes()); // mod date
        archive.extend_from_slice(&crc.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes()); // extra len
        archive.extend_from_slice(name_bytes);
        archive.extend_from_slice(data);

        // Central directory file header
        central_dir.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // flags
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // method: STORE
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&crc.to_le_bytes());
        central_dir.extend_from_slice(&size.to_le_bytes());
        central_dir.extend_from_slice(&size.to_le_bytes());
        central_dir.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // extra len
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // disk start
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central_dir.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central_dir.extend_from_slice(&offset.to_le_bytes());
        central_dir.extend_from_slice(name_bytes);
    }

    let cd_offset = archive.len() as u32;
    let cd_size = central_dir.len() as u32;
    let count = entries.len() as u16;
    archive.extend_from_slice(&central_dir);

    // End of central directory record
    archive.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&count.to_le_bytes());
    archive.extend_from_slice(&count.to_le_bytes());
    archive.extend_from_slice(&cd_size.to_le_bytes());
    archive.extend_from_slice(&cd_offset.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());

    archive
}

fn docx_runs_xml(text: &str, force_bold: bool, force_italic: bool, color_hex: Option<&str>, size_half_pt: Option<u32>) -> String {
    let mut xml = String::new();
    for run in strip_markdown_inline_runs(text) {
        let mut rpr = String::new();
        if run.bold || force_bold {
            rpr.push_str("<w:b/>");
        }
        if run.italic || force_italic {
            rpr.push_str("<w:i/>");
        }
        if run.underline {
            rpr.push_str("<w:u w:val=\"single\"/>");
        }
        if run.strike {
            rpr.push_str("<w:strike/>");
        }
        if run.code {
            rpr.push_str("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/>");
        }
        if let Some(col) = color_hex {
            rpr.push_str(&format!("<w:color w:val=\"{}\"/>", col));
        }
        if let Some(sz) = size_half_pt {
            rpr.push_str(&format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", sz));
        }
        let rpr_tag = if rpr.is_empty() {
            String::new()
        } else {
            format!("<w:rPr>{}</w:rPr>", rpr)
        };
        xml.push_str(&format!(
            "<w:r>{}<w:t xml:space=\"preserve\">{}</w:t></w:r>",
            rpr_tag,
            escape_xml(&run.text)
        ));
    }
    xml
}

pub fn build_review_docx_bytes(
    doc: &ReviewDocument,
    summary: Option<&PeriodSummary>,
    hide_usd: bool,
    media_map: &HashMap<String, ResolvedMedia>,
    period_label_override: Option<&str>,
) -> Vec<u8> {
    let mut doc_body = String::new();
    let mut media_entries: Vec<(String, String, Vec<u8>)> = Vec::new(); // (rId, filename, bytes)

    // Header kicker & title
    doc_body.push_str(&format!(
        "<w:p><w:pPr><w:spacing w:after=\"60\"/></w:pPr>{}</w:p>",
        docx_runs_xml("nitirekso · Evaluasi Berkala", true, false, Some("7C5819"), Some(18))
    ));
    doc_body.push_str(&format!(
        "<w:p><w:pPr><w:pStyle w:val=\"Title\"/><w:spacing w:after=\"80\"/></w:pPr>{}</w:p>",
        docx_runs_xml(&doc.title, true, false, Some("141416"), Some(40))
    ));
    doc_body.push_str(&format!(
        "<w:p><w:pPr><w:spacing w:after=\"160\"/></w:pPr>{}</w:p>",
        docx_runs_xml(&period_label_text(doc, period_label_override), false, false, Some("57534E"), Some(20))
    ));

    if !doc.tags.is_empty() {
        let tags_line = doc
            .tags
            .iter()
            .map(|t| format!("#{}", t))
            .collect::<Vec<_>>()
            .join(" ");
        doc_body.push_str(&format!(
            "<w:p><w:pPr><w:spacing w:after=\"160\"/></w:pPr>{}</w:p>",
            docx_runs_xml(&tags_line, false, false, Some("6B4B12"), Some(18))
        ));
    }

    // Ringkasan Performa Periode sebagai tabel OOXML
    if let Some(s) = summary {
        let wr = s.win_rate_pct.map(|v| format!("{:.1}%", v)).unwrap_or_else(|| "-".to_string());
        let pf = s
            .profit_factor
            .map(|v| if v.is_infinite() { "∞".to_string() } else { format!("{:.2}", v) })
            .unwrap_or_else(|| "-".to_string());
        let tr = s.total_r.map(|v| format!("{:+.2}R", v)).unwrap_or_else(|| "-".to_string());
        let er = s.expectancy_r.map(|v| format!("{:+.2}R", v)).unwrap_or_else(|| "-".to_string());

        let mut rows_data = vec![
            ("Total Trade", format!("{} ({}W / {}L / {} flat)", s.total_trades, s.wins, s.losses, s.break_even)),
            ("Win Rate", wr),
            ("Profit Factor", pf),
            ("Total R-Multiple", tr),
            ("Expectancy (R)", er),
        ];
        if !hide_usd {
            rows_data.push(("P&L Bersih", format!("{:+.2} USDT", s.net_pnl_total)));
        }

        doc_body.push_str("<w:tbl><w:tblPr><w:tblW w:w=\"9000\" w:type=\"dxa\"/><w:tblBorders><w:top w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"DDD6C8\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"DDD6C8\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"E8E3D8\"/></w:tblBorders></w:tblPr>");
        for (lbl, val) in rows_data {
            doc_body.push_str(&format!(
                "<w:tr><w:tc><w:tcPr><w:tcW w:w=\"3500\" w:type=\"dxa\"/></w:tcPr><w:p>{}</w:p></w:tc><w:tc><w:tcPr><w:tcW w:w=\"5500\" w:type=\"dxa\"/></w:tcPr><w:p>{}</w:p></w:tc></w:tr>",
                docx_runs_xml(lbl, true, false, Some("57534E"), Some(20)),
                docx_runs_xml(&val, true, false, Some("141416"), Some(20))
            ));
        }
        doc_body.push_str("</w:tbl><w:p><w:pPr><w:spacing w:after=\"120\"/></w:pPr></w:p>");
    }

    for block in parse_md_blocks(&doc.content_md) {
        match block {
            MdBlock::Heading { level, text } => {
                let (style, sz) = match level {
                    1 => ("Heading1", 30),
                    2 => ("Heading2", 26),
                    _ => ("Heading3", 22),
                };
                doc_body.push_str(&format!(
                    "<w:p><w:pPr><w:pStyle w:val=\"{}\"/><w:spacing w:before=\"180\" w:after=\"80\"/></w:pPr>{}</w:p>",
                    style,
                    docx_runs_xml(&text, true, false, Some("141416"), Some(sz))
                ));
            }
            MdBlock::Paragraph(text) => {
                doc_body.push_str(&format!(
                    "<w:p><w:pPr><w:spacing w:after=\"120\"/></w:pPr>{}</w:p>",
                    docx_runs_xml(&text, false, false, None, Some(22))
                ));
            }
            MdBlock::BulletItem(text) => {
                doc_body.push_str(&format!(
                    "<w:p><w:pPr><w:ind w:left=\"360\"/><w:spacing w:after=\"80\"/></w:pPr>{}</w:p>",
                    docx_runs_xml(&format!("• {}", text), false, false, None, Some(22))
                ));
            }
            MdBlock::NumberedItem { index, text } => {
                doc_body.push_str(&format!(
                    "<w:p><w:pPr><w:ind w:left=\"360\"/><w:spacing w:after=\"80\"/></w:pPr>{}</w:p>",
                    docx_runs_xml(&format!("{}. {}", index, text), false, false, None, Some(22))
                ));
            }
            MdBlock::TaskItem { checked, text } => {
                let box_char = if checked { "☑" } else { "☐" };
                doc_body.push_str(&format!(
                    "<w:p><w:pPr><w:ind w:left=\"360\"/><w:spacing w:after=\"80\"/></w:pPr>{}</w:p>",
                    docx_runs_xml(&format!("{} {}", box_char, text), false, false, None, Some(22))
                ));
            }
            MdBlock::Quote(text) => {
                doc_body.push_str(&format!(
                    "<w:p><w:pPr><w:ind w:left=\"420\"/><w:pBdr><w:left w:val=\"single\" w:sz=\"18\" w:space=\"12\" w:color=\"7C5819\"/></w:pBdr><w:spacing w:after=\"120\"/></w:pPr>{}</w:p>",
                    docx_runs_xml(&text, false, true, Some("44403C"), Some(22))
                ));
            }
            MdBlock::CodeBlock(code) => {
                for line in code.lines() {
                    doc_body.push_str(&format!(
                        "<w:p><w:pPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F0ECE3\"/><w:spacing w:after=\"40\"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/><w:sz w:val=\"19\"/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
                        escape_xml(line)
                    ));
                }
            }
            MdBlock::HorizontalRule => {
                doc_body.push_str("<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"DDD6C8\"/></w:pBdr><w:spacing w:after=\"120\"/></w:pPr></w:p>");
            }
            MdBlock::Image { alt, src } => {
                if let Some(sha) = src.strip_prefix("nitirekso-media://") {
                    if let Some(media) = media_map.get(sha) {
                        let idx = media_entries.len() + 1;
                        let rid = format!("rIdImg{}", idx);
                        let fname = format!("image{}.{}", idx, media.ext);
                        media_entries.push((rid.clone(), fname, media.bytes.clone()));

                        let cx: u64 = 4_800_000; // ~13.3 cm lebar nyaman halaman A4
                        let cy: u64 = 2_700_000;
                        let alt_esc = escape_xml(if alt.is_empty() { "Lampiran" } else { &alt });
                        doc_body.push_str(&format!(
                            "<w:p><w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:docPr id=\"{idx}\" name=\"{alt_esc}\"/><a:graphic xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:nvPicPr><pic:cNvPr id=\"{idx}\" name=\"{alt_esc}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
                        ));
                    }
                }
            }
        }
    }

    let document_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    {body}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>
  </w:body>
</w:document>"#,
        body = doc_body
    );

    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/></w:style>
</w:styles>"#;

    let mut rels_extra = String::new();
    for (rid, fname, _) in &media_entries {
        rels_extra.push_str(&format!(
            "<Relationship Id=\"{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"media/{}\"/>",
            rid, fname
        ));
    }

    let document_rels_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  {rels_extra}
</Relationships>"#
    );

    let root_rels_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

    let content_types_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"#;

    let mut owned_entries: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".to_string(), content_types_xml.as_bytes().to_vec()),
        ("_rels/.rels".to_string(), root_rels_xml.as_bytes().to_vec()),
        ("word/_rels/document.xml.rels".to_string(), document_rels_xml.into_bytes()),
        ("word/styles.xml".to_string(), styles_xml.as_bytes().to_vec()),
        ("word/document.xml".to_string(), document_xml.into_bytes()),
    ];
    for (_, fname, bytes) in media_entries {
        owned_entries.push((format!("word/media/{}", fname), bytes));
    }

    let entry_refs: Vec<(&str, Vec<u8>)> = owned_entries
        .iter()
        .map(|(k, v)| (k.as_str(), v.clone()))
        .collect();
    build_stored_zip(&entry_refs)
}

pub fn export_review_document_to_file(
    app: &tauri::AppHandle,
    conn: &Connection,
    db_path: &Path,
    doc_id: i64,
    format: &str,
    include_summary: bool,
    hide_usd: bool,
    period_label_override: Option<&str>,
) -> Result<String, String> {
    let doc = get_review_document(conn, doc_id)?
        .ok_or_else(|| format!("Dokumen evaluasi #{} tidak ditemukan.", doc_id))?;

    let summary = if include_summary {
        compute_period_summary(conn, &doc)
    } else {
        None
    };

    let media_map = collect_media_map(conn, db_path, &doc.content_md);
    let slug = sanitize_doc_filename(&doc.title);

    let (ext, mime, bytes): (&str, &str, Vec<u8>) = match format {
        "md" => (
            "md",
            "text/markdown",
            render_review_markdown(&doc, summary.as_ref(), hide_usd, period_label_override).into_bytes(),
        ),
        "docx" => (
            "docx",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            build_review_docx_bytes(&doc, summary.as_ref(), hide_usd, &media_map, period_label_override),
        ),
        "pdf" | "html" => (
            "html",
            "text/html",
            render_review_html(&doc, summary.as_ref(), hide_usd, &media_map, period_label_override).into_bytes(),
        ),
        other => return Err(format!("Format ekspor dokumen '{}' tidak didukung.", other)),
    };

    let default_name = format!("{}.{}", slug, ext);

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = (app, mime);
        let mut dialog = rfd::FileDialog::new()
            .set_title(&format!("Simpan Dokumen Evaluasi ({})", format.to_uppercase()))
            .set_file_name(&default_name);

        dialog = match format {
            "md" => dialog.add_filter("Markdown Document", &["md"]),
            "docx" => dialog.add_filter("Microsoft Word Document", &["docx"]),
            "pdf" | "html" => dialog.add_filter("HTML / Print to PDF", &["html", "pdf"]),
            _ => dialog,
        };

        let target_path = dialog
            .save_file()
            .ok_or_else(|| "Ekspor dokumen dibatalkan oleh pengguna.".to_string())?;

        fs::write(&target_path, &bytes)
            .map_err(|e| format!("Gagal menulis file ekspor dokumen: {}", e))?;

        let path_str = target_path.to_string_lossy().to_string();
        log::info!("[export] Dokumen evaluasi ({}) berhasil ke: {}", format, path_str);
        Ok(path_str)
    }

    #[cfg(target_os = "android")]
    {
        let staging_dir = crate::app_paths::get_app_cache_dir().join("exports");
        let _ = fs::create_dir_all(&staging_dir);
        let temp_file = staging_dir.join(&default_name);
        fs::write(&temp_file, &bytes)
            .map_err(|e| format!("Gagal menulis file ekspor dokumen sementara: {}", e))?;

        let saved_res = crate::android_bridge::save_to_media_store(
            app,
            &temp_file,
            &default_name,
            mime,
            "downloads",
        );

        if format == "pdf" {
            let html_str = String::from_utf8_lossy(&bytes);
            if let Err(e) = crate::android_bridge::print_html_document(app, &html_str, &default_name) {
                log::warn!("[export] Dialog Print Android gagal ({}), fallback ke Share Sheet", e);
                let _ = crate::android_bridge::share_file(app, &temp_file, mime, "Ekspor Dokumen Evaluasi");
            }
        } else {
            let _ = crate::android_bridge::share_file(
                app,
                &temp_file,
                mime,
                &format!("Ekspor Dokumen ({})", format.to_uppercase()),
            );
        }
        saved_res
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, bytes, mime);
        Err("Ekspor dokumen belum didukung di iOS.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_doc() -> ReviewDocument {
        ReviewDocument {
            id: 1,
            uuid: "doc-uuid-1".to_string(),
            period_type: "weekly".to_string(),
            period_start: Some(1733529600000),
            period_end: Some(1734134399999),
            title: "Evaluasi Pekan 50".to_string(),
            content_md: "# Highlight\n**Disiplin** terjaga.\n- [x] Catat semua trade\n> Jangan revenge.".to_string(),
            tags: vec!["disiplin".to_string()],
            created_at: 1733529600000,
            updated_at: 1733529600000,
        }
    }

    fn sample_summary() -> PeriodSummary {
        PeriodSummary {
            total_trades: 10,
            wins: 6,
            losses: 4,
            break_even: 0,
            win_rate_pct: Some(60.0),
            net_pnl_total: 420.5,
            profit_factor: Some(1.85),
            total_r: Some(5.2),
            expectancy_r: Some(0.52),
            trades_with_r: 10,
        }
    }

    #[test]
    fn test_render_review_markdown_respects_hide_usd() {
        let doc = sample_doc();
        let summary = sample_summary();

        let md_full = render_review_markdown(&doc, Some(&summary), false, None);
        assert!(md_full.contains("420.50 USDT"));

        let md_hidden = render_review_markdown(&doc, Some(&summary), true, None);
        assert!(!md_hidden.contains("420.50"));
        assert!(!md_hidden.contains("USDT"));
        assert!(md_hidden.contains("+5.20R"));
    }

    #[test]
    fn test_build_review_docx_produces_valid_stored_zip_and_ooxml() {
        let doc = sample_doc();
        let summary = sample_summary();
        let bytes = build_review_docx_bytes(&doc, Some(&summary), true, &HashMap::new(), None);

        // ZIP magic bytes PK\x03\x04
        assert!(bytes.len() > 200);
        assert_eq!(&bytes[0..4], b"PK\x03\x04");
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("[Content_Types].xml"));
        assert!(text.contains("word/document.xml"));
        assert!(text.contains("nitirekso · Evaluasi Berkala"));
        assert!(!text.contains("NITIREKSO · EVALUASI BERKALA"));
        assert!(text.contains("Evaluasi Pekan 50"));
        assert!(!text.contains("420.50"));
        assert!(text.contains("+5.20R"));
    }

    #[test]
    fn test_period_label_override_used_in_exports() {
        let doc = sample_doc();
        let custom_label = "Evaluasi Mingguan (2026-12-07 s/d 2026-12-13)";

        let md = render_review_markdown(&doc, None, false, Some(custom_label));
        assert!(md.contains(custom_label));

        let html = render_review_html(&doc, None, false, &HashMap::new(), Some(custom_label));
        assert!(html.contains(custom_label));

        let docx = build_review_docx_bytes(&doc, None, false, &HashMap::new(), Some(custom_label));
        let docx_text = String::from_utf8_lossy(&docx);
        assert!(docx_text.contains(custom_label));
    }
}
