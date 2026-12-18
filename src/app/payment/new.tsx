import { useLocalSearchParams } from 'expo-router';

import { PaymentEntryScreen } from '../../features/payments/PaymentEntryScreen';

export default function PaymentNew() {
  const { jobId, customerId, refundOf } = useLocalSearchParams<{ jobId?: string; customerId?: string; refundOf?: string }>();
  return <PaymentEntryScreen jobId={jobId || undefined} customerId={customerId || undefined} refundOf={refundOf || undefined} />;
}
