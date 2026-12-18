import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Icon, type IconName } from '../../components/ui/Icon';
import type { ReceivableItem } from '../../database/repositories/finance';
import { whatsappUrl } from '../../domain/customers/customers';
import { formatDayMonth } from '../../domain/dates/dates';
import { moneyAccessibilityLabel } from '../../domain/money/money';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { callPhone, openWhatsApp } from '../contact/contactActions';

/** Ödeme vadesi metni. İş teslim gecikmesi DEĞİL; yalnızca ödeme vadesi. */
export function dueLabel(r: Pick<ReceivableItem, 'due' | 'paymentDueDay' | 'paymentLateDays'>, year: number): string {
  switch (r.due) {
    case 'overdue':
      return `Ödeme ${r.paymentLateDays} gün gecikti`;
    case 'today':
      return 'Bugün vadeli';
    case 'soon':
    case 'later':
      return `Vade ${formatDayMonth(r.paymentDueDay ?? '', year)}`;
    case 'none':
      return 'Vade yok';
  }
}

function Round({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ width: hit.min, height: hit.min, borderRadius: hit.min / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.surface3 : colors.surface2 })}
    >
      <Icon name={icon} size={18} color={colors.primaryText} />
    </Pressable>
  );
}

/**
 * "Kimden ne alacağım?" satırı: müşteri, iş, kalan, vade/gecikme; Tahsil et + Ara + WhatsApp kardeş dokunma hedefleri.
 * Satırın ana bölümüne dokunmak da tahsilat formunu açar. Tutar kısaltılmaz.
 */
export const ReceivableRow = memo(function ReceivableRow({ r, year, compact }: { r: ReceivableItem; year: number; compact?: boolean }) {
  const { colors } = useTheme();
  const late = r.due === 'overdue';
  const collect = () => router.push({ pathname: '/payment/new', params: { jobId: r.jobId } });
  const phone = r.customerPhone.trim();
  const due = dueLabel(r, year);
  return (
    <View style={{ paddingVertical: space[3], paddingHorizontal: space[4], gap: space[2] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${r.customerName}, ${r.jobTitle}, kalan ${moneyAccessibilityLabel(r.remaining)}, ${due}`}
        accessibilityHint="Bu iş için tahsilat formunu açar"
        onPress={collect}
        style={({ pressed }) => ({ gap: 2, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: space[3], rowGap: 2 }}>
          <AppText weight="semibold" numberOfLines={2} style={{ flexShrink: 1 }}>
            {r.customerName}
          </AppText>
          <View style={{ marginLeft: 'auto', flexShrink: 0 }}>
            <AmountText kurus={r.remaining} size={17} minimumScale={1} tone={late ? 'danger' : 'default'} label="Kalan" />
          </View>
        </View>
        {compact ? null : (
          <AppText variant="subhead" tone="secondary" numberOfLines={2}>
            {`${r.jobTitle} · ${r.jobNo}`}
          </AppText>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name={late ? 'alert-triangle' : 'calendar'} size={13} color={late ? colors.dangerText : colors.text3} />
          <AppText variant="footnote" weight={late ? 'semibold' : 'regular'} tone={late ? 'danger' : 'secondary'}>
            {due}
          </AppText>
        </View>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${r.customerName} için tahsil et`}
          onPress={collect}
          style={({ pressed }) => ({ flex: 1, minHeight: hit.min, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: radius.md, backgroundColor: pressed ? colors.primaryPress : colors.primary })}
        >
          <Icon name="credit-card" size={16} color={colors.onPrimary} />
          <AppText variant="subhead" weight="semibold" style={{ color: colors.onPrimary }}>
            Tahsil et
          </AppText>
        </Pressable>
        {phone ? <Round icon="phone" label={`${r.customerName} ara`} onPress={() => callPhone(phone)} /> : null}
        {phone && whatsappUrl(phone) ? <Round icon="message-circle" label={`${r.customerName} WhatsApp`} onPress={() => openWhatsApp(phone)} /> : null}
      </View>
    </View>
  );
});
