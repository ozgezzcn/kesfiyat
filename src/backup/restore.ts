/**
 * Yedekten geri yükleme.
 *
 * 1) inspectBackup: seçilen dosya yalnızca OKUNUR; izole staging klasörüne çıkarılır ve doğrulanır
 *    (arşiv yapısı, güvenli yollar, manifest, SHA-256, boyutlar, SQLite bütünlüğü + yabancı anahtarlar,
 *    uygulamanın kendi migration'larından üretilen başvuru şemasıyla yapı, kayıt sayıları, fotoğraf
 *    referansları, boş alan). Eski desteklenen şema staging'de uygulamanın migration'larıyla güncellenir.
 *    Bu aşamada canlı veriye DOKUNULMAZ.
 * 2) applyRestore (yalnızca açık kullanıcı onayından sonra):
 *    a) mevcut verinin doğrulanmış GÜVENLİK YEDEĞİ — oluşturulamazsa hiçbir şey değiştirilmez
 *    b) günlük (restore-journal.json) yazılır; bekleyen yazmalar biter, bağlantı kapatılır
 *    c) eski fotoğraflar + veritabanı restore-old/ altına TAŞINIR (silinmez), staging yerine taşınır
 *    d) yeni veritabanı açılıp denetlenir; sorun varsa eski veri geri taşınır (rollback)
 *    e) ancak başarıdan sonra eski veri silinir
 *    SQLite, dosya sistemi ve medya klasörü tek transaction paylaşmaz: her adım taşıma (rename) ile yapılır ve
 *    günlükteki adımlar varlık kontrolüyle geri alınabilir. Uygulama arada kapanırsa açılışta
 *    recoverInterruptedRestore eski veriyi geri getirir.
 */
import { LEGACY_RESTORE_OLD_DB } from '../compat/legacyBrand';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, migrate } from '../database/migrations';
import { BACKUP_DIR, CHUNK, createBackup, mb, WORK_DIR, type CreatedBackup } from './createBackup';
import { checkIntegrity, compareCounts, compareSchemas, readFacts, schemaSignature, type DbFacts } from './dbCheck';
import { asBackupError, BackupError } from './errors';
import { DB_ENTRY, MANIFEST_ENTRY, MANIFEST_MAX_BYTES, mediaStatus, parseManifest, type BackupManifest, type MediaStatus } from './manifest';
import { Sha256 } from './sha256';
import { readEntryBytes, scanTar, streamEntry } from './tar';
import type { BackupFs, BackupPlatform, CancelToken, LiveDatabase, Progress, ReadHandle, RestoreStage } from './types';

export const STAGING_DIR = 'restore-staging';
export const OLD_DIR = 'restore-old';
export const JOURNAL = 'restore-journal.json';
export const PHOTOS_DIR = 'photos';
/** Geri yükleme sırasında güvenlik yedeğine girmeyen (kayıtsız/sahipsiz) dosyalar silinmez, buraya taşınır. */
export const PRESERVED_DIR = 'korunan-dosyalar';
const PRESERVE_LIST = 'korunacak.json';
const MAX_ENTRIES = 500_000;

export interface BackupSource {
  name: string;
  size: number;
  open(): ReadHandle;
}

export interface RestorePreview {
  manifest: BackupManifest;
  sourceName: string;
  sourceSize: number;
  /** staging içindeki çıkarılmış veri */
  stagingDir: string;
  /** staging veritabanının (gerekirse güncellenmiş) bilgileri */
  facts: DbFacts;
  migratedFrom: number | null;
  warnings: string[];
  /** Yedekteki fotoğrafların eksiksizliği (orijinal eksikse kısmi yedek) */
  media: MediaStatus;
}

interface Journal {
  id: string;
  phase: 'swapping' | 'verifying' | 'committed';
  stagingDir: string;
  oldDir: string;
  startedAt: string;
}

function checkCancel(c?: CancelToken) {
  if (c?.cancelled) throw new BackupError('CANCELLED', 'Geri yükleme iptal edildi. Mevcut verileriniz değişmedi.');
}

async function writeJson(fs: BackupFs, rel: string, v: unknown) {
  const w = fs.openWrite(rel);
  try {
    await w.write(new TextEncoder().encode(JSON.stringify(v)));
  } finally {
    w.close();
  }
}

async function readJournal(fs: BackupFs): Promise<Journal | 'corrupt' | null> {
  if (!fs.exists(JOURNAL)) return null;
  try {
    const r = fs.openRead(JOURNAL);
    try {
      const j = JSON.parse(new TextDecoder().decode(await r.read(64 * 1024))) as Journal;
      return j && typeof j.stagingDir === 'string' && typeof j.oldDir === 'string' ? j : 'corrupt';
    } finally {
      r.close();
    }
  } catch {
    return 'corrupt';
  }
}

/** Uygulamanın kendi migration'larından o sürümün başvuru şeması (önbellekli). */
const refCache = new Map<number, string[]>();
async function referenceSchema(platform: BackupPlatform, version: number): Promise<string[]> {
  const hit = refCache.get(version);
  if (hit) return hit;
  const rel = `${WORK_DIR}/ref-${version}.db`;
  platform.fs.mkdirp(WORK_DIR);
  platform.fs.remove(rel);
  const o = await platform.openDb(rel);
  try {
    await migrate(
      o.db,
      MIGRATIONS.filter((m) => m.version <= version),
    );
    const sig = await schemaSignature(o.db);
    refCache.set(version, sig);
    return sig;
  } finally {
    await o.close();
    platform.fs.remove(rel);
  }
}

/** Yalnızca bu modülün geçici klasörleri (günlük yoksa). */
export function cleanupRestoreLeftovers(fs: BackupFs): void {
  if (fs.exists(JOURNAL)) return;
  fs.remove(STAGING_DIR);
  fs.remove(OLD_DIR);
}

export function estimateDataBytes(fs: BackupFs, dbPath: string, dbBytes?: number): number {
  let n = dbBytes ?? (fs.size(dbPath) ?? 0) + (fs.size(`${dbPath}-wal`) ?? 0);
  const walk = (rel: string, depth: number) => {
    if (depth > 4) return;
    for (const name of fs.list(rel)) {
      const p = `${rel}/${name}`;
      if (fs.isDirectory(p)) walk(p, depth + 1);
      else n += fs.size(p) ?? 0;
    }
  };
  if (fs.exists(PHOTOS_DIR)) walk(PHOTOS_DIR, 1);
  return n;
}

export interface InspectOptions {
  platform: BackupPlatform;
  source: BackupSource;
  cancel?: CancelToken;
  onProgress?: (p: Progress<RestoreStage>) => void;
  newId?: () => string;
}

export async function inspectBackup(o: InspectOptions): Promise<RestorePreview> {
  const { platform, source, cancel } = o;
  const fs = platform.fs;
  const id = (o.newId ?? (() => `rs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`))();
  const stagingDir = `${STAGING_DIR}/${id}`;
  const progress = (stage: RestoreStage, done: number, total: number | null) => o.onProgress?.({ stage, done, total });
  cleanupRestoreLeftovers(fs);
  let r: ReadHandle | null = null;
  try {
    progress('okunuyor', 0, null);
    r = source.open();
    const entries = await scanTar(r, { maxEntries: MAX_ENTRIES });
    const me = entries.find((e) => e.name === MANIFEST_ENTRY);
    if (!me) throw new BackupError('MANIFEST', 'Bu dosya bir Keşfiyat yedeği değil (yedek bilgisi yok).');
    const manifest = parseManifest(await readEntryBytes(r, me, MANIFEST_MAX_BYTES));
    if (manifest.schemaVersion > LATEST_SCHEMA_VERSION) {
      throw new BackupError('SCHEMA_TOO_NEW', `Bu yedek Keşfiyat’ın daha yeni bir sürümüyle (veri sürümü ${manifest.schemaVersion}) oluşturulmuş. Uygulamayı güncelleyip tekrar deneyin.`);
    }
    // Arşivdeki dosya kümesi manifestle BİREBİR aynı olmalı (fazla/eksik/boyut farkı yok)
    // Veritabanı girişinin adı biçime bağlıdır (eski biçimde LEGACY_DB_ENTRY); staging'e her zaman DB_ENTRY olarak yazılır.
    const expected = new Map<string, { size: number; sha256: string }>([[manifest.database.path, manifest.database], ...manifest.files.map((f) => [f.path, f] as const)]);
    const data = entries.filter((e) => e.name !== MANIFEST_ENTRY);
    for (const e of data) {
      const x = expected.get(e.name);
      if (!x) throw new BackupError('MANIFEST', `Yedekte beklenmeyen dosya: ${e.name}`);
      if (x.size !== e.size) throw new BackupError('CHECKSUM', `Dosya boyutu yedek bilgisiyle tutmuyor: ${e.name}`);
    }
    if (data.length !== expected.size) throw new BackupError('MISSING_FILE', 'Yedekte bilgi dosyasında listelenen bazı dosyalar eksik.');

    // Boş alan: staging (içerik) + güvenlik yedeği (mevcut veri) + pay
    const need = Math.ceil(manifest.contentBytes * 1.05 + estimateDataBytes(fs, platform.dbPath) * 1.05) + 2 * 1024 * 1024;
    const avail = fs.availableBytes();
    if (avail !== null && avail < need) {
      throw new BackupError('NO_SPACE', `Geri yükleme için yaklaşık ${mb(need)} boş alan gerekiyor (yedek + mevcut verinin güvenlik kopyası), cihazda ${mb(avail)} var.`);
    }

    progress('cikariliyor', 0, manifest.contentBytes);
    fs.mkdirp(stagingDir);
    let done = 0;
    for (const e of data) {
      checkCancel(cancel);
      const target = `${stagingDir}/${e.name === manifest.database.path ? DB_ENTRY : e.name}`;
      fs.mkdirp(target.slice(0, target.lastIndexOf('/')));
      const w = fs.openWrite(target);
      const h = new Sha256();
      try {
        await streamEntry(r, e, CHUNK, async (c) => {
          checkCancel(cancel);
          h.update(c);
          await w.write(c);
          done += c.length;
          progress('cikariliyor', done, manifest.contentBytes);
        });
      } finally {
        w.close();
      }
      if (h.hex() !== expected.get(e.name)?.sha256) throw new BackupError('CHECKSUM', `Doğrulama özeti tutmuyor; yedek dosyası bozuk veya eksik aktarılmış (${e.name}).`);
    }
    r.close();
    r = null;

    progress('dogrulaniyor', 0, null);
    const dbRel = `${stagingDir}/${DB_ENTRY}`;
    let facts: DbFacts;
    let migratedFrom: number | null = null;
    const opened = await platform.openDb(dbRel);
    try {
      await checkIntegrity(opened.db);
      facts = await readFacts(opened.db);
      if (facts.schemaVersion !== manifest.schemaVersion) throw new BackupError('DB_INVALID', 'Veritabanı sürümü yedek bilgisiyle tutmuyor.');
      if (facts.schemaVersion > LATEST_SCHEMA_VERSION) throw new BackupError('SCHEMA_TOO_NEW', 'Bu yedek Keşfiyat’ın daha yeni bir sürümüyle oluşturulmuş.');
      // Önce yapı: beklenmeyen tetikleyici/tablo varken migration (yazma) yapılmaz
      compareSchemas(await schemaSignature(opened.db), await referenceSchema(platform, facts.schemaVersion));
      compareCounts(facts.counts, manifest.counts);
      const listed = new Set([...manifest.files.map((f) => f.path), ...manifest.missing.map((m) => m.path)]);
      const refs = new Set(facts.photoRefs.map((p) => p.path));
      const unref = facts.photoRefs.find((p) => !listed.has(p.path));
      if (unref) throw new BackupError('MISSING_FILE', `Fotoğraf kaydının dosyası yedekte yok: ${unref.path}`);
      const orphan = manifest.files.find((f) => !refs.has(f.path));
      if (orphan) throw new BackupError('MANIFEST', `Yedekte hiçbir kayda ait olmayan dosya var: ${orphan.path}`);
      if (facts.schemaVersion < LATEST_SCHEMA_VERSION) {
        migratedFrom = facts.schemaVersion;
        await migrate(opened.db);
        await checkIntegrity(opened.db);
        compareSchemas(await schemaSignature(opened.db), await referenceSchema(platform, LATEST_SCHEMA_VERSION));
        facts = await readFacts(opened.db);
      }
    } finally {
      await opened.close();
    }
    const warnings: string[] = [];
    const mo = manifest.missing.filter((m) => m.role === 'original').length;
    if (mo) warnings.push(`Yedek alınırken ${mo} fotoğrafın orijinal dosyası eksikti; bu fotoğraflar geri yüklenmeyecek (kayıt ve ölçüleri gelir).`);
    if (migratedFrom !== null) warnings.push(`Yedek eski bir sürümden (veri sürümü ${migratedFrom}); geri yüklemeden önce güncellendi.`);
    return { manifest, sourceName: source.name, sourceSize: source.size, stagingDir, facts, migratedFrom, warnings, media: mediaStatus(manifest.files, manifest.missing) };
  } catch (e) {
    r?.close();
    fs.remove(stagingDir);
    throw asBackupError(e, 'ARCHIVE');
  }
}

/** Geri yükleme sırasında mevcut veritabanının günlükteki yeri (oldDir altında) */
const OLD_DB = 'db/kesfiyat.db';

/** Eski sürümün yarıda bıraktığı günlükte eski veritabanı eski adla durur; kurtarma ikisini de tanır. */
function journalOldDb(fs: BackupFs, oldDir: string): string {
  const current = `${oldDir}/${OLD_DB}`;
  const legacy = `${oldDir}/${LEGACY_RESTORE_OLD_DB}`;
  return !fs.exists(current) && fs.exists(legacy) ? legacy : current;
}

export function discardPreview(platform: BackupPlatform, p: RestorePreview): void {
  if (!platform.fs.exists(JOURNAL)) platform.fs.remove(p.stagingDir);
}

/** Günlükteki adımları ters sırada, varlık kontrolüyle geri alır (her durumda güvenli, tekrar çağrılabilir). */
async function rollback(platform: BackupPlatform, j: Journal): Promise<void> {
  const fs = platform.fs;
  const stagedDb = `${j.stagingDir}/${DB_ENTRY}`;
  const stagedPhotos = `${j.stagingDir}/${PHOTOS_DIR}`;
  const oldDb = journalOldDb(fs, j.oldDir);
  const oldPhotos = `${j.oldDir}/${PHOTOS_DIR}`;
  // D geri: yeni veritabanı → staging (yalnızca eski veritabanı güvende ise)
  if (fs.exists(platform.dbPath) && fs.exists(oldDb)) {
    if (!fs.exists(stagedDb)) {
      fs.mkdirp(`${j.stagingDir}/database`);
      await platform.moveDbFiles(platform.dbPath, stagedDb);
    } else await removeDbFiles(fs, platform.dbPath);
  }
  // C geri
  if (fs.exists(PHOTOS_DIR) && fs.exists(oldPhotos)) {
    if (!fs.exists(stagedPhotos)) await fs.move(PHOTOS_DIR, stagedPhotos);
    else fs.remove(PHOTOS_DIR);
  }
  if (fs.exists(PHOTOS_DIR) && !fs.exists(oldPhotos) && fs.exists(`${j.oldDir}/photos-yoktu`)) {
    // başlangıçta fotoğraf klasörü yoktu: staging'den gelen klasör geri alınır
    if (!fs.exists(stagedPhotos)) await fs.move(PHOTOS_DIR, stagedPhotos);
    else fs.remove(PHOTOS_DIR);
  }
  // B geri
  if (fs.exists(oldDb) && !fs.exists(platform.dbPath)) await platform.moveDbFiles(oldDb, platform.dbPath);
  // A geri
  if (fs.exists(oldPhotos) && !fs.exists(PHOTOS_DIR)) await fs.move(oldPhotos, PHOTOS_DIR);
}

/** Klasördeki dosyaların göreli yolları (fotoğraf düzeni en fazla birkaç seviye; derinlik sınırlı). */
function walkFiles(fs: BackupFs, dir: string, depth = 6): string[] {
  if (depth < 0 || !fs.isDirectory(dir)) return [];
  const out: string[] = [];
  for (const n of fs.list(dir)) {
    const p = `${dir}/${n}`;
    if (fs.isDirectory(p)) out.push(...walkFiles(fs, p, depth - 1));
    else out.push(p);
  }
  return out;
}

async function readPreserveList(fs: BackupFs, oldDir: string): Promise<string[]> {
  const rel = `${oldDir}/${PRESERVE_LIST}`;
  if (!fs.exists(rel)) return [];
  try {
    const r = fs.openRead(rel);
    try {
      const v: unknown = JSON.parse(new TextDecoder().decode(await r.read(MANIFEST_MAX_BYTES)));
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.startsWith(`${PHOTOS_DIR}/`) && !x.includes('..')) : [];
    } finally {
      r.close();
    }
  } catch {
    return [];
  }
}

/**
 * Başarılı değişimden sonra eski fotoğraf klasöründe kalan ve güvenlik yedeğine GİRMEYEN dosyaları
 * (kayıtsız/sahipsiz) silmek yerine korunan-dosyalar/ altına taşır. Tekrar çağrılabilir (taşınmış olan atlanır).
 */
async function preserveUnbacked(fs: BackupFs, oldDir: string): Promise<number> {
  const list = await readPreserveList(fs, oldDir);
  const stamp = oldDir.split('/').pop() ?? 'eski';
  let n = 0;
  for (const p of list) {
    const src = `${oldDir}/${p}`;
    if (!fs.exists(src) || fs.isDirectory(src)) continue;
    const dst = `${PRESERVED_DIR}/${stamp}/${p}`;
    fs.mkdirp(dst.slice(0, dst.lastIndexOf('/')));
    await fs.move(src, dst);
    n++;
  }
  return n;
}

async function removeDbFiles(fs: BackupFs, rel: string) {
  for (const s of ['', '-wal', '-shm', '-journal']) fs.remove(rel + s);
}

export interface ApplyOptions {
  platform: BackupPlatform;
  live: LiveDatabase;
  preview: RestorePreview;
  onProgress?: (p: Progress<RestoreStage>) => void;
  now?: () => Date;
  /** Test: güvenlik yedeği yerine verilen sonucu kullan */
  safetyBackup?: (live: LiveDatabase) => Promise<CreatedBackup>;
  /** Devam eden dosya yazmaları (fotoğraf içe aktarma); değiştirme başlamadan hemen önce yeniden kontrol edilir */
  pendingWrites?: () => number;
}

export interface ApplyResult {
  safety: CreatedBackup;
  /** Güvenlik yedeğine girmeyen ama silinmeyip korunan-dosyalar/ altına taşınan dosya sayısı */
  preservedFiles: number;
}

/**
 * Onaylanmış geri yükleme. Değiştirme aşamasına geçildiyse (başarı veya geri alma) canlı bağlantı KAPALI döner:
 * çağıran uygulama veritabanını yeniden açmalıdır. Güvenlik yedeği veya ön koşul hatasında bağlantı açık ve
 * yazılabilir kalır (veri değişmedi).
 */
export async function applyRestore(o: ApplyOptions): Promise<ApplyResult> {
  const { platform, live, preview } = o;
  if (!platform.fs.exists(`${preview.stagingDir}/${DB_ENTRY}`)) throw new BackupError('RESTORE_FAILED', 'Doğrulanmış yedek verisi bulunamadı; yedeği yeniden seçin.');

  // Yazma sınırı: daha önce kabul edilmiş yazmalar tamamlanır, sonra kapı kapanır. Güvenlik yedeğinin anlık görüntüsü
  // ile canlı veritabanının değiştirilmesi arasında hiçbir yazma başarılı dönemez (geç gelen RESTORE_IN_PROGRESS alır).
  // Canlı veritabanı değiştirilmeden vazgeçilirse kapı yeniden açılır; değiştirmeye geçildiyse bağlantı zaten kapanır.
  await live.db.blockWrites();
  try {
    return await swapIn(o);
  } finally {
    // Değiştirmeye geçilmediyse bağlantı yeniden yazılabilir olur (koruma bağlantıya özeldir; yeniden açılışta da kalkar)
    if (!live.db.isClosed) await live.db.unblockWrites().catch(() => undefined);
  }
}

async function swapIn(o: ApplyOptions): Promise<ApplyResult> {
  const { platform, live, preview } = o;
  const fs = platform.fs;
  const progress = (stage: RestoreStage) => o.onProgress?.({ stage, done: 0, total: null });
  progress('guvenlik-yedegi');
  let safety: CreatedBackup;
  try {
    safety = o.safetyBackup ? await o.safetyBackup(live) : await createBackup({ platform, live: live.db, kind: 'safety', now: o.now });
  } catch (e) {
    const be = asBackupError(e);
    throw new BackupError('SAFETY_BACKUP', `Mevcut verilerin güvenlik yedeği alınamadığı için geri yükleme yapılmadı. Verileriniz değişmedi. (${be.message})`);
  }
  if ((o.pendingWrites?.() ?? 0) > 0) {
    throw new BackupError('BUSY', `Bir fotoğraf hâlâ kaydediliyor; geri yükleme yapılmadı. Verileriniz değişmedi. Güvenlik yedeği: ${safety.fileName}`);
  }

  // Güvenli geri dönüş denetimi: cihazda erişilebilen ve bir kayda ait HER dosya güvenlik yedeğinde olmalı.
  // Doğrulanamıyorsa değiştirme başlamaz.
  const backed = new Set(safety.manifest.files.map((f) => f.path));
  const referencedNotBacked = new Set(safety.manifest.missing.map((m) => m.path));
  const onDisk = walkFiles(fs, PHOTOS_DIR);
  const unsafe = onDisk.find((p) => referencedNotBacked.has(p));
  if (unsafe) {
    throw new BackupError('SAFETY_BACKUP', 'Güvenlik yedeği bu telefondaki bir fotoğraf dosyasını içermiyor; geri yükleme yapılmadı. Verileriniz değişmedi.');
  }
  // Kayda ait olmayan dosyalar (yedeğe girmez): silinmez, değişimden sonra korunan-dosyalar/ altına taşınır
  const preserve = onDisk.filter((p) => !backed.has(p));

  const j: Journal = { id: preview.manifest.backupId, phase: 'swapping', stagingDir: preview.stagingDir, oldDir: `${OLD_DIR}/${preview.stagingDir.split('/').pop()}`, startedAt: (o.now ?? (() => new Date()))().toISOString() };
  progress('degistiriliyor');
  await writeJson(fs, JOURNAL, j);
  try {
    await live.quiesceAndClose();
    fs.mkdirp(`${j.oldDir}/db`);
    await writeJson(fs, `${j.oldDir}/${PRESERVE_LIST}`, preserve);
    if (fs.exists(PHOTOS_DIR)) await fs.move(PHOTOS_DIR, `${j.oldDir}/${PHOTOS_DIR}`);
    else await writeJson(fs, `${j.oldDir}/photos-yoktu`, {});
    if (fs.exists(platform.dbPath)) await platform.moveDbFiles(platform.dbPath, `${j.oldDir}/${OLD_DB}`);
    if (fs.exists(`${j.stagingDir}/${PHOTOS_DIR}`)) await fs.move(`${j.stagingDir}/${PHOTOS_DIR}`, PHOTOS_DIR);
    await platform.moveDbFiles(`${j.stagingDir}/${DB_ENTRY}`, platform.dbPath);

    j.phase = 'verifying';
    await writeJson(fs, JOURNAL, j);
    progress('kontrol');
    const opened = await platform.openDb(platform.dbPath);
    try {
      await checkIntegrity(opened.db);
      const facts = await readFacts(opened.db);
      if (facts.schemaVersion !== LATEST_SCHEMA_VERSION) throw new BackupError('RESTORE_FAILED', 'Geri yüklenen veritabanı sürümü beklenmiyor.');
      compareCounts(facts.counts, preview.facts.counts);
    } finally {
      await opened.close();
    }
  } catch (e) {
    await rollback(platform, j);
    fs.remove(j.oldDir);
    fs.remove(j.stagingDir);
    fs.remove(JOURNAL);
    const be = asBackupError(e, 'RESTORE_FAILED');
    throw new BackupError('RESTORE_FAILED', `Geri yükleme tamamlanamadı; önceki verileriniz geri getirildi. (${be.message}) Güvenlik yedeği: ${safety.fileName}`);
  }

  j.phase = 'committed';
  await writeJson(fs, JOURNAL, j);
  const preservedFiles = await preserveUnbacked(fs, j.oldDir);
  fs.remove(j.oldDir);
  fs.remove(j.stagingDir);
  fs.remove(JOURNAL);
  progress('tamamlandi');
  return { safety, preservedFiles };
}

export type RecoveryResult = { action: 'none' } | { action: 'rolled-back' } | { action: 'finalized' };

/**
 * Açılışta, veritabanı AÇILMADAN önce çağrılır. Yarım kalmış geri yükleme varsa: tamamlanmış (committed) ise
 * temizler; aksi halde (değiştirme/denetim sırasında kesinti, bozuk günlük) eski veriyi geri getirir.
 * Ayrıca yarım kalmış yedek oluşturma artıkları temizlenir.
 */
export async function recoverInterruptedRestore(platform: BackupPlatform): Promise<RecoveryResult> {
  const fs = platform.fs;
  for (const n of fs.list(BACKUP_DIR)) if (n.endsWith('.partial')) fs.remove(`${BACKUP_DIR}/${n}`);
  fs.remove(WORK_DIR);
  const j = await readJournal(fs);
  if (j === null) {
    cleanupRestoreLeftovers(fs);
    return { action: 'none' };
  }
  if (j !== 'corrupt' && j.phase === 'committed') {
    await preserveUnbacked(fs, j.oldDir);
    fs.remove(j.oldDir);
    fs.remove(j.stagingDir);
    fs.remove(JOURNAL);
    return { action: 'finalized' };
  }
  if (j === 'corrupt') {
    // Günlük okunamıyor: tek bir eski veri klasörü varsa onu geri getir
    const olds = fs.list(OLD_DIR);
    const stagings = fs.list(STAGING_DIR);
    if (olds.length === 1) {
      await rollback(platform, { id: '?', phase: 'swapping', oldDir: `${OLD_DIR}/${olds[0]}`, stagingDir: `${STAGING_DIR}/${stagings[0] ?? olds[0]}`, startedAt: '' });
    }
  } else await rollback(platform, j);
  fs.remove(OLD_DIR);
  fs.remove(STAGING_DIR);
  fs.remove(JOURNAL);
  return { action: 'rolled-back' };
}
