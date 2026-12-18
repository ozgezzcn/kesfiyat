import { useCallback, useRef, useState } from 'react';

import { usePreferences } from '../store/preferences';
import { WritesBlockedError } from './database';
import { useRepo } from './DatabaseProvider';
import { DomainRuleError, type RepoContext } from './repositories/context';

export type ActionResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

/**
 * Yazma işlemi: aynı anda tek çalışma (çift dokunuş korunur), başarıda ekranlar yeniden okunur (bumpData),
 * hata mesajı kullanıcıya uygun metne çevrilir. Formdaki veri çağıran tarafta kalır (hata olursa kaybolmaz).
 */
export function useAction() {
  const ctx = useRepo();
  const bump = usePreferences((s) => s.bumpData);
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const run = useCallback(
    async <T,>(fn: (ctx: RepoContext) => Promise<T>): Promise<ActionResult<T>> => {
      if (running.current) return { ok: false, code: 'BUSY', message: 'İşlem sürüyor.' };
      running.current = true;
      setPending(true);
      try {
        const value = await fn(ctx);
        bump();
        return { ok: true, value };
      } catch (e: unknown) {
        if (e instanceof DomainRuleError) return { ok: false, code: e.code, message: e.message };
        if (e instanceof WritesBlockedError) return { ok: false, code: e.code, message: e.message };
        return { ok: false, code: 'UNKNOWN', message: 'Kaydedilemedi. Bilgileriniz duruyor; tekrar deneyin.' };
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [ctx, bump],
  );
  return { run, pending, ctx };
}
