/**
 * Web demo onay penceresi: native Alert.alert çağrıları aynı düğmeler ve geri çağrılarla erişilebilir pencerede
 * sorulur; dış eylemler (arama/WhatsApp/harita) açılmaz, nedeni gösterilir.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';

import { guardExternalAction } from './DemoChrome.web';
import { installWebAlert, useWebDialogs, WebDialogHost } from './WebDialogHost.web';

jest.mock('./demoStartup.web', () => ({ demoStorageStatus: () => ({ persistent: true, reason: null }), onDemoStorageStatus: () => () => undefined }));

beforeEach(async () => {
  await act(async () => useWebDialogs.setState({ queue: [] }));
});

describe('web demo onay penceresi', () => {
  it('Alert.alert → erişilebilir pencere; iptal ve onay düğmeleri native ile aynı geri çağrıları çalıştırır', async () => {
    installWebAlert();
    const onCancel = jest.fn();
    const onConfirm = jest.fn();
    await render(<WebDialogHost />);
    await act(async () =>
      Alert.alert('İşi iptal et', 'İş iptal edilir.', [
        { text: 'Vazgeç', style: 'cancel', onPress: onCancel },
        { text: 'İptal et', style: 'destructive', onPress: onConfirm },
      ]),
    );
    expect(screen.getByText('İşi iptal et')).toBeTruthy();
    // Erişilebilir modal: başlık ve açıklama pencereye bağlı (web'de role="alertdialog" + aria-modal olarak çıkar)
    const dialog = screen.getByText('İşi iptal et').parent;
    expect(dialog?.props).toMatchObject({ role: 'alertdialog', 'aria-modal': true, 'aria-labelledby': 'kd-title-1', 'aria-describedby': 'kd-body-1' });
    await fireEvent.press(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByText('İşi iptal et')).toBeNull();

    await act(async () => Alert.alert('Teklif onaylansın mı?', undefined, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Onayla', onPress: onConfirm }]));
    await fireEvent.press(screen.getByRole('button', { name: 'Onayla' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('pencereler sırayla gösterilir; düğmesiz uyarıda "Tamam" vardır', async () => {
    installWebAlert();
    await render(<WebDialogHost />);
    await act(async () => {
      Alert.alert('Birinci');
      Alert.alert('İkinci');
    });
    expect(screen.getByText('Birinci')).toBeTruthy();
    expect(screen.queryByText('İkinci')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Tamam' }));
    expect(screen.getByText('İkinci')).toBeTruthy();
  });

  it('demoda arama, WhatsApp ve harita bağlantısı açılmaz; nedeni gösterilir', async () => {
    const open = jest.spyOn(Linking, 'openURL');
    await render(<WebDialogHost />);
    for (const kind of ['call', 'whatsapp', 'maps'] as const) {
      await act(async () => {
        expect(guardExternalAction(kind)).toBe(true);
      });
    }
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText('Arama demoda kapalı')).toBeTruthy();
    open.mockRestore();
  });
});
