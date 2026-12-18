/**
 * MARKA GEÇİŞİ REGRESYONU: yeni yedekler yalnızca yeni tanımlayıcılarla (kesfiyat-backup, database/kesfiyat.db,
 * .kesfiyat) yazılır; eski biçimli yedekler (compat/legacyBrand.ts) okunmaya ve geri yüklenmeye devam eder.
 */
import * as nfs from 'node:fs';
import { join } from 'node:path';

import { LEGACY_BACKUP_EXT, LEGACY_BACKUP_FORMAT, LEGACY_DB_ENTRY, LEGACY_RESTORE_OLD_DB } from '../compat/legacyBrand';
import { BACKUP_DIR, createBackup } from './createBackup';
import { BackupError } from './errors';
import { BACKUP_EXT, BACKUP_FORMAT, backupFileName, DB_ENTRY, MANIFEST_ENTRY, type BackupManifest } from './manifest';
import { applyRestore, inspectBackup, JOURNAL, recoverInterruptedRestore, type BackupSource } from './restore';
import { manifestOf, readRawTar, rewriteBackup } from './testing/archive';
import { dumpAll, openLiveApp, seedFull, type LiveApp } from './testing/fixtures';
import { nodePlatform, tempRoot } from './testing/nodePlatform';
import type { BackupPlatform } from './types';

const roots: string[] = [];
const apps: LiveApp[] = [];
afterEach(() => {
  apps.splice(0).forEach((a) => a.dispose());
  roots.splice(0).forEach((r) => nfs.rmSync(r, { recursive: true, force: true }));
});
const root = (t: string) => {
  const r = tempRoot(t);
  roots.push(r);
  return r;
};
const source = (platform: BackupPlatform, rel: string): BackupSource => ({ name: rel.split('/').pop() ?? rel, size: platform.fs.size(rel) ?? 0, open: () => platform.fs.openRead(rel) });
const codeOf = (p: Promise<unknown>) => p.then(() => 'başarılı', (e: unknown) => (e instanceof BackupError ? e.code : String(e)));

/** Kaynak uygulama + yeni biçimli yedek */
async function seededBackup(tag: string) {
  const a = await openLiveApp(root(`${tag}-src`));
  apps.push(a);
  await seedFull(a);
  const p = nodePlatform(a.root);
  const b = await createBackup({ platform: p, live: a.ctx.db, now: () => new Date(2026, 10, 30, 9, 15) });
  return { a, p, b, before: await dumpAll(a.ctx.db) };
}

/** Aynı içerikten eski sürümün yazdığı biçimde bir dosya üretir (biçim adı + veritabanı girişi + ad/uzantı). */
function toLegacy(rootDir: string, rel: string, outName: string, mutate?: (m: BackupManifest) => unknown): string {
  return rewriteBackup(rootDir, rel, `${BACKUP_DIR}/${outName}`, (entries, m) => ({
    entries: entries.map((e) => (e.name === DB_ENTRY ? { ...e, name: LEGACY_DB_ENTRY } : e)),
    manifest: (mutate ?? ((x) => x))({ ...m, format: LEGACY_BACKUP_FORMAT, database: { ...m.database, path: LEGACY_DB_ENTRY } } as unknown as BackupManifest),
  }));
}

const NEW_ONLY = /usta/i;

test('yeni tanımlayıcılar', () => {
  expect(BACKUP_FORMAT).toBe('kesfiyat-backup');
  expect(DB_ENTRY).toBe('database/kesfiyat.db');
  expect(BACKUP_EXT).toBe('.kesfiyat');
  // expoDriver yerel modül yükler; ad kaynaktan okunur (cihazdaki veritabanı dosyası bu adla açılır)
  expect(nfs.readFileSync(join(__dirname, '../database/expoDriver.ts'), 'utf8')).toContain("export const DATABASE_NAME = 'kesfiyat.db';");
  const at = new Date(2026, 11, 17, 9, 5);
  expect(backupFileName(at)).toBe('Kesfiyat-2026-12-17-0905.kesfiyat');
  expect(backupFileName(at, 'safety')).toBe('Kesfiyat-guvenlik-2026-12-17-0905.kesfiyat');
});

test('yeni yedeğin hiçbir giriş adı, manifest alanı veya dosya adı eski adı içermez', async () => {
  const { a, b } = await seededBackup('new-clean');
  expect(b.fileName).not.toMatch(NEW_ONLY);
  const entries = readRawTar(join(a.root, b.path));
  for (const e of entries) expect(e.name).not.toMatch(NEW_ONLY);
  const m = manifestOf(entries);
  expect(m.format).toBe(BACKUP_FORMAT);
  expect(m.database.path).toBe(DB_ENTRY);
  expect(new TextDecoder().decode(entries.find((e) => e.name === MANIFEST_ENTRY)?.data)).not.toMatch(NEW_ONLY);
  expect(nfs.readdirSync(join(a.root, 'SQLite'))).not.toContainEqual(expect.stringMatching(NEW_ONLY));
});

test.each([
  ['eski ad + eski uzantı', `UstaCep-2026-11-30-0915${LEGACY_BACKUP_EXT}`],
  ['yeni ad + eski uzantı (marka değişikliği sonrası, teknik geçiş öncesi)', `Kesfiyat-2026-12-10-0915${LEGACY_BACKUP_EXT}`],
])('eski biçimli yedek (%s) incelenir ve eksiksiz geri yüklenir; sonraki yedek yeni biçimde', async (_t, name) => {
  const { a, p, b, before } = await seededBackup('legacy');
  const legacyRel = toLegacy(a.root, b.path, name);
  const raw = readRawTar(join(a.root, legacyRel));
  expect(raw.map((e) => e.name)).toContain(LEGACY_DB_ENTRY);
  expect(raw.map((e) => e.name)).not.toContain(DB_ENTRY);

  const dst = await openLiveApp(root('legacy-dst'));
  const dp = nodePlatform(dst.root);
  const preview = await inspectBackup({ platform: dp, source: source(p, legacyRel) });
  expect(preview.manifest.format).toBe(LEGACY_BACKUP_FORMAT);
  expect(preview.facts.counts.customers).toBe(2);
  const res = await applyRestore({ platform: dp, live: dst.live, preview, now: () => new Date(2026, 11, 17, 10, 0) });
  expect(res.safety.fileName).toBe('Kesfiyat-guvenlik-2026-12-17-1000.kesfiyat');
  const re = await openLiveApp(dst.root);
  apps.push(re);
  expect(await dumpAll(re.ctx.db)).toEqual(before);
  // canlı veritabanı yeni adla; staging/eski ad kalıntısı yok
  expect(nfs.readdirSync(join(dst.root, 'SQLite')).filter((n) => n.endsWith('.db'))).toEqual(['kesfiyat.db']);

  // geri yüklenen veriden alınan yeni yedek yalnızca yeni biçimde
  const next = await createBackup({ platform: dp, live: re.ctx.db, now: () => new Date(2026, 11, 17, 11, 0) });
  const m = manifestOf(readRawTar(join(dst.root, next.path)));
  expect([m.format, m.database.path, next.fileName]).toEqual([BACKUP_FORMAT, DB_ENTRY, 'Kesfiyat-2026-12-17-1100.kesfiyat']);
});

test('biçim adı ile veritabanı girişi karışık eşleşirse yedek reddedilir', async () => {
  const { a, p, b } = await seededBackup('mixed');
  const dst = await openLiveApp(root('mixed-dst'));
  apps.push(dst);
  const dp = nodePlatform(dst.root);
  // eski biçim adı + yeni giriş
  const m1 = rewriteBackup(a.root, b.path, `${BACKUP_DIR}/m1${BACKUP_EXT}`, (entries, m) => ({ entries, manifest: { ...m, format: LEGACY_BACKUP_FORMAT } }));
  expect(await codeOf(inspectBackup({ platform: dp, source: source(p, m1) }))).toBe('MANIFEST');
  // yeni biçim adı + eski giriş
  const m2 = toLegacy(a.root, b.path, `m2${BACKUP_EXT}`, (m) => ({ ...m, format: BACKUP_FORMAT }));
  expect(await codeOf(inspectBackup({ platform: dp, source: source(p, m2) }))).toBe('MANIFEST');
  // eski biçim, ama arşivde iki veritabanı girişi
  const m3 = rewriteBackup(a.root, toLegacy(a.root, b.path, `m3a${LEGACY_BACKUP_EXT}`), `${BACKUP_DIR}/m3${LEGACY_BACKUP_EXT}`, (entries, m) => ({
    entries: [...entries, { ...(entries.find((e) => e.name === LEGACY_DB_ENTRY) as (typeof entries)[number]), name: DB_ENTRY }],
    manifest: m,
  }));
  expect(await codeOf(inspectBackup({ platform: dp, source: source(p, m3) }))).toBe('MANIFEST');
  const empty = await openLiveApp(root('empty'));
  apps.push(empty);
  expect(await dumpAll(dst.ctx.db)).toEqual(await dumpAll(empty.ctx.db));
});

test('eski sürümün yarıda bıraktığı geri yükleme (eski veritabanı eski adla günlükte) açılışta geri alınır', async () => {
  const { a, p, b } = await seededBackup('journal');
  const dst = await openLiveApp(root('journal-dst'));
  const dp = nodePlatform(dst.root);
  const before = await dumpAll(dst.ctx.db);
  const preview = await inspectBackup({ platform: dp, source: source(p, b.path) });
  // canlı veritabanı oldDir'e taşındıktan hemen sonra süreç ölür: o andan sonra hiçbir dosya işlemi yapılamaz
  let dead = false;
  const die = (): never => {
    dead = true;
    throw new Error('SÜREÇ ÖLDÜ');
  };
  const live = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A): R => (dead ? die() : f(...a));
  const dfs = dp.fs;
  const dying: BackupPlatform = {
    ...dp,
    fs: { ...dfs, exists: live(dfs.exists), remove: live(dfs.remove), openWrite: live(dfs.openWrite), move: live(dfs.move), mkdirp: live(dfs.mkdirp) },
    openDb: live(dp.openDb),
    async moveDbFiles(from, to) {
      if (dead) die();
      await dp.moveDbFiles(from, to);
      if (from === dp.dbPath) die();
    },
  };
  await applyRestore({ platform: dying, live: dst.live, preview }).catch(() => undefined);
  const j = JSON.parse(nfs.readFileSync(join(dst.root, JOURNAL), 'utf8')) as { oldDir: string };
  const dbDir = join(dst.root, j.oldDir, 'db');
  // eski sürüm bu dosyayı eski adla bırakmış olurdu
  for (const n of nfs.readdirSync(dbDir)) nfs.renameSync(join(dbDir, n), join(dst.root, j.oldDir, LEGACY_RESTORE_OLD_DB) + n.slice('kesfiyat.db'.length));
  expect(nfs.existsSync(join(dst.root, j.oldDir, LEGACY_RESTORE_OLD_DB))).toBe(true);

  expect(await recoverInterruptedRestore(nodePlatform(dst.root))).toEqual({ action: 'rolled-back' });
  const re = await openLiveApp(dst.root);
  apps.push(re);
  expect(await dumpAll(re.ctx.db)).toEqual(before);
  expect(a).toBeDefined();
});

test('yedek döndürme yalnızca Kesfiyat-….kesfiyat yedeklerini siler; eski ad ve uzantılı dosyalara dokunmaz', async () => {
  const a = await openLiveApp(root('legacy-prune'));
  apps.push(a);
  const p = nodePlatform(a.root);
  const kept = [
    `UstaCep-2026-01-01-0900${LEGACY_BACKUP_EXT}`,
    `UstaCep-2026-02-01-0900${LEGACY_BACKUP_EXT}`,
    `UstaCep-guvenlik-2026-04-02-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-2026-03-01-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-2026-03-02-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-2026-03-03-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-2026-03-04-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-guvenlik-2026-04-03-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-guvenlik-2026-04-04-0900${LEGACY_BACKUP_EXT}`,
    `Kesfiyat-guvenlik-2026-04-05-0900${LEGACY_BACKUP_EXT}`,
  ];
  const first = await createBackup({ platform: p, live: a.ctx.db, now: () => new Date(2026, 11, 1, 9, 0) });
  for (const n of kept) nfs.writeFileSync(join(a.root, BACKUP_DIR, n), 'eski yedek');
  for (let d = 2; d <= 5; d++) await createBackup({ platform: p, live: a.ctx.db, now: () => new Date(2026, 11, d, 9, 0) });
  for (let d = 6; d <= 8; d++) await createBackup({ platform: p, live: a.ctx.db, kind: 'safety', now: () => new Date(2026, 11, d, 9, 0) });

  const names = p.fs.list(BACKUP_DIR).sort();
  for (const n of kept) expect(names).toContain(n);
  const current = names.filter((n) => n.endsWith(BACKUP_EXT));
  expect(current.filter((n) => !n.startsWith('Kesfiyat-guvenlik-'))).toEqual(['Kesfiyat-2026-12-03-0900.kesfiyat', 'Kesfiyat-2026-12-04-0900.kesfiyat', 'Kesfiyat-2026-12-05-0900.kesfiyat']);
  expect(current.filter((n) => n.startsWith('Kesfiyat-guvenlik-'))).toEqual(['Kesfiyat-guvenlik-2026-12-07-0900.kesfiyat', 'Kesfiyat-guvenlik-2026-12-08-0900.kesfiyat']);
  expect(names).not.toContain(first.fileName);
});
