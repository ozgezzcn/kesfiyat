import { useLocalSearchParams } from 'expo-router';

import { MeasureEditorScreen } from '../../features/measure/MeasureEditorScreen';

export default function PhotoEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MeasureEditorScreen photoId={id} />;
}
