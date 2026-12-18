/**
 * Ölçü → teklif miktarı. Saf TypeScript, RN bağımsız.
 * Ölçü değerleri tam sayı mm olarak saklanır; kullanıcının girdiği birim ayrıca tutulur.
 * Miktar milli birimdir: 4,20 m = 4200 · 3,78 m² = 3780 · 2 adet = 2000.
 */
import { formatQuantity, mulDivHalfUp, type Milli, type ParseResult } from '../money/money';

export type LengthUnit = 'mm' | 'cm' | 'm';
export type QuantityUnit = 'm' | 'm²' | 'adet';
/** length: tek uzunluk (metre) · sum: birden çok uzunluk toplamı (metre) · area: iki ölçü (m²) · count: adet */
export type QuantityMode = 'length' | 'sum' | 'area' | 'count';

export const UNIT_TO_MM: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000 };
/** Birim başına izin verilen ondalık hane: mm tam sayı, cm 1 hane (= 1 mm), m 3 hane (= 1 mm) */
export const UNIT_DECIMALS: Record<LengthUnit, number> = { mm: 0, cm: 1, m: 3 };
/** Gerçekçi üst sınır: 1 km. Yanlış birim seçimini yakalar (ör. 4200 m yazılması). */
export const MAX_LENGTH_MM = 1_000_000;
export const MAX_COUNT = 100_000;

export class MeasurementError extends Error {}

/** "420" cm → 4200 mm · "4,2" m → 4200 mm · "420,5" cm → 4205 mm. Hassasiyetin altındaki ondalık reddedilir. */
export function parseLength(input: string, unit: LengthUnit): ParseResult<number> {
  const s = input.trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return { ok: false, error: 'empty' };
  if (!/^\d+(\.\d*)?$/.test(s)) return { ok: false, error: 'invalid' };
  const [i, d = ''] = s.split('.');
  const decimals = UNIT_DECIMALS[unit];
  if (d.length > decimals) return { ok: false, error: 'too-many-decimals' };
  const scale = UNIT_TO_MM[unit];
  const frac = decimals ? Number((d + '000').slice(0, decimals)) * (scale / 10 ** decimals) : 0;
  const mm = Number(i) * scale + frac;
  if (!Number.isSafeInteger(mm) || mm > MAX_LENGTH_MM) return { ok: false, error: 'too-large' };
  return { ok: true, value: mm };
}

/** 4200 mm → "420 cm" | "4,20 m" | "4.200 mm" */
export function formatLength(mm: number, unit: LengthUnit): string {
  if (unit === 'mm') return `${formatQuantity(mm * 1000, 0)} mm`;
  if (unit === 'm') return `${formatQuantity(mm, mm % 10 !== 0 ? 3 : 2)} m`;
  const int = formatQuantity(Math.floor(mm / 10) * 1000, 0);
  return `${int}${mm % 10 ? ',' + (mm % 10) : ''} cm`;
}

export interface QuantityResult {
  qtyMilli: Milli;
  unit: QuantityUnit;
  /** Kullanıcıya gösterilen formül: "420 cm → 4,20 m" */
  formula: string;
}

function assertLengths(mms: readonly number[]): void {
  for (const mm of mms) {
    if (!Number.isSafeInteger(mm) || mm <= 0 || mm > MAX_LENGTH_MM) throw new MeasurementError(`Geçersiz ölçü: ${mm}`);
  }
}

/**
 * Ölçülerden teklif miktarı.
 * length: qty = mm (1 mm = 0,001 m) × adet
 * sum:    qty = Σmm × adet
 * area:   qty = round(a_mm × b_mm / 1000) × adet   (a×b/1e6 m² → milli: /1000)
 * count:  qty = adet × 1000
 */
export function quantityFromMeasurements(mode: QuantityMode, mms: readonly number[], count = 1): QuantityResult {
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_COUNT) throw new MeasurementError(`Geçersiz adet: ${count}`);
  const times = count > 1 ? ` × ${count}` : '';
  switch (mode) {
    case 'length': {
      if (mms.length !== 1) throw new MeasurementError('Metre modu tek ölçü ister');
      assertLengths(mms);
      const q = mms[0] * count;
      return { qtyMilli: q, unit: 'm', formula: `${formatLength(mms[0], 'cm')}${times} → ${formatQuantity(q, 'auto')} m` };
    }
    case 'sum': {
      if (mms.length < 1) throw new MeasurementError('Toplam uzunluk en az bir ölçü ister');
      assertLengths(mms);
      const q = mms.reduce((a, b) => a + b, 0) * count;
      const parts = mms.map((x) => formatLength(x, 'cm')).join(' + ');
      return { qtyMilli: q, unit: 'm', formula: `${parts}${times} = ${formatQuantity(q, 'auto')} m` };
    }
    case 'area': {
      if (mms.length !== 2) throw new MeasurementError('Metrekare modu iki ölçü ister');
      assertLengths(mms);
      const q = mulDivHalfUp(mms[0], mms[1], 1000) * count;
      return {
        qtyMilli: q,
        unit: 'm²',
        formula: `${formatQuantity(mms[0], 'auto')} m × ${formatQuantity(mms[1], 'auto')} m${times} = ${formatQuantity(q, 'auto')} m²`,
      };
    }
    case 'count':
      return { qtyMilli: count * 1000, unit: 'adet', formula: `${count} adet` };
  }
}

// ---------------------------------------------------------------- Manuel ölçü girişi

/** Giriş alanı metni (birimsiz, virgüllü): 4200 mm → cm "420" · m "4,2" · mm "4200" */
export function lengthInputText(mm: number, unit: LengthUnit): string {
  const scale = UNIT_TO_MM[unit];
  const int = Math.floor(mm / scale);
  const rest = mm % scale;
  if (!rest) return String(int);
  const frac = String(rest).padStart(String(scale).length - 1, '0').replace(/0+$/, '');
  return `${int},${frac}`;
}

export type LengthInputResult = { ok: true; mm: number } | { ok: false; message: string };

const DECIMAL_HINT: Record<LengthUnit, string> = {
  mm: 'mm için ondalık girilemez.',
  cm: 'cm için en fazla 1 ondalık girilebilir (1 mm hassasiyet).',
  m: 'm için en fazla 3 ondalık girilebilir (1 mm hassasiyet).',
};

/**
 * Kullanıcının metreyle aldığı değer. Türkçe virgül ve nokta kabul edilir.
 * Boş, sıfır, negatif ve hassasiyetin altındaki değerler reddedilir — sessizce yuvarlanmaz.
 */
export function validateLengthInput(text: string, unit: LengthUnit): LengthInputResult {
  const t = text.trim();
  if (!t) return { ok: false, message: 'Ölçü değerini girin.' };
  if (/^[-−]/.test(t)) return { ok: false, message: 'Ölçü negatif olamaz.' };
  const r = parseLength(t, unit);
  if (!r.ok) {
    if (r.error === 'too-many-decimals') return { ok: false, message: DECIMAL_HINT[unit] };
    if (r.error === 'too-large') return { ok: false, message: 'Ölçü çok büyük (en fazla 1 km). Birimi kontrol edin.' };
    return { ok: false, message: 'Yalnızca sayı girin, ör. 420 veya 4,20.' };
  }
  if (r.value <= 0) return { ok: false, message: 'Ölçü sıfırdan büyük olmalı.' };
  return { ok: true, mm: r.value };
}

/** Birim değişince fiziksel ölçü korunur: "420" cm → m "4,2" (100 cm metreye geçince 100 m olmaz). Geçersiz metin olduğu gibi kalır. */
export function convertLengthInput(text: string, from: LengthUnit, to: LengthUnit): string {
  if (from === to) return text;
  const r = validateLengthInput(text, from);
  return r.ok ? lengthInputText(r.mm, to) : text;
}

/** Ad girilmezse: "Ölçü N" (mevcut "Ölçü k" adlarının en büyüğünden sonraki). */
export function defaultMeasurementName(existing: readonly string[]): string {
  let max = existing.length;
  for (const l of existing) {
    const m = /^Ölçü (\d+)$/.exec(l.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Ölçü ${max + 1}`;
}
