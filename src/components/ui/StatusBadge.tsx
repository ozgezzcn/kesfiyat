import { JOB_STATUS_LABEL, type JobStatus } from '../../domain/jobs/jobs';
import { STATUS_TONE } from '../../theme/tokens';
import { Badge } from './Badge';

/** Her iş durumu ayrı renkte (bkz. STATUS_TONE) ve noktalı; metin her zaman yazılır. */
export function StatusBadge({ status }: { status: JobStatus }) {
  return <Badge label={JOB_STATUS_LABEL[status]} tone={STATUS_TONE[status]} dot a11yLabel={`Durum: ${JOB_STATUS_LABEL[status]}`} />;
}
