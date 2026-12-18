/**
 * Tam ekran ölçü editörü. Çalışma alanı uygulama temasından bağımsız koyu.
 * Kayıt: her işlem (ekle, değer/ad, uç/çizgi taşıma, sil, geri al/yinele) sonrası sıralı otomatik kayıt.
 * "Kaydedildi" yalnızca SQLite commit sonrası. Çıkışta ve arka plana geçerken bekleyen kayıt tamamlanır.
 */
import Storage from 'expo-sqlite/kv-store';
import { router, usePreventRemove } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../../components/ui/AppText';
import { Icon, type IconName } from '../../components/ui/Icon';
import { useRepo } from '../../database/DatabaseProvider';
import { applyMeasurementChanges, getPhoto, loadMeasurements } from '../../database/repositories/photos';
import { defaultMeasurementName, formatLength, lengthInputText, type LengthUnit } from '../../domain/measurements/measurements';
import { usePreferences } from '../../store/preferences';
import { dark, hit, radius, space } from '../../theme/tokens';
import { newId } from '../../utils/ids';
import { photoFileExists, photoUri } from '../photos/expoPhotoFiles';
import { addMeasure, commit, createSaveQueue, initHistory, moveMeasure, redo, removeMeasure, replaceMeasure, undo, type History, type Measure, type SaveQueue, type SaveStatus } from './editorModel';
import type { Size } from './geometry';
import { MeasureEditorCanvas, type MeasureEditorCanvasHandle, type Segment } from './MeasureEditorCanvas';
import { EditorButton, MeasurePanel, type PanelResult } from './MeasurePanel';
import { goBack } from '../../navigation/goBack';

const C = dark;
const HINT_KEY = 'pref.measureHintSeen';

type Loaded = { id: string; title: string; jobNo: string; source: string | null; image: Size; items: Measure[] };
type Panel = { kind: 'create'; seg: Segment } | { kind: 'edit'; id: string } | null;

/** Asynchronous on purpose: the synchronous kv-store API blocks the JS thread on a SQLite read. */
async function readHintSeen(): Promise<boolean> {
  try {
    return (await Storage.getItem(HINT_KEY)) === '1';
  } catch {
    return false;
  }
}

export function MeasureEditorScreen({ photoId }: { photoId: string }) {
  const ctx = useRepo();
  const [state, setState] = useState<{ status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; data: Loaded }>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    (async () => {
      const p = await getPhoto(ctx, photoId);
      if (!p || p.archived_at) return null;
      const items = await loadMeasurements(ctx, photoId);
      const path = p.preview_path && photoFileExists(p.preview_path) ? p.preview_path : photoFileExists(p.relative_path) ? p.relative_path : null;
      return { id: p.id, title: p.title, jobNo: p.job_no, source: path ? photoUri(path) : null, image: { width: p.width, height: p.height }, items };
    })().then(
      (data) => alive && setState(data ? { status: 'ready', data } : { status: 'missing' }),
      (e: unknown) => alive && setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [ctx, photoId]);

  if (state.status === 'ready') return <Editor data={state.data} />;
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar style="light" />
      <TopBar title="" status={null} count={0} onBack={() => goBack()} onList={null} onReset={null} />
      <View style={styles.center}>
        {state.status === 'loading' ? (
          <ActivityIndicator color={C.primary} />
        ) : (
          <AppText style={{ color: C.editorText2, textAlign: 'center' }}>
            {state.status === 'missing' ? 'Fotoğraf bulunamadı veya kaldırılmış.' : 'Fotoğraf açılamadı. Geri dönüp tekrar deneyin.'}
          </AppText>
        )}
      </View>
    </SafeAreaView>
  );
}

function Editor({ data }: { data: Loaded }) {
  const ctx = useRepo();
  const insets = useSafeAreaInsets();
  const showToast = usePreferences((s) => s.showToast);
  const bump = usePreferences((s) => s.bumpData);
  const canvas = useRef<MeasureEditorCanvasHandle>(null);

  const [history, setHistory] = useState<History>(() => initHistory(data.items));
  const historyRef = useRef(history);
  const [status, setStatus] = useState<{ s: SaveStatus; message?: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<'select' | 'draw'>(data.items.length ? 'select' : 'draw');
  const [panel, setPanel] = useState<Panel>(null);
  const [listOpen, setListOpen] = useState(false);
  // Hidden until the stored flag is read; shown only for a user who has not dismissed it yet.
  const [hint, setHint] = useState(false);
  const hintDismissed = useRef(false);
  useEffect(() => {
    let alive = true;
    void readHintSeen().then((seen) => {
      if (alive && !seen && !hintDismissed.current) setHint(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  const [imageFailed, setImageFailed] = useState(data.source === null);
  const [lastUnit, setLastUnit] = useState<LengthUnit>(data.items.length ? data.items[data.items.length - 1].unit : 'cm');

  const [queue] = useState<SaveQueue>(() =>
    createSaveQueue({
      initial: data.items,
      persist: (ch) => applyMeasurementChanges(ctx, data.id, ch),
      onStatus: (s, message) => setStatus({ s, message }),
    }),
  );

  /** Tek giriş noktası: geçmişe ekle + kaydı kuyruğa al. */
  const apply = useCallback(
    (next: History) => {
      if (next === historyRef.current) return;
      historyRef.current = next;
      setHistory(next);
      queue.push(next.items);
    },
    [queue],
  );
  const items = history.items;

  const markHintSeen = () => {
    if (hintDismissed.current) return;
    hintDismissed.current = true;
    setHint(false);
    Storage.setItem(HINT_KEY, '1').catch(() => {
      // Yazılamazsa ipucu bir sonraki açılışta yine gösterilir; akış bozulmaz.
    });
  };

  // ---------------------------------------------------------------- çıkış / arka plan
  const leaving = useRef(false);
  const flushAndLeave = useCallback(
    async (leave: () => void) => {
      if (leaving.current) return;
      leaving.current = true;
      try {
        // Kayıt başarısızsa kullanıcı karar verir: tekrar dene veya bilerek kaydetmeden çık (sessiz kayıp yok).
        for (;;) {
          if (await queue.flush()) break;
          if (!(await askRetry())) break;
        }
      } finally {
        leaving.current = false;
      }
      bump();
      leave();
    },
    [queue, bump],
  );
  const release = useRef<() => void>(() => undefined);
  const releaseGuard = usePreventRemove(true, ({ repeat }) => {
    void flushAndLeave(() => {
      release.current();
      repeat();
    });
  });
  useEffect(() => {
    release.current = releaseGuard;
  }, [releaseGuard]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') void queue.flush();
    });
    return () => sub.remove();
  }, [queue]);

  // ---------------------------------------------------------------- tuval olayları
  const onCreateLine = useCallback((seg: Segment) => {
    setSelectedId(null);
    setPanel({ kind: 'create', seg });
  }, []);
  const onMoveLine = useCallback(
    (id: string, seg: Segment) => {
      apply(commit(historyRef.current, moveMeasure(historyRef.current.items, id, seg)));
    },
    [apply],
  );
  const onSelect = useCallback((id: string | null) => {
    setPanel((p) => (p?.kind === 'create' ? p : null));
    setSelectedId(id);
  }, []);
  const onEditLabel = useCallback((id: string) => {
    setSelectedId(id);
    setPanel({ kind: 'edit', id });
  }, []);
  const onTooShort = useCallback(() => showToast({ text: 'Çizgi çok kısa. İki nokta arasını daha uzun sürükleyin.' }), [showToast]);
  const onImageError = useCallback(() => setImageFailed(true), []);

  // ---------------------------------------------------------------- panel
  const editing = panel?.kind === 'edit' ? items.find((m) => m.id === panel.id) : undefined;
  const defaultName = useMemo(() => defaultMeasurementName(items.map((m) => m.label)), [items]);

  const onPanelApply = (r: PanelResult) => {
    setLastUnit(r.unit);
    if (panel?.kind === 'create') {
      const m: Measure = { id: newId('m'), ...panel.seg, valueMm: r.valueMm, unit: r.unit, label: r.label };
      apply(commit(historyRef.current, addMeasure(historyRef.current.items, m)));
      setSelectedId(m.id);
      setMode('select');
      markHintSeen();
    } else if (editing) {
      apply(commit(historyRef.current, replaceMeasure(historyRef.current.items, { ...editing, valueMm: r.valueMm, unit: r.unit, label: r.label })));
    }
    setPanel(null);
  };

  /** Teklife ekle: önce bekleyen kayıt tamamlanır; kaydedilemeyen ölçüyle (eski değerle) teklif sayfası açılmaz. */
  const [quoting, setQuoting] = useState(false);
  const goQuote = async (id: string) => {
    if (quoting || !historyRef.current.items.some((x) => x.id === id)) return;
    setQuoting(true);
    const ok = await queue.flush();
    setQuoting(false);
    if (!ok) {
      showToast({ text: 'Ölçü kaydedilemedi; teklife eklenmedi. Tekrar deneyin.', tone: 'danger' });
      return;
    }
    router.push({ pathname: '/quote/add-item', params: { measurementId: id } });
  };

  const remove = (id: string) => {
    const m = historyRef.current.items.find((x) => x.id === id);
    if (!m) return;
    const after = commit(historyRef.current, removeMeasure(historyRef.current.items, id));
    apply(after);
    setPanel(null);
    setSelectedId(null);
    // Toast'tan geri alma yalnızca silme hâlâ son işlemse uygulanır (araya giren işlem geri alınmaz).
    showToast({ text: `${m.label} silindi`, actionLabel: 'Geri al', onAction: () => historyRef.current === after && apply(undo(after)) });
  };

  const selected = items.find((m) => m.id === selectedId) ?? null;
  const pending = panel?.kind === 'create' ? panel.seg : null;
  const saveText = status?.s === 'saving' ? 'Kaydediliyor…' : status?.s === 'error' ? 'Kaydedilemedi' : status?.s === 'saved' ? 'Kaydedildi' : null;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View style={{ paddingTop: insets.top, backgroundColor: C.editorChrome }}>
        <TopBar
          title={data.title}
          status={status ? { text: saveText ?? '', error: status.s === 'error', onRetry: () => queue.retry() } : null}
          count={items.length}
          onBack={() => goBack()}
          onList={() => setListOpen(true)}
          onReset={() => canvas.current?.reset()}
        />
      </View>

      <View style={{ flex: 1 }}>
        {imageFailed || !data.source ? (
          <View style={styles.center}>
            <Icon name="image" size={32} color={C.editorText2} />
            <AppText style={{ color: C.editorText, textAlign: 'center' }} weight="semibold">
              Fotoğraf dosyası açılamadı
            </AppText>
            <AppText variant="footnote" style={{ color: C.editorText2, textAlign: 'center' }}>
              {items.length ? `${items.length} ölçü korunuyor; listeden görebilirsiniz.` : 'Ölçü kaydı yok.'} Kayıtlar silinmedi.
            </AppText>
          </View>
        ) : (
          <MeasureEditorCanvas
            ref={canvas}
            source={data.source}
            image={data.image}
            items={items}
            pending={pending}
            selectedId={selectedId}
            mode={mode}
            onCreateLine={onCreateLine}
            onMoveLine={onMoveLine}
            onSelect={onSelect}
            onEditLabel={onEditLabel}
            onTooShort={onTooShort}
            onImageError={onImageError}
          />
        )}
        {hint && mode === 'draw' && !panel ? (
          <View pointerEvents="box-none" style={styles.hintWrap}>
            <View style={styles.hint}>
              <AppText variant="subhead" style={{ color: C.editorText, flex: 1 }}>
                İki noktayı işaretleyin ve metreyle aldığınız ölçüyü girin.
              </AppText>
              <Pressable accessibilityRole="button" accessibilityLabel="İpucunu kapat" onPress={markHintSeen} hitSlop={10}>
                <AppText variant="footnote" weight="semibold" style={{ color: C.primary }}>
                  Anladım
                </AppText>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      {selected && !panel ? (
        <View style={styles.selBar}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${selected.label}, ${formatLength(selected.valueMm, selected.unit)}. Düzenle`} onPress={() => onEditLabel(selected.id)} style={{ flex: 1, minHeight: hit.min, justifyContent: 'center' }}>
            <AppText variant="footnote" numberOfLines={1} style={{ color: C.editorText2 }}>
              {selected.label}
            </AppText>
            <AppText variant="body" weight="semibold" tabular style={{ color: C.editorText }}>
              {formatLength(selected.valueMm, selected.unit)}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Teklife ekle"
            accessibilityState={{ disabled: quoting || status?.s === 'error' }}
            disabled={quoting || status?.s === 'error'}
            // 40 pt görünür + 4/4 pt dokunma payı = 44 pt
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => void goQuote(selected.id)}
            style={({ pressed }) => [styles.quoteBtn, { opacity: quoting || status?.s === 'error' ? 0.45 : 1, backgroundColor: pressed ? '#2BBF86' : C.primary }]}
          >
            {quoting ? <ActivityIndicator size="small" color={C.onPrimary} /> : <Icon name="file-plus" size={16} color={C.onPrimary} />}
            <AppText variant="footnote" weight="semibold" style={{ color: C.onPrimary }}>
              Teklife ekle
            </AppText>
          </Pressable>
          <SmallAction icon="trash-2" label="Ölçüyü sil" danger onPress={() => remove(selected.id)} />
          <SmallAction icon="x" label="Seçimi kaldır" onPress={() => setSelectedId(null)} />
        </View>
      ) : null}

      {!panel ? (
        <View style={[styles.toolbar, { paddingBottom: Math.max(insets.bottom, space[2]) }]}>
          <Tool icon="mouse-pointer" label="Seç" active={mode === 'select'} onPress={() => setMode('select')} />
          <Tool icon="plus" label="Ölçü ekle" active={mode === 'draw'} onPress={() => { setMode('draw'); setSelectedId(null); }} />
          <Tool icon="corner-up-left" label="Geri al" disabled={!history.past.length} onPress={() => { setSelectedId(null); apply(undo(historyRef.current)); }} />
          <Tool icon="corner-up-right" label="Yinele" disabled={!history.future.length} onPress={() => { setSelectedId(null); apply(redo(historyRef.current)); }} />
          <Tool icon="list" label="Liste" onPress={() => setListOpen(true)} />
        </View>
      ) : null}

      {panel ? (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <View style={{ flex: 1 }} pointerEvents="box-none" />
          <View style={{ paddingBottom: insets.bottom, backgroundColor: C.surface }}>
            <MeasurePanel
              key={panel.kind === 'edit' ? panel.id : 'new'}
              kind={panel.kind}
              defaultName={editing ? editing.label : defaultName}
              initialLabel={editing ? editing.label : ''}
              initialText={editing ? lengthInputText(editing.valueMm, editing.unit) : ''}
              initialUnit={editing ? editing.unit : lastUnit}
              onApply={onPanelApply}
              onCancel={() => setPanel(null)}
              onDelete={editing ? () => remove(editing.id) : undefined}
            />
          </View>
        </KeyboardAvoidingView>
      ) : null}

      <MeasureList
        open={listOpen}
        items={items}
        selectedId={selectedId}
        onClose={() => setListOpen(false)}
        onPick={(id) => {
          setListOpen(false);
          setSelectedId(id);
          setMode('select');
          canvas.current?.focus(id);
        }}
        onEdit={(id) => {
          setListOpen(false);
          onEditLabel(id);
        }}
        onDelete={(id) => remove(id)}
        quoteDisabled={quoting || status?.s === 'error'}
        onQuote={(id) => {
          setListOpen(false);
          void goQuote(id);
        }}
      />
    </View>
  );
}

function askRetry(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert('Ölçüler kaydedilemedi', 'Son değişiklikler henüz kaydedilmedi. Tekrar deneyin; çıkarsanız bu değişiklikler kaybolur.', [
      { text: 'Tekrar dene', style: 'cancel', onPress: () => resolve(true) },
      { text: 'Kaydetmeden çık', style: 'destructive', onPress: () => resolve(false) },
    ], { cancelable: false });
  });
}

function TopBar({
  title,
  status,
  count,
  onBack,
  onList,
  onReset,
}: {
  title: string;
  status: { text: string; error: boolean; onRetry: () => void } | null;
  count: number;
  onBack: () => void;
  onList: (() => void) | null;
  onReset: (() => void) | null;
}) {
  return (
    <View style={styles.top}>
      <SmallAction icon="chevron-left" label="Geri" onPress={onBack} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText variant="subhead" weight="semibold" numberOfLines={1} style={{ color: C.editorText }}>
          {title}
        </AppText>
        {status && status.text ? (
          status.error ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Kaydedilemedi. Tekrar dene" onPress={status.onRetry} hitSlop={8}>
              <AppText variant="caption" weight="semibold" style={{ color: C.dangerText }}>
                Kaydedilemedi · Tekrar dene
              </AppText>
            </Pressable>
          ) : (
            <AppText variant="caption" style={{ color: C.editorText2 }} accessibilityLiveRegion="polite">
              {status.text}
            </AppText>
          )
        ) : null}
      </View>
      {onReset ? <SmallAction icon="maximize" label="Görünümü sıfırla" onPress={onReset} /> : null}
      {onList ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Ölçü listesi, ${count} ölçü`} onPress={onList} style={styles.countBtn}>
          <Icon name="list" size={18} color={C.editorText} />
          <AppText variant="footnote" weight="semibold" tabular style={{ color: C.editorText }}>
            {count}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

function SmallAction({ icon, label, onPress, danger }: { icon: IconName; label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.small, pressed && { backgroundColor: C.surface3 }]}>
      <Icon name={icon} size={20} color={danger ? C.dangerText : C.editorText} />
    </Pressable>
  );
}

function Tool({ icon, label, onPress, active, disabled }: { icon: IconName; label: string; onPress: () => void; active?: boolean; disabled?: boolean }) {
  const fg = disabled ? C.text3 : active ? C.primary : C.editorText;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active, disabled: !!disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.tool, pressed && { backgroundColor: C.surface2 }]}>
      <Icon name={icon} size={22} color={fg} />
      <AppText variant="caption" weight={active ? 'semibold' : 'medium'} numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: fg }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function MeasureList({
  open,
  items,
  selectedId,
  onClose,
  onPick,
  onEdit,
  onDelete,
  onQuote,
  quoteDisabled,
}: {
  open: boolean;
  items: readonly Measure[];
  selectedId: string | null;
  onClose: () => void;
  onPick: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onQuote: (id: string) => void;
  quoteDisabled: boolean;
}) {
  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: C.bg }]}>
        <View style={styles.listHead}>
          <AppText variant="title3" weight="semibold" style={{ color: C.editorText }}>
            Ölçüler · {items.length}
          </AppText>
          <EditorButton label="Kapat" onPress={onClose} />
        </View>
        <FlatList
          data={items}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ paddingHorizontal: space[4], paddingBottom: space[10] }}
          ListEmptyComponent={
            <AppText style={{ color: C.editorText2, paddingVertical: space[6], textAlign: 'center' }}>Henüz ölçü yok. “Ölçü ekle” ile iki nokta arasını sürükleyin.</AppText>
          }
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: C.borderStrong, marginLeft: space[4] }} />}
          renderItem={({ item, index }) => {
            const on = item.id === selectedId;
            return (
              <View style={[styles.row, index === 0 && styles.rowFirst, index === items.length - 1 && styles.rowLast, on && { backgroundColor: C.primarySoft }]}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${item.label}, ${formatLength(item.valueMm, item.unit)}. Fotoğrafta göster`} onPress={() => onPick(item.id)} style={{ flex: 1, minHeight: hit.lg, justifyContent: 'center' }}>
                  <AppText variant="body" numberOfLines={1} style={{ color: C.editorText }}>
                    {item.label}
                  </AppText>
                  <AppText variant="subhead" weight="semibold" tabular style={{ color: on ? C.primary : C.editorText2 }}>
                    {formatLength(item.valueMm, item.unit)}
                  </AppText>
                </Pressable>
                <SmallAction icon="edit-2" label={`${item.label} düzenle`} onPress={() => onEdit(item.id)} />
                {quoteDisabled ? null : <SmallAction icon="file-plus" label={`${item.label} teklife ekle`} onPress={() => onQuote(item.id)} />}
                <SmallAction icon="trash-2" label={`${item.label} sil`} danger onPress={() => onDelete(item.id)} />
              </View>
            );
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.editorBg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[3], padding: space[6] },
  top: { flexDirection: 'row', alignItems: 'center', gap: space[1], paddingHorizontal: space[1], minHeight: 52 },
  countBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: hit.min, minWidth: hit.min, paddingHorizontal: space[3], borderRadius: radius.full, backgroundColor: C.surface2, marginRight: space[2] },
  small: { width: hit.min, height: hit.min, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  toolbar: { flexDirection: 'row', backgroundColor: C.editorChrome, paddingTop: space[1], borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' },
  tool: { flex: 1, minHeight: hit.lg, alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: radius.sm },
  quoteBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: space[3], borderRadius: radius.full, marginRight: space[1] },
  selBar: { flexDirection: 'row', alignItems: 'center', gap: space[1], paddingLeft: space[4], paddingRight: space[2], backgroundColor: C.surface, borderTopWidth: 1, borderTopColor: C.borderStrong },
  hintWrap: { position: 'absolute', left: space[3], right: space[3], top: space[3] },
  hint: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[3], paddingHorizontal: space[4], borderRadius: radius.md, backgroundColor: C.editorChrome, borderWidth: 1, borderColor: C.borderStrong },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space[4] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[1], paddingLeft: space[4], paddingRight: space[1], backgroundColor: C.surface },
  rowFirst: { borderTopLeftRadius: radius.md, borderTopRightRadius: radius.md },
  rowLast: { borderBottomLeftRadius: radius.md, borderBottomRightRadius: radius.md },
});
