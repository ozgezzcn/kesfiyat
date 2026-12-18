/**
 * Yedek oluşturma. Sıra:
 *  1) yarım kalmış önceki işin artıklarını temizle (yalnızca backup-work/ ve *.partial)
 *  2) TUTARLI ANLIK GÖRÜNTÜ: canlı veritabanı sırası kilitliyken VACUUM INTO (aktif tahsilat/ölçü yazması araya
 *     giremez; WAL'daki işlenmiş veriler dahil tek dosya). Dosya listesi bu anlık görüntüdeki fotoğraf
 *     kayıtlarından çıkarılır: fotoğraf içe aktarma önce dosyayı yazıp SONRA kaydı eklediği ve orijinaller asla
 *     değiştirilmediği için, kayıttaki her dosya tamdır; henüz kaydı olmayan (.pending) içe aktarma dahil olmaz.
 *  3) anlık görüntüyü doğrula (integrity_check, foreign_key_check, şema sürümü, sayılar, dosya referansları)
 *  4) arşivi parça parça yaz (*.partial): veritabanı, fotoğraflar, en sonda manifest (her dosyanın SHA-256'sı
 *     yazılan baytlardan hesaplanır)
 *  5) arşivi baştan okuyup her girişi yeniden özetle ve manifestle karşılaştır
 *  6) ancak bundan sonra *.partial → Kesfiyat-YYYY-MM-DD-HHmm.kesfiyat
 * Herhangi bir hata/iptal: yarım dosya silinir, “başarılı” gösterilmez. Canlı veriye dokunulmaz.
 */
import type { Database } from '../database/database';
import { LATEST_SCHEMA_VERSION } from '../database/migrations';
import { checkIntegrity, readFacts, type DbFacts } from './dbCheck';
import { asBackupError, BackupError } from './errors';
import { BACKUP_EXT, BACKUP_FORMAT, BACKUP_FORMAT_VERSION, BACKUP_NAME_PREFIX, backupFileName, DB_ENTRY, MANIFEST_ENTRY, MANIFEST_MAX_BYTES, mediaStatus, parseManifest, type BackupManifest, type MediaStatus, type ManifestPhotoFile, type MissingFile } from './manifest';
import { Sha256 } from './sha256';
import { readEntryBytes, scanTar, streamEntry, TarWriter } from './tar';
import type { BackupFs, BackupPlatform, BackupStage, CancelToken, Progress } from './types';

/** Bellekte aynı anda tutulan en büyük parça. Büyük fotoğraf ve arşiv asla bütün olarak okunmaz. */
export const CHUNK = 256 * 1024;
export const BACKUP_DIR = 'backups';
export const WORK_DIR = 'backup-work';
export const LAST_BACKUP_FILE = `${BACKUP_DIR}/son-yedek.json`;
/**
 * Cihazda saklanan yedek sayısı (eskiler silinir; dışa aktarılmış kopyalar etkilenmez). Yalnızca bu sürümün
 * adlandırdığı (Kesfiyat-….kesfiyat) yedekler döndürülür; başka ad veya uzantıdaki dosyalara (eski sürümlerin yedekleri dahil) dokunulmaz.
 */
const KEEP = { manual: 3, safety: 2 } as const;
const MAX_ENTRIES = 500_000;

export interface CreateBackupOptions {
  platform: BackupPlatform;
  live: Database;
  kind?: 'manual' | 'safety';
  now?: () => Date;
  newId?: () => string;
  onProgress?: (p: Progress<BackupStage>) => void;
  cancel?: CancelToken;
}

export interface CreatedBackup {
  path: string;
  fileName: string;
  size: number;
  manifest: BackupManifest;
  /** Eksik fotoğraf vb. (yedek yine de geçerli; kullanıcıya açıkça gösterilir) */
  warnings: string[];
  /** Kullanıcı verisinin eksiksizliği; media.complete=false → kısmi yedek (tam başarı gibi gösterilmez) */
  media: MediaStatus;
}

export interface LastBackupInfo {
  fileName: string;
  createdAt: string;
  size: number;
  photoCount: number;
  missingOriginals: number;
  /** Yedeklenen orijinal sayısı (eski kayıtlarda yok) */
  originalsBacked?: number;
  /** Kullanıcının “dışarı kaydettim” onayı (paylaşım penceresinin açılması yeterli sayılmaz) */
  exportedAt: string | null;
}

function checkCancel(c?: CancelToken) {
  if (c?.cancelled) throw new BackupError('CANCELLED', 'Yedekleme iptal edildi. Yarım dosya silindi; verileriniz değişmedi.');
}

/** Yalnızca yedekleme modülünün kendi geçici alanları temizlenir. */
export function cleanupBackupLeftovers(fs: BackupFs): void {
  fs.remove(WORK_DIR);
  for (const n of fs.list(BACKUP_DIR)) if (n.endsWith('.partial')) fs.remove(`${BACKUP_DIR}/${n}`);
}

async function copyInto(fs: BackupFs, rel: string, size: number, tar: TarWriter, hash: Sha256, cancel: CancelToken | undefined, tick: (n: number) => void) {
  const r = fs.openRead(rel);
  try {
    let left = size;
    while (left > 0) {
      checkCancel(cancel);
      const c = await r.read(Math.min(CHUNK, left));
      if (!c.length) throw new BackupError('IO', `Dosya okunurken değişti veya kısaldı: ${rel}`);
      hash.update(c);
      await tar.data(c);
      left -= c.length;
      tick(c.length);
    }
    if ((await r.read(1)).length) throw new BackupError('IO', `Dosya okunurken büyüdü: ${rel}`);
  } finally {
    r.close();
  }
}

/** Arşivi baştan okuyarak manifestle birebir karşılaştırır (yedek oluşturma sonrası ve geri yüklemede). */
export async function verifyArchive(fs: BackupFs, rel: string, onBytes?: (n: number) => void, cancel?: CancelToken): Promise<BackupManifest> {
  const r = fs.openRead(rel);
  try {
    const entries = await scanTar(r, { maxEntries: MAX_ENTRIES });
    const me = entries.find((e) => e.name === MANIFEST_ENTRY);
    if (!me) throw new BackupError('MANIFEST', 'Yedek bilgisi (manifest) bulunamadı.');
    const m = parseManifest(await readEntryBytes(r, me, MANIFEST_MAX_BYTES));
    const expected = new Map<string, { size: number; sha256: string }>([[DB_ENTRY, m.database], ...m.files.map((f) => [f.path, f] as const)]);
    for (const e of entries) {
      if (e.name === MANIFEST_ENTRY) continue;
      const x = expected.get(e.name);
      if (!x) throw new BackupError('MANIFEST', `Yedekte manifestte olmayan dosya var: ${e.name}`);
      if (x.size !== e.size) throw new BackupError('CHECKSUM', `Dosya boyutu tutmuyor: ${e.name}`);
      const h = new Sha256();
      await streamEntry(r, e, CHUNK, async (c) => {
        checkCancel(cancel);
        h.update(c);
        onBytes?.(c.length);
      });
      if (h.hex() !== x.sha256) throw new BackupError('CHECKSUM', `Doğrulama özeti tutmuyor (dosya bozuk): ${e.name}`);
      expected.delete(e.name);
    }
    if (expected.size) throw new BackupError('MISSING_FILE', `Yedekte eksik dosya: ${[...expected.keys()][0]}`);
    return m;
  } finally {
    r.close();
  }
}

function uniqueName(fs: BackupFs, name: string): string {
  if (!fs.exists(`${BACKUP_DIR}/${name}`)) return name;
  for (let i = 2; ; i++) {
    const n = `${name.slice(0, -BACKUP_EXT.length)}-${i}${BACKUP_EXT}`;
    if (!fs.exists(`${BACKUP_DIR}/${n}`)) return n;
  }
}

function prune(fs: BackupFs, kind: 'manual' | 'safety', keepName: string) {
  const prefix = BACKUP_NAME_PREFIX[kind];
  const mine = fs
    .list(BACKUP_DIR)
    .filter((n) => n.endsWith(BACKUP_EXT) && n.startsWith(prefix) && (kind === 'safety' || !n.startsWith(BACKUP_NAME_PREFIX.safety)))
    .sort()
    .reverse();
  for (const n of mine.slice(KEEP[kind])) if (n !== keepName) fs.remove(`${BACKUP_DIR}/${n}`);
}

export async function readLastBackup(fs: BackupFs): Promise<LastBackupInfo | null> {
  if (!fs.exists(LAST_BACKUP_FILE)) return null;
  try {
    const r = fs.openRead(LAST_BACKUP_FILE);
    try {
      return JSON.parse(new TextDecoder().decode(await r.read(64 * 1024))) as LastBackupInfo;
    } finally {
      r.close();
    }
  } catch {
    return null;
  }
}

export async function writeSmall(fs: BackupFs, rel: string, text: string) {
  const w = fs.openWrite(rel);
  try {
    await w.write(new TextEncoder().encode(text));
  } finally {
    w.close();
  }
}

export async function createBackup(o: CreateBackupOptions): Promise<CreatedBackup> {
  const { platform, live, cancel } = o;
  const fs = platform.fs;
  const kind = o.kind ?? 'manual';
  const now = (o.now ?? (() => new Date()))();
  const id = (o.newId ?? (() => `bk_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`))();
  const progress = (stage: BackupStage, done: number, total: number | null) => o.onProgress?.({ stage, done, total });
  const snap = `${WORK_DIR}/snapshot.db`;
  let partial: string | null = null;
  try {
    progress('hazirlik', 0, null);
    cleanupBackupLeftovers(fs);
    fs.mkdirp(WORK_DIR);
    fs.mkdirp(BACKUP_DIR);
    checkCancel(cancel);

    progress('anlik-goruntu', 0, null);
    await platform.snapshot(live, snap);
    checkCancel(cancel);

    progress('veritabani-dogrulama', 0, null);
    let facts: DbFacts;
    const opened = await platform.openDb(snap);
    try {
      await checkIntegrity(opened.db);
      facts = await readFacts(opened.db);
    } finally {
      await opened.close();
    }
    if (facts.schemaVersion !== LATEST_SCHEMA_VERSION) throw new BackupError('DB_INVALID', `Veritabanı şema sürümü beklenmiyor (${facts.schemaVersion}).`);
    const dbSize = fs.size(snap);
    if (dbSize === null) throw new BackupError('IO', 'Veritabanı anlık görüntüsü oluşturulamadı.');

    const present: { photoId: string; path: string; role: ManifestPhotoFile['role']; size: number }[] = [];
    const missing: MissingFile[] = [];
    for (const ref of facts.photoRefs) {
      const size = fs.isDirectory(ref.path) ? null : fs.size(ref.path);
      if (size === null) missing.push(ref);
      else present.push({ ...ref, size });
    }
    const contentBytes = dbSize + present.reduce((a, f) => a + f.size, 0);
    // Arşiv ≈ içerik + başlıklar; doğrulama ve son kopya için pay
    const need = Math.ceil(contentBytes * 1.05) + 1024 * 1024;
    const avail = fs.availableBytes();
    if (avail !== null && avail < need) {
      throw new BackupError('NO_SPACE', `Yedek için yaklaşık ${mb(need)} boş alan gerekiyor, cihazda ${mb(avail)} var. Yer açıp tekrar deneyin.`);
    }

    partial = `${BACKUP_DIR}/${id}.partial`;
    const out = fs.openWrite(partial);
    const files: ManifestPhotoFile[] = [];
    let dbHash = '';
    let done = 0;
    const tick = (n: number) => {
      done += n;
      progress('dosyalar', done, contentBytes);
    };
    try {
      const tar = new TarWriter(out);
      const mtime = Math.floor(now.getTime() / 1000);
      progress('dosyalar', 0, contentBytes);
      await tar.begin(DB_ENTRY, dbSize, mtime);
      const dh = new Sha256();
      await copyInto(fs, snap, dbSize, tar, dh, cancel, tick);
      await tar.end(dbSize);
      dbHash = dh.hex();
      for (const f of present) {
        await tar.begin(f.path, f.size, mtime);
        const h = new Sha256();
        await copyInto(fs, f.path, f.size, tar, h, cancel, tick);
        await tar.end(f.size);
        files.push({ path: f.path, size: f.size, sha256: h.hex(), photoId: f.photoId, role: f.role });
      }
      const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        backupId: id,
        kind,
        createdAt: now.toISOString(),
        appVersion: platform.appVersion,
        schemaVersion: facts.schemaVersion,
        database: { path: DB_ENTRY, size: dbSize, sha256: dbHash },
        files,
        missing,
        counts: facts.counts,
        companyName: facts.companyName,
        contentBytes,
      };
      const mb2 = new TextEncoder().encode(JSON.stringify(manifest));
      await tar.begin(MANIFEST_ENTRY, mb2.length, mtime);
      await tar.data(mb2);
      await tar.end(mb2.length);
      await tar.finish();
    } finally {
      out.close();
    }
    checkCancel(cancel);

    let verified = 0;
    progress('arsiv-dogrulama', 0, contentBytes);
    const manifest = await verifyArchive(
      fs,
      partial,
      (n) => {
        verified += n;
        progress('arsiv-dogrulama', verified, contentBytes);
      },
      cancel,
    );
    // manifest yeniden ayrıştırıldı: yazılan dosya ile birebir aynı içerik doğrulandı
    parseManifest(new TextEncoder().encode(JSON.stringify(manifest)));

    const fileName = uniqueName(fs, backupFileName(now, kind));
    const finalPath = `${BACKUP_DIR}/${fileName}`;
    await fs.move(partial, finalPath);
    partial = null;
    fs.remove(WORK_DIR);
    const size = fs.size(finalPath) ?? 0;
    const media = mediaStatus(manifest.files, manifest.missing);
    const missingOriginals = media.originalsMissing;
    if (kind === 'manual') {
      const info: LastBackupInfo = { fileName, createdAt: manifest.createdAt, size, photoCount: manifest.counts.photos ?? 0, missingOriginals, originalsBacked: media.originalsBacked, exportedAt: null };
      await writeSmall(fs, LAST_BACKUP_FILE, JSON.stringify(info));
    }
    prune(fs, kind, fileName);
    const warnings: string[] = [];
    if (missingOriginals) warnings.push(`${missingOriginals} fotoğrafın orijinal dosyası cihazda bulunamadı; bu fotoğraflar yedekte YOK (kayıtları ve ölçüleri var).`);
    const missingDerived = media.derivedMissing;
    if (missingDerived) warnings.push(`${missingDerived} önizleme/küçük resim dosyası eksikti (orijinaller tam).`);
    progress('tamamlandi', contentBytes, contentBytes);
    return { path: finalPath, fileName, size, manifest, warnings, media };
  } catch (e) {
    if (partial) fs.remove(partial);
    fs.remove(WORK_DIR);
    throw asBackupError(e);
  }
}

export function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}
