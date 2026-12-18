/**
 * GERÇEK SQLite motoru üzerinde (Node yerleşik node:sqlite, SQLite 3.50.x) şema/kısıt/tetikleyici/transaction testleri.
 * expo-sqlite'ın native köprüsü burada test EDİLMEZ; şema ve SQL aynıdır.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';

import { calcQuote } from '../domain/quotes/quote';
import { suggestPayment } from '../domain/payments/payments';
import { SAMPLE_TODAY, seedSampleData } from '../dev/sampleData';
import { fixedClock } from '../utils/clock';
import type { Database } from './database';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, migrate, SchemaTooNewError, type Migration } from './migrations';
import type { RepoContext } from './repositories/context';
import { addPhoto, changeJobStatus, createCustomer, createJob, jobHistory, listCustomers, listMeasurements, saveMeasurement } from './repositories/core';
import { dashboardSummary, getJobFinance } from './repositories/finance';
import { addPayment, listPayments, voidPayment } from './repositories/payments';
import { approveQuote, createDraftQuote, getQuote, quoteTotals, replaceDraftItems, reviseQuote, sendQuote, updateDraftPricing } from './repositories/quotes';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
});
afterEach(() => close());

const count = async (db: Database, table: string) => (await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n ?? 0;

describe('migration', () => {
  test('ilk kurulum: tüm tablolar, user_version ve FK açık', async () => {
    const tables = (await ctx.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).map((t) => t.name);
    expect(tables).toEqual(['company', 'customers', 'job_events', 'job_status_history', 'jobs', 'measurements', 'number_sequences', 'payments', 'photos', 'quote_costs', 'quote_items', 'quotes']);
    expect((await ctx.db.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(LATEST_SCHEMA_VERSION);
    expect((await ctx.db.get<{ foreign_keys: number }>('PRAGMA foreign_keys'))?.foreign_keys).toBe(1);
  });

  test('tekrar çalıştırma idempotent ve veriyi korur', async () => {
    await createCustomer(ctx, { name: 'Ayşe Kaya' });
    expect(await migrate(ctx.db)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION });
    expect(await count(ctx.db, 'customers')).toBe(1);
  });

  test('hatalı geçiş tamamen geri alınır, veri ve sürüm korunur', async () => {
    await createCustomer(ctx, { name: 'Ayşe Kaya' });
    const broken: Migration = { version: LATEST_SCHEMA_VERSION + 1, name: 'broken', statements: ['ALTER TABLE customers ADD COLUMN vip INTEGER', 'THIS IS NOT SQL'] };
    await expect(migrate(ctx.db, [...MIGRATIONS, broken])).rejects.toThrow();
    expect((await ctx.db.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(LATEST_SCHEMA_VERSION);
    const cols = (await ctx.db.all<{ name: string }>('PRAGMA table_info(customers)')).map((c) => c.name);
    expect(cols).not.toContain('vip');
    expect(await count(ctx.db, 'customers')).toBe(1);
  });

  test('daha yeni şemaya dokunulmaz', async () => {
    await ctx.db.exec('PRAGMA user_version = 99');
    await expect(migrate(ctx.db)).rejects.toBeInstanceOf(SchemaTooNewError);
  });

  test('dosya tabanlı veritabanı kapatılıp açılınca veri kalır', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kesfiyat-'));
    const file = join(dir, 'test.db');
    try {
      const a = createTestDatabase(file);
      await migrate(a.db);
      await createCustomer({ db: a.db, clock }, { name: 'Kalıcı Müşteri' });
      a.close();
      const b = createTestDatabase(file);
      await migrate(b.db);
      expect((await listCustomers({ db: b.db, clock })).map((c) => c.name)).toEqual(['Kalıcı Müşteri']);
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('bütünlük', () => {
  test('aynı adlı müşteri serbest, boş ad reddedilir', async () => {
    await createCustomer(ctx, { name: 'Mehmet Öztürk' });
    await createCustomer(ctx, { name: 'Mehmet Öztürk' });
    expect(await count(ctx.db, 'customers')).toBe(2);
    await expect(createCustomer(ctx, { name: '   ' })).rejects.toThrow('Ad veya firma adı gerekli.');
    await expect(ctx.db.run("INSERT INTO customers (id, name, created_at, updated_at) VALUES ('x', ' ', '2026-12-16T00:00:00Z', '2026-12-16T00:00:00Z')")).rejects.toThrow(/CHECK/);
  });

  test('FK: olmayan müşteriye iş açılamaz', async () => {
    await expect(createJob(ctx, { customerId: 'yok', title: 'İş' })).rejects.toThrow(/FOREIGN KEY/);
    expect(await count(ctx.db, 'jobs')).toBe(0);
    expect(await count(ctx.db, 'number_sequences')).toBe(0); // numara sayacı da geri alındı
  });

  test('numaralar çakışmasız ve ardışık (eşzamanlı istekler)', async () => {
    const c = await createCustomer(ctx, { name: 'A' });
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => createJob(ctx, { customerId: c, title: `İş ${i}` })));
    const nos = made.map((m) => m.no).sort();
    expect(new Set(nos).size).toBe(12);
    expect(nos[0]).toBe('İŞ-2026-001');
    expect(nos[11]).toBe('İŞ-2026-012');
  });

  test('iş durum değişimi geçmişe yazılır; tamamlamak borcu kapatmaz', async () => {
    await seedSampleData(ctx);
    await changeJobStatus(ctx, 'j38', 'tamamlandi', 'Teslim edildi');
    const h = await jobHistory(ctx, 'j38');
    expect(h[h.length - 1]).toMatchObject({ from_status: 'uretimde', to_status: 'tamamlandi', note: 'Teslim edildi' });
    expect((await getJobFinance(ctx, 'j38')).finance.remaining).toBe(2680000);
  });

  test('finansal kaydı olan iş/müşteri silinemez (cascade yok)', async () => {
    await seedSampleData(ctx);
    await expect(ctx.db.run("DELETE FROM jobs WHERE id = 'j41'")).rejects.toThrow(/FOREIGN KEY/);
    await expect(ctx.db.run("DELETE FROM customers WHERE id = 'c1'")).rejects.toThrow(/FOREIGN KEY/);
    expect(await count(ctx.db, 'payments')).toBe(7);
  });

  test('iptal edilen işin tahsilatları korunur', async () => {
    await seedSampleData(ctx);
    await changeJobStatus(ctx, 'j38', 'iptal', 'Müşteri vazgeçti');
    expect((await listPayments(ctx, 'j38')).length).toBe(1);
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    expect(s.receivableJobIds).not.toContain('j38');
  });

  test('fotoğraf yalnızca göreli yol; mutlak yol/URI/base64 reddedilir', async () => {
    const c = await createCustomer(ctx, { name: 'A' });
    const { id: jobId } = await createJob(ctx, { customerId: c, title: 'İş' });
    await addPhoto(ctx, { jobId, relativePath: 'photos/a.jpg', width: 1280, height: 853 });
    for (const bad of ['/var/mobile/a.jpg', 'file:///a.jpg', 'data:image/jpeg;base64,AAAA', '../a.jpg']) {
      await expect(addPhoto(ctx, { jobId, relativePath: bad, width: 1, height: 1 })).rejects.toThrow(/CHECK/);
    }
  });

  test('ölçü görsel uzayında saklanır; görsel dışı koordinat reddedilir', async () => {
    await seedSampleData(ctx);
    const m = (await listMeasurements(ctx, 'p1'))[0];
    expect(m).toMatchObject({ image_width: 1280, image_height: 853, orientation: 1, x1: 102, y1: 563, x2: 1178, y2: 563, value_mm: 4200, unit: 'cm' });
    await expect(saveMeasurement(ctx, { photoId: 'p1', x1: 0, y1: 0, x2: 1300, y2: 10, valueMm: 100, unit: 'cm' })).rejects.toThrow(/CHECK/);
  });
});

describe('teklif güvenliği (veritabanı)', () => {
  test('taslak düzenlenir; gönderilen kilitlenir (uygulama + tetikleyici)', async () => {
    await seedSampleData(ctx);
    await replaceDraftItems(ctx, 'q43', [{ description: 'Tezgah', qtyMilli: 4200, unit: 'm', unitPrice: 350000 }]);
    await sendQuote(ctx, 'q43');
    await expect(replaceDraftItems(ctx, 'q43', [])).rejects.toMatchObject({ code: 'QUOTE_LOCKED' });
    await expect(updateDraftPricing(ctx, 'q43', { discount: null, vatBp: 0, depositBp: 0 })).rejects.toMatchObject({ code: 'QUOTE_LOCKED' });
    await expect(ctx.db.run("UPDATE quote_items SET unit_price = 1 WHERE quote_id = 'q43'")).rejects.toThrow(/QUOTE_LOCKED/);
    await expect(ctx.db.run("UPDATE quotes SET vat_bp = 0 WHERE id = 'q43'")).rejects.toThrow(/QUOTE_LOCKED/);
    await expect(ctx.db.run("DELETE FROM quotes WHERE id = 'q43'")).rejects.toThrow(/QUOTE_LOCKED/);
  });

  test('onaylı teklif toplamı ölçü değişse de değişmez (93.320,40)', async () => {
    await seedSampleData(ctx);
    await saveMeasurement(ctx, { id: 'm1', photoId: 'p1', x1: 102, y1: 563, x2: 1178, y2: 563, valueMm: 4500, unit: 'cm' });
    const approved = await ctx.db.get<{ id: string }>("SELECT id FROM quotes WHERE job_id = 'j41' AND status = 'onaylandi'");
    const q = await getQuote(ctx, approved!.id);
    expect(q).toMatchObject({ revision: 2, status: 'onaylandi' });
    expect(await quoteTotals(ctx.db, q!)).toEqual({ grandTotal: 9332040, depositRequested: 2799612 });
  });

  test('revizyon: Rev.1 revize_edildi, Rev.2 onaylı; onaylı teklif revize edilince yeni onaya kadar geçerli', async () => {
    await seedSampleData(ctx);
    expect((await getQuote(ctx, 'q41r1'))?.status).toBe('revize_edildi');
    const { id, revision } = await reviseQuote(ctx, 'q35');
    expect(revision).toBe(2);
    expect((await getQuote(ctx, 'q35'))?.status).toBe('onaylandi');
    expect((await getJobFinance(ctx, 'j35')).finance.total).toBe(21438000);
    await replaceDraftItems(ctx, id, [{ description: 'Ofis dolabı', qtyMilli: 1000, unit: 'adet', unitPrice: 100000 }]);
    await approveQuote(ctx, id);
    expect((await getQuote(ctx, 'q35'))?.status).toBe('revize_edildi');
    expect((await getJobFinance(ctx, 'j35')).finance.total).toBe(120000);
  });

  test('bir işte ikinci onaylı teklif veritabanında engellenir', async () => {
    await seedSampleData(ctx);
    // Revize edilmiş teklif yeniden onaylanamaz (v2 geçiş kuralı)…
    await expect(ctx.db.run("UPDATE quotes SET status = 'onaylandi' WHERE id = 'q41r1'")).rejects.toThrow(/QUOTE_TRANSITION/);
    // …geçişi izinli olsa bile aynı işte ikinci onaylı teklif UNIQUE ile engellenir.
    const d = await createDraftQuote(ctx, { jobId: 'j41', no: 'TKL-2026-0099', items: [] });
    await expect(ctx.db.run("UPDATE quotes SET status = 'onaylandi', locked_snapshot = '{}' WHERE id = ?", [d.id])).rejects.toThrow(/UNIQUE/);
  });

  test('taslak teklif toplamı canlı hesaplanır (23.040,00) ve kapora talebi ayrı (6.912,00)', async () => {
    await seedSampleData(ctx);
    const q = await getQuote(ctx, 'q43');
    expect(await quoteTotals(ctx.db, q!)).toEqual({ grandTotal: 2304000, depositRequested: 691200 });
    expect(calcQuote([{ qtyMilli: 4200, unitPrice: 350000 }, { qtyMilli: 1000, unitPrice: 450000 }], null, 2000, 3000).grandTotal).toBe(2304000);
  });

  test('yeni taslak numarası TKL-2026-0043, yeni iş İŞ-2026-044', async () => {
    await seedSampleData(ctx);
    const { id: jobId, no } = await createJob(ctx, { customerId: 'c6', title: 'Yeni iş' });
    expect(no).toBe('İŞ-2026-044');
    expect((await createDraftQuote(ctx, { jobId })).no).toBe('TKL-2026-0043');
  });
});

describe('tahsilat (veritabanı)', () => {
  beforeEach(async () => {
    await seedSampleData(ctx);
  });

  test('aynı requestId ikinci kez kaydedilmez', async () => {
    const a = await addPayment(ctx, { jobId: 'j41', requestId: 'rq-1', kind: 'ara', method: 'nakit', amount: 1000000 });
    const b = await addPayment(ctx, { jobId: 'j41', requestId: 'rq-1', kind: 'ara', method: 'nakit', amount: 1000000 });
    expect(b).toEqual({ id: a.id, duplicate: true });
    expect((await listPayments(ctx, 'j41')).length).toBe(2);
  });

  test('aynı requestId farklı tutarla gelirse hata (sessizce yutulmaz)', async () => {
    await addPayment(ctx, { jobId: 'j41', requestId: 'rq-2', kind: 'ara', method: 'nakit', amount: 1000000 });
    await expect(addPayment(ctx, { jobId: 'j41', requestId: 'rq-2', kind: 'ara', method: 'nakit', amount: 2000000 })).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  });

  test('tahsilat silinemez, tutarı değiştirilemez, iptal geri alınamaz', async () => {
    await expect(ctx.db.run("DELETE FROM payments WHERE id = 'pay1'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    await expect(ctx.db.run("UPDATE payments SET amount = 1 WHERE id = 'pay1'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    await voidPayment(ctx, 'pay1', 'Hatalı kayıt');
    await expect(ctx.db.run("UPDATE payments SET voided = 0 WHERE id = 'pay1'")).rejects.toThrow(/PAYMENT_IMMUTABLE/);
    await expect(voidPayment(ctx, 'pay4', '  ')).rejects.toMatchObject({ code: 'INVALID' });
  });

  test('sıfır/negatif tutar hem domain hem veritabanında reddedilir', async () => {
    await expect(addPayment(ctx, { jobId: 'j41', requestId: 'rq-3', kind: 'ara', method: 'nakit', amount: 0 })).rejects.toThrow();
    await expect(
      ctx.db.run("INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, created_at) VALUES ('x', 'j41', 'r', 'ara', 'nakit', -5, '2026-12-16', '2026-12-16T00:00:00Z')"),
    ).rejects.toThrow(/CHECK/);
  });

  test('İŞ-2026-041 finansı: 93.320,40 / talep 27.996,12 / alınan 30.000 / kalan 63.320,40; kapora tekrar önerilmez', async () => {
    const { finance } = await getJobFinance(ctx, 'j41');
    expect(finance).toMatchObject({ total: 9332040, depositRequested: 2799612, depositCollected: 3000000, netCollected: 3000000, remaining: 6332040, state: 'partial' });
    expect(suggestPayment(finance).primary).toEqual({ kind: 'kalan', amount: 6332040, reason: 'Kalanın tamamı' });
  });

  test('iptal + iade sonrası bakiye', async () => {
    await voidPayment(ctx, 'pay1', 'Yanlış iş');
    await addPayment(ctx, { jobId: 'j41', requestId: 'rq-4', kind: 'kapora', method: 'havale', amount: 300000 });
    await addPayment(ctx, { jobId: 'j41', requestId: 'rq-5', kind: 'iade', method: 'havale', amount: 100000 });
    const { finance } = await getJobFinance(ctx, 'j41');
    expect(finance).toMatchObject({ netCollected: 200000, voidedTotal: 3000000, refunded: 100000, remaining: 9132040 });
    expect(suggestPayment(finance).primary).toEqual({ kind: 'kapora', amount: 2599612, reason: 'Kapora eksiği' });
  });
});

describe('bekleyen tahsilat kaynağı', () => {
  test('F7: alacak yalnızca onaylı tekliflerden; gönderilmiş teklif potansiyeldir', async () => {
    await seedSampleData(ctx);
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    // Ofis dolapları (j35) "Montaj bekliyor" durumunda ve teklifi ONAYLI: kalan 64.380,00 alacaktır.
    const j35 = await ctx.db.get<{ status: string }>("SELECT status FROM jobs WHERE id = 'j35'");
    expect(j35?.status).toBe('montaj_bekliyor');
    expect((await getJobFinance(ctx, 'j35')).finance).toMatchObject({ approved: true, remaining: 6438000 });
    // "Onay bekliyor" olan iş j40'tır; teklifi gönderildi durumunda → alacak değil.
    const j40 = await getJobFinance(ctx, 'j40');
    expect(j40.finance.approved).toBe(false);
    expect(j40.potential).toBe(3840000);
    expect(s.receivableJobIds.sort()).toEqual(['j33', 'j35', 'j38', 'j41']);
    expect(s.receivableJobIds).not.toContain('j40');
    // Toplam, kuraldan türetilen değerlerin toplamıdır (sabit sayı ezberlenmez).
    const parts = await Promise.all(['j33', 'j35', 'j38', 'j41'].map(async (id) => (await getJobFinance(ctx, id)).finance.remaining));
    expect(s.receivablesTotal).toBe(parts.reduce((a, b) => a + b, 0));
    expect(s.receivablesTotal).toBe(15875040);
    expect(s.potentialTotal).toBe(3840000);
  });

  test('j35 alacak dışı bırakılırsa 94.370,40 olurdu — bu yalnızca durum yanlış okunursa çıkar', async () => {
    await seedSampleData(ctx);
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    expect(s.receivablesTotal - 6438000).toBe(9437040);
  });

  test('gecikmiş tahsilat 4.250,00 (j33, 12 gün); geciken iş sayısı tek kuralla 2 (j38 teslim, j33 ödeme)', async () => {
    await seedSampleData(ctx);
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    expect(s).toMatchObject({ overdueTotal: 425000, overdueCount: 1, lateJobs: 2, activeJobs: 6, monthCollected: 18640000 });
  });

  test('boş veritabanı: sıfır özet', async () => {
    expect(await dashboardSummary(ctx, SAMPLE_TODAY)).toMatchObject({ receivablesTotal: 0, overdueTotal: 0, potentialTotal: 0, activeJobs: 0, lateJobs: 0 });
  });

  test('örnek veri dolu veritabanına yazılmaz', async () => {
    await createCustomer(ctx, { name: 'Gerçek müşteri' });
    expect(await seedSampleData(ctx)).toBe(false);
    expect(await count(ctx.db, 'customers')).toBe(1);
  });
});
