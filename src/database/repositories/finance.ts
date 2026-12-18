/**
 * Finans okuma katmanı. SQLite'tan toplu okur (iş sayısından bağımsız sabit sorgu sayısı, N+1 yok),
 * hesabı domain fonksiyonlarına bırakır (hesap tekrarı yok).
 * Kilitli (gönderilmiş/onaylı) teklif toplamı saklanan anlık görünümden (locked_snapshot) okunur.
 */
import { addDays, type DayKey } from '../../domain/dates/dates';
import { isActive, isTodayJob, lateInfo, receivables, type JobStatus } from '../../domain/jobs/jobs';
import { type Kurus } from '../../domain/money/money';
import { jobFinance, monthNetCollected, type JobFinance, type PaymentLike } from '../../domain/payments/payments';
import { calcQuote, type QuoteStatus } from '../../domain/quotes/quote';
import type { Executor, SqlParam } from '../database';
import type { RepoContext } from './context';
import { OPERATIONAL_EVENT_SQL } from './schedule';
import { discountOf } from './quotes';

export interface QuoteSummary {
  id: string;
  job_id: string;
  no: string;
  revision: number;
  status: QuoteStatus;
  total: Kurus;
  depositRequested: Kurus;
}

export interface FinanceEntry {
  finance: JobFinance;
  /** Gönderilmiş ama onaylanmamış teklif tutarı — alacak DEĞİL */
  potential: Kurus;
  /** Geçerli teklif: onaylı > gönderilmiş > taslak */
  currentQuote: QuoteSummary | null;
}

export interface Scope {
  jobId?: string;
  customerId?: string;
}

/**
 * Kapsam koşulu. “(? IS NULL OR j.id = ?)” kalıbı SQLite'ın indeks kullanmasını engellediğinden (tek iş detayı bile
 * bütün işleri ve tahsilatları tarıyordu) koşul kapsama göre üretilir.
 */
function scopeWhere(s: Scope): { sql: string; params: SqlParam[] } {
  const parts: string[] = [];
  const params: SqlParam[] = [];
  if (s.jobId != null) {
    parts.push('j.id = ?');
    params.push(s.jobId);
  }
  if (s.customerId != null) {
    parts.push('j.customer_id = ?');
    params.push(s.customerId);
  }
  return { sql: parts.length ? parts.join(' AND ') : '1 = 1', params };
}

/** Kapsamdaki tüm teklifler (geçmiş revizyonlar dahil), toplamlarıyla. */
export async function loadQuoteSummaries(tx: Executor, scope: Scope): Promise<QuoteSummary[]> {
  const w = scopeWhere(scope);
  const rows = await tx.all<{
    id: string;
    job_id: string;
    no: string;
    revision: number;
    status: QuoteStatus;
    total: number | null;
    dep: number | null;
    discount_type: 'pct' | 'amount' | null;
    discount_value: number;
    vat_bp: number;
    deposit_bp: number;
  }>(
    `SELECT q.id, q.job_id, q.no, q.revision, q.status, q.discount_type, q.discount_value, q.vat_bp, q.deposit_bp,
       json_extract(q.locked_snapshot, '$.grandTotal') AS total, json_extract(q.locked_snapshot, '$.depositRequested') AS dep
     FROM quotes q JOIN jobs j ON j.id = q.job_id WHERE ${w.sql} ORDER BY q.no, q.revision`,
    w.params,
  );
  const draftItems = await tx.all<{ quote_id: string; qty_milli: number; qty_micro: number | null; unit_price: number }>(
    `SELECT qi.quote_id, qi.qty_milli, qi.qty_micro, qi.unit_price FROM quote_items qi JOIN quotes q ON q.id = qi.quote_id JOIN jobs j ON j.id = q.job_id
     WHERE q.locked_snapshot IS NULL AND ${w.sql} ORDER BY qi.position`,
    w.params,
  );
  const itemsByQuote = new Map<string, { qtyMilli: number; qtyMicro: number | null; unitPrice: number }[]>();
  for (const it of draftItems) {
    const list = itemsByQuote.get(it.quote_id) ?? [];
    list.push({ qtyMilli: it.qty_milli, qtyMicro: it.qty_micro, unitPrice: it.unit_price });
    itemsByQuote.set(it.quote_id, list);
  }
  return rows.map((r) => {
    if (r.total !== null) return { id: r.id, job_id: r.job_id, no: r.no, revision: r.revision, status: r.status, total: r.total, depositRequested: r.dep ?? 0 };
    const c = calcQuote(itemsByQuote.get(r.id) ?? [], discountOf(r), r.vat_bp, r.deposit_bp);
    return { id: r.id, job_id: r.job_id, no: r.no, revision: r.revision, status: r.status, total: c.grandTotal, depositRequested: c.depositRequested };
  });
}

export async function loadFinanceIndex(tx: Executor, scope: Scope = {}): Promise<Map<string, FinanceEntry>> {
  const w = scopeWhere(scope);
  const jobs = await tx.all<{ id: string }>(`SELECT j.id FROM jobs j WHERE ${w.sql}`, w.params);
  const quotes = await loadQuoteSummaries(tx, scope);
  const pays = await tx.all<{ job_id: string; kind: PaymentLike['kind']; amount: number; voided: number }>(
    `SELECT p.job_id, p.kind, p.amount, p.voided FROM payments p JOIN jobs j ON j.id = p.job_id WHERE ${w.sql}`,
    w.params,
  );
  const payByJob = new Map<string, PaymentLike[]>();
  for (const p of pays) {
    const list = payByJob.get(p.job_id) ?? [];
    list.push({ kind: p.kind, amount: p.amount, voided: p.voided === 1 });
    payByJob.set(p.job_id, list);
  }
  // İşe göre gruplama (önceden her iş için bütün teklif listesi taranıyordu: iş × teklif, O(n²))
  const quotesByJob = new Map<string, QuoteSummary[]>();
  for (const q of quotes) {
    const list = quotesByJob.get(q.job_id) ?? [];
    list.push(q);
    quotesByJob.set(q.job_id, list);
  }
  const index = new Map<string, FinanceEntry>();
  for (const j of jobs) {
    const qs = quotesByJob.get(j.id) ?? [];
    const approved = qs.find((q) => q.status === 'onaylandi') ?? null;
    const sent = qs.find((q) => q.status === 'gonderildi') ?? null;
    const draft = qs.find((q) => q.status === 'taslak') ?? null;
    const finance = jobFinance(approved ? approved.total : null, approved ? approved.depositRequested : 0, payByJob.get(j.id) ?? []);
    index.set(j.id, { finance, potential: !approved && sent ? sent.total : 0, currentQuote: approved ?? sent ?? draft });
  }
  return index;
}

export async function getJobFinance(ctx: RepoContext, jobId: string): Promise<{ finance: JobFinance; potential: Kurus }> {
  const idx = await ctx.db.transaction((tx) => loadFinanceIndex(tx, { jobId }));
  const e = idx.get(jobId);
  if (!e) throw new Error('İş bulunamadı');
  return { finance: e.finance, potential: e.potential };
}

export interface DashboardSummary {
  receivablesTotal: Kurus;
  receivablesCount: number;
  overdueTotal: Kurus;
  overdueCount: number;
  /** Onay bekleyen (gönderilmiş) tekliflerin toplamı — alacak DEĞİL */
  potentialTotal: Kurus;
  monthCollected: Kurus;
  activeJobs: number;
  lateJobs: number;
  /** Bugün termini veya keşif/montaj planı olan (iptal edilmemiş) işler — isTodayJob */
  todayJobs: number;
  totalCustomers: number;
  receivableJobIds: string[];
}

/** Jobs with an operational keşif/montaj event on the day — same rule as the home plan list (OPERATIONAL_EVENT_SQL). */
export async function jobsWithEventOn(tx: Executor, day: DayKey): Promise<Set<string>> {
  const rows = await tx.all<{ job_id: string }>(`SELECT DISTINCT e.job_id FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE e.day = ? AND ${OPERATIONAL_EVENT_SQL}`, [day]);
  return new Set(rows.map((r) => r.job_id));
}

/** Ana sayfa özeti. Tek tutarlı okuma için transaction içinde yapılır. */
export function dashboardSummary(ctx: RepoContext, today: DayKey): Promise<DashboardSummary> {
  return ctx.db.transaction((tx) => loadDashboard(tx, today).then((d) => d.summary));
}

/** Ödeme vadesi durumu (Finans filtreleri): geciken · bugün vadeli · yaklaşan (7 gün) · daha sonra · vadesiz */
export type DueState = 'overdue' | 'today' | 'soon' | 'later' | 'none';
export const SOON_DAYS = 7;

export function dueStateOf(paymentDueDay: DayKey | null, today: DayKey): DueState {
  if (!paymentDueDay) return 'none';
  if (paymentDueDay < today) return 'overdue';
  if (paymentDueDay === today) return 'today';
  return paymentDueDay <= addDays(today, SOON_DAYS) ? 'soon' : 'later';
}

export interface ReceivableItem {
  jobId: string;
  jobNo: string;
  jobTitle: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  remaining: Kurus;
  paymentDueDay: DayKey | null;
  paymentLateDays: number;
  due: DueState;
}

export interface FinanceOverview {
  summary: DashboardSummary;
  /** Alacaklar: önce en çok geciken, sonra en büyük kalan (receivables sırası) */
  receivables: ReceivableItem[];
}

/** Finans ve ana sayfa: özet + alacak listesi tek okumada (aynı kurallar, tutarsızlık yok). */
/** "2026-12" → "2027-01-01" (ay aralığı sorgusu idx_payments_day indeksini kullanır) */
export function nextMonthStart(month: string): DayKey {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

export function financeOverview(ctx: RepoContext, today: DayKey): Promise<FinanceOverview> {
  return ctx.db.transaction((tx) => loadDashboard(tx, today));
}

async function loadDashboard(tx: Executor, today: DayKey): Promise<FinanceOverview> {
  const jobs = await tx.all<{ id: string; no: string; title: string; status: JobStatus; due_day: DayKey | null; payment_due_day: DayKey | null; customer_id: string; customer_name: string; customer_phone: string }>(
    'SELECT j.id, j.no, j.title, j.status, j.due_day, j.payment_due_day, j.customer_id, c.name AS customer_name, c.phone AS customer_phone FROM jobs j JOIN customers c ON c.id = j.customer_id',
  );
  const eventJobs = await jobsWithEventOn(tx, today);
  const index = await loadFinanceIndex(tx);
  const rows = [];
  let potential = 0;
  let late = 0;
  let todayJobs = 0;
  for (const j of jobs) {
    const e = index.get(j.id);
    if (!e) continue;
    const job = { ...j, dueAt: j.due_day, paymentDueAt: j.payment_due_day };
    rows.push({ job, finance: e.finance });
    if (j.status !== 'iptal') potential += e.potential;
    if (lateInfo(job, e.finance, today).isLate) late++;
    if (isTodayJob(j.status, j.due_day, eventJobs.has(j.id), today)) todayJobs++;
  }
  const rec = receivables(rows, today);
  const month = today.slice(0, 7);
  const monthPays = await tx.all<{ kind: PaymentLike['kind']; amount: number; voided: number; payment_day: DayKey }>('SELECT kind, amount, voided, payment_day FROM payments WHERE payment_day >= ? AND payment_day < ?', [`${month}-01`, nextMonthStart(month)]);
  const customers = await tx.get<{ n: number }>('SELECT count(*) AS n FROM customers WHERE archived_at IS NULL');
  const summary: DashboardSummary = {
    receivablesTotal: rec.total,
    receivablesCount: rec.rows.length,
    overdueTotal: rec.overdueTotal,
    overdueCount: rec.overdueCount,
    potentialTotal: potential,
    monthCollected: monthNetCollected(monthPays.map((p) => ({ kind: p.kind, amount: p.amount, voided: p.voided === 1, day: p.payment_day })), month),
    activeJobs: jobs.filter((j) => isActive(j.status)).length,
    lateJobs: late,
    todayJobs,
    totalCustomers: customers?.n ?? 0,
    receivableJobIds: rec.rows.map((r) => r.job.id),
  };
  const items: ReceivableItem[] = rec.rows.map((r) => ({
    jobId: r.job.id,
    jobNo: r.job.no,
    jobTitle: r.job.title,
    customerId: r.job.customer_id,
    customerName: r.job.customer_name,
    customerPhone: r.job.customer_phone,
    remaining: r.remaining,
    paymentDueDay: r.job.payment_due_day,
    paymentLateDays: r.paymentLateDays,
    due: dueStateOf(r.job.payment_due_day, today),
  }));
  return { summary, receivables: items };
}
