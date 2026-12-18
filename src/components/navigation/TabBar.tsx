import { router } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, View } from 'react-native';

import { fonts, hit, layout } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from '../ui/AppText';
import { Icon, type IconName } from '../ui/Icon';

const TABS: Record<string, { label: string; icon: IconName }> = {
  index: { label: 'Ana Sayfa', icon: 'home' },
  jobs: { label: 'İşler', icon: 'briefcase' },
  customers: { label: 'Müşteriler', icon: 'users' },
  finance: { label: 'Finans', icon: 'pie-chart' },
};

/**
 * Ana Sayfa · İşler · [+] · Müşteriler · Finans.
 * Detay/form/editör ekranları kök Stack'te sekmelerin DIŞINDA açılır → bu çubuk orada hiç render edilmez.
 */
export function TabBar({ state, navigateToTab, insets }: BottomTabBarProps) {
  const { colors } = useTheme();
  const routes = state.routes.filter((r) => r.name in TABS);
  const renderTab = (route: (typeof routes)[number]) => {
    const meta = TABS[route.name];
    const focused = state.routes[state.index]?.key === route.key;
    const color = focused ? colors.primaryText : colors.text2;
    return (
      <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={meta.label} accessibilityState={{ selected: focused }} onPress={() => navigateToTab(route.key)} style={styles.tab}>
        <Icon name={meta.icon} size={22} color={color} />
        <AppText numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontFamily: focused ? fonts.semibold : fonts.medium, fontSize: 11, lineHeight: 14, color }}>
          {meta.label}
        </AppText>
      </Pressable>
    );
  };
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom, backgroundColor: colors.surface, borderTopColor: colors.border }]}>
      {routes.slice(0, 2).map(renderTab)}
      <View style={styles.tab}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yeni oluştur"
          onPress={() => router.push('/new')}
          style={({ pressed }) => [styles.plus, { backgroundColor: pressed ? colors.primaryPress : colors.primary }]}
        >
          <Icon name="plus" size={28} color={colors.onPrimary} />
        </Pressable>
      </View>
      {routes.slice(2).map(renderTab)}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, minHeight: layout.tabbar, minWidth: hit.min, alignItems: 'center', justifyContent: 'center', gap: 2 },
  plus: { width: hit.lg, height: hit.lg, borderRadius: hit.lg / 2, alignItems: 'center', justifyContent: 'center' },
});
