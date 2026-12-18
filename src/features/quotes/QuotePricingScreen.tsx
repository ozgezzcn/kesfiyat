/**
 * İskonto, KDV ve talep edilen kapora. Hesap sırası calcQuote'ta: satırlar → ara toplam → iskonto →
 * KDV matrahı → KDV → genel toplam → kapora. Ekran yalnızca girişi okur ve motorun sonucunu gösterir.
 * Kapora teklif koşuludur; tahsilat kaydı oluşturmaz.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { getQuoteDetail, type QuoteDetail } from '../../database/repositories/quoteDetail';
import { updateDraftPricing } from '../../database/repositories/quotes';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { formatMoney, formatPercent } from '../../domain/money/money';
import { parseDiscountAmount, parsePercent, percentInputText, VAT_PRESETS } from '../../domain/quotes/pricing';
import { calcQuote, type Discount } from '../../domain/quotes/quote';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { goBack } from '../../navigation/goBack';

type DiscKind = 'none' | 'pct' | 'amount';
const amountText = (k: number) => formatMoney(k, { noSymbol: true });

function Row({ label, kurus, strong }: { label: string; kurus: number; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[3] }}>
      <AppText variant={strong ? 'body' : 'subhead'} weight={strong ? 'semibold' : 'regular'} tone={strong ? 'default' : 'secondary'} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
      <View style={{ flexShrink: 0 }}>
        <AmountText kurus={kurus} size={strong ? 20 : 15} tone={strong ? 'default' : 'secondary'} minimumScale={0.6} label={label} />
      </View>
    </View>
  );
}

function Form({ d }: { d: QuoteDetail }) {
  const { colors } = useTheme();
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const q = d.quote;
  const init = {
    kind: (q.discount_type ?? 'none') as DiscKind,
    pct: q.discount_type === 'pct' ? percentInputText(q.discount_value) : '',
    amount: q.discount_type === 'amount' ? amountText(q.discount_value) : '',
    vat: percentInputText(q.vat_bp),
    dep: percentInputText(q.deposit_bp),
  };
  const [kind, setKind] = useState<DiscKind>(init.kind);
  const [pct, setPct] = useState(init.pct);
  const [amount, setAmount] = useState(init.amount);
  const [vat, setVat] = useState(init.vat);
  const [dep, setDep] = useState(init.dep);
  const [error, setError] = useState<string | null>(null);

  const pctR = parsePercent(pct, 'İskonto oranı');
  const amtR = parseDiscountAmount(amount);
  const vatR = parsePercent(vat, 'KDV oranı');
  const depR = parsePercent(dep, 'Kapora oranı');
  const discount: Discount | undefined =
    kind === 'none' ? null : kind === 'pct' ? (pctR.ok ? { type: 'pct', bp: pctR.value } : undefined) : amtR.ok ? { type: 'amount', kurus: amtR.value } : undefined;
  const lines = d.items.map((i) => ({ qtyMilli: i.qty_milli, qtyMicro: i.qty_micro, unitPrice: i.unit_price }));
  const preview = discount !== undefined && vatR.ok && depR.ok ? calcQuote(lines, discount, vatR.value, depR.value) : null;
  const overDiscount = discount?.type === 'amount' && preview != null && discount.kurus > preview.subtotal;
  const dirty = kind !== init.kind || pct !== init.pct || amount !== init.amount || vat !== init.vat || dep !== init.dep;
  const allowLeave = useUnsavedGuard(dirty && !pending);

  const save = async () => {
    setError(null);
    if (discount === undefined || !vatR.ok || !depR.ok || overDiscount) return;
    const r = await run((ctx) => updateDraftPricing(ctx, q.id, { discount, vatBp: vatR.value, depositBp: depR.value }));
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    allowLeave();
    goBack({ pathname: '/quote/[id]', params: { id: q.id } });
    showToast({ text: 'Koşullar kaydedildi' });
  };

  return (
    <FormLayout
      nav={<NavBar title="İskonto, KDV ve kapora" />}
      footer={
        <View style={{ flex: 1 }}>
          <Button label="Kaydet" icon="check" loading={pending} onPress={() => void save()} disabled={!preview || overDiscount} />
        </View>
      }
    >
      <SectionTitle title="İskonto" />
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        <Chip label="Yok" selected={kind === 'none'} onPress={() => setKind('none')} />
        <Chip label="Yüzde" selected={kind === 'pct'} onPress={() => setKind('pct')} />
        <Chip label="Tutar" selected={kind === 'amount'} onPress={() => setKind('amount')} />
      </View>
      {kind === 'pct' ? <TextField label="İskonto oranı" value={pct} onChangeText={setPct} keyboardType="decimal-pad" inputMode="decimal" placeholder="5" suffix="%" error={pct ? (pctR.ok ? null : pctR.message) : null} /> : null}
      {kind === 'amount' ? (
        <TextField
          label="İskonto tutarı"
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          inputMode="decimal"
          placeholder="0,00"
          suffix="₺"
          hint="KDV hariç, ara toplamdan düşülür"
          error={amount ? (amtR.ok ? (overDiscount ? 'İskonto ara toplamdan büyük olamaz.' : null) : amtR.message) : null}
        />
      ) : null}

      <SectionTitle title="KDV" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        {VAT_PRESETS.map((bp) => (
          <Chip key={bp} label={bp ? formatPercent(bp) : 'KDV yok'} selected={vatR.ok && vatR.value === bp} onPress={() => setVat(percentInputText(bp))} />
        ))}
      </View>
      <TextField label="KDV oranı" value={vat} onChangeText={setVat} keyboardType="decimal-pad" inputMode="decimal" suffix="%" error={vatR.ok ? null : vatR.message} />

      <SectionTitle title="Talep edilen kapora" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        {[0, 2000, 3000, 5000].map((bp) => (
          <Chip key={bp} label={bp ? formatPercent(bp) : 'Kapora yok'} selected={depR.ok && depR.value === bp} onPress={() => setDep(percentInputText(bp))} />
        ))}
      </View>
      <TextField label="Kapora oranı" value={dep} onChangeText={setDep} keyboardType="decimal-pad" inputMode="decimal" suffix="%" hint="Genel toplam üzerinden. Tahsilat kaydı oluşturmaz." error={depR.ok ? null : depR.message} />

      {preview ? (
        <View style={{ gap: space[2], padding: space[4], borderRadius: radius.lg, backgroundColor: colors.surface }}>
          <Row label="Ara toplam" kurus={preview.subtotal} />
          {preview.discount > 0 ? <Row label="İskonto" kurus={-preview.discount} /> : null}
          <Row label="KDV matrahı" kurus={preview.taxBase} />
          <Row label={vatR.ok && vatR.value ? `KDV (${formatPercent(vatR.value)})` : 'KDV (uygulanmıyor)'} kurus={preview.vat} />
          <View style={{ height: 1, backgroundColor: colors.divider }} />
          <Row label="Genel toplam" kurus={preview.grandTotal} strong />
          {preview.depositRequested > 0 ? <Row label="Talep edilen kapora" kurus={preview.depositRequested} /> : null}
        </View>
      ) : null}
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormLayout>
  );
}

export function QuotePricingScreen({ quoteId }: { quoteId: string }) {
  const q = useDbQuery((ctx) => getQuoteDetail(ctx, quoteId), `quote:${quoteId}`);
  if (q.status !== 'ready' || !q.data) return <FormLayout nav={<NavBar />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Teklif bulunamadı" />}</FormLayout>;
  if (!q.data.editable) return <FormLayout nav={<NavBar />}><EmptyState icon="lock" title="Teklif kilitli" body="Gönderilmiş veya onaylanmış teklifin koşulları değiştirilemez. Yeni revizyon oluşturun." /></FormLayout>;
  return <Form key={q.data.quote.id} d={q.data} />;
}
