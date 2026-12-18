/**
 * İçe aktarma ORKESTRASYONU testleri. Dosya sistemi ve görsel işleme bellek içi sahte nesnelerdir:
 * bu testler işlem sırasını, doğrulamayı ve temizliği kanıtlar; gerçek iOS/Android dosya sistemi,
 * kamera ve EXIF davranışı cihazda ayrıca denenmelidir.
 * Veritabanı tarafı gerçek SQLite (node:sqlite) ile çalışır.
 */
import { migrate } from '../../database/migrations';
import type { RepoContext } from '../../database/repositories/context';
import { createCustomer, createJob } from '../../database/repositories/core';
import { listJobPhotos } from '../../database/repositories/photos';
import { createTestDatabase } from '../../database/testing/nodeDriver';
import { fixedClock } from '../../utils/clock';
import { importPhoto, outcomeFromPicker, permissionOutcome, recoverPendingImports, type ImageDeriver, type PhotoDb, type PhotoFiles, type PickedAsset } from './photoImport';
import { photoDb } from './usePhotoImport';

class MemFs implements PhotoFiles {
  files = new Map<string, Uint8Array>();
  dirs = new Set<string>();
  free: number | null = 10e9;
  failCopy = false;
  truncate = false;
  sources = new Map<string, Uint8Array>();
  availableBytes() {
    return this.free;
  }
  ensureDir(rel: string) {
    const parts = rel.split('/');
    for (let i = 1; i <= parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'));
  }
  writeMarker(rel: string) {
    this.files.set(rel, new Uint8Array());
  }
  removeFile(rel: string) {
    this.files.delete(rel);
  }
  async copyIn(src: string, rel: string) {
    if (this.failCopy) throw new Error('disk');
    if (this.files.has(rel)) throw new Error('exists');
    const data = this.sources.get(src);
    if (!data) throw new Error('source missing');
    this.files.set(rel, this.truncate ? data.slice(0, data.length - 1) : data.slice());
  }
  sizeOf(rel: string) {
    return this.files.get(rel)?.length ?? null;
  }
  async sameContent(src: string, rel: string) {
    const a = this.sources.get(src);
    const b = this.files.get(rel);
    return !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
  }
  removeDir(rel: string) {
    for (const k of [...this.files.keys()]) if (k.startsWith(rel + '/')) this.files.delete(k);
    for (const d of [...this.dirs]) if (d === rel || d.startsWith(rel + '/')) this.dirs.delete(d);
  }
  listDirs(rel: string) {
    const depth = rel.split('/').length + 1;
    return [...this.dirs].filter((d) => d.startsWith(rel + '/') && d.split('/').length === depth).map((d) => d.split('/').pop() ?? '');
  }
  exists(rel: string) {
    return this.files.has(rel) || this.dirs.has(rel);
  }
}

/** Kaynak 4032×3024 (ham, yatay sensör) iken dik önizleme 1536×2048 → dik orijinal 3024×4032 */
const deriver = (opts: { failPreview?: boolean; failThumb?: boolean; upright?: 'portrait' | 'landscape' } = {}): ImageDeriver & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    async derive(src, max, dest) {
      calls.push(`${src}->${dest}`);
      if (max > 1000 && opts.failPreview) throw new Error('decode');
      if (max <= 1000 && opts.failThumb) throw new Error('decode');
      const portrait = opts.upright === 'portrait';
      return portrait ? { width: Math.round((max * 3) / 4), height: max } : { width: max, height: Math.round((max * 3) / 4) };
    },
  };
};

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;
let fs: MemFs;
let db: PhotoDb;
let seq = 0;
const nid = () => `p${++seq}`;
const asset = (over: Partial<PickedAsset> = {}): PickedAsset => ({ uri: 'file:///picker/tmp/IMG_1.jpg', width: 4032, height: 3024, mimeType: 'image/jpeg', fileName: 'IMG_1.jpg', fileSize: 6, orientation: 1, ...over });

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
  await createCustomer(ctx, { id: 'c', name: 'Test' });
  await createJob(ctx, { id: 'j1', customerId: 'c', title: 'Mutfak' });
  await createJob(ctx, { id: 'j2', customerId: 'c', title: 'Banyo' });
  fs = new MemFs();
  fs.sources.set('file:///picker/tmp/IMG_1.jpg', new Uint8Array([1, 2, 3, 4, 5, 6]));
  db = photoDb(ctx);
  seq = 0;
});
afterEach(() => close());

describe('fotoğraf içe aktarma', () => {
  test('orijinal bayt bayt kopyalanır, önizleme/küçük resim ayrı, kayıt doğru işe bağlanır', async () => {
    const d = deriver();
    const r = await importPhoto(fs, d, db, { jobId: 'j1', asset: asset(), newId: nid });
    expect(r).toEqual({ ok: true, photoId: 'p1', warnings: [] });
    expect(fs.files.get('photos/j1/p1/original.jpg')).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
    expect(fs.sources.get('file:///picker/tmp/IMG_1.jpg')).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6])); // kaynak değişmedi
    expect(d.calls).toEqual(['photos/j1/p1/original.jpg->photos/j1/p1/preview.jpg', 'photos/j1/p1/preview.jpg->photos/j1/p1/thumb.jpg']);
    expect(fs.exists('photos/j1/p1/.pending')).toBe(false);
    const [p] = await listJobPhotos(ctx, 'j1');
    expect(p).toMatchObject({ id: 'p1', job_id: 'j1', relative_path: 'photos/j1/p1/original.jpg', preview_path: 'photos/j1/p1/preview.jpg', thumbnail_path: 'photos/j1/p1/thumb.jpg', width: 4032, height: 3024, mime_type: 'image/jpeg', file_size: 6, title: 'Fotoğraf 1' });
    expect(await listJobPhotos(ctx, 'j2')).toEqual([]);
  });

  test('aynı işe birden çok fotoğraf; adlar sıralı', async () => {
    await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid });
    await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid });
    expect((await listJobPhotos(ctx, 'j1')).map((p) => p.title)).toEqual(['Fotoğraf 1', 'Fotoğraf 2']);
  });

  test('EXIF: seçici ham boyut bildirse de dik boyut önizlemeden belirlenir (yön iki kez uygulanmaz)', async () => {
    await importPhoto(fs, deriver({ upright: 'portrait' }), db, { jobId: 'j1', asset: asset({ orientation: 6 }), newId: nid });
    const [p] = await listJobPhotos(ctx, 'j1');
    expect([p.width, p.height, p.orientation]).toEqual([3024, 4032, 6]);
    // Seçici zaten dik boyut bildirdiyse değişmez
    await importPhoto(fs, deriver({ upright: 'portrait' }), db, { jobId: 'j1', asset: asset({ width: 3024, height: 4032, orientation: 6 }), newId: nid });
    expect((await listJobPhotos(ctx, 'j1'))[1]).toMatchObject({ width: 3024, height: 4032 });
  });

  test('geçersiz dosya ve olmayan iş: dosya ve kayıt oluşmaz', async () => {
    expect(await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset({ mimeType: 'application/pdf', fileName: 'x.pdf', uri: 'file:///x.pdf' }), newId: nid })).toMatchObject({ ok: false, code: 'INVALID_FILE' });
    expect(await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset({ width: 0 }), newId: nid })).toMatchObject({ ok: false, code: 'INVALID_FILE' });
    expect(await importPhoto(fs, deriver(), db, { jobId: 'yok', asset: asset(), newId: nid })).toMatchObject({ ok: false, code: 'JOB_NOT_FOUND' });
    expect(fs.files.size).toBe(0);
    expect(await listJobPhotos(ctx, 'j1')).toEqual([]);
  });

  test('yer yok: anlaşılır hata, dosya yok', async () => {
    fs.free = 1000;
    expect(await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid })).toMatchObject({ ok: false, code: 'NO_SPACE' });
    expect(fs.files.size).toBe(0);
  });

  test('kopyalama hatası veya eksik kopya: yalnızca bu klasör temizlenir, diğer fotoğraflar korunur', async () => {
    await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid });
    fs.failCopy = true;
    expect(await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid })).toMatchObject({ ok: false, code: 'COPY_FAILED' });
    fs.failCopy = false;
    fs.truncate = true;
    expect(await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid })).toMatchObject({ ok: false, code: 'COPY_FAILED' });
    expect([...fs.files.keys()].filter((k) => !k.startsWith('photos/j1/p1/'))).toEqual([]);
    expect(fs.files.has('photos/j1/p1/original.jpg')).toBe(true);
    expect((await listJobPhotos(ctx, 'j1')).map((p) => p.id)).toEqual(['p1']);
  });

  test('veritabanı hatası: oluşturulan dosyalar temizlenir', async () => {
    const failing: PhotoDb = { ...db, insert: async () => Promise.reject(new Error('SQLITE_FULL')) };
    expect(await importPhoto(fs, deriver(), failing, { jobId: 'j1', asset: asset(), newId: nid })).toMatchObject({ ok: false, code: 'DB_FAILED' });
    expect(fs.files.size).toBe(0);
    expect(fs.exists('photos/j1/p1')).toBe(false);
  });

  test('küçük resim/önizleme üretilemezse fotoğraf yine kaydedilir (orijinal güvende), uyarı döner', async () => {
    const r = await importPhoto(fs, deriver({ failThumb: true, failPreview: true }), db, { jobId: 'j1', asset: asset(), newId: nid });
    expect(r).toMatchObject({ ok: true, warnings: ['preview', 'thumbnail'] });
    const [p] = await listJobPhotos(ctx, 'j1');
    expect([p.preview_path, p.thumbnail_path, p.width, p.height]).toEqual(['', '', 4032, 3024]);
  });

  test('kurtarma: yarım kalan içe aktarma temizlenir, tamamlanmış ve işaretsiz klasörlere dokunulmaz', async () => {
    await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid }); // p1 tamam
    // p2: kopyalandı ama uygulama DB kaydından önce kapandı
    fs.ensureDir('photos/j1/p2');
    fs.writeMarker('photos/j1/p2/.pending');
    fs.files.set('photos/j1/p2/original.jpg', new Uint8Array([9]));
    // p1 için işaret silinememiş gibi
    fs.writeMarker('photos/j1/p1/.pending');
    // işaretsiz yabancı klasör
    fs.ensureDir('photos/j2/elle');
    fs.files.set('photos/j2/elle/original.jpg', new Uint8Array([7]));
    expect(await recoverPendingImports(fs, db)).toEqual({ removed: 1, finalized: 1 });
    expect(fs.exists('photos/j1/p2')).toBe(false);
    expect(fs.files.has('photos/j1/p1/original.jpg')).toBe(true);
    expect(fs.files.has('photos/j1/p1/.pending')).toBe(false);
    expect(fs.files.has('photos/j2/elle/original.jpg')).toBe(true);
  });
});

describe('içe aktarma güvenliği', () => {
  test('commit sonrası .pending silinemezse kayıtlı fotoğrafın klasörü korunur', async () => {
    const orig = fs.removeFile.bind(fs);
    fs.removeFile = (rel: string) => {
      if (rel.endsWith('.pending')) throw new Error('EBUSY');
      orig(rel);
    };
    const r = await importPhoto(fs, deriver(), db, { jobId: 'j1', asset: asset(), newId: nid });
    expect(r).toMatchObject({ ok: true, photoId: 'p1' });
    expect(fs.files.has('photos/j1/p1/original.jpg')).toBe(true);
    // açılışta: kayıt var → yalnızca işaret kaldırılır, klasör silinmez
    fs.removeFile = orig;
    expect(await recoverPendingImports(fs, db)).toEqual({ removed: 0, finalized: 1 });
    expect(fs.files.has('photos/j1/p1/original.jpg')).toBe(true);
  });

  test('insert commit edildikten sonra hata fırlatılırsa klasör silinmez ve sonuç başarılıdır', async () => {
    const lateFail: PhotoDb = {
      ...db,
      insert: async (p) => {
        await db.insert(p);
        throw new Error('commit sonrası hata');
      },
    };
    const r = await importPhoto(fs, deriver(), lateFail, { jobId: 'j1', asset: asset(), newId: nid });
    expect(r).toMatchObject({ ok: true });
    expect(fs.files.has('photos/j1/p1/original.jpg')).toBe(true);
    expect((await listJobPhotos(ctx, 'j1')).map((p) => p.id)).toEqual(['p1']);
  });

  test('açılış kurtarması devam eden içe aktarmanın klasörünü silmez', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slowDb: PhotoDb = { ...db, insert: async (p) => { await gate; await db.insert(p); } };
    const running = importPhoto(fs, deriver(), slowDb, { jobId: 'j1', asset: asset(), newId: nid });
    await new Promise((r) => setTimeout(r, 0));
    expect(fs.exists('photos/j1/p1/.pending')).toBe(true);
    expect(await recoverPendingImports(fs, db)).toEqual({ removed: 0, finalized: 0 });
    release();
    expect(await running).toMatchObject({ ok: true });
    expect(fs.files.has('photos/j1/p1/original.jpg')).toBe(true);
  });

  test('önizleme üretilemezse dik boyut küçük resmin oranından belirlenir', async () => {
    const d: ImageDeriver = {
      async derive(_src, max) {
        if (max > 1000) throw new Error('decode');
        return { width: 270, height: 360 }; // dik (EXIF 6) küçük resim
      },
    };
    await importPhoto(fs, d, db, { jobId: 'j1', asset: asset({ orientation: 6 }), newId: nid });
    const [p] = await listJobPhotos(ctx, 'j1');
    expect([p.width, p.height, p.preview_path, p.thumbnail_path]).toEqual([3024, 4032, '', 'photos/j1/p1/thumb.jpg']);
  });
});

describe('seçici ve izin sonuçları', () => {
  test('iptal hata değildir ve kayıt oluşturmaz', () => {
    expect(outcomeFromPicker({ canceled: true, assets: null })).toEqual({ kind: 'cancel' });
    expect(outcomeFromPicker({ canceled: false, assets: [] })).toEqual({ kind: 'cancel' });
  });
  test('varlık ve EXIF yönü aktarılır; video reddedilir', () => {
    expect(outcomeFromPicker({ canceled: false, assets: [{ uri: 'u', width: 10, height: 20, exif: { Orientation: 6 }, type: 'image' }] })).toMatchObject({ kind: 'asset', asset: { orientation: 6 } });
    expect(outcomeFromPicker({ canceled: false, assets: [{ uri: 'u', width: 10, height: 20, type: 'video' }] })).toMatchObject({ kind: 'error' });
  });
  test('izin reddi: kalıcı ret ayırt edilir', () => {
    expect(permissionOutcome({ granted: true, canAskAgain: true })).toBeNull();
    expect(permissionOutcome({ granted: false, canAskAgain: true })).toEqual({ kind: 'denied', canAskAgain: true });
    expect(permissionOutcome({ granted: false, canAskAgain: false })).toEqual({ kind: 'denied', canAskAgain: false });
  });
});
