/**
 * Yedek / staging veritabanı denetimi. Yedekteki SQL ASLA çalıştırılmaz; yalnızca okunur. Şema, uygulamanın kendi
 * migration kodundan üretilen başvuru şemasıyla karşılaştırılır: beklenmeyen tablo, görünüm, tetikleyici veya
 * dizin varsa (ör. kötü niyetli tetikleyici) veritabanı reddedilir ve migration'lar ona hiç uygulanmaz.
 */
import type { Executor } from '../database/database';
import { BackupError } from './errors';
import { isAllowedEntryName } from './tar';
import type { MissingFile, PhotoFileRole } from './manifest';

/** Kayıt sayısı raporlanan tablolar (v6). Eski şemalarda olmayan tablo 0 değil, “yok” olarak atlanır. */
export const COUNTED_TABLES = [
  'company',
  'customers',
  'jobs',
  'job_status_history',
  'photos',
  'measurements',
  'quotes',
  'quote_items',
  'quote_costs',
  'payments',
  'job_events',
  'number_sequences',
] as const;

export interface PhotoRef {
  photoId: string;
  path: string;
  role: PhotoFileRole;
}

export interface DbFacts {
  schemaVersion: number;
  counts: Record<string, number>;
  companyName: string | null;
  photoRefs: PhotoRef[];
}

export async function checkIntegrity(db: Executor): Promise<void> {
  const ic = await db.all<Record<string, string>>('PRAGMA integrity_check');
  const msgs = ic.map((r) => Object.values(r)[0]);
  if (msgs.length !== 1 || msgs[0] !== 'ok') throw new BackupError('DB_INVALID', `Veritabanı bütünlük denetimi başarısız: ${msgs.slice(0, 3).join('; ')}`);
  const fk = await db.all<{ table: string }>('PRAGMA foreign_key_check');
  if (fk.length) throw new BackupError('DB_INVALID', `Veritabanında kırık ilişki var (${fk.length} kayıt, ör. ${fk[0].table}).`);
}

async function tableNames(db: Executor): Promise<Set<string>> {
  const rows = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  return new Set(rows.map((r) => r.name));
}

export async function readFacts(db: Executor): Promise<DbFacts> {
  const v = await db.get<{ user_version: number }>('PRAGMA user_version');
  const tables = await tableNames(db);
  const counts: Record<string, number> = {};
  for (const t of COUNTED_TABLES) {
    if (!tables.has(t)) continue;
    counts[t] = (await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))?.n ?? 0;
  }
  const company = tables.has('company') ? await db.get<{ name: string }>('SELECT name FROM company LIMIT 1') : null;
  const photoRefs: PhotoRef[] = [];
  if (tables.has('photos')) {
    const cols = new Set((await db.all<{ name: string }>('PRAGMA table_info(photos)')).map((c) => c.name));
    const prev = cols.has('preview_path') ? 'preview_path' : "''";
    const thumb = cols.has('thumbnail_path') ? 'thumbnail_path' : "''";
    const rows = await db.all<{ id: string; relative_path: string; preview_path: string | null; thumbnail_path: string | null }>(
      `SELECT id, relative_path, ${prev} AS preview_path, ${thumb} AS thumbnail_path FROM photos ORDER BY id`,
    );
    const seen = new Set<string>();
    for (const r of rows) {
      for (const [path, role] of [
        [r.relative_path, 'original'],
        [r.preview_path, 'preview'],
        [r.thumbnail_path, 'thumb'],
      ] as const) {
        if (!path || seen.has(path)) continue;
        if (!isAllowedEntryName(path) || !path.startsWith('photos/')) throw new BackupError('DB_INVALID', `Fotoğraf kaydında beklenmeyen dosya yolu: ${path}`);
        seen.add(path);
        photoRefs.push({ photoId: r.id, path, role });
      }
    }
  }
  return { schemaVersion: v?.user_version ?? 0, counts, companyName: company?.name ?? null, photoRefs };
}

/** Sürümler arası SQLite farklarına (tırnak, boşluk) dayanıklı şema imzası. */
export async function schemaSignature(db: Executor): Promise<string[]> {
  const rows = await db.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
  );
  const norm = (s: string | null) => (s ?? '').replace(/["`[\]]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return rows.map((r) => `${r.type}|${r.name.toLowerCase()}|${r.tbl_name.toLowerCase()}|${norm(r.sql)}`);
}

export function compareSchemas(actual: string[], expected: string[]): void {
  const a = new Set(actual);
  const e = new Set(expected);
  const extra = actual.filter((x) => !e.has(x));
  const lack = expected.filter((x) => !a.has(x));
  if (extra.length || lack.length) {
    const name = (x: string) => x.split('|').slice(0, 2).join(' ');
    const detail = [...extra.map((x) => `beklenmeyen ${name(x)}`), ...lack.map((x) => `eksik ${name(x)}`)].slice(0, 3).join(', ');
    throw new BackupError('DB_INVALID', `Yedekteki veritabanı yapısı beklenenden farklı (${detail}).`);
  }
}

/** Manifestteki sayılar ile veritabanı gerçekte aynı mı? */
export function compareCounts(actual: Record<string, number>, expected: Record<string, number>): void {
  for (const [t, n] of Object.entries(expected)) {
    if (actual[t] !== n) throw new BackupError('DB_INVALID', `Kayıt sayısı tutmuyor (${t}: yedek bilgisi ${n}, veritabanı ${actual[t] ?? 'yok'}).`);
  }
}

export function missingOriginals(missing: MissingFile[]): MissingFile[] {
  return missing.filter((m) => m.role === 'original');
}
