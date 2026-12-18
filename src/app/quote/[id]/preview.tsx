import { useLocalSearchParams } from 'expo-router';

import { QuotePreviewScreen } from '../../../features/quotes/QuotePreviewScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <QuotePreviewScreen quoteId={id} />;
}
