import { LEGACY_WEB_KEY_PREFIX, migrateLegacyWebKeys, type KeyValueStorage } from './legacyBrand';

function memStorage(init: Record<string, string>): KeyValueStorage & { dump(): Record<string, string> } {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
    dump: () => Object.fromEntries([...m.entries()].sort()),
  };
}

test('web: eski önekli anahtarlar yeni öneke taşınır, eski anahtar kalmaz, ilgisiz anahtarlara dokunulmaz', () => {
  const s = memStorage({ [`${LEGACY_WEB_KEY_PREFIX}pref.theme`]: 'dark', [`${LEGACY_WEB_KEY_PREFIX}webfs:photos/j1/a.jpg`]: 'data:x', 'baska.anahtar': '1' });
  expect(migrateLegacyWebKeys(s, 'kesfiyat.')).toBe(2);
  expect(s.dump()).toEqual({ 'baska.anahtar': '1', 'kesfiyat.pref.theme': 'dark', 'kesfiyat.webfs:photos/j1/a.jpg': 'data:x' });
  // tekrar çağrı etkisiz
  expect(migrateLegacyWebKeys(s, 'kesfiyat.')).toBe(0);
});

test('web: yeni anahtar varsa eski değer yeninin üzerine yazılmaz', () => {
  const s = memStorage({ [`${LEGACY_WEB_KEY_PREFIX}pref.theme`]: 'dark', 'kesfiyat.pref.theme': 'light' });
  expect(migrateLegacyWebKeys(s, 'kesfiyat.')).toBe(0);
  expect(s.dump()).toEqual({ 'kesfiyat.pref.theme': 'light' });
});
