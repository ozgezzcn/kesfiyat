/**
 * Keşfiyat marka işaretleri (A1 — Measurement K Refined). Ana vektör kaynak: assets/brand/kesfiyat.svg.
 * Sembol 100 birimlik kutuda çizilir; native splash görselleri (assets/splash-icon*.png) aynı kutudan üretildiği için
 * `frame="full"` ile çizilen sembol splash ile birebir aynı boyut ve konumdadır.
 * Bileşenler dekoratiftir (erişilebilirlik ağacında gizli); anlamı taşıyan metni çağıran ekran verir.
 */
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { SLOGAN, WORDMARK } from './brandPaths';

/** Marka renkleri (tema token'larından bağımsız) */
export const BRAND_COLORS = {
  emerald: '#047857',
  mint: '#34D399',
  onDark: '#F4F7F6',
} as const;

export type BrandTone = 'light' | 'dark';

const SYMBOL_TONE: Record<BrandTone, { main: string; accent: string }> = {
  light: { main: BRAND_COLORS.emerald, accent: BRAND_COLORS.mint },
  dark: { main: BRAND_COLORS.onDark, accent: BRAND_COLORS.mint },
};

/** full: splash ile aynı 100 birimlik kutu · tight: metin yanında kullanım için çizime yakın kutu */
const FRAME = { full: '0 0 100 100', tight: '9.5 9.5 81 81' } as const;

/** Svg'ye değil sarmalayıcıya verilir (web'de Svg bu özellikleri DOM'a aktarır). */
const hidden = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;

export function BrandSymbol({ size, tone, frame = 'tight' }: { size: number; tone: BrandTone; frame?: keyof typeof FRAME }) {
  const c = SYMBOL_TONE[tone];
  const line = { stroke: c.main, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const;
  return (
    <View {...hidden}>
      <Svg width={size} height={size} viewBox={FRAME[frame]}>
        <Path d="M28.5 19 L28.5 81" strokeWidth={11.5} {...line} />
        <Path d="M28.5 61 L67.5 22" strokeWidth={10.5} {...line} />
        <Path d="M44.5 45 L67.5 79" strokeWidth={10.5} {...line} />
        <Circle cx={69.5} cy={20} r={9.5} fill={c.accent} />
        <Circle cx={69.5} cy={81} r={9.5} fill={c.accent} />
      </Svg>
    </View>
  );
}

type TextPath = typeof WORDMARK | typeof SLOGAN;

function PathText({ src, capHeight, color }: { src: TextPath; capHeight: number; color: string }) {
  const k = capHeight / src.cap;
  const { x, y, w, h } = src.box;
  return (
    <View {...hidden}>
      <Svg width={w * k} height={h * k} viewBox={`${x} ${y} ${w} ${h}`}>
        <Path d={src.d} fill={color} />
      </Svg>
    </View>
  );
}

/** "Keşfiyat" kelime işareti (Inter Bold, marka aralığı). capHeight: büyük harf yüksekliği (pt). */
export function BrandWordmark({ capHeight, color }: { capHeight: number; color: string }) {
  return <PathText src={WORDMARK} capHeight={capHeight} color={color} />;
}

/** "Keşiften tahsilata." — yalnızca yazı tipi yüklenmeden çizilmesi gereken yerde (açılış) kullanılır. */
export function BrandSlogan({ capHeight, color }: { capHeight: number; color: string }) {
  return <PathText src={SLOGAN} capHeight={capHeight} color={color} />;
}

export const BRAND_NAME = 'Keşfiyat';
export const BRAND_SLOGAN = 'Keşiften tahsilata.';
