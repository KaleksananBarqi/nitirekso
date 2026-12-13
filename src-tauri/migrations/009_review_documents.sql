-- Migrasi 009 — Dokumen Evaluasi Berkala (Mingguan, Bulanan, Bebas) & Dukungan Media Evaluasi

-- 1. Tabel dokumen evaluasi di luar catatan trade
CREATE TABLE IF NOT EXISTS review_documents (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid         TEXT    NOT NULL UNIQUE,
  period_type  TEXT    NOT NULL CHECK (period_type IN ('weekly', 'monthly', 'free')),
  period_start INTEGER,
  period_end   INTEGER,
  title        TEXT    NOT NULL,
  content_md   TEXT    NOT NULL DEFAULT '',
  tags_json    TEXT    NOT NULL DEFAULT '[]',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  deleted_at   INTEGER,
  hlc          TEXT,
  field_clocks TEXT
);

CREATE INDEX IF NOT EXISTS idx_review_documents_active_updated
  ON review_documents (deleted_at, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_review_documents_period
  ON review_documents (period_type, period_start, period_end);

-- 2. Perluas CHECK constraint media_assets agar menerima kind = 'review_media'
CREATE TABLE IF NOT EXISTS media_assets_v2 (
  sha256        TEXT    PRIMARY KEY,
  kind          TEXT    NOT NULL CHECK (kind IN ('screenshot','share_media','exchange_logo','review_media')),
  ext           TEXT    NOT NULL,
  mime          TEXT    NOT NULL,
  size_bytes    INTEGER NOT NULL,
  original_name TEXT,
  created_at    INTEGER NOT NULL,
  deleted_at    INTEGER
);

INSERT OR IGNORE INTO media_assets_v2 (sha256, kind, ext, mime, size_bytes, original_name, created_at, deleted_at)
  SELECT sha256, kind, ext, mime, size_bytes, original_name, created_at, deleted_at FROM media_assets;

DROP TABLE media_assets;
ALTER TABLE media_assets_v2 RENAME TO media_assets;
