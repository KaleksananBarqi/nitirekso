use crate::credentials::{delete_ai_api_key, get_ai_key_hint, load_ai_api_key, save_ai_api_key};
use crate::db::repositories::settings::{get_setting, set_setting};
use crate::db::repositories::trades::list_trades;
use crate::models::{TradeDetail, TradeFilter};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Instant;

const DEFAULT_MODEL: &str = "gpt-4o";
const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigPayload {
    pub api_key: String,
    pub model: String,
    pub base_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigStatus {
    pub configured: bool,
    pub model: Option<String>,
    pub base_url: Option<String>,
    pub key_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricItem {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeJournalOptions {
    pub focus: Option<String>, // "comprehensive" | "psychology" | "risk_setup"
    pub custom_prompt: Option<String>,
    pub hide_usd: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub model: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalAnalysisResult {
    pub summary: String,
    pub weaknesses: Vec<String>,
    pub suggestions: Vec<String>,
    pub metrics: Option<Vec<MetricItem>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParseTradePlanRequest {
    pub raw_text: String,
    #[serde(default)]
    pub checklist_labels: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiParsedPriceCandidate {
    pub id: String,
    pub label: String,
    pub price: f64,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChecklistEval {
    pub label: String,
    pub checked: bool,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiParsedTradePlan {
    #[serde(default)]
    pub symbol: Option<String>,
    #[serde(default)]
    pub direction: Option<String>,
    #[serde(default)]
    pub entries: Vec<AiParsedPriceCandidate>,
    #[serde(default)]
    pub stop_loss: Option<f64>,
    #[serde(default)]
    pub stop_loss_note: Option<String>,
    #[serde(default)]
    pub targets: Vec<AiParsedPriceCandidate>,
    #[serde(default)]
    pub setup_tag: Option<String>,
    #[serde(default)]
    pub status_setup: Option<String>,
    #[serde(default)]
    pub confidence_level: Option<String>,
    #[serde(default)]
    pub structured_thesis: Option<String>,
    #[serde(default)]
    pub suggested_tags: Vec<String>,
    #[serde(default)]
    pub checklist_evaluations: Vec<AiChecklistEval>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

pub fn get_ai_config(conn: &Connection) -> AiConfigStatus {
    let model = get_setting(conn, "aiModel")
        .unwrap_or_else(|_| Some(json!(DEFAULT_MODEL)))
        .and_then(|v| v.as_str().map(|s| s.to_string()))
        .unwrap_or_else(|| DEFAULT_MODEL.to_string());

    let base_url = get_setting(conn, "aiBaseUrl")
        .unwrap_or_else(|_| Some(json!(DEFAULT_BASE_URL)))
        .and_then(|v| v.as_str().map(|s| s.to_string()))
        .unwrap_or_else(|| DEFAULT_BASE_URL.to_string());

    let key_hint = get_ai_key_hint();

    AiConfigStatus {
        configured: key_hint.is_some(),
        model: Some(model),
        base_url: Some(base_url),
        key_hint,
    }
}

pub fn save_ai_config_with_existing_check(
    conn: &Connection,
    payload: &AiConfigPayload,
    has_existing_key: bool,
) -> Result<(), String> {
    let trimmed_key = payload.api_key.trim();
    if !trimmed_key.is_empty() {
        save_ai_api_key(trimmed_key)?;
    } else if !has_existing_key {
        return Err("API key wajib diisi untuk konfigurasi pertama kali.".to_string());
    }

    if !payload.model.trim().is_empty() {
        set_setting(conn, "aiModel", &json!(payload.model.trim()))
            .map_err(|e| format!("Gagal menyimpan model AI: {}", e))?;
    }

    if let Some(ref base) = payload.base_url {
        if !base.trim().is_empty() {
            set_setting(conn, "aiBaseUrl", &json!(base.trim()))
                .map_err(|e| format!("Gagal menyimpan base URL AI: {}", e))?;
        }
    }

    log::info!("[ai] Konfigurasi AI berhasil disimpan");
    Ok(())
}

pub fn save_ai_config(conn: &Connection, payload: &AiConfigPayload) -> Result<(), String> {
    let has_existing = get_ai_key_hint().is_some();
    save_ai_config_with_existing_check(conn, payload, has_existing)
}

pub fn delete_ai_config() -> Result<(), String> {
    delete_ai_api_key()
}

#[derive(Debug, Clone)]
pub struct AnalysisContext {
    pub api_key: String,
    pub model: String,
    pub base_url: String,
    pub trades: Vec<TradeDetail>,
    pub options: AnalyzeJournalOptions,
}

pub fn prepare_connection_test(
    conn: &Connection,
    override_payload: Option<&AiConfigPayload>,
) -> Result<(String, String, String), String> {
    let stored_config = get_ai_config(conn);
    let override_key = override_payload
        .map(|p| p.api_key.trim().to_string())
        .filter(|s| !s.is_empty());

    let api_key = match override_key {
        Some(k) => k,
        None => load_ai_api_key().ok_or_else(|| {
            "API key AI belum dikonfigurasi. Isi API key terlebih dahulu sebelum tes koneksi."
                .to_string()
        })?,
    };

    let model = override_payload
        .map(|p| p.model.trim().to_string())
        .filter(|s| !s.is_empty())
        .or(stored_config.model)
        .unwrap_or_else(|| DEFAULT_MODEL.to_string());

    let base_url = override_payload
        .and_then(|p| p.base_url.as_ref().map(|b| b.trim().to_string()))
        .filter(|s| !s.is_empty())
        .or(stored_config.base_url)
        .unwrap_or_else(|| DEFAULT_BASE_URL.to_string());

    Ok((api_key, model, base_url))
}

pub async fn execute_connection_test(
    api_key: String,
    model: String,
    base_url: String,
) -> Result<AiConnectionTestResult, String> {
    let clean_base = base_url.trim_end_matches('/');
    let url = format!("{}/chat/completions", clean_base);
    let started = Instant::now();

    let body = json!({
        "model": model,
        "messages": [
            { "role": "user", "content": "Reply with OK" }
        ],
        "max_tokens": 12,
        "temperature": 0
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_default();

    let res = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gagal menghubungi endpoint AI ({}): {}", clean_base, e))?;

    let latency_ms = started.elapsed().as_millis() as u64;
    if !res.status().is_success() {
        let status = res.status();
        let err_text = res.text().await.unwrap_or_default();
        return Err(format!("HTTP {}: {}", status, err_text.chars().take(240).collect::<String>()));
    }

    Ok(AiConnectionTestResult {
        ok: true,
        latency_ms,
        model: model.clone(),
        message: format!("Koneksi berhasil ke {} ({} ms)", model, latency_ms),
    })
}

pub fn prepare_analysis(
    conn: &Connection,
    filter: Option<&TradeFilter>,
    options: Option<AnalyzeJournalOptions>,
) -> Result<AnalysisContext, String> {
    let api_key = load_ai_api_key()
        .ok_or_else(|| "API key AI belum dikonfigurasi. Atur di Settings terlebih dahulu.".to_string())?;

    let config = get_ai_config(conn);
    let model = config.model.unwrap_or_else(|| DEFAULT_MODEL.to_string());
    let base_url = config.base_url.unwrap_or_else(|| DEFAULT_BASE_URL.to_string());

    let default_filter = TradeFilter::default();
    let effective_filter = filter.unwrap_or(&default_filter);
    let trades = list_trades(conn, effective_filter)
        .map_err(|e| format!("Gagal membaca riwayat trade: {}", e))?;

    if trades.is_empty() {
        return Err("Tidak ada data trade yang sesuai untuk dianalisis.".to_string());
    }

    Ok(AnalysisContext {
        api_key,
        model,
        base_url,
        trades,
        options: options.unwrap_or_default(),
    })
}

pub async fn execute_analysis(ctx: AnalysisContext) -> Result<JournalAnalysisResult, String> {
    log::info!(
        "[ai] Menganalisis {} trade dengan model '{}' di '{}'",
        ctx.trades.len(),
        ctx.model,
        ctx.base_url
    );

    let prompt = build_prompt(&ctx.trades, &ctx.options);
    let response_text = call_openai(&ctx.api_key, &ctx.model, &ctx.base_url, &prompt).await?;
    let parsed = parse_ai_response(&response_text);

    Ok(parsed)
}

pub async fn analyze_journal(
    conn: &Connection,
    filter: Option<&TradeFilter>,
    options: Option<AnalyzeJournalOptions>,
) -> Result<JournalAnalysisResult, String> {
    let ctx = prepare_analysis(conn, filter, options)?;
    execute_analysis(ctx).await
}

/// Menyiapkan kredensial dan konfigurasi AI untuk parsing teks rencana trading.
/// Hanya membaca konfigurasi AI, tanpa mengambil saldo, riwayat trade, atau P&L.
pub fn prepare_plan_parse(conn: &Connection) -> Result<(String, String, String), String> {
    let api_key = load_ai_api_key().ok_or_else(|| {
        "API key AI belum dikonfigurasi. Atur di Settings -> Jurnal & AI terlebih dahulu."
            .to_string()
    })?;

    let config = get_ai_config(conn);
    let model = config.model.unwrap_or_else(|| DEFAULT_MODEL.to_string());
    let base_url = config.base_url.unwrap_or_else(|| DEFAULT_BASE_URL.to_string());
    Ok((api_key, model, base_url))
}

/// Menyusun prompt ekstraksi rencana trading yang ketat.
/// Prinsip privasi: hanya mengirim `raw_text` yang ditempel user dan `checklist_labels` aktif.
pub fn build_plan_parse_prompt(req: &ParseTradePlanRequest) -> String {
    let checklist_json =
        serde_json::to_string_pretty(&req.checklist_labels).unwrap_or_else(|_| "[]".to_string());

    format!(
        r#"Anda adalah parser rencana trading kripto futures yang akurat dan jujur.
Ekstrak informasi dari teks rencana trading berikut menjadi JSON murni sesuai skema.

Aturan wajib:
1. Kembalikan HANYA JSON valid tanpa narasi tambahan di luar JSON.
2. Jangan mengarang angka harga, simbol, atau arah yang tidak ada di teks. Gunakan null jika tidak ditemukan.
3. Normalisasi `direction` hanya menjadi "long", "short", atau null.
4. Untuk setiap item di `checklistLabels`, kembalikan evaluasi jujur di `checklistEvaluations`:
   - Set `checked: true` HANYA jika teks memberikan bukti eksplisit bahwa aturan terpenuhi.
   - Set `checked: false` jika tidak ada bukti, bertentangan (mis. masih Hard Filter / news besar), atau perlu cek manual.
5. Hindari karakter em dash (U+2014).

DAFTAR CHECKLIST AKTIF:
{checklist_json}

TEKS RENCANA TRADING:
\"\"\"
{raw_text}
\"\"\"

Skema JSON wajib:
{{
  "symbol": "BTCUSDT atau null",
  "direction": "long | short | null",
  "entries": [{{"id": "E1", "label": "Entry 1", "price": 0.0, "note": "opsional atau null"}}],
  "stopLoss": 0.0,
  "stopLossNote": "opsional atau null",
  "targets": [{{"id": "TP1", "label": "TP1", "price": 0.0, "note": "opsional atau null"}}],
  "setupTag": "nama setup atau null",
  "statusSetup": "mis. PENDING atau null",
  "confidenceLevel": "mis. Low (2/5) atau null",
  "structuredThesis": "ringkasan tesis rapi dalam Bahasa Indonesia tanpa em dash",
  "suggestedTags": ["SMC", "Pending"],
  "checklistEvaluations": [{{"label": "label persis dari daftar", "checked": false, "reason": "alasan singkat"}}],
  "warnings": ["peringatan bila ada data hilang atau hard filter"]
}}"#,
        checklist_json = checklist_json,
        raw_text = req.raw_text.trim()
    )
}

/// Mengganti karakter em dash (`U+2014`) menjadi tanda koma tanpa menyisakan spasi ganda.
fn sanitize_em_dash(text: &str) -> String {
    let mut out = text.replace(" \u{2014} ", ", ");
    out = out.replace(" \u{2014}", ", ");
    out = out.replace("\u{2014} ", ", ");
    out = out.replace('\u{2014}', ", ");
    out
}

/// Membersihkan fence markdown dan memvalidasi deserialisasi hasil JSON parsing rencana trading.
pub fn parse_trade_plan_ai_response(content: &str) -> Result<AiParsedTradePlan, String> {
    let clean_json = extract_json_from_content(content);
    let mut parsed: AiParsedTradePlan = serde_json::from_str(&clean_json)
        .map_err(|e| format!("Respons AI tidak sesuai skema JSON rencana trading: {}", e))?;

    parsed.direction = parsed.direction.and_then(|d| match d.trim().to_lowercase().as_str() {
        "long" | "bullish" | "buy" => Some("long".to_string()),
        "short" | "bearish" | "sell" => Some("short".to_string()),
        _ => None,
    });

    parsed.symbol = parsed
        .symbol
        .map(|s| s.trim().to_uppercase().replace(['/', '-', ' '], ""))
        .filter(|s| !s.is_empty());

    parsed
        .entries
        .retain(|e| e.price.is_finite() && e.price > 0.0);
    parsed
        .targets
        .retain(|t| t.price.is_finite() && t.price > 0.0);

    for entry in &mut parsed.entries {
        entry.label = sanitize_em_dash(&entry.label);
        entry.note = entry.note.as_deref().map(sanitize_em_dash);
    }
    for target in &mut parsed.targets {
        target.label = sanitize_em_dash(&target.label);
        target.note = target.note.as_deref().map(sanitize_em_dash);
    }

    if let Some(sl) = parsed.stop_loss {
        if !sl.is_finite() || sl <= 0.0 {
            parsed.stop_loss = None;
        }
    }

    parsed.stop_loss_note = parsed.stop_loss_note.as_deref().map(sanitize_em_dash);
    parsed.setup_tag = parsed.setup_tag.as_deref().map(sanitize_em_dash);
    parsed.status_setup = parsed.status_setup.as_deref().map(sanitize_em_dash);
    parsed.confidence_level = parsed.confidence_level.as_deref().map(sanitize_em_dash);
    parsed.structured_thesis = parsed.structured_thesis.as_deref().map(sanitize_em_dash);
    for item in &mut parsed.checklist_evaluations {
        item.reason = sanitize_em_dash(&item.reason);
    }
    for w in &mut parsed.warnings {
        *w = sanitize_em_dash(w);
    }

    Ok(parsed)
}

pub async fn execute_plan_parse(
    api_key: String,
    model: String,
    base_url: String,
    req: ParseTradePlanRequest,
) -> Result<AiParsedTradePlan, String> {
    if req.raw_text.trim().is_empty() {
        return Err("Teks rencana trading masih kosong.".to_string());
    }

    log::info!(
        "[ai] Parsing trade plan ({} karakter, {} checklist) dengan model '{}' di '{}'",
        req.raw_text.len(),
        req.checklist_labels.len(),
        model,
        base_url
    );

    let prompt = build_plan_parse_prompt(&req);
    let response_text = call_openai(&api_key, &model, &base_url, &prompt).await?;
    parse_trade_plan_ai_response(&response_text)
}

pub fn build_prompt(trades: &[TradeDetail], options: &AnalyzeJournalOptions) -> String {
    let hide_usd = options.hide_usd.unwrap_or(false);
    let focus = options.focus.as_deref().unwrap_or("comprehensive");

    let mut setup_counts: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    let mut emotion_counts: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    let mut grade_counts: BTreeMap<String, usize> = BTreeMap::new();

    for d in trades {
        let is_win = d.trade.realized_pnl > 0.0;
        let setup = d
            .journal
            .as_ref()
            .and_then(|j| j.setup_tag.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("tanpa-setup")
            .to_string();
        let se = setup_counts.entry(setup).or_insert((0, 0));
        se.0 += 1;
        if is_win {
            se.1 += 1;
        }

        let emotion = d
            .journal
            .as_ref()
            .and_then(|j| j.emotion_tag.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("tidak-dicatat")
            .to_string();
        let ee = emotion_counts.entry(emotion).or_insert((0, 0));
        ee.0 += 1;
        if is_win {
            ee.1 += 1;
        }

        let grade = d
            .journal
            .as_ref()
            .and_then(|j| j.execution_grade.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("belum-grade")
            .to_string();
        *grade_counts.entry(grade).or_insert(0) += 1;
    }

    let trade_data = trades
        .iter()
        .take(80)
        .map(|d| {
            let outcome = if d.trade.realized_pnl > 0.0 {
                "win"
            } else if d.trade.realized_pnl < 0.0 {
                "loss"
            } else {
                "breakeven"
            };
            let mut obj = json!({
                "symbol": d.trade.symbol,
                "direction": d.trade.direction,
                "outcome": outcome,
                "rMultiple": d.r_multiple,
                "plannedRr": d.planned_risk.as_ref().and_then(|r| r.planned_rr),
                "hasStopLoss": d.planned_risk.as_ref().and_then(|r| r.planned_stop).is_some(),
                "setupTag": d.journal.as_ref().and_then(|j| j.setup_tag.clone()),
                "emotionTag": d.journal.as_ref().and_then(|j| j.emotion_tag.clone()),
                "executionGrade": d.journal.as_ref().and_then(|j| j.execution_grade.clone()),
                "tags": d.tags.iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
                "thesis": d.journal.as_ref().and_then(|j| j.pre_trade_thesis.clone()),
                "review": d.journal.as_ref().and_then(|j| j.post_trade_review.clone())
            });
            if !hide_usd {
                if let Some(map) = obj.as_object_mut() {
                    map.insert("realizedPnl".to_string(), json!(d.trade.realized_pnl));
                    map.insert(
                        "feeTotal".to_string(),
                        json!(d.trade.fee_open + d.trade.fee_close + d.trade.funding_fee),
                    );
                }
            }
            obj
        })
        .collect::<Vec<_>>();

    let total_trades = trades.len();
    let wins = trades.iter().filter(|d| d.trade.realized_pnl > 0.0).count();
    let losses = trades.iter().filter(|d| d.trade.realized_pnl < 0.0).count();
    let net_pnl: f64 = trades
        .iter()
        .map(|d| d.trade.realized_pnl - d.trade.fee_open - d.trade.fee_close - d.trade.funding_fee)
        .sum();

    let r_trades: Vec<f64> = trades.iter().filter_map(|d| d.r_multiple).collect();
    let avg_r_str = if !r_trades.is_empty() {
        format!("{:+.2}R", r_trades.iter().sum::<f64>() / (r_trades.len() as f64))
    } else {
        "tidak tersedia".to_string()
    };
    let total_r_str = if !r_trades.is_empty() {
        format!("{:+.2}R ({} trade valid)", r_trades.iter().sum::<f64>(), r_trades.len())
    } else {
        "tidak tersedia".to_string()
    };

    let pnl_line = if hide_usd {
        "- Mode Privasi: AKTIF (nominal USD tidak disertakan; JANGAN sebutkan angka uang/USD/USDT dalam output)".to_string()
    } else {
        format!("- P&L bersih total: {:+.2} USDT", net_pnl)
    };

    let focus_instruction = match focus {
        "psychology" => "FOKUS ANALISA: Audit Psikologi & Disiplin Emosi. Bedah korelasi tag emosi (fomo, revenge, calm, dll.), kecenderungan overtrading setelah loss, serta deviasi aturan yang menurunkan Execution Grade.",
        "risk_setup" => "FOKUS ANALISA: Audit Risiko & Kualitas Setup. Bedah efektivitas tiap setup berdasarkan R-Multiple dan Win Rate, kepatuhan mengisi Stop Loss, perbandingan Planned R:R vs realisasi R, serta konsistensi antara Grade dan hasil.",
        _ => "FOKUS ANALISA: Evaluasi Menyeluruh. Gabungkan tinjauan performa strategi/setup, manajemen risiko (R-Multiple & SL), serta pola emosi dan kedisiplinan eksekusi.",
    };

    let custom_section = options
        .custom_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|q| format!("\nPERTANYAAN KHUSUS TRADER:\n\"{}\"\nPastikan pertanyaan ini dijawab langsung di dalam ringkasan dan saran.\n", q))
        .unwrap_or_default();

    format!(
        r#"Anda adalah analis trading kripto futures profesional. Analisa journal trading berikut dalam Bahasa Indonesia yang tajam, objektif, dan bebas klise.

{focus_instruction}
{custom_section}
STATISTIK RINGKAS:
- Total trade: {total_trades} (Win: {wins}, Loss: {losses})
{pnl_line}
- Total R-multiple: {total_r_str}
- Rata-rata R-multiple: {avg_r_str}
- Breakdown Setup (total/win): {setup_summary}
- Breakdown Emosi (total/win): {emotion_summary}
- Breakdown Grade: {grade_summary}

DATA TRADE (maks 80 terbaru):
{trade_json}

Instruksi:
1. Sebutkan pola bukti nyata dari data di atas (nama simbol, setup, emosi, atau grade yang bermasalah/unggul).
2. Berikan 3-5 poin kelemahan spesifik dan 3-5 saran perbaikan yang konkret untuk sesi berikutnya.
3. Jangan mengulang teori umum. Jika Mode Privasi aktif, dilarang keras menulis simbol $ atau kata USD/USDT.

Format respons WAJIB JSON murni:
{{
  "summary": "Ringkasan tajam satu paragraf",
  "weaknesses": ["Kelemahan 1", "Kelemahan 2"],
  "suggestions": ["Saran 1", "Saran 2"],
  "metrics": [{{"label": "Win Rate", "value": "55%"}}]
}}"#,
        focus_instruction = focus_instruction,
        custom_section = custom_section,
        total_trades = total_trades,
        wins = wins,
        losses = losses,
        pnl_line = pnl_line,
        total_r_str = total_r_str,
        avg_r_str = avg_r_str,
        setup_summary = serde_json::to_string(&setup_counts).unwrap_or_default(),
        emotion_summary = serde_json::to_string(&emotion_counts).unwrap_or_default(),
        grade_summary = serde_json::to_string(&grade_counts).unwrap_or_default(),
        trade_json = serde_json::to_string_pretty(&trade_data).unwrap_or_default()
    )
}

async fn call_openai(
    api_key: &str,
    model: &str,
    base_url: &str,
    prompt: &str,
) -> Result<String, String> {
    let clean_base = base_url.trim_end_matches('/');
    let url = format!("{}/chat/completions", clean_base);

    let body = json!({
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": "Anda adalah asisten analisis trading journal. Selalu respons dengan format JSON valid sesuai skema yang diminta."
            },
            {
                "role": "user",
                "content": prompt
            }
        ],
        "temperature": 0.7,
        "response_format": { "type": "json_object" }
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .unwrap_or_default();

    let res = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gagal menghubungi provider AI: {}", e))?;

    if !res.status().is_success() {
        let status = res.status();
        let err_text = res.text().await.unwrap_or_default();
        return Err(format!("AI API HTTP {}: {}", status, err_text));
    }

    let payload: Value = res
        .json()
        .await
        .map_err(|e| format!("Gagal membaca JSON dari respons AI: {}", e))?;

    let content = payload
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|msg| msg.get("content"))
        .and_then(|cnt| cnt.as_str())
        .ok_or_else(|| "Respons AI tidak memuat field message.content".to_string())?;

    Ok(content.to_string())
}

pub fn parse_ai_response(content: &str) -> JournalAnalysisResult {
    let clean_json = extract_json_from_content(content);

    if let Ok(val) = serde_json::from_str::<Value>(&clean_json) {
        let summary = val
            .get("summary")
            .and_then(|s| s.as_str())
            .unwrap_or("Ringkasan analisis trading.")
            .to_string();

        let weaknesses = val
            .get("weaknesses")
            .and_then(|w| w.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();

        let suggestions = val
            .get("suggestions")
            .and_then(|s| s.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();

        let metrics = val
            .get("metrics")
            .and_then(|m| m.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        let label = item.get("label")?.as_str()?.to_string();
                        let value = item.get("value")?.as_str()?.to_string();
                        Some(MetricItem { label, value })
                    })
                    .collect()
            });

        return JournalAnalysisResult {
            summary,
            weaknesses,
            suggestions,
            metrics,
        };
    }

    // Fallback jika model gagal mengembalikan JSON valid
    JournalAnalysisResult {
        summary: content.chars().take(500).collect(),
        weaknesses: vec!["Format respons AI tidak berstruktur JSON baku.".to_string()],
        suggestions: vec!["Silakan coba ulangi analisa atau gunakan model lain di Pengaturan.".to_string()],
        metrics: None,
    }
}

fn extract_json_from_content(content: &str) -> String {
    let mut text = content.trim();

    // Hapus code fence markdown jika ada (```json ... ```)
    if let Some(start_idx) = text.find("```") {
        let after_fence = &text[start_idx + 3..];
        let content_start = if let Some(newline_idx) = after_fence.find('\n') {
            newline_idx + 1
        } else {
            0
        };
        let body = &after_fence[content_start..];
        if let Some(end_idx) = body.find("```") {
            text = body[..end_idx].trim();
        }
    }

    if let (Some(first_brace), Some(last_brace)) = (text.find('{'), text.rfind('}')) {
        if last_brace > first_brace {
            return text[first_brace..=last_brace].to_string();
        }
    }

    text.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_json_from_markdown_fence() {
        let raw = r#"Tentu, berikut hasil analisa trading Anda:
```json
{
  "summary": "Performa trading konsisten dan profit.",
  "weaknesses": ["Kurang sabar menunggu konfirmasi"],
  "suggestions": ["Gunakan limit order"],
  "metrics": [{"label": "Win Rate", "value": "65%"}]
}
```
Semoga bermanfaat!"#;

        let parsed = parse_ai_response(raw);
        assert_eq!(parsed.summary, "Performa trading konsisten dan profit.");
        assert_eq!(parsed.weaknesses.len(), 1);
        assert_eq!(parsed.weaknesses[0], "Kurang sabar menunggu konfirmasi");
        assert_eq!(parsed.suggestions.len(), 1);
        assert_eq!(parsed.suggestions[0], "Gunakan limit order");
        assert!(parsed.metrics.is_some());
        let metrics = parsed.metrics.unwrap();
        assert_eq!(metrics[0].label, "Win Rate");
        assert_eq!(metrics[0].value, "65%");
    }

    #[test]
    fn test_parse_ai_response_fallback_on_invalid() {
        let raw = "Maaf, server AI sedang mengalami kendala teknis dan tidak dapat memproses.";
        let parsed = parse_ai_response(raw);
        assert!(parsed.summary.contains("Maaf, server AI"));
        assert_eq!(parsed.weaknesses.len(), 1);
        assert!(parsed.weaknesses[0].contains("tidak berstruktur JSON"));
    }

    #[test]
    fn test_build_prompt_respects_hide_usd_and_focus_modes() {
        use crate::models::{Trade, TradeJournal};
        let trades = vec![TradeDetail {
            trade: Trade {
                id: 1,
                exchange: "bybit".to_string(),
                external_id: None,
                symbol: "SOLUSDT".to_string(),
                direction: "long".to_string(),
                entry_price: 150.0,
                exit_price: 165.0,
                entry_time: 1733529600000,
                exit_time: 1733533200000,
                size: 10.0,
                leverage: 5.0,
                margin_mode: Some("isolated".to_string()),
                realized_pnl: 150.0,
                pnl_source: "manual".to_string(),
                fee_open: 1.0,
                fee_close: 1.0,
                fee_open_maker: None,
                fee_close_maker: None,
                funding_fee: 0.5,
                created_at: 1733533200000,
                updated_at: 1733533200000,
            },
            journal: Some(TradeJournal {
                trade_id: 1,
                setup_tag: Some("Breakout".to_string()),
                pre_trade_thesis: Some("Clean break".to_string()),
                post_trade_review: None,
                emotion_tag: Some("calm".to_string()),
                execution_grade: Some("A".to_string()),
                screenshot_path: None,
                updated_at: 1733533200000,
            }),
            planned_risk: None,
            checklist: vec![],
            tags: vec![],
            r_multiple: Some(2.5),
        }];

        let private_prompt = build_prompt(
            &trades,
            &AnalyzeJournalOptions {
                focus: Some("psychology".to_string()),
                custom_prompt: Some("Kenapa saya sering FOMO?".to_string()),
                hide_usd: Some(true),
            },
        );
        assert!(!private_prompt.contains("realizedPnl"));
        assert!(!private_prompt.contains("147.50"));
        assert!(private_prompt.contains("Audit Psikologi"));
        assert!(private_prompt.contains("Kenapa saya sering FOMO?"));
    }

    #[test]
    fn test_save_ai_config_allows_model_update_without_api_key_when_existing() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrations::run_migrations(&mut conn).unwrap();

        let err_missing = save_ai_config_with_existing_check(
            &conn,
            &AiConfigPayload {
                api_key: "".to_string(),
                model: "gpt-4o-mini".to_string(),
                base_url: Some("https://api.openai.com/v1".to_string()),
            },
            false,
        );
        assert!(err_missing.is_err());

        let ok_update = save_ai_config_with_existing_check(
            &conn,
            &AiConfigPayload {
                api_key: "".to_string(),
                model: "deepseek-chat".to_string(),
                base_url: Some("https://api.deepseek.com/v1".to_string()),
            },
            true,
        );
        assert!(ok_update.is_ok());
        assert_eq!(get_ai_config(&conn).model.as_deref(), Some("deepseek-chat"));
    }

    #[test]
    fn test_parse_trade_plan_ai_response_strips_fence_and_sanitizes() {
        let raw = r#"Berikut hasil ekstraksi:
```json
{
  "symbol": "btc/usdt",
  "direction": "Bearish",
  "entries": [
    {"id": "E1", "label": "Entry 1", "price": 65000.5, "note": "FVG"},
    {"id": "BAD", "label": "Invalid", "price": -10, "note": null}
  ],
  "stopLoss": 66200.0,
  "stopLossNote": "di atas swing high",
  "targets": [
    {"id": "TP1", "label": "TP1", "price": 63000.0, "note": null},
    {"id": "TP2", "label": "TP2", "price": 61500.0, "note": "DOL"}
  ],
  "setupTag": "Sweep — Pullback",
  "statusSetup": "PENDING",
  "confidenceLevel": "Low (2/5)",
  "structuredThesis": "Short setelah sweep — konfirmasi M5",
  "suggestedTags": ["SMC", "Pending"],
  "checklistEvaluations": [
    {"label": "Stop loss ada", "checked": true, "reason": "SL 66200 tercantum — valid"}
  ],
  "warnings": ["Hard Filter aktif — tunggu Q1"]
}
```"#;

        let parsed = parse_trade_plan_ai_response(raw).unwrap();
        assert_eq!(parsed.symbol.as_deref(), Some("BTCUSDT"));
        assert_eq!(parsed.direction.as_deref(), Some("short"));
        assert_eq!(parsed.entries.len(), 1);
        assert_eq!(parsed.entries[0].price, 65000.5);
        assert_eq!(parsed.stop_loss, Some(66200.0));
        assert_eq!(parsed.targets.len(), 2);
        assert_eq!(parsed.setup_tag.as_deref(), Some("Sweep, Pullback"));
        assert_eq!(
            parsed.structured_thesis.as_deref(),
            Some("Short setelah sweep, konfirmasi M5")
        );
        assert_eq!(parsed.checklist_evaluations.len(), 1);
        assert!(parsed.checklist_evaluations[0].checked);
        assert_eq!(
            parsed.checklist_evaluations[0].reason,
            "SL 66200 tercantum, valid"
        );
        assert_eq!(parsed.warnings[0], "Hard Filter aktif, tunggu Q1");
    }

    #[test]
    fn test_build_plan_parse_prompt_contains_only_plan_and_checklist() {
        let prompt = build_plan_parse_prompt(&ParseTradePlanRequest {
            raw_text: "BTCUSDT short entry 65000 SL 66000 TP 62000".to_string(),
            checklist_labels: vec!["SL terisi".to_string()],
        });
        assert!(prompt.contains("BTCUSDT short entry 65000 SL 66000 TP 62000"));
        assert!(prompt.contains("SL terisi"));
        assert!(!prompt.contains("realizedPnl"));
        assert!(!prompt.contains("feeTotal"));
    }
}

