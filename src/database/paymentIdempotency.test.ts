/**
 * Tahsilat idempotency anahtarı (request_id): aynı anahtar + aynı normalize edilmiş işlem → ilk kayıt döner
 * (duplicate: true); aynı anahtar + farklı işlem → açık REQUEST_CONFLICT, hiçbir kayıt değişmez/oluşmaz.
 * Gerçek SQLite (node:sqlite).
 */
import { SAMPLE_TODAY, seedSampleData } from '../dev/sampleData';
import { fixedClock } from '../utils/clock';
import { migrate } from './migrations';
import type { RepoContext } from './repositories/context';
import { getJobFinance } from './repositories/finance';
import { addPayment, recordPayment, refundPayment, voidPayment, type RecordPaymentInput, type RefundInput } from './repositories/payments';
import { createTestDatabase } from './testing/nodeDriver';

let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
  await seedSampleData(ctx);
});
afterEach(() => close());

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'OK',
    (e: unknown) => (e as { code?: string }).code ?? String(e),
  );

async function seen(jobId: string) {
  const { finance } = await getJobFinance(ctx, jobId);
  return { total: finance.total, netCollected: finance.netCollected };
}

async function base(extra: Partial<RecordPaymentInput> = {}): Promise<RecordPaymentInput> {
  return { jobId: 'j41', requestId: 'rq-1', kind: 'ara', method: 'havale', amount: 500_000, day: SAMPLE_TODAY, note: 'Ara ödeme', seen: await seen(extra.jobId ?? 'j41'), confirmOverpayment: false, ...extra };
}

async function snapshot() {
  const rows = await ctx.db.all('SELECT * FROM payments ORDER BY id');
  const f41 = (await getJobFinance(ctx, 'j41')).finance;
  const f35 = (await getJobFinance(ctx, 'j35')).finance;
  return { rows, f41, f35 };
}

describe('tahsilat idempotency', () => {
  test('aynı içerik tekrar gönderilirse ilk kayıt döner, yeni kayıt oluşmaz', async () => {
    const first = await recordPayment(ctx, await base());
    const before = await snapshot();
    // Geçici form durumları (görülen bakiye, fazla ödeme onayı) karşılaştırmaya girmez
    const again = await recordPayment(ctx, await base({ seen: { total: 1, netCollected: 2 }, confirmOverpayment: true }));
    expect(again.id).toBe(first.id);
    expect(again.duplicate).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  test.each([
    ['ödeme yöntemi', { method: 'nakit' as const }],
    ['ödeme türü', { kind: 'kapora' as const }],
    ['tarih', { day: '2026-12-15' }],
    ['tutar', { amount: 500_001 }],
    ['iş', { jobId: 'j35' }],
    ['not', { note: 'Başka not' }],
  ])('aynı anahtar, farklı %s → REQUEST_CONFLICT; mevcut kayıt ve toplamlar değişmez', async (_label, change) => {
    await recordPayment(ctx, await base());
    const before = await snapshot();
    expect(await code(recordPayment(ctx, await base(change)))).toBe('REQUEST_CONFLICT');
    expect(await snapshot()).toEqual(before);
  });

  test('not normalize edilir: baştaki/sondaki ve tekrarlı boşluk, boş not ile not verilmemesi aynı sayılır', async () => {
    const a = await recordPayment(ctx, await base({ note: '  Ara   ödeme ' }));
    expect((await recordPayment(ctx, await base({ note: 'Ara ödeme' }))).id).toBe(a.id);
    expect((await recordPayment(ctx, await base({ note: '\tAra\nödeme' }))).duplicate).toBe(true);
    const b = await recordPayment(ctx, await base({ requestId: 'rq-empty', note: undefined, amount: 10_000 }));
    expect((await recordPayment(ctx, await base({ requestId: 'rq-empty', note: '   ', amount: 10_000 }))).id).toBe(b.id);
    expect((await recordPayment(ctx, await base({ requestId: 'rq-empty', note: '', amount: 10_000 }))).duplicate).toBe(true);
  });

  test('iade: aynı içerik tekrarı duplicate; farklı kaynak tahsilat, yöntem veya tutar → REQUEST_CONFLICT', async () => {
    const p1 = await recordPayment(ctx, await base({ requestId: 'rq-a', amount: 400_000 }));
    const p2 = await recordPayment(ctx, await base({ requestId: 'rq-b', amount: 300_000 }));
    const rf = async (extra: Partial<RefundInput>): Promise<RefundInput> => ({ paymentId: p1.id, requestId: 'rf-1', method: 'nakit', amount: 50_000, day: SAMPLE_TODAY, note: 'İade', seen: await seen('j41'), ...extra });
    const first = await refundPayment(ctx, await rf({}));
    const before = await snapshot();
    const again = await refundPayment(ctx, await rf({ seen: { total: 0, netCollected: 0 } }));
    expect(again).toMatchObject({ id: first.id, duplicate: true });
    expect(await code(refundPayment(ctx, await rf({ paymentId: p2.id })))).toBe('REQUEST_CONFLICT');
    expect(await code(refundPayment(ctx, await rf({ method: 'havale' })))).toBe('REQUEST_CONFLICT');
    expect(await code(refundPayment(ctx, await rf({ amount: 50_001 })))).toBe('REQUEST_CONFLICT');
    // Tahsilat anahtarıyla iade (veya tersi) gönderilemez
    expect(await code(refundPayment(ctx, await rf({ requestId: 'rq-a' })))).toBe('REQUEST_CONFLICT');
    expect(await snapshot()).toEqual(before);
  });

  test('iptal edilmiş kaydın aynı içerikle tekrar gönderimi yeni kayıt oluşturmaz, iptal durumu korunur', async () => {
    const first = await recordPayment(ctx, await base());
    await voidPayment(ctx, first.id, 'Yanlış girildi');
    const before = await snapshot();
    const again = await recordPayment(ctx, await base());
    expect(again).toMatchObject({ id: first.id, duplicate: true });
    expect(await snapshot()).toEqual(before);
    expect(await code(recordPayment(ctx, await base({ method: 'nakit' })))).toBe('REQUEST_CONFLICT');
  });

  test('eşzamanlı aynı requestId + aynı içerik: tek kayıt, diğeri duplicate', async () => {
    const [a, b] = await Promise.all([recordPayment(ctx, await base()), recordPayment(ctx, await base())]);
    expect(a.id).toBe(b.id);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect((await ctx.db.all("SELECT id FROM payments WHERE request_id = 'rq-1'")).length).toBe(1);
  });

  test('eşzamanlı aynı requestId + farklı içerik: biri kaydedilir, diğeri REQUEST_CONFLICT', async () => {
    const results = await Promise.all([code(recordPayment(ctx, await base())), code(recordPayment(ctx, await base({ method: 'nakit' })))]);
    expect(results.sort()).toEqual(['OK', 'REQUEST_CONFLICT']);
    const rows = await ctx.db.all<{ method: string }>("SELECT method FROM payments WHERE request_id = 'rq-1'");
    expect(rows).toEqual([{ method: 'havale' }]);
  });

  test('tarih verilmeyen düşük seviye ekleme, gün değişse de gerçek tekrar olarak tanınır', async () => {
    const first = await addPayment(ctx, { jobId: 'j41', requestId: 'rq-day', kind: 'ara', method: 'nakit', amount: 20_000 });
    const nextDay: RepoContext = { db: ctx.db, clock: fixedClock('2026-12-17T08:20:00.000Z') };
    const again = await addPayment(nextDay, { jobId: 'j41', requestId: 'rq-day', kind: 'ara', method: 'nakit', amount: 20_000 });
    expect(again).toEqual({ id: first.id, duplicate: true });
    // Açıkça farklı bir gün verilirse farklı işlemdir
    expect(await code(addPayment(nextDay, { jobId: 'j41', requestId: 'rq-day', kind: 'ara', method: 'nakit', amount: 20_000, day: '2026-12-17' }))).toBe('REQUEST_CONFLICT');
  });

  test('mevcut UNIQUE request_id koruması yerinde', async () => {
    await recordPayment(ctx, await base());
    await expect(
      ctx.db.run("INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, note, created_at) VALUES ('x', 'j41', 'rq-1', 'ara', 'nakit', 1, '2026-12-16', '', '2026-12-16T00:00:00Z')"),
    ).rejects.toThrow(/UNIQUE/);
  });
});
