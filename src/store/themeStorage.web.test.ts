/**
 * Web tema deposu (kök neden düzeltmesi): SQLite kv-store KULLANMAZ.
 * Açılışta kv-store'un kendi transaction'ı uygulama veritabanı geçişiyle web SQLite çalışanında çakışıp
 * "cannot start a transaction within a transaction" hatasıyla uygulamayı açılmaz bırakıyordu.
 */
import { LEGACY_WEB_KEY_PREFIX } from '../compat/legacyBrand';
import { loadThemePreference, readThemePreference, writeThemePreference } from './themeStorage.web';

jest.mock('expo-sqlite/kv-store', () => {
  throw new Error('web tema deposu SQLite kv-store kullanmamalı');
});

const mem = new Map<string, string>();
beforeAll(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, v),
        removeItem: (k: string) => void mem.delete(k),
        key: (i: number) => [...mem.keys()][i] ?? null,
        get length() {
          return mem.size;
        },
      },
    },
  });
});

test('eski önekli tema tercihi ilk okumada yeni anahtara taşınır', () => {
  mem.set(`${LEGACY_WEB_KEY_PREFIX}pref.theme`, 'light');
  expect(readThemePreference()).toBe('light');
  expect([...mem.keys()]).toEqual(['kesfiyat.pref.theme']);
  mem.clear();
});

test('kayıt yokken Sistem; yazılan tercih senkron okunur (ilk render öncesi, parlama yok)', async () => {
  expect(readThemePreference()).toBe('system');
  writeThemePreference('dark');
  expect(readThemePreference()).toBe('dark');
  await expect(loadThemePreference()).resolves.toBeNull(); // ek asenkron okuma yok
});

test('bozuk değer güvenli varsayılana döner', () => {
  mem.set('kesfiyat.pref.theme', 'mor');
  expect(readThemePreference()).toBe('system');
});
