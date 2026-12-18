/**
 * Para çekirdeği — React Native'den bağımsız, saf TypeScript.
 * Kurallar: tutar = tam sayı kuruş · oran = baz puan (2000 = %20) · miktar = milli birim (4200 = 4,200).
 * Biçim: 93.320,40 ₺ (binlik nokta, ondalık virgül, bölünmez boşluk + ₺). Intl'e bağımlı değil (Hermes).
 */

/** Tam sayı kuruş. 93.320,40 ₺ = 9332040 */
export type Kurus = number;
/** Baz puan. %20 = 2000, %100 = 10000 */
export type BasisPoints = number;
/** Milli birim miktar. 4,20 m = 4200 */
export type Milli = number;

/** Uygulamanın kabul ettiği en büyük tek tutar girişi: 9.999.999.999,99 ₺ */
export const MAX_INPUT_KURUS: Kurus = 999_999_999_999;

export class MoneyError extends Error {}

export function assertKurus(value: number, label = 'tutar'): asserts value is Kurus {
  if (!Number.isSafeInteger(value)) throw new MoneyError(`${label} tam sayı kuruş olmalı: ${value}`);
}

/**
 * round(a × b / d) — simetrik "yarıyı yukarı" (0,5 → 1, −0,5 → −1).
 * Ara çarpım BigInt ile yapılır; sonuç güvenli tam sayı aralığında değilse hata fırlatır (sessiz yuvarlama yok).
 */
export function mulDivHalfUp(a: number, b: number, d: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(d)) {
    throw new MoneyError(`mulDivHalfUp yalnızca güvenli tam sayı kabul eder: ${a}, ${b}, ${d}`);
  }
  if (d === 0) throw new MoneyError('mulDivHalfUp: sıfıra bölme');
  const negative = (a < 0) !== (b < 0) !== (d < 0);
  const n = BigInt(Math.abs(a)) * BigInt(Math.abs(b));
  const D = BigInt(Math.abs(d));
  const q = n / D;
  const r = n % D;
  const rounded = r * 2n >= D ? q + 1n : q;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new MoneyError('mulDivHalfUp: sonuç güvenli tam sayı sınırını aşıyor');
  const res = Number(rounded);
  return negative && res !== 0 ? -res : res;
}

/** Güvenli toplam: her ara sonuç güvenli tam sayı aralığında kalmalı. */
export function sumKurus(values: readonly Kurus[]): Kurus {
  let total = 0;
  for (const v of values) {
    assertKurus(v);
    total += v;
    if (!Number.isSafeInteger(total)) throw new MoneyError('Toplam güvenli tam sayı sınırını aşıyor');
  }
  return total;
}

// ---------------------------------------------------------------- Biçimlendirme

const MINUS = '−'; // "−" — tireden ayırt edilir
const NBSP = ' ';

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export interface MoneyParts {
  /** "" veya "−" */
  sign: string;
  /** "93.320" */
  integer: string;
  /** "40" */
  fraction: string;
  /** "₺" */
  currency: string;
}

export function moneyParts(kurus: Kurus): MoneyParts {
  assertKurus(kurus);
  const abs = Math.abs(kurus);
  return {
    sign: kurus < 0 ? MINUS : '',
    integer: groupThousands(String(Math.floor(abs / 100))),
    fraction: String(abs % 100).padStart(2, '0'),
    currency: '₺',
  };
}

export interface FormatMoneyOptions {
  /** ₺ simgesini ekleme (input alanları için) */
  noSymbol?: boolean;
  /** Pozitif değerde "+" göster (hareket listeleri) */
  showPlus?: boolean;
}

/** 9332040 → "93.320,40 ₺" · −409300 → "−4.093,00 ₺" */
export function formatMoney(kurus: Kurus, opts: FormatMoneyOptions = {}): string {
  const p = moneyParts(kurus);
  const sign = p.sign || (opts.showPlus && kurus > 0 ? '+' : '');
  return `${sign}${p.integer},${p.fraction}${opts.noSymbol ? '' : `${NBSP}₺`}`;
}

/** Ekran okuyucu için tam tutar: "93.320 lira 40 kuruş" */
export function moneyAccessibilityLabel(kurus: Kurus): string {
  const p = moneyParts(kurus);
  const neg = kurus < 0 ? 'eksi ' : '';
  return `${neg}${p.integer} lira ${Number(p.fraction)} kuruş`;
}

/** 2000 → "%20" · 3262 → "%32,62" */
export function formatPercent(bp: BasisPoints): string {
  const int = Math.floor(Math.abs(bp) / 100);
  const frac = Math.abs(bp) % 100;
  const sign = bp < 0 ? MINUS : '';
  if (frac === 0) return `%${sign}${int}`;
  const f = String(frac).padStart(2, '0').replace(/0$/, '');
  return `%${sign}${int},${f}`;
}

// ---------------------------------------------------------------- Türkçe giriş

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ParseError };
export type ParseError = 'empty' | 'invalid' | 'too-many-decimals' | 'ambiguous' | 'too-large' | 'negative';

const ok = <T,>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = <T,>(error: ParseError): ParseResult<T> => ({ ok: false, error });

/** Binlik gruplama doğru mu? "93.320" ✓ · "1.250.000" ✓ · "12.34" ✗ · "1234.567" ✗ */
function isValidGrouping(int: string, sep: string): boolean {
  const groups = int.split(sep);
  if (groups.length === 1) return /^\d+$/.test(int);
  return /^\d{1,3}$/.test(groups[0]) && groups.slice(1).every((g) => /^\d{3}$/.test(g));
}

/**
 * Türkçe tutar girişi → kuruş. Sessiz yanlış dönüşüm YOK; belirsiz giriş hata döner.
 * Kabul: "93.320,40" "93320,40" "93320" "0,50" "1.250,00" "1.250" (= 1.250,00) "6850.5" (Android ondalık noktası)
 * Red: "0,005" (3. ondalık) · "12.34.5" (bozuk gruplama) · "1,234.56" (karışık İngilizce biçim) · "abc"
 * Kural: virgül varsa ondalık ayırıcı virgüldür, noktalar binliktir. Virgül yoksa tek nokta + 1–2 hane ondalık sayılır
 * (iOS/Android sayısal klavye bölgesine göre "." üretebilir); tek nokta + tam 3 hane binliktir ("1.250").
 */
export function parseMoney(input: string, opts: { allowNegative?: boolean; max?: Kurus } = {}): ParseResult<Kurus> {
  let s = input.trim().replace(/[\s ]/g, '').replace(/₺|TL$/i, '');
  if (!s) return fail('empty');
  let negative = false;
  if (/^[-−]/.test(s)) {
    negative = true;
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return fail('invalid');
  const commas = (s.match(/,/g) ?? []).length;
  const dots = (s.match(/\./g) ?? []).length;
  let intPart: string;
  let fracPart = '';
  if (commas > 1) return fail('invalid');
  if (commas === 1) {
    const i = s.indexOf(',');
    intPart = s.slice(0, i);
    fracPart = s.slice(i + 1);
    if (fracPart.includes('.')) return fail('invalid'); // "1,234.56"
    if (dots > 0 && !isValidGrouping(intPart, '.')) return fail('invalid');
    intPart = intPart.replace(/\./g, '');
  } else if (dots === 1) {
    const i = s.indexOf('.');
    const after = s.length - i - 1;
    if (after === 1 || after === 2) {
      intPart = s.slice(0, i);
      fracPart = s.slice(i + 1);
    } else if (after === 3) {
      if (!isValidGrouping(s, '.')) return fail('invalid');
      intPart = s.replace('.', '');
    } else return fail(after > 3 ? 'too-many-decimals' : 'invalid');
  } else if (dots > 1) {
    if (!isValidGrouping(s, '.')) return fail('invalid');
    intPart = s.replace(/\./g, '');
  } else intPart = s;
  if (fracPart.length > 2) return fail('too-many-decimals');
  if (intPart === '' && fracPart === '') return fail('invalid');
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart)) return fail('invalid');
  const intDigits = intPart.replace(/^0+(?=\d)/, '') || '0';
  if (intDigits.length > 13) return fail('too-large');
  const value = Number(intDigits) * 100 + Number((fracPart + '00').slice(0, 2));
  if (!Number.isSafeInteger(value) || value > (opts.max ?? MAX_INPUT_KURUS)) return fail('too-large');
  if (negative && !opts.allowNegative) return fail('negative');
  return ok(negative ? -value : value);
}

/** Miktar girişi → milli birim. "4,20" → 4200 · "3" → 3000 · en fazla 3 ondalık. */
export function parseQuantity(input: string): ParseResult<Milli> {
  const s = input.trim().replace(/\s/g, '');
  if (!s) return fail('empty');
  if (!/^\d+([.,]\d*)?$/.test(s)) return fail('invalid');
  const [i, d = ''] = s.split(/[.,]/);
  if (d.length > 3) return fail('too-many-decimals');
  const value = Number(i) * 1000 + Number((d + '000').slice(0, 3));
  if (!Number.isSafeInteger(value)) return fail('too-large');
  return ok(value);
}

/** Milli miktar gösterimi: 4200 → "4,20" · 4205 → "4,21" (2 hane yarıyı yukarı) · decimals 3 → "4,205" */
export function formatQuantity(milli: Milli, decimals: 0 | 2 | 3 | 'auto' = 2): string {
  const neg = milli < 0;
  const abs = Math.abs(milli);
  const d = decimals === 'auto' ? (abs % 10 !== 0 ? 3 : 2) : decimals;
  const scaled = d === 3 ? abs : mulDivHalfUp(abs, 1, 10 ** (3 - d));
  const base = 10 ** d;
  const int = groupThousands(String(Math.floor(scaled / base)));
  const frac = d ? ',' + String(scaled % base).padStart(d, '0') : '';
  return (neg ? MINUS : '') + int + frac;
}
