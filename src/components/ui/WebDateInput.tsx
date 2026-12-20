import type { DayKey } from '../../domain/dates/dates';

/** Native: kullanılmaz (iOS satır içi takvim, Android sistem iletişim kutusu). Web sürümü: WebDateInput.web.tsx */
export function WebDateInput(_props: { label: string; value: DayKey | null; onChange: (d: DayKey) => void; maxDay?: DayKey }) {
  return null;
}
