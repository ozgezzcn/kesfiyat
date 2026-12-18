import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import type { JobFinance } from '../../domain/payments/payments';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

export function MoneyLine({ label, sub, kurus, tone, strong }: { label: string; sub?: string; kurus: number; tone?: 'default' | 'secondary' | 'primary' | 'danger' | 'warning'; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[3] }}>
      <View style={{ flexShrink: 1 }}>
        <AppText variant={strong ? 'body' : 'subhead'} weight={strong ? 'semibold' : 'regular'} tone={strong ? 'default' : 'secondary'}>
          {label}
        </AppText>
        {sub ? (
          <AppText variant="caption" tone="tertiary">
            {sub}
          </AppText>
        ) : null}
      </View>
      {/* Tutar kısaltılmaz: etiket satır kırar */}
      <View style={{ flexShrink: 0 }}>
        <AmountText kurus={kurus} size={strong ? 20 : 15} tone={tone ?? (strong ? 'default' : 'secondary')} minimumScale={1} label={label} />
      </View>
    </View>
  );
}

/**
 * İşin bakiye özeti (tahsilat, iade ve iptal formlarında aynı). Değerler domain'den gelir; burada hesap yok.
 * Talep edilen kapora teklif koşuludur, tahsilat değildir.
 */
export function BalanceLines({ f }: { f: JobFinance }) {
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: space[4], gap: space[2] }}>
      <MoneyLine label="Onaylı teklif toplamı" sub="KDV dahil" kurus={f.total} />
      {f.depositRequested > 0 ? <MoneyLine label="Talep edilen kapora" sub="Teklif koşulu · tahsilat değil" kurus={f.depositRequested} /> : null}
      <MoneyLine label="Gerçekleşen net tahsilat" sub={f.refunded > 0 ? 'İadeler düşülmüş' : undefined} kurus={f.netCollected} tone="primary" />
      <View style={{ height: 1, backgroundColor: colors.divider }} />
      {f.overpayment > 0 ? <MoneyLine label="Fazla ödeme" sub="Müşteriye iade veya mahsup edilmeli" kurus={f.overpayment} tone="warning" strong /> : <MoneyLine label="Kalan borç" kurus={f.remaining} strong />}
    </View>
  );
}
