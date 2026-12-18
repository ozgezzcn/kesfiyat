import { Pressable, ScrollView } from 'react-native';

import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';

export interface ChipOption<K extends string> {
  key: K;
  label: string;
  count?: number;
}

/** Yatay kaydırılan tekli seçim çipleri (filtreler). Seçili çip ters renkte; durum erişilebilirlikte bildirilir. */
export function FilterChips<K extends string>({ options, value, onChange, gutter }: { options: ChipOption<K>[]; value: K; onChange: (k: K) => void; gutter: number }) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: gutter, gap: space[2] }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.count === undefined ? o.label : `${o.label}, ${o.count}`}
            onPress={() => onChange(o.key)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 40,
              paddingHorizontal: space[4],
              borderRadius: radius.full,
              borderWidth: 1,
              borderColor: on ? colors.surfaceInverse : colors.borderStrong,
              backgroundColor: on ? colors.surfaceInverse : pressed ? colors.surface2 : 'transparent',
            })}
          >
            <AppText variant="subhead" weight="semibold" maxFontSizeMultiplier={1.3} style={{ color: on ? colors.textInverse : colors.text }}>
              {o.label}
            </AppText>
            {o.count !== undefined ? (
              <AppText variant="footnote" weight="medium" tabular maxFontSizeMultiplier={1.3} style={{ color: on ? colors.textInverse : colors.text3, opacity: on ? 0.7 : 1 }}>
                {o.count}
              </AppText>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/**
 * Seçmeli küçük çip. role="radio": tek seçimli grubun (radiogroup) üyesi; ekran okuyucu "seçili radyo düğmesi" okur.
 * Varsayılan "button": hızlı eylem/öneri çipleri.
 */
export function Chip({ label, selected, onPress, role = 'button' }: { label: string; selected?: boolean; onPress: () => void; role?: 'button' | 'radio' }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={role === 'radio' ? { checked: !!selected } : { selected: !!selected }}
      accessibilityLabel={label}
      onPress={onPress}
      // 40 pt görünür + 4/4 pt dokunma payı = 44 pt (satır arası boşluk 8 pt: komşu çiple çakışmaz)
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => ({
        minHeight: 40,
        minWidth: hit.min,
        justifyContent: 'center',
        paddingHorizontal: space[4],
        borderRadius: radius.full,
        borderWidth: 1,
        borderColor: selected ? colors.primary : colors.borderStrong,
        backgroundColor: selected ? colors.primarySoft : pressed ? colors.surface2 : colors.surface,
      })}
    >
      <AppText variant="subhead" weight="semibold" style={{ color: selected ? colors.primaryText : colors.text }} maxFontSizeMultiplier={1.3}>
        {label}
      </AppText>
    </Pressable>
  );
}
