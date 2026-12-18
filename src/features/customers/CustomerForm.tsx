import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { View, type TextInput } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { createCustomer, findCustomersByPhone, updateCustomer } from '../../database/repositories/core';
import { useAction } from '../../database/useAction';
import { formatPhone, isDirty, toInternational, validateCustomer, type CustomerDraft, type CustomerErrors } from '../../domain/customers/customers';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { newId } from '../../utils/ids';
import { goBack } from '../../navigation/goBack';

export interface CustomerFormProps {
  mode: 'create' | 'edit';
  /** Düzenlemede mevcut müşteri kimliği */
  id?: string;
  initial: CustomerDraft;
  /** Oluşturma sonrası: verilmezse müşteri detayına geçilir (form yığından çıkarılır) */
  onCreated?: (id: string, name: string) => void;
  onCancel?: () => void;
  /** Sayfa (modal) içinde kullanılırken üst çubuk başlığı */
  title?: string;
}

export function CustomerForm({ mode, id, initial, onCreated, onCancel, title }: CustomerFormProps) {
  const { colors } = useTheme();
  const { run, pending, ctx } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const [draftId] = useState(() => id ?? newId('c'));
  const [d, setD] = useState<CustomerDraft>(initial);
  const [errors, setErrors] = useState<CustomerErrors>({});
  const [dupes, setDupes] = useState<{ id: string; name: string }[] | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirty = isDirty(initial, d);
  const disableGuard = useUnsavedGuard(dirty && !onCancel);
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);

  const set = <K extends keyof CustomerDraft>(k: K, v: CustomerDraft[K]) => {
    setD((p) => ({ ...p, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
    if (k === 'phone') {
      setDupes(null);
    }
    setSaveError(null);
  };

  const checkPhone = async (phone: string) => {
    if (!phone.trim()) return [];
    // Salt okuma: veri sürümünü artırmaz; okunamazsa uyarısız devam edilir (kayıt engellenmez).
    const list = await findCustomersByPhone(ctx, phone, mode === 'edit' ? id : undefined).catch(() => []);
    setDupes(list.length ? list : null);
    return list;
  };

  /** ack: kullanıcı mükerrer telefon uyarısını gördü ve yine de kaydetmek istiyor */
  const save = async (ack: boolean) => {
    if (pending) return;
    const { value, errors: errs } = validateCustomer(d);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (value.phone && !ack) {
      const list = await checkPhone(value.phone);
      if (list.length) return; // uyarı gösterildi; kullanıcı "Yine de kaydet" ile onaylar
    }
    const input = { ...value, id: draftId };
    const r = await run((ctx) => (mode === 'create' ? createCustomer(ctx, input) : updateCustomer(ctx, draftId, input).then(() => draftId)));
    if (!r.ok) {
      setSaveError(r.message);
      showToast({ text: r.message, tone: 'danger' });
      return;
    }
    disableGuard();
    if (mode === 'edit') {
      showToast({ text: 'Değişiklikler kaydedildi' });
      goBack();
    } else if (onCreated) {
      onCreated(draftId, value.name);
    } else {
      showToast({ text: 'Müşteri kaydedildi' });
      router.replace({ pathname: '/customer/[id]', params: { id: draftId } });
    }
  };

  const cancel = () => (onCancel ? onCancel() : goBack());

  return (
    <FormLayout
      nav={<NavBar title={title ?? (mode === 'create' ? 'Yeni müşteri' : 'Müşteriyi düzenle')} onBack={cancel} />}
      footer={
        <>
          <View style={{ flexShrink: 0 }}>
            <Button label="Vazgeç" variant="secondary" size="lg" onPress={cancel} disabled={pending} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label={dupes ? 'Yine de kaydet' : 'Kaydet'} icon="check" size="lg" loading={pending} onPress={() => void save(!!dupes)} />
          </View>
        </>
      }
    >
      <TextField
        label="Ad soyad veya firma adı · zorunlu"
        value={d.name}
        onChangeText={(v) => set('name', v)}
        error={errors.name}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        onSubmitEditing={() => phoneRef.current?.focus()}
        submitBehavior="submit"
        maxLength={120}
      />
      <View style={{ gap: space[1] }}>
        <AppText variant="subhead" weight="medium" tone="secondary">
          Tür
        </AppText>
        <View style={{ flexDirection: 'row', gap: space[2] }}>
          <Chip label="Bireysel" selected={d.type === 'bireysel'} onPress={() => set('type', 'bireysel')} />
          <Chip label="Kurumsal" selected={d.type === 'kurumsal'} onPress={() => set('type', 'kurumsal')} />
        </View>
      </View>
      <TextField
        ref={phoneRef}
        label="Telefon"
        value={d.phone}
        onChangeText={(v) => set('phone', v)}
        onBlur={() => {
          if (toInternational(d.phone)?.startsWith('90')) set('phone', formatPhone(d.phone));
          void checkPhone(d.phone);
        }}
        error={errors.phone}
        hint="Ör. 0500 000 00 01 · yurt dışı numaralar + ile"
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        maxLength={24}
      />
      {dupes ? (
        <View accessibilityLiveRegion="polite" style={{ borderRadius: radius.md, backgroundColor: colors.warningSoft, padding: space[3], gap: space[1] }}>
          <AppText variant="subhead" weight="semibold" tone="warning">
            Bu telefon başka müşteride kayıtlı
          </AppText>
          <AppText variant="footnote" tone="warning">
            {dupes.map((x) => x.name).join(', ')}. Aynı kişiyse mevcut kaydı kullanın; farklıysa yine de kaydedebilirsiniz.
          </AppText>
        </View>
      ) : null}
      <TextField label="Semt / ilçe" value={d.district} onChangeText={(v) => set('district', v)} autoCapitalize="words" maxLength={80} />
      <TextField label="Adres" value={d.address} onChangeText={(v) => set('address', v)} multiline autoCapitalize="sentences" textContentType="fullStreetAddress" maxLength={400} />
      <TextField label="Not" value={d.note} onChangeText={(v) => set('note', v)} multiline autoCapitalize="sentences" maxLength={1000} />
      {saveError ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="assertive">
          {saveError}
        </AppText>
      ) : null}
    </FormLayout>
  );

}
