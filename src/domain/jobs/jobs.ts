/**
 * İş durumu, gecikme kuralları ve alacak özeti. Saf TypeScript.
 * İş durumu, teklif durumu ve finans durumu BAĞIMSIZDIR:
 * - İşi tamamlamak borcu kapatmaz.
 * - İptal edilen işin tahsilatları silinmez; iş alacak listesinden çıkar, tahsilatı varsa uyarı üretilir.
 */
import { daysBetween, type DayKey } from '../dates/dates';
import { sumKurus, type Kurus } from '../money/money';
import type { JobFinance } from '../payments/payments';

export type JobStatus = 'kesif' | 'teklif_hazirlandi' | 'onay_bekliyor' | 'onaylandi' | 'uretimde' | 'montaj_bekliyor' | 'tamamlandi' | 'iptal';

export const JOB_STATUS_ORDER: readonly JobStatus[] = ['kesif', 'teklif_hazirlandi', 'onay_bekliyor', 'onaylandi', 'uretimde', 'montaj_bekliyor', 'tamamlandi', 'iptal'];

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  kesif: 'Keşif',
  teklif_hazirlandi: 'Teklif hazırlandı',
  onay_bekliyor: 'Onay bekliyor',
  onaylandi: 'Onaylandı',
  uretimde: 'Üretimde',
  montaj_bekliyor: 'Montaj bekliyor',
  tamamlandi: 'Tamamlandı',
  iptal: 'İptal edildi',
};

export const ACTIVE_STATUSES: readonly JobStatus[] = ['kesif', 'teklif_hazirlandi', 'onay_bekliyor', 'onaylandi', 'uretimde', 'montaj_bekliyor'];
/** Teslim tarihi taahhüdü yalnızca müşteri onayından sonra başlar. */
const DELIVERY_COMMITTED: readonly JobStatus[] = ['onaylandi', 'uretimde', 'montaj_bekliyor'];

export function isActive(status: JobStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

/**
 * TEK gecikme tanımı (ana sayfa ve iş listesi aynı kuralı kullanır). İki ayrı kavram:
 * - Teslim gecikmesi: onaylanmış ve bitmemiş işin teslim tarihi (dueAt) bugünden önce.
 * - Ödeme gecikmesi: onaylı teklif üzerinde kalan borç var ve ödeme vadesi (paymentDueAt) bugünden önce.
 * Bir iş ikisinden biriyse "geciken" sayılır; rozet hangisi olduğunu ayrıca söyler.
 */
export interface LateInfo {
  deliveryLateDays: number;
  paymentLateDays: number;
  isLate: boolean;
}

export function lateInfo(
  job: { status: JobStatus; dueAt: DayKey | null; paymentDueAt: DayKey | null },
  finance: Pick<JobFinance, 'approved' | 'remaining'>,
  today: DayKey,
): LateInfo {
  const deliveryLateDays = DELIVERY_COMMITTED.includes(job.status) && job.dueAt && job.dueAt < today ? daysBetween(job.dueAt, today) : 0;
  const paymentLateDays =
    job.status !== 'iptal' && finance.approved && finance.remaining > 0 && job.paymentDueAt && job.paymentDueAt < today ? daysBetween(job.paymentDueAt, today) : 0;
  return { deliveryLateDays, paymentLateDays, isLate: deliveryLateDays > 0 || paymentLateDays > 0 };
}

export interface ReceivableRow<J> {
  job: J;
  remaining: Kurus;
  paymentLateDays: number;
}

/**
 * Alacaklar (F7): iptal edilmemiş, ONAYLI teklifi olan ve kalan borcu > 0 olan işler.
 * Gönderilmiş ama onaylanmamış teklif alacak değildir ("potansiyel" olarak ayrıca gösterilir).
 */
export function receivables<J extends { status: JobStatus; dueAt: DayKey | null; paymentDueAt: DayKey | null }>(
  rows: readonly { job: J; finance: JobFinance }[],
  today: DayKey,
): { rows: ReceivableRow<J>[]; total: Kurus; overdueTotal: Kurus; overdueCount: number } {
  const out = rows
    .filter((r) => r.job.status !== 'iptal' && r.finance.approved && r.finance.remaining > 0)
    .map((r) => ({ job: r.job, remaining: r.finance.remaining, paymentLateDays: lateInfo(r.job, r.finance, today).paymentLateDays }))
    .sort((a, b) => b.paymentLateDays - a.paymentLateDays || b.remaining - a.remaining);
  const overdue = out.filter((r) => r.paymentLateDays > 0);
  return {
    rows: out,
    total: sumKurus(out.map((r) => r.remaining)),
    overdueTotal: sumKurus(overdue.map((r) => r.remaining)),
    overdueCount: overdue.length,
  };
}

/** İptal edilen işte iade edilmemiş tahsilat varsa kullanıcı uyarılır; otomatik iade yapılmaz. */
export function cancelledJobRefundWarning(status: JobStatus, finance: Pick<JobFinance, 'netCollected'>): Kurus {
  return status === 'iptal' && finance.netCollected > 0 ? finance.netCollected : 0;
}

/** Numara biçimi: İŞ-2026-044 · TKL-2026-0043 */
export function formatJobNo(year: number, seq: number): string {
  return `İŞ-${year}-${String(seq).padStart(3, '0')}`;
}
export function formatQuoteNo(year: number, seq: number): string {
  return `TKL-${year}-${String(seq).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- Liste filtreleri ve sıradaki adım

export type JobFilter = 'active' | 'today' | 'late' | 'awaiting' | 'done' | 'all';

export const JOB_FILTER_LABEL: Record<JobFilter, string> = {
  active: 'Aktif',
  today: 'Bugün',
  late: 'Geciken',
  awaiting: 'Onay bekleyen',
  done: 'Tamamlanan',
  all: 'Tümü',
};

/**
 * "Bugün" (ana sayfa sayacı ve iş listesi filtresi aynı kural): iptal edilmemiş iş; termini bugün veya bugün
 * planlı/tamamlanmış keşif ya da montajı var.
 */
export function isTodayJob(status: JobStatus, dueDay: DayKey | null, hasEventToday: boolean, today: DayKey): boolean {
  return status !== 'iptal' && (dueDay === today || hasEventToday);
}

/** Filtreler ana sayfa sayaçlarıyla aynı kuralları kullanır (isActive, isTodayJob, lateInfo). */
export function matchesJobFilter(filter: JobFilter, status: JobStatus, late: LateInfo, today = false): boolean {
  switch (filter) {
    case 'active':
      return isActive(status);
    case 'today':
      return today;
    case 'late':
      return late.isLate;
    case 'awaiting':
      return status === 'onay_bekliyor';
    case 'done':
      return status === 'tamamlandi';
    case 'all':
      return true;
  }
}

const NEXT: Partial<Record<JobStatus, { to: JobStatus; label: string }>> = {
  kesif: { to: 'teklif_hazirlandi', label: 'Teklif hazırlandı' },
  teklif_hazirlandi: { to: 'onay_bekliyor', label: 'Onaya gönderildi' },
  onay_bekliyor: { to: 'onaylandi', label: 'Müşteri onayladı' },
  onaylandi: { to: 'uretimde', label: 'Üretime al' },
  uretimde: { to: 'montaj_bekliyor', label: 'Montaja hazır' },
  montaj_bekliyor: { to: 'tamamlandi', label: 'Montajı tamamla' },
};

/** Öneridir; kullanıcı her zaman başka bir duruma geçebilir. Tamamlanan/iptal işlerde öneri yok. */
export function suggestNextStatus(status: JobStatus): { to: JobStatus; label: string } | null {
  return NEXT[status] ?? null;
}

/** Süreç göstergesi: iptal hariç 7 adım; iptal edilmiş iş için -1. */
export const PIPELINE: readonly JobStatus[] = JOB_STATUS_ORDER.filter((s) => s !== 'iptal');
export function pipelineIndex(status: JobStatus): number {
  return status === 'iptal' ? -1 : PIPELINE.indexOf(status);
}

/**
 * Durum değişikliğinde kullanıcıya gösterilecek finans notu. İş durumu teklif/tahsilat durumunu DEĞİŞTİRMEZ.
 */
export function statusChangeNote(to: JobStatus, finance: Pick<JobFinance, 'approved' | 'remaining' | 'netCollected'>): string | null {
  if (to === 'onaylandi' && !finance.approved) return 'İş durumu değişir; teklif onayı ayrıca kaydedilir. Bakiye yalnızca onaylı tekliften doğar.';
  if (to === 'tamamlandi' && finance.remaining > 0) return 'İşi tamamlamak borcu kapatmaz; kalan tutar alacak olarak görünmeye devam eder.';
  if (to === 'iptal' && finance.netCollected > 0) return 'Tahsilatlar silinmez. Gerekirse ayrıca iade kaydı oluşturulmalıdır.';
  return null;
}

export const QUOTE_STATUS_LABEL = {
  taslak: 'Taslak',
  gonderildi: 'Gönderildi',
  onaylandi: 'Onaylandı',
  reddedildi: 'Reddedildi',
  revize_edildi: 'Revize edildi',
} as const;
