import { formatLength, parseLength, quantityFromMeasurements, convertLengthInput, defaultMeasurementName, lengthInputText, validateLengthInput } from './measurements';

const mm = (s: string, u: 'mm' | 'cm' | 'm') => {
  const r = parseLength(s, u);
  return r.ok ? r.value : r.error;
};

describe('birim dönüşümü', () => {
  test('420 cm → 4200 mm', () => expect(mm('420', 'cm')).toBe(4200));
  test('420,5 cm → 4205 mm', () => expect(mm('420,5', 'cm')).toBe(4205));
  test('4,2 m → 4200 mm', () => expect(mm('4,2', 'm')).toBe(4200));
  test('4200 mm → 4200 mm', () => expect(mm('4200', 'mm')).toBe(4200));
  test('5820 mm', () => expect(mm('5820', 'mm')).toBe(5820));
  test('mm ondalık reddedilir', () => expect(mm('12,5', 'mm')).toBe('too-many-decimals'));
  test('cm 2 ondalık reddedilir (mm altı)', () => expect(mm('420,55', 'cm')).toBe('too-many-decimals'));
  test('m 4 ondalık reddedilir', () => expect(mm('4,2001', 'm')).toBe('too-many-decimals'));
  test('boş / harf / negatif', () => {
    expect(mm('', 'cm')).toBe('empty');
    expect(mm('abc', 'cm')).toBe('invalid');
    expect(mm('-4', 'cm')).toBe('invalid');
  });
  test('1 km üstü reddedilir (yanlış birim yakalanır)', () => expect(mm('4200', 'm')).toBe('too-large'));
  test('formatLength', () => {
    expect(formatLength(4200, 'cm')).toBe('420 cm');
    expect(formatLength(4205, 'cm')).toBe('420,5 cm');
    expect(formatLength(4200, 'm')).toBe('4,20 m');
    expect(formatLength(4205, 'm')).toBe('4,205 m');
    expect(formatLength(5820, 'mm')).toBe('5.820 mm');
  });
});

describe('ölçü → miktar', () => {
  test('420 cm = 4,20 m', () => expect(quantityFromMeasurements('length', [4200]).qtyMilli).toBe(4200));
  test('4200 mm = 4,20 m', () => expect(quantityFromMeasurements('length', [4200])).toMatchObject({ qtyMilli: 4200, unit: 'm' }));
  test('5820 mm = 5,82 m', () => expect(quantityFromMeasurements('length', [5820]).qtyMilli).toBe(5820));
  test('420 × 90 cm = 3,78 m²', () => {
    const r = quantityFromMeasurements('area', [4200, 900]);
    expect(r).toMatchObject({ qtyMilli: 3780, unit: 'm²' });
    expect(r.formula).toBe('4,20 m × 0,90 m = 3,78 m²');
  });
  test('5820 × 1950 mm = 11,349 m²', () => expect(quantityFromMeasurements('area', [5820, 1950]).qtyMilli).toBe(11349));
  test('adet 3', () => expect(quantityFromMeasurements('count', [], 3)).toMatchObject({ qtyMilli: 3000, unit: 'adet' }));
  test('adet çarpanı (2 kapak × 420 cm)', () => expect(quantityFromMeasurements('length', [4200], 2).qtyMilli).toBe(8400));
  test('toplam uzunluk 420+360+90 cm → 8,70 m', () =>
    expect(quantityFromMeasurements('sum', [4200, 3600, 900])).toMatchObject({ qtyMilli: 8700, unit: 'm' }));
  test('area tek ölçüyle hata', () => expect(() => quantityFromMeasurements('area', [4200])).toThrow());
  test('length iki ölçüyle hata', () => expect(() => quantityFromMeasurements('length', [1, 2])).toThrow());
  test('sum boş hata', () => expect(() => quantityFromMeasurements('sum', [])).toThrow());
  test('sıfır ölçü hata', () => expect(() => quantityFromMeasurements('length', [0])).toThrow());
  test('sıfır / negatif / ondalık adet hata', () => {
    expect(() => quantityFromMeasurements('count', [], 0)).toThrow();
    expect(() => quantityFromMeasurements('count', [], -1)).toThrow();
    expect(() => quantityFromMeasurements('count', [], 1.5)).toThrow();
  });
});


describe('manuel ölçü girişi', () => {
  test.each([
    ['420', 'cm', 4200],
    ['420,5', 'cm', 4205],
    ['4,20', 'm', 4200],
    ['4.2', 'm', 4200],
    ['4,205', 'm', 4205],
    ['4200', 'mm', 4200],
    [' 85 ', 'cm', 850],
  ] as const)('%s %s → %i mm', (t, u, mm) => expect(validateLengthInput(t, u)).toEqual({ ok: true, mm }));

  test.each([
    ['', 'cm', 'girin'],
    ['0', 'cm', 'sıfırdan büyük'],
    ['0,0', 'm', 'sıfırdan büyük'],
    ['-5', 'cm', 'negatif'],
    ['−5', 'cm', 'negatif'],
    ['abc', 'cm', 'sayı'],
    ['4,2', 'mm', 'ondalık'],
    ['420,55', 'cm', '1 ondalık'],
    ['4,2055', 'm', '3 ondalık'],
    ['2000', 'm', 'çok büyük'],
  ] as const)('"%s" %s reddedilir (%s)', (t, u, msg) => {
    const r = validateLengthInput(t, u);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(msg);
  });

  test('birim değişince fiziksel ölçü korunur', () => {
    expect(convertLengthInput('420', 'cm', 'mm')).toBe('4200');
    expect(convertLengthInput('420', 'cm', 'm')).toBe('4,2');
    expect(convertLengthInput('100', 'cm', 'm')).toBe('1');
    expect(convertLengthInput('4,205', 'm', 'cm')).toBe('420,5');
    expect(convertLengthInput('4,205', 'm', 'mm')).toBe('4205');
    expect(convertLengthInput('7', 'mm', 'cm')).toBe('0,7');
    expect(convertLengthInput('abc', 'cm', 'm')).toBe('abc');
    // gidiş-dönüş kayıpsız
    for (const mm of [1, 9, 10, 85, 999, 4200, 4205, 123456]) {
      for (const u of ['mm', 'cm', 'm'] as const) expect(validateLengthInput(lengthInputText(mm, u), u)).toEqual({ ok: true, mm });
    }
  });

  test('varsayılan ad', () => {
    expect(defaultMeasurementName([])).toBe('Ölçü 1');
    expect(defaultMeasurementName(['Tezgâh boyu'])).toBe('Ölçü 2');
    expect(defaultMeasurementName(['Ölçü 1', 'Ölçü 7', 'Kapak'])).toBe('Ölçü 8');
  });
});
