/**
 * Ölçü editörü durum modeli — saf TypeScript (test edilebilir, RN bağımsız).
 * Geçmiş yalnızca küçük ölçü nesnelerini tutar (fotoğraf verisi asla), en fazla HISTORY_LIMIT adım.
 * Bir sürükleme = tek commit = tek geri alma adımı.
 */
import type { MeasurementChanges, MeasurementState } from '../../database/repositories/photos';

export type Measure = MeasurementState;

export const HISTORY_LIMIT = 60;

export interface History {
  items: readonly Measure[];
  past: readonly (readonly Measure[])[];
  future: readonly (readonly Measure[])[];
}

export function initHistory(items: readonly Measure[]): History {
  return { items, past: [], future: [] };
}

function sameItems(a: readonly Measure[], b: readonly Measure[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameMeasure(a[i], b[i])) return false;
  return true;
}

export function sameMeasure(a: Measure, b: Measure): boolean {
  return a.id === b.id && a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2 && a.valueMm === b.valueMm && a.unit === b.unit && a.label === b.label;
}

/** Yeni durum: önceki geçmişe eklenir, yineleme geçmişi temizlenir. Değişiklik yoksa aynı nesne döner. */
export function commit(h: History, next: readonly Measure[]): History {
  if (sameItems(h.items, next)) return h;
  const past = [...h.past, h.items];
  return { items: next, past: past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past, future: [] };
}

export function undo(h: History): History {
  if (!h.past.length) return h;
  return { items: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.items, ...h.future] };
}

export function redo(h: History): History {
  if (!h.future.length) return h;
  return { items: h.future[0], past: [...h.past, h.items], future: h.future.slice(1) };
}

export const addMeasure = (items: readonly Measure[], m: Measure): Measure[] => [...items, m];
export const replaceMeasure = (items: readonly Measure[], m: Measure): Measure[] => items.map((x) => (x.id === m.id ? m : x));
export const removeMeasure = (items: readonly Measure[], id: string): Measure[] => items.filter((x) => x.id !== id);

/** Uç noktaları değişir; kullanıcının girdiği değer, birim ve ad KORUNUR (değer çizgiden hesaplanmaz). */
export function moveMeasure(items: readonly Measure[], id: string, p: { x1: number; y1: number; x2: number; y2: number }): Measure[] {
  return items.map((x) => (x.id === id ? { ...x, x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 } : x));
}

/** Kalıcı durum ile istenen durum arasındaki fark: yeni/değişen → upsert, kaybolan → arşiv. */
export function diffMeasures(prev: readonly Measure[], next: readonly Measure[]): MeasurementChanges {
  const before = new Map(prev.map((m) => [m.id, m]));
  const upserts = next.filter((m) => {
    const old = before.get(m.id);
    return !old || !sameMeasure(old, m);
  });
  const keep = new Set(next.map((m) => m.id));
  const removals = prev.filter((m) => !keep.has(m.id)).map((m) => m.id);
  return { upserts, removals };
}

export type SaveStatus = 'saved' | 'saving' | 'error';

export interface SaveQueue {
  /** Editörün son geçerli durumu. Kayıt sırayla yapılır; eski kayıt yeni değerin üzerine yazmaz. */
  push(desired: readonly Measure[]): void;
  /** Bekleyen kaydı bitirir (hatalıysa bir kez yeniden dener). true: istenen durum veritabanında. */
  flush(): Promise<boolean>;
  retry(): void;
  hasPending(): boolean;
}

/**
 * Sıralı otomatik kayıt. Aynı anda tek yazma; yazma sürerken gelen yeni durumlar birleştirilir (son durum kazanır).
 * "Kaydedildi" yalnızca persist (SQLite commit) başarıyla dönünce bildirilir. Hata olursa değişiklik bellekte kalır,
 * durum 'error' olur; yeni bir düzenleme veya retry() kaydı yeniden dener (fark hâlâ kalıcı duruma göre hesaplanır).
 */
export function createSaveQueue(opts: {
  initial: readonly Measure[];
  persist: (ch: MeasurementChanges) => Promise<void>;
  onStatus: (s: SaveStatus, message?: string) => void;
}): SaveQueue {
  let persisted: readonly Measure[] = opts.initial;
  let desired: readonly Measure[] = opts.initial;
  let running: Promise<void> | null = null;
  let failed = false;

  const loop = async () => {
    while (desired !== persisted) {
      const target = desired;
      const ch = diffMeasures(persisted, target);
      if (!ch.upserts.length && !ch.removals.length) {
        persisted = target;
        continue;
      }
      opts.onStatus('saving');
      try {
        await opts.persist(ch);
        persisted = target;
      } catch (e) {
        failed = true;
        opts.onStatus('error', e instanceof Error ? e.message : String(e));
        return;
      }
    }
    opts.onStatus('saved');
  };
  const kick = () => {
    if (running || failed) return;
    running = loop().finally(() => {
      running = null;
    });
  };
  return {
    push(d) {
      desired = d;
      failed = false;
      kick();
    },
    async flush() {
      // Çıkışta / arka plana geçerken: hata almış kayıt bir kez daha denenir.
      if (failed) {
        failed = false;
        kick();
      }
      if (running) await running;
      const ch = diffMeasures(persisted, desired);
      return ch.upserts.length === 0 && ch.removals.length === 0;
    },
    retry() {
      failed = false;
      kick();
    },
    hasPending: () => desired !== persisted,
  };
}
