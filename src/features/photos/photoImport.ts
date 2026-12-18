/**
 * Fotoğraf içe aktarma — saf orkestrasyon (yerel dosya sistemi ve görsel işleme bağımlılık olarak verilir).
 * Dosya sistemi ile SQLite ortak transaction paylaşmaz; güvenli sıra:
 *   1) doğrula · 2) yer kontrolü · 3) klasör + ".pending" işareti · 4) orijinali kopyala ve doğrula
 *   5) önizleme + küçük resim türet (başarısızlık ölümcül değil) · 6) SQLite kaydı · 7) işareti kaldır
 * Hata olursa YALNIZCA bu işlemin klasörü silinir. Uygulama arada kapanırsa açılışta recoverPendingImports
 * işaretli ama veritabanında karşılığı olmayan klasörü temizler. İşaretsiz klasörlere asla dokunulmaz.
 */
import { uprightOriginalSize, type Size } from '../measure/geometry';

export interface PickedAsset {
  uri: string;
  width: number;
  height: number;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  /** EXIF Orientation (1–8), bilgi amaçlı. Koordinatlar dik görselde tutulur; yön ikinci kez uygulanmaz. */
  orientation?: number | null;
}

export interface PhotoFiles {
  /** Boş alan (bayt); bilinmiyorsa null */
  availableBytes(): number | null;
  ensureDir(rel: string): void;
  writeMarker(rel: string): void;
  removeFile(rel: string): void;
  /** Kaynak URI → göreli hedef. Hedef varsa üzerine yazılmaz (hata). */
  copyIn(srcUri: string, rel: string): Promise<void>;
  /** Dosya boyutu; yoksa null */
  sizeOf(rel: string): number | null;
  /** Kaynak ve kopya içeriği aynı mı (MD5)? Hesaplanamıyorsa null. */
  sameContent(srcUri: string, rel: string): Promise<boolean | null>;
  /** Yalnızca bu modülün oluşturduğu fotoğraf klasörü için çağrılır */
  removeDir(rel: string): void;
  listDirs(rel: string): string[];
  exists(rel: string): boolean;
}

export interface ImageDeriver {
  /** Kaynağı dik (EXIF uygulanmış) JPEG olarak, uzun kenar ≤ maxLong, hedefe yazar; çıktı boyutunu döner. */
  derive(srcRel: string, maxLong: number, destRel: string): Promise<Size>;
}

export interface PhotoRecordInput {
  id: string;
  jobId: string;
  relativePath: string;
  previewPath: string;
  thumbnailPath: string;
  width: number;
  height: number;
  orientation: number;
  mimeType: string;
  fileSize: number;
  title: string;
}

export interface PhotoDb {
  jobExists(jobId: string): Promise<boolean>;
  nextTitle(jobId: string): Promise<string>;
  insert(p: PhotoRecordInput): Promise<void>;
  photoExists(id: string): Promise<boolean>;
}

export type ImportResult =
  | { ok: true; photoId: string; warnings: string[] }
  | { ok: false; code: 'INVALID_FILE' | 'JOB_NOT_FOUND' | 'NO_SPACE' | 'COPY_FAILED' | 'DB_FAILED'; message: string };

export const PREVIEW_MAX = 2048;
export const THUMB_MAX = 360;
const PENDING = '.pending';

/** Bu süreçte devam eden içe aktarmalar: açılış kurtarması bunların klasörüne dokunmaz. */
const activeImports = new Set<string>();

/** Devam eden fotoğraf içe aktarma sayısı (geri yükleme, içe aktarma sürerken dosyaları değiştirmez). */
export function activeImportCount(): number {
  return activeImports.size;
}

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp' };
const EXT_MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp' };

export function fileTypeOf(a: PickedAsset): { ext: string; mime: string } | null {
  const mime = a.mimeType?.toLowerCase() ?? '';
  if (MIME_EXT[mime]) return { ext: MIME_EXT[mime], mime: mime === 'image/jpg' ? 'image/jpeg' : mime };
  const fromName = (a.fileName ?? a.uri).split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  if (EXT_MIME[fromName]) return { ext: fromName === 'jpeg' ? 'jpg' : fromName, mime: EXT_MIME[fromName] };
  return null;
}

/** Tahmini gereken alan: orijinal + önizleme + küçük resim + pay */
export function requiredBytes(a: PickedAsset): number {
  const original = a.fileSize && a.fileSize > 0 ? a.fileSize : a.width * a.height * 0.6;
  return Math.ceil(original * 1.3 + 3 * 1024 * 1024);
}

export async function importPhoto(fs: PhotoFiles, img: ImageDeriver, db: PhotoDb, input: { jobId: string; asset: PickedAsset; newId: () => string }): Promise<ImportResult> {
  const { jobId, asset } = input;
  const type = fileTypeOf(asset);
  if (!asset.uri || !type || !(asset.width > 0) || !(asset.height > 0)) {
    return { ok: false, code: 'INVALID_FILE', message: 'Bu dosya desteklenmiyor. JPEG, PNG veya HEIC fotoğraf seçin.' };
  }
  if (!(await db.jobExists(jobId))) return { ok: false, code: 'JOB_NOT_FOUND', message: 'İş bulunamadı; fotoğraf kaydedilmedi.' };
  const free = fs.availableBytes();
  if (free !== null && free < requiredBytes(asset)) {
    return { ok: false, code: 'NO_SPACE', message: 'Cihazda yeterli boş alan yok. Yer açıp tekrar deneyin.' };
  }

  const id = input.newId();
  activeImports.add(id);
  try {
    return await runImport(fs, img, db, input, id, type);
  } finally {
    activeImports.delete(id);
  }
}

async function runImport(fs: PhotoFiles, img: ImageDeriver, db: PhotoDb, input: { jobId: string; asset: PickedAsset }, id: string, type: { ext: string; mime: string }): Promise<ImportResult> {
  const { jobId, asset } = input;
  const dir = `photos/${jobId}/${id}`;
  const original = `${dir}/original.${type.ext}`;
  const preview = `${dir}/preview.jpg`;
  const thumb = `${dir}/thumb.jpg`;
  const warnings: string[] = [];
  const cleanup = () => {
    try {
      fs.removeDir(dir);
    } catch {
      // Temizlenemeyen klasör açılışta recoverPendingImports ile ele alınır (işaret duruyor).
    }
  };

  try {
    fs.ensureDir(dir);
    fs.writeMarker(`${dir}/${PENDING}`);
    await fs.copyIn(asset.uri, original);
  } catch {
    cleanup();
    const again = fs.availableBytes();
    if (again !== null && again < requiredBytes(asset)) return { ok: false, code: 'NO_SPACE', message: 'Cihazda yeterli boş alan yok. Yer açıp tekrar deneyin.' };
    return { ok: false, code: 'COPY_FAILED', message: 'Fotoğraf kopyalanamadı. Tekrar deneyin.' };
  }
  const size = fs.sizeOf(original);
  const same = size ? await fs.sameContent(asset.uri, original).catch(() => null) : null;
  if (!size || (asset.fileSize && asset.fileSize > 0 && size !== asset.fileSize) || same === false) {
    cleanup();
    return { ok: false, code: 'COPY_FAILED', message: 'Fotoğraf eksik kopyalandı; kaydedilmedi. Tekrar deneyin.' };
  }

  let previewSize: Size | null = null;
  try {
    previewSize = await img.derive(original, PREVIEW_MAX, preview);
  } catch {
    warnings.push('preview');
  }
  let thumbSize: Size | null = null;
  try {
    // Küçük resim, (varsa) küçük önizlemeden türetilir: 12 MP orijinal ikinci kez çözülmez.
    thumbSize = await img.derive(previewSize ? preview : original, THUMB_MAX, thumb);
  } catch {
    warnings.push('thumbnail');
  }
  // Dik (EXIF uygulanmış) boyut: türetilen dik görselin oranından. Önizleme yoksa küçük resim referans alınır;
  // ikisi de yoksa seçicinin bildirdiği boyut kullanılır (iOS seçicisi dik boyut bildirir; Android cihazda doğrulanmalı).
  const ref = previewSize ?? thumbSize;
  const upright = ref ? uprightOriginalSize({ width: asset.width, height: asset.height }, ref) : { width: asset.width, height: asset.height };

  try {
    await db.insert({
      id,
      jobId,
      relativePath: original,
      previewPath: previewSize ? preview : '',
      thumbnailPath: thumbSize ? thumb : '',
      width: Math.round(upright.width),
      height: Math.round(upright.height),
      orientation: asset.orientation && asset.orientation >= 1 && asset.orientation <= 8 ? asset.orientation : 1,
      mimeType: type.mime,
      fileSize: size,
      title: await db.nextTitle(jobId),
    });
  } catch {
    // Commit sonrası gelen bir hata kayıtlı fotoğrafı silmemeli: önce kaydın varlığı kontrol edilir.
    const committed = await db.photoExists(id).catch(() => true);
    if (!committed) {
      cleanup();
      return { ok: false, code: 'DB_FAILED', message: 'Fotoğraf kaydedilemedi. Tekrar deneyin.' };
    }
  }
  try {
    fs.removeFile(`${dir}/${PENDING}`);
  } catch {
    // İşaret kalırsa açılışta kayıt bulunduğu için yalnızca işaret silinir.
  }
  return { ok: true, photoId: id, warnings };
}

/**
 * Açılışta kurtarma: ".pending" işaretli klasörler.
 * - Veritabanında kaydı varsa: işlem tamamlanmış, yalnızca işaret kaldırılır.
 * - Kaydı yoksa: yarım kalmış içe aktarma; yalnızca o klasör silinir.
 * İşaretsiz klasörlere (tamamlanmış fotoğraflar) dokunulmaz.
 */
export async function recoverPendingImports(fs: PhotoFiles, db: PhotoDb): Promise<{ removed: number; finalized: number }> {
  let removed = 0;
  let finalized = 0;
  if (!fs.exists('photos')) return { removed, finalized };
  for (const job of fs.listDirs('photos')) {
    for (const photoId of fs.listDirs(`photos/${job}`)) {
      const dir = `photos/${job}/${photoId}`;
      if (activeImports.has(photoId) || !fs.exists(`${dir}/${PENDING}`)) continue;
      if (await db.photoExists(photoId)) {
        fs.removeFile(`${dir}/${PENDING}`);
        finalized++;
      } else {
        fs.removeDir(dir);
        removed++;
      }
    }
  }
  return { removed, finalized };
}

// ---------------------------------------------------------------- Seçici sonucu

export type PickOutcome = { kind: 'asset'; asset: PickedAsset } | { kind: 'cancel' } | { kind: 'denied'; canAskAgain: boolean } | { kind: 'error'; message: string };

interface PickerResultLike {
  canceled: boolean;
  assets: { uri: string; width: number; height: number; mimeType?: string | null; fileName?: string | null; fileSize?: number | null; exif?: Record<string, unknown> | null; type?: string | null }[] | null;
}

/** Kamera/galeri sonucunu modele çevirir. İptal hata değildir; boş kayıt oluşturulmaz. */
export function outcomeFromPicker(r: PickerResultLike): PickOutcome {
  if (r.canceled || !r.assets?.length) return { kind: 'cancel' };
  const a = r.assets[0];
  if (a.type && a.type !== 'image') return { kind: 'error', message: 'Yalnızca fotoğraf seçilebilir.' };
  const o = a.exif?.Orientation ?? a.exif?.orientation;
  return { kind: 'asset', asset: { uri: a.uri, width: a.width, height: a.height, mimeType: a.mimeType, fileName: a.fileName, fileSize: a.fileSize, orientation: typeof o === 'number' ? o : null } };
}

export function permissionOutcome(p: { granted: boolean; canAskAgain: boolean }): PickOutcome | null {
  return p.granted ? null : { kind: 'denied', canAskAgain: p.canAskAgain };
}
