import { toDayKey, type DayKey } from '../domain/dates/dates';

/** Zaman kaynağı. Testlerde ve geliştirme örnek verisinde sabitlenebilir. */
export interface Clock {
  /** ISO-8601 UTC zaman damgası */
  nowIso(): string;
  /** Cihazın yerel takvim günü */
  today(): DayKey;
}

export const systemClock: Clock = {
  nowIso: () => new Date().toISOString(),
  today: () => toDayKey(new Date()),
};

export function fixedClock(iso: string): Clock {
  const d = new Date(iso);
  return { nowIso: () => d.toISOString(), today: () => toDayKey(d) };
}
