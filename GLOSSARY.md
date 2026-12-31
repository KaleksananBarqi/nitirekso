# nitirekso

Glosarium bahasa domain untuk sistem penyimpanan lokal, sinkronisasi antar-perangkat, dan pencadangan pada `nitirekso`.

## Language

**Sync Vault**:
Folder lokal pilihan pengguna yang dipantau aplikasi sinkronisasi eksternal (seperti Syncthing) berisi berkas operation log per perangkat dan berkas media immutable untuk pertukaran data antar-perangkat.
_Avoid_: folder backup, cloud folder, Google Drive folder

**Local Cache**:
Basis data SQLite internal pada setiap perangkat yang berfungsi sebagai indeks query cepat dan tempat kerja lokal, yang isinya selalu dapat dibangun ulang dari Sync Vault.
_Avoid_: database tersinkron, cloud database

**Device Sync**:
Pertukaran dan penggabungan perubahan data jurnal, pengaturan, media, dan kredensial terenkripsi antar-perangkat milik pengguna melalui Sync Vault.
_Avoid_: sync, backup sync

**Exchange Sync**:
Penarikan riwayat transaksi, eksekusi, biaya pendanaan, dan saldo akun dari API bursa kripto secara read-only ke perangkat lokal.
_Avoid_: sync, auto-backup

**Local Snapshot**:
Arsip cadangan point-in-time mandiri ke folder lokal pilihan pengguna untuk pemulihan darurat tanpa ketergantungan jaringan atau pihak ketiga.
_Avoid_: cloud backup, Google Drive backup, sync folder

**Vault Passphrase**:
Sandi rahasia buatan pengguna yang dipakai untuk menurunkan kunci enkripsi kredensial di dalam Sync Vault sehingga rahasia API tetap terlindungi lintas perangkat tanpa server pusat.
_Avoid_: password akun, token cloud, kunci OS

## Antarmuka, Tema & Bahasa

**Neo-Quant Bento Shell**:
Bahasa visual resmi `nitirekso` lintas Desktop dan Android yang memadukan pemisahan bidang tonal tanpa border keras (`--bg-shell`) dengan hierarki Bento di Dashboard, Settings bertab, kontrol Toggle Switch modern, dan target sentuh ramah mobile.
_Avoid_: flat card layout, admin dashboard template

**Unified Theme Engine**:
Mesin tema terpadu yang menyatukan polaritas gelap/terang, koleksi 34 Theme Preset bawaan (32 tema Jawa + 2 tema bawaan `nitirekso`), dan tema kustom pengguna dengan derivasi token surface serta kontras WCAG AA otomatis.
_Avoid_: dark mode toggle terpisah, custom color override

**Theme Preset**:
Paket palet warna lengkap berpolaritas gelap atau terang yang mendefinisikan warna dasar, permukaan, teks, aksen, dan semantik profit/loss secara utuh; koleksi bawaan memakai penamaan Jawa yang selaras dengan ekosistem `trawangan`.
_Avoid_: skema warna, color scheme

**Arekan Localization**:
Sistem pelokalan 3 bahasa aplikasi dengan Basa Jawa Ngoko Arekan (`jv`) sebagai bahasa bawaan, disertai Bahasa Indonesia (`id`) dan English (`en`), sambil mempertahankan istilah trading teknis baku.
_Avoid_: terjemahan manual, hardcoded copy

## Jurnal & Rencana Trading

**Trade Plan Import**:
Alur ekstraksi parameter rencana trading (arah, kandidat entry, stop loss, multi-target, tesis, tag, dan rekomendasi checklist) dari teks Markdown atau catatan singkat ke dalam formulir `TradeEditor` tanpa menimpa data eksekusi Exchange Sync.
_Avoid_: parser hasil trade, auto-trade, pre-trade database

**Checklist Template**:
Daftar aturan disiplin kustom milik pengguna yang disimpan pada pengaturan aplikasi, tersinkronisasi melalui Sync Vault, dan dimuat otomatis pada trade baru serta trade hasil Exchange Sync yang belum pernah dijurnal.
_Avoid_: checklist default keras, daftar tugas global

## Analitik & Visualisasi

**QT Cycle Analytics**:
Pemetaan statistik performa trade (jumlah entry, win, loss, net P&L, win rate, dan rata-rata R) berdasarkan hierarki siklus waktu Quarterly Theory pada zona waktu New York yang peka DST.
_Avoid_: sesi UTC statis, heatmap jam biasa

**Trade Atlas**:
Visualisasi graf interaktif berbasis klaster lobe dan garis relasi untuk menelusuri keterkaitan antar-trade menurut siklus QT, tag, setup, emosi, atau urutan eksekusi.
_Avoid_: network diagram, mind map trade, scatter plot biasa

## Integrasi Agen Eksternal (MCP)

**MCP Bridge**:
Antarmuka Model Context Protocol bawaan desktop `nitirekso` yang memungkinkan agen AI eksternal membaca data jurnal atau memperbarui catatan review secara terkendali selama aplikasi aktif, dengan isolasi mutlak dari kredensial bursa dan kunci AI.
_Avoid_: API publik, plugin cloud, akses database langsung

**Managed Relay**:
Pipa penerus koneksi WebSocket tanpa penyimpanan (*zero-storage*) yang di-deploy masing-masing pengguna di akun Cloudflare Workers Free Plan miliknya sendiri untuk menghubungkan `MCP Bridge` lokal ke harness AI di luar jaringan lokal saat aplikasi aktif, dan otomatis memutus akses begitu aplikasi ditutup.
_Avoid_: cloud server jurnal, sync server, proxy permanen, shared relay bersama

**Mode Privasi MCP**:
Kebijakan penyamaran nominal modal, saldo, PnL, dan biaya transaksi pada respons `MCP Bridge` sehingga agen eksternal hanya melihat rasio R-multiple, harga pasar publik, grade eksekusi, emosi, dan teks jurnal.
_Avoid_: enkripsi jurnal, hide UI balance
