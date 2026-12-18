import { Alert } from 'react-native';

import { changeJobStatus, undoStatusChange } from '../../database/repositories/core';
import { useAction } from '../../database/useAction';
import { JOB_STATUS_LABEL, statusChangeNote, type JobStatus } from '../../domain/jobs/jobs';
import type { JobFinance } from '../../domain/payments/payments';
import { usePreferences } from '../../store/preferences';

/**
 * Durum değiştirme akışı: gerekirse finans notuyla onay (tamamlama borcu kapatmaz, onaylandı teklifi onaylamaz,
 * iptal tahsilatı silmez) → tek transaction → "Geri al" bildirimi. Geri alma telafi kaydıdır; arada başka
 * değişiklik olduysa reddedilir ve kullanıcıya söylenir.
 */
export function useChangeStatus() {
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);

  const change = (jobId: string, to: JobStatus, finance: Pick<JobFinance, 'approved' | 'remaining' | 'netCollected'>, after?: () => void) => {
    const go = async () => {
      const r = await run((ctx) => changeJobStatus(ctx, jobId, to));
      if (!r.ok) {
        showToast({ text: r.message, tone: 'danger' });
        return;
      }
      after?.();
      const historyId = r.value.historyId;
      if (!historyId) return;
      showToast({
        text: `Durum: ${JOB_STATUS_LABEL[to]}`,
        actionLabel: 'Geri al',
        onAction: async () => {
          const u = await run((ctx) => undoStatusChange(ctx, jobId, historyId));
          showToast(u.ok ? { text: `Geri alındı · ${JOB_STATUS_LABEL[u.value.restored]}` } : { text: u.message, tone: 'danger' });
        },
      });
    };
    const note = statusChangeNote(to, finance);
    if (to === 'iptal') {
      Alert.alert('İşi iptal et', note ?? 'İş iptal edilir. Kayıtlar ve geçmiş silinmez.', [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'İptal et', style: 'destructive', onPress: () => void go() },
      ]);
    } else if (note) {
      Alert.alert(`${JOB_STATUS_LABEL[to]} olarak işaretle`, note, [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Devam et', onPress: () => void go() },
      ]);
    } else {
      void go();
    }
  };
  return { change, pending };
}
