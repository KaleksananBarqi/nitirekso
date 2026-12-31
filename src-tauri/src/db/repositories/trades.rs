use crate::models::{
    ChecklistInputItem, ChecklistItem, JournalInput, PlannedRisk, PlannedRiskInput, Trade,
    TradeDetail, TradeFilter, TradeInput, TradeJournal, TradeMeta, TradeTag,
};
use rusqlite::{params, Connection, OptionalExtension, Result};
use std::collections::{HashMap, HashSet};

pub const DEFAULT_CHECKLIST_TEMPLATE: &[&str] = &[
    "Sesuai rencana risk %",
    "Tidak entry saat news besar",
    "Setup sesuai playbook",
    "Stop loss sudah ditentukan sebelum entry",
];

/// Membaca template checklist dari tabel `settings` (key `checklistTemplate`).
/// Jika key tersimpan sebagai array JSON, nilai tersebut dihormati apa adanya
/// termasuk array kosong `[]` ketika user sengaja mengosongkan template.
/// Jika belum pernah diset atau tipe tidak valid, kembalikan template default.
pub fn resolve_checklist_template(conn: &Connection) -> Vec<String> {
    match crate::db::repositories::settings::get_setting(conn, "checklistTemplate") {
        Ok(Some(serde_json::Value::Array(items))) => items
            .into_iter()
            .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect(),
        _ => DEFAULT_CHECKLIST_TEMPLATE
            .iter()
            .map(|s| s.to_string())
            .collect(),
    }
}

pub fn normalize_tag_name(raw: &str) -> String {
    let mut val = raw.trim();
    while val.starts_with('#') {
        val = &val[1..];
    }
    val.trim().to_string()
}

fn compute_r(realized_pnl: f64, risk_amount: Option<f64>) -> Option<f64> {
    match risk_amount {
        Some(risk) if risk.abs() > 0.0000001 => Some(realized_pnl / risk),
        _ => None,
    }
}

fn normalize_text(val: Option<String>) -> Option<String> {
    match val {
        Some(s) => {
            let trimmed = s.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        }
        None => None,
    }
}

struct RelatedData {
    journals: HashMap<i64, TradeJournal>,
    risks: HashMap<i64, PlannedRisk>,
    checklists: HashMap<i64, Vec<ChecklistItem>>,
    tags: HashMap<i64, Vec<TradeTag>>,
}

fn load_related(conn: &Connection, trade_ids: &[i64]) -> Result<RelatedData> {
    let mut journals = HashMap::new();
    let mut risks = HashMap::new();
    let mut checklists = HashMap::new();
    let mut tags = HashMap::new();

    if trade_ids.is_empty() {
        return Ok(RelatedData {
            journals,
            risks,
            checklists,
            tags,
        });
    }

    let id_list = trade_ids
        .iter()
        .map(|id| id.to_string())
        .collect::<Vec<_>>()
        .join(",");

    // 1. Journals
    let journal_sql = format!(
        "SELECT trade_id, setup_tag, pre_trade_thesis, post_trade_review,
                emotion_tag, execution_grade, screenshot_path, updated_at
         FROM trade_journal WHERE trade_id IN ({})",
        id_list
    );
    let mut stmt = conn.prepare(&journal_sql)?;
    let j_rows = stmt.query_map([], |row| {
        Ok(TradeJournal {
            trade_id: row.get(0)?,
            setup_tag: row.get(1)?,
            pre_trade_thesis: row.get(2)?,
            post_trade_review: row.get(3)?,
            emotion_tag: row.get(4)?,
            execution_grade: row.get(5)?,
            screenshot_path: row.get(6)?,
            updated_at: row.get(7)?,
        })
    })?;
    for j in j_rows {
        let item = j?;
        journals.insert(item.trade_id, item);
    }

    // 2. Planned Risks
    let risk_sql = format!(
        "SELECT trade_id, planned_stop, planned_target, risk_amount, planned_rr
         FROM planned_risk WHERE trade_id IN ({})",
        id_list
    );
    let mut stmt = conn.prepare(&risk_sql)?;
    let r_rows = stmt.query_map([], |row| {
        Ok(PlannedRisk {
            trade_id: row.get(0)?,
            planned_stop: row.get(1)?,
            planned_target: row.get(2)?,
            risk_amount: row.get(3)?,
            planned_rr: row.get(4)?,
        })
    })?;
    for r in r_rows {
        let item = r?;
        risks.insert(item.trade_id, item);
    }

    // 3. Checklists
    let check_sql = format!(
        "SELECT id, trade_id, label, checked, sort_order
         FROM journal_checklist WHERE trade_id IN ({})
         ORDER BY trade_id, sort_order, id",
        id_list
    );
    let mut stmt = conn.prepare(&check_sql)?;
    let c_rows = stmt.query_map([], |row| {
        let checked_int: i64 = row.get(3)?;
        Ok(ChecklistItem {
            id: row.get(0)?,
            trade_id: row.get(1)?,
            label: row.get(2)?,
            checked: checked_int == 1,
            sort_order: row.get(4)?,
        })
    })?;
    for c in c_rows {
        let item = c?;
        checklists
            .entry(item.trade_id)
            .or_insert_with(Vec::new)
            .push(item);
    }

    // 4. Tags
    let tag_sql = format!(
        "SELECT jt.trade_id, jt2.id, jt2.name
         FROM trade_journal_tags jt
         JOIN journal_tags jt2 ON jt2.id = jt.tag_id
         WHERE jt.trade_id IN ({})
         ORDER BY jt.trade_id, jt2.name COLLATE NOCASE",
        id_list
    );
    let mut stmt = conn.prepare(&tag_sql)?;
    let t_rows = stmt.query_map([], |row| {
        let trade_id: i64 = row.get(0)?;
        let tag = TradeTag {
            id: row.get(1)?,
            name: row.get(2)?,
        };
        Ok((trade_id, tag))
    })?;
    for t in t_rows {
        let (trade_id, tag) = t?;
        tags.entry(trade_id).or_insert_with(Vec::new).push(tag);
    }

    Ok(RelatedData {
        journals,
        risks,
        checklists,
        tags,
    })
}

fn assemble_detail(trade: Trade, related: &mut RelatedData) -> TradeDetail {
    let trade_id = trade.id;
    let journal = related.journals.remove(&trade_id);
    let planned_risk = related.risks.remove(&trade_id);
    let checklist = related.checklists.remove(&trade_id).unwrap_or_default();
    let tags = related.tags.remove(&trade_id).unwrap_or_default();
    let r_multiple = compute_r(
        trade.realized_pnl,
        planned_risk.as_ref().and_then(|r| r.risk_amount),
    );

    TradeDetail {
        trade,
        journal,
        planned_risk,
        checklist,
        tags,
        r_multiple,
    }
}

pub fn list_trades(conn: &Connection, filter: &TradeFilter) -> Result<Vec<TradeDetail>> {
    let mut conditions = vec!["t.deleted_at IS NULL".to_string()];
    let mut params_vec: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(ref ex) = filter.exchange {
        conditions.push("t.exchange = ?".to_string());
        params_vec.push(Box::new(ex.clone()));
    }
    if let Some(ref sym) = filter.symbol {
        conditions.push("t.symbol = ?".to_string());
        params_vec.push(Box::new(sym.clone()));
    }
    if let Some(from) = filter.from {
        conditions.push("t.exit_time >= ?".to_string());
        params_vec.push(Box::new(from));
    }
    if let Some(to) = filter.to {
        conditions.push("t.exit_time <= ?".to_string());
        params_vec.push(Box::new(to));
    }

    let mut join_clause = String::new();
    if let Some(ref st) = filter.setup_tag {
        join_clause = "LEFT JOIN trade_journal j ON j.trade_id = t.id".to_string();
        conditions.push("j.setup_tag = ?".to_string());
        params_vec.push(Box::new(st.clone()));
    }

    let mut sql = format!(
        "SELECT t.id, t.exchange, t.external_id, t.symbol, t.direction,
                t.entry_price, t.exit_price, t.entry_time, t.exit_time,
                t.size, t.leverage, t.margin_mode, t.realized_pnl, t.pnl_source,
                t.fee_open, t.fee_close, t.fee_open_maker, t.fee_close_maker,
                t.funding_fee, t.created_at, t.updated_at
         FROM trades t {}",
        join_clause
    );
    if !conditions.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&conditions.join(" AND "));
    }
    sql.push_str(" ORDER BY t.exit_time DESC, t.id DESC");

    if let Some(limit) = filter.limit {
        sql.push_str(" LIMIT ?");
        params_vec.push(Box::new(limit));
        if let Some(offset) = filter.offset {
            sql.push_str(" OFFSET ?");
            params_vec.push(Box::new(offset));
        }
    }

    let mut stmt = conn.prepare(&sql)?;
    let param_refs: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|b| b.as_ref()).collect();

    let rows = stmt.query_map(param_refs.as_slice(), |row| {
        Ok(Trade {
            id: row.get(0)?,
            exchange: row.get(1)?,
            external_id: row.get(2)?,
            symbol: row.get(3)?,
            direction: row.get(4)?,
            entry_price: row.get(5)?,
            exit_price: row.get(6)?,
            entry_time: row.get(7)?,
            exit_time: row.get(8)?,
            size: row.get(9)?,
            leverage: row.get(10)?,
            margin_mode: row.get(11)?,
            realized_pnl: row.get(12)?,
            pnl_source: row.get(13)?,
            fee_open: row.get(14)?,
            fee_close: row.get(15)?,
            fee_open_maker: row.get(16)?,
            fee_close_maker: row.get(17)?,
            funding_fee: row.get(18)?,
            created_at: row.get(19)?,
            updated_at: row.get(20)?,
        })
    })?;

    let mut trades = Vec::new();
    for t in rows {
        trades.push(t?);
    }

    let trade_ids: Vec<i64> = trades.iter().map(|t| t.id).collect();
    let mut related = load_related(conn, &trade_ids)?;

    let result = trades
        .into_iter()
        .map(|t| assemble_detail(t, &mut related))
        .collect();

    Ok(result)
}

pub fn get_trade(conn: &Connection, id: i64) -> Result<Option<TradeDetail>> {
    let mut stmt = conn.prepare(
        "SELECT id, exchange, external_id, symbol, direction,
                entry_price, exit_price, entry_time, exit_time,
                size, leverage, margin_mode, realized_pnl, pnl_source,
                fee_open, fee_close, fee_open_maker, fee_close_maker,
                funding_fee, created_at, updated_at
         FROM trades WHERE id = ? AND deleted_at IS NULL",
    )?;
    let mut rows = stmt.query_map(params![id], |row| {
        Ok(Trade {
            id: row.get(0)?,
            exchange: row.get(1)?,
            external_id: row.get(2)?,
            symbol: row.get(3)?,
            direction: row.get(4)?,
            entry_price: row.get(5)?,
            exit_price: row.get(6)?,
            entry_time: row.get(7)?,
            exit_time: row.get(8)?,
            size: row.get(9)?,
            leverage: row.get(10)?,
            margin_mode: row.get(11)?,
            realized_pnl: row.get(12)?,
            pnl_source: row.get(13)?,
            fee_open: row.get(14)?,
            fee_close: row.get(15)?,
            fee_open_maker: row.get(16)?,
            fee_close_maker: row.get(17)?,
            funding_fee: row.get(18)?,
            created_at: row.get(19)?,
            updated_at: row.get(20)?,
        })
    })?;

    if let Some(trade) = rows.next() {
        let t = trade?;
        let mut related = load_related(conn, &[t.id])?;
        Ok(Some(assemble_detail(t, &mut related)))
    } else {
        Ok(None)
    }
}

pub fn create_trade(
    conn: &mut Connection,
    trade_input: &TradeInput,
    journal_input: Option<&JournalInput>,
    risk_input: Option<&PlannedRiskInput>,
) -> Result<i64> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;

    let clean_external_id = normalize_text(trade_input.external_id.clone());
    let trade_uuid = match clean_external_id.as_deref() {
        Some(ext) => crate::db::migrations::deterministic_trade_uuid(&trade_input.exchange, ext),
        None => crate::db::migrations::random_uuid(),
    };

    let tx = conn.transaction()?;

    tx.execute(
        "INSERT INTO trades
         (exchange, external_id, symbol, direction, entry_price, exit_price,
          entry_time, exit_time, size, leverage, margin_mode, realized_pnl,
          pnl_source, fee_open, fee_close, fee_open_maker, fee_close_maker,
          funding_fee, created_at, updated_at, uuid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            trade_input.exchange,
            clean_external_id,
            trade_input.symbol.trim(),
            trade_input.direction,
            trade_input.entry_price,
            trade_input.exit_price,
            trade_input.entry_time,
            trade_input.exit_time,
            trade_input.size,
            trade_input.leverage,
            trade_input.margin_mode,
            trade_input.realized_pnl,
            "manual",
            trade_input.fee_open,
            trade_input.fee_close,
            Option::<f64>::None,
            Option::<f64>::None,
            trade_input.funding_fee,
            now,
            now,
            trade_uuid
        ],
    )?;

    let trade_id = tx.last_insert_rowid();

    // Tulis jurnal
    write_journal_tx(&tx, trade_id, journal_input, now)?;
    // Tulis planned risk
    write_planned_risk_tx(&tx, trade_id, risk_input)?;

    tx.commit()?;
    Ok(trade_id)
}

pub fn update_trade(
    conn: &mut Connection,
    id: i64,
    trade_input: &TradeInput,
    journal_input: Option<&JournalInput>,
    risk_input: Option<&PlannedRiskInput>,
) -> Result<bool> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;

    let tx = conn.transaction()?;

    let rows_affected = tx.execute(
        "UPDATE trades SET
         exchange = ?, external_id = ?, symbol = ?, direction = ?,
         entry_price = ?, exit_price = ?, entry_time = ?, exit_time = ?,
         size = ?, leverage = ?, margin_mode = ?, realized_pnl = ?,
         fee_open = ?, fee_close = ?, funding_fee = ?, updated_at = ?
         WHERE id = ?",
        params![
            trade_input.exchange,
            normalize_text(trade_input.external_id.clone()),
            trade_input.symbol.trim(),
            trade_input.direction,
            trade_input.entry_price,
            trade_input.exit_price,
            trade_input.entry_time,
            trade_input.exit_time,
            trade_input.size,
            trade_input.leverage,
            trade_input.margin_mode,
            trade_input.realized_pnl,
            trade_input.fee_open,
            trade_input.fee_close,
            trade_input.funding_fee,
            now,
            id
        ],
    )?;

    if rows_affected == 0 {
        return Ok(false);
    }

    write_journal_tx(&tx, id, journal_input, now)?;
    write_planned_risk_tx(&tx, id, risk_input)?;

    tx.commit()?;
    Ok(true)
}

pub fn delete_trade(conn: &Connection, id: i64) -> Result<bool> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let rows_affected = conn.execute(
        "UPDATE trades SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        params![now, now, id],
    )?;
    Ok(rows_affected > 0)
}

fn write_journal_tx(
    tx: &rusqlite::Transaction,
    trade_id: i64,
    journal: Option<&JournalInput>,
    now: i64,
) -> Result<()> {
    let default_input = JournalInput::default();
    let j = journal.unwrap_or(&default_input);

    tx.execute(
        "INSERT INTO trade_journal
         (trade_id, setup_tag, pre_trade_thesis, post_trade_review, emotion_tag,
          execution_grade, screenshot_path, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(trade_id) DO UPDATE SET
           setup_tag         = excluded.setup_tag,
           pre_trade_thesis  = excluded.pre_trade_thesis,
           post_trade_review = excluded.post_trade_review,
           emotion_tag       = excluded.emotion_tag,
           execution_grade   = excluded.execution_grade,
           screenshot_path   = excluded.screenshot_path,
           updated_at        = excluded.updated_at",
        params![
            trade_id,
            normalize_text(j.setup_tag.clone()),
            normalize_text(j.pre_trade_thesis.clone()),
            normalize_text(j.post_trade_review.clone()),
            normalize_text(j.emotion_tag.clone()),
            j.execution_grade.clone(),
            normalize_text(j.screenshot_path.clone()),
            now
        ],
    )?;

    // Checklist
    if let Some(ref checklist) = j.checklist {
        replace_checklist_tx(tx, trade_id, checklist)?;
    } else if journal.is_none() {
        // Jika pembuatan baru tanpa jurnal/checklist, isi dengan template aktif dari settings
        let template = resolve_checklist_template(tx);
        let default_items: Vec<ChecklistInputItem> = template
            .into_iter()
            .map(|label| ChecklistInputItem {
                label,
                checked: false,
            })
            .collect();
        replace_checklist_tx(tx, trade_id, &default_items)?;
    }

    // Tags
    if let Some(ref tag_names) = j.tags {
        replace_tags_tx(tx, trade_id, tag_names, now)?;
    }

    Ok(())
}

fn replace_checklist_tx(
    tx: &rusqlite::Transaction,
    trade_id: i64,
    checklist: &[ChecklistInputItem],
) -> Result<()> {
    tx.execute(
        "DELETE FROM journal_checklist WHERE trade_id = ?",
        params![trade_id],
    )?;
    let mut insert_stmt = tx.prepare(
        "INSERT INTO journal_checklist (trade_id, label, checked, sort_order) VALUES (?, ?, ?, ?)",
    )?;
    for (idx, item) in checklist.iter().enumerate() {
        insert_stmt.execute(params![
            trade_id,
            item.label,
            if item.checked { 1 } else { 0 },
            idx as i64
        ])?;
    }
    Ok(())
}

fn replace_tags_tx(
    tx: &rusqlite::Transaction,
    trade_id: i64,
    tag_names: &[String],
    now: i64,
) -> Result<()> {
    tx.execute(
        "DELETE FROM trade_journal_tags WHERE trade_id = ?",
        params![trade_id],
    )?;
    let mut unique_tags = HashSet::new();
    for raw in tag_names {
        let n = normalize_tag_name(raw);
        if !n.is_empty() {
            unique_tags.insert(n);
        }
    }

    for name in unique_tags {
        // Dapatkan atau buat tag
        let tag_id: i64 = match tx.query_row(
            "SELECT id FROM journal_tags WHERE name = ? COLLATE NOCASE",
            params![&name],
            |r| r.get(0),
        ) {
            Ok(id) => id,
            Err(_) => {
                tx.execute(
                    "INSERT INTO journal_tags (name, created_at) VALUES (?, ?)",
                    params![&name, now],
                )?;
                tx.last_insert_rowid()
            }
        };

        tx.execute(
            "INSERT OR IGNORE INTO trade_journal_tags (trade_id, tag_id) VALUES (?, ?)",
            params![trade_id, tag_id],
        )?;
    }
    Ok(())
}

/// Patch parsial planned risk: `None` berarti pertahankan nilai lama,
/// `Some(None)` menghapus menjadi `NULL`, `Some(Some(v))` memperbarui nilai.
#[derive(Debug, Clone, Default)]
pub struct PlannedRiskPatch {
    pub planned_stop: Option<Option<f64>>,
    pub planned_target: Option<Option<f64>>,
    pub risk_amount: Option<Option<f64>>,
    pub planned_rr: Option<Option<f64>>,
}

/// Patch parsial jurnal trade yang aman untuk MCP Bridge.
/// Tidak pernah menerima `screenshot_path` maupun menyentuh kolom eksekusi tabel `trades`.
#[derive(Debug, Clone, Default)]
pub struct TradeJournalPatch {
    pub setup_tag: Option<Option<String>>,
    pub pre_trade_thesis: Option<Option<String>>,
    pub post_trade_review: Option<Option<String>>,
    pub emotion_tag: Option<Option<String>>,
    pub execution_grade: Option<Option<String>>,
    pub tags: Option<Vec<String>>,
    pub checklist: Option<Vec<ChecklistInputItem>>,
    pub planned_risk: Option<PlannedRiskPatch>,
}

/// Memperbarui hanya data jurnal (`trade_journal`, `journal_checklist`, `trade_journal_tags`)
/// dan `planned_risk` untuk trade aktif, tanpa mengubah kolom eksekusi `trades` atau `screenshot_path`.
pub fn update_trade_journal_only(
    conn: &mut Connection,
    trade_id: i64,
    patch: &TradeJournalPatch,
) -> Result<bool> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;

    let tx = conn.transaction()?;

    let exists: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM trades WHERE id = ?1 AND deleted_at IS NULL)",
            params![trade_id],
            |r| r.get::<_, i64>(0),
        )
        .map(|v| v == 1)?;
    if !exists {
        return Ok(false);
    }

    let existing_journal = tx
        .query_row(
            "SELECT setup_tag, pre_trade_thesis, post_trade_review,
                    emotion_tag, execution_grade, screenshot_path
             FROM trade_journal WHERE trade_id = ?1",
            params![trade_id],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                ))
            },
        )
        .optional()?;

    let (cur_setup, cur_thesis, cur_review, cur_emotion, cur_grade, cur_screenshot) =
        existing_journal.unwrap_or((None, None, None, None, None, None));

    let next_setup = match &patch.setup_tag {
        Some(v) => normalize_text(v.clone()),
        None => cur_setup,
    };
    let next_thesis = match &patch.pre_trade_thesis {
        Some(v) => normalize_text(v.clone()),
        None => cur_thesis,
    };
    let next_review = match &patch.post_trade_review {
        Some(v) => normalize_text(v.clone()),
        None => cur_review,
    };
    let next_emotion = match &patch.emotion_tag {
        Some(v) => normalize_text(v.clone()),
        None => cur_emotion,
    };
    let next_grade = match &patch.execution_grade {
        Some(v) => normalize_text(v.clone()),
        None => cur_grade,
    };

    tx.execute(
        "INSERT INTO trade_journal
         (trade_id, setup_tag, pre_trade_thesis, post_trade_review, emotion_tag,
          execution_grade, screenshot_path, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(trade_id) DO UPDATE SET
           setup_tag         = excluded.setup_tag,
           pre_trade_thesis  = excluded.pre_trade_thesis,
           post_trade_review = excluded.post_trade_review,
           emotion_tag       = excluded.emotion_tag,
           execution_grade   = excluded.execution_grade,
           screenshot_path   = trade_journal.screenshot_path,
           updated_at        = excluded.updated_at",
        params![
            trade_id,
            next_setup,
            next_thesis,
            next_review,
            next_emotion,
            next_grade,
            cur_screenshot,
            now
        ],
    )?;

    if let Some(ref checklist) = patch.checklist {
        replace_checklist_tx(&tx, trade_id, checklist)?;
    }

    if let Some(ref tag_names) = patch.tags {
        replace_tags_tx(&tx, trade_id, tag_names, now)?;
    }

    if let Some(ref risk_patch) = patch.planned_risk {
        let existing_risk = tx
            .query_row(
                "SELECT planned_stop, planned_target, risk_amount, planned_rr
                 FROM planned_risk WHERE trade_id = ?1",
                params![trade_id],
                |r| {
                    Ok((
                        r.get::<_, Option<f64>>(0)?,
                        r.get::<_, Option<f64>>(1)?,
                        r.get::<_, Option<f64>>(2)?,
                        r.get::<_, Option<f64>>(3)?,
                    ))
                },
            )
            .optional()?;
        let (cur_stop, cur_target, cur_risk, cur_rr) =
            existing_risk.unwrap_or((None, None, None, None));

        let next_risk = PlannedRiskInput {
            planned_stop: risk_patch.planned_stop.unwrap_or(cur_stop),
            planned_target: risk_patch.planned_target.unwrap_or(cur_target),
            risk_amount: risk_patch.risk_amount.unwrap_or(cur_risk),
            planned_rr: risk_patch.planned_rr.unwrap_or(cur_rr),
        };
        write_planned_risk_tx(&tx, trade_id, Some(&next_risk))?;
    }

    tx.execute(
        "UPDATE trades SET updated_at = ?1 WHERE id = ?2",
        params![now, trade_id],
    )?;

    tx.commit()?;
    Ok(true)
}

fn write_planned_risk_tx(
    tx: &rusqlite::Transaction,
    trade_id: i64,
    risk: Option<&PlannedRiskInput>,
) -> Result<()> {
    if let Some(r) = risk {
        tx.execute(
            "INSERT INTO planned_risk (trade_id, planned_stop, planned_target, risk_amount, planned_rr)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(trade_id) DO UPDATE SET
               planned_stop   = excluded.planned_stop,
               planned_target = excluded.planned_target,
               risk_amount    = excluded.risk_amount,
               planned_rr     = excluded.planned_rr",
            params![trade_id, r.planned_stop, r.planned_target, r.risk_amount, r.planned_rr],
        )?;
    }
    Ok(())
}

/// Menghitung jumlah trade aktif lain yang masih mereferensikan `screenshot_path` yang sama.
pub fn count_screenshot_references(
    conn: &Connection,
    screenshot_path: &str,
    exclude_trade_id: i64,
) -> Result<i64> {
    let trimmed = screenshot_path.trim();
    if trimmed.is_empty() {
        return Ok(0);
    }
    conn.query_row(
        "SELECT COUNT(*) FROM trade_journal j
         JOIN trades t ON t.id = j.trade_id
         WHERE t.deleted_at IS NULL
           AND j.trade_id != ?1
           AND j.screenshot_path = ?2",
        params![exclude_trade_id, trimmed],
        |r| r.get(0),
    )
}

/// Menyalin seluruh isi jurnal (setup, thesis, review, emosi, grade, screenshot, tags, checklist)
/// beserta Planned Risk dari satu trade sumber ke satu atau beberapa trade tujuan secara atomik.
pub fn copy_trade_journal(
    conn: &mut Connection,
    source_trade_id: i64,
    target_trade_ids: &[i64],
) -> Result<usize> {
    let Some(source) = get_trade(conn, source_trade_id)? else {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    };

    let mut unique_targets: Vec<i64> = Vec::new();
    let mut seen: HashSet<i64> = HashSet::new();
    for &tid in target_trade_ids {
        if tid != source_trade_id && seen.insert(tid) {
            unique_targets.push(tid);
        }
    }
    if unique_targets.is_empty() {
        return Ok(0);
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;

    let journal_input = JournalInput {
        setup_tag: source.journal.as_ref().and_then(|j| j.setup_tag.clone()),
        pre_trade_thesis: source.journal.as_ref().and_then(|j| j.pre_trade_thesis.clone()),
        post_trade_review: source.journal.as_ref().and_then(|j| j.post_trade_review.clone()),
        emotion_tag: source.journal.as_ref().and_then(|j| j.emotion_tag.clone()),
        execution_grade: source.journal.as_ref().and_then(|j| j.execution_grade.clone()),
        screenshot_path: source.journal.as_ref().and_then(|j| j.screenshot_path.clone()),
        tags: Some(source.tags.iter().map(|t| t.name.clone()).collect()),
        checklist: Some(
            source
                .checklist
                .iter()
                .map(|c| crate::models::ChecklistInputItem {
                    label: c.label.clone(),
                    checked: c.checked,
                })
                .collect(),
        ),
    };

    let planned_risk_input = source.planned_risk.as_ref().map(|r| PlannedRiskInput {
        planned_stop: r.planned_stop,
        planned_target: r.planned_target,
        risk_amount: r.risk_amount,
        planned_rr: r.planned_rr,
    });

    let tx = conn.transaction()?;
    let mut copied_count = 0usize;

    for target_id in unique_targets {
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM trades WHERE id = ?1 AND deleted_at IS NULL)",
                params![target_id],
                |r| r.get::<_, i64>(0),
            )
            .map(|v| v == 1)?;
        if !exists {
            continue;
        }

        write_journal_tx(&tx, target_id, Some(&journal_input), now)?;
        if let Some(ref risk) = planned_risk_input {
            write_planned_risk_tx(&tx, target_id, Some(risk))?;
        } else {
            tx.execute(
                "DELETE FROM planned_risk WHERE trade_id = ?1",
                params![target_id],
            )?;
        }
        tx.execute(
            "UPDATE trades SET updated_at = ?1 WHERE id = ?2",
            params![now, target_id],
        )?;
        copied_count += 1;
    }

    tx.commit()?;
    Ok(copied_count)
}

pub fn get_trade_meta(conn: &Connection) -> Result<TradeMeta> {
    // 1. Symbols
    let mut stmt = conn.prepare(
        "SELECT DISTINCT symbol FROM trades WHERE deleted_at IS NULL ORDER BY symbol ASC",
    )?;
    let symbols = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .collect();

    // 2. Setup Tags
    let mut stmt = conn.prepare(
        "SELECT DISTINCT j.setup_tag FROM trade_journal j
         JOIN trades t ON t.id = j.trade_id
         WHERE t.deleted_at IS NULL AND j.setup_tag IS NOT NULL AND TRIM(j.setup_tag) <> ''
         ORDER BY j.setup_tag COLLATE NOCASE",
    )?;
    let setup_tags = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .collect();

    // 3. Emotion Tags
    let mut stmt = conn.prepare(
        "SELECT DISTINCT j.emotion_tag FROM trade_journal j
         JOIN trades t ON t.id = j.trade_id
         WHERE t.deleted_at IS NULL AND j.emotion_tag IS NOT NULL AND TRIM(j.emotion_tag) <> ''
         ORDER BY j.emotion_tag COLLATE NOCASE",
    )?;
    let emotion_tags = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .collect();

    // 4. Custom Tags
    let mut stmt = conn.prepare(
        "SELECT DISTINCT jt2.name FROM journal_tags jt2
         JOIN trade_journal_tags jt ON jt.tag_id = jt2.id
         JOIN trades t ON t.id = jt.trade_id
         WHERE t.deleted_at IS NULL
         ORDER BY jt2.name COLLATE NOCASE",
    )?;
    let tags = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .collect();

    // 5. Total Trades
    let total_trades: i64 = conn.query_row(
        "SELECT COUNT(*) FROM trades WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;

    let checklist_template = resolve_checklist_template(conn);

    Ok(TradeMeta {
        symbols,
        setup_tags,
        emotion_tags,
        tags,
        checklist_template,
        total_trades,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;
    use crate::models::ChecklistInputItem;

    fn sample_trade_input(symbol: &str, entry_price: f64) -> TradeInput {
        TradeInput {
            exchange: "binance".to_string(),
            external_id: None,
            symbol: symbol.to_string(),
            direction: "long".to_string(),
            margin_mode: Some("isolated".to_string()),
            leverage: 10.0,
            entry_price,
            exit_price: entry_price + 100.0,
            size: 0.1,
            entry_time: 1_700_000_000_000,
            exit_time: 1_700_003_600_000,
            realized_pnl: 10.0,
            fee_open: 0.25,
            fee_close: 0.25,
            funding_fee: 0.0,
        }
    }

    #[test]
    fn test_copy_trade_journal_copies_journal_and_planned_risk_and_protects_screenshot() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();

        let source_journal = JournalInput {
            setup_tag: Some("SMC OB Retest".to_string()),
            pre_trade_thesis: Some("Entry aggressive di 15m OB".to_string()),
            post_trade_review: Some("TP kena rapi".to_string()),
            emotion_tag: Some("Tenang".to_string()),
            execution_grade: Some("A".to_string()),
            screenshot_path: Some("shared-chart.png".to_string()),
            tags: Some(vec!["SMC".to_string(), "London".to_string()]),
            checklist: Some(vec![
                ChecklistInputItem {
                    label: "HTF searah".to_string(),
                    checked: true,
                },
                ChecklistInputItem {
                    label: "RR minimal 1:2".to_string(),
                    checked: true,
                },
            ]),
        };
        let source_risk = PlannedRiskInput {
            planned_stop: Some(59000.0),
            planned_target: Some(63000.0),
            risk_amount: Some(50.0),
            planned_rr: Some(3.0),
        };

        let src_id = create_trade(
            &mut conn,
            &sample_trade_input("BTCUSDT", 60000.0),
            Some(&source_journal),
            Some(&source_risk),
        )
        .unwrap();
        let target_id = create_trade(
            &mut conn,
            &sample_trade_input("BTCUSDT", 60250.0),
            None,
            None,
        )
        .unwrap();
        let existing_target_id = create_trade(
            &mut conn,
            &sample_trade_input("BTCUSDT", 60500.0),
            Some(&JournalInput {
                setup_tag: Some("Old Setup".to_string()),
                pre_trade_thesis: Some("Catatan lama".to_string()),
                post_trade_review: None,
                emotion_tag: Some("FOMO".to_string()),
                execution_grade: Some("C".to_string()),
                screenshot_path: None,
                tags: Some(vec!["OldTag".to_string()]),
                checklist: Some(vec![ChecklistInputItem {
                    label: "Old item".to_string(),
                    checked: false,
                }]),
            }),
            Some(&PlannedRiskInput {
                planned_stop: Some(58000.0),
                planned_target: Some(61000.0),
                risk_amount: Some(25.0),
                planned_rr: Some(1.0),
            }),
        )
        .unwrap();

        let copied = copy_trade_journal(
            &mut conn,
            src_id,
            &[src_id, target_id, existing_target_id],
        )
        .unwrap();
        assert_eq!(copied, 2);

        for tid in [target_id, existing_target_id] {
            let target = get_trade(&conn, tid).unwrap().unwrap();
            let tj = target.journal.unwrap();
            assert_eq!(tj.setup_tag.as_deref(), Some("SMC OB Retest"));
            assert_eq!(tj.pre_trade_thesis.as_deref(), Some("Entry aggressive di 15m OB"));
            assert_eq!(tj.post_trade_review.as_deref(), Some("TP kena rapi"));
            assert_eq!(tj.emotion_tag.as_deref(), Some("Tenang"));
            assert_eq!(tj.execution_grade.as_deref(), Some("A"));
            assert_eq!(tj.screenshot_path.as_deref(), Some("shared-chart.png"));
            assert_eq!(target.checklist.len(), 2);
            assert!(target.checklist[0].checked);
            assert_eq!(target.tags.len(), 2);

            let tr = target.planned_risk.unwrap();
            assert_eq!(tr.planned_stop, Some(59000.0));
            assert_eq!(tr.planned_target, Some(63000.0));
            assert_eq!(tr.risk_amount, Some(50.0));
            assert_eq!(tr.planned_rr, Some(3.0));
        }

        // Pastikan ref-count screenshot terdeteksi sebelum penghapusan
        assert_eq!(
            count_screenshot_references(&conn, "shared-chart.png", src_id).unwrap(),
            2
        );
        delete_trade(&conn, target_id).unwrap();
        assert_eq!(
            count_screenshot_references(&conn, "shared-chart.png", src_id).unwrap(),
            1
        );
        delete_trade(&conn, existing_target_id).unwrap();
        assert_eq!(
            count_screenshot_references(&conn, "shared-chart.png", src_id).unwrap(),
            0
        );
    }

    #[test]
    fn test_update_trade_journal_only_preserves_execution_and_screenshot() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();

        let mut input = sample_trade_input("BTCUSDT", 62000.0);
        input.external_id = Some("ext-preserve-1".to_string());
        input.fee_open = 1.25;
        input.fee_close = 1.75;
        input.funding_fee = -0.35;
        input.realized_pnl = 150.0;
        input.size = 0.25;

        let initial_journal = JournalInput {
            setup_tag: Some("Breakout".to_string()),
            pre_trade_thesis: Some("Tesis awal".to_string()),
            post_trade_review: Some("Review awal".to_string()),
            emotion_tag: Some("Tenang".to_string()),
            execution_grade: Some("B".to_string()),
            screenshot_path: Some("screenshots/btc-original.png".to_string()),
            tags: Some(vec!["Awal".to_string()]),
            checklist: Some(vec![ChecklistInputItem {
                label: "Stop loss terpasang".to_string(),
                checked: true,
            }]),
        };
        let initial_risk = PlannedRiskInput {
            planned_stop: Some(61000.0),
            planned_target: Some(64000.0),
            risk_amount: Some(50.0),
            planned_rr: Some(2.0),
        };

        let trade_id = create_trade(
            &mut conn,
            &input,
            Some(&initial_journal),
            Some(&initial_risk),
        )
        .unwrap();

        // Set kolom maker fee dan pnl_source langsung untuk mensimulasikan hasil Exchange Sync
        conn.execute(
            "UPDATE trades SET fee_open_maker = 0.11, fee_close_maker = 0.22, pnl_source = 'exchange_reported' WHERE id = ?1",
            params![trade_id],
        )
        .unwrap();

        let before = get_trade(&conn, trade_id).unwrap().unwrap();

        let patch = TradeJournalPatch {
            post_trade_review: Some(Some("Review diperbarui MCP".to_string())),
            execution_grade: Some(Some("A".to_string())),
            planned_risk: Some(PlannedRiskPatch {
                planned_target: Some(Some(65000.0)),
                ..Default::default()
            }),
            ..Default::default()
        };

        let updated = update_trade_journal_only(&mut conn, trade_id, &patch).unwrap();
        assert!(updated);

        let after = get_trade(&conn, trade_id).unwrap().unwrap();
        assert_eq!(after.trade.entry_price, before.trade.entry_price);
        assert_eq!(after.trade.exit_price, before.trade.exit_price);
        assert_eq!(after.trade.size, before.trade.size);
        assert_eq!(after.trade.realized_pnl, before.trade.realized_pnl);
        assert_eq!(after.trade.fee_open, before.trade.fee_open);
        assert_eq!(after.trade.fee_close, before.trade.fee_close);
        assert_eq!(after.trade.fee_open_maker, Some(0.11));
        assert_eq!(after.trade.fee_close_maker, Some(0.22));
        assert_eq!(after.trade.funding_fee, before.trade.funding_fee);
        assert_eq!(after.trade.external_id, before.trade.external_id);
        assert_eq!(after.trade.pnl_source, "exchange_reported");
        assert_eq!(after.trade.created_at, before.trade.created_at);

        let aj = after.journal.unwrap();
        assert_eq!(aj.setup_tag.as_deref(), Some("Breakout"));
        assert_eq!(aj.pre_trade_thesis.as_deref(), Some("Tesis awal"));
        assert_eq!(
            aj.post_trade_review.as_deref(),
            Some("Review diperbarui MCP")
        );
        assert_eq!(aj.emotion_tag.as_deref(), Some("Tenang"));
        assert_eq!(aj.execution_grade.as_deref(), Some("A"));
        assert_eq!(
            aj.screenshot_path.as_deref(),
            Some("screenshots/btc-original.png")
        );
        assert_eq!(after.tags.len(), 1);
        assert_eq!(after.tags[0].name, "Awal");
        assert_eq!(after.checklist.len(), 1);
        assert_eq!(after.checklist[0].label, "Stop loss terpasang");

        let ar = after.planned_risk.unwrap();
        assert_eq!(ar.planned_stop, Some(61000.0));
        assert_eq!(ar.planned_target, Some(65000.0));
        assert_eq!(ar.risk_amount, Some(50.0));
        assert_eq!(ar.planned_rr, Some(2.0));
    }

    #[test]
    fn test_checklist_template_reads_settings_and_respects_empty_array() {
        use crate::db::repositories::settings::set_settings;
        use serde_json::json;

        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();

        // 1. Belum diset -> mengembalikan default
        let default_meta = get_trade_meta(&conn).unwrap();
        assert_eq!(
            default_meta.checklist_template,
            DEFAULT_CHECKLIST_TEMPLATE
                .iter()
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
        );

        // 2. Diset kustom -> mengembalikan template kustom
        set_settings(
            &conn,
            &json!({
                "checklistTemplate": ["  Cek HTF bias  ", "", "RR minimal 1:2"]
            }),
        )
        .unwrap();
        let custom_meta = get_trade_meta(&conn).unwrap();
        assert_eq!(
            custom_meta.checklist_template,
            vec!["Cek HTF bias".to_string(), "RR minimal 1:2".to_string()]
        );

        // 3. create_trade tanpa journal/checklist menggunakan template kustom dari settings
        let tid = create_trade(
            &mut conn,
            &sample_trade_input("ETHUSDT", 3000.0),
            None,
            None,
        )
        .unwrap();
        let detail = get_trade(&conn, tid).unwrap().unwrap();
        let labels: Vec<String> = detail.checklist.into_iter().map(|c| c.label).collect();
        assert_eq!(
            labels,
            vec!["Cek HTF bias".to_string(), "RR minimal 1:2".to_string()]
        );

        // 4. Diset array kosong -> tetap dihormati sebagai []
        set_settings(
            &conn,
            &json!({
                "checklistTemplate": []
            }),
        )
        .unwrap();
        let empty_meta = get_trade_meta(&conn).unwrap();
        assert!(empty_meta.checklist_template.is_empty());

        let tid_empty = create_trade(
            &mut conn,
            &sample_trade_input("SOLUSDT", 150.0),
            None,
            None,
        )
        .unwrap();
        let detail_empty = get_trade(&conn, tid_empty).unwrap().unwrap();
        assert!(detail_empty.checklist.is_empty());
    }
}
