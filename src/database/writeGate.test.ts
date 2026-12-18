/**
 * Veritabanı yazma kapısı (geri yükleme sınırı) — gerçek SQLite (node:sqlite).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fixedClock } from '../utils/clock';
import { DatabaseClosedError, WritesBlockedError, type Database } from './database';
import { migrate } from './migrations';
import type { RepoContext } from './repositories/context';
import { createCustomer, createJob } from './repositories/core';
import { createTestDatabase } from './testing/nodeDriver';

let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
});
afterEach(() => close());

const count = async (db: Database, table: string) => (await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n;
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof WritesBlockedError ? e.code : e instanceof Error ? e.name : String(e)),
  );

describe('yazma kapısı', () => {
  test('kapı, sırada bekleyen (önceden kabul edilmiş) yazma tamamlandıktan sonra kapanır', async () => {
    const accepted = outcome(createCustomer(ctx, { id: 'c1', name: 'Kabul edilmiş' }));
    const blocked = ctx.db.blockWrites();
    const late = outcome(createCustomer(ctx, { id: 'c2', name: 'Geç' }));
    await blocked;
    expect(await accepted).toBe('ok');
    expect(await late).toBe('RESTORE_IN_PROGRESS');
    expect(await count(ctx.db, 'customers')).toBe(1);
  });

  test('kapalıyken transaction içindeki yazma geri alınır (RETURNING ile yazan sayaç dahil)', async () => {
    await createCustomer(ctx, { id: 'c1', name: 'Müşteri' });
    const seqBefore = await ctx.db.all('SELECT * FROM number_sequences');
    await ctx.db.blockWrites();
    expect(await outcome(createJob(ctx, { id: 'j1', customerId: 'c1', title: 'İş' }))).toBe('RESTORE_IN_PROGRESS');
    expect(await outcome(ctx.db.get("INSERT INTO number_sequences (kind, year, last_value) VALUES ('job', 2099, 1) RETURNING last_value"))).toBe('RESTORE_IN_PROGRESS');
    expect(await outcome(ctx.db.exec("UPDATE customers SET name = 'x'"))).toBe('RESTORE_IN_PROGRESS');
    await ctx.db.unblockWrites();
    expect(await count(ctx.db, 'jobs')).toBe(0);
    expect(await ctx.db.all('SELECT * FROM number_sequences')).toEqual(seqBefore);
    expect((await ctx.db.get<{ name: string }>("SELECT name FROM customers WHERE id = 'c1'"))?.name).toBe('Müşteri');
  });

  test('kapalıyken okumalar, okuma transaction\'ı ve exclusive çalışır; kilitlenme yok', async () => {
    await createCustomer(ctx, { id: 'c1', name: 'Müşteri' });
    await ctx.db.blockWrites();
    expect(await count(ctx.db, 'customers')).toBe(1);
    expect(await ctx.db.transaction((tx) => tx.get<{ n: number }>('SELECT count(*) AS n FROM customers'))).toEqual({ n: 1 });
    expect(await ctx.db.exclusive((d) => d.get<{ n: number }>('SELECT count(*) AS n FROM customers'))).toEqual({ n: 1 });
    // Kapı ikinci kez kapatılabilir (sıra kendini beklemez)
    await ctx.db.blockWrites();
    expect(ctx.db.areWritesBlocked).toBe(true);
  });

  test('kapı açılınca yazma yeniden çalışır; kapanan bağlantı her çağrıyı reddeder', async () => {
    await ctx.db.blockWrites();
    await ctx.db.unblockWrites();
    expect(await outcome(createCustomer(ctx, { id: 'c1', name: 'Sonra' }))).toBe('ok');
    await ctx.db.blockWrites();
    await ctx.db.close();
    expect(await outcome(createCustomer(ctx, { id: 'c2', name: 'Kapalı' }))).toBe(new DatabaseClosedError().name);
    expect(await outcome(ctx.db.get('SELECT 1'))).toBe(new DatabaseClosedError().name);
  });

  test('kapı kapalıyken okuma biçimleri çalışır (yanlış pozitif yok)', async () => {
    await createCustomer(ctx, { id: 'c1', name: 'Müşteri' });
    await ctx.db.blockWrites();
    expect(await ctx.db.get("/* açıklama */ SELECT name FROM customers WHERE id = 'c1'")).toEqual({ name: 'Müşteri' });
    expect(await ctx.db.all("-- satır\n  WITH k AS (SELECT 'c1' AS id) SELECT c.name FROM customers c JOIN k ON k.id = c.id")).toEqual([{ name: 'Müşteri' }]);
    expect(await ctx.db.get("SELECT 'INSERT INTO x; UPDATE y' AS t")).toEqual({ t: 'INSERT INTO x; UPDATE y' });
    expect(await ctx.db.get<{ user_version: number }>('PRAGMA user_version')).toEqual({ user_version: expect.any(Number) });
    expect((await ctx.db.all('PRAGMA table_info(customers)')).length).toBeGreaterThan(0);
  });
});

describe('yazma kapısı SQL biçiminden bağımsızdır (SQLite motoru düzeyinde)', () => {
  const name = async () => (await ctx.db.get<{ name: string }>("SELECT name FROM customers WHERE id = 'c1'"))?.name;

  beforeEach(async () => {
    await createCustomer(ctx, { id: 'c1', name: 'Özgün' });
    await ctx.db.blockWrites();
  });

  test.each([
    ['blok açıklamalı UPDATE (get)', (db: Database) => db.get("/* not */ UPDATE customers SET name = 'x' WHERE id = 'c1'")],
    ['satır açıklamalı UPDATE (get)', (db: Database) => db.get("-- not\nUPDATE customers SET name = 'x' WHERE id = 'c1'")],
    ['baştaki boşluk + açıklama (all)', (db: Database) => db.all("  \n\t/* a */ -- b\n UPDATE customers SET name = 'x' WHERE id = 'c1'")],
    ['CTE ile başlayan UPDATE … RETURNING (all)', (db: Database) => db.all("WITH k AS (SELECT 'c1' AS id) UPDATE customers SET name = 'x' WHERE id IN (SELECT id FROM k) RETURNING name")],
    ['CTE ile başlayan DELETE (get)', (db: Database) => db.get('WITH k AS (SELECT 1) DELETE FROM customers')],
    ['birden fazla ifade (exec)', (db: Database) => db.exec("SELECT 1; UPDATE customers SET name = 'x' WHERE id = 'c1'")],
    ['yazan PRAGMA (get)', (db: Database) => db.get('/**/PRAGMA user_version = 99')],
    ['ATTACH ile başka dosyaya yazma (exec)', (db: Database) => db.exec("ATTACH ':memory:' AS a; CREATE TABLE a.t (x)")],
    ['geçici tablo (run)', (db: Database) => db.run('CREATE TEMP TABLE z (x)')],
  ])('%s → RESTORE_IN_PROGRESS, veri değişmez', async (_label, write) => {
    const version = await ctx.db.get<{ user_version: number }>('PRAGMA user_version');
    expect(await outcome(write(ctx.db))).toBe('RESTORE_IN_PROGRESS');
    expect(await name()).toBe('Özgün');
    expect(await count(ctx.db, 'customers')).toBe(1);
    expect(await ctx.db.get('PRAGMA user_version')).toEqual(version);
  });

  test('korumayı SQL ile kapatma girişimi reddedilir; koruma sürer', async () => {
    expect(await outcome(ctx.db.get('PRAGMA query_only = OFF'))).toBe('RESTORE_IN_PROGRESS');
    expect(await outcome(ctx.db.exec("/* x */ pragma QUERY_ONLY=0; UPDATE customers SET name = 'x'"))).toBe('RESTORE_IN_PROGRESS');
    expect(await outcome(ctx.db.get("UPDATE customers SET name = 'x' WHERE id = 'c1'"))).toBe('RESTORE_IN_PROGRESS');
    expect(await name()).toBe('Özgün');
  });

  test('transaction içinde açıklamalı/CTE yazma reddedilir ve geri alınır; okuma transaction\'ı çalışır', async () => {
    expect(
      await outcome(
        ctx.db.transaction(async (tx) => {
          await tx.get("/* c */ UPDATE customers SET name = 'x' WHERE id = 'c1' RETURNING name");
        }),
      ),
    ).toBe('RESTORE_IN_PROGRESS');
    expect(await outcome(ctx.db.transaction((tx) => tx.all('WITH k AS (SELECT 1) DELETE FROM customers RETURNING id')))).toBe('RESTORE_IN_PROGRESS');
    expect(await ctx.db.transaction((tx) => tx.get<{ name: string }>("SELECT name FROM customers WHERE id = 'c1'"))).toEqual({ name: 'Özgün' });
    expect(await name()).toBe('Özgün');
  });

  test('kapı açılınca aynı biçimdeki yazmalar yeniden çalışır', async () => {
    await ctx.db.unblockWrites();
    await ctx.db.get("/* c */ UPDATE customers SET name = 'Yeni' WHERE id = 'c1'");
    expect(await name()).toBe('Yeni');
  });
});

describe('yazma kapısı kapalıyken anlık görüntü (exclusive)', () => {
  test('VACUUM INTO anlık görüntüsü çalışır, sonrasında koruma sürer', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kesfiyat-gate-'));
    try {
      await createCustomer(ctx, { id: 'c1', name: 'Özgün' });
      await ctx.db.blockWrites();
      const dest = join(dir, 'snap.db').replace(/'/g, "''");
      await ctx.db.exclusive((d) => d.exec(`VACUUM INTO '${dest}'`));
      const snap = createTestDatabase(join(dir, 'snap.db'));
      try {
        expect(await count(snap.db, 'customers')).toBe(1);
      } finally {
        snap.close();
      }
      expect(await outcome(ctx.db.get("/* c */ UPDATE customers SET name = 'x'"))).toBe('RESTORE_IN_PROGRESS');
      expect(ctx.db.areWritesBlocked).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
