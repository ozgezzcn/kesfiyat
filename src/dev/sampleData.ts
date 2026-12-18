/**
 * GELİŞTİRME ÖRNEK VERİSİ — tamamen kurgusal. Üretimde otomatik yüklenmez; yalnızca geliştirme
 * menüsünden açıkça istenince ve boş veritabanına yazılır. Prototip seed.js "normal" modunun
 * veritabanında karşılığı olan kısmıdır (gider tablosu henüz yok).
 * Bugünün planı (keşif/montaj) yükleme GÜNÜNE göre yazılır (ctx.clock.today()): örnek akış her gün dolu görünür;
 * finansal tarihler ve kontrol değerleri sabittir.
 * Kontrol değerleri (16.12.2026): İŞ-2026-041 toplam 93.320,40 ₺ · kapora talebi 27.996,12 ₺ · alınan 30.000,00 ₺ · kalan 63.320,40 ₺
 * Bekleyen tahsilat 158.750,40 ₺ (4 iş) · gecikmiş tahsilat 4.250,00 ₺ (12 gün) · onay bekleyen teklif 38.400,00 ₺ (alacak değil)
 */
import type { DayKey } from '../domain/dates/dates';
import type { JobStatus } from '../domain/jobs/jobs';
import type { QuoteItemSource } from '../domain/quotes/quote';
import { addPhoto, createCustomer, createJob, saveCompany, saveMeasurement } from '../database/repositories/core';
import type { RepoContext } from '../database/repositories/context';
import { addPayment } from '../database/repositories/payments';
import { completeEvent, planEvent } from '../database/repositories/schedule';
import { approveQuote, createDraftQuote, getQuote, reviseQuote, saveQuoteCosts, sendQuote, updateDraftPricing, updateQuoteInfo, type QuoteItemInput } from '../database/repositories/quotes';

export const SAMPLE_TODAY: DayKey = '2026-12-16';
export const KITCHEN_PHOTO = { width: 1280, height: 853 } as const;

const TERMS = 'Fiyatlara söküm, nakliye ve montaj dahildir. Üretim süresi onaydan itibaren 15 iş günüdür.';

const src = (photoId: string, ids: string[], snap: number[]): QuoteItemSource => ({ photoId, measurementIds: ids, mode: 'length', snapshotMm: snap, count: 1, calcQtyMilli: snap[0] });
const it = (description: string, qtyMilli: number, unit: string, unitPrice: number, source: QuoteItemSource | null = null): QuoteItemInput => ({ description, qtyMilli, unit, unitPrice, source });

interface SeedJob {
  id: string;
  no: string;
  customerId: string;
  title: string;
  status: JobStatus;
  dueDay: DayKey | null;
  paymentDueDay: DayKey | null;
  installAt: string | null;
}

const CUSTOMERS = [
  { id: 'c1', name: 'Ayşe Kaya', phone: '0500 000 00 02', district: 'Ataşehir' },
  { id: 'c2', name: 'Şirinevler Çağdaş İç Mimarlık Ltd. Şti.', phone: '0212 000 00 40', district: 'Şişli', type: 'kurumsal' as const },
  { id: 'c3', name: 'Mehmet Öztürk', phone: '0500 000 00 03', district: 'Bahçelievler' },
  { id: 'c4', name: 'Gülşen Çağlayan Değirmencioğlu', phone: '0500 000 00 04', district: 'Beşiktaş' },
  { id: 'c5', name: 'Hasan Demir', phone: '0500 000 00 05', district: 'Üsküdar' },
  { id: 'c6', name: 'Elif Şahin', phone: '0500 000 00 06', district: 'Kadıköy' },
  { id: 'c7', name: 'İbrahim Yılmaz', phone: '0500 000 00 07', district: 'Maltepe' },
  { id: 'c8', name: 'Zeynep Arslan', phone: '0500 000 00 08', district: '' },
];

const JOBS: SeedJob[] = [
  { id: 'j41', no: 'İŞ-2026-041', customerId: 'c1', title: 'Mutfak dolabı yenileme', status: 'onaylandi', dueDay: '2027-01-08', paymentDueDay: '2027-01-08', installAt: '2027-01-08T06:00:00.000Z' },
  { id: 'j35', no: 'İŞ-2026-035', customerId: 'c2', title: 'Ofis dolapları ve arşiv ünitesi', status: 'montaj_bekliyor', dueDay: '2026-12-16', paymentDueDay: '2026-12-23', installAt: null },
  { id: 'j38', no: 'İŞ-2026-038', customerId: 'c3', title: 'Sürgülü gardırop (3 kapaklı)', status: 'uretimde', dueDay: '2026-12-15', paymentDueDay: '2026-12-22', installAt: null },
  { id: 'j40', no: 'İŞ-2026-040', customerId: 'c4', title: 'TV ünitesi ve duvar kitaplığı', status: 'onay_bekliyor', dueDay: null, paymentDueDay: null, installAt: null },
  { id: 'j33', no: 'İŞ-2026-033', customerId: 'c5', title: 'Antre vestiyer', status: 'tamamlandi', dueDay: '2026-12-02', paymentDueDay: '2026-12-04', installAt: null },
  { id: 'j42', no: 'İŞ-2026-042', customerId: 'c6', title: 'Banyo dolabı', status: 'kesif', dueDay: null, paymentDueDay: null, installAt: null },
  { id: 'j43', no: 'İŞ-2026-043', customerId: 'c8', title: 'Mutfak tezgâhı değişimi', status: 'teklif_hazirlandi', dueDay: null, paymentDueDay: null, installAt: null },
  { id: 'j30', no: 'İŞ-2026-030', customerId: 'c7', title: 'Yatak odası takımı', status: 'tamamlandi', dueDay: '2026-11-28', paymentDueDay: '2026-12-01', installAt: null },
];

export async function isDatabaseEmpty(ctx: RepoContext): Promise<boolean> {
  const r = await ctx.db.get<{ n: number }>('SELECT (SELECT count(*) FROM customers) + (SELECT count(*) FROM jobs) AS n');
  return (r?.n ?? 0) === 0;
}

/** Yalnızca boş veritabanına yazar; dolu veritabanında hiçbir şey yapmaz (kullanıcı verisi asla ezilmez). */
export async function seedSampleData(ctx: RepoContext): Promise<boolean> {
  if (!(await isDatabaseEmpty(ctx))) return false;
  // Kurgusal örnek firma (yalnızca geliştirici menüsünden, boş veritabanına).
  await saveCompany(ctx, { name: 'Yıldız Ahşap & Mobilya', owner_name: 'Murat Yıldız', phone: '0500 000 00 01', email: 'iletisim@ornek-atolye.test', address: 'Örnek Sanayi Sitesi 12. Blok No: 4, Başakşehir / İstanbul', quote_terms: TERMS });
  for (const c of CUSTOMERS) await createCustomer(ctx, c);
  for (const j of JOBS) await createJob(ctx, j);
  // Numara sayaçları prototip ile aynı noktadan devam eder: sonraki iş İŞ-2026-044, sonraki teklif TKL-2026-0043.
  await ctx.db.run("INSERT OR REPLACE INTO number_sequences (kind, year, last_value) VALUES ('job', 2026, 43), ('quote', 2026, 42)");

  await addPhoto(ctx, { id: 'p1', jobId: 'j41', relativePath: 'photos/j41/p1.jpg', title: 'Mutfak · ön cephe', ...KITCHEN_PHOTO });
  await addPhoto(ctx, { id: 'p3', jobId: 'j43', relativePath: 'photos/j43/p3.jpg', title: 'Mutfak · tezgah', ...KITCHEN_PHOTO });
  const lines: [string, string, number, number, number, number, number, string][] = [
    ['m1', 'p1', 102, 563, 1178, 563, 4200, 'Tezgah boyu'],
    ['m2', 'p1', 154, 580, 154, 785, 900, 'Tezgah yüksekliği'],
    ['m3', 'p1', 179, 171, 1101, 171, 3600, 'Üst dolap hattı'],
    ['m4', 'p1', 1152, 188, 1152, 375, 720, 'Üst dolap yüksekliği'],
    ['m6', 'p3', 102, 563, 1178, 563, 4200, 'Mutfak tezgâhı'],
    ['m7', 'p3', 154, 580, 154, 785, 900, 'Tezgah yüksekliği'],
  ];
  for (const [id, photoId, x1, y1, x2, y2, valueMm, label] of lines) await saveMeasurement(ctx, { id, photoId, x1, y1, x2, y2, valueMm, unit: 'cm', label });

  // İŞ-2026-041: Rev.1 gönderildi → Rev.2 %5 iskonto ile onaylandı
  const q41items = [
    it('Alt dolap gövde (MDF lake, beyaz)', 4200, 'm', 685000, src('p1', ['m1'], [4200])),
    it('Üst dolap (menteşeli kapak)', 3600, 'm', 540000, src('p1', ['m3'], [3600])),
    it('Çimstone tezgah (2 cm)', 4200, 'm', 425000, src('p1', ['m1'], [4200])),
    it('Blum menteşe & ray seti', 1000, 'set', 630000),
    it('Söküm, nakliye ve montaj', 1000, 'hizmet', 950000),
  ];
  const r1 = await createDraftQuote(ctx, { id: 'q41r1', jobId: 'j41', no: 'TKL-2026-0041', items: q41items });
  await sendQuote(ctx, r1.id);
  const r2 = await reviseQuote(ctx, r1.id);
  await updateDraftPricing(ctx, r2.id, { discount: { type: 'pct', bp: 500 }, vatBp: 2000, depositBp: 3000 });
  // İç maliyet referansı: 52.400,00 ₺ → kâr 25.367,00 ₺ (yalnızca işletme sahibine)
  await saveQuoteCosts(ctx, r2.id, { material: 3_890_000, labor: 960_000, transport: 180_000, other: 210_000 }, 'Çimstone tedarikçi fiyatı 20 Aralık\'a kadar sabit.');
  const r2row = await getQuote(ctx, r2.id);
  if (r2row) {
    await updateQuoteInfo(ctx, r2.id, {
      quoteDay: r2row.quote_day,
      validUntilDay: r2row.valid_until_day,
      notes: 'Ölçüler yerinde teyit edilmiştir. Renk ve kapak modeli numune üzerinden seçilecektir.',
      terms: r2row.terms,
      deliveryTerms: 'Üretim onaydan sonra 15 iş günü. Söküm, nakliye ve montaj fiyata dahildir.',
    });
  }
  await approveQuote(ctx, r2.id);

  const approved: [string, string, string, QuoteItemInput[]][] = [
    ['q35', 'j35', 'TKL-2026-0035', [it('Ofis dolabı (ceviz kaplama)', 12000, 'adet', 1120000), it('Arşiv ünitesi', 6000, 'adet', 537500), it('Montaj', 1000, 'hizmet', 1200000)]],
    ['q38', 'j38', 'TKL-2026-0038', [it('Sürgülü gardırop, 3 kapaklı (ayna + lake)', 2400, 'm', 1450000), it('Montaj', 1000, 'hizmet', 420000)]],
    ['q33', 'j33', 'TKL-2026-0033', [it('Antre vestiyer (aynalı)', 1000, 'adet', 1600000)]],
    ['q30', 'j30', 'TKL-2026-0030', [it('Yatak odası takımı', 1000, 'takım', 9200000), it('Montaj', 1000, 'hizmet', 1000000)]],
  ];
  for (const [id, jobId, no, items] of approved) {
    await createDraftQuote(ctx, { id, jobId, no, items });
    await approveQuote(ctx, id);
  }
  await createDraftQuote(ctx, {
    id: 'q40',
    jobId: 'j40',
    no: 'TKL-2026-0040',
    items: [it('TV ünitesi (asma, 240 cm)', 1000, 'adet', 1850000), it('Duvar kitaplığı', 2700, 'm', 480000), it('Montaj', 1000, 'hizmet', 54000)],
  });
  await sendQuote(ctx, 'q40');
  await createDraftQuote(ctx, {
    id: 'q43',
    jobId: 'j43',
    no: 'TKL-2026-0042',
    items: [it('Mutfak tezgâhı (çimstone)', 4200, 'm', 350000, src('p3', ['m6'], [4200])), it('Söküm ve montaj', 1000, 'hizmet', 450000)],
  });

  const pays: [string, string, DayKey, number, 'kapora' | 'ara' | 'kalan', 'havale' | 'nakit' | 'kart'][] = [
    ['pay1', 'j41', '2026-12-12', 3000000, 'kapora', 'havale'],
    ['pay2', 'j35', '2026-11-04', 7500000, 'kapora', 'havale'],
    ['pay3', 'j35', '2026-12-09', 7500000, 'ara', 'havale'],
    ['pay4', 'j38', '2026-12-03', 2000000, 'kapora', 'nakit'],
    ['pay5', 'j33', '2026-11-20', 1495000, 'ara', 'nakit'],
    ['pay6', 'j30', '2026-10-14', 6100000, 'kapora', 'havale'],
    ['pay7', 'j30', '2026-12-01', 6140000, 'kalan', 'kart'],
  ];
  for (const [id, jobId, day, amount, kind, method] of pays) await addPayment(ctx, { id, requestId: `seed-${id}`, jobId, day, amount, kind, method });

  // Bugünün planı: sabah keşfi tamamlandı, montaj ve öğleden sonra keşfi planlı.
  const today = ctx.clock.today();
  const done = await planEvent(ctx, { jobId: 'j43', kind: 'kesif', day: today, time: '08:30', note: 'Tezgâh ölçüsü yerinde alındı' });
  await completeEvent(ctx, done.id);
  await planEvent(ctx, { jobId: 'j35', kind: 'montaj', day: today, time: '11:00', note: 'Arşiv ünitesi dahil' });
  await planEvent(ctx, { jobId: 'j42', kind: 'kesif', day: today, time: '15:30' });
  return true;
}
