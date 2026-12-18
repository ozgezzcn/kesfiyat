/**
 * Firma profili: teklif belgesinde görünen bilgiler. Yalnızca firma adı zorunlu.
 * SQLite'ta kalıcı (company tablosu). Gönderilmiş/onaylanmış teklifler kilitlendiği andaki bilgileri korur.
 * Geliştirme sürümünde geliştirici menüsü girişi burada (ana sayfa düzenini etkilemez).
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { getCompany, saveCompany, type CompanyRow } from '../../database/repositories/core';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { cleanCompany, validateCompany, type CompanyProfile } from '../../domain/company/company';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { pickLogo } from './logo';
import { goBack } from '../../navigation/goBack';

const toProfile = (c: CompanyRow | null): CompanyProfile => ({
  name: c?.name ?? '',
  ownerName: c?.owner_name ?? '',
  phone: c?.phone ?? '',
  email: c?.email ?? '',
  address: c?.address ?? '',
  taxOffice: c?.tax_office ?? '',
  taxNo: c?.tax_no ?? '',
  iban: c?.iban ?? '',
});

function Form({ company }: { company: CompanyRow | null }) {
  const { colors } = useTheme();
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const init = toProfile(company);
  const [p, setP] = useState(init);
  const [logo, setLogo] = useState(company?.logo_data ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = validateCompany(p);
  const dirty = (Object.keys(init) as (keyof CompanyProfile)[]).some((k) => p[k] !== init[k]) || logo !== (company?.logo_data ?? '');
  const allowLeave = useUnsavedGuard(dirty && !pending);
  const set = (k: keyof CompanyProfile) => (v: string) => setP((x) => ({ ...x, [k]: v }));
  const show = (k: keyof CompanyProfile) => (submitted ? (errors[k] ?? null) : null);

  const save = async () => {
    setSubmitted(true);
    setError(null);
    if (Object.keys(errors).length) return;
    const c = cleanCompany(p);
    const r = await run((ctx) =>
      saveCompany(ctx, { name: c.name, owner_name: c.ownerName, phone: c.phone, email: c.email, address: c.address, tax_office: c.taxOffice, tax_no: c.taxNo, iban: c.iban, logo_data: logo }),
    );
    if (!r.ok) {
      if (r.code !== 'BUSY') setError(r.message);
      return;
    }
    allowLeave();
    goBack();
    showToast({ text: 'Firma bilgileri kaydedildi' });
  };

  const chooseLogo = async () => {
    const r = await pickLogo();
    if (r.kind === 'ok') setLogo(r.data);
    else if (r.kind === 'error') showToast({ text: r.message, tone: 'danger' });
  };

  return (
    <FormLayout
      nav={<NavBar title="Firma profili" />}
      footer={
        <View style={{ flex: 1 }}>
          <Button label="Kaydet" icon="check" loading={pending} onPress={() => void save()} />
        </View>
      }
    >
      <AppText variant="footnote" tone="secondary">
        Bu bilgiler teklif PDF’inde görünür. Yalnızca firma adı zorunludur. Gönderilmiş teklifler, gönderildikleri andaki bilgileri korur.
      </AppText>
      <SectionTitle title="Logo" />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
        <View style={{ width: 72, height: 72, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {logo ? (
            <Image source={{ uri: logo }} style={{ width: 64, height: 64 }} resizeMode="contain" accessibilityLabel="Firma logosu" />
          ) : (
            <AppText variant="caption" style={{ color: '#4B5563' }}>
              Logo yok
            </AppText>
          )}
        </View>
        <View style={{ flex: 1, gap: space[2] }}>
          <Button variant="secondary" icon="image" label={logo ? 'Logoyu değiştir' : 'Logo seç'} onPress={() => void chooseLogo()} />
          {logo ? <Button variant="ghost" label="Logoyu kaldır" onPress={() => setLogo('')} /> : null}
        </View>
      </View>
      <SectionTitle title="Bilgiler" />
      <TextField label="Firma adı" value={p.name} onChangeText={set('name')} maxLength={120} autoCapitalize="words" error={show('name')} />
      <TextField label="Yetkili adı" value={p.ownerName} onChangeText={set('ownerName')} maxLength={80} autoCapitalize="words" textContentType="name" error={show('ownerName')} />
      <TextField label="Telefon" value={p.phone} onChangeText={set('phone')} keyboardType="phone-pad" inputMode="tel" textContentType="telephoneNumber" maxLength={40} error={show('phone')} />
      <TextField label="E-posta" value={p.email} onChangeText={set('email')} keyboardType="email-address" inputMode="email" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" maxLength={120} error={show('email')} />
      <TextField label="Adres" value={p.address} onChangeText={set('address')} multiline maxLength={300} error={show('address')} />
      <SectionTitle title="Vergi ve banka (isteğe bağlı)" />
      <TextField label="Vergi dairesi" value={p.taxOffice} onChangeText={set('taxOffice')} maxLength={80} error={show('taxOffice')} />
      <TextField label="Vergi no / TC kimlik no" value={p.taxNo} onChangeText={set('taxNo')} keyboardType="number-pad" inputMode="numeric" maxLength={20} error={show('taxNo')} />
      <TextField label="IBAN" value={p.iban} onChangeText={set('iban')} autoCapitalize="characters" autoCorrect={false} maxLength={40} placeholder="TR00 0000 0000 0000 0000 0000 00" hint="PDF'te ödeme koşulları altında görünür." error={show('iban')} />
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
      {__DEV__ ? (
        <View style={{ marginTop: space[6] }}>
          <Button variant="ghost" icon="tool" label="Geliştirici menüsü" onPress={() => router.push('/dev')} />
        </View>
      ) : null}
    </FormLayout>
  );
}

export function CompanyProfileScreen() {
  const q = useDbQuery((ctx) => getCompany(ctx), 'company');
  if (q.status !== 'ready') return <FormLayout nav={<NavBar title="Firma profili" />}>{null}</FormLayout>;
  return <Form company={q.data} />;
}
