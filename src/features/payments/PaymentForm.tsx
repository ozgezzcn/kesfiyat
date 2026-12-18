/**
 * Tahsilat formu ("Tahsilat al"). Hesaplar domain'de (quickAmounts, previewAfterPayment, findRecentDuplicate);
 * kayıt repository'de tek transaction içinde yeniden doğrulanır (recordPayment / refundPayment).
 *
 * Çift kayıt üç katmanda önlenir: form açılırken tek istek kimliği (requestId, UNIQUE) · kaydet düğmesi işlem bitene kadar
 * kilitli (useAction) · son 10 dakikada aynı tutar varsa açık onay. Fazla tahsilat açık onay olmadan kaydedilmez.
 * Form açıkken bakiye değişirse (başka tahsilat, revizyon) kayıt STALE ile reddedilir, güncel durum yeniden okunur.
 * Başarı bildirimi yalnızca SQLite COMMIT sonrası gösterilir.
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, View, type ScrollViewInstance } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { DateField } from '../../components/ui/DateField';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { Notice as UiNotice, type NoticeProps } from '../../components/ui/Notice';
import { Icon } from '../../components/ui/Icon';
import { TextField } from '../../components/ui/TextField';
import { recordPayment, refundPayment, voidPayment, type PaymentFormData } from '../../database/repositories/payments';
import { useAction } from '../../database/useAction';
import { formatDayMonth, type DayKey } from '../../domain/dates/dates';
import { formatMoney } from '../../domain/money/money';
import {
  ENTRY_KINDS,
  ENTRY_METHODS,
  findRecentDuplicate,
  PAYMENT_KIND_LABEL,
  PAYMENT_METHOD_LABEL,
  previewAfterPayment,
  quickAmounts,
  suggestPayment,
  type PaymentKind,
  type PaymentMethod,
} from '../../domain/payments/payments';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { newId } from '../../utils/ids';
import { amountInputText, parseAmountField } from './amount';
import { BalanceLines } from './BalanceLines';
import { goBack } from '../../navigation/goBack';

/** Açık onay satırı (web ve native aynı; sistem iletişim kutusuna bağlı değil). */
export function ConfirmRow({ checked, onToggle, label, tone = 'warning' }: { checked: boolean; onToggle: () => void; label: string; tone?: 'warning' | 'danger' }) {
  const { colors } = useTheme();
  const c = tone === 'danger' ? colors.dangerText : colors.warningText;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={onToggle}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.min }}
    >
      <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: c, backgroundColor: checked ? c : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {checked ? <Icon name="check" size={16} color={colors.surface} /> : null}
      </View>
      <AppText variant="subhead" weight="semibold" style={{ flex: 1, color: c }}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Uyarı kutusu. Uyarı/tehlike tonunda role=alert + canlı bölge: ekran okuyucu metnin TAMAMINI duyurur
 * (görsel QA bu kutuların alt çubuğun altında kalmadığını ölçer: testID finance-alert).
 */
/** Finans uyarısı: ekran okuyucuya duyurulur; görsel QA “finance-alert” ile tam görünürlüğünü denetler. */
export function Notice(props: NoticeProps) {
  return <UiNotice {...props} testID={props.tone === 'info' ? undefined : 'finance-alert'} />;
}

export function ChipGroup<K extends string>({ label, options, value, onChange, labels }: { label: string; options: readonly K[]; value: K; onChange: (k: K) => void; labels: Record<K, string> }) {
  return (
    <View style={{ gap: space[2] }}>
      <AppText variant="subhead" weight="medium" tone="secondary">
        {label}
      </AppText>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        {options.map((o) => (
          <Chip key={o} role="radio" label={labels[o]} selected={value === o} onPress={() => onChange(o)} />
        ))}
      </View>
    </View>
  );
}

type EntryKind = Exclude<PaymentKind, 'diger'>;

export function PaymentForm({ data, today, onReload, initialRefundOf }: { data: PaymentFormData; today: DayKey; onReload: () => void; initialRefundOf?: string }) {
  const { colors } = useTheme();
  const { run, pending, ctx } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const bump = usePreferences((s) => s.bumpData);
  const f = data.finance;
  const cancelled = data.job.status === 'iptal';
  const refundables = data.payments.filter((p) => p.refundable > 0);
  const canCollect = f.approved && !cancelled;
  const suggestion = suggestPayment(f).primary;

  const [requestId, setRequestId] = useState(() => newId('req'));
  const preRefund = initialRefundOf && refundables.some((p) => p.id === initialRefundOf) ? initialRefundOf : null;
  const [kindState, setKindState] = useState<EntryKind>(preRefund || !canCollect ? 'iade' : ((suggestion?.kind as EntryKind | undefined) ?? 'ara'));
  const [refundOf, setRefundOf] = useState<string | null>(preRefund ?? (refundables.length === 1 ? refundables[0].id : null));
  const [amountText, setAmountText] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('nakit');
  const [day, setDay] = useState<DayKey>(today);
  const [note, setNote] = useState('');
  const [confirmOver, setConfirmOver] = useState(false);
  const [confirmDup, setConfirmDup] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Mükerrer uyarısı için referans an: form açılışı (render saf kalır). */
  const [openedAt] = useState(() => Date.now());

  const amount = parseAmountField(amountText);
  /** Tür elle seçilmediyse: kalanı kapatan tutar "Kalan ödeme", kapatmayan tutar "Ara ödeme" olarak kaydedilir. */
  const [kindTouched, setKindTouched] = useState(false);
  const kind: EntryKind = !kindTouched && (kindState === 'ara' || kindState === 'kalan') && amount.ok && f.remaining > 0 ? (amount.value >= f.remaining ? 'kalan' : 'ara') : kindState;
  const setKind = (k: EntryKind, touched: boolean) => {
    setKindState(k);
    if (touched) setKindTouched(true);
  };
  const quick = canCollect && kind !== 'iade' ? quickAmounts(f) : [];
  const selected = kind === 'iade' ? data.payments.find((p) => p.id === refundOf) ?? null : null;
  const refundError = kind === 'iade' && amount.ok && selected && amount.value > selected.refundable ? `En fazla ${formatMoney(selected.refundable)} iade edilebilir.` : null;
  const preview = amount.ok ? previewAfterPayment(f, kind, amount.value) : null;
  const overBy = preview && kind !== 'iade' && preview.createsOverpayment ? preview.overpayment - f.overpayment : 0;
  const duplicate =
    amount.ok && kind !== 'iade'
      ? findRecentDuplicate(
          data.payments.map((p) => ({ kind: p.kind, amount: p.amount, voided: p.voided === 1, createdAt: p.created_at })),
          amount.value,
          openedAt,
        )
      : null;
  // Fazla ödeme uyarısı ilk belirdiğinde açıklamanın tamamı alt çubuğun üstünde görünsün diye kaydırılır.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const overNoticeY = useRef<number | null>(null);
  const showsOver = overBy > 0;
  useEffect(() => {
    if (!showsOver) overNoticeY.current = null;
    else if (overNoticeY.current !== null) scrollRef.current?.scrollTo({ y: Math.max(0, overNoticeY.current - 120), animated: true });
  }, [showsOver]);
  const dirty = amountText !== '' || note !== '';
  const allowLeave = useUnsavedGuard(dirty && !pending);
  const show = (e: string | null) => (submitted ? e : null);

  const amountError = amount.ok ? refundError : amount.message;
  const kindError = kind === 'iade' && !selected ? 'İade edilecek tahsilatı seçin.' : null;
  const blocked = (overBy > 0 && !confirmOver) || (!!duplicate && !confirmDup);

  const save = async () => {
    setSubmitted(true);
    setError(null);
    if (!amount.ok || amountError || kindError || blocked) return;
    const seen = { total: f.total, netCollected: f.netCollected };
    const r =
      kind === 'iade'
        ? await run((c) => refundPayment(c, { paymentId: selected!.id, requestId, method, amount: amount.value, day, note, seen }))
        : await run((c) => recordPayment(c, { jobId: data.job.id, requestId, kind, method, amount: amount.value, day, note, seen, confirmOverpayment: confirmOver }));
    if (!r.ok) {
      if (r.code === 'BUSY') return;
      setError(r.message);
      if (r.code === 'STALE') {
        // Güncel bakiye yeniden okunur; yeni istek kimliği (önceki istek kaydedilmedi). Onaylar yeniden istenir.
        setConfirmOver(false);
        setConfirmDup(false);
        setRequestId(newId('req'));
        onReload();
      }
      return;
    }
    allowLeave();
    goBack({ pathname: '/job/[id]', params: { id: data.job.id } });
    const after = r.value.finance;
    const tail = after.overpayment > 0 ? `fazla ödeme ${formatMoney(after.overpayment)}` : `kalan ${formatMoney(after.remaining)}`;
    if (r.value.duplicate) {
      showToast({ text: 'Bu kayıt zaten alınmıştı; tekrar eklenmedi.' });
      return;
    }
    const id = r.value.id;
    showToast({
      text: `${kind === 'iade' ? 'İade kaydedildi' : 'Tahsilat kaydedildi'} · ${tail}`,
      actionLabel: 'Geri al',
      onAction: () => {
        // Geri al = gerekçeli iptal (kayıt silinmez)
        voidPayment(ctx, id, 'Kayıttan hemen sonra geri alındı').then(
          () => {
            bump();
            showToast({ text: 'Kayıt geri alındı (iptal edildi).' });
          },
          (e: unknown) => showToast({ text: e instanceof Error ? e.message : 'Geri alınamadı.', tone: 'danger' }),
        );
      },
    });
  };

  const kindOptions = (canCollect ? ENTRY_KINDS : (['iade'] as const)).filter((k) => k !== 'iade' || refundables.length > 0) as EntryKind[];
  const saveLabel = kind === 'iade' ? 'İadeyi kaydet' : overBy > 0 ? 'Fazla ödemeyle kaydet' : 'Tahsilatı kaydet';

  return (
    <FormLayout
      scrollRef={scrollRef}
      nav={<NavBar title={kind === 'iade' ? 'İade' : 'Tahsilat al'} />}
      footer={
        <View style={{ flex: 1, gap: space[3] }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space[3] }}>
            <AppText variant="subhead" tone="secondary" style={{ flexShrink: 1 }}>
              {preview && preview.overpayment > 0 ? 'Kaydedince fazla ödeme' : 'Kaydedince kalan'}
            </AppText>
            <View style={{ flexShrink: 0 }}>
              {preview ? (
                <AmountText kurus={preview.overpayment > 0 ? preview.overpayment : preview.remaining} size={20} minimumScale={1} tone={preview.overpayment > 0 ? 'warning' : 'default'} label="Kaydedince kalan" />
              ) : (
                <AmountText kurus={f.overpayment > 0 ? f.overpayment : f.remaining} size={20} minimumScale={1} tone="secondary" label="Şu an kalan" />
              )}
            </View>
          </View>
          <Button label={saveLabel} icon="check" loading={pending} disabled={kindOptions.length === 0} onPress={() => void save()} />
        </View>
      }
    >
      <View style={{ gap: 2 }}>
        <AppText variant="subhead" tone="secondary" numberOfLines={1}>
          {data.job.customer_name}
        </AppText>
        <AppText variant="title3" weight="bold">
          {data.job.title}
        </AppText>
        <AppText variant="footnote" tone="tertiary" tabular>
          {data.job.no}
        </AppText>
      </View>

      {f.approved ? (
        <BalanceLines f={f} />
      ) : (
        <Notice tone="info" title="Onaylı teklif yok" body="Alacak yalnızca onaylı tekliften doğar. Teklif onaylandığında tahsilat alınabilir." />
      )}
      {cancelled ? <Notice tone="warning" title="İş iptal edildi" body="İptal edilen işe yeni tahsilat girilmez. Alınan para iade edilecekse iade kaydı oluşturun." /> : null}
      {canCollect && f.remaining === 0 && kind !== 'iade' ? (
        <Notice tone="info" title={f.overpayment > 0 ? 'Fazla ödeme var' : 'Borç kapandı'} body={f.overpayment > 0 ? `Müşteriden ${formatMoney(f.overpayment)} fazla alınmış. İade için “İade” türünü seçin.` : 'Bu işte kalan borç yok. Yeni tahsilat fazla ödeme olur.'} />
      ) : null}

      {kindOptions.length > 1 ? (
        <ChipGroup
          label="Tahsilat türü"
          options={kindOptions}
          value={kind}
          labels={PAYMENT_KIND_LABEL as Record<EntryKind, string>}
          onChange={(k) => {
            setKind(k, true);
            setConfirmOver(false);
          }}
        />
      ) : null}

      {kind === 'iade' ? (
        <View style={{ gap: space[2] }}>
          <AppText variant="subhead" weight="medium" tone="secondary">
            İade edilecek tahsilat
          </AppText>
          <View accessibilityRole="radiogroup" style={{ gap: space[2] }}>
            {refundables.map((p) => (
              <Pressable
                key={p.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: refundOf === p.id }}
                accessibilityLabel={`${PAYMENT_KIND_LABEL[p.kind]} ${formatDayMonth(p.payment_day)}, iade edilebilir ${formatMoney(p.refundable)}`}
                onPress={() => setRefundOf(p.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.min, padding: space[3], borderRadius: radius.md, borderWidth: 1, borderColor: refundOf === p.id ? colors.primary : colors.borderStrong, backgroundColor: refundOf === p.id ? colors.primarySoft : colors.surface }}
              >
                <View style={{ flex: 1 }}>
                  <AppText weight="semibold">{`${PAYMENT_KIND_LABEL[p.kind]} · ${formatDayMonth(p.payment_day)}`}</AppText>
                  <AppText variant="footnote" tone="secondary">
                    {`Alınan ${formatMoney(p.amount)} · iade edilebilir ${formatMoney(p.refundable)}`}
                  </AppText>
                </View>
              </Pressable>
            ))}
          </View>
          {show(kindError) ? (
            <AppText variant="footnote" tone="danger">
              {kindError}
            </AppText>
          ) : null}
        </View>
      ) : null}

      <TextField
        label={kind === 'iade' ? 'İade tutarı' : 'Tutar'}
        value={amountText}
        onChangeText={(t) => {
          setAmountText(t);
          setConfirmOver(false);
          setConfirmDup(false);
        }}
        keyboardType="decimal-pad"
        inputMode="decimal"
        placeholder="0,00"
        suffix="₺"
        error={amountText || submitted ? amountError : null}
      />
      {quick.length || (kind === 'iade' && selected) ? (
        <View accessibilityLabel="Hızlı tutarlar" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
          {kind === 'iade' && selected ? (
            <Chip label={`Tamamı · ${formatMoney(selected.refundable)}`} selected={amount.ok && amount.value === selected.refundable} onPress={() => setAmountText(amountInputText(selected.refundable))} />
          ) : (
            quick.map((q) => (
              <Chip
                key={q.key}
                label={`${q.label} · ${formatMoney(q.amount)}`}
                selected={amount.ok && amount.value === q.amount}
                onPress={() => {
                  setAmountText(amountInputText(q.amount));
                  setKind(q.kind as EntryKind, false);
                  setConfirmOver(false);
                }}
              />
            ))
          )}
        </View>
      ) : null}

      {overBy > 0 ? (
        <Notice
          onLayout={(e) => {
            const first = overNoticeY.current === null;
            overNoticeY.current = e.nativeEvent.layout.y;
            if (first) scrollRef.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 120), animated: true });
          }}
          tone="warning"
          title={`${formatMoney(overBy)} fazla ödeme`} body={`Bu tutar kalan borcu (${formatMoney(f.remaining)}) aşıyor. Fazla tutar bu işte "fazla ödeme" olarak görünür; başka bir işin veya müşterinin borcundan düşülmez.`}>
          <ConfirmRow checked={confirmOver} onToggle={() => setConfirmOver((v) => !v)} label="Fazla ödeme olarak kaydetmeyi onaylıyorum" />
        </Notice>
      ) : null}
      {duplicate ? (
        <Notice tone="warning" title="Aynı tutarda yeni bir kayıt var" body={`Son 10 dakika içinde bu işe ${formatMoney(duplicate.amount)} kaydedildi. Mükerrer kayıt olmadığından emin olun.`}>
          <ConfirmRow checked={confirmDup} onToggle={() => setConfirmDup((v) => !v)} label="Bu ayrı bir ödeme, yine de kaydet" />
        </Notice>
      ) : null}
      {submitted && blocked ? (
        <AppText variant="footnote" tone="danger">
          Kaydetmek için yukarıdaki uyarıyı onaylayın.
        </AppText>
      ) : null}

      <ChipGroup label="Ödeme yöntemi" options={ENTRY_METHODS} value={method} onChange={setMethod} labels={PAYMENT_METHOD_LABEL} />
      <DateField label={kind === 'iade' ? 'İade tarihi' : 'İşlem tarihi'} value={day} onChange={(d) => setDay(d ?? today)} clearable={false} maxDay={today} hint="Ödemenin gerçekleştiği gün. Gelecek tarih seçilemez." />
      <TextField label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={200} placeholder="ör. Banka dekontu Ziraat" />

      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormLayout>
  );
}
