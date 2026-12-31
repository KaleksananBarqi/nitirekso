# Panduan Lengkap `MCP Bridge` & `Managed Relay`

Panduan ini menjelaskan cara menghubungkan jurnal trading desktop **nitirekso** ke harness AI lokal (seperti Antigravity, Cursor, dan Claude Desktop) maupun harness cloud di luar jaringan lokal (seperti Muse AI) menggunakan **`MCP Bridge`** dan **`Managed Relay`**.

Dokumen arsitektur terkait: [ADR-0008](../adr/0008-mcp-bridge-and-zero-storage-managed-relay.md) dan panduan developer relay di [mcp-relay/README.md](../../mcp-relay/README.md).

> **Catatan platform:** Fitur `MCP Bridge` hanya tersedia di aplikasi desktop **nitirekso** (Windows, macOS, dan Linux). Tab **MCP / AI Bridge** disembunyikan secara otomatis di Android.

---

## 1. Apa itu `MCP Bridge` & Jaminan Keamanan

`MCP Bridge` adalah server Model Context Protocol (protokol `2025-03-26`) yang tertanam langsung di dalam proses backend Rust aplikasi desktop **nitirekso** (`src-tauri/src/mcp/`). Karena berjalan satu proses dengan aplikasi utama, `MCP Bridge` berbagi koneksi database SQLite WAL dan `VaultState` yang sama: setiap perubahan jurnal yang diizinkan langsung tercatat ke **Sync Vault** dan memicu pembaruan tampilan secara real-time.

Jaminan keamanan dan privasi bawaan:

1. **Isolasi modul keras (Hard Allowlist):** Modul `src-tauri/src/mcp/` secara struktural tidak mengimpor modul kredensial (`crate::credentials`), kunci AI (`crate::ai`), backup (`crate::backup`), rahasia vault, maupun pembacaan settings mentah (`get_all_settings`). API Key CEX (`exchange:*`), kunci API AI, dan **Vault Passphrase** mustahil diakses melalui MCP.
2. **Nonaktif & Read-Only secara bawaan:** `MCP Bridge` mati secara default (`localEnabled: false`, `remoteEnabled: false`). Saat dinyalakan, agen AI hanya mendapat akses baca (`allowWrite: false`) hingga kamu secara sadar mengaktifkan izin tulis jurnal.
3. **Mode Privasi default aktif (`r_multiple_only`):** Nominal USD, ukuran posisi, fee, dan saldo akun disamarkan menjadi `null` secara bawaan sehingga hanya harga pasar, rasio, dan metrik `R-multiple` yang dikirim ke AI.
4. **Sensor path lokal permanen:** Di semua mode privasi (baik `ON` maupun `OFF`), field `screenshotPath` lokal tidak pernah dikirim ke agen AI dan selalu diganti menjadi boolean `hasScreenshot`.
5. **Konfigurasi lokal per perangkat:** Bearer token acak 256-bit (32 byte hex) disimpan terenkripsi AES-256-GCM di `mcp-token.bin` dengan kunci lokal `mcp-key.bin` (izin berkas `0o600` di sistem Unix), terpisah dari **Sync Vault** agar rahasia token tidak pernah tersinkron ke perangkat lain.
6. **`Managed Relay` bersifat zero-storage:** Server relay berbasis Cloudflare Workers + SQLite-backed Durable Objects hanya meneruskan frame JSON-RPC di RAM sementara. Tidak ada database jurnal yang disimpan di cloud. Saat handshake WebSocket, aplikasi hanya mengirim `SHA-256(token)` lewat header `X-Nitirekso-Token-Hash`, bukan token mentah. Verifikasi dilakukan ganda: di edge relay dan ulang secara constant-time di aplikasi desktop.
7. **Hanya aktif saat aplikasi terbuka:** Begitu **nitirekso** ditutup, server lokal berhenti dan endpoint remote otomatis membalas `503 Service Unavailable` (`nitirekso desktop is offline`).
8. **Audit Log Live tanpa data sensitif:** Tab **MCP / AI Bridge** menyimpan 50 panggilan tool terakhir di memori (waktu, sumber `Local`/`Relay`, nama tool, status `OK`/`Ditolak`/`Galat`, durasi dalam ms, dan ringkasan singkat) tanpa mencatat token maupun isi catatan jurnal.

---

## 2. Cara Mengaktifkan Local MCP (1 Menit)

Gunakan mode ini jika agen AI berjalan di komputer yang sama dengan **nitirekso** (Antigravity, Cursor, atau Claude Desktop).

1. Buka aplikasi desktop **nitirekso**, lalu masuk ke **Pengaturan (Settings)** dan pilih tab **MCP / AI Bridge**.
2. Pada kartu **Status & Kontrol Utama**, nyalakan toggle **Aktifkan Local MCP**.
   - Port bawaan adalah `47850` (rentang valid `1024` sampai `65535`). Pastikan badge berubah menjadi **Local Aktif**.
   - Endpoint lokal terikat ketat ke loopback `http://127.0.0.1:47850/mcp` (tidak dibuka ke jaringan LAN publik).
   - Pemeriksaan kesehatan tanpa token tersedia di `GET http://127.0.0.1:47850/health`.
3. Pada kartu **Kredensial Koneksi & Panduan**, buka tab panduan **Harness Lokal**, lalu salin snippet JSON yang sudah otomatis terisi port dan Bearer Token aktif.

### Contoh Konfigurasi Streamable HTTP (Disarankan)

Tempel ke berkas konfigurasi MCP client yang mendukung Streamable HTTP (Antigravity, Cursor, dan client modern lainnya):

```json
{
  "mcpServers": {
    "nitirekso": {
      "type": "streamable-http",
      "url": "http://127.0.0.1:47850/mcp",
      "headers": {
        "Authorization": "Bearer GANTI_DENGAN_TOKEN_DARI_SETTINGS"
      }
    }
  }
}
```

### Fallback `stdio` via `npx mcp-remote`

Jika client MCP kamu (misalnya versi lama Claude Desktop) hanya mendukung transport `stdio`, gunakan fallback berikut:

```json
{
  "mcpServers": {
    "nitirekso": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://127.0.0.1:47850/mcp",
        "--header",
        "Authorization: Bearer GANTI_DENGAN_TOKEN_DARI_SETTINGS"
      ]
    }
  }
}
```

Simpan konfigurasi lalu muat ulang client AI. Setiap panggilan tool akan langsung muncul pada bagian **Audit Log Live** di **nitirekso**.

---

## 3. Cara Mengaktifkan Remote MCP / Luar LAN (Muse AI & Cloud Harness)

**nitirekso** tidak mengoperasikan server relay bersama untuk semua pengguna. Untuk keamanan dan kemandirian penuh, setiap pengguna yang ingin memakai akses luar LAN (seperti Muse AI) men-deploy **`mcp-relay/`** ke akun **Cloudflare Workers Free Plan** miliknya sendiri (gratis, tanpa kartu kredit, dan zero-storage).

> Jika kamu hanya memakai AI di komputer yang sama (Antigravity, Cursor, Claude Desktop), kamu cukup memakai **Local MCP** (Bagian 2) dan **tidak perlu** akun Cloudflare sama sekali.

1. Buka **Pengaturan -> MCP / AI Bridge**.
2. Pada kartu **Status & Kontrol Utama** (tepat di bawah toggle **Remote MCP**), selesaikan panel **Pasang Relay Otomatis ke Cloudflare (Tanpa Terminal)** mengikuti **Bagian 7** di bawah.
   - Kamu **tidak perlu** membuka terminal, tidak perlu GitHub, dan **tidak perlu** membuat Worker atau menempel kode apa pun di dashboard Cloudflare.
   - Aplikasi otomatis mendeteksi `account_id` dan subdomain `workers.dev` milik akunmu sendiri, mengunggah Worker `nitirekso-mcp-relay`, mengisi URL menjadi `https://nitirekso-mcp-relay.<subdomain-kamu>.workers.dev`, dan langsung menyalakan **Remote MCP**.
3. Tunggu beberapa detik hingga badge status berubah menjadi **Relay Tersambung**.
   - Aplikasi membuka koneksi WebSocket keluar ke `wss://nitirekso-mcp-relay.<subdomain-kamu>.workers.dev/connect/<relayId>` dengan heartbeat ping tiap `30 detik`.
   - Jika jaringan sempat terputus (ganti Wi-Fi atau laptop bangun dari sleep), client otomatis menyambung ulang dengan exponential backoff + jitter hingga maksimal `30 detik`.
4. Pada kartu **Kredensial Koneksi & Panduan**, salin **Endpoint Remote (Cloudflare Worker Pribadi)** dengan format:
   ```text
   https://nitirekso-mcp-relay.<subdomain-kamu>.workers.dev/r/<relayId>/mcp
   ```
   lalu salin **Bearer Token** aktif.
5. Buka menu **Remote MCP** di Muse AI atau harness cloud pilihanmu dan tempel URL endpoint serta header autentikasi Bearer Token tersebut. Untuk harness berbasis JSON, formatnya sama seperti berikut:

```json
{
  "mcpServers": {
    "nitirekso": {
      "type": "streamable-http",
      "url": "https://nitirekso-mcp-relay.<subdomain-kamu>.workers.dev/r/<relayId>/mcp",
      "headers": {
        "Authorization": "Bearer GANTI_DENGAN_TOKEN_DARI_SETTINGS"
      }
    }
  }
}
```

### Perilaku Saat Aplikasi Ditutup & Rotasi Token

- **Otomatis Offline (`503`):** Koneksi remote hanya hidup selama aplikasi desktop **nitirekso** terbuka. Saat aplikasi ditutup atau toggle Remote MCP dimatikan, **nitirekso** mengirim frame WebSocket `Close` bersih dan setiap panggilan ke endpoint remote langsung dibalas HTTP `503 Service Unavailable` dengan pesan `"nitirekso desktop is offline"`.
- **Putar Token (Rotate Token):** Jika token diduga bocor atau ingin mengganti akses, klik **Putar Token** lalu **Konfirmasi Putar**. Token lama seketika tidak berlaku, relay langsung tersambung ulang memakai hash token baru, dan semua client AI harus diperbarui dengan token baru.

---

## 4. Mode Privasi (`R-Multiple Only`) & Izin Tulis

Kedua pengaturan berada di kartu **Privasi & Izin Akses** pada tab **MCP / AI Bridge**.

### A. Sembunyikan Nominal USD & Saldo (`maskUsd`, default `ON`)

Mode ini menyala secara bawaan dengan label payload `privacyMode: "r_multiple_only"`. Tujuannya agar besaran modal, ukuran posisi, nilai PnL dolar, biaya komisi, dan saldo akun tidak ikut terkirim ke penyedia model AI ketika kamu hanya butuh evaluasi kualitas eksekusi, disiplin rencana, atau pola psikologi.

| Tool / Area | Disamarkan (`null`) saat `ON` | Tetap Dikirim saat `ON` |
| --- | --- | --- |
| `list_trades` | `size`, `realizedPnl` | `id`, `exchange`, `symbol`, `direction`, `entryPrice`, `exitPrice`, `entryTime`, `exitTime`, `leverage`, `marginMode`, `pnlSource`, `rMultiple`, `setupTag`, `emotionTag`, `executionGrade`, `hasScreenshot`, `tags` |
| `get_trade` & `update_trade_journal` | `size`, `realizedPnl`, `feeOpen`, `feeClose`, `feeOpenMaker`, `feeCloseMaker`, `fundingFee`, `plannedRisk.riskAmount` | Seluruh field harga, waktu, leverage, `marginMode`, `pnlSource`, `externalId`, `rMultiple`, `plannedRisk.plannedStop`, `plannedRisk.plannedTarget`, `plannedRisk.plannedRr`, `journal` (`hasScreenshot` menggantikan `screenshotPath`), `checklist`, `tags` |
| `get_performance_summary` | `netPnl`, `profitFactor`, serta `netPnl` pada `bySetup`, `byEmotion`, `byGrade` | `totalTrades`, `wins`, `losses`, `breakeven`, `winRate`, `totalR`, `avgR`, `expectancyR`, `tradesWithR`, dan statistik R / win rate per setup, emosi, serta grade |
| `get_balances` | `total`, `available`, `unrealizedPnl` | `exchange`, `asset`, `updatedAt`, dan catatan bahwa nominal saldo disamarkan |

**Kapan aman mematikan toggle ini (`privacyMode: "full"`)?**  
Matikan hanya jika kamu memang membutuhkan AI untuk menghitung PnL bersih, profit factor, total komisi/funding fee dalam USD, atau alokasi ekuitas akun, dan kamu nyaman membagikan nominal tersebut kepada penyedia LLM atau harness yang sedang terhubung.

Di mode `ON` maupun `OFF`, path berkas lokal `screenshotPath` tetap **selalu** disensor dan diganti menjadi boolean `hasScreenshot`.

### B. Izinkan Agen Menulis Jurnal & Review (`allowWrite`, default `OFF`)

Saat `allowWrite` mati (`OFF`), hanya 7 tool baca yang diiklankan oleh `tools/list`. Jika client mencoba memanggil tool tulis secara langsung, server menolaknya dengan kode galat `-32001` (`WriteDisabled`) dan mencatatnya sebagai `Ditolak` di audit log.

Saat toggle **Izinkan Agen Menulis Jurnal & Review** dinyalakan (`ON`), hanya 3 tool berikut yang dibuka:
- `update_trade_journal` (hanya mengubah field jurnal: `setupTag`, `preTradeThesis`, `postTradeReview`, `emotionTag`, `executionGrade`, `tags`, `checklist`, dan `plannedRisk`)
- `create_review_document` (membuat dokumen review baru bertipe `weekly`, `monthly`, atau `free`)
- `update_review_document` (memperbarui dokumen review yang sudah ada)

**Aksi dan field yang dikunci mati secara permanen (tetap mustahil meskipun `allowWrite` aktif):**
- Tidak ada tool untuk menghapus trade (`delete_trade`) atau menghapus dokumen review (`delete_review_document`).
- Tidak ada tool untuk membuat trade manual atau memicu **Exchange Sync**.
- `update_trade_journal` tidak pernah menyentuh `entryPrice`, `exitPrice`, `size`, `realizedPnl`, `feeOpen`, `feeClose`, `feeOpenMaker`, `feeCloseMaker`, `fundingFee`, `externalId`, `pnlSource`, maupun `screenshotPath`.

---

## 5. Daftar 10 Tool & Contoh Prompt Praktis

### 7 Tool Baca (Selalu Aktif)

| Nama Tool | Parameter Utama | Fungsi |
| --- | --- | --- |
| `list_trades` | `exchange`, `symbol`, `from`, `to` (epoch ms `exitTime`), `setupTag`, `limit` (bawaan `50`, maks `200`), `offset` | Menampilkan daftar transaksi jurnal dengan filter opsional. |
| `get_trade` | `id` (wajib) | Detail satu transaksi beserta jurnal, `plannedRisk`, `checklist`, dan `tags`. |
| `get_trade_meta` | *(tanpa parameter)* | Mengembalikan daftar simbol, setup tag, emotion tag, custom tag, template checklist, dan total trade. |
| `get_performance_summary` | `exchange`, `symbol`, `from`, `to`, `setupTag` | Statistik `winRate`, `totalR`, `avgR`, `expectancyR`, breakdown setup/emosi/grade; `netPnl` dan `profitFactor` hanya muncul bila `maskUsd` nonaktif. |
| `get_balances` | *(tanpa parameter)* | Daftar saldo per bursa dan aset (seluruh angka bernilai `null` saat `maskUsd` aktif). |
| `list_review_documents` | `periodType` (`weekly`, `monthly`, `free`, `all`) | Daftar dokumen evaluasi berkala. |
| `get_review_document` | `id` (wajib) | Isi lengkap satu dokumen evaluasi berkala. |

### 3 Tool Tulis (Hanya Saat `allowWrite` Aktif)

| Nama Tool | Parameter Utama | Fungsi |
| --- | --- | --- |
| `update_trade_journal` | `tradeId` (wajib), `setupTag`, `preTradeThesis`, `postTradeReview`, `emotionTag`, `executionGrade`, `tags`, `checklist`, `plannedRisk` (`plannedStop`, `plannedTarget`, `riskAmount`, `plannedRr`) | Memperbarui catatan jurnal dan rencana risiko secara parsial tanpa mengubah angka eksekusi maupun `screenshotPath`. |
| `create_review_document` | `periodType` (`weekly` / `monthly` / `free`, wajib), `title` (wajib), `contentMd` (wajib), `periodStart`, `periodEnd`, `tags` | Membuat dokumen evaluasi/review baru. |
| `update_review_document` | `id` (wajib), `periodType`, `periodStart`, `periodEnd`, `title`, `contentMd`, `tags` | Memperbarui dokumen evaluasi yang sudah ada. |

### Contoh Prompt Praktis

**1. Evaluasi kualitas eksekusi (Read-Only, aman dengan `maskUsd: ON`)**
> Ambil ringkasan performa 30 hari terakhir dengan `get_performance_summary` lalu tarik 20 trade terbaru yang relevan lewat `list_trades`. Identifikasi setup mana yang memberi `avgR` positif dan trade mana yang punya execution grade `C` atau `D`. Jangan tebak nominal USD jika sedang disamarkan.

**2. Audit psikologi dan emosi**
> Bandingkan performa berdasarkan `byEmotion` dari `get_performance_summary`. Periksa `postTradeReview` pada beberapa transaksi dengan tag emosi negatif lewat `get_trade`, lalu rangkum 3 pemicu kesalahan paling sering dan 3 aturan praktis sebelum entry berikutnya.

**3. Menyusun dokumen review mingguan langsung ke nitirekso (Butuh `allowWrite: ON`)**
> Baca transaksi 7 hari terakhir dan statistik mingguan, lalu periksa apakah sudah ada dokumen review minggu ini melalui `list_review_documents`. Jika belum ada, buat dokumen baru bertipe `weekly` memakai `create_review_document` berisi evaluasi proses, trade terbaik berdasarkan R-multiple, pelanggaran SOP, dan target fokus minggu depan.

---

## 6. Troubleshooting Umum

| Gejala / Kode HTTP | Penyebab Umum | Solusi |
| --- | --- | --- |
| Gagal mengikat `127.0.0.1:47850` (port bentrok) | Port `47850` sudah dipakai aplikasi lain. | Ubah nilai **Port Local MCP** di tab **MCP / AI Bridge** ke port lain (rentang `1024`-`65535`), klik **Simpan Port**, lalu perbarui URL di client AI. |
| `401 Unauthorized` | Token tidak dikirim, format header salah, atau token baru saja dirotasi dengan **Putar Token**. | Pastikan header bernilai persis `Authorization: Bearer <TOKEN>`. Salin ulang token terbaru dari Settings ke seluruh client lokal maupun remote. |
| `403 Forbidden` (Local MCP) | Header `Host` bukan `127.0.0.1:<port>` / `localhost:<port>`, atau header `Origin` berasal dari domain luar (proteksi DNS rebinding). | Hubungi langsung alamat loopback `http://127.0.0.1:<port>/mcp`. Untuk web client lokal, hanya origin `tauri://localhost`, `https://tauri.localhost`, `http://127.0.0.1`, dan `http://localhost` (dengan port angka opsional) yang diizinkan. |
| `413 Payload Too Large` | Ukuran body permintaan melebihi batas `256 KB` (`262144` byte). | Perkecil isi argumen permintaan (misalnya pecah `contentMd` review yang sangat panjang atau kurangi jumlah data yang dikirim sekaligus). |
| `429 Too Many Requests` | Melewati batas rate-limit relay `60 request/menit` per `relay_id`. | Tunggu sesuai durasi detik pada header `Retry-After`, lalu kurangi frekuensi polling atau gabungkan pembacaan (misalnya gunakan `list_trades` dengan `limit` lebih efisien daripada puluhan panggilan satuan). |
| `503 Service Unavailable` (`nitirekso desktop is offline`) | Aplikasi desktop **nitirekso** sedang tertutup, toggle Remote MCP nonaktif, atau koneksi WebSocket belum tersambung. | Buka **nitirekso**, pastikan toggle Remote MCP menyala, dan tunggu status **Relay Tersambung**. |
| `504 Gateway Timeout` | Aplikasi desktop tidak selesai merespons dalam batas waktu `25 detik`. | Pastikan komputer tidak sedang sleep/hang, persempit rentang filter `list_trades` atau `get_performance_summary`, lalu coba kembali. |
| Error JSON-RPC `-32001` (`WriteDisabled`) | Agen memanggil `update_trade_journal`, `create_review_document`, atau `update_review_document` saat mode Read-Only. | Jika memang ingin mengizinkan penulisan jurnal/review, aktifkan toggle **Izinkan Agen Menulis Jurnal & Review** di tab **MCP / AI Bridge**. |
| `Custom Relay URL wajib memakai https://...` | URL relay kustom memakai skema `http://` publik atau skema lain. | Gunakan `https://...` untuk relay produksi. Skema `http://` hanya diizinkan untuk `http://127.0.0.1`, `http://localhost`, atau `http://[::1]` saat pengujian lokal. |

---

## 7. Panduan Pasang `Managed Relay` Gratis di Akun Cloudflare Pribadi

**nitirekso** tidak menyediakan server relay bersama agar setiap pengguna memegang kendali penuh atas infrastruktur dan kuota miliknya sendiri. Seluruh kode relay ada di folder `mcp-relay/` dalam repositori ini dan sepenuhnya masuk kuota **Cloudflare Workers Free Plan** berkat SQLite-backed Durable Objects dan WebSocket Hibernation.

### Prasyarat
- Aplikasi desktop **nitirekso** terbaru.
- Akun Cloudflare gratis (tanpa kartu kredit untuk Workers Free Plan).
- **Tidak perlu** Node.js, NPM, GitHub, ataupun terminal.

### Langkah 1: Daftar Akun Cloudflare & Aktifkan `workers.dev` (Gratis)

Jika belum punya akun Cloudflare, siapkan dulu (gratis, tanpa kartu kredit):

1. Buka halaman daftar Cloudflare di [https://dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) (atau klik tombol **Buka Cloudflare Sign Up** di kartu **Status & Kontrol Utama**).
2. Daftar memakai **Email** dan **Password** (atau login dengan akun Google), lalu klik **Sign up**.
3. Buka kotak masuk email kamu dan klik tautan **verifikasi email** dari Cloudflare.
4. Setelah masuk ke dashboard [https://dash.cloudflare.com](https://dash.cloudflare.com), **lewati** prompt **Add a domain** jika muncul (kamu tidak perlu membeli atau menghubungkan domain sendiri).
5. Di menu kiri dashboard, buka **Compute (Workers) -> Workers & Pages**.
6. Pilih paket **Free** (USD 0/bulan, tanpa kartu kredit).
7. Saat diminta membuat subdomain **`workers.dev`**, ketik nama subdomain pilihanmu (misalnya `budi-trader` atau username kamu) lalu simpan.
   - **Penting:** Berhenti di sini. Kamu **tidak perlu** menekan *Create Worker*, membuat Worker "Hello World!", atau menempel kode apa pun di dashboard Cloudflare. Kode relay sudah tertanam di dalam **nitirekso**.

### Langkah 2: Pasang Otomatis dari Dalam Aplikasi (Tanpa Terminal)

1. Di **Pengaturan -> MCP / AI Bridge -> Kartu Status & Kontrol Utama**, klik tombol **Buat API Token Cloudflare** (membuka [https://dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens)).
2. Pilih template **Edit Cloudflare Workers**, klik **Continue to summary**, lalu klik **Create Token**.
3. Salin token yang tampil.
4. Tempel token tersebut ke kolom **Cloudflare API Token** di **nitirekso**, lalu klik **Pasang Relay Otomatis**.
   - **nitirekso** otomatis mendeteksi `account_id` dan subdomain `workers.dev` milik akunmu sendiri (100% dinamis per pengguna), memasang Worker zero-storage `nitirekso-mcp-relay`, mengaktifkan URL `https://nitirekso-mcp-relay.<subdomain-kamu>.workers.dev`, menyimpan URL tersebut, dan menyalakan **Remote MCP**.
   - Token Cloudflare hanya dipakai satu kali di memori selama proses pemasangan dan **tidak pernah disimpan** ke disk, database, log, maupun **Sync Vault**.
5. *(Disarankan untuk keamanan)* Setelah status berubah menjadi **Relay Tersambung**, kamu boleh menghapus atau **Revoke** Cloudflare API Token tersebut di dashboard Cloudflare. Relay yang sudah terpasang akan tetap berjalan normal karena akses harian memakai **Bearer Token MCP** lokal.

### Edge Case & Jebakan Umum Saat Setup Cloudflare

| Edge Case / Masalah | Penyebab | Solusi |
| --- | --- | --- |
| Membuat Worker baru di dashboard lalu menempel URL seperti `https://summer-scene-xxxx.<subdomain>.workers.dev` | Worker tersebut adalah template kosong **"Hello World!"** bawaan Cloudflare (membalas HTTP `200 Hello World!`, bukan handshake WebSocket `101`). | Hapus URL itu dari menu manual, lalu gunakan form **Pasang Relay Otomatis** di kartu **Status & Kontrol Utama**. Kamu tidak perlu membuat Worker sendiri di dashboard. |
| Pesan error menyebut **subdomain `workers.dev` belum aktif** (`HTTP 404`) | Akun Cloudflare baru belum memilih subdomain `workers.dev`. | Buka **Compute (Workers) -> Workers & Pages -> Free**, buat subdomain `workers.dev` pilihanmu, lalu klik **Pasang Relay Otomatis** lagi. |
| Error `401` / `403` saat klik **Pasang Relay Otomatis** | Cloudflare API Token salah, kadaluarsa, atau tidak dibuat dari template yang memiliki izin Workers & Account. | Buat token baru memakai template **Edit Cloudflare Workers** di [dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens). |
| Mengira URL/subdomain seperti `kaleksanan-bam` harus sama untuk semua pengguna | Subdomain `workers.dev` unik milik setiap akun Cloudflare. | Tidak perlu meniru subdomain siapa pun. **nitirekso** membaca subdomain secara otomatis dari akun Cloudflare milik masing-masing pengguna (`https://nitirekso-mcp-relay.<subdomain-mu>.workers.dev`). |
| Cloudflare API Token sempat terpapar atau dibagikan saat debugging | Token masih aktif dan memberi izin edit Worker di akunmu. | Segera **Roll / Revoke** token tersebut di dashboard Cloudflare. Relay yang sudah terpasang di akunmu tidak akan ikut mati. |
| Menjalankan **Pasang Relay Otomatis** ulang setelah update aplikasi | Worker `nitirekso-mcp-relay` sudah pernah ada di akun Cloudflare. | Aman dan idempoten. **nitirekso** mendeteksi script sudah ada (`HTTP 200`) lalu memperbarui kodenya tanpa mengulang migrasi awal SQLite Durable Object (`v1`). |
| Toggle **Remote MCP** tidak bisa diklik (nonaktif) | Belum ada URL Relay Cloudflare pribadi yang tersimpan. | Pasang relay lewat **Pasang Relay Otomatis** (atau isi lewat **Atur URL Relay Manual (Lanjutan)**). Jika suatu saat kamu menekan **Hapus URL**, toggle **Remote MCP** akan otomatis mati. |
| Tampilan baru **Pasang Relay Otomatis** belum muncul setelah update | Aplikasi desktop masih menjalankan build/sesi lama sebelum pembaruan. | Tutup penuh lalu jalankan ulang build terbaru **nitirekso**, kemudian buka **Pengaturan -> MCP / AI Bridge**. |

### Atur URL Manual (Lanjutan) & Catatan Developer

Jika kamu sudah memiliki URL Worker `nitirekso-mcp-relay` (misalnya hasil deploy dari perangkat lain), buka menu lipat **Atur URL Relay Manual (Lanjutan)** di bawah form otomatis, tempel URL (`https://`, tanpa trailing slash), klik **Simpan URL**, lalu nyalakan toggle **Remote MCP**. Untuk memutus dan menghapus URL relay, klik tombol **Hapus URL**.

> **Catatan khusus developer:** jika kamu ingin melakukan deployment atau modifikasi kode Worker secara manual lewat CLI (`wrangler`), panduannya tersedia di [mcp-relay/README.md](../../mcp-relay/README.md).
