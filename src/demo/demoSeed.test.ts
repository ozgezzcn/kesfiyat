/**
 * Web demo örnek verisi: gerçek SQLite (node:sqlite) + üretim geçişleri + üretim repository'leri.
 * Tutarlar üretim finans motorundan okunur; tarihler ilk açılış anına göre üretilir.
 */
import { addDays } from '../domain/dates/dates';
import { migrate } from '../database/migrations';
import type { RepoContext } from '../database/repositories/context';
import { saveCompany } from '../database/repositories/core';
import { dashboardSummary, financeOverview, getJobFinance } from '../database/repositories/finance';
import { recordPayment } from '../database/repositories/payments';
import { approveQuote, getQuoteDocument, sendQuote } from '../database/repositories/quotes';
import { listDayPlan, planEvent } from '../database/repositories/schedule';
import { createTestDatabase } from '../database/testing/nodeDriver';
import { fixedClock } from '../utils/clock';
import { DEMO_STORY, isDemoDatabaseEmpty, seedDemoData, todaySlots } from './demoSeed';

async function fresh(iso: string) {
  const t = createTestDatabase();
  await migrate(t.db);
  const ctx: RepoContext = { db: t.db, clock: fixedClock(iso) };
  return { ctx, close: t.close };
}

const count = async (ctx: RepoContext, table: string) => (await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n ?? 0;

describe('web demo örnek verisi', () => {
  it('boş veritabanına bir kez yazar; ikinci çağrı mükerrer kayıt üretmez', async () => {
    const { ctx, close } = await fresh('2027-03-10T07:30:00Z');
    try {
      expect(await isDemoDatabaseEmpty(ctx)).toBe(true);
      const first = await seedDemoData(ctx);
      expect(first.seeded).toBe(true);
      const before = await Promise.all(['customers', 'jobs', 'quotes', 'quote_items', 'payments', 'photos', 'measurements', 'job_events'].map((t) => count(ctx, t)));
      const second = await seedDemoData(ctx);
      expect(second.seeded).toBe(false);
      const after = await Promise.all(['customers', 'jobs', 'quotes', 'quote_items', 'payments', 'photos', 'measurements', 'job_events'].map((t) => count(ctx, t)));
      expect(after).toEqual(before);
      expect(before[0]).toBeGreaterThanOrEqual(8);
    } finally {
      close();
    }
  });

  it('kullanıcı verisi olan veritabanına hiç yazmaz', async () => {
    const { ctx, close } = await fresh('2027-03-10T07:30:00Z');
    try {
      await saveCompany(ctx, { name: 'Benim firmam' });
      expect((await seedDemoData(ctx)).seeded).toBe(false);
      expect(await count(ctx, 'customers')).toBe(0);
    } finally {
      close();
    }
  });

  it('ana senaryo tutarları üretim finans motorundan: 420 cm × 3.500,00 ₺ → genel toplam 23.040,00 ₺, kapora 6.912,00 ₺', async () => {
    const { ctx, close } = await fresh('2027-03-10T07:30:00Z');
    try {
      await seedDemoData(ctx);
      const doc = await getQuoteDocument(ctx, DEMO_STORY.quoteId);
      expect(doc?.status).toBe('taslak');
      const v = doc!.view;
      expect(v.customerName).toBe('Zeynep Arslan');
      expect(v.items.map((i) => i.lineTotal)).toEqual([1_470_000, 450_000]);
      expect(v.subtotal).toBe(1_920_000);
      expect(v.vat).toBe(384_000);
      expect(v.grandTotal).toBe(2_304_000);
      expect(v.depositRequested).toBe(691_200);
    } finally {
      close();
    }
  });

  it('tarihler ilk açılış gününe göre: bugünün planı dolu, gecikmiş ve bekleyen ödemeler var', async () => {
    for (const iso of ['2027-03-10T07:30:00Z', '2028-08-01T16:00:00Z']) {
      const { ctx, close } = await fresh(iso);
      try {
        const r = await seedDemoData(ctx);
        const plan = await listDayPlan(ctx, r.today);
        expect(plan.map((p) => p.kind).sort()).toEqual(['kesif', 'kesif', 'montaj']);
        expect(plan.filter((p) => p.status === 'done')).toHaveLength(1);
        const s = await dashboardSummary(ctx, r.today);
        expect(s.overdueCount).toBeGreaterThan(0);
        expect(s.receivablesCount).toBeGreaterThan(1);
        expect(s.potentialTotal).toBeGreaterThan(0);
        const overview = await financeOverview(ctx, r.today);
        expect(overview.receivables.some((x) => x.due === 'overdue')).toBe(true);
        // Mutfak dolabının montajı bugünden 23 gün sonra
        const f = await getJobFinance(ctx, 'j41');
        expect(f.finance.netCollected).toBe(3_000_000);
        const install = await ctx.db.get<{ day: string }>("SELECT day FROM job_events WHERE job_id = 'j41' AND kind = 'montaj'");
        expect(install?.day).toBe(addDays(r.today, 23));
        // İş ve teklif numaraları açılış yılını kullanır
        const no = await ctx.db.get<{ no: string }>("SELECT no FROM jobs WHERE id = 'j43'");
        expect(no?.no).toBe(`İŞ-${r.today.slice(0, 4)}-043`);
      } finally {
        close();
      }
    }
  });

  it('ana demo akışı üretim kurallarıyla: gönder → onay → kapora 6.912,00 → kalan 16.128,00 → montaj planı', async () => {
    const { ctx, close } = await fresh('2027-03-10T07:30:00Z');
    try {
      const r = await seedDemoData(ctx);
      // Onaysız teklife tahsilat girilemez (alacak yalnızca onaylı tekliften doğar)
      const before = await getJobFinance(ctx, DEMO_STORY.jobId);
      await expect(
        recordPayment(ctx, { jobId: DEMO_STORY.jobId, requestId: 'r0', kind: 'kapora', method: 'havale', amount: 691_200, day: r.today, seen: { total: before.finance.total, netCollected: 0 }, confirmOverpayment: false }),
      ).rejects.toMatchObject({ code: 'NO_APPROVED_QUOTE' });
      await sendQuote(ctx, DEMO_STORY.quoteId);
      await approveQuote(ctx, DEMO_STORY.quoteId);
      const f = await getJobFinance(ctx, DEMO_STORY.jobId);
      expect(f.finance.total).toBe(2_304_000);
      expect(f.finance.depositRequested).toBe(691_200);
      const paid = await recordPayment(ctx, { jobId: DEMO_STORY.jobId, requestId: 'r1', kind: 'kapora', method: 'havale', amount: 691_200, day: r.today, seen: { total: f.finance.total, netCollected: f.finance.netCollected }, confirmOverpayment: false });
      expect(paid.finance.netCollected).toBe(691_200);
      expect(paid.finance.total - paid.finance.netCollected).toBe(1_612_800);
      // Aynı istek tekrar gönderilirse ikinci kayıt oluşmaz
      const again = await recordPayment(ctx, { jobId: DEMO_STORY.jobId, requestId: 'r1', kind: 'kapora', method: 'havale', amount: 691_200, day: r.today, seen: { total: f.finance.total, netCollected: f.finance.netCollected }, confirmOverpayment: false });
      expect(again.duplicate).toBe(true);
      await planEvent(ctx, { jobId: DEMO_STORY.jobId, kind: 'montaj', day: addDays(r.today, 7), time: '10:00' });
      const events = await ctx.db.all<{ kind: string; status: string }>('SELECT kind, status FROM job_events WHERE job_id = ? ORDER BY kind', [DEMO_STORY.jobId]);
      expect(events).toEqual([
        { kind: 'kesif', status: 'done' },
        { kind: 'montaj', status: 'planned' },
      ]);
    } finally {
      close();
    }
  });

  it('örnek fotoğraftaki ölçüler orijinal fotoğraf piksel uzayında ve fotoğrafın içinde', async () => {
    const { ctx, close } = await fresh('2027-03-10T07:30:00Z');
    try {
      await seedDemoData(ctx);
      const rows = await ctx.db.all<{ x1: number; y1: number; x2: number; y2: number; image_width: number; image_height: number; value_mm: number }>('SELECT * FROM measurements WHERE photo_id = ?', [DEMO_STORY.photoId]);
      expect(rows.length).toBeGreaterThanOrEqual(2);
      for (const m of rows) {
        expect([m.image_width, m.image_height]).toEqual([1280, 853]);
        for (const [x, y] of [[m.x1, m.y1], [m.x2, m.y2]]) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1280);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(853);
        }
      }
      expect(rows.map((m) => m.value_mm).sort()).toEqual([4200, 600].sort());
    } finally {
      close();
    }
  });

  it('bugünün saatleri ziyaret saatine göre kayar ve gün içinde kalır', () => {
    const at = (h: number) => todaySlots(new Date(2027, 2, 10, h, 15));
    expect(at(10)).toEqual({ doneSurvey: '08:30', install: '11:00', survey: '15:30' });
    expect(at(2)).toEqual({ doneSurvey: '06:30', install: '09:00', survey: '13:30' });
    expect(at(23)).toEqual({ doneSurvey: '16:30', install: '19:00', survey: '23:30' });
  });
});
