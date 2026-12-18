/**
 * Gerekçeli iptal: hatalı kaydı geçersiz kılar (silmez). İade ile karıştırılmaz: iade gerçek para çıkışıdır.
 * İşlem sonrası bakiye kaydetmeden önce gösterilir. Bağlı geçerli iadesi olan tahsilat iptal edilemez.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { getPaymentDetail, voidPayment } from '../../database/repositories/payments';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { formatDateLong } from '../../domain/dates/dates';
import { formatMoney } from '../../domain/money/money';
import { PAYMENT_KIND_LABEL, previewAfterVoid } from '../../domain/payments/payments';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { space } from '../../theme/tokens';
import { MoneyLine } from './BalanceLines';
import { ConfirmRow, Notice } from './PaymentForm';
import { goBack } from '../../navigation/goBack';

const REASONS = ['Hatalı tutar', 'Yanlış iş', 'Mükerrer kayıt', 'Ödeme gerçekleşmedi'];

export function VoidPaymentScreen({ id }: { id: string }) {
  const q = useDbQuery((ctx) => getPaymentDetail(ctx, id), `payment:${id}`);
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const [reason, setReason] = useState('');
  const [sure, setSure] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowLeave = useUnsavedGuard(reason !== '' && !pending);

  if (q.status !== 'ready' || !q.data) {
    return <FormLayout nav={<NavBar title="İptal et" />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Kayıt bulunamadı" />}</FormLayout>;
  }
  const { payment: p, finance: f, refunds } = q.data;
  const refund = p.kind === 'iade';
  const linked = refunds.filter((r) => r.voided === 0);
  const after = previewAfterVoid(f, {
    kind: p.kind,
    amount: p.amount,
    voided: p.voided === 1,
  });
  const blocked = !refund && linked.length > 0;
  const reasonError = reason.trim() ? null : 'İptal gerekçesini yazın veya seçin.';

  const save = async () => {
    setSubmitted(true);
    setError(null);
    if (reasonError || blocked || !sure) return;
    const r = await run((ctx) => voidPayment(ctx, id, reason));
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    allowLeave();
    goBack({ pathname: '/payment/[id]', params: { id } });
    showToast({
      text: r.value.alreadyVoided ? 'Bu kayıt zaten iptal edilmişti.' : `${refund ? 'İade' : 'Tahsilat'} iptal edildi · kalan ${formatMoney(after.remaining)}`,
    });
  };

  if (p.voided === 1) {
    return (
      <FormLayout nav={<NavBar title="İptal et" />}>
        <Notice tone="info" title="Bu kayıt zaten iptal edildi" body={`Gerekçe: ${p.void_reason ?? '—'}`} />
      </FormLayout>
    );
  }

  return (
    <FormLayout
      nav={<NavBar title={refund ? 'İadeyi iptal et' : 'Tahsilatı iptal et'} />}
      footer={
        <View style={{ flex: 1 }}>
          <Button label="İptal et" icon="x-circle" variant="danger" size="lg" loading={pending} disabled={blocked} onPress={() => void save()} />
        </View>
      }
    >
      <View style={{ gap: 2 }}>
        <AppText variant="title3" weight="bold">
          {`${PAYMENT_KIND_LABEL[p.kind]} · ${formatMoney(p.amount)}`}
        </AppText>
        <AppText variant="subhead" tone="secondary">
          {`${formatDateLong(p.payment_day)} · ${q.data.job.customer_name}`}
        </AppText>
      </View>
      <Notice
        tone="info"
        title="İptal ≠ iade"
        body={
          refund
            ? 'İptal, bu iade kaydını hatalı sayar: para müşteriye hiç verilmemiş olur ve tahsilat geri gelir.'
            : 'İptal, bu kaydı hatalı sayar: ödeme hiç alınmamış olur. Müşteriye para geri verdiyseniz iptal değil “İade” kaydı oluşturun.'
        }
      />
      {blocked ? (
        <Notice
          tone="danger"
          title="Önce bağlı iadeyi iptal edin"
          body={`Bu tahsilattan ${formatMoney(linked.reduce((a, r) => a + r.amount, 0))} iade yapılmış. Tahsilat iptal edilirse net tahsilat eksiye düşer.`}
        />
      ) : (
        <View style={{ gap: space[2] }}>
          <AppText variant="subhead" weight="medium" tone="secondary">
            İptal sonrası
          </AppText>
          <MoneyLine label="Net tahsilat" kurus={after.netCollected} />
          {after.overpayment > 0 ? <MoneyLine label="Fazla ödeme" kurus={after.overpayment} tone="warning" strong /> : <MoneyLine label="Kalan borç" kurus={after.remaining} strong />}
          <AppText variant="caption" tone="tertiary">
            {`Şu an: kalan ${formatMoney(f.remaining)}${f.overpayment ? ` · fazla ödeme ${formatMoney(f.overpayment)}` : ''}`}
          </AppText>
        </View>
      )}
      {blocked ? null : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
            {REASONS.map((r) => (
              <Chip key={r} label={r} selected={reason === r} onPress={() => setReason(r)} />
            ))}
          </View>
          <TextField label="İptal gerekçesi" value={reason} onChangeText={setReason} maxLength={200} placeholder="ör. Tutar yanlış girildi" error={submitted ? reasonError : null} />
          <ConfirmRow tone="danger" checked={sure} onToggle={() => setSure((v) => !v)} label="Kaydın silinmeyeceğini, iptal edildi olarak kalacağını anladım" />
        </>
      )}
      {submitted && !sure ? (
        <AppText variant="footnote" tone="danger">
          Devam etmek için onay kutusunu işaretleyin.
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormLayout>
  );
}
