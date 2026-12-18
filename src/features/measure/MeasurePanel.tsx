/**
 * Manuel ölçü değeri paneli. Değer çizgi uzunluğundan HESAPLANMAZ: kullanıcı metreyle aldığı ölçüyü girer.
 * - Yeni ölçüde değer alanı boş açılır (örnek/sabit değer yok), sayısal klavye otomatik açılır.
 * - Birim değişince fiziksel ölçü korunur (420 cm → 4,2 m); geçersiz değer sessizce yuvarlanmaz, açıklanır.
 * - Vazgeç: düzenlemede eski değer kalır; yeni ölçüde çizgi kaydedilmez.
 */
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { convertLengthInput, validateLengthInput, type LengthUnit } from '../../domain/measurements/measurements';
import { dark, fonts, hit, radius, space } from '../../theme/tokens';

const C = dark;
const UNITS: LengthUnit[] = ['mm', 'cm', 'm'];

export interface PanelResult {
  label: string;
  valueMm: number;
  unit: LengthUnit;
}

export function MeasurePanel({
  kind,
  defaultName,
  initialLabel,
  initialText,
  initialUnit,
  onApply,
  onCancel,
  onDelete,
}: {
  kind: 'create' | 'edit';
  defaultName: string;
  initialLabel: string;
  initialText: string;
  initialUnit: LengthUnit;
  onApply: (r: PanelResult) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [text, setText] = useState(initialText);
  const [unit, setUnit] = useState<LengthUnit>(initialUnit);
  const [error, setError] = useState<string | null>(null);
  const valueRef = useRef<ComponentRef<typeof TextInput>>(null);

  const apply = () => {
    const r = validateLengthInput(text, unit);
    if (!r.ok) {
      setError(r.message);
      valueRef.current?.focus();
      return;
    }
    onApply({ label: label.trim().replace(/\s+/g, ' ').slice(0, 60) || defaultName, valueMm: r.mm, unit });
  };

  const switchUnit = (u: LengthUnit) => {
    setText((t) => convertLengthInput(t, unit, u));
    setUnit(u);
    setError(null);
  };

  return (
    <View style={styles.panel} accessibilityViewIsModal>
      <View style={styles.headRow}>
        <AppText variant="subhead" weight="semibold" style={{ color: C.editorText }}>
          {kind === 'create' ? 'Ölçü değerini girin' : 'Ölçüyü düzenle'}
        </AppText>
        {onDelete ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Ölçüyü sil" onPress={onDelete} hitSlop={8} style={styles.delete}>
            <AppText variant="footnote" weight="semibold" style={{ color: C.dangerText }}>
              Sil
            </AppText>
          </Pressable>
        ) : null}
      </View>
      <AppText variant="footnote" style={{ color: C.editorText2 }}>
        Metreyle ölçtüğünüz değeri yazın. Çizginin uzunluğu ölçüyü değiştirmez.
      </AppText>

      <View style={styles.valueRow}>
        <TextInput
          ref={valueRef}
          value={text}
          onChangeText={(t) => {
            setText(t);
            if (error) setError(null);
          }}
          autoFocus
          keyboardType="decimal-pad"
          inputMode="decimal"
          placeholder="Ör. 240"
          placeholderTextColor={C.text3}
          returnKeyType="done"
          onSubmitEditing={apply}
          accessibilityLabel={`Ölçü değeri, ${unit}`}
          maxLength={12}
          style={[styles.value, { borderColor: error ? C.danger : C.borderStrong }]}
        />
        <View style={styles.units} accessibilityRole="radiogroup">
          {UNITS.map((u) => {
            const on = u === unit;
            return (
              <Pressable key={u} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={u} onPress={() => switchUnit(u)} style={[styles.unit, on && { backgroundColor: C.primary }]}>
                <AppText variant="subhead" weight="semibold" style={{ color: on ? C.onPrimary : C.editorText }}>
                  {u}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </View>
      {error ? (
        <AppText variant="footnote" style={{ color: C.dangerText }} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}

      <TextInput
        value={label}
        onChangeText={setLabel}
        placeholder={defaultName}
        placeholderTextColor={C.text3}
        accessibilityLabel="Ölçü adı (isteğe bağlı)"
        returnKeyType="done"
        onSubmitEditing={apply}
        maxLength={60}
        style={styles.name}
      />

      <View style={styles.actions}>
        <View style={{ flex: 1 }}>
          <EditorButton label="Vazgeç" onPress={onCancel} />
        </View>
        <View style={{ flex: 1.4 }}>
          <EditorButton primary label={kind === 'create' ? 'Ölçüyü ekle' : 'Uygula'} onPress={apply} />
        </View>
      </View>
    </View>
  );
}

/** Editör her temada koyu: uygulama temasını izleyen ortak Button yerine sabit koyu düğme. */
export function EditorButton({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.btn, { backgroundColor: primary ? (pressed ? '#2BBF86' : C.primary) : pressed ? C.surface3 : C.surface2 }]}
    >
      <AppText variant="body" weight="semibold" numberOfLines={1} style={{ color: primary ? C.onPrimary : C.editorText }}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { minHeight: hit.min, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[4] },
  panel: {
    backgroundColor: C.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space[4],
    paddingTop: space[4],
    paddingBottom: space[3],
    gap: space[3],
    borderTopWidth: 1,
    borderColor: C.borderStrong,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  delete: { minHeight: 32, paddingHorizontal: space[2], justifyContent: 'center' },
  valueRow: { flexDirection: 'row', gap: space[2], alignItems: 'stretch' },
  value: {
    flex: 1,
    minWidth: 0, // web: input doğal genişliği satırı taşırmasın (native varsayılanla aynı)
    minHeight: hit.lg,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    color: C.editorText,
    backgroundColor: C.surface2,
    fontFamily: fonts.semibold,
    fontSize: 24,
    fontVariant: ['tabular-nums'],
  },
  units: { flexDirection: 'row', backgroundColor: C.surface2, borderRadius: radius.md, padding: 3, gap: 2 },
  unit: { minWidth: 46, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  name: {
    minHeight: hit.min,
    borderWidth: 1,
    borderColor: C.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    color: C.editorText,
    backgroundColor: C.surface2,
    fontFamily: fonts.regular,
    fontSize: 17,
  },
  actions: { flexDirection: 'row', gap: space[3] },
});
