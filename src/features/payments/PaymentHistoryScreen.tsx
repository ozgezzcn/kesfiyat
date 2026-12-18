/**
 * Tahsilat geçmişi: tüm hareketler (tahsilat, iade, iptal edilenler) aylara göre. Ay toplamı Finans'taki
 * "Bu ay tahsil edilen" ile aynı kuraldır (monthNetCollected): iptaller sayılmaz, iadeler düşülür.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { ListGroup } from '../../components/ui/ListGroup';
import { paymentHistoryPage, type PaymentHistoryRow } from '../../database/repositories/payments';
import { useDbQuery } from '../../database/useDbQuery';
import { MONTHS_TR } from '../../domain/dates/dates';
import { space } from '../../theme/tokens';
import { PaymentRow } from '../finance/rows';

/** İlk açılışta ve her “daha eski” dokunuşunda okunan satır sayısı */
const PAGE = 300;

function monthTitle(month: string) {
  return `${MONTHS_TR[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

export function PaymentHistoryScreen() {
  const year = new Date().getFullYear();
  const [limit, setLimit] = useState(PAGE);
  const q = useDbQuery((ctx) => paymentHistoryPage(ctx, limit), `payment-history:${limit}`);
  // Anahtar değişince (daha fazla) önceki sayfa yenisi gelene kadar ekranda kalır (useDbQuery)
  const page = q.status === 'ready' ? q.data : null;
  const rows = page?.rows ?? [];
  const months: { month: string; rows: PaymentHistoryRow[] }[] = [];
  for (const r of rows) {
    const m = r.payment_day.slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.month === m) last.rows.push(r);
    else months.push({ month: m, rows: [r] });
  }
  return (
    <FormLayout nav={<NavBar title="Tahsilat geçmişi" />} keyboard={false}>
      <AppText variant="footnote" tone="tertiary">
        Ay toplamı: o ay alınan tahsilatlar − o ay yapılan iadeler. İptal edilen kayıtlar sayılmaz ama listede üstü çizili kalır.
      </AppText>
      {q.status === 'ready' && rows.length === 0 ? <EmptyState icon="credit-card" title="Henüz tahsilat yok" body="Tahsilatlar onaylı teklifi olan işlerden alınır." /> : null}
      {months.map((m) => (
        <View key={m.month} style={{ gap: space[2] }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space[3] }}>
            <AppText variant="title3" weight="bold" accessibilityRole="header">
              {monthTitle(m.month)}
            </AppText>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, flexShrink: 0 }}>
              <AppText variant="footnote" tone="secondary">
                net
              </AppText>
              <AmountText kurus={page?.monthNet[m.month] ?? 0} size={17} minimumScale={1} label={`${monthTitle(m.month)} net tahsilat`} />
            </View>
          </View>
          <ListGroup inset={space[4] + 40 + space[3]}>
            {m.rows.map((r) => (
              <PaymentRow key={r.id} p={{ ...r, job_title: `${r.customer_name} · ${r.job_title}` }} showJob year={year} />
            ))}
          </ListGroup>
        </View>
      ))}
      {page?.hasMore ? (
        <Button variant="secondary" label="Daha eski kayıtları göster" icon="chevron-down" onPress={() => setLimit((n) => n + PAGE)} />
      ) : null}
    </FormLayout>
  );
}
