/**
 * Şema v3 (fotoğraf meta verisi), fotoğraf deposu, editör ölçü değişiklikleri. Gerçek SQLite motoru (node:sqlite).
 */
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SAMPLE_TODAY, seedSampleData } from '../dev/sampleData';
import { createSaveQueue, type Measure } from '../features/measure/editorModel';
import { fixedClock } from '../utils/clock';
import { LATEST_SCHEMA_VERSION, migrate, MIGRATIONS } from './migrations';
import { DomainRuleError, type RepoContext } from './repositories/context';
import { addPhoto, createCustomer, createJob } from './repositories/core';
import { dashboardSummary } from './repositories/finance';
import { applyMeasurementChanges, getPhoto, listJobPhotos, loadMeasurements, nextPhotoTitle, renamePhoto, setPhotoArchived } from './repositories/photos';
import { getJobDetail } from './repositories/views';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainRuleError ? e.code : e instanceof Error ? e.message : String(e)));
const m = (id: string, over: Partial<Measure> = {}): Measure => ({ id, x1: 100, y1: 200, x2: 900, y2: 200, valueMm: 4200, unit: 'cm', label: `Ölçü ${id}`, ...over });

async function setupJobs(c: RepoContext) {
  await createCustomer(c, { id: 'c', name: 'Test' });
  await createJob(c, { id: 'j1', customerId: 'c', title: 'Mutfak' });
  await createJob(c, { id: 'j2', customerId: 'c', title: 'Banyo' });
  await addPhoto(c, { id: 'p1', jobId: 'j1', relativePath: 'photos/j1/p1/original.jpg', previewPath: 'photos/j1/p1/preview.jpg', thumbnailPath: 'photos/j1/p1/thumb.jpg', title: 'Fotoğraf 1', width: 3024, height: 4032, orientation: 6, mimeType: 'image/jpeg', fileSize: 2_500_000 });
  await addPhoto(c, { id: 'p2', jobId: 'j1', relativePath: 'photos/j1/p2/original.jpg', title: 'Fotoğraf 2', width: 4032, height: 3024 });
  await addPhoto(c, { id: 'p3', jobId: 'j2', relativePath: 'photos/j2/p3/original.png', title: 'Fotoğraf 1', width: 1000, height: 1000 });
}

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
  await setupJobs(ctx);
});
afterEach(() => close());

describe('v2 → v3 göçü', () => {
  test('v2 fotoğraf ve ölçüleri korunur, yeni alanlar güvenli varsayılanla gelir, bütünlük temiz', async () => {
    const t = createTestDatabase();
    try {
      await migrate(t.db, MIGRATIONS.slice(0, 2));
      const now = '2026-12-01T10:00:00.000Z';
      await t.db.run("INSERT INTO customers (id, name, created_at, updated_at) VALUES ('c1', 'A', ?, ?)", [now, now]);
      await t.db.run("INSERT INTO jobs (id, no, customer_id, title, status, created_at, updated_at) VALUES ('j1', 'İŞ-2026-001', 'c1', 'T', 'kesif', ?, ?)", [now, now]);
      await t.db.run("INSERT INTO photos (id, job_id, relative_path, title, width, height, orientation, created_at) VALUES ('p1', 'j1', 'photos/j1/p1.jpg', 'Eski', 1280, 853, 1, ?)", [now]);
      await t.db.run(
        "INSERT INTO measurements (id, photo_id, image_width, image_height, orientation, x1, y1, x2, y2, value_mm, unit, label, created_at, updated_at) VALUES ('m1', 'p1', 1280, 853, 1, 10, 20, 300, 20, 4200, 'cm', 'Tezgâh', ?, ?)",
        [now, now],
      );
      expect(await migrate(t.db, MIGRATIONS)).toEqual({ from: 2, to: LATEST_SCHEMA_VERSION });
      const p = await t.db.get<Record<string, unknown>>("SELECT * FROM photos WHERE id = 'p1'");
      expect(p).toMatchObject({ relative_path: 'photos/j1/p1.jpg', title: 'Eski', width: 1280, thumbnail_path: '', preview_path: '', mime_type: '', file_size: 0, updated_at: now });
      expect(await t.db.get("SELECT value_mm, x1, label FROM measurements WHERE id = 'm1'")).toEqual({ value_mm: 4200, x1: 10, label: 'Tezgâh' });
      expect((await t.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
      expect(await t.db.all('PRAGMA foreign_key_check')).toEqual([]);
      // tekrar çalıştırmak güvenli
      expect(await migrate(t.db, MIGRATIONS)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION });
    } finally {
      t.close();
    }
  });

  test('örnek veri finans değerleri v3 sonrası değişmez (158.750,40)', async () => {
    const t = createTestDatabase();
    try {
      await migrate(t.db);
      const c = { db: t.db, clock };
      await seedSampleData(c);
      const s = await dashboardSummary(c, SAMPLE_TODAY);
      expect([s.receivablesTotal, s.potentialTotal, s.lateJobs, s.activeJobs]).toEqual([15875040, 3840000, 2, 6]);
    } finally {
      t.close();
    }
  });

  test('yol güvenliği: mutlak yol, sürücü harfi ve ".." reddedilir', async () => {
    for (const bad of ['/var/mobile/x.jpg', 'C:/x.jpg', 'photos/../x.jpg']) {
      expect(await code(ctx.db.run("UPDATE photos SET thumbnail_path = ? WHERE id = 'p1'", [bad]))).not.toBe('ok');
      expect(await code(ctx.db.run("UPDATE photos SET preview_path = ? WHERE id = 'p1'", [bad]))).not.toBe('ok');
    }
  });
});

describe('fotoğraf deposu', () => {
  test('işe göre listeleme, meta veri ve ölçü sayısı; başka işin fotoğrafı karışmaz', async () => {
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a'), m('b')], removals: [] });
    const j1 = await listJobPhotos(ctx, 'j1');
    expect(j1.map((p) => [p.id, p.measurement_count])).toEqual([
      ['p1', 2],
      ['p2', 0],
    ]);
    expect(j1[0]).toMatchObject({ width: 3024, height: 4032, orientation: 6, mime_type: 'image/jpeg', file_size: 2_500_000, thumbnail_path: 'photos/j1/p1/thumb.jpg' });
    expect((await listJobPhotos(ctx, 'j2')).map((p) => p.id)).toEqual(['p3']);
    expect(await getPhoto(ctx, 'p1')).toMatchObject({ job_title: 'Mutfak', archived_at: null });
    expect(await nextPhotoTitle(ctx, 'j1')).toBe('Fotoğraf 3');
  });

  test('yeniden adlandırma; boş ad reddedilir', async () => {
    await renamePhoto(ctx, 'p1', '  Mutfak   sol duvar ');
    expect((await getPhoto(ctx, 'p1'))?.title).toBe('Mutfak sol duvar');
    expect(await code(renamePhoto(ctx, 'p1', '   '))).toBe('INVALID');
    expect(await code(renamePhoto(ctx, 'yok', 'x'))).toBe('NOT_FOUND');
  });

  test('kaldırma geri alınabilir; ölçüler silinmez; iş detayı sayıları arşivi saymaz', async () => {
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a'), m('b')], removals: [] });
    await applyMeasurementChanges(ctx, 'p2', { upserts: [m('c')], removals: [] });
    let d = await getJobDetail(ctx, 'j1', SAMPLE_TODAY);
    expect([d?.photoCount, d?.measurementCount, d?.photos.length]).toEqual([2, 3, 2]);
    await setPhotoArchived(ctx, 'p1', true);
    d = await getJobDetail(ctx, 'j1', SAMPLE_TODAY);
    expect([d?.photoCount, d?.measurementCount, d?.photos.map((p) => p.id)]).toEqual([1, 1, ['p2']]);
    expect(await loadMeasurements(ctx, 'p1')).toHaveLength(2); // kayıtlar duruyor
    await setPhotoArchived(ctx, 'p1', false);
    d = await getJobDetail(ctx, 'j1', SAMPLE_TODAY);
    expect([d?.photoCount, d?.measurementCount]).toEqual([2, 3]);
  });

  test('fotoğraflı iş kalıcı silinemez (FK RESTRICT)', async () => {
    expect(await code(ctx.db.run("DELETE FROM jobs WHERE id = 'j1'"))).not.toBe('ok');
  });
});

describe('editör ölçü değişiklikleri', () => {
  test('ekle, değer/ad değiştir, taşı (değer korunur), sil (arşiv), geri al (yeniden etkin)', async () => {
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a')], removals: [] });
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a', { valueMm: 4205, unit: 'm', label: 'Tezgâh' })], removals: [] });
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a', { valueMm: 4205, unit: 'm', label: 'Tezgâh', x1: 500, y2: 900 })], removals: [] });
    expect(await loadMeasurements(ctx, 'p1')).toEqual([m('a', { valueMm: 4205, unit: 'm', label: 'Tezgâh', x1: 500, y2: 900 })]);
    await applyMeasurementChanges(ctx, 'p1', { upserts: [], removals: ['a'] });
    expect(await loadMeasurements(ctx, 'p1')).toEqual([]);
    expect((await ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM measurements WHERE id = 'a'"))?.n).toBe(1);
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a', { valueMm: 4205, unit: 'm', label: 'Tezgâh', x1: 500, y2: 900 })], removals: [] });
    expect(await loadMeasurements(ctx, 'p1')).toHaveLength(1);
  });

  test('ölçüler fotoğrafa özel; başka fotoğrafın ölçüsü güncellenemez', async () => {
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a')], removals: [] });
    expect(await code(applyMeasurementChanges(ctx, 'p2', { upserts: [m('a', { valueMm: 1 })], removals: [] }))).toBe('INVALID');
    await applyMeasurementChanges(ctx, 'p2', { upserts: [], removals: ['a'] }); // başka fotoğraftan silinemez
    expect(await loadMeasurements(ctx, 'p1')).toHaveLength(1);
    expect(await loadMeasurements(ctx, 'p2')).toEqual([]);
  });

  test('geçersiz değer veya görsel dışı koordinat: hiçbir değişiklik yazılmaz (tek transaction)', async () => {
    await applyMeasurementChanges(ctx, 'p1', { upserts: [m('a')], removals: [] });
    expect(await code(applyMeasurementChanges(ctx, 'p1', { upserts: [m('b'), m('c', { valueMm: 0 })], removals: ['a'] }))).toBe('INVALID');
    expect(await code(applyMeasurementChanges(ctx, 'p1', { upserts: [m('b'), m('c', { x2: 5000 })], removals: ['a'] }))).not.toBe('ok');
    expect((await loadMeasurements(ctx, 'p1')).map((x) => x.id)).toEqual(['a']);
  });

  test('aynı fotoğrafta 24 ölçü', async () => {
    const many = Array.from({ length: 24 }, (_, i) => m(`k${i}`, { x1: i * 100, x2: i * 100 + 50, valueMm: (i + 1) * 100 }));
    await applyMeasurementChanges(ctx, 'p1', { upserts: many, removals: [] });
    expect(await loadMeasurements(ctx, 'p1')).toEqual(many);
    expect((await listJobPhotos(ctx, 'j1'))[0].measurement_count).toBe(24);
  });

  test('hızlı ardışık düzenleme + kayıt kuyruğu: veritabanı son durumu tutar', async () => {
    const q = createSaveQueue({ initial: [], persist: (ch) => applyMeasurementChanges(ctx, 'p1', ch), onStatus: () => undefined });
    for (let i = 1; i <= 30; i++) q.push([m('a', { valueMm: i * 10 }), ...(i % 2 ? [m('b')] : [])]);
    expect(await q.flush()).toBe(true);
    expect(await loadMeasurements(ctx, 'p1')).toEqual([m('a', { valueMm: 300 })]);
  });
});

describe('kalıcılık', () => {
  test('dosya veritabanı kapatılıp açılınca 10 ölçü aynı koordinatlarla döner', async () => {
    const file = join(tmpdir(), `kesfiyat-v3-${process.pid}-${Date.now()}.db`);
    const ten = Array.from({ length: 10 }, (_, i) => m(`r${i}`, { x1: 12.34 + i, y1: 4000.5 - i, x2: 3000.01, y2: 17.77 * i, valueMm: 1000 + i }));
    try {
      const a = createTestDatabase(file);
      try {
        const c = { db: a.db, clock };
        await migrate(a.db);
        await setupJobs(c);
        await applyMeasurementChanges(c, 'p1', { upserts: ten, removals: [] });
      } finally {
        a.close();
      }
      const b = createTestDatabase(file);
      try {
        expect(await migrate(b.db)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION });
        expect(await loadMeasurements({ db: b.db, clock }, 'p1')).toEqual(ten);
        expect((await b.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
      } finally {
        b.close();
      }
    } finally {
      for (const s of ['', '-wal', '-shm', '-journal']) rmSync(file + s, { force: true });
    }
  });
});
