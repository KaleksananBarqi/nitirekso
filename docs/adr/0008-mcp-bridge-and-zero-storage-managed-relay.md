# 0008: MCP Bridge Tertanam di Proses Tauri, Isolasi Kredensial Mutlak, dan Managed Relay Zero-Storage

Status: accepted

Untuk memungkinkan harness AI lokal maupun cloud (seperti Antigravity, Claude Desktop, Cursor, dan Muse AI) membaca jurnal trading serta memperbarui catatan review `nitirekso` tanpa memaksa pengguna membuka terminal dan tanpa mengorbankan keamanan kredensial API bursa, kami menetapkan keputusan arsitektur berikut:

1. **MCP Core terpisah dari Transport di dalam proses Rust Tauri (Desktop-only):** Server `MCP Bridge` dijalankan langsung di dalam proses backend `src-tauri/` (dibatasi dengan `#[cfg(not(any(target_os = "android", target_os = "ios")))]`) sehingga berbagi `DbState` (SQLite WAL) dan `VaultState` yang sama. Mutasi jurnal melalui MCP otomatis tercatat ke **Sync Vault** dan memicu pembaruan UI secara real-time.
2. **Dua transport di atas satu MCP Core (Local Streamable HTTP + Outbound WebSocket Managed Relay):** Transport lokal mengikat ketat ke `127.0.0.1:<port>/mcp` (default `47850`). Untuk akses dari luar LAN tanpa terminal maupun port-forwarding router, aplikasi membuka koneksi outbound WebSocket ke **Managed Relay** berbasis Cloudflare Workers + SQLite-backed Durable Objects (memanfaatkan WebSocket Hibernation agar biaya idle nol dan kompatibel dengan paket gratis), disertai opsi **Custom Relay URL** agar pengguna dapat melakukan *self-host*.
3. **Hard Allowlist di level modul Rust & Zero-Leakage Guarantee:** Modul `src-tauri/src/mcp/` secara struktural tidak mengimpor modul `credentials`, `ai`, `backup`, `vault` secrets, maupun `settings` mentah. Kredensial API CEX (`exchange:*`), kunci AI (`ai_openai`), dan materi kunci **Vault Passphrase** mustahil diakses melalui MCP. Seluruh path file lokal (`screenshotPath`) selalu disamarkan menjadi boolean `hasScreenshot`.
4. **Keamanan Default Ketat (Privacy-First & Read-Only):** `MCP Bridge` nonaktif secara default (`OFF`). Saat diaktifkan, mode bawaan adalah **Read-Only** dengan **Mode Privasi MCP** (menyembunyikan nominal USD, size, PnL, fee, dan saldo) aktif secara default (`ON`). Jika **Allow Journal Write** diaktifkan, MCP hanya menyediakan `update_trade_journal`, `create_review_document`, dan `update_review_document` sehingga penghapusan data dan pengubahan angka eksekusi hasil **Exchange Sync** tetap mustahil.
5. **Isolasi Konfigurasi Lokal Per Perangkat:** Token autentikasi 256-bit dan `relay_id` disimpan terenkripsi secara lokal per perangkat dan tidak pernah dikirim ke **Sync Vault** agar dua perangkat tidak saling berebut koneksi WebSocket dan rahasia token tidak keluar ke folder sinkronisasi.

## Considered Options

- **Binary MCP `stdio` terpisah yang membaca `trading-journal.sqlite` langsung:** Ditolak karena rawan konflik lock SQLite saat aplikasi aktif, melewati oplog **Sync Vault**, tidak memicu refresh UI otomatis, dan memaksa pengguna mengatur path binary secara manual.
- **Bundled `cloudflared` sidecar di dalam Tauri:** Ditolak sebagai mekanisme utama karena Quick Tunnel menghasilkan URL yang berubah setiap restart, Named Tunnel tetap mewajibkan akun Cloudflare, dan menambah ukuran installer 30-40 MB.
- **OAuth 2.1 penuh sejak v1:** Ditunda ke fase berikutnya karena membutuhkan layanan akun/consent terpusat di sisi relay; Static Bearer Token 256-bit dengan verifikasi hash ganda (`SHA-256` di edge + verifikasi lokal) sudah memenuhi kebutuhan keamanan tanpa menyimpan data akun pengguna di cloud.

## Consequences

- Pengguna desktop mendapatkan pengalaman 1-klik tanpa terminal untuk menghubungkan `nitirekso` ke harness AI lokal maupun luar LAN, dan akses otomatis mati total (`503 Offline`) begitu aplikasi ditutup.
- Prinsip *offline-first* dan *no-cloud-database* (ADR-0001, ADR-0003) tetap terjaga karena **Managed Relay** hanya bertindak sebagai pipa penerus JSON-RPC di RAM sementara (*zero-storage*).
- Jika suatu harness cloud di masa depan mewajibkan OAuth 2.1 Dynamic Client Registration, lapisan autentikasi di `mcp-relay/` dapat diperluas tanpa mengubah kontrak 10 tool di MCP Core.
