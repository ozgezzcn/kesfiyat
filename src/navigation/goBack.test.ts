/**
 * Doğrudan bağlantıyla açılan ekranda kayıt sonrası router.back() →
 * "The action 'GO_BACK' was not handled by any navigator". Geçmiş yoksa üst ekrana replace edilir.
 */
import { router } from 'expo-router';

import { goBack } from './goBack';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() } }));
const canGoBack = router.canGoBack as jest.Mock;

beforeEach(() => jest.clearAllMocks());

test('geçmiş varsa geri gider', () => {
  canGoBack.mockReturnValue(true);
  goBack({ pathname: '/job/[id]', params: { id: 'j41' } });
  expect(router.back).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
});

test('geçmiş yoksa (derin bağlantı) GO_BACK göndermez, üst ekrana geçer', () => {
  canGoBack.mockReturnValue(false);
  goBack({ pathname: '/job/[id]', params: { id: 'j41' } });
  expect(router.back).not.toHaveBeenCalled();
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/job/[id]', params: { id: 'j41' } });
});

test('hedef verilmezse ana sayfa', () => {
  canGoBack.mockReturnValue(false);
  goBack();
  expect(router.replace).toHaveBeenCalledWith('/');
});
