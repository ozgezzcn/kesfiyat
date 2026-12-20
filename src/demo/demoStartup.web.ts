/**
 * Web demo açılışı (yalnızca web demo paketi). Veritabanı açılmadan ÖNCE ve açıldıktan SONRA çalışır:
 *
 * Önce (beforeOpen):
 *  1. Sekme kilidi (Web Locks): aynı tarayıcıda demo yalnızca bir sekmede veritabanını açar. expo-sqlite web,
 *     OPFS dosyalarına özel erişim tutamacı alır; ikinci sekme beklemek yerine açık bir mesaj görür.
 *  2. Dosya deposu: IndexedDB destekli fotoğraf deposu belleğe yüklenir ve web bağdaştırıcılarına bağlanır.
 *  3. Sıfırlama istendiyse (?demo-reset=1) veya önceki örnek veri yüklemesi yarım kaldıysa: yalnızca bu demonun
 *     veritabanı, fotoğraf deposu ve "kesfiyat." önekli anahtarları silinir (tema tercihi korunur).
 * Sonra (afterOpen):
 *  4. Veritabanı boşsa örnek veri bir kez yüklenir (yükleme bitene kadar "pending" işareti tutulur). Bu ilk yükleme
 *     sırasında SQLite günlüğü bellekte tutulur (withMemoryJournal), ardından önceki moda dönülür.
 */
import { deleteDatabaseAsync } from 'expo-sqlite';

import { DATABASE_NAME } from '../database/expoDriver';
import type { RepoContext } from '../database/repositories/context';
import { expoImageDeriver, expoPhotoFiles } from '../features/photos/expoPhotoFiles';
import { THUMB_MAX } from '../features/photos/photoImport';
import { setWebFileStorage } from '../store/webFileStorage';
import { WEB_KEY_PREFIX, webLocalStorage } from '../store/webStorage';
import { DEMO_KEYS, DEMO_RESET_PARAM } from './config';
import { CachedFileStore } from './demoFileStore';
import { DEMO_KITCHEN_PHOTO, isDemoDatabaseEmpty, seedDemoData, type DemoPhotoWriter } from './demoSeed';
import { openIndexedDbBackend } from './indexedDbBackend';
import { kitchenPhotoUri } from './samplePhoto.web';

const THEME_KEY = `${WEB_KEY_PREFIX}pref.theme`;
const LOCK_NAME = 'kesfiyat-demo-database';
const LOCK_WAIT_MS = 6000;

export class DemoStartupError extends Error {}

let lockHeld = false;
let fileStore: CachedFileStore | null = null;

type StorageListener = (s: DemoStorageStatus) => void;
export interface DemoStorageStatus {
  /** Değişiklikler sayfa yenilense de korunuyor mu */
  persistent: boolean;
  reason: string | null;
}
let status: DemoStorageStatus = { persistent: true, reason: null };
const listeners = new Set<StorageListener>();

export function demoStorageStatus(): DemoStorageStatus {
  return status;
}

export function onDemoStorageStatus(fn: StorageListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setStatus(next: DemoStorageStatus) {
  status = next;
  for (const l of listeners) l(next);
}

type LockManager = { request(name: string, opts: { signal?: AbortSignal }, cb: () => Promise<void>): Promise<void> };

/** Sayfa açık kaldığı sürece tutulan sekme kilidi. Önceki sayfa (yenileme) kilidi bırakana kadar kısa süre beklenir. */
async function acquireTabLock(): Promise<void> {
  if (lockHeld) return;
  const locks = (globalThis as unknown as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks) {
    lockHeld = true; // Web Locks yok (çok eski tarayıcı): kilitsiz devam edilir
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), LOCK_WAIT_MS);
    locks
      .request(LOCK_NAME, { signal: ac.signal }, () => {
        clearTimeout(timer);
        lockHeld = true;
        resolve();
        return new Promise<void>(() => undefined); // sayfa kapanınca tarayıcı bırakır
      })
      .catch(() => {
        clearTimeout(timer);
        if (!lockHeld) reject(new DemoStartupError('Keşfiyat demosu bu tarayıcıda başka bir sekmede açık. Diğer sekmeyi kapatıp “Tekrar dene”ye dokunun.'));
      });
  });
}

/** Adres çubuğundaki sıfırlama isteğini okur ve adresten kaldırır (yenilemede tekrar sıfırlanmaz). */
function takeResetRequest(): boolean {
  const loc = (globalThis as unknown as { location?: Location }).location;
  const hist = (globalThis as unknown as { history?: History }).history;
  if (!loc) return false;
  const url = new URL(loc.href);
  if (!url.searchParams.has(DEMO_RESET_PARAM)) return false;
  url.searchParams.delete(DEMO_RESET_PARAM);
  try {
    hist?.replaceState(hist.state, '', url.pathname + url.search + url.hash);
  } catch {
    // adres güncellenemezse sorun değil
  }
  return true;
}

/** YALNIZCA bu demonun verilerini siler: SQLite veritabanı, IndexedDB fotoğraf deposu, "kesfiyat." anahtarları. */
async function wipeDemoData(store: CachedFileStore): Promise<void> {
  try {
    await deleteDatabaseAsync(DATABASE_NAME);
  } catch {
    // veritabanı hiç oluşturulmamış olabilir
  }
  await store.clear();
  const ls = webLocalStorage();
  if (ls) {
    const keys = Array.from({ length: ls.length }, (_, i) => ls.key(i)).filter((k): k is string => !!k && k.startsWith(WEB_KEY_PREFIX) && k !== THEME_KEY);
    for (const k of keys) ls.removeItem(k);
  }
}

export const OPFS_UNAVAILABLE =
  'Bu tarayıcı, demo verilerini saklamak için gereken depolama alanını (Origin Private File System) açamadı. Özel/gizli pencere, kısıtlı depolama ayarı veya eski bir tarayıcı olabilir. Demoyu güncel Chrome, Edge, Firefox ya da Safari’nin normal penceresinde açın.';

/**
 * expo-sqlite web veritabanını OPFS üzerinde tutar; OPFS yoksa bellek içi veritabanı da açılamaz. Sonsuz yükleme
 * veya teknik hata yerine nedeni baştan açıkça söylenir.
 */
async function assertOpfs(): Promise<void> {
  const storage = (globalThis as unknown as { navigator?: { storage?: { getDirectory?: () => Promise<unknown> } } }).navigator?.storage;
  if (!storage?.getDirectory) throw new DemoStartupError(OPFS_UNAVAILABLE);
  try {
    await storage.getDirectory();
  } catch {
    throw new DemoStartupError(OPFS_UNAVAILABLE);
  }
}

export async function demoBeforeOpen(): Promise<void> {
  await acquireTabLock();
  await assertOpfs();
  if (!fileStore) {
    fileStore = await CachedFileStore.open(await openIndexedDbBackend());
    setWebFileStorage(fileStore);
    if (!fileStore.persistent) setStatus({ persistent: false, reason: fileStore.notPersistentReason });
    fileStore.onPersistenceLost((reason) => setStatus({ persistent: false, reason }));
  }
  const reset = takeResetRequest();
  const half = webLocalStorage()?.getItem(DEMO_KEYS.seed) === 'pending';
  if (reset || half) await wipeDemoData(fileStore);
}

/** Örnek fotoğraf dosyaları: orijinal + küçük resim, gerçek içe aktarma ile aynı klasör düzeni. */
const writeKitchenPhoto: DemoPhotoWriter = async ({ photoId, jobId }) => {
  const dir = `photos/${jobId}/${photoId}`;
  const original = `${dir}/original.jpg`;
  const thumb = `${dir}/thumb.jpg`;
  expoPhotoFiles.ensureDir(dir);
  if (!expoPhotoFiles.exists(original)) await expoPhotoFiles.copyIn(kitchenPhotoUri(), original);
  let thumbnailPath = '';
  try {
    await expoImageDeriver.derive(original, THUMB_MAX, thumb);
    thumbnailPath = thumb;
  } catch {
    // küçük resim yoksa uygulama orijinali gösterir
  }
  return { relativePath: original, thumbnailPath, previewPath: '', ...DEMO_KITCHEN_PHOTO, mimeType: 'image/jpeg', fileSize: expoPhotoFiles.sizeOf(original) ?? 0 };
};

const RESTORABLE_JOURNAL = /^(wal|delete|truncate|persist)$/i;

/**
 * Örnek veri, üretim depoları üzerinden yaklaşık 100 ayrı transaction ile yazılır. Tarayıcıdaki OPFS veritabanında
 * her transaction'ın günlük (WAL/journal) dosyası işlemleri ~24 ms sürer (Chrome ölçümü: 50 ayrı INSERT 1,2 s;
 * bellek içi günlükle 0,27 s). Yalnızca bu ilk yüklemede günlük bellekte tutulur; transaction'lar ve geri almalar
 * aynen çalışır. Yükleme yarıda kalırsa "pending" işareti sayesinde sonraki açılışta demo veritabanı tamamen
 * silinip yeniden oluşturulur. Bittiğinde (hata olsa da) önceki günlük moduna dönülür.
 */
export async function withMemoryJournal(ctx: RepoContext, fn: () => Promise<void>): Promise<void> {
  const prev = (await ctx.db.get<{ journal_mode: string }>('PRAGMA journal_mode'))?.journal_mode ?? '';
  const restore = RESTORABLE_JOURNAL.test(prev) ? prev.toUpperCase() : 'WAL';
  await ctx.db.exec('PRAGMA journal_mode = MEMORY');
  try {
    await fn();
  } catch (e) {
    await ctx.db.exec(`PRAGMA journal_mode = ${restore}`).catch(() => undefined); // asıl hata iletilir
    throw e;
  }
  await ctx.db.exec(`PRAGMA journal_mode = ${restore}`);
}

export async function demoAfterOpen(ctx: RepoContext): Promise<void> {
  if (!(await isDemoDatabaseEmpty(ctx))) return;
  const ls = webLocalStorage();
  ls?.setItem(DEMO_KEYS.seed, 'pending');
  await withMemoryJournal(ctx, async () => {
    await seedDemoData(ctx, { writePhoto: writeKitchenPhoto });
  });
  await fileStore?.flush();
  ls?.setItem(DEMO_KEYS.seed, new Date().toISOString());
}

/** Açılış hatasını ziyaretçinin anlayacağı dile çevirir (teknik ayrıntı altta kalır). */
export function describeDemoStartupError(message: string): string {
  if (/başka bir sekmede|Origin Private File System/.test(message)) return message;
  if (/AccessHandle|NoModificationAllowed|getDirectory|SecurityError|UnknownError|transient reason|storage|OPFS|Failed to initialize/i.test(message)) {
    return `Bu tarayıcı oturumunda demo verileri açılamadı. Demo başka bir sekmede açıksa o sekmeyi kapatın; gizli pencere kullanıyorsanız normal bir pencerede veya güncel Chrome, Safari, Edge ya da Firefox ile açın. (${message})`;
  }
  return message;
}
