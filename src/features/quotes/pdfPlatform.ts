/**
 * Yerel PDF bağdaştırıcısı: expo-print (HTML → PDF, çevrimdışı) + expo-sharing (sistem paylaşım ekranı).
 * PDF önbellek klasöründe okunur dosya adıyla tutulur; kalıcı belge klasörüne yazılmaz.
 */
import { File, Paths } from 'expo-file-system';
import { printToFileAsync } from 'expo-print';
import { isAvailableAsync, shareAsync } from 'expo-sharing';

import type { PdfPlatform } from './quotePdf';

/** A4: 595 × 842 pt */
const A4 = { width: 595, height: 842 };

export const pdfPlatform: PdfPlatform = {
  async createPdf(html, fileName) {
    const { uri } = await printToFileAsync({ html, ...A4 });
    const target = new File(Paths.cache, fileName);
    if (target.exists) target.delete();
    await new File(uri).move(target);
    return target.uri;
  },
  canShare: () => isAvailableAsync(),
  share: (uri, dialogTitle) => shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle }),
};
