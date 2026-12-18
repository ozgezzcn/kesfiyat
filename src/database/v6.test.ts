/**
 * Şema v6 (tahsilat bağları + keşif/montaj planı), tahsilat/iade/iptal kuralları ve planlama.
 * Gerçek SQLite motoru (node:sqlite). expo-sqlite native köprüsü kapsam dışıdır.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { formatMoney } from '../domain/money/money';
import { quickAmounts } from '../domain/payments/payments';
import { dayTimeline } from '../domain/schedule/schedule';
import { SAMPLE_TODAY, seedSampleData } from '../dev/sampleData';
import { fixedClock, type Clock } from '../utils/clock';
import type { Database } from './database';
import { MIGRATIONS, migrate, type Migration } from './migrations';
import type { RepoContext } from './repositories/context';
import { changeJobStatus, createCustomer, createJob } from './repositories/core';
import { dashboardSummary, dueStateOf, financeOverview, getJobFinance } from './repositories/finance';
import { getPaymentDetail, paymentHistoryPage, recordPayment, refundPayment, voidPayment, type RecordPaymentInput } from './repositories/payments';
import { approveQuote, createDraftQuote, reviseQuote, updateDraftPricing } from './repositories/quotes';
import { cancelEvent, completeEvent, listDayPlan, listJobEvents, planEvent } from './repositories/schedule';
import { listJobSummaries } from './repositories/views';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void = () => undefined;

async function fresh(c: Clock = clock) {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: c };
  await migrate(t.db);
}

afterEach(() => {
  close();
  close = () => undefined;
});

const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e as { code?: string; message?: string }).code ?? (e as Error).message);
const count = async (db: Database, sql: string, params: (string | number)[] = []) => (await db.get<{ n: number }>(sql, params))?.n ?? 0;

/** Formdaki gibi: açılış anındaki bakiyeyi okuyup kaydeder. */
async function pay(jobId: string, amount: number, extra: Partial<RecordPaymentInput> = {}) {
  const { finance } = await getJobFinance(ctx, jobId);
  return recordPayment(ctx, {
    jobId,
    requestId: extra.requestId ?? `rq-${Math.random().toString(36).slice(2)}`,
    kind: 'ara',
    method: 'nakit',
    amount,
    day: SAMPLE_TODAY,
    seen: { total: finance.total, netCollected: finance.netCollected },
    confirmOverpayment: false,
    ...extra,
  });
}

async function refund(paymentId: string, amount: number, requestId = `rf-${Math.random().toString(36).slice(2)}`, day = SAMPLE_TODAY) {
  const d = await getPaymentDetail(ctx, paymentId);
  return refundPayment(ctx, { paymentId, requestId, method: 'nakit', amount, day, seen: { total: d!.finance.total, netCollected: d!.finance.netCollected } });
}

// ---------------------------------------------------------------- Migration

describe('migration v6', () => {
  const V5 = MIGRATIONS.filter((m) => m.version <= 5);

  async function v5Database(path?: string) {
    const t = createTestDatabase(path);
    close = t.close;
    ctx = { db: t.db, clock };
    await migrate(t.db, V5);
    await createCustomer(ctx, { id: 'c', name: 'Ayşe Kaya' });
    await ctx.db.run(
      `INSERT INTO jobs (id, no, customer_id, title, status, address, due_day, install_at, payment_due_day, notes, search_text, created_at, updated_at)
       VALUES ('j1', 'İŞ-2026-001', 'c', 'Mutfak', 'montaj_bekliyor', '', '2026-12-20', '2026-12-18T07:30:00.000Z', NULL, '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
              ('j2', 'İŞ-2026-002', 'c', 'Dolap', 'tamamlandi', '', '2026-12-10', NULL, NULL, '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    );
    await ctx.db.run(
      `INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, note, voided, void_reason, voided_at, created_at) VALUES
       ('p1', 'j1', 'r1', 'kapora', 'cek', 1000000, '2026-12-02', 'eski', 0, NULL, NULL, '2026-12-02T10:00:00.000Z'),
       ('p2', 'j1', 'r2', 'iade', 'nakit', 200000, '2026-12-03', '', 0, NULL, NULL, '2026-12-03T10:00:00.000Z'),
       ('p3', 'j2', 'r3', 'ara', 'havale', 500000, '2026-12-04', '', 1, 'Hatalı', '2026-12-05T10:00:00.000Z', '2026-12-04T10:00:00.000Z')`,
    );
  }

  test('v5 verisi korunur: tahsilatlar aynı kimlik/tutar/iptal bilgisiyle taşınır; tetikleyiciler çalışır; integrity_check ok', async () => {
    await v5Database();
    const before = await ctx.db.all('SELECT id, job_id, request_id, kind, method, amount, payment_day, note, voided, void_reason, voided_at, created_at FROM payments ORDER BY id');
    expect(await migrate(ctx.db)).toEqual({ from: 5, to: 6 });
    expect(await ctx.db.all('SELECT id, job_id, request_id, kind, method, amount, payment_day, note, voided, void_reason, voided_at, created_at FROM payments ORDER BY id')).toEqual(before);
    expect(await count(ctx.db, 'SELECT count(*) AS n FROM payments WHERE refund_of IS NOT NULL')).toBe(0);
    expect((await ctx.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
    expect(await ctx.db.all('PRAGMA foreign_key_check')).toEqual([]);
    await expect(ctx.db.run("DELETE FROM payments WHERE id = 'p1'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    await expect(ctx.db.run("UPDATE payments SET amount = 1 WHERE id = 'p1'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    await expect(ctx.db.run("UPDATE payments SET voided = 0 WHERE id = 'p3'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    // eski bağsız iade iş bazında korunur: net 8.000 ₺
    expect((await getJobFinance(ctx, 'j1')).finance.netCollected).toBe(800000);
  });

  test('install_at (gerçek zaman damgası) planlı montaja taşınır; saatsiz termin plana dönüştürülmez', async () => {
    await v5Database();
    await migrate(ctx.db);
    const ev = await listJobEvents(ctx, 'j1');
    const local = new Date('2026-12-18T07:30:00.000Z');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ kind: 'montaj', status: 'planned', day: '2026-12-18', time: `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}` });
    expect(await listJobEvents(ctx, 'j2')).toEqual([]);
  });

  test('hatalı v6 tamamen geri alınır: sürüm 5, eski tablo ve veri yerinde', async () => {
    await v5Database();
    const v6 = MIGRATIONS.find((m) => m.version === 6)!;
    const broken: Migration = { ...v6, statements: [...v6.statements, 'THIS IS NOT SQL'] };
    await expect(migrate(ctx.db, [...V5, broken])).rejects.toThrow();
    expect((await ctx.db.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(5);
    expect((await ctx.db.all<{ name: string }>('PRAGMA table_info(payments)')).map((c) => c.name)).not.toContain('refund_of');
    expect(await count(ctx.db, "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('job_events', 'payments_v6')")).toBe(0);
    expect(await count(ctx.db, 'SELECT count(*) AS n FROM payments')).toBe(3);
    await expect(ctx.db.run("DELETE FROM payments WHERE id = 'p1'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    // sonra doğru geçiş uygulanabilir
    expect(await migrate(ctx.db)).toEqual({ from: 5, to: 6 });
  });

  test('yeniden açılışta kalıcılık: tahsilat, iade, iptal ve plan dosya veritabanında kalır', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kesfiyat-v6-'));
    const file = join(dir, 'db.sqlite');
    try {
      let t = createTestDatabase(file);
      ctx = { db: t.db, clock };
      await migrate(t.db);
      await seedSampleData(ctx);
      const r = await pay('j41', 1_000_000, { requestId: 'persist-1' });
      await refund(r.id, 250_000, 'persist-2');
      await voidPayment(ctx, 'pay4', 'Yanlış iş');
      const plan = await planEvent(ctx, { jobId: 'j38', kind: 'montaj', day: '2026-12-20', time: '10:00' });
      t.close();
      t = createTestDatabase(file);
      close = t.close;
      ctx = { db: t.db, clock };
      expect(await migrate(t.db)).toEqual({ from: 6, to: 6 });
      expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(3_000_000 + 1_000_000 - 250_000);
      expect((await ctx.db.get<{ voided: number }>("SELECT voided FROM payments WHERE id = 'pay4'"))?.voided).toBe(1);
      expect((await listJobEvents(ctx, 'j38')).map((e) => e.id)).toEqual([plan.id]);
      expect((await ctx.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
    } finally {
      close();
      close = () => undefined;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------- Bütünlük

describe('v6 bütünlük (FK, tetikleyici, transaction)', () => {
  beforeEach(async () => {
    await fresh();
    await seedSampleData(ctx);
  });

  test('FK: olmayan işe plan ve olmayan tahsilata iade bağı reddedilir', async () => {
    await expect(
      ctx.db.run("INSERT INTO job_events (id, job_id, kind, day, status, created_at, updated_at) VALUES ('e', 'yok', 'kesif', '2026-12-16', 'planned', '2026-12-16T00:00:00Z', '2026-12-16T00:00:00Z')"),
    ).rejects.toThrow(/FOREIGN KEY/);
    await expect(
      ctx.db.run("INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, created_at, refund_of) VALUES ('x', 'j41', 'rx', 'iade', 'nakit', 1, '2026-12-16', '2026-12-16T00:00:00Z', 'yok')"),
    ).rejects.toThrow(/REFUND_LINK|FOREIGN KEY/);
  });

  test('iade bağı yalnızca iade türünde ve aynı işin tahsilatına; bağ sonradan değişmez', async () => {
    await expect(
      ctx.db.run("INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, created_at, refund_of) VALUES ('x', 'j41', 'rx', 'ara', 'nakit', 1, '2026-12-16', '2026-12-16T00:00:00Z', 'pay1')"),
    ).rejects.toThrow(/CHECK/);
    await expect(
      ctx.db.run("INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, created_at, refund_of) VALUES ('x', 'j35', 'rx', 'iade', 'nakit', 1, '2026-12-16', '2026-12-16T00:00:00Z', 'pay1')"),
    ).rejects.toThrow(/REFUND_LINK/);
    const r = await refund('pay1', 100_000);
    await expect(ctx.db.run("UPDATE payments SET refund_of = 'pay2' WHERE id = ?", [r.id])).rejects.toThrow(/PAYMENT_IMMUTABLE/);
  });

  test('transaction geri alma: reddedilen tahsilat (fazla ödeme, gelecek tarih) hiçbir kayıt bırakmaz', async () => {
    const before = await count(ctx.db, 'SELECT count(*) AS n FROM payments');
    expect(await code(pay('j33', 500_000))).toBe('OVERPAYMENT');
    expect(await code(pay('j41', 100_000, { day: '2026-12-17' }))).toBe('INVALID');
    expect(await count(ctx.db, 'SELECT count(*) AS n FROM payments')).toBe(before);
  });

  test('plan: aynı iş+tür için tek aktif plan (veritabanı dizini); kapanan plan değişmez ve silinmez', async () => {
    await expect(
      ctx.db.run("INSERT INTO job_events (id, job_id, kind, day, status, created_at, updated_at) VALUES ('e2', 'j35', 'montaj', '2026-12-17', 'planned', '2026-12-16T00:00:00Z', '2026-12-16T00:00:00Z')"),
    ).rejects.toThrow(/UNIQUE/);
    const done = (await listJobEvents(ctx, 'j43'))[0];
    expect(done.status).toBe('done');
    await expect(ctx.db.run("UPDATE job_events SET day = '2026-12-20' WHERE id = ?", [done.id])).rejects.toThrow(/EVENT_CLOSED/);
    await expect(ctx.db.run('DELETE FROM job_events WHERE id = ?', [done.id])).rejects.toThrow(/EVENT_CLOSED/);
  });
});

// ---------------------------------------------------------------- Tahsilat senaryoları

describe('tahsilat kuralları', () => {
  beforeEach(async () => {
    await fresh();
    await seedSampleData(ctx);
  });

  test('referans: 93.320,40 / talep 27.996,12 / alınan 30.000 / kalan 63.320,40 → kapora yeniden önerilmez', async () => {
    const { finance } = await getJobFinance(ctx, 'j41');
    expect(finance).toMatchObject({ total: 9_332_040, depositRequested: 2_799_612, netCollected: 3_000_000, remaining: 6_332_040 });
    expect(quickAmounts(finance).map((q) => [q.label, q.amount])).toEqual([['Kalanın tamamı', 6_332_040], ['Kalanın %50’si', 3_166_020]]);
  });

  test('referans özet (16.12.2026): bekleyen 158.750,40 · gecikmiş 4.250,00 · potansiyel 38.400,00', async () => {
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    expect([s.receivablesTotal, s.overdueTotal, s.potentialTotal]).toEqual([15_875_040, 425_000, 3_840_000]);
  });

  test('kapora yok → alınmamış kapora önerilir; eksik kapora → yalnızca eksik kısım', async () => {
    await voidPayment(ctx, 'pay1', 'Yanlış iş');
    let f = (await getJobFinance(ctx, 'j41')).finance;
    expect(quickAmounts(f)[0]).toEqual({ key: 'deposit', label: 'Alınmamış kapora', kind: 'kapora', amount: 2_799_612 });
    await pay('j41', 2_000_000, { kind: 'kapora' });
    f = (await getJobFinance(ctx, 'j41')).finance;
    expect(quickAmounts(f)[0]).toEqual({ key: 'depositGap', label: 'Eksik kapora', kind: 'kapora', amount: 799_612 });
    expect(f.remaining).toBe(7_332_040);
  });

  test('kısmi ödeme, tam ödeme: borç kapanınca hızlı tutar ve öneri yok', async () => {
    let r = await pay('j41', 3_332_040);
    expect(r.finance.remaining).toBe(3_000_000);
    r = await pay('j41', 3_000_000, { kind: 'kalan' });
    expect(r.finance).toMatchObject({ remaining: 0, overpayment: 0, state: 'paid' });
    expect(quickAmounts(r.finance)).toEqual([]);
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).receivableJobIds).not.toContain('j41');
  });

  test('fazla ödeme: açık onay olmadan kaydedilmez; onayla kaydedilir, fazla tutar ayrı gösterilir; başka işin borcundan düşmez', async () => {
    const j35Before = (await getJobFinance(ctx, 'j35')).finance;
    const e = await pay('j41', 6_432_040).catch((x: unknown) => x as { code: string; message: string });
    expect(e).toMatchObject({ code: 'OVERPAYMENT' });
    expect((e as { message: string }).message).toContain(formatMoney(100_000));
    const r = await pay('j41', 6_432_040, { confirmOverpayment: true });
    expect(r.finance).toMatchObject({ remaining: 0, overpayment: 100_000, state: 'overpaid' });
    expect((await getJobFinance(ctx, 'j35')).finance).toEqual(j35Before);
    // aynı müşterinin ikinci işi (izolasyon)
    const j = await createJob(ctx, { customerId: 'c1', title: 'Ek dolap' });
    await createDraftQuote(ctx, { id: 'qx', jobId: j.id, no: 'TKL-2026-0099', items: [{ description: 'Dolap', qtyMilli: 1000, unit: 'adet', unitPrice: 1_000_000, source: null }] });
    await approveQuote(ctx, 'qx');
    expect((await getJobFinance(ctx, j.id)).finance.remaining).toBe(1_200_000);
  });

  test('kapanmış borçta yeni tahsilat fazla ödemedir (onay ister)', async () => {
    await pay('j41', 6_332_040);
    expect(await code(pay('j41', 1))).toBe('OVERPAYMENT');
  });

  test('iade (bağlı) ve kısmi iade: iade edilebilir tutar aşılamaz; mükerrer iade engellenir', async () => {
    let r = await refund('pay1', 1_000_000, 'rf-1');
    expect(r.finance.netCollected).toBe(2_000_000);
    expect((await refund('pay1', 1_000_000, 'rf-1')).duplicate).toBe(true);
    expect((await getPaymentDetail(ctx, 'pay1'))?.refundable).toBe(2_000_000);
    expect(await code(refund('pay1', 2_000_001))).toBe('REFUND_EXCEEDS');
    r = await refund('pay1', 2_000_000);
    expect(r.finance).toMatchObject({ netCollected: 0, remaining: 9_332_040 });
    expect(await code(refund('pay1', 1))).toBe('REFUND_EXCEEDS');
    expect(await count(ctx.db, "SELECT count(*) AS n FROM payments WHERE refund_of = 'pay1'")).toBe(2);
  });

  test('iade: iptal edilmiş tahsilat ve iade kaydı iade edilemez; iade tarihi tahsilattan önce olamaz', async () => {
    const r = await refund('pay1', 100_000);
    expect(await code(refund(r.id, 1))).toBe('INVALID');
    await voidPayment(ctx, 'pay4', 'Hatalı');
    expect(await code(refund('pay4', 1))).toBe('INVALID');
    const d = await getPaymentDetail(ctx, 'pay2');
    expect(await code(refundPayment(ctx, { paymentId: 'pay2', requestId: 'early', method: 'nakit', amount: 1, day: '2026-11-01', seen: { total: d!.finance.total, netCollected: d!.finance.netCollected } }))).toBe('INVALID');
  });

  test('iptal: gerekçeli, silinmez; ikinci iptal yok sayılır (ilk gerekçe kalır); iptal sonrası bakiye', async () => {
    expect(await voidPayment(ctx, 'pay1', 'Yanlış iş')).toEqual({ alreadyVoided: false });
    expect(await voidPayment(ctx, 'pay1', 'Başka')).toEqual({ alreadyVoided: true });
    const row = await ctx.db.get<{ voided: number; void_reason: string }>("SELECT voided, void_reason FROM payments WHERE id = 'pay1'");
    expect(row).toEqual({ voided: 1, void_reason: 'Yanlış iş' });
    expect((await getJobFinance(ctx, 'j41')).finance).toMatchObject({ netCollected: 0, remaining: 9_332_040, voidedTotal: 3_000_000 });
  });

  test('iade sonrası iptal: kısmen iade edilmiş tahsilat iptal edilemez (net eksiye düşmez); önce iade iptal edilir', async () => {
    const r = await refund('pay1', 500_000);
    expect(await code(voidPayment(ctx, 'pay1', 'Hatalı'))).toBe('HAS_REFUNDS');
    expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(2_500_000);
    await voidPayment(ctx, r.id, 'İade yapılmadı');
    expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(3_000_000);
    await voidPayment(ctx, 'pay1', 'Hatalı');
    expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(0);
    // veritabanı seviyesinde de engelli
    const r2 = await refund('pay2', 100_000);
    expect(r2.duplicate).toBe(false);
    await expect(ctx.db.run("UPDATE payments SET voided = 1, void_reason = 'x', voided_at = '2026-12-16T00:00:00Z' WHERE id = 'pay2'")).rejects.toThrow(/HAS_REFUNDS/);
  });

  test('mükerrer işlem: aynı istek tekrar gönderilince (retry) tek kayıt; bakiye değişmiş olsa bile STALE değil duplicate döner', async () => {
    const a = await pay('j41', 1_000_000, { requestId: 'retry-1' });
    const b = await pay('j41', 1_000_000, { requestId: 'retry-1' });
    const { finance } = await getJobFinance(ctx, 'j41');
    const c = await recordPayment(ctx, { jobId: 'j41', requestId: 'retry-1', kind: 'ara', method: 'nakit', amount: 1_000_000, day: SAMPLE_TODAY, seen: { total: 1, netCollected: 1 }, confirmOverpayment: false });
    expect([b.duplicate, c.duplicate, b.id, c.id]).toEqual([true, true, a.id, a.id]);
    expect(finance.netCollected).toBe(4_000_000);
    expect(await count(ctx.db, "SELECT count(*) AS n FROM payments WHERE request_id = 'retry-1'")).toBe(1);
  });

  test('eşzamanlı tahsilat: aynı bakiyeyi gören iki form → biri kaydolur, diğeri STALE (çift tahsilat yok)', async () => {
    const { finance } = await getJobFinance(ctx, 'j41');
    const seen = { total: finance.total, netCollected: finance.netCollected };
    const base = { jobId: 'j41', kind: 'kalan' as const, method: 'nakit' as const, amount: 6_332_040, day: SAMPLE_TODAY, seen, confirmOverpayment: false };
    const results = await Promise.all([code(recordPayment(ctx, { ...base, requestId: 'c-1' })), code(recordPayment(ctx, { ...base, requestId: 'c-2' }))]);
    expect(results.sort()).toEqual(['OK', 'STALE']);
    expect((await getJobFinance(ctx, 'j41')).finance).toMatchObject({ remaining: 0, overpayment: 0 });
    // aynı istek kimliği eşzamanlı → tek kayıt
    const same = await Promise.all([pay('j35', 1000, { requestId: 'same' }), pay('j35', 1000, { requestId: 'same' })]).catch(() => null);
    expect(await count(ctx.db, "SELECT count(*) AS n FROM payments WHERE request_id = 'same'")).toBe(1);
    expect(same === null || same[0].id === same[1].id).toBe(true);
  });

  test('revizyon sonrası bakiye: yeni onaylı revizyon toplamı esas alınır; eski formla kayıt STALE', async () => {
    const before = (await getJobFinance(ctx, 'j41')).finance;
    const approvedId = (await ctx.db.get<{ id: string }>("SELECT id FROM quotes WHERE job_id = 'j41' AND status = 'onaylandi'"))!.id;
    const rev = await reviseQuote(ctx, approvedId);
    // onaylı teklif yeni revizyon onaylanana kadar geçerli
    expect((await getJobFinance(ctx, 'j41')).finance.total).toBe(9_332_040);
    await updateDraftPricing(ctx, rev.id, { discount: { type: 'pct', bp: 1000 }, vatBp: 2000, depositBp: 3000 });
    await approveQuote(ctx, rev.id);
    const after = (await getJobFinance(ctx, 'j41')).finance;
    expect(after.total).toBeLessThan(before.total);
    expect(after.remaining).toBe(after.total - 3_000_000);
    expect(
      await code(recordPayment(ctx, { jobId: 'j41', requestId: 'old-form', kind: 'ara', method: 'nakit', amount: 100_000, day: SAMPLE_TODAY, seen: { total: before.total, netCollected: before.netCollected }, confirmOverpayment: false })),
    ).toBe('STALE');
  });

  test('onaysız teklif alacak değildir: gönderilmiş/taslak teklifli veya teklifsiz işe tahsilat formu kayıt açmaz', async () => {
    expect(await code(pay('j40', 100_000))).toBe('NO_APPROVED_QUOTE');
    expect(await code(pay('j43', 100_000))).toBe('NO_APPROVED_QUOTE');
    expect(await code(pay('j42', 100_000))).toBe('NO_APPROVED_QUOTE');
  });

  test('tamamlanmış borçlu iş: borç alacak listesinde kalır ve tahsil edilebilir', async () => {
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).receivableJobIds).toContain('j33');
    const r = await pay('j33', 425_000, { kind: 'kalan' });
    expect(r.finance).toMatchObject({ remaining: 0, state: 'paid' });
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).overdueTotal).toBe(0);
  });

  test('iptal edilen iş: tahsilatlar korunur, alacaktan çıkar; yeni tahsilat girilmez, iade girilebilir', async () => {
    await changeJobStatus(ctx, 'j38', 'iptal');
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).receivableJobIds).not.toContain('j38');
    expect(await count(ctx.db, "SELECT count(*) AS n FROM payments WHERE job_id = 'j38' AND voided = 0")).toBe(1);
    expect(await code(pay('j38', 100_000))).toBe('JOB_CANCELLED');
    expect((await refund('pay4', 2_000_000)).finance.netCollected).toBe(0);
  });

  test('tarih: bugün ve geçmiş gün kabul, gelecek gün reddedilir', async () => {
    expect((await pay('j41', 1000, { day: '2026-12-01' })).duplicate).toBe(false);
    expect(await code(pay('j41', 1000, { day: '2026-12-17' }))).toBe('INVALID');
  });

  test('tahsilat geçmişi: iptal ve iadeler dahil, iş/müşteri bilgisiyle', async () => {
    await refund('pay1', 100_000);
    await voidPayment(ctx, 'pay4', 'Hatalı');
    const { rows: h, hasMore } = await paymentHistoryPage(ctx, 300);
    expect(hasMore).toBe(false);
    expect(h).toHaveLength(8);
    expect(h.find((x) => x.refund_of === 'pay1')).toMatchObject({ kind: 'iade', job_no: 'İŞ-2026-041', customer_name: 'Ayşe Kaya' });
    expect(h.find((x) => x.id === 'pay4')?.voided).toBe(1);
  });
});

describe('ay ve yıl geçişi (bu ay tahsil edilen)', () => {
  test('aralık tahsilatı ocakta sayılmaz; ocakta yapılan iade ocaktan düşer; iptal hiç sayılmaz', async () => {
    await fresh(fixedClock('2026-12-31T12:00:00.000Z'));
    await seedSampleData(ctx);
    const dec = (await dashboardSummary(ctx, '2026-12-31')).monthCollected;
    const r = await pay('j41', 1_000_000, { day: '2026-12-31' });
    expect((await dashboardSummary(ctx, '2026-12-31')).monthCollected).toBe(dec + 1_000_000);
    close();
    // aynı veritabanı yerine yeni gün: ocakta iade ve iptal
    await fresh(fixedClock('2027-01-02T12:00:00.000Z'));
    await seedSampleData(ctx);
    const r2 = await recordPayment(ctx, {
      jobId: 'j41',
      requestId: 'dec',
      kind: 'ara',
      method: 'nakit',
      amount: 1_000_000,
      day: '2026-12-31',
      seen: { total: 9_332_040, netCollected: 3_000_000 },
      confirmOverpayment: false,
    });
    expect((await dashboardSummary(ctx, '2027-01-02')).monthCollected).toBe(0);
    await refund(r2.id, 300_000, undefined, '2027-01-02');
    expect((await dashboardSummary(ctx, '2027-01-02')).monthCollected).toBe(-300_000);
    expect((await dashboardSummary(ctx, '2026-12-31')).monthCollected).toBe(dec + 1_000_000);
    await voidPayment(ctx, 'pay1', 'Hatalı');
    expect((await dashboardSummary(ctx, '2026-12-31')).monthCollected).toBe(dec + 1_000_000 - 3_000_000);
    expect(r.duplicate).toBe(false);
  });
});

// ---------------------------------------------------------------- Planlama

describe('keşif ve montaj planı', () => {
  beforeEach(async () => {
    await fresh();
    await seedSampleData(ctx);
  });

  test('bugünkü keşif ve montaj; geçmiş ve gelecek planlar bugünün listesinde yok', async () => {
    await planEvent(ctx, { jobId: 'j38', kind: 'montaj', day: '2026-12-15', time: '10:00' });
    await planEvent(ctx, { jobId: 'j40', kind: 'kesif', day: '2026-12-17', time: '10:00' });
    const plan = await listDayPlan(ctx, SAMPLE_TODAY);
    expect(plan.map((p) => `${p.time} ${p.kind} ${p.job_id} ${p.status}`).sort()).toEqual(['08:30 kesif j43 done', '11:00 montaj j35 planned', '15:30 kesif j42 planned']);
    expect(plan.find((p) => p.job_id === 'j35')).toMatchObject({ customer_name: 'Şirinevler Çağdaş İç Mimarlık Ltd. Şti.' });
  });

  test('sıradaki: saati gelmemiş ilk planlı etkinlik; tamamlanan farklı durumda', async () => {
    const plan = await listDayPlan(ctx, SAMPLE_TODAY);
    const t = dayTimeline(plan, SAMPLE_TODAY, { day: SAMPLE_TODAY, time: '10:15' });
    expect(t.map((x) => `${x.event.time}:${x.state}`)).toEqual(['08:30:done', '11:00:next', '15:30:upcoming']);
    const later = dayTimeline(plan, SAMPLE_TODAY, { day: SAMPLE_TODAY, time: '12:00' });
    expect(later.map((x) => x.state)).toEqual(['done', 'late', 'next']);
  });

  test('erteleme: yeniden planlamak mükerrer plan açmaz, mevcut planı taşır', async () => {
    const before = await listJobEvents(ctx, 'j35');
    const r = await planEvent(ctx, { jobId: 'j35', kind: 'montaj', day: '2026-12-18', time: '09:00' });
    expect(r).toEqual({ id: before[0].id, rescheduled: true });
    const after = await listJobEvents(ctx, 'j35');
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ day: '2026-12-18', time: '09:00', status: 'planned' });
    expect((await listDayPlan(ctx, SAMPLE_TODAY)).some((p) => p.job_id === 'j35')).toBe(false);
  });

  test('tamamlama: tekrar tamamlama yok sayılır; tamamlanan plan sonrası yeni plan açılabilir; finans değişmez', async () => {
    const fin = (await getJobFinance(ctx, 'j35')).finance;
    const ev = (await listJobEvents(ctx, 'j35'))[0];
    expect(await completeEvent(ctx, ev.id)).toEqual({ already: false });
    expect(await completeEvent(ctx, ev.id)).toEqual({ already: true });
    expect(await code(cancelEvent(ctx, ev.id))).toBe('EVENT_CLOSED');
    expect((await getJobFinance(ctx, 'j35')).finance).toEqual(fin);
    expect((await ctx.db.get<{ status: string }>("SELECT status FROM jobs WHERE id = 'j35'"))?.status).toBe('montaj_bekliyor');
    const again = await planEvent(ctx, { jobId: 'j35', kind: 'montaj', day: '2026-12-19', time: null });
    expect(again.rescheduled).toBe(false);
    expect(await listJobEvents(ctx, 'j35')).toHaveLength(2);
  });

  test('plan iptali: liste ve Bugün sayacından düşer; iptal edilen işe plan yapılmaz; geçersiz saat reddedilir', async () => {
    const before = (await dashboardSummary(ctx, SAMPLE_TODAY)).todayJobs;
    const ev = (await listJobEvents(ctx, 'j42'))[0];
    await cancelEvent(ctx, ev.id);
    expect((await listDayPlan(ctx, SAMPLE_TODAY)).some((p) => p.job_id === 'j42')).toBe(false);
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).todayJobs).toBe(before - 1);
    await changeJobStatus(ctx, 'j40', 'iptal');
    expect(await code(planEvent(ctx, { jobId: 'j40', kind: 'kesif', day: SAMPLE_TODAY, time: '10:00' }))).toBe('JOB_CANCELLED');
    expect(await code(planEvent(ctx, { jobId: 'j38', kind: 'montaj', day: SAMPLE_TODAY, time: '25:00' }))).toBe('INVALID');
    expect(await code(planEvent(ctx, { jobId: 'j38', kind: 'montaj', day: '2026-02-30', time: null }))).toBe('INVALID');
  });

  test('Bugün sayacı ve iş listesi "Bugün" filtresi aynı kural; gün değişince yeniden hesaplanır', async () => {
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    const list = await listJobSummaries(ctx, { search: '', filter: 'today', today: SAMPLE_TODAY });
    expect(list.rows.map((r) => r.id).sort()).toEqual(['j35', 'j42', 'j43']);
    expect(s.todayJobs).toBe(3);
    expect(list.counts.today).toBe(3);
    // ertesi gün: bugün planları yok, j35 termini dündü
    expect((await dashboardSummary(ctx, '2026-12-17')).todayJobs).toBe(0);
  });
});

describe('Finans: vade durumu ve alacak listesi', () => {
  test('geciken · bugün vadeli · yaklaşan (7 gün) · daha sonra · vadesiz', () => {
    expect(['2026-12-15', '2026-12-16', '2026-12-23', '2026-12-24', null].map((d) => dueStateOf(d, '2026-12-16'))).toEqual(['overdue', 'today', 'soon', 'later', 'none']);
  });

  test('alacak listesi: önce en çok geciken; tutarlar özetle aynı', async () => {
    await fresh();
    await seedSampleData(ctx);
    const o = await financeOverview(ctx, SAMPLE_TODAY);
    expect(o.receivables[0]).toMatchObject({ jobId: 'j33', remaining: 425_000, paymentLateDays: 12, due: 'overdue', customerName: 'Hasan Demir' });
    expect(o.receivables.reduce((a, r) => a + r.remaining, 0)).toBe(o.summary.receivablesTotal);
    expect(o.receivables.some((r) => r.jobId === 'j40')).toBe(false);
  });

  test('tahsilat sonrası tüm okumalar güncel (tek kaynak SQLite)', async () => {
    await fresh();
    await seedSampleData(ctx);
    await pay('j41', 6_332_040, { kind: 'kalan' });
    const o = await financeOverview(ctx, SAMPLE_TODAY);
    expect(o.summary.receivablesTotal).toBe(15_875_040 - 6_332_040);
    expect(o.receivables.some((r) => r.jobId === 'j41')).toBe(false);
    const jobs = await listJobSummaries(ctx, { search: '', filter: 'all', today: SAMPLE_TODAY });
    expect(jobs.rows.find((j) => j.id === 'j41')?.remaining).toBe(0);
  });
});
