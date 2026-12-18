/**
 * İnce veritabanı katmanı. Tek bağlantı, tüm işlemler sıraya alınır (aynı bağlantıda iç içe geçen
 * transaction olmaz). Sürücü soyutlaması yalnızca iki gerçek motor için vardır:
 * - uygulamada expo-sqlite (src/database/expoDriver.ts)
 * - testlerde Node'un yerleşik SQLite motoru (src/database/testing/nodeDriver.ts)
 */

export type SqlParam = string | number | null;

export interface RunResult {
  changes: number;
}

export interface Executor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlParam[]): Promise<RunResult>;
  all<T>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  get<T>(sql: string, params?: readonly SqlParam[]): Promise<T | null>;
}

export interface SqlDriver extends Executor {
  /** Bağlantıyı kapatır (yedekten geri yüklemede dosya değiştirilmeden önce). */
  close?(): Promise<void>;
}

/** Kapatılmış bağlantıya gelen çağrı: geri yükleme sonrası eski veritabanından okuma yapılmasını engeller. */
export class DatabaseClosedError extends Error {
  constructor() {
    super('Veritabanı bağlantısı kapatıldı (veriler yenileniyor).');
    this.name = 'DatabaseClosedError';
  }
}

/**
 * Yazma kapısı kapalıyken (geri yükleme sürerken) gelen yazma. Kayıt yapılmadı; kullanıcıya başarı gösterilmemeli.
 */
export class WritesBlockedError extends Error {
  readonly code = 'RESTORE_IN_PROGRESS';
  constructor() {
    super('Yedekten geri yükleme sürüyor; bu değişiklik kaydedilmedi. Geri yükleme bitince tekrar deneyin.');
    this.name = 'WritesBlockedError';
  }
}

/** SQLite'ın salt okuma reddi (SQLITE_READONLY); kapı kapalıyken WritesBlockedError'a çevrilir. */
function isReadonlyError(e: unknown): boolean {
  // instanceof Error yerine mesaj alanı: sürücü hataları farklı bir JS ortamından (realm) gelebilir
  const message = typeof e === 'object' && e !== null && 'message' in e ? e.message : e;
  return typeof message === 'string' && /readonly database|SQLITE_READONLY/i.test(message);
}

/** Kapı kapalıyken korumayı SQL ile kapatma girişimi (PRAGMA query_only = OFF) — biçimden bağımsız, metin içinde aranır. */
const QUERY_ONLY = /query_only/i;

export class Database implements Executor {
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private writesBlocked = false;

  constructor(private readonly driver: SqlDriver) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const guarded = () => (this.closed ? Promise.reject(new DatabaseClosedError()) : task());
    const next = this.queue.then(guarded, guarded);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * Kapı kapalıyken: korumayı kapatmaya çalışan SQL çalıştırılmaz; SQLite'ın salt okuma reddi açık bir
   * RESTORE_IN_PROGRESS hatasına çevrilir. Kapı açıkken ek maliyet yok.
   */
  private async guard<T>(sql: string, op: () => Promise<T>): Promise<T> {
    if (!this.writesBlocked) return op();
    if (QUERY_ONLY.test(sql)) throw new WritesBlockedError();
    try {
      return await op();
    } catch (e) {
      throw isReadonlyError(e) ? new WritesBlockedError() : e;
    }
  }

  exec(sql: string): Promise<void> {
    return this.enqueue(() => this.guard(sql, () => this.driver.exec(sql)));
  }
  run(sql: string, params: readonly SqlParam[] = []): Promise<RunResult> {
    return this.enqueue(() => this.guard(sql, () => this.driver.run(sql, params)));
  }
  all<T>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
    return this.enqueue(() => this.guard(sql, () => this.driver.all<T>(sql, params)));
  }
  get<T>(sql: string, params: readonly SqlParam[] = []): Promise<T | null> {
    return this.enqueue(() => this.guard(sql, () => this.driver.get<T>(sql, params)));
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get areWritesBlocked(): boolean {
    return this.writesBlocked;
  }

  /**
   * Geri yükleme için yazma sınırı: sırada bekleyen (önceden kabul edilmiş) her işlem tamamlandıktan sonra
   * bağlantı SQLite düzeyinde salt okunur yapılır (PRAGMA query_only). SQL'in biçiminden bağımsız olarak
   * (açıklama, CTE, RETURNING, çoklu ifade, PRAGMA, ATTACH, geçici tablo) her yazma motor tarafından reddedilir ve
   * WritesBlockedError olarak döner; transaction geri alınır. Okumalar ve exclusive (anlık görüntü) çalışır.
   */
  blockWrites(): Promise<void> {
    return this.enqueue(async () => {
      await this.driver.exec('PRAGMA query_only = ON');
      this.writesBlocked = true;
    });
  }

  /** Kapıyı açar (geri yükleme canlı veritabanını değiştirmeden vazgeçtiğinde). */
  unblockWrites(): Promise<void> {
    return this.enqueue(async () => {
      await this.driver.exec('PRAGMA query_only = OFF');
      this.writesBlocked = false;
    });
  }

  /**
   * Sıradaki tüm işlemler bittikten sonra, kuyruğu tutarak fn çalışır (araya başka işlem giremez).
   * YALNIZCA yedekleme anlık görüntüsü için (VACUUM INTO / serialize). VACUUM INTO hedef dosyaya yazdığı için kapı
   * kapalıyken salt okuma fn süresince kaldırılır ve fn bitince (hata olsa da) yeniden konur; kuyruk tutulduğundan
   * bu arada başka bir yazma çalışamaz.
   */
  exclusive<T>(fn: (driver: Executor) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      if (!this.writesBlocked) return fn(this.driver);
      await this.driver.exec('PRAGMA query_only = OFF');
      try {
        return await fn(this.driver);
      } finally {
        await this.driver.exec('PRAGMA query_only = ON');
      }
    });
  }

  /** Bekleyen işlemler tamamlanınca bağlantıyı kapatır; sonraki her çağrı DatabaseClosedError ile reddedilir. */
  close(): Promise<void> {
    return this.enqueue(async () => {
      this.closed = true;
      await this.driver.close?.();
    });
  }

  /**
   * BEGIN IMMEDIATE … COMMIT; herhangi bir hata ROLLBACK yapar ve hatayı yukarı iletir.
   * Kapı kapalıyken BEGIN (ertelenmiş) kullanılır: okuma transaction'ı çalışır, her yazma reddedilip geri alınır.
   */
  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      const blocked = this.writesBlocked;
      await this.driver.exec(blocked ? 'BEGIN' : 'BEGIN IMMEDIATE');
      try {
        const result = await fn(blocked ? this.blockedExecutor() : this.driver);
        await this.driver.exec('COMMIT');
        return result;
      } catch (e) {
        await this.driver.exec('ROLLBACK');
        throw blocked && isReadonlyError(e) ? new WritesBlockedError() : e;
      }
    });
  }

  /** Kapı kapalıyken transaction içine verilen yürütücü (korumayı kapatma girişimini engeller). */
  private blockedExecutor(): Executor {
    const d = this.driver;
    const check = (sql: string) => (QUERY_ONLY.test(sql) ? Promise.reject(new WritesBlockedError()) : null);
    return {
      exec: (sql) => check(sql) ?? d.exec(sql),
      run: (sql, params) => check(sql) ?? d.run(sql, params),
      all: (sql, params) => check(sql) ?? d.all(sql, params),
      get: (sql, params) => check(sql) ?? d.get(sql, params),
    };
  }
}
