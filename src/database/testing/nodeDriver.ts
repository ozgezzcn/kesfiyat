/**
 * YALNIZCA TEST: Node'un yerleşik SQLite motoru (gerçek SQLite, expo-sqlite değil).
 * Şema, kısıtlar, tetikleyiciler ve transaction davranışı gerçek motorda doğrulanır;
 * expo-sqlite native köprüsü bu testlerin kapsamı dışındadır.
 */
import { DatabaseSync } from 'node:sqlite';

import { Database, type SqlDriver } from '../database';

export function createNodeDriver(path = ':memory:'): { driver: SqlDriver; close: () => void } {
  const db = new DatabaseSync(path);
  const driver: SqlDriver = {
    exec: async (sql) => {
      db.exec(sql);
    },
    run: async (sql, params = []) => {
      const r = db.prepare(sql).run(...params);
      return { changes: Number(r.changes) };
    },
    all: async <T,>(sql: string, params: readonly (string | number | null)[] = []) => db.prepare(sql).all(...params) as T[],
    get: async <T,>(sql: string, params: readonly (string | number | null)[] = []) => (db.prepare(sql).get(...params) as T | undefined) ?? null,
    close: async () => {
      if (db.isOpen) db.close();
    },
  };
  return {
    driver,
    close: () => {
      if (db.isOpen) db.close();
    },
  };
}

export function createTestDatabase(path?: string): { db: Database; close: () => void } {
  const { driver, close } = createNodeDriver(path);
  return { db: new Database(driver), close };
}
