import Storage from 'expo-sqlite/kv-store';

import { parseThemePreference, type ThemePreference } from './themePreference';

export type { ThemePreference };

const KEY = 'pref.theme';

/**
 * Native: ilk render'dan önce EŞZAMANLI okunur (yanlış tema parlaması olmaz). Tek anahtarlı küçük bir okuma,
 * uygulama açılışında bir kez — JSI üzerinden doğrudan, ana iş parçacığını kayda değer bekletmez.
 * Okunamazsa güvenli varsayılan: Sistem.
 */
export function readThemePreference(): ThemePreference {
  try {
    return parseThemePreference(Storage.getItemSync(KEY));
  } catch {
    return 'system';
  }
}

/** Native'de ilk değer zaten eşzamanlı okunduğu için ek okuma gerekmez. */
export async function loadThemePreference(): Promise<ThemePreference | null> {
  return null;
}

/** Yazma asenkron: tema değişimi kullanıcı etkileşimini bekletmez. */
export function writeThemePreference(t: ThemePreference): void {
  Storage.setItem(KEY, t).catch(() => {
    // Yazılamazsa tercih yalnızca bu oturumda geçerli kalır; uygulama akışı bozulmaz.
  });
}
