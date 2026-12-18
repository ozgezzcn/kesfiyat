import type { Migration } from './types';

/**
 * Teklif belgesi ve iç maliyet.
 * - quotes.delivery_terms: müşteriye gösterilen teslimat/montaj açıklaması.
 * - company.email/address/tax/iban zaten v1'de var; logo_data: küçük, gömülü (data:image/...;base64) firma logosu.
 * - quote_costs: işletmeye özel maliyet (malzeme/işçilik/nakliye/ek gider). NULL = girilmedi (eksik maliyet ≠ 0).
 *   Müşteri görünümüne ve locked_snapshot'a ASLA girmez. Kilitli teklifte maliyet değişmez, revizyonda kopyalanır.
 * - Kilit tetikleyicisi genişletilir: müşteriye giden açıklamalar ve tarihler de gönderim/onay sonrası değişmez.
 * Veri silmez; mevcut teklif toplamları ve anlık görünümler değişmez.
 */
const MONEY = (c: string) => `${c} INTEGER CHECK (${c} IS NULL OR (${c} >= 0 AND ${c} <= 999999999999))`;
const LOCKED = (when: string) => `WHEN (SELECT status FROM quotes WHERE id = ${when}) <> 'taslak' BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`;

export const V5_QUOTE_DOCUMENTS: Migration = {
  version: 5,
  name: 'quote_documents',
  statements: [
    `ALTER TABLE quotes ADD COLUMN delivery_terms TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE company ADD COLUMN logo_data TEXT NOT NULL DEFAULT '' CHECK (logo_data = '' OR (substr(logo_data, 1, 11) = 'data:image/' AND length(logo_data) <= 400000))`,
    `CREATE TABLE IF NOT EXISTS quote_costs (
      quote_id TEXT PRIMARY KEY NOT NULL REFERENCES quotes (id) ON DELETE RESTRICT,
      ${MONEY('material')},
      ${MONEY('labor')},
      ${MONEY('transport')},
      ${MONEY('other')},
      updated_at TEXT NOT NULL
    )`,
    `CREATE TRIGGER IF NOT EXISTS trg_quote_costs_locked_ins BEFORE INSERT ON quote_costs ${LOCKED('NEW.quote_id')}`,
    `CREATE TRIGGER IF NOT EXISTS trg_quote_costs_locked_upd BEFORE UPDATE ON quote_costs ${LOCKED('OLD.quote_id')}`,
    `CREATE TRIGGER IF NOT EXISTS trg_quote_costs_locked_del BEFORE DELETE ON quote_costs ${LOCKED('OLD.quote_id')}`,
    `DROP TRIGGER IF EXISTS trg_quotes_locked_fields`,
    `CREATE TRIGGER trg_quotes_locked_fields BEFORE UPDATE OF discount_type, discount_value, vat_bp, deposit_bp, terms, notes, delivery_terms, quote_day, valid_until_day, locked_snapshot, job_id, no, revision ON quotes
      WHEN OLD.status <> 'taslak'
      BEGIN SELECT RAISE(ABORT, 'QUOTE_LOCKED'); END`,
  ],
};
