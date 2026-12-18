/**
 * Finansal doğruluk: uygulamanın finans motoru BAĞIMSIZ bir hesaplayıcıyla karşılaştırılır.
 *
 * Beklenen değerler bu dosyadaki BigInt tabanlı “oracle” ile hesaplanır; uygulamanın mulDivHalfUp / calcQuote /
 * jobFinance fonksiyonları beklenen değer için KULLANILMAZ. Her senaryoda aynı tutar 6 okuma yolundan alınır ve
 * birbirleriyle tutarlı olmalıdır: teklif detayı, PDF/müşteri görünümü, iş detayı, müşteri bakiyesi, finans, ana sayfa.
 * Gerçek SQLite motoru (node:sqlite).
 */
import type { Discount } from '../domain/quotes/quote';
import { fixedClock } from '../utils/clock';
import { migrate } from './migrations';
import type { RepoContext } from './repositories/context';
import { createCustomer, createJob } from './repositories/core';
import { dashboardSummary, financeOverview, getJobFinance } from './repositories/finance';
import { addPayment, paymentHistoryPage, recordPayment, refundPayment, voidPayment } from './repositories/payments';
import { getQuoteDetail } from './repositories/quoteDetail';
import { approveQuote, createDraftQuote, getQuoteDocument, replaceDraftItems, reviseQuote, saveQuoteCosts, sendQuote } from './repositories/quotes';
import { getCustomerDetail, getJobDetail, listJobSummaries } from './repositories/views';
import { createTestDatabase } from './testing/nodeDriver';

const TODAY = '2026-12-16';
let ctx: RepoContext;
let close: () => void = () => undefined;
beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
});
afterEach(() => close());

// ------------------------------------------------------------------ bağımsız hesaplayıcı (oracle)

/** a×b/d, yarım yukarı (pozitif sayılar), BigInt ile — uygulamanın kodundan bağımsız. */
function roundDiv(a: bigint, d: bigint): bigint {
  return (a * 2n + d) / (2n * d);
}
interface OItem {
  qtyMicro: number;
  unitPrice: number;
}
function oracleQuote(items: OItem[], discount: Discount, vatBp: number, depositBp: number) {
  const lines = items.map((i) => roundDiv(BigInt(i.qtyMicro) * BigInt(i.unitPrice), 1_000_000n));
  const subtotal = lines.reduce((a, b) => a + b, 0n);
  let disc = 0n;
  if (discount?.type === 'pct') disc = roundDiv(subtotal * BigInt(discount.bp), 10_000n);
  if (discount?.type === 'amount') disc = BigInt(discount.kurus) > subtotal ? subtotal : BigInt(discount.kurus);
  const taxBase = subtotal - disc;
  const vat = roundDiv(taxBase * BigInt(vatBp), 10_000n);
  const grand = taxBase + vat;
  const deposit = roundDiv(grand * BigInt(depositBp), 10_000n);
  return { subtotal: Number(subtotal), discount: Number(disc), taxBase: Number(taxBase), vat: Number(vat), grandTotal: Number(grand), depositRequested: Number(deposit) };
}

interface OPay {
  id: string;
  amount: number;
  refund: boolean;
  refundOf: string | null;
  voided: boolean;
}
function oracleBalance(grand: number | null, pays: OPay[]) {
  const live = pays.filter((p) => !p.voided);
  const net = live.reduce((a, p) => a + (p.refund ? -p.amount : p.amount), 0);
  if (grand === null) return { net, remaining: 0, overpayment: 0 };
  return { net, remaining: Math.max(0, grand - net), overpayment: Math.max(0, net - grand) };
}
const refundableO = (pays: OPay[], id: string) => {
  const p = pays.find((x) => x.id === id);
  if (!p || p.voided || p.refund) return 0;
  return p.amount - pays.filter((r) => r.refundOf === id && !r.voided).reduce((a, r) => a + r.amount, 0);
};

/** Deterministik sözde rastgele (mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ yardımcılar

let seq = 0;
async function jobWithQuote(items: OItem[], discount: Discount, vatBp: number, depositBp: number, customerId?: string) {
  seq++;
  const cid = customerId ?? (await createCustomer(ctx, { id: `c${seq}`, name: `Müşteri ${seq}` }));
  const { id: jobId } = await createJob(ctx, { id: `j${seq}`, customerId: cid, title: `İş ${seq}` });
  const { id: quoteId } = await createDraftQuote(ctx, {
    jobId,
    items: items.map((i, k) => ({ description: `Kalem ${k + 1}`, qtyMilli: Math.round(i.qtyMicro / 1000), qtyMicro: i.qtyMicro, unit: 'm²', unitPrice: i.unitPrice })),
    discount,
    vatBp,
    depositBp,
  });
  return { customerId: cid, jobId, quoteId };
}

async function pay(jobId: string, amount: number, kind: 'kapora' | 'ara' | 'kalan' = 'ara') {
  const { finance } = await getJobFinance(ctx, jobId);
  const r = await recordPayment(ctx, { jobId, requestId: `rq${++seq}`, kind, method: 'nakit', amount, day: TODAY, seen: { total: finance.total, netCollected: finance.netCollected }, confirmOverpayment: true });
  return r.id;
}
async function refund(jobId: string, paymentId: string, amount: number) {
  const { finance } = await getJobFinance(ctx, jobId);
  const r = await refundPayment(ctx, { paymentId, requestId: `rf${++seq}`, method: 'nakit', amount, day: TODAY, seen: { total: finance.total, netCollected: finance.netCollected } });
  return r.id;
}

/** 6 okuma yolu da aynı sonucu vermeli. */
async function expectConsistent(o: { jobId: string; quoteId: string; customerId: string; expectQuote: ReturnType<typeof oracleQuote>; grand: number | null; pays: OPay[] }) {
  const b = oracleBalance(o.grand, o.pays);
  // 1) teklif detayı
  const qd = await getQuoteDetail(ctx, o.quoteId);
  expect(qd?.totals).toMatchObject(o.expectQuote);
  // 2) PDF / müşteri görünümü
  const doc = await getQuoteDocument(ctx, o.quoteId);
  expect({ subtotal: doc?.view.subtotal, discount: doc?.view.discount, vat: doc?.view.vat, grandTotal: doc?.view.grandTotal, depositRequested: doc?.view.depositRequested }).toEqual({
    subtotal: o.expectQuote.subtotal,
    discount: o.expectQuote.discount,
    vat: o.expectQuote.vat,
    grandTotal: o.expectQuote.grandTotal,
    depositRequested: o.expectQuote.depositRequested,
  });
  // 3) iş bakiyesi (iş detayı + iş listesi)
  const jd = await getJobDetail(ctx, o.jobId, TODAY);
  expect({ net: jd?.finance.finance.netCollected, remaining: jd?.finance.finance.remaining, overpayment: jd?.finance.finance.overpayment }).toEqual(b);
  const list = await listJobSummaries(ctx, { search: '', filter: 'all', today: TODAY });
  const row = list.rows.find((r) => r.id === o.jobId);
  if (row) expect(row.remaining).toBe(b.remaining);
  // 4) müşteri bakiyesi
  const cd = await getCustomerDetail(ctx, o.customerId, TODAY);
  expect(cd?.openBalance).toBe(b.remaining);
  // 5) finans + 6) ana sayfa (aynı okuma, ayrı giriş noktası)
  const fo = await financeOverview(ctx, TODAY);
  const rec = fo.receivables.find((r) => r.jobId === o.jobId);
  expect(rec?.remaining ?? 0).toBe(b.remaining);
  const ds = await dashboardSummary(ctx, TODAY);
  expect(ds.receivablesTotal).toBe(fo.summary.receivablesTotal);
  return b;
}

// ------------------------------------------------------------------ referans değerler

describe('referans değerler (bağımsız hesap)', () => {
  test('93.320,40 genel toplam · %30 kapora 27.996,12 · 30.000 alındı · kalan 63.320,40', async () => {
    const items = [{ qtyMicro: 1_000_000, unitPrice: 7_776_700 }];
    const e = oracleQuote(items, null, 2000, 3000);
    expect(e.grandTotal).toBe(9_332_040);
    expect(e.depositRequested).toBe(2_799_612);
    const j = await jobWithQuote(items, null, 2000, 3000);
    await approveQuote(ctx, j.quoteId);
    const pays: OPay[] = [{ id: await pay(j.jobId, 3_000_000, 'kapora'), amount: 3_000_000, refund: false, refundOf: null, voided: false }];
    const b = await expectConsistent({ ...j, expectQuote: e, grand: e.grandTotal, pays });
    expect(b.remaining).toBe(6_332_040);
  });

  test('0,699678 m² × 10.000 ₺ = 6.996,78 ₺ (erken yuvarlama yok)', async () => {
    const e = oracleQuote([{ qtyMicro: 699_678, unitPrice: 1_000_000 }], null, 0, 0);
    expect(e.grandTotal).toBe(699_678);
    const j = await jobWithQuote([{ qtyMicro: 699_678, unitPrice: 1_000_000 }], null, 0, 0);
    await expectConsistent({ ...j, expectQuote: e, grand: null, pays: [] });
  });
});

describe('sınır senaryoları', () => {
  const cases: { name: string; items: OItem[]; discount: Discount; vat: number; dep: number }[] = [
    { name: '0,01 ₺ tek kalem, %20 KDV (KDV 0,002 → 0)', items: [{ qtyMicro: 1_000_000, unitPrice: 1 }], discount: null, vat: 2000, dep: 0 },
    { name: 'yarım kuruş sınırı yukarı yuvarlanır', items: [{ qtyMicro: 500_000, unitPrice: 1 }, { qtyMicro: 1_500_000, unitPrice: 3 }], discount: null, vat: 0, dep: 0 },
    { name: 'büyük tutar (999.999.999,99 ₺) + %20 KDV', items: [{ qtyMicro: 1_000_000, unitPrice: 99_999_999_999 }], discount: null, vat: 2000, dep: 5000 },
    { name: '6 ondalıklı m² çok kalem', items: Array.from({ length: 60 }, (_, i) => ({ qtyMicro: 123_457 + i * 7_919, unitPrice: 33_333 + i })), discount: null, vat: 1000, dep: 2500 },
    { name: 'yüzdesel iskonto %12,5', items: [{ qtyMicro: 2_345_678, unitPrice: 459_999 }], discount: { type: 'pct', bp: 1250 }, vat: 2000, dep: 3000 },
    { name: 'sabit iskonto', items: [{ qtyMicro: 3_000_000, unitPrice: 100_001 }], discount: { type: 'amount', kurus: 12_345 }, vat: 100, dep: 0 },
    { name: '%100 iskonto → 0 ₺', items: [{ qtyMicro: 1_000_000, unitPrice: 500_000 }], discount: { type: 'pct', bp: 10000 }, vat: 2000, dep: 3000 },
    { name: 'KDV yok', items: [{ qtyMicro: 7_250_000, unitPrice: 85_050 }], discount: null, vat: 0, dep: 1000 },
    { name: '%1 KDV', items: [{ qtyMicro: 1_333_333, unitPrice: 99_999 }], discount: null, vat: 100, dep: 0 },
    { name: '%10 KDV', items: [{ qtyMicro: 1_333_333, unitPrice: 99_999 }], discount: null, vat: 1000, dep: 0 },
  ];
  test.each(cases)('$name', async (c) => {
    const e = oracleQuote(c.items, c.discount, c.vat, c.dep);
    const j = await jobWithQuote(c.items, c.discount, c.vat, c.dep);
    await expectConsistent({ ...j, expectQuote: e, grand: null, pays: [] });
    await sendQuote(ctx, j.quoteId);
    await expectConsistent({ ...j, expectQuote: e, grand: null, pays: [] }); // gönderilmiş: alacak değil (F7)
    await approveQuote(ctx, j.quoteId);
    await expectConsistent({ ...j, expectQuote: e, grand: e.grandTotal, pays: [] });
  });

  test('kapora yok / eksik / fazla; kısmi, tam, fazla ödeme; kısmi ve tam iade; iptal', async () => {
    const items = [{ qtyMicro: 1_000_000, unitPrice: 1_000_000 }]; // 10.000 ₺, %20 KDV → 12.000 ₺, %30 kapora → 3.600 ₺
    const e = oracleQuote(items, null, 2000, 3000);
    const j = await jobWithQuote(items, null, 2000, 3000);
    await approveQuote(ctx, j.quoteId);
    const pays: OPay[] = [];
    const check = () => expectConsistent({ ...j, expectQuote: e, grand: e.grandTotal, pays });
    expect((await check()).remaining).toBe(1_200_000); // kapora yok
    pays.push({ id: await pay(j.jobId, 200_000, 'kapora'), amount: 200_000, refund: false, refundOf: null, voided: false }); // eksik kapora
    expect((await check()).remaining).toBe(1_000_000);
    pays.push({ id: await pay(j.jobId, 300_000, 'kapora'), amount: 300_000, refund: false, refundOf: null, voided: false }); // toplam 5.000 > 3.600: fazla kapora
    expect((await check()).remaining).toBe(700_000);
    pays.push({ id: await pay(j.jobId, 700_000, 'kalan'), amount: 700_000, refund: false, refundOf: null, voided: false }); // tam ödeme
    expect(await check()).toEqual({ net: 1_200_000, remaining: 0, overpayment: 0 });
    pays.push({ id: await pay(j.jobId, 50_001), amount: 50_001, refund: false, refundOf: null, voided: false }); // fazla ödeme
    expect((await check()).overpayment).toBe(50_001);
    const rf = await refund(j.jobId, pays[3].id, 50_001); // fazla ödemenin tam iadesi
    pays.push({ id: rf, amount: 50_001, refund: true, refundOf: pays[3].id, voided: false });
    expect(await check()).toEqual({ net: 1_200_000, remaining: 0, overpayment: 0 });
    const rf2 = await refund(j.jobId, pays[0].id, 12_345); // kısmi iade
    pays.push({ id: rf2, amount: 12_345, refund: true, refundOf: pays[0].id, voided: false });
    expect((await check()).remaining).toBe(12_345);
    await voidPayment(ctx, rf2, 'yanlış iade'); // iadenin iptali
    pays[5].voided = true;
    expect((await check()).remaining).toBe(0);
    // iade edilebilir tutar aşılamaz
    await expect(refund(j.jobId, pays[0].id, refundableO(pays, pays[0].id) + 1)).rejects.toMatchObject({ code: 'REFUND_EXCEEDS' });
  });

  test('birden fazla revizyon: yeni revizyon onaylanana kadar eski onaylı toplam geçerli', async () => {
    const v1 = [{ qtyMicro: 2_000_000, unitPrice: 400_000 }];
    const e1 = oracleQuote(v1, null, 2000, 0);
    const j = await jobWithQuote(v1, null, 2000, 0);
    await approveQuote(ctx, j.quoteId);
    const pays: OPay[] = [{ id: await pay(j.jobId, 500_000), amount: 500_000, refund: false, refundOf: null, voided: false }];
    const r2 = await reviseQuote(ctx, j.quoteId);
    const v2 = [...v1, { qtyMicro: 1_250_000, unitPrice: 123_456 }];
    await replaceDraftItems(ctx, r2.id, v2.map((i) => ({ description: 'x', qtyMilli: Math.round(i.qtyMicro / 1000), qtyMicro: i.qtyMicro, unit: 'm²', unitPrice: i.unitPrice })));
    const e2 = oracleQuote(v2, null, 2000, 0);
    // taslak revizyon alacağı değiştirmez
    expect((await getJobFinance(ctx, j.jobId)).finance.remaining).toBe(e1.grandTotal - 500_000);
    await approveQuote(ctx, r2.id);
    const r3 = await reviseQuote(ctx, r2.id);
    await approveQuote(ctx, r3.id); // üçüncü revizyon (aynı kalemler)
    await expectConsistent({ ...j, quoteId: r3.id, expectQuote: e2, grand: e2.grandTotal, pays });
  });

  test('iç maliyet: negatif kâr, sıfır maliyet, eksik maliyet (kesin kâr gösterilmez)', async () => {
    const items = [{ qtyMicro: 1_000_000, unitPrice: 1_000_000 }];
    const e = oracleQuote(items, { type: 'pct', bp: 1000 }, 2000, 0); // matrah 9.000 ₺
    const j = await jobWithQuote(items, { type: 'pct', bp: 1000 }, 2000, 0);
    await saveQuoteCosts(ctx, j.quoteId, { material: 800_000, labor: 200_000, transport: 0, other: 0 });
    let c = (await getQuoteDetail(ctx, j.quoteId))?.cost;
    expect(c).toMatchObject({ completeness: 'complete', totalCost: 1_000_000, profit: e.taxBase - 1_000_000, loss: true });
    await saveQuoteCosts(ctx, j.quoteId, { material: 0, labor: 0, transport: 0, other: 0 });
    c = (await getQuoteDetail(ctx, j.quoteId))?.cost;
    expect(c).toMatchObject({ completeness: 'complete', totalCost: 0, profit: e.taxBase, markupBp: null, loss: false });
    await saveQuoteCosts(ctx, j.quoteId, { material: 300_000, labor: null, transport: null, other: null });
    c = (await getQuoteDetail(ctx, j.quoteId))?.cost;
    expect(c).toMatchObject({ completeness: 'partial', marginBp: null, markupBp: null });
    // iç maliyet müşteri görünümüne (PDF) girmez
    const doc = await getQuoteDocument(ctx, j.quoteId);
    expect(JSON.stringify(doc?.view)).not.toMatch(/material|labor|300000|Malzeme/);
  });
});

describe('deterministik rastgele işlem dizileri (invariant)', () => {
  test('40 iş × rastgele kalem/iskonto/KDV/kapora ve 12 tahsilat-iade-iptal işlemi: 6 okuma yolu oracle ile aynı', async () => {
    const r = rng(15_2026);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const vats = [0, 100, 1000, 2000];
    let checked = 0;
    for (let n = 0; n < 40; n++) {
      const items = Array.from({ length: int(1, 25) }, () => ({ qtyMicro: int(1, 60_000_000), unitPrice: int(0, 2_500_000) }));
      const d = int(0, 2);
      const discount: Discount = d === 0 ? null : d === 1 ? { type: 'pct', bp: int(0, 10000) } : { type: 'amount', kurus: int(0, 5_000_000) };
      const vatBp = vats[int(0, 3)];
      const depBp = int(0, 10000);
      const exp = oracleQuote(items, discount, vatBp, depBp);
      const j = await jobWithQuote(items, discount, vatBp, depBp);
      await approveQuote(ctx, j.quoteId);
      const pays: OPay[] = [];
      for (let k = 0; k < 12; k++) {
        const op = int(0, 9);
        if (op <= 5 || pays.length === 0) {
          const amount = int(1, Math.max(1, Math.ceil(exp.grandTotal / 3) || 100_000));
          pays.push({ id: await pay(j.jobId, amount), amount, refund: false, refundOf: null, voided: false });
        } else if (op <= 7) {
          const target = pays.filter((p) => !p.refund && !p.voided)[int(0, 5) % Math.max(1, pays.filter((p) => !p.refund && !p.voided).length)];
          if (!target) continue;
          const can = refundableO(pays, target.id);
          const amount = int(1, can + 2); // bazen sınırı aşar
          if (amount > can) {
            await expect(refund(j.jobId, target.id, amount)).rejects.toMatchObject({ code: 'REFUND_EXCEEDS' });
          } else {
            pays.push({ id: await refund(j.jobId, target.id, amount), amount, refund: true, refundOf: target.id, voided: false });
          }
        } else {
          const target = pays[int(0, pays.length - 1)];
          const before = oracleBalance(exp.grandTotal, pays).net;
          const hasRefunds = !target.refund && pays.some((x) => x.refundOf === target.id && !x.voided);
          const negative = !target.refund && before - target.amount < 0;
          const res = voidPayment(ctx, target.id, 'test');
          if (target.voided) await expect(res).resolves.toEqual({ alreadyVoided: true });
          else if (hasRefunds || negative) await expect(res).rejects.toMatchObject({ code: hasRefunds ? 'HAS_REFUNDS' : 'INVALID' });
          else {
            await expect(res).resolves.toEqual({ alreadyVoided: false });
            target.voided = true;
          }
        }
        const b = oracleBalance(exp.grandTotal, pays);
        expect(b.net).toBeGreaterThanOrEqual(0); // iade/iptal net tahsilatı eksiye düşüremez
        expect(b.remaining * b.overpayment).toBe(0);
      }
      await expectConsistent({ ...j, expectQuote: exp, grand: exp.grandTotal, pays });
      checked++;
    }
    expect(checked).toBe(40);
    // tüm alacakların toplamı: oracle ile aynı
    const fo = await financeOverview(ctx, TODAY);
    expect(fo.summary.receivablesTotal).toBe(fo.receivables.reduce((a, x) => a + x.remaining, 0));
  });
});

describe('tahsilat geçmişi sayfalama', () => {
  test('liste sınırı ayın ortasına düşse de ay toplamı o ayın TÜM hareketlerinden', async () => {
    const items = [{ qtyMicro: 1_000_000, unitPrice: 100_000_000 }];
    const j = await jobWithQuote(items, null, 0, 0);
    await approveQuote(ctx, j.quoteId);
    // Kasım: 5 × 1.000 ₺ ; Aralık: 3 × 2.000 ₺ (biri iptal) + 1 iade 500 ₺
    for (let i = 0; i < 5; i++) await addPayment(ctx, { jobId: j.jobId, requestId: `k${i}`, kind: 'ara', method: 'nakit', amount: 100_000, day: `2026-11-1${i}` });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await addPayment(ctx, { jobId: j.jobId, requestId: `a${i}`, kind: 'ara', method: 'nakit', amount: 200_000, day: `2026-12-0${i + 1}` })).id);
    await voidPayment(ctx, ids[2], 'hatalı');
    await refund(j.jobId, ids[0], 50_000);
    const page = await paymentHistoryPage(ctx, 6); // Aralık 4 kayıt + Kasım'dan yalnızca 2
    expect(page.hasMore).toBe(true);
    expect(page.rows).toHaveLength(6);
    expect(page.monthNet).toEqual({ '2026-12': 2 * 200_000 - 50_000, '2026-11': 5 * 100_000 });
    const all = await paymentHistoryPage(ctx, 100);
    expect(all.hasMore).toBe(false);
    expect(all.monthNet['2026-11']).toBe(page.monthNet['2026-11']);
    // ana sayfa/finans “bu ay” ile aynı
    expect((await dashboardSummary(ctx, TODAY)).monthCollected).toBe(page.monthNet['2026-12']);
  });
});
