import { compareEvents, dayTimeline, isTimeOfDay, localClockParts, parseTimeInput, validatePlan, type PlanEventLike } from './schedule';

const ev = (id: string, time: string | null, status: PlanEventLike['status'] = 'planned', day = '2026-12-16', kind: PlanEventLike['kind'] = 'kesif'): PlanEventLike => ({ id, kind, day, time, status });

describe('saat ve gün (saat dilimi kayması yok)', () => {
  test('localClockParts yerel saati kullanır (UTC değil): gece yarısına bir dakika kala aynı gün', () => {
    expect(localClockParts(new Date(2026, 11, 16, 23, 59))).toEqual({ day: '2026-12-16', time: '23:59' });
    expect(localClockParts(new Date(2026, 11, 17, 0, 0))).toEqual({ day: '2026-12-17', time: '00:00' });
    expect(localClockParts(new Date(2026, 11, 31, 23, 30)).day).toBe('2026-12-31');
    expect(localClockParts(new Date(2027, 0, 1, 0, 5)).day).toBe('2027-01-01');
  });
  test('saat girişi: 9:30, 09.30, 0930 → 09:30; geçersizler null', () => {
    expect(['9:30', '09.30', '0930', ' 18:05 '].map(parseTimeInput)).toEqual(['09:30', '09:30', '09:30', '18:05']);
    expect(['24:00', '12:60', 'abc', '', '9'].map(parseTimeInput)).toEqual([null, null, null, null, null]);
    expect(isTimeOfDay('23:59')).toBe(true);
  });
  test('plan doğrulama: geçersiz gün/saat reddedilir, saatsiz plan geçerlidir', () => {
    expect(() => validatePlan({ day: '2026-02-30', time: null })).toThrow();
    expect(() => validatePlan({ day: '2026-12-16', time: '7:5' })).toThrow();
    expect(() => validatePlan({ day: '2026-12-16', time: null })).not.toThrow();
  });
});

describe('günün akışı', () => {
  const list = [ev('c', '15:30'), ev('a', '08:30', 'done'), ev('x', '10:00', 'cancelled'), ev('b', '11:00', 'planned', '2026-12-16', 'montaj'), ev('d', null)];
  test('saat sırası, saatsizler sonda; iptal edilen gösterilmez', () => {
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-16', time: '07:00' }).map((x) => x.event.id)).toEqual(['a', 'b', 'c', 'd']);
    expect([ev('b', '09:00'), ev('a', '09:00')].sort(compareEvents).map((e) => e.id)).toEqual(['a', 'b']);
  });
  test('SIRADAKİ: saati gelmemiş ilk planlı; saati geçen "late"; tamamlanan "done"', () => {
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-16', time: '10:59' }).map((x) => x.state)).toEqual(['done', 'next', 'upcoming', 'upcoming']);
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-16', time: '11:00' }).map((x) => x.state)).toEqual(['done', 'next', 'upcoming', 'upcoming']);
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-16', time: '11:01' }).map((x) => x.state)).toEqual(['done', 'late', 'next', 'upcoming']);
  });
  test('saatli plan kalmadıysa saatsiz plan sıradakidir; gün değişince dünün planı "late", SIRADAKİ yok', () => {
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-16', time: '16:00' }).map((x) => x.state)).toEqual(['done', 'late', 'late', 'next']);
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-17', time: '08:00' }).map((x) => x.state)).toEqual(['done', 'late', 'late', 'late']);
    expect(dayTimeline(list, '2026-12-16', { day: '2026-12-15', time: '23:00' }).map((x) => x.state)).toEqual(['done', 'next', 'upcoming', 'upcoming']);
  });
  test('boş gün: boş akış (sahte etkinlik üretilmez)', () => {
    expect(dayTimeline(list, '2026-12-18', { day: '2026-12-16', time: '10:00' })).toEqual([]);
  });
});
