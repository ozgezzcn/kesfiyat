import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { IconButton } from './IconButton';
import { goBack } from '../../navigation/goBack';

/** Sekme ekranı başlığı: büyük başlık + alt bilgi + sağda birincil kısa eylem. */
export function LargeHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: space[3], paddingTop: space[3] }}>
      <View style={{ flexShrink: 1 }}>
        <AppText variant="title1" weight="bold" accessibilityRole="header" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="subhead" tone="secondary" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/** Başlıktaki yeşil "+ Ekle" düğmesi */
export function HeaderAction({ label, icon = 'plus', onPress }: { label: string; icon?: IconName; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space[4], borderRadius: radius.md, backgroundColor: pressed ? colors.surface3 : colors.primarySoft })}
    >
      <Icon name={icon} size={20} color={colors.primaryText} />
      <AppText variant="body" weight="semibold" style={{ color: colors.primaryText }} maxFontSizeMultiplier={1.3}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Yığın ekranı üst çubuğu: geri + ortada başlık (isteğe bağlı) + sağ eylemler. */
export function NavBar({ title, onBack, right }: { title?: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: hit.lg, marginHorizontal: -space[2] }}>
      <IconButton icon="chevron-left" label="Geri" onPress={onBack ?? (() => goBack())} />
      <View style={{ flex: 1, alignItems: 'center' }}>
        {title ? (
          <AppText variant="body" weight="semibold" numberOfLines={1} accessibilityRole="header">
            {title}
          </AppText>
        ) : null}
      </View>
      <View style={{ minWidth: hit.min, flexDirection: 'row', justifyContent: 'flex-end' }}>{right}</View>
    </View>
  );
}

export function SectionTitle({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3], marginTop: space[2] }}>
      <AppText variant="title3" weight="bold" accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1 }}>
        {title}
      </AppText>
      {action ?? (meta ? (
        <AppText variant="subhead" tone="secondary">
          {meta}
        </AppText>
      ) : null)}
    </View>
  );
}

export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={12} style={{ minHeight: 32, justifyContent: 'center' }}>
      {({ pressed }) => (
        <AppText variant="subhead" weight="semibold" tone="primary" style={{ opacity: pressed ? 0.6 : 1 }}>
          {label}
        </AppText>
      )}
    </Pressable>
  );
}
