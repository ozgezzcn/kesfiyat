/**
 * Web demo açılışı: sıfırlama yalnızca Keşfiyat demo verisini siler, yarım kalan örnek veri yüklemesi temizlenir,
 * ikinci sekme sonsuz beklemek yerine açık mesaj alır. Tarayıcı API'leri (localStorage, Web Locks, adres) sahtedir;
 * expo-sqlite ve dosya bağdaştırıcısı taklit edilir.
 */
const mockDeleteDatabaseAsync = jest.fn(async (_name: string) => undefined);
jest.mock('expo-sqlite', () => ({ deleteDatabaseAsync: (n: string) => mockDeleteDatabaseAsync(n) }));
jest.mock('../database/expoDriver', () => ({ DATABASE_NAME: 'kesfiyat.db' }));
jest.mock('../features/photos/expoPhotoFiles', () => ({ expoPhotoFiles: {}, expoImageDeriver: {} }));
jest.mock('./samplePhoto.web', () => ({ kitchenPhotoUri: () => 'kitchen.jpg' }));

type Store = Map<string, string>;
function fakeLocalStorage(init: Record<string, string>): Store {
  const m: Store = new Map(Object.entries(init));
  const ls = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
  return m;
}

let held = false;
const locks = {
  request: (_n: string, opts: { signal?: AbortSignal }, cb: () => Promise<void>) => {
    if (!held) {
      held = true;
      void cb();
      return new Promise<void>(() => undefined);
    }
    return new Promise<void>((_r, reject) => opts.signal?.addEventListener('abort', () => reject(new Error('AbortError'))));
  },
};

function setUrl(href: string) {
  const replaceState = jest.fn((_s: unknown, _t: string, url: string) => {
    (globalThis as unknown as { location: { href: string } }).location.href = new URL(url, href).href;
  });
  Object.defineProperty(globalThis, 'location', { value: { href }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'history', { value: { state: null, replaceState }, configurable: true });
  return replaceState;
}

function load(): typeof import('./demoStartup.web') {
  let mod!: typeof import('./demoStartup.web');
  jest.isolateModules(() => {
    // Her test modülün kendi durumuyla (kilit, depo) baştan yüklenir (jest.isolateModules senkron yükleme ister).
    mod = jest.requireActual<typeof import('./demoStartup.web')>('./demoStartup.web');
  });
  return mod;
}

beforeEach(() => {
  held = false;
  mockDeleteDatabaseAsync.mockClear();
  Object.defineProperty(globalThis, 'navigator', { value: { locks, storage: { getDirectory: async () => ({}) } }, configurable: true });
  Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
});

describe('web demo açılışı', () => {
  it('sıfırlama: yalnızca demo veritabanı ve "kesfiyat." anahtarları silinir; tema ve başka sitelerin anahtarları kalır', async () => {
    const ls = fakeLocalStorage({
      'kesfiyat.pref.theme': 'dark',
      'kesfiyat.demo.seed': '2027-03-10T07:30:00.000Z',
      'kesfiyat.demo.notice': '1',
      'kesfiyat.webfs:photos/j1/p1/original.jpg': 'data:',
      'baska-site.oturum': 'x',
    });
    const replace = setUrl('https://demo.example/?demo-reset=1');
    await load().demoBeforeOpen();
    expect(mockDeleteDatabaseAsync).toHaveBeenCalledWith('kesfiyat.db');
    expect([...ls.keys()].sort()).toEqual(['baska-site.oturum', 'kesfiyat.pref.theme']);
    // Sıfırlama isteği adresten kaldırılır (yenilemede tekrar silinmez)
    expect(replace).toHaveBeenCalledWith(null, '', '/');
  });

  it('normal açılışta hiçbir şey silinmez (ziyaretçinin değişiklikleri korunur)', async () => {
    const ls = fakeLocalStorage({ 'kesfiyat.demo.seed': '2027-03-10T07:30:00.000Z', 'kesfiyat.demo.notice': '1' });
    setUrl('https://demo.example/job/j43');
    await load().demoBeforeOpen();
    expect(mockDeleteDatabaseAsync).not.toHaveBeenCalled();
    expect(ls.size).toBe(2);
  });

  it('yarım kalmış örnek veri yüklemesi ("pending") temizlenir: mükerrer veya eksik veri kalmaz', async () => {
    fakeLocalStorage({ 'kesfiyat.demo.seed': 'pending' });
    setUrl('https://demo.example/');
    await load().demoBeforeOpen();
    expect(mockDeleteDatabaseAsync).toHaveBeenCalledTimes(1);
  });

  it('IndexedDB yoksa açılış sürer; depolama kalıcı değil olarak bildirilir', async () => {
    fakeLocalStorage({});
    setUrl('https://demo.example/');
    const m = load();
    await m.demoBeforeOpen();
    expect(m.demoStorageStatus().persistent).toBe(false);
  });

  it('demo başka sekmede açıksa sonsuz beklemez, açık mesajla durur', async () => {
    jest.useFakeTimers();
    try {
      fakeLocalStorage({});
      setUrl('https://demo.example/');
      held = true; // diğer sekme kilidi tutuyor
      const p = load().demoBeforeOpen();
      const assertion = expect(p).rejects.toThrow(/başka bir sekmede açık/);
      await jest.advanceTimersByTimeAsync(7000);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });

  it('OPFS yoksa (ör. kısıtlı/özel pencere) sonsuz yükleme yerine nedeni açıkça söylenir', async () => {
    fakeLocalStorage({});
    setUrl('https://demo.example/');
    Object.defineProperty(globalThis, 'navigator', { value: { locks, storage: { getDirectory: () => Promise.reject(new Error('UnknownError')) } }, configurable: true });
    const m = load();
    await expect(m.demoBeforeOpen()).rejects.toThrow(/Origin Private File System/);
    expect(m.describeDemoStartupError(m.OPFS_UNAVAILABLE)).toBe(m.OPFS_UNAVAILABLE);
  });

  describe('withMemoryJournal (örnek veri ilk yüklemesi)', () => {
    function fakeCtx(mode: string | null, failOn?: string) {
      const calls: string[] = [];
      const db = {
        get: async (sql: string) => {
          calls.push(sql);
          return mode === null ? null : { journal_mode: mode };
        },
        exec: async (sql: string) => {
          calls.push(sql);
          if (failOn && sql.includes(failOn)) throw new Error(`exec failed: ${sql}`);
        },
      };
      return { calls, ctx: { db, clock: { now: () => new Date() } } as unknown as Parameters<ReturnType<typeof load>['withMemoryJournal']>[0] };
    }

    it('yükleme bellek içi günlükle yapılır, sonra önceki moda dönülür', async () => {
      const { calls, ctx } = fakeCtx('wal');
      const order: string[] = [];
      await load().withMemoryJournal(ctx, async () => {
        order.push(calls[calls.length - 1]);
      });
      expect(calls).toEqual(['PRAGMA journal_mode', 'PRAGMA journal_mode = MEMORY', 'PRAGMA journal_mode = WAL']);
      expect(order).toEqual(['PRAGMA journal_mode = MEMORY']);
    });

    it('yükleme hata verirse günlük modu yine geri alınır ve ASIL hata iletilir', async () => {
      const { calls, ctx } = fakeCtx('delete', 'journal_mode = DELETE');
      await expect(
        load().withMemoryJournal(ctx, async () => {
          throw new Error('seed failed');
        }),
      ).rejects.toThrow('seed failed');
      expect(calls[calls.length - 1]).toBe('PRAGMA journal_mode = DELETE');
    });

    it('bilinmeyen veya okunamayan mod: WAL\'e dönülür (uygulamanın açılış modu)', async () => {
      const { calls, ctx } = fakeCtx(null);
      await load().withMemoryJournal(ctx, async () => undefined);
      expect(calls[calls.length - 1]).toBe('PRAGMA journal_mode = WAL');
    });

    it('geri dönüş başarısızsa hata gizlenmez', async () => {
      const { ctx } = fakeCtx('wal', 'journal_mode = WAL');
      await expect(load().withMemoryJournal(ctx, async () => undefined)).rejects.toThrow(/journal_mode = WAL/);
    });
  });

  it('açılış hataları ziyaretçinin anlayacağı dile çevrilir', () => {
    const m = load();
    expect(m.describeDemoStartupError('NoModificationAllowedError: Access Handles cannot be created')).toMatch(/normal bir pencerede/);
    expect(m.describeDemoStartupError('başka bir sekmede açık')).toBe('başka bir sekmede açık');
  });
});
