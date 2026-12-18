import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { localClockParts, type TimeOfDay } from '../domain/schedule/schedule';
import type { DayKey } from '../domain/dates/dates';

/**
 * Yerel gün ve dakika. Dakikada bir ve uygulama arka plandan döndüğünde güncellenir: gece yarısı geçince
 * "bugün" listeleri kendiliğinden yeni güne geçer, SIRADAKİ vurgusu saat ilerledikçe kayar. Saat dilimi dönüşümü yok.
 */
export function useToday(): { day: DayKey; time: TimeOfDay } {
  const [now, setNow] = useState(() => localClockParts(new Date()));
  useEffect(() => {
    const tick = () =>
      setNow((prev) => {
        const next = localClockParts(new Date());
        return next.day === prev.day && next.time === prev.time ? prev : next;
      });
    const id = setInterval(tick, 30_000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') tick();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, []);
  return now;
}
