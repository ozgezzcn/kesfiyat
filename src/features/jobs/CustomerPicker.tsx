import { useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, View } from 'react-native';

import { Avatar } from '../../components/ui/Avatar';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { NavBar } from '../../components/ui/Header';
import { Icon } from '../../components/ui/Icon';
import { GroupedItem, GroupSeparator, ListRow } from '../../components/ui/ListGroup';
import { SearchField } from '../../components/ui/SearchField';
import { TextField } from '../../components/ui/TextField';
import { createCustomer } from '../../database/repositories/core';
import { listCustomerSummaries, type CustomerSummary } from '../../database/repositories/views';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { toDayKey } from '../../domain/dates/dates';
import { validateCustomer, EMPTY_CUSTOMER } from '../../domain/customers/customers';
import { useDebounced } from '../../hooks/useDebounced';
import { useGutter } from '../../hooks/useGutter';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { newId } from '../../utils/ids';

export interface PickedCustomer {
  id: string;
  name: string;
}

/**
 * Müşteri seçici (yerel sayfa: iOS'ta aşağı kaydırarak kapanır, Android'de geri tuşu).
 * Arama Türkçe duyarlı; listede yoksa ad (+ telefon) ile hızlı eklenir ve otomatik seçilir.
 * İş formundaki veriler bu sırada korunur (form ekranı kapanmaz).
 */
export function CustomerPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (c: PickedCustomer) => void }) {
  const { colors } = useTheme();
  const gutter = useGutter();
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [addId, setAddId] = useState(() => newId('c'));
  const { run, pending } = useAction();
  const q = useDbQuery((ctx) => listCustomerSummaries(ctx, { search: term, filter: 'all', archived: false, today: toDayKey(new Date()) }), `picker:${term}:${visible}`);
  const rows = q.status === 'ready' ? q.data.rows : [];

  const startAdd = () => {
    setAdding(true);
    setName(search.trim() && !/\d/.test(search) ? search.trim() : '');
    setPhone(/\d{3,}/.test(search) ? search.trim() : '');
    setError(null);
  };
  const add = async () => {
    const v = validateCustomer({ ...EMPTY_CUSTOMER, name, phone });
    if (v.errors.name || v.errors.phone) {
      setError(v.errors.name ?? v.errors.phone ?? null);
      return;
    }
    const r = await run((ctx) => createCustomer(ctx, { id: addId, name: v.value.name, phone: v.value.phone }));
    if (!r.ok) {
      setError(r.message);
      return;
    }
    onPick({ id: r.value, name: v.value.name });
    setAdding(false);
    setSearch('');
    setAddId(newId('c'));
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ paddingHorizontal: gutter, paddingTop: Platform.OS === 'ios' ? space[2] : space[6], gap: space[3], paddingBottom: space[3] }}>
          <NavBar title={adding ? 'Yeni müşteri' : 'Müşteri seç'} onBack={adding ? () => setAdding(false) : onClose} />
          {!adding ? <SearchField value={search} onChangeText={setSearch} placeholder="Ad, semt veya telefon" /> : null}
        </View>
        {adding ? (
          <View style={{ paddingHorizontal: gutter, gap: space[4] }}>
            <TextField label="Ad soyad veya firma adı · zorunlu" value={name} onChangeText={(t) => (setName(t), setError(null))} autoCapitalize="words" autoFocus maxLength={120} />
            <TextField label="Telefon" value={phone} onChangeText={(t) => (setPhone(t), setError(null))} keyboardType="phone-pad" maxLength={24} hint="İsteğe bağlı. Diğer bilgiler müşteri detayından eklenir." />
            {error ? (
              <AppText variant="footnote" tone="danger">
                {error}
              </AppText>
            ) : null}
            <Button label="Ekle ve seç" icon="check" size="lg" loading={pending} onPress={add} />
          </View>
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(c) => c.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space[10] }}
            ListHeaderComponent={
              <View style={{ marginBottom: space[3] }}>
                <ListRow onPress={startAdd} accessibilityLabel="Yeni müşteri ekle" style={{ backgroundColor: colors.primarySoft, borderRadius: 14 }}>
                  <Icon name="user-plus" size={20} color={colors.primaryText} />
                  <AppText weight="semibold" tone="primary" style={{ flex: 1 }}>
                    {search.trim() ? `“${search.trim()}” olarak yeni müşteri ekle` : 'Yeni müşteri ekle'}
                  </AppText>
                </ListRow>
              </View>
            }
            ItemSeparatorComponent={PickerSeparator}
            renderItem={({ item, index }: { item: CustomerSummary; index: number }) => (
              <GroupedItem index={index} count={rows.length}>
                <ListRow onPress={() => onPick({ id: item.id, name: item.name })} accessibilityLabel={`${item.name}${item.district ? `, ${item.district}` : ''} seç`}>
                  <Avatar name={item.name} type={item.type} size={40} />
                  <View style={{ flex: 1 }}>
                    <AppText weight="semibold" numberOfLines={1}>
                      {item.name}
                    </AppText>
                    {item.district || item.phone ? (
                      <AppText variant="subhead" tone="secondary" numberOfLines={1}>
                        {[item.district, item.phone].filter(Boolean).join(' · ')}
                      </AppText>
                    ) : null}
                  </View>
                </ListRow>
              </GroupedItem>
            )}
            ListEmptyComponent={q.status === 'ready' ? <EmptyState icon="search" title={term ? 'Eşleşen müşteri yok' : 'Henüz müşteri yok'} body="Yukarıdan yeni müşteri ekleyebilirsiniz." /> : undefined}
          />
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function PickerSeparator() {
  return <GroupSeparator inset={space[4] + 40 + space[3]} />;
}
