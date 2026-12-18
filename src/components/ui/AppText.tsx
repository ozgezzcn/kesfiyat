import { Text, type TextProps } from 'react-native';

import { fonts, type as typeScale, type TypeVariant } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

export type TextTone = 'default' | 'secondary' | 'tertiary' | 'primary' | 'warning' | 'danger' | 'inverse' | 'onPrimary';
export type Weight = keyof typeof fonts;

export interface AppTextProps extends TextProps {
  variant?: TypeVariant;
  weight?: Weight;
  tone?: TextTone;
  tabular?: boolean;
}

/** Tüm metinler Inter ile ve tema rengiyle. Sistem yazı boyutu büyütmesi 1.6 ile sınırlanır (yerleşim kırılmaz). */
export function AppText({ variant = 'body', weight = 'regular', tone = 'default', tabular, style, maxFontSizeMultiplier = 1.6, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  const color = {
    default: colors.text,
    secondary: colors.text2,
    tertiary: colors.text3,
    primary: colors.primaryText,
    warning: colors.warningText,
    danger: colors.dangerText,
    inverse: colors.textInverse,
    onPrimary: colors.onPrimary,
  }[tone];
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[typeScale[variant], { fontFamily: fonts[weight], color }, tabular && { fontVariant: ['tabular-nums'] }, style]}
      {...rest}
    />
  );
}
