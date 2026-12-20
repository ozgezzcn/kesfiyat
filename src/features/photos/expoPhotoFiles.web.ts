/**
 * YALNIZCA WEB (görsel inceleme/otomatik UI testi) bağdaştırıcısı — Metro bu dosyayı yalnızca web paketine alır;
 * iOS/Android paketine girmez (orada expoPhotoFiles.ts kullanılır).
 * Web'de uygulama belge klasörü yoktur: dosyalar tarayıcı localStorage'ında data URL olarak tutulur (yeniden
 * yüklemede kalıcı). Küçük resim/önizleme tarayıcı canvas'ı ile türetilir (tarayıcı EXIF yönünü uygular).
 * Bu bir SİMÜLASYONDUR: native dosya sistemi, MD5 doğrulaması ve ImageManipulator davranışını test etmez.
 */
import type { KeyValueStorage } from '../../compat/legacyBrand';
import { webFileStorage } from '../../store/webFileStorage';
import { WEB_KEY_PREFIX } from '../../store/webStorage';
import type { ImageDeriver, PhotoFiles } from './photoImport';

const KEY = `${WEB_KEY_PREFIX}webfs:`;
const DIR = `${WEB_KEY_PREFIX}webdir:`;

const store = (): KeyValueStorage => {
  const s = webFileStorage();
  if (!s) throw new Error('Tarayıcı depolaması kullanılamıyor.');
  return s;
};

const read = (rel: string) => store().getItem(KEY + rel);
const keys = () => Array.from({ length: store().length }, (_, i) => store().key(i)).filter((k): k is string => !!k);

export function photoUri(rel: string): string {
  return (rel && read(rel)) || '';
}

export function photoFileExists(rel: string): boolean {
  return !!rel && read(rel) !== null;
}

async function toDataUrl(uri: string): Promise<string> {
  if (uri.startsWith('data:')) return uri;
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('okunamadı'));
    r.readAsDataURL(blob);
  });
}

export const expoPhotoFiles: PhotoFiles = {
  availableBytes: () => null,
  ensureDir(rel) {
    store().setItem(DIR + rel, '1');
  },
  writeMarker(rel) {
    if (read(rel) === null) store().setItem(KEY + rel, '');
  },
  removeFile(rel) {
    store().removeItem(KEY + rel);
  },
  async copyIn(srcUri, rel) {
    if (read(rel) !== null) throw new Error('Hedef var');
    store().setItem(KEY + rel, await toDataUrl(srcUri));
  },
  sizeOf(rel) {
    const v = read(rel);
    if (v === null) return null;
    // data URL'in base64 yükünün gerçek bayt sayısı (önek ve dolgu hariç)
    const b64 = v.slice(v.indexOf(',') + 1);
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return (b64.length * 3) / 4 - pad;
  },
  async sameContent(srcUri, rel) {
    const v = read(rel);
    return v === null ? false : (await toDataUrl(srcUri)) === v;
  },
  removeDir(rel) {
    if (!rel.startsWith('photos/') || rel.split('/').length !== 3) throw new Error('Yalnızca tek fotoğraf klasörü silinebilir');
    for (const k of keys()) if (k.startsWith(KEY + rel + '/') || k === DIR + rel) store().removeItem(k);
  },
  listDirs(rel) {
    const prefix = DIR + rel + '/';
    const names = new Set<string>();
    for (const k of keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split('/')[0]);
    return [...names];
  },
  exists(rel) {
    return read(rel) !== null || store().getItem(DIR + rel) !== null;
  },
};

type Img = { naturalWidth: number; naturalHeight: number; onload: (() => void) | null; onerror: (() => void) | null; src: string };
type Canvas = { width: number; height: number; getContext(k: '2d'): { drawImage(i: Img, x: number, y: number, w: number, h: number): void } | null; toDataURL(t: string, q: number): string };
type Doc = { createElement(t: 'img'): Img; createElement(t: 'canvas'): Canvas };

export const expoImageDeriver: ImageDeriver = {
  async derive(srcRel, maxLong, destRel) {
    const src = read(srcRel);
    if (!src) throw new Error('Kaynak yok');
    const doc = (globalThis as unknown as { document: Doc }).document;
    const img = doc.createElement('img');
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Görsel çözülemedi'));
      img.src = src;
    });
    const k = Math.min(1, maxLong / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * k));
    const height = Math.max(1, Math.round(img.naturalHeight * k));
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(img, 0, 0, width, height);
    store().setItem(KEY + destRel, canvas.toDataURL('image/jpeg', maxLong <= 400 ? 0.7 : 0.85));
    return { width, height };
  },
};
