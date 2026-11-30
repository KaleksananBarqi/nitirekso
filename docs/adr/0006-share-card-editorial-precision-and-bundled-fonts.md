# ADR-0006: Gaya Editorial Precision & Bundled Local Fonts pada Kartu Share

## Status

Accepted

## Context

Kartu Share PnL (`PnlCard.tsx`, `AnalyticsCard.tsx`) dan mesin ekspor kanvas (`card-canvas-engine.ts`) sebelumnya menggunakan tumpukan *capsule pill* di header/badge, emoji dekoratif (`🎯`, `💭`, `💡`, `📝`, `⭐`), latar *dot-grid* + *blur orb*, serta *system font stack* polos tanpa pasangan *tabular monospace* dan tanpa pemadatan *whitespace* catatan tesis. Selain memberi kesan generik (*AI slop*), mengandalkan font sistem OS juga membuat hasil ekspor PNG/Video di kanvas rentan berbeda dari pratinjau DOM. Di sisi lain, kebijakan *offline-first* aplikasi desktop melarang pengambilan webfont dari CDN eksternal saat runtime.

## Decision

1. **Arah Visual Editorial Precision (Gaya A):** Menghapus total emoji dekoratif, *dot-grid*, dan *ambient blur orb*; menyederhanakan badge metadata menjadi baris sebaris berpemisah `/` dan satu *directional chip* (`▲ LONG` / `▼ SHORT`); serta menampilkan blok *Trade Thesis* dan *Post-Trade Review* dengan garis aksen kiri dan teks tegak.
2. **Bundled Local `.woff2` Fonts (`src/assets/fonts/`):** Menyertakan berkas `.woff2` lokal untuk `Plus Jakarta Sans` (400, 600, 700) dan `JetBrains Mono` (400, 600, 700) yang didaftarkan melalui `@font-face` di `src/styles/globals.css` dan `ensureShareFontsLoaded()` (`FontFace` API) sebelum rendering ekspor di `media-export-service.ts`.
3. **Pemadatan Catatan Ringkas (`formatShareNoteText`):** Saat `showFullText` mati, baris kosong ganda dirapatkan menjadi pemisah ringkas ` · ` agar kartu tetap proporsional, sedangkan `showFullText` aktif tetap mempertahankan format baris asli pengguna.

## Consequences

- **Positif:** Pratinjau DOM dan hasil ekspor PNG/MP4/WebM/GIF identik secara tipografi (`Plus Jakarta Sans` + `JetBrains Mono` `tabular-nums`), tetap 100% *offline-first*, dan bebas dari pola dekoratif generik.
- **Negatif / Trade-off:** Ukuran bundel aset bertambah ~112 KB untuk 6 berkas `.woff2` Latin lokal, namun masih sangat ringan untuk aplikasi desktop dan Android.
