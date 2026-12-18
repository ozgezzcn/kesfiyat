/**
 * Teklif hesap motoru ve teklif güvenliği. Saf TypeScript.
 * Hesap sırası (F4): satır toplamları → ara toplam → iskonto → matrah → KDV (bir kez, matrah üzerinden) → genel toplam → talep edilen kapora.
 */
import { mulDivHalfUp, sumKurus, type BasisPoints, type Kurus, type Milli } from '../money/money';
import type { QuantityMode, QuantityUnit } from '../measurements/measurements';

export type QuoteStatus = 'taslak' | 'gonderildi' | 'onaylandi' | 'reddedildi' | 'revize_edildi';

export type Discount = { type: 'pct'; bp: BasisPoints } | { type: 'amount'; kurus: Kurus } | null;

export interface QuoteLineInput {
  qtyMilli: Milli;
  unitPrice: Kurus;
  /**
   * Kesin miktar (1e-6 birim; m² için mm² ile aynı sayı). Varsa satır toplamı bundan hesaplanır ve yalnızca
   * satır sonunda yuvarlanır (ör. 1234 × 567 mm = 0,699678 m² × 10.000 ₺ = 6.996,78 ₺). Yoksa (şema v4 öncesi
   * kalemler) qtyMilli kullanılır — mevcut toplamlar değişmez.
   */
  qtyMicro?: number | null;
}

export interface QuoteCalc {
  lines: Kurus[];
  subtotal: Kurus;
  discount: Kurus;
  taxBase: Kurus;
  vat: Kurus;
  grandTotal: Kurus;
  depositRequested: Kurus;
  errors: string[];
}

export function lineTotal(qtyMilli: Milli, unitPrice: Kurus): Kurus {
  return mulDivHalfUp(qtyMilli, unitPrice, 1000);
}

/** Tek satır tutarı — tek merkezi kural: kesin miktar varsa onunla, yoksa milli ile. */
export function lineAmount(it: QuoteLineInput): Kurus {
  return it.qtyMicro != null ? mulDivHalfUp(it.qtyMicro, it.unitPrice, 1_000_000) : lineTotal(it.qtyMilli, it.unitPrice);
}

function isRate(bp: number): boolean {
  return Number.isSafeInteger(bp) && bp >= 0 && bp <= 10000;
}

export function calcQuote(items: readonly QuoteLineInput[], discount: Discount, vatBp: BasisPoints, depositBp: BasisPoints = 0): QuoteCalc {
  const errors: string[] = [];
  if (!isRate(vatBp)) throw new RangeError(`KDV oranı geçersiz: ${vatBp}`);
  if (!isRate(depositBp)) throw new RangeError(`Kapora oranı geçersiz: ${depositBp}`);
  for (const it of items) {
    if (!Number.isSafeInteger(it.qtyMilli) || it.qtyMilli < 0) throw new RangeError(`Miktar geçersiz: ${it.qtyMilli}`);
    if (!Number.isSafeInteger(it.unitPrice) || it.unitPrice < 0) throw new RangeError(`Birim fiyat geçersiz: ${it.unitPrice}`);
    if (it.qtyMicro != null && (!Number.isSafeInteger(it.qtyMicro) || it.qtyMicro < 0)) throw new RangeError(`Miktar geçersiz: ${it.qtyMicro}`);
  }
  const lines = items.map(lineAmount);
  const subtotal = sumKurus(lines);
  let disc = 0;
  if (discount?.type === 'pct') {
    if (!isRate(discount.bp)) errors.push('İskonto oranı %0 ile %100 arasında olmalı.');
    disc = mulDivHalfUp(subtotal, Math.min(Math.max(discount.bp, 0), 10000), 10000);
  } else if (discount?.type === 'amount') {
    disc = discount.kurus;
  }
  if (disc < 0) errors.push('İskonto negatif olamaz.');
  if (disc > subtotal) errors.push('İskonto ara toplamdan büyük olamaz.');
  disc = Math.min(Math.max(disc, 0), subtotal);
  const taxBase = subtotal - disc;
  const vat = mulDivHalfUp(taxBase, vatBp, 10000);
  const grandTotal = sumKurus([taxBase, vat]);
  const depositRequested = mulDivHalfUp(grandTotal, depositBp, 10000);
  return { lines, subtotal, discount: disc, taxBase, vat, grandTotal, depositRequested, errors };
}

// ---------------------------------------------------------------- Kâr

export interface ProfitResult {
  profit: Kurus;
  /** kâr / matrah (null: matrah 0) */
  marginBp: BasisPoints | null;
  /** kâr / maliyet (null: maliyet 0) */
  markupBp: BasisPoints | null;
}

export function profit(netSale: Kurus, cost: Kurus): ProfitResult {
  const p = netSale - cost;
  return {
    profit: p,
    marginBp: netSale ? mulDivHalfUp(p, 10000, netSale) : null,
    markupBp: cost ? mulDivHalfUp(p, 10000, cost) : null,
  };
}

export function priceFromMarkup(cost: Kurus, markupBp: BasisPoints): Kurus {
  return cost + mulDivHalfUp(cost, markupBp, 10000);
}

/** Marj %100 veya üstü matematiksel olarak imkânsızdır → null */
export function priceFromMargin(cost: Kurus, marginBp: BasisPoints): Kurus | null {
  if (marginBp >= 10000) return null;
  return mulDivHalfUp(cost, 10000, 10000 - marginBp);
}

// ---------------------------------------------------------------- Kilit ve revizyon

/** Taslak dışındaki her teklif kilitlidir; değişiklik yalnızca yeni revizyonla yapılır. */
export function isQuoteLocked(status: QuoteStatus): boolean {
  return status !== 'taslak';
}

/** Bir teklifin alacak doğurup doğurmadığı (F7): yalnızca onaylı teklif. */
export function createsReceivable(status: QuoteStatus): boolean {
  return status === 'onaylandi';
}

/**
 * Kalemin ölçü kaynağı (source_json). v yoksa şema v4 öncesi biçim (v1); v2 kesin miktar ve kabul bilgisini taşır.
 * Kaynak ölçü/fotoğraf sonradan arşivlense de kalem ve bu anlık kopya korunur.
 */
export interface QuoteItemSource {
  v?: 2;
  photoId: string;
  /** Her ölçünün fotoğrafı (m²'de iki ölçü farklı fotoğraflardan olabilir) — v2 */
  photoIds?: string[];
  measurementIds: string[];
  mode: QuantityMode;
  /** Kalem oluşturulduğu/güncellendiği andaki ölçü değerleri (mm) — sonradan ölçü değişse bile kalem bunu korur */
  snapshotMm: number[];
  count: number;
  /** Kullanıcı hesaplanan miktarı elle değiştirdiyse (milli; v1 uyumu) */
  manualQtyMilli?: Milli;
  calcQtyMilli: Milli;
  /** v2: kesin hesaplanan miktar, teklif miktarı ve elle miktar (1e-6 birim) */
  calcQtyMicro?: number;
  qtyMicro?: number;
  manualQtyMicro?: number;
  /** v2: "Mevcut değeri koru" ile kabul edilen ölçü değerleri — aynı değişiklik için tekrar uyarılmaz */
  ackMm?: number[];
}

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const isIntArr = (x: unknown): x is number[] => Array.isArray(x) && x.every(isInt);
const isStrArr = (x: unknown): x is string[] => Array.isArray(x) && x.every((y) => typeof y === 'string');
const SOURCE_MODES: readonly string[] = ['length', 'sum', 'area', 'count'];
type OptKey = 'manualQtyMilli' | 'calcQtyMicro' | 'qtyMicro' | 'manualQtyMicro';

/**
 * source_json güvenli okuma: bozuk JSON, eksik/yanlış tipli alan veya bilinmeyen sürüm → null
 * (kalem kaynaksız gösterilir, uygulama çökmez). v1 kayıtları olduğu gibi kabul edilir.
 */
export function parseItemSource(json: string | null | undefined): QuoteItemSource | null {
  if (!json) return null;
  let o: unknown;
  try {
    o = JSON.parse(json);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (typeof r.photoId !== 'string' || !isStrArr(r.measurementIds) || !isIntArr(r.snapshotMm) || !isInt(r.count) || !isInt(r.calcQtyMilli)) return null;
  if (typeof r.mode !== 'string' || !SOURCE_MODES.includes(r.mode)) return null;
  if (r.snapshotMm.length !== r.measurementIds.length) return null;
  if (r.v !== undefined && r.v !== 2) return null;
  const out: QuoteItemSource = {
    photoId: r.photoId,
    measurementIds: r.measurementIds,
    mode: r.mode as QuantityMode,
    snapshotMm: r.snapshotMm,
    count: r.count,
    calcQtyMilli: r.calcQtyMilli,
  };
  if (r.v === 2) out.v = 2;
  if (isStrArr(r.photoIds) && r.photoIds.length === r.measurementIds.length) out.photoIds = r.photoIds;
  for (const k of ['manualQtyMilli', 'calcQtyMicro', 'qtyMicro', 'manualQtyMicro'] as OptKey[]) {
    const v = r[k];
    if (isInt(v)) out[k] = v;
  }
  if (isIntArr(r.ackMm) && r.ackMm.length === r.measurementIds.length) out.ackMm = r.ackMm;
  return out;
}

export type SourceState = { kind: 'none' } | { kind: 'ok' } | { kind: 'changed'; currentMm: number[] } | { kind: 'missing' };

/**
 * Kaynak durumu. Yalnızca mm değeri finansal değişikliktir (koordinat, ad, eşdeğer birim değişimi değildir).
 * - Adet modu ölçüden etkilenmez → her zaman ok.
 * - "Mevcut değeri koru" ile kabul edilen değerler (ackMm) tekrar uyarı üretmez; farklı yeni değer yine algılanır.
 * - Ölçü/fotoğraf kaldırıldıysa 'missing' (kalem korunur, güncelleme önerilmez).
 */
export function sourceState(source: QuoteItemSource | null, currentMm: ReadonlyMap<string, number | null>): SourceState {
  if (!source) return { kind: 'none' };
  if (source.mode === 'count') return { kind: 'ok' };
  const cur = source.measurementIds.map((id) => currentMm.get(id));
  if (cur.some((x) => x == null)) return { kind: 'missing' };
  const now = cur as number[];
  if (now.every((x, i) => x === source.snapshotMm[i])) return { kind: 'ok' };
  const ack = source.ackMm;
  if (ack && now.every((x, i) => x === ack[i])) return { kind: 'ok' };
  return { kind: 'changed', currentMm: now };
}

/**
 * Geriye dönük: ölçü sonradan değiştiyse kalem "eski". Kalem miktarı ASLA otomatik değişmez.
 * Adet modunda ölçü değeri miktarı etkilemez → asla eski değildir.
 */
export function isItemStale(source: QuoteItemSource | null, currentMm: ReadonlyMap<string, number | null>): boolean {
  if (!source || source.mode === 'count') return false;
  return source.measurementIds.some((id, i) => {
    const mm = currentMm.get(id);
    return mm == null || mm !== source.snapshotMm[i];
  });
}

/** Revizyon: kilitli tekliften yeni taslak. Onaylı teklif yeni revizyon onaylanana kadar geçerli kalır. */
export function revisionPlan(current: { status: QuoteStatus; revision: number }): {
  newRevision: number;
  supersedeCurrentNow: boolean;
} {
  if (current.status === 'taslak') throw new Error('Taslak teklif doğrudan düzenlenir; revizyon gerekmez.');
  if (current.status === 'revize_edildi') throw new Error('Revize edilmiş tekliften yeniden revizyon açılamaz.');
  return { newRevision: current.revision + 1, supersedeCurrentNow: current.status !== 'onaylandi' };
}

// ---------------------------------------------------------------- Müşteri görünümü (allowlist)

export interface CustomerQuoteItem {
  description: string;
  qtyMilli: Milli;
  /** Kesin miktar (varsa; gösterimde 6 ondalığa kadar) */
  qtyMicro?: number | null;
  unit: QuantityUnit | string;
  unitPrice: Kurus;
  lineTotal: Kurus;
}

/** Müşteriye gösterilen firma bilgileri (allowlist). logo: yalnızca gömülü data:image (harici kaynak yok). */
export interface CustomerCompanyInfo {
  name: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  taxOffice: string;
  taxNo: string;
  iban: string;
  logo: string;
}

/** Müşteriye gösterilen müşteri bilgileri (allowlist; müşteri notu gibi iç alanlar yok). */
export interface CustomerPartyInfo {
  name: string;
  phone: string;
  address: string;
}

/** Yalnızca güvenli, gömülü PNG/JPEG logo kabul edilir; diğer her şey (dosya yolu, URL, SVG) boş olur. */
const SAFE_LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export function safeLogo(v: string | null | undefined): string {
  return v && v.length <= 400_000 && SAFE_LOGO.test(v) ? v : '';
}

export interface CustomerQuoteView {
  /** 2: belge alanları (şema v5+) (firma/müşteri/iş/açıklamalar) anlık görünümde. Eski anlık görünümde yok. */
  v?: 2;
  no: string;
  revision: number;
  date: string;
  validUntil: string | null;
  customerName: string;
  items: CustomerQuoteItem[];
  subtotal: Kurus;
  discount: Kurus;
  taxBase: Kurus;
  vatBp: BasisPoints;
  vat: Kurus;
  grandTotal: Kurus;
  depositBp: BasisPoints;
  depositRequested: Kurus;
  terms: string;
  /** İskonto türü ve oranı (belgede "İskonto (%5)" yazımı için) */
  discountType?: 'pct' | 'amount' | null;
  discountBp?: BasisPoints | null;
  company?: CustomerCompanyInfo;
  customer?: CustomerPartyInfo;
  jobNo?: string;
  jobTitle?: string;
  /** Müşteriye gösterilecek açıklama */
  notes?: string;
  /** Teslimat ve montaj açıklaması */
  deliveryTerms?: string;
}

export interface InternalQuote {
  no: string;
  revision: number;
  date: string;
  validUntil: string | null;
  customerName: string;
  items: { description: string; qtyMilli: Milli; qtyMicro?: number | null; unit: string; unitPrice: Kurus }[];
  discount: Discount;
  vatBp: BasisPoints;
  depositBp: BasisPoints;
  terms: string;
  company?: CustomerCompanyInfo;
  customer?: CustomerPartyInfo;
  jobNo?: string;
  jobTitle?: string;
  notes?: string;
  deliveryTerms?: string;
  /** İç maliyet — müşteri görünümüne ASLA girmez */
  internalCosts?: { label: string; amount: Kurus }[];
  internalNotes?: string;
}

/**
 * Müşteriye giden her çıktı (önizleme, PDF, mesaj) bu fonksiyondan beslenir.
 * Allowlist: alanlar tek tek kopyalanır; iç maliyet/kâr/marj/iç not yapısal olarak taşınamaz.
 */
export function toCustomerQuoteView(q: InternalQuote): CustomerQuoteView {
  const calc = calcQuote(q.items, q.discount, q.vatBp, q.depositBp);
  return {
    no: q.no,
    revision: q.revision,
    date: q.date,
    validUntil: q.validUntil,
    customerName: q.customerName,
    items: q.items.map((it, i) => ({
      description: it.description,
      qtyMilli: it.qtyMilli,
      ...(it.qtyMicro != null ? { qtyMicro: it.qtyMicro } : {}),
      unit: it.unit,
      unitPrice: it.unitPrice,
      lineTotal: calc.lines[i],
    })),
    subtotal: calc.subtotal,
    discount: calc.discount,
    taxBase: calc.taxBase,
    vatBp: q.vatBp,
    vat: calc.vat,
    grandTotal: calc.grandTotal,
    depositBp: q.depositBp,
    depositRequested: calc.depositRequested,
    terms: q.terms,
    v: 2,
    discountType: q.discount?.type ?? null,
    discountBp: q.discount?.type === 'pct' ? q.discount.bp : null,
    ...(q.company
      ? {
          company: {
            name: q.company.name,
            ownerName: q.company.ownerName,
            phone: q.company.phone,
            email: q.company.email,
            address: q.company.address,
            taxOffice: q.company.taxOffice,
            taxNo: q.company.taxNo,
            iban: q.company.iban,
            logo: safeLogo(q.company.logo),
          },
        }
      : {}),
    ...(q.customer ? { customer: { name: q.customer.name, phone: q.customer.phone, address: q.customer.address } } : {}),
    jobNo: q.jobNo ?? '',
    jobTitle: q.jobTitle ?? '',
    notes: q.notes ?? '',
    deliveryTerms: q.deliveryTerms ?? '',
  };
}
