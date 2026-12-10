# Panduan Agen Repositori nitirekso

Dokumen ini mengarahkan alur kerja agen untuk proyek desktop trading journal **nitirekso** (Tauri v2 + Rust + React 19 + landing page statis di `docs/`).

## Aturan Routing UI & Desain

- **Untuk seluruh pekerjaan UI, landing page (`docs/`), atau komponen frontend (`src/`):** baca [DESIGN.md](DESIGN.md) terlebih dahulu sebagai arah identitas, palet terverifikasi WCAG AA, tipografi, dan ritme tata letak.
- **Filter kualitas UI wajib:** terapkan aturan `antislop` dan `antislop-ui` (beserta `antislop-human`, `antislop-layoutmobile`, dan `antislop-copywriting` bila menyentuh aksesibilitas, responsivitas, atau teks publik) sesuai mode sesi aktif, lalu jalankan Delivery Gate sebelum menyatakan tugas selesai.
- **Sumber kebenaran brand & aset:** gunakan token identitas di [branding.json](branding.json), variabel tema aplikasi di [src/styles/globals.css](src/styles/globals.css), dan aset grafis serta tangkapan layar asli di [docs/assets/](docs/assets/).

## Konteks Proyek & Batas Keamanan Fakta

- **Identitas brand:** selalu tulis **`nitirekso`** dengan huruf kecil. Makna nama: *Niti* (meneliti & mencatat secara saksama) dan *Rekso* (menjaga modal & merawat kedisiplinan).
- **Kejujuran klaim & data:** periksa fakta teknis langsung terhadap [package.json](package.json), [CHANGELOG.md](CHANGELOG.md), dan [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json) sebelum menuliskan nomor versi, tipe installer, metrik, atau daftar fitur di UI publik.
- **Kebijakan aset offline desktop (`src/`):** aplikasi desktop dilarang memuat font atau skrip CDN eksternal; font UI utama di `src/styles/globals.css` memakai system stack, dengan pengecualian font lokal `.woff2` ter-bundle di `src/assets/fonts/` untuk kartu Share PnL & Analytics (ADR-0006). Pembatasan CDN eksternal ini tidak berlaku untuk halaman web publik di `docs/`.

## Guardrail Teknis Tauri v2, UI, Tema & Bahasa (ADR-0005)

- **Transmisi Biner IPC (`src-tauri/` ↔ `src/lib/ipc/`):**
  - Dilarang mengirim `Uint8Array` di dalam objek JSON pada `invoke(cmd, { payload })` (terserialisasi menjadi objek `{"0": ...}` dan ditolak Serde `Vec<u8>`). Gunakan helper `invokeRawMedia` + header URL-encoded untuk media besar, atau `Array.from(bytes)` untuk payload kecil.
  - Di sisi Rust, seluruh command penerima biner (`save_media_asset`, `save_media_export`, `save_video_file`, `share_media_export`, `copy_media_image`, `remux_video_mp4`) wajib memakai helper `extract_raw_or_json_array_bytes` agar menerima baik `InvokeBody::Raw` maupun `InvokeBody::Json(Value::Array)` (dikirim Tauri v2 WebKitGTK Linux & WebView saat postMessage IPC).
- **Ekspor Media & Render Video:**
  - Dilarang mengandalkan `<a download>` di Tauri WebView; seluruh ekspor PNG, GIF, dan MP4/WebM wajib melalui `save_media_export` (folder default / `rfd` dialog native di Desktop, dan **Android SAF `ACTION_OPEN_DOCUMENT_TREE` / `saveToSafTree`** dengan izin persisten di Android).
  - Saat encoding WebCodecs ke `mp4-muxer`, selalu sertakan `duration` positif pada `new VideoFrame(canvas, { timestamp, duration })` dan fallback `muxer.addVideoChunkRaw` bila `chunk.duration` bernilai `null`.
- **Bahasa Visual & Aksesibilitas App (`src/`):** terapkan **Neo-Quant Bento Shell** (`--bg-shell` tanpa *box-in-box* border `1px` seragam, `ToggleSwitch` modern, target sentuh mobile minimal `44px` / `min-h-11`, dan navigasi keyboard `ArrowLeft`/`ArrowRight`/`Home`/`End` pada setiap `role="tablist"`).
- **Tema & Lokalisasi (`src/`):** seluruh warna tema dikelola lewat **Unified Theme Engine** ([themeEngine.ts](src/lib/themeEngine.ts)) dengan kontras **WCAG 2.1 AA (`>= 4.5:1`)** termasuk `--profit` dan `--loss`. Seluruh teks UI wajib lewat **Arekan Localization** (`useI18n()` / `t()` dengan default `jv`, plus `id` & `en`), tanpa hardcoded copy dan tanpa karakter em dash (`U+2014`).

## Perintah Verifikasi Utama

- Periksa skrip build, typecheck, dan pengujian unit di [package.json](package.json) (`npm run typecheck`, `npm test`, `npm run build`).
- Untuk perubahan Rust backend di `src-tauri/`, verifikasi kompilasi dan uji melalui `cargo test` di dalam direktori `src-tauri/`.
- Untuk perubahan landing page di `docs/index.html`, verifikasi kontras warna menggunakan skrip pemeriksa kontras `antislop-human`, validasi sintaks JS/JSON-LD, dan periksa responsivitas di breakpoint mobile, tablet, serta desktop.

## Agent skills

### Issue tracker

GitHub Issues (`KaleksananBarqi/nitirekso`) via `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
