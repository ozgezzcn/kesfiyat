/**
 * İç maliyet ve kâr. Yalnızca işletme sahibine; müşteri belgesine hiçbir alan girmez.
 * Boş bırakılan maliyet "girilmedi" sayılır (0 değil): kâr kesin gösterilmez. Hesap costSummary'de (domain).
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { Icon } from '../../components/ui/Icon';
import { TextField } from '../../components/ui/TextField';
import { getQuoteDetail, type QuoteDetail } from '../../database/repositories/quoteDetail';
import { saveQuoteCosts } from '../../database/repositories/quotes';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { formatMoney, formatPercent, parseMoney } from '../../domain/money/money';
import { COST_KEYS, COST_LABEL, costSummary, type CostKey, type QuoteCosts } from '../../domain/quotes/costs';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { goBack } from '../../navigation/goBack';

const toText = (v: number | null) => (v == null ? '' : formatMoney(v, { noSymbol: true }));

function Form({ d }: { d: QuoteDetail }) {
  const { colors } = useTheme();
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const init = Object.fromEntries(COST_KEYS.map((k) => [k, toText(d.costs[k])])) as Record<CostKey, string>;
  const [text, setText] = useState(init);
  const [note, setNote] = useState(d.quote.internal_notes);
  const [error, setError] = useState<string | null>(null);

  const parsed = COST_KEYS.map((k) => {
    const t = text[k].trim();
    if (!t) return { k, v: null, err: null };
    const r = parseMoney(t);
    return r.ok ? { k, v: r.value, err: null } : { k, v: null, err: r.error === 'negative' ? 'Maliyet negatif olamaz.' : 'Tutarı 1.250,00 biçiminde girin.' };
  });
  const invalid = parsed.some((p) => p.err);
  const costs = Object.fromEntries(parsed.map((p) => [p.k, p.v])) as QuoteCosts;
  const s = invalid ? null : costSummary(costs, d.totals.taxBase);
  const dirty = COST_KEYS.some((k) => text[k] !== init[k]) || note !== d.quote.internal_notes;
  const allowLeave = useUnsavedGuard(dirty && !pending);

  const save = async () => {
    setError(null);
    if (invalid) return;
    const r = await run((ctx) => saveQuoteCosts(ctx, d.quote.id, costs, note));
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    allowLeave();
    goBack({ pathname: '/quote/[id]', params: { id: d.quote.id } });
    showToast({ text: 'Maliyetler kaydedildi' });
  };

  return (
    <FormLayout
      nav={<NavBar title="İç maliyet ve kâr" />}
      footer={
        <View style={{ flex: 1 }}>
          <Button label="Kaydet" icon="check" loading={pending} onPress={() => void save()} disabled={invalid} />
        </View>
      }
    >
      <View style={{ flexDirection: 'row', gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.surface2 }}>
        <Icon name="lock" size={16} color={colors.text2} />
        <AppText variant="footnote" tone="secondary" style={{ flex: 1 }}>
          Bu bilgiler yalnızca sizde görünür. Teklif PDF’ine, önizlemeye ve paylaşım metnine eklenmez.
        </AppText>
      </View>
      {COST_KEYS.map((k) => (
        <TextField
          key={k}
          label={COST_LABEL[k]}
          value={text[k]}
          onChangeText={(v) => setText((t) => ({ ...t, [k]: v }))}
          keyboardType="decimal-pad"
          inputMode="decimal"
          placeholder="Girilmedi"
          suffix="₺"
          error={parsed.find((p) => p.k === k)?.err ?? null}
        />
      ))}
      {s ? (
        <View style={{ gap: space[2], padding: space[4], borderRadius: radius.lg, backgroundColor: colors.surface }}>
          <Line label="Net satış (iskonto sonrası, KDV hariç)" kurus={s.netSale} />
          <Line label="Toplam maliyet" kurus={s.totalCost} />
          <View style={{ height: 1, backgroundColor: colors.divider }} />
          {s.completeness === 'none' ? (
            <AppText variant="footnote" tone="secondary">
              Maliyet girildiğinde tahmini kâr ve marj hesaplanır.
            </AppText>
          ) : (
            <>
              <Line label={s.completeness === 'partial' ? 'Tahmini kâr (en fazla)' : s.loss ? 'Tahmini zarar' : 'Tahmini kâr'} kurus={s.profit ?? 0} strong tone={s.loss ? 'danger' : 'primary'} />
              {s.completeness === 'complete' ? (
                <AppText variant="subhead" tone="secondary">
                  Kâr marjı {s.marginBp == null ? '—' : formatPercent(s.marginBp)} (kâr ÷ net satış) · Maliyet üstü {s.markupBp == null ? '—' : formatPercent(s.markupBp)} (kâr ÷ maliyet)
                </AppText>
              ) : (
                <AppText variant="footnote" tone="warning">
                  Eksik: {s.missing.map((k) => COST_LABEL[k]).join(', ')}. Hepsi girilene kadar kâr kesin değildir; harcama yoksa 0 yazın.
                </AppText>
              )}
            </>
          )}
        </View>
      ) : null}
      <TextField label="İç not" value={note} onChangeText={setNote} multiline maxLength={2000} placeholder="Yalnızca sizin için (ör. tedarikçi, pazarlık payı)" />
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormLayout>
  );
}

function Line({ label, kurus, strong, tone }: { label: string; kurus: number; strong?: boolean; tone?: 'primary' | 'danger' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[3] }}>
      <AppText variant={strong ? 'body' : 'subhead'} weight={strong ? 'semibold' : 'regular'} tone={strong ? 'default' : 'secondary'} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
      {/* Tutar asla kısaltılmaz: etiket satır kırar, tutar tam genişlikte kalır */}
      <View style={{ flexShrink: 0 }}>
        <AmountText kurus={kurus} size={strong ? 20 : 15} tone={tone ?? (strong ? 'default' : 'secondary')} minimumScale={0.6} label={label} />
      </View>
    </View>
  );
}

export function QuoteCostsScreen({ quoteId }: { quoteId: string }) {
  const q = useDbQuery((ctx) => getQuoteDetail(ctx, quoteId), `quote:${quoteId}`);
  if (q.status !== 'ready' || !q.data) return <FormLayout nav={<NavBar />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Teklif bulunamadı" />}</FormLayout>;
  if (!q.data.editable) return <FormLayout nav={<NavBar />}><EmptyState icon="lock" title="Teklif kilitli" body="Maliyetler revizyonda düzenlenir." /></FormLayout>;
  return <Form key={q.data.quote.id} d={q.data} />;
}
