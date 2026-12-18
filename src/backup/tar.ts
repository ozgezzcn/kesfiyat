/**
 * Yedek kapsayıcısı: POSIX ustar (sıkıştırmasız TAR). Neden: standart, tek dosya, parça parça yazılıp okunabilir
 * (tüm arşiv belleğe alınmaz), fotoğraflar zaten sıkıştırılmış (JPEG/HEIC). Ek paket gerektirmez.
 *
 * Okuyucu GÜVENİLMEYEN girdi varsayar: başlık sağlaması, yalnızca düz dosya türü, güvenli ad, yinelenen ad,
 * dosya sınırları ve giriş sayısı kontrol edilir. Bağlantı (symlink/hardlink), klasör ve özel türler reddedilir.
 */
import { LEGACY_DB_ENTRY } from '../compat/legacyBrand';
import { BackupError } from './errors';
import { DB_ENTRY } from './entries';
import type { ReadHandle, WriteHandle } from './types';

const BLOCK = 512;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export interface TarEntry {
  name: string;
  size: number;
  /** Veri başlangıcı (arşiv içi bayt) */
  offset: number;
}

/** Dosya adı: güvenli karakterler + görsel uzantısı ('.' yalnızca uzantı ayracı; gizli dosya / .. olamaz) */
const ALLOWED_FILE = /^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|heic|heif|webp)$/;
const SEGMENT = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Arşivde izin verilen tek ad biçimleri. Mutlak yol, '..', ters eğik çizgi, boş/tekrarlı ayraç, gizli dosya,
 * .pending ve beklenmeyen klasörler reddedilir.
 */
export function isAllowedEntryName(name: string): boolean {
  if (name === 'manifest.json' || name === DB_ENTRY || name === LEGACY_DB_ENTRY) return true;
  const p = name.split('/');
  // photos/<iş>/<foto>/original.jpg (güncel) ve photos/<iş>/<dosya>.jpg (eski kayıtlar); en fazla 3 klasör
  return p.length >= 3 && p.length <= 5 && p[0] === 'photos' && p.slice(1, -1).every((s) => SEGMENT.test(s)) && ALLOWED_FILE.test(p[p.length - 1]);
}

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, '0') + '\0';
}

function writeStr(buf: Uint8Array, s: string, at: number, width: number) {
  const b = enc.encode(s);
  if (b.length > width) throw new BackupError('ARCHIVE', `Arşiv alanı çok uzun: ${s}`);
  buf.set(b, at);
}

export function tarHeader(name: string, size: number, mtimeSec: number): Uint8Array {
  const h = new Uint8Array(BLOCK);
  let base = name;
  let prefix = '';
  if (enc.encode(name).length > 100) {
    // ustar: ad ≤100 bayt, önek ≤155 bayt; soldan ilk uygun '/' noktasından bölünür
    let cut = -1;
    for (let k = name.indexOf('/'); k >= 0; k = name.indexOf('/', k + 1)) {
      if (enc.encode(name.slice(k + 1)).length <= 100 && enc.encode(name.slice(0, k)).length <= 155) {
        cut = k;
        break;
      }
    }
    if (cut < 0) throw new BackupError('ARCHIVE', `Dosya yolu çok uzun: ${name}`);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
  }
  writeStr(h, base, 0, 100);
  writeStr(h, '0000644\0', 100, 8);
  writeStr(h, '0000000\0', 108, 8);
  writeStr(h, '0000000\0', 116, 8);
  if (size > 0o77777777777) throw new BackupError('ARCHIVE', 'Dosya arşiv sınırını aşıyor (8 GB)');
  writeStr(h, octal(size, 12), 124, 12);
  writeStr(h, octal(Math.max(0, Math.floor(mtimeSec)), 12), 136, 12);
  h.fill(0x20, 148, 156); // sağlama hesabı için boşluk
  h[156] = 0x30; // '0' düz dosya
  writeStr(h, 'ustar\0', 257, 6);
  writeStr(h, '00', 263, 2);
  writeStr(h, prefix, 345, 155);
  let sum = 0;
  for (const b of h) sum += b;
  writeStr(h, octal(sum, 7) + ' ', 148, 8);
  return h;
}

/** Parça parça arşiv yazıcısı. Her girişin yazılan baytları üzerinden SHA-256 çağırana bırakılır. */
export class TarWriter {
  private written = 0;
  constructor(private readonly out: WriteHandle) {}

  get bytesWritten() {
    return this.written;
  }

  async begin(name: string, size: number, mtimeSec: number) {
    if (!isAllowedEntryName(name)) throw new BackupError('ARCHIVE', `Arşive izin verilmeyen ad: ${name}`);
    await this.raw(tarHeader(name, size, mtimeSec));
  }

  async data(chunk: Uint8Array) {
    await this.raw(chunk);
  }

  /** Girişin veri bloğunu 512'ye tamamlar */
  async end(size: number) {
    const rem = size % BLOCK;
    if (rem) await this.raw(new Uint8Array(BLOCK - rem));
  }

  async finish() {
    await this.raw(new Uint8Array(BLOCK * 2));
  }

  private async raw(b: Uint8Array) {
    await this.out.write(b);
    this.written += b.length;
  }
}

function readStr(h: Uint8Array, at: number, width: number): string {
  let end = at;
  while (end < at + width && h[end] !== 0) end++;
  try {
    return dec.decode(h.subarray(at, end));
  } catch {
    throw new BackupError('ARCHIVE', 'Bu dosya bir Keşfiyat yedeği değil veya bozuk (dosya başlığı okunamadı).');
  }
}

function readOctal(h: Uint8Array, at: number, width: number): number {
  const s = readStr(h, at, width).trim();
  if (!/^[0-7]+$/.test(s)) throw new BackupError('ARCHIVE', 'Bu dosya bir Keşfiyat yedeği değil veya bozuk (dosya başlığı okunamadı).');
  return parseInt(s, 8);
}

async function readExact(r: ReadHandle, n: number): Promise<Uint8Array> {
  const out = new Uint8Array(n);
  let got = 0;
  while (got < n) {
    const c = await r.read(n - got);
    if (!c.length) throw new BackupError('ARCHIVE', 'Arşiv beklenmedik şekilde bitti (eksik dosya)');
    out.set(c, got);
    got += c.length;
  }
  return out;
}

export interface ScanLimits {
  maxEntries: number;
}

/**
 * Arşivin içindekiler listesini çıkarır (veriler okunmaz, atlanır). Arşiv dosyasının boyutunu aşan giriş,
 * bozuk başlık sağlaması, düz dosya dışı tür, güvensiz/yinelenen ad → BackupError('ARCHIVE').
 */
export async function scanTar(r: ReadHandle, limits: ScanLimits): Promise<TarEntry[]> {
  const entries: TarEntry[] = [];
  const names = new Set<string>();
  let pos = 0;
  if (r.size < BLOCK * 2) throw new BackupError('ARCHIVE', 'Dosya bir Keşfiyat yedeği değil (çok küçük)');
  while (true) {
    if (pos + BLOCK > r.size) throw new BackupError('ARCHIVE', 'Arşiv beklenmedik şekilde bitti');
    r.seek(pos);
    const h = await readExact(r, BLOCK);
    if (h.every((b) => b === 0)) break;
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
    if (readOctal(h, 148, 8) !== sum) throw new BackupError('ARCHIVE', 'Dosya bir Keşfiyat yedeği değil veya bozuk (başlık sağlaması)');
    if (readStr(h, 257, 6) !== 'ustar') throw new BackupError('ARCHIVE', 'Desteklenmeyen arşiv biçimi');
    const type = String.fromCharCode(h[156]);
    const prefix = readStr(h, 345, 155);
    const name = prefix ? `${prefix}/${readStr(h, 0, 100)}` : readStr(h, 0, 100);
    if (type !== '0' && type !== '\0') throw new BackupError('ARCHIVE', `Arşivde izin verilmeyen giriş türü (bağlantı veya klasör): ${name}`);
    if (!isAllowedEntryName(name)) throw new BackupError('ARCHIVE', `Arşivde güvenli olmayan veya beklenmeyen dosya yolu: ${name}`);
    if (names.has(name)) throw new BackupError('ARCHIVE', `Arşivde yinelenen dosya: ${name}`);
    const size = readOctal(h, 124, 12);
    const offset = pos + BLOCK;
    if (offset + size > r.size) throw new BackupError('ARCHIVE', `Arşivdeki dosya eksik: ${name}`);
    names.add(name);
    entries.push({ name, size, offset });
    if (entries.length > limits.maxEntries) throw new BackupError('ARCHIVE', 'Arşivde beklenenden fazla dosya var');
    pos = offset + Math.ceil(size / BLOCK) * BLOCK;
  }
  return entries;
}

/** Girişin verisini parça parça okur (en fazla chunk bayt bellekte). */
export async function streamEntry(r: ReadHandle, e: TarEntry, chunk: number, onChunk: (b: Uint8Array) => Promise<void>): Promise<void> {
  r.seek(e.offset);
  let left = e.size;
  while (left > 0) {
    const c = await r.read(Math.min(chunk, left));
    if (!c.length) throw new BackupError('ARCHIVE', `Arşivdeki dosya eksik: ${e.name}`);
    left -= c.length;
    await onChunk(c);
  }
}

export async function readEntryBytes(r: ReadHandle, e: TarEntry, max: number): Promise<Uint8Array> {
  if (e.size > max) throw new BackupError('MANIFEST', `${e.name} beklenenden büyük`);
  r.seek(e.offset);
  return readExact(r, e.size);
}
