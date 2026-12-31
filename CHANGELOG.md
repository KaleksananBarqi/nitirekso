# Changelog

Semua perubahan penting pada proyek **Aplikasi Trading Journal Otomatis** dicatat di file ini.
Format mengikuti panduan [Keep a Changelog](https://keepachangelog.com/id/1.0.0/) dan menganut [Semantic Versioning](https://semver.org/lang/id/).

## [1.18.0] - 2026-12-31

### ✨ Fitur Baru
- **MCP Bridge di Desktop (Koneksi Langsung ke Asisten AI Lokal):** Pengguna desktop kini bisa menghubungkan jurnal **nitirekso** langsung ke Antigravity, Cursor, maupun Claude Desktop lewat tab baru **Pengaturan -> MCP / AI Bridge** tanpa perlu membuka terminal. Asisten AI dapat membaca daftar transaksi, detail rencana, statistik performa, saldo, serta dokumen evaluasi berkala, dan (bila izin tulis diaktifkan) membantu mengisi catatan jurnal serta menyusun dokumen evaluasi langsung di aplikasi.
- **Akses Remote Luar LAN Lewat Cloudflare Pribadi (1-Klik Tanpa Terminal):** Untuk pengguna asisten AI berbasis cloud (seperti Muse AI), tersedia fitur **Pasang Relay Otomatis ke Cloudflare** langsung di dalam aplikasi memakai akun Cloudflare gratis milik masing-masing pengguna (tanpa server bersama, tanpa terminal, tanpa perlu membuat Worker manual di dashboard Cloudflare, dan tanpa menyimpan data jurnal di cloud). Koneksi otomatis terputus begitu aplikasi desktop ditutup.
- **Mode Privasi Bawaan (`R-Multiple Only`) & Log Aktivitas AI:** Secara bawaan, seluruh nominal uang, ukuran posisi, biaya transaksi, PnL USD, dan saldo akun disamarkan saat diakses AI agar hanya harga pasar, rasio, dan *R-multiple* yang terlihat. Tersedia juga **Audit Log Live** untuk memantau 50 panggilan terakhir serta tombol **Putar Token** 1 klik.

### ⚡ Peningkatan
- **Isolasi Kredensial Mutlak:** API key bursa, kunci AI, dan sandi Sync Vault terisolasi sepenuhnya dan tidak pernah bisa diakses melalui **MCP Bridge**; alamat berkas tangkapan layar lokal juga tidak pernah dikirimkan ke AI.
- **Ketersediaan Multi-Platform:** Fitur **MCP / AI Bridge** tersedia khusus untuk aplikasi desktop (**Windows, macOS, dan Linux**), sementara aplikasi **Android** tetap berjalan ringan dan bersih tanpa menampilkan menu yang tidak relevan.

---

## [1.17.0] - 2026-12-28

### ✨ Fitur Baru
- **QT Cycle Analytics (Pemetaan Siklus Quarterly Theory Otomatis):** Sekarang halaman **Analytics** dilengkapi tab **QT Cycle** yang memetakan setiap transaksi kamu secara 100% offline ke 6 lapisan waktu New York (*Daily*, *90-Minute* termasuk penanda *Best NY 90m*, *Weekly* 24/7 kripto mulai Minggu 18:00 NY, *Monthly*, *Yearly*, dan *Macro Windows*) dengan penyesuaian otomatis terhadap waktu musim panas/dingin (EST/EDT).
- **Auto-Insight & Matriks Heatmap 4x4:** Temukan pola kekuatan dan kebocoran trading secara instan lewat 4 kartu wawasan otomatis (*Zona Bocor Terbesar*, *Zona Terkuat*, *Disiplin True Open*, dan *Efek Macro Window*), lengkap dengan matriks heatmap 4x4 (*Daily x 90-Minute*) yang bisa langsung diklik untuk melihat kelompok transaksinya di **Trade Atlas**.
- **Trade Atlas (Graf Jaringan Trade Interaktif 3D & 2D):** Jelajahi hubungan antar-transaksi lewat visualisasi jaringan ber-klaster (*Lobe*) yang bisa diputar 3D maupun dilihat datar 2D dengan gestur geser, zoom, dan cubit di layar sentuh. Kamu bisa mengelompokkan transaksi berdasarkan siklus QT, *Setup*, *Emosi*, atau *Tag Utama*, serta mengganti garis relasi (*Tag Bersama*, *Setup Sama*, *Emosi Sama*, *Symbol Sama*, atau *Rantai Streak* dengan penanda *Revenge Risk*). Klik titik mana pun untuk melihat detail lengkap di kartu inspektor (termasuk *bottom sheet* nyaman di ponsel) dan langsung membukanya di **Editor Trade**.

### ⚡ Peningkatan
- **Privasi Penuh & Adaptif Tema di Trade Atlas:** Saat mode **Hide USD** aktif, nominal uang tetap disamarkan dan ukuran seluruh titik transaksi di **Trade Atlas** diseragamkan agar skala modal tetap terlindungi saat dibagikan. Warna grafik dan heatmap juga otomatis mengikuti seluruh pilihan tema gelap, terang, maupun mode ramah buta warna.
- **Ketersediaan Multi-Platform:** Seluruh fitur baru dan peningkatan ini tersedia untuk perangkat **Windows, macOS, Linux, dan Android**.

---

## [1.16.0] - 2026-12-22

### ✨ Fitur Baru
- **Import Rencana Trading ke Editor Trade:** Sekarang kamu bisa langsung menempel teks rencana trading (tabel Markdown 6-bagian maupun catatan singkat seperti `BTCUSDT SHORT | Entry 65000 | SL 66200 | TP1 63000 | TP2 61500`) di jendela **Import Plan** pada **Editor Trade**. Aplikasi otomatis membaca arah, kandidat *Entry*, *Stop Loss*, multi-target *Take Profit* (default **TP2**, atau **TP1** bila hanya ada 1 target), *setup*, status, tingkat keyakinan, ringkasan tesis, saran tag, serta rekomendasi centang *checklist* secara instan dan 100% offline.
- **Mode Tambahan "Parse pakai AI":** Bila kamu menempel catatan bebas yang formatnya tidak beraturan, tersedia tombol khusus **Parse pakai AI** (memakai pengaturan AI yang sudah kamu atur di **Pengaturan -> Jurnal & AI**). Hanya teks rencana dan daftar label *checklist* aktif yang dikirim, tanpa saldo, riwayat transaksi, maupun nominal P&L.
- **Perlindungan Data Exchange Sync & Preview Risiko:** Saat mengimpor rencana ke transaksi hasil tarik otomatis bursa, data eksekusi asli bursa tetap dikunci dan tidak pernah tertimpa. Aplikasi juga menampilkan peringatan jelas bila arah rencana berlawanan dengan posisi bursa, menghitung ulang rasio **RR Rencana** serta estimasi risiko saat kamu mengganti pilihan target, menyediakan mode **Gabung** atau **Timpa** bila jurnal sudah berisi, serta tetap menyamarkan nominal risiko ketika mode **Hide USD** aktif.

### 🐛 Perbaikan
- **Template Checklist Kini Selalu Sesuai Pengaturan:** Masalah daftar *checklist* yang masih kembali ke bawaan aplikasi meskipun sudah diubah di **Pengaturan** sudah diperbaiki. Kini **Trade Baru** maupun transaksi hasil tarik otomatis bursa yang belum pernah dijurnal langsung memuat *template* pilihanmu, termasuk menghormati pilihan bila *template* sengaja dikosongkan.
- **Tombol Muat Template untuk Trade Lama:** Untuk transaksi lama yang sudah pernah dijurnal (atau *checklist*-nya sempat kosong), sekarang tersedia tombol **Muat Template** agar kamu bisa menarik daftar aturan terbaru dengan sekali klik sambil mempertahankan centang untuk aturan yang sudah sama.
- **Ketersediaan Multi-Platform:** Seluruh fitur baru dan perbaikan ini tersedia untuk perangkat **Windows, macOS, Linux, dan Android**.

---

## [1.15.0] - 2026-12-13

### ✨ Fitur Baru
- **Mode Privasi Hide USD Menyeluruh:** Sekarang kamu bisa menyembunyikan seluruh nominal mata uang, saldo, ekuitas, biaya transaksi, funding, modal awal, hingga nominal pada grafik, pratinjau kartu, dan hasil analisa AI di semua halaman aplikasi agar tetap aman saat mengambil atau membagikan tangkapan layar. Metrik kinerja non-USD seperti *Win Rate*, *Profit Factor*, *R-Multiple*, *Recovery Factor*, dan persentase ROI tetap tampil jelas. Di Kartu Share Analitik, label USDT dan kotak sensor tidak lagi muncul saat mode privasi aktif sehingga sorotan langsung tertuju pada total *R-Multiple* dan rasio performa.
- **Dokumen Evaluasi Berkala (Mingguan, Bulanan & Bebas):** Kini tersedia sub-tab **Evaluasi Berkala** di halaman **Jurnal** untuk menulis catatan refleksi di luar catatan per transaksi. Dilengkapi editor dokumen modern (heading, daftar cek, kutipan, serta sisip/tempel *screenshot* chart), template evaluasi siap pakai, ringkasan performa otomatis sesuai periode, simpan otomatis, sinkronisasi aman antar perangkat lewat Sync Vault / Syncthing, serta ekspor 1-klik ke **Markdown (.md)**, **Microsoft Word (.docx)**, dan **siap cetak PDF** untuk Desktop maupun Android.
- **Ekspor CSV, JSON & PDF Mingguan dan Rentang Tanggal Kustom:** Jendela ekspor terpadu di **Trade Log** dan pintasan **Ekspor CSV** di **Analytics** kini menyediakan pilihan periode cepat (*Minggu Ini*, *Minggu Lalu*, *7 Hari Terakhir*, *Bulan Ini*, *Bulan Lalu*, *Semua*, hingga rentang tanggal bebas Senin sampai Minggu sesuai waktu lokal), pratinjau jumlah transaksi yang cocok beserta nama berkas otomatis, serta opsi **Mode Privasi** untuk menyembunyikan kolom nominal USD saat dibagikan.

### ⚡ Peningkatan
- **Pengalaman Wawasan AI (AI Analyzer) Lebih Nyaman & Tes Koneksi:** Panel **Wawasan AI** di halaman **Analytics** kini otomatis mengikuti filter aktif, menampilkan status model yang terhubung dan pintasan ke Pengaturan, menyediakan 3 mode fokus analisa (*Evaluasi Menyeluruh*, *Audit Psikologi & Emosi*, *Audit Risiko & Setup*) plus pertanyaan bebas, menyimpan hasil terakhir secara otomatis, serta tombol 1-klik **Salin Markdown** dan **Jadikan Dokumen Evaluasi**. Di halaman **Pengaturan**, tersedia preset cepat berbagai provider AI, tombol **Tes Koneksi** dengan info latensi, serta kemudahan mengganti model atau alamat server tanpa perlu mengetik ulang *API key*.
- **Ketersediaan Multi-Platform:** Seluruh fitur baru dan peningkatan di atas tersedia untuk perangkat **Windows, macOS, Linux, dan Android**.

---

## [1.14.0] - 2026-12-10

### ✨ Fitur Baru
- **Salin Jurnal Instan Antar Trade:** Untuk kamu yang sering membagi satu *setup* ke beberapa *entry* (misalnya *entry* agresif dan moderat), sekarang kamu bisa menyalin seluruh isi jurnal—termasuk *setup*, tesis, *review*, emosi, *grade*, tag, *checklist*, *screenshot*, hingga target SL/TP (*Planned Risk*)—langsung ke satu atau beberapa transaksi lain dalam sekali klik dari halaman **Trade Log**, **Journal Entry**, maupun **Editor Trade**. Daftar tujuan otomatis memprioritaskan transaksi pada *pair* yang sama dengan waktu berdekatan, serta memberi konfirmasi singkat bila jurnal tujuan sudah terisi.
- **Folder Default Ekspor Media (1-Klik):** Kamu kini bisa menetapkan satu folder khusus di halaman **Pengaturan** maupun langsung dari jendela **Pamer PnL** dan **Pamer Analisa** agar setiap hasil ekspor gambar (PNG), animasi (GIF), dan video (MP4) langsung tersimpan dalam 1 klik tanpa berulang kali memilih folder. Di perangkat Desktop (Windows, macOS, Linux), tetap tersedia opsi cepat bila sesekali ingin menyimpan ke lokasi berbeda.
- **Pilih Folder & Izin Akses Resmi di Android:** Saat pertama kali menyimpan kartu PnL atau video di Android (atau saat mengubah folder di Pengaturan), aplikasi kini memunculkan dialog izin folder resmi sistem Android sehingga seluruh hasil ekspor tersimpan rapi di satu folder pilihanmu dan tidak lagi tersebar di berbagai folder galeri atau unduhan.

### ⚡ Peningkatan
- **Penamaan Berkas Anti-Timpa:** Mengekspor kartu atau video berkali-kali dengan nama yang sama ke folder pilihanmu kini otomatis diberi penomoran baru sehingga hasil ekspor sebelumnya tetap aman dan tidak pernah tertimpa.
- **Perlindungan Gambar Lampiran Bersama:** Menghapus salah satu *entry* hasil salinan jurnal tidak lagi ikut menghapus gambar *screenshot* yang masih dipakai oleh *entry* pasangannya.
- **Peringatan Jelas Saat Folder Bermasalah:** Apabila folder tujuan ekspor terhapus atau izin akses folder di Android dicabut oleh sistem, aplikasi akan memberi peringatan langsung beserta tombol **Pilih Folder Ulang** agar hasil ekspor tidak diam-diam tersimpan ke tempat lain.

---

## [1.13.0] - 2026-11-30

### ✨ Fitur Baru
- **Identitas Visual & Logo Baru nitirekso:** Logo dan ikon aplikasi kini hadir dengan tampilan buku jurnal modern yang lebih bersih dan tajam di seluruh perangkat Windows, macOS, Linux, dan Android.
- **Tema Bawaan Baru (nitirekso Obsidian & Kertas Editorial):** Tampilan gelap dan terang bawaan kini menggunakan palet warna monokrom hangat dengan aksen kuningan lembut yang lebih nyaman di mata saat mengevaluasi jurnal. Pengguna tema gelap bawaan sebelumnya akan beralih otomatis ke tema baru ini, dan tetap bebas memilih kembali tema lama kapan saja di Pengaturan.
- **Desain Baru Kartu Share PnL & Analitik:** Kartu hasil trading yang kamu bagikan kini tampil jauh lebih rapi, elegan, dan profesional tanpa elemen dekoratif berlebihan, lengkap dengan pilihan latar baru **nitirekso Signature** serta garis aksen tegas untuk bagian *Trade Thesis* dan *Post-Trade Review*.

### ⚡ Peningkatan
- **Hasil Ekspor Kartu Share Sama Persis dengan Pratinjau:** Font khusus kartu kini sudah terpasang langsung di dalam aplikasi sehingga tampilan angka dan teks pada gambar maupun video hasil ekspor tetap seragam, rapi, dan bisa digunakan sepenuhnya tanpa koneksi internet.
- **Ringkasan Catatan Trading Lebih Proporsional:** Saat mode teks ringkas aktif di Kartu Share, spasi kosong berlebih pada catatan otomatis dirapikan agar seluruh informasi penting tetap enak dibaca, sementara mode teks penuh tetap mempertahankan susunan paragraf aslimu.
- **Dukungan Penuh Bahasa pada Kartu Share:** Seluruh label di Kartu Share PnL dan Analitik kini otomatis mengikuti pilihan bahasa aplikasimu (Basa Jawa, Bahasa Indonesia, atau English).
- **Pembaruan Tampilan Halaman Resmi:** Halaman web resmi nitirekso kini diselaraskan dengan identitas visual dan warna baru untuk pengalaman yang konsisten dari situs hingga aplikasi.

---

## [1.12.1] - 2026-11-25

### 🐛 Perbaikan Bug
- **Upload Background/Avatar (`SHARE_PNL_ERR_004`) & Simpan Media Native (`SHARE_PNL_ERR_012`) (`commands/media.rs`, `commands/video.rs`)**:
  - Memperbaiki kegagalan parsing biner pada WebKitGTK Linux dan WebView Tauri v2 saat `Uint8Array` dikirim sebagai `InvokeBody::Json(Value::Array)` (bukan `InvokeBody::Raw`) melalui helper terpadu `extract_raw_or_json_array_bytes` pada `save_media_asset`, `save_media_export`, `save_video_file`, `share_media_export`, `copy_media_image`, dan `remux_video_mp4`.
- **Render Video WebCodecs `addVideoChunkRaw` (`video-export.ts`)**:
  - Menyertakan `duration` positif pada `new VideoFrame(...)` dan fallback `muxer.addVideoChunkRaw(..., frameDurationUs, meta)` bila encoder mengembalikan `chunk.duration === null`.
- **Signing APK Android Release (`.github/workflows/release.yml`)**:
  - Menolak publikasi APK *unsigned* secara tegas dan menggunakan `sdkmanager` bawaan runner Ubuntu + 4 GitHub Secrets keystore agar `nitirekso_1.12.1_arm64-v8a.apk` terbit tertandatangani penuh dan langsung dapat diinstal di perangkat Android.

---

## [1.12.0] - 2026-11-24

### 🚀 Perubahan Arsitektur Utama
- **Dukungan Android Resmi via Tauri v2 (`ADR-0004`, `src-tauri/gen/android/`, `android_bridge.rs`, `saf_storage.rs`)**:
  - Target build resmi Android `arm64-v8a` (`.apk` tertandatangani) langsung dari monorepo yang sama dengan kesetaraan fitur penuh (*full feature parity*).
  - Plugin Kotlin native `NitireksoAndroidPlugin` untuk **Storage Access Framework (SAF)** (`SafVaultStorage` bagi Syncthing **Sync Vault** & **Local Snapshot**), **Android Keystore** hardware-backed, **MediaStore**, **Android Share Sheet**, dan **MediaMuxer** native tanpa membundel FFmpeg.
- **Neo-Quant Bento Shell, Unified Theme Engine & Arekan Localization (`ADR-0005`, `themeEngine.ts`, `i18n/index.ts`)**:
  - Bahasa visual baru lintas Desktop & Android dengan pemisahan permukaan tonal (`--bg-shell`), hierarki **Bento** di Dashboard, **5 Tab Tonal** keyboard-accessible di Settings, kontrol `ToggleSwitch` modern, dan target sentuh mobile minimal `44px`.
  - **Unified Theme Engine** dengan **34 Theme Preset bawaan** (**32 tema Jawa** selaras ekosistem `trawangan` + **2 tema bawaan `nitirekso`**: *Obsidian Amethyst* & *Kertas Editorial*), derivasi token otomatis terverifikasi **WCAG 2.1 AA (`>= 4.5:1`)** termasuk `--profit` dan `--loss`, memori preset gelap/terang terpisah untuk mode sistem, dan *override* Colorblind-Safe independen.
  - **Arekan Localization Engine** 3 bahasa penuh dengan **Basa Jawa Ngoko Arekan (`jv`)** sebagai bahasa bawaan, disertai Bahasa Indonesia (`id`) dan English (`en`), persisten di SQLite & tersinkron via Sync Vault.

### 🐛 Perbaikan Bug
- **Sinkronisasi Profil, Logo & Wallpaper via Sync Vault (`commands/media.rs`, `native-adapter.ts`, `storageMigration.ts`)**:
  - Memperbaiki kegagalan deserialisasi JSON `Uint8Array` pada `save_media_asset` dengan bermigrasi ke transmisi biner mentah (`InvokeBody::Raw`) + header URL-encoded, memperbaiki `uploadScreenshot`, serta menambahkan *auto-repair* saat startup agar avatar, logo exchange, dan wallpaper lama ikut terunggah dan tersinkron lewat Syncthing.
- **Ekspor Gambar & Render Video Kartu Share (`media-export-service.ts`, `video-export.ts`)**:
  - Mengarahkan seluruh format ekspor (**PNG, GIF, MP4/WebM**) ke `save_media_export` (dialog simpan native OS `rfd` di Desktop dan MediaStore di Android) menggantikan `<a download>` yang diabaikan WebView.
  - Memperkuat pipeline render video lintas Desktop & Android dengan *adaptive WebCodecs* (penurunan resolusi `1080×1920` ke `720×1280` & profil H.264 bertahap + cek `AudioEncoder.isConfigSupported`), `MediaRecorder` anti-overlap, serta validasi header `ftyp` pasca remux/transcode.

### 🛠️ Peningkatan & Optimasi Sistem
- **Pipeline CI/CD 4 Platform (`.github/workflows/release.yml`)**: Build dan publikasi otomatis untuk **Windows** (`.exe`/`.msi`), **macOS Universal** (`.dmg`), **Linux** (`.AppImage`/`.deb`/`.rpm`), dan **Android** (`nitirekso_1.12.0_arm64-v8a.apk`) lengkap dengan `latest.json` dan `SHA256SUMS.txt`.

---

## [1.11.0] - 2026-11-23

### 🚀 Perubahan Arsitektur Utama
- **Sync Vault (Syncthing-Ready & Siap Android) (`src-tauri/src/vault/`, `commands/vault.rs`)**:
  - Arsitektur sinkronisasi *peer-to-peer* berbasis folder melalui *append-only* NDJSON op-log per perangkat (`ops/<device_id>/`) dengan rotasi otomatis 1 MB, filter berkas temporer Syncthing (`.syncthing.*.tmp`), dan aset media *content-addressed* (`media/<sha256>.<ext>`).
  - Abstraksi trait `VaultStorage` dengan implementasi desktop `FsVaultStorage`, dirancang agar portabel menuju implementasi Android SAF di rilis berikutnya tanpa mengubah mesin op-log maupun resolusi konflik.
- **Local Cache SQLite & Migrasi 008 (`008_sync_vault_foundation.sql`, `repositories/`)**:
  - Konsolidasi seluruh entitas kerja aplikasi ke satu *Local Cache* SQLite yang dapat dibangun ulang, dilengkapi UUIDv5 deterministik (Exchange Sync) / UUIDv4, *Hybrid Logical Clock* (HLC) *field-level Last-Write-Wins*, dan mekanisme *soft-delete tombstone* (`deleted_at`).
  - Penyatuan penyimpanan media (screenshot trade dan latar belakang Share Card) ke tabel `media_assets` di bawah subdirektori media terpadu.
- **Vault Passphrase untuk Kredensial Lintas Perangkat (`vault/crypto.rs`, `credentials/mod.rs`)**:
  - Enkripsi kredensial bursa dan penyedia AI menggunakan derivasi kunci Argon2id + AEAD AES-256-GCM sebelum ditulis ke Sync Vault, dengan pemisahan kunci perangkat lokal (`.device-secret`) di luar database SQLite agar aman dan tetap 100% luring.

### 🚀 Fitur Baru
- **Panel Device Sync (`DeviceSyncPanel.tsx`, `Settings.tsx`, `App.tsx`)**:
  - Antarmuka baru di tab Pengaturan untuk memilih folder Sync Vault, mengatur **Vault Passphrase**, melihat jumlah perangkat terhubung serta status sinkronisasi, dan memicu **Sync Now**.
  - Sinkronisasi dua arah otomatis saat aplikasi dijalankan (*startup*), saat jendela kembali fokus (`window.focus`), serta *file watcher* desktop berbasis `notify` yang diisolasi agar aman terhadap target mobile.
- **Konsolidasi Tema Kustom & Pengaturan Share Card (`customThemes.ts`, `shareSettings.ts`, `storageMigration.ts`)**:
  - Perpindahan penuh konfigurasi tema kustom, latar Share Card, dan *caption template* dari `localStorage`/`IndexedDB` ke tabel `settings` dan `media_assets` SQLite melalui IPC.
  - Migrasi otomatis satu kali saat startup dengan pelestarian ekstensi MIME (JPEG, WebP, GIF, SVG, WebM, MP4) dan preferensi teks pengguna.

### 🛠️ Peningkatan & Optimasi Sistem
- **Kebijakan 100% Luring — Local Snapshot (`backup/mod.rs`, `BackupPanel.tsx`)**:
  - Penghapusan menyeluruh integrasi penyimpanan cloud eksternal dan penggantian alur pencadangan sepenuhnya menjadi **Local Snapshot** ke folder lokal pilihan pengguna, sambil melindungi `local_device_meta` dan `device_sync_cursors` ketika memulihkan database.
- **Dokumentasi Domain & Keputusan Arsitektur (`GLOSSARY.md`, `docs/adr/`)**:
  - Penambahan daftar istilah domain resmi (**Sync Vault**, **Local Cache**, **Device Sync**, **Exchange Sync**, **Local Snapshot**, **Vault Passphrase**) serta tiga ADR arsitektur (`0001`–`0003`).
- **Dukungan Multi-Platform**: Kompatibilitas penuh dan terverifikasi untuk target build desktop Windows, macOS, dan Linux.

---

## [1.10.0] - 2026-11-19

### 🚀 Fitur Baru
- **Hybrid In-App Auto-Updater & Single-Instance (`updater.rs`, `updateService.ts`, `About.tsx`, `AppShell.tsx`)**:
  - Integrasi `tauri-plugin-updater` (`minisign` + `latest.json`), `tauri-plugin-process`, dan `tauri-plugin-single-instance` untuk pembaruan langsung di dalam aplikasi pada Windows (NSIS/MSI), macOS (Universal), dan Linux (`.AppImage`).
  - Dukungan updater native Rust khusus Linux `.rpm` (Fedora/RHEL/openSUSE) dan `.deb` (Debian/Ubuntu) lengkap dengan deteksi lingkungan instalasi (`FLATPAK_ID`, `APPIMAGE`, `rpm -qf`, `dpkg -S`), verifikasi checksum `SHA256SUMS.txt`, elevasi `pkexec` (`dnf`/`zypper`/`rpm`/`apt-get`) beserta fallback `xdg-open`, serta relaunch helper yang melepas lock single-instance secara bersih.
  - Resilience terhadap GitHub API rate-limit melalui conditional request `ETag` (`304 Not Modified`) serta fallback otomatis ke endpoint statis `latest.json` dan `SHA256SUMS.txt` saat terkena HTTP `403`/`429`.
  - UX pembaruan non-blocking: pengecekan latar belakang saat startup dan berkala tiap 6 jam, badge & pill status di sidebar, progres unduhan real-time (MB & `%`), konfirmasi eksplisit **Pasang & Restart Sekarang**, opsi **Abaikan Versi Ini** persisten di SQLite, banner panduan Flatpak (`store-managed`), dan drawer unduhan manual lintas format.

### 🐛 Perbaikan Bug
- **Persistensi Foto & Video Background Share PnL (`shareSettings.ts`, `SharePnlModal.tsx`, `ShareAnalyticsModal.tsx`, `ShareBrandingSettings.tsx`)**:
  - Menyimpan biner gambar dan video sebagai `Blob` di IndexedDB (`nitirekso_media_v1`) dengan rehidrasi `ObjectURL` untuk kedua tipe media, sementara `localStorage` hanya menyimpan metadata ringan (mencegah hilangnya foto saat modal dibuka ulang/restart dan menghindari batas kuota 5MB).
  - Menambahkan migrasi otomatis base64 lama, pembersihan entri `blob:` yatim mati, sinkronisasi posisi pan ke IndexedDB, dan `URL.revokeObjectURL()` saat media dihapus.
  - Memprioritaskan pilihan wallpaper terakhir pengguna saat modal Share dibuka ulang dan mempertahankan wallpaper aktif ketika berpindah preset bawaan non-transparan.

### 🛠️ Peningkatan & Optimasi Sistem
- **Pipeline Rilis Terpusat Multi-Platform**: Pemisahan job `build` (Windows, macOS Universal, Linux) dan job `publish` idempoten pada `.github/workflows/release.yml` menggunakan `scripts/generate-release-manifests.mjs` untuk menerbitkan aset bertanda tangan `minisign`, `latest.json`, dan `SHA256SUMS.txt`.
- **Aksesibilitas & Kontras WCAG AA**: Penyesuaian token warna `--profit` Light Mode, badge, kartu status `About.tsx`, ring `focus-visible`, dukungan `Escape` di modal, dan aturan `cursor: pointer`/`not-allowed` global.

---

## [1.9.0] - 2026-10-28

### 🚀 Perubahan Arsitektur Utama (Deep Modules)
- **Card Media Engine & Canvas Deep Module**:
  - Arsitektur rendering kanvas terisolasi dan deterministik yang mendukung berbagai rasio aspek modern (16:9 Landscape, 4:5 Feed Portrait, 9:16 Vertical Reels/TikTok).
  - Orkestrasi ekspor mandiri (*Standalone Export Pipeline*) untuk gambar resolusi tinggi (PNG), video MP4 (*H.264 + FastStart Remuxing*), dan animasi GIF tanpa ketergantungan pada siklus hidup React DOM.
  - Penanganan defensive rendering anti-flicker (*Defensive Frame Cache*), penjamin sinkronisasi virtual-clock per frame (`FrameRenderContext`), dan audio muxing lossless.
- **Trading Analytics & Performance Report Engine**:
  - Kalkulasi metrik analitik portofolio komprehensif dalam satu lintasan *Single-Pass* berkecepatan $O(N)$ (Net PnL, Win Rate, Profit Factor, Expectancy, Max Drawdown, Sharpe/Sortino Ratio, Average Win/Loss).
  - Sanitasi kurva ekuitas (*Equity Curve Sanitizer*) untuk normalisasi timestamp berurutan, penanganan trade simultan, dan eliminasi error chart rendering.
  - Engine distribusi R-multiple untuk analisis konsistensi risiko perdagangan ternormalisasi secara independen dari nilai modal.
  - Mesin agregasi metrik terfilter multi-dimensi (waktu, simbol aset, tipe posisi, tag strategi).
- **Standardisasi Seam Jembatan IPC & Zero-Alloc Binary Streaming**:
  - Standarisasi kontrak antarmuka frontend-backend melalui `TypedIpcClient` berbasis tipe kuat dengan format respon terpadu `AppResult<T>`.
  - Pola arsitektur *Two Adapters*: `NativeTauriAdapter` untuk komunikasi biner native Tauri v2 dan `InMemoryMockAdapter` berfitur penuh untuk lingkungan browser/testing.
  - Eliminasi beban serialisasi JSON base64 pada payload video dan media besar; digantikan dengan transmisi biner langsung (`Uint8Array` / `Vec<u8>`) berkinerja tinggi.
  - Unifikasi persistensi konfigurasi dan preferensi aplikasi ke dalam repositori SQLite lokal terpadu (`app_settings`).
- **Two-Phase Exchange Sync Pipeline & Concurrency Hardening**:
  - Pemisahan fase pengambilan data jaringan (*Zero-lock Ingestion Phase*) dari fase persistensi (*Atomic Persistence Phase*); database SQLite tidak lagi terkunci selama latensi panggilan HTTP bursa (MEXC, Bitunix).
  - Penyimpanan batch trade dalam satu transaksi atomik SQLite WAL (`rusqlite::Transaction`), memangkas waktu I/O hingga 85% dan mengeliminasi error *database locked*.
  - Rekonsiliasi inkremental terikat waktu (*Time-bounded Incremental Reconciliation*) dengan pelacakan kursor asimetris guna menghindari unduhan ulang data lawas.
  - Sistem pertahanan anti-benturan (*Concurrency Guard*) dan proteksi rate limit bursa terintegrasi dengan penundaan eksponensial.

### 🛠️ Peningkatan & Optimasi Sistem
- **Kompatibilitas Multi-Platform**: Build biner otomatis dan teruji untuk **Windows** (NSIS installer & MSI), **macOS** (Universal Apple Silicon & Intel `.dmg`), dan **Linux** (AppImage & `.deb`) via pipeline GitHub Actions CI/CD.
- **Cakupan Pengujian Komprehensif**: Penambahan puluhan unit test dan integration test baru (108 unit test frontend dan 38 integration test native Rust backend) yang lulus 100%.
- **Type Safety & Rust Clippy Clean**: Verifikasi TypeScript strict mode 0 error dan Rust compiler 0 warning.

---

## [1.8.3] - 2026-10-08

### 🐛 Perbaikan Bug & Peningkatan
- **Penyempurnaan Ekspor Video Vertikal 9:16**:
  - Mengoptimalkan komposisi overlay blur latar belakang untuk rasio video vertikal (TikTok/Instagram Reels).
  - Memperbaiki sinkronisasi buffer canvas saat pergantian kartu trade secara dinamis.
- **Structured Error Logging**:
  - Menstandarisasi katalog logging galat terstruktur untuk diagnostik performa jaringan exchange dan operasi sinkronisasi latar belakang.

---

## [1.8.2] - 2026-10-07

### 🐛 Perbaikan Bug
- **Deteksi Versi Aplikasi Dinamis (Single Source of Truth)**:
  - Memperbaiki pembacaan versi aplikasi backend Rust pada `get_app_version` dan `check_for_updates` yang sebelumnya di-hardcode ke konstanta statis lama (`1.7.4`).
  - Mengintegrasikan `tauri::AppHandle` (`app.package_info().version`) agar nomor versi runtime selalu diambil secara dinamis dari `tauri.conf.json`.
  - Mengeliminasi false positive notifikasi pembaruan *"Versi Baru Tersedia: v1.8.1 (Versi Anda saat ini: v1.7.4)"* pada pengguna yang telah menginstal biner terbaru.
- **Penyelarasan Teks Jaminan Keamanan**:
  - Memperbarui teks jaminan privasi pada antarmuka *Tentang Aplikasi* agar mencerminkan enkripsi native Rust AES-256-GCM lokal.

---

## [1.8.1] - 2026-10-07

### 🚀 Fitur Baru
- **Mekanisme Pemulihan Cadangan Data (Restore Backup)**:
  - Mengimplementasikan engine pemulihan data transaksi dan tangkapan layar (*screenshots*) dari folder cadangan lokal.
  - Mendukung pemulihan fisik database SQLite menggunakan SQLite Online Backup API (`rusqlite::backup::Backup`), menjamin keutuhan data, transaksi aman, dan kompatibilitas WAL mode.
  - Menjalankan migrasi skema database secara otomatis pasca-restore agar cadangan dari versi lawas langsung kompatibel dengan versi terbaru.
  - Fallback otomatis ke snapshot JSON (`trading-journal-*.json`) jika file database fisik tidak ditemukan.
  - Menyalin seluruh file screenshot dari folder `screenshots/` ke penyimpanan lokal aplikasi.
- **Peningkatan Antarmuka Backup & Restore**:
  - Menambahkan tombol "📥 Pulihkan dari Folder Ini" (1-klik dari folder cadangan aktif) dan "📂 Pulihkan Folder Lain…" di pengaturan cadangan.
  - Dilengkapi dialog konfirmasi keamanan serta umpan balik status hasil pemulihan (jumlah trade dan screenshot yang dipulihkan).
- **Pembaruan Landing Page Statis Tanpa Versi**:
  - Menghapus penyebutan nomor versi statis pada landing page (`docs/index.html`) sehingga seluruh tombol unduhan dan teks fitur selalu dinamis dan mengarah ke rilis terbaru tanpa perlu pembaruan manual setiap rilis.

---

## [1.8.0] - 2026-10-07

### 🚀 Perubahan Arsitektur Utama
- **Migrasi Tauri v2**: Seluruh infrastruktur *backend* (Node.js/Electron) telah ditulis ulang menggunakan **Tauri v2** dengan bahasa **Rust**. Aplikasi kini berjalan secara *native* dengan performa jauh lebih cepat, konsumsi memori minimal (sekitar ~30-50MB RAM saat diam), dan ukuran *installer* menyusut drastis.
- **Pembersihan Dependensi**: Menghapus ratusan modul Node.js yang berkaitan dengan Electron (termasuk Chromium renderer mandiri). Proses I/O, SQLite, Kriptografi DPAPI (Keytar), AI, hingga *Remuxing* Video MP4 kini ditangani menggunakan pustaka native Rust (seperti `rusqlite`, `reqwest`, `keyring`).

### 🛠️ Peningkatan & Optimasi
- **Zero-Node.js di Produksi**: Aplikasi akhir kini sepenuhnya terkompilasi dalam satu biner mandiri yang memanfaatkan Webview OS bawaan (*WebView2* di Windows, *WebKit* di macOS/Linux).
- **Rilis Otomatis Multi-Platform**: Skrip build CI/CD sekarang menggunakan Tauri Action (`@tauri-apps/tauri-action`) untuk mengkompilasi target Windows, macOS, dan Linux secara bersamaan via GitHub Actions.

---

## [1.7.4] - 2026-10-06

### 🚀 Fitur Baru & Peningkatan
- **Mode Sembunyikan PnL (Privacy Mode)**:
  - Menambahkan opsi privasi untuk menyembunyikan nominal Profit/Loss (PnL) pada pratinjau dan ekspor gambar/video.
  - Nilai PnL akan disamarkan menjadi "••••" saat mode ini aktif.
  - Implementasi meliputi pengaturan UI, pratinjau kartu PnL, dan penyimpanan konfigurasi lokal.

### 🐛 Perbaikan Bug & Optimasi
- **Stabilitas Grafik (EquityChart)**:
  - Mengimplementasikan sanitasi data pada grafik untuk membuang duplikat timestamp dan nilai tidak valid yang menyebabkan kerusakan (`Value is null`) pada library `lightweight-charts`.
- **Generator Caption & Tag SEO**:
  - Memperbarui sistem pembuatan hashtag menjadi maksimal 5 tag untuk mengurangi kepadatan teks.
  - Menyertakan tag wajib `#DYOR` serta `#notfinancialadvice` di setiap templat caption sosial.

---

## [1.7.3] - 2026-10-05

### 🐛 Perbaikan Bug & Optimasi Render Video
- **Eliminasi Kedipan Gelap / Flickering ("LAP-LAP") pada Ekspor Video MP4**:
  - Mengatasi kedipan gelap (frame tidak termuat/hitam) saat mengekspor kartu PnL dengan wallpaper video bergerak pada rasio 9:16 TikTok maupun rasio asli.
  - Menghapus pembatasan *premature timeout* 35ms yang memotong proses *decoding* video Chromium di tengah jalan, menggantinya dengan sinkronisasi deterministik event `seeked` resmi W3C beserta *safety timeout* proporsional (800ms).
  - Mengimplementasikan sistem pertahanan *Defensive Last-Frame Cache* (`lastValidBgCanvasRef`) pada kanvas kartu dan modul komposisi frame blur 9:16 (`share-frame.ts`), memastikan frame valid sebelumnya dipertahankan jika GPU menunda decoding sehingga tidak ada frame hitam yang terselip sama sekali.
  - Mempertahankan keutuhan penuh pipa ekspor audio latar belakang dan remuxing MP4 tanpa gangguan.

---

## [1.7.2] - 2026-10-05

### 🚀 Fitur Baru & Peningkatan Audio-Visual
- **Ekspor Audio Video Latar Belakang (Audio Muxing Pipeline)**:
  - Menyertakan trek audio dari wallpaper video kustom (MP4/WebM) ke dalam berkas MP4 hasil ekspor secara otomatis via FFmpeg remuxing di Node.js Main Process.
  - Membantu konten kreator dan trader mengekspor klip PnL lengkap dengan musik latar atau efek suara wallpaper tanpa bisu.
  - Perlindungan pemetaan trek audio opsional (`-map 1:a:0?`) sehingga video latar tanpa suara tetap terekspor secara mulus tanpa kegagalan.

### 🐛 Perbaikan Bug
- **Sinkronisasi Frame-Accurate Deterministik Audio & Visual**:
  - Mengatasi masalah *audio-visual desync* / *drift* di pertengahan hingga akhir video yang sebelumnya terjadi karena pemutaran video latar secara *wall-clock* (`vid.play()`) tidak sejalan dengan waktu virtual kanvas.
  - Menambahkan `FrameRenderContext` pada engine ekspor deterministik untuk mengontrol posisi video latar secara presisi per frame: `(i / fps) % vid.duration` dengan sinkronisasi event `seeked`.
- **Dekode Data URL Mandiri & Kelonggaran CSP**:
  - Mengimplementasikan `mediaUrlToBytes` yang mendekode payload base64 secara mandiri di memori tanpa bergantung pada network fetch Chromium yang sebelumnya diblokir oleh aturan ketat CSP `connect-src`.
  - Memperbarui direktif `connect-src` di `index.html` dengan menyertakan skema `data:` dan `blob:` untuk keandalan jangka panjang.
- **Penyelarasan Tipe IPC & Penanganan Safe-Access Array**:
  - Menyelaraskan kontrak antarmuka `remuxVideoMp4` di `ipc-contract.ts` dan `preload.ts` agar mendukung transmisi buffer audio sekunder opsional.
  - Menangani strict checking `noUncheckedIndexedAccess` pada TypedArray Float32 di modul ekspor video.

---

## [1.7.1] - 2026-10-05

### 🐛 Perbaikan Bug & Peningkatan Kompatibilitas Media Sosial
- **Lossless MP4 +faststart Remuxing (Solusi Video Terbaca 3 Detik di TikTok)**:
  - Mengatasi masalah video hasil ekspor yang dipotong menjadi 3 detik saat diunggah ke TikTok akibat struktur *Fragmented MP4 (fMP4)* bawaan Chromium `MediaRecorder` yang memiliki durasi header `0` dan fragmen awal berdurasi ~3.42 detik.
  - Mengintegrasikan modul background remuxer via IPC Node.js Main Process (`ffmpeg -c copy -movflags +faststart`) yang secara otomatis menyatukan fragmen fMP4 menjadi Standard Linear MP4 dengan atom `moov` utuh di awal berkas.
  - Proses berjalan instan (~50ms) secara *lossless* tanpa re-encode (kualitas dan frame rate 100% terjaga) sebelum berkas diunduh.
  - Menyertakan *defensive cleanup* berkas sementara dan *graceful fallback* jika sistem tidak memiliki enkoder eksternal.

---

## [1.7.0] - 2026-10-05

### 🚀 Fitur Baru
- **Format Frame Portrait 9:16 (Siap TikTok, Instagram Reels, & YouTube Shorts)**:
  - Opsi ekspor kartu PnL dalam kanvas portrait vertikal 1080×1920 yang dirancang khusus untuk platform media sosial tanpa terpotong (*anti-crop*).
  - Latar belakang blur adaptif dinamis dengan pilihan sumber: blur dari kartu PnL (`card-blur`), blur dari video/gambar wallpaper kustom (`wallpaper-blur`), atau warna solid minimalis (`solid`).
  - Safe-zone cerdas untuk antarmuka TikTok (Top HUD profil & Bottom HUD deskripsi/audio) memastikan teks metrik trade tetap terbaca jelas di tengah layar.
- **Generator Caption Otomatis (Caption Maker) Ramah SEO Media Sosial**:
  - Panel pembuatan caption otomatis langsung di modal Share PnL berbasis data riil transaksi (Simbol, Posisi Long/Short, PnL, ROI, R-Multiple, Durasi Holding, Setup, Rating Eksekusi, dan Emosi).
  - Pembedaan narasi cerdas antara skenario Menang (fokus pada disiplin eksekusi, RR, dan edukasi) dan Kalah (evaluasi objektif, pengendalian risiko, dan refleksi psikologis).
  - Dilengkapi rekomendasi tagar SEO relevan (#tradingjournal, #kripto, #cryptoindonesia, dll) dan tombol salin caption ke clipboard sekali klik.
- **Pengaturan Latar Belakang & Dimming Inline di Modal Share PnL**:
  - Kontrol intensitas peredupan wallpaper (*dimming* 0–95%) dan arah gradien pencahayaan (*Top-Right*, *Uniform*, *Bottom-Left*, dll) langsung dari modal Share PnL tanpa perlu navigasi ke halaman Settings.
  - Kemudahan mengganti atau menghapus wallpaper kustom secara instan langsung dari bilah kontrol modal.
- **Opsi Durasi Fleksibel untuk Ekspor Video**:
  - Pilihan durasi perekaman video: 15 Detik, 30 Detik, 60 Detik, serta opsi pintar **Sesuai Durasi Sumber** yang otomatis menyesuaikan panjang rekaman dengan durasi video wallpaper (misal 63 detik) hingga 5 menit.

### 🐛 Perbaikan Bug & Peningkatan Kualitas
- **Dual-Clock Rendering Engine (Solusi Video Freeze Detik 14/15)**:
  - Mengatasi masalah video hasil ekspor membeku di detik ke-14/15 akibat *background throttling* agresif oleh Chromium/Electron saat jendela kehilangan fokus.
  - Mengimplementasikan Dual-Clock Engine yang menggabungkan `requestAnimationFrame` dengan fallback timer presisi tinggi `setTimeout`, menjamin perekaman kanvas video tetap berjalan mulus meskipun jendela aplikasi diminimalkan.
  - Pemanggilan deterministik `videoTrack.requestFrame()` pada setiap frame yang digambar untuk mencegah *clock desync* antara trek audio dan video.
  - Peningkatan interval timeslice `MediaRecorder` ke 1000ms dan pembatasan frekuensi pelaporan progress UI (200ms *throttle*) guna mengurangi beban komputasi *main thread* secara drastis.
- **Continuous Background Video Playback Guard**:
  - Penjaga otomatis yang memastikan video latar belakang tetap diputar tanpa jeda selama proses perekaman kanvas berlangsung.

---

## [1.6.0] - 2026-10-01

### 🚀 Fitur Baru
- **Analytics VS ROI BTC (Alpha Benchmark)**:
  - Bandingkan performa return portofolio trading Anda langsung terhadap strategi *Buy & Hold* Bitcoin (BTC) pada rentang waktu trading yang sama secara objektif (*apple-to-apple*).
  - Penarikan data kline historis harian BTCUSDT otomatis via IPC Node.js Main Process dengan ketahanan failover 4 tingkat (Binance Spot &rarr; Binance Vision &rarr; Kraken &rarr; CoinGecko) yang kebal terhadap pembatasan CSP Chromium dan blokir ISP.
  - Grafik garis ganda *Equity Curve* terformat persentase (Portfolio % vs BTC %) dengan indikator status performa dinamis (*Outperformed BTC* / *Alpha Positif*).
- **Video Wallpaper & Ekspor Video HQ (MP4 / WebM)**:
  - Dukungan latar belakang wallpaper animasi video kustom (MP4 / WebM hingga 25MB) pada kartu Share PnL dengan pemutaran otomatis (*looping*).
  - Perekaman animasi kartu secara mulus langsung dari HTML5 Canvas menggunakan MediaRecorder API ke berkas video resolusi tinggi TrueColor tanpa *color banding* untuk postingan media sosial.
- **Ekspor GIF Animasi Offline (Pure TypeScript GIF89a)**:
  - Fitur ekspor kartu Share PnL berlatar video menjadi GIF animasi mandiri secara offline dengan kompresi LZW murni tanpa dependensi library C++ atau native node-gyp.
- **Background Dimming Gradient Terarah**:
  - Kontrol kepekatan dan arah gradien pencahayaan kartu Share PnL (Top-Right ala bursa kripto tier-1, Top-Bottom, Left-Right, Radial Glow, dan Flat Dimming) dengan pratinjau instan di Settings dan Modal Ekspor.
- **Kustomisasi Tema Warna Penuh & Template Kartu**:
  - Kebebasan penuh merancang, memberi nama, dan menyimpan skema warna aplikasi (aksen utama, profit hijau, loss merah, latar belakang, dan permukaan kartu) yang diinjeksi seketika ke variabel CSS root tanpa *reload*.
  - Generator skema warna kartu Share PnL mandiri dengan color picker interaktif untuk gradien background awal/akhir, warna aksen, dan border kartu.
- **Dukungan Input Desimal Natural Rencana Risiko**:
  - Peningkatan kontrol `NumberInput` di formulir rencana risiko trade agar menerima angka berkoma atau bertitik (misal `14.05` atau `0.5%`) secara responsif tanpa menghapus posisi kursor.

### 🐛 Perbaikan Bug & Peningkatan Kualitas
- **Bypass CSP IPC Outbound**:
  - Mengalihkan pengambilan harga benchmark BTC dari Renderer Process ke Node.js Main Process via channel IPC `btc:klines` untuk mengatasi error koneksi akibat Content Security Policy ketat.
- **Pratinjau Responsif Kartu di Settings**:
  - Memperbaiki tata letak kartu pratinjau di halaman Settings agar tidak terpotong vertikal/horizontal pada layar resolusi standar.
- **Pembersihan & Idempotensi Tipe Media Storage**:
  - Memperbaiki penanganan resolusi tipe media saat menyimpan wallpaper kustom ke `localStorage` untuk mencegah error tipe data `undefined`.

---

## [1.5.3] - 2026-09-25

### 🚀 Fitur Baru
- **Metrik Kuantitatif & Manajemen Risiko Profesional**:
  - Menghadirkan kalkulasi murni metrik risiko kuantitatif: **Total R** (akumulasi kelipatan risiko), **Expectancy R** (nilai harapan matematis per trade dalam satuan R), **Recovery Factor** (rasio pemulihan laba bersih terhadap *Max Drawdown* nominal), serta **Max Consecutive Streak** (rekor kemenangan dan kekalahan beruntun).
  - Integrasi panel grid metrik kuantitatif di **Dashboard** (sejajar di bawah drawdown) dan **Analytics** (tersinkronisasi secara dinamis dengan filter rentang waktu dan exchange).
- **Studio Share Analytics dengan Bento Grid 8-Slot**:
  - Pembaruan tata letak kartu analitik pamer performa dengan arsitektur **8-Bento Grid** modern yang rapi dan padat informasi: Win Rate, Total PnL, Profit Factor, Total Trades, Total R, Recovery Factor, Max Streak, dan Expectancy R.
  - Kompatibel dengan semua preset rasio (16:9 Landscape, 1:1 Square, 4:5 Feed).

### 🐛 Perbaikan Bug & Peningkatan Kualitas Visual
- **Penyelarasan Presisi Canvas 2x Retina & Pratinjau DOM**:
  - Memperbaiki proporsi grafik kurva ekuitas (ditingkatkan menjadi 320px pada rasio 4:5 vertikal) untuk menghilangkan celah kosong (*empty gap*) di bawah kartu.
  - Menjamin hasil gambar ekspor PNG dan salin ke clipboard memiliki tata letak yang 100% identik dan kembar dengan pratinjau antarmuka (*What You See Is What You Get*).
- **Pembersihan Residu Exchange pada Modal Share Analytics**:
  - Menghapus kontrol pemilih exchange yang tidak relevan pada modal analitik portofolio umum, mencegah munculnya placeholder logo exchange yang membingungkan.
- **Hardening Privasi Finansial**:
  - Penyamaran nominal PnL (*privacy mode*) kini diterapkan secara konsisten pada seluruh slot kartu performa saat opsi sensor aktif.

---

## [1.5.2] - 2026-09-23

### 🐛 Perbaikan Bug & Peningkatan Stabilitas
- **Ketahanan Runner Migrasi SQLite (Idempotent & Self-Healing)**:
  - Memperbaiki eksekusi migrasi skema database agar secara otomatis mendeteksi dan mengabaikan error `duplicate column name` saat menambahkan kolom baru (`raw_payload`, `positions_synced`, `fills_synced`, `funding_synced`).
  - Mencegah *silent crash* dan kegagalan startup pada pengguna Windows yang memperbarui dari versi sebelumnya.
- **Startup Error Guard & Native OS Dialog**:
  - Menambahkan penanganan error fatal saat pembukaan aplikasi menggunakan dialog native OS (`dialog.showErrorBox`).
  - Menghilangkan fenomena *silent ghost crash* di Windows dengan menampilkan pesan diagnostik yang jelas, jaminan integritas data pengguna, dan lokasi berkas log jika inisialisasi lingkungan bermasalah.
- **Resolusi Path Log Dini**:
  - Menata urutan inisialisasi identitas aplikasi (`app.setName('nitirekso')`) di Main Process sebelum pemanggilan modul logging dini.
  - Memastikan seluruh log startup langsung mengarah ke `%APPDATA%\nitirekso\logs\app.log` dengan aman tanpa menunggu event `app.isReady()`.

---

## [1.5.1] - 2026-09-23

### 🐛 Perbaikan Bug & Peningkatan Stabilitas
- **Pemulihan Kolom Skema Sinkronisasi (Migrasi Database 006)**:
  - Mengembalikan kolom yang sempat terlewat pasca migrasi exchange baru: `trades.raw_payload`, `sync_state.positions_synced`, `sync_state.fills_synced`, dan `sync_state.funding_synced`.
  - Mencegah *silent error* dan *rollback* SQLite saat proses sinkronisasi menyimpan status riwayat trade.
- **Normalisasi Mapping & Penentuan Harga Bitunix Futures**:
  - Memperbaiki parsing arah posisi (`side`) Bitunix agar mendukung nilai `BUY`/`SELL` di samping `LONG`/`SHORT`.
  - Memperbaiki pemetaan harga eksekusi fill untuk order bertipe `MARKET` (mengambil `avgPrice` sebelum `price`) sehingga harga entry/exit dan perhitungan PnL akurat serta tidak bernilai 0.
- **Peningkatan Observabilitas & Logging Sinkronisasi**:
  - Menambahkan logging diagnostik komprehensif pada level IPC dan engine sinkronisasi per-exchange.
  - Membungkus pembaruan `sync_state` dalam blok penanganan error khusus agar kegagalan parsial tetap melaporkan alasan error secara transparan ke user interface dan log file.

---

## [1.5.0] - 2026-09-23

### 🚀 Fitur Baru
- **Dukungan 3 Exchange Baru (Bybit, Binance, BingX)**:
  - Integrasi adapter read-only CCXT untuk **Bybit** (Linear Futures V5), **Binance** (USDT-M Futures), dan **BingX** (Swap Perpetual).
  - Penarikan riwayat posisi tertutup, trade fills, realized PnL bersih, biaya transaksi, funding rate/fee, dan saldo margin futures secara otomatis.
  - Migrasi skema database SQLite (`005_add_exchanges.sql`) yang memperluas batasan exchange pada tabel `trades` dan `sync_state`.
  - Panduan interaktif dan form kredensial aman di halaman Settings untuk kelima exchange dengan jaminan izin *read-only*.
- **Aset Logo Bawaan Exchange & Pengaturan Kode Referral**:
  - Pustaka logo resmi exchange bawaan (`MEXC`, `Bitunix`, `Bybit`, `Binance`, `BingX`) kini terintegrasi langsung di aplikasi tanpa perlu unggah manual.
  - Form pengaturan referral per-exchange yang intuitif di menu Settings: pengguna cukup mengisi kode referral exchange masing-masing.
  - Logo resmi exchange dan badge kode referral otomatis terpampang di kartu visual Share PnL sesuai exchange asal trade.
- **Watermark Logo nitirekso di Share PnL**:
  - Rendering ikon logo resmi nitirekso di pojok kanan bawah kartu Share PnL, berdampingan dengan tipografi *"nitirekso Trading Journal"*, baik pada pratinjau DOM maupun ekspor Canvas resolusi tinggi Retina 2x.
- **Unifikasi Sinkronisasi Trade & Saldo (Unified Sync UX)**:
  - Menyatukan alur sinkronisasi data transaksi dan saldo exchange menjadi satu aksi terpadu (`window.api.runSync()`), menghilangkan kebingungan pemisahan UI/UX "Sync Now" dan "Sinkron Saldo".
  - Tombol pada widget saldo diubah menjadi *"↻ Sinkron Sekarang"*, memicu pembaruan menyeluruh untuk trade dan saldo akun sekaligus.
  - Sistem *event bus* global (`app:sync-complete`) memastikan widget saldo dan daftar trade selalu ter-refresh bersamaan dari tombol mana pun yang diklik (sidebar, dashboard, atau settings).
  - Chip rincian saldo akun kini merender dinamis seluruh exchange yang terkonfigurasi lengkap dengan logo dan ketersediaan margin.

### 🐛 Perbaikan Bug
- **Interaksi Pemilihan Tag Emosi di Trade Editor**:
  - Memperbaiki bug form reset yang menyebabkan badge emosi terkunci setelah dipilih.
  - Pilihan tag emosi kini bersifat toggle (klik ulang untuk membatalkan) dan disediakan tombol pembersih tag emosi.

---

## [1.4.0] - 2026-09-22

### 🚀 Fitur Baru
- **Menu & Halaman About Komprehensif**:
  - Identitas aplikasi dan nomor versi dinamis melalui IPC `getAppVersion`.
  - Pemeriksa pembaruan otomatis via IPC `checkForUpdates` langsung ke GitHub Releases API dengan pratinjau changelog rilis terbaru.
  - Tautan langsung ke repositori GitHub proyek.
  - Kartu donasi kopi via Saweria (`https://saweria.co/arthex1204`) dengan QR visual dan tombol buka di browser eksternal.
  - Tombol cepat donasi *"☕ Beliin Aku Kopi"* di footer navigasi sidebar `AppShell`.
  - Jaminan privasi 100% lokal (*zero telemetry, zero tracking*).
  - Pintasan keyboard global `Ctrl+1` s.d. `Ctrl+6` untuk navigasi cepat antar halaman.
- **Preset Periode Cepat di Halaman Analytics**:
  - Filter rentang waktu instan: Hari Ini, 7 Hari Terakhir, 30 Hari Terakhir, Bulan Ini, Bulan Lalu, dan Semua Periode.
  - Tampilan ringkasan statistik dan badge tanggal aktif yang dinamis.
  - Label periode otomatis terintegrasi dan dikirim ke kartu ekspor Share Analytics.
- **Modernisasi Share Analytics (Paritas Penuh dengan Share PnL)**:
  - 6 Preset tema visual bawaan (*Default Pro, Neon Cyber, Minimal Light, Sunset Orange, Obsidian Gold, Pastel Mint*).
  - Fitur simpan kombinasi kustom sebagai template pribadi dan hapus template.
  - Galeri gambar latar (*wallpaper*) multi-background serta dukungan unggah gambar lokal.
  - Pengalih rasio aspek fleksibel: 16:9 (Landscape), 1:1 (Square), dan 4:5 (Feed/Story).
  - Slot input kutipan / catatan evaluasi trader.
  - Render canvas resolusi tinggi Retina 2x untuk hasil ekspor tajam tanpa blur.
  - Integrasi salin clipboard, simpan PNG, dan bagikan langsung ke X (Twitter).

### 🐛 Perbaikan Bug & Peningkatan UX
- **Perbaikan Berbagi ke X (Twitter)**:
  - Memperbaiki kegagalan pembukaan URL Twitter pada modal Share PnL dan Share Analytics akibat pembatasan sandbox Electron. Menggunakan IPC handler `openExternalUrl` berbasis `shell.openExternal` dengan validasi aman skema URL.
- **Kejelasan UI/UX Indikator Skema Warna vs Wallpaper**:
  - Tombol skema warna kini tetap menampilkan *ring highlight* aktif dan badge `(Aksen)` / `✓` meskipun wallpaper latar sedang menyala.
  - Menambahkan tombol **"Warna Tema Polos"** untuk mempermudah mengembalikan latar ke gradien tema asli.
  - Menambahkan tip panduan kontekstual di studio kustomisasi.
- **Instalasi & Eksekusi Tanpa Run as Administrator**:
  - Mengubah konfigurasi NSIS pada `electron-builder.yml` (`perMachine: false`, `allowElevation: false`, `requestedExecutionLevel: asInvoker`) sehingga installer dan aplikasi berjalan normal pada ruang pengguna (`%LOCALAPPDATA%\Programs`) tanpa perlu meminta hak akses Administrator / UAC prompt saat dibuka pertama kali.

---

## [1.3.0] - 2026-09-20

### 🚀 Rebranding Menyeluruh & Ekosistem nitirekso
- **Identitas Baru nitirekso (ꦤꦶꦠꦶꦫꦼꦏ꧀ꦱ)**:
  - *"Niti Transaksi, Rekso Evaluasi"* — pembaruan filosofi nama, logo resmi, dan aset ikon aplikasi desktop (`build/icon.ico` & `build/icon.png`).
  - Pembaruan remote URL dan referensi repositori ke `KaleksananBarqi/nitirekso`.

### 🖼️ Showcase Galeri Interaktif & Tangkapan Layar
- **Section Showcase Interaktif di Landing Page**:
  - Penambahan galeri showcase `#showcase` di `docs/index.html` dengan tab switcher instan (Trade Log, Jurnal & SOP, Kartu PnL Flex, Studio Kustomisasi).
  - Tampilan mockup frame jendela desktop gelap dengan lampu kontrol macOS dan info bar fitur interaktif.
- **Tangkapan Layar Resolusi Tinggi di README**:
  - Tabel preview 2x2 komprehensif menampilkan fungsionalitas Trade Log, Jurnal Evaluasi, Kartu Pamer PnL Flex, dan Studio Kustomisasi.
- **Perbaikan Git Tracking Aset Dokumentasi**:
  - Whitelist folder `docs/assets/screenshots/` di `.gitignore` dan normalisasi berkas screenshot ke nama kebab-case.

### ⚙️ Automasi CI/CD & Rilis Multi-Platform (Windows, macOS, Linux)
- **Workflow Rilis Matriks Otomatis (`.github/workflows/release.yml`)**:
  - Trigger otomatis saat push tag versi (`v*`) dan trigger manual (`workflow_dispatch`).
  - Quality Gate: verifikasi typecheck TypeScript otomatis sebelum build di setiap runner.
  - **Dukungan Tiga Platform Utama**:
    - **Windows**: Installer mandiri NSIS (`nitirekso-Setup-<version>.exe`) di runner `windows-latest`.
    - **macOS**: Paket DMG dan ZIP (`nitirekso-<version>-mac-arm64.dmg`, `nitirekso-<version>-mac-x64.dmg`, `.zip`) untuk Apple Silicon (M1/M2/M3/M4) dan Intel di runner `macos-latest`.
    - **Linux**: Paket AppImage portabel dan berkas instalasi Debian/Ubuntu (`nitirekso-<version>-linux-x64.AppImage`, `nitirekso-<version>-linux-x64.deb`) di runner `ubuntu-latest`.
  - Ekstraksi catatan rilis otomatis dari `CHANGELOG.md` menggunakan skrip `scripts/extract-release-notes.cjs`.
  - Agregasi seluruh binary installer dan publikasi rilis idempotent dengan flag `--clobber`.

---

## [1.2.1] - 2026-09-20

### 🚀 Fitur Baru & Peningkatan Branding Share PnL
- **Kustomisasi Logo Exchange & Kode Referral per Exchange**:
  - Dukungan unggah logo kustom (PNG transparan disarankan, JPG, SVG, WebP) terpisah untuk masing-masing exchange (**MEXC** & **Bitunix**).
  - Slot input kode referral khusus untuk MEXC dan Bitunix di menu Settings.
  - Tampilan badge `Ref: [KODE]` beraksen biru langit (`#38bdf8`) presisi di bawah logo exchange pada kartu pamer PnL, baik di HTML live preview maupun Canvas export HQ (1080px).
  - Kalkulasi tinggi header Canvas dinamis (`headerH`) otomatis menyesuaikan saat kode referral aktif untuk memastikan tidak ada tabrakan layout dengan teks Symbol / Direction.
- **Kustomisasi Judul Brand Utama & Sub-label Badge**:
  - Pengguna bebas mengatur teks brand utama (default: `"SHARENYA"`) dan sub-label badge (default: `"JOURNAL"`) langsung dari Pengaturan.
  - Pengukuran lebar teks dinamis (`ctx.measureText`) pada Canvas menjamin badge sub-label bergeser secara rapi dan proporsional mengikuti panjang judul brand.
- **Penyederhanaan Pilihan Exchange (Fokus MEXC & Bitunix)**:
  - Opsi exchange dikunci secara ketat hanya untuk MEXC dan Bitunix sesuai kapabilitas sinkronisasi saat ini.
- **Kustomisasi Avatar, Wallpaper Transparan/Kustom & Teks Adaptif**:
  - Pengaturan avatar trader dan handle tersimpan terpusat di Settings.
  - Fitur unggah custom image background dengan slider peredupan (*dimming overlay* 0-100%).
  - Pilihan tema estetik termasuk *Glass Transparan* beraksen neon cyan/pink.
  - Opsi adaptif untuk menampilkan teks tesis dan review secara penuh tanpa terpotong (Auto-Flow Y Canvas).

---

## [1.2.0] - 2026-09-19

### 🚀 Fitur Baru
- **Sinkronisasi Saldo Real-Time dari Exchange**:
  - Dukungan penarikan saldo akun futures dari **MEXC** (via CCXT swap balance) dan **Bitunix** (via REST `/api/v1/futures/account`).
  - Skema database baru (Migrasi `004_account_balances.sql`) dan repository balance untuk menyimpan total ekuitas, free margin, used margin, dan unrealized PnL secara lokal.
  - Widget interaktif `AccountBalanceWidget` di Dashboard dengan status pembaruan real-time, chip rincian per exchange, dan tombol refresh instan.
- **Generator Kartu Pamer PnL + Tesis Tiap Trade (`SharePnlModal`)**:
  - Generator kartu visual performa beresolusi tinggi (Retina 2x) berbasis HTML5 Canvas native.
  - 5 Tema visual estetik: *Cyberpunk Neon*, *Obsidian Gold*, *Emerald Mint*, *Sunset Synth*, dan *Minimal Dark*.
  - 3 Format rasio: `1:1` (Square untuk IG/Telegram feed), `9:16` (Story/TikTok/Reels), dan `16:9` (Twitter/X landscape).
  - Tesis pre-trade & review post-trade terintegrasi dengan live text editor sebelum diekspor.
  - Pilihan logo exchange kustom: MEXC, Bitunix, Binance, Bybit, atau tanpa logo.
  - Aksi 1-klik: **Salin Gambar ke Clipboard** (langsung bisa Ctrl+V di chat/medsos) dan **Unduh PNG**.
  - Tombol **✨ Pamer** terintegrasi di Trade Log, Journal Entry, dan card Trade Terakhir di Dashboard.
- **Generator Kartu Pamer Full Analytics (`ShareAnalyticsModal`)**:
  - Kartu laporan performa komprehensif: Net PnL, Win Rate %, Visual Win/Loss Bar, Profit Factor, Expectancy, Total Trades, dan Max Drawdown.
  - Mini Kurva Equity Glowing neon dengan efek gradient visual.
  - **Mode Privasi**: Toggle untuk menyembunyikan nominal uang ($) sehingga user bisa pamer winrate dan rasio tanpa mengungkap besaran modal.
  - Tombol pintas **📊 Pamer Analytics** di header Dashboard dan Analytics.
- **Penyederhanaan Backup Google Drive (Dual-Mode)**:
  - **Mode 1 (Folder Lokal Google Drive — Rekomendasi/1-Klik)**: Cukup pilih folder Google Drive lokal (misal `G:\My Drive\TradingBackup`). Backup otomatis disalin dan disinkronkan oleh Google Drive for Desktop **tanpa perlu API key / GCP project sama sekali**.
  - **Mode 2 (Cloud OAuth Direct)**: Form input Google OAuth Client ID terintegrasi langsung di UI Settings tanpa perlu edit file `.env` atau restart app.

### 🛡️ Peningkatan & Perbaikan
- Penambahan komponen `Modal` reusable di `src/components/ui.tsx`.
- Pengujian otomatis menyeluruh: 267 dari 267 tes lulus 100% (`verify:fase1`, `verify:fase2`, `verify:fase3`, `verify:metrics`).
- Typecheck TypeScript bersih 0 error.

---

## [1.1.0] - 2026-09-19

### 🚀 Fitur Baru
- Lampirkan screenshot gambar pada catatan jurnal trade.
- Perhitungan rasio Risk:Reward (RR) Rencana otomatis dari Stop Loss dan Take Profit.
- Sistem kustom tagging multi-nilai dengan autocomplete dan chip tag.
- Ekspor jurnal ke format CSV (UTF-8 BOM), JSON, dan PDF.
- Backup Google Drive satu arah via OAuth 2.0 PKCE.
- Panel Wawasan AI berbasis OpenAI-compatible completions API untuk evaluasi psikologi dan kelemahan eksekusi.

---

## [1.0.3] - 2026-09-18
- Rilis baseline awal Trading Journal Otomatis (MEXC + Bitunix).
- Verifikasi 5 fase arsitektur dasar dan packaging installer desktop Windows NSIS.
