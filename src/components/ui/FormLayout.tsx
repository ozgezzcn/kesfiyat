import type { ReactNode, Ref } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useGutter } from '../../hooks/useGutter';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { BottomBar } from './BottomBar';

/**
 * Yığın ekranı iskeleti: üst çubuk + kaydırılabilir içerik + sabit alt eylem çubuğu.
 * Klavye açılınca alt çubuk klavyenin üstüne çıkar (Kaydet her zaman erişilebilir), etkin alan görünür kalır.
 */
export function FormLayout({ nav, children, footer, keyboard = true, scrollRef }: { nav: ReactNode; children: ReactNode; footer?: ReactNode; keyboard?: boolean; scrollRef?: Ref<ScrollViewInstance> }) {
  const { colors } = useTheme();
  const gutter = useGutter();
  const body = (
    <>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space[8], gap: space[4] }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets={false}
      >
        {children}
      </ScrollView>
      {footer ? <BottomBar>{footer}</BottomBar> : null}
    </>
  );
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ paddingHorizontal: gutter }}>{nav}</View>
      {keyboard ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}
