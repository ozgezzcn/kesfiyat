/**
 * Yedek manifesti (manifest.json, arşivin SON girişi). Güvenilmeyen girdi olarak katı biçimde doğrulanır:
 * bilinmeyen biçim/sürüm, eksik alan, yanlış tür → BackupError('MANIFEST').
 */
import { LEGACY_BACKUP_FORMAT, LEGACY_DB_ENTRY } from '../compat/legacyBrand';
import { DB_ENTRY } from './entries';
import { BackupError } from './errors';
import { isAllowedEntryName } from './tar';

/**
 * Yedek biçimi. Yeni yedekler yalnızca bu tanımlayıcılarla yazılır; eski biçim (compat/legacyBrand.ts) yalnızca
 * okunur. Biçim adı ile veritabanı girişinin yolu birlikte doğrulanır (karışık eşleşme reddedilir).
 */
export const BACKUP_FORMAT = 'kesfiyat-backup';
export const BACKUP_FORMAT_VERSION = 1;
export { DB_ENTRY };
export const MANIFEST_ENTRY = 'manifest.json';
export const MANIFEST_MAX_BYTES = 8 * 1024 * 1024;
export const BACKUP_EXT = '.kesfiyat';
/** Okunabilen biçimler ve her birinin veritabanı girişi */
export const READABLE_FORMATS = { [BACKUP_FORMAT]: DB_ENTRY, [LEGACY_BACKUP_FORMAT]: LEGACY_DB_ENTRY } as const;
export type BackupFormat = keyof typeof READABLE_FORMATS;
/** Yeni yedeklerin dosya adı öneki */
export const BACKUP_NAME_PREFIX = { manual: 'Kesfiyat-', safety: 'Kesfiyat-guvenlik-' } as const;

export type PhotoFileRole = 'original' | 'preview' | 'thumb';

export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface ManifestPhotoFile extends ManifestFile {
  photoId: string;
  role: PhotoFileRole;
}

export interface MissingFile {
  path: string;
  photoId: string;
  role: PhotoFileRole;
}

export interface BackupManifest {
  /** Okunan yedeğin biçimi (yeni yedekler her zaman BACKUP_FORMAT) */
  format: BackupFormat;
  formatVersion: number;
  backupId: string;
  kind: 'manual' | 'safety';
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  database: ManifestFile;
  files: ManifestPhotoFile[];
  /** Yedek alınırken cihazda bulunamayan dosyalar (açıkça raporlanır) */
  missing: MissingFile[];
  /** Tablo kayıt sayıları */
  counts: Record<string, number>;
  companyName: string | null;
  /** Arşivdeki dosya verilerinin toplamı (bayt) */
  contentBytes: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isRole = (v: unknown): v is PhotoFileRole => v === 'original' || v === 'preview' || v === 'thumb';
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max;

function bad(what: string): never {
  throw new BackupError('MANIFEST', `Yedek bilgisi (manifest) geçersiz: ${what}`);
}

export function parseManifest(bytes: Uint8Array): BackupManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    bad('okunamıyor');
  }
  if (!isObj(raw)) bad('biçim');
  if (raw.format !== BACKUP_FORMAT && raw.format !== LEGACY_BACKUP_FORMAT) bad('Keşfiyat yedeği değil');
  const format: BackupFormat = raw.format;
  const dbEntry = READABLE_FORMATS[format];
  if (!isNat(raw.formatVersion)) bad('biçim sürümü');
  if (raw.formatVersion > BACKUP_FORMAT_VERSION) throw new BackupError('SCHEMA_TOO_NEW', 'Bu yedek Keşfiyat’ın daha yeni bir sürümüyle oluşturulmuş. Uygulamayı güncelleyip tekrar deneyin.');
  if (raw.formatVersion !== BACKUP_FORMAT_VERSION) bad('desteklenmeyen biçim sürümü');
  if (!isStr(raw.backupId, 100) || !raw.backupId) bad('kimlik');
  if (raw.kind !== 'manual' && raw.kind !== 'safety') bad('tür');
  if (!isStr(raw.createdAt, 40) || Number.isNaN(Date.parse(raw.createdAt))) bad('tarih');
  if (!isStr(raw.appVersion, 40)) bad('uygulama sürümü');
  if (!isNat(raw.schemaVersion) || raw.schemaVersion < 1) bad('şema sürümü');
  const db = raw.database;
  if (!isObj(db) || db.path !== dbEntry || !isNat(db.size) || !isHash(db.sha256)) bad('veritabanı kaydı');
  if (!Array.isArray(raw.files) || !Array.isArray(raw.missing)) bad('dosya listesi');
  const seen = new Set<string>([dbEntry]);
  const files: ManifestPhotoFile[] = raw.files.map((f: unknown) => {
    if (!isObj(f) || !isStr(f.path, 300) || !isAllowedEntryName(f.path) || !f.path.startsWith('photos/') || !isNat(f.size) || !isHash(f.sha256) || !isStr(f.photoId, 100) || !isRole(f.role)) bad('dosya kaydı');
    if (seen.has(f.path)) bad(`yinelenen dosya ${f.path}`);
    seen.add(f.path);
    return { path: f.path, size: f.size, sha256: f.sha256, photoId: f.photoId, role: f.role };
  });
  const missing: MissingFile[] = raw.missing.map((m: unknown) => {
    if (!isObj(m) || !isStr(m.path, 300) || !isStr(m.photoId, 100) || !isRole(m.role)) bad('eksik dosya kaydı');
    return { path: m.path, photoId: m.photoId, role: m.role };
  });
  if (!isObj(raw.counts)) bad('kayıt sayıları');
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.counts)) {
    if (!/^[a-z_]{1,40}$/.test(k) || !isNat(v)) bad('kayıt sayısı');
    counts[k] = v;
  }
  if (raw.companyName !== null && !isStr(raw.companyName, 200)) bad('firma adı');
  if (!isNat(raw.contentBytes)) bad('boyut');
  const sum = db.size + files.reduce((a, f) => a + f.size, 0);
  if (sum !== raw.contentBytes) bad('boyut toplamı tutmuyor');
  return {
    format,
    formatVersion: raw.formatVersion,
    backupId: raw.backupId,
    kind: raw.kind,
    createdAt: raw.createdAt,
    appVersion: raw.appVersion,
    schemaVersion: raw.schemaVersion,
    database: { path: dbEntry, size: db.size, sha256: db.sha256 },
    files,
    missing,
    counts,
    companyName: raw.companyName,
    contentBytes: raw.contentBytes,
  };
}

/** Kesfiyat-YYYY-MM-DD-HHmm.kesfiyat / Kesfiyat-guvenlik-… (yerel saat) */
export function backupFileName(d: Date, kind: 'manual' | 'safety' = 'manual'): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return `${BACKUP_NAME_PREFIX[kind]}${stamp}${BACKUP_EXT}`;
}

/**
 * Kullanıcı verisinin eksiksizliği (arşivin teknik bütünlüğünden AYRI kavram).
 * Orijinal fotoğraf eksikliği yedeği “kısmi” yapar; önizleme/küçük resim eksikliği yeniden üretilebilir
 * olduğundan yalnızca bilgi notudur ve yedeği kısmi yapmaz.
 */
export interface MediaStatus {
  /** Orijinal dosyası olan fotoğraf kayıtları (arşivlenenler dahil) */
  photoRecords: number;
  originalsBacked: number;
  originalsMissing: number;
  derivedMissing: number;
  complete: boolean;
}

export function mediaStatus(files: readonly { role: PhotoFileRole }[], missing: readonly { role: PhotoFileRole }[]): MediaStatus {
  const originalsBacked = files.filter((f) => f.role === 'original').length;
  const originalsMissing = missing.filter((m) => m.role === 'original').length;
  return { photoRecords: originalsBacked + originalsMissing, originalsBacked, originalsMissing, derivedMissing: missing.length - originalsMissing, complete: originalsMissing === 0 };
}
