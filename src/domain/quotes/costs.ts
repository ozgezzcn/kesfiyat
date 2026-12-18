/**
 * İç maliyet ve kâr (yalnızca işletme sahibine). Saf TypeScript; müşteri görünümüne hiçbir alan taşınmaz.
 * Net satış = iskonto sonrası KDV hariç satış (calcQuote.taxBase).
 * Kâr = net satış − toplam maliyet · Marj = kâr / net satış · Maliyet üstü = kâr / toplam maliyet (basis point, yarıyı yukarı).
 * Eksik maliyet (girilmemiş kalem) 0 sayılmaz: kâr "kesin" gösterilmez, en fazla bu kadar olabileceği belirtilir.
 */
import { MAX_INPUT_KURUS, sumKurus, type BasisPoints, type Kurus } from '../money/money';
import { profit } from './quote';

export type CostKey = 'material' | 'labor' | 'transport' | 'other';
export const COST_KEYS: readonly CostKey[] = ['material', 'labor', 'transport', 'other'];
export const COST_LABEL: Record<CostKey, string> = { material: 'Malzeme', labor: 'İşçilik', transport: 'Nakliye', other: 'Ek giderler' };

/** null: girilmedi */
export type QuoteCosts = Record<CostKey, Kurus | null>;

export const EMPTY_COSTS: QuoteCosts = { material: null, labor: null, transport: null, other: null };

/** none: hiç maliyet yok · partial: bazı kalemler girilmedi · complete: dört kalem de girildi (0 dahil) */
export type CostCompleteness = 'none' | 'partial' | 'complete';

export interface CostSummary {
  completeness: CostCompleteness;
  missing: CostKey[];
  /** Girilen maliyetlerin toplamı */
  totalCost: Kurus;
  netSale: Kurus;
  /** none → null. partial → üst sınır (gerçek kâr bundan düşük olabilir). */
  profit: Kurus | null;
  /** null: hesaplanamaz (net satış 0, maliyet 0 veya maliyet yok) */
  marginBp: BasisPoints | null;
  markupBp: BasisPoints | null;
  /** Kâr negatif (zarar) */
  loss: boolean;
}

export function validateCosts(c: QuoteCosts): string | null {
  for (const k of COST_KEYS) {
    const v = c[k];
    if (v === null) continue;
    if (!Number.isSafeInteger(v) || v < 0) return `${COST_LABEL[k]} tutarı geçersiz.`;
    if (v > MAX_INPUT_KURUS) return `${COST_LABEL[k]} tutarı çok büyük.`;
  }
  return null;
}

export function costSummary(c: QuoteCosts, netSale: Kurus): CostSummary {
  const err = validateCosts(c);
  if (err) throw new RangeError(err);
  if (!Number.isSafeInteger(netSale) || netSale < 0) throw new RangeError(`Net satış geçersiz: ${netSale}`);
  const missing = COST_KEYS.filter((k) => c[k] === null);
  const entered = COST_KEYS.map((k) => c[k]).filter((v): v is Kurus => v !== null);
  const totalCost = sumKurus(entered);
  const completeness: CostCompleteness = missing.length === COST_KEYS.length ? 'none' : missing.length ? 'partial' : 'complete';
  if (completeness === 'none') return { completeness, missing, totalCost, netSale, profit: null, marginBp: null, markupBp: null, loss: false };
  const p = profit(netSale, totalCost);
  // Eksik maliyetle oran gösterilmez (yanıltıcı kesinlik olur); kâr üst sınır olarak gösterilir.
  const exact = completeness === 'complete';
  return {
    completeness,
    missing,
    totalCost,
    netSale,
    profit: p.profit,
    marginBp: exact ? p.marginBp : null,
    markupBp: exact ? p.markupBp : null,
    loss: p.profit < 0,
  };
}
