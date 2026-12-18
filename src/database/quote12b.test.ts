/**
 * Ölçüden teklif kalemi — gerçek SQLite (node:sqlite) ile depo + finans motoru bütünleşik testleri.
 */
import { calcLine, itemSource, type LineDraft } from '../domain/quotes/fromMeasurement';
import { isItemStale, type QuoteItemSource } from '../domain/quotes/quote';
import { fixedClock } from '../utils/clock';
import { migrate } from './migrations';
import { DomainRuleError, type RepoContext } from './repositories/context';
import { addPhoto, createCustomer, createJob } from './repositories/core';
import { getJobFinance } from './repositories/finance';
import { addMeasurementItem, getMeasureQuoteContext, listJobMeasures, type MeasureOption } from './repositories/measureQuote';
import { applyMeasurementChanges, setPhotoArchived } from './repositories/photos';
import { approveQuote, quoteItems, reviseQuote, sendQuote } from './repositories/quotes';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainRuleError ? e.code : e instanceof Error ? e.message : String(e)));
const mm = (id: string, valueMm: number, unit: 'mm' | 'cm' | 'm' = 'cm', label = id) => ({ id, x1: 10, y1: 10, x2: 500, y2: 10, valueMm, unit, label });

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
  await createCustomer(ctx, { id: 'c', name: 'Test' });
  await createJob(ctx, { id: 'j1', customerId: 'c', title: 'Mutfak' });
  await createJob(ctx, { id: 'j2', customerId: 'c', title: 'Banyo' });
  await addPhoto(ctx, { id: 'p1', jobId: 'j1', relativePath: 'photos/j1/p1/original.jpg', title: 'Tezgâh', width: 4000, height: 3000 });
  await addPhoto(ctx, { id: 'p2', jobId: 'j1', relativePath: 'photos/j1/p2/original.jpg', title: 'Duvar', width: 4000, height: 3000 });
  await addPhoto(ctx, { id: 'p9', jobId: 'j2', relativePath: 'photos/j2/p9/original.jpg', title: 'Başka', width: 4000, height: 3000 });
  await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4200, 'cm', 'Tezgâh boyu'), mm('b', 900, 'mm', 'Tezgâh derinliği')], removals: [] });
  await applyMeasurementChanges(ctx, 'p2', { upserts: [mm('c', 2600, 'cm', 'Duvar yüksekliği')], removals: [] });
  await applyMeasurementChanges(ctx, 'p9', { upserts: [mm('x', 1000)], removals: [] });
});
afterEach(() => close());

async function draftFor(id: string, d: Omit<LineDraft, 'primary' | 'second'> & { second?: string }) {
  const all = await listJobMeasures(ctx, 'j1');
  const find = (k: string) => all.find((m) => m.id === k) as MeasureOption;
  const line: LineDraft = { ...d, primary: find(id), second: d.second ? find(d.second) : null };
  const r = calcLine(line);
  if (!r.ok) throw new Error(r.message);
  return { qtyMicro: r.value.qtyMicro, source: itemSource(line, r.value) };
}

describe('teklife ekle', () => {
  test('metre: taslak yoksa oluşturulur; 14.700,00 ₺ + %20 KDV = 17.640,00 ₺ (onaydan sonra)', async () => {
    const d = await draftFor('a', { mode: 'length', unitPrice: 350000 });
    const r = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Mutfak tezgâhı', unitPrice: 350000, ...d });
    expect(r).toMatchObject({ status: 'added', createdQuote: true });
    if (r.status !== 'added') return;
    const items = await quoteItems(ctx.db, r.quoteId);
    expect(items).toEqual([expect.objectContaining({ position: 0, description: 'Mutfak tezgâhı', qty_milli: 4200, unit: 'm', unit_price: 350000 })]);
    expect(JSON.parse(items[0].source_json ?? '')).toEqual({ v: 2, photoId: 'p1', photoIds: ['p1'], measurementIds: ['a'], mode: 'length', snapshotMm: [4200], count: 1, calcQtyMilli: 4200, calcQtyMicro: 4_200_000, qtyMicro: 4_200_000 });
    await sendQuote(ctx, r.quoteId);
    await approveQuote(ctx, r.quoteId);
    const f = await getJobFinance(ctx, 'j1');
    expect([f.finance.approved, f.finance.total]).toEqual([true, 1764000]);
  });

  test('m²: farklı fotoğraf ve birimdeki ölçü; 3,78 m² × 3.500 = 13.230,00 ₺; aynı taslağa ikinci kalem', async () => {
    const d1 = await draftFor('a', { mode: 'length', unitPrice: 350000 });
    const r1 = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh', unitPrice: 350000, ...d1 });
    const d2 = await draftFor('a', { mode: 'area', second: 'b', unitPrice: 350000 });
    const r2 = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh yüzeyi', unitPrice: 350000, ...d2 });
    expect(r2).toMatchObject({ status: 'added', createdQuote: false });
    if (r1.status !== 'added' || r2.status !== 'added') return;
    expect(r2.quoteId).toBe(r1.quoteId);
    const items = await quoteItems(ctx.db, r2.quoteId);
    expect(items.map((i) => [i.position, i.qty_milli, i.unit])).toEqual([
      [0, 4200, 'm'],
      [1, 3780, 'm²'],
    ]);
  });

  test('başka işin veya arşivlenmiş ölçüsü kullanılamaz; m² için aynı ölçü iki kez seçilemez', async () => {
    const d = await draftFor('a', { mode: 'length', unitPrice: 100 });
    expect(await code(addMeasurementItem(ctx, { jobId: 'j2', description: 'x', unitPrice: 100, ...d }))).toBe('INVALID');
    const area: QuoteItemSource = { v: 2, photoId: 'p1', measurementIds: ['a', 'x'], mode: 'area', snapshotMm: [4200, 1000], count: 1, calcQtyMilli: 4200, calcQtyMicro: 4_200_000, qtyMicro: 4_200_000 };
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: 100, qtyMicro: 4_200_000, source: area }))).toBe('INVALID');
    const twice: QuoteItemSource = { v: 2, photoId: 'p1', measurementIds: ['a', 'a'], mode: 'area', snapshotMm: [4200, 4200], count: 1, calcQtyMilli: 17640, calcQtyMicro: 17_640_000, qtyMicro: 17_640_000 };
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: 100, qtyMicro: 17_640_000, source: twice }))).toBe('INVALID');
    await applyMeasurementChanges(ctx, 'p1', { upserts: [], removals: ['a'] });
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: 100, ...d }))).toBe('SOURCE_CHANGED');
  });

  test('eski değerle kalem oluşmaz: ölçü değiştiyse SOURCE_CHANGED', async () => {
    const d = await draftFor('a', { mode: 'length', unitPrice: 100 });
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4250, 'cm', 'Tezgâh boyu')], removals: [] });
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: 100, ...d }))).toBe('SOURCE_CHANGED');
    expect(await ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM quote_items')).toEqual({ n: 0 });
  });

  test('arayüz yanlış miktar gönderemez (kaynaktan yeniden hesaplanır)', async () => {
    const d = await draftFor('a', { mode: 'length', unitPrice: 100 });
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: 100, source: d.source, qtyMicro: 4_300_000 }))).toBe('INVALID');
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: 100, qtyMicro: 4_300_000, source: { ...d.source, calcQtyMilli: 4300, calcQtyMicro: 4_300_000, qtyMicro: 4_300_000 } }))).toBe('INVALID');
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: '   ', unitPrice: 100, ...d }))).toBe('INVALID');
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'x', unitPrice: -1, ...d }))).toBe('INVALID');
  });

  test('elle miktar: kalemde 4,50 m; ölçü sonra değişince kalem sessizce değişmez, yalnızca eskimiş görünür', async () => {
    const d = await draftFor('a', { mode: 'length', manualQtyMicro: 4_500_000, unitPrice: 350000 });
    const r = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh + fire', unitPrice: 350000, ...d });
    if (r.status !== 'added') throw new Error('eklenmedi');
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4300, 'cm', 'Tezgâh boyu')], removals: [] });
    const [it] = await quoteItems(ctx.db, r.quoteId);
    expect(it.qty_milli).toBe(4500);
    const src = JSON.parse(it.source_json ?? '') as QuoteItemSource;
    expect(src).toMatchObject({ manualQtyMilli: 4500, calcQtyMilli: 4200, snapshotMm: [4200] });
    expect(isItemStale(src, new Map([['a', 4300]]))).toBe(true);
  });

  test('adet: 3 × 2.500,00 = 7.500,00 ₺; ölçü değişince eskimiş sayılmaz', async () => {
    const d = await draftFor('c', { mode: 'count', count: 3, unitPrice: 250000 });
    const r = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Dolap kapağı', unitPrice: 250000, ...d });
    if (r.status !== 'added') throw new Error('eklenmedi');
    const [it] = await quoteItems(ctx.db, r.quoteId);
    expect([it.qty_milli, it.unit]).toEqual([3000, 'adet']);
    expect(isItemStale(JSON.parse(it.source_json ?? '') as QuoteItemSource, new Map([['c', 9999]]))).toBe(false);
  });

  test('mükerrer: aynı ölçü + yöntem uyarı döner, bilerek eklenebilir', async () => {
    const d = await draftFor('a', { mode: 'length', unitPrice: 100 });
    await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh', unitPrice: 100, ...d });
    expect(await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh 2', unitPrice: 100, ...d })).toEqual({ status: 'duplicate', description: 'Tezgâh' });
    expect(await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh 2', unitPrice: 100, allowDuplicate: true, ...d })).toMatchObject({ status: 'added' });
    // farklı yöntem mükerrer sayılmaz
    const c = await draftFor('a', { mode: 'count', count: 1, unitPrice: 100 });
    expect(await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh adet', unitPrice: 100, ...c })).toMatchObject({ status: 'added' });
  });

  test('onaylı teklif kilitli: ekleme reddedilir, toplam değişmez; revizyondan sonra yeni taslağa eklenir', async () => {
    const d = await draftFor('a', { mode: 'length', unitPrice: 350000 });
    const r = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Tezgâh', unitPrice: 350000, ...d });
    if (r.status !== 'added') throw new Error('eklenmedi');
    await sendQuote(ctx, r.quoteId);
    await approveQuote(ctx, r.quoteId);
    const d2 = await draftFor('c', { mode: 'length', unitPrice: 100000 });
    expect(await code(addMeasurementItem(ctx, { jobId: 'j1', description: 'Duvar', unitPrice: 100000, ...d2 }))).toBe('QUOTE_LOCKED');
    expect((await getJobFinance(ctx, 'j1')).finance.total).toBe(1764000);
    expect((await getMeasureQuoteContext(ctx, 'c'))?.target).toMatchObject({ kind: 'locked', status: 'onaylandi' });
    const rev = await reviseQuote(ctx, r.quoteId);
    const r2 = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Duvar', unitPrice: 100000, ...d2 });
    expect(r2).toMatchObject({ status: 'added', quoteId: rev.id, createdQuote: false });
    expect((await getJobFinance(ctx, 'j1')).finance.total).toBe(1764000); // onaylı sürüm geçerli kalır
  });

  test('sayfa bağlamı: aynı fotoğraf önce, arşivli fotoğraf ve başka iş hariç', async () => {
    let c = await getMeasureQuoteContext(ctx, 'a');
    expect(c?.others.map((m) => [m.id, m.photoTitle])).toEqual([
      ['b', 'Tezgâh'],
      ['c', 'Duvar'],
    ]);
    expect(c?.target).toEqual({ kind: 'new' });
    await setPhotoArchived(ctx, 'p2', true);
    c = await getMeasureQuoteContext(ctx, 'a');
    expect(c?.others.map((m) => m.id)).toEqual(['b']);
    expect(await getMeasureQuoteContext(ctx, 'c')).toBeNull();
  });
});
