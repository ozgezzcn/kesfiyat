/**
 * Alan hassasiyeti, taslak kalem düzenleme/silme, kaynak değişikliği (Güncelle / Mevcut değeri koru),
 * kilitli teklif, revizyon ve çift alacak, rollback, mükerrer, bozuk source_json ve v3→v4 göçü.
 * Gerçek SQLite (node:sqlite); tüm hesap yerel domain/repository katmanında, harici servis yok.
 */
import { calcLine, itemSource, type LineDraft } from '../domain/quotes/fromMeasurement';
import { parseItemSource, sourceState } from '../domain/quotes/quote';
import { fixedClock } from '../utils/clock';
import { LATEST_SCHEMA_VERSION, migrate, MIGRATIONS } from './migrations';
import { DomainRuleError, type RepoContext } from './repositories/context';
import { addPhoto, createCustomer, createJob } from './repositories/core';
import { getJobFinance, loadQuoteSummaries } from './repositories/finance';
import { addMeasurementItem, listJobMeasures, type MeasureOption } from './repositories/measureQuote';
import { addPayment } from './repositories/payments';
import { applyMeasurementChanges, setPhotoArchived } from './repositories/photos';
import { getQuoteDetail, keepItemValue, refreshItemFromSource, removeDraftItem, updateDraftItem } from './repositories/quoteDetail';
import { approveQuote, createDraftQuote, quoteItems, reviseQuote, sendQuote } from './repositories/quotes';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainRuleError ? e.code : e instanceof Error ? e.message : String(e)));
const mm = (id: string, valueMm: number, unit: 'mm' | 'cm' | 'm' = 'cm', label = id, x2 = 500) => ({ id, x1: 10, y1: 10, x2, y2: 10, valueMm, unit, label });

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
  await createCustomer(ctx, { id: 'c', name: 'Test' });
  await createJob(ctx, { id: 'j1', customerId: 'c', title: 'Mutfak' });
  await addPhoto(ctx, { id: 'p1', jobId: 'j1', relativePath: 'photos/j1/p1/original.jpg', title: 'Tezgâh', width: 4000, height: 3000 });
  await addPhoto(ctx, { id: 'p2', jobId: 'j1', relativePath: 'photos/j1/p2/original.jpg', title: 'Cam', width: 4000, height: 3000 });
  await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4200, 'cm', 'Tezgâh boyu')], removals: [] });
  await applyMeasurementChanges(ctx, 'p2', { upserts: [mm('w', 1234, 'mm', 'Cam eni'), mm('h', 567, 'mm', 'Cam boyu')], removals: [] });
});
afterEach(() => close());

async function add(id: string, d: Omit<LineDraft, 'primary' | 'second'> & { second?: string }, description = 'Kalem', allowDuplicate = false) {
  const all = await listJobMeasures(ctx, 'j1');
  const find = (k: string) => all.find((m) => m.id === k) as MeasureOption;
  const line: LineDraft = { ...d, primary: find(id), second: d.second ? find(d.second) : null };
  const r = calcLine(line);
  if (!r.ok) throw new Error(r.message);
  return addMeasurementItem(ctx, { jobId: 'j1', description, unitPrice: d.unitPrice, qtyMicro: r.value.qtyMicro, source: itemSource(line, r.value), allowDuplicate });
}
async function added(p: ReturnType<typeof add>) {
  const r = await p;
  if (r.status !== 'added') throw new Error('eklenmedi');
  return r;
}

describe('alan hassasiyeti (erken yuvarlama yok)', () => {
  test('1234 × 567 mm × 10.000,00 ₺/m² = 6.996,78 ₺; kesin miktar saklanır, liste ve detay aynı toplamı verir', async () => {
    const r = await added(add('w', { mode: 'area', second: 'h', unitPrice: 1_000_000 }));
    const [it] = await quoteItems(ctx.db, r.quoteId);
    expect([it.qty_micro, it.qty_milli, it.unit]).toEqual([699_678, 700, 'm²']);
    const d = await getQuoteDetail(ctx, r.quoteId);
    expect(d?.items[0].lineTotal).toBe(699_678);
    expect(d?.totals.subtotal).toBe(699_678);
    const [sum] = await loadQuoteSummaries(ctx.db, { jobId: 'j1' });
    expect(sum.total).toBe(d?.totals.grandTotal);
  });

  test('gönderilen teklifin anlık görünümü kesin miktarı taşır; onay sonrası alacak 6.996,78 + KDV', async () => {
    const r = await added(add('w', { mode: 'area', second: 'h', unitPrice: 1_000_000 }));
    await sendQuote(ctx, r.quoteId);
    await approveQuote(ctx, r.quoteId);
    const d = await getQuoteDetail(ctx, r.quoteId);
    expect(d?.totals.subtotal).toBe(699_678);
    expect((await getJobFinance(ctx, 'j1')).finance.total).toBe(d?.totals.grandTotal);
  });

  test('eski kalem (qty_micro NULL) toplamı sessizce değişmez', async () => {
    const q = await createDraftQuote(ctx, { jobId: 'j1', items: [{ description: 'Eski', qtyMilli: 700, unit: 'm²', unitPrice: 1_000_000 }] });
    const [it] = await quoteItems(ctx.db, q.id);
    expect(it.qty_micro).toBeNull();
    expect((await getQuoteDetail(ctx, q.id))?.totals.subtotal).toBe(700_000);
  });
});

describe('v3 → v4 göçü', () => {
  test('mevcut taslak ve kilitli teklif korunur; qty_micro NULL; toplamlar aynı; bütünlük temiz', async () => {
    const t = createTestDatabase();
    try {
      const c = { db: t.db, clock };
      await migrate(t.db, MIGRATIONS.slice(0, 3));
      await createCustomer(c, { id: 'c', name: 'A' });
      await createJob(c, { id: 'j', customerId: 'c', title: 'T' });
      await t.db.run('PRAGMA foreign_keys = ON');
      const now = clock.nowIso();
      await t.db.run(
        "INSERT INTO quotes (id, job_id, no, revision, status, quote_day, vat_bp, deposit_bp, terms, created_at, updated_at) VALUES ('q', 'j', 'TKF-1', 1, 'taslak', '2026-12-16', 2000, 0, '', ?, ?)",
        [now, now],
      );
      await t.db.run("INSERT INTO quote_items (id, quote_id, position, description, qty_milli, unit, unit_price, source_json) VALUES ('i', 'q', 0, 'Cam', 700, 'm²', 1000000, '{\"photoId\": 7}')");
      expect(await migrate(t.db, MIGRATIONS)).toEqual({ from: 3, to: LATEST_SCHEMA_VERSION });
      expect(await t.db.get('SELECT qty_milli, qty_micro, source_json FROM quote_items')).toEqual({ qty_milli: 700, qty_micro: null, source_json: '{"photoId": 7}' });
      const d = await getQuoteDetail(c, 'q');
      expect([d?.totals.subtotal, d?.items[0].source, d?.items[0].state]).toEqual([700_000, null, { kind: 'none' }]);
      expect((await t.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
    } finally {
      t.close();
    }
  });
});

describe('taslak kalem düzenleme ve silme', () => {
  test('fiyat ve miktar düzenlenir, toplam anında değişir; hesaplanandan farklı miktar "elle" olarak saklanır', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    const [it] = await quoteItems(ctx.db, r.quoteId);
    await updateDraftItem(ctx, it.id, { description: 'Tezgâh + fire', unitPrice: 350_000, qtyMicro: 4_500_000 });
    let d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.items[0].description, d?.items[0].lineTotal, d?.totals.subtotal]).toEqual(['Tezgâh + fire', 1_575_000, 1_575_000]);
    expect(d?.items[0].source).toMatchObject({ manualQtyMicro: 4_500_000, calcQtyMicro: 4_200_000, snapshotMm: [4200] });
    // hesaplanana eşit miktar → elle işareti kalkar
    await updateDraftItem(ctx, it.id, { description: 'Tezgâh', unitPrice: 300_000, qtyMicro: 4_200_000 });
    d = await getQuoteDetail(ctx, r.quoteId);
    expect(d?.items[0].source).not.toHaveProperty('manualQtyMicro');
    expect(d?.totals.subtotal).toBe(1_260_000);
  });

  test('kaldırma: kalem silinir, kaynak ölçü kalır; geçersiz girişler reddedilir', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    const [it] = await quoteItems(ctx.db, r.quoteId);
    expect(await code(updateDraftItem(ctx, it.id, { description: ' ', unitPrice: 1, qtyMicro: 1 }))).toBe('INVALID');
    expect(await code(updateDraftItem(ctx, it.id, { description: 'x', unitPrice: -1, qtyMicro: 1 }))).toBe('INVALID');
    expect(await code(updateDraftItem(ctx, it.id, { description: 'x', unitPrice: 1, qtyMicro: 0 }))).toBe('INVALID');
    await removeDraftItem(ctx, it.id);
    expect(await quoteItems(ctx.db, r.quoteId)).toEqual([]);
    expect((await getQuoteDetail(ctx, r.quoteId))?.totals.subtotal).toBe(0);
    expect(await ctx.db.get("SELECT value_mm FROM measurements WHERE id = 'a'")).toEqual({ value_mm: 4200 });
    expect(await code(removeDraftItem(ctx, it.id))).toBe('NOT_FOUND');
  });

  test('gönderilmiş / onaylanmış teklif kalemi düzenlenemez, silinemez, güncellenemez', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    const [it] = await quoteItems(ctx.db, r.quoteId);
    await sendQuote(ctx, r.quoteId);
    expect(await code(updateDraftItem(ctx, it.id, { description: 'x', unitPrice: 1, qtyMicro: 1_000_000 }))).toBe('QUOTE_LOCKED');
    await approveQuote(ctx, r.quoteId);
    expect(await code(removeDraftItem(ctx, it.id))).toBe('QUOTE_LOCKED');
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4500, 'cm', 'Tezgâh boyu')], removals: [] });
    expect(await code(refreshItemFromSource(ctx, it.id))).toBe('QUOTE_LOCKED');
    expect(await code(keepItemValue(ctx, it.id))).toBe('QUOTE_LOCKED');
    const d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.editable, d?.items[0].qty_milli, d?.totals.subtotal]).toEqual([false, 4200, 1_470_000]);
  });
});

describe('kaynak ölçü değişikliği', () => {
  test('420 → 450 cm: teklif kendiliğinden değişmez; önizleme 14.700,00 → 15.750,00; Güncelle uygular', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4500, 'cm', 'Tezgâh boyu')], removals: [] });
    let d = await getQuoteDetail(ctx, r.quoteId);
    const it = d?.items[0];
    expect(it?.state).toEqual({ kind: 'changed', currentMm: [4500] });
    expect([it?.lineTotal, it?.refresh?.total, d?.totals.subtotal]).toEqual([1_470_000, 1_575_000, 1_470_000]);
    await refreshItemFromSource(ctx, it?.id ?? '');
    d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.items[0].qty_micro, d?.items[0].lineTotal, d?.items[0].state.kind]).toEqual([4_500_000, 1_575_000, 'ok']);
    expect(d?.items[0].source).toMatchObject({ snapshotMm: [4500], calcQtyMicro: 4_500_000 });
  });

  test('Mevcut değeri koru: aynı değişiklik için tekrar uyarı yok; sonraki gerçek değişiklik algılanır', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    const [row] = await quoteItems(ctx.db, r.quoteId);
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4500, 'cm', 'Tezgâh boyu')], removals: [] });
    await keepItemValue(ctx, row.id);
    let d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.items[0].state.kind, d?.items[0].lineTotal, d?.items[0].source?.snapshotMm]).toEqual(['ok', 1_470_000, [4200]]);
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4600, 'cm', 'Tezgâh boyu')], removals: [] });
    d = await getQuoteDetail(ctx, r.quoteId);
    expect(d?.items[0].state).toEqual({ kind: 'changed', currentMm: [4600] });
    // ölçü eski değere dönerse uyarı kalkar
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4200, 'cm', 'Tezgâh boyu')], removals: [] });
    expect((await getQuoteDetail(ctx, r.quoteId))?.items[0].state.kind).toBe('ok');
  });

  test('elle miktar sessizce ezilmez: değişiklik yalnızca uyarı; Güncelle bilinçli olarak ölçüden yeniden hesaplar', async () => {
    const r = await added(add('a', { mode: 'length', manualQtyMicro: 4_800_000, unitPrice: 100_000 }));
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4500, 'cm', 'Tezgâh boyu')], removals: [] });
    let d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.items[0].qty_micro, d?.items[0].state.kind]).toEqual([4_800_000, 'changed']);
    await refreshItemFromSource(ctx, d?.items[0].id ?? '');
    d = await getQuoteDetail(ctx, r.quoteId);
    expect(d?.items[0].qty_micro).toBe(4_500_000);
    expect(d?.items[0].source).not.toHaveProperty('manualQtyMicro');
  });

  test('koordinat, ad ve eşdeğer birim değişimi finansal değişiklik değildir', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('a', 4200, 'm', 'Yeni ad', 900)], removals: [] });
    expect((await getQuoteDetail(ctx, r.quoteId))?.items[0].state.kind).toBe('ok');
  });

  test('m²: iki ölçü de izlenir; biri değişince uyarı ve doğru yeni toplam', async () => {
    const r = await added(add('w', { mode: 'area', second: 'h', unitPrice: 1_000_000 }));
    await applyMeasurementChanges(ctx, 'p2', { upserts: [mm('h', 600, 'mm', 'Cam boyu')], removals: [] });
    const it = (await getQuoteDetail(ctx, r.quoteId))?.items[0];
    expect(it?.state).toEqual({ kind: 'changed', currentMm: [1234, 600] });
    expect(it?.refresh).toEqual({ calcQtyMicro: 740_400, total: 740_400 });
    expect(it?.source).toMatchObject({ photoIds: ['p2', 'p2'], measurementIds: ['w', 'h'], snapshotMm: [1234, 567] });
  });

  test('arşivlenen ölçü veya fotoğraf kalemi kaybettirmez; güncelleme önerilmez', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 }));
    await applyMeasurementChanges(ctx, 'p1', { upserts: [], removals: ['a'] });
    let d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.items.length, d?.items[0].state.kind, d?.items[0].lineTotal]).toEqual([1, 'missing', 1_470_000]);
    expect(await code(refreshItemFromSource(ctx, d?.items[0].id ?? ''))).toBe('SOURCE_CHANGED');
    const r2 = await added(add('w', { mode: 'length', unitPrice: 100 }));
    await setPhotoArchived(ctx, 'p2', true);
    d = await getQuoteDetail(ctx, r2.quoteId);
    expect(d?.items.map((i) => i.state.kind)).toEqual(['missing', 'missing']);
  });
});

describe('mükerrer, eşzamanlılık ve rollback', () => {
  test('m² kaynak sırası ters çevrilse de mükerrer yakalanır', async () => {
    await added(add('w', { mode: 'area', second: 'h', unitPrice: 100 }, 'Cam'));
    expect(await add('h', { mode: 'area', second: 'w', unitPrice: 100 }, 'Cam 2')).toEqual({ status: 'duplicate', description: 'Cam' });
  });

  test('çift dokunuş (eşzamanlı iki çağrı) tek kalem ve tek taslak oluşturur', async () => {
    const [x, y] = await Promise.all([add('a', { mode: 'length', unitPrice: 100 }), add('a', { mode: 'length', unitPrice: 100 })]);
    expect([x.status, y.status].sort()).toEqual(['added', 'duplicate']);
    expect(await ctx.db.get('SELECT count(*) AS q, (SELECT count(*) FROM quote_items) AS i FROM quotes')).toEqual({ q: 1, i: 1 });
  });

  test('kalem yazımı başarısız olursa yeni teklif numarası/taslak da geri alınır', async () => {
    await ctx.db.run("CREATE TRIGGER t_fail BEFORE INSERT ON quote_items BEGIN SELECT RAISE(ABORT, 'boom'); END");
    expect(await code(add('a', { mode: 'length', unitPrice: 100 }))).not.toBe('ok');
    expect(await ctx.db.get('SELECT count(*) AS q, (SELECT count(*) FROM quote_items) AS i FROM quotes')).toEqual({ q: 0, i: 0 });
    await ctx.db.run('DROP TRIGGER t_fail');
    const r = await added(add('a', { mode: 'length', unitPrice: 100 }));
    expect(r.quoteNo).toMatch(/001$/); // numara boşa harcanmadı
  });
});

describe('revizyon ve finansal bütünlük', () => {
  test('revizyon taslağı ikinci alacak doğurmaz; onaylanınca iş bir kez alacaklandırılır; ödeme korunur; fazla ödeme ayrı', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 350_000 })); // 14.700 + KDV = 17.640
    await sendQuote(ctx, r.quoteId);
    await approveQuote(ctx, r.quoteId);
    await addPayment(ctx, { jobId: 'j1', requestId: 'req1', kind: 'ara', method: 'nakit', amount: 1_000_000 });
    const rev = await reviseQuote(ctx, r.quoteId);
    let f = (await getJobFinance(ctx, 'j1')).finance;
    expect([f.total, f.netCollected, f.remaining]).toEqual([1_764_000, 1_000_000, 764_000]);
    // revizyonda fiyat düşürülür → yeni toplam tahsilattan az
    const [it] = await quoteItems(ctx.db, rev.id);
    await updateDraftItem(ctx, it.id, { description: 'Tezgâh', unitPrice: 100_000, qtyMicro: 4_200_000 }); // 4.200 + KDV = 5.040
    f = (await getJobFinance(ctx, 'j1')).finance;
    expect(f.total).toBe(1_764_000); // onaylı eski sürüm geçerli
    await sendQuote(ctx, rev.id);
    await approveQuote(ctx, rev.id);
    f = (await getJobFinance(ctx, 'j1')).finance;
    expect([f.total, f.netCollected, f.remaining, f.overpayment]).toEqual([504_000, 1_000_000, 0, 496_000]);
    const old = await getQuoteDetail(ctx, r.quoteId);
    expect([old?.quote.status, old?.totals.grandTotal]).toEqual(['revize_edildi', 1_764_000]);
    expect(await ctx.db.get('SELECT count(*) AS n FROM payments')).toEqual({ n: 1 });
  });
});

describe('bozuk / eski source_json', () => {
  test('parseItemSource: bozuk, eksik, yanlış tip ve bilinmeyen sürüm → null; v1 kabul edilir', () => {
    const v1 = { photoId: 'p', measurementIds: ['a'], mode: 'length', snapshotMm: [4200], count: 1, calcQtyMilli: 4200 };
    expect(parseItemSource(JSON.stringify(v1))).toEqual(v1);
    for (const bad of ['{', 'null', '[]', '42', JSON.stringify({ ...v1, v: 3 }), JSON.stringify({ ...v1, snapshotMm: [1, 2] }), JSON.stringify({ ...v1, mode: 'x' }), JSON.stringify({ ...v1, snapshotMm: ['4200'] })]) {
      expect(parseItemSource(bad)).toBeNull();
    }
    expect(parseItemSource(null)).toBeNull();
    // yanlış uzunluktaki isteğe bağlı alanlar yok sayılır
    expect(parseItemSource(JSON.stringify({ ...v1, ackMm: [1, 2] }))).toEqual(v1);
  });

  test('v1 kaynaklı kalem: durum değerlendirilir, Mevcut değeri koru çalışır', () => {
    const v1 = parseItemSource(JSON.stringify({ photoId: 'p', measurementIds: ['a'], mode: 'length', snapshotMm: [4200], count: 1, calcQtyMilli: 4200 }));
    expect(sourceState(v1, new Map([['a', 4500]]))).toEqual({ kind: 'changed', currentMm: [4500] });
    expect(sourceState(v1 && { ...v1, ackMm: [4500] }, new Map([['a', 4500]]))).toEqual({ kind: 'ok' });
  });

  test('yapısı bozuk source_json (geçersiz JSON zaten şema CHECK ile reddedilir) uygulamayı çökertmez: detay açılır, mükerrer taraması ve ekleme çalışır', async () => {
    const r = await added(add('a', { mode: 'length', unitPrice: 100 }));
    await ctx.db.run(`UPDATE quote_items SET source_json = '{"photoId": 1, "measurementIds": "a"}' WHERE quote_id = ?`, [r.quoteId]);
    const d = await getQuoteDetail(ctx, r.quoteId);
    expect([d?.items[0].source, d?.items[0].state]).toEqual([null, { kind: 'none' }]);
    expect(await add('a', { mode: 'length', unitPrice: 100 })).toMatchObject({ status: 'added' });
    expect(await code(keepItemValue(ctx, d?.items[0].id ?? ''))).toBe('INVALID');
  });
});
