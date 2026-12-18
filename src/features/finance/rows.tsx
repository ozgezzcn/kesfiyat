import { router } from 'expo-router';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Badge } from '../../components/ui/Badge';
import { Icon } from '../../components/ui/Icon';
import { ListRow } from '../../components/ui/ListGroup';
import type { QuoteSummary } from '../../database/repositories/finance';
import type { PaymentListRow } from '../../database/repositories/views';
import { formatDayMonth } from '../../domain/dates/dates';
import { QUOTE_STATUS_LABEL } from '../../domain/jobs/jobs';
import { PAYMENT_KIND_LABEL, PAYMENT_METHOD_LABEL } from '../../domain/payments/payments';
import { radius, space, type Tone } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

export { PAYMENT_METHOD_LABEL };

function IconTile({ name }: { name: 'dollar-sign' | 'file-text' | 'rotate-ccw' }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={18} color={colors.text2} />
    </View>
  );
}

/**
 * Tahsilat satırı. Dokununca tahsilat detayı (iade / gerekçeli iptal / geçmiş) açılır. İade eksi işaretli;
 * iptal edilen kayıt silinmez, üstü çizili ve gerekçesiyle gösterilir.
 */
export function PaymentRow({ p, showJob, year, onPress }: { p: PaymentListRow; showJob?: boolean; year: number; onPress?: () => void }) {
  const { colors } = useTheme();
  const refund = p.kind === 'iade';
  const voided = p.voided === 1;
  const sub = `${formatDayMonth(p.payment_day, year)} · ${PAYMENT_METHOD_LABEL[p.method]}`;
  return (
    <ListRow
      onPress={onPress ?? (() => router.push({ pathname: '/payment/[id]', params: { id: p.id } }))}
      accessibilityLabel={`${PAYMENT_KIND_LABEL[p.kind]}, ${PAYMENT_METHOD_LABEL[p.method]}, ${formatDayMonth(p.payment_day, year)}${voided ? ', iptal edildi' : ''}`}
      accessibilityHint="Tahsilat detayını açar"
    >
      <IconTile name={refund ? 'rotate-ccw' : 'dollar-sign'} />
      <View style={{ flex: 1, gap: 1 }}>
        <AppText variant="body" weight="semibold" numberOfLines={1} tone={voided ? 'tertiary' : 'default'}>
          {PAYMENT_KIND_LABEL[p.kind]}
        </AppText>
        <AppText variant="subhead" tone="secondary" numberOfLines={2}>
          {sub}
        </AppText>
        {showJob ? (
          <AppText variant="footnote" tone="secondary" numberOfLines={2}>
            {p.job_title}
          </AppText>
        ) : null}
        {voided ? <Badge label={`İptal edildi${p.void_reason ? ` · ${p.void_reason}` : ''}`} tone="outline" /> : null}
      </View>
      <View style={{ flexShrink: 0 }}>
        <AmountText kurus={refund ? -p.amount : p.amount} size={17} tone={voided ? 'tertiary' : refund ? 'danger' : 'default'} minimumScale={1} style={voided ? { textDecorationLine: 'line-through' } : undefined} />
      </View>
      <Icon name="chevron-right" size={18} color={colors.text3} />
    </ListRow>
  );
}

const QUOTE_TONE: Record<QuoteSummary['status'], Tone> = { taslak: 'outline', gonderildi: 'warning', onaylandi: 'primary', reddedildi: 'danger', revize_edildi: 'neutral' };

/** Teklif satırı: dokununca teklif detayı. Onaysız teklif tutarı alacak değildir. */
export function QuoteRow({ q, subtitle }: { q: QuoteSummary; subtitle?: string }) {
  return (
    <ListRow onPress={() => router.push({ pathname: '/quote/[id]', params: { id: q.id } })} accessibilityLabel={`Teklif ${q.no}, ${QUOTE_STATUS_LABEL[q.status]}. Detayı aç`}>
      <IconTile name="file-text" />
      <View style={{ flex: 1, gap: 4 }}>
        {/* Rev. etiketi ayrı öğe: numara kısalsa bile revizyon kesilmez */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: space[2] }}>
          <AppText variant="body" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
            {q.no}
          </AppText>
          {q.revision > 1 ? (
            <AppText variant="subhead" tone="secondary" style={{ flexShrink: 0 }}>
              {`Rev.${q.revision}`}
            </AppText>
          ) : null}
        </View>
        {subtitle ? (
          <AppText variant="subhead" tone="secondary" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
        <Badge label={QUOTE_STATUS_LABEL[q.status]} tone={QUOTE_TONE[q.status]} />
      </View>
      <View style={{ flexShrink: 0, maxWidth: '45%' }}>
        <AmountText kurus={q.total} size={17} tone={q.status === 'onaylandi' ? 'default' : 'secondary'} minimumScale={0.7} />
      </View>
    </ListRow>
  );
}
