import { Text, type StyleProp, type TextStyle } from 'react-native';

import { moneyAccessibilityLabel, moneyParts, type Kurus } from '../../domain/money/money';
import { fonts } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import type { TextTone } from './AppText';

export interface AmountTextProps {
  kurus: Kurus;
  /** Tam sayı kısmının punto boyutu. Büyük tutarlarda kuruş ve ₺ küçük (~%55); küçük puntoda okunabilirlik için oran büyür. */
  size?: number;
  tone?: TextTone;
  /** Dar alanda en fazla bu orana kadar küçülür; asla kesilmez, satır kırılmaz */
  minimumScale?: number;
  style?: StyleProp<TextStyle>;
  /** Ekran okuyucu ön eki, ör. "Bekleyen tahsilat" */
  label?: string;
}

/**
 * Tutar gösterimi: büyük tam sayı + küçük kuruş + ₺. Tek satır, tablo rakamları, kontrollü küçülme.
 * Giriş alanı değildir (salt gösterim). Ekran okuyucu tam tutarı okur.
 */
export function AmountText({ kurus, size = 30, tone = 'default', minimumScale = 0.5, style, label }: AmountTextProps) {
  const { colors } = useTheme();
  const p = moneyParts(kurus);
  const color = { default: colors.text, secondary: colors.text2, tertiary: colors.text3, primary: colors.primaryText, warning: colors.warningText, danger: colors.dangerText, inverse: colors.textInverse, onPrimary: colors.onPrimary }[tone];
  // Küçük puntoda (liste satırı vb.) kuruş ve ₺ okunaklı kalmalı: 28+ → %55, 20–27 → %72, <20 → aynı boy.
  const ratio = size >= 28 ? 0.55 : size >= 20 ? 0.72 : 1;
  const small = Math.max(12, Math.round(size * ratio));
  const a11y = (label ? `${label}: ` : '') + moneyAccessibilityLabel(kurus);
  return (
    <Text
      accessible
      accessibilityRole="text"
      accessibilityLabel={a11y}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={minimumScale}
      maxFontSizeMultiplier={1.3}
      ellipsizeMode="clip"
      style={[{ color, fontFamily: fonts.bold, fontSize: size, lineHeight: Math.round(size * 1.2), fontVariant: ['tabular-nums'], letterSpacing: -0.02 * size }, style]}
    >
      {p.sign}
      {p.integer}
      <Text style={{ fontSize: small, fontFamily: ratio === 1 ? fonts.bold : fonts.semibold, letterSpacing: 0 }}>
        ,{p.fraction}
        {' '}₺
      </Text>
    </Text>
  );
}
