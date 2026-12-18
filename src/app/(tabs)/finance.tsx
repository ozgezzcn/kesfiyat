import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FilterChips } from '../../components/ui/Chips';
import { EmptyState } from '../../components/ui/EmptyState';
import { HeaderAction, LargeHeader, SectionTitle, TextLink } from '../../components/ui/Header';
import { ListGroup } from '../../components/ui/ListGroup';
import { Screen } from '../../components/ui/Screen';
import { financeOverview, type DueState, type ReceivableItem } from '../../database/repositories/finance';
import { useDbQuery } from '../../database/useDbQuery';
import { FinancialSummary } from '../../features/home/FinancialSummary';
import { ReceivableRow } from '../../features/finance/ReceivableRow';
import { useGutter } from '../../hooks/useGutter';
import { useToday } from '../../hooks/useToday';
import { space } from '../../theme/tokens';

type Filter = 'all' | 'overdue' | 'today' | 'soon';
const FILTERS: Filter[] = ['all', 'overdue', 'today', 'soon'];
const LABEL: Record<Filter, string> = { all: 'Tümü', overdue: 'Geciken', today: 'Bugün vadeli', soon: 'Yaklaşan' };
const EMPTY: Record<Filter, string> = { all: 'Tahsil edilecek borç yok.', overdue: 'Vadesi geçmiş alacak yok.', today: 'Bugün vadesi dolan alacak yok.', soon: '7 gün içinde vadesi dolan alacak yok.' };
const isFilter = (v: unknown): v is Filter => typeof v === 'string' && (FILTERS as string[]).includes(v);
const match = (f: Filter, d: DueState) => f === 'all' || f === d;

/**
 * Finans: "Kimden ne alacağım?" Özet ana sayfa ile aynı kaynaktan (financeOverview). Onay bekleyen teklifler
 * bekleyen tahsilata EKLENMEZ, ayrı satırda gösterilir. Gider, muhasebe ve grafik bu fazda yok.
 */
const PAGE = 50;

export default function Finance() {
  const { day: today } = useToday();
  const year = Number(today.slice(0, 4));
  const gutter = useGutter();
  const params = useLocalSearchParams<{ filter?: string; at?: string }>();
  const [filter, setFilter] = useState<Filter>(isFilter(params.filter) ? params.filter : 'all');
  const [seenAt, setSeenAt] = useState(params.at);
  // Kademeli çizim: uzun alacak listesinde ilk açılış hızlı kalır (sayılar ve toplam her zaman tam listeden)
  const [shown, setShown] = useState(PAGE);
  const [shownFor, setShownFor] = useState(filter);
  if (shownFor !== filter) {
    setShownFor(filter);
    setShown(PAGE);
  }
  if (params.at !== seenAt) {
    setSeenAt(params.at);
    if (isFilter(params.filter)) setFilter(params.filter);
  }
  const q = useDbQuery((ctx) => financeOverview(ctx, today), `finance:${today}`);
  const data = q.status === 'ready' ? q.data : null;
  const rows: ReceivableItem[] = useMemo(() => (data ? data.receivables.filter((r) => match(filter, r.due)) : []), [data, filter]);
  const options = useMemo(() => FILTERS.map((f) => ({ key: f, label: LABEL[f], count: data ? data.receivables.filter((r) => match(f, r.due)).length : undefined })), [data]);

  return (
    <Screen>
      <LargeHeader title="Finans" subtitle="Kimden ne alacağım?" action={<HeaderAction label="Tahsilat al" icon="credit-card" onPress={() => router.push('/payment/new')} />} />
      {q.status === 'error' ? <AppText tone="danger">Finans okunamadı: {q.message}</AppText> : null}
      {data ? <FinancialSummary s={data.summary} /> : null}

      <SectionTitle title="Alacaklar" meta={data ? String(data.receivables.length) : undefined} action={<TextLink label="Tahsilat geçmişi" onPress={() => router.push('/payments')} />} />
      <FilterChips options={options} value={filter} onChange={setFilter} gutter={gutter} />
      {data && rows.length === 0 ? (
        <EmptyState icon="check-circle" title={EMPTY[filter]} body={filter === 'all' ? 'Alacak yalnızca onaylı tekliften doğar; onay bekleyen teklifler burada sayılmaz.' : undefined} />
      ) : null}
      {rows.length ? (
        <ListGroup inset={space[4]}>
          {rows.slice(0, shown).map((r) => (
            <ReceivableRow key={r.jobId} r={r} year={year} />
          ))}
        </ListGroup>
      ) : null}
      {rows.length > shown ? (
        <View style={{ paddingTop: space[3] }}>
          <Button variant="secondary" label={`Daha fazla göster (${(rows.length - shown).toLocaleString('tr-TR')} alacak daha)`} icon="chevron-down" onPress={() => setShown((n) => n + PAGE)} />
        </View>
      ) : null}
      <View style={{ height: space[2] }} />
    </Screen>
  );
}
