import { useCallback, useRef, useState } from 'react';

import type { CustomerQuoteView } from '../../domain/quotes/quote';
import { createAndShareQuotePdf, PdfError, type PdfPlatform, type PdfResult } from './quotePdf';

export type PdfOutcome = { ok: true; result: PdfResult } | { ok: false; code: string; message: string };

/**
 * PDF oluştur + paylaş. Aynı anda tek işlem: çift dokunuşta ikinci çağrı yeni PDF üretmez (BUSY).
 * Paylaşım ekranının açılıp kapanması teklif durumunu değiştirmez.
 */
export function useQuotePdf(platform: PdfPlatform) {
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const share = useCallback(
    async (view: CustomerQuoteView): Promise<PdfOutcome> => {
      if (running.current) return { ok: false, code: 'BUSY', message: 'PDF hazırlanıyor.' };
      running.current = true;
      setPending(true);
      try {
        return { ok: true, result: await createAndShareQuotePdf(view, platform) };
      } catch (e) {
        if (e instanceof PdfError) return { ok: false, code: e.code, message: e.message };
        return { ok: false, code: 'PDF_FAILED', message: 'PDF oluşturulamadı. Tekrar deneyin.' };
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [platform],
  );
  return { share, pending };
}
