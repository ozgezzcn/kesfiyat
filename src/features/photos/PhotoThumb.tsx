import { useState } from 'react';
import { Image, View } from 'react-native';

import { Icon } from '../../components/ui/Icon';
import type { PhotoRecord } from '../../database/repositories/photos';
import { radius } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { photoFileExists, photoUri } from './expoPhotoFiles';

/** Küçük resim; yoksa önizleme, o da yoksa orijinal. Dosya eksikse çökme yerine yer tutucu. */
export function PhotoThumb({ photo, size }: { photo: Pick<PhotoRecord, 'thumbnail_path' | 'preview_path' | 'relative_path'>; size: number }) {
  const { colors } = useTheme();
  const [failed, setFailed] = useState(false);
  const [path] = useState(() => [photo.thumbnail_path, photo.preview_path, photo.relative_path].find((p) => p && photoFileExists(p)) ?? null);
  return (
    <View style={{ width: size, height: size, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
      {path && !failed ? (
        <Image source={{ uri: photoUri(path) }} style={{ width: size, height: size }} resizeMode="cover" onError={() => setFailed(true)} accessibilityIgnoresInvertColors />
      ) : (
        <Icon name="image" size={Math.round(size / 3)} color={colors.text3} />
      )}
    </View>
  );
}
