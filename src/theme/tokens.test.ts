import { JOB_STATUS_ORDER } from '../domain/jobs/jobs';
import { dark, light, STATUS_TONE, toneColors, type ColorScheme } from './tokens';

/** WCAG 2.x göreli parlaklık ve kontrast oranı (opak renkler için) */
function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** rgba(...) arka planı yüzeyle harmanlar */
function flatten(color: string, over: string): string {
  const m = /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(color.replace(/\s/g, ''));
  if (!m) return color;
  const base = parseInt(over.slice(1), 16);
  const b = [(base >> 16) & 255, (base >> 8) & 255, base & 255];
  const a = Number(m[4]);
  const mix = [1, 2, 3].map((i, k) => Math.round(Number(m[i]) * a + b[k] * (1 - a)));
  return '#' + mix.map((v) => v.toString(16).padStart(2, '0')).join('');
}

describe.each([
  ['açık', light],
  ['koyu', dark],
] as [string, ColorScheme][])('%s tema kontrastı', (_name, c) => {
  test('metin ≥ 4.5:1 (yüzey ve arka plan)', () => {
    for (const fg of [c.text, c.text2, c.primaryText, c.warningText, c.dangerText]) {
      expect(contrast(fg, c.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fg, c.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  test('birincil düğme metni ≥ 4.5:1', () => expect(contrast(c.onPrimary, c.primary)).toBeGreaterThanOrEqual(4.5));
  test('tüm durum rozetleri ≥ 4.5:1', () => {
    for (const s of JOB_STATUS_ORDER) {
      const t = toneColors(c, STATUS_TONE[s]);
      const bg = t.bg === 'transparent' ? c.surface : flatten(t.bg, c.surface);
      expect(contrast(t.fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

test('§5.1: yan yana gelebilen durumların tonları birbirinden farklı', () => {
  expect(STATUS_TONE.onay_bekliyor).not.toBe(STATUS_TONE.montaj_bekliyor);
  const active = ['kesif', 'teklif_hazirlandi', 'onay_bekliyor', 'onaylandi', 'uretimde', 'montaj_bekliyor'] as const;
  expect(new Set(active.map((s) => STATUS_TONE[s])).size).toBe(active.length);
});
