# Rencana Implementasi: Trade Plan Import (Hybrid Parser) & Perbaikan Checklist Template

Dokumen ini adalah panduan eksekusi siap pakai untuk agen IDE lokal agar implementasi fitur **Trade Plan Import** di `TradeEditor` dan perbaikan tuntas **Checklist Template** berjalan deterministik, teruji, bebas regresi, dan selaras dengan arsitektur `nitirekso`.

---

## 0. Konteks, Dokumen Wajib Baca & Keputusan Hasil Grill

Sebelum mengubah kode apa pun, baca dokumen berikut:
1. [GLOSSARY.md](../../GLOSSARY.md) - kosakata kanonik (`Trade Plan Import`, `Checklist Template`, `Exchange Sync`, `Sync Vault`, `Device Sync`, `Neo-Quant Bento Shell`, `Arekan Localization`).
2. [AGENTS.md](../../AGENTS.md) & [DESIGN.md](../../DESIGN.md) - guardrail teknis Tauri v2, Neo-Quant Bento Shell, kontras WCAG AA, dan aturan Arekan Localization (`jv`/`id`/`en` tanpa em dash `U+2014`).
3. [ADR-0003](../adr/0003-offline-only-local-snapshot-no-cloud-backup.md) & [ADR-0005](../adr/0005-neo-quant-bento-shell-unified-themes-and-arekan-i18n.md).

### Ringkasan Keputusan Arsitektur (Terkunci)
- **Titik Masuk (Q1):** Fitur **Trade Plan Import** hidup di dalam `TradeEditor` (modal import teks), tanpa membuat tabel/entitas pre-trade terpisah dan tanpa migrasi skema SQLite atau Sync Vault oplog.
- **Mesin Hybrid (Q2 & Q8):** Parser lokal deterministik (Regex/Markdown) selalu berjalan otomatis saat user menempel teks (instan, 100% offline, gratis). Tersedia tombol eksplisit **"Parse pakai AI"** yang memanggil command Rust IPC baru (`parse_trade_plan_with_ai`) memakai konfigurasi AI yang sudah ada di Settings, lalu menyalurkan hasil JSON ke layar preview yang sama.
- **Multi-Entry & Multi-TP (Q3 & Q7):** Skema `PlannedRisk` tetap 1 `plannedStop` dan 1 `plannedTarget`. Modal preview menampilkan pill selector cepat untuk memilih target (default **TP2**, fallback ke TP1 bila hanya ada 1 target) dan entry (default **Entry 1**, hanya untuk Trade Manual yang `entryPrice`-nya masih kosong), sambil menghitung preview `RR Rencana` secara langsung.
- **Format Sumber (Q4):** Mendukung format Markdown Trading Plan 6-bagian (seperti output `smc-prompt` dengan tabel `| Parameter | Nilai |` di Bagian 5 serta ringkasan Confidence/Thesis/Invalidasi di Bagian 6) ditambah fallback pola key-value sederhana (`Bias:`, `Entry:`, `SL:`, `TP1:`, `TP2:`).
- **Perlindungan Data Exchange Sync (Q5):** Pada trade hasil **Exchange Sync**, parser **dilarang menimpa** field Data Posisi (`symbol`, `direction`, `entryPrice`, `exitPrice`, `size`, `realizedPnl`), hanya mengisi `PlannedRisk` (otomatis memicu hitung ulang `riskAmount` dari `entryPrice` dan `size` aktual) dan `TradeJournal`. Jika `Bias` plan berlawanan dengan `direction` bursa, tampilkan banner peringatan mismatch arah. Jika field jurnal sudah terisi, sediakan pilihan mode **Gabung (Append)** atau **Timpa (Replace)**.
- **Pemetaan Jurnal (Q6):** Auto-fill `setupTag` dari Mode Eksekusi/Status Setup; `preTradeThesis` default memakai ringkasan terstruktur (Trade Thesis + level E1/E2/SL/TP1/TP2 + Alasan + Confidence/Skor + Invalidasi & Flip) dengan toggle opsional "Sertakan teks mentah penuh"; `tags` mengekstrak saran tag bersih yang bisa di-toggle di preview.
- **Perbaikan Checklist Template & Auto-Check (Q9, Q10, Q11):**
  - Perbaiki pembacaan `settings.checklistTemplate` di backend Rust (`get_trade_meta` dan `create_trade`), dengan tetap menghormati array kosong bila user sengaja mengosongkan template.
  - Di `TradeEditor`, muat otomatis `checklistTemplate` pada trade yang belum pernah dijurnal (`detail.journal === null && detail.checklist.length === 0`), ditambah tombol eksplisit **"Muat Template"** untuk trade lama yang sudah pernah dijurnal.
  - Parser mengevaluasi rekomendasi centang checklist secara otomatis: heuristik konservatif (anti *false positive*) pada parser lokal, dan evaluasi penuh daftar label checklist aktif pada mode AI. Semua rekomendasi ditampilkan dengan alasan singkat dan bisa di-toggle di modal preview sebelum apply.

### Aturan Non-Negosiable (Guardrails)
- **Zero Schema & Oplog Breaking Changes:** Tidak mengubah struktur tabel SQLite maupun protokol oplog Sync Vault.
- **Privasi AI:** `parse_trade_plan_with_ai` hanya mengirim teks plan yang ditempel user + daftar label checklist aktif. Dilarang mengirim saldo akun, histori trade, atau nominal P&L.
- **Tanpa Em Dash (`U+2014`) & Tanpa Hardcoded Copy:** Seluruh string UI baru wajib lewat `useI18n()` / `t()` dengan terjemahan lengkap untuk `jv` (default), `id`, dan `en`.
- **Aksesibilitas & Mobile:** Semua tombol interaktif dan pill wajib ramah sentuh (`min-h-11 sm:min-h-9`), kontras WCAG AA, dan mendukung navigasi keyboard.
- **Zero Regresi:** `npm run typecheck`, `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml`, dan `npm run build` wajib lulus 100%.

---

## Fase 1 - Perbaikan Tuntas Checklist Template (Rust Backend & `TradeEditor`)

**Akar Masalah Terverifikasi:**
1. `src-tauri/src/db/repositories/trades.rs:754` (`get_trade_meta`) meng-hardcode `DEFAULT_CHECKLIST_TEMPLATE` dan tidak membaca `settings.checklistTemplate`.
2. `src-tauri/src/db/repositories/trades.rs:516-527` (`create_trade`) juga meng-hardcode `DEFAULT_CHECKLIST_TEMPLATE`.
3. `src/routes/TradeEditor.tsx:141` (`toFormState`) menyalin `detail.checklist` apa adanya (`[]` untuk trade hasil **Exchange Sync** yang belum pernah dijurnal), sehingga menampilkan pesan "Template checklist belum diatur" meski sudah diatur di Settings.
*(Catatan: `src-tauri/src/commands/settings.rs` sudah memancarkan `checklistTemplate` ke Sync Vault lewat `vault.emit_setting_if_connected`, sehingga sinkronisasi antar-perangkat tidak memerlukan perubahan oplog.)*

### Langkah Eksekusi
1. **Rust Helper `resolve_checklist_template` (`src-tauri/src/db/repositories/trades.rs`):**
   - Buat fungsi internal `pub fn resolve_checklist_template(conn: &Connection) -> Vec<String>`:
     - Baca `crate::db::repositories::settings::get_setting(conn, "checklistTemplate")`.
     - Jika key **ditemukan** dan berupa `Value::Array(arr)`: ekstrak seluruh string non-kosong yang sudah di-trim. **Hormati array kosong `[]`** jika user sengaja menghapus semua item template.
     - Jika key **belum pernah diset** (`Ok(None)` atau bukan array): kembalikan `DEFAULT_CHECKLIST_TEMPLATE`.
   - Ganti pemakaian `DEFAULT_CHECKLIST_TEMPLATE` di:
     - `get_trade_meta(conn)` (sekitar baris 754).
     - `create_trade` / blok `else if journal.is_none()` (sekitar baris 516-527) memakai `resolve_checklist_template(tx)`.
   - Tambahkan unit test di `src-tauri/src/db/repositories/trades.rs`:
     - `get_trade_meta` mengembalikan default saat `checklistTemplate` belum diset.
     - `get_trade_meta` mengembalikan template kustom setelah `set_settings({ checklistTemplate: [...] })`.
     - `get_trade_meta` mengembalikan `[]` jika user menyimpan array kosong.
     - `create_trade` tanpa `checklist` menggunakan template kustom dari `settings`.
   - Pastikan tes regresi Sync Vault (`test_regression_exchange_sync_preserves_journal_empty_checklist_partial_line_and_snapshot_meta`) tetap hijau 100%.

2. **Mock Adapter Parity (`src/lib/ipc/mock-adapter.ts`):**
   - Pastikan `getTradeMeta()` dan `createTrade()` di `InMemoryMockAdapter` juga membaca `checklistTemplate` dari state settings mock (bukan array hardcoded).

3. **Auto-Load & Tombol "Muat Template" di `TradeEditor` (`src/routes/TradeEditor.tsx`):**
   - Ubah `toFormState(detail: TradeDetail, checklistTemplate: string[]): FormState`:
     - Jika `detail.checklist.length === 0 && detail.journal === null` (trade hasil Exchange Sync yang belum pernah dijurnal): isi `checklist` dengan `checklistTemplate.map((label) => ({ label, checked: false }))`.
     - Jika `detail.journal !== null` (trade sudah pernah dijurnal, termasuk jika user sengaja mengosongkan checklist): pertahankan `detail.checklist` apa adanya agar tidak merusak histori atau menimpa penghapusan sengaja.
   - Pastikan saat `meta?.checklistTemplate` selesai dimuat asinkron dan form belum kotor pada checklist (`detail.journal === null && form.checklist.length === 0`), checklist tersinkron dari `meta.checklistTemplate`.
   - Tambahkan tombol kecil **"Muat Template"** (`t('tradeEditor.checklist.loadTemplate')`) di header bagian Checklist Aturan apabila `checklistTemplate.length > 0`:
     - Saat diklik, mengisi/mengganti daftar checklist di state form dengan `checklistTemplate` aktif (mempertahankan status `checked` bila label identik case-insensitive, dan hanya tersimpan ke DB saat user menekan **Simpan**).
   - Perbaiki teks fallback kosong bila `form.checklist.length === 0` agar membedakan antara template benar-benar kosong vs checklist trade ini sengaja dikosongkan (dengan tombol "Muat Template" langsung di dekatnya bila template tersedia).

### Kriteria Selesai Fase 1
- Menyimpan template baru di *Settings -> Jurnal & AI* langsung tercermin di `TradeEditor` untuk Trade Baru maupun trade Exchange Sync yang belum dijurnal.
- `cargo test --manifest-path src-tauri/Cargo.toml` lulus termasuk seluruh tes Sync Vault.

---

## Fase 2 - Mesin Parser Lokal Deterministik (`src/lib/planParser/`)

**Tujuan:** Membangun modul parser murni TypeScript (tanpa ketergantungan DOM/Tauri/jaringan) yang cepat, deterministik, dan tahan terhadap variasi format Markdown maupun catatan singkat.

### Struktur File Baru
- `src/lib/planParser/types.ts`
- `src/lib/planParser/deterministic.ts`
- `src/lib/planParser/checklistEvaluator.ts`
- `src/lib/planParser/index.ts`
- `src/lib/planParser/deterministic.test.ts`

### Kontrak Data (`src/lib/planParser/types.ts`)
```ts
export type ParseEngine = 'local' | 'ai'

export interface PriceCandidate {
    id: string           // 'E1' | 'E2' | 'TP1' | 'TP2' | 'TP3'
    label: string        // 'Entry 1 (Aggressive)', 'TP2', dst.
    price: number
    note?: string        // keterangan singkat di baris tabel
}

export interface ChecklistRecommendation {
    label: string
    checked: boolean
    reason: string
}

export interface ParsedTradePlan {
    engine: ParseEngine
    symbol: string | null
    direction: 'long' | 'short' | null
    entries: PriceCandidate[]
    defaultEntryId: string | null      // default: E1
    stopLoss: number | null
    stopLossNote: string | null
    targets: PriceCandidate[]
    defaultTargetId: string | null     // default: TP2 (fallback TP1 bila hanya 1 target)
    setupTag: string | null
    statusSetup: string | null
    confidenceLevel: string | null     // mis. 'Low (2/5)'
    confluenceScore: string | null     // mis. '2/5'
    structuredThesis: string           // ringkasan rapi untuk preTradeThesis
    rawText: string                    // teks mentah utuh (untuk toggle teks penuh)
    suggestedTags: string[]            // tag ternormalisasi via normalizeTagName
    checklistRecommendations: ChecklistRecommendation[]
    warnings: string[]                 // mis. 'Symbol tidak ditemukan', 'Status PENDING / Hard Filter 90m Q1'
    confidenceScore: number            // 0..1 indikasi kelengkapan hasil parse lokal
}
```

### Aturan Parsing Deterministik (`deterministic.ts`)
1. **Normalisasi Input:**
   - Bersihkan karakter markdown dekoratif (`**`, `` ` ``) saat mengekstrak nilai numerik dan label.
   - Parser tabel Markdown (`| Parameter | Nilai |`): pecah baris berdasarkan `|`, tahan terhadap sel yang terpotong/kosong di kanan (seperti contoh baris `Jarak Risiko (1R)` / `R multiple TP1` yang terpotong pada teks user).
2. **Ekstraksi Parameter Inti:**
   - **Bias / Direction:** Cari baris tabel `Bias` atau pola key-value `Bias|Arah|Direction|Side`. Petakan `Bearish`/`Short`/`Sell` -> `'short'`, `Bullish`/`Long`/`Buy` -> `'long'`.
   - **Symbol:** Cari pola pair kripto (`\b([A-Z0-9]{2,12})(USDT|USDC|USD|PERP)\b` atau `Pair|Symbol|Asset\s*[:|]\s*([A-Z0-9/_-]+)`). Normalisasi ke format `BTCUSDT` bila ditemukan; jika tidak ada, `null` (jangan menebak).
   - **Entries (`E1`, `E2`, ...):** Tangkap `Entry 1`, `Entry 2`, `Entry` (hindari menangkap teks "Alasan Entry"). Ambil angka harga pertama yang valid di nilai sel (`parseNumericPrice`: dukung desimal titik, hilangkan koma pemisah ribuan bila pola `44,957.1`, hindari angka rasio seperti `0.10x` atau persen `18.0%`).
   - **Stop Loss:** Tangkap baris `Stop Loss` / `SL` (hindari `Alasan SL`). Ekstrak angka harga utama + catatan singkat dalam kurung.
   - **Targets (`TP1`, `TP2`, `TP3`, ...):** Tangkap baris `TP1`, `TP2`, `TP3`, `Take Profit`, `Target` (hindari `Alasan TP1` dan `R multiple TP1`). Set `defaultTargetId` ke **`TP2`** bila tersedia, jika tidak fallback ke **`TP1`** (atau target terakhir yang valid).
   - **Setup & Status:** Ekstrak dari baris `Status Setup` (mis. teks di dalam `[...]` seperti `Mode Sweep / Pullback (Sekunder)` -> `setupTag`, dan status `PENDING (Conditional)` -> `statusSetup`). Fallback ke heading/baris `Setup` atau `Strategi`.
   - **Confidence, Thesis & Invalidasi:** Ekstrak `Total Skor`, `Confidence Level`, `Trade Thesis`, `Invalidasi & Skenario Flip` dari Bagian 6 (atau pola key-value `Thesis:`, `Invalidasi:`).
3. **Pembentukan `structuredThesis`:**
   - Susun teks ringkas dan mudah dibaca (tanpa em dash `U+2014`, maksimal rapi untuk `TextArea`):
     - `Thesis:` (isi `Trade Thesis`)
     - `Rencana Level:` `Entry` (E1/E2), `SL`, `TP1`, `TP2`
     - `Alasan:` ringkasan `Alasan Entry`, `Alasan SL`, `Alasan TP` (bila ada)
     - `Status & Confidence:` status setup + skor konfluensi + confidence level
     - `Invalidasi & Flip:` isi invalidasi (bila ada)
4. **Saran `suggestedTags`:**
   - Ekstrak kandidat bersih dan loloskan lewat `normalizeTagName`: misal `SMC` (jika teks memuat FVG/IDM/DOL/OTE/HTF), nama mode setup singkat (`Sweep_Pullback`, `Continuation`, `Breakout`), status (`Pending`), dan confidence (`Confidence_Low`/`Medium`/`High`).
5. **Heuristik Konservatif Checklist (`checklistEvaluator.ts`):**
   - Evaluasi setiap `label` dari `activeChecklistLabels`:
     - Cocok `stop loss` / `\bsl\b`: `checked = true` hanya jika `stopLoss !== null` dan arahnya valid terhadap entry (bila entry diketahui).
     - Cocok `playbook` / `setup` / `strategi`: `checked = true` jika `setupTag` atau `structuredThesis` terisi.
     - Cocok `rrr` / `r:r` / `risk.?reward`: hitung `computePlannedRR` terhadap target terpilih; ekstrak ambang angka dari label jika ada (mis. `1:2` -> `2.0`, default `1.5`), `checked = true` jika `rr >= threshold`.
     - Cocok `news` / `berita` / `hard filter` / `q1` / `true open`: deteksi penanda negatif (`hard filter`, `pra-true open`, `dilarang keras active`, `news besar`, `high impact`). Jika ada penanda negatif -> `checked = false` dengan alasan eksplisit (mis. `"Teks menyebut Hard Filter 90m Q1"`). Hanya `true` bila teks eksplisit menyebut aman/di luar filter.
     - Label lain (seperti `risk %`, psikologi, emosi): `checked = false` dengan alasan `"Perlu verifikasi manual"`.

### Kriteria Selesai Fase 2
- Unit test `src/lib/planParser/deterministic.test.ts` menguji minimal 6 skenario:
  1. Contoh lengkap Markdown 6-bagian Bearish (E1 `44957.1`, E2 `45032.8`, SL `45265.0`, TP1 `44120.0`, TP2 `43665.0`, default target `TP2`, `direction: 'short'`, `Hard Filter 90m Q1` tidak mencentang checklist filter waktu).
  2. Plan Bullish Long dengan 1 entry & 1 TP (default target `TP1`).
  3. Format key-value singkat (`BTCUSDT SHORT | Entry 65000 | SL 66200 | TP1 63000 | TP2 61500`).
  4. Teks acak/tidak terstruktur mengembalikan `confidenceScore` rendah dan peringatan jelas agar user bisa memilih "Parse pakai AI".
  5. Evaluasi checklist konservatif untuk label berbahasa `id`, `en`, dan `jv`.
  6. Normalisasi angka dengan tanda backtick, kurung, dan sel tabel terpotong.

---

## Fase 3 - Hybrid Fallback "Parse pakai AI" via Rust IPC

**Tujuan:** Memanfaatkan konfigurasi AI terenkripsi yang sudah ada di `src-tauri/src/ai/mod.rs` agar user dapat menekan tombol **"Parse pakai AI"** pada teks bebas/tidak terstruktur dengan aman.

### Langkah Eksekusi
1. **Backend Rust (`src-tauri/src/ai/mod.rs`):**
   - Definisikan struct request & response serde (`#[serde(rename_all = "camelCase")]`):
     - `ParseTradePlanRequest { raw_text: String, checklist_labels: Vec<String> }`
     - `AiParsedPriceCandidate { id: String, label: String, price: f64, note: Option<String> }`
     - `AiChecklistEval { label: String, checked: bool, reason: String }`
     - `AiParsedTradePlan { symbol: Option<String>, direction: Option<String>, entries: Vec<AiParsedPriceCandidate>, stop_loss: Option<f64>, stop_loss_note: Option<String>, targets: Vec<AiParsedPriceCandidate>, setup_tag: Option<String>, status_setup: Option<String>, confidence_level: Option<String>, structured_thesis: Option<String>, suggested_tags: Vec<String>, checklist_evaluations: Vec<AiChecklistEval>, warnings: Vec<String> }`
   - Buat `prepare_plan_parse(conn: &Connection)` (mengambil `(api_key, model, base_url)` dari `get_ai_config` + keyring/vault, gagal dengan pesan ramah jika AI belum dikonfigurasi).
   - Buat `execute_plan_parse(api_key, model, base_url, req: ParseTradePlanRequest) -> Result<AiParsedTradePlan, String>`:
     - Gunakan prompt sistem ketat yang menginstruksikan model mengembalikan **hanya JSON valid** sesuai schema di atas, tanpa mengarang angka yang tidak ada di teks, serta mengevaluasi setiap item di `req.checklist_labels` secara jujur (`checked: false` bila tidak ada bukti di teks).
     - Panggil helper `call_openai` yang sudah ada.
     - Parse JSON secara defensif (strip markdown code fence ` ```json ... ``` ` bila model membungkusnya) dan validasi tipe.
   - Tambahkan unit test Rust untuk sanitasi JSON fence & validasi deserialisasi `AiParsedTradePlan`.

2. **Tauri Command & Registration:**
   - `src-tauri/src/commands/ai.rs`: tambahkan `#[tauri::command] pub async fn parse_trade_plan_with_ai(db: State<'_, DbState>, payload: ParseTradePlanRequest) -> Result<MutationResult<AiParsedTradePlan>, ()>`.
   - `src-tauri/src/lib.rs`: daftarkan `parse_trade_plan_with_ai` ke `tauri::generate_handler![...]`.

3. **Kontrak IPC Frontend:**
   - `shared/ipc-contract.ts`: tambahkan channel & tipe `ParseTradePlanRequest`, `AiParsedTradePlan`.
   - `src/lib/ipc/types.ts`: tambahkan `parseTradePlanWithAi(payload: ParseTradePlanRequest): Promise<AppResult<AiParsedTradePlan>>` pada `AiClient`.
   - `src/lib/ipc/native-adapter.ts`: hubungkan ke `invoke('parse_trade_plan_with_ai', { payload })`.
   - `src/lib/ipc/mock-adapter.ts`: implementasi stub mock yang mengembalikan hasil parser deterministik lokal agar dev web preview & tes tetap jalan.
   - `src/lib/tauri-api.ts`: ekspos `parseTradePlanWithAi` pada `window.api`.

### Kriteria Selesai Fase 3
- `cargo test --manifest-path src-tauri/Cargo.toml` lulus.
- `npm run typecheck` dan `src/lib/ipc/ipc.test.ts` lulus.

---

## Fase 4 - UI Modal Trade Plan Import di `TradeEditor` & Arekan Localization

**Tujuan:** Menyediakan pengalaman paste-preview-apply yang cepat, aman untuk Exchange Sync, patuh Neo-Quant Bento Shell (ADR-0005), dan lengkap dalam 3 bahasa (`jv`, `id`, `en`).

### Langkah Eksekusi
1. **Komponen Baru `src/components/ImportTradePlanModal.tsx`:**
   - **Props:**
     - `isOpen: boolean`
     - `isExchangeSynced: boolean` (berdasarkan `detail !== null && detail.trade.exchange !== 'manual'`)
     - `currentDirection: TradeDirection`
     - `currentEntryPrice: number | null`
     - `currentSize: number | null`
     - `hasExistingJournal: boolean` (true bila `preTradeThesis` / `setupTag` / `tagsInput` sudah berisi)
     - `activeChecklistLabels: string[]`
     - `onApply: (result: ImportTradePlanApplyPayload) => void`
     - `onClose: () => void`
   - **Alur Interaksi di Dalam Modal:**
     1. **Area Paste Teks:** `TextArea` besar + tombol "Tempel dari Clipboard" (fallback aman bila izin clipboard ditolak) & tombol "Bersihkan".
     2. **Auto-Parse Lokal:** Setiap teks ditempel/diubah (debounce ~150ms), langsung jalankan `parseTradePlanLocal(rawText, activeChecklistLabels)`.
     3. **Tombol Eksplisit "Parse pakai AI":**
        - Cek status `window.api.getAiConfig()` saat modal dibuka.
        - Jika `configured === true`: tombol aktif, menampilkan state loading saat memanggil `window.api.parseTradePlanWithAi`, lalu menimpa state preview dengan hasil AI (ditandai badge `AI`).
        - Jika `configured === false`: tombol nonaktif dengan keterangan singkat *"Atur AI di Settings -> Jurnal & AI untuk memakai mode ini"*.
     4. **Panel Preview & Kontrol Pilihan:**
        - **Banner Perlindungan Exchange Sync** (bila `isExchangeSynced`): menegaskan Data Posisi bursa tetap dikunci.
        - **Banner Peringatan Mismatch Arah** (bila `isExchangeSynced && parsed.direction && parsed.direction !== currentDirection`): peringatan kontras tinggi (warning semantic token) agar user sadar plan berlawanan dengan eksekusi aktual.
        - **Pill Selector Target (`plannedTarget`):** Default memilih **TP2** (atau TP1 bila hanya 1 target). Setiap pill menampilkan label + harga + preview `RR Rencana` langsung menggunakan `computePlannedRR(effectiveDirection, effectiveEntry, parsed.stopLoss, target.price)`.
        - **Pill Selector Entry** (hanya aktif bila `!isExchangeSynced && currentEntryPrice === null` dan ada >= 1 entry): default **E1**, bisa klik pindah ke **E2**.
        - **Preview Risiko:** Menampilkan `Stop Loss`, `Target terpilih`, `RR Rencana`, dan estimasi `Nominal Risiko` jika `entryPrice` & `size` sudah ada.
        - **Opsi Tesis:** Toggle antara **Ringkasan Terstruktur (Default)** dan **Teks Mentah Penuh** + preview teksnya yang dapat diedit cepat jika perlu.
        - **Mode Konflik Jurnal** (muncul hanya bila `hasExistingJournal === true`): radio/pill **Gabung (Append)** (default aman) vs **Timpa (Replace)**.
        - **Saran Tag:** Chip yang bisa diklik untuk menyertakan/mengeluarkan tag.
        - **Rekomendasi Auto-Check Checklist:** Daftar item checklist dengan checkbox yang bisa di-toggle manual beserta alasan 1 baris dari parser lokal/AI.
     5. **Aksi Footer:** Tombol **Batal** dan **Terapkan ke Form** (`min-h-11 sm:min-h-9`).

2. **Integrasi ke `src/routes/TradeEditor.tsx`:**
   - Tambahkan tombol **"Import Plan"** (`t('tradeEditor.importPlan.button')`) di header `TradeEditor` (dan opsional tombol kecil di header card *Rencana Risiko* agar mudah ditemukan di mobile).
   - Pada callback `onApply`:
     - Jika `!isExchangeSynced`: isi `symbol` (jika kosong), `direction` (jika trade baru), `entryPrice` (jika kosong dan dipilih).
     - Untuk semua mode (Exchange Sync & Manual):
       - Set `plannedStop` lewat logika yang sama dengan `handlePlannedStopChange` sehingga `riskAmount` otomatis dihitung ulang dari `|effectiveEntry - plannedStop| * size`.
       - Set `plannedTarget` dari target yang dipilih user di modal.
       - Terapkan `setupTag`, `preTradeThesis`, dan `tagsInput` sesuai mode **Gabung** atau **Timpa**.
       - Terapkan status `checked` pada `form.checklist` berdasarkan hasil toggle rekomendasi checklist di modal (tanpa menghapus item checklist yang sudah ada).
     - Tampilkan banner toast singkat bahwa hasil import sudah diterapkan ke form (belum tersimpan ke DB sampai user menekan **Simpan**).

3. **Arekan Localization (`src/lib/i18n/index.ts`):**
   - Tambahkan seluruh key terjemahan baru untuk `tradeEditor.checklist.loadTemplate`, `tradeEditor.importPlan.*` dalam 3 bahasa lengkap:
     - `jv` (Basa Jawa Ngoko Arekan, default)
     - `id` (Bahasa Indonesia)
     - `en` (English)
   - Pastikan tidak ada karakter em dash (`U+2014`) di semua nilai terjemahan.

### Kriteria Selesai Fase 4
- Modal responsif di Desktop dan Android (scroll internal bersih, target sentuh `>= 44px`, tidak bocor nominal USD saat `hidePnl === true`).
- Alur end-to-end: buka trade Exchange Sync -> klik Import Plan -> paste teks 6-bagian -> TP2 terpilih otomatis -> klik Terapkan -> `plannedStop`, `plannedTarget`, `riskAmount`, `plannedRr`, `setupTag`, `preTradeThesis`, `tags`, dan centang `checklist` langsung terisi tanpa mengubah data eksekusi bursa.

---

## Fase 5 - Verifikasi & Delivery Gate

Jalankan seluruh perintah verifikasi ini secara berurutan dan pastikan semuanya lulus tanpa error:
```bash
npm run typecheck
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
```

### Daftar Uji Manual Wajib Sebelum Selesai
- [ ] **Checklist Template (Settings -> Trade Baru):** Ubah daftar checklist di *Settings -> Jurnal & AI*, simpan, lalu buka *Trade Baru* -> item baru langsung muncul (bukan 4 item default lama).
- [ ] **Checklist Template (Exchange Sync):** Buka trade hasil Exchange Sync yang belum pernah dijurnal -> template kustom otomatis termuat; pada trade lama yang sudah pernah dijurnal, klik "Muat Template" memuat template terbaru.
- [ ] **Checklist Kosong Sengaja:** Kosongkan checklist pada trade yang sudah dijurnal dan simpan -> buka ulang trade tersebut -> tetap kosong (tidak muncul ulang sendiri).
- [ ] **Import Plan Lokal (Markdown 6-bagian):** Paste contoh Trading Plan Bearish -> `SL = 45265.0`, default target `TP2 = 43665.0` (1-klik pindah ke `TP1 = 44120.0`), `setupTag` & `preTradeThesis` terisi rapi, item filter waktu `90m Q1` tidak tercentang otomatis.
- [ ] **Import Plan Hybrid AI:** Uji klik "Parse pakai AI" pada teks bebas/tidak beraturan saat AI terkonfigurasi -> hasil JSON masuk ke preview yang sama; saat AI belum dikonfigurasi -> tombol nonaktif dengan petunjuk jelas.
- [ ] **Perlindungan Exchange Sync & Hide USD:** Pastikan field Data Posisi tidak pernah tertimpa, peringatan mismatch arah muncul bila Bias != Direction bursa, dan nominal `riskAmount` tetap tersamarkan bila mode Hide USD aktif.
