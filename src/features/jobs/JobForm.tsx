import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, View, type TextInput } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { DateField } from '../../components/ui/DateField';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { Icon } from '../../components/ui/Icon';
import { TextField } from '../../components/ui/TextField';
import { createJob, getCustomer, updateJob } from '../../database/repositories/core';
import { ensureDraftForJob } from '../../database/repositories/quotes';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import type { DayKey } from '../../domain/dates/dates';
import { cleanName } from '../../domain/text/search';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { newId } from '../../utils/ids';
import { CustomerPicker, type PickedCustomer } from './CustomerPicker';
import { goBack } from '../../navigation/goBack';

const QUICK_TITLES = ['Mutfak dolabı', 'Gardırop', 'TV ünitesi', 'Banyo dolabı', 'Kapı'] as const;

export interface JobDraft {
  customer: PickedCustomer | null;
  title: string;
  address: string;
  dueDay: DayKey | null;
  notes: string;
}

/**
 * afterCreate='photo': fotoğraf akışından gelindi; iş oluşunca doğrudan bu işe fotoğraf ekleme açılır.
 * afterCreate='quote': müşteri detayından "Yeni teklif hazırla"; iş oluşunca taslak teklif açılır.
 */
export function JobForm({ mode, jobId, initial, afterCreate }: { mode: 'create' | 'edit'; jobId?: string; initial: JobDraft; afterCreate?: 'photo' | 'quote' }) {
  const { colors } = useTheme();
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const [id] = useState(() => jobId ?? newId('j'));
  const [d, setD] = useState<JobDraft>(initial);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [errors, setErrors] = useState<{ customer?: string; title?: string }>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const titleRef = useRef<ComponentRef<typeof TextInput>>(null);
  const dirty = d.customer?.id !== initial.customer?.id || d.title !== initial.title || d.address !== initial.address || d.dueDay !== initial.dueDay || d.notes !== initial.notes;
  const disableGuard = useUnsavedGuard(dirty);
  const customerQ = useDbQuery((ctx) => (d.customer ? getCustomer(ctx, d.customer.id) : Promise.resolve(null)), `jobform-customer:${d.customer?.id ?? ''}`);
  const customerAddress = customerQ.status === 'ready' && customerQ.data ? [customerQ.data.address, customerQ.data.district].filter(Boolean).join(', ') : '';

  const set = <K extends keyof JobDraft>(k: K, v: JobDraft[K]) => {
    setD((p) => ({ ...p, [k]: v }));
    setSaveError(null);
    if (k === 'customer' || k === 'title') setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const save = async () => {
    if (pending) return;
    const errs: typeof errors = {};
    if (!d.customer) errs.customer = 'Müşteri seçin veya ekleyin.';
    if (!cleanName(d.title)) errs.title = 'İş başlığı gerekli.';
    setErrors(errs);
    if (errs.customer || errs.title || !d.customer) return;
    const customerId = d.customer.id;
    const r =
      mode === 'create'
        ? await run((ctx) => createJob(ctx, { id, customerId, title: d.title, address: d.address, dueDay: d.dueDay, notes: d.notes }))
        : await run((ctx) => updateJob(ctx, id, { title: d.title, address: d.address, dueDay: d.dueDay, notes: d.notes }).then(() => ({ id, no: '', created: false })));
    if (!r.ok) {
      setSaveError(r.message);
      showToast({ text: r.message, tone: 'danger' });
      return;
    }
    disableGuard();
    if (mode === 'create') {
      showToast({ text: `${r.value.no} oluşturuldu` });
      router.replace({ pathname: '/job/[id]', params: { id } });
      if (afterCreate === 'photo') router.push({ pathname: '/photo/add', params: { jobId: id } });
      if (afterCreate === 'quote') {
        const q = await run((ctx) => ensureDraftForJob(ctx, id));
        if (q.ok) router.push({ pathname: '/quote/[id]', params: { id: q.value.id } });
      }
    } else {
      showToast({ text: 'Değişiklikler kaydedildi' });
      goBack();
    }
  };

  return (
    <FormLayout
      nav={<NavBar title={mode === 'create' ? 'Yeni iş' : 'İşi düzenle'} />}
      footer={
        <View style={{ flex: 1 }}>
          <Button label={mode === 'create' ? 'İşi oluştur' : 'Kaydet'} icon="check" size="lg" loading={pending} onPress={save} />
        </View>
      }
    >
      <View style={{ gap: space[1] }}>
        <AppText variant="subhead" weight="medium" tone="secondary">
          Müşteri{mode === 'create' ? ' · zorunlu' : ''}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={d.customer ? `Müşteri: ${d.customer.name}` : 'Müşteri seç veya ekle'}
          accessibilityHint={mode === 'create' ? 'Müşteri listesini açar' : undefined}
          disabled={mode === 'edit'}
          onPress={() => setPickerOpen(true)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: space[3],
            minHeight: hit.lg,
            paddingHorizontal: space[4],
            borderRadius: radius.md,
            borderWidth: 1,
            borderStyle: d.customer ? 'solid' : 'dashed',
            borderColor: errors.customer ? colors.danger : d.customer ? colors.borderStrong : colors.primary,
            backgroundColor: pressed ? colors.surface2 : colors.surface,
          })}
        >
          <Icon name={d.customer ? 'user' : 'user-plus'} size={20} color={d.customer ? colors.text2 : colors.primaryText} />
          <AppText weight="semibold" numberOfLines={1} style={{ flex: 1, color: d.customer ? colors.text : colors.primaryText }}>
            {d.customer ? d.customer.name : 'Müşteri seç veya ekle'}
          </AppText>
          {mode === 'create' ? <Icon name="chevron-right" size={18} color={colors.text3} /> : null}
        </Pressable>
        {errors.customer ? (
          <AppText variant="footnote" tone="danger">
            {errors.customer}
          </AppText>
        ) : null}
      </View>

      <View style={{ gap: space[2] }}>
        <TextField ref={titleRef} label="İş başlığı · zorunlu" placeholder="Ör. Mutfak dolabı yenileme" value={d.title} onChangeText={(v) => set('title', v)} error={errors.title} autoCapitalize="sentences" maxLength={120} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
          {QUICK_TITLES.map((t) => (
            <Chip key={t} label={t} selected={d.title.trim() === t} onPress={() => set('title', t)} />
          ))}
          <Chip
            label="Diğer"
            onPress={() => {
              if ((QUICK_TITLES as readonly string[]).includes(d.title.trim())) set('title', '');
              titleRef.current?.focus();
            }}
          />
        </View>
      </View>

      <TextField
        label="İş adresi"
        placeholder="Boş bırakılırsa müşteri adresi kullanılır"
        value={d.address}
        onChangeText={(v) => set('address', v)}
        multiline
        maxLength={400}
        hint={mode === 'create' && !d.address.trim() && customerAddress ? `Kullanılacak adres: ${customerAddress}` : mode === 'create' ? 'Adres işe kopyalanır; müşteri adresi sonradan değişse de bu iş etkilenmez.' : undefined}
      />

      <DateField label="Termin / montaj tarihi · isteğe bağlı" value={d.dueDay} onChange={(v) => set('dueDay', v)} hint="Teslim/montaj için. Ödeme vadesi ayrıdır." />

      <TextField label="Not" value={d.notes} onChangeText={(v) => set('notes', v)} multiline maxLength={1000} />

      {mode === 'create' ? (
        <AppText variant="footnote" tone="secondary">
          İş “Keşif” durumunda açılır. Fotoğraf, ölçü ve teklif iş detayından eklenir.
        </AppText>
      ) : null}
      {saveError ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="assertive">
          {saveError}
        </AppText>
      ) : null}

      <CustomerPicker
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={(c) => {
          set('customer', c);
          setPickerOpen(false);
        }}
      />
    </FormLayout>
  );
}
