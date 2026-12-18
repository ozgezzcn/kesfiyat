import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Card } from '../../components/ui/Card';
import type { DashboardSummary } from '../../database/repositories/finance';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

function Row({ label, kurus, tone, sub }: { label: string; kurus: number; tone?: 'warning' | 'secondary'; sub?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3], minHeight: 44 }}>
      <View style={{ flexShrink: 1 }}>
        <AppText variant="subhead" tone="secondary">
          {label}
        </AppText>
        {sub ? (
          <AppText variant="footnote" tone="tertiary">
            {sub}
          </AppText>
        ) : null}
      </View>
      <View style={{ flexShrink: 0, maxWidth: '60%' }}>
        <AmountText kurus={kurus} size={17} tone={tone ?? 'default'} label={label} />
      </View>
    </View>
  );
}

/**
 * Finansal özet. Değerler hesaplanmaz, domain + SQLite'tan gelen özetten gösterilir.
 * "Onay bekleyen teklif" alacak değildir; ayrı ve açıkça etiketlenir (F7).
 */
export function FinancialSummary({ s }: { s: DashboardSummary }) {
  const { colors } = useTheme();
  return (
    <Card>
      <AppText variant="subhead" weight="medium" tone="secondary">
        Bekleyen tahsilat
      </AppText>
      <AmountText kurus={s.receivablesTotal} size={36} label="Bekleyen tahsilat" />
      <AppText variant="footnote" tone="tertiary">
        {s.receivablesCount ? `${s.receivablesCount} onaylı işte kalan borç` : 'Onaylı işlerde kalan borç yok'}
      </AppText>
      <View style={{ height: 1, backgroundColor: colors.divider, marginVertical: space[3] }} />
      <Row label="Gecikmiş tahsilat" kurus={s.overdueTotal} tone={s.overdueTotal > 0 ? 'warning' : 'secondary'} sub={s.overdueCount ? `${s.overdueCount} iş · ödeme vadesi geçmiş` : 'Ödeme vadesi geçmiş alacak yok'} />
      <Row label="Bu ay tahsil edilen" kurus={s.monthCollected} sub="Bu ay alınan − bu ay yapılan iadeler · iptaller sayılmaz" />
      <Row label="Onay bekleyen teklifler" kurus={s.potentialTotal} tone="secondary" sub="Alacak değil · müşteri onayı bekleniyor" />
    </Card>
  );
}
