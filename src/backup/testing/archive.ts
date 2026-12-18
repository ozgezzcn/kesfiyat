/**
 * YALNIZCA TEST: küçük arşivleri okuyup değiştirerek yeniden yazma (bozuk/kötü niyetli yedek senaryoları).
 * Ham başlık yazıcısı, üretim yazıcısının ad denetimini bilerek atlar.
 */
import * as nfs from 'node:fs';
import { join } from 'node:path';

import { MANIFEST_ENTRY, type BackupManifest } from '../manifest';
import { sha256Hex } from '../sha256';
import { tarHeader } from '../tar';

export interface RawEntry {
  name: string;
  data: Uint8Array;
  /** '0' düz dosya, '2' symlink, '5' klasör … */
  type?: string;
}

function rawHeader(name: string, size: number, type: string): Uint8Array {
  // tarHeader yalnızca alanları biçimler; türü ve sağlamayı burada değiştiriyoruz
  const h = tarHeader('manifest.json', size, 0);
  h.fill(0, 0, 100);
  h.set(new TextEncoder().encode(name).subarray(0, 100), 0);
  h[156] = type.charCodeAt(0);
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.set(new TextEncoder().encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return h;
}

export function writeRawTar(absPath: string, entries: RawEntry[]): void {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    parts.push(rawHeader(e.name, e.data.length, e.type ?? '0'));
    parts.push(e.data);
    const pad = (512 - (e.data.length % 512)) % 512;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(1024));
  nfs.writeFileSync(absPath, Buffer.concat(parts));
}

export function readRawTar(absPath: string): RawEntry[] {
  const buf = new Uint8Array(nfs.readFileSync(absPath));
  const out: RawEntry[] = [];
  let pos = 0;
  const dec = new TextDecoder();
  while (pos + 512 <= buf.length) {
    const h = buf.subarray(pos, pos + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, w: number) => dec.decode(h.subarray(a, a + w)).replace(/\0.*$/s, '');
    const prefix = str(345, 155);
    const name = prefix ? `${prefix}/${str(0, 100)}` : str(0, 100);
    const size = parseInt(str(124, 12).trim(), 8);
    out.push({ name, data: buf.slice(pos + 512, pos + 512 + size), type: String.fromCharCode(h[156]) });
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

export function manifestOf(entries: RawEntry[]): BackupManifest {
  const m = entries.find((e) => e.name === MANIFEST_ENTRY);
  if (!m) throw new Error('manifest yok');
  return JSON.parse(new TextDecoder().decode(m.data)) as BackupManifest;
}

/** Girişleri değiştirir; istenirse manifestteki özet/boyutları değiştirilmiş veriye göre yeniden hesaplar. */
export function rewriteBackup(root: string, rel: string, outRel: string, edit: (entries: RawEntry[], m: BackupManifest) => { entries: RawEntry[]; manifest: unknown; rehash?: boolean }): string {
  const entries = readRawTar(join(root, rel));
  const r = edit(
    entries.filter((e) => e.name !== MANIFEST_ENTRY),
    manifestOf(entries),
  );
  let manifest = r.manifest;
  if (r.rehash) {
    const m = r.manifest as BackupManifest;
    const byName = new Map(r.entries.map((e) => [e.name, e.data]));
    const fix = <T extends { path: string; size: number; sha256: string }>(f: T): T => {
      const d = byName.get(f.path);
      return d ? { ...f, size: d.length, sha256: sha256Hex(d) } : f;
    };
    const database = fix(m.database);
    const files = m.files.map(fix);
    manifest = { ...m, database, files, contentBytes: database.size + files.reduce((a, f) => a + f.size, 0) };
  }
  writeRawTar(join(root, outRel), [...r.entries, { name: MANIFEST_ENTRY, data: new TextEncoder().encode(JSON.stringify(manifest)) }]);
  return outRel;
}
