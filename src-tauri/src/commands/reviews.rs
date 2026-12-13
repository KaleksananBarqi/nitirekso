use crate::db::repositories::reviews::{
    create_review_document as repo_create, delete_review_document as repo_delete,
    get_review_document as repo_get, list_review_documents as repo_list,
    update_review_document as repo_update,
};
use crate::db::DbState;
use crate::export::document::export_review_document_to_file;
use crate::models::{
    CreateReviewDocumentPayload, MutationResult, ReviewDocument, ReviewDocumentExportOptions,
    UpdateReviewDocumentPayload,
};
use crate::vault::VaultState;
use tauri::State;

#[tauri::command]
pub fn list_review_documents(
    db: State<'_, DbState>,
    period_type: Option<String>,
) -> Result<Vec<ReviewDocument>, String> {
    let conn = db.conn.lock().unwrap();
    repo_list(&conn, period_type.as_deref())
}

#[tauri::command]
pub fn get_review_document(
    db: State<'_, DbState>,
    id: i64,
) -> Result<Option<ReviewDocument>, String> {
    let conn = db.conn.lock().unwrap();
    repo_get(&conn, id)
}

#[tauri::command]
pub fn create_review_document(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    payload: CreateReviewDocumentPayload,
) -> MutationResult<ReviewDocument> {
    let conn = db.conn.lock().unwrap();
    match repo_create(&conn, &payload) {
        Ok(doc) => {
            let _ = vault.emit_review_document_if_connected(&conn, doc.id);
            MutationResult::success(doc)
        }
        Err(e) => MutationResult::fail(e),
    }
}

#[tauri::command]
pub fn update_review_document(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    id: i64,
    payload: UpdateReviewDocumentPayload,
) -> MutationResult<ReviewDocument> {
    let conn = db.conn.lock().unwrap();
    match repo_update(&conn, id, &payload) {
        Ok(doc) => {
            let _ = vault.emit_review_document_if_connected(&conn, doc.id);
            MutationResult::success(doc)
        }
        Err(e) => MutationResult::fail(e),
    }
}

#[tauri::command]
pub fn delete_review_document(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    id: i64,
) -> MutationResult<()> {
    let conn = db.conn.lock().unwrap();
    match repo_delete(&conn, id) {
        Ok(deleted) => {
            if deleted {
                let _ = vault.emit_review_document_if_connected(&conn, id);
            }
            MutationResult::ok_unit()
        }
        Err(e) => MutationResult::fail(e),
    }
}

#[tauri::command]
pub fn export_review_document(
    app: tauri::AppHandle,
    db: State<'_, DbState>,
    id: i64,
    format: String,
    options: Option<ReviewDocumentExportOptions>,
) -> MutationResult<String> {
    let conn = db.conn.lock().unwrap();
    let opts = options.unwrap_or(ReviewDocumentExportOptions {
        include_summary: Some(true),
        hide_usd: Some(false),
        period_label: None,
    });
    match export_review_document_to_file(
        &app,
        &conn,
        &db.db_path,
        id,
        &format,
        opts.include_summary.unwrap_or(true),
        opts.hide_usd.unwrap_or(false),
        opts.period_label.as_deref(),
    ) {
        Ok(path) => MutationResult::success(path),
        Err(e) => MutationResult::fail(e),
    }
}
