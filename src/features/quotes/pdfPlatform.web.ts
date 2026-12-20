/**
 * Web: expo-print web'de PDF dosyası üretmez, sistem paylaşımı yoktur.
 * - Görsel QA sürümü: desteklenmez (gerçek PDF iOS/Android'de; QA aynı HTML şablonunu Chromium ile PDF'e basar).
 * - Web demo (EXPO_PUBLIC_DEMO_MODE=true): üretim teklif şablonu tarayıcının yazdırma penceresinde açılır;
 *   ziyaretçi "PDF olarak kaydet" ile gerçek PDF alır. Belge yalnızca tarayıcıda oluşturulur, hiçbir sunucuya gitmez.
 */
import { DEMO_MODE } from '../../demo/config';
import { PdfError, type PdfPlatform } from './quotePdf';

const unsupported = (): Promise<never> => Promise.reject(new PdfError('UNSUPPORTED', 'PDF paylaşımı web önizlemesinde desteklenmez; telefonda kullanın.'));

const documents = new Map<string, string>();
let seq = 0;

type Frame = { srcdoc: string; style: { cssText: string }; title: string; contentWindow: { focus(): void; print(): void } | null; onload: (() => void) | null; remove(): void; setAttribute(k: string, v: string): void };
type Doc = { createElement(t: 'iframe'): Frame; body: { appendChild(n: Frame): void } };

/** Belge başlığı, yazdırma penceresinin önerdiği PDF dosya adıdır. */
function withTitle(html: string, fileName: string): string {
  const title = fileName.replace(/\.pdf$/i, '').replace(/[<>&"]/g, '');
  return /<title>/i.test(html) ? html.replace(/<title>[^<]*<\/title>/i, `<title>${title}</title>`) : html.replace(/<head>/i, `<head><title>${title}</title>`);
}

const demoPrint: PdfPlatform = {
  async createPdf(html, fileName) {
    const uri = `demo-print:${++seq}`;
    documents.clear();
    documents.set(uri, withTitle(html, fileName));
    return uri;
  },
  canShare: async () => true,
  share(uri) {
    const html = documents.get(uri);
    const doc = (globalThis as unknown as { document?: Doc }).document;
    if (!html || !doc) return Promise.reject(new Error('Belge hazır değil'));
    return new Promise<void>((resolve, reject) => {
      const frame = doc.createElement('iframe');
      frame.title = 'Teklif PDF';
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('data-testid', 'quote-print-frame');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      frame.onload = () => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
          resolve();
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
        // Yazdırma penceresi kapanana kadar belge yerinde kalır; sonra temizlenir.
        setTimeout(() => frame.remove(), 60_000);
      };
      frame.srcdoc = html;
      doc.body.appendChild(frame);
    });
  },
};

export const pdfPlatform: PdfPlatform = DEMO_MODE ? demoPrint : { createPdf: unsupported, canShare: unsupported, share: unsupported };
