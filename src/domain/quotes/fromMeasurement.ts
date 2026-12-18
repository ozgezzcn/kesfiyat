/**
 * Ölçüden teklif kalemi — TEK merkezi hesap. Saf TypeScript, yerel (offline) çalışır.
 * - Ölçü mm (tam sayı), kesin miktar 1e-6 birim (micro), tutar kuruş. Float yok; çarpma/bölme BigInt (mulDivHalfUp).
 * - Metre: micro = mm × 1000 (75 mm = 0,075 m).
 * - m²:    micro = mm1 × mm2 (kesin; 1234 × 567 mm = 0,699678 m²). Erken yuvarlama YOK.
 * - Adet:  micro = adet × 1.000.000; ölçü değeri miktarı ETKİLEMEZ (yalnızca kaynak referansı).
 * - Satır toplamı quote.lineAmount ile (tek finans motoru); yuvarlama yalnızca satır sonunda.
 * - qty_milli (gösterim/eski uyum) = micro / 1000, yarıyı yukarı.
 */
import { formatLength, MAX_COUNT, type LengthUnit, type QuantityUnit } from '../measurements/measurements';
import { formatQuantity, MAX_INPUT_KURUS, mulDivHalfUp, parseMoney, type Kurus, type Milli } from '../money/money';
import { lineAmount, type QuoteItemSource } from './quote';

export type PricingMode = 'length' | 'area' | 'count';

export const PRICING_LABEL: Record<PricingMode, string> = { length: 'Metre', area: 'm²', count: 'Adet' };
export const PRICING_UNIT: Record<PricingMode, QuantityUnit> = { length: 'm', area: 'm²', count: 'adet' };

/** En büyük kalem miktarı: 1.000.000 birim (micro olarak 1e12) — güvenli tam sayı sınırının altında. */
export const MAX_QTY_MICRO = 1_000_000_000_000;

export interface SourceMeasure {
  id: string;
  photoId: string;
  valueMm: number;
  unit: LengthUnit;
  label: string;
}

export interface LineDraft {
  mode: PricingMode;
  primary: SourceMeasure;
  /** m² için ikinci ölçü */
  second?: SourceMeasure | null;
  /** Adet modunda adet */
  count?: number;
  /** Kullanıcının elle girdiği miktar (micro); yoksa hesaplanan kullanılır */
  manualQtyMicro?: number | null;
  unitPrice: Kurus;
}

export interface LineCalc {
  calcQtyMicro: number;
  qtyMicro: number;
  /** Gösterim / eski uyum için milli (yarıyı yukarı) */
  qtyMilli: Milli;
  unit: QuantityUnit;
  /** "420 cm → 4,20 m" · "1,234 m × 0,567 m = 0,699678 m²" · "3 adet" */
  formula: string;
  manual: boolean;
  total: Kurus;
}

export type CalcResult = { ok: true; value: LineCalc } | { ok: false; message: string };

export const microToMilli = (micro: number): Milli => mulDivHalfUp(micro, 1, 1000);

/** Kesin miktar metni: en az 2, gerekirse 6 ondalık ("4,20" · "0,075" · "0,699678"). */
export function formatQtyNumber(micro: number): string {
  const neg = micro < 0;
  const abs = Math.abs(micro);
  const int = formatQuantity(Math.floor(abs / 1_000_000) * 1000, 0);
  let frac = String(abs % 1_000_000).padStart(6, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return `${neg ? '−' : ''}${int},${frac}`;
}

/** Ölçü birimleri (m, m²) her zaman ondalıklı; sayılan birimler (adet, hizmet, set…) tam sayıysa ondalıksız — PDF ile aynı kural. */
export function formatQty(micro: number, unit: QuantityUnit | string): string {
  if (unit !== 'm' && unit !== 'm²' && micro % 1_000_000 === 0) return `${micro / 1_000_000} ${unit}`;
  return `${formatQtyNumber(micro)} ${unit}`;
}

/** Hesaplanan kesin miktar (micro) — kalem oluşturma ve doğrulamada aynı fonksiyon. */
export function calcQtyMicroOf(mode: PricingMode, mms: readonly number[], count: number): number {
  if (mode === 'length') return mms[0] * 1000;
  if (mode === 'area') return mms[0] * mms[1];
  return count * 1_000_000;
}

const validMm = (mm: number) => Number.isSafeInteger(mm) && mm > 0 && mm <= 1_000_000;

export function calcLine(d: LineDraft): CalcResult {
  if (!Number.isSafeInteger(d.unitPrice) || d.unitPrice < 0) return { ok: false, message: 'Birim fiyat geçersiz.' };
  if (!validMm(d.primary.valueMm)) return { ok: false, message: 'Ölçü değeri geçersiz.' };
  let calc: number;
  let formula: string;
  if (d.mode === 'length') {
    calc = calcQtyMicroOf('length', [d.primary.valueMm], 1);
    formula = `${formatLength(d.primary.valueMm, d.primary.unit)} → ${formatQty(calc, 'm')}`;
  } else if (d.mode === 'area') {
    if (!d.second) return { ok: false, message: 'm² için ikinci ölçüyü seçin.' };
    if (d.second.id === d.primary.id) return { ok: false, message: 'Aynı ölçü iki kez seçilemez.' };
    if (!validMm(d.second.valueMm)) return { ok: false, message: 'Ölçü değeri geçersiz.' };
    calc = calcQtyMicroOf('area', [d.primary.valueMm, d.second.valueMm], 1);
    formula = `${formatQty(d.primary.valueMm * 1000, 'm')} × ${formatQty(d.second.valueMm * 1000, 'm')} = ${formatQty(calc, 'm²')}`;
  } else {
    const n = d.count ?? 1;
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_COUNT) return { ok: false, message: 'Adet 1 veya daha büyük bir tam sayı olmalı.' };
    calc = calcQtyMicroOf('count', [], n);
    formula = `${n} adet`;
  }
  const manual = d.manualQtyMicro != null && d.mode !== 'count' && d.manualQtyMicro !== calc;
  const qty = manual && d.manualQtyMicro != null ? d.manualQtyMicro : calc;
  if (!Number.isSafeInteger(qty) || qty <= 0) return { ok: false, message: 'Miktar sıfırdan büyük olmalı.' };
  if (qty > MAX_QTY_MICRO) return { ok: false, message: 'Miktar çok büyük.' };
  const qtyMilli = microToMilli(qty);
  let total = Number.POSITIVE_INFINITY;
  try {
    total = lineAmount({ qtyMilli, qtyMicro: qty, unitPrice: d.unitPrice });
  } catch {
    // güvenli tam sayı aşıldı → aşağıda reddedilir
  }
  if (!Number.isSafeInteger(total) || total > MAX_INPUT_KURUS) return { ok: false, message: 'Satır toplamı çok büyük. Miktarı veya fiyatı kontrol edin.' };
  return { ok: true, value: { calcQtyMicro: calc, qtyMicro: qty, qtyMilli, unit: PRICING_UNIT[d.mode], formula, manual, total } };
}

/** Kalem kaynağı (source_json v2). */
export function itemSource(d: LineDraft, c: LineCalc): QuoteItemSource {
  const ms = d.mode === 'area' && d.second ? [d.primary, d.second] : [d.primary];
  return {
    v: 2,
    photoId: d.primary.photoId,
    photoIds: ms.map((m) => m.photoId),
    measurementIds: ms.map((m) => m.id),
    mode: d.mode,
    snapshotMm: ms.map((m) => m.valueMm),
    count: d.mode === 'count' ? c.qtyMicro / 1_000_000 : 1,
    calcQtyMilli: microToMilli(c.calcQtyMicro),
    calcQtyMicro: c.calcQtyMicro,
    qtyMicro: c.qtyMicro,
    ...(c.manual ? { manualQtyMicro: c.qtyMicro, manualQtyMilli: c.qtyMilli } : {}),
  };
}

/** Kaynağın kesin hesaplanan miktarı (v1 kayıtlarda milli'den). */
export function sourceCalcMicro(s: QuoteItemSource): number {
  return s.calcQtyMicro ?? s.calcQtyMilli * 1000;
}

/** Mükerrer kontrol anahtarı: ölçü sırası önemsiz (m²'de a×b = b×a). */
export function sourceKey(s: Pick<QuoteItemSource, 'mode' | 'measurementIds'>): string {
  return `${s.mode}:${[...s.measurementIds].sort().join(',')}`;
}

/** "Güncelle" önizlemesi: güncel ölçülerle yeni hesaplanan miktar ve satır toplamı (birim fiyat aynı). */
export function refreshPreview(s: QuoteItemSource, currentMm: readonly number[], unitPrice: Kurus): { calcQtyMicro: number; total: Kurus } | null {
  if (s.mode !== 'length' && s.mode !== 'area') return null;
  if (currentMm.length !== (s.mode === 'area' ? 2 : 1) || !currentMm.every(validMm)) return null;
  const calc = calcQtyMicroOf(s.mode, currentMm, 1);
  try {
    return { calcQtyMicro: calc, total: lineAmount({ qtyMilli: microToMilli(calc), qtyMicro: calc, unitPrice }) };
  } catch {
    return null;
  }
}

export type FieldResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** Birim fiyat: "3500" "3500,50" "3.500,50" "0,01". Negatif, belirsiz ve 2'den fazla ondalık reddedilir. 0 = ücretsiz kalem (uyarıyla). */
export function parseUnitPrice(text: string): FieldResult<Kurus> {
  const r = parseMoney(text);
  if (r.ok) return r;
  switch (r.error) {
    case 'empty':
      return { ok: false, message: 'Birim fiyatı girin.' };
    case 'negative':
      return { ok: false, message: 'Birim fiyat negatif olamaz.' };
    case 'too-many-decimals':
      return { ok: false, message: 'Kuruş en fazla 2 hane olabilir (ör. 3.500,50).' };
    case 'too-large':
      return { ok: false, message: 'Birim fiyat çok büyük.' };
    default:
      return { ok: false, message: 'Fiyatı 3.500,50 veya 3500,50 biçiminde girin.' };
  }
}

/** Elle miktar (m / m²): en fazla 6 ondalık (mm² hassasiyeti), sıfırdan büyük. Binlik nokta kabul edilmez. */
export function parseManualQty(text: string): FieldResult<number> {
  const s = text.trim().replace(/\s/g, '');
  if (!s) return { ok: false, message: 'Miktarı girin.' };
  if (!/^\d+([.,]\d*)?$/.test(s)) return { ok: false, message: 'Miktarı 4,50 biçiminde girin.' };
  const [i, d = ''] = s.split(/[.,]/);
  if (d.length > 6) return { ok: false, message: 'Miktar en fazla 6 ondalık olabilir.' };
  if (i.length > 7) return { ok: false, message: 'Miktar çok büyük.' };
  const v = Number(i) * 1_000_000 + Number((d + '000000').slice(0, 6));
  if (v <= 0) return { ok: false, message: 'Miktar sıfırdan büyük olmalı.' };
  if (v > MAX_QTY_MICRO) return { ok: false, message: 'Miktar çok büyük.' };
  return { ok: true, value: v };
}

/** Adet: pozitif tam sayı. */
export function parseCount(text: string): FieldResult<number> {
  const t = text.trim();
  if (!t) return { ok: false, message: 'Adedi girin.' };
  if (!/^\d+$/.test(t)) return { ok: false, message: 'Adet tam sayı olmalı.' };
  const n = Number(t);
  if (n < 1) return { ok: false, message: 'Adet en az 1 olmalı.' };
  if (n > MAX_COUNT) return { ok: false, message: 'Adet çok büyük.' };
  return { ok: true, value: n };
}

/** Elle miktar alanının metni (micro → "4,50", binlik ayırıcısız). */
export function qtyInputText(micro: number): string {
  return formatQtyNumber(micro).replace(/\./g, '');
}

/** Kalemin kesin miktarı (eski kalemde milli'den). */
export const itemQtyMicro = (it: { qty_milli: number; qty_micro: number | null }): number => it.qty_micro ?? it.qty_milli * 1000;

/** Kalem düzenleme önizlemesi: satır toplamı (tek finans motoru); taşma → null. */
export function previewLineTotal(qtyMicro: number, unitPrice: Kurus): Kurus | null {
  if (!Number.isSafeInteger(qtyMicro) || qtyMicro <= 0 || qtyMicro > MAX_QTY_MICRO) return null;
  try {
    const t = lineAmount({ qtyMilli: microToMilli(qtyMicro), qtyMicro, unitPrice });
    return t > MAX_INPUT_KURUS ? null : t;
  } catch {
    return null;
  }
}
