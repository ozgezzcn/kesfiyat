import { formatPhone, isDirty, mapsUrl, phoneKey, telUrl, toInternational, validateCustomer, whatsappUrl, EMPTY_CUSTOMER } from './customers';
import { buildSearchText, digitsOnly, likeContains } from '../text/search';

describe('müşteri doğrulama', () => {
  test('yalnızca ad ile oluşturulabilir; trim ve boşluk sadeleştirme', () => {
    const r = validateCustomer({ ...EMPTY_CUSTOMER, name: '  Ayşe   Kaya ' });
    expect(r.errors).toEqual({});
    expect(r.value.name).toBe('Ayşe Kaya');
  });
  test('boşluklardan oluşan ad reddedilir', () => expect(validateCustomer({ ...EMPTY_CUSTOMER, name: '   ' }).errors.name).toBeDefined());
  test('telefon: TR ve uluslararası kabul, harf reddedilir', () => {
    expect(validateCustomer({ ...EMPTY_CUSTOMER, name: 'A', phone: '0500 000 00 01' }).errors).toEqual({});
    expect(validateCustomer({ ...EMPTY_CUSTOMER, name: 'A', phone: '+49 30 1234567' }).errors).toEqual({});
    expect(validateCustomer({ ...EMPTY_CUSTOMER, name: 'A', phone: '0532 abc' }).errors.phone).toBeDefined();
    expect(validateCustomer({ ...EMPTY_CUSTOMER, name: 'A', phone: '12' }).errors.phone).toBeDefined();
  });
  test('kaydedilmemiş değişiklik tespiti', () => {
    expect(isDirty(EMPTY_CUSTOMER, { ...EMPTY_CUSTOMER })).toBe(false);
    expect(isDirty(EMPTY_CUSTOMER, { ...EMPTY_CUSTOMER, note: 'x' })).toBe(true);
  });
});

describe('telefon normalizasyonu', () => {
  test.each([
    ['0500 000 00 01', '905000000001'],
    ['(0500) 000-00-01', '905000000001'],
    ['500 000 00 01', '905000000001'],
    ['+90 500 000 00 01', '905000000001'],
    ['0090 500 000 00 01', '905000000001'],
    ['+49 30 1234567', '49301234567'],
    ['0212 000 00 40', '902120000040'],
    ['12345', null],
  ])('%s → %s', (input, out) => expect(toInternational(input)).toBe(out));
  test('aynı numaranın farklı yazımları aynı anahtar', () => expect(phoneKey('0500 000 00 01')).toBe(phoneKey('+90 (500) 0000001')));
  test('gösterim', () => expect(formatPhone('+905000000001')).toBe('0500 000 00 01'));
  test('bağlantılar otomatik eylem içermez', () => {
    expect(telUrl('0500 000 00 01')).toBe('tel:+905000000001');
    expect(whatsappUrl('0500 000 00 01')).toBe('https://wa.me/905000000001');
    expect(whatsappUrl('')).toBeNull();
  });
  test('harita adresi güvenli kodlanır', () => {
    expect(mapsUrl('Moda Cad. No:48 & D:3, Kadıköy', 'ios')).toBe('https://maps.apple.com/?q=Moda%20Cad.%20No%3A48%20%26%20D%3A3%2C%20Kad%C4%B1k%C3%B6y');
    expect(mapsUrl('  ', 'android')).toBeNull();
  });
});

describe('Türkçe arama metni', () => {
  test.each([
    ['İbrahim Yılmaz', 'ibrahim'],
    ['IŞIK Mobilya', 'ışık'],
    ['Elif Şahin', 'ŞAHİN'],
    ['Şirinevler Çağdaş', 'çağdaş'],
  ])('%s içinde "%s" bulunur', (text, q) => expect(buildSearchText(text)).toContain(buildSearchText(q)));
  test('telefon rakamları ve LIKE kaçışı', () => {
    expect(digitsOnly('0500 (000) 00-01')).toBe('05000000001');
    expect(likeContains('50%_a\\')).toBe('%50\\%\\_a\\\\%');
  });
});
