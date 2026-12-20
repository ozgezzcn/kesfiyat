/**
 * Masaüstü tanıtım sayfası → telefon önizlemesindeki uygulama: "bu adımı aç" mesajı.
 * Yalnızca aynı kökenden ve yalnızca izin verilen uygulama içi yollar kabul edilir (dış adres açılmaz).
 */
export const NAVIGATE_MESSAGE = 'kesfiyat-demo:navigate';

const ALLOWED = /^\/(photo|quote|job)\/[A-Za-z0-9_-]+(\/plan\?kind=(montaj|kesif))?$/;

export function navigationTarget(data: unknown, origin: string, ownOrigin: string): string | null {
  if (origin !== ownOrigin || !data || typeof data !== 'object') return null;
  const m = data as { type?: unknown; href?: unknown };
  if (m.type !== NAVIGATE_MESSAGE || typeof m.href !== 'string') return null;
  return ALLOWED.test(m.href) ? m.href : null;
}
