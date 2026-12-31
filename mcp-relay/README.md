# `nitirekso-mcp-relay` (Zero-Storage Managed Relay)

Worker Cloudflare + SQLite-backed Durable Object yang meneruskan permintaan MCP Streamable HTTP dari harness AI cloud (luar LAN) ke aplikasi desktop **nitirekso** melalui koneksi WebSocket keluar (*outbound*). Tidak ada data jurnal, token mentah, maupun log payload yang disimpan ke penyimpanan persisten.

Untuk panduan penggunaan end-to-end dari sisi pengguna dan langkah menghubungkan ke **nitirekso**, lihat [docs/guides/mcp-bridge.md](../docs/guides/mcp-bridge.md). Keputusan arsitektur tercatat di [ADR-0008](../docs/adr/0008-mcp-bridge-and-zero-storage-managed-relay.md).

## Arsitektur

- **Durable Object `McpRelaySession` (binding `MCP_RELAY_DO`):** Satu instance per `relayId` (`idFromName(relayId)`).
- **Zero-Storage:** Worker tidak pernah memanggil `storage.put` untuk data jurnal maupun token. Hash token (`SHA-256` hex 64 karakter) disimpan sebagai WebSocket attachment melalui `serializeAttachment` sehingga tetap bertahan melewati siklus hibernasi.
- **WebSocket Hibernation API:** Menggunakan `ctx.acceptWebSocket(server)` dan `ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))` agar objek tidur (`0 GB-s`) saat desktop idle dan tidak boros durasi komputasi.
- **Verifikasi Hash di Edge:** Setiap permintaan `POST /r/:relayId/mcp` menghitung `SHA-256` dari Bearer token lalu membandingkannya secara constant-time terhadap `tokenHash` WebSocket aktif sebelum meneruskan ke desktop (desktop juga memverifikasi ulang token mentah secara constant-time).
- **Single Active Connection Policy:** Koneksi WebSocket baru untuk `relayId` yang sama otomatis menutup koneksi lama dengan kode `1000` (`Replaced by new connection`) dan membatalkan permintaan tertunda milik socket lama dengan `503`.
- **Proteksi Batas & Kuota:**
  - Ukuran body maksimum `256 KB` (`262144` byte) diperiksa di level Worker sebelum membangunkan Durable Object (`413`).
  - Rate-limit `60 request/menit` per `relayId` di dalam Durable Object (`429` dengan header `Retry-After`).
  - Timeout korelasi permintaan `25 detik` secara bawaan (`504`); dapat diubah melalui env variable `REQUEST_TIMEOUT_MS`.

## Daftar Endpoint

| Method & Path | Header Wajib | Fungsi |
| --- | --- | --- |
| `GET /health` | *(tidak ada)* | Health check publik. Mengembalikan `{"ok":true,"service":"nitirekso-mcp-relay"}`. |
| `GET /connect/:relayId` | `Upgrade: websocket`, `X-Nitirekso-Token-Hash: <sha256-hex-64>` | Jalur koneksi WebSocket keluar dari aplikasi desktop **nitirekso**. |
| `POST /r/:relayId/mcp` | `Authorization: Bearer <token>` | Endpoint Streamable HTTP JSON-RPC untuk harness AI cloud. Membalas `401` bila token tidak cocok, `413` bila body `> 256 KB`, `429` bila melewati `60 req/menit`, `503` bila desktop offline, dan `504` bila melewati timeout `25 detik`. |

Format `relayId` yang diterima: `^[A-Za-z0-9_-]{1,128}$`.

## Development Lokal

```bash
cd mcp-relay
npm install
npx wrangler dev
```

Secara bawaan Wrangler berjalan di `http://127.0.0.1:8787`. Alamat loopback ini dapat langsung dimasukkan sementara ke **Custom Relay URL** di Settings **nitirekso** untuk pengujian lokal.

## Pengujian & Typecheck

```bash
npm run typecheck
npm test
```

Suite pengujian di `src/relay.test.ts` memvalidasi alur token valid (`200`), token salah (`401`), payload `> 256 KB` (`413`), rate-limit (`429`), desktop offline (`503`), timeout (`504`), penggantian koneksi socket lama saat reconnect, serta jaminan zero-storage (`storage.put` tidak pernah dipanggil).

## Persiapan Akun Cloudflare (Gratis)

Sebelum menjalankan `npx wrangler deploy`, siapkan akun Cloudflare gratis terlebih dahulu (tidak memerlukan kartu kredit maupun domain sendiri):

1. Buka [https://dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up), daftar memakai email & password (atau Google), lalu verifikasi email dari kotak masuk.
2. Masuk ke dashboard [https://dash.cloudflare.com](https://dash.cloudflare.com) dan **lewati** tawaran **Add a domain** bila muncul.
3. Di menu kiri, buka **Compute (Workers) -> Workers & Pages**, lalu pilih paket **Free**.
4. Buat subdomain **`workers.dev`** sesuai pilihanmu. Nantinya URL Worker kamu berbentuk `https://nitirekso-mcp-relay.<subdomain-kamu>.workers.dev`.

## Deployment

```bash
cd mcp-relay
npm install
npx wrangler login
npx wrangler deploy
```

Saat menjalankan `npx wrangler login`, browser akan terbuka ke halaman otorisasi Cloudflare: klik **Allow** untuk menghubungkan CLI ke akunmu. Setelah `npx wrangler deploy` selesai, verifikasi endpoint `/health` dengan `curl https://<url-worker>/health`.

Konfigurasi deployment berada di [wrangler.toml](wrangler.toml) dengan nama default `nitirekso-mcp-relay` dan `compatibility_date = "2025-05-01"`.

## Catatan Cloudflare Workers Free Plan

Blok migrasi di `wrangler.toml` wajib menggunakan `new_sqlite_classes = ["McpRelaySession"]`:

```toml
[[migrations]]
tag = "v1"
new_sqlite_classes = ["McpRelaySession"]
```

SQLite-backed Durable Objects kompatibel dengan Cloudflare Workers Free Plan, dan kombinasi WebSocket Hibernation + `setWebSocketAutoResponse` memastikan heartbeat `ping`/`pong` dari desktop tidak membangunkan Durable Object sehingga pemakaian kuota tetap minimal.
