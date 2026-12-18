import { View } from 'react-native';

import { radius, toneColors, type Tone } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

/** Küçük durum etiketi. Metin her zaman yazılır; renk tek başına anlam taşımaz. testID görsel QA'nın rozet kesilmesi kontrolü içindir. */
export function Badge({ label, tone, dot, icon, a11yLabel }: { label: string; tone: Tone; dot?: boolean; icon?: IconName; a11yLabel?: string }) {
  const { colors } = useTheme();
  const t = toneColors(colors, tone);
  return (
    <View
      accessible
      testID="status-badge"
      accessibilityLabel={a11yLabel ?? label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', flexShrink: 1, backgroundColor: t.bg, borderColor: t.border, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: 9, paddingVertical: 2 }}
    >
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.fg }} /> : null}
      {icon ? <Icon name={icon} size={12} color={t.fg} /> : null}
      <AppText variant="footnote" weight="semibold" style={{ color: t.fg, flexShrink: 1 }} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {label}
      </AppText>
    </View>
  );
}
