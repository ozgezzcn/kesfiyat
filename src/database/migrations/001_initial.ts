import type { Migration } from './types';

/**
 * Şema v1.
 * - Tutarlar INTEGER kuruş, oranlar INTEGER baz puan, miktar INTEGER milli birim, ölçü INTEGER mm.
 * - Zaman damgası: ISO-8601 UTC metin ("…Z"). Takvim günü: yerel "YYYY-MM-DD" metin.
 * - Kimlikler cihazda üretilen metin (çevrimdışı). Numaralar (İŞ-/TKL-) number_sequences ile transaction içinde.
 * - Finansal kayıtlar silinmez: ON DELETE RESTRICT, tahsilat DELETE tetikleyicisi engeller; düzeltme = iptal (void).
 * - Fotoğraf dosyası veritabanına konmaz: yalnızca uygulama klasörüne göre göreli yol.
 * - Ölçü koordinatları orijinal görselin piksel uzayındadır (ekran pikseli asla saklanmaz).
 */
const STATUS_JOB = `'kesif','teklif_hazirlandi','onay_bekliyor','onaylandi','uretimde','montaj_bekliyor','tamamlandi','iptal'`;
const STATUS_QUOTE = `'taslak','gonderildi','onaylandi','reddedildi','revize_edildi'`;
const ISO_TS = (col: string) => `CHECK (${col} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T*Z')`;
const DAY = (col: string) => `CHECK (${col} IS NULL OR ${col} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')`;

export const V1_INITIAL: Migration = {
  version: 1,
  name: 'initial',
  statements: [
    `CREATE TABLE IF NOT EXISTS company (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL DEFAULT '',
      owner_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      tax_office TEXT NOT NULL DEFAULT '',
      tax_no TEXT NOT NULL DEFAULT '',
      iban TEXT NOT NULL DEFAULT '',
      default_vat_bp INTEGER NOT NULL DEFAULT 2000 CHECK (default_vat_bp BETWEEN 0 AND 10000),
      default_deposit_bp INTEGER NOT NULL DEFAULT 3000 CHECK (default_deposit_bp BETWEEN 0 AND 10000),
      quote_valid_days INTEGER NOT NULL DEFAULT 14 CHECK (quote_valid_days BETWEEN 1 AND 365),
      quote_terms TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL ${ISO_TS('updated_at')}
    )`,
    `CREATE TABLE IF NOT EXISTS number_sequences (
      kind TEXT NOT NULL CHECK (kind IN ('job','quote')),
      year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2999),
      last_value INTEGER NOT NULL CHECK (last_value >= 0),
      PRIMARY KEY (kind, year)
    )`,
    `CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY NOT NULL,
      type TEXT NOT NULL DEFAULT 'bireysel' CHECK (type IN ('bireysel','kurumsal')),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      phone TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      updated_at TEXT NOT NULL ${ISO_TS('updated_at')},
      archived_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_customers_name ON customers (name)`,
    `CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY NOT NULL,
      no TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
      title TEXT NOT NULL CHECK (length(trim(title)) > 0),
      status TEXT NOT NULL CHECK (status IN (${STATUS_JOB})),
      address TEXT NOT NULL DEFAULT '',
      due_day TEXT ${DAY('due_day')},
      install_at TEXT,
      payment_due_day TEXT ${DAY('payment_due_day')},
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      updated_at TEXT NOT NULL ${ISO_TS('updated_at')}
    )`,
    `CREATE INDEX IF NOT EXISTS idx_jobs_customer ON jobs (customer_id)`,
    `CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs (status)`,
    `CREATE TABLE IF NOT EXISTS job_status_history (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      from_status TEXT CHECK (from_status IS NULL OR from_status IN (${STATUS_JOB})),
      to_status TEXT NOT NULL CHECK (to_status IN (${STATUS_JOB})),
      note TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL ${ISO_TS('at')}
    )`,
    `CREATE INDEX IF NOT EXISTS idx_job_history_job ON job_status_history (job_id, at)`,
    `CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      relative_path TEXT NOT NULL UNIQUE CHECK (
        length(relative_path) > 0 AND substr(relative_path, 1, 1) <> '/' AND
        instr(relative_path, ':') = 0 AND instr(relative_path, '..') = 0
      ),
      title TEXT NOT NULL DEFAULT '',
      width INTEGER NOT NULL CHECK (width > 0),
      height INTEGER NOT NULL CHECK (height > 0),
      orientation INTEGER NOT NULL DEFAULT 1 CHECK (orientation BETWEEN 1 AND 8),
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      archived_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_photos_job ON photos (job_id)`,
    `CREATE TABLE IF NOT EXISTS measurements (
      id TEXT PRIMARY KEY NOT NULL,
      photo_id TEXT NOT NULL REFERENCES photos (id) ON DELETE RESTRICT,
      kind TEXT NOT NULL DEFAULT 'line' CHECK (kind IN ('line')),
      image_width INTEGER NOT NULL CHECK (image_width > 0),
      image_height INTEGER NOT NULL CHECK (image_height > 0),
      orientation INTEGER NOT NULL DEFAULT 1 CHECK (orientation BETWEEN 1 AND 8),
      x1 REAL NOT NULL CHECK (x1 BETWEEN 0 AND image_width),
      y1 REAL NOT NULL CHECK (y1 BETWEEN 0 AND image_height),
      x2 REAL NOT NULL CHECK (x2 BETWEEN 0 AND image_width),
      y2 REAL NOT NULL CHECK (y2 BETWEEN 0 AND image_height),
      value_mm INTEGER CHECK (value_mm IS NULL OR value_mm BETWEEN 1 AND 1000000),
      unit TEXT NOT NULL DEFAULT 'cm' CHECK (unit IN ('mm','cm','m')),
      label TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      updated_at TEXT NOT NULL ${ISO_TS('updated_at')},
      archived_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_measurements_photo ON measurements (photo_id)`,
    `CREATE TABLE IF NOT EXISTS quotes (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      no TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision >= 1),
      status TEXT NOT NULL CHECK (status IN (${STATUS_QUOTE})),
      quote_day TEXT NOT NULL ${DAY('quote_day')},
      valid_until_day TEXT ${DAY('valid_until_day')},
      discount_type TEXT CHECK (discount_type IS NULL OR discount_type IN ('pct','amount')),
      discount_value INTEGER NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
      vat_bp INTEGER NOT NULL CHECK (vat_bp BETWEEN 0 AND 10000),
      deposit_bp INTEGER NOT NULL CHECK (deposit_bp BETWEEN 0 AND 10000),
      terms TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      internal_notes TEXT NOT NULL DEFAULT '',
      locked_snapshot TEXT,
      sent_at TEXT,
      approved_at TEXT,
      superseded_by TEXT REFERENCES quotes (id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      updated_at TEXT NOT NULL ${ISO_TS('updated_at')},
      UNIQUE (no, revision),
      CHECK (discount_type = 'pct' AND discount_value <= 10000 OR discount_type IS NOT 'pct'),
      CHECK (status = 'taslak' OR locked_snapshot IS NOT NULL)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_quotes_job ON quotes (job_id)`,
    // Bir işte en fazla bir onaylı ve en fazla bir taslak teklif.
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_quotes_one_approved ON quotes (job_id) WHERE status = 'onaylandi'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_quotes_one_draft ON quotes (job_id) WHERE status = 'taslak'`,
    `CREATE TABLE IF NOT EXISTS quote_items (
      id TEXT PRIMARY KEY NOT NULL,
      quote_id TEXT NOT NULL REFERENCES quotes (id) ON DELETE RESTRICT,
      position INTEGER NOT NULL CHECK (position >= 0),
      description TEXT NOT NULL CHECK (length(trim(description)) > 0),
      qty_milli INTEGER NOT NULL CHECK (qty_milli >= 0),
      unit TEXT NOT NULL,
      unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
      source_json TEXT CHECK (source_json IS NULL OR json_valid(source_json)),
      UNIQUE (quote_id, position)
    )`,
    // Kilitli teklif: kalemi değiştirmek/eklemek/silmek ve finansal alanları güncellemek veritabanı seviyesinde engellenir.
    `CREATE TRIGGER IF NOT EXISTS trg_quote_items_locked_ins BEFORE INSERT ON quote_items
      WHEN (SELECT status FROM quotes WHERE id = NEW.quote_id) <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_quote_items_locked_upd BEFORE UPDATE ON quote_items
      WHEN (SELECT status FROM quotes WHERE id = OLD.quote_id) <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_quote_items_locked_del BEFORE DELETE ON quote_items
      WHEN (SELECT status FROM quotes WHERE id = OLD.quote_id) <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_quotes_locked_fields BEFORE UPDATE OF discount_type, discount_value, vat_bp, deposit_bp, terms, locked_snapshot, job_id, no, revision ON quotes
      WHEN OLD.status <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_quotes_no_delete BEFORE DELETE ON quotes
      WHEN OLD.status <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
    `CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      request_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('kapora','ara','kalan','iade','diger')),
      method TEXT NOT NULL CHECK (method IN ('nakit','havale','kart','cek')),
      amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 999999999999),
      payment_day TEXT NOT NULL ${DAY('payment_day')},
      note TEXT NOT NULL DEFAULT '',
      voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
      void_reason TEXT,
      voided_at TEXT,
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      CHECK (voided = 0 OR (length(trim(void_reason)) > 0 AND voided_at IS NOT NULL))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_payments_job ON payments (job_id, payment_day)`,
    // Tahsilat silinmez; tutar/tür/iş değiştirilmez; iptal geri alınamaz (yeni kayıt girilir).
    `CREATE TRIGGER IF NOT EXISTS trg_payments_no_delete BEFORE DELETE ON payments
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_payments_immutable BEFORE UPDATE OF id, job_id, request_id, kind, method, amount, payment_day, created_at ON payments
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_payments_no_unvoid BEFORE UPDATE OF voided ON payments
      WHEN OLD.voided = 1 AND NEW.voided = 0
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
  ],
};
