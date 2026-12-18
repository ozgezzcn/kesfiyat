/**
 * Tarih kuralları:
 * - Takvim günü "yerel gün" olarak "YYYY-MM-DD" (DayKey) saklanır; saat dilimi dönüşümü yapılmaz.
 * - Anlık zaman damgaları ISO-8601 UTC ("...Z") saklanır, ekranda cihazın yerel saatine çevrilir.
 * - Gösterim: "16.12.2026" ve "16 Aralık 2026". mm/dd/yyyy asla kullanılmaz.
 */

/** "2026-12-16" — yerel takvim günü */
export type DayKey = string;

export const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'] as const;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDayKey(value: string): boolean {
  const m = DAY_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function parts(day: DayKey): [number, number, number] {
  if (!isDayKey(day)) throw new Error(`Geçersiz gün: ${day}`);
  return [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
}

/** Cihazın yerel saatine göre gün anahtarı (toISOString UTC hatası yok). */
export function toDayKey(date: Date): DayKey {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** "2026-12-16" → "16.12.2026" */
export function formatDateShort(day: DayKey): string {
  const [y, m, d] = parts(day);
  return `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
}

/** "2026-12-16" → "16 Aralık 2026" */
export function formatDateLong(day: DayKey): string {
  const [y, m, d] = parts(day);
  return `${d} ${MONTHS_TR[m - 1]} ${y}`;
}

/** İki takvim günü arasındaki gün sayısı (b − a). Yaz saatinden etkilenmez. */
export function daysBetween(a: DayKey, b: DayKey): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function addDays(day: DayKey, n: number): DayKey {
  const [y, m, d] = parts(day);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

const MONTHS_SHORT_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'] as const;
const WEEKDAYS_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'] as const;

/** "2027-01-08" → "8 Oca" (aynı yıl) / "8 Oca 2028" (farklı yıl) */
export function formatDayMonth(day: DayKey, currentYear?: number): string {
  const [y, m, d] = parts(day);
  return `${d} ${MONTHS_SHORT_TR[m - 1]}${currentYear !== undefined && y !== currentYear ? ` ${y}` : ''}`;
}

/** "2026-12-16" → "16 Aralık 2026, Çarşamba" */
export function formatDateWithWeekday(day: DayKey): string {
  const [y, m, d] = parts(day);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${formatDateLong(day)}, ${WEEKDAYS_TR[wd]}`;
}

/** Gün anahtarını yerel saatle öğlen 12:00 Date'e çevirir (tarih seçici; saat dilimi kayması olmaz). */
export function fromDayKey(day: DayKey): Date {
  const [y, m, d] = parts(day);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}
