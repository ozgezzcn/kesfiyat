/**
 * Tahsilat detayı: hareket, iş, bağlı iadeler ve işlem geçmişi. Kayıt değiştirilemez/silinemez;
 * düzeltme = gerekçeli iptal (+ gerekirse yeni kayıt). İade gerçek para çıkışıdır ve ayrı kayıttır.
 */
import { router } from 'expo-router';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { ListGroup } from '../../components/ui/ListGroup';
import { getPaymentDetail, type PaymentRow as PaymentRecord } from '../../database/repositories/payments';
import { useDbQuery } from '../../database/useDbQuery';
import { formatDateLong, toDayKey } from '../../domain/dates/dates';
import { formatMoney } from '../../domain/money/money';
import { PAYMENT_KIND_LABEL, PAYMENT_METHOD_LABEL } from '../../domain/payments/payments';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { PaymentRow } from '../finance/rows';
import { BalanceLines } from './BalanceLines';
import { Notice } from './PaymentForm';

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space[3], paddingVertical: space[2] }}>
      <AppText variant="subhead" tone="secondary">
        {label}
      </AppText>
      <AppText variant="subhead" weight="medium" style={{ flexShrink: 1, textAlign: 'right' }} selectable>
        {value}
      </AppText>
    </View>
  );
}

const timeOf = (iso: string) => {
  const d = new Date(iso);
  return `${formatDateLong(toDayKey(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const asListRow = (p: PaymentRecord, jobTitle: string) => ({ ...p, job_title: jobTitle });

export function PaymentDetailScreen({ id }: { id: string }) {
  const { colors } = useTheme();
  const year = new Date().getFullYear();
  const q = useDbQuery((ctx) => getPaymentDetail(ctx, id), `payment:${id}`);
  if (q.status !== 'ready' || !q.data) {
    return <FormLayout nav={<NavBar title="Tahsilat" />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Kayıt bulunamadı" />}</FormLayout>;
  }
  const { payment: p, job, finance, refunds, refundOf, refundable } = q.data;
  const refund = p.kind === 'iade';
  const voided = p.voided === 1;
  const activeRefunds = refunds.filter((r) => r.voided === 0);
  const history = [
    { at: p.created_at, text: `${refund ? 'İade' : 'Tahsilat'} kaydedildi · ${formatMoney(p.amount)}` },
    ...refunds.map((r) => ({ at: r.created_at, text: `İade · ${formatMoney(r.amount)}${r.voided ? ' (iptal edildi)' : ''}` })),
    ...(voided && p.voided_at ? [{ at: p.voided_at, text: `İptal edildi · ${p.void_reason ?? ''}` }] : []),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));

  return (
    <FormLayout
      keyboard={false}
      nav={<NavBar title={refund ? 'İade' : 'Tahsilat'} />}
      footer={
        voided ? undefined : (
          <>
            {!refund && refundable > 0 ? (
              <View style={{ flex: 1 }}>
                <Button label="İade oluştur" icon="rotate-ccw" variant="secondary" size="lg" onPress={() => router.push({ pathname: '/payment/new', params: { jobId: job.id, refundOf: p.id } })} />
              </View>
            ) : null}
            <View style={{ flex: 1 }}>
              <Button label="İptal et" icon="x-circle" variant="secondary" size="lg" onPress={() => router.push({ pathname: '/payment/[id]/void', params: { id: p.id } })} />
            </View>
          </>
        )
      }
    >
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: space[4], gap: space[2] }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2], alignItems: 'center' }}>
          <Badge label={PAYMENT_KIND_LABEL[p.kind]} tone={refund ? 'danger' : 'primary'} />
          {voided ? <Badge label="İptal edildi" tone="outline" icon="x-circle" /> : <Badge label="Geçerli" tone="neutral" />}
        </View>
        <AmountText kurus={refund ? -p.amount : p.amount} size={34} tone={voided ? 'tertiary' : refund ? 'danger' : 'default'} style={voided ? { textDecorationLine: 'line-through' } : undefined} label={refund ? 'İade tutarı' : 'Tahsilat tutarı'} />
        <Info label="Ödeme yöntemi" value={PAYMENT_METHOD_LABEL[p.method]} />
        <Info label="İşlem tarihi" value={formatDateLong(p.payment_day)} />
        <Info label="Müşteri" value={job.customer_name} />
        <Info label="İş" value={`${job.title} · ${job.no}`} />
        {p.note ? <Info label="Not" value={p.note} /> : null}
        {!refund && !voided ? <Info label="İade edilebilir" value={formatMoney(refundable)} /> : null}
      </View>

      {voided ? <Notice tone="info" title="Bu kayıt iptal edildi" body={`Gerekçe: ${p.void_reason ?? '—'}. İptal edilen kayıt bakiyeye sayılmaz ve silinmez.`} /> : null}
      {!voided && activeRefunds.length > 0 ? <Notice tone="info" title="Bu tahsilattan iade yapılmış" body="İptal etmek için önce bağlı iadeyi iptal edin; böylece net tahsilat eksiye düşmez." /> : null}

      <Button variant="secondary" icon="briefcase" label="İşe git" onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })} />

      <SectionTitle title="İşin güncel bakiyesi" />
      <BalanceLines f={finance} />

      {refundOf ? (
        <>
          <SectionTitle title="İade edilen tahsilat" />
          <ListGroup inset={space[4] + 40 + space[3]}>
            <PaymentRow p={asListRow(refundOf, job.title)} year={year} onPress={() => router.push({ pathname: '/payment/[id]', params: { id: refundOf.id } })} />
          </ListGroup>
        </>
      ) : null}
      {refunds.length ? (
        <>
          <SectionTitle title="Bağlı iadeler" meta={String(refunds.length)} />
          <ListGroup inset={space[4] + 40 + space[3]}>
            {refunds.map((r) => (
              <PaymentRow key={r.id} p={asListRow(r, job.title)} year={year} onPress={() => router.push({ pathname: '/payment/[id]', params: { id: r.id } })} />
            ))}
          </ListGroup>
        </>
      ) : null}

      <SectionTitle title="İşlem geçmişi" />
      <View style={{ gap: space[2] }}>
        {history.map((h, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: space[3] }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: colors.text3 }} />
            <View style={{ flex: 1 }}>
              <AppText variant="subhead">{h.text}</AppText>
              <AppText variant="caption" tone="tertiary">
                {timeOf(h.at)}
              </AppText>
            </View>
          </View>
        ))}
      </View>
    </FormLayout>
  );
}
