/**
 * Ekran okuma modelleri: müşteri/iş listeleri ve detayları. Sabit sayıda sorgu (N+1 yok);
 * finans ve gecikme kuralları domain'den (ana sayfa ile aynı fonksiyonlar).
 */
import type { DayKey } from '../../domain/dates/dates';
import { isActive, isTodayJob, lateInfo, matchesJobFilter, type JobFilter, type JobStatus, type LateInfo } from '../../domain/jobs/jobs';
import { sumKurus, type Kurus } from '../../domain/money/money';
import type { PaymentKind, PaymentMethod } from '../../domain/payments/payments';
import { buildSearchText, digitsOnly, likeContains } from '../../domain/text/search';
import type { Executor, SqlParam } from '../database';
import { DomainRuleError, type RepoContext } from './context';
import { getCustomer, jobHistory, setCustomerArchived, type CustomerRecord, type HistoryRow } from './core';
import { listJobPhotos, type PhotoRecord } from './photos';
import type { JobEventRow } from './schedule';
import { jobsWithEventOn, loadFinanceIndex, loadQuoteSummaries, type FinanceEntry, type QuoteSummary } from './finance';

/** Arama koşulu: Türkçe normalize metin + (3+ rakam varsa) telefon rakamları. Parametrik, LIKE kaçışlı. */
function searchClause(term: string, textCols: string[], phoneCol?: string): { sql: string; params: SqlParam[] } {
  const norm = buildSearchText(term);
  if (!norm) return { sql: '1', params: [] };
  const parts = textCols.map((c) => `${c} LIKE ? ESCAPE '\\'`);
  const params: SqlParam[] = textCols.map(() => likeContains(norm));
  let digits = digitsOnly(term);
  if (phoneCol && digits.length >= 3) {
    if (digits.startsWith('0')) digits = digits.slice(1);
    parts.push(`${phoneCol} LIKE ? ESCAPE '\\'`);
    params.push(likeContains(digits));
  }
  return { sql: `(${parts.join(' OR ')})`, params };
}

// ---------------------------------------------------------------- Müşteriler

export type CustomerFilter = 'all' | 'balance' | 'active' | 'overdue';

export interface CustomerSummary {
  id: string;
  name: string;
  type: 'bireysel' | 'kurumsal';
  phone: string;
  district: string;
  openBalance: Kurus;
  activeJobs: number;
  hasOverdue: boolean;
}

interface JobLite {
  id: string;
  customer_id: string;
  status: JobStatus;
  due_day: DayKey | null;
  payment_due_day: DayKey | null;
}

function customerAggregates(jobs: JobLite[], index: Map<string, FinanceEntry>, today: DayKey) {
  const agg = new Map<string, { balance: number[]; active: number; overdue: boolean }>();
  for (const j of jobs) {
    const e = index.get(j.id);
    if (!e) continue;
    const a = agg.get(j.customer_id) ?? { balance: [], active: 0, overdue: false };
    if (j.status !== 'iptal' && e.finance.approved) a.balance.push(e.finance.remaining);
    if (isActive(j.status)) a.active++;
    if (lateInfo({ status: j.status, dueAt: j.due_day, paymentDueAt: j.payment_due_day }, e.finance, today).paymentLateDays > 0) a.overdue = true;
    agg.set(j.customer_id, a);
  }
  return agg;
}

async function loadJobsLite(tx: Executor): Promise<JobLite[]> {
  return tx.all<JobLite>('SELECT id, customer_id, status, due_day, payment_due_day FROM jobs');
}

export async function listCustomerSummaries(
  ctx: RepoContext,
  opts: { search: string; filter: CustomerFilter; archived: boolean; today: DayKey },
): Promise<{ rows: CustomerSummary[]; total: number; counts: Record<CustomerFilter, number> }> {
  return ctx.db.transaction(async (tx) => {
    const s = searchClause(opts.search, ['search_text'], 'phone_digits');
    const customers = await tx.all<{ id: string; name: string; type: 'bireysel' | 'kurumsal'; phone: string; district: string }>(
      `SELECT id, name, type, phone, district FROM customers WHERE (archived_at IS NOT NULL) = ? AND ${s.sql} ORDER BY name COLLATE NOCASE, id`,
      [opts.archived ? 1 : 0, ...s.params],
    );
    const total = (await tx.get<{ n: number }>('SELECT count(*) AS n FROM customers WHERE (archived_at IS NOT NULL) = ?', [opts.archived ? 1 : 0]))?.n ?? 0;
    const agg = customerAggregates(await loadJobsLite(tx), await loadFinanceIndex(tx), opts.today);
    const all: CustomerSummary[] = customers.map((c) => {
      const a = agg.get(c.id);
      return { ...c, openBalance: a ? sumKurus(a.balance) : 0, activeJobs: a?.active ?? 0, hasOverdue: a?.overdue ?? false };
    });
    const match: Record<CustomerFilter, (c: CustomerSummary) => boolean> = {
      all: () => true,
      balance: (c) => c.openBalance > 0,
      active: (c) => c.activeJobs > 0,
      overdue: (c) => c.hasOverdue,
    };
    const counts = { all: all.length, balance: all.filter(match.balance).length, active: all.filter(match.active).length, overdue: all.filter(match.overdue).length };
    return { rows: all.filter(match[opts.filter]), total, counts };
  });
}

export interface CustomerJobRow {
  id: string;
  no: string;
  title: string;
  status: JobStatus;
  due_day: DayKey | null;
  remaining: Kurus;
  potential: Kurus;
  late: LateInfo;
}

export interface PaymentListRow {
  id: string;
  job_id: string;
  job_title: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: Kurus;
  payment_day: DayKey;
  voided: number;
  void_reason: string | null;
}

export interface CustomerDetail {
  customer: CustomerRecord;
  openBalance: Kurus;
  activeJobs: CustomerJobRow[];
  closedJobs: CustomerJobRow[];
  payments: PaymentListRow[];
  quotes: (QuoteSummary & { job_title: string })[];
  canArchive: { ok: boolean; reason: string | null };
}

function archiveRule(activeJobs: number, openBalance: Kurus): { ok: boolean; reason: string | null } {
  if (activeJobs > 0) return { ok: false, reason: 'Aktif işi olan müşteri arşivlenemez.' };
  if (openBalance > 0) return { ok: false, reason: 'Açık bakiyesi olan müşteri arşivlenemez.' };
  return { ok: true, reason: null };
}

export async function getCustomerDetail(ctx: RepoContext, id: string, today: DayKey): Promise<CustomerDetail | null> {
  const customer = await getCustomer(ctx, id);
  if (!customer) return null;
  return ctx.db.transaction(async (tx) => {
    const jobs = await tx.all<JobLite & { no: string; title: string }>(
      'SELECT id, no, title, customer_id, status, due_day, payment_due_day FROM jobs WHERE customer_id = ? ORDER BY created_at DESC, no DESC',
      [id],
    );
    const index = await loadFinanceIndex(tx, { customerId: id });
    const rows: CustomerJobRow[] = jobs.map((j) => {
      const e = index.get(j.id);
      const fin = e?.finance ?? { approved: false, remaining: 0 };
      return {
        id: j.id,
        no: j.no,
        title: j.title,
        status: j.status,
        due_day: j.due_day,
        remaining: j.status !== 'iptal' && fin.approved ? fin.remaining : 0,
        potential: e?.potential ?? 0,
        late: lateInfo({ status: j.status, dueAt: j.due_day, paymentDueAt: j.payment_due_day }, fin, today),
      };
    });
    const payments = await tx.all<PaymentListRow>(
      `SELECT p.id, p.job_id, j.title AS job_title, p.kind, p.method, p.amount, p.payment_day, p.voided, p.void_reason
       FROM payments p JOIN jobs j ON j.id = p.job_id WHERE j.customer_id = ? ORDER BY p.payment_day DESC, p.created_at DESC`,
      [id],
    );
    const titles = new Map(jobs.map((j) => [j.id, j.title]));
    const quotes = (await loadQuoteSummaries(tx, { customerId: id }))
      .filter((q) => q.status !== 'revize_edildi')
      .map((q) => ({ ...q, job_title: titles.get(q.job_id) ?? '' }));
    const openBalance = sumKurus(rows.map((r) => r.remaining));
    const active = rows.filter((r) => isActive(r.status));
    return {
      customer,
      openBalance,
      activeJobs: active,
      closedJobs: rows.filter((r) => !isActive(r.status)),
      payments,
      quotes,
      canArchive: archiveRule(active.length, openBalance),
    };
  });
}

/** Aktif işi veya açık bakiyesi olan müşteri yanlışlıkla görünmez yapılmaz. Arşiv finansal kayıtlara dokunmaz. */
export async function archiveCustomer(ctx: RepoContext, id: string, today: DayKey): Promise<void> {
  const d = await getCustomerDetail(ctx, id, today);
  if (!d) throw new DomainRuleError('NOT_FOUND', 'Müşteri bulunamadı.');
  if (!d.canArchive.ok) throw new DomainRuleError('ARCHIVE_BLOCKED', d.canArchive.reason ?? 'Arşivlenemez.');
  await setCustomerArchived(ctx, id, true);
}

export function unarchiveCustomer(ctx: RepoContext, id: string): Promise<void> {
  return setCustomerArchived(ctx, id, false);
}

// ---------------------------------------------------------------- İşler

export interface JobSummary {
  id: string;
  no: string;
  title: string;
  status: JobStatus;
  customer_id: string;
  customer_name: string;
  due_day: DayKey | null;
  install_at: string | null;
  remaining: Kurus;
  approved: boolean;
  /** Onaylı teklif yoksa geçerli teklifin tutarı (bilgi amaçlı, alacak değil) */
  quoteTotal: Kurus | null;
  late: LateInfo;
  /** isTodayJob: termini bugün veya bugün keşif/montaj planı var */
  isToday: boolean;
}

export async function listJobSummaries(
  ctx: RepoContext,
  opts: { search: string; filter: JobFilter; today: DayKey },
): Promise<{ rows: JobSummary[]; counts: Record<JobFilter, number> }> {
  return ctx.db.transaction(async (tx) => {
    const s = searchClause(opts.search, ['j.search_text', 'c.search_text']);
    const eventJobs = await jobsWithEventOn(tx, opts.today);
    const jobs = await tx.all<Omit<JobSummary, 'remaining' | 'approved' | 'quoteTotal' | 'late' | 'isToday'> & { payment_due_day: DayKey | null }>(
      `SELECT j.id, j.no, j.title, j.status, j.customer_id, c.name AS customer_name, j.due_day, j.install_at, j.payment_due_day
       FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE ${s.sql} ORDER BY j.created_at DESC, j.no DESC`,
      s.params,
    );
    const index = await loadFinanceIndex(tx);
    const all: JobSummary[] = jobs.map(({ payment_due_day, ...j }) => {
      const e = index.get(j.id);
      const fin = e?.finance ?? { approved: false, remaining: 0 };
      return {
        ...j,
        remaining: fin.approved && j.status !== 'iptal' ? fin.remaining : 0,
        approved: fin.approved,
        quoteTotal: fin.approved ? null : (e?.currentQuote?.total ?? null),
        late: lateInfo({ status: j.status, dueAt: j.due_day, paymentDueAt: payment_due_day }, fin, opts.today),
        isToday: isTodayJob(j.status, j.due_day, eventJobs.has(j.id), opts.today),
      };
    });
    const filters: JobFilter[] = ['active', 'today', 'late', 'awaiting', 'done', 'all'];
    const counts = Object.fromEntries(filters.map((f) => [f, all.filter((j) => matchesJobFilter(f, j.status, j.late, j.isToday)).length])) as Record<JobFilter, number>;
    const rows = all.filter((j) => matchesJobFilter(opts.filter, j.status, j.late, j.isToday));
    if (opts.filter === 'late') rows.sort((a, b) => Math.max(b.late.deliveryLateDays, b.late.paymentLateDays) - Math.max(a.late.deliveryLateDays, a.late.paymentLateDays));
    return { rows, counts };
  });
}

export interface JobDetail {
  job: {
    id: string;
    no: string;
    title: string;
    status: JobStatus;
    address: string;
    due_day: DayKey | null;
    install_at: string | null;
    payment_due_day: DayKey | null;
    notes: string;
    created_at: string;
    customer_id: string;
    customer_name: string;
    customer_phone: string;
    customer_address: string;
  };
  finance: FinanceEntry;
  late: LateInfo;
  quotes: QuoteSummary[];
  payments: PaymentListRow[];
  photoCount: number;
  measurementCount: number;
  /** İlk birkaç fotoğraf (önizleme şeridi) */
  photos: PhotoRecord[];
  history: HistoryRow[];
  /** Keşif ve montaj planları (en yeni önce; iptal ve tamamlananlar dahil) */
  events: JobEventRow[];
}

export async function getJobDetail(ctx: RepoContext, id: string, today: DayKey): Promise<JobDetail | null> {
  const history = await jobHistory(ctx, id);
  const photos = await listJobPhotos(ctx, id);
  return ctx.db.transaction(async (tx) => {
    const job = await tx.get<JobDetail['job']>(
      `SELECT j.id, j.no, j.title, j.status, j.address, j.due_day, j.install_at, j.payment_due_day, j.notes, j.created_at,
         c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address
       FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = ?`,
      [id],
    );
    if (!job) return null;
    const finance = (await loadFinanceIndex(tx, { jobId: id })).get(id);
    if (!finance) return null;
    const quotes = await loadQuoteSummaries(tx, { jobId: id });
    const payments = await tx.all<PaymentListRow>(
      `SELECT p.id, p.job_id, j.title AS job_title, p.kind, p.method, p.amount, p.payment_day, p.voided, p.void_reason
       FROM payments p JOIN jobs j ON j.id = p.job_id WHERE p.job_id = ? ORDER BY p.payment_day DESC, p.created_at DESC`,
      [id],
    );
    const counts = await tx.get<{ photos: number; measurements: number }>(
      `SELECT (SELECT count(*) FROM photos WHERE job_id = ? AND archived_at IS NULL) AS photos,
              (SELECT count(*) FROM measurements m JOIN photos p ON p.id = m.photo_id WHERE p.job_id = ? AND p.archived_at IS NULL AND m.archived_at IS NULL) AS measurements`,
      [id, id],
    );
    const events = await tx.all<JobEventRow>("SELECT * FROM job_events WHERE job_id = ? ORDER BY day DESC, COALESCE(time, '99:99') DESC, created_at DESC", [id]);
    return {
      job,
      finance,
      events,
      late: lateInfo({ status: job.status, dueAt: job.due_day, paymentDueAt: job.payment_due_day }, finance.finance, today),
      quotes,
      payments,
      photoCount: counts?.photos ?? 0,
      measurementCount: counts?.measurements ?? 0,
      photos: photos.slice(0, 6),
      history,
    };
  });
}
