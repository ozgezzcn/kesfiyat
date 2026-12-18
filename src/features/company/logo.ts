/**
 * Firma logosu: galeriden seçilir, 320 px'e küçültülüp PNG olarak gömülü data URI'ye çevrilir (yaklaşık 20–80 KB).
 * Dosya yolu saklanmaz; PDF'e harici kaynak olmadan gömülür. Orijinal görsel değiştirilmez.
 */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { safeLogo } from '../../domain/quotes/quote';
import { pickPhoto } from '../photos/pickPhoto';

const MAX = 320;

export type LogoOutcome = { kind: 'ok'; data: string } | { kind: 'cancel' } | { kind: 'error'; message: string };

export async function pickLogo(): Promise<LogoOutcome> {
  const r = await pickPhoto('library');
  if (r.kind === 'cancel') return { kind: 'cancel' };
  if (r.kind === 'denied') return { kind: 'error', message: 'Fotoğraflara erişim izni gerekli.' };
  if (r.kind === 'error') return { kind: 'error', message: r.message };
  try {
    const { width, height } = r.asset;
    const ctx = ImageManipulator.manipulate(r.asset.uri);
    if (Math.max(width, height) > MAX) ctx.resize(width >= height ? { width: MAX } : { height: MAX });
    const img = await ctx.renderAsync();
    try {
      const saved = await img.saveAsync({ format: SaveFormat.PNG, base64: true });
      const data = safeLogo(saved.base64 ? `data:image/png;base64,${saved.base64}` : '');
      return data ? { kind: 'ok', data } : { kind: 'error', message: 'Logo çok büyük veya okunamadı. Daha küçük bir görsel seçin.' };
    } finally {
      img.release();
    }
  } catch {
    return { kind: 'error', message: 'Logo işlenemedi. Başka bir görsel deneyin.' };
  }
}
