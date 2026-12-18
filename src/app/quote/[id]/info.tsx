import { useLocalSearchParams } from 'expo-router';

import { QuoteInfoScreen } from '../../../features/quotes/QuoteInfoScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <QuoteInfoScreen quoteId={id} />;
}
