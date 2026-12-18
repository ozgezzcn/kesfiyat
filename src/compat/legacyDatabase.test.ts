/**
 * Eski adlı veritabanının yeni ada taşınması — gerçek SQLite motoru (node:sqlite) ve gerçek dosyalarla.
 * expo-sqlite native köprüsü kapsam dışıdır (cihazda ayrıca doğrulanmalı).
 */
import * as nfs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { migrate, LATEST_SCHEMA_VERSION } from '../database/migrations';
import { createCustomer } from '../database/repositories/core';
import { createTestDatabase } from '../database/testing/nodeDriver';
import { fixedClock } from '../utils/clock';
import { LEGACY_DATABASE_NAME } from './legacyBrand';
import { migrateLegacyDatabase, migratingName, readSnapshotFacts, sqlString, type LegacyDbIO } from './legacyDatabase';

const NEW = 'kesfiyat.db';
const dirs: string[] = [];
const open: DatabaseSync[] = [];
afterEach(() => {
  open.splice(0).forEach((d) => d.isOpen && d.close());
  dirs.splice(0).forEach((d) => nfs.rmSync(d, { recursive: true, force: true }));
});
const tempDir = () => {
  const d = nfs.mkdtempSync(join(tmpdir(), 'kesfiyat-legacydb-'));
  dirs.push(d);
  return d;
};

const facts = (db: DatabaseSync) =>
  readSnapshotFacts(
    async <T,>(sql: string) => (db.prepare(sql).get() as T | undefined) ?? null,
    async <T,>(sql: string) => db.prepare(sql).all() as T[],
  );

function nodeIO(dir: string, hooks: { failVacuum?: boolean; corruptCopy?: boolean } = {}): LegacyDbIO & { calls: string[] } {
  const calls: string[] = [];
  const p = (n: string) => join(dir, n);
  return {
    calls,
    exists: (n) => nfs.existsSync(p(n)),
    async removeWithSidecars(n) {
      calls.push(`remove ${n}`);
      for (const s of ['', '-wal', '-shm', '-journal']) nfs.rmSync(p(n + s), { force: true });
    },
    async rename(a, b) {
      calls.push(`rename ${a} ${b}`);
      nfs.renameSync(p(a), p(b));
    },
    async snapshotInto(source, target) {
      const db = new DatabaseSync(p(source));
      try {
        const f = await facts(db);
        if (hooks.failVacuum) {
          nfs.writeFileSync(p(target), 'yarım');
          throw new Error('disk dolu');
        }
        db.exec(`VACUUM INTO ${sqlString(p(target))}`);
        if (hooks.corruptCopy) {
          const c = new DatabaseSync(p(target));
          c.exec('DELETE FROM customers');
          c.close();
        }
        return f;
      } finally {
        db.close();
      }
    },
    async inspect(n) {
      const db = new DatabaseSync(p(n));
      try {
        const q = db.prepare('PRAGMA quick_check').get() as { quick_check: string };
        return { quickCheck: q.quick_check, facts: await facts(db) };
      } finally {
        db.close();
      }
    },
  };
}

/** Uygulama şemasıyla eski adlı veritabanı; yazıcı bağlantı AÇIK kalır → son kayıtlar yalnızca WAL'da */
async function legacyApp(dir: string, customers: number) {
  const { db, close } = createTestDatabase(join(dir, LEGACY_DATABASE_NAME));
  await db.exec('PRAGMA journal_mode = WAL');
  await migrate(db);
  const ctx = { db, clock: fixedClock('2026-12-01T09:00:00+03:00') };
  for (let i = 0; i < customers; i++) await createCustomer(ctx, { id: `c${i}`, name: `Müşteri ${i}` });
  return close;
}

test('eski veritabanı yok, yeni yok → fresh (hiç dosya oluşturulmaz)', async () => {
  const d = tempDir();
  expect(await migrateLegacyDatabase(nodeIO(d), NEW)).toBe('fresh');
  expect(nfs.readdirSync(d)).toEqual([]);
});

test('eski veritabanı (WAL içinde bekleyen kayıtlarla) doğrulanmış kopyayla taşınır; eski dosya korunur', async () => {
  const d = tempDir();
  const close = await legacyApp(d, 3);
  expect(nfs.statSync(join(d, `${LEGACY_DATABASE_NAME}-wal`)).size).toBeGreaterThan(0);

  expect(await migrateLegacyDatabase(nodeIO(d), NEW)).toBe('migrated');
  close();
  const db = new DatabaseSync(join(d, NEW));
  open.push(db);
  expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(LATEST_SCHEMA_VERSION);
  expect((db.prepare('SELECT count(*) AS n FROM customers').get() as { n: number }).n).toBe(3);
  expect(nfs.existsSync(join(d, migratingName(NEW)))).toBe(false);
  // eski dosya silinmedi ve aynı veriyi taşıyor (geri dönüş kopyası)
  const old = new DatabaseSync(join(d, LEGACY_DATABASE_NAME));
  open.push(old);
  expect((old.prepare('SELECT count(*) AS n FROM customers').get() as { n: number }).n).toBe(3);
});

test('ikinci açılış: yeni veritabanı kullanılır, eski kopya yerinde kalır, yeniden kopyalanmaz', async () => {
  const d = tempDir();
  (await legacyApp(d, 1))();
  await migrateLegacyDatabase(nodeIO(d), NEW);
  const io = nodeIO(d);
  expect(await migrateLegacyDatabase(io, NEW)).toBe('current-legacy-kept');
  expect(io.calls).toEqual([]);
});

test('yeni ve eski birlikte varsa yeni veri asla eskiyle ezilmez', async () => {
  const d = tempDir();
  (await legacyApp(d, 5))();
  const fresh = createTestDatabase(join(d, NEW));
  await migrate(fresh.db);
  fresh.close();
  expect(await migrateLegacyDatabase(nodeIO(d), NEW)).toBe('current-legacy-kept');
  const db = new DatabaseSync(join(d, NEW));
  open.push(db);
  expect((db.prepare('SELECT count(*) AS n FROM customers').get() as { n: number }).n).toBe(0);
});

test('yarım kalmış önceki taşıma artığı silinir ve taşıma baştan yapılır', async () => {
  const d = tempDir();
  (await legacyApp(d, 2))();
  nfs.writeFileSync(join(d, migratingName(NEW)), 'yarım kopya');
  nfs.writeFileSync(join(d, `${migratingName(NEW)}-journal`), 'x');
  expect(await migrateLegacyDatabase(nodeIO(d), NEW)).toBe('migrated');
  expect(nfs.readdirSync(d).filter((n) => n.includes('.migrating'))).toEqual([]);
  const db = new DatabaseSync(join(d, NEW));
  open.push(db);
  expect((db.prepare('SELECT count(*) AS n FROM customers').get() as { n: number }).n).toBe(2);
});

test.each([
  ['kopyalama hatası', { failVacuum: true }, /disk dolu/],
  ['doğrulanamayan kopya (sayılar tutmuyor)', { corruptCopy: true }, /kayıt sayıları/],
])('%s: yeni veritabanı oluşturulmaz, geçici dosya kalmaz, eski veri sağlam; sonraki açılışta yeniden denenir', async (_t, hooks, msg) => {
  const d = tempDir();
  (await legacyApp(d, 4))();
  await expect(migrateLegacyDatabase(nodeIO(d, hooks), NEW)).rejects.toThrow(msg);
  expect(nfs.existsSync(join(d, NEW))).toBe(false);
  expect(nfs.readdirSync(d).filter((n) => n.includes('.migrating'))).toEqual([]);
  expect(await migrateLegacyDatabase(nodeIO(d), NEW)).toBe('migrated');
});
