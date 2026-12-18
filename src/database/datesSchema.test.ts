/**
 * Tarih/planlama sınırları ve şema geçiş zinciri. Gerçek SQLite (node:sqlite).
 */
import { schemaSignature } from '../backup/dbCheck';
import { addDays, isDayKey } from '../domain/dates/dates';
import { dayTimeline } from '../domain/schedule/schedule';
import { fixedClock } from '../utils/clock';
import { MIGRATIONS, migrate } from './migrations';
import type { RepoContext } from './repositories/context';
import { changeJobStatus, createCustomer, createJob } from './repositories/core';
import { dashboardSummary, dueStateOf, financeOverview, nextMonthStart } from './repositories/finance';
import { recordPayment } from './repositories/payments';
import { approveQuote, createDraftQuote } from './repositories/quotes';
import { cancelEvent, completeEvent, listDayPlan, listJobEvents, planEvent } from './repositories/schedule';
import { createTestDatabase } from './testing/nodeDriver';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));
function db() {
  const t = createTestDatabase();
  closers.push(t.close);
  return t.db;
}

describe('şema geçiş zinciri', () => {
  test.each([0, 1, 2, 3, 4, 5])('v%i → güncel: şema temiz kurulumla birebir aynı, bütünlük ve FK temiz, tekrar çalıştırma etkisiz', async (k) => {
    const clean = db();
    await migrate(clean);
    const ref = await schemaSignature(clean);
    const d = db();
    if (k > 0) await migrate(d, MIGRATIONS.slice(0, k));
    expect((await d.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(k);
    const r = await migrate(d);
    expect(r).toEqual({ from: k, to: MIGRATIONS[MIGRATIONS.length - 1].version });
    expect(await schemaSignature(d)).toEqual(ref);
    expect(await d.all('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    expect(await d.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(await migrate(d)).toEqual({ from: r.to, to: r.to });
    expect(await schemaSignature(d)).toEqual(ref);
  });
});

describe('vade, ay/yıl sonu ve artık yıl', () => {
  test('ödeme vadesi: dün gecikmiş, bugün “bugün”, 7 gün içinde “yakında”', () => {
    expect(dueStateOf('2026-12-31', '2027-01-01')).toBe('overdue');
    expect(dueStateOf('2027-02-28', '2027-03-01')).toBe('overdue');
    expect(dueStateOf('2028-02-29', '2028-02-29')).toBe('today');
    expect(dueStateOf('2027-01-07', '2026-12-31')).toBe('soon');
    expect(dueStateOf('2027-01-08', '2026-12-31')).toBe('later');
    expect(dueStateOf(null, '2026-12-31')).toBe('none');
  });
  test('ay aralığı (bu ay tahsil edilen): Aralık → Ocak, Şubat sonu', () => {
    expect(nextMonthStart('2026-12')).toBe('2027-01-01');
    expect(nextMonthStart('2028-02')).toBe('2028-03-01');
    expect(nextMonthStart('2026-09')).toBe('2026-10-01');
  });
  test('gün aritmetiği: ay sonu, yıl sonu, Şubat 29', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(isDayKey('2028-02-29')).toBe(true);
    expect(isDayKey('2027-02-29')).toBe(false);
  });
  test('gece 23:59 → 00:00: 23:30 planı önce gecikti, ertesi gün o günün akışında değil', () => {
    const e = [{ id: 'a', kind: 'montaj' as const, day: '2026-12-31', time: '23:30', status: 'planned' as const }];
    expect(dayTimeline(e, '2026-12-31', { day: '2026-12-31', time: '23:29' })[0].state).toBe('next');
    expect(dayTimeline(e, '2026-12-31', { day: '2026-12-31', time: '23:59' })[0].state).toBe('late');
    expect(dayTimeline(e, '2027-01-01', { day: '2027-01-01', time: '00:00' })).toEqual([]);
  });
});

describe('geciken iş / geciken ödeme / geciken plan birbirine karışmaz', () => {
  let ctx: RepoContext;
  beforeEach(async () => {
    const d = db();
    ctx = { db: d, clock: fixedClock('2026-12-16T13:00:00.000Z') }; // yerel saat test ortamına göre; günü sabit
    await migrate(d);
  });
  const today = () => ctx.clock.today();

  async function approvedJob(id: string, o: { dueDay?: string; paymentDueDay?: string; status?: 'uretimde' | 'onaylandi' }) {
    await createCustomer(ctx, { id: `c-${id}`, name: `Müşteri ${id}` });
    await createJob(ctx, { id, customerId: `c-${id}`, title: id, dueDay: o.dueDay ?? null, paymentDueDay: o.paymentDueDay ?? null, status: o.status });
    const q = await createDraftQuote(ctx, { jobId: id, items: [{ description: 'x', qtyMilli: 1000, qtyMicro: 1_000_000, unit: 'adet', unitPrice: 100_000 }], vatBp: 0 });
    await approveQuote(ctx, q.id);
  }

  test('teslim gecikmesi ≠ ödeme gecikmesi ≠ günlük planın saatinin geçmesi', async () => {
    const t = today();
    // A: teslim tarihi geçmiş, borcu ödenmiş → yalnızca teslim gecikmesi
    await approvedJob('A', { dueDay: addDays(t, -3), status: 'uretimde' });
    await recordPayment(ctx, { jobId: 'A', requestId: 'ra', kind: 'kalan', method: 'nakit', amount: 100_000, day: t, seen: { total: 100_000, netCollected: 0 }, confirmOverpayment: false });
    // B: ödeme vadesi geçmiş → yalnızca ödeme gecikmesi
    await approvedJob('B', { paymentDueDay: addDays(t, -2) });
    // C: bugün sabah keşif planı, saati geçti, tamamlanmadı → yalnızca günlük planda “gecikti”
    await approvedJob('C', {});
    await planEvent(ctx, { jobId: 'C', kind: 'kesif', day: t, time: '00:01' });
    // D: vadesi ileride, saatsiz plan → hiçbir gecikme yok
    await approvedJob('D', { paymentDueDay: addDays(t, 30) });
    await planEvent(ctx, { jobId: 'D', kind: 'montaj', day: t, time: null });

    const fo = await financeOverview(ctx, t);
    expect(fo.summary.overdueCount).toBe(1);
    expect(fo.summary.overdueTotal).toBe(100_000);
    expect(fo.receivables.find((r) => r.due === 'overdue')?.jobId).toBe('B');
    const ds = await dashboardSummary(ctx, t);
    expect(ds.lateJobs).toBe(2); // A (teslim) + B (ödeme); C planı geç kaldı diye iş “geciken” sayılmaz
    const plan = dayTimeline(await listDayPlan(ctx, t), t, { day: t, time: '23:00' });
    expect(plan.map((x) => [x.event.job_id, x.state])).toEqual([
      ['C', 'late'],
      ['D', 'next'], // saatsiz plana yapay gecikme atanmaz
    ]);
  });

  test('ertelenen montaj yeni plan açmaz (iş+tür başına tek aktif plan); iptal ve tamamlanan akışta doğru', async () => {
    const t = today();
    await approvedJob('E', {});
    await planEvent(ctx, { jobId: 'E', kind: 'montaj', day: t, time: '10:00' });
    const p2 = await planEvent(ctx, { jobId: 'E', kind: 'montaj', day: addDays(t, 2), time: '09:00' });
    expect(p2.rescheduled).toBe(true);
    expect((await listJobEvents(ctx, 'E')).filter((e) => e.status === 'planned')).toHaveLength(1);
    expect(await listDayPlan(ctx, t)).toHaveLength(0);
    expect(await listDayPlan(ctx, addDays(t, 2))).toHaveLength(1);
    const k = await planEvent(ctx, { jobId: 'E', kind: 'kesif', day: addDays(t, 2), time: '08:00' });
    await completeEvent(ctx, k.id);
    expect(await completeEvent(ctx, k.id)).toEqual({ already: true }); // çift dokunuş
    const day2 = dayTimeline(await listDayPlan(ctx, addDays(t, 2)), addDays(t, 2), { day: addDays(t, 2), time: '08:30' });
    expect(day2.map((x) => [x.event.kind, x.state])).toEqual([
      ['kesif', 'done'],
      ['montaj', 'next'],
    ]);
    await cancelEvent(ctx, p2.id);
    expect(await listDayPlan(ctx, addDays(t, 2))).toHaveLength(1); // yalnız tamamlanan keşif kaldı
  });

  test('tamamlanan işin kapanmamış planı ana sayfada “gecikti” görünmez; kayıt silinmez, tamamlanan etkinlik kalır', async () => {
    const t = today();
    await approvedJob('F', {});
    const kesif = await planEvent(ctx, { jobId: 'F', kind: 'kesif', day: t, time: '00:01' }); // hiç kapatılmadı
    const montaj = await planEvent(ctx, { jobId: 'F', kind: 'montaj', day: t, time: '00:02' });
    await completeEvent(ctx, montaj.id);
    const before = dayTimeline(await listDayPlan(ctx, t), t, { day: t, time: '23:00' });
    expect(before.map((x) => [x.event.kind, x.state])).toEqual([
      ['kesif', 'late'],
      ['montaj', 'done'],
    ]);
    await changeJobStatus(ctx, 'F', 'tamamlandi');
    const after = dayTimeline(await listDayPlan(ctx, t), t, { day: t, time: '23:00' });
    expect(after.map((x) => [x.event.kind, x.state])).toEqual([['montaj', 'done']]);
    // "Bugün" sayacı listeyle aynı kural: tamamlanan montaj bugün yapıldığı için iş sayılır
    expect((await dashboardSummary(ctx, t)).todayJobs).toBe(1);
    // Geçmiş korunur: plan kaydı iş detayında durur
    expect((await listJobEvents(ctx, 'F')).find((e) => e.id === kesif.id)?.status).toBe('planned');
  });

  test('tamamlanan işin yalnızca kapanmamış planı varsa “Bugün” sayacına girmez', async () => {
    const t = today();
    await approvedJob('G', {});
    await planEvent(ctx, { jobId: 'G', kind: 'kesif', day: t, time: '00:01' });
    expect((await dashboardSummary(ctx, t)).todayJobs).toBe(1);
    await changeJobStatus(ctx, 'G', 'tamamlandi');
    expect(await listDayPlan(ctx, t)).toHaveLength(0);
    expect((await dashboardSummary(ctx, t)).todayJobs).toBe(0);
  });
});
