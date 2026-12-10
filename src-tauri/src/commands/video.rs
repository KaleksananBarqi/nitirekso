use crate::db::DbState;
use crate::models::MutationResult;
use crate::video::{parse_binary_envelope, remux_mp4_with_faststart_for_app};
use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};

const META_MEDIA_EXPORT_FOLDER: &str = "media_export_folder";
const META_MEDIA_EXPORT_FOLDER_NAME: &str = "media_export_folder_name";
const ERR_EXPORT_FOLDER_UNAVAILABLE: &str = "EXPORT_FOLDER_UNAVAILABLE";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaExportFolderInfo {
    pub path: Option<String>,
    pub display_name: Option<String>,
    pub is_saf: bool,
}

fn read_export_meta(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT value FROM local_device_meta WHERE key = ?1",
        params![key],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .filter(|s| !s.trim().is_empty())
}

fn write_export_meta(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO local_device_meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| format!("Gagal menyimpan pengaturan folder ekspor lokal: {}", e))?;
    Ok(())
}

fn delete_export_meta(conn: &Connection, key: &str) {
    let _ = conn.execute("DELETE FROM local_device_meta WHERE key = ?1", params![key]);
}

/// Menghasilkan path berkas unik di dalam `dir` agar tidak menimpa berkas lama (`nama (1).ext`, dst.).
pub fn resolve_unique_file_path(dir: &std::path::Path, file_name: &str) -> std::path::PathBuf {
    let safe_name = std::path::Path::new(file_name)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("nitirekso-export.png");

    let initial = dir.join(safe_name);
    if !initial.exists() {
        return initial;
    }

    let path = std::path::Path::new(safe_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("nitirekso-export");
    let ext = path.extension().and_then(|e| e.to_str());

    for counter in 1..=9999 {
        let candidate_name = match ext {
            Some(e) if !e.is_empty() => format!("{} ({}).{}", stem, counter, e),
            _ => format!("{} ({})", stem, counter),
        };
        let candidate = dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }

    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let fallback_name = match ext {
        Some(e) if !e.is_empty() => format!("{}-{}.{}", stem, ts, e),
        _ => format!("{}-{}", stem, ts),
    };
    dir.join(fallback_name)
}

/// Membaca konfigurasi folder default ekspor media pada perangkat lokal.
#[tauri::command]
pub fn get_media_export_folder(
    app: tauri::AppHandle,
    db: tauri::State<'_, DbState>,
) -> MediaExportFolderInfo {
    let (path, stored_name) = {
        let conn = db.conn.lock().unwrap();
        (
            read_export_meta(&conn, META_MEDIA_EXPORT_FOLDER),
            read_export_meta(&conn, META_MEDIA_EXPORT_FOLDER_NAME),
        )
    };
    let is_saf = path
        .as_deref()
        .map(crate::vault::storage::is_content_uri)
        .unwrap_or(false);

    #[cfg(target_os = "android")]
    let display_name = if is_saf {
        if let Some(ref uri) = path {
            crate::android_bridge::get_tree_display_name(&app, uri)
                .ok()
                .flatten()
                .or(stored_name)
        } else {
            stored_name
        }
    } else {
        stored_name.or_else(|| path.clone())
    };

    #[cfg(not(target_os = "android"))]
    let display_name = {
        let _ = app;
        stored_name.or_else(|| path.clone())
    };

    MediaExportFolderInfo {
        path,
        display_name,
        is_saf,
    }
}

/// Membuka pemilih folder native (Desktop `rfd` atau Android SAF `ACTION_OPEN_DOCUMENT_TREE`)
/// dan menyimpannya sebagai folder default ekspor media pada perangkat ini.
#[tauri::command]
pub fn select_media_export_folder(
    app: tauri::AppHandle,
    db: tauri::State<'_, DbState>,
) -> MutationResult<Option<MediaExportFolderInfo>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let picked: Option<(String, Option<String>)> = {
        let _ = app;
        rfd::FileDialog::new()
            .set_title("Pilih Folder Default Ekspor Media nitirekso")
            .pick_folder()
            .map(|p| {
                let full = p.to_string_lossy().to_string();
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.to_string())
                    .or_else(|| Some(full.clone()));
                (full, name)
            })
    };

    #[cfg(target_os = "android")]
    let picked: Option<(String, Option<String>)> =
        match crate::android_bridge::pick_directory_tree(&app) {
            Ok(res) => res.uri.map(|u| (u, res.display_name)),
            Err(e) => return MutationResult::fail(e),
        };

    #[cfg(target_os = "ios")]
    let picked: Option<(String, Option<String>)> = {
        let _ = app;
        None
    };

    if let Some((folder_path, folder_name)) = picked {
        let conn = db.conn.lock().unwrap();
        if let Err(e) = write_export_meta(&conn, META_MEDIA_EXPORT_FOLDER, &folder_path) {
            return MutationResult::fail(e);
        }
        if let Some(ref name) = folder_name {
            let _ = write_export_meta(&conn, META_MEDIA_EXPORT_FOLDER_NAME, name);
        } else {
            delete_export_meta(&conn, META_MEDIA_EXPORT_FOLDER_NAME);
        }
        let is_saf = crate::vault::storage::is_content_uri(&folder_path);
        MutationResult::success(Some(MediaExportFolderInfo {
            path: Some(folder_path.clone()),
            display_name: folder_name.or(Some(folder_path)),
            is_saf,
        }))
    } else {
        MutationResult::success(None)
    }
}

/// Menghapus pengaturan folder default ekspor media pada perangkat ini.
#[tauri::command]
pub fn reset_media_export_folder(db: tauri::State<'_, DbState>) -> MutationResult<()> {
    let conn = db.conn.lock().unwrap();
    delete_export_meta(&conn, META_MEDIA_EXPORT_FOLDER);
    delete_export_meta(&conn, META_MEDIA_EXPORT_FOLDER_NAME);
    MutationResult::ok_unit()
}

/// Menguraikan nama berkas target dari header request IPC atau fallback jika tidak tersedia.
pub fn extract_file_name_from_headers(request: &Request<'_>) -> String {
    extract_header_str(request, "x-file-name").unwrap_or_else(|| "export.mp4".to_string())
}

fn extract_header_str(request: &Request<'_>, name: &str) -> Option<String> {
    request
        .headers()
        .get(name)
        .and_then(|h| h.to_str().ok())
        .map(|s| {
            urlencoding::decode(s)
                .map(|cow| cow.into_owned())
                .unwrap_or_else(|_| s.to_string())
        })
        .filter(|s| !s.trim().is_empty())
}

/// Mengekstrak byte mentah dari `InvokeBody::Raw` maupun `InvokeBody::Json(Value::Array)`.
/// Di Tauri v2 (khususnya WebKitGTK Linux & beberapa WebView saat memakai postMessage IPC),
/// `invoke(cmd, uint8Array, { headers })` dapat tiba sebagai `InvokeBody::Json(Array([255, 216, ...]))`
/// alih-alih `InvokeBody::Raw`. Helper ini menangani keduanya secara transparan.
pub fn extract_raw_or_json_array_bytes(body: &InvokeBody) -> Result<Vec<u8>, String> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.to_vec()),
        InvokeBody::Json(serde_json::Value::Array(arr)) => {
            let mut out = Vec::with_capacity(arr.len());
            for (idx, item) in arr.iter().enumerate() {
                let n = item
                    .as_u64()
                    .ok_or_else(|| format!("Byte tidak valid pada indeks {}", idx))?;
                if n > 255 {
                    return Err(format!("Nilai byte di luar rentang 0..255 pada indeks {}", idx));
                }
                out.push(n as u8);
            }
            Ok(out)
        }
        InvokeBody::Json(_) => Err("Payload biner mentah diperlukan.".to_string()),
    }
}

/// Handler IPC Tauri untuk remuxing berkas video MP4 secara native tanpa serialisasi JSON.
/// Menerima payload biner mentah melalui `tauri::ipc::Request` (InvokeBody::Raw atau JSON byte array).
/// Format payload biner terkompresi (envelope):
/// - 4 byte pertama: `u32` big-endian menandakan panjang trek audio (`audio_len`).
/// - `audio_len` byte berikutnya: data trek audio AAC opsional.
/// - Sisa byte hingga akhir: data video MP4 mentah.
///
/// Mengembalikan `Response` biner mentah yang diterima sebagai `ArrayBuffer` di sisi frontend.
#[tauri::command]
pub fn remux_video_mp4(app: tauri::AppHandle, request: Request<'_>) -> Result<Response, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => {
            let (video_data, audio_data) = parse_binary_envelope(bytes.as_slice())?;
            let remuxed = remux_mp4_with_faststart_for_app(Some(&app), video_data, audio_data)?;
            Ok(Response::new(remuxed))
        }
        InvokeBody::Json(serde_json::Value::Array(_)) => {
            let bytes = extract_raw_or_json_array_bytes(request.body())?;
            let (video_data, audio_data) = parse_binary_envelope(&bytes)?;
            let remuxed = remux_mp4_with_faststart_for_app(Some(&app), video_data, audio_data)?;
            Ok(Response::new(remuxed))
        }
        InvokeBody::Json(val) => {
            // Jalur kompatibilitas mundur jika dipanggil via payload JSON objek lama
            let data: Vec<u8> = serde_json::from_value(
                val.get("data").cloned().unwrap_or(serde_json::Value::Null),
            )
            .map_err(|e| format!("Gagal mem-parse parameter 'data': {}", e))?;

            let audio_data: Option<Vec<u8>> = val
                .get("audioData")
                .and_then(|v| serde_json::from_value(v.clone()).ok());

            let remuxed =
                remux_mp4_with_faststart_for_app(Some(&app), &data, audio_data.as_deref())?;
            Ok(Response::new(remuxed))
        }
    }
}

/// Handler IPC Tauri untuk menyimpan berkas video ke disk menggunakan folder default / dialog native (Desktop)
/// atau Android SAF.
#[tauri::command]
pub fn save_video_file(
    app: tauri::AppHandle,
    db: tauri::State<'_, DbState>,
    request: Request<'_>,
) -> MutationResult<Option<String>> {
    let mut default_name = extract_file_name_from_headers(&request);
    let save_as = extract_header_str(&request, "x-save-mode").as_deref() == Some("save_as");

    match request.body() {
        InvokeBody::Raw(bytes) => {
            if bytes.is_empty() {
                return MutationResult::fail("Data berkas video kosong atau tidak valid".to_string());
            }
            save_media_bytes_for_platform(Some(&app), Some(&db), &default_name, "video/mp4", bytes.as_slice(), save_as)
        }
        InvokeBody::Json(serde_json::Value::Array(_)) => {
            let bytes = match extract_raw_or_json_array_bytes(request.body()) {
                Ok(b) => b,
                Err(e) => return MutationResult::fail(e),
            };
            if bytes.is_empty() {
                return MutationResult::fail("Data berkas video kosong atau tidak valid".to_string());
            }
            save_media_bytes_for_platform(Some(&app), Some(&db), &default_name, "video/mp4", &bytes, save_as)
        }
        InvokeBody::Json(val) => {
            // Jalur kompatibilitas mundur untuk pemanggil payload JSON objek lama
            if let Some(name) = val.get("defaultName").and_then(|v| v.as_str()) {
                if !name.trim().is_empty() {
                    default_name = name.to_string();
                }
            }
            let bytes: Vec<u8> = match val.get("data") {
                Some(arr) => match serde_json::from_value::<Vec<u8>>(arr.clone()) {
                    Ok(b) => b,
                    Err(e) => return MutationResult::fail(format!("Gagal mem-parse parameter 'data': {}", e)),
                },
                None => return MutationResult::fail("Data berkas video kosong atau tidak valid".to_string()),
            };
            if bytes.is_empty() {
                return MutationResult::fail("Data berkas video kosong atau tidak valid".to_string());
            }
            save_media_bytes_for_platform(Some(&app), Some(&db), &default_name, "video/mp4", bytes.as_slice(), save_as)
        }
    }
}

/// Handler IPC Tauri untuk menyimpan media ekspor apa pun (PNG, GIF, MP4, WebM) ke folder default / dialog native Desktop
/// atau folder pilihan SAF Android.
#[tauri::command]
pub fn save_media_export(
    app: tauri::AppHandle,
    db: tauri::State<'_, DbState>,
    request: Request<'_>,
) -> MutationResult<Option<String>> {
    let file_name = extract_file_name_from_headers(&request);
    let mime = extract_header_str(&request, "x-mime-type")
        .unwrap_or_else(|| infer_mime_from_filename(&file_name).to_string());
    let save_as = extract_header_str(&request, "x-save-mode").as_deref() == Some("save_as");

    let bytes = match extract_raw_or_json_array_bytes(request.body()) {
        Ok(b) => b,
        Err(e) => return MutationResult::fail(e),
    };
    if bytes.is_empty() {
        return MutationResult::fail("Data berkas media kosong".to_string());
    }
    save_media_bytes_for_platform(Some(&app), Some(&db), &file_name, &mime, &bytes, save_as)
}

/// Handler IPC Tauri untuk membagikan berkas media lewat Android Share Sheet (`Intent.ACTION_SEND`).
#[tauri::command]
pub fn share_media_export(app: tauri::AppHandle, request: Request<'_>) -> MutationResult<()> {
    let file_name = extract_file_name_from_headers(&request);
    let mime = extract_header_str(&request, "x-mime-type")
        .unwrap_or_else(|| infer_mime_from_filename(&file_name).to_string());
    let title = extract_header_str(&request, "x-title")
        .unwrap_or_else(|| "Bagikan dari nitirekso".to_string());

    let bytes = match extract_raw_or_json_array_bytes(request.body()) {
        Ok(b) => b,
        Err(e) => return MutationResult::fail(e),
    };
    if bytes.is_empty() {
        return MutationResult::fail("Data berkas media kosong".to_string());
    }

    #[cfg(target_os = "android")]
    {
        let share_dir = crate::app_paths::get_app_cache_dir().join("shared");
        let _ = std::fs::create_dir_all(&share_dir);
        let safe_name = std::path::Path::new(&file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("share-export.bin");
        let target = share_dir.join(safe_name);
        if let Err(e) = std::fs::write(&target, bytes.as_slice()) {
            return MutationResult::fail(format!("Gagal menyiapkan berkas untuk dibagikan: {}", e));
        }
        match crate::android_bridge::share_file(&app, &target, &mime, &title) {
            Ok(_) => MutationResult::ok_unit(),
            Err(e) => MutationResult::fail(e),
        }
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, mime, title);
        match save_media_bytes_for_platform(None, None, &file_name, "application/octet-stream", bytes.as_slice(), true) {
            r if r.ok => MutationResult::ok_unit(),
            r => MutationResult::fail(r.error.unwrap_or_else(|| "Gagal menyimpan berkas.".to_string())),
        }
    }
}

fn infer_mime_from_filename(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else {
        "application/octet-stream"
    }
}

/// Menuliskan byte video ke path target spesifik.
pub fn write_video_to_path(target_path: &std::path::Path, data: &[u8]) -> MutationResult<Option<String>> {
    match std::fs::write(target_path, data) {
        Ok(_) => {
            let path_str = target_path.to_string_lossy().to_string();
            log::info!("[video] Berkas video berhasil disimpan ke: {}", path_str);
            MutationResult::success(Some(path_str))
        }
        Err(e) => {
            log::error!("[video] Gagal menyimpan video ke {:?}: {}", target_path, e);
            MutationResult::fail(format!("Gagal menulis berkas video: {}", e))
        }
    }
}

/// Menuliskan media ke folder default Desktop dengan penamaan unik anti-timpa.
/// Mengembalikan error berawalan `EXPORT_FOLDER_UNAVAILABLE` bila folder tidak tersedia.
pub fn save_media_to_default_dir(
    dir_path: &std::path::Path,
    file_name: &str,
    data: &[u8],
) -> MutationResult<Option<String>> {
    if !dir_path.exists() || !dir_path.is_dir() {
        return MutationResult::fail(format!(
            "{}: Folder default ekspor tidak ditemukan ({}).",
            ERR_EXPORT_FOLDER_UNAVAILABLE,
            dir_path.to_string_lossy()
        ));
    }
    let unique_target = resolve_unique_file_path(dir_path, file_name);
    match std::fs::write(&unique_target, data) {
        Ok(_) => {
            let path_str = unique_target.to_string_lossy().to_string();
            log::info!("[video] Berkas media berhasil disimpan ke folder default: {}", path_str);
            MutationResult::success(Some(path_str))
        }
        Err(e) => MutationResult::fail(format!(
            "{}: Gagal menulis ke folder default ({}): {}",
            ERR_EXPORT_FOLDER_UNAVAILABLE,
            dir_path.to_string_lossy(),
            e
        )),
    }
}

fn save_media_bytes_for_platform(
    app: Option<&tauri::AppHandle>,
    db: Option<&DbState>,
    destination_or_name: &str,
    mime: &str,
    data: &[u8],
    save_as: bool,
) -> MutationResult<Option<String>> {
    let dest_path = std::path::Path::new(destination_or_name);
    if dest_path.is_absolute() {
        return write_video_to_path(dest_path, data);
    }

    let configured_folder = db.and_then(|state| {
        state
            .conn
            .lock()
            .ok()
            .and_then(|conn| read_export_meta(&conn, META_MEDIA_EXPORT_FOLDER))
    });

    #[cfg(target_os = "android")]
    {
        let _ = save_as;
        let Some(app_handle) = app else {
            return MutationResult::fail("AppHandle tidak tersedia untuk penyimpanan Android.".to_string());
        };

        // Jika folder tujuan SAF belum pernah dipilih, panggil pemilih folder sistem Android (ACTION_OPEN_DOCUMENT_TREE)
        // agar pengguna memilih folder & memberikan izin persisten secara eksplisit.
        let tree_uri = if let Some(uri) = configured_folder {
            uri
        } else {
            match crate::android_bridge::pick_directory_tree(app_handle) {
                Ok(picked) => {
                    let Some(uri) = picked.uri else {
                        return MutationResult::success(None);
                    };
                    if let Some(state) = db {
                        if let Ok(conn) = state.conn.lock() {
                            let _ = write_export_meta(&conn, META_MEDIA_EXPORT_FOLDER, &uri);
                            if let Some(ref name) = picked.display_name {
                                let _ = write_export_meta(&conn, META_MEDIA_EXPORT_FOLDER_NAME, name);
                            }
                        }
                    }
                    uri
                }
                Err(e) => return MutationResult::fail(e),
            }
        };

        let temp_dir = crate::app_paths::get_app_cache_dir().join("media-export");
        let _ = std::fs::create_dir_all(&temp_dir);
        let safe_name = dest_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("nitirekso-export.bin");
        let temp_path = temp_dir.join(format!("{}-{}", rand::random::<u32>(), safe_name));
        if let Err(e) = std::fs::write(&temp_path, data) {
            return MutationResult::fail(format!("Gagal menulis berkas sementara: {}", e));
        }

        let res = crate::android_bridge::save_to_saf_tree(
            app_handle,
            &tree_uri,
            &temp_path,
            safe_name,
            mime,
        );
        let _ = std::fs::remove_file(&temp_path);
        match res {
            Ok(location) => MutationResult::success(Some(location)),
            Err(e) => {
                if e.contains("SAF_PERMISSION_REVOKED") {
                    MutationResult::fail(format!(
                        "{}: Izin akses folder Android tidak tersedia atau telah dicabut. Silakan pilih folder ulang.",
                        ERR_EXPORT_FOLDER_UNAVAILABLE
                    ))
                } else {
                    MutationResult::fail(e)
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = app;
        if !save_as {
            if let Some(ref folder_str) = configured_folder {
                let folder_path = std::path::Path::new(folder_str);
                return save_media_to_default_dir(folder_path, destination_or_name, data);
            }
        }

        let ext = dest_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp4");
        let title = if mime.starts_with("image/") {
            "Simpan Gambar Share Card"
        } else {
            "Simpan Video Hasil Ekspor (MP4)"
        };
        let mut dialog = rfd::FileDialog::new()
            .set_title(title)
            .set_file_name(destination_or_name)
            .add_filter(&format!("Berkas (*.{})", ext), &[ext]);

        if let Some(ref folder_str) = configured_folder {
            let folder_path = std::path::Path::new(folder_str);
            if folder_path.exists() && folder_path.is_dir() {
                dialog = dialog.set_directory(folder_path);
            }
        }

        if let Some(target_path) = dialog.save_file() {
            write_video_to_path(&target_path, data)
        } else {
            log::info!("[video] Dialog pemilihan lokasi ekspor dibatalkan pengguna");
            MutationResult::success(None)
        }
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, db, mime, save_as, configured_folder);
        MutationResult::fail("Ekspor media belum didukung di iOS.".to_string())
    }
}

/// Membuka prompt dialog native pemilih lokasi berkas dan menuliskan byte video secara deterministik.
/// Jika `destination_or_name` berupa absolute path (misalnya pada pengujian otomatis),
/// berkas langsung ditulis ke path tersebut tanpa membuka modal UI dialog.
pub fn save_video_to_disk(destination_or_name: &str, data: &[u8]) -> MutationResult<Option<String>> {
    save_media_bytes_for_platform(None, None, destination_or_name, "video/mp4", data, true)
}

/// Menyalin gambar PNG/JPEG ke Clipboard sistem Android lewat FileProvider URI.
#[tauri::command]
pub fn copy_media_image(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> MutationResult<()> {
    let raw_name = request
        .headers()
        .get("x-file-name")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("nitirekso-card.png");
    let file_name = urlencoding::decode(raw_name)
        .map(|cow| cow.into_owned())
        .unwrap_or_else(|_| raw_name.to_string());
    let mime = request
        .headers()
        .get("x-mime-type")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("image/png")
        .to_string();

    let data = match extract_raw_or_json_array_bytes(request.body()) {
        Ok(b) => b,
        Err(_) => {
            return MutationResult::fail(
                "Payload gambar harus dikirim sebagai binary Uint8Array".to_string(),
            );
        }
    };

    #[cfg(target_os = "android")]
    {
        let temp_dir = crate::app_paths::get_app_cache_dir().join("shared");
        let _ = std::fs::create_dir_all(&temp_dir);
        let safe_name = std::path::Path::new(&file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("nitirekso-card.png");
        let temp_path = temp_dir.join(safe_name);
        if let Err(e) = std::fs::write(&temp_path, &data) {
            return MutationResult::fail(format!("Gagal menulis berkas gambar sementara: {}", e));
        }
        match crate::android_bridge::copy_image_to_clipboard(&app, &temp_path, &mime) {
            Ok(()) => MutationResult::success(()),
            Err(e) => MutationResult::fail(e),
        }
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, file_name, mime, data);
        MutationResult::fail("Gunakan Clipboard Web API pada platform desktop.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_raw_or_json_array_bytes_handles_webkitgtk_json_byte_array() {
        // Regresi bug WebKitGTK Linux: Uint8Array dikirim sebagai InvokeBody::Json(Array([255, 216, ...]))
        let jpeg_array = InvokeBody::Json(serde_json::json!([255, 216, 255, 224]));
        assert_eq!(
            extract_raw_or_json_array_bytes(&jpeg_array).unwrap(),
            vec![0xFF, 0xD8, 0xFF, 0xE0]
        );

        let raw_png = InvokeBody::Raw(vec![0x89, 0x50, 0x4E, 0x47]);
        assert_eq!(
            extract_raw_or_json_array_bytes(&raw_png).unwrap(),
            vec![0x89, 0x50, 0x4E, 0x47]
        );

        let invalid_obj = InvokeBody::Json(serde_json::json!({"not": "bytes"}));
        assert!(extract_raw_or_json_array_bytes(&invalid_obj).is_err());
    }

    #[test]
    fn test_file_name_url_decode() {
        let raw_name = "nitirekso%20pnl%202026-10-28.mp4";
        let decoded = urlencoding::decode(raw_name)
            .map(|cow| cow.into_owned())
            .unwrap_or_else(|_| raw_name.to_string());
        assert_eq!(decoded, "nitirekso pnl 2026-10-28.mp4");
    }

    #[test]
    fn test_save_video_to_disk_writes_to_temp_file_and_handles_error() {
        let temp_dir = std::env::temp_dir().join("nitirekso-video-save-test");
        let _ = std::fs::create_dir_all(&temp_dir);

        let target_file = temp_dir.join("saved-test-video.mp4");
        let test_bytes = b"mp4-video-authentic-test-bytes";

        // 1. Uji kasus sukses: simpan byte ke temp file melalui save_video_to_disk
        let res = save_video_to_disk(target_file.to_str().unwrap(), test_bytes);
        assert!(res.ok, "Penyimpanan video ke temp file harus berhasil: {:?}", res.error);
        assert_eq!(res.data, Some(Some(target_file.to_string_lossy().to_string())));

        // Verifikasi konten file di disk
        let saved_content = std::fs::read(&target_file).expect("File hasil simpan harus dapat dibaca");
        assert_eq!(saved_content, test_bytes, "Konten berkas harus persis dengan byte masukan");

        // 2. Uji penanganan error: simpan ke path yang mustahil/tidak dapat ditulis
        let invalid_target = if cfg!(windows) {
            "Z:\\forbidden-nonexistent-drive-path\\video.mp4"
        } else {
            "/proc/nonexistent-directory-forbidden/video.mp4"
        };
        let err_res = save_video_to_disk(invalid_target, test_bytes);
        assert!(!err_res.ok, "Penyimpanan ke path tidak valid harus gagal");
        assert!(err_res.error.is_some(), "Pesan error harus tersedia pada hasil kegagalan");

        // Bersihkan file sementara
        let _ = std::fs::remove_file(&target_file);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_resolve_unique_file_path_avoids_overwrite() {
        let temp_dir = std::env::temp_dir().join(format!(
            "nitirekso-unique-name-test-{}",
            rand::random::<u32>()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let p0 = resolve_unique_file_path(&temp_dir, "pnl-btcusdt.png");
        assert_eq!(p0.file_name().unwrap().to_str().unwrap(), "pnl-btcusdt.png");
        std::fs::write(&p0, b"first").unwrap();

        let p1 = resolve_unique_file_path(&temp_dir, "pnl-btcusdt.png");
        assert_eq!(
            p1.file_name().unwrap().to_str().unwrap(),
            "pnl-btcusdt (1).png"
        );
        std::fs::write(&p1, b"second").unwrap();

        let p2 = resolve_unique_file_path(&temp_dir, "pnl-btcusdt.png");
        assert_eq!(
            p2.file_name().unwrap().to_str().unwrap(),
            "pnl-btcusdt (2).png"
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_save_media_to_default_dir_handles_missing_folder_and_unique_save() {
        let temp_dir = std::env::temp_dir().join(format!(
            "nitirekso-default-dir-test-{}",
            rand::random::<u32>()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let r1 = save_media_to_default_dir(&temp_dir, "card.png", b"png-1");
        assert!(r1.ok);
        let path1 = r1.data.flatten().unwrap();
        assert!(path1.ends_with("card.png"));

        let r2 = save_media_to_default_dir(&temp_dir, "card.png", b"png-2");
        assert!(r2.ok);
        let path2 = r2.data.flatten().unwrap();
        assert!(path2.ends_with("card (1).png"));
        assert_eq!(std::fs::read(&path1).unwrap(), b"png-1");
        assert_eq!(std::fs::read(&path2).unwrap(), b"png-2");

        let missing_dir = temp_dir.join("deleted-folder");
        let r_missing = save_media_to_default_dir(&missing_dir, "card.png", b"png-3");
        assert!(!r_missing.ok);
        assert!(
            r_missing
                .error
                .as_deref()
                .unwrap_or("")
                .starts_with(ERR_EXPORT_FOLDER_UNAVAILABLE),
            "Error harus berawalan EXPORT_FOLDER_UNAVAILABLE: {:?}",
            r_missing.error
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
