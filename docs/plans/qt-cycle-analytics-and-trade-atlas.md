# Rencana Implementasi: `QT Cycle Analytics` & `Trade Atlas`

Dokumen ini adalah panduan eksekusi siap pakai untuk mengimplementasikan fitur **QT Cycle Analytics** (pemetaan entry, win, loss, dan auto-insight berbasis siklus Quarterly Theory) serta **Trade Atlas** (visualisasi graf interaktif ber-lobe 3D/2D ala Obsidian Brain) di halaman `Analytics` pada `nitirekso`.

## 0. Konteks, Dokumen Wajib Baca & Keputusan Hasil Grill

Sebelum mengubah kode apa pun, baca dokumen berikut:
1. [GLOSSARY.md](../../GLOSSARY.md): istilah kanonik **`QT Cycle Analytics`**, **`Trade Atlas`**, `Neo-Quant Bento Shell`, `Unified Theme Engine`, `Arekan Localization`.
2. [AGENTS.md](../../AGENTS.md) & [DESIGN.md](../../DESIGN.md): sistem desain `nitirekso` v2 (monochrome editorial restraint, Kertas Editorial / Deep Obsidian + aksen terbatas Warm Brass, anti-slop, kontras WCAG 2.1 AA, tanpa em dash `U+2014`, tanpa emoji dekoratif).
3. [ADR-0003](../adr/0003-offline-only-local-snapshot-no-cloud-backup.md), [ADR-0005](../adr/0005-neo-quant-bento-shell-unified-themes-and-arekan-i18n.md), dan [ADR-0007](../adr/0007-qt-cycle-analytics-and-zero-dep-trade-atlas.md).

### Ringkasan Keputusan Hasil Grill (Q1-Q11, Terkunci)
- **Lokasi & Navigasi (Q1 & Q6):** Terpadu di dalam halaman `Analytics` (`src/routes/Analytics.tsx`) tepat di bawah Global Filter menggunakan 3 sub-tab (`role="tablist"`): **`Ringkasan`** | **`QT Cycle`** | **`Trade Atlas`**. Bottom navigation mobile tetap 5 tab tanpa route baru.
- **Cakupan Siklus QT 100% Offline-First (Q2, Q10, Q11):** Berbasis `trade.entryTime` (epoch ms UTC) yang dikonversi ke zona waktu `America/New_York` (otomatis peka EST/EDT melalui `Intl.DateTimeFormat`, nol library timezone eksternal):
  - **Yearly:** Q1 (Jan-Mar), Q2 (Apr-Jun), Q3 (Jul-Sep), Q4 (Okt-Des).
  - **Monthly:** Minggu penuh (Senin-Minggu) ke-1 s.d. ke-4 (`Q1`-`Q4`), minggu parsial awal bulan sebelum Senin pertama masuk `Pra-Q1 (Distorsi Awal Bulan)`, dan sisa hari minggu ke-5 masuk `Minggu ke-5 (Ekstensi)`.
  - **Weekly (24/7 Kripto):** Q1 (Senin), Q2 (Selasa), Q3 (Rabu), Q4 (Kamis), `Jumat (Non-Q)`, serta `Akhir Pekan (Sabtu-Minggu NY)` dengan pengecualian **Minggu mulai pukul `18:00 NY`** langsung masuk **Weekly Q1 (awal Asia Senin)** sesuai kaidah QT.
  - **Daily (6 jam per kuartal):** Q1 Asia (`18:00-00:00 NY`), Q2 London (`00:00-06:00 NY`), Q3 NY AM (`06:00-12:00 NY`), Q4 NY PM (`12:00-18:00 NY`).
  - **90-Minute (4 blok × 90 menit per sesi 6 jam):** Q1, Q2, Q3, Q4 di dalam tiap sesi Daily, ditambah flag `isBestNy90m` untuk blok `09:00-10:30 NY` (`Daily Q3 · 90m Q3`).
  - **Macro Windows (NY):** `09:45-10:15`, `10:45-11:15`, `11:45-12:15`, atau `Di luar Macro`.
  - **Fase True Open:** `Pra-True Open` (saat `Daily Q1` atau `90m Q1`) vs `Pasca-True Open` (`Q2-Q4`).
  - **Backward Compatibility:** Dimensi `session` UTC lama di `src/lib/analytics/dimensions.ts` tetap dipertahankan di tab `Ringkasan`.
- **Tab `QT Cycle` & Auto-Insight (Q7):** Menampilkan 3 blok utama: (1) **Kartu Auto-Insight Deterministik** (ambang minimal `3` trade per bucket: Zona Bocor Terbesar, Zona Terkuat, Disiplin True Open, Efek Macro Window), (2) **Matriks Heatmap 4×4 (`Daily Q1-Q4 × 90m Q1-Q4`)**, dan (3) **Breakdown 6 Siklus QT** dengan aksi klik untuk langsung melompat ke tab `Trade Atlas` sambil menyorot klaster terkait.
- **Tab `Trade Atlas` (Q3, Q4, Q8, Q9):**
  - Engine **3D Projection di HTML5 Canvas 2D murni** (nol dependency baru) + tombol toggle cepat ke **2D Flat**, mendukung `DRAG - rotate`, `SCROLL/pinch - zoom`, dan *depth sorting*.
  - **1 Trade = 1 Node Tunggal** (tidak pernah diduplikasi). Mode pengelompokan **Lobe** dapat dipilih: `QT Daily` *(default)*, `QT 90m`, `QT Weekly`, `Setup`, `Emosi`, atau `Tag Utama` (tag pertama trade).
  - **Mode Garis Relasi (Edges)** dapat di-switch: `Shared Tags` (berbagi minimal 1 custom tag), `Same Setup`, `Same Emotion`, `Same Symbol`, atau `Streak Chain` (rantai kronologis antar-trade dalam hari/sesi yang sama).
  - **Anti Benang Kusut:** Secara default tiap node hanya merender maksimal **`K=3` garis** ke tetangga terdekat/terkuat dengan opasitas halus; saat node atau lobe di-hover/diklik, seluruh garis yang terhubung ke node tersebut menyala penuh sementara sisanya meredup.
  - **Filter Chip Tag** di bar kontrol untuk menyorot cepat trade bertag tertentu (`#sweep`, `#fomo`, dll.).
  - **Inspector Card** (panel samping di Desktop, bottom sheet di Mobile) berisi ringkasan trade, timestamp NY + badge siklus QT, Net P&L, Grade, Tags, daftar trade tetangga yang terhubung, dan tombol **"Buka di Trade Editor"**.
  - **Privasi (`hidePnl`):** Saat aktif, nominal dollar dimask `••••` **dan** ukuran radius seluruh node diseragamkan agar skala modal tidak bocor di screenshot/konten.

### Guardrails Non-Negosiable (`DESIGN.md` & `AGENTS.md`)
- **Zero Backend / Schema Changes:** Seluruh komputasi berada di frontend TypeScript (`src/`). Tidak menyentuh skema SQLite, Rust backend (`src-tauri/`), maupun Sync Vault oplog.
- **Zero New Dependencies:** Tidak menambah paket npm baru di `package.json`.
- **Kepatuhan `DESIGN.md` v2 (Neo-Quant Bento Shell):**
  - Gunakan token CSS semantik (`--bg-shell`, `--background`, `--card`, `--muted`, `--foreground`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--profit`, `--loss`, `--flat`) agar 100% adaptif terhadap 34 Theme Preset (gelap & terang) dan mode Colorblind-Safe.
  - Dilarang memakai warna hex hardcoded untuk latar, teks, atau status profit/loss di komponen React maupun Canvas.
  - Dilarang memakai emoji dekoratif (`📊`, `🔥`, `💡`, `🧠`, `✨`) di judul, tab, badge, atau kartu insight.
  - Dilarang memakai efek neon/orba blur berlebihan (`DESIGN.md` R-13); di `Trade Atlas`, pendaran halus hanya dipakai secara terkendali sebagai fokus seleksi/kedalaman node agar tetap berkarakter editorial tenang.
  - Seluruh angka statistik, win rate, R-Multiple, dan jam wajib memakai `tabular-nums` (`className="tabular"`).
  - Seluruh target sentuh (tab, tombol, chip tag, sel matriks interaktif) minimal `min-h-11` (`44px`) di mobile dan mendukung navigasi keyboard (`ArrowLeft`/`ArrowRight`/`Home`/`End` pada setiap `role="tablist"`).
  - Hormati `@media (prefers-reduced-motion: reduce)` pada animasi idle/transisi Canvas `Trade Atlas`.
- **Arekan Localization & Copywriting:** Seluruh teks UI baru wajib lewat `useI18n()` / `t()` dengan terjemahan lengkap untuk `jv` (Ngoko Arekan default), `id`, dan `en`. Dilarang menggunakan karakter em dash (`U+2014`).

---

## Fase 1 - Mesin Quarterly Theory DST-Aware & Integrasi `PerformanceReport`

**Tujuan:** Membangun modul murni TypeScript yang memetakan setiap `TradeDetail` ke 6 lapisan siklus QT secara deterministik, menghasilkan matriks 4×4 dan 4 kartu auto-insight, serta mendaftarkan dimensi QT ke `compilePerformanceReport` tanpa memutus test lama.

### File Baru & Modifikasi
- **Baru:** `src/lib/analytics/quarterly-theory.ts`
- **Baru:** `src/lib/analytics/quarterly-theory.test.ts`
- **Edit:** `src/lib/analytics/types.ts`
- **Edit:** `src/lib/analytics/dimensions.ts`
- **Edit:** `src/lib/analytics/performance-report.ts`
- **Edit:** `src/lib/analytics/index.ts`

### Kontrak Data (`src/lib/analytics/quarterly-theory.ts`)
```ts
export type QtYearlyQuarter = 'Y_Q1' | 'Y_Q2' | 'Y_Q3' | 'Y_Q4'

export type QtMonthlyPhase =
    | 'M_PRE_Q1' // Minggu parsial awal bulan sebelum Senin penuh pertama
    | 'M_Q1'
    | 'M_Q2'
    | 'M_Q3'
    | 'M_Q4'
    | 'M_W5' // Ekstensi minggu ke-5 bila ada

export type QtWeeklyPhase =
    | 'W_Q1' // Senin (termasuk Minggu >= 18:00 NY)
    | 'W_Q2' // Selasa
    | 'W_Q3' // Rabu
    | 'W_Q4' // Kamis
    | 'W_FRI' // Jumat (Non-Q)
    | 'W_WEEKEND' // Sabtu & Minggu sebelum 18:00 NY

export type QtDailyQuarter = 'D_Q1' | 'D_Q2' | 'D_Q3' | 'D_Q4'
export type Qt90mQuarter = 'M90_Q1' | 'M90_Q2' | 'M90_Q3' | 'M90_Q4'

export type QtMacroWindow =
    | 'MACRO_0945' // 09:45-10:15 NY
    | 'MACRO_1045' // 10:45-11:15 NY
    | 'MACRO_1145' // 11:45-12:15 NY
    | 'MACRO_NONE'

export type QtTrueOpenPhase = 'PRE_TRUE_OPEN' | 'POST_TRUE_OPEN'

export interface QtNyParts {
    year: number
    month: number // 1-12
    day: number // 1-31
    weekday: number // 0=Minggu, 1=Senin, ..., 6=Sabtu
    hour: number // 0-23
    minute: number // 0-59
    nyDateKey: string // 'YYYY-MM-DD'
    nyTimeLabel: string // 'HH:mm NY'
    nyDayKeyForSession: string // Tanggal sesi QT (pukul >= 18:00 NY ikut hari trading berikutnya)
}

export interface QtMoment {
    ny: QtNyParts
    yearly: QtYearlyQuarter
    monthly: QtMonthlyPhase
    weekly: QtWeeklyPhase
    daily: QtDailyQuarter
    cycle90m: Qt90mQuarter
    macro: QtMacroWindow
    isBestNy90m: boolean // true bila Daily Q3 & 90m Q3 (09:00-10:30 NY)
    trueOpenPhase: QtTrueOpenPhase // PRE_TRUE_OPEN bila daily === 'D_Q1' || cycle90m === 'M90_Q1'
}

export type QtCycleKind = 'daily' | 'cycle90m' | 'weekly' | 'monthly' | 'yearly' | 'macro'

export interface QtBucketStats {
    id: string
    cycle: QtCycleKind
    order: number
    trades: TradeDetail[]
    totalTrades: number
    wins: number
    losses: number
    breakEven: number
    netPnl: number
    winRate: number | null
    avgR: number | null
    profitFactor: number
}

export interface QtMatrixCell {
    daily: QtDailyQuarter
    cycle90m: Qt90mQuarter
    isBestNy90m: boolean
    timeRangeNy: string // mis. '09:00-10:30 NY'
    stats: QtBucketStats
}

export type QtInsightKind = 'biggest_leak' | 'strongest_zone' | 'true_open_discipline' | 'macro_effect'

export interface QtAutoInsight {
    kind: QtInsightKind
    tone: 'profit' | 'loss' | 'neutral'
    sufficientData: boolean
    minSampleSize: number
    primaryBucketId?: string
    primaryCycle?: QtCycleKind
    metrics: {
        trades: number
        wins: number
        losses: number
        winRate: number | null
        netPnl: number
        avgR: number | null
        comparisonWinRate?: number | null
        comparisonNetPnl?: number | null
        comparisonTrades?: number
    }
}

export interface QtAnalyticsReport {
    momentsByTradeId: Map<number, QtMoment>
    bucketsByCycle: Record<QtCycleKind, QtBucketStats[]>
    matrix4x4: QtMatrixCell[] // 16 sel terurut D_Q1..D_Q4 x M90_Q1..M90_Q4
    insights: QtAutoInsight[]
    totalTrades: number
}
```

### Detail Algoritma Wajib Akurat
1. **Ekstraksi Waktu NY DST-Aware (`extractNyParts(epochMs: number): QtNyParts`):**
   - Gunakan singleton `Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })`.
   - Catatan penting: beberapa engine JS mengembalikan `hour: "24"` tepat tengah malam saat `hour12: false`; selalu pakai `hourCycle: 'h23'` dan normalisasi `hour === 24 ? 0 : hour`.
2. **Pemetaan `Daily` & `90-Minute`:**
   - `totalMinutes = hour * 60 + minute`.
   - `D_Q1` (Asia): `18:00-23:59` (`>= 1080`), offset sesi = `totalMinutes - 1080`.
   - `D_Q2` (London): `00:00-05:59` (`0..359`), offset sesi = `totalMinutes`.
   - `D_Q3` (NY AM): `06:00-11:59` (`360..719`), offset sesi = `totalMinutes - 360`.
   - `D_Q4` (NY PM): `12:00-17:59` (`720..1079`), offset sesi = `totalMinutes - 720`.
   - `cycle90m`: `Math.floor(sessionOffsetMinutes / 90)` -> `0: M90_Q1`, `1: M90_Q2`, `2: M90_Q3`, `3: M90_Q4`.
   - `isBestNy90m`: `daily === 'D_Q3' && cycle90m === 'M90_Q3'` (`09:00-10:30 NY`).
3. **Pemetaan `Weekly` (Kripto 24/7):**
   - Jika `weekday === 0` (Minggu) dan `hour >= 18`: masuk **`W_Q1`** (awal sesi Asia hari Senin).
   - Jika `weekday === 1` (Senin): `hour < 18` -> `W_Q1`, `hour >= 18` -> `W_Q2` (awal sesi Asia hari Selasa).
   - Terapkan pergeseran konsisten `18:00 NY` sebagai batas hari trading QT:
     - `effectiveWeekday = hour >= 18 ? (weekday + 1) % 7 : weekday`
     - `1 -> W_Q1`, `2 -> W_Q2`, `3 -> W_Q3`, `4 -> W_Q4`, `5 -> W_FRI`, `6 | 0 -> W_WEEKEND`.
   - *Pengecekan:* Minggu `18:00 NY` -> `effectiveWeekday = 1` -> `W_Q1`. Jumat `18:00 NY` -> `effectiveWeekday = 6` -> `W_WEEKEND`. Sabtu `12:00 NY` -> `W_WEEKEND`. Sangat bersih dan 100% konsisten dengan batas Daily `18:00 NY`!
4. **Pemetaan `Monthly` (Minggu Penuh Senin-Minggu):**
   - Cari tanggal Senin pertama di bulan (`firstMondayDay`): hitung weekday tanggal 1 bulan tersebut (`firstDayWeekday`), lalu `firstMondayDay = firstDayWeekday === 1 ? 1 : ((8 - firstDayWeekday) % 7) + 1` (jika tgl 1 adalah Senin -> 1; Selasa -> 7; Minggu -> 2).
   - Jika `day < firstMondayDay`: `M_PRE_Q1`.
   - Selain itu `fullWeekIndex = Math.floor((day - firstMondayDay) / 7) + 1`: `1 -> M_Q1`, `2 -> M_Q2`, `3 -> M_Q3`, `4 -> M_Q4`, `>= 5 -> M_W5`.
5. **Pemetaan `Yearly`:** `month <= 3 -> Y_Q1`, `<= 6 -> Y_Q2`, `<= 9 -> Y_Q3`, lainnya `Y_Q4`.
6. **Pemetaan `Macro Windows`:**
   - `585 <= totalMinutes < 615` (`09:45-10:15 NY`) -> `MACRO_0945`
   - `645 <= totalMinutes < 675` (`10:45-11:15 NY`) -> `MACRO_1045`
   - `705 <= totalMinutes < 735` (`11:45-12:15 NY`) -> `MACRO_1145`
   - Lainnya -> `MACRO_NONE`.
7. **Mesin Auto-Insight (`MIN_SAMPLE_SIZE = 3`):**
   - `biggest_leak`: Cari bucket dengan `totalTrades >= 3` dari gabungan `daily` dan `matrix4x4` (prioritaskan yang `netPnl < 0`, urut berdasarkan `netPnl` paling negatif lalu `winRate` terendah). Jika tidak ada yang rugi dengan `>= 3` trade, tandai `sufficientData: false` (atau tampilkan kondisi netral positif).
   - `strongest_zone`: Cari bucket dengan `totalTrades >= 3` dan `netPnl > 0` (urut `netPnl` tertinggi lalu `winRate` tertinggi).
   - `true_open_discipline`: Bandingkan seluruh trade `PRE_TRUE_OPEN` vs `POST_TRUE_OPEN` (`sufficientData: pre.trades >= 3 && post.trades >= 3`).
   - `macro_effect`: Bandingkan trade di dalam salah satu `MACRO_0945/1045/1145` vs `MACRO_NONE` (`sufficientData: inMacro.trades >= 3`).
8. **Integrasi `PerformanceReport`:**
   - Tambahkan `'qtDaily' | 'qt90m' | 'qtWeekly' | 'qtMacro'` ke `CanonicalAnalyticsDimension` (`src/lib/analytics/types.ts`) dan `Dimension` (`src/lib/analytics/dimensions.ts`), tanpa mengubah perilaku `session` UTC lama.

### Unit Test Wajib (`src/lib/analytics/quarterly-theory.test.ts`)
- Konversi EST Winter (mis. Desember 2026: `18:00 NY = 23:00 UTC`) dan EDT Summer (mis. Juli 2026: `18:00 NY = 22:00 UTC`).
- Batas tepat pergantian DST (Minggu kedua Maret & Minggu pertama November).
- Pergantian hari trading QT: Minggu `17:59 NY` (`W_WEEKEND`) vs Minggu `18:00 NY` (`W_Q1` & `D_Q1`).
- `Best NY 90m`: `08:59 NY` (`false`), `09:00 NY` (`true`), `10:29 NY` (`true`), `10:30 NY` (`false`).
- `Macro Windows`: batas inklusif awal `09:45` dan eksklusif akhir `10:15`.
- `Monthly`: bulan yang mulai di hari Rabu (tgl 1-5 = `M_PRE_Q1`, tgl 6 = `M_Q1`), bulan yang mulai di hari Senin (tgl 1 = `M_Q1`), dan tanggal 30/31 di minggu ke-5 (`M_W5`).
- Auto-Insight: memastikan bucket dengan `< 3` trade tidak dipromosikan sebagai `biggest_leak` atau `strongest_zone`.

---

## Fase 2 - Mesin Graf `Trade Atlas` (`src/lib/analytics/trade-atlas.ts`)

**Tujuan:** Membangun modul graph builder murni TypeScript (terpisah dari Canvas/React) agar kalkulasi posisi 3D/2D, pembuatan edge `K=3`, adjacency list, dan normalisasi privasi `hidePnl` 100% deterministik dan mudah diuji.

### File Baru
- `src/lib/analytics/trade-atlas.ts`
- `src/lib/analytics/trade-atlas.test.ts`

### Kontrak Data (`src/lib/analytics/trade-atlas.ts`)
```ts
export type AtlasLobeMode = 'qtDaily' | 'qt90m' | 'qtWeekly' | 'setupTag' | 'emotion' | 'primaryTag'
export type AtlasEdgeMode = 'sharedTags' | 'sameSetup' | 'sameEmotion' | 'sameSymbol' | 'streakChain'

export interface AtlasLobe {
    id: string
    labelKey?: string
    labelFallback: string
    center: { x: number; y: number; z: number }
    flatCenter: { x: number; y: number }
    tradeCount: number
    wins: number
    losses: number
    netPnl: number
    winRate: number | null
}

export interface AtlasNode {
    tradeId: number
    detail: TradeDetail
    qt: QtMoment
    lobeId: string
    netPnl: number
    outcome: 'profit' | 'loss' | 'flat'
    position3d: { x: number; y: number; z: number }
    position2d: { x: number; y: number }
    radius: number // 4..11 px (seragam 6 px saat hidePnl = true)
    tagNames: string[] // lowercase normalized untuk matching cepat
}

export interface AtlasEdge {
    id: string
    sourceTradeId: number
    targetTradeId: number
    mode: AtlasEdgeMode
    weight: number // 1..3 (jumlah shared tags atau kedekatan streak)
    reasonLabel: string // mis. '#sweep', 'BTCUSDT', 'Streak 24m'
    isPrimaryVisible: boolean // true bila masuk kuota K=3 default per node
}

export interface AtlasGraph {
    lobeMode: AtlasLobeMode
    edgeMode: AtlasEdgeMode
    lobes: AtlasLobe[]
    nodes: AtlasNode[]
    edges: AtlasEdge[]
    availableTags: { name: string; count: number }[]
    adjacencyByTradeId: Map<number, AtlasEdge[]>
}
```

### Detail Algoritma Layout & Edges
1. **Penentuan Lobe per Trade (`resolveLobeId`):**
   - `qtDaily`: `qt.daily` (`D_Q1`..`D_Q4`).
   - `qt90m`: `qt.cycle90m` (`M90_Q1`..`M90_Q4`).
   - `qtWeekly`: `qt.weekly` (`W_Q1`..`W_WEEKEND`).
   - `setupTag`: `detail.journal?.setupTag?.trim() || '__none__'`.
   - `emotion`: `detail.journal?.emotionTag?.trim() || '__none__'`.
   - `primaryTag`: `detail.tags[0]?.name || '__none__'` (1 trade tetap 1 node di tag pertamanya; tag ke-2/3 tetap terbaca penuh oleh edge `sharedTags` dan chip filter tag).
2. **Posisi 3D & 2D Deterministik (Anti-Loncat saat Re-render):**
   - Tempatkan pusat tiap lobe pada bola 3D memakai *Fibonacci Sphere* (`radius = 1.0`) untuk 3D, dan lingkaran simetris (`radius = 1.0`) untuk mode `2D Flat`.
   - Untuk tiap node di dalam lobe, gunakan PRNG deterministik (`mulberry32(trade.id * 2654435761)`) untuk menyebar node dalam awan sferis lokal berjari-jari `0.28..0.42` di sekitar pusat lobe (dan spiral phyllotaxis lokal pada mode 2D) sehingga posisi setiap trade stabil 100% antar re-render.
3. **Pembangunan Garis Relasi (`buildEdges`, default `maxDefaultDegree = 3`):**
   - **`sharedTags`:** Hubungkan pasangan trade yang memiliki irisan minimal 1 tag di `trade.tags`. Urutkan kandidat tetangga per node berdasarkan `(jumlah tag sama DESC, jarak entryTime ASC)`, lalu tandai `K=3` teratas sebagai `isPrimaryVisible = true`. Simpan sisanya (hingga maks `12` per node) di `adjacencyByTradeId` untuk dinyalakan saat hover/klik.
   - **`sameSetup` / `sameEmotion` / `sameSymbol`:** Hubungkan trade dengan atribut identik (abaikan nilai kosong/null) yang paling berdekatan secara waktu (`K=3` tetangga terdekat).
   - **`streakChain`:** Urutkan seluruh trade berdasarkan `entryTime ASC`. Hubungkan trade `i` ke `i+1` apabila berada pada **`nyDayKeyForSession` yang sama** (sesi hari trading QT yang sama) atau selisih `entryTime` `<= 4 jam`, dengan `reasonLabel` menunjukkan jeda waktu (mis. `18m` / `2j 10m`) dan apakah beruntun loss (*revenge risk*).
4. **Ukuran Node & Mode Privasi:**
   - Saat `hidePnl === true`: seluruh node memiliki `radius = 6`.
   - Saat `hidePnl === false`: skala logaritmik halus `4.5 + Math.min(6.5, Math.log10(1 + Math.abs(netPnl)) * 2.1)`.

### Unit Test Wajib (`src/lib/analytics/trade-atlas.test.ts`)
- 1 trade dengan 3 custom tags tetap menghasilkan tepat 1 `AtlasNode` di mode `primaryTag`, namun terhubung ke trade lain lewat tag ke-2/3 di mode `sharedTags`.
- Posisi 3D & 2D identik 100% pada dua pemanggilan berulang dengan input sama (deterministik).
- Mode `hidePnl: true` menyeragamkan seluruh `node.radius === 6`.
- Jumlah edge `isPrimaryVisible` tidak meledak saat 100 trade berbagi 1 tag sama (tetap terbatasi `K=3` per node).
- Mode `streakChain` menghubungkan trade kronologis dalam sesi hari yang sama dan memutus rantai antar hari yang berjauhan.

---

## Fase 3 - UI `QT Cycle Analytics` (`src/components/analytics/QtCyclePanel.tsx`)

**Tujuan:** Menyajikan hasil `QtAnalyticsReport` dengan bahasa visual `DESIGN.md` v2 (Neo-Quant Bento Shell, kontras tinggi, `tabular-nums`, tanpa emoji dekoratif, tanpa box-in-box border keras).

### File Baru
- `src/components/analytics/QtCyclePanel.tsx`

### Struktur Komponen & Aturan Desain (`DESIGN.md`)
1. **Baris 1: 4 Kartu Auto-Insight (Bento Grid `grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3`):**
   - Wadah tonal `rounded-xl bg-card p-4` (tanpa border 1px seragam keras; gunakan pemisahan tonal di atas `--bg-shell` atau hairline halus `ring-1 ring-border/60`).
   - Kicker uppercase singkat (`text-[11px] font-semibold tracking-[0.04em] text-muted-foreground`), judul temuan tegas (`text-sm font-semibold text-foreground`), angka utama `tabular`, dan subteks ringkas.
   - Warna semantik:
     - **Zona Bocor Terbesar:** indikator garis kiri / teks metrik `--loss` (`text-loss`).
     - **Zona Terkuat:** `--profit` (`text-profit`).
     - **Disiplin True Open:** bandingkan `Pra-True Open (Q1)` vs `Pasca-True Open (Q2-Q4)` dengan aksen `--primary` (Warm Brass).
     - **Efek Macro Window:** bandingkan performa di `Macro (09:45/10:45/11:45 NY)` vs di luar Macro.
   - Jika `sufficientData === false` (`< 3` trade), tampilkan pesan tenang bahwa sampel belum cukup (minimal 3 trade) agar tidak menyesatkan user.
2. **Baris 2: Matriks Heatmap 4×4 (`Daily Q1-Q4 × 90-Minute Q1-Q4`):**
   - Header kolom: `90m Q1 (Pra-TO)`, `90m Q2 (Manipulasi)`, `90m Q3 (Distribusi)`, `90m Q4 (Akhir)`.
   - Header baris: `Q1 Asia (18-00 NY)`, `Q2 London (00-06 NY)`, `Q3 NY AM (06-12 NY)`, `Q4 NY PM (12-18 NY)`.
   - Di mobile (`< 640px`), bungkus dalam `overflow-x-auto` agar tidak memicu horizontal scroll halaman.
   - Setiap sel adalah `<button type="button">` berdimensi nyaman (`min-h-[76px] rounded-lg p-2.5 text-left transition-colors`), menampilkan jam NY (`09:00-10:30`), jumlah entry & `W/L`, Win Rate (`tabular`), dan Net P&L (`<PnlValue hide={hidePnl} />`).
   - Intensitas warna sel memakai `color-mix(in srgb, var(--profit) X%, var(--card))` atau `--loss` (maksimal `22%` mix agar teks `--foreground` selalu lolos kontras WCAG AA `>= 4.5:1` di seluruh 34 preset gelap & terang!).
   - Sel `Daily Q3 × 90m Q3` (`09:00-10:30 NY`) diberi penanda tipis `ring-1 ring-primary` + tag mikro `Best NY`.
   - Klik sel memanggil `onInspectInAtlas({ lobeMode: 'qtDaily', lobeId: cell.daily, filterCycle90m: cell.cycle90m })`.
3. **Baris 3: Breakdown 6 Siklus QT Lengkap:**
   - Tab switcher (`role="tablist"`, navigasi keyboard `ArrowLeft`/`ArrowRight`/`Home`/`End`, target sentuh `min-h-11 sm:min-h-9`) untuk `Daily`, `90-Minute`, `Weekly`, `Monthly`, `Yearly`, `Macro Windows`.
   - Tabel rapi (`overflow-x-auto`) menampilkan: Siklus & Jam NY, Entry, `W / L / BE`, Win Rate (dengan bar proporsional mini `--profit`/`--loss`), Net P&L (`PnlValue`), Avg R (`tabular`), dan tombol aksi **"Lihat di Atlas"** (khusus siklus yang punya lobe langsung: `daily`, `cycle90m`, `weekly`).

---

## Fase 4 - UI `Trade Atlas` Canvas 3D/2D & Inspector

**Tujuan:** Menghadirkan visualisasi graf ber-lobe ala `LOBE - ATLAS - V2` yang 100% menyatu dengan estetika tenang `nitirekso` (`DESIGN.md`), mulus di Desktop & Android, dan langsung terhubung ke `TradeEditor`.

### File Baru
- `src/components/charts/TradeAtlasCanvas.tsx` (renderer HTML5 Canvas 2D + kamera 3D/2D + hit-testing pointer)
- `src/components/analytics/TradeAtlasPanel.tsx` (kontrol bar, filter chip tag, layout responsif Canvas + Inspector Card / Bottom Sheet)

### Spesifikasi Renderer (`TradeAtlasCanvas.tsx`)
1. **Resolusi Tema Langsung dari DOM (`readThemePalette`):**
   - Membaca `getComputedStyle(document.documentElement)` setiap kali tema/preset berubah (`MutationObserver` pada `class`/`style` di `document.documentElement`):
     - `bg`: `--card` (atau `--background`)
     - `fg`: `--foreground`
     - `muted`: `--muted-foreground`
     - `border`: `--border`
     - `accent`: `--primary` (Warm Brass / aksen preset Jawa aktif)
     - `profit`: `--profit`
     - `loss`: `--loss`
     - `flat`: `--flat`
   - Nol warna hex hardcoded! Di tema terang (*Kertas Editorial*), latar Atlas tampil hangat bersih dengan node & garis kontras tinggi; di tema gelap (*Deep Obsidian*), tampil pekat tenang persis nuansa `LOBE - ATLAS - V2`.
2. **Kamera 3D & Mode 2D Flat:**
   - State kamera: `yaw`, `pitch`, `zoom` (`0.6..2.6`), `panX`, `panY`, `projectionMode: '3d' | '2d'`.
   - Proyeksi 3D perspektif sederhana (`fov = 3.2`): rotasi Y (`yaw`) lalu rotasi X (`pitch`), skala `scale = fov / (fov + z)`, *depth sorting* dari `z` terjauh ke terdekat.
   - Mode `2D Flat`: menonaktifkan rotasi dan memakai `node.position2d` dengan pan + zoom klasik ala Obsidian 2D.
   - **Orientasi & Hint:** Di pojok kanan bawah gambar *axis gizmo* minimalis 3-sumbu (X/Y/Z) saat mode 3D, dan di pojok kanan atas teks meta kecil `Drag: putar · Scroll: zoom` (desktop) / `Geser: putar · Cubit: zoom` (mobile).
   - **Motion Safety:** Hanya jalankan `requestAnimationFrame` saat terjadi interaksi drag/zoom/hover/transisi (on-demand rendering, bukan loop 60fps konstan saat diam!), atau bila ada rotasi lambat opsional wajib berhenti otomatis saat `prefers-reduced-motion: reduce` dan saat tab tidak aktif.
3. **Rendering Layer (Urutan Painter's Algorithm):**
   - **Layer 1 (Lobe Halo & Label):** Titik jangkar lobe sangat halus + label lobe di koordinat proyeksi pusat lobe (nama lobe + jumlah trade, mis. `Q3 NY AM · 14`). Jika ada filter tag atau seleksi aktif, lobe tanpa kecocokan diredupkan ke `opacity 0.2`.
   - **Layer 2 (Edges):**
     - Kondisi default (tidak ada hover/select): gambar hanya edge dengan `isPrimaryVisible === true` memakai warna `border`/`muted` dengan `alpha 0.18..0.32` (halus dan bersih).
     - Kondisi node di-hover/diklik: gambar **semua** edge milik node tersebut dari `adjacencyByTradeId` memakai warna `accent` (atau `loss` bila `streakChain` antar 2 loss beruntun) dengan `alpha 0.85` dan tebal `1.4px`, sementara edge lain turun ke `alpha 0.06`.
   - **Layer 3 (Nodes):**
     - Lingkaran node berdasar warna `outcome` (`profit` / `loss` / `flat`) dengan skala kedalaman `z` (`alpha 0.45..1.0`).
     - Node yang dipilih atau sedang di-hover mendapat cincin tipis `1.5px` warna `fg`/`accent` + radial highlight terkendali (tanpa neon blur besar).
4. **Interaksi Pointer & Touch (Desktop + Android):**
   - `touch-action: none` pada elemen `<canvas>`.
   - Single pointer drag: rotasi 3D (mode 3D) atau pan (mode 2D). Bedakan klik vs drag dengan ambang gerak `< 5px`.
   - Wheel zoom (Desktop) & two-finger pinch zoom (Android via pelacakan `Map<pointerId, Point>`).
   - Hit-test klik/hover: cari node terdekat dalam radius `node.screenRadius + 8px` (diperlebar menjadi `+14px` untuk pointer sentuh `pointerType === 'touch'`) dengan prioritas `z` terdekat ke kamera.

### Spesifikasi Kontrol & Inspector (`TradeAtlasPanel.tsx`)
1. **Control Bar Atas (Neo-Quant Bento, responsif wrap):**
   - Select **Lobe (Klaster):** `QT Daily` (default), `QT 90-Minute`, `QT Weekly`, `Setup`, `Emosi`, `Tag Utama`.
   - Select **Garis Relasi:** `Tag Bersama`, `Setup Sama`, `Emosi Sama`, `Symbol Sama`, `Rantai Streak`.
   - Segmented Toggle: **`3D`** | **`2D`** (`min-h-11 sm:min-h-9`).
   - Tombol **`Reset Kamera`** (dan tombol **`Hapus Sorotan`** bila sedang fokus lobe dari tab `QT Cycle`).
2. **Tag Filter Strip:**
   - Barisan chip horizontal (`overflow-x-auto`) untuk top custom tags dari trade terfilter (mis. `#sweep (12)`, `#fomo (5)`). Klik chip mengaktifkan sorotan semua node + garis bertag tersebut.
3. **Inspector Card (Desktop side panel `lg:w-80` / Mobile bottom sheet):**
   - Saat belum ada node dipilih: tampilkan ringkasan lobe aktif (jumlah trade, win rate, net P&L per lobe yang bisa diklik untuk menyorot lobe tersebut).
   - Saat 1 node trade dipilih:
     - Header: Symbol, Badge `Long`/`Short`, Net P&L (`<PnlValue hide={hidePnl} />`), dan Grade eksekusi.
     - Blok **Konteks QT**: Waktu entry NY (`HH:mm NY`), badge `Daily`, `90m`, `Weekly`, `Macro` (bila ada), dan status `Pra/Pasca True Open`.
     - Blok **Jurnal Singkat**: `setupTag`, `emotionTag`, dan daftar `tags`.
     - Blok **Terhubung dengan (`N` trade)**: daftar ringkas trade tetangga beserta alasan relasi (`#sweep`, `Streak 18m`, dll.); klik salah satu langsung memindahkan fokus kamera & seleksi ke trade tersebut.
     - Tombol CTA utama: **"Buka di Trade Editor"** (memanggil `onOpenTrade(selectedNode.detail)`).

---

## Fase 5 - Integrasi `Analytics.tsx`, `App.tsx`, & Arekan Localization (`jv`, `id`, `en`)

### Langkah Eksekusi
1. **`src/App.tsx`:**
   - Teruskan prop `onOpenTrade={setEditing}` ke komponen `<Analytics />` (sekitar baris 410, selaras dengan `onOpen={setEditing}` pada `JournalEntry`).
2. **`src/routes/Analytics.tsx`:**
   - Tambah prop opsional `onOpenTrade?: (detail: TradeDetail) => void`.
   - Tambah state sub-tab `analyticsTab: 'overview' | 'qt' | 'atlas'` (default `'overview'`) dan state `atlasFocus: { lobeMode?: AtlasLobeMode; lobeId?: string } | null`.
   - Render bar sub-tab `role="tablist"` tepat di bawah Global Filter dengan dukungan keyboard penuh (`ArrowLeft`, `ArrowRight`, `Home`, `End`) dan tinggi ramah sentuh `min-h-11 sm:min-h-9`.
   - Hitung `qtReport = useMemo(() => buildQtAnalyticsReport(filtered), [filtered])` secara efisien.
   - Render kondisional:
     - `analyticsTab === 'overview'`: seluruh isi Analytics yang ada saat ini (zero perubahan visual pada tab ini).
     - `analyticsTab === 'qt'`: `<QtCyclePanel report={qtReport} hidePnl={hidePnl} onInspectInAtlas={(focus) => { setAtlasFocus(focus); setAnalyticsTab('atlas') }} />`.
     - `analyticsTab === 'atlas'`: `<TradeAtlasPanel trades={filtered} qtReport={qtReport} hidePnl={hidePnl} initialFocus={atlasFocus} onClearFocus={() => setAtlasFocus(null)} onOpenTrade={onOpenTrade} />` (lazy-mounted: hanya aktif di DOM saat tab dibuka).
3. **`src/lib/i18n/index.ts`:**
   - Tambahkan key translasi lengkap untuk `jv` (Ngoko Arekan default), `id`, dan `en` untuk seluruh label:
     - Sub-tab (`analytics.tab.overview`, `analytics.tab.qt`, `analytics.tab.atlas`).
     - Label 6 siklus QT, nama kuartal (`Q1 Asia`, `Q2 London`, `Q3 NY AM`, `Q4 NY PM`, `Best NY`, `Pra-True Open`, `Pasca-True Open`, `Akhir Pekan`, `Pra-Q1`, `Minggu ke-5`).
     - Judul & narasi 4 kartu Auto-Insight (termasuk kondisi data belum cukup `< 3` trade).
     - Label kontrol `Trade Atlas` (Lobe, Garis Relasi, 3D/2D, Reset Kamera, Tag Filter, Inspector, tombol Buka di Trade Editor, hint drag/scroll/pinch).
   - Pastikan **nol karakter em dash (`U+2014`)** di seluruh string baru.

---

## Fase 6 - Verifikasi & Delivery Gate

Jalankan seluruh verifikasi berikut sebelum menyatakan selesai:
1. **Typecheck & Unit Tests:**
   - `npm run typecheck` (harus lulus tanpa error).
   - `npm test` (lulus 100% termasuk `quarterly-theory.test.ts`, `trade-atlas.test.ts`, dan seluruh test `performance-report.test.ts` & `Analytics.test.ts` yang sudah ada).
   - `npm run build` (memastikan bundle Vite produksi bersih tanpa error dan tanpa penambahan dependency eksternal).
2. **Audit Visual & Aksesibilitas (`DESIGN.md` & `antislop-ui`):**
   - Uji tampilan di minimal 2 preset tema gelap (mis. *Nitirekso Obsidian*, *Keris*) dan 2 preset tema terang (mis. *Kertas Editorial*, *Batik Sogan*) + toggle **Colorblind-Safe**.
   - Uji toggle **`hidePnl`**: pastikan nominal dollar ter-mask di tab `QT Cycle` dan `Trade Atlas` Inspector, serta ukuran seluruh node di `Trade Atlas` seragam.
   - Uji responsivitas viewport mobile (`375px`): tidak ada overflow horizontal halaman, seluruh tombol/tab `>= 44px`, Inspector terbuka sebagai bottom sheet, dan gestur sentuh drag + pinch zoom mulus.
   - Uji navigasi keyboard `ArrowLeft`/`ArrowRight`/`Home`/`End` pada sub-tab Analytics dan tab siklus di `QT Cycle`.
   - Verifikasi nol em dash (`U+2014`) dan nol hardcoded copy pada file baru (`rg "—" src/lib/analytics/quarterly-theory.ts src/lib/analytics/trade-atlas.ts src/components/analytics/ src/components/charts/TradeAtlasCanvas.tsx`).
