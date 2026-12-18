import type { ReactNode } from 'react';
import { View } from 'react-native';

import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space[8], paddingHorizontal: space[4], gap: space[2] }}>
      <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center', marginBottom: space[1] }}>
        <Icon name={icon} size={24} color={colors.text2} />
      </View>
      <AppText variant="body" weight="semibold" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="subhead" tone="secondary" style={{ textAlign: 'center' }}>
          {body}
        </AppText>
      ) : null}
      {action ? <View style={{ marginTop: space[3], alignSelf: 'stretch' }}>{action}</View> : null}
    </View>
  );
}
