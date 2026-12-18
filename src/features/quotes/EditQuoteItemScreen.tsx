/**
 * Taslak kalem düzenleme / kaldırma. Kilitli teklifte düzenleme yok (repository de reddeder).
 * Ölçü kaynaklı kalemde hesaplanandan farklı miktar "elle değiştirildi" olarak saklanır.
 */
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { getQuoteItem, removeDraftItem, updateDraftItem, type EditableItem } from '../../database/repositories/quoteDetail';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { formatMoney } from '../../domain/money/money';
import { formatQty, itemQtyMicro, parseCount, parseManualQty, parseUnitPrice, previewLineTotal, qtyInputText, sourceCalcMicro } from '../../domain/quotes/fromMeasurement';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { space } from '../../theme/tokens';
import { goBack } from '../../navigation/goBack';

const priceInputText = (kurus: number) => formatMoney(kurus).replace(/[^\d.,]/g, '');

function Form({ item }: { item: EditableItem }) {
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const isCount = item.unit === 'adet' && (item.source?.mode === 'count' || !item.source);
  const initialQty = itemQtyMicro(item);
  const initQtyText = isCount && initialQty % 1_000_000 === 0 ? String(initialQty / 1_000_000) : qtyInputText(initialQty);
  const [name, setName] = useState(item.description);
  const [qtyText, setQtyText] = useState(initQtyText);
  const [priceText, setPriceText] = useState(priceInputText(item.unit_price));
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const qty = isCount ? parseCount(qtyText) : parseManualQty(qtyText);
  const qtyMicro = qty.ok ? (isCount ? qty.value * 1_000_000 : qty.value) : null;
  const price = parseUnitPrice(priceText);
  const total = qtyMicro != null && price.ok ? previewLineTotal(qtyMicro, price.value) : null;
  const nameError = name.trim() ? (name.trim().length > 120 ? 'En fazla 120 karakter.' : null) : 'Kalem adını girin.';
  const calc = item.source && item.source.mode !== 'count' ? sourceCalcMicro(item.source) : null;
  const manual = calc != null && qtyMicro != null && qtyMicro !== calc;
  const dirty = name !== item.description || qtyText !== initQtyText || priceText !== priceInputText(item.unit_price);
  const disableGuard = useUnsavedGuard(dirty && !pending);
  const valid = !nameError && qtyMicro != null && price.ok && total != null;

  const save = async () => {
    setSubmitted(true);
    setError(null);
    if (!valid || qtyMicro == null || !price.ok) return;
    const r = await run((ctx) => updateDraftItem(ctx, item.id, { description: name, unitPrice: price.value, qtyMicro }));
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    disableGuard();
    goBack();
    showToast({ text: 'Kalem güncellendi' });
  };

  const remove = () => {
    Alert.alert('Kalem kaldırılsın mı?', `"${item.description}" ${item.quote_no} taslağından kaldırılacak. Kaynak ölçüler silinmez.`, [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Kaldır',
        style: 'destructive',
        onPress: async () => {
          const r = await run((ctx) => removeDraftItem(ctx, item.id));
          if (!r.ok) {
            if (r.code !== 'BUSY') setError(r.message);
            return;
          }
          disableGuard();
          goBack();
          showToast({ text: 'Kalem kaldırıldı' });
        },
      },
    ]);
  };

  const show = (e: string | null) => (submitted ? e : null);
  return (
    <FormLayout
      nav={<NavBar title="Kalemi düzenle" />}
      footer={
        <View style={{ gap: space[3] }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space[3] }}>
            <AppText variant="subhead" tone="secondary">
              Satır toplamı · KDV hariç
            </AppText>
            {total != null ? <AmountText kurus={total} size={20} minimumScale={0.6} label="Satır toplamı, KDV hariç" /> : <AppText tone="tertiary">—</AppText>}
          </View>
          <Button label="Kaydet" icon="check" loading={pending} onPress={() => void save()} />
        </View>
      }
    >
      <TextField label="Kalem adı" value={name} onChangeText={setName} maxLength={120} error={show(nameError)} />
      <TextField
        label={isCount ? 'Adet' : 'Miktar'}
        value={qtyText}
        onChangeText={setQtyText}
        keyboardType={isCount ? 'number-pad' : 'decimal-pad'}
        inputMode={isCount ? 'numeric' : 'decimal'}
        suffix={item.unit}
        error={show(qty.ok ? null : qty.message)}
      />
      {manual && calc != null && item.source ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[2] }}>
          <AppText variant="footnote" tone="warning" style={{ flex: 1 }}>
            Elle değiştirildi · ölçülen {formatQty(calc, item.unit)}
          </AppText>
          <Pressable accessibilityRole="button" accessibilityLabel="Ölçüden tekrar hesapla" hitSlop={12} onPress={() => setQtyText(qtyInputText(calc))}>
            <AppText variant="footnote" weight="semibold" tone="primary">
              Ölçüden tekrar hesapla
            </AppText>
          </Pressable>
        </View>
      ) : null}
      <TextField label="Birim fiyat" value={priceText} onChangeText={setPriceText} keyboardType="decimal-pad" inputMode="decimal" suffix={`₺ / ${item.unit}`} error={show(price.ok ? null : price.message)} />
      {submitted && qtyMicro != null && price.ok && total == null ? (
        <AppText variant="footnote" tone="danger">
          Satır toplamı çok büyük.
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
      <View style={{ marginTop: space[4] }}>
        <Button variant="danger" label="Kalemi kaldır" icon="trash-2" onPress={remove} disabled={pending} />
      </View>
    </FormLayout>
  );
}

export function EditQuoteItemScreen({ itemId }: { itemId: string }) {
  const q = useDbQuery((ctx) => getQuoteItem(ctx, itemId), `quote-item:${itemId}`);
  if (q.status !== 'ready' || !q.data) {
    return (
      <FormLayout nav={<NavBar />} keyboard={false}>
        {q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Kalem bulunamadı" body={q.status === 'error' ? q.message : undefined} />}
      </FormLayout>
    );
  }
  if (q.data.status !== 'taslak') {
    return (
      <FormLayout nav={<NavBar />} keyboard={false}>
        <EmptyState icon="lock" title="Teklif kilitli" body="Gönderilmiş veya onaylanmış teklifin kalemleri değiştirilemez." />
      </FormLayout>
    );
  }
  return <Form key={q.data.id} item={q.data} />;
}
