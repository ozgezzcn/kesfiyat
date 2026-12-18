import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../components/ui/Button';
import { FilterChips } from '../../components/ui/Chips';
import { EmptyState } from '../../components/ui/EmptyState';
import { HeaderAction, LargeHeader } from '../../components/ui/Header';
import { GroupedItem, GroupSeparator } from '../../components/ui/ListGroup';
import { SearchField } from '../../components/ui/SearchField';
import { listJobSummaries, type JobSummary } from '../../database/repositories/views';
import { useDbQuery } from '../../database/useDbQuery';
import { toDayKey } from '../../domain/dates/dates';
import { JOB_FILTER_LABEL, type JobFilter } from '../../domain/jobs/jobs';
import { JobRow } from '../../features/jobs/JobRow';
import { useDebounced } from '../../hooks/useDebounced';
import { useGutter } from '../../hooks/useGutter';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

const FILTERS: JobFilter[] = ['active', 'today', 'late', 'awaiting', 'done', 'all'];
const isFilter = (v: unknown): v is JobFilter => typeof v === 'string' && (FILTERS as string[]).includes(v);

const EMPTY_TEXT: Record<JobFilter, string> = {
  active: 'Aktif iş yok.',
  today: 'Bugün termini veya planı olan iş yok.',
  late: 'Geciken iş yok.',
  awaiting: 'Onay bekleyen iş yok.',
  done: 'Tamamlanan iş yok.',
  all: 'Henüz iş yok.',
};

export default function Jobs() {
  const { colors } = useTheme();
  const gutter = useGutter();
  // Ana sayfa sayaçları filtreyi parametreyle iletir; 'at' her dokunuşta değişir (aynı filtre tekrar seçilebilir).
  const params = useLocalSearchParams<{ filter?: string; at?: string }>();
  const [filter, setFilter] = useState<JobFilter>(isFilter(params.filter) ? params.filter : 'active');
  const [seenAt, setSeenAt] = useState(params.at);
  if (params.at !== seenAt) {
    setSeenAt(params.at);
    if (isFilter(params.filter)) setFilter(params.filter);
  }
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const today = toDayKey(new Date());
  const q = useDbQuery((ctx) => listJobSummaries(ctx, { search: term, filter, today }), `jobs:${filter}:${term}:${today}`);
  const data = q.status === 'ready' ? q.data : null;
  const open = useCallback((id: string) => router.push({ pathname: '/job/[id]', params: { id } }), []);
  const options = useMemo(() => FILTERS.map((f) => ({ key: f, label: JOB_FILTER_LABEL[f], count: data?.counts[f] })), [data]);
  const count = data?.rows.length ?? 0;

  const header = (
    <View style={{ gap: space[3], paddingBottom: space[3] }}>
      <LargeHeader title="İşler" subtitle={data ? `${data.counts.active} aktif iş` : ' '} action={<HeaderAction label="Yeni iş" onPress={() => router.push('/job/new')} />} />
      <SearchField value={search} onChangeText={setSearch} placeholder="İş, müşteri veya numara" />
      <FilterChips options={options} value={filter} onChange={setFilter} gutter={gutter} />
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={data?.rows ?? []}
        keyExtractor={(j) => j.id}
        renderItem={({ item, index }: { item: JobSummary; index: number }) => (
          <GroupedItem index={index} count={count}>
            <JobRow job={item} today={today} onPress={open} />
          </GroupedItem>
        )}
        ItemSeparatorComponent={GroupSeparator}
        ListHeaderComponent={header}
        ListEmptyComponent={
          q.status === 'loading' ? undefined : q.status === 'error' ? (
            <EmptyState icon="alert-circle" title="İşler okunamadı" body={q.message} />
          ) : term ? (
            <EmptyState icon="search" title="Sonuç bulunamadı" body={`“${term}” için ${JOB_FILTER_LABEL[filter].toLocaleLowerCase('tr')} filtresinde iş yok.`} />
          ) : data?.counts.all === 0 ? (
            <EmptyState icon="briefcase" title="Henüz iş yok" body="İlk işinizi oluşturun; fotoğraf, ölçü ve teklif işin içinden eklenir." action={<Button label="Yeni iş" icon="plus" onPress={() => router.push('/job/new')} />} />
          ) : (
            <EmptyState icon="check-circle" title={EMPTY_TEXT[filter]} />
          )
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space[8] }}
        initialNumToRender={12}
        windowSize={9}
      />
    </SafeAreaView>
  );
}
