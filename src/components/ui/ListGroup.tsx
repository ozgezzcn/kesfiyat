import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

/**
 * Liste yüzeyi: tek yuvarlatılmış yüzey, satırlar arasında ince ayraç (kart yığını değil).
 * Ayraç içerik başlangıcından başlar (inset), kenarlarda çizgi yok.
 */
export function ListGroup({ children, inset = space[4], style }: { children: ReactNode; inset?: number; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[{ backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' }, style]}>
      {items.map((child, i) => (
        <Fragment key={child.key ?? i}>
          {i > 0 ? <Separator inset={inset} /> : null}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

export function Separator({ inset = space[4] }: { inset?: number }) {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong, marginLeft: inset, marginRight: space[4] }} />;
}

/** Liste satırı: dokunulabilir, basılıyken hafif vurgu. İç düğmeler kendi Pressable'ları ile ayrışır. */
export function ListRow({ children, onPress, accessibilityLabel, accessibilityHint, style }: { children: ReactNode; onPress?: () => void; accessibilityLabel?: string; accessibilityHint?: string; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const base: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3], minHeight: 56 };
  // Dokunulamaz satır: etiket verilmişse tek öğe olarak okunur (ör. "Müşteri: 2")
  if (!onPress) return <View accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel} style={[base, style]}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={({ pressed }) => [base, pressed && { backgroundColor: colors.surface2 }, style]}
    >
      {children}
    </Pressable>
  );
}

/** FlatList satırını tek grup yüzeyi gibi gösterir: ilk satır üst, son satır alt köşeleri yuvarlak. */
export function GroupedItem({ index, count, children }: { index: number; count: number; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        overflow: 'hidden',
        borderTopLeftRadius: index === 0 ? radius.lg : 0,
        borderTopRightRadius: index === 0 ? radius.lg : 0,
        borderBottomLeftRadius: index === count - 1 ? radius.lg : 0,
        borderBottomRightRadius: index === count - 1 ? radius.lg : 0,
      }}
    >
      {children}
    </View>
  );
}

/** FlatList ayracı: grup yüzeyinin rengi korunur, ince çizgi içerikten başlar. */
export function GroupSeparator({ inset = space[4] }: { inset?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: colors.surface }}>
      <Separator inset={inset} />
    </View>
  );
}
