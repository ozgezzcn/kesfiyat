/**
 * Finans sırası, iç maliyet/kâr, müşteri belgesi (HTML) gizliliği, kaçış, Türkçe karakter, çok sayfa yapısı, dosya adı.
 */
import { isValidTrIban, validateCompany, EMPTY_COMPANY } from '../company/company';
import { costSummary, EMPTY_COSTS } from './costs';
import { calcQuote, toCustomerQuoteView, type InternalQuote } from './quote';
import { formatMoney } from '../money/money';
import {
  AFTER_DEPOSIT_LABEL,
  depositConflict,
  depositConflictMessage,
  depositTermsText,
  documentModel,
  escapeHtml,
  itemQtyText,
  mentionedDepositRates,
  QUOTE_DISCLAIMER,
  quotePdfFileName,
  quoteShareText,
  renderQuoteHtml,
} from './quoteDocument';

// Referans örnek: TKL-2026-0041 Rev.2 (5 kalem, %5 iskonto, %20 KDV, %30 kapora)
const REF_ITEMS = [
  { description: 'Alt dolap gövde (MDF lake, beyaz)', qtyMilli: 4200, qtyMicro: 4_200_000, unit: 'm', unitPrice: 685000 },
  { description: 'Üst dolap (menteşeli kapak)', qtyMilli: 3600, unit: 'm', unitPrice: 540000 },
  { description: 'Çimstone tezgah (2 cm)', qtyMilli: 4200, unit: 'm', unitPrice: 425000 },
  { description: 'Blum menteşe & ray seti', qtyMilli: 1000, unit: 'set', unitPrice: 630000 },
  { description: 'Söküm, nakliye ve montaj', qtyMilli: 1000, unit: 'hizmet', unitPrice: 950000 },
];

const SECRET_COST = 7319543; // 73.195,43 ₺ — hiçbir müşteri çıktısında olmamalı
const SECRET_NOTE = 'GIZLI-IC-NOT-7731';

function internal(over: Partial<InternalQuote> = {}): InternalQuote {
  return {
    no: 'TKL-2026-0041',
    revision: 2,
    date: '2026-12-14',
    validUntil: '2026-12-28',
    customerName: 'Ayşe Kaya',
    items: REF_ITEMS,
    discount: { type: 'pct', bp: 500 },
    vatBp: 2000,
    depositBp: 3000,
    terms: '%30 kapora ile siparişe alınır.',
    company: { name: 'Yıldız Ahşap & Mobilya', ownerName: 'Murat Yıldız', phone: '0500 000 00 01', email: 'info@ornek.test', address: 'Bağcılar / İstanbul', taxOffice: 'Güneşli', taxNo: '1234567890', iban: '', logo: '' },
    customer: { name: 'Ayşe Kaya', phone: '0533 000 00 00', address: 'Ataşehir / İstanbul' },
    jobNo: 'İŞ-2026-041',
    jobTitle: 'Mutfak dolabı yenileme',
    notes: 'Ölçüler yerinde teyit edilmiştir.',
    deliveryTerms: 'Teslimat 15 iş günü; montaj dahildir.',
    internalCosts: [{ label: 'Malzeme', amount: SECRET_COST }],
    internalNotes: SECRET_NOTE,
    ...over,
  };
}

describe('finans sırası (referans değerler)', () => {
  test('satırlar → ara toplam → iskonto → matrah → KDV → genel toplam → kapora', () => {
    const c = calcQuote(REF_ITEMS, { type: 'pct', bp: 500 }, 2000, 3000);
    expect(c.subtotal).toBe(8_186_000);
    expect(c.discount).toBe(409_300);
    expect(c.taxBase).toBe(7_776_700); // 77.767,00 net satış
    expect(c.vat).toBe(1_555_340); // 15.553,40
    expect(c.grandTotal).toBe(9_332_040); // 93.320,40
    expect(c.depositRequested).toBe(2_799_612); // 27.996,12
  });

  test('sabit iskonto, KDV yok, kapora yok', () => {
    const c = calcQuote([{ qtyMilli: 1000, unitPrice: 100_000 }], { type: 'amount', kurus: 25_050 }, 0, 0);
    expect([c.taxBase, c.vat, c.grandTotal, c.depositRequested]).toEqual([74_950, 0, 74_950, 0]);
  });

  test('iskonto ara toplamı aşamaz, negatif tutar oluşmaz', () => {
    const c = calcQuote([{ qtyMilli: 1000, unitPrice: 10_000 }], { type: 'amount', kurus: 50_000 }, 2000, 3000);
    expect(c.discount).toBe(10_000);
    expect([c.taxBase, c.vat, c.grandTotal, c.depositRequested]).toEqual([0, 0, 0, 0]);
    expect(c.errors.join(' ')).toMatch(/ara toplamdan büyük/);
  });

  test('hassas m²: 0,699678 m² × 10.000,00 ₺ = 6.996,78 ₺ (erken yuvarlama yok)', () => {
    expect(calcQuote([{ qtyMilli: 700, qtyMicro: 699_678, unitPrice: 1_000_000 }], null, 0).subtotal).toBe(699_678);
  });
});

describe('iç maliyet ve kâr', () => {
  test('referans: maliyet 52.400,00 → kâr 25.367,00, marj %32,62, maliyet üstü %48,41', () => {
    const s = costSummary({ material: 3_890_000, labor: 960_000, transport: 180_000, other: 210_000 }, 7_776_700);
    expect(s).toMatchObject({ completeness: 'complete', totalCost: 5_240_000, profit: 2_536_700, marginBp: 3262, markupBp: 4841, loss: false });
  });

  test('maliyet hiç girilmediyse kâr gösterilmez', () => {
    expect(costSummary(EMPTY_COSTS, 7_776_700)).toMatchObject({ completeness: 'none', profit: null, marginBp: null, markupBp: null });
  });

  test('eksik maliyet: kâr üst sınır, oranlar yok (kesin kâr gibi gösterilmez)', () => {
    const s = costSummary({ ...EMPTY_COSTS, material: 3_890_000 }, 7_776_700);
    expect(s.completeness).toBe('partial');
    expect(s.missing).toEqual(['labor', 'transport', 'other']);
    expect([s.marginBp, s.markupBp]).toEqual([null, null]);
  });

  test('sıfır kâr ve zarar; net satış 0 veya maliyet 0 iken sıfıra bölme yok', () => {
    expect(costSummary({ material: 100_000, labor: 0, transport: 0, other: 0 }, 100_000)).toMatchObject({ profit: 0, marginBp: 0, markupBp: 0, loss: false });
    expect(costSummary({ material: 150_000, labor: 0, transport: 0, other: 0 }, 100_000)).toMatchObject({ profit: -50_000, marginBp: -5000, markupBp: -3333, loss: true });
    expect(costSummary({ material: 50_000, labor: 0, transport: 0, other: 0 }, 0)).toMatchObject({ profit: -50_000, marginBp: null, loss: true });
    expect(costSummary({ material: 0, labor: 0, transport: 0, other: 0 }, 100_000)).toMatchObject({ profit: 100_000, marginBp: 10000, markupBp: null });
  });

  test('yuvarlama: marj yarıyı yukarı (1/3 → %33,33; 2/3 → %66,67)', () => {
    expect(costSummary({ material: 200, labor: 0, transport: 0, other: 0 }, 300).marginBp).toBe(3333);
    expect(costSummary({ material: 100, labor: 0, transport: 0, other: 0 }, 300).marginBp).toBe(6667);
  });

  test('negatif veya kesirli maliyet reddedilir', () => {
    expect(() => costSummary({ ...EMPTY_COSTS, material: -1 }, 0)).toThrow(/Malzeme/);
    expect(() => costSummary({ ...EMPTY_COSTS, labor: 1.5 }, 0)).toThrow(/İşçilik/);
  });
});

describe('müşteri belgesi (PDF HTML)', () => {
  const view = toCustomerQuoteView(internal());
  const html = renderQuoteHtml(view);

  test('iç maliyet, kâr, iç not, kimlik ve kaynak bilgisi belgeye girmez', () => {
    // CSS (ör. "margin" özelliği) hariç: belge içeriği, DTO ve paylaşım metni
    const text = html.replace(/<style>[\s\S]*?<\/style>/, '') + JSON.stringify(view) + quoteShareText(view);
    expect(html).toContain('<style>');
    for (const bad of ['73.195,43', String(SECRET_COST), SECRET_NOTE, 'Pazarlık', 'source_json', 'measurementIds', 'photoId', 'file://', 'internal', 'profit', 'margin', 'markup', 'Maliyet', 'Kâr']) {
      expect(text).not.toContain(bad);
    }
  });

  test('zorunlu alanlar: başlık, numara, revizyon, müşteri, tarih, geçerlilik, toplamlar, kapora, açıklamalar, ibare', () => {
    for (const s of ['Fiyat Teklifi', 'TKL-2026-0041', 'Revizyon 2', 'Ayşe Kaya', '14 Aralık 2026', '28 Aralık 2026', 'Mutfak dolabı yenileme', 'Ara toplam', 'İskonto (%5)', 'KDV matrahı', 'KDV (%20)', 'Genel toplam', '93.320,40', 'Talep edilen kapora (%30)', '27.996,12', '65.324,28', 'Ödeme koşulları', 'Teslimat ve montaj', 'Açıklamalar', QUOTE_DISCLAIMER]) {
      expect(html).toContain(s);
    }
  });

  test('Türkçe karakterler ve ₺ olduğu gibi (UTF-8) yazılır', () => {
    expect(html).toContain('<meta charset="utf-8">');
    for (const s of ['Çimstone', 'Söküm', 'Üst dolap', 'İŞ-2026-041', 'Yıldız Ahşap', '₺', 'ğ', 'ş', 'ı']) expect(html).toContain(s);
  });

  test('kullanıcı metinleri kaçışlanır; script ve harici kaynak yok', () => {
    const evil = toCustomerQuoteView(
      internal({
        customerName: '<script>alert(1)</script>',
        customer: { name: '<img src=x onerror=alert(1)>', phone: '"><b>', address: "a'b&c" },
        items: [{ description: '</td><script>x</script>', qtyMilli: 1000, unit: '<i>', unitPrice: 100 }],
        notes: '<iframe src="https://kötü.test">',
        company: { ...internal().company!, name: '<style>body{display:none}</style>', logo: 'https://kötü.test/logo.png' },
      }),
    );
    const h = renderQuoteHtml(evil);
    expect(h).not.toMatch(/<script|<iframe|<img src=x|<style>body|<i>|(src|href)="https?:/i);
    expect(h).toContain('&lt;script&gt;');
    expect(h).toContain('a&#39;b&amp;c');
    expect(h).toContain("default-src 'none'");
  });

  test('logo yalnızca gömülü PNG/JPEG data URI ise kullanılır', () => {
    const ok = 'data:image/png;base64,iVBORw0KGgo=';
    expect(renderQuoteHtml(toCustomerQuoteView(internal({ company: { ...internal().company!, logo: ok } })))).toContain(`<img src="${ok}"`);
    for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'file:///data/logo.png', 'data:image/png;base64,abc"onload="x']) {
      expect(renderQuoteHtml(toCustomerQuoteView(internal({ company: { ...internal().company!, logo: bad } })))).not.toContain('<img');
    }
  });

  test('KDV uygulanmayan ve kaporasız teklif', () => {
    const v = toCustomerQuoteView(internal({ vatBp: 0, depositBp: 0, discount: null }));
    const h = renderQuoteHtml(v);
    expect(h).toContain('Uygulanmadı');
    expect(h).toContain('KDV uygulanmamıştır');
    expect(h).not.toContain('Talep edilen kapora');
    expect(h).not.toContain('İskonto');
    expect(v.grandTotal).toBe(v.taxBase);
  });

  test('30+ kalem: her kalem bir satır, tablo başlığı her sayfada tekrarlanır, toplamlar bölünmez', () => {
    const many = Array.from({ length: 34 }, (_, i) => ({ description: `Kalem ${i + 1} — uzun açıklama `.repeat(i % 5 ? 1 : 6), qtyMilli: 1000 + i, unit: 'adet', unitPrice: 12_345 * (i + 1) }));
    const h = renderQuoteHtml(toCustomerQuoteView(internal({ items: many })));
    expect((h.match(/<tr><td class="idx">/g) ?? []).length).toBe(34);
    expect(h).toContain('thead { display: table-header-group; }');
    expect(h).toMatch(/\.totals-wrap \{ break-inside: avoid;/);
    expect(h).toMatch(/tr \{ break-inside: avoid;/);
  });

  test('miktar gösterimi: adet tam sayı, ölçü 2–6 ondalık', () => {
    expect(itemQtyText({ qtyMilli: 2000, unit: 'adet' })).toBe('2');
    expect(itemQtyText({ qtyMilli: 4200, unit: 'm' })).toBe('4,20');
    expect(itemQtyText({ qtyMilli: 700, qtyMicro: 699_678, unit: 'm²' })).toBe('0,699678');
  });

  test('dosya adı güvenli: Kesfiyat-TKL-2026-0041-Rev2.pdf', () => {
    expect(quotePdfFileName({ no: 'TKL-2026-0041', revision: 2 })).toBe('Kesfiyat-TKL-2026-0041-Rev2.pdf');
    expect(quotePdfFileName({ no: '../../ŞÖĞÜ İç/x?*:<>', revision: 1 })).toBe('Kesfiyat-SOGU-Ic-x-Rev1.pdf');
    expect(quotePdfFileName({ no: '', revision: 0 })).toBe('Kesfiyat-Teklif-Rev1.pdf');
  });

  test('belgede ve paylaşım metninde uygulama markası yok: ustanın firma kimliği önde', () => {
    const out = renderQuoteHtml(view) + quoteShareText(view);
    expect(out).not.toMatch(/ke[şs]fiyat|usta ?cep/i);
  });

  test('önizleme ve paylaşım metni aynı modelden', () => {
    const m = documentModel(view);
    expect(m.discountLabel).toBe('İskonto (%5)');
    // Paylaşım metni de PDF ile aynı kapora verisini taşır (yeni satır; önceki satırlar aynı)
    expect(quoteShareText(view)).toBe(
      `Merhaba Ayşe Kaya,\nYıldız Ahşap & Mobilya olarak hazırladığımız TKL-2026-0041 (Rev. 2) numaralı fiyat teklifi ektedir.\nGenel toplam: ${formatMoney(9_332_040)} (KDV dahil)\nTalep edilen kapora (%30): ${formatMoney(2_799_612)}\nGeçerlilik: 28 Aralık 2026`,
    );
    expect(escapeHtml('<a href="x">&\'`')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&#96;');
  });
});

describe('kapora tutarlılığı', () => {
  const v = (over: Partial<InternalQuote> = {}) => toCustomerQuoteView(internal({ terms: 'Bakiye teslimde ödenir.', ...over }));
  const text = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');

  test('kapora yok: otomatik kapora metni, kapora satırı ve kelimesi yok', () => {
    const q = v({ depositBp: 0 });
    expect(depositTermsText(q)).toBeNull();
    expect(text(renderQuoteHtml(q))).not.toMatch(/kapora/i);
    expect(quoteShareText(q)).not.toMatch(/kapora/i);
  });

  test('%30 kapora: oran ve tutar motorun hesabından (27.996,12 ₺), kapora sonrası 65.324,28 ₺', () => {
    const q = v({ depositBp: 3000 });
    expect(depositTermsText(q)).toBe(`Sipariş onayında %30 kapora (${formatMoney(2_799_612)}) talep edilir. Kapora sonrası ödenecek tutar: ${formatMoney(6_532_428)}.`);
    const t = text(renderQuoteHtml(q));
    expect(mentionedDepositRates(t)).toEqual([3000]);
    expect(t.split(formatMoney(2_799_612)).length - 1).toBe(2); // toplam bloğu + ödeme koşulu
    expect(t).toContain(AFTER_DEPOSIT_LABEL);
    expect(t).not.toMatch(/\bKalan\b/);
  });

  test('%20 kapora (KDV yok): metin ve tutar 12.912,00 ₺ ile tutarlı; %30 hiçbir yerde yok', () => {
    const q = v({ depositBp: 2000, vatBp: 0, discount: { type: 'amount', kurus: 150_000 }, items: REF_ITEMS.slice(0, 3) });
    expect(q.depositRequested).toBe(1_291_200);
    const t = text(renderQuoteHtml(q));
    expect(mentionedDepositRates(t)).toEqual([2000]);
    expect(t).toContain(formatMoney(1_291_200));
    expect(t).not.toContain('%30');
  });

  test('kapora oranı değişince otomatik metin güncel oranı ve tutarı kullanır', () => {
    expect(depositTermsText(v({ depositBp: 3000 }))).toContain('%30');
    const fifty = v({ depositBp: 5000 });
    expect(fifty.depositRequested).toBe(4_666_020);
    expect(depositTermsText(fifty)).toContain('%50');
    expect(depositTermsText(fifty)).toContain(formatMoney(4_666_020));
  });

  test('manuel ödeme koşulu: metin değiştirilmez; çelişki tespit edilir', () => {
    const terms = 'Sipariş onayında %30 kapora alınır, kalan teslimde.';
    const q = v({ depositBp: 2000, terms });
    expect(q.terms).toBe(terms);
    expect(renderQuoteHtml(q)).toContain(terms);
    const c = depositConflict(terms, 2000);
    expect(c).toEqual({ written: [3000], actualBp: 2000 });
    expect(depositConflictMessage(c!)).toBe('Ödeme koşullarında %30 kapora yazıyor; teklifte talep edilen kapora %20.');
    expect(depositConflictMessage(depositConflict(terms, 0)!)).toBe('Ödeme koşullarında %30 kapora yazıyor; bu teklifte kapora istenmiyor.');
    expect(depositConflict(terms, 3000)).toBeNull();
    expect(depositConflict('Kalan tutar teslimde ödenir.', 2000)).toBeNull();
  });

  test('basit kalıplar: "kapora %25", "yüzde 40 peşinat", "kapora oranı: %12,5"; ilgisiz yüzde sayılmaz', () => {
    expect(mentionedDepositRates('Kapora %25 olarak alınır.')).toEqual([2500]);
    expect(mentionedDepositRates('yüzde 40 peşinat')).toEqual([4000]);
    expect(mentionedDepositRates('Kapora oranı: %12,5')).toEqual([1250]);
    expect(mentionedDepositRates('KDV %20 dahildir. İskonto %5.')).toEqual([]);
  });

  test('eski (v1) kilitli anlık görüntü geriye dönük değişmez: otomatik kapora cümlesi eklenmez', () => {
    const legacy = { ...v({ depositBp: 3000 }), v: undefined };
    expect(depositTermsText(legacy)).toBeNull();
    expect(documentModel(legacy).depositTerms).toBeNull();
  });
});

describe('PDF sayfalama', () => {
  const h = renderQuoteHtml(toCustomerQuoteView(internal()));

  test('hukuki uyarı gövdede bir kez; altbilgide tekrar edilmez', () => {
    expect(h.split(QUOTE_DISCLAIMER).length - 1).toBe(1);
    expect(h).toContain('@bottom-left { content: "Fiyat teklifi · TKL-2026-0041 · Rev. 2";');
  });

  test('uyarı son içerik bloğuyla birlikte (tek başına sayfaya düşmez)', () => {
    expect(h).toMatch(/<div class="closing"><section class="lower">[\s\S]*<p class="disclaimer">/);
    expect(h).toContain('.closing { break-inside: avoid;');
    const bare = renderQuoteHtml(toCustomerQuoteView(internal({ notes: '', deliveryTerms: '', terms: '', validUntil: null, depositBp: 0 })));
    expect(bare).not.toContain('class="closing"');
    expect(bare).toMatch(/<div class="totals-wrap">[\s\S]*<p class="disclaimer">/);
  });

  test('2. ve sonraki sayfalarda devam başlığı: firma, numara, revizyon (ilk sayfada yok)', () => {
    expect(h).toContain('@top-left { content: "Yıldız Ahşap & Mobilya · TKL-2026-0041 · Rev. 2";');
    expect(h).toContain('@page :first { @top-left { content: none; }');
  });
});

describe('firma profili', () => {
  test('yalnızca firma adı zorunlu', () => {
    expect(validateCompany(EMPTY_COMPANY)).toEqual({ name: 'Firma adını girin.' });
    expect(validateCompany({ ...EMPTY_COMPANY, name: 'Usta' })).toEqual({});
  });
  test('isteğe bağlı alanlar girilirse doğrulanır', () => {
    const e = validateCompany({ ...EMPTY_COMPANY, name: 'Usta', email: 'yanlis', taxNo: '12', iban: 'TR00 1234' });
    expect(Object.keys(e).sort()).toEqual(['email', 'iban', 'taxNo']);
  });
  test('IBAN mod-97', () => {
    expect(isValidTrIban('TR33 0006 1005 1978 6457 8413 26')).toBe(true);
    expect(isValidTrIban('TR34 0006 1005 1978 6457 8413 26')).toBe(false);
  });
});
