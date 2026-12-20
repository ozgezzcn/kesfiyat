import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../../components/ui/AppText';
import { Icon, type IconName } from '../../components/ui/Icon';
import { getJob } from '../../database/repositories/core';
import { useRepo } from '../../database/DatabaseProvider';
import { useDbQuery } from '../../database/useDbQuery';
import { importSamplePhoto } from '../../demo';
import { pickPhoto } from '../../features/photos/pickPhoto';
import { importPickedPhoto } from '../../features/photos/usePhotoImport';
import { usePreferences } from '../../store/preferences';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { goBack } from '../../navigation/goBack';

/**
 * Fotoğraf ekle sayfası (her zaman belirli bir işe bağlı). Kamera / Galeri / Vazgeç.
 * Hata ve izin mesajları sayfanın içinde gösterilir (seçenekleri örten bildirim yok).
 */
export default function AddPhotoSheet() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const ctx = useRepo();
  const bump = usePreferences((s) => s.bumpData);
  const showToast = usePreferences((s) => s.showToast);
  const job = useDbQuery((c) => getJob(c, jobId), `photo-add:${jobId}`);
  const [busy, setBusy] = useState<null | 'pick' | 'save'>(null);
  const [message, setMessage] = useState<string | null>(null);

  const finish = (res: Awaited<ReturnType<typeof importPickedPhoto>>) => {
    setBusy(null);
    if (!res.ok) {
      setMessage(res.message);
      return;
    }
    bump();
    goBack();
    router.push({ pathname: '/photo/[id]', params: { id: res.photoId } });
    if (res.warnings.length) showToast({ text: 'Küçük önizleme oluşturulamadı; fotoğraf güvenle kaydedildi.' });
  };

  /** Yalnızca web demo: depodaki örnek mutfak fotoğrafı (kişisel fotoğraf yüklemeden deneme) */
  const pickSample = async () => {
    if (busy || !importSamplePhoto) return;
    setMessage(null);
    setBusy('save');
    finish(await importSamplePhoto(ctx, jobId));
  };

  const start = async (source: 'camera' | 'library') => {
    if (busy) return;
    setMessage(null);
    setBusy('pick');
    const r = await pickPhoto(source);
    if (r.kind === 'cancel') {
      setBusy(null);
      return;
    }
    if (r.kind === 'denied') {
      setBusy(null);
      const text = 'Fotoğraf çekmek için kamera izni gerekiyor. İsterseniz galeriden de seçebilirsiniz.';
      setMessage(text);
      if (!r.canAskAgain) {
        Alert.alert('Kamera izni kapalı', 'Kamera iznini Ayarlar’dan açabilirsiniz.', [
          { text: 'Vazgeç', style: 'cancel' },
          { text: 'Ayarları aç', onPress: () => void Linking.openSettings() },
        ]);
      }
      return;
    }
    if (r.kind === 'error') {
      setBusy(null);
      setMessage(r.message);
      return;
    }
    setBusy('save');
    finish(await importPickedPhoto(ctx, jobId, r.asset));
  };

  const j = job.status === 'ready' ? job.data : null;
  return (
    <View style={{ backgroundColor: colors.surface, paddingTop: space[5], paddingHorizontal: space[4], paddingBottom: Math.max(insets.bottom, space[4]), gap: space[2] }}>
      <View style={{ paddingHorizontal: space[1], marginBottom: space[1] }}>
        <AppText variant="title3" weight="bold" accessibilityRole="header">
          Fotoğraf ekle
        </AppText>
        <AppText variant="footnote" tone="secondary" numberOfLines={1}>
          {j ? `${j.no} · ${j.title}` : job.status === 'ready' ? 'İş bulunamadı' : ' '}
        </AppText>
      </View>
      {busy === 'save' ? (
        <View style={{ minHeight: 2 * (hit.lg + 8), alignItems: 'center', justifyContent: 'center', gap: space[2] }}>
          <ActivityIndicator color={colors.primary} />
          <AppText variant="subhead" tone="secondary">
            Fotoğraf kaydediliyor…
          </AppText>
        </View>
      ) : (
        <>
          <Option icon="camera" label="Kamera ile çek" sub="Çektiğiniz fotoğraf bu işe kaydedilir" disabled={!j || !!busy} onPress={() => void start('camera')} />
          <Option icon="image" label="Galeriden seç" sub="Telefonunuzdaki bir fotoğrafı ekleyin" disabled={!j || !!busy} onPress={() => void start('library')} />
          {importSamplePhoto ? <Option icon="layers" label="Örnek mutfak fotoğrafı" sub="Demo: kendi fotoğrafınızı yüklemeden deneyin" disabled={!j || !!busy} onPress={() => void pickSample()} /> : null}
        </>
      )}
      {message ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.dangerSoft }}>
          <Icon name="alert-circle" size={18} color={colors.dangerText} />
          <AppText variant="subhead" style={{ flex: 1, color: colors.dangerText }}>
            {message}
          </AppText>
        </View>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Vazgeç" disabled={busy === 'save'} onPress={() => goBack()} style={({ pressed }) => ({ minHeight: hit.min, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: pressed ? colors.surface2 : 'transparent' })}>
        <AppText weight="semibold" tone="secondary">
          Vazgeç
        </AppText>
      </Pressable>
    </View>
  );
}

function Option({ icon, label, sub, onPress, disabled }: { icon: IconName; label: string; sub: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.lg + 8, paddingHorizontal: space[2], borderRadius: radius.md, opacity: disabled ? 0.5 : 1, backgroundColor: pressed ? colors.surface2 : 'transparent' })}
    >
      <View style={{ width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft }}>
        <Icon name={icon} size={21} color={colors.primaryText} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText weight="semibold">{label}</AppText>
        <AppText variant="footnote" tone="tertiary" numberOfLines={1}>
          {sub}
        </AppText>
      </View>
      <Icon name="chevron-right" size={18} color={colors.text3} />
    </Pressable>
  );
}
