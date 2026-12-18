import type { Migration } from './types';

/**
 * Kesin kalem miktarı (1e-6 birim). m² = mm1 × mm2 tam sayı olarak saklanır; satır toplamı
 * parasal yuvarlamaya kadar hassasiyet kaybetmez. NULL = eski kalem (qty_milli ile hesaplanır, toplamı değişmez).
 * Kilitli teklif kalemleri mevcut tetikleyicilerle korunur; locked_snapshot geriye dönük değişmez.
 */
export const V4_QUOTE_QTY_MICRO: Migration = {
  version: 4,
  name: 'quote_qty_micro',
  statements: [`ALTER TABLE quote_items ADD COLUMN qty_micro INTEGER CHECK (qty_micro IS NULL OR (qty_micro >= 0 AND qty_micro <= 1000000000000000))`],
};
