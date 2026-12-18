// Örnek teklif PDF'leri: ÜRETİM şablonu (src/domain/quotes/quoteDocument.ts → renderQuoteHtml) Chromium ile A4 PDF'e basılır.
// Native uygulamada aynı HTML expo-print (iOS WKWebView / Android WebView yazdırma) ile PDF olur; motor farkı raporlanır.
// Örnek veriler KURGUSALDIR ve yalnızca bu betikte yaşar (uygulama paketine girmez).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { pageTextStats } from './pdfPages.mjs';
import './ts-loader.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const domain = (p) => import(pathToFileURL(path.join(ROOT, 'src/domain', p)).href);

// Gizlilik işaretleri: iç maliyet ve iç not. Hiçbir müşteri çıktısında görünmemeli.
const SECRET_COST = 7_319_543; // 73.195,43 ₺
const SECRET_NOTE = 'GIZLI-IC-NOT-7731';

const company = (logo) => ({
  name: 'Yıldız Ahşap & Mobilya',
  ownerName: 'Murat Yıldız',
  phone: '0500 000 00 01',
  email: 'iletisim@ornek-atolye.test',
  address: 'Örnek Sanayi Sitesi 12. Blok No: 4, Başakşehir / İstanbul',
  taxOffice: 'İkitelli',
  taxNo: '1234567890',
  iban: 'TR33 0006 1005 1978 6457 8413 26',
  logo,
});
const it = (description, qtyMilli, unit, unitPrice, qtyMicro) => ({ description, qtyMilli, unit, unitPrice, ...(qtyMicro ? { qtyMicro } : {}) });
const Q41 = [
  it('Alt dolap gövde (MDF lake, beyaz)', 4200, 'm', 685000),
  it('Üst dolap (menteşeli kapak)', 3600, 'm', 540000),
  it('Çimstone tezgah (2 cm)', 4200, 'm', 425000),
  it('Blum menteşe & ray seti', 1000, 'set', 630000),
  it('Söküm, nakliye ve montaj', 1000, 'hizmet', 950000),
];
// Kök neden: önceki fikstür burada SABİT "%30 kapora" yazıyordu ve kapora oranı farklı
// örneklere de kopyalanıyordu. Kapora cümlesi artık üretim şablonunda teklifin gerçek oranından üretilir;
// kullanıcı metni (ödeme koşulları) oran içermez.
const TERMS = 'Bakiye teslimatta nakit veya havale ile ödenir.';
const base = (logo) => ({
  no: 'TKL-2026-0041',
  revision: 1,
  date: '2026-12-14',
  validUntil: '2026-12-28',
  customerName: 'Ayşe Kaya',
  customer: { name: 'Ayşe Kaya', phone: '0500 000 00 14', address: 'Caferağa Mah. Moda Cad. No: 18/3, Kadıköy / İstanbul' },
  jobNo: 'İŞ-2026-041',
  jobTitle: 'Mutfak dolabı yenileme',
  items: Q41,
  discount: null,
  vatBp: 2000,
  depositBp: 0,
  terms: TERMS,
  notes: 'Ölçüler yerinde teyit edilmiştir. Renk ve kapak modeli numune üzerinden seçilecektir.',
  deliveryTerms: 'Üretim onaydan sonra 15 iş günü. Söküm, nakliye ve montaj fiyata dahildir.',
  company: company(logo),
  internalCosts: [{ label: 'Malzeme', amount: SECRET_COST }],
  internalNotes: SECRET_NOTE,
});

function samples(logo) {
  const b = base(logo);
  const many = Array.from({ length: 34 }, (_, i) =>
    it(
      [`Mutfak alt modül ${i + 1} (60 cm, çekmeceli)`, `Gardırop kapağı ${i + 1} — lake, kulpsuz, yumuşak kapanır menteşe`, `Süpürgelik ve kapama profili, bölüm ${i + 1}`][i % 3],
      i % 3 === 2 ? 2350 : 1000,
      i % 3 === 2 ? 'm' : 'adet',
      120000 + i * 13750,
    ),
  );
  return [
    { file: '01-normal-5-kalem', label: 'Normal, 5 kalem, KDV %20, kapora yok', q: { ...b } },
    {
      file: '02-uzun-musteri-adi-ve-notlar',
      label: 'Uzun müşteri adı, uzun adres ve açıklamalar',
      q: {
        ...b,
        no: 'TKL-2026-0042',
        customerName: 'Ayşegül Karaosmanoğlu Çelikbilek İç Mimarlık ve Dekorasyon Sanayi Ticaret Ltd. Şti.',
        customer: { name: 'Ayşegül Karaosmanoğlu Çelikbilek İç Mimarlık ve Dekorasyon Sanayi Ticaret Ltd. Şti.', phone: '0216 000 00 02', address: 'Fenerbahçe Mah. Bağdat Caddesi, Çiftehavuzlar Apartmanı No: 312 Kat: 7 Daire: 14, Kadıköy / İstanbul 34726' },
        jobTitle: 'Çatı katı dairesi: mutfak, banyo dolabı, gömme gardırop ve vestiyer — komple ahşap işleri',
        items: [
          it('Gömme gardırop (3 kapaklı, sürgülü, iç düzen: askılık + 4 raf + 2 çekmece, tavana kadar, ahşap kaplama ceviz)', 2850, 'm', 1185000),
          ...Q41.slice(0, 3),
        ],
        notes:
          'Çatı eğimi nedeniyle gardırobun sağ bölümü 185 cm yüksekliğe göre üretilecektir. Ölçüler 12.12.2026 tarihinde yerinde teyit edilmiştir; duvar düzgünsüzlükleri kapama profilleriyle giderilecektir. Renk: Ceviz doğal (numune onaylı). İç aydınlatma (LED şerit) müşteri talebi hâlinde ayrıca fiyatlandırılır. Şömine çevresindeki dolaplarda ısıya dayanıklı kaplama kullanılacaktır. Özel karakterler: ğüşıöç ĞÜŞİÖÇ “tırnak” & <etiket> testi.',
        deliveryTerms: 'Üretim onaydan sonra 20 iş günü. Montaj 2 gün sürer; montaj günü dairede elektrik bulunmalıdır. Asansör yoksa kat taşıma bedeli ayrıca bildirilir.',
      },
    },
    { file: '03-cok-sayfali-34-kalem', label: '34 kalem, çok sayfalı (başlık tekrarı, toplam bölünmez)', q: { ...b, no: 'TKL-2026-0043', revision: 3, jobTitle: 'Villa — tüm iç ahşap işleri', items: many, depositBp: 3000, discount: { type: 'pct', bp: 750 } } },
    { file: '04-iskonto-ve-kapora-rev2', label: 'İskonto %5 + kapora %30, Rev. 2 (referans tutarlar)', q: { ...b, revision: 2, discount: { type: 'pct', bp: 500 }, depositBp: 3000 } },
    { file: '05-kdv-yok', label: 'KDV uygulanmadı, sabit tutar iskonto', q: { ...b, no: 'TKL-2026-0044', vatBp: 0, discount: { type: 'amount', kurus: 150000 }, depositBp: 2000, items: Q41.slice(0, 3) } },
  ];
}

/** Basit logo (kurgusal): tarayıcı canvas'ında üretilir, gömülü data URI. */
async function makeLogo(page) {
  return page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const g = c.getContext('2d');
    g.fillStyle = '#047857';
    g.beginPath();
    g.roundRect(0, 0, 160, 160, 32);
    g.fill();
    g.fillStyle = '#fff';
    g.font = 'bold 84px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('YA', 80, 86);
    return c.toDataURL('image/png');
  });
}

/** Bu sayının altında glif içeren sayfa "neredeyse boş" sayılır. Kalibrasyon (Chromium): altbilgi+devam başlığı ≈ 100, + tek satır uyarı = 167, + kısa blok ve uyarı = 228 glif. */
const THIN_GLYPHS = 200;
const QUOTE_DISCLAIMER_COUNT = (text) => text.split('Fatura veya e-fatura yerine geçmez').length - 1;
const countPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []).length;

/**
 * @returns {Promise<{file:string,label:string,pages:number,bytes:number,checks:string[],problems:string[],fileName:string}[]>}
 */
export async function renderSamplePdfs(browser, outDir) {
  const { renderQuoteHtml, quotePdfFileName, quoteShareText } = await domain('quotes/quoteDocument.ts');
  const { toCustomerQuoteView } = await domain('quotes/quote.ts');
  const { mentionedDepositRates } = await domain('quotes/quoteDocument.ts');
  const { formatMoney } = await domain('money/money.ts');
  fs.mkdirSync(outDir, { recursive: true });
  const ctx = await browser.newContext({ javaScriptEnabled: true, offline: true });
  const page = await ctx.newPage();
  const external = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('data:') && r.url() !== 'about:blank') external.push(r.url());
  });
  const logo = await makeLogo(page);
  const out = [];
  for (const s of samples(logo)) {
    const view = toCustomerQuoteView(s.q);
    const html = renderQuoteHtml(view);
    await page.setContent(html, { waitUntil: 'load' });
    const text = await page.evaluate(() => document.body.innerText);
    const pdfFile = path.join(outDir, `${s.file}.pdf`);
    const buf = await page.pdf({ path: pdfFile, format: 'A4', printBackground: true, preferCSSPageSize: true });
    fs.writeFileSync(path.join(outDir, `${s.file}.html`), html, 'utf8');
    const problems = [];
    const checks = [];
    const secretMoney = formatMoney(SECRET_COST).replace(/\s*₺$/, '').trim();
    for (const [name, needle] of [
      ['iç maliyet tutarı', secretMoney],
      ['iç not', SECRET_NOTE],
      ['kâr/marj/maliyet kelimeleri', /\b(kâr|kar marjı|maliyet|marj|markup)\b/i],
      ['yerel dosya yolu', /file:\/\/|[A-Z]:\\|\/data\/user\//],
      ['kaynak JSON / kimlik', /source_json|measurementIds|photoId|"id"\s*:/],
      // Ustanın firma kimliği önde: belgede uygulama markası/reklam imzası yok
      ['uygulama markası (Keşfiyat)', /ke[şs]fiyat/i],
    ]) {
      const hit = typeof needle === 'string' ? html.includes(needle) || text.includes(needle) : needle.test(text) || needle.test(html.replace(/<style[\s\S]*?<\/style>/, ''));
      (hit ? problems : checks).push(`${hit ? 'BULUNDU' : 'yok'}: ${name}`);
    }
    for (const must of ['Fiyat Teklifi', view.no, 'Genel toplam', 'fatura veya e-fatura yerine geçmez', '₺']) {
      (text.toLocaleLowerCase('tr-TR').includes(must.toLocaleLowerCase('tr-TR')) ? checks : problems).push(`${text.toLocaleLowerCase('tr-TR').includes(must.toLocaleLowerCase('tr-TR')) ? 'var' : 'EKSİK'}: ${must}`);
    }
    if (/[ğüşıöçĞÜŞİÖÇ]/.test(text)) checks.push('Türkçe karakterler metinde');
    else problems.push('Türkçe karakter yok');
    // Taşma: tablo/kutu sayfa genişliğini aşıyor mu (A4 içerik alanı)
    // Kapora tutarlılığı: metindeki her kapora oranı teklifin oranıyla aynı; tutar hesaplananla aynı
    const rates = mentionedDepositRates(text);
    const depText = formatMoney(view.depositRequested);
    if (view.depositBp > 0) {
      const okRate = rates.length > 0 && rates.every((r) => r === view.depositBp);
      (okRate ? checks : problems).push(`${okRate ? 'kapora oranı tutarlı' : 'KAPORA ORANI ÇELİŞKİLİ'} (${rates.map((r) => r / 100).join(', ')} / ${view.depositBp / 100})`);
      const count = text.split(depText).length - 1;
      (count >= 2 ? checks : problems).push(`kapora tutarı ${depText} ${count} yerde${count >= 2 ? '' : ' — EKSİK'}`);
    } else {
      const none = !/kapora|kaparo|peşinat/i.test(text);
      (none ? checks : problems).push(none ? 'kapora yok, metinde kapora geçmiyor' : 'KAPORA YOKKEN METİNDE KAPORA VAR');
    }
    if (/\bKalan\b/.test(text)) problems.push('"Kalan" etiketi (tahsilat izlenimi)');
    const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible').length);
    (overflow ? problems : checks).push(`${overflow ? 'TAŞMA' : 'taşma yok'} (${overflow})`);
    // Neredeyse boş sayfa: yalnızca altbilgi/devam başlığı veya tek satır uyarı (eşik: THIN_GLYPHS)
    const pageStats = pageTextStats(buf);
    const thin = pageStats.filter((p) => p.glyphs < THIN_GLYPHS);
    (thin.length ? problems : checks).push(thin.length ? `NEREDEYSE BOŞ SAYFA: ${thin.map((p) => `${p.page} (${p.glyphs} glif)`).join(', ')}` : 'boş/uyarı-yalnız sayfa yok');
    const fileName = quotePdfFileName(view);
    (/^Kesfiyat-[A-Za-z0-9-]+-Rev\d+\.pdf$/.test(fileName) ? checks : problems).push(`dosya adı ${fileName}`);
    const shareText = quoteShareText(view);
    (/ke[şs]fiyat|usta ?cep/i.test(shareText) ? problems : checks).push('paylaşım metninde uygulama markası yok');
    if (QUOTE_DISCLAIMER_COUNT(text) !== 1) problems.push(`uyarı metni ${QUOTE_DISCLAIMER_COUNT(text)} kez (beklenen 1, gövdede)`);
    out.push({
      file: `${s.file}.pdf`,
      label: s.label,
      pageStats,
      pages: countPages(buf),
      bytes: buf.length,
      fileName,
      shareText,
      totals: { subtotal: view.subtotal, discount: view.discount, taxBase: view.taxBase, vat: view.vat, grandTotal: view.grandTotal, deposit: view.depositRequested },
      checks,
      problems,
    });
  }
  if (external.length) for (const o of out) o.problems.push(`harici istek: ${external.slice(0, 3).join(', ')}`);
  await ctx.close();
  return out;
}
