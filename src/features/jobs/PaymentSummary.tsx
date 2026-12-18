import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Separator } from '../../components/ui/ListGroup';
import type { FinanceEntry } from '../../database/repositories/finance';
import type { PaymentListRow } from '../../database/repositories/views';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { PaymentRow } from '../finance/rows';

function Line({ title, sub, kurus, tone }: { title: string; sub?: string; kurus: number; tone?: 'default' | 'secondary' | 'primary' | 'danger' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space[3], paddingVertical: space[3] }}>
      <View style={{ flex: 1 }}>
        <AppText weight="semibold">{title}</AppText>
        {sub ? (
          <AppText variant="subhead" tone="secondary">
            {sub}
          </AppText>
        ) : null}
      </View>
      <View style={{ flexShrink: 0, maxWidth: '55%' }}>
        <AmountText kurus={kurus} size={17} tone={tone} minimumScale={0.7} />
      </View>
    </View>
  );
}

/**
 * Ödeme özeti (hesap domain'de; burada yalnızca gösterim). Bakiye yalnızca onaylı tekliften doğar;
 * gönderilmiş teklif "onay bekliyor" olarak ayrı yazılır. Kapora talebi tahsilat değildir.
 */
export function PaymentSummary({ f, payments, year }: { f: FinanceEntry; payments: PaymentListRow[]; year: number }) {
  const { colors } = useTheme();
  const fin = f.finance;
  const ratio = fin.approved && fin.total > 0 ? Math.min(1, Math.max(0, fin.netCollected / fin.total)) : 0;
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, paddingHorizontal: space[4], paddingVertical: space[1] }}>
      {fin.approved ? (
        <>
          <Line title="Genel toplam" sub="Onaylı teklif · KDV dahil" kurus={fin.total} />
          <Separator inset={0} />
          {fin.depositRequested > 0 ? (
            <>
              <Line title="Talep edilen kapora" sub="Teklif koşulu · tahsilat değil" kurus={fin.depositRequested} tone="secondary" />
              <Separator inset={0} />
            </>
          ) : null}
          <Line title="Alınan" sub="Gerçekleşen tahsilat" kurus={fin.netCollected} tone="primary" />
          <Separator inset={0} />
          <View style={{ paddingVertical: space[3], gap: space[3] }}>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.surface3, overflow: 'hidden' }}>
              <View style={{ width: `${ratio * 100}%`, height: 8, borderRadius: 4, backgroundColor: colors.primary }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
              <AppText weight="semibold" style={{ flex: 1 }}>
                {fin.overpayment > 0 ? 'Fazla ödeme' : 'Kalan'}
              </AppText>
              <View style={{ flexShrink: 1 }}>
                <AmountText kurus={fin.overpayment > 0 ? fin.overpayment : fin.remaining} size={30} label={fin.overpayment > 0 ? 'Fazla ödeme' : 'Kalan'} tone={fin.overpayment > 0 ? 'warning' : 'default'} />
              </View>
            </View>
          </View>
        </>
      ) : (
        <View style={{ paddingVertical: space[3], gap: space[1] }}>
          <AppText weight="semibold">Onaylı teklif yok</AppText>
          <AppText variant="subhead" tone="secondary">
            {f.potential > 0 ? 'Gönderilen teklif onay bekliyor; onaylanana kadar alacak oluşmaz.' : 'Bakiye, teklif onaylandığında oluşur.'}
          </AppText>
          {f.potential > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: space[1] }}>
              <AmountText kurus={f.potential} size={20} tone="secondary" />
              <AppText variant="subhead" tone="secondary">
                teklif
              </AppText>
            </View>
          ) : null}
          {fin.netCollected > 0 ? (
            <AppText variant="subhead" tone="warning">
              Teklifsiz alınan avans kayıtlı.
            </AppText>
          ) : null}
        </View>
      )}
      {payments.length ? (
        <>
          <Separator inset={0} />
          <AppText variant="subhead" weight="medium" tone="secondary" style={{ paddingTop: space[3] }}>
            Tahsilatlar · {payments.length}
          </AppText>
          <View style={{ marginHorizontal: -space[4] }}>
            {payments.map((p) => (
              <PaymentRow key={p.id} p={p} year={year} />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}
