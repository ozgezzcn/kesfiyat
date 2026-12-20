/**
 * Web demo örnek fotoğrafı: depodaki kullanım hakkı doğrulanmış mutfak fotoğrafı (CC0 1.0, THIRD-PARTY-NOTICES.md).
 * Kopya oluşturulmaz; dosya Metro varlığı olarak yalnızca web demo paketine girer. Ziyaretçi kişisel fotoğraf
 * yüklemek zorunda kalmadan ölçü editörünü bu fotoğrafla dener. Fotoğraf hiçbir sunucuya gönderilmez.
 */
import { getAssetByID } from 'react-native-web/dist/modules/AssetRegistry';

import type { RepoContext } from '../database/repositories/context';
import { importPickedPhoto } from '../features/photos/usePhotoImport';
import { DEMO_KITCHEN_PHOTO } from './demoSeed';

// Metro görsel varlığı. Web'de varlık kimliği (sayı), URL veya { uri } dönebilir.
const KITCHEN: unknown = require('../../scripts/review-visual/fixtures/kitchen.jpg');

export function kitchenPhotoUri(): string {
  if (typeof KITCHEN === 'string') return KITCHEN;
  if (KITCHEN && typeof KITCHEN === 'object' && 'uri' in KITCHEN) return String((KITCHEN as { uri: string }).uri);
  if (typeof KITCHEN === 'number') {
    const a = getAssetByID(KITCHEN);
    if (a) return `${a.httpServerLocation}/${a.name}.${a.type}`;
  }
  throw new Error('Örnek fotoğraf bulunamadı.');
}

/** Örnek fotoğrafı işe, gerçek içe aktarma hattıyla ekler (orijinal + önizleme + küçük resim). */
export function importSamplePhoto(ctx: RepoContext, jobId: string) {
  return importPickedPhoto(ctx, jobId, { uri: kitchenPhotoUri(), ...DEMO_KITCHEN_PHOTO, mimeType: 'image/jpeg', fileName: 'ornek-mutfak.jpg' });
}
