import Feather from '@expo/vector-icons/Feather';
import type { ComponentProps } from 'react';

import { iconSize } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

export type IconName = ComponentProps<typeof Feather>['name'];

/** Tek simge seti: Feather (@expo/vector-icons, uygulamaya gömülü, çevrimdışı). */
export function Icon({ name, size = iconSize.lg, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Feather name={name} size={size} color={color ?? colors.text} accessible={false} importantForAccessibility="no" />;
}
