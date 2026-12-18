import { phoneKey } from '../../domain/customers/customers';
import { buildSearchText } from '../../domain/text/search';
import type { Migration } from './types';

/**
 * Şema v2. v1 verisine dokunmadan ekler; mevcut kayıtlar korunur.
 * - Türkçe arama alanları (SQLite LIKE/NOCASE Türkçe harfleri bilmez) + telefon rakamları
 * - Durum geçmişi: tür (create/change/undo) ve geri alma bağlantısı; geçmiş değiştirilemez/silinemez
 * - Teklif durum geçişleri yalnızca izinli yönlerde (kilitli teklif taslağa dönemez)
 * - Kilitli teklife başka tekliften kalem taşınamaz (v1 tetikleyicisi yalnızca eski teklife bakıyordu)
 * - İptal edilmiş tahsilatın iptal bilgisi değiştirilemez
 */
export const V2_CUSTOMERS_JOBS: Migration = {
  version: 2,
  name: 'customers_jobs',
  statements: [
    `ALTER TABLE customers ADD COLUMN search_text TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE customers ADD COLUMN phone_digits TEXT NOT NULL DEFAULT ''`,
    `CREATE INDEX IF NOT EXISTS idx_customers_phone_digits ON customers (phone_digits)`,
    `CREATE INDEX IF NOT EXISTS idx_customers_archived ON customers (archived_at)`,
    `ALTER TABLE jobs ADD COLUMN search_text TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE job_status_history ADD COLUMN kind TEXT NOT NULL DEFAULT 'change' CHECK (kind IN ('create','change','undo'))`,
    `ALTER TABLE job_status_history ADD COLUMN undoes_id TEXT REFERENCES job_status_history (id) ON DELETE RESTRICT`,
    `UPDATE job_status_history SET kind = 'create' WHERE from_status IS NULL`,
    `CREATE TRIGGER IF NOT EXISTS trg_job_history_no_delete BEFORE DELETE ON job_status_history
      BEGIN SELECT RAISE(ABORT, 'HISTORY_IMMUTABLE'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_job_history_no_update BEFORE UPDATE ON job_status_history
      BEGIN SELECT RAISE(ABORT, 'HISTORY_IMMUTABLE'); END`,
    `DROP TRIGGER IF EXISTS trg_quote_items_locked_upd`,
    `CREATE TRIGGER trg_quote_items_locked_upd BEFORE UPDATE ON quote_items
      WHEN (SELECT status FROM quotes WHERE id = OLD.quote_id) <> 'taslak'
        OR (SELECT status FROM quotes WHERE id = NEW.quote_id) <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_quotes_status_transition BEFORE UPDATE OF status ON quotes
      WHEN OLD.status <> NEW.status AND NOT (
        (OLD.status = 'taslak' AND NEW.status IN ('gonderildi','onaylandi','revize_edildi')) OR
        (OLD.status = 'gonderildi' AND NEW.status IN ('onaylandi','reddedildi','revize_edildi')) OR
        (OLD.status = 'onaylandi' AND NEW.status = 'revize_edildi') OR
        (OLD.status = 'reddedildi' AND NEW.status = 'revize_edildi')
      )
      BEGIN SELECT RAISE(ABORT, 'QUOTE_TRANSITION'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_payments_void_final BEFORE UPDATE OF void_reason, voided_at ON payments
      WHEN OLD.voided = 1
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
  ],
  run: async (tx) => {
    const customers = await tx.all<{ id: string; name: string; district: string; address: string; phone: string }>('SELECT id, name, district, address, phone FROM customers');
    for (const c of customers) {
      await tx.run('UPDATE customers SET search_text = ?, phone_digits = ? WHERE id = ?', [buildSearchText(c.name, c.district, c.address), phoneKey(c.phone), c.id]);
    }
    const jobs = await tx.all<{ id: string; title: string; no: string }>('SELECT id, title, no FROM jobs');
    for (const j of jobs) await tx.run('UPDATE jobs SET search_text = ? WHERE id = ?', [buildSearchText(j.title, j.no), j.id]);
  },
};
