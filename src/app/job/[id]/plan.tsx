import { useLocalSearchParams } from 'expo-router';

import { PlanScreen } from '../../../features/schedule/PlanScreen';

export default function JobPlan() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  return <PlanScreen jobId={id} kind={kind === 'montaj' ? 'montaj' : 'kesif'} />;
}
