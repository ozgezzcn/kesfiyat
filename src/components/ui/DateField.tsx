import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { formatDateWithWeekday, fromDayKey, toDayKey, type DayKey } from '../../domain/dates/dates';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { WebDateInput } from './WebDateInput';

/**
 * Yerel tarih seçici. Değer gün anahtarıdır ("2027-01-08"): saat/UTC kayması olmaz.
 * Geçmiş tarih seçilebilir; değer temizlenebilir (clearable=false ise zorunlu). maxDay verilirse sonrası seçilemez
 * (ör. gerçekleşmiş tahsilat bugünden ileri olamaz). iOS: satır içi takvim; Android: sistem iletişim kutusu;
 * web: tarayıcının tarih girişi (WebDateInput.web.tsx).
 */
export function DateField({
  label,
  value,
  onChange,
  hint,
  clearable = true,
  maxDay,
}: {
  label: string;
  value: DayKey | null;
  onChange: (d: DayKey | null) => void;
  hint?: string;
  clearable?: boolean;
  maxDay?: DayKey;
}) {
  const { colors, scheme } = useTheme();
  const [open, setOpen] = useState(false);
  const current = value ? fromDayKey(value) : fromDayKey(toDayKey(new Date()));
  const maximumDate = maxDay ? fromDayKey(maxDay) : undefined;
  const pick = (d: Date) => {
    const k = toDayKey(d);
    onChange(maxDay && k > maxDay ? maxDay : k);
  };
  const press = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
        maximumDate,
        onValueChange: (_e, d) => pick(d),
      });
    } else {
      setOpen((o) => !o);
    }
  };
  return (
    <View style={{ gap: space[1] }}>
      <AppText variant="subhead" weight="medium" tone="secondary">
        {label}
      </AppText>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: hit.min, borderWidth: 1, borderColor: open ? colors.primary : colors.borderStrong, borderRadius: radius.sm, backgroundColor: colors.surface }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value ? formatDateWithWeekday(value) : 'seçilmedi'}`}
          accessibilityHint="Tarih seçiciyi açar"
          onPress={press}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: space[3], minHeight: hit.min }}
        >
          <Icon name="calendar" size={18} color={colors.text2} />
          <AppText tone={value ? 'default' : 'tertiary'} numberOfLines={1} style={{ flex: 1 }}>
            {value ? formatDateWithWeekday(value) : 'Tarih seçin'}
          </AppText>
          {/* Web: tarayıcının tarih seçicisi (native'de bileşen hiçbir şey çizmez) */}
          {Platform.OS === 'web' ? <WebDateInput label={label} value={value} onChange={onChange} maxDay={maxDay} /> : null}
        </Pressable>
        {value && clearable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label} tarihini temizle`}
            onPress={() => {
              onChange(null);
              setOpen(false);
            }}
            style={{ width: hit.min, height: hit.min, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="x" size={18} color={colors.text2} />
          </Pressable>
        ) : null}
      </View>
      {hint ? (
        <AppText variant="footnote" tone="tertiary">
          {hint}
        </AppText>
      ) : null}
      {open && Platform.OS === 'ios' ? (
        <View style={{ borderRadius: radius.md, backgroundColor: colors.surface, overflow: 'hidden' }}>
          <DateTimePicker
            value={current}
            mode="date"
            display="inline"
            locale="tr-TR"
            themeVariant={scheme}
            accentColor={colors.primary}
            maximumDate={maximumDate}
            onValueChange={(_e, d) => {
              pick(d);
              setOpen(false);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
