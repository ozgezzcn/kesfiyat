import { View } from 'react-native';

import { initials } from '../../domain/text/search';
import { radius } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon } from './Icon';

/** Bireysel: baş harfler (yuvarlak). Kurumsal: bina simgesi (yuvarlatılmış kare). Dekoratif; ad zaten yazılı. */
export function Avatar({ name, type = 'bireysel', size = 44 }: { name: string; type?: 'bireysel' | 'kurumsal'; size?: number }) {
  const { colors } = useTheme();
  const corp = type === 'kurumsal';
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ width: size, height: size, borderRadius: corp ? radius.sm : size / 2, backgroundColor: corp ? colors.surface2 : colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}
    >
      {corp ? (
        <Icon name="grid" size={Math.round(size * 0.42)} color={colors.text2} />
      ) : (
        <AppText weight="bold" maxFontSizeMultiplier={1} style={{ color: colors.primaryText, fontSize: Math.round(size * 0.36), lineHeight: Math.round(size * 0.46) }}>
          {initials(name)}
        </AppText>
      )}
    </View>
  );
}
