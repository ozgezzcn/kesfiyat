/**
 * Eski adlı veritabanının (LEGACY_DATABASE_NAME) yeni ada bir kez, güvenli biçimde taşınması. Saf TypeScript;
 * dosya/SQLite erişimi LegacyDbIO ile verilir (native: expoDriver, test: node:sqlite + gerçek dosyalar).
 *
 * Yöntem — eski dosyalar silinmez, yeniden adlandırılmaz ve yazılmaz (SQLite okuma bağlantısını kapatırken WAL'ı ana
 * dosyaya işleyebilir; veri aynı kalır):
 *  1) Yarım kalmış önceki denemenin geçici dosyası silinir.
 *  2) Yeni veritabanı zaten varsa o kullanılır (eski dosya yerinde kalır; ikisi birleştirilmez).
 *  3) Eski veritabanı açılır, `VACUUM INTO` ile geçici dosyaya tutarlı bir kopya yazılır. VACUUM INTO bağlantının
 *     gördüğü durumu yazar: WAL'da bekleyen işlenmiş değişiklikler kopyaya dahildir; -wal/-shm ayrıca taşınmaz.
 *  4) Kopya doğrulanır: quick_check 'ok', PRAGMA user_version ve tablo kayıt sayıları kaynakla aynı.
 *  5) Ancak bundan sonra geçici dosya yeni ada yeniden adlandırılır (tek dosya, atomik).
 * Herhangi bir adımda hata: geçici dosya silinir, yeni veritabanı OLUŞTURULMAZ, hata yukarı iletilir. Böylece
 * uygulama boş bir veritabanıyla açılıp eski veriyi "kaybolmuş" gibi göstermez; eski dosya sonraki açılışta
 * yeniden denenir.
 */
import { LEGACY_DATABASE_NAME } from './legacyBrand';

export interface DbSnapshotFacts {
  userVersion: number;
  /** tablo adı → satır sayısı (sqlite_ ile başlayan iç tablolar hariç) */
  counts: Record<string, number>;
}

export interface LegacyDbIO {
  /** Veritabanı klasöründe bu adda dosya var mı */
  exists(name: string): boolean;
  /** Dosyayı ve varsa -wal/-shm/-journal eşlerini siler (yoksa sessiz) */
  removeWithSidecars(name: string): Promise<void>;
  /** Aynı klasörde yeniden adlandırma */
  rename(from: string, to: string): Promise<void>;
  /** Kaynağı açar, olgularını okur ve `VACUUM INTO <hedef>` yazar; bağlantıyı kapatır */
  snapshotInto(source: string, target: string): Promise<DbSnapshotFacts>;
  /** Hedef dosyayı açar: quick_check sonucu ve olgular; bağlantıyı kapatır */
  inspect(name: string): Promise<{ quickCheck: string; facts: DbSnapshotFacts }>;
}

export type LegacyDbOutcome =
  /** Ne eski ne yeni veritabanı vardı (ilk kurulum) */
  | 'fresh'
  /** Yeni veritabanı zaten vardı; eski adlı dosya yok */
  | 'current'
  /** Yeni veritabanı vardı ve eski adlı dosya da duruyor (önceki taşıma sonrası korunan kopya); yeni kullanılır */
  | 'current-legacy-kept'
  /** Eski veritabanı bu açılışta kopyalandı ve doğrulandı; eski dosya yerinde korunuyor */
  | 'migrated';

export class LegacyMigrationError extends Error {}

export const migratingName = (target: string) => `${target}.migrating`;

export async function migrateLegacyDatabase(io: LegacyDbIO, target: string): Promise<LegacyDbOutcome> {
  const tmp = migratingName(target);
  if (io.exists(tmp)) await io.removeWithSidecars(tmp);
  if (io.exists(target)) return io.exists(LEGACY_DATABASE_NAME) ? 'current-legacy-kept' : 'current';
  if (!io.exists(LEGACY_DATABASE_NAME)) return 'fresh';
  try {
    const source = await io.snapshotInto(LEGACY_DATABASE_NAME, tmp);
    const copy = await io.inspect(tmp);
    if (copy.quickCheck !== 'ok') throw new LegacyMigrationError(`Kopya bütünlük denetimi başarısız: ${copy.quickCheck}`);
    if (copy.facts.userVersion !== source.userVersion) throw new LegacyMigrationError('Kopyanın şema sürümü kaynakla tutmuyor.');
    if (!sameCounts(copy.facts.counts, source.counts)) throw new LegacyMigrationError('Kopyanın kayıt sayıları kaynakla tutmuyor.');
    await io.rename(tmp, target);
    return 'migrated';
  } catch (e) {
    await io.removeWithSidecars(tmp).catch(() => undefined);
    throw e instanceof LegacyMigrationError ? e : new LegacyMigrationError(`Eski veritabanı taşınamadı: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function sameCounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
}

/** Olguları SQL üzerinden okur (native ve test sürücüleri ortak kullanır) */
export async function readSnapshotFacts(get: <T>(sql: string) => Promise<T | null>, all: <T>(sql: string) => Promise<T[]>): Promise<DbSnapshotFacts> {
  const v = await get<{ user_version: number }>('PRAGMA user_version');
  const tables = await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const counts: Record<string, number> = {};
  for (const t of tables) {
    const r = await get<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t.name.replaceAll('"', '""')}"`);
    counts[t.name] = r?.n ?? 0;
  }
  return { userVersion: v?.user_version ?? 0, counts };
}

/** SQL dize sabiti için tek tırnak kaçışı (VACUUM INTO parametre almaz) */
export const sqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;
