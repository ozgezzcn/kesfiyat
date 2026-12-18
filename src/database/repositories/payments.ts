/**
 * Tahsilat kayıtları. İdempotent (UNIQUE request_id), silinmez, değiştirilmez; düzeltme = gerekçeli iptal + yeni kayıt.
 * İade gerçek para çıkışıdır (ayrı kayıt, bağlı olduğu tahsilatı gösterir); iptal hatalı kaydı geçersiz kılar.
 * Tüm kontroller tek transaction içinde, güncel veriden yeniden yapılır (form açıkken bakiye değişmiş olabilir).
 */
import { formatMoney, type Kurus } from '../../domain/money/money';
import type { DayKey } from '../../domain/dates/dates';
import {
  monthNetCollected,
  PaymentDayError,
  previewAfterPayment,
  refundableOf,
  validatePaymentAmount,
  validatePaymentDay,
  type JobFinance,
  type PaymentKind,
  type PaymentMethod,
} from '../../domain/payments/payments';
import { newId } from '../../utils/ids';
import type { Executor } from '../database';
import { DomainRuleError, mapSqlError, type RepoContext } from './context';
import { loadFinanceIndex } from './finance';

export interface NewPayment {
  jobId: string;
  /** Tahsilat formu açılırken bir kez üretilir; aynı istek iki kez kaydedilmez */
  requestId: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  day?: DayKey;
  note?: string;
  id?: string;
  /** İade ise iade edilen tahsilat. Eski iadelerde yok. */
  refundOf?: string | null;
}

export interface PaymentRow {
  id: string;
  job_id: string;
  request_id: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  payment_day: DayKey;
  note: string;
  voided: number;
  void_reason: string | null;
  voided_at: string | null;
  created_at: string;
  refund_of: string | null;
}

/** Saklanan not: baştaki/sondaki boşluk atılır (satır sonları korunur). */
export function storedNote(note: string | null | undefined): string {
  return (note ?? '').trim();
}

/** İdempotency karşılaştırması için not: tüm boşluk dizileri tek boşluk (yeniden gönderimde biçim farkı aynı sayılır). */
export function noteKey(note: string | null | undefined): string {
  return storedNote(note).replace(/\s+/g, ' ');
}

/**
 * Bir tahsilat isteğinin karşılaştırılan içeriği. Geçici form durumları (görülen bakiye, fazla ödeme onayı,
 * onay kutuları) bu içeriğe GİRMEZ: aynı işlem farklı form durumuyla yeniden gönderilebilir.
 */
interface PaymentIntent {
  jobId: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  /** Verilmezse (düşük seviye ekleme, varsayılan bugün) gün karşılaştırılmaz: gün dönümünde gerçek tekrar reddedilmez */
  day: DayKey | undefined;
  note: string | undefined;
  refundOf: string | null;
}

type Prior = { id: string; job_id: string; amount: number; kind: PaymentKind; method: PaymentMethod; payment_day: DayKey; note: string; refund_of: string | null };

function sameIntent(prior: Prior, p: PaymentIntent): boolean {
  return (
    prior.job_id === p.jobId &&
    prior.kind === p.kind &&
    prior.method === p.method &&
    prior.amount === p.amount &&
    (p.day === undefined || prior.payment_day === p.day) &&
    noteKey(prior.note) === noteKey(p.note) &&
    (prior.refund_of ?? null) === p.refundOf
  );
}

/**
 * Aynı requestId: aynı normalize edilmiş işlemse ilk kayıt döner (iptal edilmiş olsa da; yeni kayıt oluşmaz).
 * Farklı işlemse açık çakışma hatası: mevcut kayıt değişmez, yeni kayıt oluşmaz.
 */
async function priorRequest(tx: Executor, requestId: string, p: PaymentIntent) {
  const prior = await tx.get<Prior>('SELECT id, job_id, amount, kind, method, payment_day, note, refund_of FROM payments WHERE request_id = ?', [requestId]);
  if (!prior) return null;
  if (!sameIntent(prior, p)) {
    throw new DomainRuleError('REQUEST_CONFLICT', 'Bu kayıt isteği daha önce farklı bilgilerle kaydedilmiş; yeni kayıt yapılmadı. Tahsilat geçmişini kontrol edip formu yeniden açın.');
  }
  return { id: prior.id, duplicate: true as const };
}

const intentOf = (p: NewPayment): PaymentIntent => ({ jobId: p.jobId, kind: p.kind, method: p.method, amount: p.amount, day: p.day, note: p.note, refundOf: p.refundOf ?? null });

async function jobNet(tx: Executor, jobId: string): Promise<number> {
  const r = await tx.get<{ n: number }>("SELECT COALESCE(SUM(CASE WHEN kind = 'iade' THEN -amount ELSE amount END), 0) AS n FROM payments WHERE job_id = ? AND voided = 0", [jobId]);
  return r?.n ?? 0;
}

async function refundableIn(tx: Executor, paymentId: string): Promise<{ row: PaymentRow; refundable: number } | null> {
  const row = await tx.get<PaymentRow>('SELECT * FROM payments WHERE id = ?', [paymentId]);
  if (!row) return null;
  const refunds = await tx.all<{ kind: PaymentKind; amount: number; voided: number }>('SELECT kind, amount, voided FROM payments WHERE refund_of = ?', [paymentId]);
  const refundable = refundableOf(
    { kind: row.kind, amount: row.amount, voided: row.voided === 1 },
    refunds.map((r) => ({ kind: r.kind, amount: r.amount, voided: r.voided === 1 })),
  );
  return { row, refundable };
}

/** Transaction içinde ekler. İade sınırları her yol için burada uygulanır. */
async function insertPayment(tx: Executor, nowIso: string, today: DayKey, p: NewPayment): Promise<{ id: string; duplicate: boolean }> {
  const job = await tx.get<{ id: string }>('SELECT id FROM jobs WHERE id = ?', [p.jobId]);
  if (!job) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
  const prior = await priorRequest(tx, p.requestId, intentOf(p));
  if (prior) return prior;
  if (p.refundOf && p.kind !== 'iade') throw new DomainRuleError('INVALID', 'Yalnızca iade bir tahsilata bağlanır.');
  if (p.kind === 'iade') {
    if (p.refundOf) {
      const r = await refundableIn(tx, p.refundOf);
      if (!r || r.row.job_id !== p.jobId) throw new DomainRuleError('NOT_FOUND', 'İade edilecek tahsilat bulunamadı.');
      if (r.row.voided === 1) throw new DomainRuleError('INVALID', 'İptal edilmiş tahsilat iade edilemez.');
      if (r.row.kind === 'iade') throw new DomainRuleError('INVALID', 'İade kaydı yeniden iade edilemez.');
      if (p.amount > r.refundable) throw new DomainRuleError('REFUND_EXCEEDS', `İade tutarı iade edilebilir tutarı (${formatMoney(r.refundable)}) aşamaz.`);
      if ((p.day ?? today) < r.row.payment_day) throw new DomainRuleError('INVALID', 'İade tarihi tahsilat tarihinden önce olamaz.');
    }
    // İş bazında da: iade, işte o an tahsil edilmiş net tutarı aşamaz (eski bağsız iadeler dahil).
    if (p.amount > (await jobNet(tx, p.jobId))) throw new DomainRuleError('REFUND_EXCEEDS', 'İade tutarı bu işte tahsil edilen net tutarı aşamaz.');
  }
  const id = p.id ?? newId('pay');
  try {
    const r = await tx.run(
      `INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, note, created_at, refund_of)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (request_id) DO NOTHING`,
      [id, p.jobId, p.requestId, p.kind, p.method, p.amount, p.day ?? today, storedNote(p.note), nowIso, p.refundOf ?? null],
    );
    if (r.changes === 1) return { id, duplicate: false };
  } catch (e) {
    mapSqlError(e);
  }
  const again = await priorRequest(tx, p.requestId, intentOf(p));
  if (!again) throw new Error('Tahsilat kaydı doğrulanamadı');
  return again;
}

/**
 * Düşük seviye ekleme (örnek veri, testler). Aynı requestId ikinci kez gelirse yeni kayıt oluşmaz, ilk kayıt döner
 * (duplicate: true). Kullanıcı formları recordPayment / refundPayment kullanır.
 */
export async function addPayment(ctx: RepoContext, p: NewPayment): Promise<{ id: string; duplicate: boolean }> {
  validatePaymentAmount(p.amount);
  if (!p.requestId) throw new DomainRuleError('INVALID', 'İstek kimliği gerekli.');
  return ctx.db.transaction((tx) => insertPayment(tx, ctx.clock.nowIso(), ctx.clock.today(), p));
}

/** Formun gösterdiği bakiye (açılış anı). Kayıt sırasında güncel değerle karşılaştırılır. */
export interface SeenBalance {
  total: number;
  netCollected: number;
}

export interface RecordPaymentInput {
  jobId: string;
  requestId: string;
  /** kapora | ara | kalan | diger (iade için refundPayment) */
  kind: Exclude<PaymentKind, 'iade'>;
  method: PaymentMethod;
  amount: number;
  day: DayKey;
  note?: string;
  seen: SeenBalance;
  /** Fazla tahsilat oluşacaksa kullanıcının açık onayı */
  confirmOverpayment: boolean;
}

export interface PaymentResult {
  id: string;
  duplicate: boolean;
  /** Kayıttan sonraki güncel iş finansı (aynı transaction'da okunur) */
  finance: JobFinance;
}

function checkDay(day: DayKey, today: DayKey) {
  try {
    validatePaymentDay(day, today);
  } catch (e) {
    if (e instanceof PaymentDayError) throw new DomainRuleError('INVALID', e.message);
    throw e;
  }
}

async function financeOf(tx: Executor, jobId: string): Promise<JobFinance> {
  const e = (await loadFinanceIndex(tx, { jobId })).get(jobId);
  if (!e) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
  return e.finance;
}

function assertFresh(f: JobFinance, seen: SeenBalance) {
  if (f.total !== seen.total || f.netCollected !== seen.netCollected) {
    throw new DomainRuleError('STALE', 'Bu işin bakiyesi siz formdayken değişti (yeni tahsilat veya revizyon). Güncel durumu kontrol edip tekrar kaydedin.');
  }
}

/**
 * Tahsilat kaydı (kullanıcı formu). Transaction içinde: iş geçerli mi → aynı istek mi (tekrar denemede çift kayıt yok)
 * → onaylı teklif tutarı ve net tahsilat yeniden okunur → form açıkken değiştiyse STALE → fazla tahsilat açık onay
 * olmadan kaydedilmez → kayıt. Sonuç yalnızca COMMIT sonrası döner.
 */
export async function recordPayment(ctx: RepoContext, input: RecordPaymentInput): Promise<PaymentResult> {
  validatePaymentAmount(input.amount);
  if (!input.requestId) throw new DomainRuleError('INVALID', 'İstek kimliği gerekli.');
  if ((input.kind as PaymentKind) === 'iade') throw new DomainRuleError('INVALID', 'İade, iade edilecek tahsilat seçilerek girilir.');
  const today = ctx.clock.today();
  checkDay(input.day, today);
  return ctx.db.transaction(async (tx) => {
    const job = await tx.get<{ status: string }>('SELECT status FROM jobs WHERE id = ?', [input.jobId]);
    if (!job) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
    const prior = await priorRequest(tx, input.requestId, intentOf({ ...input, refundOf: null }));
    if (prior) return { ...prior, finance: await financeOf(tx, input.jobId) };
    if (job.status === 'iptal') throw new DomainRuleError('JOB_CANCELLED', 'İptal edilen işe yeni tahsilat girilemez. Gerekirse iade kaydı oluşturun.');
    const f = await financeOf(tx, input.jobId);
    if (!f.approved) throw new DomainRuleError('NO_APPROVED_QUOTE', 'Bu işte onaylı teklif yok; alacak yalnızca onaylı tekliften doğar.');
    assertFresh(f, input.seen);
    const after = previewAfterPayment(f, input.kind, input.amount);
    if (after.createsOverpayment && !input.confirmOverpayment) {
      throw new DomainRuleError('OVERPAYMENT', `Bu tutar kalan borcu ${formatMoney(after.overpayment - f.overpayment)} aşıyor. Fazla ödeme olarak kaydetmek için onay verin.`);
    }
    const r = await insertPayment(tx, ctx.clock.nowIso(), today, { ...input, refundOf: null });
    return { ...r, finance: await financeOf(tx, input.jobId) };
  });
}

export interface RefundInput {
  paymentId: string;
  requestId: string;
  method: PaymentMethod;
  amount: number;
  day: DayKey;
  note?: string;
  seen: SeenBalance;
}

/** İade: bağlı tahsilatın iade edilebilir tutarını aşamaz; iptal edilmiş tahsilat ve iade kaydı iade edilemez. */
export async function refundPayment(ctx: RepoContext, input: RefundInput): Promise<PaymentResult> {
  validatePaymentAmount(input.amount);
  if (!input.requestId) throw new DomainRuleError('INVALID', 'İstek kimliği gerekli.');
  const today = ctx.clock.today();
  checkDay(input.day, today);
  return ctx.db.transaction(async (tx) => {
    const orig = await tx.get<{ job_id: string }>('SELECT job_id FROM payments WHERE id = ?', [input.paymentId]);
    if (!orig) throw new DomainRuleError('NOT_FOUND', 'Tahsilat bulunamadı.');
    const prior = await priorRequest(tx, input.requestId, intentOf({ jobId: orig.job_id, requestId: input.requestId, kind: 'iade', method: input.method, amount: input.amount, day: input.day, note: input.note, refundOf: input.paymentId }));
    if (prior) return { ...prior, finance: await financeOf(tx, orig.job_id) };
    assertFresh(await financeOf(tx, orig.job_id), input.seen);
    const r = await insertPayment(tx, ctx.clock.nowIso(), today, {
      jobId: orig.job_id,
      requestId: input.requestId,
      kind: 'iade',
      method: input.method,
      amount: input.amount,
      day: input.day,
      note: input.note,
      refundOf: input.paymentId,
    });
    return { ...r, finance: await financeOf(tx, orig.job_id) };
  });
}

/**
 * Gerekçeli iptal. Silmez; kayıt üstü çizili kalır. Aynı kayıt ikinci kez iptal edilmez (ilk gerekçe korunur,
 * alreadyVoided: true döner). Geçerli iadesi olan tahsilat iptal edilemez (önce iade iptal edilir) → net tahsilat
 * negatife düşmez. İadenin iptali tahsilatı geri getirir.
 */
export async function voidPayment(ctx: RepoContext, id: string, reason: string): Promise<{ alreadyVoided: boolean }> {
  const why = reason.trim();
  if (!why) throw new DomainRuleError('INVALID', 'İptal gerekçesi gerekli.');
  return ctx.db.transaction(async (tx) => {
    const p = await tx.get<PaymentRow>('SELECT * FROM payments WHERE id = ?', [id]);
    if (!p) throw new DomainRuleError('NOT_FOUND', 'Tahsilat bulunamadı.');
    if (p.voided === 1) return { alreadyVoided: true };
    if (p.kind !== 'iade') {
      const linked = await tx.get<{ n: number; s: number }>('SELECT count(*) AS n, COALESCE(SUM(amount), 0) AS s FROM payments WHERE refund_of = ? AND voided = 0', [id]);
      if ((linked?.n ?? 0) > 0) throw new DomainRuleError('HAS_REFUNDS', `Bu tahsilattan ${formatMoney(linked?.s ?? 0)} iade yapılmış. Önce iadeyi iptal edin.`);
      if ((await jobNet(tx, p.job_id)) - p.amount < 0) {
        throw new DomainRuleError('INVALID', 'Bu iptal, işteki iadelerle birlikte net tahsilatı eksiye düşürür. Önce ilgili iadeyi iptal edin.');
      }
    }
    try {
      await tx.run('UPDATE payments SET voided = 1, void_reason = ?, voided_at = ? WHERE id = ? AND voided = 0', [why, ctx.clock.nowIso(), id]);
    } catch (e) {
      mapSqlError(e);
    }
    return { alreadyVoided: false };
  });
}

export function listPayments(ctx: RepoContext, jobId: string): Promise<PaymentRow[]> {
  return ctx.db.all<PaymentRow>('SELECT * FROM payments WHERE job_id = ? ORDER BY payment_day DESC, created_at DESC', [jobId]);
}

// ---------------------------------------------------------------- Okuma modelleri (detay, geçmiş)

export interface PaymentDetail {
  payment: PaymentRow;
  job: { id: string; no: string; title: string; status: string; customer_id: string; customer_name: string };
  finance: JobFinance;
  /** Bu tahsilata bağlı iadeler (iptal edilenler dahil) */
  refunds: PaymentRow[];
  /** İade ise bağlı olduğu tahsilat */
  refundOf: PaymentRow | null;
  refundable: number;
}

export async function getPaymentDetail(ctx: RepoContext, id: string): Promise<PaymentDetail | null> {
  return ctx.db.transaction(async (tx) => {
    const payment = await tx.get<PaymentRow>('SELECT * FROM payments WHERE id = ?', [id]);
    if (!payment) return null;
    const job = await tx.get<PaymentDetail['job']>(
      'SELECT j.id, j.no, j.title, j.status, j.customer_id, c.name AS customer_name FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = ?',
      [payment.job_id],
    );
    if (!job) return null;
    const refunds = await tx.all<PaymentRow>('SELECT * FROM payments WHERE refund_of = ? ORDER BY payment_day, created_at', [id]);
    const refundOf = payment.refund_of ? await tx.get<PaymentRow>('SELECT * FROM payments WHERE id = ?', [payment.refund_of]) : null;
    const r = await refundableIn(tx, id);
    return { payment, job, finance: await financeOf(tx, job.id), refunds, refundOf, refundable: r?.refundable ?? 0 };
  });
}

export interface PaymentHistoryRow {
  id: string;
  job_id: string;
  job_no: string;
  job_title: string;
  customer_name: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  payment_day: DayKey;
  voided: number;
  void_reason: string | null;
  refund_of: string | null;
}

export interface PaymentHistoryPage {
  rows: PaymentHistoryRow[];
  /** Listede görünen her ayın net tahsilatı — o ayın TÜM hareketlerinden (liste sınırı ay toplamını kesmez) */
  monthNet: Record<string, Kurus>;
  hasMore: boolean;
}

/**
 * Tahsilat geçmişi sayfası (yeniden eskiye). Liste sınırlı okunur; ay toplamları ise görünen ayların bütün
 * hareketlerinden ve ana sayfa/finans ile aynı kuralla (monthNetCollected) hesaplanır.
 */
export function paymentHistoryPage(ctx: RepoContext, limit: number): Promise<PaymentHistoryPage> {
  return ctx.db.transaction(async (tx) => {
    const rows = await tx.all<PaymentHistoryRow>(
      `SELECT p.id, p.job_id, j.no AS job_no, j.title AS job_title, c.name AS customer_name, p.kind, p.method, p.amount, p.payment_day, p.voided, p.void_reason, p.refund_of
       FROM payments p JOIN jobs j ON j.id = p.job_id JOIN customers c ON c.id = j.customer_id
       ORDER BY p.payment_day DESC, p.created_at DESC LIMIT ?`,
      [limit + 1],
    );
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const monthNet: Record<string, Kurus> = {};
    if (rows.length) {
      const oldest = rows[rows.length - 1].payment_day.slice(0, 7);
      const all = await tx.all<{ kind: PaymentKind; amount: number; voided: number; payment_day: DayKey }>('SELECT kind, amount, voided, payment_day FROM payments WHERE payment_day >= ?', [`${oldest}-01`]);
      const mapped = all.map((p) => ({ kind: p.kind, amount: p.amount, voided: p.voided === 1, day: p.payment_day }));
      for (const m of new Set(rows.map((r) => r.payment_day.slice(0, 7)))) monthNet[m] = monthNetCollected(mapped, m);
    }
    return { rows, monthNet, hasMore };
  });
}

export interface PaymentFormData {
  job: { id: string; no: string; title: string; status: string; customer_id: string; customer_name: string; customer_phone: string };
  finance: JobFinance;
  /** İşin tüm hareketleri (çift kayıt uyarısı ve iade seçimi için), iade edilebilir tutarlarıyla */
  payments: (PaymentRow & { refundable: number })[];
}

/** Tahsilat/iade formu: tek transaction'da güncel iş finansı ve hareketler. */
export async function getPaymentFormData(ctx: RepoContext, jobId: string): Promise<PaymentFormData | null> {
  return ctx.db.transaction(async (tx) => {
    const job = await tx.get<PaymentFormData['job']>(
      'SELECT j.id, j.no, j.title, j.status, j.customer_id, c.name AS customer_name, c.phone AS customer_phone FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = ?',
      [jobId],
    );
    if (!job) return null;
    const rows = await tx.all<PaymentRow>('SELECT * FROM payments WHERE job_id = ? ORDER BY payment_day DESC, created_at DESC', [jobId]);
    const payments = rows.map((r) => ({
      ...r,
      refundable: refundableOf(
        { kind: r.kind, amount: r.amount, voided: r.voided === 1 },
        rows.filter((x) => x.refund_of === r.id).map((x) => ({ kind: x.kind, amount: x.amount, voided: x.voided === 1 })),
      ),
    }));
    return { job, finance: await financeOf(tx, jobId), payments };
  });
}
