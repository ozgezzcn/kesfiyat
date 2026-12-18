import { Pressable, TextInput, View } from 'react-native';

import { fonts, hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { Icon } from './Icon';

export function SearchField({ value, onChangeText, placeholder }: { value: string; onChangeText: (s: string) => void; placeholder: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: hit.min, borderRadius: radius.md, backgroundColor: colors.surface2, paddingLeft: space[3], gap: space[2] }}>
      <Icon name="search" size={18} color={colors.text3} />
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.text3}
        selectionColor={colors.primary}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="never"
        maxFontSizeMultiplier={1.4}
        style={{ flex: 1, fontFamily: fonts.regular, fontSize: 17, color: colors.text, paddingVertical: space[2] }}
      />
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Aramayı temizle" onPress={() => onChangeText('')} style={{ width: hit.min, height: hit.min, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="x-circle" size={18} color={colors.text3} />
        </Pressable>
      ) : null}
    </View>
  );
}
