/**
 * Arşivin teknik bütünlüğü ≠ kullanıcı verisinin eksiksizliği.
 * Orijinal fotoğraf eksikse yedek “kısmi”dir; önizleme/küçük resim eksikliği yedeği kısmi yapmaz.
 * Gerçek SQLite dosyası + gerçek disk (Node).
 */
import * as nfs from 'node:fs';
import { join } from 'node:path';

import { createBackup, readLastBackup } from './createBackup';
import { BackupError } from './errors';
import { applyRestore, inspectBackup, PRESERVED_DIR, recoverInterruptedRestore, type BackupSource } from './restore';
import { getOverview } from './service';
import { fileSha, openLiveApp, seedFull, writePhotoFile, type LiveApp } from './testing/fixtures';
import { nodePlatform, tempRoot } from './testing/nodePlatform';
import type { BackupPlatform } from './types';

const roots: string[] = [];
const apps: LiveApp[] = [];
afterEach(() => {
  apps.splice(0).forEach((a) => a.dispose());
  roots.splice(0).forEach((r) => nfs.rmSync(r, { recursive: true, force: true }));
});
async function app(tag: string) {
  const r = tempRoot(tag);
  roots.push(r);
  const a = await openLiveApp(r);
  apps.push(a);
  return a;
}
const src = (p: BackupPlatform, rel: string): BackupSource => ({ name: rel, size: p.fs.size(rel) ?? 0, open: () => p.fs.openRead(rel) });
const rm = (a: LiveApp, rel: string) => nfs.rmSync(join(a.root, rel));
const photoCount = async (a: LiveApp) => (await a.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM photos'))?.n;

async function seeded(tag: string) {
  const a = await app(tag);
  const s = await seedFull(a);
  return { a, s, p: nodePlatform(a.root) };
}

describe('yedeğin eksiksizliği (orijinal fotoğraf)', () => {
  test('eksiksiz fotoğraflı yedek: complete, sayılar tutarlı, son yedek eksiksiz', async () => {
    const { a, p } = await seeded('full');
    const b = await createBackup({ platform: p, live: a.ctx.db });
    expect(b.media).toEqual({ photoRecords: 3, originalsBacked: 3, originalsMissing: 0, derivedMissing: 0, complete: true });
    expect(b.warnings).toEqual([]);
    expect((await readLastBackup(p.fs))?.missingOriginals).toBe(0);
    const o = await getOverview(p, a.ctx.db);
    expect(o.media.complete).toBe(true);
  });

  test('bazı orijinaller eksik: kısmi yedek, ayrı sayılar, son yedek durumu kalıcı', async () => {
    const { a, p } = await seeded('some');
    rm(a, 'photos/j1/p2/original.jpg');
    const o = await getOverview(p, a.ctx.db);
    expect(o.media).toMatchObject({ photoRecords: 3, originalsBacked: 2, originalsMissing: 1, complete: false });
    const b = await createBackup({ platform: p, live: a.ctx.db });
    expect(b.media).toEqual({ photoRecords: 3, originalsBacked: 2, originalsMissing: 1, derivedMissing: 0, complete: false });
    expect(b.warnings.join(' ')).toMatch(/1 fotoğrafın orijinal dosyası/);
    // son yedek bilgisi diskten yeniden okunduğunda da eksik dosyalı kalır
    const last = await readLastBackup(nodePlatform(a.root).fs);
    expect(last).toMatchObject({ missingOriginals: 1, originalsBacked: 2 });
  });

  test('tüm orijinaller eksik: yedek oluşur ama tamamen kısmi', async () => {
    const { a, p } = await seeded('none');
    for (const x of ['j1/p1', 'j1/p2', 'j2/p3']) rm(a, `photos/${x}/original.jpg`);
    const b = await createBackup({ platform: p, live: a.ctx.db });
    expect(b.media).toMatchObject({ photoRecords: 3, originalsBacked: 0, originalsMissing: 3, complete: false });
  });

  test('yalnızca küçük resim eksik: yedek eksiksiz sayılır (yeniden üretilebilir), ayrıca bildirilir', async () => {
    const { a, p } = await seeded('thumb');
    rm(a, 'photos/j1/p1/thumb.jpg');
    const b = await createBackup({ platform: p, live: a.ctx.db });
    expect(b.media).toMatchObject({ originalsMissing: 0, derivedMissing: 1, complete: true });
    expect((await readLastBackup(p.fs))?.missingOriginals).toBe(0);
  });
});

describe('eksik yedekten geri yükleme', () => {
  async function partialBackup() {
    const { a, p } = await seeded('srcp');
    rm(a, 'photos/j1/p2/original.jpg');
    const b = await createBackup({ platform: p, live: a.ctx.db });
    const d = await app('dstp');
    await seedFull(d); // hedefte de 3 fotoğraf ve dosyaları var
    return { a, p, b, d, pd: nodePlatform(d.root) };
  }

  test('önizleme kısmi durumu bildirir; geri yükleme sonrası sayılar doğru; mevcut fotoğraflar güvenlik yedeğinde', async () => {
    const { p, b, d, pd } = await partialBackup();
    const dstSha = fileSha(d.root, 'photos/j1/p2/original.jpg');
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    expect(preview.media).toMatchObject({ photoRecords: 3, originalsBacked: 2, originalsMissing: 1, complete: false });
    const r = await applyRestore({ platform: pd, live: d.live, preview });
    // geri yüklenen: 3 kayıt, 2 orijinal dosya
    const re = await openLiveApp(d.root);
    apps.push(re);
    expect(await photoCount(re)).toBe(3);
    expect(nfs.existsSync(join(d.root, 'photos/j1/p1/original.jpg'))).toBe(true);
    expect(nfs.existsSync(join(d.root, 'photos/j1/p2/original.jpg'))).toBe(false);
    // hedefte daha önce erişilebilen orijinal güvenlik yedeğinde eksiksiz
    expect(r.safety.media.complete).toBe(true);
    expect(r.safety.manifest.files.find((f) => f.path === 'photos/j1/p2/original.jpg')?.sha256).toBe(dstSha);
    expect(r.preservedFiles).toBe(0);
  });

  test('güvenlik yedeği alınamazsa kısmi yedek uygulanmaz, veri değişmez', async () => {
    const { p, b, d, pd } = await partialBackup();
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    const e = await applyRestore({
      platform: pd,
      live: d.live,
      preview,
      safetyBackup: () => Promise.reject(new BackupError('NO_SPACE', 'yer yok')),
    }).then(
      () => null,
      (x: unknown) => x as BackupError,
    );
    expect(e?.code).toBe('SAFETY_BACKUP');
    expect(nfs.existsSync(join(d.root, 'photos/j1/p2/original.jpg'))).toBe(true);
    expect(await photoCount(d)).toBe(3);
  });

  test('güvenlik yedeği cihazdaki bir fotoğrafı kapsamıyorsa değiştirme BAŞLAMAZ', async () => {
    const { p, b, d, pd } = await partialBackup();
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    const e = await applyRestore({
      platform: pd,
      live: d.live,
      preview,
      // sahte: güvenlik yedeği dosyayı “eksik” saymış ama dosya cihazda duruyor
      safetyBackup: async (live) => {
        const real = await createBackup({ platform: pd, live: live.db, kind: 'safety' });
        const f = real.manifest.files.find((x) => x.path === 'photos/j1/p1/original.jpg');
        if (!f) throw new Error('kurulum');
        return { ...real, manifest: { ...real.manifest, files: real.manifest.files.filter((x) => x !== f), missing: [...real.manifest.missing, { path: f.path, photoId: f.photoId, role: f.role }] } };
      },
    }).then(
      () => null,
      (x: unknown) => x as BackupError,
    );
    expect(e?.code).toBe('SAFETY_BACKUP');
    expect(e?.message).toMatch(/Verileriniz değişmedi/);
    expect(d.ctx.db.isClosed).toBe(false);
    expect(await photoCount(d)).toBe(3);
  });

  test('kayda ait olmayan (sahipsiz) dosyalar silinmez: korunan-dosyalar altına taşınır', async () => {
    const { p, b, d, pd } = await partialBackup();
    const orphanSha = writePhotoFile(d.root, 'photos/j9/kayitsiz/original.jpg', 7000);
    writePhotoFile(d.root, 'photos/j1/p1/yarim.pending', 100);
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    const r = await applyRestore({ platform: pd, live: d.live, preview });
    expect(r.preservedFiles).toBe(2);
    const kept = nfs.readdirSync(join(d.root, PRESERVED_DIR));
    expect(kept).toHaveLength(1);
    expect(fileSha(d.root, `${PRESERVED_DIR}/${kept[0]}/photos/j9/kayitsiz/original.jpg`)).toBe(orphanSha);
    expect(nfs.existsSync(join(d.root, `${PRESERVED_DIR}/${kept[0]}/photos/j1/p1/yarim.pending`))).toBe(true);
  });

  test('commit sonrası kesintide de sahipsiz dosyalar korunur (açılışta toparlama)', async () => {
    const { p, b, d, pd } = await partialBackup();
    writePhotoFile(d.root, 'photos/j9/kayitsiz/original.jpg', 7000);
    const preview = await inspectBackup({ platform: pd, source: src(p, b.path) });
    // korunacak dosyayı taşırken “çökme”
    let crashed = false;
    const crashy: BackupPlatform = {
      ...pd,
      fs: {
        ...pd.fs,
        move: async (from, to) => {
          if (to.startsWith(PRESERVED_DIR) && !crashed) {
            crashed = true;
            throw new Error('ÇÖKTÜ');
          }
          return pd.fs.move(from, to);
        },
      },
    };
    await expect(applyRestore({ platform: crashy, live: d.live, preview })).rejects.toThrow('ÇÖKTÜ');
    expect(await recoverInterruptedRestore(pd)).toEqual({ action: 'finalized' });
    const kept = nfs.readdirSync(join(d.root, PRESERVED_DIR));
    expect(nfs.existsSync(join(d.root, `${PRESERVED_DIR}/${kept[0]}/photos/j9/kayitsiz/original.jpg`))).toBe(true);
    // yeni veri seti tam: geri yüklenen kayıtlar
    const re = await openLiveApp(d.root);
    apps.push(re);
    expect(await photoCount(re)).toBe(3);
  });
});
