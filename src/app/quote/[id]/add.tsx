import { useLocalSearchParams } from 'expo-router';

import { ManualItemScreen } from '../../../features/quotes/ManualItemScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ManualItemScreen quoteId={id} />;
}
