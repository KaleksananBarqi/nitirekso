# Rencana Implementasi: `MCP Bridge` & `Managed Relay` (Zero-Storage)

Dokumen ini adalah panduan eksekusi lengkap untuk membangun fitur **`MCP Bridge`** (server Model Context Protocol tertanam di desktop `nitirekso`) beserta **`Managed Relay`** berbasis Cloudflare Workers + Durable Objects agar harness AI lokal maupun luar LAN (seperti Antigravity, Claude Desktop, Cursor, dan Muse AI) dapat mengakses jurnal `nitirekso` saat aplikasi aktif tanpa terminal dan tanpa kebocoran kredensial API CEX.

## 0. Konteks, Dokumen Wajib Baca & Keputusan Hasil Grill

Sebelum mengubah kode apa pun, baca dokumen berikut:
1. [GLOSSARY.md](../../GLOSSARY.md): istilah kanonik **`MCP Bridge`**, **`Managed Relay`**, **`Mode Privasi MCP`**, `Exchange Sync`, `Local Cache`, `Sync Vault`, `Vault Passphrase`, `Neo-Quant Bento Shell`, `Arekan Localization`.
2. [AGENTS.md](../../AGENTS.md) & [DESIGN.md](../../DESIGN.md): aturan desain `nitirekso` (Neo-Quant Bento Shell, kontras WCAG 2.1 AA, `ToggleSwitch` modern, tanpa emoji dekoratif, tanpa karakter em dash `U+2014`, target sentuh `min-h-11`, navigasi keyboard pada `role="tablist"`).
3. [ADR-0002](../adr/0002-vault-passphrase-for-synced-credentials.md), [ADR-0005](../adr/0005-neo-quant-bento-shell-unified-themes-and-arekan-i18n.md), dan [ADR-0008](../adr/0008-mcp-bridge-and-zero-storage-managed-relay.md).

### Ringkasan Keputusan Hasil Grill (Q1-Q10, Terkunci)

- **Arsitektur 2-Transport di Atas 1 MCP Core (Q1):** Inti JSON-RPC MCP (`src-tauri/src/mcp/core.rs`) terpisah dari transport.
  - **Milestone 1:** Local Streamable HTTP (`http://127.0.0.1:47850/mcp`) + Tab Settings **MCP / AI Bridge** + Audit Log + Panduan Koneksi di Settings.
  - **Milestone 2:** `mcp-relay/` (Cloudflare Workers + Durable Objects) + Outbound WebSocket client di Rust + dukungan **Custom Relay URL** + Panduan Lengkap di `README.md` & `docs/guides/mcp-bridge.md`.
- **Autentikasi Remote (Q2):** Static Bearer Token 256-bit yang dibangkitkan secara lokal (zero akun user di Cloudflare), dilengkapi tombol *Copy*, *Rotate Token* 1 klik, dan *Kill Switch*. OAuth 2.1 disiapkan sebagai perluasan opsional jika kelak ada harness yang mewajibkannya.
- **Hard Allowlist & Anti-Bocor API CEX (Q3):**
  - Modul `src-tauri/src/mcp/` **dilarang mengimpor** `crate::credentials`, `crate::ai`, `crate::backup`, secret `crate::vault`, maupun `settings::get_all_settings`.
  - Default **Read-Only**. Jika **Allow Journal Write** diaktifkan, MCP hanya boleh memanggil `update_trade_journal`, `create_review_document`, dan `update_review_document`.
  - **Dilarang keras** mengekspos `delete_trade`, `delete_review_document`, `create_trade` manual, trigger **Exchange Sync**, atau mutasi field eksekusi `Trade` (`entry_price`, `exit_price`, `size`, `realized_pnl`, `fee_*`, `funding_fee`, `external_id`).
- **Model Operasional Managed Relay (Q4):** Kode Worker disimpan di `mcp-relay/` dalam repo ini (open-source), dideploy satu instance default dengan rate-limit per `relay_id`, plus field **Custom Relay URL** di Settings bagi pengguna yang ingin *self-host* di akun Cloudflare gratis miliknya sendiri.
- **Mode Privasi MCP Default `ON` (Q5 & Q7):**
  - Toggle **"Sembunyikan Nominal USD & Saldo (R-Multiple Only)"** menyala secara default (`ON`) dengan pemberitahuan jelas di Settings agar pengguna sadar dan bisa mematikannya bila ingin mengirim PnL/saldo penuh ke LLM.
  - Saat `ON`: `size`, `realizedPnl`, `feeOpen`, `feeClose`, `feeOpenMaker`, `feeCloseMaker`, `fundingFee`, `plannedRisk.riskAmount`, dan seluruh angka `get_balances` disamarkan (`null` / redacted). Harga pasar publik & rasio (`entryPrice`, `exitPrice`, `plannedStop`, `plannedTarget`, `plannedRr`, `leverage`, `rMultiple`) tetap dikirim.
  - Di semua mode (`ON` maupun `OFF`), `screenshotPath` lokal selalu diganti menjadi boolean `hasScreenshot` agar path sistem operasi tidak pernah bocor.
- **Katalog 10 Tool MCP v1 (Q6):**
  - **Read (7):** `list_trades`, `get_trade`, `get_trade_meta`, `get_performance_summary`, `get_balances`, `list_review_documents`, `get_review_document`.
  - **Write (3, gated oleh Allow Journal Write):** `update_trade_journal`, `create_review_document`, `update_review_document`.
- **UI Settings & Audit Log (Q8):** Tab baru **"MCP / AI Bridge"** di `src/routes/Settings.tsx` (Desktop-only, disembunyikan di Android) dengan seluruh toggle, copy config JSON 1 klik, panduan singkat di dalam Settings, dan audit log in-memory 50 panggilan terakhir.
- **Isolasi Konfigurasi Per Perangkat (Q9):** Token MCP (`mcp_auth_token`), `relay_id`, port, dan toggle MCP disimpan lokal per perangkat (token terenkripsi lokal, **tidak** dipancarkan ke **Sync Vault**).
- **Keamanan & Proteksi Kuota Edge `mcp-relay/` (Q10):** Handshake WebSocket hanya mengirim `SHA-256(auth_token)` (bukan token mentah), verifikasi ganda (edge + lokal), rate-limit `60 req/menit` per `relay_id`, batas body `256 KB`, timeout `25 detik`, dan WebSocket Hibernation penuh (`setWebSocketAutoResponse`).

### Guardrails Non-Negosiable
- **Desktop-Only Compilation Gate:** Seluruh dependensi HTTP/WebSocket server (`axum`, `tokio-tungstenite`, dll.) dan modul `src-tauri/src/mcp/` wajib berada di bawah `#[cfg(not(any(target_os = "android", target_os = "ios")))]` agar build Android APK tidak terganggu.
- **Arekan Localization:** Seluruh label, deskripsi, pesan status, dan teks panduan di Settings wajib tersedia dalam 3 bahasa (`jv` default, `id`, `en`) di `src/lib/i18n/index.ts`.
- **Anti-Slop UI:** Ikuti `DESIGN.md` (token semantik `--bg-shell`, `--card`, `--muted`, `--profit`, `--loss`, `tabular-nums` untuk port/timestamp/counter, tanpa hex hardcoded, tanpa emoji dekoratif, tanpa em dash `U+2014`).

---

## Milestone 1: MCP Core, Local Streamable HTTP & Settings UI

### Fase 1 - Backend Rust `src-tauri/src/mcp/` (Core, Security & Local HTTP)

**Tujuan:** Membangun MCP JSON-RPC 2.0 Core (spesifikasi MCP Streamable HTTP), 10 tool terisolasi, lapisan masking privasi, penyimpanan konfigurasi lokal terenkripsi, audit log in-memory, serta server HTTP lokal `127.0.0.1:<port>/mcp`.

#### Dependensi Desktop-Only (`src-tauri/Cargo.toml`)
Tambahkan di bawah `[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]`:
- `axum = "0.8"` (HTTP server + routing untuk `/mcp` dan `/health`)
- `tower-http = { version = "0.6", features = ["limit"] }` (batas body `256 KB`)
- `subtle = "2"` (perbandingan token constant-time anti timing-attack)

#### Struktur Modul Baru (`src-tauri/src/mcp/`)
- `src-tauri/src/mcp/mod.rs`: `McpRuntimeState` (dikelola via `app.manage(...)` di `src-tauri/src/lib.rs`), lifecycle start/stop server lokal & relay client, serta shutdown bersih saat aplikasi keluar.
- `src-tauri/src/mcp/config.rs`:
  - `McpLocalConfig`: `local_enabled` (default `false`), `port` (default `47850`), `remote_enabled` (default `false`), `relay_url` (default URL relay publik `nitirekso`), `custom_relay_url: Option<String>`, `relay_id` (UUID v4 lokal), `mask_usd` (default `true`), `allow_write` (default `false`).
  - Simpan konfigurasi non-rahasia di file lokal `<app_data_dir>/mcp-config.json` (bukan tabel `settings` yang tersinkron ke Sync Vault).
  - Simpan `mcp_auth_token` (32-byte random hex/base64url) terenkripsi AES-256-GCM lokal di `<app_data_dir>/mcp-token.bin` tanpa pernah memanggil `vault.emit_credential_if_connected`.
- `src-tauri/src/mcp/privacy.rs`:
  - DTO proyeksi khusus MCP (`McpTradeSummary`, `McpTradeDetail`, `McpBalance`, `McpPerformanceSummary`).
  - Fungsi transformasi deterministik yang:
    1. Selalu mengganti `screenshot_path` menjadi `has_screenshot: bool`.
    2. Saat `mask_usd == true`, menyetel `size`, `realized_pnl`, `fee_open`, `fee_close`, `fee_open_maker`, `fee_close_maker`, `funding_fee`, `planned_risk.risk_amount`, dan semua angka `AccountBalance` menjadi `None` (`null`), serta menambahkan flag `privacyMode: "r_multiple_only"` di payload respons agar LLM tahu angka USD memang sengaja disembunyikan.
- `src-tauri/src/mcp/tools.rs`:
  - Implementasi 10 tool MCP yang hanya memanggil `crate::db::repositories::{trades, reviews, balances}` dan (khusus mutasi) `VaultState` + `app_handle.emit("mcp:data-changed", ...)`:
    1. `list_trades` (argumen: `exchange`, `symbol`, `from`, `to`, `setupTag`, `limit` max 200 default 50, `offset`)
    2. `get_trade` (argumen: `id`)
    3. `get_trade_meta` (tanpa argumen: daftar simbol, setup tag, emotion tag, custom tag, checklist template, total trade)
    4. `get_performance_summary` (argumen filter seperti `list_trades`: mengembalikan `totalTrades`, `wins`, `losses`, `breakeven`, `winRate`, `totalR`, `avgR`, `expectancyR`, `bySetup`, `byEmotion`, `byGrade`, serta `netPnl`/`profitFactor` hanya jika `mask_usd == false`)
    5. `get_balances` (jika `mask_usd == true`, kembalikan daftar `exchange` + `asset` dengan nilai saldo `null` dan catatan `privacyMode: "r_multiple_only"`)
    6. `list_review_documents` (argumen opsional: `periodType`)
    7. `get_review_document` (argumen: `id`)
    8. `update_trade_journal` *(hanya jika `allow_write == true`)*: argumen `tradeId` + field opsional `setupTag`, `preTradeThesis`, `postTradeReview`, `emotionTag`, `executionGrade`, `tags`, `checklist`, `plannedRisk`. Mengambil trade eksisting dari DB, mempertahankan 100% struct `Trade` lama tanpa perubahan, lalu memperbarui bagian `journal` dan/atau `planned_risk` saja, kemudian memancarkan diff ke `VaultState` dan event `mcp:data-changed`.
    9. `create_review_document` *(hanya jika `allow_write == true`)*
    10. `update_review_document` *(hanya jika `allow_write == true`)*
- `src-tauri/src/mcp/core.rs`:
  - Dispatcher JSON-RPC 2.0 untuk protokol MCP (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`).
  - `tools/list` dinamis: jika `allow_write == false`, 3 tool write tidak diiklankan atau dikembalikan error `WriteDisabled` jika tetap dipanggil langsung.
- `src-tauri/src/mcp/audit.rs`:
  - Ring buffer in-memory (`VecDeque<McpAuditEntry>`, kapasitas 50 entri): `timestamp_ms`, `source` (`local` | `relay`), `tool_name`, `status` (`ok` | `denied` | `error`), `duration_ms`, `summary`.
  - Tidak menyimpan payload sensitif maupun token di audit log.
- `src-tauri/src/mcp/http_server.rs`:
  - Bind ketat ke `127.0.0.1:<port>`.
  - Endpoint `POST /mcp` (Streamable HTTP JSON-RPC) dan `GET /health` (status ringkas tanpa data jurnal).
  - Validasi wajib:
    - Tolak jika header `Host` bukan `127.0.0.1:<port>` atau `localhost:<port>`.
    - Tolak jika header `Origin` ada dan bukan origin lokal (anti DNS rebinding).
    - Verifikasi `Authorization: Bearer <token>` dengan perbandingan constant-time (`subtle::ConstantTimeEq`).
    - Batas ukuran body `256 KB`.
- `src-tauri/src/commands/mcp.rs`:
  - Command Tauri Desktop-only: `get_mcp_status`, `update_mcp_config`, `rotate_mcp_token`, `get_mcp_audit_logs`, `clear_mcp_audit_logs`.
  - Daftarkan di `src-tauri/src/commands/mod.rs` dan `tauri::generate_handler!` di `src-tauri/src/lib.rs` (dengan stub aman untuk target mobile).

#### Verifikasi Wajib Fase 1 (Unit & Security Tests di Rust)
1. **Security Negative Tests:**
   - Memanggil tool tidak terdaftar / `delete_trade` / `get_credentials` / `get_settings` -> ditolak `MethodNotFound` / `InvalidParams`.
   - Memanggil `update_trade_journal` saat `allow_write == false` -> ditolak `WriteDisabled` dan tercatat di audit log sebagai `denied`.
   - Memanggil `update_trade_journal` saat `allow_write == true` -> memverifikasi bahwa `entry_price`, `exit_price`, `size`, `realized_pnl`, `fee_open`, `fee_close`, `funding_fee`, dan `external_id` tidak berubah sedikit pun.
   - Verifikasi `mask_usd == true` (default) -> seluruh field nominal uang dan saldo bernilai `null`, sedangkan `rMultiple` dan `entryPrice`/`exitPrice` tetap utuh.
   - Verifikasi `screenshot_path` tidak pernah muncul sebagai string path di output JSON mana pun.
   - Verifikasi HTTP `127.0.0.1` menolak token salah (`401`), menolak `Origin: https://evil.example` (`403`), dan menolak body `> 256 KB` (`413`).
2. **Audit Statis:** Pastikan `grep -rn "crate::credentials\|crate::ai\|get_all_settings" src-tauri/src/mcp/` mengembalikan **0 hasil**.

---

### Fase 2 - IPC Frontend, Tab Settings `MCP / AI Bridge` & Panduan Koneksi di Settings

**Tujuan:** Menyediakan kontrol 1-klik yang ramah pengguna awam di Settings Desktop, lengkap dengan panduan koneksi interaktif dan audit log live.

#### File Baru & Modifikasi
- **Edit:** `src/lib/ipc/types.ts`, `src/lib/ipc/native-adapter.ts`, `src/lib/ipc/mock-adapter.ts` (kontrak `McpClient`: `getStatus`, `updateConfig`, `rotateToken`, `getAuditLogs`, `clearAuditLogs`).
- **Baru:** `src/components/McpBridgePanel.tsx`
- **Edit:** `src/routes/Settings.tsx` (tambah tab `'mcp'` di `SETTINGS_TABS` khusus saat `!isMobilePlatform()`).
- **Edit:** `src/App.tsx` (dengarkan event Tauri `mcp:data-changed` untuk memicu refresh data trades/reviews seperti `device-sync:updated`).
- **Edit:** `src/lib/i18n/index.ts` (tambahkan seluruh key `settings.mcp.*` untuk `jv`, `id`, `en`).

#### Tata Letak & Konten `McpBridgePanel.tsx` (Neo-Quant Bento Shell)
1. **Kartu Status & Kontrol Utama:**
   - Indikator status live: Local MCP (`Aktif di 127.0.0.1:47850` / `Nonaktif`) dan Remote Relay (`Tersambung` / `Menyambung Ulang` / `Nonaktif`).
   - Toggle **Aktifkan Local MCP** + input Port (`47850`).
   - Toggle **Aktifkan Remote MCP (Luar LAN / Managed Relay)** + bagian collapsible **Custom Relay URL** (dengan catatan bahwa URL default gratis & zero-storage).
2. **Kartu Privasi & Izin Akses (Dengan Penjelasan Transparan):**
   - Toggle **Sembunyikan Nominal USD & Saldo (R-Multiple Only)** *(default `ON`)* disertai keterangan jelas: *"Aktif secara bawaan agar saldo dan besar modal kamu tidak terkirim ke AI. Matikan hanya jika ingin AI menghitung PnL/fee dalam USD."*
   - Toggle **Izinkan Agen Menulis Jurnal & Review** *(default `OFF`)* disertai keterangan jelas bahwa angka eksekusi Exchange Sync dan hapus data tetap dikunci mati.
   - Banner keamanan permanen (tanpa emoji, gaya editorial): menegaskan bahwa **API Key CEX, kunci AI, dan Vault Passphrase tidak pernah dapat diakses oleh MCP**.
3. **Kartu Kredensial Koneksi & Panduan Siap-Pakai di Settings:**
   - Field **Endpoint URL** (Local & Remote) + **Bearer Token** (masked dengan tombol tampilkan/sembunyikan, *Copy*, dan **Putar Token / Rotate** 1 klik).
   - **Panel Panduan Koneksi Komplit (Tabbed / Accordion di dalam Settings):**
     - **Tab 1 - Harness Lokal (Antigravity, Cursor, Claude Desktop):** 3 langkah singkat + blok kode JSON siap-copy (otomatis mengisi port dan token aktif; menyertakan opsi Streamable HTTP langsung maupun fallback `npx mcp-remote` untuk client `stdio`).
     - **Tab 2 - Harness Cloud / Luar LAN (Muse AI & Remote MCP):** 3 langkah singkat (Nyalakan Remote MCP -> Copy URL Remote & Bearer Token -> Tempel ke menu Remote MCP di harness), lengkap dengan catatan bahwa koneksi otomatis mati saat `nitirekso` ditutup.
     - **Tab 3 - Daftar Kemampuan & Batasan:** Ringkasan 7 tool baca + 3 tool tulis agar user paham persis apa yang bisa diminta ke AI (mis. *"Evaluasi 20 trade terakhir yang grade C/D"*, *"Tulis review mingguan ke tab Review"*).
4. **Kartu Audit Log Live:**
   - Menampilkan 50 panggilan terakhir (`waktu`, badge sumber `Local`/`Relay`, nama tool, status `OK`/`Ditolak`/`Error`, durasi ms) + tombol Refresh & Bersihkan Log.

---

## Milestone 2: `Managed Relay` (Cloudflare Workers) & Outbound WebSocket Client

### Fase 3 - Cloudflare Worker Zero-Storage (`mcp-relay/`)

**Tujuan:** Membangun relay ringan di Cloudflare Workers + SQLite-backed Durable Objects (kompatibel penuh dengan Workers Free Plan) yang hanya meneruskan JSON-RPC tanpa menyimpan data jurnal.

#### File Baru (`mcp-relay/`)
- `mcp-relay/package.json` & `mcp-relay/tsconfig.json`
- `mcp-relay/wrangler.toml`:
  - Konfigurasi Worker + Durable Object binding `MCP_RELAY_DO` menggunakan `new_sqlite_classes = ["McpRelaySession"]` (wajib SQLite-backed agar masuk Free Plan).
- `mcp-relay/src/index.ts`:
  - Routing:
    - `GET /connect/:relayId` (WebSocket upgrade dari `nitirekso` desktop, membaca header `X-Nitirekso-Token-Hash` berisi `SHA-256(token)`).
    - `POST /r/:relayId/mcp` (Streamable HTTP request dari harness cloud seperti Muse AI, membawa `Authorization: Bearer <token>`).
    - `GET /health` (health check publik sederhana).
  - Validasi batas body `256 KB` di level Worker sebelum membangunkan Durable Object.
- `mcp-relay/src/relay-do.ts` (`McpRelaySession` Durable Object):
  - **WebSocket Hibernation API:** Gunakan `this.ctx.acceptWebSocket(server)` dan `this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))` agar objek tidur (`0 GB-s`) saat idle.
  - Simpan `tokenHash` pada WebSocket attachment (`ws.serializeAttachment({ tokenHash })`) sehingga tetap tersedia setelah hibernasi tanpa butuh query database berulang.
  - **Verifikasi Hash di Edge:** Saat `POST /r/:relayId/mcp` masuk, hitung `SHA-256` dari Bearer token yang masuk dan bandingkan secara constant-time dengan `tokenHash` milik WebSocket aktif. Jika tidak cocok -> balas `401 Unauthorized` langsung di edge.
  - **Offline Fast-Fail:** Jika tidak ada WebSocket desktop yang aktif -> langsung balas `503 Service Unavailable` dengan pesan JSON-RPC jelas (`"nitirekso desktop is offline"`).
  - **Rate Limiter Per `relay_id`:** Sliding/fixed window `60 request/menit` di dalam DO -> jika terlewati, balas `429 Too Many Requests` dengan header `Retry-After`.
  - **Request Correlation & Timeout:** Beri `correlationId` (UUID) pada frame WebSocket keluar, tunggu balasan dari `nitirekso` maksimal `25 detik` -> jika timeout, balas `504 Gateway Timeout`.
  - **Single Active Connection Policy:** Jika desktop menyambung ulang dengan `relayId` dan `tokenHash` valid, tutup koneksi WebSocket lama dengan kode `1000` agar tidak ada koneksi hantu.
- `mcp-relay/src/relay.test.ts`: Unit & integration test (valid token, invalid token -> 401, desktop offline -> 503, rate limit -> 429, payload > 256 KB -> 413, timeout -> 504, reconnect menggantikan socket lama).

---

### Fase 4 - Outbound WebSocket Client di Rust (`src-tauri/src/mcp/relay_client.rs`)

**Tujuan:** Menghubungkan `nitirekso` desktop secara otomatis ke `Managed Relay` saat toggle Remote MCP menyala, tanpa terminal.

#### Dependensi Desktop-Only (`src-tauri/Cargo.toml`)
- `tokio-tungstenite = { version = "0.26", features = ["rustls-tls-webpki-roots"] }` (memakai `rustls`, selaras dengan `reqwest` yang sudah ada di `Cargo.toml`).

#### Perilaku `relay_client.rs`
- Saat `remote_enabled == true`:
  1. Hitung `token_hash = sha256_hex(mcp_auth_token)`.
  2. Buka `wss://<relay_host>/connect/<relay_id>` dengan header `X-Nitirekso-Token-Hash`.
  3. Kirim ping berkala ringan (mis. tiap 30 detik; dibalas otomatis oleh `setWebSocketAutoResponse` di Cloudflare tanpa membangunkan DO).
  4. Saat menerima frame permintaan `{ correlationId, bearerToken, body }`:
     - **Defense-in-depth:** Verifikasi ulang `bearerToken` secara constant-time terhadap `mcp_auth_token` lokal.
     - Jalankan `core::handle_json_rpc(...)` dengan `source = McpSource::Relay`.
     - Kirim frame balasan `{ correlationId, status, body }` lewat WebSocket.
  5. Jika koneksi terputus (Wi-Fi pindah, sleep/wake laptop): otomatis reconnect dengan *exponential backoff + jitter* (1s, 2s, 4s, 8s, max 30s) dan pancarkan event Tauri `mcp:status-changed` ke frontend.
  6. Saat toggle dimatikan, token di-rotate, atau aplikasi ditutup: kirim WebSocket `Close` frame secara bersih dan batalkan task background.

---

## Fase 5 - Dokumentasi Komplit (`README.md`, `docs/guides/mcp-bridge.md`, dan `mcp-relay/README.md`)

**Tujuan:** Memastikan pengguna awam maupun power user memiliki panduan lengkap, jujur, dan mudah diikuti baik di dalam aplikasi maupun di repositori.

### File Baru & Modifikasi
- **Baru:** `docs/guides/mcp-bridge.md` (Panduan komplit end-to-end):
  1. **Apa itu `MCP Bridge` & Jaminan Keamanan:** Penjelasan lugas bahwa API Key CEX, kunci AI, dan Vault Passphrase terisolasi di level modul kode; data hanya aktif saat aplikasi dibuka; Managed Relay bersifat *zero-storage*.
  2. **Cara Mengaktifkan Local MCP (1 Menit):** Langkah menyalakan di Settings -> copy snippet JSON -> tempel ke Antigravity, Cursor, Claude Desktop, atau client `stdio` via `mcp-remote`.
  3. **Cara Mengaktifkan Remote MCP / Luar LAN (Muse AI & Cloud Harness):** Langkah menyalakan toggle Remote MCP tanpa terminal, cara menempelkan URL Remote + Bearer Token, dan perilaku `503 Offline` saat aplikasi ditutup.
  4. **Penjelasan Mode Privasi (R-Multiple Only) & Izin Tulis:** Mengapa nominal USD disamarkan secara default, kapan aman mematikannya, dan apa saja yang bisa/tidak bisa diubah saat *Allow Journal Write* aktif.
  5. **Daftar 10 Tool & Contoh Prompt Praktis:** Contoh prompt siap pakai untuk evaluasi trade, audit psikologi/emosi, dan menyusun dokumen review mingguan langsung ke `nitirekso`.
  6. **Troubleshooting Umum:** Port bentrok, `401 Unauthorized` setelah rotate token, `503 Offline`, `429 Rate Limited`.
  7. **Panduan Self-Host `Managed Relay` Gratis di Cloudflare:** Langkah deploy `mcp-relay/` dengan `wrangler deploy` di akun Cloudflare Free Plan lalu mengisi kolom **Custom Relay URL** di Settings `nitirekso`.
- **Baru:** `mcp-relay/README.md` (Panduan singkat khusus developer untuk development lokal `wrangler dev`, testing, dan deployment `wrangler deploy`).
- **Edit:** `README.md` (tambahkan bagian ringkas **"MCP Bridge (Integrasi Agen AI Lokal & Remote)"** yang menjelaskan fitur, keamanan anti-bocor API CEX, mode privasi default, dan menautkan ke `docs/guides/mcp-bridge.md`).

---

## Checklist Verifikasi & Delivery Gate

Sebelum fitur dinyatakan selesai dan siap rilis:
1. **Rust Backend (`src-tauri/`):**
   - `cargo test` seluruh unit test termasuk security negative tests di `src-tauri/src/mcp/`.
   - Verifikasi statis tidak ada impor `credentials`, `ai`, `backup`, atau `get_all_settings` di dalam `src-tauri/src/mcp/`.
   - `cargo check --target aarch64-linux-android` (atau validasi gate `#[cfg]` mobile) agar build Android tetap bersih.
2. **Frontend (`src/`):**
   - `npm run typecheck`, `npm test`, `npm run build`.
   - Verifikasi kontras WCAG 2.1 AA, navigasi keyboard `tablist` Settings, terjemahan lengkap `jv`/`id`/`en`, nol em dash (`U+2014`), dan tab `MCP / AI Bridge` tersembunyi di mode mobile.
3. **Managed Relay (`mcp-relay/`):**
   - Seluruh test Worker & Durable Object lulus (`401`, `413`, `429`, `503`, `504`, `200`, reconnect).
   - Verifikasi manual uji koneksi dari harness lokal (`127.0.0.1:47850/mcp`) dan harness luar LAN melalui URL HTTPS relay.
4. **Dokumentasi:**
   - Periksa ulang tautan di `README.md`, `docs/guides/mcp-bridge.md`, `mcp-relay/README.md`, dan panduan interaktif di `McpBridgePanel.tsx` agar 100% sinkron dengan nama tool dan default konfigurasi sebenarnya.
