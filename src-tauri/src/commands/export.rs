use crate::db::DbState;
use crate::export::export_journal_to_file;
use crate::models::{MutationResult, TradeFilter};
use tauri::State;

#[tauri::command]
pub fn export_journal(
    app: tauri::AppHandle,
    db: State<'_, DbState>,
    format: String,
    filter: Option<TradeFilter>,
    hide_usd: Option<bool>,
    file_label: Option<String>,
) -> MutationResult<String> {
    let conn = db.conn.lock().unwrap();
    match export_journal_to_file(
        &app,
        &conn,
        &format,
        filter.as_ref(),
        hide_usd.unwrap_or(false),
        file_label.as_deref(),
    ) {
        Ok(path) => MutationResult::success(path),
        Err(e) => MutationResult::fail(e),
    }
}
