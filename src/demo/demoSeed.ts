/**
 * WEB DEMO ÖRNEK VERİSİ — tamamen kurgusal (kişi, firma, telefon ve adresler gerçek değildir).
 *
 * Geliştirme örnek verisiyle (src/dev/sampleData.ts) aynı hikâyeyi anlatır; ancak tarihler sabit değildir:
 * hepsi demonun İLK AÇILDIĞI ana göre üretilir. Böylece "Bugünün planı", gecikmiş ve yaklaşan ödemeler her gün
 * anlamlı görünür. Tüm kayıtlar üretim repository fonksiyonlarıyla yazılır (tutarlar üretim finans motorunun
 * hesabıdır; burada elle tutar hesaplanmaz).
 *
 * Ana senaryo — Zeynep Arslan · "Mutfak tezgâhı değişimi":
 *   fotoğraf üzerinde 420 cm ölçü → taslak teklif (4,20 m × 3.500,00 ₺ = 14.700,00 ₺ + söküm ve montaj 4.500,00 ₺)
 *   ara toplam 19.200,00 ₺ · KDV %20 3.840,00 ₺ · genel toplam 23.040,00 ₺ · talep edilen kapora %30 6.912,00 ₺.
 *   Taslak bırakılır: ziyaretçi gönderme, onay, tahsilat ve montaj adımlarını kendisi dener.
 *
 * Bu modül platformdan bağımsızdır (Node testlerinde gerçek SQLite ile çalışır). Yalnızca web demo paketine
 * girer: native paket bu dosyayı içe aktarmaz (src/demo/index.ts boş saplamadır).
 */
import { addDays, toDayKey, type DayKey } from '../domain/dates/dates';
import type { JobStatus } from '../domain/jobs/jobs';
import type { QuoteItemSource } from '../domain/quotes/quote';
import { addPhoto, createCustomer, createJob, saveCompany, saveMeasurement, type NewPhoto } from '../database/repositories/core';
import type { RepoContext } from '../database/repositories/context';
import { addPayment } from '../database/repositories/payments';
import { completeEvent, planEvent } from '../database/repositories/schedule';
import { approveQuote, createDraftQuote, getQuote, reviseQuote, saveQuoteCosts, sendQuote, updateDraftPricing, updateQuoteInfo, type QuoteItemInput } from '../database/repositories/quotes';
import type { Clock } from '../utils/clock';

/** Depodaki örnek mutfak fotoğrafının piksel boyutu (scripts/review-visual/fixtures/kitchen.jpg, CC0). */
export const DEMO_KITCHEN_PHOTO = { width: 1280, height: 853 } as const;

/** Ana senaryonun sabit kimlikleri (ekran görüntüsü ve tarayıcı testleri bu kimliklerle doğrudan açar). */
export const DEMO_STORY = { customerId: 'c8', jobId: 'j43', photoId: 'p3', quoteId: 'q43', measurementId: 'm6' } as const;

/**
 * Örnek fotoğraf kaydının dosyaları. Web demoda gerçek dosyalar (orijinal, önizleme, küçük resim) yazılır ve
 * yolları döner; testlerde yalnızca kayıt yolları kullanılır.
 */
export type DemoPhotoWriter = (p: { photoId: string; jobId: string }) => Promise<Pick<NewPhoto, 'relativePath' | 'width' | 'height' | 'previewPath' | 'thumbnailPath' | 'mimeType' | 'fileSize'>>;

const recordOnlyPhoto: DemoPhotoWriter = async ({ photoId, jobId }) => ({ relativePath: `photos/${jobId}/${photoId}/original.jpg`, ...DEMO_KITCHEN_PHOTO, mimeType: 'image/jpeg' });

const TERMS = 'Fiyatlara söküm, nakliye ve montaj dahildir. Üretim süresi onaydan itibaren 15 iş günüdür.';

const src = (photoId: string, ids: string[], snap: number[]): QuoteItemSource => ({ photoId, measurementIds: ids, mode: 'length', snapshotMm: snap, count: 1, calcQtyMilli: snap[0] });
const it = (description: string, qtyMilli: number, unit: string, unitPrice: number, source: QuoteItemSource | null = null): QuoteItemInput => ({ description, qtyMilli, unit, unitPrice, source });

/** Kurgusal müşteriler. Telefonlar 0500 000 00 xx biçiminde, gerçek abonelere ait değildir. */
const CUSTOMERS = [
  { id: 'c1', name: 'Ayşe Kaya', phone: '0500 000 00 02', district: 'Ataşehir' },
  { id: 'c2', name: 'Şirinevler Çağdaş İç Mimarlık Ltd. Şti.', phone: '0212 000 00 40', district: 'Şişli', type: 'kurumsal' as const },
  { id: 'c3', name: 'Mehmet Öztürk', phone: '0500 000 00 03', district: 'Bahçelievler' },
  { id: 'c4', name: 'Gülşen Çağlayan Değirmencioğlu', phone: '0500 000 00 04', district: 'Beşiktaş' },
  { id: 'c5', name: 'Hasan Demir', phone: '0500 000 00 05', district: 'Üsküdar' },
  { id: 'c6', name: 'Elif Şahin', phone: '0500 000 00 06', district: 'Kadıköy' },
  { id: 'c7', name: 'İbrahim Yılmaz', phone: '0500 000 00 07', district: 'Maltepe' },
  { id: 'c8', name: 'Zeynep Arslan', phone: '0500 000 00 08', district: 'Kadıköy' },
  { id: 'c9', name: 'Kerem Aydın', phone: '0500 000 00 09', district: 'Sarıyer' },
];

interface SeedJob {
  id: string;
  seq: number;
  customerId: string;
  title: string;
  status: JobStatus;
  /** Bugüne göre gün farkı */
  due: number | null;
  paymentDue: number | null;
  /** Bugüne göre montaj günü (yerel 09:00) */
  install: number | null;
  /** İşin oluşturulduğu gün (bugüne göre) */
  created: number;
}

const JOBS: SeedJob[] = [
  { id: 'j30', seq: 30, customerId: 'c7', title: 'Yatak odası takımı', status: 'tamamlandi', due: -18, paymentDue: -15, install: null, created: -72 },
  { id: 'j33', seq: 33, customerId: 'c5', title: 'Antre vestiyer', status: 'tamamlandi', due: -14, paymentDue: -12, install: null, created: -38 },
  { id: 'j35', seq: 35, customerId: 'c2', title: 'Ofis dolapları ve arşiv ünitesi', status: 'montaj_bekliyor', due: 0, paymentDue: 7, install: null, created: -47 },
  { id: 'j38', seq: 38, customerId: 'c3', title: 'Sürgülü gardırop (3 kapaklı)', status: 'uretimde', due: -1, paymentDue: 6, install: null, created: -22 },
  { id: 'j40', seq: 40, customerId: 'c4', title: 'TV ünitesi ve duvar kitaplığı', status: 'onay_bekliyor', due: null, paymentDue: null, install: null, created: -9 },
  { id: 'j41', seq: 41, customerId: 'c1', title: 'Mutfak dolabı yenileme', status: 'onaylandi', due: 23, paymentDue: 23, install: 23, created: -14 },
  { id: 'j42', seq: 42, customerId: 'c6', title: 'Banyo dolabı', status: 'kesif', due: null, paymentDue: null, install: null, created: -2 },
  { id: 'j43', seq: 43, customerId: 'c8', title: 'Mutfak tezgâhı değişimi', status: 'teklif_hazirlandi', due: null, paymentDue: null, install: null, created: -3 },
  { id: 'j44', seq: 44, customerId: 'c9', title: 'Çocuk odası kitaplık', status: 'iptal', due: null, paymentDue: null, install: null, created: -30 },
];

/** Değiştirilebilir saat: her kayıt, hikâyedeki gerçekçi gününde yazılır (teklif günü, oluşturma zamanı). */
function seedClock(now: Date) {
  let current = new Date(now);
  const clock: Clock = { nowIso: () => current.toISOString(), today: () => toDayKey(current) };
  return {
    clock,
    /** Bugünden `days` gün önce/sonra, yerel saatle hh:mm */
    at(days: number, hh = 10, mm = 0) {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      d.setHours(hh, mm, 0, 0);
      current = d;
    },
    reset() {
      current = new Date(now);
    },
  };
}

/** Bugünün planı için yerel saatler: ziyaret saatine göre kaydırılır, gece yarısını geçmez. */
export function todaySlots(now: Date): { doneSurvey: string; install: string; survey: string } {
  const base = Math.min(Math.max(now.getHours(), 8), 18);
  const t = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { doneSurvey: t(base - 2, 30), install: t(base + 1, 0), survey: t(base + 5, 30) };
}

export async function isDemoDatabaseEmpty(ctx: Pick<RepoContext, 'db'>): Promise<boolean> {
  const r = await ctx.db.get<{ n: number }>('SELECT (SELECT count(*) FROM customers) + (SELECT count(*) FROM jobs) + (SELECT count(*) FROM company) AS n');
  return (r?.n ?? 0) === 0;
}

export interface DemoSeedResult {
  seeded: boolean;
  today: DayKey;
}

/**
 * Yalnızca BOŞ veritabanına yazar; dolu veritabanında hiçbir şey yapmaz (ziyaretçinin değişiklikleri ezilmez,
 * ikinci çağrı mükerrer kayıt üretmez). Yarım kalmış bir yükleme demo açılışında algılanır ve veritabanı
 * sıfırlanıp yeniden yüklenir (src/demo/demoStartup.web.ts).
 */
export async function seedDemoData(base: RepoContext, opts: { now?: Date; writePhoto?: DemoPhotoWriter } = {}): Promise<DemoSeedResult> {
  const now = opts.now ?? new Date(base.clock.nowIso());
  const today = toDayKey(now);
  if (!(await isDemoDatabaseEmpty(base))) return { seeded: false, today };
  const writePhoto = opts.writePhoto ?? recordOnlyPhoto;
  const sc = seedClock(now);
  const ctx: RepoContext = { db: base.db, clock: sc.clock };
  const year = now.getFullYear();
  const day = (n: number) => addDays(today, n);
  const jobNo = (seq: number) => `İŞ-${year}-${String(seq).padStart(3, '0')}`;
  const quoteNo = (seq: number) => `TKL-${year}-${String(seq).padStart(4, '0')}`;

  sc.at(-90, 9);
  await saveCompany(ctx, {
    name: 'Yıldız Ahşap & Mobilya',
    owner_name: 'Murat Yıldız',
    phone: '0500 000 00 01',
    email: 'iletisim@ornek-atolye.test',
    address: 'Örnek Sanayi Sitesi 12. Blok No: 4, Başakşehir / İstanbul',
    quote_terms: TERMS,
  });
  for (const c of CUSTOMERS) await createCustomer(ctx, c);
  for (const j of JOBS) {
    sc.at(j.created, 9, 30);
    let installAt: string | null = null;
    if (j.install !== null) {
      const d = new Date(now);
      d.setDate(d.getDate() + j.install);
      d.setHours(9, 0, 0, 0);
      installAt = d.toISOString();
    }
    await createJob(ctx, { id: j.id, no: jobNo(j.seq), customerId: j.customerId, title: j.title, status: j.status, dueDay: j.due === null ? null : day(j.due), paymentDueDay: j.paymentDue === null ? null : day(j.paymentDue), installAt });
  }
  // Numara sayaçları: ziyaretçinin ilk yeni işi İŞ-<yıl>-045, ilk yeni teklifi TKL-<yıl>-0043 olur.
  await ctx.db.run('INSERT OR REPLACE INTO number_sequences (kind, year, last_value) VALUES (?, ?, 44), (?, ?, 42)', ['job', year, 'quote', year]);

  // Gerçek mutfak fotoğrafı (CC0) iki işte: ölçüler orijinal fotoğrafın piksel uzayındadır.
  sc.at(-13, 11);
  await addPhoto(ctx, { id: 'p1', jobId: 'j41', title: 'Mutfak · ön cephe', ...(await writePhoto({ photoId: 'p1', jobId: 'j41' })) });
  sc.at(0, 8, 50);
  await addPhoto(ctx, { id: 'p3', jobId: 'j43', title: 'Mutfak · tezgâh', ...(await writePhoto({ photoId: 'p3', jobId: 'j43' })) });
  const lines: [string, string, number, number, number, number, number, string][] = [
    ['m1', 'p1', 102, 563, 1178, 563, 4200, 'Tezgah boyu'],
    ['m2', 'p1', 154, 580, 154, 785, 900, 'Tezgah yüksekliği'],
    ['m3', 'p1', 179, 171, 1101, 171, 3600, 'Üst dolap hattı'],
    ['m4', 'p1', 1152, 188, 1152, 375, 720, 'Üst dolap yüksekliği'],
    ['m6', 'p3', 102, 563, 1178, 563, 4200, 'Mutfak tezgâhı'],
    ['m7', 'p3', 1024, 431, 1024, 546, 600, 'Tezgâh arası yükseklik'],
  ];
  for (const [id, photoId, x1, y1, x2, y2, valueMm, label] of lines) await saveMeasurement(ctx, { id, photoId, x1, y1, x2, y2, valueMm, unit: 'cm', label });

  // Mutfak dolabı: Rev.1 gönderildi → Rev.2 %5 iskonto ile onaylandı; iç maliyet yalnızca işletme sahibine görünür.
  sc.at(-12, 14);
  const q41items = [
    it('Alt dolap gövde (MDF lake, beyaz)', 4200, 'm', 685000, src('p1', ['m1'], [4200])),
    it('Üst dolap (menteşeli kapak)', 3600, 'm', 540000, src('p1', ['m3'], [3600])),
    it('Çimstone tezgah (2 cm)', 4200, 'm', 425000, src('p1', ['m1'], [4200])),
    it('Blum menteşe & ray seti', 1000, 'set', 630000),
    it('Söküm, nakliye ve montaj', 1000, 'hizmet', 950000),
  ];
  const r1 = await createDraftQuote(ctx, { id: 'q41r1', jobId: 'j41', no: quoteNo(41), items: q41items });
  await sendQuote(ctx, r1.id);
  sc.at(-7, 16);
  const r2 = await reviseQuote(ctx, r1.id);
  await updateDraftPricing(ctx, r2.id, { discount: { type: 'pct', bp: 500 }, vatBp: 2000, depositBp: 3000 });
  await saveQuoteCosts(ctx, r2.id, { material: 3_890_000, labor: 960_000, transport: 180_000, other: 210_000 }, 'Çimstone tedarikçi fiyatı ay sonuna kadar sabit.');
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
  sc.at(-6, 11);
  await approveQuote(ctx, r2.id);

  const approved: [string, string, number, number, QuoteItemInput[]][] = [
    ['q30', 'j30', 30, -70, [it('Yatak odası takımı', 1000, 'takım', 9200000), it('Montaj', 1000, 'hizmet', 1000000)]],
    ['q33', 'j33', 33, -35, [it('Antre vestiyer (aynalı)', 1000, 'adet', 1600000)]],
    ['q35', 'j35', 35, -45, [it('Ofis dolabı (ceviz kaplama)', 12000, 'adet', 1120000), it('Arşiv ünitesi', 6000, 'adet', 537500), it('Montaj', 1000, 'hizmet', 1200000)]],
    ['q38', 'j38', 38, -20, [it('Sürgülü gardırop, 3 kapaklı (ayna + lake)', 2400, 'm', 1450000), it('Montaj', 1000, 'hizmet', 420000)]],
  ];
  for (const [id, jobId, seq, at, items] of approved) {
    sc.at(at, 15);
    await createDraftQuote(ctx, { id, jobId, no: quoteNo(seq), items });
    if (id === 'q35') await saveQuoteCosts(ctx, 'q35', { material: 15_900_000, labor: 2_400_000, transport: 350_000, other: 0 });
    sc.at(at + 1, 10);
    await approveQuote(ctx, id);
  }

  sc.at(-5, 13);
  await createDraftQuote(ctx, {
    id: 'q40',
    jobId: 'j40',
    no: quoteNo(40),
    items: [it('TV ünitesi (asma, 240 cm)', 1000, 'adet', 1850000), it('Duvar kitaplığı', 2700, 'm', 480000), it('Montaj', 1000, 'hizmet', 54000)],
  });
  sc.at(-3, 10);
  await sendQuote(ctx, 'q40');

  // Ana senaryo: bugün yerinde alınan 420 cm ölçüden hazırlanmış TASLAK teklif.
  sc.at(0, 9, 10);
  await createDraftQuote(ctx, {
    id: DEMO_STORY.quoteId,
    jobId: DEMO_STORY.jobId,
    no: quoteNo(42),
    items: [it('Mutfak tezgâhı (çimstone)', 4200, 'm', 350000, src('p3', ['m6'], [4200])), it('Söküm ve montaj', 1000, 'hizmet', 450000)],
  });
  await saveQuoteCosts(ctx, DEMO_STORY.quoteId, { material: 980_000, labor: 300_000, transport: 60_000, other: 0 }, 'Plaka tedarikçiden teyit edildi.');

  // Tahsilatlar: kapora, ara ödeme ve son ödeme. Antre vestiyerde kalan bakiye vadesi geçmiş (gecikmiş ödeme).
  const pays: [string, string, number, number, 'kapora' | 'ara' | 'kalan', 'havale' | 'nakit' | 'kart'][] = [
    ['pay1', 'j41', -4, 3000000, 'kapora', 'havale'],
    ['pay2', 'j35', -42, 7500000, 'kapora', 'havale'],
    ['pay3', 'j35', -7, 7500000, 'ara', 'havale'],
    ['pay4', 'j38', -13, 2000000, 'kapora', 'nakit'],
    ['pay5', 'j33', -26, 1495000, 'ara', 'nakit'],
    ['pay6', 'j30', -63, 6100000, 'kapora', 'havale'],
    ['pay7', 'j30', -15, 6140000, 'kalan', 'kart'],
  ];
  for (const [id, jobId, at, amount, kind, method] of pays) {
    sc.at(at, 12);
    await addPayment(ctx, { id, requestId: `demo-${id}`, jobId, day: day(at), amount, kind, method });
  }

  // Bugünün planı: sabah keşfi tamamlandı (Zeynep Arslan), ardından montaj ve öğleden sonra keşif.
  const slots = todaySlots(now);
  sc.at(0, 9, 5);
  const done = await planEvent(ctx, { jobId: DEMO_STORY.jobId, kind: 'kesif', day: today, time: slots.doneSurvey, note: 'Tezgâh ölçüsü yerinde alındı' });
  await completeEvent(ctx, done.id);
  await planEvent(ctx, { jobId: 'j35', kind: 'montaj', day: today, time: slots.install, note: 'Arşiv ünitesi dahil' });
  await planEvent(ctx, { jobId: 'j42', kind: 'kesif', day: today, time: slots.survey });
  await planEvent(ctx, { jobId: 'j38', kind: 'montaj', day: day(4), time: '10:00' });
  sc.reset();
  return { seeded: true, today };
}
