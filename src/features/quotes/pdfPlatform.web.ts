/**
 * Web (yalnızca geliştirme/görsel inceleme): expo-print web'de PDF dosyası üretmez, sistem paylaşımı yoktur.
 * Gerçek PDF iOS/Android'de üretilir; web incelemesi aynı HTML şablonunu Chromium ile PDF'e çevirir (scripts/review-visual).
 */
import { PdfError, type PdfPlatform } from './quotePdf';

const unsupported = (): Promise<never> => Promise.reject(new PdfError('UNSUPPORTED', 'PDF paylaşımı web önizlemesinde desteklenmez; telefonda kullanın.'));

export const pdfPlatform: PdfPlatform = {
  createPdf: unsupported,
  canShare: unsupported,
  share: unsupported,
};
