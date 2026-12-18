import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { NavBar } from '../../components/ui/Header';
import { GroupedItem, GroupSeparator } from '../../components/ui/ListGroup';
import { SearchField } from '../../components/ui/SearchField';
import { listJobSummaries, type JobSummary } from '../../database/repositories/views';
import { useDbQuery } from '../../database/useDbQuery';
import { toDayKey } from '../../domain/dates/dates';
import { JobRow } from '../../features/jobs/JobRow';
import { useDebounced } from '../../hooks/useDebounced';
import { useGutter } from '../../hooks/useGutter';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { goBack } from '../../navigation/goBack';

/** Ana sayfa / "+" girişinden: fotoğrafın kaydedileceği iş açıkça seçilir (yanlış işe kayıt yok). */
export default function PickJobForPhoto() {
  const { colors } = useTheme();
  const gutter = useGutter();
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const today = toDayKey(new Date());
  const q = useDbQuery((ctx) => listJobSummaries(ctx, { search: term, filter: 'active', today }), `photo-pick:${term}:${today}`);
  const rows = q.status === 'ready' ? q.data.rows : [];
  const pick = useCallback((id: string) => {
    goBack();
    router.push({ pathname: '/photo/add', params: { jobId: id } });
  }, []);
  const newJob = () => {
    goBack();
    router.push({ pathname: '/job/new', params: { afterCreate: 'photo' } });
  };
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={rows}
        keyExtractor={(j) => j.id}
        renderItem={({ item, index }: { item: JobSummary; index: number }) => (
          <GroupedItem index={index} count={rows.length}>
            <JobRow job={item} today={today} onPress={pick} />
          </GroupedItem>
        )}
        ItemSeparatorComponent={GroupSeparator}
        ListHeaderComponent={
          <View style={{ gap: space[3], paddingBottom: space[3] }}>
            <NavBar title="Fotoğraf hangi işe?" />
            <AppText variant="subhead" tone="secondary">
              Fotoğraf ve ölçüler seçtiğiniz işe kaydedilir.
            </AppText>
            <Button variant="secondary" icon="plus" label="Yeni iş oluştur" onPress={newJob} />
            <SearchField value={search} onChangeText={setSearch} placeholder="İş, müşteri veya numara" />
          </View>
        }
        ListEmptyComponent={
          q.status === 'loading' ? undefined : q.status === 'error' ? (
            <EmptyState icon="alert-circle" title="İşler okunamadı" body={q.message} />
          ) : (
            <EmptyState icon="briefcase" title={term ? 'Sonuç bulunamadı' : 'Aktif iş yok'} body="Yeni bir iş oluşturup fotoğrafı ona ekleyebilirsiniz." />
          )
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space[8] }}
      />
    </SafeAreaView>
  );
}
