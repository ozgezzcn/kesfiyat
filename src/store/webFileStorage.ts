/**
 * Web fotoğraf/dosya deposu seçimi (yalnızca web bağdaştırıcıları kullanır: expoPhotoFiles.web.ts, backup/expoPlatform.web.ts).
 * Varsayılan: localStorage (görsel QA sürümü; davranış değişmedi). Web demo açılışta, veritabanı açılmadan önce
 * IndexedDB destekli kalıcı depoyu buraya bağlar (src/demo/demoStartup.web.ts).
 */
import type { KeyValueStorage } from '../compat/legacyBrand';
import { webLocalStorage } from './webStorage';

let override: KeyValueStorage | null = null;

export function setWebFileStorage(s: KeyValueStorage | null): void {
  override = s;
}

export function webFileStorage(): KeyValueStorage | null {
  return override ?? webLocalStorage();
}
