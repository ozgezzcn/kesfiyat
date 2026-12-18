import { useState, type ComponentRef, type Ref } from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';

import { fonts, hit, radius, space, type as typeScale } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string | null;
  hint?: string;
  /** Sağda birim, ör. "₺" veya "cm" */
  suffix?: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}

/**
 * Etiketli giriş alanı. Tutar/ölçü için keyboardType="decimal-pad" verilir: iOS/Android bölgeye göre
 * "," ya da "." üretebilir; ayrıştırma domain/money/parseMoney ile yapılır (her ikisini doğru okur).
 */
export function TextField({ label, error, hint, suffix, onFocus, onBlur, ref, ...input }: TextFieldProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.primary : colors.borderStrong;
  return (
    <View style={{ gap: space[1] }}>
      <AppText variant="subhead" weight="medium" tone="secondary">
        {label}
      </AppText>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: hit.min, borderWidth: focused || error ? 2 : 1, borderColor, borderRadius: radius.sm, backgroundColor: colors.surface, paddingHorizontal: space[3] }}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors.text3}
          selectionColor={colors.primary}
          maxFontSizeMultiplier={1.4}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={{ flex: 1, minWidth: 0, ...typeScale.body, lineHeight: undefined, fontFamily: fonts.regular, color: colors.text, paddingVertical: space[2], fontVariant: ['tabular-nums'], minHeight: input.multiline ? 72 : undefined, textAlignVertical: input.multiline ? 'top' : 'center' }}
          {...input}
        />
        {suffix ? (
          <AppText tone="secondary" weight="medium">
            {suffix}
          </AppText>
        ) : null}
      </View>
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="footnote" tone="tertiary">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}
