import { isDayKey, toDayKey, type DayKey } from '../../domain/dates/dates';

/**
 * YALNIZCA WEB: tarih alanının üstüne yerleşen saydam tarayıcı tarih girişi (<input type="date">). Tıklama/dokunma
 * tarayıcının kendi tarih seçicisini açar (masaüstü takvim, iOS/Android tekerlek); klavyeyle de girilebilir.
 * Değer gün anahtarıdır ("2027-01-08"): saat dilimi kayması olmaz. maxDay sonrası seçilemez.
 */
export function WebDateInput({ label, value, onChange, maxDay }: { label: string; value: DayKey | null; onChange: (d: DayKey) => void; maxDay?: DayKey }) {
  return (
    <input
      type="date"
      aria-label={label}
      value={value ?? ''}
      max={maxDay}
      onChange={(e) => {
        const v = e.currentTarget.value;
        if (!isDayKey(v)) return;
        onChange(maxDay && v > maxDay ? maxDay : v);
      }}
      onClick={(e) => {
        // Destekleyen tarayıcılarda seçiciyi doğrudan aç (yalnızca metin alanına odaklanmak yerine)
        const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
        try {
          el.showPicker?.();
        } catch {
          // showPicker desteklenmiyor veya kullanıcı hareketi yok: tarayıcının varsayılan davranışı kalır
        }
      }}
      placeholder={toDayKey(new Date())}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', border: 0, margin: 0, padding: 0, fontSize: 16, colorScheme: 'light dark' }}
    />
  );
}
