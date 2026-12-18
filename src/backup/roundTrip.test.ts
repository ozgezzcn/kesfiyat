/**
 * KRİTİK ROUND-TRIP (gerçek SQLite dosyası + gerçek disk, Node; expo native köprüsü DEĞİL):
 * izole veri → yedek → ayrı temiz çalışma alanına geri yükleme → her şey birebir.
 */
import { rmSync } from 'node:fs';

import { DatabaseClosedError } from '../database/database';
import { createJob } from '../database/repositories/core';
import { getJobFinance } from '../database/repositories/finance';
import { getQuoteDetail } from '../database/repositories/quoteDetail';
import { quoteItems } from '../database/repositories/quotes';
import { createBackup } from './createBackup';
import { checkIntegrity } from './dbCheck';
import { applyRestore, inspectBackup, type BackupSource } from './restore';
import { dumpAll, fileSha, LOGO, openLiveApp, seedFull, type LiveApp } from './testing/fixtures';
import { nodePlatform, tempRoot } from './testing/nodePlatform';

const roots: string[] = [];
const apps: LiveApp[] = [];
afterEach(() => {
  apps.splice(0).forEach((a) => a.dispose());
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});
const root = (t: string) => {
  const r = tempRoot(t);
  roots.push(r);
  return r;
};

export function sourceOf(platform: ReturnType<typeof nodePlatform>, rel: string): BackupSource {
  return { name: rel.split('/').pop() ?? rel, size: platform.fs.size(rel) ?? 0, open: () => platform.fs.openRead(rel) };
}

test('tam veri: yedek → ayrı temiz alana geri yükleme → sayılar, ID/ilişkiler, tutarlar, teklif anlık görüntüsü, ölçüler, foto SHA-256, firma+logo, plan, numara üretimi', async () => {
  // 1–7: izole veritabanı ve veri
  const a = await openLiveApp(root('src'));
  apps.push(a);
  const seeded = await seedFull(a);
  const srcPlatform = nodePlatform(a.root);
  const before = await dumpAll(a.ctx.db);
  const finBefore = (await getJobFinance(a.ctx, 'j1')).finance;

  // 8: yedek
  const stages: string[] = [];
  const b = await createBackup({ platform: srcPlatform, live: a.ctx.db, now: () => new Date(2026, 11, 16, 14, 5), onProgress: (p) => stages.push(p.stage) });
  expect(b.fileName).toBe('Kesfiyat-2026-12-16-1405.kesfiyat');
  expect(b.warnings).toEqual([]);
  expect(b.manifest.files).toHaveLength(9); // 3 foto × (orijinal + önizleme + küçük)
  expect(b.manifest.counts).toMatchObject({ customers: 2, jobs: 2, photos: 3, measurements: 3, quotes: 1, quote_items: 1, payments: 3, job_events: 2, company: 1 });
  expect(b.manifest.companyName).toBe('Örnek Cam Balkon');
  expect([...new Set(stages)]).toEqual(['hazirlik', 'anlik-goruntu', 'veritabani-dogrulama', 'dosyalar', 'arsiv-dogrulama', 'tamamlandi']);
  // yedek alınırken canlı veri değişmedi
  expect(await dumpAll(a.ctx.db)).toEqual(before);

  // 9: ayrı ve temiz çalışma alanı (boş uygulama) — yedek dosyası oraya “aktarılır”
  const dst = await openLiveApp(root('dst'));
  const dstPlatform = nodePlatform(dst.root);
  const preview = await inspectBackup({ platform: dstPlatform, source: sourceOf(srcPlatform, b.path) });
  expect(preview.facts.counts.customers).toBe(2);
  expect(preview.warnings).toEqual([]);
  const res = await applyRestore({ platform: dstPlatform, live: dst.live, preview, now: () => new Date(2026, 11, 16, 15, 0) });
  expect(res.safety.manifest.kind).toBe('safety');
  // eski bağlantı artık kullanılamaz (eski veritabanından okuma yok)
  await expect(dst.ctx.db.all('SELECT 1')).rejects.toBeInstanceOf(DatabaseClosedError);

  // 10: karşılaştırma (yeni bağlantıyla)
  const reopened = await openLiveApp(dst.root);
  apps.push(reopened);
  const r = reopened.ctx;
  expect(await dumpAll(r.db)).toEqual(before);
  const company = await r.db.get<{ name: string; logo_data: string }>('SELECT name, logo_data FROM company');
  expect(company).toEqual({ name: 'Örnek Cam Balkon', logo_data: LOGO });
  const [item] = await quoteItems(r.db, seeded.quoteId);
  expect([item.qty_micro, item.unit]).toEqual([699_678, 'm²']);
  const qd = await getQuoteDetail(r, seeded.quoteId);
  expect(qd?.quote.status).toBe('onaylandi');
  expect(qd?.items[0].lineTotal).toBe(699_678);
  const fin = (await getJobFinance(r, 'j1')).finance;
  expect(fin).toEqual(finBefore);
  expect([fin.refunded, fin.voidedCount, fin.netCollected]).toEqual([125_050, 1, 500_000 - 125_050]);
  const m = await r.db.get<{ x1: number; y1: number; x2: number; y2: number; value_mm: number }>("SELECT x1, y1, x2, y2, value_mm FROM measurements WHERE id = 'w'");
  expect(m).toEqual({ x1: 101.25, y1: 202.5, x2: 3011.75, y2: 204.125, value_mm: 1234 });
  const plan = await r.db.get<{ day: string; time: string }>("SELECT day, time FROM job_events WHERE kind = 'montaj'");
  expect(plan).toEqual({ day: '2026-12-20', time: '10:30' });
  expect(await r.db.get<{ archived_at: string | null }>("SELECT archived_at FROM customers WHERE id = 'c2'")).not.toEqual({ archived_at: null });
  for (const [rel, sha] of Object.entries(seeded.photoShas)) expect(fileSha(dst.root, rel)).toBe(sha);
  await checkIntegrity(r.db);
  // yeni kayıt numarası üretimi kaynağın devamı
  const nextSrc = await createJob(a.ctx, { customerId: 'c1', title: 'Yeni' });
  const nextDst = await createJob(r, { customerId: 'c1', title: 'Yeni' });
  expect(nextDst.no).toBe(nextSrc.no);
});

test('boş veri: yedek ve geri yükleme çalışır, fotoğraf yok', async () => {
  const a = await openLiveApp(root('empty'));
  apps.push(a);
  const p = nodePlatform(a.root);
  const b = await createBackup({ platform: p, live: a.ctx.db });
  expect(b.manifest.files).toEqual([]);
  expect(b.manifest.counts.customers).toBe(0);
  const dst = await openLiveApp(root('empty-dst'));
  const dp = nodePlatform(dst.root);
  const preview = await inspectBackup({ platform: dp, source: sourceOf(p, b.path) });
  await applyRestore({ platform: dp, live: dst.live, preview });
  const re = await openLiveApp(dst.root);
  apps.push(re);
  expect(await dumpAll(re.ctx.db)).toEqual(await dumpAll(a.ctx.db));
});
