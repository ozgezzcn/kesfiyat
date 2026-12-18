import { useLocalSearchParams } from 'expo-router';

import { EditQuoteItemScreen } from '../../../features/quotes/EditQuoteItemScreen';

export default function EditQuoteItem() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EditQuoteItemScreen itemId={id} />;
}
