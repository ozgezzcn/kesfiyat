import { memo } from 'react';
import { Pressable, View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Avatar } from '../../components/ui/Avatar';
import { Icon, type IconName } from '../../components/ui/Icon';
import type { CustomerSummary } from '../../database/repositories/views';
import { whatsappUrl } from '../../domain/customers/customers';
import { moneyAccessibilityLabel } from '../../domain/money/money';
import { hit, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { callPhone, openWhatsApp } from '../contact/contactActions';

function RoundAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={2}
      style={({ pressed }) => ({ width: 44, height: 44, minWidth: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.surface3 : colors.primarySoft })}
    >
      <Icon name={icon} size={19} color={colors.primaryText} />
    </Pressable>
  );
}

/**
 * Müşteri satırı. Satırın ana bölümüne dokunmak detayı açar; Ara / WhatsApp düğmeleri KARDEŞ dokunma
 * hedefleridir (iç içe düğme yok: web'de geçersiz HTML, ekran okuyucuda iç içe eylem sorunu). Telefonu olmayan müşteride düğmeler gösterilmez.
 * Tutar asla kısaltılmaz; durum metni sığmazsa alt satıra geçer. İlçe ve aktif iş sayısı ayrı öğelerdir: dar ekranda
 * (320 pt) "Ataşehir · 1 a…" gibi anlamsız kesilme yerine aktif iş bilgisi alt satıra geçer.
 */
export const CustomerRow = memo(function CustomerRow({ c, onPress }: { c: CustomerSummary; onPress: (id: string) => void }) {
  const hasPhone = !!c.phone.trim();
  const hasWa = hasPhone && !!whatsappUrl(c.phone);
  const a11y = [c.name, c.district, c.activeJobs ? `${c.activeJobs} aktif iş` : null, c.openBalance > 0 ? `açık bakiye ${moneyAccessibilityLabel(c.openBalance)}` : null, c.hasOverdue ? 'gecikmiş ödeme var' : null]
    .filter(Boolean)
    .join(', ');
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: space[3], minHeight: 56 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        accessibilityHint="Müşteri detayını açar"
        onPress={() => onPress(c.id)}
        style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3], paddingLeft: space[4], paddingRight: space[2], paddingVertical: space[3], backgroundColor: pressed ? colors.surface2 : 'transparent' })}
      >
      <Avatar name={c.name} type={c.type} />
      <View style={{ flex: 1, gap: 1 }}>
        <AppText variant="body" weight="semibold" numberOfLines={2}>
          {c.name}
        </AppText>
        {c.district || c.activeJobs ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space[2], rowGap: 0 }}>
            {c.district ? (
              <AppText variant="subhead" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
                {c.district}
              </AppText>
            ) : null}
            {c.activeJobs ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <Icon name="briefcase" size={12} color={colors.text3} />
                <AppText variant="subhead" tone="secondary" numberOfLines={1}>
                  {`${c.activeJobs} aktif iş`}
                </AppText>
              </View>
            ) : null}
          </View>
        ) : null}
        {c.openBalance > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 4 }}>
            <View style={{ flexShrink: 0 }}>
              <AmountText kurus={c.openBalance} size={15} tone={c.hasOverdue ? 'danger' : 'secondary'} minimumScale={1} />
            </View>
            <AppText variant="subhead" tone={c.hasOverdue ? 'danger' : 'secondary'}>
              {c.hasOverdue ? 'açık · gecikmiş' : 'açık'}
            </AppText>
          </View>
        ) : null}
      </View>
      </Pressable>
      {hasPhone ? (
        <View style={{ flexDirection: 'row', gap: space[2], minHeight: hit.min, alignItems: 'center' }}>
          <RoundAction icon="phone" label={`${c.name} ara`} onPress={() => callPhone(c.phone)} />
          {hasWa ? <RoundAction icon="message-circle" label={`${c.name} WhatsApp`} onPress={() => openWhatsApp(c.phone)} /> : null}
        </View>
      ) : null}
    </View>
  );
});
