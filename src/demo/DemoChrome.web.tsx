/**
 * Web demonun uygulama içi küçük parçaları (yalnızca web demo paketi):
 * - DemoOverlays: onay penceresi sunucusu, ilk açılış bilgilendirmesi, kalıcı olmayan depolama uyarısı
 * - DemoBadge: ana sayfa başlığında küçük "DEMO" göstergesi (sürekli alan kaplayan şerit yok)
 * - DemoSettingsSection: Ayarlar → Demo verilerini sıfırla, GitHub bağlantısı, uyarı metni
 * - guardExternalAction: telefon, WhatsApp ve harita bağlantıları demoda açılmaz; nedeni açıkça söylenir
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';

import { AppText } from '../components/ui/AppText';
import { SectionTitle } from '../components/ui/Header';
import { Icon, type IconName } from '../components/ui/Icon';
import { ListGroup, ListRow } from '../components/ui/ListGroup';
import { webLocalStorage } from '../store/webStorage';
import { radius, space } from '../theme/tokens';
import { useTheme } from '../theme/useTheme';
import { DEMO_DISCLAIMER, DEMO_KEYS, DEMO_REPO_URL, DEMO_RESET_PARAM } from './config';
import { demoStorageStatus, onDemoStorageStatus, type DemoStorageStatus } from './demoStartup.web';
import { navigationTarget } from './frameMessages';
import { showWebDialog, WebDialogHost } from './WebDialogHost.web';

export function useDemoStorageStatus(): DemoStorageStatus {
  const [s, setS] = useState(demoStorageStatus);
  useEffect(() => onDemoStorageStatus(setS), []);
  return s;
}

const NOT_PERSISTENT = 'Bu tarayıcı oturumunda değişiklikleriniz kalıcı olarak saklanamıyor; sayfa yenilenince veya kapatılınca kaybolabilir.';

/** İlk açılış bilgilendirmesi (bir kez) ve depolama kalıcı değilse açık uyarı. */
function DemoNotices() {
  const storage = useDemoStorageStatus();
  useEffect(() => {
    const ls = webLocalStorage();
    if (ls?.getItem(DEMO_KEYS.notice)) return;
    showWebDialog(
      'Keşfiyat demosuna hoş geldiniz',
      `${DEMO_DISCLAIMER}\n\nÖrnek veriler kurgusaldır ve yalnızca bu tarayıcıda saklanır; hiçbir sunucuya gönderilmez. Ayarlar’dan istediğiniz zaman sıfırlayabilirsiniz.`,
      [
        {
          text: 'Anladım',
          onPress: () => {
            try {
              ls?.setItem(DEMO_KEYS.notice, '1');
            } catch {
              // yazılamazsa bilgilendirme bir sonraki açılışta yine gösterilir
            }
          },
        },
      ],
      { cancelable: false },
    );
  }, []);
  useEffect(() => {
    if (!storage.persistent) showWebDialog('Değişiklikler kalıcı değil', `${NOT_PERSISTENT}${storage.reason ? `\n\n${storage.reason}` : ''}`);
  }, [storage.persistent, storage.reason]);
  return null;
}

/** Masaüstü tanıtım sayfasındaki "Try it" adımları önizlemedeki uygulamada ilgili ekranı açar. */
function FrameNavigation() {
  useEffect(() => {
    const w = globalThis as unknown as { location: Location; addEventListener(t: 'message', f: (e: { data: unknown; origin: string }) => void): void; removeEventListener(t: 'message', f: (e: { data: unknown; origin: string }) => void): void };
    const onMessage = (e: { data: unknown; origin: string }) => {
      const href = navigationTarget(e.data, e.origin, w.location.origin);
      if (href) router.push(href as never);
    };
    w.addEventListener('message', onMessage);
    return () => w.removeEventListener('message', onMessage);
  }, []);
  return null;
}

export function DemoOverlays() {
  return (
    <>
      <FrameNavigation />
      <DemoNotices />
      <WebDialogHost />
    </>
  );
}

/** Uygulamanın hazır olmadığı durumlarda da (hata ekranı, masaüstü tanıtım) onay penceresi görünsün. */
export function DemoDialogsOnly() {
  return <WebDialogHost />;
}

export function DemoBadge() {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Demo sürümü hakkında"
      onPress={() => showWebDialog('Demo sürümü', `${DEMO_DISCLAIMER}\n\nVeriler yalnızca bu tarayıcıda saklanır. Sıfırlamak için Ayarlar → Demo verilerini sıfırla.`)}
      hitSlop={6}
      style={({ pressed }) => ({ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.full, backgroundColor: colors.primarySoft, opacity: pressed ? 0.7 : 1 })}
    >
      <AppText variant="caption" weight="bold" style={{ color: colors.primaryText, letterSpacing: 0.6 }}>
        DEMO
      </AppText>
    </Pressable>
  );
}

/** Demo sıfırlaması: sayfa sıfırlama isteğiyle yeniden açılır; veritabanı açılmadan önce yalnızca demo verisi silinir. */
export function requestDemoReset(): void {
  const loc = (globalThis as unknown as { location?: Location }).location;
  loc?.replace(`/?${DEMO_RESET_PARAM}=1`);
}

export function openRepository(): void {
  void Linking.openURL(DEMO_REPO_URL).catch(() => undefined);
}

function Row({ icon, title, detail, onPress, label }: { icon: IconName; title: string; detail: string; onPress: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <ListRow onPress={onPress} accessibilityLabel={label}>
      <Icon name={icon} size={20} color={colors.text2} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="body" weight="medium">
          {title}
        </AppText>
        <AppText variant="footnote" tone="secondary" numberOfLines={2}>
          {detail}
        </AppText>
      </View>
      <Icon name="chevron-right" size={20} color={colors.text3} />
    </ListRow>
  );
}

export function DemoSettingsSection() {
  const { colors } = useTheme();
  const storage = useDemoStorageStatus();
  const confirmReset = () =>
    showWebDialog('Demo verileri sıfırlansın mı?', 'Bu tarayıcıda yaptığınız tüm değişiklikler silinir ve kurgusal örnek veriler yeniden yüklenir. Başka sitelerin verilerine dokunulmaz.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sıfırla', style: 'destructive', onPress: requestDemoReset },
    ]);
  return (
    <>
      <SectionTitle title="Demo" />
      <View style={{ flexDirection: 'row', gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.warningSoft }}>
        <Icon name="info" size={18} color={colors.warningText} />
        <AppText variant="footnote" style={{ flex: 1, color: colors.warningText }}>
          {DEMO_DISCLAIMER} {storage.persistent ? 'Veriler yalnızca bu tarayıcıda saklanır.' : NOT_PERSISTENT}
        </AppText>
      </View>
      <ListGroup inset={space[4] + 20 + space[3]}>
        <Row icon="rotate-ccw" title="Demo verilerini sıfırla" detail="Örnek verileri baştan yükler" label="Demo verilerini sıfırla" onPress={confirmReset} />
        <Row icon="github" title="GitHub’da incele" detail="Kaynak kod: github.com/ozgezzcn/kesfiyat" label="GitHub deposunu aç" onPress={openRepository} />
      </ListGroup>
    </>
  );
}

const EXTERNAL_TEXT = {
  call: { title: 'Arama demoda kapalı', body: 'Gerçek uygulamada bu düğme telefonun arama ekranını açar. Demo verileri kurgusal olduğundan arama başlatılmaz.' },
  whatsapp: { title: 'WhatsApp demoda kapalı', body: 'Gerçek uygulamada bu düğme müşteriyle WhatsApp sohbetini açar (mesaj otomatik gönderilmez). Demo verileri kurgusal olduğundan WhatsApp açılmaz.' },
  maps: { title: 'Yol tarifi demoda kapalı', body: 'Gerçek uygulamada bu düğme adresi harita uygulamasında açar. Demo adresleri kurgusal olduğundan harita açılmaz.' },
} as const;

/** Dış eylemi engeller ve nedenini gösterir. Dönüş: engellendi. */
export function guardExternalAction(kind: keyof typeof EXTERNAL_TEXT): boolean {
  const t = EXTERNAL_TEXT[kind];
  showWebDialog(t.title, t.body);
  return true;
}
