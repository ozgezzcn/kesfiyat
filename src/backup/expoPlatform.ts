/**
 * Native (iOS/Android) yedekleme bağdaştırıcısı: expo-file-system (File/Directory/FileHandle) + expo-sqlite.
 * Tüm yollar uygulama belge klasörüne (Paths.document) göredir; arşive mutlak yol yazılmaz.
 * Dosyalar FileHandle ile parça parça okunur/yazılır: büyük fotoğraf veya arşiv belleğe alınmaz, base64 yok.
 */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { defaultDatabaseDirectory, openDatabaseAsync } from 'expo-sqlite';
import Constants from 'expo-constants';

import { Database, type SqlDriver, type SqlParam } from '../database/database';
import { DATABASE_NAME } from '../database/expoDriver';
import { BackupError } from './errors';
import type { BackupSource } from './restore';
import type { BackupDevice } from './service';
import type { BackupFs, BackupPlatform, OpenedDb, ReadHandle, WriteHandle } from './types';

const file = (rel: string) => new File(Paths.document, rel);
const dir = (rel: string) => new Directory(Paths.document, rel);

function plainPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, '')).replace(/\/$/, '');
}

function parentOf(rel: string): string {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
}

function handleReader(h: ReturnType<File['open']>, size: number): ReadHandle {
  return {
    size,
    async read(max) {
      const left = size - (h.offset ?? 0);
      if (left <= 0) return new Uint8Array(0);
      return h.readBytes(Math.min(max, left));
    },
    seek(o) {
      h.offset = o;
    },
    close: () => h.close(),
  };
}

export const expoBackupFs: BackupFs = {
  exists: (rel) => file(rel).exists || dir(rel).exists,
  isDirectory: (rel) => dir(rel).exists,
  size: (rel) => {
    const f = file(rel);
    return f.exists ? f.size : null;
  },
  list: (rel) => {
    const d = dir(rel);
    return d.exists ? d.list().map((x) => x.name).sort() : [];
  },
  mkdirp: (rel) => dir(rel).create({ intermediates: true, idempotent: true }),
  remove: (rel) => {
    const f = file(rel);
    if (f.exists) f.delete();
    else {
      const d = dir(rel);
      if (d.exists) d.delete();
    }
  },
  async move(from, to) {
    if (expoBackupFs.exists(to)) throw new BackupError('IO', `Hedef zaten var: ${to}`);
    const parent = parentOf(to);
    if (parent) expoBackupFs.mkdirp(parent);
    const f = file(from);
    if (f.exists) await f.move(file(to));
    else await dir(from).move(dir(to));
  },
  openRead(rel) {
    const f = file(rel);
    return handleReader(f.open(FileMode.ReadOnly), f.size);
  },
  openWrite(rel): WriteHandle {
    const f = file(rel);
    f.create({ overwrite: true, intermediates: true });
    const h = f.open(FileMode.WriteOnly);
    return { write: (b) => h.writeBytes(b), close: () => h.close() };
  },
  availableBytes() {
    try {
      const n = Paths.availableDiskSpace;
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  },
};

/** Uygulama veritabanının Paths.document'a göre yolu (expo-sqlite varsayılanı: <document>/SQLite). */
function databaseRelPath(): string {
  const docs = plainPath(Paths.document.uri);
  const sqliteDir = plainPath(String(defaultDatabaseDirectory));
  if (sqliteDir.startsWith(`${docs}/`)) return `${sqliteDir.slice(docs.length + 1)}/${DATABASE_NAME}`;
  // Android'de kanonik yol (/data/data/…) ile /data/user/0/… farklı yazılabilir: son iki parça eşleşiyorsa kabul
  const tail = (p: string) => p.split('/').filter(Boolean).slice(-1)[0];
  if (tail(sqliteDir) === 'SQLite' && tail(parentOf(sqliteDir)) === tail(docs)) return `SQLite/${DATABASE_NAME}`;
  throw new BackupError('IO', 'Veritabanı klasörü beklenen yerde değil; yedekleme bu cihazda desteklenmiyor.');
}

function rawDriver(db: Awaited<ReturnType<typeof openDatabaseAsync>>): SqlDriver {
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, params = []) => ({ changes: (await db.runAsync(sql, [...params] as SqlParam[])).changes }),
    all: (sql, params = []) => db.getAllAsync(sql, [...params] as SqlParam[]),
    get: (sql, params = []) => db.getFirstAsync(sql, [...params] as SqlParam[]),
    close: () => db.closeAsync(),
  };
}

let cached: BackupPlatform | null = null;

export function appBackupPlatform(): BackupPlatform {
  if (cached) return cached;
  const dbPath = databaseRelPath();
  const sq = (s: string) => s.replace(/'/g, "''");
  cached = {
    fs: expoBackupFs,
    dbPath,
    appVersion: Constants.expoConfig?.version ?? '0.0.0',
    async snapshot(live, destRel) {
      const dest = plainPath(file(destRel).uri);
      expoBackupFs.remove(destRel);
      // Veritabanı sırası tutulurken: araya yazma girmez; WAL'daki işlenmiş veriler dahil tek tutarlı dosya
      await live.exclusive((d) => d.exec(`VACUUM INTO '${sq(dest)}'`));
    },
    async openDb(rel): Promise<OpenedDb> {
      const parent = plainPath(dir(parentOf(rel)).uri);
      const raw = await openDatabaseAsync(rel.slice(rel.lastIndexOf('/') + 1), { useNewConnection: true }, parent);
      const db = new Database(rawDriver(raw));
      return { db, close: () => db.close() };
    },
    async moveDbFiles(from, to) {
      for (const s of ['', '-wal', '-shm', '-journal']) if (file(from + s).exists) await expoBackupFs.move(from + s, to + s);
    },
  };
  return cached;
}

export const BACKUP_MIME = 'application/octet-stream';

export const appBackupDevice: BackupDevice = {
  async pickBackupFile(): Promise<BackupSource | null> {
    const r = await File.pickFileAsync({ mimeTypes: ['application/octet-stream', 'application/x-tar', '*/*'] });
    if (r.canceled || !r.result) return null;
    const picked = r.result;
    return { name: picked.name, size: picked.size, open: () => handleReader(picked.open(FileMode.ReadOnly), picked.size) };
  },
  canShare: () => Sharing.isAvailableAsync(),
  async shareFile(rel) {
    await Sharing.shareAsync(file(rel).uri, { mimeType: BACKUP_MIME, dialogTitle: 'Keşfiyat yedeğini kaydet', UTI: 'public.data' });
  },
  simulated: false,
};
