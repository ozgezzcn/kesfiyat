import { formatDayMonth, toDayKey, type DayKey } from '../../domain/dates/dates';
import type { LateInfo } from '../../domain/jobs/jobs';

/** Gecikme metni: teslim gecikmesi ve ödeme gecikmesi ayrı yazılır (karıştırılmaz). */
export function lateText(late: LateInfo): string | null {
  if (late.deliveryLateDays > 0 && late.paymentLateDays > 0) return `Teslim ${late.deliveryLateDays} gün · ödeme ${late.paymentLateDays} gün gecikti`;
  if (late.deliveryLateDays > 0) return `Teslim ${late.deliveryLateDays} gün gecikti`;
  if (late.paymentLateDays > 0) return `Ödeme ${late.paymentLateDays} gün gecikti`;
  return null;
}

/**
 * Liste için kısa gecikme etiketi (dar satırda kesilmesin): "Teslim +1 gün" · "Ödeme +3 gün" · "Teslim +1 · Ödeme +3 gün".
 * Ekran okuyucu tam metni (lateText) okur.
 */
export function lateShort(late: LateInfo): string | null {
  const d = late.deliveryLateDays;
  const p = late.paymentLateDays;
  if (d > 0 && p > 0) return `Teslim +${d} · Ödeme +${p} gün`;
  if (d > 0) return `Teslim +${d} gün`;
  if (p > 0) return `Ödeme +${p} gün`;
  return null;
}

export function dueText(due: DayKey | null, today: DayKey): string | null {
  if (!due) return null;
  if (due === today) return 'Termin bugün';
  return `Termin ${formatDayMonth(due, Number(today.slice(0, 4)))}`;
}

/** ISO zaman damgası → yerel "16 Ara 2026 · 11:20" */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const day = formatDayMonth(toDayKey(d));
  return `${day} ${d.getFullYear()} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
