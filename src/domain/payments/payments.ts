/**
 * Tahsilat ve bakiye. Saf TypeScript.
 * - Tutar her zaman POZİTİF kuruştur; yön türden gelir (iade = para çıkışı).
 * - İptal (void) edilen hareket silinmez, hesaba katılmaz.
 * - Bakiye türetilir, saklanmaz: kalan = onaylı teklif toplamı − net tahsilat.
 * - Talep edilen kapora teklif koşuludur; tahsilattan bağımsızdır.
 */
import { isDayKey, type DayKey } from '../dates/dates';
import { mulDivHalfUp, sumKurus, type Kurus } from '../money/money';

export type PaymentKind = 'kapora' | 'ara' | 'kalan' | 'iade' | 'diger';
/** 'cek' yalnızca eski kayıtlar için geçerlidir; yeni girişte Nakit / Havale-EFT / Kart / Diğer sunulur. */
export type PaymentMethod = 'nakit' | 'havale' | 'kart' | 'cek' | 'diger';

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = { nakit: 'Nakit', havale: 'Havale/EFT', kart: 'Kredi/Banka kartı', cek: 'Çek', diger: 'Diğer' };
export const ENTRY_METHODS: readonly PaymentMethod[] = ['nakit', 'havale', 'kart', 'diger'];
/** Tahsilat formundaki türler. İade, iade edilecek tahsilat seçilerek girilir. */
export const ENTRY_KINDS: readonly PaymentKind[] = ['kapora', 'ara', 'kalan', 'iade'];

export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = {
  kapora: 'Kapora',
  ara: 'Ara ödeme',
  kalan: 'Kalan ödeme',
  iade: 'İade',
  diger: 'Diğer',
};

export interface PaymentLike {
  kind: PaymentKind;
  /** > 0 kuruş */
  amount: Kurus;
  voided: boolean;
}

export type BalanceState = 'none' | 'unpaid' | 'partial' | 'paid' | 'overpaid';

export class PaymentError extends Error {}

export function validatePaymentAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new PaymentError('Tutar sıfırdan büyük tam sayı kuruş olmalı.');
}

/** Hareketin bakiyeye etkisi: tahsilat +, iade −, iptal 0. */
export function signedAmount(p: PaymentLike): Kurus {
  if (p.voided) return 0;
  return p.kind === 'iade' ? -p.amount : p.amount;
}

export interface JobFinance {
  /** Onaylı teklif var mı (F7: alacak yalnızca onaylı tekliften doğar) */
  approved: boolean;
  total: Kurus;
  depositRequested: Kurus;
  /** Kapora türündeki geçerli tahsilatlar */
  depositCollected: Kurus;
  interimCollected: Kurus;
  finalCollected: Kurus;
  otherCollected: Kurus;
  refunded: Kurus;
  voidedTotal: Kurus;
  voidedCount: number;
  /** Tahsilatlar − iadeler (iptaller hariç) */
  netCollected: Kurus;
  /** max(0, toplam − net) — yalnızca onaylı teklifte */
  remaining: Kurus;
  /** max(0, net − toplam) — ayrı gösterilir, kalan negatif yazılmaz */
  overpayment: Kurus;
  /** Onaylı teklif yokken alınan para (avans) */
  advanceWithoutQuote: Kurus;
  state: BalanceState;
}

function sumKind(payments: readonly PaymentLike[], kind: PaymentKind): Kurus {
  return sumKurus(payments.filter((p) => !p.voided && p.kind === kind).map((p) => p.amount));
}

/**
 * approvedTotal: onaylı teklifin genel toplamı; onaylı teklif yoksa null.
 * depositRequested: onaylı teklifin talep ettiği kapora (yoksa 0).
 */
export function jobFinance(approvedTotal: Kurus | null, depositRequested: Kurus, payments: readonly PaymentLike[]): JobFinance {
  for (const p of payments) validatePaymentAmount(p.amount);
  const approved = approvedTotal !== null;
  const total = approvedTotal ?? 0;
  const netCollected = sumKurus(payments.map(signedAmount));
  const voided = payments.filter((p) => p.voided);
  const diff = total - netCollected;
  let state: BalanceState;
  if (!approved || total === 0) state = 'none';
  else if (diff === 0) state = 'paid';
  else if (diff < 0) state = 'overpaid';
  else state = netCollected <= 0 ? 'unpaid' : 'partial';
  return {
    approved,
    total,
    depositRequested: approved ? depositRequested : 0,
    depositCollected: sumKind(payments, 'kapora'),
    interimCollected: sumKind(payments, 'ara'),
    finalCollected: sumKind(payments, 'kalan'),
    otherCollected: sumKind(payments, 'diger'),
    refunded: sumKind(payments, 'iade'),
    voidedTotal: sumKurus(voided.map((p) => p.amount)),
    voidedCount: voided.length,
    netCollected,
    remaining: approved ? Math.max(0, diff) : 0,
    overpayment: approved ? Math.max(0, -diff) : 0,
    advanceWithoutQuote: approved ? 0 : Math.max(0, netCollected),
    state,
  };
}

/** Prototipteki bakiye fonksiyonu (golden testler için): {paid, balance, state}. balance negatif olabilir. */
export function balanceOf(grandTotal: Kurus, payments: readonly PaymentLike[]): { paid: Kurus; balance: Kurus; state: BalanceState } {
  const f = jobFinance(grandTotal, 0, payments);
  const balance = f.remaining - f.overpayment;
  return { paid: f.netCollected, balance: balance === 0 ? 0 : balance, state: grandTotal === 0 ? 'none' : f.state };
}

// ---------------------------------------------------------------- Tahsilat önerisi

export interface PaymentSuggestion {
  kind: PaymentKind;
  amount: Kurus;
  /** Kullanıcıya gösterilecek kısa açıklama */
  reason: string;
}

export interface SuggestionResult {
  /** Varsayılan yeni tahsilat önerisi. null → yeni tahsilat önerilmez. */
  primary: PaymentSuggestion | null;
  /** Kısayol çipleri (talep edilen kapora eksiği, kalanın tamamı, %50) — tekrarsız, kalanı aşmaz */
  shortcuts: PaymentSuggestion[];
  /** Fazla tahsilat varsa ayrıca gösterilir; öneri değildir */
  overpayment: Kurus;
}

/** Kapora eksiği: talep − net tahsilat (her tahsilat kapora koşulunu karşılamaya sayılır), kalanı aşmaz. */
export function depositGapOf(f: Pick<JobFinance, 'depositRequested' | 'netCollected' | 'remaining'>): Kurus {
  return Math.min(Math.max(0, f.depositRequested - Math.max(0, f.netCollected)), f.remaining);
}

/**
 * Kurallar:
 * 1. Onaylı teklif yoksa borç yoktur → öneri yok.
 * 2. Borç kapandıysa (kalan 0) veya fazla ödendiyse → varsayılan yeni tahsilat yok; fazla tutar ayrı raporlanır.
 * 3. Kapora istenmemişse kapora borcu oluşmaz → öneri "kalan ödeme".
 * 4. Kapora eksiği = talep − net tahsilat (her türlü tahsilat kapora koşulunu karşılamaya sayılır). Eksik varsa yalnızca EKSİK kısım önerilir.
 * 5. Kapora karşılandıysa tam kapora tekrar önerilmez → öneri "kalan ödeme".
 * 6. Hiçbir öneri kalan borcu aşmaz.
 */
export function suggestPayment(f: JobFinance): SuggestionResult {
  if (!f.approved || f.remaining <= 0) return { primary: null, shortcuts: [], overpayment: f.overpayment };
  const depositGap = depositGapOf(f);
  const remainingAll: PaymentSuggestion = { kind: 'kalan', amount: f.remaining, reason: 'Kalanın tamamı' };
  let primary: PaymentSuggestion;
  if (f.depositRequested > 0 && depositGap > 0) {
    const partial = f.netCollected > 0;
    primary = { kind: 'kapora', amount: depositGap, reason: partial ? 'Kapora eksiği' : 'Talep edilen kapora' };
  } else {
    primary = remainingAll;
  }
  const shortcuts: PaymentSuggestion[] = [primary];
  if (primary.amount !== f.remaining) shortcuts.push(remainingAll);
  const half = mulDivHalfUp(f.remaining, 1, 2);
  if (half > 0 && !shortcuts.some((s) => s.amount === half)) shortcuts.push({ kind: 'ara', amount: half, reason: 'Kalanın %50’si' });
  return { primary, shortcuts, overpayment: 0 };
}

/** Kaydetmeden önce: bu tutar alınırsa kalan ne olur, fazla tahsilat oluşur mu? */
export function previewAfterPayment(f: JobFinance, kind: PaymentKind, amount: Kurus): { remaining: Kurus; overpayment: Kurus; createsOverpayment: boolean } {
  validatePaymentAmount(amount);
  const net = f.netCollected + (kind === 'iade' ? -amount : amount);
  const diff = f.total - net;
  const overpayment = f.approved ? Math.max(0, -diff) : 0;
  return { remaining: f.approved ? Math.max(0, diff) : 0, overpayment, createsOverpayment: overpayment > f.overpayment };
}

/** Son N dakikada aynı işe aynı tutarda geçerli tahsilat var mı? (çift kayıt uyarısı, 3. katman) */
export function findRecentDuplicate<T extends PaymentLike & { createdAt: string }>(payments: readonly T[], amount: Kurus, nowMs: number, withinMinutes = 10): T | null {
  return (
    payments.find((p) => !p.voided && p.kind !== 'iade' && p.amount === amount && nowMs - Date.parse(p.createdAt) <= withinMinutes * 60_000 && nowMs >= Date.parse(p.createdAt)) ?? null
  );
}

// ---------------------------------------------------------------- Tahsilat formu, iade, iptal

export type QuickAmountKey = 'deposit' | 'depositGap' | 'all' | 'half';

export interface QuickAmount {
  key: QuickAmountKey;
  label: string;
  kind: PaymentKind;
  amount: Kurus;
}

/**
 * Tahsilat formundaki hızlı tutarlar (suggestPayment ile aynı kapora kuralı). Yalnızca geçerli seçenekler döner:
 * - Alınmamış kapora: kapora istenmiş ve hiç tahsilat yok
 * - Eksik kapora: tahsilat var ama talep edilen kaporanın altında
 * - Kalanın tamamı / Kalanın %50'si
 * Kapora karşılandıysa kapora önerilmez; borç kapandıysa veya fazla ödendiyse hiçbir tutar önerilmez.
 */
export function quickAmounts(f: JobFinance): QuickAmount[] {
  if (!f.approved || f.remaining <= 0) return [];
  const out: QuickAmount[] = [];
  const gap = depositGapOf(f);
  if (f.depositRequested > 0 && gap > 0) {
    out.push(f.netCollected > 0 ? { key: 'depositGap', label: 'Eksik kapora', kind: 'kapora', amount: gap } : { key: 'deposit', label: 'Alınmamış kapora', kind: 'kapora', amount: gap });
  }
  if (!out.some((q) => q.amount === f.remaining)) out.push({ key: 'all', label: 'Kalanın tamamı', kind: 'kalan', amount: f.remaining });
  const half = mulDivHalfUp(f.remaining, 1, 2);
  if (half > 0 && !out.some((q) => q.amount === half)) out.push({ key: 'half', label: 'Kalanın %50’si', kind: 'ara', amount: half });
  return out;
}

export class PaymentDayError extends Error {}

/** Gerçekleşmiş ödeme: bugün veya geçmiş bir gün. Gelecek tarihli tahsilat oluşturulmaz. */
export function validatePaymentDay(day: string, today: DayKey): void {
  if (!isDayKey(day)) throw new PaymentDayError('Geçerli bir tarih seçin.');
  if (day > today) throw new PaymentDayError('Gelecek tarihli tahsilat kaydedilemez; ödemenin alındığı günü seçin.');
}

/** Bir tahsilattan daha ne kadar iade edilebilir: tutar − iptal edilmemiş bağlı iadeler. İptal edilmiş kayıtta ve iadede 0. */
export function refundableOf(p: PaymentLike, linkedRefunds: readonly PaymentLike[]): Kurus {
  if (p.voided || p.kind === 'iade') return 0;
  return Math.max(0, p.amount - sumKurus(linkedRefunds.filter((r) => !r.voided && r.kind === 'iade').map((r) => r.amount)));
}

/** İptal sonrası bakiye önizlemesi: iptal edilen hareketin etkisi geri alınır. */
export function previewAfterVoid(f: JobFinance, p: PaymentLike): { netCollected: Kurus; remaining: Kurus; overpayment: Kurus } {
  const net = f.netCollected - signedAmount(p);
  const diff = f.total - net;
  return { netCollected: net, remaining: f.approved ? Math.max(0, diff) : 0, overpayment: f.approved ? Math.max(0, -diff) : 0 };
}

/**
 * "Bu ay tahsil edilen" tanımı (Finans ve ana sayfa aynı fonksiyon):
 * ödeme günü bu ayda olan iptal edilmemiş tahsilatlar − ödeme günü bu ayda olan iptal edilmemiş iadeler.
 * İptal edilen kayıt hiç sayılmaz (hatalı kayıt yok hükmündedir). Nakit esaslıdır; teklif onayına bakmaz.
 */
export function monthNetCollected(payments: readonly (PaymentLike & { day: DayKey })[], month: string): Kurus {
  return sumKurus(payments.filter((p) => p.day.slice(0, 7) === month).map(signedAmount));
}
