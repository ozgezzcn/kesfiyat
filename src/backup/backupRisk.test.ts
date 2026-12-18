/**
 * Yedekleme/geri yükleme risk senaryoları — gerçek SQLite dosyası + gerçek disk (Node). Native köprü kapsam dışı.
 * Her senaryoda: hata açık bir kodla döner, canlı veri değişmez, geçici dosya kalmaz.
 */
import * as nfs from 'node:fs';
import { join } from 'node:path';

import { MIGRATIONS, migrate } from '../database/migrations';
import { addPhoto, createCustomer, createJob } from '../database/repositories/core';
import { createTestDatabase } from '../database/testing/nodeDriver';
import { fixedClock } from '../utils/clock';
import { CHUNK, createBackup } from './createBackup';
import { readFacts } from './dbCheck';
import { BackupError } from './errors';
import { DB_ENTRY } from './manifest';
import { applyRestore, inspectBackup, JOURNAL, OLD_DIR, recoverInterruptedRestore, STAGING_DIR, type BackupSource } from './restore';
import { confirmRestore, pickAndInspect, startBackup, type BackupDevice } from './service';
import { rewriteBackup, writeRawTar, readRawTar, manifestOf, type RawEntry } from './testing/archive';
import { dumpAll, fileSha, openLiveApp, seedFull, writePhotoFile, type LiveApp } from './testing/fixtures';
import { nodePlatform, tempRoot } from './testing/nodePlatform';
import { CancelToken, type BackupFs, type BackupPlatform } from './types';

const roots: string[] = [];
const apps: LiveApp[] = [];
afterEach(() => {
  apps.splice(0).forEach((a) => a.dispose());
  roots.splice(0).forEach((r) => nfs.rmSync(r, { recursive: true, force: true }));
});
const newRoot = (t: string) => {
  const r = tempRoot(t);
  roots.push(r);
  return r;
};
async function app(tag: string) {
  const a = await openLiveApp(newRoot(tag));
  apps.push(a);
  return a;
}
const src = (p: BackupPlatform, rel: string): BackupSource => ({ name: rel, size: p.fs.size(rel) ?? 0, open: () => p.fs.openRead(rel) });
const codeOf = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e instanceof BackupError ? e.code : `?${String(e)}`));

/** Kaynak (yedek) + hedef (geri yüklenecek, kendi verisi olan) uygulama */
async function setup() {
  const a = await app('src');
  const seeded = await seedFull(a);
  const pa = nodePlatform(a.root);
  const b = await createBackup({ platform: pa, live: a.ctx.db });
  const d = await app('dst');
  await createCustomer(d.ctx, { id: 'mevcut', name: 'Mevcut Müşteri' });
  writePhotoFile(d.root, 'photos/jx/px/original.jpg', 5000);
  await createJob(d.ctx, { id: 'jx', customerId: 'mevcut', title: 'Mevcut iş' });
  await addPhoto(d.ctx, { id: 'px', jobId: 'jx', relativePath: 'photos/jx/px/original.jpg', width: 10, height: 10 });
  const pd = nodePlatform(d.root);
  const before = await dumpAll(d.ctx.db);
  return { a, seeded, pa, b, d, pd, before, dstPhotoSha: fileSha(d.root, 'photos/jx/px/original.jpg') };
}

/** Yedekteki veritabanını çıkarıp SQL uygular, özetleri yeniden hesaplayarak yeni arşiv yazar (saldırgan senaryosu). */
async function withDb(s: Awaited<ReturnType<typeof setup>>, outRel: string, sql: string): Promise<string> {
  const entries = readRawTar(join(s.a.root, s.b.path));
  const tmp = join(s.a.root, `tmp-${outRel.replace(/\W/g, '')}.db`);
  nfs.writeFileSync(tmp, (entries.find((x) => x.name === DB_ENTRY) as RawEntry).data);
  const t = createTestDatabase(tmp);
  await t.db.exec(sql);
  t.close();
  const data = new Uint8Array(nfs.readFileSync(tmp));
  return rewriteBackup(s.a.root, s.b.path, outRel, (es, m) => ({ entries: es.map((x) => (x.name === DB_ENTRY ? { ...x, data } : x)), manifest: m, rehash: true }));
}

function noTemp(fs: BackupFs) {
  expect(fs.list(STAGING_DIR)).toEqual([]);
  expect(fs.list(OLD_DIR)).toEqual([]);
  expect(fs.exists(JOURNAL)).toBe(false);
  expect(fs.list('backups').filter((n) => n.endsWith('.partial'))).toEqual([]);
  expect(fs.exists('backup-work')).toBe(false);
}

async function expectDstUntouched(s: Awaited<ReturnType<typeof setup>>) {
  const re = await openLiveApp(s.d.root);
  apps.push(re);
  expect(await dumpAll(re.ctx.db)).toEqual(s.before);
  expect(fileSha(s.d.root, 'photos/jx/px/original.jpg')).toBe(s.dstPhotoSha);
  expect(nfs.existsSync(join(s.d.root, 'photos/j1'))).toBe(false);
}

describe('yedek oluşturma', () => {
  test('eksik orijinal fotoğraf açıkça raporlanır; yedek geçerli kalır ve geri yüklenir', async () => {
    const a = await app('miss');
    await seedFull(a);
    nfs.rmSync(join(a.root, 'photos/j1/p2/original.jpg'));
    const p = nodePlatform(a.root);
    const b = await createBackup({ platform: p, live: a.ctx.db });
    expect(b.manifest.missing).toEqual([{ photoId: 'p2', path: 'photos/j1/p2/original.jpg', role: 'original' }]);
    expect(b.warnings[0]).toMatch(/1 fotoğrafın orijinal dosyası cihazda bulunamadı/);
    const d = await app('miss-dst');
    const pd = nodePlatform(d.root);
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    expect(preview.warnings[0]).toMatch(/1 fotoğrafın orijinal dosyası eksikti/);
    await applyRestore({ platform: pd, live: d.live, preview });
    expect(nfs.existsSync(join(d.root, 'photos/j1/p2/preview.jpg'))).toBe(true);
    expect(nfs.existsSync(join(d.root, 'photos/j1/p2/original.jpg'))).toBe(false);
  });

  test('düşük depolama: yedek başlamaz, yarım dosya kalmaz', async () => {
    const a = await app('low');
    await seedFull(a);
    const p = nodePlatform(a.root, { available: () => 200_000 });
    const e = await createBackup({ platform: p, live: a.ctx.db }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BackupError);
    expect((e as BackupError).code).toBe('NO_SPACE');
    expect((e as BackupError).message).toMatch(/boş alan gerekiyor/);
    expect(p.fs.list('backups').filter((n) => n.endsWith('.kesfiyat'))).toEqual([]);
    noTemp(p.fs);
  });

  test('yarıda kesilen (iptal) yedek: başarılı gösterilmez, yarım dosya silinir; çökme artıkları açılışta temizlenir', async () => {
    const a = await app('cancel');
    await seedFull(a);
    const p = nodePlatform(a.root);
    const cancel = new CancelToken();
    const e = await createBackup({
      platform: p,
      live: a.ctx.db,
      cancel,
      onProgress: (pr) => {
        if (pr.stage === 'dosyalar' && pr.done > 0) cancel.cancel();
      },
    }).catch((x: unknown) => x);
    expect((e as BackupError).code).toBe('CANCELLED');
    expect(p.fs.list('backups').filter((n) => n.endsWith('.kesfiyat'))).toEqual([]);
    expect(await p.fs.exists('backups/son-yedek.json')).toBe(false);
    noTemp(p.fs);
    // süreç ölümü simülasyonu: yarım dosyalar diskte kalmış
    const ok = await createBackup({ platform: p, live: a.ctx.db });
    nfs.writeFileSync(join(a.root, 'backups/bk_olu.partial'), 'yarım');
    nfs.mkdirSync(join(a.root, 'backup-work'), { recursive: true });
    nfs.writeFileSync(join(a.root, 'backup-work/snapshot.db'), 'yarım');
    expect(await recoverInterruptedRestore(p)).toEqual({ action: 'none' });
    noTemp(p.fs);
    expect(p.fs.exists(ok.path)).toBe(true);
  });

  test('çift dokunma: ikinci yedekleme isteği reddedilir, ilki tamamlanır', async () => {
    const a = await app('dbl');
    await seedFull(a);
    const p = nodePlatform(a.root);
    const first = startBackup({ platform: p, live: a.ctx.db });
    const second = await codeOf(startBackup({ platform: p, live: a.ctx.db }));
    expect(second).toBe('BUSY');
    expect((await first).manifest.counts.jobs).toBe(2);
    expect(p.fs.list('backups').filter((n) => n.endsWith('.kesfiyat'))).toHaveLength(1);
  });

  test('yedekleme sırasında veri değişikliği: açık işlem yarım girmez, sonraki yazma kaybolmaz', async () => {
    const a = await app('busy-db');
    await seedFull(a);
    const ids = async (db: LiveApp['ctx']['db']) => (await db.all<{ id: string }>("SELECT id FROM customers WHERE id IN ('tx1', 'tx2', 'sonra') ORDER BY id")).map((r) => r.id);
    const insert = (id: string) =>
      `INSERT INTO customers (id, type, name, phone, district, address, note, search_text, phone_digits, created_at, updated_at) VALUES ('${id}', 'bireysel', '${id}', '', '', '', '', '${id}', '', '2026-12-17T10:00:00Z', '2026-12-17T10:00:00Z')`;
    // Yedek başlarken iki kayıtlık bir işlem açık ve ortasında bekliyor
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const tx = a.ctx.db.transaction(async (t) => {
      await t.run(insert('tx1'));
      await gate;
      await t.run(insert('tx2'));
    });
    const p = nodePlatform(a.root);
    const backup = createBackup({ platform: p, live: a.ctx.db });
    // Yedek başladıktan sonra gelen yazma: beklemeli ama kaybolmamalı
    const later = createCustomer(a.ctx, { id: 'sonra', name: 'Yedekten sonra' });
    release();
    await tx;
    await later;
    const b = await backup;
    expect(await ids(a.ctx.db)).toEqual(['sonra', 'tx1', 'tx2']);
    // Yedek kendi içinde tutarlı: ayrı temiz alana geri yüklenir; işlem ya tamamen var ya hiç yok (burada önce sıraya girdiği için tamamen)
    const d = await app('busy-dst');
    const pd = nodePlatform(d.root);
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    await applyRestore({ platform: pd, live: d.live, preview });
    const re = await openLiveApp(d.root);
    apps.push(re);
    const restored = await ids(re.ctx.db);
    expect(restored).toEqual(expect.arrayContaining(['tx1', 'tx2']));
    expect(restored.filter((x) => x.startsWith('tx'))).toHaveLength(2);
    expect((await re.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM customers'))?.n).toBe(b.manifest.counts.customers);
  });

  test('büyük fotoğraf koleksiyonu: dosyalar parça parça okunur (tek seferde en fazla 256 KB), 150 foto + 3 MB orijinal', async () => {
    const a = await app('big');
    await createCustomer(a.ctx, { id: 'c', name: 'X' });
    await createJob(a.ctx, { id: 'j', customerId: 'c', title: 'X' });
    for (let i = 0; i < 150; i++) {
      const rel = `photos/j/p${i}/original.jpg`;
      writePhotoFile(a.root, rel, i === 0 ? 3 * 1024 * 1024 : 20_000);
      await addPhoto(a.ctx, { id: `p${i}`, jobId: 'j', relativePath: rel, width: 10, height: 10 });
    }
    let maxRead = 0;
    const p = nodePlatform(a.root, { onRead: (n) => (maxRead = Math.max(maxRead, n)) });
    const b = await createBackup({ platform: p, live: a.ctx.db });
    expect(b.manifest.files).toHaveLength(150);
    expect(maxRead).toBeLessThanOrEqual(CHUNK);
    expect(b.size).toBeGreaterThan(3 * 1024 * 1024 + 149 * 20_000);
    maxRead = 0;
    const d = await app('big-dst');
    const pd = nodePlatform(d.root, { onRead: (n) => (maxRead = Math.max(maxRead, n)) });
    const pv = await inspectBackup({ platform: pd, source: { name: 'b', size: b.size, open: () => p.fs.openRead(b.path) } });
    expect(pv.facts.counts.photos).toBe(150);
    expect(maxRead).toBeLessThanOrEqual(CHUNK);
  });
});

describe('geri yükleme doğrulaması (canlı veriye dokunmadan)', () => {
  test('bozuk SHA-256 (fotoğraf baytı değişmiş): reddedilir, staging temizlenir, canlı veri aynı', async () => {
    const s = await setup();
    const bad = rewriteBackup(s.a.root, s.b.path, 'backups/bad.kesfiyat', (entries, m) => {
      const e = entries.find((x) => x.name.endsWith('p1/original.jpg')) as RawEntry;
      e.data[100] ^= 0xff;
      return { entries, manifest: m };
    });
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, bad) }))).toBe('CHECKSUM');
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });

  test('kesik (yarım aktarılmış) dosya ve Keşfiyat yedeği olmayan dosya reddedilir', async () => {
    const s = await setup();
    const full = nfs.readFileSync(join(s.a.root, s.b.path));
    nfs.writeFileSync(join(s.a.root, 'backups/kesik.kesfiyat'), full.subarray(0, Math.floor(full.length / 2)));
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, 'backups/kesik.kesfiyat') }))).toBe('ARCHIVE');
    nfs.writeFileSync(join(s.a.root, 'backups/rastgele.kesfiyat'), Buffer.alloc(4096, 7));
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, 'backups/rastgele.kesfiyat') }))).toBe('ARCHIVE');
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });

  test.each([
    ['bozuk JSON', () => 'not json'],
    ['farklı biçim', (m: Record<string, unknown>) => ({ ...m, format: 'baska' })],
    ['eksik alan', (m: Record<string, unknown>) => ({ ...m, database: undefined })],
    ['boyut toplamı tutmuyor', (m: Record<string, unknown>) => ({ ...m, contentBytes: 1 })],
    ['manifestte güvensiz yol', (m: Record<string, unknown>) => ({ ...m, files: [{ path: '../x', size: 1, sha256: 'a'.repeat(64), photoId: 'p', role: 'original' }] })],
  ])('geçersiz manifest: %s → MANIFEST', async (_n, mutate) => {
    const s = await setup();
    const bad = rewriteBackup(s.a.root, s.b.path, 'backups/m.kesfiyat', (entries, m) => ({ entries, manifest: mutate(m as unknown as Record<string, unknown>) }));
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, bad) }))).toBe('MANIFEST');
    noTemp(s.pd.fs);
  });

  test('manifest yok → MANIFEST; manifestte olmayan ek dosya → MANIFEST; kayda ait olmayan dosya → MANIFEST', async () => {
    const s = await setup();
    const entries = readRawTar(join(s.a.root, s.b.path));
    writeRawTar(
      join(s.a.root, 'backups/nom.kesfiyat'),
      entries.filter((e) => e.name !== 'manifest.json'),
    );
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, 'backups/nom.kesfiyat') }))).toBe('MANIFEST');
    const extra = rewriteBackup(s.a.root, s.b.path, 'backups/extra.kesfiyat', (es, m) => ({ entries: [...es, { name: 'photos/j1/p9/original.jpg', data: new Uint8Array(10) }], manifest: m }));
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, extra) }))).toBe('MANIFEST');
    const orphan = rewriteBackup(s.a.root, s.b.path, 'backups/orphan.kesfiyat', (es, m) => {
      const data = new Uint8Array(10);
      return { entries: [...es, { name: 'photos/j1/p9/original.jpg', data }], manifest: { ...m, files: [...m.files, { path: 'photos/j1/p9/original.jpg', size: 10, sha256: 'x', photoId: 'p9', role: 'original' }] }, rehash: true };
    });
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, orphan) }))).toBe('MANIFEST');
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });

  test('daha yeni şema / biçim sürümü reddedilir (SCHEMA_TOO_NEW)', async () => {
    const s = await setup();
    const newer = rewriteBackup(s.a.root, s.b.path, 'backups/new.kesfiyat', (entries, m) => ({ entries, manifest: { ...m, schemaVersion: 99 } }));
    const e = await inspectBackup({ platform: s.pd, source: src(s.pa, newer) }).then(() => { throw new Error('başarılı olmamalıydı'); }, (x: unknown) => x as BackupError);
    expect(e.code).toBe('SCHEMA_TOO_NEW');
    expect(e.message).toMatch(/daha yeni bir sürümüyle/);
    const fmt = rewriteBackup(s.a.root, s.b.path, 'backups/fmt.kesfiyat', (entries, m) => ({ entries, manifest: { ...m, formatVersion: 2 } }));
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, fmt) }))).toBe('SCHEMA_TOO_NEW');
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });

  test.each([
    ['../ ile dışarı çıkan yol', '../evil.jpg', '0'],
    ['mutlak yol', '/etc/passwd', '0'],
    ['photos içinde ..', 'photos/../../x/original.jpg', '0'],
    ['ters eğik çizgi', 'photos\\j1\\p1\\original.jpg', '0'],
    ['symlink', 'photos/j1/p1/original.jpg', '2'],
    ['hardlink', 'photos/j1/p1/original.jpg', '1'],
    ['klasör girişi', 'photos/j1/p1', '5'],
    ['beklenmeyen dosya türü', 'photos/j1/p1/script.sh', '0'],
    ['beklenmeyen kök dosya', 'notlar.txt', '0'],
    ['gizli dosya', 'photos/j1/p1/.pending', '0'],
  ])('güvensiz arşiv girişi reddedilir: %s', async (_n, name, type) => {
    const s = await setup();
    const entries = readRawTar(join(s.a.root, s.b.path));
    writeRawTar(join(s.a.root, 'backups/evil.kesfiyat'), [{ name, data: new Uint8Array(16), type }, ...entries]);
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, 'backups/evil.kesfiyat') }))).toBe('ARCHIVE');
    expect(nfs.existsSync(join(s.d.root, '..', 'evil.jpg'))).toBe(false);
    noTemp(s.pd.fs);
  });

  test('yinelenen / çakışan yol reddedilir', async () => {
    const s = await setup();
    const entries = readRawTar(join(s.a.root, s.b.path));
    const dup = entries.find((e) => e.name.endsWith('original.jpg')) as RawEntry;
    writeRawTar(join(s.a.root, 'backups/dup.kesfiyat'), [...entries.slice(0, 2), { ...dup, data: new Uint8Array(3) }, ...entries.slice(2)]);
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, 'backups/dup.kesfiyat') }))).toBe('ARCHIVE');
  });

  test('kötü niyetli tetikleyici / beklenmeyen tablo içeren veritabanı reddedilir; hiçbir SQL çalışmaz', async () => {
    const s = await setup();
    const bad = await withDb(s, 'backups/trg.kesfiyat', "CREATE TRIGGER evil AFTER INSERT ON customers BEGIN DELETE FROM jobs; END; CREATE TABLE extra (x TEXT);");
    const e = await inspectBackup({ platform: s.pd, source: src(s.pa, bad) }).then(() => { throw new Error('başarılı olmamalıydı'); }, (x: unknown) => x as BackupError);
    expect(e.code).toBe('DB_INVALID');
    expect(e.message).toMatch(/yapısı beklenenden farklı/);
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });

  test('kırık ilişki (foreign key) içeren veritabanı reddedilir', async () => {
    const s = await setup();
    const bad = await withDb(s, 'backups/fk.kesfiyat', "PRAGMA foreign_keys = OFF; UPDATE jobs SET customer_id = 'yok' WHERE id = 'j2';");
    const e = await inspectBackup({ platform: s.pd, source: src(s.pa, bad) }).then(() => { throw new Error('başarılı olmamalıydı'); }, (x: unknown) => x as BackupError);
    expect(e.code).toBe('DB_INVALID');
    expect(e.message).toMatch(/kırık ilişki/);
  });

  test('kayıt sayıları manifestle tutmuyorsa reddedilir', async () => {
    const s = await setup();
    const bad = rewriteBackup(s.a.root, s.b.path, 'backups/cnt.kesfiyat', (entries, m) => ({ entries, manifest: { ...m, counts: { ...m.counts, payments: 99 } } }));
    expect(await codeOf(inspectBackup({ platform: s.pd, source: src(s.pa, bad) }))).toBe('DB_INVALID');
  });

  test('düşük depolama: geri yükleme incelemesi başlamaz', async () => {
    const s = await setup();
    const low = nodePlatform(s.d.root, { available: () => 100_000 });
    const e = await inspectBackup({ platform: low, source: src(s.pa, s.b.path) }).then(() => { throw new Error('başarılı olmamalıydı'); }, (x: unknown) => x as BackupError);
    expect(e.code).toBe('NO_SPACE');
    expect(e.message).toMatch(/güvenlik kopyası/);
    noTemp(low.fs);
  });

  test('eski şema (v5) yedeği staging içinde uygulamanın migration’larıyla güncellenir ve geri yüklenir', async () => {
    const s = await setup();
    const v5path = join(s.a.root, 'v5.db');
    const t = createTestDatabase(v5path);
    await migrate(
      t.db,
      MIGRATIONS.filter((m) => m.version <= 5),
    );
    await createCustomer({ db: t.db, clock: fixedClock('2025-01-01T08:00:00.000Z') }, { id: 'eski', name: 'Eski Sürüm Müşterisi' });
    const facts = await readFacts(t.db);
    t.close();
    const old = rewriteBackup(s.a.root, s.b.path, 'backups/v5.kesfiyat', (entries, m) => ({
      entries: entries.filter((e) => e.name === DB_ENTRY).map((e) => ({ ...e, data: new Uint8Array(nfs.readFileSync(v5path)) })),
      manifest: { ...m, schemaVersion: 5, counts: facts.counts, files: [], missing: [], companyName: null },
      rehash: true,
    }));
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, old) });
    expect(preview.migratedFrom).toBe(5);
    expect(preview.facts.schemaVersion).toBe(6);
    await applyRestore({ platform: s.pd, live: s.d.live, preview });
    const re = await openLiveApp(s.d.root);
    apps.push(re);
    expect(await re.ctx.db.get('PRAGMA user_version')).toEqual({ user_version: 6 });
    expect(await re.ctx.db.all('SELECT id FROM customers')).toEqual([{ id: 'eski' }]);
    expect(nfs.existsSync(join(s.d.root, 'photos'))).toBe(false);
    noTemp(s.pd.fs);
  });

  test('dosya seçimi iptal: hiçbir şey yapılmaz', async () => {
    const s = await setup();
    const device: BackupDevice = { pickBackupFile: async () => null, canShare: async () => true, shareFile: async () => undefined, simulated: false };
    expect(await pickAndInspect({ platform: s.pd, device })).toEqual({ kind: 'cancelled' });
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });
});

/** Belirli bir taşıma adımında “süreç ölür”: o andan sonra hiçbir dosya işlemi yapılamaz. */
function crashy(base: BackupPlatform, crashAtMove: number | null, crashOnVerify = false, crashOnCleanup = false) {
  let moves = 0;
  let dead = false;
  const die = () => {
    dead = true;
    throw new Error('SÜREÇ ÖLDÜ');
  };
  const guard = <T,>(f: () => T): T => (dead ? die() : f());
  const fs: BackupFs = {
    ...base.fs,
    exists: (r) => guard(() => base.fs.exists(r)),
    remove: (r) => guard(() => (crashOnCleanup && r.startsWith(`${OLD_DIR}/`) ? die() : base.fs.remove(r))),
    openWrite: (r) => guard(() => base.fs.openWrite(r)),
    async move(from, to) {
      guard(() => 0);
      if (!from.startsWith('backups/')) {
        moves++;
        if (moves === crashAtMove) die();
      }
      return base.fs.move(from, to);
    },
  };
  const p: BackupPlatform = {
    ...base,
    fs,
    async openDb(rel) {
      if (crashOnVerify && rel === base.dbPath) die();
      return guard(() => base.openDb(rel));
    },
    async moveDbFiles(from, to) {
      for (const sfx of ['', '-wal', '-shm', '-journal']) if (base.fs.exists(from + sfx)) await fs.move(from + sfx, to + sfx);
    },
  };
  return { p, moves: () => moves };
}

describe('uygulama: güvenlik yedeği, değiştirme, rollback, kesinti kurtarma', () => {
  test('güvenlik yedeği alınamazsa geri yükleme yapılmaz', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    const e = await applyRestore({
      platform: s.pd,
      live: s.d.live,
      preview,
      safetyBackup: async () => {
        throw new BackupError('NO_SPACE', 'yer yok');
      },
    }).then(() => { throw new Error('başarılı olmamalıydı'); }, (x: unknown) => x as BackupError);
    expect(e.code).toBe('SAFETY_BACKUP');
    expect(e.message).toMatch(/Verileriniz değişmedi/);
    expect(await s.d.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM customers')).toEqual({ n: 1 }); // bağlantı açık, veri aynı
  });

  test('güvenlik yedeği doğrulanmış ve tek başına geri yüklenebilir', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    const r = await applyRestore({ platform: s.pd, live: s.d.live, preview });
    // güvenlik yedeğinden geri dön → önceki veri
    const re = await openLiveApp(s.d.root);
    apps.push(re);
    const back = await inspectBackup({ platform: s.pd, source: src(s.pd, r.safety.path) });
    await applyRestore({ platform: s.pd, live: re.live, preview: back });
    await expectDstUntouched(s);
  });

  test('geri yükleme sırasında veritabanı açılamazsa: eski veri ve fotoğraflar geri gelir (rollback)', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    const broken: BackupPlatform = {
      ...s.pd,
      openDb: (rel) => (rel === s.pd.dbPath ? Promise.reject(new Error('SQLITE_CANTOPEN')) : s.pd.openDb(rel)),
    };
    const e = await applyRestore({ platform: broken, live: s.d.live, preview }).then(() => { throw new Error('başarılı olmamalıydı'); }, (x: unknown) => x as BackupError);
    expect(e.code).toBe('RESTORE_FAILED');
    expect(e.message).toMatch(/önceki verileriniz geri getirildi/);
    noTemp(s.pd.fs);
    await expectDstUntouched(s);
  });

  test('bekleyen fotoğraf yazması varken geri yükleme başlamaz', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    expect(await codeOf(confirmRestore({ platform: s.pd, live: s.d.live, preview, pendingWrites: () => 1 }))).toBe('BUSY');
    expect(await s.d.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM customers')).toEqual({ n: 1 });
  });

  test('her taşıma adımında süreç ölümü: açılışta eski veri eksiksiz geri gelir', async () => {
    let lastMoves = 0;
    let deaths = 0;
    for (let k = 1; k <= 8; k++) {
      const s = await setup();
      const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
      const c = crashy(s.pd, k);
      const res = await applyRestore({ platform: c.p, live: s.d.live, preview }).then(
        () => 'tamam',
        () => 'öldü',
      );
      if (res === 'tamam') {
        lastMoves = c.moves();
        break;
      }
      deaths++;
      // yeniden başlatma
      const fresh = nodePlatform(s.d.root);
      expect(await recoverInterruptedRestore(fresh)).toEqual({ action: 'rolled-back' });
      noTemp(fresh.fs);
      await expectDstUntouched(s);
    }
    // tüm taşıma adımları (foto→eski, db→eski, staging foto→canlı, staging db→canlı) tek tek denendi
    expect(lastMoves).toBeGreaterThanOrEqual(4);
    expect(deaths).toBe(lastMoves);
  });

  test('denetim (verifying) aşamasında süreç ölümü → açılışta rollback', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    await applyRestore({ platform: crashy(s.pd, null, true).p, live: s.d.live, preview }).catch(() => undefined);
    const fresh = nodePlatform(s.d.root);
    expect(await recoverInterruptedRestore(fresh)).toEqual({ action: 'rolled-back' });
    noTemp(fresh.fs);
    await expectDstUntouched(s);
  });

  test('tamamlandıktan (committed) sonra temizlik sırasında ölüm → açılışta yeni veri korunur, artıklar silinir', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    await applyRestore({ platform: crashy(s.pd, null, false, true).p, live: s.d.live, preview }).catch(() => undefined);
    const fresh = nodePlatform(s.d.root);
    expect(await recoverInterruptedRestore(fresh)).toEqual({ action: 'finalized' });
    noTemp(fresh.fs);
    const re = await openLiveApp(s.d.root);
    apps.push(re);
    expect(await dumpAll(re.ctx.db)).toEqual(await dumpAll(s.a.ctx.db));
    for (const [rel, sha] of Object.entries(s.seeded.photoShas)) expect(fileSha(s.d.root, rel)).toBe(sha);
  });

  test('bozuk günlük dosyası: eski veri geri getirilir', async () => {
    const s = await setup();
    const preview = await inspectBackup({ platform: s.pd, source: src(s.pa, s.b.path) });
    await applyRestore({ platform: crashy(s.pd, 3).p, live: s.d.live, preview }).catch(() => undefined);
    nfs.writeFileSync(join(s.d.root, JOURNAL), '{bozuk');
    expect(await recoverInterruptedRestore(nodePlatform(s.d.root))).toEqual({ action: 'rolled-back' });
    await expectDstUntouched(s);
  });

  test('manifest sayıları raporu', async () => {
    const s = await setup();
    expect(manifestOf(readRawTar(join(s.a.root, s.b.path))).counts).toEqual(s.b.manifest.counts);
  });
});
