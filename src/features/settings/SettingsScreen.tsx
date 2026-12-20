/**
 * Ayarlar: ana sayfadaki avatar/çanta düğmesinden açılır.
 * Firma bilgileri, görünüm (Sistem/Açık/Koyu), yedekleme ve geri yükleme; en altta sade Hakkında (logo, slogan, sürüm).
 */
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { BRAND_NAME, BRAND_SLOGAN, BrandSymbol, BrandWordmark } from '../../components/brand/BrandMark';
import { AppText } from '../../components/ui/AppText';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { Icon, type IconName } from '../../components/ui/Icon';
import { ListGroup, ListRow } from '../../components/ui/ListGroup';
import { Screen } from '../../components/ui/Screen';
import { getCompany } from '../../database/repositories/core';
import { DemoSettingsSection } from '../../demo';
import { useDbQuery } from '../../database/useDbQuery';
import { goBack } from '../../navigation/goBack';
import { usePreferences, type ThemePreference } from '../../store/preferences';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { lastBackupLine } from '../backup/format';
import { useBackupPlatform } from '../backup/useBackupPlatform';
import { readLastBackup } from '../../backup/createBackup';

const THEMES: { key: ThemePreference; label: string; icon: IconName }[] = [
  { key: 'system', label: 'Sistem', icon: 'smartphone' },
  { key: 'light', label: 'Açık', icon: 'sun' },
  { key: 'dark', label: 'Koyu', icon: 'moon' },
];

function RowText({ title, detail }: { title: string; detail?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <AppText variant="body" weight="medium">
        {title}
      </AppText>
      {detail ? (
        <AppText variant="footnote" tone="secondary" numberOfLines={2}>
          {detail}
        </AppText>
      ) : null}
    </View>
  );
}

function LeadIcon({ name }: { name: IconName }) {
  const { colors } = useTheme();
  return <Icon name={name} size={20} color={colors.text2} />;
}

export function SettingsScreen() {
  const { colors, scheme } = useTheme();
  const theme = usePreferences((s) => s.theme);
  const setTheme = usePreferences((s) => s.setTheme);
  const platform = useBackupPlatform();
  const company = useDbQuery((ctx) => getCompany(ctx), 'settings-company');
  const last = useDbQuery(async () => (platform.ok ? readLastBackup(platform.platform.fs) : null), 'settings-last-backup');
  const companyName = company.status === 'ready' ? company.data?.name : undefined;
  const lastText = last.status === 'ready' ? lastBackupLine(last.data) : ' ';
  const version = Constants.expoConfig?.version ?? '—';

  return (
    <Screen>
      <NavBar title="Ayarlar" onBack={() => goBack('/')} />
      <SectionTitle title="Firma" />
      <ListGroup inset={space[4] + 20 + space[3]}>
        <ListRow onPress={() => router.push('/company')} accessibilityLabel="Firma bilgileri" accessibilityHint="Teklifte görünen firma bilgilerini ve logoyu düzenler">
          <LeadIcon name="briefcase" />
          <RowText title="Firma bilgileri" detail={companyName || 'Teklifte görünen ad, telefon, IBAN ve logo'} />
          <Icon name="chevron-right" size={20} color={colors.text3} />
        </ListRow>
      </ListGroup>

      <SectionTitle title="Görünüm" />
      <ListGroup inset={space[4] + 20 + space[3]}>
        {THEMES.map((t) => {
          const selected = theme === t.key;
          return (
            <Pressable
              key={t.key}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`Görünüm: ${t.label}`}
              onPress={() => setTheme(t.key)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[4], minHeight: 52, backgroundColor: pressed ? colors.surface2 : undefined })}
            >
              <LeadIcon name={t.icon} />
              <AppText variant="body" style={{ flex: 1 }}>
                {t.label}
              </AppText>
              {selected ? <Icon name="check" size={20} color={colors.primary} /> : null}
            </Pressable>
          );
        })}
      </ListGroup>
      <AppText variant="footnote" tone="secondary" style={{ marginTop: -space[2] }}>
        Sistem: telefonun açık/koyu ayarını izler.
      </AppText>

      <SectionTitle title="Veriler" />
      <ListGroup inset={space[4] + 20 + space[3]}>
        <ListRow onPress={() => router.push('/settings/backup')} accessibilityLabel="Yedekleme ve geri yükleme" accessibilityHint="Verilerin yedeğini alır veya yedekten geri yükler">
          <LeadIcon name="database" />
          <RowText title="Yedekleme ve geri yükleme" detail={lastText} />
          <Icon name="chevron-right" size={20} color={colors.text3} />
        </ListRow>
      </ListGroup>

      {DemoSettingsSection ? <DemoSettingsSection /> : null}

      <SectionTitle title="Hakkında" />
      <ListGroup inset={space[4] + 20 + space[3]}>
        <View accessible accessibilityLabel={`${BRAND_NAME}. ${BRAND_SLOGAN}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4] }}>
          <BrandSymbol size={44} tone={scheme} />
          <View style={{ flexShrink: 1, gap: space[2] }}>
            <BrandWordmark capHeight={16} color={colors.text} />
            <AppText variant="subhead" tone="secondary">
              {BRAND_SLOGAN}
            </AppText>
          </View>
        </View>
        <ListRow accessibilityLabel={`Uygulama sürümü ${version}`}>
          <LeadIcon name="info" />
          <RowText title="Uygulama sürümü" />
          <AppText variant="body" tone="secondary" tabular>
            {version}
          </AppText>
        </ListRow>
      </ListGroup>
    </Screen>
  );
}
