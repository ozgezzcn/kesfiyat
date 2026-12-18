import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Icon, type IconName } from '../../components/ui/Icon';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

interface Action {
  icon: IconName;
  label: string;
  /** Akış henüz yoksa bildirim metni (sahte ekran açılmaz) */
  soon?: string;
  go?: () => void;
}

const ACTIONS: Action[] = [
  { icon: 'briefcase', label: 'Yeni iş', go: () => router.push('/job/new') },
  { icon: 'user-plus', label: 'Müşteri ekle', go: () => router.push('/customer/new') },
  { icon: 'camera', label: 'Fotoğraf / Ölçü', go: () => router.push('/photo/pick-job') },
  { icon: 'credit-card', label: 'Tahsilat al', go: () => router.push('/payment/new') },
];

/** Hızlı eylemler: yeşil tonlu simge yüzeyi + kısa etiket. Hazır olmayanlar "Yakında" ile işaretli. */
export function QuickActions() {
  const { colors } = useTheme();
  const showToast = usePreferences((s) => s.showToast);
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space[2] }}>
      {ACTIONS.map((a) => (
        <Pressable
          key={a.label}
          accessibilityRole="button"
          accessibilityLabel={a.soon ? `${a.label}, yakında` : a.label}
          onPress={() => (a.go ? a.go() : showToast({ text: a.soon ?? '' }))}
          style={{ flex: 1, alignItems: 'center', gap: space[2], minHeight: 96 }}
        >
          {({ pressed }) => (
            <>
              <View style={{ width: 56, height: 56, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.surface3 : a.soon ? colors.surface2 : colors.primarySoft }}>
                <Icon name={a.icon} size={24} color={a.soon ? colors.text2 : colors.primaryText} />
              </View>
              <View style={{ alignItems: 'center' }}>
                <AppText variant="footnote" weight="semibold" numberOfLines={2} style={{ textAlign: 'center' }} maxFontSizeMultiplier={1.3}>
                  {a.label}
                </AppText>
                {a.soon ? (
                  <AppText variant="caption" tone="tertiary" maxFontSizeMultiplier={1.3}>
                    Yakında
                  </AppText>
                ) : null}
              </View>
            </>
          )}
        </Pressable>
      ))}
    </View>
  );
}
