import { Directory, File } from 'expo-file-system';
import { defaultDatabaseDirectory, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { migrateLegacyDatabase, readSnapshotFacts, sqlString, type LegacyDbIO, type LegacyDbOutcome } from '../compat/legacyDatabase';
import { Database, type SqlDriver, type SqlParam } from './database';

export const DATABASE_NAME = 'kesfiyat.db';

let appRaw: SQLiteDatabase | null = null;
let lastMigration: LegacyDbOutcome | 'web' | null = null;

/** Açık uygulama veritabanının ham bağlantısı (yalnızca web yedek simülasyonu serileştirme için kullanır). */
export function appRawDatabase(): SQLiteDatabase | null {
  return appRaw;
}

/** Son açılıştaki eski veritabanı taşıma sonucu (tanılama için) */
export function legacyMigrationOutcome(): LegacyDbOutcome | 'web' | null {
  return lastMigration;
}

function expoDriver(db: SQLiteDatabase): SqlDriver {
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, params = []) => {
      const r = await db.runAsync(sql, [...params] as SqlParam[]);
      return { changes: r.changes };
    },
    all: (sql, params = []) => db.getAllAsync(sql, [...params] as SqlParam[]),
    get: (sql, params = []) => db.getFirstAsync(sql, [...params] as SqlParam[]),
    close: () => db.closeAsync(),
  };
}

/** expo-sqlite varsayılan veritabanı klasörü üzerinde taşıma G/Ç'si (yalnızca native). */
function nativeLegacyIO(): LegacyDbIO {
  const raw = String(defaultDatabaseDirectory);
  const dirUri = raw.startsWith('file:') ? raw : `file://${raw}`;
  const dir = new Directory(dirUri);
  const plainDir = decodeURIComponent(dir.uri.replace(/^file:\/\//, '')).replace(/\/$/, '');
  const file = (name: string) => new File(dir, name);
  const facts = (db: SQLiteDatabase) =>
    readSnapshotFacts(
      <T,>(sql: string) => db.getFirstAsync<T>(sql),
      <T,>(sql: string) => db.getAllAsync<T>(sql),
    );
  return {
    exists: (name) => file(name).exists,
    async removeWithSidecars(name) {
      for (const n of [name, `${name}-wal`, `${name}-shm`, `${name}-journal`]) {
        const f = file(n);
        if (f.exists) f.delete();
      }
    },
    async rename(from, to) {
      await file(from).move(file(to));
    },
    async snapshotInto(source, target) {
      const db = await openDatabaseAsync(source);
      try {
        const f = await facts(db);
        await db.execAsync(`VACUUM INTO ${sqlString(`${plainDir}/${target}`)}`);
        return f;
      } finally {
        await db.closeAsync();
      }
    },
    async inspect(name) {
      const db = await openDatabaseAsync(name);
      try {
        const q = await db.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check');
        return { quickCheck: q?.quick_check ?? 'yanıt yok', facts: await facts(db) };
      } finally {
        await db.closeAsync();
      }
    },
  };
}

/**
 * Uygulama veritabanını açar. Native'de önce eski adlı veritabanı varsa doğrulanmış kopyayla yeni ada taşınır
 * (bkz. compat/legacyDatabase.ts; eski dosya silinmez). Taşıma başarısızsa hata iletilir ve boş veritabanı
 * oluşturulmaz. WAL günlük modu: yazma sırasında okuma güvenli, çökme sonrası tutarlı.
 */
export async function openAppDatabase(): Promise<Database> {
  lastMigration = Platform.OS === 'web' ? 'web' : await migrateLegacyDatabase(nativeLegacyIO(), DATABASE_NAME);
  const raw = await openDatabaseAsync(DATABASE_NAME);
  appRaw = raw;
  await raw.execAsync('PRAGMA journal_mode = WAL');
  return new Database(expoDriver(raw));
}
