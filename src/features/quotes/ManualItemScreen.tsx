/**
 * Elle kalem ekleme: adet, metre, m², hizmet. Ölçü kaynağı yoktur.
 * Satır toplamı önizlemesi tek finans motorundan (previewLineTotal); kayıt repository'de yeniden doğrulanır.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { addManualItem, MANUAL_UNITS, type ManualUnit } from '../../database/repositories/quotes';
import { useAction } from '../../database/useAction';
import { parseCount, parseManualQty, parseUnitPrice, previewLineTotal } from '../../domain/quotes/fromMeasurement';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { space } from '../../theme/tokens';
import { goBack } from '../../navigation/goBack';

const UNIT_LABEL: Record<ManualUnit, string> = { adet: 'Adet', m: 'Metre', 'm²': 'm²', hizmet: 'Hizmet' };

export function ManualItemScreen({ quoteId }: { quoteId: string }) {
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<ManualUnit>('adet');
  const [qtyText, setQtyText] = useState('1');
  const [priceText, setPriceText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const whole = unit === 'adet' || unit === 'hizmet';
  const qty = whole ? parseCount(qtyText) : parseManualQty(qtyText);
  const qtyMicro = qty.ok ? (whole ? qty.value * 1_000_000 : qty.value) : null;
  const price = parseUnitPrice(priceText);
  const total = qtyMicro != null && price.ok ? previewLineTotal(qtyMicro, price.value) : null;
  const nameError = name.trim() ? (name.trim().length > 120 ? 'En fazla 120 karakter.' : null) : 'Kalem adını girin.';
  const dirty = name !== '' || priceText !== '' || qtyText !== '1' || unit !== 'adet';
  const allowLeave = useUnsavedGuard(dirty && !pending);
  const show = (e: string | null) => (submitted ? e : null);

  const save = async () => {
    setSubmitted(true);
    setError(null);
    if (nameError || qtyMicro == null || !price.ok || total == null) return;
    const r = await run((ctx) => addManualItem(ctx, quoteId, { description: name, unit, qtyMicro, unitPrice: price.value }));
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    allowLeave();
    goBack({ pathname: '/quote/[id]', params: { id: quoteId } });
    showToast({ text: 'Kalem eklendi' });
  };

  return (
    <FormLayout
      nav={<NavBar title="Kalem ekle" />}
      footer={
        <View style={{ flex: 1, gap: space[3] }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space[3] }}>
            <AppText variant="subhead" tone="secondary" style={{ flexShrink: 1 }}>
              Satır toplamı · KDV hariç
            </AppText>
            {total != null ? <AmountText kurus={total} size={20} minimumScale={0.6} label="Satır toplamı, KDV hariç" /> : <AppText tone="tertiary">—</AppText>}
          </View>
          <Button label="Teklife ekle" icon="plus" loading={pending} onPress={() => void save()} />
        </View>
      }
    >
      <TextField label="Kalem adı" value={name} onChangeText={setName} maxLength={120} placeholder="ör. Montaj ve nakliye" error={show(nameError)} />
      <View style={{ gap: space[2] }}>
        <AppText variant="subhead" weight="medium" tone="secondary">
          Birim
        </AppText>
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
          {MANUAL_UNITS.map((u) => (
            <Chip
              key={u}
              label={UNIT_LABEL[u]}
              selected={unit === u}
              onPress={() => {
                setUnit(u);
                if ((u === 'adet' || u === 'hizmet') && !/^\d+$/.test(qtyText.trim())) setQtyText('1');
              }}
            />
          ))}
        </View>
      </View>
      <TextField
        label={whole ? 'Adet' : 'Miktar'}
        value={qtyText}
        onChangeText={setQtyText}
        keyboardType={whole ? 'number-pad' : 'decimal-pad'}
        inputMode={whole ? 'numeric' : 'decimal'}
        suffix={unit}
        hint={whole ? undefined : 'En fazla 6 ondalık (ör. 0,699678 m²)'}
        error={show(qty.ok ? null : qty.message)}
      />
      <TextField label="Birim fiyat" value={priceText} onChangeText={setPriceText} keyboardType="decimal-pad" inputMode="decimal" placeholder="0,00" suffix={`₺ / ${unit}`} hint="KDV hariç" error={show(price.ok ? null : price.message)} />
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
    </FormLayout>
  );
}
