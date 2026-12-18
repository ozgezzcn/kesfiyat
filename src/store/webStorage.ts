/**
 * Web önizlemesinin localStorage erişimi (tema, web dosya simülasyonu). Tüm anahtarlar WEB_KEY_PREFIX ile başlar.
 * İlk erişimde eski önekli anahtarlar bir kez yeni öneke taşınır (compat/legacyBrand.ts).
 */
import { migrateLegacyWebKeys, type KeyValueStorage } from '../compat/legacyBrand';

export const WEB_KEY_PREFIX = 'kesfiyat.';

let migrated = false;

export function webLocalStorage(): KeyValueStorage | null {
  let s: KeyValueStorage | null;
  try {
    const g = globalThis as unknown as { localStorage?: KeyValueStorage; window?: { localStorage?: KeyValueStorage } };
    s = g.localStorage ?? g.window?.localStorage ?? null;
  } catch {
    return null; // gizli mod / devre dışı depolama
  }
  if (s && !migrated) {
    migrated = true;
    try {
      migrateLegacyWebKeys(s, WEB_KEY_PREFIX);
    } catch {
      // Taşınamazsa yeni anahtarlarla devam edilir; eski anahtarlar yerinde kalır.
    }
  }
  return s;
}
