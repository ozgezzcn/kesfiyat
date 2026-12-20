/**
 * Web demo dosya deposu: fotoğraf dosyaları (data URL) tarayıcının IndexedDB'sinde kalıcıdır; uygulama aynı
 * KeyValueStorage arayüzüyle SENKRON okur (bellek önbelleği açılışta bir kez doldurulur, yazmalar sırayla
 * IndexedDB'ye aktarılır).
 *
 * Neden localStorage değil: telefon fotoğrafları data URL olarak tek başına localStorage kotasını (~5 MB) aşar.
 * Neden önbellek: fotoğraf bağdaştırıcısı (expoPhotoFiles.web.ts) ve PhotoThumb senkron okur; arayüz ve native
 * davranış değişmesin diye okuma senkron kalır.
 *
 * IndexedDB yoksa veya yazma başarısız olursa depo OTURUMLUK çalışır (persistent = false): uygulama donmaz,
 * kullanıcıya değişikliklerin kalıcı olmadığı açıkça bildirilir. Hiçbir veri ağ üzerinden gönderilmez.
 */
import type { KeyValueStorage } from '../compat/legacyBrand';

export interface FileBackend {
  loadAll(): Promise<Map<string, string>>;
  put(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

export class CachedFileStore implements KeyValueStorage {
  private readonly map: Map<string, string>;
  private chain: Promise<void> = Promise.resolve();
  private keysCache: string[] | null = null;
  private failure: string | null = null;
  private readonly listeners = new Set<(reason: string) => void>();

  private constructor(
    private readonly backend: FileBackend | null,
    initial: Map<string, string>,
    reason: string | null,
  ) {
    this.map = initial;
    this.failure = reason;
  }

  /** Kalıcı depoyu açar; açılamazsa oturumluk (bellek) depo döner ve nedeni `notPersistentReason` ile bildirilir. */
  static async open(backend: FileBackend | null): Promise<CachedFileStore> {
    if (!backend) return new CachedFileStore(null, new Map(), 'Tarayıcı depolaması (IndexedDB) kullanılamıyor.');
    try {
      return new CachedFileStore(backend, await backend.loadAll(), null);
    } catch (e) {
      return new CachedFileStore(null, new Map(), `Tarayıcı depolaması açılamadı: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Değişiklikler kalıcı mı (sayfa yenilense de korunur mu) */
  get persistent(): boolean {
    return this.backend !== null && this.failure === null;
  }

  get notPersistentReason(): string | null {
    return this.failure;
  }

  onPersistenceLost(fn: (reason: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get length(): number {
    return this.map.size;
  }

  key(i: number): string | null {
    this.keysCache ??= [...this.map.keys()];
    return this.keysCache[i] ?? null;
  }

  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }

  setItem(k: string, v: string): void {
    if (!this.map.has(k)) this.keysCache = null;
    this.map.set(k, v);
    this.enqueue((b) => b.put(k, v));
  }

  removeItem(k: string): void {
    if (!this.map.delete(k)) return;
    this.keysCache = null;
    this.enqueue((b) => b.remove(k));
  }

  /** Yalnızca bu deponun içeriğini siler (demo sıfırlama). */
  async clear(): Promise<void> {
    this.map.clear();
    this.keysCache = null;
    this.enqueue((b) => b.clear());
    await this.flush();
  }

  /** Bekleyen tüm yazmalar bitene kadar bekler (sıfırlama ve sayfa yenileme öncesi). */
  flush(): Promise<void> {
    return this.chain;
  }

  private enqueue(op: (b: FileBackend) => Promise<void>) {
    const backend = this.backend;
    if (!backend || this.failure) return;
    this.chain = this.chain.then(() =>
      op(backend).catch((e: unknown) => {
        if (this.failure) return;
        const name = e instanceof Error ? e.name : '';
        this.failure = name === 'QuotaExceededError' ? 'Tarayıcı depolama alanı doldu.' : `Tarayıcı depolamasına yazılamadı: ${e instanceof Error ? e.message : String(e)}`;
        for (const l of this.listeners) l(this.failure);
      }),
    );
  }
}

/** Test ve oturumluk kullanım için bellek arka ucu. */
export function memoryBackend(seed: Record<string, string> = {}): FileBackend & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    data,
    loadAll: async () => new Map(data),
    put: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
    clear: async () => data.clear(),
  };
}
