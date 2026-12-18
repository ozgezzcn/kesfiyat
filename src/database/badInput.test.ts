/**
 * Kötü kullanım ve uç girdiler (keşif testleri). Gerçek SQLite + gerçek PDF HTML üretimi.
 * Hedef: veri kaybı yok, çift kayıt yok, sessiz yanlış hesap yok, müşteri belgesinde HTML enjeksiyonu yok.
 */
import { parseMoney } from '../domain/money/money';
import { renderQuoteHtml } from '../domain/quotes/quoteDocument';
import { fixedClock } from '../utils/clock';
import { migrate } from './migrations';
import type { RepoContext } from './repositories/context';
import { createCustomer, createJob, findCustomersByPhone, getCustomer, saveCompany } from './repositories/core';
import { getJobFinance } from './repositories/finance';
import { recordPayment, voidPayment } from './repositories/payments';
import { addManualItem, approveQuote, createDraftQuote, getQuoteDocument } from './repositories/quotes';
import { createTestDatabase } from './testing/nodeDriver';

let ctx: RepoContext;
let close: () => void = () => undefined;
beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
});
afterEach(() => close());
const count = async (sql: string) => (await ctx.db.get<{ n: number }>(sql))?.n ?? 0;
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e as { code?: string }).code ?? (e as Error).message);

test('yalnızca boşluk/sekme/satır sonu içeren ad ve iş başlığı reddedilir; kayıt oluşmaz', async () => {
  for (const name of ['', '   ', '\t\n ', '\u00a0\u00a0', '\u200b'] ) expect(await code(createCustomer(ctx, { name }))).toBe('INVALID');
  await createCustomer(ctx, { id: 'c', name: 'Ali' });
  expect(await code(createJob(ctx, { customerId: 'c', title: ' \n\t ' }))).toBe('INVALID');
  expect(await count('SELECT count(*) AS n FROM customers')).toBe(1);
  expect(await count('SELECT count(*) AS n FROM jobs')).toBe(0);
});

test('Türkçe karakter, emoji, HTML ve çok uzun metin: olduğu gibi saklanır; iç boşluklar sadeleşir', async () => {
  const name = '  Şükrü   Öztürk-İğdır 🛠️ <b>&"\'  ';
  await createCustomer(ctx, { id: 'c', name, address: 'Çarşı Mah. 1/2 <script>alert(1)</script>' });
  const c = await getCustomer(ctx, 'c');
  expect(c?.name).toBe('Şükrü Öztürk-İğdır 🛠️ <b>&"\'');
  expect(c?.address).toContain('<script>');
  const long = 'Çok uzun adres '.repeat(300);
  await createCustomer(ctx, { id: 'c2', name: 'Uzun', address: long });
  expect((await getCustomer(ctx, 'c2'))?.address).toBe(long.trim());
});

test('aynı ad serbest; aynı telefon farklı biçimlerde de mükerrer olarak bulunur', async () => {
  await createCustomer(ctx, { id: 'a', name: 'Ayşe Kaya', phone: '0500 000 00 01' });
  await createCustomer(ctx, { id: 'b', name: 'Ayşe Kaya', phone: '+90 (500) 000-00-01' });
  for (const p of ['05000000001', '5000000001', '+905000000001', '0090 500 000 00 01', '(0500) 000 00 01']) {
    expect((await findCustomersByPhone(ctx, p)).map((x) => x.id)).toEqual(['a', 'b']);
  }
  expect(await findCustomersByPhone(ctx, '0532')).toEqual([]); // kısa giriş: yanlış eşleşme yok
});

test('virgül ve noktalı fiyat girişi: belirsiz biçim sessizce yanlış sayıya dönmez', () => {
  const v = (s: string) => {
    const r = parseMoney(s);
    return r.ok ? r.value : r.error;
  };
  expect(v('93.320,40')).toBe(9_332_040);
  expect(v('93320,40')).toBe(9_332_040);
  expect(v('6850.5')).toBe(685_050); // sayısal klavyenin ondalık noktası
  expect(v('1.250')).toBe(125_000); // binlik
  expect(v('₺ 1.250,00')).toBe(125_000);
  expect(v('1,234.56')).toBe('invalid'); // İngilizce biçim sessizce 1,23 olmaz
  expect(v('12.34.5')).toBe('invalid');
  expect(v('0,005')).toBe('too-many-decimals');
  expect(v('-5')).toBe('negative');
  expect(v('9999999999999')).toBe('too-large');
});

test('gelecek tarihli / geçersiz tarihli tahsilat reddedilir; aynı istek tekrarında çift kayıt yok', async () => {
  await createCustomer(ctx, { id: 'c', name: 'Ali' });
  await createJob(ctx, { id: 'j', customerId: 'c', title: 'İş' });
  const q = await createDraftQuote(ctx, { jobId: 'j', items: [{ description: 'x', qtyMilli: 1000, qtyMicro: 1_000_000, unit: 'adet', unitPrice: 100_000 }], vatBp: 0 });
  await approveQuote(ctx, q.id);
  const base = { jobId: 'j', kind: 'ara' as const, method: 'nakit' as const, amount: 10_000, seen: { total: 100_000, netCollected: 0 }, confirmOverpayment: false };
  expect(await code(recordPayment(ctx, { ...base, requestId: 'r0', day: '2026-12-17' }))).not.toBe('OK');
  expect(await code(recordPayment(ctx, { ...base, requestId: 'r0', day: '2026-02-30' }))).not.toBe('OK');
  // çift dokunuş / ağ yok yeniden deneme: aynı requestId
  const [a, b] = await Promise.all([recordPayment(ctx, { ...base, requestId: 'r1', day: '2026-12-16' }), recordPayment(ctx, { ...base, requestId: 'r1', day: '2026-12-16' })]);
  expect(a.id).toBe(b.id);
  expect(await count('SELECT count(*) AS n FROM payments')).toBe(1);
  // bakiye değişmişken eski ekrandan kayıt: sessizce kaydedilmez (STALE)
  expect(await code(recordPayment(ctx, { ...base, requestId: 'r2', day: '2026-12-16' }))).toBe('STALE');
  // iptal: gerekçesiz olmaz; ikinci kez iptal etkisiz
  expect(await code(voidPayment(ctx, a.id, '   '))).toBe('INVALID');
  await voidPayment(ctx, a.id, 'yanlış');
  expect(await voidPayment(ctx, a.id, 'yanlış')).toEqual({ alreadyVoided: true });
  expect((await getJobFinance(ctx, 'j')).finance.remaining).toBe(100_000);
});

test('müşteri belgesi (PDF HTML): kullanıcı metinleri kaçışlanır, Türkçe/emoji korunur', async () => {
  await saveCompany(ctx, { name: 'Usta <img src=x onerror=alert(1)> & Oğulları' });
  await createCustomer(ctx, { id: 'c', name: 'Gül "Çiçek" </td><script>x()</script>' });
  await createJob(ctx, { id: 'j', customerId: 'c', title: 'Tezgâh 🪚' });
  const q = await createDraftQuote(ctx, { jobId: 'j', vatBp: 2000 });
  await addManualItem(ctx, q.id, { description: 'Kesim <b>işçiliği</b> & montaj 🛠️', unit: 'hizmet', qtyMicro: 1_000_000, unitPrice: 150_000 });
  const doc = await getQuoteDocument(ctx, q.id);
  const html = renderQuoteHtml(doc?.view as NonNullable<typeof doc>['view']);
  expect(html).not.toMatch(/<script>x\(\)<\/script>|<img src=x|<b>işçiliği<\/b>/);
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('Kesim &lt;b&gt;işçiliği&lt;/b&gt; &amp; montaj 🛠️');
  expect(html).toContain('Gül &quot;Çiçek&quot;');
  expect(html).not.toMatch(/<script\b/i);
});

test('görünmez karakterli firma adı reddedilir (firma adı zorunlu)', async () => {
  expect(await code(saveCompany(ctx, { name: '​ ﻿' }))).toBe('INVALID');
  await saveCompany(ctx, { name: ' ​Usta  Ali ' });
  expect((await ctx.db.get<{ name: string }>('SELECT name FROM company'))?.name).toBe('Usta Ali');
});
