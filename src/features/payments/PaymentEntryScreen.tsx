/**
 * Tüm "Tahsilat al" girişleri buraya gelir (ana sayfa, +, Finans, iş/müşteri detayı, onaylı teklif).
 * - İş biliniyorsa doğrudan form açılır (tekrar seçtirilmez).
 * - Müşteri biliniyorsa: tek borçlu işi varsa doğrudan form; birden fazlaysa doğru iş seçtirilir.
 * - Hiçbiri yoksa: borcu olan (onaylı teklifli) işler listelenir. Onaylı teklif yoksa alacak yaratılmaz.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { Icon } from '../../components/ui/Icon';
import { ListGroup, ListRow } from '../../components/ui/ListGroup';
import { financeOverview, type ReceivableItem } from '../../database/repositories/finance';
import { getPaymentFormData, type PaymentFormData } from '../../database/repositories/payments';
import { useDbQuery } from '../../database/useDbQuery';
import { toDayKey } from '../../domain/dates/dates';
import { moneyAccessibilityLabel } from '../../domain/money/money';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { PaymentForm } from './PaymentForm';

type Entry = { kind: 'form'; data: PaymentFormData | null } | { kind: 'pick'; list: ReceivableItem[] };

function PickRow({ r, onPress }: { r: ReceivableItem; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <ListRow onPress={onPress} accessibilityLabel={`${r.customerName}, ${r.jobTitle}, kalan ${moneyAccessibilityLabel(r.remaining)}${r.paymentLateDays ? `, ${r.paymentLateDays} gün gecikmiş` : ''}`} accessibilityHint="Bu iş için tahsilat formunu açar">
      <View style={{ flex: 1, gap: 2 }}>
        <AppText weight="semibold" numberOfLines={2}>
          {r.customerName}
        </AppText>
        <AppText variant="subhead" tone="secondary" numberOfLines={2}>
          {`${r.jobTitle} · ${r.jobNo}`}
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space[2], rowGap: 4, marginTop: 2 }}>
          {r.paymentLateDays > 0 ? <Badge label={`${r.paymentLateDays} gün gecikmiş`} tone="danger" icon="alert-triangle" /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, marginLeft: 'auto' }}>
            <AmountText kurus={r.remaining} size={17} minimumScale={1} tone={r.paymentLateDays > 0 ? 'danger' : 'default'} />
            <AppText variant="footnote" tone="secondary">
              kalan
            </AppText>
          </View>
        </View>
      </View>
      <Icon name="chevron-right" size={18} color={colors.text3} />
    </ListRow>
  );
}

export function PaymentEntryScreen({ jobId, customerId, refundOf }: { jobId?: string; customerId?: string; refundOf?: string }) {
  const today = toDayKey(new Date());
  const [picked, setPicked] = useState<string | null>(jobId ?? null);
  const [reload, setReload] = useState(0);
  const q = useDbQuery<Entry>(async (ctx) => {
    if (picked) return { kind: 'form', data: await getPaymentFormData(ctx, picked) };
    const o = await financeOverview(ctx, today);
    const list = o.receivables.filter((r) => !customerId || r.customerId === customerId);
    if (customerId && list.length === 1) return { kind: 'form', data: await getPaymentFormData(ctx, list[0].jobId) };
    return { kind: 'pick', list };
  }, `payentry:${picked}:${customerId}:${today}:${reload}`);

  if (q.status === 'ready' && q.data.kind === 'form' && q.data.data) {
    return <PaymentForm key={q.data.data.job.id} data={q.data.data} today={today} onReload={() => setReload((n) => n + 1)} initialRefundOf={refundOf} />;
  }
  const list = q.status === 'ready' && q.data.kind === 'pick' ? q.data.list : [];
  return (
    <FormLayout nav={<NavBar title="Tahsilat al" />} keyboard={false}>
      {q.status === 'error' ? <EmptyState icon="alert-circle" title="Okunamadı" body={q.message} /> : null}
      {q.status === 'ready' && q.data.kind === 'form' ? <EmptyState icon="alert-circle" title="İş bulunamadı" /> : null}
      {q.status === 'ready' && q.data.kind === 'pick' ? (
        list.length ? (
          <>
            <View style={{ gap: 2 }}>
              <AppText variant="title3" weight="bold" accessibilityRole="header">
                Hangi iş için?
              </AppText>
              <AppText variant="subhead" tone="secondary">
                {customerId ? 'Bu müşterinin borcu olan birden fazla işi var.' : 'Onaylı teklifi olan ve kalan borcu bulunan işler. En çok geciken üstte.'}
              </AppText>
            </View>
            <ListGroup inset={space[4]}>
              {list.map((r) => (
                <PickRow key={r.jobId} r={r} onPress={() => setPicked(r.jobId)} />
              ))}
            </ListGroup>
          </>
        ) : (
          <EmptyState
            icon="check-circle"
            title="Tahsil edilecek borç yok"
            body="Alacak yalnızca onaylı tekliften doğar. Onaylı teklifi olup kalan borcu bulunan iş yok."
            action={<Button variant="secondary" label="İşlere git" icon="briefcase" onPress={() => router.navigate('/jobs')} />}
          />
        )
      ) : null}
    </FormLayout>
  );
}
