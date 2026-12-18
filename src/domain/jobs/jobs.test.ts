import { addDays, daysBetween, formatDateLong, formatDateShort, isDayKey, toDayKey } from '../dates/dates';
import { normalizeTr, initials } from '../text/search';
import { cancelledJobRefundWarning, formatJobNo, formatQuoteNo, lateInfo, matchesJobFilter, pipelineIndex, statusChangeNote, suggestNextStatus } from './jobs';

const T = '2026-12-16';
const fin = (remaining: number, approved = true) => ({ approved, remaining });

describe('tek gecikme kuralı', () => {
  test('üretimde ve teslim tarihi geçmiş → teslim gecikmesi', () =>
    expect(lateInfo({ status: 'uretimde', dueAt: '2026-12-15', paymentDueAt: '2026-12-22' }, fin(2680000), T)).toEqual({ deliveryLateDays: 1, paymentLateDays: 0, isLate: true }));
  test('tamamlanmış iş teslimde gecikmez, ödeme vadesi geçmişse ödeme gecikmesi', () =>
    expect(lateInfo({ status: 'tamamlandi', dueAt: '2026-12-02', paymentDueAt: '2026-12-04' }, fin(425000), T)).toEqual({ deliveryLateDays: 0, paymentLateDays: 12, isLate: true }));
  test('borç kapandıysa ödeme gecikmesi yok', () => expect(lateInfo({ status: 'tamamlandi', dueAt: null, paymentDueAt: '2026-12-01' }, fin(0), T).isLate).toBe(false));
  test('onay bekleyen işte teslim taahhüdü yok', () => expect(lateInfo({ status: 'onay_bekliyor', dueAt: '2026-12-01', paymentDueAt: null }, fin(0, false), T).isLate).toBe(false));
  test('bugün teslim gecikme değil', () => expect(lateInfo({ status: 'montaj_bekliyor', dueAt: T, paymentDueAt: '2026-12-23' }, fin(6438000), T).isLate).toBe(false));
  test('iptal edilen işte gecikme yok, tahsilat varsa iade uyarısı', () => {
    expect(lateInfo({ status: 'iptal', dueAt: '2026-12-01', paymentDueAt: '2026-12-01' }, fin(100), T).isLate).toBe(false);
    expect(cancelledJobRefundWarning('iptal', { netCollected: 2000000 })).toBe(2000000);
    expect(cancelledJobRefundWarning('uretimde', { netCollected: 2000000 })).toBe(0);
  });
  test('numara biçimi', () => {
    expect(formatJobNo(2026, 44)).toBe('İŞ-2026-044');
    expect(formatQuoteNo(2026, 43)).toBe('TKL-2026-0043');
  });
});

describe('tarih', () => {
  test('16.12.2026 ve 16 Aralık 2026', () => {
    expect(formatDateShort(T)).toBe('16.12.2026');
    expect(formatDateLong(T)).toBe('16 Aralık 2026');
    expect(formatDateLong('2027-01-08')).toBe('8 Ocak 2027');
  });
  test('gün farkı ve ekleme (yıl sonu, artık yıl)', () => {
    expect(daysBetween('2026-12-04', T)).toBe(12);
    expect(addDays(T, 16)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
  test('geçersiz gün reddedilir', () => {
    expect(isDayKey('2026-02-30')).toBe(false);
    expect(isDayKey('12/16/2026')).toBe(false);
    expect(() => formatDateShort('12/16/2026')).toThrow();
  });
  test('yerel gün UTC kaymasına uğramaz', () => expect(toDayKey(new Date(2026, 11, 16, 0, 30))).toBe(T));
});

describe('Türkçe arama', () => {
  test('normalizasyon', () => {
    expect(normalizeTr('Şirinevler Çağdaş')).toContain('sirin');
    expect(normalizeTr('İBRAHİM')).toBe(normalizeTr('ibrahim'));
    expect(normalizeTr('IŞIK')).toBe('isik');
  });
  test('baş harfler', () => {
    expect(initials('Ayşe Kaya')).toBe('AK');
    expect(initials('ibrahim yılmaz')).toBe('İY');
  });
});


describe('iş filtreleri ve sıradaki adım', () => {
  const notLate = { deliveryLateDays: 0, paymentLateDays: 0, isLate: false };
  const late = { deliveryLateDays: 0, paymentLateDays: 12, isLate: true };
  test('tamamlanmış ama ödemesi gecikmiş iş hem Tamamlanan hem Geciken filtresinde', () => {
    expect(matchesJobFilter('done', 'tamamlandi', late)).toBe(true);
    expect(matchesJobFilter('late', 'tamamlandi', late)).toBe(true);
    expect(matchesJobFilter('active', 'tamamlandi', late)).toBe(false);
  });
  test('onay bekleyen ve montaj bekleyen ayrı', () => {
    expect(matchesJobFilter('awaiting', 'onay_bekliyor', notLate)).toBe(true);
    expect(matchesJobFilter('awaiting', 'montaj_bekliyor', notLate)).toBe(false);
  });
  test('öneri zinciri ve son durumlar', () => {
    expect(suggestNextStatus('uretimde')?.to).toBe('montaj_bekliyor');
    expect(suggestNextStatus('tamamlandi')).toBeNull();
    expect(suggestNextStatus('iptal')).toBeNull();
    expect(pipelineIndex('kesif')).toBe(0);
    expect(pipelineIndex('tamamlandi')).toBe(6);
    expect(pipelineIndex('iptal')).toBe(-1);
  });
  test('durum notları: onay teklifi onaylamaz, tamamlama borcu kapatmaz', () => {
    expect(statusChangeNote('onaylandi', { approved: false, remaining: 0, netCollected: 0 })).toMatch(/teklif onayı ayrıca/);
    expect(statusChangeNote('tamamlandi', { approved: true, remaining: 425000, netCollected: 1 })).toMatch(/borcu kapatmaz/);
    expect(statusChangeNote('tamamlandi', { approved: true, remaining: 0, netCollected: 1 })).toBeNull();
  });
});
