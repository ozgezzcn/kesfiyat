import {
  calcQuote,
  createsReceivable,
  isItemStale,
  isQuoteLocked,
  lineTotal,
  priceFromMargin,
  priceFromMarkup,
  profit,
  revisionPlan,
  toCustomerQuoteView,
  type InternalQuote,
  type QuoteItemSource,
} from './quote';

// Altın teklif (q41 Rev.2, referans tutarlar)
const items = [
  [4200, 685000],
  [3600, 540000],
  [4200, 425000],
  [1000, 630000],
  [1000, 950000],
].map(([qtyMilli, unitPrice]) => ({ qtyMilli, unitPrice }));
const q = calcQuote(items, { type: 'pct', bp: 500 }, 2000, 3000);

describe('teklif hesap motoru', () => {
  test('brif: 4,20 m × 3.500,00 = 14.700,00', () => expect(lineTotal(4200, 350000)).toBe(1470000));
  test('brif: %20 KDV ile 17.640,00', () => expect(calcQuote([{ qtyMilli: 4200, unitPrice: 350000 }], null, 2000).grandTotal).toBe(1764000));
  test('ara toplam 81.860,00', () => expect(q.subtotal).toBe(8186000));
  test('iskonto 4.093,00', () => expect(q.discount).toBe(409300));
  test('matrah 77.767,00', () => expect(q.taxBase).toBe(7776700));
  test('KDV 15.553,40', () => expect(q.vat).toBe(1555340));
  test('genel 93.320,40', () => expect(q.grandTotal).toBe(9332040));
  test('talep edilen kapora %30 = 27.996,12', () => expect(q.depositRequested).toBe(2799612));
  test('satırların toplamı = ara toplam', () => expect(q.lines.reduce((s, v) => s + v, 0)).toBe(q.subtotal));
  test('iskonto > ara toplam hata ve sınırlanır', () => {
    const r = calcQuote(items, { type: 'amount', kurus: 99999999 }, 2000);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.discount).toBe(r.subtotal);
  });
  test('negatif iskonto hata', () => expect(calcQuote(items, { type: 'amount', kurus: -1 }, 2000).errors).toContain('İskonto negatif olamaz.'));
  test('%100 iskonto → 0', () => expect(calcQuote(items, { type: 'pct', bp: 10000 }, 2000).grandTotal).toBe(0));
  test('KDV %10 stres → 9.999.999.999,99', () => expect(calcQuote([{ qtyMilli: 1000, unitPrice: 909090909090 }], null, 1000).grandTotal).toBe(999999999999));
  test('kayan nokta tuzağı 1,005 × 1.000,00', () => expect(lineTotal(1005, 100000)).toBe(100500));
  test('yuvarlama örneği', () => {
    const r = calcQuote([{ qtyMilli: 3333, unitPrice: 333 }], { type: 'pct', bp: 333 }, 2000, 3000);
    expect([r.subtotal, r.discount, r.taxBase, r.vat, r.grandTotal, r.depositRequested]).toEqual([1110, 37, 1073, 215, 1288, 386]);
  });
  test('boş teklif sıfırdır', () => expect(calcQuote([], null, 2000, 3000)).toMatchObject({ grandTotal: 0, depositRequested: 0 }));
  test('sıfır miktar satırı 0', () => expect(calcQuote([{ qtyMilli: 0, unitPrice: 350000 }], null, 2000).grandTotal).toBe(0));
  test('geçersiz girdi reddedilir', () => {
    expect(() => calcQuote([{ qtyMilli: -1, unitPrice: 1 }], null, 2000)).toThrow();
    expect(() => calcQuote([{ qtyMilli: 1.5, unitPrice: 1 }], null, 2000)).toThrow();
    expect(() => calcQuote([], null, 12000)).toThrow();
  });
  test('miktar elle değiştirilince hesap yeni miktarla yapılır', () => {
    const manual = 4500; // ölçü 4,20 m, usta 4,50 m girdi
    expect(calcQuote([{ qtyMilli: manual, unitPrice: 350000 }], null, 0).grandTotal).toBe(1575000);
  });
  test('40 kalemlik stres teklifinde satır toplamı = ara toplam', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ qtyMilli: 1000 + i * 137, unitPrice: 12345 + i * 999 }));
    const r = calcQuote(many, { type: 'pct', bp: 750 }, 2000, 3000);
    expect(r.lines.reduce((s, v) => s + v, 0)).toBe(r.subtotal);
    expect(r.grandTotal).toBe(r.taxBase + r.vat);
  });
});

describe('kâr', () => {
  const pr = profit(7776700, 5240000);
  test('kâr 25.367,00', () => expect(pr.profit).toBe(2536700));
  test('marj %32,62', () => expect(pr.marginBp).toBe(3262));
  test('markup %48,41', () => expect(pr.markupBp).toBe(4841));
  test('markup %50 → 78.600', () => expect(priceFromMarkup(5240000, 5000)).toBe(7860000));
  test('marj %50 → 104.800', () => expect(priceFromMargin(5240000, 5000)).toBe(10480000));
  test('marj %100 → null', () => expect(priceFromMargin(5240000, 10000)).toBeNull());
  test('maliyet 0 → markup null', () => expect(profit(100, 0).markupBp).toBeNull());
});

describe('teklif güvenliği', () => {
  test('taslak düzenlenebilir, diğerleri kilitli', () => {
    expect(isQuoteLocked('taslak')).toBe(false);
    for (const s of ['gonderildi', 'onaylandi', 'reddedildi', 'revize_edildi'] as const) expect(isQuoteLocked(s)).toBe(true);
  });
  test('F7: yalnızca onaylı teklif alacak doğurur', () => {
    expect(createsReceivable('onaylandi')).toBe(true);
    expect(createsReceivable('gonderildi')).toBe(false);
    expect(createsReceivable('taslak')).toBe(false);
  });
  test('gönderilmiş teklif revizyonu: eski hemen revize_edildi olur', () =>
    expect(revisionPlan({ status: 'gonderildi', revision: 1 })).toEqual({ newRevision: 2, supersedeCurrentNow: true }));
  test('onaylı teklif revizyonu: yeni onaylanana kadar eski geçerli', () =>
    expect(revisionPlan({ status: 'onaylandi', revision: 2 })).toEqual({ newRevision: 3, supersedeCurrentNow: false }));
  test('taslak revize edilmez', () => expect(() => revisionPlan({ status: 'taslak', revision: 1 })).toThrow());

  const src: QuoteItemSource = { photoId: 'p3', measurementIds: ['m6'], mode: 'length', snapshotMm: [4200], count: 1, calcQtyMilli: 4200 };
  test('ölçü değişince kalem eski işaretlenir, miktar değişmez', () => {
    expect(isItemStale(src, new Map([['m6', 4200]]))).toBe(false);
    expect(isItemStale(src, new Map([['m6', 4300]]))).toBe(true);
    expect(src.calcQtyMilli).toBe(4200);
  });
  test('ölçü silinince kalem eski', () => expect(isItemStale(src, new Map([['m6', null]]))).toBe(true));
  test('adet modu asla eski değil', () => expect(isItemStale({ ...src, mode: 'count' }, new Map([['m6', 9999]]))).toBe(false));
  test('kaynaksız kalem eski değil', () => expect(isItemStale(null, new Map())).toBe(false));

  test('müşteri görünümü iç maliyet/kâr/not taşımaz', () => {
    const internal: InternalQuote = {
      no: 'TKL-2026-0041',
      revision: 2,
      date: '2026-12-12',
      validUntil: '2026-12-26',
      customerName: 'Ayşe Kaya',
      items: items.map((it, i) => ({ description: `Kalem ${i + 1}`, unit: 'm', ...it })),
      discount: { type: 'pct', bp: 500 },
      vatBp: 2000,
      depositBp: 3000,
      terms: 'Kapora ile üretime başlanır.',
      internalCosts: [{ label: 'Malzeme', amount: 5240000 }],
      internalNotes: 'Pazarlık payı %5',
    };
    const view = toCustomerQuoteView(internal);
    const json = JSON.stringify(view);
    expect(view.grandTotal).toBe(9332040);
    expect(json).not.toMatch(/internal|cost|profit|margin|markup|Malzeme|Pazarlık/i);
    expect(Object.keys(view).sort()).toEqual(
      // Belge alanları (iş no/başlık, müşteriye açıklama, teslimat, iskonto türü) allowlist'e eklendi; iç alan yok.
      ['customerName', 'date', 'deliveryTerms', 'depositBp', 'depositRequested', 'discount', 'discountBp', 'discountType', 'grandTotal', 'items', 'jobNo', 'jobTitle', 'no', 'notes', 'revision', 'subtotal', 'taxBase', 'terms', 'v', 'validUntil', 'vat', 'vatBp'].sort(),
    );
  });
});
