import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Icon } from '../../components/ui/Icon';
import type { DashboardSummary } from '../../database/repositories/finance';
import { formatMoney, moneyAccessibilityLabel } from '../../domain/money/money';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

function Counter({ value, label, danger, onPress }: { value: number; label: string; danger?: boolean; onPress?: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessible
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={`${value} ${label}`}
      accessibilityHint={onPress ? "İş listesini filtreli açar" : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 6, minHeight: 52, paddingVertical: space[3], paddingHorizontal: space[1], backgroundColor: pressed ? colors.surface2 : 'transparent' })}
    >
      <AppText variant="title3" weight="bold" tabular style={{ color: danger && value > 0 ? colors.dangerText : colors.text }} maxFontSizeMultiplier={1.3}>
        {value}
      </AppText>
      <AppText variant="subhead" weight="medium" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Kompakt finans bloğu: tek büyük bekleyen tahsilat, kısa gecikme bilgisi, üç sayaç.
 * Ayrıntı (bu ay tahsil edilen, onay bekleyen teklifler) Finans sekmesinde.
 */
export function HomeSummary({ s }: { s: DashboardSummary }) {
  const { colors } = useTheme();
  const divider = { backgroundColor: colors.borderStrong };
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Bekleyen tahsilat ${moneyAccessibilityLabel(s.receivablesTotal)}, ${s.receivablesCount} işte${s.overdueTotal > 0 ? `, ${moneyAccessibilityLabel(s.overdueTotal)} gecikmiş` : ''}`}
        accessibilityHint="Finans ekranını açar"
        onPress={() => router.navigate('/finance')}
        style={({ pressed }) => ({ padding: space[4], gap: 2, backgroundColor: pressed ? colors.surface2 : 'transparent' })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppText variant="subhead" weight="medium" tone="secondary">
            Bekleyen tahsilat
          </AppText>
          <Icon name="chevron-right" size={16} color={colors.text3} />
        </View>
        <AmountText kurus={s.receivablesTotal} size={40} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space[3], rowGap: 2 }}>
          <AppText variant="subhead" tone="secondary">
            {s.receivablesCount ? `${s.receivablesCount} işte` : 'Onaylı işlerde borç yok'}
          </AppText>
          {s.overdueTotal > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="alert-triangle" size={14} color={colors.dangerText} />
              <AppText variant="subhead" weight="semibold" tone="danger" tabular>
                {formatMoney(s.overdueTotal)} gecikmiş
              </AppText>
            </View>
          ) : null}
        </View>
      </Pressable>
      <View style={[{ height: StyleSheet.hairlineWidth }, divider]} />
      <View style={{ flexDirection: 'row' }}>
        <Counter value={s.todayJobs} label="Bugün" onPress={() => router.navigate({ pathname: '/jobs', params: { filter: 'today', at: String(Date.now()) } })} />
        <View style={[{ width: StyleSheet.hairlineWidth }, divider]} />
        <Counter value={s.activeJobs} label="Aktif iş" onPress={() => router.navigate({ pathname: '/jobs', params: { filter: 'active', at: String(Date.now()) } })} />
        <View style={[{ width: StyleSheet.hairlineWidth }, divider]} />
        <Counter value={s.lateJobs} label="Geciken" danger onPress={() => router.navigate({ pathname: '/jobs', params: { filter: 'late', at: String(Date.now()) } })} />
      </View>
    </View>
  );
}
