import { Redirect } from 'expo-router';
import { lazy, Suspense } from 'react';

/**
 * Geliştirici menüsü yalnızca geliştirme paketinde. Üretim paketinde __DEV__ = false sabit katlanır;
 * import dalı ölü kod olarak atılır, örnek veri ve duman testi pakete girmez (expo export ile doğrulandı).
 */
const Impl = __DEV__ ? lazy(() => import('../../dev/DevMenuScreen')) : null;

export default function DevRoute() {
  if (!Impl) return <Redirect href="/" />;
  return (
    <Suspense fallback={null}>
      <Impl />
    </Suspense>
  );
}
