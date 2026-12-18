import { useLocalSearchParams } from 'expo-router';

import { QuoteCostsScreen } from '../../../features/quotes/QuoteCostsScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <QuoteCostsScreen quoteId={id} />;
}
