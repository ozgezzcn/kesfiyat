/**
 * Web demo onay penceresi. React Native Web'de Alert.alert hiçbir şey göstermez; native'de sistem Alert'i olan tüm
 * onaylar (iptal, silme, kaydedilmemiş değişiklik, kilitli teklif…) web demoda bu erişilebilir pencereyle sorulur.
 * Düğmeler ve geri çağrılar native Alert ile aynıdır; uygulama ekranları değişmez.
 *
 * Erişilebilirlik: role="alertdialog", aria-modal, başlık/açıklama bağlantısı; açılınca güvenli düğmeye odak,
 * Esc = Vazgeç (iptal düğmesi varsa), Tab odağı pencere içinde döner, kapanınca odak önceki öğeye döner.
 */
import { useEffect, useRef } from 'react';
import { Alert, Pressable, View, type AlertButton, type AlertOptions } from 'react-native';
import { create } from 'zustand';

import { AppText } from '../components/ui/AppText';
import { radius, space } from '../theme/tokens';
import { useTheme } from '../theme/useTheme';

export interface WebDialog {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  cancelable: boolean;
  onDismiss?: () => void;
}

interface DialogState {
  queue: WebDialog[];
  push: (d: Omit<WebDialog, 'id'>) => void;
  close: (id: number) => void;
}

let seq = 0;
export const useWebDialogs = create<DialogState>((set) => ({
  queue: [],
  push: (d) => set((s) => ({ queue: [...s.queue, { ...d, id: ++seq }] })),
  close: (id) => set((s) => ({ queue: s.queue.filter((x) => x.id !== id) })),
}));

export function showWebDialog(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions): void {
  useWebDialogs.getState().push({
    title,
    message,
    buttons: buttons?.length ? buttons : [{ text: 'Tamam' }],
    cancelable: options?.cancelable ?? true,
    onDismiss: options?.onDismiss,
  });
}

let installed = false;
/** Alert.alert'i web demo penceresine bağlar (yalnızca web demo paketinde çağrılır). */
export function installWebAlert(): void {
  if (installed) return;
  installed = true;
  (Alert as unknown as { alert: typeof showWebDialog }).alert = showWebDialog;
}

type Focusable = { focus(): void };
type El = Focusable & { contains(n: unknown): boolean; querySelectorAll(s: string): ArrayLike<Focusable> };
type KeyEv = { key: string; shiftKey: boolean; preventDefault(): void };
type Doc = { activeElement: unknown; addEventListener(t: 'keydown', f: (e: KeyEv) => void, c?: boolean): void; removeEventListener(t: 'keydown', f: (e: KeyEv) => void, c?: boolean): void };

function DialogView({ d }: { d: WebDialog }) {
  const { colors } = useTheme();
  const close = useWebDialogs((s) => s.close);
  const box = useRef<unknown>(null);
  const safe = useRef<unknown>(null);
  const cancel = d.buttons.find((b) => b.style === 'cancel');

  const press = (b: AlertButton | null) => {
    close(d.id);
    if (b) b.onPress?.();
    else d.onDismiss?.();
  };

  useEffect(() => {
    const doc = (globalThis as unknown as { document?: Doc }).document;
    if (!doc) return;
    const previous = doc.activeElement as Focusable | null;
    // Güvenli düğmeye odak: iptal varsa iptal, yoksa ilk düğme
    (safe.current as unknown as Focusable | null)?.focus();
    const onKey = (e: KeyEv) => {
      const root = box.current as unknown as El | null;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (cancel) {
          close(d.id);
          cancel.onPress?.();
        } else if (d.cancelable) {
          close(d.id);
          d.onDismiss?.();
        }
        return;
      }
      if (e.key === 'Tab' && root) {
        const items = Array.from(root.querySelectorAll('[role="button"]'));
        if (!items.length) return;
        const i = items.indexOf(doc.activeElement as Focusable);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === -1 || i === items.length - 1 ? 0 : i + 1;
        e.preventDefault();
        items[next].focus();
      }
    };
    doc.addEventListener('keydown', onKey, true);
    return () => {
      doc.removeEventListener('keydown', onKey, true);
      try {
        previous?.focus();
      } catch {
        // önceki öğe artık yok
      }
    };
  }, [cancel, close, d]);

  const ordered = cancel ? [cancel, ...d.buttons.filter((b) => b !== cancel)] : d.buttons;
  const stacked = ordered.length > 2 || ordered.some((b) => (b.text ?? '').length > 14);
  const titleId = `kd-title-${d.id}`;
  const bodyId = `kd-body-${d.id}`;
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 10000, alignItems: 'center', justifyContent: 'center', padding: space[5] }}>
      <Pressable
        accessibilityLabel="Pencereyi kapat"
        accessible={false}
        tabIndex={-1}
        onPress={() => {
          if (d.cancelable && !cancel) press(null);
        }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(6, 12, 10, 0.48)' }}
      />
      <View
        ref={box as never}
        role="alertdialog"
        aria-modal
        aria-labelledby={titleId}
        aria-describedby={d.message ? bodyId : undefined}
        style={{ width: '100%', maxWidth: 340, borderRadius: radius.lg, backgroundColor: colors.surface, padding: space[5], gap: space[3], borderWidth: 1, borderColor: colors.border, boxShadow: '0 18px 48px rgba(0,0,0,0.28)' }}
      >
        <AppText nativeID={titleId} variant="title3" weight="bold">
          {d.title}
        </AppText>
        {d.message ? (
          <AppText nativeID={bodyId} variant="subhead" tone="secondary">
            {d.message}
          </AppText>
        ) : null}
        <View style={{ flexDirection: stacked ? 'column' : 'row', gap: space[2], marginTop: space[2] }}>
          {ordered.map((b, i) => {
            const destructive = b.style === 'destructive';
            const isCancel = b.style === 'cancel';
            const primary = !isCancel && !destructive && i === ordered.length - 1;
            const bg = destructive ? colors.dangerSoft : primary ? colors.primary : colors.surface2;
            const fg = destructive ? colors.dangerText : primary ? colors.onPrimary : colors.text;
            return (
              <Pressable
                key={`${b.text}-${i}`}
                ref={i === 0 ? (safe as never) : undefined}
                accessibilityRole="button"
                accessibilityLabel={b.text}
                onPress={() => press(b)}
                style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => ({
                  flex: stacked ? undefined : 1,
                  minHeight: 46,
                  paddingHorizontal: space[3],
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: radius.md,
                  backgroundColor: bg,
                  opacity: pressed ? 0.85 : 1,
                  outlineStyle: focused ? 'solid' : undefined,
                  outlineWidth: focused ? 2 : undefined,
                  outlineColor: focused ? colors.primary : undefined,
                  outlineOffset: 2,
                })}
              >
                <AppText weight="semibold" style={{ color: fg, textAlign: 'center' }}>
                  {b.text}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/** Sıradaki pencere (aynı anda bir tane). Kök düzende, tüm ekranların üstünde gösterilir. */
export function WebDialogHost() {
  const current = useWebDialogs((s) => s.queue[0]);
  return current ? <DialogView key={current.id} d={current} /> : null;
}
