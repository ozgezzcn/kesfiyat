import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { QuickActions } from './QuickActions';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

test('Fotoğraf / Ölçü: önce iş seçimine gider (yanlış işe kayıt yok)', async () => {
  await render(<QuickActions />);
  await fireEvent.press(screen.getByLabelText('Fotoğraf / Ölçü'));
  expect(router.push).toHaveBeenCalledWith('/photo/pick-job');
});

test('Tahsilat al: aktif, "Yakında" değil; tahsilat girişine gider', async () => {
  await render(<QuickActions />);
  expect(screen.queryByText(/Yakında/)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Tahsilat al'));
  expect(router.push).toHaveBeenCalledWith('/payment/new');
});
