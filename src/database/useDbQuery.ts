import { useEffect, useRef, useState } from 'react';

import { useScreenFocused } from '../hooks/useScreenFocused';
import { usePreferences } from '../store/preferences';
import { useRepo } from './DatabaseProvider';
import type { RepoContext } from './repositories/context';

export type QueryState<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string };

/**
 * SQLite'tan okur; veri değiştiğinde (bumpData) veya anahtar değiştiğinde yeniden okur.
 * Sonuç bileşen durumunda tutulur, global store'a kopyalanmaz (tek kaynak SQLite).
 * Arka plandaki ekranlar (açık diğer sekmeler, yığının altındaki ekranlar) her veri değişiminde yeniden sorgulamaz:
 * yalnızca son okunan sürümü tutar ve yeniden odaklandığında, arada veri değiştiyse bir kez okur.
 */
export function useDbQuery<T>(query: (ctx: RepoContext) => Promise<T>, key: string): QueryState<T> {
  const ctx = useRepo();
  const latest = usePreferences((s) => s.dataVersion);
  const focused = useScreenFocused();
  const [version, setVersion] = useState(latest);
  if (focused && version !== latest) setVersion(latest);
  const [state, setState] = useState<QueryState<T>>({ status: 'loading' });
  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  });
  useEffect(() => {
    let alive = true;
    queryRef.current(ctx).then(
      (data) => {
        if (alive) setState({ status: 'ready', data });
      },
      (e: unknown) => {
        if (alive) setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      alive = false;
    };
  }, [ctx, version, key]);
  return state;
}
