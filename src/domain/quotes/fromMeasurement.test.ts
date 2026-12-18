import { calcQuote, isItemStale } from './quote';
import { calcLine, formatQty, itemSource, parseCount, parseManualQty, parseUnitPrice, type LineDraft, type SourceMeasure } from './fromMeasurement';

const len = (id: string, valueMm: number, unit: SourceMeasure['unit'] = 'cm', label = id): SourceMeasure => ({ id, photoId: 'p1', valueMm, unit, label });
const ok = (d: LineDraft) => {
  const r = calcLine(d);
  if (!r.ok) throw new Error(r.message);
  return r.value;
};

describe('metre', () => {
  test('420 cm × 3.500,00 ₺ = 14.700,00 ₺; %20 KDV dahil 17.640,00 ₺', () => {
    const c = ok({ mode: 'length', primary: len('a', 4200), unitPrice: 350000 });
    expect(c).toMatchObject({ qtyMilli: 4200, unit: 'm', formula: '420 cm → 4,20 m', total: 1470000, manual: false });
    expect(calcQuote([{ qtyMilli: c.qtyMilli, unitPrice: 350000 }], null, 2000).grandTotal).toBe(1764000);
  });
  test.each([
    [1250, 'cm', 1250, '125 cm → 1,25 m'],
    [75, 'mm', 75, '75 mm → 0,075 m'],
    [3500, 'mm', 3500, '3.500 mm → 3,50 m'],
  ] as const)('%i mm (%s) → %i milli, kayıpsız gösterim', (mm, unit, q, f) => {
    const c = ok({ mode: 'length', primary: len('a', mm, unit), unitPrice: 100000 });
    expect([c.qtyMilli, c.formula]).toEqual([q, f]);
  });
  test('0,075 m parasal hesapta 0,08 m sayılmaz', () => {
    expect(ok({ mode: 'length', primary: len('a', 75, 'mm'), unitPrice: 100000 }).total).toBe(7500); // 0,075 × 1.000 ₺ = 75,00 ₺ (0,08 olsaydı 80,00)
  });
});

describe('metrekare', () => {
  test('4,20 m × 0,90 m = 3,78 m² × 3.500,00 ₺ = 13.230,00 ₺; KDV dahil 15.876,00 ₺', () => {
    const c = ok({ mode: 'area', primary: len('a', 4200), second: len('b', 900), unitPrice: 350000 });
    expect(c).toMatchObject({ qtyMilli: 3780, unit: 'm²', formula: '4,20 m × 0,90 m = 3,78 m²', total: 1323000 });
    expect(calcQuote([{ qtyMilli: c.qtyMilli, unitPrice: 350000 }], null, 2000).grandTotal).toBe(1587600);
  });
  test('farklı giriş birimleri aynı sonucu verir (420 cm × 900 mm = 4200 mm × 0,90 m)', () => {
    const a = ok({ mode: 'area', primary: len('a', 4200, 'cm'), second: len('b', 900, 'mm'), unitPrice: 350000 });
    const b = ok({ mode: 'area', primary: len('a', 4200, 'mm'), second: len('b', 900, 'm'), unitPrice: 350000 });
    expect([a.qtyMilli, a.total]).toEqual([b.qtyMilli, b.total]);
  });
  test('alan erken yuvarlanmaz: 1234 × 567 mm = 0,699678 m² × 10.000,00 ₺ = 6.996,78 ₺ (7.000,00 değil)', () => {
    const c = ok({ mode: 'area', primary: len('a', 1234, 'mm'), second: len('b', 567, 'mm'), unitPrice: 1_000_000 });
    expect(c.qtyMicro).toBe(699_678);
    expect(c.total).toBe(699_678);
    expect(c.formula).toBe('1,234 m × 0,567 m = 0,699678 m²');
    expect(formatQty(c.qtyMicro, 'm²')).toBe('0,699678 m²');
    expect(calcQuote([{ qtyMilli: c.qtyMilli, qtyMicro: c.qtyMicro, unitPrice: 1_000_000 }], null, 0).subtotal).toBe(699_678);
  });
  test('ikinci ölçü yok veya aynı ölçü: hata', () => {
    expect(calcLine({ mode: 'area', primary: len('a', 4200), unitPrice: 1 })).toMatchObject({ ok: false });
    expect(calcLine({ mode: 'area', primary: len('a', 4200), second: len('a', 4200), unitPrice: 1 })).toEqual({ ok: false, message: 'Aynı ölçü iki kez seçilemez.' });
  });
  test('en büyük ölçülerde taşma yok, anlaşılır hata', () => {
    const r = calcLine({ mode: 'area', primary: len('a', 1_000_000), second: len('b', 1_000_000), unitPrice: 99_999_999_999 });
    expect(r.ok).toBe(false);
  });
});

describe('adet', () => {
  test('3 adet × 2.500,00 ₺ = 7.500,00 ₺; ölçü değeri miktarı etkilemez', () => {
    const c = ok({ mode: 'count', primary: len('a', 4200), count: 3, unitPrice: 250000 });
    expect(c).toMatchObject({ qtyMilli: 3000, unit: 'adet', total: 750000 });
    expect(ok({ mode: 'count', primary: len('a', 9999), count: 3, unitPrice: 250000 }).qtyMilli).toBe(3000);
    expect(formatQty(3_000_000, 'adet')).toBe('3 adet');
  });
  test('miktar metni: sayılan birimler tam sayıysa ondalıksız, m/m² her zaman ondalıklı (PDF ile aynı)', () => {
    expect(formatQty(1_000_000, 'hizmet')).toBe('1 hizmet');
    expect(formatQty(2_000_000, 'set')).toBe('2 set');
    expect(formatQty(1_500_000, 'hizmet')).toBe('1,50 hizmet');
    expect(formatQty(2_000_000, 'm')).toBe('2,00 m');
    expect(formatQty(3_000_000, 'm²')).toBe('3,00 m²');
  });
  test('kaynak ölçü değişince adet kalemi eskimiş sayılmaz', () => {
    const d: LineDraft = { mode: 'count', primary: len('a', 4200), count: 3, unitPrice: 250000 };
    const s = itemSource(d, ok(d));
    expect(isItemStale(s, new Map([['a', 5000]]))).toBe(false);
  });
});

describe('elle miktar', () => {
  test('4,20 → 4,50: kaynak saklanır, ölçü değişirse kalem sessizce değişmez', () => {
    const d: LineDraft = { mode: 'length', primary: len('a', 4200), manualQtyMicro: 4_500_000, unitPrice: 350000 };
    const c = ok(d);
    expect(c).toMatchObject({ calcQtyMicro: 4_200_000, qtyMicro: 4_500_000, qtyMilli: 4500, manual: true, total: 1575000 });
    const s = itemSource(d, c);
    expect(s).toEqual({ v: 2, photoId: 'p1', photoIds: ['p1'], measurementIds: ['a'], mode: 'length', snapshotMm: [4200], count: 1, calcQtyMilli: 4200, calcQtyMicro: 4_200_000, qtyMicro: 4_500_000, manualQtyMicro: 4_500_000, manualQtyMilli: 4500 });
    expect(isItemStale(s, new Map([['a', 4250]]))).toBe(true); // yalnızca uyarı; miktar kalemde 4500 kalır
  });
  test('hesaplananla aynı elle değer "elle değiştirildi" sayılmaz', () => {
    const d: LineDraft = { mode: 'length', primary: len('a', 4200), manualQtyMicro: 4_200_000, unitPrice: 1 };
    expect(ok(d).manual).toBe(false);
    expect(itemSource(d, ok(d))).not.toHaveProperty('manualQtyMilli');
  });
});

describe('giriş doğrulama', () => {
  test.each([
    ['3500', 350000],
    ['3500,50', 350050],
    ['3.500,50', 350050],
    ['0,01', 1],
    ['0', 0],
  ])('fiyat "%s" → %i kuruş', (t, k) => expect(parseUnitPrice(t)).toEqual({ ok: true, value: k }));
  test.each([
    ['', 'girin'],
    ['-5', 'negatif'],
    ['3.500,505', '2 hane'],
    ['1,234.56', 'biçiminde'],
    ['abc', 'biçiminde'],
  ])('fiyat "%s" reddedilir', (t, msg) => {
    const r = parseUnitPrice(t);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(msg);
  });
  test('elle miktar ve adet', () => {
    expect(parseManualQty('4,50')).toEqual({ ok: true, value: 4_500_000 });
    expect(parseManualQty('0,699678')).toEqual({ ok: true, value: 699_678 });
    expect(parseManualQty('0')).toMatchObject({ ok: false });
    expect(parseManualQty('1,2345678')).toMatchObject({ ok: false });
    expect(parseCount('3')).toEqual({ ok: true, value: 3 });
    for (const bad of ['0', '-1', '2,5', '']) expect(parseCount(bad).ok).toBe(false);
  });
});
