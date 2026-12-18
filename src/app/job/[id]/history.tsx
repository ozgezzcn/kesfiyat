import { useLocalSearchParams } from 'expo-router';

import { AppText } from '../../../components/ui/AppText';
import { FormLayout } from '../../../components/ui/FormLayout';
import { NavBar } from '../../../components/ui/Header';
import { jobHistory } from '../../../database/repositories/core';
import { useDbQuery } from '../../../database/useDbQuery';
import { HistoryList } from '../../../features/jobs/HistoryList';

export default function JobHistoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useDbQuery((ctx) => jobHistory(ctx, id), `history:${id}`);
  return (
    <FormLayout nav={<NavBar title="İş geçmişi" />} keyboard={false}>
      <AppText variant="footnote" tone="secondary">
        Durum değişiklikleri silinmez. Geri alma işlemleri ayrı kayıt olarak eklenir.
      </AppText>
      {q.status === 'ready' ? <HistoryList items={[...q.data].reverse()} /> : null}
    </FormLayout>
  );
}
