/**
 * Web demo: IndexedDB arka ucu (yalnızca bu uygulamanın kendi veritabanı: "kesfiyat-demo-files").
 * Başka sitelerin veya uygulamaların verisine erişmez; demo sıfırlaması yalnızca bu deponun içeriğini siler.
 */
import type { FileBackend } from './demoFileStore';

export const DEMO_IDB_NAME = 'kesfiyat-demo-files';
const STORE = 'files';

type Req<T> = { result: T; error: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null };
type Tx = { objectStore(n: string): Store; oncomplete: (() => void) | null; onerror: (() => void) | null; onabort: (() => void) | null; error: unknown };
type Store = { put(v: string, k: string): unknown; delete(k: string): unknown; clear(): unknown; openCursor(): Req<{ key: string; value: string; continue(): void } | null> };
type Db = { transaction(n: string, m: 'readonly' | 'readwrite'): Tx; objectStoreNames: { contains(n: string): boolean }; createObjectStore(n: string): unknown; close(): void };
type Factory = { open(name: string, version: number): Req<Db> & { onupgradeneeded: (() => void) | null; onblocked: (() => void) | null } };

function asError(e: unknown, fallback: string): Error {
  return e instanceof Error ? e : new Error(fallback);
}

function done(tx: Tx): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(asError(tx.error, 'IndexedDB yazma hatası'));
    tx.onabort = () => reject(asError(tx.error, 'IndexedDB işlemi iptal edildi'));
  });
}

/** IndexedDB yoksa veya açılamıyorsa (ör. bazı gizli pencere modları) null döner; çağıran oturumluk depoya geçer. */
export async function openIndexedDbBackend(timeoutMs = 4000): Promise<FileBackend | null> {
  const idb = (globalThis as unknown as { indexedDB?: Factory }).indexedDB;
  if (!idb) return null;
  const db = await new Promise<Db | null>((resolve) => {
    let settled = false;
    const finish = (v: Db | null) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    const t = setTimeout(() => finish(null), timeoutMs);
    try {
      const req = idb.open(DEMO_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        clearTimeout(t);
        finish(req.result);
      };
      req.onerror = () => {
        clearTimeout(t);
        finish(null);
      };
      req.onblocked = () => undefined;
    } catch {
      clearTimeout(t);
      finish(null);
    }
  });
  if (!db) return null;
  const write = (fn: (s: Store) => void) => {
    const tx = db.transaction(STORE, 'readwrite');
    fn(tx.objectStore(STORE));
    return done(tx);
  };
  return {
    loadAll() {
      return new Promise((resolve, reject) => {
        const out = new Map<string, string>();
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return resolve(out);
          if (typeof c.value === 'string') out.set(String(c.key), c.value);
          c.continue();
        };
        req.onerror = () => reject(asError(req.error, 'IndexedDB okunamadı'));
      });
    },
    put: (k, v) => write((s) => s.put(v, k)),
    remove: (k) => write((s) => s.delete(k)),
    clear: () => write((s) => s.clear()),
  };
}
