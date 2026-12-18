/**
 * Teklif koşulları girişi (iskonto / KDV / kapora). Saf TypeScript; hesap calcQuote'tadır.
 */
import { formatPercent, parseMoney, type BasisPoints } from '../money/money';
import type { FieldResult } from './fromMeasurement';

/** "%20" "20" "20,5" "7.5" → basis point (2000, 2050, 750). En fazla 2 ondalık, 0–100. */
export function parsePercent(text: string, label = 'Oran'): FieldResult<BasisPoints> {
  const s = text.trim().replace(/^%/, '').replace(/%$/, '').trim();
  if (!s) return { ok: false, message: `${label} girin.` };
  if (!/^\d{1,3}([.,]\d{0,2})?$/.test(s)) return { ok: false, message: `${label} 20 veya 7,5 biçiminde olmalı (en fazla 2 ondalık).` };
  const [i, d = ''] = s.split(/[.,]/);
  const bp = Number(i) * 100 + Number((d + '00').slice(0, 2));
  if (bp > 10000) return { ok: false, message: `${label} %100'den büyük olamaz.` };
  return { ok: true, value: bp };
}

/** bp → giriş metni: 2000 → "20" · 750 → "7,5" */
export function percentInputText(bp: BasisPoints): string {
  return formatPercent(bp).replace('%', '');
}

/** Sabit iskonto tutarı (0 serbest, negatif yok). */
export function parseDiscountAmount(text: string): FieldResult<number> {
  const r = parseMoney(text);
  if (r.ok) return r;
  if (r.error === 'negative') return { ok: false, message: 'İskonto negatif olamaz.' };
  if (r.error === 'empty') return { ok: false, message: 'İskonto tutarını girin.' };
  if (r.error === 'too-many-decimals') return { ok: false, message: 'Kuruş en fazla 2 hane olabilir.' };
  return { ok: false, message: 'Tutarı 1.250,00 biçiminde girin.' };
}

/** KDV hızlı seçimleri (Türkiye'de yaygın oranlar) ve geçerlilik süreleri. */
export const VAT_PRESETS: readonly BasisPoints[] = [2000, 1000, 100, 0];
export const VALIDITY_PRESETS: readonly number[] = [7, 14, 30];
