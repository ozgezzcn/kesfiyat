/**
 * "Teklife ekle" sayfası. Ölçü SQLite'tan okunur (editörde bekleyen kayıt önceden tamamlanır).
 * Hesap yalnızca domain/quotes/fromMeasurement.calcLine ile — bileşende finans matematiği yok.
 * Kaynak fotoğraf ölçüsü burada değiştirilemez; kalem adı ve teklif miktarı ölçüden bağımsız düzenlenir.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { TextField } from '../../components/ui/TextField';
import { addMeasurementItem, getMeasureQuoteContext, type MeasureOption, type MeasureQuoteContext, type NewMeasureItem } from '../../database/repositories/measureQuote';
import { reviseQuote } from '../../database/repositories/quotes';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { formatLength } from '../../domain/measurements/measurements';
import { formatMoney } from '../../domain/money/money';
import { calcLine, formatQty, itemSource, parseCount, parseManualQty, parseUnitPrice, PRICING_LABEL, PRICING_UNIT, qtyInputText, type LineDraft, type PricingMode } from '../../domain/quotes/fromMeasurement';
import { usePreferences } from '../../store/preferences';
import { fonts, hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { goBack } from '../../navigation/goBack';

const MODES: PricingMode[] = ['length', 'area', 'count'];

export function AddToQuoteSheet({ measurementId }: { measurementId: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useDbQuery((ctx) => getMeasureQuoteContext(ctx, measurementId), `quote-add:${measurementId}`);
  if (q.status === 'ready' && q.data) return <Form data={q.data} />;
  return (
    <View style={{ backgroundColor: colors.surface, padding: space[5], paddingBottom: Math.max(insets.bottom, space[5]), gap: space[4], alignItems: 'center' }}>
      {q.status === 'loading' ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <>
          <AppText tone="secondary" style={{ textAlign: 'center' }}>
            {q.status === 'error' ? 'Ölçü okunamadı. Kapatıp tekrar deneyin.' : 'Ölçü bulunamadı veya kaldırılmış; teklife eklenemez.'}
          </AppText>
          <Button variant="secondary" label="Kapat" onPress={() => goBack()} />
        </>
      )}
    </View>
  );
}

function measureText(m: MeasureOption) {
  return `${m.label} · ${formatLength(m.valueMm, m.unit)}`;
}

function Form({ data }: { data: MeasureQuoteContext }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const m = data.measure;

  const [name, setName] = useState(m.label);
  const [mode, setMode] = useState<PricingMode>('length');
  const [secondId, setSecondId] = useState<string | null>(null);
  const [countText, setCountText] = useState('1');
  /** null = hesaplanan miktar kullanılır; metin = elle düzeltme */
  const [qtyText, setQtyText] = useState<string | null>(null);
  const [priceText, setPriceText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const second = data.others.find((o) => o.id === secondId) ?? null;
  const count = parseCount(countText);
  const price = parseUnitPrice(priceText);
  const manual = qtyText === null || mode === 'count' ? null : parseManualQty(qtyText);
  const unit = PRICING_UNIT[mode];

  const draft: LineDraft = {
    mode,
    primary: m,
    second,
    count: count.ok ? count.value : 1,
    manualQtyMicro: manual && manual.ok ? manual.value : null,
    unitPrice: price.ok ? price.value : 0,
  };
  const calc = calcLine(draft);
  const c = calc.ok ? calc.value : null;

  const errors = {
    name: name.trim() ? null : 'Kalem adı gerekli.',
    second: mode === 'area' && !second ? (data.others.length ? 'İkinci ölçüyü seçin.' : null) : null,
    count: mode === 'count' && !count.ok ? count.message : null,
    qty: manual && !manual.ok ? manual.message : null,
    price: price.ok ? null : price.message,
    line: !calc.ok && !(mode === 'area' && !second) ? calc.message : null,
  };
  const valid = !errors.name && !errors.count && !errors.qty && !errors.price && !errors.line && !!c && !(mode === 'area' && !second);
  const show = (e: string | null) => (submitted ? e : null);

  const changeMode = (k: PricingMode) => {
    setMode(k);
    setQtyText(null); // yöntem değişince elle düzeltme sıfırlanır (bilinçli yeniden giriş)
    setServerError(null);
  };

  const submit = async (opts: { allowDuplicate?: boolean } = {}) => {
    setSubmitted(true);
    setServerError(null);
    if (!valid || !c || !price.ok) return;
    const item: NewMeasureItem = { jobId: data.jobId, description: name, qtyMicro: c.qtyMicro, unitPrice: price.value, source: itemSource(draft, c), allowDuplicate: opts.allowDuplicate };
    const r = await run((ctx) => addMeasurementItem(ctx, item));
    if (!r.ok) {
      if (r.code === 'BUSY') return; // çift dokunuş: ilk işlem sürüyor
      if (r.code === 'QUOTE_LOCKED' && data.target.kind === 'locked') {
        const lockedId = data.target.id;
        Alert.alert('Teklif kilitli', `${r.message}\n\nOnaylı/gönderilmiş sürüm değişmeden kalır.`, [
          { text: 'Vazgeç', style: 'cancel' },
          {
            text: 'Revizyon oluştur ve ekle',
            onPress: async () => {
              const rv = await run((ctx) => reviseQuote(ctx, lockedId));
              if (!rv.ok) setServerError(rv.message);
              else void submit(opts);
            },
          },
        ]);
        return;
      }
      setServerError(r.message);
      return;
    }
    if (r.value.status === 'duplicate') {
      Alert.alert('Bu ölçüden kalem var', `"${r.value.description}" aynı ölçü ve yöntemle taslakta zaten var.`, [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Yine de ekle', onPress: () => void submit({ allowDuplicate: true }) },
      ]);
      return;
    }
    // Panel kapanır → ölçü editörü aynı yakınlaştırma/kaydırma ile kalır ("ölçülere devam et").
    const quoteId = r.value.quoteId;
    goBack();
    showToast({
      text: `${r.value.quoteNo} taslağına eklendi · ${formatMoney(c.total)}`,
      actionLabel: 'Teklifi gör',
      onAction: () => router.push({ pathname: '/quote/[id]', params: { id: quoteId } }),
    });
  };

  const target = data.target;
  const targetText =
    target.kind === 'draft'
      ? `${target.no}${target.revision > 1 ? ` (Rev ${target.revision})` : ''} taslağına eklenecek · ${target.itemCount} kalem var`
      : target.kind === 'locked'
        ? `${target.no} ${target.status === 'onaylandi' ? 'onaylı' : 'gönderildi'}; eklemek için revizyon gerekir`
        : 'Bu iş için yeni teklif taslağı oluşturulacak';

  const sameHeader = data.others.some((o) => o.photoId === m.photoId);
  const otherHeader = data.others.some((o) => o.photoId !== m.photoId);

  return (
    <View style={{ backgroundColor: colors.surface }}>
      <ScrollView
        style={{ maxHeight: height * 0.72 }}
        contentContainerStyle={{ padding: space[5], paddingBottom: space[3], gap: space[4] }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
        <AppText variant="title3" weight="bold" accessibilityRole="header">
          Teklife ekle
        </AppText>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[3], borderRadius: radius.md, backgroundColor: colors.surface2 }}>
          <Icon name="maximize-2" size={18} color={colors.primaryText} />
          <View style={{ flex: 1 }}>
            <AppText weight="semibold" numberOfLines={1}>
              {measureText(m)}
            </AppText>
            <AppText variant="footnote" tone="tertiary" numberOfLines={1}>
              {m.photoTitle} · {data.jobNo}
            </AppText>
          </View>
        </View>

        <TextField label="Kalem adı" value={name} onChangeText={setName} error={show(errors.name)} hint="Ölçünün adı değişmez." maxLength={120} />

        <View style={{ gap: space[2] }}>
          <AppText variant="subhead" weight="medium" tone="secondary">
            Fiyatlandırma
          </AppText>
          <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', padding: 3, gap: 3, borderRadius: radius.md, backgroundColor: colors.surface2 }}>
            {MODES.map((k) => {
              const on = k === mode;
              return (
                <Pressable
                  key={k}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={PRICING_LABEL[k]}
                  onPress={() => changeMode(k)}
                  style={{ flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: on ? colors.surface : 'transparent', borderWidth: on ? 1 : 0, borderColor: colors.borderStrong }}
                >
                  <AppText variant="subhead" weight="semibold" style={{ color: on ? colors.text : colors.text2 }}>
                    {PRICING_LABEL[k]}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {mode === 'area' ? (
          <View style={{ gap: space[2] }}>
            <AppText variant="subhead" weight="medium" tone="secondary">
              İkinci ölçü
            </AppText>
            {data.others.length === 0 ? (
              <View style={{ padding: space[3], borderRadius: radius.md, backgroundColor: colors.surface2, gap: space[1] }}>
                <AppText weight="semibold">İkinci ölçü yok</AppText>
                <AppText variant="footnote" tone="secondary">
                  m² için iki ölçü gerekir. Editöre dönüp derinlik veya yükseklik ölçüsünü ekleyin ya da Metre / Adet seçin.
                </AppText>
              </View>
            ) : (
              <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: show(errors.second) ? colors.danger : colors.borderStrong, overflow: 'hidden' }}>
                {data.others.map((o, i) => {
                  const on = o.id === secondId;
                  const header = i === 0 && sameHeader ? 'Bu fotoğraf' : o.photoId !== m.photoId && (i === 0 || data.others[i - 1].photoId === m.photoId) && otherHeader ? 'İşin diğer fotoğrafları' : null;
                  return (
                    <View key={o.id}>
                      {header ? (
                        <AppText variant="caption" weight="semibold" tone="tertiary" style={{ paddingHorizontal: space[3], paddingTop: space[2], backgroundColor: colors.surface2 }}>
                          {header.toLocaleUpperCase('tr')}
                        </AppText>
                      ) : null}
                      <Pressable
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={`${measureText(o)}, ${o.photoTitle}`}
                        onPress={() => {
                          setSecondId(o.id);
                          setQtyText(null);
                        }}
                        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.min + 4, paddingHorizontal: space[3], backgroundColor: on ? colors.primarySoft : pressed ? colors.surface2 : colors.surface2 })}
                      >
                        <Icon name={on ? 'check-circle' : 'circle'} size={20} color={on ? colors.primaryText : colors.text3} />
                        <View style={{ flex: 1 }}>
                          <AppText variant="subhead" weight="semibold" numberOfLines={1}>
                            {measureText(o)}
                          </AppText>
                          <AppText variant="caption" tone="tertiary" numberOfLines={1}>
                            {o.photoTitle}
                          </AppText>
                        </View>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
            {show(errors.second) ? (
              <AppText variant="footnote" tone="danger">
                {errors.second}
              </AppText>
            ) : null}
          </View>
        ) : null}

        {mode === 'count' ? (
          <View style={{ gap: space[2] }}>
            <AppText variant="subhead" weight="medium" tone="secondary">
              Adet
            </AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
              <StepButton icon="minus" label="Azalt" disabled={!count.ok || count.value <= 1} onPress={() => count.ok && setCountText(String(count.value - 1))} />
              <TextInput
                value={countText}
                onChangeText={setCountText}
                keyboardType="number-pad"
                inputMode="numeric"
                accessibilityLabel="Adet sayısı"
                maxLength={6}
                style={{ flex: 1, minWidth: 0, minHeight: hit.min, textAlign: 'center', borderWidth: 1, borderRadius: radius.sm, borderColor: count.ok ? colors.borderStrong : colors.danger, color: colors.text, fontFamily: fonts.semibold, fontSize: 20, backgroundColor: colors.surface }}
              />
              <StepButton icon="plus" label="Artır" onPress={() => setCountText(String((count.ok ? count.value : 0) + 1))} />
            </View>
            {errors.count ? (
              <AppText variant="footnote" tone="danger">
                {errors.count}
              </AppText>
            ) : (
              <AppText variant="footnote" tone="tertiary">
                Adet ölçüden hesaplanmaz; ölçü yalnızca kaynak olarak bağlanır.
              </AppText>
            )}
          </View>
        ) : null}

        {mode !== 'count' && (mode === 'length' || second) && c ? (
          <View style={{ gap: space[2] }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space[2] }}>
              <AppText variant="subhead" weight="medium" tone="secondary">
                Hesaplanan miktar
              </AppText>
              <AppText variant="subhead" weight="semibold" tabular style={{ flexShrink: 1, textAlign: 'right' }}>
                {c.formula}
              </AppText>
            </View>
            <TextField
              label="Teklifte kullanılacak miktar"
              value={qtyText ?? qtyInputText(c.calcQtyMicro)}
              onChangeText={(t) => setQtyText(t)}
              keyboardType="decimal-pad"
              inputMode="decimal"
              suffix={unit}
              error={errors.qty}
            />
            {c.manual ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space[2] }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, paddingHorizontal: space[2], paddingVertical: 2, borderRadius: radius.full, backgroundColor: colors.warningSoft }}>
                  <Icon name="edit-3" size={13} color={colors.warningText} />
                  <AppText variant="caption" weight="semibold" style={{ color: colors.warningText, flexShrink: 1 }}>
                    Elle değiştirildi · ölçülen {formatQty(c.calcQtyMicro, unit)}
                  </AppText>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Ölçüden tekrar hesapla" onPress={() => setQtyText(null)} hitSlop={10}>
                  <AppText variant="footnote" weight="semibold" tone="primary">
                    Ölçüden tekrar hesapla
                  </AppText>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        <TextField
          label="Birim fiyat"
          value={priceText}
          onChangeText={setPriceText}
          keyboardType="decimal-pad"
          inputMode="decimal"
          placeholder="Ör. 3.500,00"
          suffix={`₺ / ${unit}`}
          error={show(errors.price)}
          hint={price.ok && price.value === 0 ? 'Ücretsiz kalem olarak eklenecek (0,00 ₺).' : 'KDV hariç birim fiyat'}
        />

        <AppText variant="footnote" tone="tertiary">
          {targetText}
        </AppText>
        {show(errors.line) || serverError ? (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.dangerSoft }}>
            <Icon name="alert-circle" size={18} color={colors.dangerText} />
            <AppText variant="subhead" style={{ flex: 1, color: colors.dangerText }}>
              {serverError ?? errors.line}
            </AppText>
          </View>
        ) : null}
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: space[5], paddingTop: space[3], paddingBottom: Math.max(insets.bottom, space[4]), gap: space[3] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3] }}>
          <View>
            <AppText variant="footnote" tone="secondary">
              Satır toplamı
            </AppText>
            <AppText variant="caption" tone="tertiary">
              KDV hariç
            </AppText>
          </View>
          {c && price.ok ? <AmountText kurus={c.total} size={24} label="Satır toplamı, KDV hariç" /> : <AppText tone="tertiary">—</AppText>}
        </View>
        <View style={{ flexDirection: 'row', gap: space[3] }}>
          <View style={{ flexShrink: 0 }}>
            <Button variant="secondary" label="Vazgeç" onPress={() => goBack()} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Teklife ekle" icon="plus" loading={pending} onPress={() => void submit()} />
          </View>
        </View>
      </View>
    </View>
  );
}

function StepButton({ icon, label, onPress, disabled }: { icon: 'plus' | 'minus'; label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ width: hit.min, height: hit.min, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.borderStrong, opacity: disabled ? 0.4 : 1, backgroundColor: pressed ? colors.surface2 : colors.surface })}
    >
      <Icon name={icon} size={20} color={colors.text} />
    </Pressable>
  );
}
