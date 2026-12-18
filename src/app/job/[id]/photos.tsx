import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '../../../components/ui/AppText';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { NavBar } from '../../../components/ui/Header';
import { IconButton } from '../../../components/ui/IconButton';
import { GroupedItem, GroupSeparator } from '../../../components/ui/ListGroup';
import { TextField } from '../../../components/ui/TextField';
import { getJob } from '../../../database/repositories/core';
import { listJobPhotos, renamePhoto, setPhotoArchived, type PhotoRecord } from '../../../database/repositories/photos';
import { useAction } from '../../../database/useAction';
import { useDbQuery } from '../../../database/useDbQuery';
import { formatDayMonth, toDayKey } from '../../../domain/dates/dates';
import { PhotoThumb } from '../../../features/photos/PhotoThumb';
import { useGutter } from '../../../hooks/useGutter';
import { usePreferences } from '../../../store/preferences';
import { hit, space } from '../../../theme/tokens';
import { useTheme } from '../../../theme/useTheme';

/** İşin fotoğrafları: aç, yeniden adlandır, kaldır (geri alınabilir arşiv; dosya ve ölçüler silinmez). */
export default function JobPhotos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const gutter = useGutter();
  const { run } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const q = useDbQuery(async (ctx) => ({ job: await getJob(ctx, id), photos: await listJobPhotos(ctx, id) }), `photos:${id}`);
  const [renaming, setRenaming] = useState<PhotoRecord | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const photos = q.status === 'ready' ? q.data.photos : [];
  const year = new Date().getFullYear();

  const archive = async (p: PhotoRecord) => {
    const r = await run((ctx) => setPhotoArchived(ctx, p.id, true));
    if (!r.ok) {
      showToast({ text: r.message, tone: 'danger' });
      return;
    }
    showToast({
      text: `${p.title} kaldırıldı`,
      actionLabel: 'Geri al',
      onAction: () => void run((ctx) => setPhotoArchived(ctx, p.id, false)),
    });
  };
  const confirmRemove = (p: PhotoRecord) => {
    const body = p.measurement_count
      ? `Bu fotoğrafta ${p.measurement_count} ölçü var. Fotoğraf ve ölçüleri listeden kaldırılır; kayıtlar silinmez, hemen geri alabilirsiniz.`
      : 'Fotoğraf listeden kaldırılır; dosya silinmez, hemen geri alabilirsiniz.';
    Alert.alert('Fotoğrafı kaldır?', body, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Kaldır', style: 'destructive', onPress: () => void archive(p) },
    ]);
  };
  const saveName = async () => {
    if (!renaming) return;
    if (!name.trim()) {
      setNameError('Ad boş olamaz.');
      return;
    }
    const r = await run((ctx) => renamePhoto(ctx, renaming.id, name));
    if (!r.ok) {
      setNameError(r.message);
      return;
    }
    setRenaming(null);
  };

  const add = () => router.push({ pathname: '/photo/add', params: { jobId: id } });

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={photos}
        keyExtractor={(p) => p.id}
        ListHeaderComponent={
          <View style={{ gap: space[2], paddingBottom: space[3] }}>
            <NavBar title="Fotoğraflar" right={<IconButton icon="plus" label="Fotoğraf ekle" onPress={add} />} />
            {q.status === 'ready' && q.data.job ? (
              // İş no ve fotoğraf sayısı her zaman görünür; yalnızca uzun iş başlığı kısaltılır.
              <View accessible accessibilityLabel={`${q.data.job.no}, ${q.data.job.title}, ${photos.length} fotoğraf`} style={{ flexDirection: 'row', alignItems: 'baseline', gap: space[1] }}>
                <AppText variant="subhead" tone="secondary" numberOfLines={1} style={{ flexShrink: 0 }}>
                  {q.data.job.no} ·
                </AppText>
                <AppText variant="subhead" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {q.data.job.title}
                </AppText>
                <AppText variant="subhead" tone="secondary" numberOfLines={1} style={{ flexShrink: 0 }}>
                  · {photos.length} fotoğraf
                </AppText>
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <GroupedItem index={index} count={photos.length}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], paddingLeft: space[3] }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.title}, ${item.measurement_count} ölçü. Ölçü editörünü aç`}
                onPress={() => router.push({ pathname: '/photo/[id]', params: { id: item.id } })}
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 76, paddingVertical: space[2] }}
              >
                <PhotoThumb photo={item} size={60} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <AppText weight="semibold" numberOfLines={1}>
                    {item.title}
                  </AppText>
                  <AppText variant="footnote" tone="secondary" numberOfLines={1}>
                    {item.measurement_count ? `${item.measurement_count} ölçü` : 'Ölçü yok'} · {formatDayMonth(toDayKey(new Date(item.created_at)), year)}
                  </AppText>
                </View>
              </Pressable>
              <IconButton
                icon="edit-2"
                label={`${item.title} adını değiştir`}
                onPress={() => {
                  setName(item.title);
                  setNameError(null);
                  setRenaming(item);
                }}
              />
              <IconButton icon="trash-2" label={`${item.title} kaldır`} onPress={() => confirmRemove(item)} />
            </View>
          </GroupedItem>
        )}
        ItemSeparatorComponent={() => <GroupSeparator inset={60 + space[3] * 2} />}
        ListEmptyComponent={
          q.status === 'loading' ? undefined : q.status === 'error' ? (
            <EmptyState icon="alert-circle" title="Fotoğraflar okunamadı" body={q.message} />
          ) : (
            <EmptyState icon="camera" title="Henüz fotoğraf yok" body="Fotoğraf ekleyin, iki nokta işaretleyip metreyle aldığınız ölçüyü girin." action={<Button label="Fotoğraf ekle" icon="camera" onPress={add} />} />
          )
        }
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space[8] }}
      />

      <Modal visible={!!renaming} transparent animationType="fade" onRequestClose={() => setRenaming(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center', padding: space[5], backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: space[5], gap: space[4] }}>
            <AppText variant="title3" weight="semibold" accessibilityRole="header">
              Fotoğraf adı
            </AppText>
            <TextField label="Ad" value={name} onChangeText={(t) => { setName(t); setNameError(null); }} error={nameError} autoFocus maxLength={80} returnKeyType="done" onSubmitEditing={() => void saveName()} />
            <View style={{ flexDirection: 'row', gap: space[3], minHeight: hit.min }}>
              <View style={{ flex: 1 }}>
                <Button variant="secondary" label="Vazgeç" onPress={() => setRenaming(null)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label="Kaydet" onPress={() => void saveName()} />
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
