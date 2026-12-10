use crate::db::repositories::trades;
use crate::db::DbState;
use crate::models::{
    CreateTradePayload, MutationResult, TradeDetail, TradeFilter, TradeMeta, UpdateTradePayload,
};
use crate::vault::VaultState;
use tauri::State;

#[tauri::command]
pub fn list_trades(
    state: State<'_, DbState>,
    filter: Option<TradeFilter>,
) -> Result<Vec<TradeDetail>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let f = filter.unwrap_or_default();
    trades::list_trades(&conn, &f).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_trade(state: State<'_, DbState>, id: i64) -> Result<Option<TradeDetail>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    trades::get_trade(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_trade(
    state: State<'_, DbState>,
    vault: State<'_, VaultState>,
    payload: CreateTradePayload,
) -> Result<MutationResult<i64>, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    match trades::create_trade(
        &mut conn,
        &payload.trade,
        payload.journal.as_ref(),
        payload.planned_risk.as_ref(),
    ) {
        Ok(id) => {
            let _ = vault.emit_trade_snapshot_if_connected(&conn, id, true);
            Ok(MutationResult::success(id))
        }
        Err(e) => Ok(MutationResult::fail(format!(
            "Gagal membuat transaksi: {}",
            e
        ))),
    }
}

#[tauri::command]
pub fn update_trade(
    state: State<'_, DbState>,
    vault: State<'_, VaultState>,
    id: i64,
    payload: UpdateTradePayload,
) -> Result<MutationResult<()>, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    let before = trades::get_trade(&conn, id).ok().flatten();

    match trades::update_trade(
        &mut conn,
        id,
        &payload.trade,
        payload.journal.as_ref(),
        payload.planned_risk.as_ref(),
    ) {
        Ok(true) => {
            let after = trades::get_trade(&conn, id).ok().flatten();
            let _ = vault.emit_trade_update_diff_if_connected(
                &conn,
                id,
                before.as_ref(),
                after.as_ref(),
            );
            Ok(MutationResult::ok_unit())
        }
        Ok(false) => Ok(MutationResult::fail(format!(
            "Transaksi dengan ID {} tidak ditemukan",
            id
        ))),
        Err(e) => Ok(MutationResult::fail(format!(
            "Gagal memperbarui transaksi: {}",
            e
        ))),
    }
}

#[tauri::command]
pub fn copy_trade_journal(
    state: State<'_, DbState>,
    vault: State<'_, VaultState>,
    source_trade_id: i64,
    target_trade_ids: Vec<i64>,
) -> Result<MutationResult<usize>, String> {
    if target_trade_ids.is_empty() {
        return Ok(MutationResult::fail(
            "Pilih minimal satu transaksi tujuan.".to_string(),
        ));
    }

    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    let mut before_snapshots = std::collections::HashMap::new();
    for &tid in &target_trade_ids {
        if tid != source_trade_id {
            if let Ok(Some(detail)) = trades::get_trade(&conn, tid) {
                before_snapshots.insert(tid, detail);
            }
        }
    }

    match trades::copy_trade_journal(&mut conn, source_trade_id, &target_trade_ids) {
        Ok(copied) => {
            for (&tid, before) in &before_snapshots {
                let after = trades::get_trade(&conn, tid).ok().flatten();
                let _ = vault.emit_trade_update_diff_if_connected(
                    &conn,
                    tid,
                    Some(before),
                    after.as_ref(),
                );
            }
            Ok(MutationResult::success(copied))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(MutationResult::fail(format!(
            "Transaksi sumber dengan ID {} tidak ditemukan",
            source_trade_id
        ))),
        Err(e) => Ok(MutationResult::fail(format!(
            "Gagal menyalin jurnal transaksi: {}",
            e
        ))),
    }
}

#[tauri::command]
pub fn delete_trade(
    state: State<'_, DbState>,
    vault: State<'_, VaultState>,
    id: i64,
) -> Result<MutationResult<()>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;

    if let Ok(Some(detail)) = trades::get_trade(&conn, id) {
        if let Some(journal) = detail.journal {
            if let Some(screenshot_path) = journal.screenshot_path {
                let other_refs = trades::count_screenshot_references(&conn, &screenshot_path, id)
                    .unwrap_or(0);
                if other_refs == 0 {
                    crate::screenshots::delete_screenshot(&state.db_path, &screenshot_path);
                }
            }
        }
    }

    match trades::delete_trade(&conn, id) {
        Ok(true) => {
            let _ = vault.emit_trade_tombstone_if_connected(&conn, id);
            Ok(MutationResult::ok_unit())
        }
        Ok(false) => Ok(MutationResult::fail(format!(
            "Transaksi dengan ID {} tidak ditemukan",
            id
        ))),
        Err(e) => Ok(MutationResult::fail(format!(
            "Gagal menghapus transaksi: {}",
            e
        ))),
    }
}

#[tauri::command]
pub fn get_trade_meta(state: State<'_, DbState>) -> Result<TradeMeta, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    trades::get_trade_meta(&conn).map_err(|e| e.to_string())
}
