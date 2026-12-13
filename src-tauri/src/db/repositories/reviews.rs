use crate::db::migrations::random_uuid;
use crate::models::{CreateReviewDocumentPayload, ReviewDocument, UpdateReviewDocumentPayload};
use rusqlite::{params, Connection, OptionalExtension, Result};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn validate_period_type(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().to_lowercase();
    match trimmed.as_str() {
        "weekly" | "monthly" | "free" => Ok(trimmed),
        _ => Err(format!("Tipe periode dokumen tidak valid: {}", raw)),
    }
}

fn parse_tags_json(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for raw in tags {
        let trimmed = raw.trim().trim_start_matches('#').trim().to_string();
        if !trimmed.is_empty() && !out.iter().any(|t: &String| t.eq_ignore_ascii_case(&trimmed)) {
            out.push(trimmed);
        }
    }
    out
}

fn map_row(row: &rusqlite::Row<'_>) -> Result<ReviewDocument> {
    let tags_raw: String = row.get(7)?;
    Ok(ReviewDocument {
        id: row.get(0)?,
        uuid: row.get(1)?,
        period_type: row.get(2)?,
        period_start: row.get(3)?,
        period_end: row.get(4)?,
        title: row.get(5)?,
        content_md: row.get(6)?,
        tags: parse_tags_json(&tags_raw),
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

pub fn list_review_documents(
    conn: &Connection,
    period_type: Option<&str>,
) -> Result<Vec<ReviewDocument>, String> {
    let mut sql = "SELECT id, uuid, period_type, period_start, period_end, title, content_md, tags_json, created_at, updated_at
                   FROM review_documents
                   WHERE deleted_at IS NULL"
        .to_string();

    let mut params_vec: Vec<String> = Vec::new();
    if let Some(pt) = period_type.map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
        let valid = validate_period_type(pt)?;
        sql.push_str(" AND period_type = ?1");
        params_vec.push(valid);
    }
    sql.push_str(" ORDER BY updated_at DESC, id DESC");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Gagal query daftar dokumen evaluasi: {}", e))?;

    let rows = if let Some(pt) = params_vec.first() {
        stmt.query_map(params![pt], map_row)
    } else {
        stmt.query_map([], map_row)
    }
    .map_err(|e| format!("Gagal membaca daftar dokumen evaluasi: {}", e))?;

    let mut docs = Vec::new();
    for r in rows {
        docs.push(r.map_err(|e| format!("Gagal memetakan dokumen evaluasi: {}", e))?);
    }
    Ok(docs)
}

pub fn get_review_document(conn: &Connection, id: i64) -> Result<Option<ReviewDocument>, String> {
    conn.query_row(
        "SELECT id, uuid, period_type, period_start, period_end, title, content_md, tags_json, created_at, updated_at
         FROM review_documents
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id],
        map_row,
    )
    .optional()
    .map_err(|e| format!("Gagal membaca dokumen evaluasi #{}: {}", id, e))
}

pub fn create_review_document(
    conn: &Connection,
    payload: &CreateReviewDocumentPayload,
) -> Result<ReviewDocument, String> {
    let period_type = validate_period_type(&payload.period_type)?;
    let title = if payload.title.trim().is_empty() {
        "Evaluasi Tanpa Judul".to_string()
    } else {
        payload.title.trim().to_string()
    };
    let tags = normalize_tags(payload.tags.as_deref().unwrap_or(&[]));
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let now = now_ms();
    let doc_uuid = random_uuid();

    conn.execute(
        "INSERT INTO review_documents (
            uuid, period_type, period_start, period_end, title, content_md, tags_json, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            doc_uuid,
            period_type,
            payload.period_start,
            payload.period_end,
            title,
            payload.content_md,
            tags_json,
            now,
            now
        ],
    )
    .map_err(|e| format!("Gagal membuat dokumen evaluasi: {}", e))?;

    let id = conn.last_insert_rowid();
    get_review_document(conn, id)?
        .ok_or_else(|| "Dokumen evaluasi gagal dimuat setelah dibuat.".to_string())
}

pub fn update_review_document(
    conn: &Connection,
    id: i64,
    payload: &UpdateReviewDocumentPayload,
) -> Result<ReviewDocument, String> {
    let existing = get_review_document(conn, id)?
        .ok_or_else(|| format!("Dokumen evaluasi #{} tidak ditemukan.", id))?;

    let period_type = match payload.period_type.as_deref() {
        Some(raw) => validate_period_type(raw)?,
        None => existing.period_type,
    };
    let period_start = match payload.period_start {
        Some(v) => v,
        None => existing.period_start,
    };
    let period_end = match payload.period_end {
        Some(v) => v,
        None => existing.period_end,
    };
    let title = match payload.title.as_deref() {
        Some(t) => {
            if t.trim().is_empty() {
                "Evaluasi Tanpa Judul".to_string()
            } else {
                t.trim().to_string()
            }
        }
        None => existing.title,
    };
    let content_md = payload
        .content_md
        .clone()
        .unwrap_or(existing.content_md);
    let tags = match payload.tags.as_ref() {
        Some(t) => normalize_tags(t),
        None => existing.tags,
    };
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let now = now_ms();

    conn.execute(
        "UPDATE review_documents SET
            period_type = ?1,
            period_start = ?2,
            period_end = ?3,
            title = ?4,
            content_md = ?5,
            tags_json = ?6,
            updated_at = ?7
         WHERE id = ?8 AND deleted_at IS NULL",
        params![
            period_type,
            period_start,
            period_end,
            title,
            content_md,
            tags_json,
            now,
            id
        ],
    )
    .map_err(|e| format!("Gagal memperbarui dokumen evaluasi #{}: {}", id, e))?;

    get_review_document(conn, id)?
        .ok_or_else(|| "Dokumen evaluasi gagal dimuat setelah diperbarui.".to_string())
}

pub fn delete_review_document(conn: &Connection, id: i64) -> Result<bool, String> {
    let now = now_ms();
    let changed = conn
        .execute(
            "UPDATE review_documents SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )
        .map_err(|e| format!("Gagal menghapus dokumen evaluasi #{}: {}", id, e))?;
    Ok(changed > 0)
}
