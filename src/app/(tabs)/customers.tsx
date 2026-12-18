import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../components/ui/Button';
import { FilterChips } from '../../components/ui/Chips';
import { EmptyState } from '../../components/ui/EmptyState';
import { HeaderAction, LargeHeader } from '../../components/ui/Header';
import { GroupedItem, GroupSeparator } from '../../components/ui/ListGroup';
import { SearchField } from '../../components/ui/SearchField';
import { listCustomerSummaries, type CustomerFilter, type CustomerSummary } from '../../database/repositories/views';
import { useDbQuery } from '../../database/useDbQuery';
import { toDayKey } from '../../domain/dates/dates';
import { CustomerRow } from '../../features/customers/CustomerRow';
import { useDebounced } from '../../hooks/useDebounced';
import { useGutter } from '../../hooks/useGutter';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

type ViewKey = CustomerFilter | 'archived';
const LABEL: Record<ViewKey, string> = { all: 'Tümü', balance: 'Açık bakiye', active: 'Aktif işi olan', overdue: 'Geciken ödeme', archived: 'Arşiv' };

function CustomerSeparator() {
  return <GroupSeparator inset={space[4] + 44 + space[3]} />;
}

export default function Customers() {
  const { colors } = useTheme();
  const gutter = useGutter();
  const [view, setView] = useState<ViewKey>('all');
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const today = toDayKey(new Date());
  const archived = view === 'archived';
  const filter: CustomerFilter = archived ? 'all' : view;
  const q = useDbQuery((ctx) => listCustomerSummaries(ctx, { search: term, filter, archived, today }), `customers:${view}:${term}:${today}`);
  const data = q.status === 'ready' ? q.data : null;
  const open = useCallback((id: string) => router.push({ pathname: '/customer/[id]', params: { id } }), []);
  const options = useMemo(
    () => (['all', 'balance', 'active', 'overdue', 'archived'] as ViewKey[]).map((k) => ({ key: k, label: LABEL[k], count: k === 'archived' || archived ? undefined : data?.counts[k] })),
    [data, archived],
  );
  const count = data?.rows.length ?? 0;
  const add = () => router.push('/customer/new');

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={data?.rows ?? []}
        keyExtractor={(c) => c.id}
        renderItem={({ item, index }: { item: CustomerSummary; index: number }) => (
          <GroupedItem index={index} count={count}>
            <CustomerRow c={item} onPress={open} />
          </GroupedItem>
        )}
        ItemSeparatorComponent={CustomerSeparator}
        ListHeaderComponent={
          <View style={{ gap: space[3], paddingBottom: space[3] }}>
            <LargeHeader
              title="Müşteriler"
              subtitle={data ? (archived ? `${data.total} arşivlenmiş` : `${data.total} kişi ve firma`) : ' '}
              action={<HeaderAction label="Ekle" onPress={add} />}
            />
            <SearchField value={search} onChangeText={setSearch} placeholder="Ad, semt veya telefon" />
            <FilterChips options={options} value={view} onChange={setView} gutter={gutter} />
          </View>
        }
        ListEmptyComponent={
          q.status === 'loading' ? undefined : q.status === 'error' ? (
            <EmptyState icon="alert-circle" title="Müşteriler okunamadı" body={q.message} />
          ) : term ? (
            <EmptyState icon="search" title="Sonuç bulunamadı" body={`“${term}” ile eşleşen müşteri yok. Ad, semt, adres veya telefonla arayabilirsiniz.`} />
          ) : archived ? (
            <EmptyState icon="archive" title="Arşivde müşteri yok" />
          ) : data?.total === 0 ? (
            <EmptyState icon="users" title="Henüz müşteri yok" body="Yalnızca adla bile ekleyebilirsiniz; telefon ve adres sonra eklenir." action={<Button label="Müşteri ekle" icon="user-plus" onPress={add} />} />
          ) : (
            <EmptyState icon="check-circle" title={`${LABEL[view]} filtresinde müşteri yok`} />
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
