import { isAllowedEntryName, scanTar, tarHeader, TarWriter } from './tar';
import type { ReadHandle } from './types';

function memReader(buf: Uint8Array): ReadHandle {
  let pos = 0;
  return {
    size: buf.length,
    async read(max) {
      const c = buf.subarray(pos, Math.min(buf.length, pos + max));
      pos += c.length;
      return c;
    },
    seek(o) {
      pos = o;
    },
    close() {},
  };
}

test('izin verilen adlar', () => {
  expect(isAllowedEntryName('manifest.json')).toBe(true);
  expect(isAllowedEntryName('database/kesfiyat.db')).toBe(true);
  expect(isAllowedEntryName('photos/j_1-a/p_0f3c/original.heic')).toBe(true);
  expect(isAllowedEntryName('photos/j41/p1.jpg')).toBe(true);
  for (const bad of ['../x', '/abs', 'photos/j/p/original.exe', 'photos/a/b/c/d/original.jpg', 'photos/../p/original.jpg', 'photos/j/p/.pending', 'database/other.db', 'photos/j/p/original.jpg/', ''])
    expect(isAllowedEntryName(bad)).toBe(false);
});

test('yaz → tara: boyutlar, konumlar; uzun ad önek alanına bölünür (ustar)', async () => {
  const parts: Uint8Array[] = [];
  const w = new TarWriter({ write: async (b) => void parts.push(b.slice()), close() {} });
  const long = `photos/${'j'.repeat(60)}/${'p'.repeat(60)}/original.jpg`;
  for (const [name, size] of [
    ['database/kesfiyat.db', 1000],
    [long, 512],
    ['manifest.json', 3],
  ] as const) {
    await w.begin(name, size, 1_700_000_000);
    await w.data(new Uint8Array(size).fill(1));
    await w.end(size);
  }
  await w.finish();
  const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  parts.reduce((o, p) => (buf.set(p, o), o + p.length), 0);
  expect(buf.length % 512).toBe(0);
  const es = await scanTar(memReader(buf), { maxEntries: 10 });
  expect(es.map((e) => [e.name, e.size, e.offset])).toEqual([
    ['database/kesfiyat.db', 1000, 512],
    [long, 512, 512 + 1024 + 512],
    ['manifest.json', 3, 512 + 1024 + 512 + 512 + 512],
  ]);
});

test('bozuk başlık sağlaması ve giriş sayısı sınırı', async () => {
  const h = tarHeader('manifest.json', 0, 0);
  const ok = new Uint8Array(512 * 3);
  ok.set(h);
  expect(await scanTar(memReader(ok), { maxEntries: 1 })).toHaveLength(1);
  const bad = ok.slice();
  bad[10] = 0x41;
  await expect(scanTar(memReader(bad), { maxEntries: 1 })).rejects.toMatchObject({ code: 'ARCHIVE' });
  const two = new Uint8Array(512 * 4);
  two.set(h);
  two.set(tarHeader('database/kesfiyat.db', 0, 0), 512);
  await expect(scanTar(memReader(two), { maxEntries: 1 })).rejects.toMatchObject({ code: 'ARCHIVE' });
});

test('üretim yazıcısı izin verilmeyen adı yazmaz', async () => {
  const w = new TarWriter({ write: async () => undefined, close() {} });
  await expect(w.begin('../evil', 1, 0)).rejects.toMatchObject({ code: 'ARCHIVE' });
});
