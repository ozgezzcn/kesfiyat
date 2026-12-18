import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

/** Sabit alt eylem çubuğu (yığın ekranları). Güvenli alana göre alt boşluk; ince üst çizgi. */
export function BottomBar({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: space[3],
        paddingHorizontal: space[4],
        paddingTop: space[3],
        paddingBottom: Math.max(insets.bottom, space[3]),
        backgroundColor: colors.bg,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.borderStrong,
      }}
    >
      {children}
    </View>
  );
}
