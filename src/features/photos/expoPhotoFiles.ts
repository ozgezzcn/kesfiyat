/**
 * Yerel bağdaştırıcılar: expo-file-system (yeni File/Directory API) ve expo-image-manipulator.
 * Tüm yollar uygulama belge klasörüne (Paths.document) göredir — önbelleğe güvenilmez.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { ImageDeriver, PhotoFiles } from './photoImport';

const abs = (rel: string) => new File(Paths.document, rel);
const absDir = (rel: string) => new Directory(Paths.document, rel);

/** Görüntüleme için tam URI (veritabanında saklanmaz). */
export function photoUri(rel: string): string {
  return abs(rel).uri;
}

export function photoFileExists(rel: string): boolean {
  if (!rel) return false;
  try {
    return abs(rel).exists;
  } catch {
    return false;
  }
}

export const expoPhotoFiles: PhotoFiles = {
  availableBytes() {
    try {
      const n = Paths.availableDiskSpace;
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  },
  ensureDir(rel) {
    absDir(rel).create({ intermediates: true, idempotent: true });
  },
  writeMarker(rel) {
    const f = abs(rel);
    if (!f.exists) f.create();
  },
  removeFile(rel) {
    const f = abs(rel);
    if (f.exists) f.delete();
  },
  async copyIn(srcUri, rel) {
    await new File(srcUri).copy(abs(rel));
  },
  sizeOf(rel) {
    const f = abs(rel);
    return f.exists ? f.size : null;
  },
  async sameContent(srcUri, rel) {
    try {
      const a = new File(srcUri).info({ md5: true }).md5;
      const b = abs(rel).info({ md5: true }).md5;
      return a && b ? a === b : null;
    } catch {
      return null;
    }
  },
  removeDir(rel) {
    if (!rel.startsWith('photos/') || rel.split('/').length !== 3) throw new Error('Yalnızca tek fotoğraf klasörü silinebilir');
    const d = absDir(rel);
    if (d.exists) d.delete();
  },
  listDirs(rel) {
    const d = absDir(rel);
    if (!d.exists) return [];
    return d.list().filter((x): x is Directory => x instanceof Directory).map((x) => x.name);
  },
  exists(rel) {
    return abs(rel).exists || absDir(rel).exists;
  },
};

export const expoImageDeriver: ImageDeriver = {
  async derive(srcRel, maxLong, destRel) {
    // Kaynak salt okunur kullanılır; çıktı ayrı dosyadır (orijinalin üzerine yazılmaz).
    const src = photoUri(srcRel);
    const probe = await ImageManipulator.manipulate(src).renderAsync();
    const long = Math.max(probe.width, probe.height);
    const ref = long > maxLong ? await ImageManipulator.manipulate(src).resize(probe.width >= probe.height ? { width: maxLong } : { height: maxLong }).renderAsync() : probe;
    let saved;
    try {
      saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: maxLong <= 400 ? 0.7 : 0.85 });
    } finally {
      // Çözülmüş bitmap'leri hemen bırak (12 MP+ fotoğraflarda bellek baskısı).
      if (ref !== probe) ref.release();
      probe.release();
    }
    const out = abs(destRel);
    if (out.exists) out.delete();
    await new File(saved.uri).move(out);
    return { width: saved.width, height: saved.height };
  },
};
