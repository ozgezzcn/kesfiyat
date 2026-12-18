import { useLocalSearchParams } from 'expo-router';

import { AddToQuoteSheet } from '../../features/quotes/AddToQuoteSheet';

export default function AddQuoteItem() {
  const { measurementId } = useLocalSearchParams<{ measurementId: string }>();
  return <AddToQuoteSheet measurementId={measurementId} />;
}
