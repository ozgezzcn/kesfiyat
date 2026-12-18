/**
 * Keşfiyat tasarım token'ları.
 * Bileşenler yalnızca semantik renkleri kullanır; tema değişimi = semantik eşleme değişimi.
 */
import type { JobStatus } from '../domain/jobs/jobs';

export interface ColorScheme {
  bg: string;
  surface: string;
  surface2: string;
  surface3: string;
  surfaceInverse: string;
  border: string;
  borderStrong: string;
  divider: string;
  text: string;
  text2: string;
  text3: string;
  textInverse: string;
  primary: string;
  primaryPress: string;
  onPrimary: string;
  primaryText: string;
  primarySoft: string;
  warning: string;
  warningText: string;
  warningSoft: string;
  danger: string;
  dangerText: string;
  dangerSoft: string;
  infoText: string;
  infoSoft: string;
  violetText: string;
  violetSoft: string;
  tealText: string;
  tealSoft: string;
  scrim: string;
  shadow: string;
  // Ölçü editörü — iki temada aynı (fotoğraf üstü)
  editorBg: string;
  editorChrome: string;
  editorText: string;
  editorText2: string;
  mLine: string;
  mLineHalo: string;
  mSelected: string;
  mLabelBg: string;
  mLabelText: string;
  mLabelSelText: string;
}

const editor = {
  editorBg: '#0C0F11',
  editorChrome: 'rgba(16,20,22,0.92)',
  editorText: '#F4F7F6',
  editorText2: '#A6B2AD',
  mLine: '#FFFFFF',
  mLineHalo: 'rgba(0,0,0,0.55)',
  mSelected: '#34D399',
  mLabelBg: 'rgba(17,22,20,0.86)',
  mLabelText: '#FFFFFF',
  mLabelSelText: '#06281C',
};

export const light: ColorScheme = {
  bg: '#F6F8F7',
  surface: '#FFFFFF',
  surface2: '#EEF2F0',
  surface3: '#E6ECE9',
  surfaceInverse: '#151D1A',
  border: '#DCE3E0',
  borderStrong: '#C5CFCB',
  divider: '#E6ECE9',
  text: '#151D1A',
  text2: '#4A5752',
  // #6B7772 → #5F6B66 — bg/surface2/primarySoft/surface3 üzerinde ≥ 4,6:1 (WCAG AA normal metin)
  text3: '#5F6B66',
  textInverse: '#FFFFFF',
  primary: '#047857',
  primaryPress: '#03684B',
  onPrimary: '#FFFFFF',
  primaryText: '#03684B',
  primarySoft: '#ECF7F2',
  warning: '#B45309',
  warningText: '#92400E',
  warningSoft: '#FDF1DC',
  danger: '#C62828',
  dangerText: '#A61B1B',
  dangerSoft: '#FCE8E8',
  infoText: '#1D4ED8',
  infoSoft: '#E3ECFD',
  violetText: '#6D28D9',
  violetSoft: '#EFE7FD',
  tealText: '#0E6476',
  tealSoft: '#DDF1F5',
  scrim: 'rgba(16,20,22,0.42)',
  shadow: '#10181A',
  ...editor,
};

export const dark: ColorScheme = {
  bg: '#101416',
  surface: '#1B2024',
  surface2: '#242B30',
  surface3: '#2C343A',
  surfaceInverse: '#F6F8F7',
  border: '#2C343A',
  borderStrong: '#36404A',
  divider: '#262E33',
  text: '#F4F7F6',
  text2: '#A6B2AD',
  // #8A9691 → #97A39E — surface3 üzerinde 4,13 → 4,85:1
  text3: '#97A39E',
  textInverse: '#151D1A',
  primary: '#34D399',
  primaryPress: '#6FD3AA',
  onPrimary: '#06281C',
  primaryText: '#34D399',
  primarySoft: 'rgba(52,211,153,0.12)',
  warning: '#FBBF24',
  warningText: '#FBBF24',
  warningSoft: 'rgba(251,191,36,0.12)',
  danger: '#FF7777',
  dangerText: '#FF8A8A',
  dangerSoft: 'rgba(255,119,119,0.12)',
  infoText: '#93B4FA',
  infoSoft: 'rgba(147,180,250,0.12)',
  violetText: '#C4A8FB',
  violetSoft: 'rgba(196,168,251,0.12)',
  tealText: '#67D4E8',
  tealSoft: 'rgba(103,212,232,0.12)',
  scrim: 'rgba(0,0,0,0.6)',
  shadow: '#000000',
  ...editor,
};

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

/** Tip ölçeği: 12 · 13 · 15 · 17 · 20 · 24 · 30 · 36 (iOS gövde 17) */
export const type = {
  caption: { fontSize: 12, lineHeight: 16 },
  footnote: { fontSize: 13, lineHeight: 18 },
  subhead: { fontSize: 15, lineHeight: 20 },
  body: { fontSize: 17, lineHeight: 24 },
  title3: { fontSize: 20, lineHeight: 26 },
  title2: { fontSize: 24, lineHeight: 30 },
  title1: { fontSize: 30, lineHeight: 36 },
  display: { fontSize: 36, lineHeight: 42 },
} as const;
export type TypeVariant = keyof typeof type;

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48 } as const;
export const radius = { xs: 6, sm: 10, md: 14, lg: 20, xl: 28, full: 999 } as const;
export const borderWidth = { hairline: 1, strong: 2 } as const;
/** Dokunma hedefleri: en az 48, birincil eylem 56 */
export const hit = { min: 48, lg: 56 } as const;
export const iconSize = { sm: 16, md: 20, lg: 24, xl: 28 } as const;
export const motion = { instant: 90, fast: 160, base: 220, slow: 320 } as const;
export const layout = { gutter: 16, gutterNarrow: 12, narrowWidth: 340, appbar: 56, tabbar: 64 } as const;
export const elevation = {
  none: { shadowOpacity: 0, elevation: 0 },
  card: { shadowOffset: { width: 0, height: 1 }, shadowRadius: 2, shadowOpacity: 0.06, elevation: 1 },
  raised: { shadowOffset: { width: 0, height: 6 }, shadowRadius: 20, shadowOpacity: 0.16, elevation: 6 },
} as const;

export type Tone = 'neutral' | 'outline' | 'primary' | 'warning' | 'danger' | 'info' | 'violet' | 'teal';

/**
 * İş durumu renkleri — her durum AYRI tonda. Prototipte "Onay bekliyor" ve "Montaj bekliyor" aynı
 * amber renkteydi ve yan yana satırlarda karıştırıldı; üretimde ayrıştırıldı.
 */
export const STATUS_TONE: Record<JobStatus, Tone> = {
  kesif: 'outline',
  teklif_hazirlandi: 'violet',
  onay_bekliyor: 'warning',
  onaylandi: 'primary',
  uretimde: 'info',
  montaj_bekliyor: 'teal',
  tamamlandi: 'neutral',
  iptal: 'danger',
};

export function toneColors(c: ColorScheme, tone: Tone): { bg: string; fg: string; border: string } {
  switch (tone) {
    case 'primary':
      return { bg: c.primarySoft, fg: c.primaryText, border: c.primarySoft };
    case 'warning':
      return { bg: c.warningSoft, fg: c.warningText, border: c.warningSoft };
    case 'danger':
      return { bg: c.dangerSoft, fg: c.dangerText, border: c.dangerSoft };
    case 'info':
      return { bg: c.infoSoft, fg: c.infoText, border: c.infoSoft };
    case 'violet':
      return { bg: c.violetSoft, fg: c.violetText, border: c.violetSoft };
    case 'teal':
      return { bg: c.tealSoft, fg: c.tealText, border: c.tealSoft };
    case 'outline':
      return { bg: 'transparent', fg: c.text2, border: c.borderStrong };
    case 'neutral':
      return { bg: c.surface3, fg: c.text, border: c.surface3 };
  }
}
