/**
 * Üretim ölçü tuvali.
 * - Koordinatlar dik ORİJİNAL görsel pikselinde (Size `image`); ekranda yalnızca dönüşüm (scale, tx, ty) uygulanır.
 * - Görsel, küçültülmüş önizleme dosyasından çizilir; önizleme koordinatları değiştirmez (aynı oran, esnetilerek sığdırılır).
 * - Dönüşüm ve sürüklenen uçlar Reanimated shared value: kare başına React state veya SQLite yazımı yok.
 *   JS tarafına yalnızca hareket bitince bildirilir (bir sürükleme = bir commit = bir geri alma adımı).
 * - Tutamaç, çizgi kalınlığı ve etiket ekranda sabit boyutta (zoom'dan bağımsız); dokunma alanı görselden büyük.
 * - İkinci parmak / iptal edilen hareket veri yazmaz: sürükleme geri alınır.
 */
import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedProps, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Circle, Line } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { formatLength } from '../../domain/measurements/measurements';
import { dark, fonts } from '../../theme/tokens';
import type { Measure } from './editorModel';
import {
  clampPointToImage,
  clampTransform,
  containTransform,
  distance,
  distanceToSegment,
  focusTransform,
  imageToScreen,
  isInsideImage,
  layoutLabels,
  MAX_ZOOM,
  roundImagePoint,
  screenToImage,
  translateSegment,
  zoomAt,
  type LabelBox,
  type Point,
  type Size,
} from './geometry';

const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const C = dark; // editör uygulama temasından bağımsız koyu çalışma alanı
/** Görünen tutamaç ÇAPI 22 pt · tutamaç dokunma YARIÇAPI 30 pt (60 pt çap; iki uç birden alandaysa en yakını seçilir) · çizgiye dokunma mesafesi 18 pt. Zoom'dan bağımsız. */
const HANDLE = 22;
const HIT_HANDLE = 30;
const HIT_LINE = 18;
const LABEL_H = 28;
/** Bundan kısa (ekranda) çizgi ölçü sayılmaz */
export const MIN_LINE_PT = 24;
export const PENDING_ID = '__new';

const OP_NONE = 0;
const OP_PAN = 1;
const OP_HANDLE_A = 2;
const OP_HANDLE_B = 3;
const OP_MOVE = 4;
const OP_DRAW = 5;

export type Segment = { x1: number; y1: number; x2: number; y2: number };

export interface MeasureEditorCanvasHandle {
  reset: () => void;
  focus: (id: string) => void;
}

export interface MeasureEditorCanvasProps {
  source: string;
  image: Size;
  items: readonly Measure[];
  /** Değeri henüz girilmemiş yeni çizgi (panel açıkken gösterilir; kaydedilmemiştir) */
  pending: Segment | null;
  selectedId: string | null;
  mode: 'select' | 'draw';
  onCreateLine: (s: Segment) => void;
  onMoveLine: (id: string, s: Segment) => void;
  onSelect: (id: string | null) => void;
  onEditLabel: (id: string) => void;
  onTooShort: () => void;
  onImageError: () => void;
}

interface Geo {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  w: number;
}

const labelText = (m: Measure) => formatLength(m.valueMm, m.unit);
const labelWidth = (s: string) => Math.ceil(18 + s.length * 8.2);

export const MeasureEditorCanvas = forwardRef<MeasureEditorCanvasHandle, MeasureEditorCanvasProps>(function MeasureEditorCanvas(props, ref) {
  const { source, image, items, pending, selectedId, mode, onCreateLine, onMoveLine, onSelect, onEditLabel, onTooShort, onImageError } = props;
  const [view, setView] = useState<Size | null>(null);
  const [fitScale, setFitScale] = useState(1);

  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const minScale = useSharedValue(1);
  const vw = useSharedValue(0);
  const vh = useSharedValue(0);
  const drawMode = useSharedValue(mode === 'draw');
  const geo = useSharedValue<Geo[]>([]);
  const sel = useSharedValue(-1);
  const op = useSharedValue(OP_NONE);
  const pinching = useSharedValue(false);
  const cancelled = useSharedValue(false);
  /** Üzerinde çalışılan çizgi: geo indeksi, -2 yeni çizim, -1 yok. Commit sonrası yeni props gelene kadar korunur (titreme yok). */
  const dragIdx = useSharedValue(-1);
  const d1x = useSharedValue(0);
  const d1y = useSharedValue(0);
  const d2x = useSharedValue(0);
  const d2y = useSharedValue(0);
  const s1x = useSharedValue(0);
  const s1y = useSharedValue(0);
  const s2x = useSharedValue(0);
  const s2y = useSharedValue(0);

  const all = useMemo<Measure[]>(() => (pending ? [...items, { id: PENDING_ID, ...pending, valueMm: 0, unit: 'cm', label: '' }] : [...items]), [items, pending]);
  const selIndex = pending ? all.length - 1 : all.findIndex((m) => m.id === selectedId);

  useEffect(() => {
    drawMode.set(mode === 'draw');
  }, [mode, drawMode]);
  useEffect(() => {
    geo.set(all.map((m) => ({ id: m.id, x1: m.x1, y1: m.y1, x2: m.x2, y2: m.y2, w: m.id === PENDING_ID ? labelWidth('Değer girin') : labelWidth(labelText(m)) })));
    sel.set(selIndex);
    dragIdx.set(-1); // yeni veri geldi: geçici sürükleme görüntüsü bırakılır
  }, [all, selIndex, geo, sel, dragIdx]);

  const fit = (size: Size, animate: boolean) => {
    const t = containTransform(image, size);
    minScale.set(t.scale);
    vw.set(size.width);
    vh.set(size.height);
    const cfg = { duration: 220 };
    scale.set(animate ? withTiming(t.scale, cfg) : t.scale);
    tx.set(animate ? withTiming(t.tx, cfg) : t.tx);
    ty.set(animate ? withTiming(t.ty, cfg) : t.ty);
  };

  useImperativeHandle(ref, () => ({
    reset: () => {
      if (view) fit(view, true);
    },
    focus: (id: string) => {
      const m = items.find((x) => x.id === id);
      if (!m || !view) return;
      const t = focusTransform({ x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 }, { scale: scale.value, tx: tx.value, ty: ty.value }, image, view, minScale.value, minScale.value * MAX_ZOOM);
      scale.set(withTiming(t.scale, { duration: 260 }));
      tx.set(withTiming(t.tx, { duration: 260 }));
      ty.set(withTiming(t.ty, { duration: 260 }));
    },
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    if (view && view.width === width && view.height === height) return;
    const size = { width, height };
    setView(size);
    setFitScale(containTransform(image, size).scale);
    fit(size, false);
  };

  // ---------------------------------------------------------------- hareketler

  const onePan = usePanGesture({
    maxPointers: 1,
    onBegin: (e) => {
      'worklet';
      cancelled.set(false);
      op.set(OP_NONE);
      const t = { scale: scale.value, tx: tx.value, ty: ty.value };
      const touch = { x: e.x, y: e.y };
      const i = sel.value;
      const g = geo.value;
      if (i >= 0 && i < g.length) {
        const a = imageToScreen({ x: g[i].x1, y: g[i].y1 }, t);
        const b = imageToScreen({ x: g[i].x2, y: g[i].y2 }, t);
        const da = distance(touch, a);
        const db = distance(touch, b);
        if (Math.min(da, db) <= HIT_HANDLE) {
          op.set(da <= db ? OP_HANDLE_A : OP_HANDLE_B);
        } else if (distanceToSegment(touch, a, b) <= HIT_LINE) {
          op.set(OP_MOVE);
        }
        if (op.value !== OP_NONE) {
          s1x.set(g[i].x1);
          s1y.set(g[i].y1);
          s2x.set(g[i].x2);
          s2y.set(g[i].y2);
          return;
        }
      }
      if (drawMode.value) {
        const p = screenToImage(touch, t);
        if (isInsideImage(p, image)) {
          op.set(OP_DRAW);
          s1x.set(p.x);
          s1y.set(p.y);
        }
        return;
      }
      op.set(OP_PAN);
    },
    onActivate: () => {
      'worklet';
      if (pinching.value) return;
      const o = op.value;
      if (o === OP_HANDLE_A || o === OP_HANDLE_B || o === OP_MOVE) {
        d1x.set(s1x.value);
        d1y.set(s1y.value);
        d2x.set(s2x.value);
        d2y.set(s2y.value);
        dragIdx.set(sel.value);
      } else if (o === OP_DRAW) {
        d1x.set(s1x.value);
        d1y.set(s1y.value);
        d2x.set(s1x.value);
        d2y.set(s1y.value);
        dragIdx.set(-2);
      }
    },
    onUpdate: (e) => {
      'worklet';
      if (pinching.value || cancelled.value) return;
      const t = { scale: scale.value, tx: tx.value, ty: ty.value };
      const o = op.value;
      if (o === OP_PAN) {
        const next = clampTransform({ scale: t.scale, tx: t.tx + e.changeX, ty: t.ty + e.changeY }, image, { width: vw.value, height: vh.value });
        tx.set(next.tx);
        ty.set(next.ty);
      } else if (o === OP_HANDLE_A || o === OP_HANDLE_B || o === OP_DRAW) {
        const p = clampPointToImage(screenToImage({ x: e.x, y: e.y }, t), image);
        if (o === OP_HANDLE_A) {
          d1x.set(p.x);
          d1y.set(p.y);
        } else {
          d2x.set(p.x);
          d2y.set(p.y);
        }
      } else if (o === OP_MOVE) {
        const [a, b] = translateSegment({ x: s1x.value, y: s1y.value }, { x: s2x.value, y: s2y.value }, e.translationX / t.scale, e.translationY / t.scale, image);
        d1x.set(a.x);
        d1y.set(a.y);
        d2x.set(b.x);
        d2y.set(b.y);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      const o = op.value;
      op.set(OP_NONE);
      if (e.canceled || cancelled.value || pinching.value) {
        dragIdx.set(-1);
        return;
      }
      const a = roundImagePoint({ x: d1x.value, y: d1y.value });
      const b = roundImagePoint({ x: d2x.value, y: d2y.value });
      const seg = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      if (o === OP_DRAW) {
        if (distance(a, b) * scale.value < MIN_LINE_PT) {
          dragIdx.set(-1);
          scheduleOnRN(onTooShort);
          return;
        }
        scheduleOnRN(onCreateLine, seg);
      } else if (o === OP_HANDLE_A || o === OP_HANDLE_B || o === OP_MOVE) {
        const g = geo.value[sel.value];
        if (!g) {
          dragIdx.set(-1);
          return;
        }
        if (g.x1 === seg.x1 && g.y1 === seg.y1 && g.x2 === seg.x2 && g.y2 === seg.y2) {
          dragIdx.set(-1);
          return;
        }
        if (g.id === PENDING_ID) scheduleOnRN(onCreateLine, seg);
        else scheduleOnRN(onMoveLine, g.id, seg);
      }
    },
    onFinalize: () => {
      'worklet';
      op.set(OP_NONE);
    },
  });

  const twoPan = usePanGesture({
    minPointers: 2,
    onUpdate: (e) => {
      'worklet';
      const next = clampTransform({ scale: scale.value, tx: tx.value + e.changeX, ty: ty.value + e.changeY }, image, { width: vw.value, height: vh.value });
      tx.set(next.tx);
      ty.set(next.ty);
    },
  });

  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
      pinching.set(true);
      cancelled.set(true);
      op.set(OP_NONE);
      if (dragIdx.value !== -1) dragIdx.set(-1); // yarım sürükleme/çizim iptal: veri yazılmaz
    },
    onUpdate: (e) => {
      'worklet';
      const t = zoomAt({ scale: scale.value, tx: tx.value, ty: ty.value }, { x: e.focalX, y: e.focalY }, e.scaleChange, minScale.value, minScale.value * MAX_ZOOM);
      const c = clampTransform(t, image, { width: vw.value, height: vh.value });
      scale.set(c.scale);
      tx.set(c.tx);
      ty.set(c.ty);
    },
    onFinalize: () => {
      'worklet';
      pinching.set(false);
    },
  });

  const labels = useDerivedValue<LabelBox[]>(() => {
    const t = { scale: scale.value, tx: tx.value, ty: ty.value };
    const g = geo.value;
    const mids: Point[] = [];
    const widths: number[] = [];
    for (let i = 0; i < g.length; i++) {
      const dragging = dragIdx.value === i;
      const x1 = dragging ? d1x.value : g[i].x1;
      const y1 = dragging ? d1y.value : g[i].y1;
      const x2 = dragging ? d2x.value : g[i].x2;
      const y2 = dragging ? d2y.value : g[i].y2;
      mids.push(imageToScreen({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, t));
      widths.push(g[i].w);
    }
    return layoutLabels(mids, widths, sel.value, LABEL_H, { width: vw.value, height: vh.value });
  });

  const tap = useTapGesture({
    onActivate: (e) => {
      'worklet';
      const t = { scale: scale.value, tx: tx.value, ty: ty.value };
      const g = geo.value;
      const boxes = labels.value;
      // 1) etiket: değer düzenleme
      for (let k = g.length - 1; k >= 0; k--) {
        const b = boxes[k];
        if (b && b.visible && e.x >= b.x - 6 && e.x <= b.x + g[k].w + 6 && e.y >= b.y - 6 && e.y <= b.y + LABEL_H + 6) {
          if (g[k].id !== PENDING_ID) scheduleOnRN(onEditLabel, g[k].id);
          return;
        }
      }
      // 2) çizgi: seçim (en yakın)
      let best = -1;
      let bestD = HIT_LINE;
      for (let i = 0; i < g.length; i++) {
        const dd = distanceToSegment({ x: e.x, y: e.y }, imageToScreen({ x: g[i].x1, y: g[i].y1 }, t), imageToScreen({ x: g[i].x2, y: g[i].y2 }, t));
        if (dd <= bestD) {
          best = i;
          bestD = dd;
        }
      }
      if (best >= 0) {
        if (g[best].id !== PENDING_ID) scheduleOnRN(onSelect, g[best].id);
        return;
      }
      scheduleOnRN(onSelect, null);
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (e) => {
      'worklet';
      const cfg = { duration: 220 };
      const view2 = { width: vw.value, height: vh.value };
      let next;
      if (scale.value > minScale.value * 1.05) next = containTransform(image, view2);
      else next = clampTransform(zoomAt({ scale: scale.value, tx: tx.value, ty: ty.value }, { x: e.x, y: e.y }, 2.5, minScale.value, minScale.value * MAX_ZOOM), image, view2);
      scale.set(withTiming(next.scale, cfg));
      tx.set(withTiming(next.tx, cfg));
      ty.set(withTiming(next.ty, cfg));
    },
  });

  // YALNIZCA WEB: fare tekerleği / izleme dörtgeni kıstırma (ctrl+tekerlek) ile imleç noktasında yakınlaştırma.
  // Aynı zoomAt + clampTransform geometrisi; native'de bu blok çalışmaz (iki parmak hareketi kullanılır).
  const surface = useRef<unknown>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    type WheelEv = { deltaY: number; deltaMode: number; ctrlKey: boolean; clientX: number; clientY: number; preventDefault(): void };
    type El = { getBoundingClientRect(): { left: number; top: number }; addEventListener(t: 'wheel', f: (e: WheelEv) => void, o: { passive: boolean }): void; removeEventListener(t: 'wheel', f: (e: WheelEv) => void): void };
    const el = surface.current as El | null;
    if (!el?.addEventListener) return;
    const onWheel = (e: WheelEv) => {
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = Math.exp(-px * (e.ctrlKey ? 0.01 : 0.0025));
      const r = el.getBoundingClientRect();
      const t = zoomAt({ scale: scale.value, tx: tx.value, ty: ty.value }, { x: e.clientX - r.left, y: e.clientY - r.top }, factor, minScale.value, minScale.value * MAX_ZOOM);
      const c = clampTransform(t, image, { width: vw.value, height: vh.value });
      scale.set(c.scale);
      tx.set(c.tx);
      ty.set(c.ty);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [image, scale, tx, ty, minScale, vw, vh, view]);

  const taps = useExclusiveGestures(doubleTap, tap);
  const gesture = useSimultaneousGestures(onePan, twoPan, pinch, taps);

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value / fitScale }],
  }));

  const draftProps = useAnimatedProps(() => {
    const on = dragIdx.value === -2;
    return {
      x1: d1x.value * scale.value + tx.value,
      y1: d1y.value * scale.value + ty.value,
      x2: d2x.value * scale.value + tx.value,
      y2: d2y.value * scale.value + ty.value,
      strokeOpacity: on ? 1 : 0,
    };
  });
  const draftA = useAnimatedProps(() => ({ cx: d1x.value * scale.value + tx.value, cy: d1y.value * scale.value + ty.value, r: dragIdx.value === -2 ? 6 : 0 }));
  const draftB = useAnimatedProps(() => ({ cx: d2x.value * scale.value + tx.value, cy: d2y.value * scale.value + ty.value, r: dragIdx.value === -2 ? 6 : 0 }));

  return (
    <GestureDetector gesture={gesture}>
      <View ref={surface as never} style={styles.fill} onLayout={onLayout} accessibilityLabel="Ölçü fotoğrafı" accessibilityHint="İki parmakla yakınlaştırın. Ölçü ekle modunda iki nokta arasını sürükleyin.">
        {view ? (
          <>
            <Animated.View style={[styles.origin, { width: image.width * fitScale, height: image.height * fitScale }, imageStyle]}>
              <Image source={{ uri: source }} style={{ width: image.width * fitScale, height: image.height * fitScale }} resizeMode="stretch" onError={onImageError} />
            </Animated.View>
            {/* Boyut açıkça ölçülen kapsayıcıdan verilir: web'de kök <svg> konumlandırmayla esnemez ve varsayılan
                300×150'de kalıp çizgileri kırpar. Ekran koordinatları (görüntü × ölçek + kaydırma) aynı uzaydadır. */}
            <Svg width={view.width} height={view.height} style={StyleSheet.absoluteFill} pointerEvents="none" testID="measure-overlay">
              {all.map((m, i) => (
                <LineItem key={m.id} m={m} index={i} selected={i === selIndex} scale={scale} tx={tx} ty={ty} dragIdx={dragIdx} d={[d1x, d1y, d2x, d2y]} />
              ))}
              <AnimatedLine animatedProps={draftProps} stroke={C.mSelected} strokeWidth={3} strokeDasharray="8 6" strokeLinecap="round" />
              <AnimatedCircle animatedProps={draftA} fill={C.mLine} stroke={C.mSelected} strokeWidth={3} />
              <AnimatedCircle animatedProps={draftB} fill={C.mLine} stroke={C.mSelected} strokeWidth={3} />
            </Svg>
            {selIndex >= 0 ? <Handles index={selIndex} geo={geo} scale={scale} tx={tx} ty={ty} dragIdx={dragIdx} d={[d1x, d1y, d2x, d2y]} /> : null}
            {all.map((m, i) => (
              <LabelItem key={m.id} index={i} text={m.id === PENDING_ID ? 'Değer girin' : labelText(m)} selected={i === selIndex} labels={labels} width={m.id === PENDING_ID ? labelWidth('Değer girin') : labelWidth(labelText(m))} />
            ))}
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
});

type Drag = [SharedValue<number>, SharedValue<number>, SharedValue<number>, SharedValue<number>];

const LineItem = memo(function LineItem({ m, index, selected, scale, tx, ty, dragIdx, d }: { m: Measure; index: number; selected: boolean; scale: SharedValue<number>; tx: SharedValue<number>; ty: SharedValue<number>; dragIdx: SharedValue<number>; d: Drag }) {
  const [ax, ay, bx, by] = d;
  const props = useAnimatedProps(() => {
    const dr = dragIdx.value === index;
    const x1 = dr ? ax.value : m.x1;
    const y1 = dr ? ay.value : m.y1;
    const x2 = dr ? bx.value : m.x2;
    const y2 = dr ? by.value : m.y2;
    return { x1: x1 * scale.value + tx.value, y1: y1 * scale.value + ty.value, x2: x2 * scale.value + tx.value, y2: y2 * scale.value + ty.value };
  });
  const endA = useAnimatedProps(() => {
    const dr = dragIdx.value === index;
    return { cx: (dr ? ax.value : m.x1) * scale.value + tx.value, cy: (dr ? ay.value : m.y1) * scale.value + ty.value };
  });
  const endB = useAnimatedProps(() => {
    const dr = dragIdx.value === index;
    return { cx: (dr ? bx.value : m.x2) * scale.value + tx.value, cy: (dr ? by.value : m.y2) * scale.value + ty.value };
  });
  return (
    <>
      <AnimatedLine animatedProps={props} stroke={C.mLineHalo} strokeWidth={selected ? 7 : 5} strokeLinecap="round" />
      <AnimatedLine animatedProps={props} stroke={selected ? C.mSelected : C.mLine} strokeOpacity={selected ? 1 : 0.92} strokeWidth={selected ? 3 : 2} strokeLinecap="round" />
      {!selected ? (
        <>
          <AnimatedCircle animatedProps={endA} r={3.5} fill={C.mLine} stroke={C.mLineHalo} strokeWidth={1.5} />
          <AnimatedCircle animatedProps={endB} r={3.5} fill={C.mLine} stroke={C.mLineHalo} strokeWidth={1.5} />
        </>
      ) : null}
    </>
  );
});

function Handles({ index, geo, scale, tx, ty, dragIdx, d }: { index: number; geo: SharedValue<Geo[]>; scale: SharedValue<number>; tx: SharedValue<number>; ty: SharedValue<number>; dragIdx: SharedValue<number>; d: Drag }) {
  const [ax, ay, bx, by] = d;
  const a = useAnimatedStyle(() => {
    const g = geo.value[index];
    const dr = dragIdx.value === index;
    const x = dr ? ax.value : (g?.x1 ?? 0);
    const y = dr ? ay.value : (g?.y1 ?? 0);
    return { opacity: g ? 1 : 0, transform: [{ translateX: x * scale.value + tx.value - HANDLE / 2 }, { translateY: y * scale.value + ty.value - HANDLE / 2 }] };
  });
  const b = useAnimatedStyle(() => {
    const g = geo.value[index];
    const dr = dragIdx.value === index;
    const x = dr ? bx.value : (g?.x2 ?? 0);
    const y = dr ? by.value : (g?.y2 ?? 0);
    return { opacity: g ? 1 : 0, transform: [{ translateX: x * scale.value + tx.value - HANDLE / 2 }, { translateY: y * scale.value + ty.value - HANDLE / 2 }] };
  });
  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.handle, a]} />
      <Animated.View pointerEvents="none" style={[styles.handle, b]} />
    </>
  );
}

const LabelItem = memo(function LabelItem({ index, text, selected, labels, width }: { index: number; text: string; selected: boolean; labels: SharedValue<LabelBox[]>; width: number }) {
  const style = useAnimatedStyle(() => {
    const b = labels.value[index];
    return { opacity: b && b.visible ? 1 : 0, transform: [{ translateX: b ? b.x : -999 }, { translateY: b ? b.y : -999 }] };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.label, { width, backgroundColor: selected ? C.mSelected : C.mLabelBg, zIndex: selected ? 2 : 1 }, style]}>
      <Text numberOfLines={1} maxFontSizeMultiplier={1} style={{ color: selected ? C.mLabelSelText : C.mLabelText, fontFamily: fonts.bold, fontSize: 13, fontVariant: ['tabular-nums'] }}>
        {text}
      </Text>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden', backgroundColor: C.editorBg },
  origin: { position: 'absolute', left: 0, top: 0, transformOrigin: 'left top' },
  handle: { position: 'absolute', left: 0, top: 0, width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2, borderWidth: 3, borderColor: C.mSelected, backgroundColor: C.mLine },
  label: { position: 'absolute', left: 0, top: 0, height: LABEL_H, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
});
