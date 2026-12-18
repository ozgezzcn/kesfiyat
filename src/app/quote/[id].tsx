import { useLocalSearchParams } from 'expo-router';

import { QuoteDetailScreen } from '../../features/quotes/QuoteDetailScreen';

export default function QuoteDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <QuoteDetailScreen quoteId={id} />;
}
