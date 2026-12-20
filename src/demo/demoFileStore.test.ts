/**
 * Web demo dosya deposu: senkron okuma + sıralı kalıcı yazma, kalıcılık kaybının açık bildirimi, yalnızca kendi
 * içeriğini silen sıfırlama.
 */
import { CachedFileStore, memoryBackend, type FileBackend } from './demoFileStore';

describe('web demo dosya deposu', () => {
  it('yazılanı hemen (senkron) okur ve arka uca sırayla aktarır; yeniden açılışta geri yükler', async () => {
    const backend = memoryBackend();
    const a = await CachedFileStore.open(backend);
    expect(a.persistent).toBe(true);
    a.setItem('kesfiyat.webfs:photos/j1/p1/original.jpg', 'data:image/jpeg;base64,AAAA');
    a.setItem('kesfiyat.webfs:photos/j1/p1/thumb.jpg', 'data:image/jpeg;base64,BBBB');
    expect(a.getItem('kesfiyat.webfs:photos/j1/p1/original.jpg')).toBe('data:image/jpeg;base64,AAAA');
    expect(a.length).toBe(2);
    a.removeItem('kesfiyat.webfs:photos/j1/p1/thumb.jpg');
    await a.flush();
    const b = await CachedFileStore.open(backend);
    expect(b.length).toBe(1);
    expect(b.key(0)).toBe('kesfiyat.webfs:photos/j1/p1/original.jpg');
  });

  it('arka uç yoksa oturumluk çalışır ve nedeni bildirir (uygulama donmaz)', async () => {
    const s = await CachedFileStore.open(null);
    expect(s.persistent).toBe(false);
    expect(s.notPersistentReason).toMatch(/IndexedDB/);
    s.setItem('k', 'v');
    expect(s.getItem('k')).toBe('v');
  });

  it('açılış hatasında oturumluk depoya geçer', async () => {
    const broken: FileBackend = { ...memoryBackend(), loadAll: () => Promise.reject(new Error('engellendi')) };
    const s = await CachedFileStore.open(broken);
    expect(s.persistent).toBe(false);
    expect(s.notPersistentReason).toMatch(/engellendi/);
  });

  it('kota dolarsa kalıcılık kaybı bir kez bildirilir; okuma bellekten sürer', async () => {
    const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    const backend: FileBackend = { ...memoryBackend(), put: () => Promise.reject(quota) };
    const s = await CachedFileStore.open(backend);
    const reasons: string[] = [];
    s.onPersistenceLost((r) => reasons.push(r));
    s.setItem('a', '1');
    s.setItem('b', '2');
    await s.flush();
    expect(s.persistent).toBe(false);
    expect(reasons).toEqual(['Tarayıcı depolama alanı doldu.']);
    expect(s.getItem('b')).toBe('2');
  });

  it('sıfırlama yalnızca bu deponun içeriğini siler', async () => {
    const backend = memoryBackend({ x: '1', y: '2' });
    const s = await CachedFileStore.open(backend);
    await s.clear();
    expect(s.length).toBe(0);
    expect(backend.data.size).toBe(0);
  });
});
