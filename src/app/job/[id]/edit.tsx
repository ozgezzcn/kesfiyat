import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { EmptyState } from '../../../components/ui/EmptyState';
import { FormLayout } from '../../../components/ui/FormLayout';
import { NavBar } from '../../../components/ui/Header';
import { getJobDetail } from '../../../database/repositories/views';
import { useDbQuery } from '../../../database/useDbQuery';
import { toDayKey } from '../../../domain/dates/dates';
import { JobForm, type JobDraft } from '../../../features/jobs/JobForm';

export default function EditJob() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useDbQuery((ctx) => getJobDetail(ctx, id, toDayKey(new Date())), `job-edit:${id}`);
  // İlk okunan değer form başlangıcı olarak sabitlenir (sonraki yenilemeler formu sıfırlamaz).
  const [initial, setInitial] = useState<JobDraft | null>(null);
  if (!initial && q.status === 'ready' && q.data) {
    const j = q.data.job;
    setInitial({ customer: { id: j.customer_id, name: j.customer_name }, title: j.title, address: j.address, dueDay: j.due_day, notes: j.notes });
  }
  if (initial) return <JobForm mode="edit" jobId={id} initial={initial} />;
  return (
    <FormLayout nav={<NavBar title="İşi düzenle" />}>
      {q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="İş bulunamadı" body={q.status === 'error' ? q.message : undefined} />}
    </FormLayout>
  );
}
