import { useLocalSearchParams } from 'expo-router';

import { VoidPaymentScreen } from '../../../features/payments/VoidPaymentScreen';

export default function VoidPayment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <VoidPaymentScreen id={id} />;
}
