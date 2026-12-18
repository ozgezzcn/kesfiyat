import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText } from '../components/ui/AppText';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { IconButton } from '../components/ui/IconButton';
import { Screen } from '../components/ui/Screen';
import { AmountText } from '../components/ui/AmountText';
import { useRepo } from '../database/DatabaseProvider';
import { runNativeSmoke, type SmokeResult } from './nativeSmoke';
import { seedSampleData } from './sampleData';
import { usePreferences, type ThemePreference } from '../store/preferences';
import { space } from '../theme/tokens';

const THEMES: { key: ThemePreference; label: string }[] = [
  { key: 'system', label: 'Sistem' },
  { key: 'light', label: 'Açık' },
  { key: 'dark', label: 'Koyu' },
];

/** Yalnızca geliştirme sürümünde erişilebilir; üretimde ana sayfaya yönlendirir. */
export default function DevMenu() {
  const ctx = useRepo();
  const theme = usePreferences((s) => s.theme);
  const setTheme = usePreferences((s) => s.setTheme);
  const bumpData = usePreferences((s) => s.bumpData);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [smoke, setSmoke] = useState<SmokeResult[] | null>(null);

  const seed = async () => {
    setBusy(true);
    try {
      const done = await seedSampleData(ctx);
      setMsg(done ? 'Örnek veri yüklendi.' : 'Veritabanı boş değil; örnek veri yüklenmedi (mevcut kayıtlar korunur).');
      bumpData();
    } catch (e) {
      setMsg(`Hata: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
        <IconButton icon="arrow-left" label="Geri" onPress={() => router.back()} />
        <AppText variant="title3" weight="bold">
          Geliştirici menüsü
        </AppText>
      </View>
      <Card>
        <AppText weight="semibold">Tema</AppText>
        <AppText variant="footnote" tone="tertiary">
          Varsayılan: Sistem. Tercih cihazda kalıcı olarak saklanır (Ayarlar ekranı sonraki fazda).
        </AppText>
        <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[3] }}>
          {THEMES.map((t) => (
            <View key={t.key} style={{ flex: 1 }}>
              <Button label={t.label} variant={theme === t.key ? 'primary' : 'secondary'} onPress={() => setTheme(t.key)} />
            </View>
          ))}
        </View>
      </Card>
      <Card>
        <AppText weight="semibold">Örnek veri (kurgusal)</AppText>
        <AppText variant="footnote" tone="tertiary">
          Yalnızca boş veritabanına yazılır. Üretim sürümünde bu menü yoktur.
        </AppText>
        <View style={{ marginTop: space[3], gap: space[2] }}>
          <Button label="Örnek veriyi yükle" icon="database" loading={busy} onPress={seed} />
          {msg ? (
            <AppText variant="footnote" tone="secondary">
              {msg}
            </AppText>
          ) : null}
        </View>
      </Card>
      <Card>
        <AppText weight="semibold">Cihaz duman testi</AppText>
        <AppText variant="footnote" tone="tertiary">
          Hermes, BigInt, tutar biçimi, UUID, SQLite sürümü, foreign_keys, şema sürümü ve bütünlük. Salt okunur.
        </AppText>
        <View style={{ marginTop: space[3], gap: space[2] }}>
          <Button label="Testi çalıştır" icon="activity" variant="secondary" onPress={() => void runNativeSmoke(ctx.db).then(setSmoke)} />
          {smoke?.map((r) => (
            <AppText key={r.name} variant="footnote" tone={r.ok ? 'secondary' : 'danger'} selectable>
              {r.ok ? '✓' : '✗'} {r.name}: {r.detail}
            </AppText>
          ))}
        </View>
      </Card>
      <Card>
        <AppText weight="semibold">Tutar gösterimi kontrolü</AppText>
        <AppText variant="footnote" tone="tertiary">
          Dar alanda tutar küçülür, bölünmez ve kesilmez.
        </AppText>
        {[0, 1, 9332040, 15875040, 999999999999, 1000226563779, -409300].map((k) => (
          <AmountText key={k} kurus={k} size={24} />
        ))}
        {[1250, 425000, 9332040].map((k) => (
          <AmountText key={`s${k}`} kurus={k} size={15} />
        ))}
      </Card>
    </Screen>
  );
}
