import { useLocalSearchParams } from 'expo-router';

import { EmptyState } from '../../../components/ui/EmptyState';
import { FormLayout } from '../../../components/ui/FormLayout';
import { NavBar } from '../../../components/ui/Header';
import { getCustomer } from '../../../database/repositories/core';
import { useDbQuery } from '../../../database/useDbQuery';
import { CustomerForm } from '../../../features/customers/CustomerForm';

export default function EditCustomer() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Düzenleme ekranı açılışta bir kez okunur; form durumu sonradan veri yenilense de korunur.
  const q = useDbQuery((ctx) => getCustomer(ctx, id), `customer-edit:${id}`);
  if (q.status === 'ready' && q.data) {
    const c = q.data;
    return <CustomerForm key={c.id} mode="edit" id={c.id} initial={{ name: c.name, type: c.type, phone: c.phone, district: c.district, address: c.address, note: c.note }} />;
  }
  return (
    <FormLayout nav={<NavBar title="Müşteriyi düzenle" />}>
      {q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Müşteri bulunamadı" body={q.status === 'error' ? q.message : undefined} />}
    </FormLayout>
  );
}
