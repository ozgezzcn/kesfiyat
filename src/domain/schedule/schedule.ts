/**
 * Keşif ve montaj planı. Saf TypeScript.
 * - Plan günü yerel takvim günüdür (DayKey), saat isteğe bağlı yerel "SS:DD". UTC dönüşümü yapılmaz → gece yarısı
 *   civarında gün kayması olmaz.
 * - Termin (jobs.due_day) ve ödeme vadesi (jobs.payment_due_day) plan DEĞİLDİR; saat bilgisi olmayan eski tarihlere
 *   saat uydurulmaz.
 * - Plan finansal kayıtlardan bağımsızdır: tamamlamak/iptal etmek tahsilat veya bakiye üretmez.
 */
import { isDayKey, type DayKey } from '../dates/dates';

export type EventKind = 'kesif' | 'montaj';
export type EventStatus = 'planned' | 'done' | 'cancelled';

export const EVENT_KIND_LABEL: Record<EventKind, string> = { kesif: 'Keşif', montaj: 'Montaj' };

/** "SS:DD" (00:00–23:59) */
export type TimeOfDay = string;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isTimeOfDay(v: string): boolean {
  return TIME_RE.test(v);
}

/** Cihazın yerel saatine göre gün ve dakika (toISOString kullanılmaz). */
export function localClockParts(d: Date): { day: DayKey; time: TimeOfDay } {
  const p = (n: number) => String(n).padStart(2, '0');
  return { day: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

/** Kullanıcı girişi: "9:30", "09.30", "0930" → "09:30". Geçersizse null. */
export function parseTimeInput(raw: string): TimeOfDay | null {
  const s = raw.trim();
  if (!s) return null;
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(s);
  if (!m) return null;
  const t = `${m[1].padStart(2, '0')}:${m[2]}`;
  return isTimeOfDay(t) ? t : null;
}

export class ScheduleError extends Error {}

export function validatePlan(p: { day: string; time: string | null }): void {
  if (!isDayKey(p.day)) throw new ScheduleError('Geçerli bir gün seçin.');
  if (p.time !== null && !isTimeOfDay(p.time)) throw new ScheduleError('Saat SS:DD biçiminde olmalı (ör. 09:30).');
}

export interface PlanEventLike {
  id: string;
  kind: EventKind;
  day: DayKey;
  time: TimeOfDay | null;
  status: EventStatus;
}

/**
 * Günlük akış durumu:
 * - done: tamamlandı (soluk, üstü işaretli)
 * - next: SIRADAKİ — saati henüz gelmemiş ilk planlı etkinlik; saatli etkinlik kalmadıysa ilk saatsiz etkinlik
 * - late: saati geçmiş ama tamamlanmamış (kullanıcı tamamlayabilir)
 * - upcoming: daha sonra
 * İptal edilen planlar akışta gösterilmez.
 */
export type TimelineState = 'done' | 'next' | 'late' | 'upcoming';

/** Saat sırası: saatli etkinlikler saate göre, saatsizler sonda ("Saat belirtilmedi"). Eşitlikte kimlik (kararlı). */
export function compareEvents(a: PlanEventLike, b: PlanEventLike): number {
  if (a.time !== b.time) {
    if (a.time === null) return 1;
    if (b.time === null) return -1;
    return a.time < b.time ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function dayTimeline<E extends PlanEventLike>(events: readonly E[], day: DayKey, now: { day: DayKey; time: TimeOfDay }): { event: E; state: TimelineState }[] {
  const list = events.filter((e) => e.day === day && e.status !== 'cancelled').sort(compareEvents);
  const isPastDay = day < now.day;
  const isFutureDay = day > now.day;
  const stateOf = (e: E): Exclude<TimelineState, 'next'> => {
    if (e.status === 'done') return 'done';
    if (isPastDay) return 'late';
    if (isFutureDay || e.time === null) return 'upcoming';
    return e.time < now.time ? 'late' : 'upcoming';
  };
  const out = list.map((event) => ({ event, state: stateOf(event) as TimelineState }));
  const next = out.find((x) => x.state === 'upcoming' && x.event.time !== null) ?? out.find((x) => x.state === 'upcoming');
  if (next && !isPastDay) next.state = 'next';
  return out;
}
