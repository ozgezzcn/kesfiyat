/**
 * Teklif yönetimi, iç maliyet, belge anlık görünümü, PDF gizliliği, paylaşım iptali ve v4→v5 göçü.
 * Gerçek SQLite (node:sqlite); harici servis yok.
 */
import { formatMoney } from '../domain/money/money';
import { depositConflict, mentionedDepositRates, quoteShareText, renderQuoteHtml } from '../domain/quotes/quoteDocument';
import { createAndShareQuotePdf, PdfError, type PdfPlatform } from '../features/quotes/quotePdf';
import { fixedClock } from '../utils/clock';
import { LATEST_SCHEMA_VERSION, migrate, MIGRATIONS } from './migrations';
import { DomainRuleError, type RepoContext } from './repositories/context';
import { createCustomer, createJob, getCompany, saveCompany, updateCustomer } from './repositories/core';
import { getJobFinance, loadQuoteSummaries } from './repositories/finance';
import { addPayment } from './repositories/payments';
import { getQuoteDetail } from './repositories/quoteDetail';
import {
  addManualItem,
  approveQuote,
  createDraftQuote,
  ensureDraftForJob,
  getQuote,
  getQuoteCosts,
  getQuoteDocument,
  quoteItems,
  rejectQuote,
  reviseQuote,
  saveQuoteCosts,
  sendQuote,
  updateDraftPricing,
  updateQuoteInfo,
} from './repositories/quotes';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainRuleError ? e.code : e instanceof Error ? e.message : String(e)));
const COSTS = { material: 3_890_000, labor: 960_000, transport: 180_000, other: 210_000 };

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
  await saveCompany(ctx, { name: 'Yıldız Ahşap & Mobilya', owner_name: 'Murat Yıldız', phone: '0500 000 00 01', email: 'info@ornek.test', address: 'Bağcılar / İstanbul' });
  await createCustomer(ctx, { id: 'c', name: 'Ayşe Kaya', phone: '0500 000 00 11', address: 'Ataşehir / İstanbul' });
  await createJob(ctx, { id: 'j1', customerId: 'c', title: 'Mutfak dolabı yenileme' });
});
afterEach(() => close());

/** Referans teklif: 5 kalem, %5 iskonto → net satış 77.767,00 */
async function referenceDraft(): Promise<string> {
  const { id } = await ensureDraftForJob(ctx, 'j1');
  await addManualItem(ctx, id, { description: 'Alt dolap gövde (MDF lake, beyaz)', unit: 'm', qtyMicro: 4_200_000, unitPrice: 685_000 });
  await addManualItem(ctx, id, { description: 'Üst dolap (menteşeli kapak)', unit: 'm', qtyMicro: 3_600_000, unitPrice: 540_000 });
  await addManualItem(ctx, id, { description: 'Çimstone tezgah (2 cm)', unit: 'm', qtyMicro: 4_200_000, unitPrice: 425_000 });
  await addManualItem(ctx, id, { description: 'Blum menteşe & ray seti', unit: 'adet', qtyMicro: 1_000_000, unitPrice: 630_000 });
  await addManualItem(ctx, id, { description: 'Söküm, nakliye ve montaj', unit: 'hizmet', qtyMicro: 1_000_000, unitPrice: 950_000 });
  await updateDraftPricing(ctx, id, { discount: { type: 'pct', bp: 500 }, vatBp: 2000, depositBp: 3000 });
  return id;
}

describe('teklif yönetimi', () => {
  test('işten yeni taslak; ikinci çağrı aynı taslağı döner (ikinci numara açılmaz)', async () => {
    const a = await ensureDraftForJob(ctx, 'j1');
    const b = await ensureDraftForJob(ctx, 'j1');
    expect(a.kind).toBe('new');
    expect(b).toEqual({ id: a.id, kind: 'existing' });
    expect((await getQuote(ctx, a.id))?.no).toBe('TKL-2026-0001');
  });

  test('manuel kalem: adet, metre, m² ve hizmet; referans toplamlar ve maliyet', async () => {
    const id = await referenceDraft();
    await saveQuoteCosts(ctx, id, COSTS, 'İç not');
    const d = await getQuoteDetail(ctx, id);
    expect(d?.items.map((i) => [i.unit, i.source_json])).toEqual([['m', null], ['m', null], ['m', null], ['adet', null], ['hizmet', null]]);
    expect(d?.totals).toMatchObject({ subtotal: 8_186_000, discount: 409_300, taxBase: 7_776_700, vat: 1_555_340, grandTotal: 9_332_040, depositRequested: 2_799_612 });
    expect(d?.cost).toMatchObject({ completeness: 'complete', totalCost: 5_240_000, profit: 2_536_700, marginBp: 3262, markupBp: 4841 });
  });

  test('manuel m² 6 ondalık hassasiyet: 0,699678 m² × 10.000,00 ₺ = 6.996,78 ₺', async () => {
    const { id } = await ensureDraftForJob(ctx, 'j1');
    await addManualItem(ctx, id, { description: 'Cam', unit: 'm²', qtyMicro: 699_678, unitPrice: 1_000_000 });
    const [it] = await quoteItems(ctx.db, id);
    expect([it.qty_micro, it.qty_milli]).toEqual([699_678, 700]);
    expect((await getQuoteDetail(ctx, id))?.totals.subtotal).toBe(699_678);
  });

  test('geçersiz manuel kalem reddedilir: boş ad, kesirli adet, negatif fiyat, sıfır miktar, bilinmeyen birim', async () => {
    const { id } = await ensureDraftForJob(ctx, 'j1');
    const base = { description: 'X', unit: 'adet' as const, qtyMicro: 1_000_000, unitPrice: 100 };
    expect(await code(addManualItem(ctx, id, { ...base, description: '  ' }))).toBe('INVALID');
    expect(await code(addManualItem(ctx, id, { ...base, qtyMicro: 1_500_000 }))).toBe('INVALID');
    expect(await code(addManualItem(ctx, id, { ...base, unitPrice: -1 }))).toBe('INVALID');
    expect(await code(addManualItem(ctx, id, { ...base, qtyMicro: 0 }))).toBe('INVALID');
    // çalışma zamanı doğrulaması (tip sistemi dışından gelen birim)
    expect(await code(addManualItem(ctx, id, { ...base, unit: 'kg' as 'adet' }))).toBe('INVALID');
    expect(await quoteItems(ctx.db, id)).toEqual([]);
  });

  test('iskonto: sabit tutar ara toplamı aşamaz; oranlar 0–100', async () => {
    const { id } = await ensureDraftForJob(ctx, 'j1');
    await addManualItem(ctx, id, { description: 'X', unit: 'adet', qtyMicro: 1_000_000, unitPrice: 10_000 });
    expect(await code(updateDraftPricing(ctx, id, { discount: { type: 'amount', kurus: 10_001 }, vatBp: 2000, depositBp: 0 }))).toBe('INVALID');
    expect(await code(updateDraftPricing(ctx, id, { discount: { type: 'pct', bp: 10_001 }, vatBp: 2000, depositBp: 0 }))).toBe('INVALID');
    expect(await code(updateDraftPricing(ctx, id, { discount: null, vatBp: -1, depositBp: 0 }))).toBe('INVALID');
    await updateDraftPricing(ctx, id, { discount: { type: 'amount', kurus: 10_000 }, vatBp: 0, depositBp: 0 });
    expect((await getQuoteDetail(ctx, id))?.totals).toMatchObject({ taxBase: 0, vat: 0, grandTotal: 0, depositRequested: 0 });
  });

  test('bilgiler: tarih, geçerlilik (7/14/30), açıklamalar; geçerlilik tarihten önce olamaz', async () => {
    const { id } = await ensureDraftForJob(ctx, 'j1');
    await updateQuoteInfo(ctx, id, { quoteDay: '2026-12-16', validUntilDay: '2027-01-15', notes: 'Not', terms: 'Kapora', deliveryTerms: 'Montaj dahil' });
    expect(await getQuote(ctx, id)).toMatchObject({ quote_day: '2026-12-16', valid_until_day: '2027-01-15', notes: 'Not', terms: 'Kapora', delivery_terms: 'Montaj dahil' });
    expect(await code(updateQuoteInfo(ctx, id, { quoteDay: '2026-12-16', validUntilDay: '2026-12-15', notes: '', terms: '', deliveryTerms: '' }))).toBe('INVALID');
  });
});

describe('kilit, durum ve revizyon', () => {
  test('gönderilen teklif: kalem, koşul, bilgi ve maliyet değişmez (uygulama + tetikleyici)', async () => {
    const id = await referenceDraft();
    await saveQuoteCosts(ctx, id, COSTS);
    await sendQuote(ctx, id);
    expect(await code(addManualItem(ctx, id, { description: 'X', unit: 'adet', qtyMicro: 1_000_000, unitPrice: 1 }))).toBe('QUOTE_LOCKED');
    expect(await code(updateDraftPricing(ctx, id, { discount: null, vatBp: 2000, depositBp: 0 }))).toBe('QUOTE_LOCKED');
    expect(await code(updateQuoteInfo(ctx, id, { quoteDay: '2026-12-16', validUntilDay: null, notes: 'x', terms: '', deliveryTerms: '' }))).toBe('QUOTE_LOCKED');
    expect(await code(saveQuoteCosts(ctx, id, { ...COSTS, material: 1 }))).toBe('QUOTE_LOCKED');
    for (const sql of ["UPDATE quotes SET notes = 'x' WHERE id = ?", "UPDATE quotes SET delivery_terms = 'x' WHERE id = ?", "UPDATE quotes SET valid_until_day = '2030-01-01' WHERE id = ?", 'UPDATE quote_costs SET material = 1 WHERE quote_id = ?']) {
      expect(await code(ctx.db.run(sql, [id]))).toMatch(/QUOTE_LOCKED/);
    }
  });

  test('red yalnızca gönderilmiş tekliften; onaylı teklif reddedilemez', async () => {
    const id = await referenceDraft();
    expect(await code(rejectQuote(ctx, id))).toBe('QUOTE_TRANSITION');
    await sendQuote(ctx, id);
    await approveQuote(ctx, id);
    expect(await code(rejectQuote(ctx, id))).toBe('QUOTE_TRANSITION');
    expect((await getQuote(ctx, id))?.status).toBe('onaylandi');
  });

  test('revizyon: önceki kayıt korunur, açıklamalar ve maliyet kopyalanır; onaylı teklif yeni onaya kadar geçerli', async () => {
    const id = await referenceDraft();
    await updateQuoteInfo(ctx, id, { quoteDay: '2026-12-16', validUntilDay: '2026-12-30', notes: 'Not', terms: 'Kapora', deliveryTerms: 'Montaj dahil' });
    await saveQuoteCosts(ctx, id, COSTS, 'İç');
    await sendQuote(ctx, id);
    await approveQuote(ctx, id);
    const r = await ensureDraftForJob(ctx, 'j1');
    expect(r.kind).toBe('revision');
    expect(await getQuote(ctx, r.id)).toMatchObject({ revision: 2, status: 'taslak', notes: 'Not', terms: 'Kapora', delivery_terms: 'Montaj dahil', internal_notes: 'İç' });
    expect(await getQuoteCosts(ctx, r.id)).toEqual(COSTS);
    expect((await getQuote(ctx, id))?.status).toBe('onaylandi');
    expect((await getJobFinance(ctx, 'j1')).finance.total).toBe(9_332_040);
  });

  test('çift alacak yok: revizyon onaylanınca yalnızca yeni toplam alacak; tahsilat korunur, fazla ödeme ayrı', async () => {
    const id = await referenceDraft();
    await sendQuote(ctx, id);
    await approveQuote(ctx, id);
    await addPayment(ctx, { id: 'p1', requestId: 'r1', jobId: 'j1', day: '2026-12-16', amount: 9_000_000, kind: 'kapora', method: 'havale' });
    const r = await reviseQuote(ctx, id);
    await updateDraftPricing(ctx, r.id, { discount: { type: 'pct', bp: 5000 }, vatBp: 2000, depositBp: 3000 });
    await approveQuote(ctx, r.id);
    const sums = await loadQuoteSummaries(ctx.db, { jobId: 'j1' });
    expect(sums.filter((s) => s.status === 'onaylandi').map((s) => s.revision)).toEqual([2]);
    const f = (await getJobFinance(ctx, 'j1')).finance;
    expect(f.total).toBe(4_911_600); // 81.860 × %50 × 1,2
    expect(f.netCollected).toBe(9_000_000);
    expect([f.remaining, f.overpayment, f.state]).toEqual([0, 4_088_400, 'overpaid']);
    expect((await getQuote(ctx, id))?.status).toBe('revize_edildi');
  });

  test('bozuk kaynak bilgisi kullanıcıya bildirilir, kalem kayıtlı değeriyle korunur', async () => {
    await createDraftQuote(ctx, { jobId: 'j1', items: [{ description: 'Bozuk', qtyMilli: 1000, unit: 'm', unitPrice: 100, source: null }] });
    const q = await ctx.db.get<{ id: string }>("SELECT id FROM quotes WHERE job_id = 'j1'");
    await ctx.db.run(`UPDATE quote_items SET source_json = '{"v":9}' WHERE quote_id = ?`, [q?.id ?? '']);
    const d = await getQuoteDetail(ctx, q?.id ?? '');
    expect(d?.items[0]).toMatchObject({ sourceBroken: true, source: null, lineTotal: 100 });
  });
});

describe('belge anlık görünümü ve gizlilik', () => {
  test('gönderim sonrası firma ve müşteri değişse de belge değişmez', async () => {
    const id = await referenceDraft();
    await sendQuote(ctx, id);
    await saveCompany(ctx, { name: 'Yeni Firma Adı', phone: '0000' });
    await updateCustomer(ctx, 'c', { name: 'Başka İsim', phone: '0999', address: 'Yeni adres' });
    const doc = await getQuoteDocument(ctx, id);
    expect(doc?.legacySnapshot).toBe(false);
    expect(doc?.view.company?.name).toBe('Yıldız Ahşap & Mobilya');
    expect(doc?.view.customer).toEqual({ name: 'Ayşe Kaya', phone: '0500 000 00 11', address: 'Ataşehir / İstanbul' });
    expect(doc?.view.grandTotal).toBe(9_332_040);
    expect((await getCompany(ctx))?.email).toBe('info@ornek.test'); // kısmi kayıt diğer alanları silmez
  });

  test('şema v5 öncesi anlık görünüm: tutarlar anlık görünümden, belge alanları güncel kayıttan', async () => {
    const id = await referenceDraft();
    await sendQuote(ctx, id);
    const snap = JSON.parse((await getQuote(ctx, id))?.locked_snapshot ?? '{}') as Record<string, unknown>;
    for (const k of ['v', 'company', 'customer', 'jobNo', 'jobTitle', 'notes', 'deliveryTerms', 'discountType', 'discountBp']) delete snap[k];
    await ctx.db.exec('DROP TRIGGER trg_quotes_locked_fields');
    await ctx.db.run('UPDATE quotes SET locked_snapshot = ? WHERE id = ?', [JSON.stringify(snap), id]);
    const doc = await getQuoteDocument(ctx, id);
    expect(doc?.legacySnapshot).toBe(true);
    expect(doc?.view.grandTotal).toBe(9_332_040);
    expect(doc?.view.company?.name).toBe('Yıldız Ahşap & Mobilya');
    expect(doc?.view.discountBp).toBe(500);
  });

  test('PDF metninde benzersiz maliyet, iç not ve kimlikler yok', async () => {
    const id = await referenceDraft();
    await saveQuoteCosts(ctx, id, { material: 7_319_543, labor: 4_444_411, transport: null, other: null }, 'GIZLI-IC-NOT-7731');
    for (const sent of [false, true]) {
      if (sent) await sendQuote(ctx, id);
      const doc = await getQuoteDocument(ctx, id);
      const html = renderQuoteHtml(doc?.view ?? ({} as never));
      const all = html + JSON.stringify(doc?.view);
      for (const bad of ['73.195,43', '44.444,11', '7319543', 'GIZLI-IC-NOT-7731', id, 'j1', '"c"', 'source', 'qi_', 'internal']) expect(all).not.toContain(bad);
      expect(html).toContain('Ayşe Kaya');
    }
  });

  test('PDF oluşturma ve paylaşım teklif durumunu değiştirmez; paylaşım iptali kilitlemez', async () => {
    const id = await referenceDraft();
    const calls: string[] = [];
    const platform: PdfPlatform = {
      createPdf: async (_h, name) => (calls.push(`pdf:${name}`), `file:///cache/${name}`),
      canShare: async () => true,
      share: async () => void calls.push('share-dismissed'),
    };
    const doc = await getQuoteDocument(ctx, id);
    const r = await createAndShareQuotePdf(doc?.view ?? ({} as never), platform);
    expect(r.fileName).toBe('Kesfiyat-TKL-2026-0001-Rev1.pdf');
    expect(calls).toEqual(['pdf:Kesfiyat-TKL-2026-0001-Rev1.pdf', 'share-dismissed']);
    expect(await getQuote(ctx, id)).toMatchObject({ status: 'taslak', locked_snapshot: null, sent_at: null });
  });

  test('PDF hatası anlaşılır mesaja çevrilir; paylaşım yoksa PDF üretilmez', async () => {
    const id = await referenceDraft();
    const view = (await getQuoteDocument(ctx, id))?.view ?? ({} as never);
    const fail: PdfPlatform = { createPdf: () => Promise.reject(new Error('disk')), canShare: async () => true, share: async () => undefined };
    await expect(createAndShareQuotePdf(view, fail)).rejects.toMatchObject({ code: 'PDF_FAILED' });
    const created: string[] = [];
    const none: PdfPlatform = { createPdf: async (_h, n) => (created.push(n), n), canShare: async () => false, share: async () => undefined };
    await expect(createAndShareQuotePdf(view, none)).rejects.toBeInstanceOf(PdfError);
    expect(created).toEqual([]);
  });
});

describe('v4 → v5 göçü', () => {
  test('v4 verisi korunur, toplamlar değişmez, bütünlük ve yabancı anahtar denetimi temiz', async () => {
    const t = createTestDatabase();
    const c2: RepoContext = { db: t.db, clock };
    try {
      await migrate(t.db, MIGRATIONS.slice(0, 4));
      await t.db.run("INSERT INTO company (id, name, updated_at) VALUES (1, 'Firma', '2026-12-16T08:00:00.000Z')");
      await createCustomer(c2, { id: 'c', name: 'Müşteri' });
      await createJob(c2, { id: 'j', customerId: 'c', title: 'İş' });
      await t.db.run(
        "INSERT INTO quotes (id, job_id, no, revision, status, quote_day, vat_bp, deposit_bp, created_at, updated_at) VALUES ('q', 'j', 'TKL-2026-0001', 1, 'taslak', '2026-12-16', 2000, 3000, '2026-12-16T08:00:00.000Z', '2026-12-16T08:00:00.000Z')",
      );
      await t.db.run("INSERT INTO quote_items (id, quote_id, position, description, qty_milli, qty_micro, unit, unit_price) VALUES ('i1', 'q', 0, 'Eski', 700, NULL, 'm²', 1000000), ('i2', 'q', 1, 'Yeni', 700, 699678, 'm²', 1000000)");
      // v4 uygulamasının gönderdiği teklif: şema v5 öncesi anlık görünüm (belge alanları yok)
      const legacy = { no: 'TKL-2026-0001', revision: 1, date: '2026-12-16', validUntil: null, customerName: 'Müşteri', items: [], subtotal: 1_399_678, discount: 0, taxBase: 1_399_678, vatBp: 2000, vat: 279_936, grandTotal: 1_679_614, depositBp: 3000, depositRequested: 503_884, terms: '' };
      await t.db.run("UPDATE quotes SET status = 'gonderildi', locked_snapshot = ?, sent_at = '2026-12-16T08:00:00.000Z' WHERE id = 'q'", [JSON.stringify(legacy)]);
      const before = await loadQuoteSummaries(t.db, {});
      const snapBefore = (await t.db.get<{ s: string }>("SELECT locked_snapshot AS s FROM quotes WHERE id = 'q'"))?.s;
      const r = await migrate(t.db);
      expect(r).toEqual({ from: 4, to: LATEST_SCHEMA_VERSION });
      expect(await loadQuoteSummaries(t.db, {})).toEqual(before);
      expect((await t.db.get<{ s: string }>("SELECT locked_snapshot AS s FROM quotes WHERE id = 'q'"))?.s).toBe(snapBefore);
      expect((await t.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
      expect(await t.db.all('PRAGMA foreign_key_check')).toEqual([]);
      expect(await getCompany(c2)).toMatchObject({ name: 'Firma', logo_data: '' });
      expect(await getQuote(c2, 'q')).toMatchObject({ delivery_terms: '', status: 'gonderildi' });
      expect(await code(t.db.run("UPDATE quotes SET notes = 'x' WHERE id = 'q'"))).toMatch(/QUOTE_LOCKED/);
    } finally {
      t.close();
    }
  });

  test('göç hatasında geri alınır: user_version 4 kalır, veri yerinde', async () => {
    const t = createTestDatabase();
    try {
      await migrate(t.db, MIGRATIONS.slice(0, 4));
      await createCustomer({ db: t.db, clock }, { id: 'c', name: 'Müşteri' });
      const broken = { ...MIGRATIONS[4], statements: [...MIGRATIONS[4].statements, 'SELECT * FROM olmayan_tablo'] };
      await expect(migrate(t.db, [...MIGRATIONS.slice(0, 4), broken])).rejects.toThrow();
      expect((await t.db.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(4);
      expect(await t.db.all("SELECT name FROM sqlite_master WHERE name = 'quote_costs'")).toEqual([]);
      expect(await t.db.all("SELECT name FROM pragma_table_info('quotes') WHERE name = 'delivery_terms'")).toEqual([]);
      expect((await t.db.get<{ n: number }>('SELECT count(*) AS n FROM customers'))?.n).toBe(1);
    } finally {
      t.close();
    }
  });

  test('logo yalnızca data:image ve boyut sınırlı (veritabanı kısıtı)', async () => {
    expect(await code(ctx.db.run("UPDATE company SET logo_data = 'file:///x.png' WHERE id = 1"))).toMatch(/CHECK/);
    expect(await code(ctx.db.run("UPDATE company SET logo_data = 'data:image/png;base64,AAAA' WHERE id = 1"))).toBe('ok');
  });
});

describe('kapora tutarlılığı — veri akışı', () => {
  const docText = async (id: string) => {
    const doc = await getQuoteDocument(ctx, id);
    if (!doc) throw new Error('belge yok');
    return { doc, text: renderQuoteHtml(doc.view).replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ') };
  };

  test('taslakta kapora değişince PDF, önizleme modeli ve paylaşım metni yeni oranı kullanır', async () => {
    const id = await referenceDraft();
    let { doc, text } = await docText(id);
    expect(mentionedDepositRates(text)).toEqual([3000]);
    expect(doc.view.depositRequested).toBe(2_799_612);
    await updateDraftPricing(ctx, id, { discount: { type: 'pct', bp: 500 }, vatBp: 2000, depositBp: 2000 });
    ({ doc, text } = await docText(id));
    expect(mentionedDepositRates(text)).toEqual([2000]);
    expect(doc.view.depositRequested).toBe(1_866_408);
    expect(text).toContain(formatMoney(1_866_408));
    expect(quoteShareText(doc.view)).toContain(`Talep edilen kapora (%20): ${formatMoney(1_866_408)}`);
    await updateDraftPricing(ctx, id, { discount: { type: 'pct', bp: 500 }, vatBp: 2000, depositBp: 0 });
    ({ doc, text } = await docText(id));
    expect(text).not.toMatch(/kapora/i);
  });

  test('kullanıcının ödeme koşulu metni sessizce değiştirilmez; çelişki tespit edilir', async () => {
    const id = await referenceDraft();
    const q = await getQuote(ctx, id);
    await updateQuoteInfo(ctx, id, { quoteDay: q!.quote_day, validUntilDay: q!.valid_until_day, notes: '', terms: '%50 kapora ile siparişe alınır.', deliveryTerms: '' });
    const { doc, text } = await docText(id);
    expect(doc.view.terms).toBe('%50 kapora ile siparişe alınır.');
    expect(text).toContain('%50 kapora ile siparişe alınır.');
    expect(depositConflict(doc.view.terms, doc.view.depositBp)).toEqual({ written: [5000], actualBp: 3000 });
  });

  test('kilitli teklif: kapora metni anlık görüntüden; firma/kapora sonrası değişiklik belgeyi değiştirmez', async () => {
    const id = await referenceDraft();
    await sendQuote(ctx, id);
    const before = await docText(id);
    expect(await code(updateDraftPricing(ctx, id, { discount: null, vatBp: 2000, depositBp: 5000 }))).toBe('QUOTE_LOCKED');
    await saveCompany(ctx, { name: 'Yeni Ad Ltd.' });
    const after = await docText(id);
    expect(after.text).toBe(before.text);
    expect(mentionedDepositRates(after.text)).toEqual([3000]);
  });

  test('revizyon: yeni taslakta değişen kapora yeni metni üretir; önceki kilitli kayıt aynı kalır', async () => {
    const id = await referenceDraft();
    await sendQuote(ctx, id);
    const oldText = (await docText(id)).text;
    const rev = await reviseQuote(ctx, id);
    await updateDraftPricing(ctx, rev.id, { discount: { type: 'pct', bp: 500 }, vatBp: 2000, depositBp: 2000 });
    expect(mentionedDepositRates((await docText(rev.id)).text)).toEqual([2000]);
    expect((await docText(id)).text).toBe(oldText);
  });

  test('şema v5 öncesi kilitli anlık görüntü geriye dönük değişmez: otomatik kapora cümlesi eklenmez', async () => {
    const id = await referenceDraft();
    await sendQuote(ctx, id);
    const snap = JSON.parse((await getQuote(ctx, id))?.locked_snapshot ?? '{}') as Record<string, unknown>;
    delete snap.v;
    await ctx.db.exec('DROP TRIGGER trg_quotes_locked_fields');
    await ctx.db.run('UPDATE quotes SET locked_snapshot = ? WHERE id = ?', [JSON.stringify(snap), id]);
    const { doc, text } = await docText(id);
    expect(doc.legacySnapshot).toBe(true);
    expect(text).not.toContain('Sipariş onayında');
    expect(text).toContain('Talep edilen kapora (%30)'); // tutar satırı önceki gibi
  });
});
