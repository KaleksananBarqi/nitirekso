# 0007: QT Cycle Analytics Offline-First (NY DST) dan Trade Atlas Berbasis 3D Projection Canvas 2D Tanpa Dependensi Eksternal

Status: accepted

Untuk memungkinkan trader mengevaluasi pola win/loss menurut siklus waktu **Quarterly Theory (QT)** dan menelusuri keterkaitan antar-trade ala graf Obsidian tanpa melanggar prinsip offline-only maupun membebani ukuran bundle Desktop dan Android, kami menetapkan dua keputusan arsitektur berikut:

1. **QT Cycle Analytics murni offline berbasis `entryTime` (UTC ke `America/New_York` DST-aware via `Intl.DateTimeFormat`):** Seluruh 6 lapisan siklus QT (`Yearly`, `Monthly`, `Weekly`, `Daily`, `90-Minute`, `Macro Windows`) serta fase `Pra/Pasca True Open` dihitung deterministik dari timestamp `entryTime` yang sudah tersimpan di SQLite lokal, tanpa mengambil data candle OHLCV historis eksternal untuk mengecek posisi harga terhadap *True Open Price*. Dimensi `session` UTC lama di `src/lib/analytics/dimensions.ts` tetap dipertahankan demi kompatibilitas mundur.
2. **Trade Atlas memakai proyeksi 3D ringan di HTML5 Canvas 2D murni (dengan toggle mode 2D datar), nol dependensi graf/WebGL baru:** Alih-alih menambahkan Three.js, D3, atau Cytoscape, tata letak klaster lobe 3D, rotasi drag, zoom/pinch, *depth sorting*, dan pewarnaan adaptif 34 preset tema Jawa (`themeEngine.ts`) dibangun di atas modul matematika proyeksi TypeScript murni + Canvas 2D.

## Considered Options

- **Three.js / WebGL penuh:** Ditolak karena menambah bobot bundle JS dan ukuran APK Android secara signifikan serta rawan masalah stabilitas konteks WebGL di WebKitGTK Linux dan Android WebView kelas menengah.
- **Fetch OHLCV historis otomatis untuk level harga True Open:** Ditolak karena bertentangan dengan kebijakan *offline-only* (ADR-0003) dan rentan gagal saat offline atau pada pair exchange yang sudah delisted.
- **Menambah route navigasi baru di sidebar/bottom nav:** Ditolak agar bottom navigation mobile tetap ringkas 5 tab (`Dashboard`, `Trades`, `Journal`, `Analytics`, `Settings`) dan seluruh analitik tetap tunduk pada satu filter global di halaman `Analytics`.

## Consequences

- `QT Cycle Analytics` dan `Trade Atlas` bekerja 100% offline, instan tanpa latensi jaringan, dan langsung mengikuti filter global halaman `Analytics` (periode, symbol, exchange, setup).
- Evaluasi *True Open* pada tahap ini berfokus pada **fase waktu** (`Pra-True Open / Q1` vs `Pasca-True Open / Q2-Q4`), bukan perbandingan harga entry terhadap harga pembukaan candle `00:00 NY`.
- Visualisasi `Trade Atlas` tetap menjaga kepatuhan `DESIGN.md` (membaca token CSS langsung dari DOM untuk 34 preset gelap/terang, mendukung `prefers-reduced-motion`, dan hanya me-render saat sub-tab `Trade Atlas` aktif).
