import type { ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';

import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon } from './Icon';

export interface NoticeProps {
  tone: 'warning' | 'danger' | 'info' | 'success';
  title: string;
  body?: string;
  children?: ReactNode;
  onLayout?: (e: LayoutChangeEvent) => void;
  testID?: string;
}

/**
 * Bilgi / uyarı kutusu. Uyarı ve tehlike tonunda ekran okuyucuya duyurulur (role=alert; tehlike: assertive).
 */
export function Notice({ tone, title, body, children, onLayout, testID }: NoticeProps) {
  const { colors } = useTheme();
  const bg = tone === 'danger' ? colors.dangerSoft : tone === 'warning' ? colors.warningSoft : tone === 'success' ? colors.primarySoft : colors.surface2;
  const fg = tone === 'danger' ? 'danger' : tone === 'warning' ? 'warning' : tone === 'success' ? 'primary' : 'secondary';
  const iconColor = { danger: colors.dangerText, warning: colors.warningText, success: colors.primaryText, info: colors.text2 }[tone];
  return (
    <View
      onLayout={onLayout}
      testID={testID ?? (tone === 'danger' || tone === 'warning' ? 'critical-alert' : undefined)}
      accessibilityRole={tone === 'info' ? undefined : 'alert'}
      accessibilityLiveRegion={tone === 'danger' ? 'assertive' : 'polite'}
      style={{ backgroundColor: bg, borderRadius: radius.md, padding: space[4], gap: space[2] }}
    >
      <View style={{ flexDirection: 'row', gap: space[2], alignItems: 'flex-start' }}>
        <Icon name={tone === 'info' ? 'info' : tone === 'success' ? 'check-circle' : 'alert-triangle'} size={18} color={iconColor} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="subhead" weight="semibold" tone={fg}>
            {title}
          </AppText>
          {body ? (
            <AppText variant="footnote" tone={fg}>
              {body}
            </AppText>
          ) : null}
        </View>
      </View>
      {children}
    </View>
  );
}
