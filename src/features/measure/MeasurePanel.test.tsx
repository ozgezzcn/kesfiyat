/**
 * Bileşen testi (RNTL, Jest ortamı). Gerçek klavye/odak davranışı cihazda ayrıca denenmelidir.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';

import { MeasurePanel } from './MeasurePanel';

const setup = async (over: Partial<Parameters<typeof MeasurePanel>[0]> = {}) => {
  const onApply = jest.fn();
  const onCancel = jest.fn();
  const onDelete = jest.fn();
  await render(<MeasurePanel kind="create" defaultName="Ölçü 3" initialLabel="" initialText="" initialUnit="cm" onApply={onApply} onCancel={onCancel} {...over} />);
  return { onApply, onCancel, onDelete };
};

describe('MeasurePanel', () => {
  test('yeni ölçü boş açılır (sabit örnek değer yok) ve değerin çizgiden hesaplanmadığını söyler', async () => {
    await setup();
    expect(screen.getByLabelText('Ölçü değeri, cm').props.value).toBe('');
    expect(screen.getByText(/Çizginin uzunluğu ölçüyü değiştirmez/)).toBeTruthy();
    expect(screen.queryByLabelText('Ölçüyü sil')).toBeNull();
  });

  test('boş ve sıfır reddedilir, açıklama gösterilir', async () => {
    const { onApply } = await setup();
    await fireEvent.press(screen.getByLabelText('Ölçüyü ekle'));
    expect(screen.getByText('Ölçü değerini girin.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Ölçü değeri, cm'), '0');
    await fireEvent.press(screen.getByLabelText('Ölçüyü ekle'));
    expect(screen.getByText('Ölçü sıfırdan büyük olmalı.')).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });

  test('virgüllü giriş; birim değişince fiziksel değer korunur; ad boşsa varsayılan', async () => {
    const { onApply } = await setup();
    await fireEvent.changeText(screen.getByLabelText('Ölçü değeri, cm'), '420,5');
    await fireEvent.press(screen.getByLabelText('m'));
    expect(screen.getByLabelText('Ölçü değeri, m').props.value).toBe('4,205');
    await fireEvent.press(screen.getByLabelText('mm'));
    expect(screen.getByLabelText('Ölçü değeri, mm').props.value).toBe('4205');
    await fireEvent.press(screen.getByLabelText('Ölçüyü ekle'));
    expect(onApply).toHaveBeenCalledWith({ label: 'Ölçü 3', valueMm: 4205, unit: 'mm' });
  });

  test('100 cm → m = 1 m (100 m olmaz)', async () => {
    const { onApply } = await setup();
    await fireEvent.changeText(screen.getByLabelText('Ölçü değeri, cm'), '100');
    await fireEvent.press(screen.getByLabelText('m'));
    await fireEvent.press(screen.getByLabelText('Ölçüyü ekle'));
    expect(onApply).toHaveBeenCalledWith({ label: 'Ölçü 3', valueMm: 1000, unit: 'm' });
  });

  test('desteklenmeyen hassasiyet sessizce yuvarlanmaz', async () => {
    const { onApply } = await setup();
    await fireEvent.changeText(screen.getByLabelText('Ölçü değeri, cm'), '42,55');
    await fireEvent.press(screen.getByLabelText('Ölçüyü ekle'));
    expect(screen.getByText(/en fazla 1 ondalık/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
  });

  test('düzenleme: mevcut değer gelir, Vazgeç değeri değiştirmez, Sil görünür', async () => {
    const { onApply, onCancel, onDelete } = await setup({ kind: 'edit', initialLabel: 'Tezgâh', initialText: '4,2', initialUnit: 'm' });
    await render(<MeasurePanel kind="edit" defaultName="Tezgâh" initialLabel="Tezgâh" initialText="4,2" initialUnit="m" onApply={onApply} onCancel={onCancel} onDelete={onDelete} />);
    expect(screen.getByLabelText('Ölçü değeri, m').props.value).toBe('4,2');
    await fireEvent.changeText(screen.getByLabelText('Ölçü değeri, m'), '5');
    await fireEvent.press(screen.getByLabelText('Vazgeç'));
    expect(onCancel).toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Ölçüyü sil'));
    expect(onDelete).toHaveBeenCalled();
  });
});
