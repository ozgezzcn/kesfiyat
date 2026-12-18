import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { layout, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

export interface ScreenProps {
  children: ReactNode;
  /** Kaydırılabilir içerik (varsayılan) */
  scroll?: boolean;
  /** Sekme çubuğu olan ekranlarda alt kenar sekme çubuğuna bırakılır */
  edges?: Edge[];
  /** Klavye açılınca içerik yukarı kayar (form ekranları) */
  keyboard?: boolean;
}

/** Güvenli alan + tema arka planı + yan boşluk (≤340 pt genişlikte daralır) + klavye yönetimi. */
export function Screen({ children, scroll = true, edges = ['top', 'left', 'right'], keyboard = false }: ScreenProps) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const gutter = width <= layout.narrowWidth ? layout.gutterNarrow : layout.gutter;
  const body = scroll ? (
    <ScrollView contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space[8], gap: space[4] }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1, paddingHorizontal: gutter }}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.bg }}>
      {keyboard ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}
