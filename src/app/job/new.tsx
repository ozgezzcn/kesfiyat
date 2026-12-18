import { useLocalSearchParams } from 'expo-router';

import { getCustomer } from '../../database/repositories/core';
import { useDbQuery } from '../../database/useDbQuery';
import { JobForm } from '../../features/jobs/JobForm';

/** Müşteri detayından açılırsa müşteri önceden seçili gelir. */
export default function NewJob() {
  const { customerId, afterCreate } = useLocalSearchParams<{ customerId?: string; afterCreate?: string }>();
  const q = useDbQuery((ctx) => (customerId ? getCustomer(ctx, customerId) : Promise.resolve(null)), `newjob:${customerId ?? ''}`);
  if (customerId && q.status === 'loading') return null;
  const c = q.status === 'ready' ? q.data : null;
  return <JobForm mode="create" afterCreate={afterCreate === 'photo' || afterCreate === 'quote' ? afterCreate : undefined} initial={{ customer: c ? { id: c.id, name: c.name } : null, title: '', address: '', dueDay: null, notes: '' }} />;
}
