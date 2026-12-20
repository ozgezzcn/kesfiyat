/**
 * Masaüstü tanıtım sayfası (yalnızca web demo, geniş ekran). Solda kısa İngilizce ürün tanıtımı, sağda telefon
 * önizlemesi. Önizlemenin içinde AYNI üretim uygulaması aynı kökenden bir iframe'de çalışır (390 × 844 mobil
 * görünüm, kendi kaydırması, fare/klavye desteği). Bu sayfa veritabanı açmaz; veriyi yalnızca iframe'deki uygulama
 * kullanır. Sahte saat, bildirim veya işlevsiz cihaz düğmesi yoktur.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import { BrandSymbol, BrandWordmark } from '../components/brand/BrandMark';
import { AppText } from '../components/ui/AppText';
import { Icon, type IconName } from '../components/ui/Icon';
import { usePreferences } from '../store/preferences';
import { radius, space } from '../theme/tokens';
import { useTheme } from '../theme/useTheme';
import { DEMO_DISCLAIMER, DEMO_PHONE, DEMO_REPO_URL, DEMO_RESET_PARAM } from './config';
import { DEMO_STORY } from './demoSeed';
import { NAVIGATE_MESSAGE } from './frameMessages';
import { showWebDialog, WebDialogHost } from './WebDialogHost.web';

const BEZEL = 12;
const PAD_Y = 28;

const FEATURES: { icon: IconName; title: string; body: string; href: string }[] = [
  { icon: 'maximize-2', title: 'Measure on a photo', body: 'Open the kitchen photo, draw a line and type the real value — 420 cm.', href: `/photo/${DEMO_STORY.photoId}` },
  { icon: 'file-text', title: 'Turn it into a quote', body: 'The measurement becomes a priced line. VAT and the deposit are calculated for you.', href: `/quote/${DEMO_STORY.quoteId}` },
  { icon: 'credit-card', title: 'Approve and collect', body: 'Mark the quote approved, preview the PDF and record the 30% deposit.', href: `/job/${DEMO_STORY.jobId}` },
  { icon: 'calendar', title: 'Plan the installation', body: 'Schedule the fitting and watch it appear on today’s plan.', href: `/job/${DEMO_STORY.jobId}/plan?kind=montaj` },
];

type FrameEl = { contentWindow: { postMessage(m: unknown, origin: string): void; focus(): void } | null; focus(): void };

function Pill({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.full, backgroundColor: colors.primarySoft }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#34D399' }} />
      <AppText variant="footnote" weight="semibold" style={{ color: colors.primaryText, letterSpacing: 0.3 }}>
        {children}
      </AppText>
    </View>
  );
}

function Action({ icon, label, onPress, primary, hint }: { icon: IconName; label: string; onPress: () => void; primary?: boolean; hint?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space[2],
        minHeight: 44,
        paddingHorizontal: space[4],
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: primary ? colors.primary : colors.border,
        backgroundColor: primary ? (pressed ? colors.primaryPress : colors.primary) : pressed || hovered ? colors.surface2 : colors.surface,
      })}
    >
      <Icon name={icon} size={18} color={primary ? colors.onPrimary : colors.text} />
      <AppText variant="subhead" weight="semibold" style={{ color: primary ? colors.onPrimary : colors.text }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function ThemeSwitch() {
  const { colors, scheme } = useTheme();
  const setTheme = usePreferences((s) => s.setTheme);
  const options: { key: 'light' | 'dark'; label: string; icon: IconName }[] = [
    { key: 'light', label: 'Light', icon: 'sun' },
    { key: 'dark', label: 'Dark', icon: 'moon' },
  ];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Color theme" style={{ flexDirection: 'row', padding: 3, borderRadius: radius.md, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border }}>
      {options.map((o) => {
        const on = scheme === o.key;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${o.label} theme`}
            onPress={() => setTheme(o.key)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: space[3], borderRadius: radius.sm, backgroundColor: on ? colors.surface : 'transparent' }}
          >
            <Icon name={o.icon} size={16} color={on ? colors.text : colors.text3} />
            <AppText variant="footnote" weight="semibold" style={{ color: on ? colors.text : colors.text3 }}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function initialFrameSrc(): string {
  const loc = (globalThis as unknown as { location?: Location }).location;
  if (!loc) return '/';
  // Masaüstünde doğrudan bir ekran bağlantısı açıldıysa önizleme o ekranla başlar.
  const path = loc.pathname + loc.search;
  return path || '/';
}

export function DemoShowcase() {
  const { colors, scheme } = useTheme();
  const { width, height } = useWindowDimensions();
  const frame = useRef<FrameEl | null>(null);
  const [src, setSrc] = useState(initialFrameSrc);
  const [frameKey, setFrameKey] = useState(0);

  const outerW = DEMO_PHONE.width + BEZEL * 2;
  const outerH = DEMO_PHONE.height + BEZEL * 2;
  const scale = Math.min(1, (height - PAD_Y * 2) / outerH, (width * 0.5) / outerW);
  const compact = height < 860;
  // 1366×768 gibi alçak ekranlar: özellik açıklamaları gizlenir (ekran okuyucu etiketinde kalır), sayfa kaydırılmadan sığar.
  const tight = height < 800;

  useEffect(() => {
    const doc = (globalThis as unknown as { document?: { title: string; documentElement: { lang: string } } }).document;
    if (!doc) return;
    doc.title = 'Keşfiyat — Interactive Demo';
    // Tanıtım metinleri İngilizce; telefon önizlemesindeki uygulama kendi belgesinde Türkçe (lang="tr") kalır.
    doc.documentElement.lang = 'en';
  }, []);

  const navigate = useCallback((href: string) => {
    const w = frame.current?.contentWindow;
    if (!w) return;
    const origin = (globalThis as unknown as { location: Location }).location.origin;
    w.postMessage({ type: NAVIGATE_MESSAGE, href }, origin);
    frame.current?.focus();
  }, []);

  const reset = () =>
    showWebDialog('Reset demo data?', 'Everything you changed in this demo will be removed and the fictional sample data will be loaded again. Only Keşfiyat demo data in this browser is affected.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset demo',
        style: 'destructive',
        onPress: () => {
          setSrc(`/?${DEMO_RESET_PARAM}=1`);
          setFrameKey((k) => k + 1);
        },
      },
    ]);
  const openRepo = () => {
    const w = globalThis as unknown as { open?: (u: string, t: string, f: string) => void };
    w.open?.(DEMO_REPO_URL, '_blank', 'noopener,noreferrer');
  };

  const glow = scheme === 'dark' ? 'radial-gradient(1100px 620px at 78% 30%, rgba(52,211,153,0.10), transparent 60%)' : 'radial-gradient(1100px 620px at 78% 30%, rgba(4,120,87,0.08), transparent 60%)';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <div aria-hidden style={{ position: 'absolute', inset: 0, backgroundImage: glow, pointerEvents: 'none' }} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: compact ? 56 : 88, paddingHorizontal: 48, paddingVertical: PAD_Y, width: '100%', maxWidth: 1240, alignSelf: 'center' }}>
          <View role="main" style={{ flex: 1, maxWidth: 470, gap: tight ? space[3] : compact ? space[4] : space[5] }}>
            <View accessible accessibilityRole="header" accessibilityLabel="Keşfiyat" style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
              <BrandSymbol size={compact ? 38 : 44} tone={scheme} />
              <BrandWordmark capHeight={compact ? 19 : 22} color={colors.text} />
            </View>
            <Pill>Interactive Demo</Pill>
            <View style={{ gap: space[3] }}>
              <AppText role="heading" aria-level={1} weight="bold" style={{ fontSize: compact ? 34 : 42, lineHeight: compact ? 40 : 48, letterSpacing: -0.8 }}>
                From measurements to payments.
              </AppText>
              <AppText variant={compact ? 'subhead' : 'body'} tone="secondary">
                Keşfiyat is an offline-first mobile app for kitchen fitters, carpenters and small trades. It connects photo-based measurements, quotes, payments and installation planning in one workflow. This is the real app, running entirely in your browser — no install, no sign-up.
              </AppText>
            </View>
            <View style={{ gap: compact ? 2 : space[1] }}>
              <AppText variant="footnote" weight="semibold" tone="tertiary" style={{ letterSpacing: 0.6, marginBottom: 2 }}>
                TRY IT
              </AppText>
              {FEATURES.map((f) => (
                <Pressable
                  key={f.title}
                  accessibilityRole="button"
                  accessibilityLabel={`${f.title}. ${f.body}`}
                  accessibilityHint="Opens this step in the phone preview"
                  onPress={() => navigate(f.href)}
                  style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({ flexDirection: 'row', gap: space[3], alignItems: 'flex-start', paddingVertical: compact ? 7 : 10, paddingHorizontal: space[3], marginHorizontal: -space[3], borderRadius: radius.md, backgroundColor: pressed ? colors.surface2 : hovered ? colors.surface : 'transparent' })}
                >
                  <View style={{ width: 34, height: 34, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft }}>
                    <Icon name={f.icon} size={17} color={colors.primaryText} />
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <AppText variant="subhead" weight="semibold">
                      {f.title}
                    </AppText>
                    {tight ? null : (
                      <AppText variant="footnote" tone="secondary">
                        {f.body}
                      </AppText>
                    )}
                  </View>
                  <Icon name="arrow-right" size={16} color={colors.text3} />
                </Pressable>
              ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] }}>
              <Action icon="github" label="GitHub Repository" onPress={openRepo} primary hint="Opens the source code in a new tab" />
              <Action icon="rotate-ccw" label="Reset Demo" onPress={reset} hint="Removes your changes and reloads the sample data" />
              <ThemeSwitch />
            </View>
            <AppText variant="caption" tone="tertiary">
              Fictional sample data, stored only in this browser. The app interface is in Turkish. {DEMO_DISCLAIMER}
            </AppText>
          </View>

          <View style={{ width: outerW * scale, height: outerH * scale, flexShrink: 0 }}>
            <div
              style={{
                width: outerW,
                height: outerH,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
                boxSizing: 'border-box',
                padding: BEZEL,
                borderRadius: 50,
                background: scheme === 'dark' ? '#1B2421' : '#121816',
                boxShadow: scheme === 'dark' ? '0 0 0 1px rgba(255,255,255,0.08), 0 40px 90px rgba(0,0,0,0.55)' : '0 0 0 1px rgba(16,24,22,0.10), 0 40px 90px rgba(16,40,32,0.22), 0 10px 24px rgba(16,40,32,0.12)',
              }}
            >
              <iframe
                key={frameKey}
                ref={(el) => {
                  frame.current = el as unknown as FrameEl | null;
                }}
                src={src}
                title="Keşfiyat app preview"
                width={DEMO_PHONE.width}
                height={DEMO_PHONE.height}
                style={{ display: 'block', width: DEMO_PHONE.width, height: DEMO_PHONE.height, border: 0, borderRadius: 38, background: colors.bg, overflow: 'hidden' }}
              />
            </div>
          </View>
        </View>
      </ScrollView>
      <WebDialogHost />
    </View>
  );
}
