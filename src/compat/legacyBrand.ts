/**
 * Eski çalışma adıyla (UstaCep) oluşmuş verilere OKUMA uyumluluğu — eski adların geçtiği tek üretim modülü.
 *
 * Yeni oluşturulan hiçbir dosya, anahtar veya yedek bu adları kullanmaz. Buradaki değerler yalnızca:
 *  - cihazda eski adla duran veritabanını bir kez yeni ada taşımak (legacyDatabase.ts),
 *  - eski biçimli yedekleri (.ustacep, 'ustacep-backup', 'database/ustacep.db') geri yükleyebilmek,
 *  - eski sürümün yarıda bıraktığı bir geri yüklemeyi kurtarabilmek,
 *  - web önizlemesinde tarayıcıda kalmış eski anahtarları yeni öneke taşımak
 * için okunur. Bkz. legacyBrand.test.ts, legacyDatabase.test.ts, backupLegacy.test.ts.
 */

/** Eski sürümlerin expo-sqlite varsayılan klasöründeki veritabanı dosya adı */
export const LEGACY_DATABASE_NAME = 'ustacep.db';

/** Eski yedek biçimi: manifest.format ve veritabanı girişinin arşivdeki yolu */
export const LEGACY_BACKUP_FORMAT = 'ustacep-backup';
export const LEGACY_DB_ENTRY = 'database/ustacep.db';

/** Eski yedek dosya uzantısı (yalnızca dosya seçicide kabul edilir; yeni yedek bu uzantıyı almaz) */
export const LEGACY_BACKUP_EXT = '.ustacep';

/** Eski sürümün geri yükleme günlüğünde eski veritabanını koyduğu göreli yol (<oldDir>/db/…) */
export const LEGACY_RESTORE_OLD_DB = 'db/ustacep.db';

/** Web önizlemesinin localStorage anahtar öneki (eski) */
export const LEGACY_WEB_KEY_PREFIX = 'ustacep.';

/** localStorage benzeri en küçük arayüz (test edilebilirlik için) */
export interface KeyValueStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  key(i: number): string | null;
  readonly length: number;
}

/**
 * Web önizlemesi: eski önekli anahtarları yeni öneke taşır. Yeni anahtar zaten varsa yeni değer korunur
 * (yeni veri eskinin üzerine yazılmaz); eski anahtar her durumda kaldırılır. Tekrar çağrılabilir.
 * Döndürür: taşınan anahtar sayısı.
 */
export function migrateLegacyWebKeys(store: KeyValueStorage, newPrefix: string): number {
  const legacy: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k !== null && k.startsWith(LEGACY_WEB_KEY_PREFIX)) legacy.push(k);
  }
  let moved = 0;
  for (const k of legacy) {
    const v = store.getItem(k);
    const target = newPrefix + k.slice(LEGACY_WEB_KEY_PREFIX.length);
    if (v !== null && store.getItem(target) === null) {
      store.setItem(target, v);
      moved++;
    }
    store.removeItem(k);
  }
  return moved;
}
