/**
 * YALNIZCA WEB (görsel inceleme/otomatik UI testi) bağdaştırıcısı — Metro bu dosyayı yalnızca web paketine alır;
 * iOS/Android paketine girmez (orada expoPlatform.ts kullanılır).
 *
 * Bu bir SİMÜLASYONDUR: yedekleme ve geri yükleme mantığı (arşiv, SHA-256, doğrulama, staging, günlük, rollback)
 * aynı kodla çalışır; ancak dosya sistemi tarayıcı belleğidir (fotoğraflar localStorage'daki web fotoğraf
 * deposundan okunur), veritabanı anlık görüntüsü serileştirme ile alınır, dosya seçimi <input type=file>,
 * dışa aktarma tarayıcı indirmesidir. Native dosya sistemi, sistem paylaşım penceresi ve gerçek boş alan
 * davranışını TEST ETMEZ.
 */
import { backupDatabaseAsync, deleteDatabaseAsync, deserializeDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { Database, type SqlDriver, type SqlParam } from '../database/database';
import { appRawDatabase, DATABASE_NAME } from '../database/expoDriver';
import { LEGACY_BACKUP_EXT, type KeyValueStorage } from '../compat/legacyBrand';
import { webFileStorage } from '../store/webFileStorage';
import { WEB_KEY_PREFIX } from '../store/webStorage';
import { BackupError } from './errors';
import { BACKUP_EXT } from './manifest';
import type { BackupSource } from './restore';
import type { BackupDevice } from './service';
import type { BackupFs, BackupPlatform, OpenedDb, ReadHandle, WriteHandle } from './types';

const PHOTO_KEY = `${WEB_KEY_PREFIX}webfs:`;
const ls = (): KeyValueStorage => {
  const s = webFileStorage();
  if (!s) throw new BackupError('IO', 'Tarayıcı depolaması kullanılamıyor.');
  return s;
};

const DB_PATH = `SQLite/${DATABASE_NAME}`;
const mem = new Map<string, Uint8Array>();
let liveDbPresent = true;

const isPhoto = (rel: string) => rel === 'photos' || rel.startsWith('photos/');

function b64ToBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToDataUrl(b: Uint8Array, rel: string): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  const mime = /\.png$/.test(rel) ? 'image/png' : /\.webp$/.test(rel) ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${btoa(bin)}`;
}

function photoKeys(): string[] {
  const s = ls();
  return Array.from({ length: s.length }, (_, i) => s.key(i))
    .filter((k): k is string => !!k && k.startsWith(PHOTO_KEY))
    .map((k) => k.slice(PHOTO_KEY.length));
}

function getFile(rel: string): Uint8Array | null {
  if (rel === DB_PATH) return null;
  if (isPhoto(rel)) {
    const v = ls().getItem(PHOTO_KEY + rel);
    return v ? b64ToBytes(v) : null;
  }
  return mem.get(rel) ?? null;
}

function putFile(rel: string, b: Uint8Array) {
  if (isPhoto(rel)) ls().setItem(PHOTO_KEY + rel, bytesToDataUrl(b, rel));
  else mem.set(rel, b);
}

function allFiles(): string[] {
  return [...mem.keys(), ...photoKeys(), ...(liveDbPresent ? [DB_PATH] : [])];
}

function under(rel: string): string[] {
  return allFiles().filter((f) => f.startsWith(`${rel}/`));
}

function deleteFile(rel: string) {
  if (isPhoto(rel)) ls().removeItem(PHOTO_KEY + rel);
  else mem.delete(rel);
}

function memReader(b: Uint8Array): ReadHandle {
  let pos = 0;
  return {
    size: b.length,
    async read(max) {
      const c = b.subarray(pos, Math.min(b.length, pos + max));
      pos += c.length;
      return c;
    },
    seek(o) {
      pos = o;
    },
    close() {},
  };
}

const webFs: BackupFs = {
  exists: (rel) => (rel === DB_PATH ? liveDbPresent : getFile(rel) !== null || under(rel).length > 0),
  isDirectory: (rel) => under(rel).length > 0,
  size: (rel) => getFile(rel)?.length ?? null,
  list: (rel) => [...new Set(under(rel).map((f) => f.slice(rel.length + 1).split('/')[0]))].sort(),
  mkdirp: () => undefined,
  remove: (rel) => {
    if (rel === DB_PATH) return;
    deleteFile(rel);
    for (const f of under(rel)) deleteFile(f);
  },
  async move(from, to) {
    if (webFs.exists(to)) throw new BackupError('IO', `Hedef zaten var: ${to}`);
    const one = getFile(from);
    const pairs: [string, Uint8Array][] = one ? [[to, one]] : under(from).map((f) => [to + f.slice(from.length), getFile(f) ?? new Uint8Array(0)]);
    for (const [p, b] of pairs) putFile(p, b);
    webFs.remove(from);
  },
  openRead(rel) {
    const b = getFile(rel);
    if (!b) throw new BackupError('IO', `Dosya yok: ${rel}`);
    return memReader(b);
  },
  openWrite(rel): WriteHandle {
    const parts: Uint8Array[] = [];
    return {
      async write(b) {
        parts.push(b.slice());
        // akışın ortasında da okunabilsin (doğrulama aynı tutamaçta yapılmaz; kapanışta birleştirilir)
      },
      close() {
        const n = parts.reduce((a, p) => a + p.length, 0);
        const out = new Uint8Array(n);
        parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
        putFile(rel, out);
      },
    };
  },
  availableBytes: () => null,
};

function driver(db: SQLiteDatabase): SqlDriver {
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, params = []) => ({ changes: (await db.runAsync(sql, [...params] as SqlParam[])).changes }),
    all: (sql, params = []) => db.getAllAsync(sql, [...params] as SqlParam[]),
    get: (sql, params = []) => db.getFirstAsync(sql, [...params] as SqlParam[]),
    close: () => db.closeAsync(),
  };
}

const platform: BackupPlatform = {
  fs: webFs,
  dbPath: DB_PATH,
  appVersion: 'web-simulasyon',
  async snapshot(live, destRel) {
    const raw = appRawDatabase();
    if (!raw) throw new BackupError('IO', 'Veritabanı açık değil.');
    await live.exclusive(async () => {
      mem.set(destRel, await raw.serializeAsync());
    });
  },
  async openDb(rel): Promise<OpenedDb> {
    if (rel === DB_PATH) {
      const raw = await openDatabaseAsync(DATABASE_NAME);
      const db = new Database(driver(raw));
      return { db, close: () => db.close() };
    }
    const bytes = mem.get(rel);
    const raw = bytes ? await deserializeDatabaseAsync(bytes) : await openDatabaseAsync(':memory:');
    const db = new Database({
      ...driver(raw),
      close: async () => {
        mem.set(rel, await raw.serializeAsync());
        await raw.closeAsync();
      },
    });
    return { db, close: () => db.close() };
  },
  async moveDbFiles(from, to) {
    if (from === DB_PATH) {
      const raw = await openDatabaseAsync(DATABASE_NAME);
      const bytes = await raw.serializeAsync();
      await raw.closeAsync();
      await deleteDatabaseAsync(DATABASE_NAME);
      mem.set(to, bytes);
      liveDbPresent = false;
      return;
    }
    if (to === DB_PATH) {
      const bytes = mem.get(from);
      if (!bytes) throw new BackupError('IO', `Dosya yok: ${from}`);
      const src = await deserializeDatabaseAsync(bytes);
      const dest = await openDatabaseAsync(DATABASE_NAME);
      await backupDatabaseAsync({ sourceDatabase: src, destDatabase: dest });
      await src.closeAsync();
      await dest.closeAsync();
      mem.delete(from);
      liveDbPresent = true;
      return;
    }
    await webFs.move(from, to);
  },
};

export function appBackupPlatform(): BackupPlatform {
  return platform;
}

type InputEl = { type: string; accept: string; files: ArrayLike<Blob & { name: string }> | null; onchange: (() => void) | null; oncancel: (() => void) | null; click(): void; style: { display: string }; remove(): void };
type Doc = { createElement(t: string): unknown; body: { appendChild(n: unknown): void } };

export const appBackupDevice: BackupDevice = {
  pickBackupFile() {
    const doc = (globalThis as unknown as { document: Doc }).document;
    const input = doc.createElement('input') as InputEl;
    input.type = 'file';
    input.accept = `${BACKUP_EXT},${LEGACY_BACKUP_EXT},application/octet-stream`;
    input.style.display = 'none';
    doc.body.appendChild(input);
    return new Promise<BackupSource | null>((resolve) => {
      input.oncancel = () => {
        input.remove();
        resolve(null);
      };
      input.onchange = () => {
        const f = input.files?.[0];
        input.remove();
        if (!f) return resolve(null);
        resolve({
          name: f.name,
          size: f.size,
          open: () => {
            let pos = 0;
            return {
              size: f.size,
              async read(max) {
                const c = new Uint8Array(await f.slice(pos, Math.min(f.size, pos + max)).arrayBuffer());
                pos += c.length;
                return c;
              },
              seek(o) {
                pos = o;
              },
              close() {},
            };
          },
        });
      };
      input.click();
    });
  },
  canShare: async () => true,
  async shareFile(rel) {
    const bytes = mem.get(rel);
    if (!bytes) throw new BackupError('IO', 'Yedek dosyası bulunamadı.');
    const g = globalThis as unknown as { URL: { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void }; document: Doc };
    const url = g.URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
    const a = g.document.createElement('a') as { href: string; download: string; click(): void; remove(): void };
    a.href = url;
    a.download = rel.split('/').pop() ?? `Kesfiyat${BACKUP_EXT}`;
    g.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => g.URL.revokeObjectURL(url), 10_000);
  },
  simulated: true,
};
