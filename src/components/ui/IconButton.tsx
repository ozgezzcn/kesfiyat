import { Pressable } from 'react-native';

import { hit, radius } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { Icon, type IconName } from './Icon';

/** Yalnızca simgeli düğme: görünür boyut küçük olsa da dokunma alanı en az 48×48 ve erişilebilirlik etiketi zorunlu. */
export function IconButton({ icon, label, onPress, tone = 'default' }: { icon: IconName; label: string; onPress: () => void; tone?: 'default' | 'onDark' }) {
  const { colors } = useTheme();
  const fg = tone === 'onDark' ? colors.editorText : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({ width: hit.min, height: hit.min, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.surface2 : 'transparent' })}
    >
      <Icon name={icon} color={fg} />
    </Pressable>
  );
}
