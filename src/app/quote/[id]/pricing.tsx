import { useLocalSearchParams } from 'expo-router';

import { QuotePricingScreen } from '../../../features/quotes/QuotePricingScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <QuotePricingScreen quoteId={id} />;
}
