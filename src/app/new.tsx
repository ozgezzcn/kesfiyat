import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components/ui/AppText';
import { Icon, type IconName } from '../components/ui/Icon';
import { usePreferences } from '../store/preferences';
import { hit, radius, space } from '../theme/tokens';
import { useTheme } from '../theme/useTheme';
import { goBack } from '../navigation/goBack';

interface Item {
  icon: IconName;
  label: string;
  sub: string;
  href?: '/job/new' | '/customer/new' | '/photo/pick-job' | '/payment/new';
  soon?: string;
}

const ITEMS: Item[] = [
  { icon: 'briefcase', label: 'Yeni iş', sub: 'Müşteri seç, başlık ve termin gir', href: '/job/new' },
  { icon: 'user-plus', label: 'Yeni müşteri', sub: 'Yalnızca adla bile eklenebilir', href: '/customer/new' },
  { icon: 'camera', label: 'Fotoğraf çek ve ölç', sub: 'Önce işi seçin, sonra fotoğraf ekleyin', href: '/photo/pick-job' },
  { icon: 'credit-card', label: 'Tahsilat kaydet', sub: 'Borcu olan işi seçin, tutarı girin', href: '/payment/new' },
];

/**
 * Merkez "+" sayfası: içerik yüksekliğinde yerel sayfa (aşağı kaydırarak veya arka plana dokunarak kapanır).
 * Seçim sonrası sayfa kapanır ve form açılır; formdan dönüldüğünde sayfa tekrar görünmez.
 */
export default function NewSheet() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const showToast = usePreferences((s) => s.showToast);
  const pick = (it: Item) => {
    goBack();
    if (it.href) router.push(it.href);
    else if (it.soon) showToast({ text: it.soon });
  };
  return (
    <View style={{ backgroundColor: colors.surface, paddingTop: space[5], paddingHorizontal: space[4], paddingBottom: Math.max(insets.bottom, space[4]), gap: space[2] }}>
      <AppText variant="title3" weight="bold" accessibilityRole="header" style={{ paddingHorizontal: space[1], marginBottom: space[1] }}>
        Yeni oluştur
      </AppText>
      {ITEMS.map((it) => (
        <Pressable
          key={it.label}
          accessibilityRole="button"
          accessibilityLabel={it.soon ? `${it.label}, yakında` : it.label}
          onPress={() => pick(it)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.lg + 8, paddingHorizontal: space[2], borderRadius: radius.md, backgroundColor: pressed ? colors.surface2 : 'transparent' })}
        >
          <View style={{ width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: it.soon ? colors.surface2 : colors.primarySoft }}>
            <Icon name={it.icon} size={21} color={it.soon ? colors.text2 : colors.primaryText} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText weight="semibold" tone={it.soon ? 'secondary' : 'default'}>
              {it.label}
            </AppText>
            <AppText variant="footnote" tone="tertiary" numberOfLines={1}>
              {it.sub}
            </AppText>
          </View>
          {it.soon ? null : <Icon name="chevron-right" size={18} color={colors.text3} />}
        </Pressable>
      ))}
    </View>
  );
}
