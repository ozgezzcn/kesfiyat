import { formatDateWithWeekday, formatDayMonth, fromDayKey, toDayKey } from './dates';

describe('tarih yardımcıları', () => {
  test('kısa ay ve haftanın günü', () => {
    expect(formatDayMonth('2027-01-08', 2027)).toBe('8 Oca');
    expect(formatDayMonth('2027-01-08', 2026)).toBe('8 Oca 2027');
    expect(formatDateWithWeekday('2026-12-16')).toBe('16 Aralık 2026, Çarşamba');
  });
  test('tarih seçici gidiş-dönüş: gün anahtarı kaymaz', () => {
    for (const d of ['2026-01-01', '2026-03-29', '2026-10-25', '2026-12-31']) expect(toDayKey(fromDayKey(d))).toBe(d);
  });
});
