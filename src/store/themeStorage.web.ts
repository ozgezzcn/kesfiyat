import { parseThemePreference, type ThemePreference } from './themePreference';
import { WEB_KEY_PREFIX, webLocalStorage } from './webStorage';

export type { ThemePreference };

const KEY = `${WEB_KEY_PREFIX}pref.theme`;

/**
 * Web: tema tercihi tarayıcının localStorage'ında tutulur (senkron, hafif; ilk render'dan önce okunur → yanlış tema parlaması yok).
 *
 * Neden SQLite kv-store değil (kök neden):
 * - Senkron kv-store çağrıları web'de ana iş parçacığını SharedArrayBuffer üzerinde meşgul döngüyle bekletir (konsol uyarısı).
 * - Asenkron kv-store açılışı (kendi transaction'ı) aynı anda çalışan uygulama veritabanı geçişiyle web SQLite çalışanında
 *   çakıştı: "cannot start a transaction within a transaction" → uygulama "Veriler açılamadı" ekranında kaldı.
 * Tercih iş verisi değildir; tek kaynak kuralı (SQLite) iş verileri için geçerlidir.
 */
const storage = webLocalStorage;

export function readThemePreference(): ThemePreference {
  try {
    return parseThemePreference(storage()?.getItem(KEY) ?? null);
  } catch {
    return 'system';
  }
}

/** Senkron okuma yeterli; ek asenkron yükleme yok. */
export async function loadThemePreference(): Promise<ThemePreference | null> {
  return null;
}

export function writeThemePreference(t: ThemePreference): void {
  try {
    storage()?.setItem(KEY, t);
  } catch {
    // Yazılamazsa tercih yalnızca bu oturumda geçerli kalır.
  }
}
