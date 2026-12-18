/**
 * Teklif bilgileri: tarih, geçerlilik (7/14/30 gün hızlı seçim), müşteriye gösterilecek açıklama,
 * ödeme koşulları, teslimat ve montaj açıklaması. Hepsi müşteri belgesinde görünür (iç not değil).
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { DateField } from '../../components/ui/DateField';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { getQuote, updateQuoteInfo, type QuoteRow } from '../../database/repositories/quotes';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { addDays, daysBetween } from '../../domain/dates/dates';
import { formatPercent } from '../../domain/money/money';
import { VALIDITY_PRESETS } from '../../domain/quotes/pricing';
import { depositConflict, depositConflictMessage } from '../../domain/quotes/quoteDocument';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { space } from '../../theme/tokens';
import { goBack } from '../../navigation/goBack';

function Form({ q }: { q: QuoteRow }) {
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const [day, setDay] = useState(q.quote_day);
  const [valid, setValid] = useState(q.valid_until_day);
  const [notes, setNotes] = useState(q.notes);
  const [terms, setTerms] = useState(q.terms);
  const [delivery, setDelivery] = useState(q.delivery_terms);
  const [error, setError] = useState<string | null>(null);
  const conflict = depositConflict(terms, q.deposit_bp);
  const depositHint = q.deposit_bp > 0 ? `Kapora (${formatPercent(q.deposit_bp)}) ve tutarı belgeye otomatik eklenir; burada yazmanız gerekmez.` : 'Bu teklifte kapora istenmiyor.';
  const span = valid ? daysBetween(day, valid) : null;
  const validError = span != null && span < 0 ? 'Geçerlilik tarihi teklif tarihinden önce olamaz.' : null;
  const dirty = day !== q.quote_day || valid !== q.valid_until_day || notes !== q.notes || terms !== q.terms || delivery !== q.delivery_terms;
  const allowLeave = useUnsavedGuard(dirty && !pending);

  const save = async () => {
    setError(null);
    if (validError) return;
    const r = await run((ctx) => updateQuoteInfo(ctx, q.id, { quoteDay: day, validUntilDay: valid, notes, terms, deliveryTerms: delivery }));
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    allowLeave();
    goBack({ pathname: '/quote/[id]', params: { id: q.id } });
    showToast({ text: 'Teklif bilgileri kaydedildi' });
  };

  return (
    <FormLayout
      nav={<NavBar title="Teklif bilgileri" />}
      footer={
        <View style={{ flex: 1 }}>
          <Button label="Kaydet" icon="check" loading={pending} onPress={() => void save()} disabled={!!validError} />
        </View>
      }
    >
      <DateField label="Teklif tarihi" value={day} onChange={(d) => d && setDay(d)} />
      <View style={{ gap: space[2] }}>
        <AppText variant="subhead" weight="medium" tone="secondary">
          Geçerlilik süresi
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
          {VALIDITY_PRESETS.map((n) => (
            <Chip key={n} label={`${n} gün`} selected={span === n} onPress={() => setValid(addDays(day, n))} />
          ))}
        </View>
      </View>
      <DateField label="Geçerlilik tarihi" value={valid} onChange={setValid} hint={validError ?? undefined} />
      {validError ? (
        <AppText variant="footnote" tone="danger">
          {validError}
        </AppText>
      ) : null}
      <TextField label="Müşteriye açıklama" value={notes} onChangeText={setNotes} multiline maxLength={2000} placeholder="ör. Ölçüler yerinde teyit edilmiştir." hint="PDF'te “Açıklamalar” bölümünde görünür." />
      <TextField label="Ödeme koşulları" value={terms} onChangeText={setTerms} multiline maxLength={2000} placeholder="ör. Kalan tutar teslimde nakit veya havale ile ödenir." hint={conflict ? undefined : depositHint} error={conflict ? `${depositConflictMessage(conflict)} Metni düzeltin veya kapora oranını değiştirin.` : null} />
      <TextField label="Teslimat ve montaj" value={delivery} onChangeText={setDelivery} multiline maxLength={2000} placeholder="ör. Teslimat 15 iş günü, montaj dahildir." />
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormLayout>
  );
}

export function QuoteInfoScreen({ quoteId }: { quoteId: string }) {
  const q = useDbQuery((ctx) => getQuote(ctx, quoteId), `quote-row:${quoteId}`);
  if (q.status !== 'ready' || !q.data) return <FormLayout nav={<NavBar />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Teklif bulunamadı" />}</FormLayout>;
  if (q.data.status !== 'taslak') return <FormLayout nav={<NavBar />}><EmptyState icon="lock" title="Teklif kilitli" body="Gönderilmiş veya onaylanmış teklifin bilgileri değiştirilemez." /></FormLayout>;
  return <Form key={q.data.id} q={q.data} />;
}
