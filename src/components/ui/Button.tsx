import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  disabled?: boolean;
  /** Çift dokunmayı engellemek için çağıran taraf işlem sürerken true verir */
  loading?: boolean;
  size?: 'md' | 'lg';
  accessibilityHint?: string;
}

export function Button({ label, onPress, variant = 'primary', icon, disabled, loading, size = 'md', accessibilityHint }: ButtonProps) {
  const { colors } = useTheme();
  const inactive = disabled || loading;
  const palette = {
    primary: { bg: colors.primary, press: colors.primaryPress, fg: colors.onPrimary, border: colors.primary },
    secondary: { bg: colors.surface, press: colors.surface2, fg: colors.text, border: colors.borderStrong },
    ghost: { bg: 'transparent', press: colors.surface2, fg: colors.primaryText, border: 'transparent' },
    danger: { bg: colors.dangerSoft, press: colors.dangerSoft, fg: colors.dangerText, border: colors.dangerSoft },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { minHeight: size === 'lg' ? hit.lg : hit.min, backgroundColor: pressed ? palette.press : palette.bg, borderColor: palette.border, opacity: disabled ? 0.45 : 1 },
      ]}
    >
      <View style={styles.row}>
        {loading ? <ActivityIndicator color={palette.fg} /> : icon ? <Icon name={icon} size={20} color={palette.fg} /> : null}
        <AppText variant="body" weight="semibold" style={{ color: palette.fg }} numberOfLines={1}>
          {label}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space[5], justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[2] },
});
