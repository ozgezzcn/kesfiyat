import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { LiveDatabase } from '../backup/types';
import { usePreferences } from '../store/preferences';
import { systemClock } from '../utils/clock';
import { openAppDatabase } from './expoDriver';
import { migrate } from './migrations';
import type { RepoContext } from './repositories/context';

type DbState = { status: 'loading' } | { status: 'ready'; ctx: RepoContext } | { status: 'error'; message: string };

const DbContext = createContext<RepoContext | null>(null);

/** Yedekten geri yükleme için: açık bağlantıyı kapatma ve dosya değiştikten sonra yeniden açma. */
export interface DataControl {
  live(): LiveDatabase;
  /** Veritabanını yeniden açar; bütün ekranlar yeni bağlantıdan tekrar okur. */
  reload(): Promise<void>;
}

const ControlContext = createContext<DataControl | null>(null);

/**
 * Açılışta veritabanı AÇILMADAN önce: yarım kalmış geri yükleme varsa eski veri geri getirilir (veya tamamlanmış
 * olan temizlenir). Bu cihazda yedekleme desteklenmiyorsa (beklenmeyen klasör yapısı) geri yükleme de hiç
 * yapılmamış olacağından atlanır.
 */
async function recoverAtStartup(): Promise<void> {
  // Yalnızca açılışta gereken native bağdaştırıcı tembel yüklenir (bileşen testleri expo-sqlite yüklemeden çalışır)
  const [{ appBackupPlatform }, { recoverInterruptedRestore }] = await Promise.all([import('../backup/expoPlatform'), import('../backup/restore')]);
  let platform;
  try {
    platform = appBackupPlatform();
  } catch {
    return;
  }
  await recoverInterruptedRestore(platform);
}

/** Açılış bu süreyi aşarsa sonsuz yükleme yerine hata + Tekrar dene gösterilir (veri silinmez). */
export const STARTUP_TIMEOUT_MS = 30_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Veritabanı ${Math.round(ms / 1000)} saniye içinde açılamadı.`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function openReady(afterOpen?: (ctx: RepoContext) => Promise<void>): Promise<RepoContext> {
  const db = await openAppDatabase();
  const ctx: RepoContext = { db, clock: systemClock };
  try {
    await migrate(db);
    if (afterOpen) await afterOpen(ctx);
  } catch (e) {
    // Başarısız geçiş transaction içinde geri alınır; bağlantı açık bırakılmaz (Tekrar dene temiz başlar)
    await db.close().catch(() => undefined);
    throw e;
  }
  return ctx;
}

/**
 * Güvenli açılış: veritabanını açar, geçişleri transaction içinde uygular. Hata olursa veri SİLİNMEZ,
 * dosya yeniden oluşturulmaz; kullanıcıya hata ekranı gösterilir.
 */
export function DatabaseProvider({
  children,
  fallback,
  renderError,
  timeoutMs = STARTUP_TIMEOUT_MS,
  recover = recoverAtStartup,
  afterOpen,
}: {
  children: ReactNode;
  fallback: ReactNode;
  renderError: (message: string, retry: () => void) => ReactNode;
  timeoutMs?: number;
  /** Açılış öncesi yarım geri yükleme toparlama (test için değiştirilebilir) */
  recover?: () => Promise<void>;
  /** Geçişlerden sonra, ekranlar açılmadan önce. Yalnızca web demo verir (örnek veri); native uygulamada yok. */
  afterOpen?: (ctx: RepoContext) => Promise<void>;
}) {
  const [state, setState] = useState<DbState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const bumpData = usePreferences((s) => s.bumpData);
  // Bir önceki açılış denemesi tamamen bitene (geç gelen bağlantısı kapatılana) kadar çözülmeyen söz. Tekrar dene,
  // süre aşımına uğramış ama hâlâ çalışan denemeyle aynı dosyalar üzerinde (toparlama, eski ad taşıması, geçiş)
  // eşzamanlı çalışmaz; onun bitişini bekler.
  const previous = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let alive = true;
    const prior = previous.current;
    let priorDone = false;
    void prior.then(() => {
      priorDone = true;
    });
    const opening = (async () => {
      await prior;
      await recover();
      return openReady(afterOpen);
    })();
    previous.current = (async () => {
      try {
        const ctx = await withTimeout(opening, timeoutMs);
        if (alive) setState({ status: 'ready', ctx });
        else await ctx.db.close().catch(() => undefined);
      } catch (e) {
        const message = !priorDone
          ? 'Önceki açılış denemesi hâlâ sürüyor. Biraz bekleyip tekrar deneyin; düzelmezse uygulamayı kapatıp yeniden açın.'
          : e instanceof Error
            ? e.message
            : String(e);
        if (alive) setState({ status: 'error', message });
        // Süre aşımından sonra açılış yine de bitebilir; o bağlantı kullanılmaz (sonraki deneme yenisini açar),
        // ikinci canlı bağlantı kalmasın diye kapatılır. Sonraki deneme bu kapanışı da bekler.
        try {
          const late = await opening;
          await late.db.close().catch(() => undefined);
        } catch {
          // açılış başarısız: kapatılacak bağlantı yok
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [attempt, timeoutMs, recover, afterOpen]);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  const ctx = state.status === 'ready' ? state.ctx : null;
  const reload = useCallback(async () => {
    try {
      const next = await openReady(afterOpen);
      setState({ status: 'ready', ctx: next });
      bumpData();
    } catch (e) {
      setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [bumpData, afterOpen]);
  const control = useMemo<DataControl | null>(() => (ctx ? { live: () => ({ db: ctx.db, quiesceAndClose: () => ctx.db.close() }), reload } : null), [ctx, reload]);
  if (state.status === 'loading') return fallback;
  if (state.status === 'error') return renderError(state.message, retry);
  return (
    <ControlContext.Provider value={control}>
      <DbContext.Provider value={state.ctx}>{children}</DbContext.Provider>
    </ControlContext.Provider>
  );
}

export function useRepo(): RepoContext {
  const ctx = useContext(DbContext);
  if (!ctx) throw new Error('useRepo, DatabaseProvider içinde kullanılmalı');
  return ctx;
}

export function useDataControl(): DataControl {
  const c = useContext(ControlContext);
  if (!c) throw new Error('useDataControl, DatabaseProvider içinde kullanılmalı');
  return c;
}

/** Hazır bir bağlamı doğrudan sağlar (bileşen testlerinde gerçek test veritabanıyla kullanılır). */
export function RepoProvider({ ctx, children, control }: { ctx: RepoContext; children: ReactNode; control?: DataControl }) {
  return (
    <ControlContext.Provider value={control ?? null}>
      <DbContext.Provider value={ctx}>{children}</DbContext.Provider>
    </ControlContext.Provider>
  );
}
