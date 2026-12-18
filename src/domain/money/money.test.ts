/**
 * Prototip golden testlerinin (64 senaryo) üretim karşılığı + ek senaryolar.
 * Prototipten bilinçli farklar: ₺ öncesi bölünmez boşluk (U+00A0); yüzde 2 hane ("%32,62");
 * tutar ayrıştırma sonucu {ok,value|error} (null yerine).
 */
import {
  formatMoney,
  formatPercent,
  formatQuantity,
  moneyAccessibilityLabel,
  moneyParts,
  mulDivHalfUp,
  parseMoney,
  parseQuantity,
  sumKurus,
} from './money';

const NB = ' ';
const value = (s: string) => {
  const r = parseMoney(s);
  return r.ok ? r.value : r.error;
};

describe('mulDivHalfUp', () => {
  test('half-up pozitif', () => expect(mulDivHalfUp(5, 1, 10)).toBe(1));
  test('half-up yarımın altı', () => expect(mulDivHalfUp(4, 1, 10)).toBe(0));
  test('half-up negatif simetrik', () => expect(mulDivHalfUp(-5, 1, 10)).toBe(-1));
  test('BigInt taşma güvenli', () => expect(mulDivHalfUp(999999999999, 9000, 10000)).toBe(899999999999));
  test('sıfıra bölme hata', () => expect(() => mulDivHalfUp(1, 1, 0)).toThrow());
  test('ondalık girdi reddedilir (sessiz yuvarlama yok)', () => expect(() => mulDivHalfUp(1.5, 1, 1)).toThrow());
  test('güvenli aralığı aşan sonuç hata verir', () => expect(() => mulDivHalfUp(Number.MAX_SAFE_INTEGER, 10, 1)).toThrow());
  test('−0 üretmez', () => expect(Object.is(mulDivHalfUp(-1, 1, 10), -0)).toBe(false));
  test('sumKurus taşmada hata', () => expect(() => sumKurus([Number.MAX_SAFE_INTEGER, 1])).toThrow());
});

describe('biçimlendirme', () => {
  test('93.320,40 ₺', () => expect(formatMoney(9332040)).toBe(`93.320,40${NB}₺`));
  test('0,00 ₺', () => expect(formatMoney(0)).toBe(`0,00${NB}₺`));
  test('0,01 ₺', () => expect(formatMoney(1)).toBe(`0,01${NB}₺`));
  test('158.750,40 ₺', () => expect(formatMoney(15875040)).toBe(`158.750,40${NB}₺`));
  test('negatif', () => expect(formatMoney(-409300)).toBe(`−4.093,00${NB}₺`));
  test('stres 9.999.999.999,99 ₺', () => expect(formatMoney(999999999999)).toBe(`9.999.999.999,99${NB}₺`));
  test('stres toplam 10.002.265.637,79 ₺', () => expect(formatMoney(1000226563779)).toBe(`10.002.265.637,79${NB}₺`));
  test('simgesiz ve artı işaretli', () => {
    expect(formatMoney(150000, { noSymbol: true })).toBe('1.500,00');
    expect(formatMoney(150000, { showPlus: true })).toBe(`+1.500,00${NB}₺`);
  });
  test('parçalar (AmountText için)', () =>
    expect(moneyParts(-9332040)).toEqual({ sign: '−', integer: '93.320', fraction: '40', currency: '₺' }));
  test('erişilebilirlik etiketi tam tutar', () => expect(moneyAccessibilityLabel(9332040)).toBe('93.320 lira 40 kuruş'));
  test('kuruş olmayan değer reddedilir', () => expect(() => formatMoney(10.5)).toThrow());
  test('qty 4,20', () => expect(formatQuantity(4200)).toBe('4,20'));
  test('qty 4,205 → 4,21', () => expect(formatQuantity(4205)).toBe('4,21'));
  test('qty auto 1,005', () => expect(formatQuantity(1005, 'auto')).toBe('1,005'));
  test('yüzde', () => {
    expect(formatPercent(2000)).toBe('%20');
    expect(formatPercent(3262)).toBe('%32,62');
    expect(formatPercent(3250)).toBe('%32,5');
  });
});

describe('Türkçe tutar girişi', () => {
  test.each([
    ['93.320,40', 9332040],
    ['93320,40', 9332040],
    ['93320', 9332000],
    ['0,50', 50],
    ['1.250,00', 125000],
    ['6.850,50', 685050],
    ['6850,5', 685050],
    ['6850.5', 685050], // iOS/Android klavyesi "." üretebilir
    ['1.234.567,89', 123456789],
    ['30.000', 3000000], // tek nokta + 3 hane = binlik
    ['93.320,40 ₺', 9332040],
    [' 1 250,00 ', 125000],
    [',5', 50],
    ['9.999.999.999,99', 999999999999],
  ])('%s → %d kuruş', (input, expected) => expect(value(input)).toBe(expected));

  test.each([
    ['0,005', 'too-many-decimals'],
    ['abc', 'invalid'],
    ['', 'empty'],
    ['12.34.5', 'invalid'],
    ['1,234.56', 'invalid'], // İngilizce biçim — sessizce yanlış okunmaz
    ['1.2345', 'too-many-decimals'],
    ['1,2,3', 'invalid'],
    ['10.000.000.000,00', 'too-large'],
    ['-50', 'negative'],
    [',', 'invalid'],
  ])('%s reddedilir (%s)', (input, error) => expect(value(input)).toBe(error));

  test('negatif yalnızca izin verilince', () => expect(parseMoney('−1.000,00', { allowNegative: true })).toEqual({ ok: true, value: -100000 }));
  test('miktar girişi', () => {
    expect(parseQuantity('4,20')).toEqual({ ok: true, value: 4200 });
    expect(parseQuantity('3')).toEqual({ ok: true, value: 3000 });
    expect(parseQuantity('1,0005')).toEqual({ ok: false, error: 'too-many-decimals' });
    expect(parseQuantity('')).toEqual({ ok: false, error: 'empty' });
    expect(parseQuantity('-1')).toEqual({ ok: false, error: 'invalid' });
  });
});
