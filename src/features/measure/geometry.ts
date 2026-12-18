/**
 * Ölçü editörü geometri çekirdeği — saf TypeScript, RN bağımsız, UI thread (worklet) uyumlu.
 * Koordinat uzayları:
 * - Görsel uzayı: dik (EXIF yönü uygulanmış) orijinal görselin pikselleri. Veritabanına YALNIZCA bu yazılır.
 * - Ekran uzayı: editör görünümünün sol üstüne göre nokta (pt). Asla saklanmaz.
 * Dönüşüm: ekran = görsel × scale + (tx, ty). Orijinal fotoğraf hiçbir zaman değiştirilmez.
 */

export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}

/** En fazla yakınlaştırma: sığdırma ölçeğinin 8 katı */
export const MAX_ZOOM = 8;

/** EXIF yönü 5–8 görseli 90° döndürür: genişlik/yükseklik yer değiştirir. */
export function orientedSize(raw: Size, orientation: number): Size {
  'worklet';
  return orientation >= 5 && orientation <= 8 ? { width: raw.height, height: raw.width } : { width: raw.width, height: raw.height };
}

/**
 * Ham sensör pikselinden dik görsel pikseline (EXIF 1–8). Ölçüler dik uzayda saklanır;
 * bu fonksiyon yalnızca yönü uygulanmamış bir kaynaktan gelen nokta için gerekir.
 */
export function rawToOriented(p: Point, raw: Size, orientation: number): Point {
  'worklet';
  const W = raw.width;
  const H = raw.height;
  switch (orientation) {
    case 2:
      return { x: W - p.x, y: p.y };
    case 3:
      return { x: W - p.x, y: H - p.y };
    case 4:
      return { x: p.x, y: H - p.y };
    case 5:
      return { x: p.y, y: p.x };
    case 6:
      return { x: H - p.y, y: p.x };
    case 7:
      return { x: H - p.y, y: W - p.x };
    case 8:
      return { x: p.y, y: W - p.x };
    default:
      return { x: p.x, y: p.y };
  }
}

export function orientedToRaw(p: Point, raw: Size, orientation: number): Point {
  'worklet';
  const W = raw.width;
  const H = raw.height;
  switch (orientation) {
    case 2:
      return { x: W - p.x, y: p.y };
    case 3:
      return { x: W - p.x, y: H - p.y };
    case 4:
      return { x: p.x, y: H - p.y };
    case 5:
      return { x: p.y, y: p.x };
    case 6:
      return { x: p.y, y: H - p.x };
    case 7:
      return { x: W - p.y, y: H - p.x };
    case 8:
      return { x: W - p.y, y: p.x };
    default:
      return { x: p.x, y: p.y };
  }
}

/** Sığdır (contain): görselin tamamı görünür, oran korunur, ortalanır. */
export function containTransform(image: Size, view: Size): ViewTransform {
  'worklet';
  if (image.width <= 0 || image.height <= 0 || view.width <= 0 || view.height <= 0) return { scale: 1, tx: 0, ty: 0 };
  const scale = Math.min(view.width / image.width, view.height / image.height);
  return { scale, tx: (view.width - image.width * scale) / 2, ty: (view.height - image.height * scale) / 2 };
}

export function imageToScreen(p: Point, t: ViewTransform): Point {
  'worklet';
  return { x: p.x * t.scale + t.tx, y: p.y * t.scale + t.ty };
}

export function screenToImage(p: Point, t: ViewTransform): Point {
  'worklet';
  return { x: (p.x - t.tx) / t.scale, y: (p.y - t.ty) / t.scale };
}

/**
 * Kaydırma sınırı: görsel görünümden küçükse eksende ortalanır; büyükse kenar boşluk bırakmaz.
 */
export function clampTransform(t: ViewTransform, image: Size, view: Size): ViewTransform {
  'worklet';
  const w = image.width * t.scale;
  const h = image.height * t.scale;
  const tx = w <= view.width ? (view.width - w) / 2 : Math.min(0, Math.max(view.width - w, t.tx));
  const ty = h <= view.height ? (view.height - h) / 2 : Math.min(0, Math.max(view.height - h, t.ty));
  return { scale: t.scale, tx, ty };
}

/** Odak noktası sabit kalacak şekilde ölçek değiştirir; ölçek [sığdır, sığdır × MAX_ZOOM] aralığında tutulur. */
export function zoomAt(t: ViewTransform, focal: Point, factor: number, minScale: number, maxScale: number): ViewTransform {
  'worklet';
  const next = Math.min(maxScale, Math.max(minScale, t.scale * factor));
  const k = next / t.scale;
  return { scale: next, tx: focal.x - (focal.x - t.tx) * k, ty: focal.y - (focal.y - t.ty) * k };
}

export function clampPointToImage(p: Point, image: Size): Point {
  'worklet';
  return { x: Math.min(image.width, Math.max(0, p.x)), y: Math.min(image.height, Math.max(0, p.y)) };
}

/** Saklanan koordinat hassasiyeti: 0,01 piksel (kayan nokta gürültüsü veritabanına yazılmaz). */
export function roundImagePoint(p: Point): Point {
  'worklet';
  return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
}

/** Ekranda sabit boyut (tutamaç, etiket) için görsel uzayındaki karşılığı: zoom'dan bağımsız görünür. */
export function screenLengthToImage(lengthPt: number, t: ViewTransform): number {
  'worklet';
  return lengthPt / t.scale;
}

export function distance(a: Point, b: Point): number {
  'worklet';
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Dokunma hedefi: ekranda en az `radiusPt` yarıçap (zoom ne olursa olsun). En yakın tutamaç döner. */
export function hitHandle(touch: Point, handles: readonly Point[], t: ViewTransform, radiusPt: number): number {
  'worklet';
  let best = -1;
  let bestD = radiusPt;
  for (let i = 0; i < handles.length; i++) {
    const s = imageToScreen(handles[i], t);
    const d = distance(touch, s);
    if (d <= bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------- Üretim editörü yardımcıları

/** Noktanın doğru parçasına uzaklığı (ekran uzayında dokunma testi için). */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  'worklet';
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return distance(p, { x: a.x + t * dx, y: a.y + t * dy });
}

export function isInsideImage(p: Point, image: Size): boolean {
  'worklet';
  return p.x >= 0 && p.y >= 0 && p.x <= image.width && p.y <= image.height;
}

/**
 * Çizginin tamamını taşıma: boy ve yön korunur; iki uç da görsel içinde kalacak şekilde öteleme sınırlanır.
 */
export function translateSegment(a: Point, b: Point, dx: number, dy: number, image: Size): [Point, Point] {
  'worklet';
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const cdx = Math.min(image.width - maxX, Math.max(-minX, dx));
  const cdy = Math.min(image.height - maxY, Math.max(-minY, dy));
  return [
    { x: a.x + cdx, y: a.y + cdy },
    { x: b.x + cdx, y: b.y + cdy },
  ];
}

export interface LabelBox {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * Etiket yerleşimi (ekran uzayı): orta noktanın üstünde, görünüm içine sıkıştırılmış.
 * Seçili etiket her zaman gösterilir ve önceliklidir; çakışan seçili olmayan etiketler gizlenir (listeden erişilir).
 * Basit açgözlü yerleşim — karmaşık çakışma motoru yok. n ≤ ~50 için kare başına uygundur.
 */
export function layoutLabels(mids: readonly Point[], widths: readonly number[], selected: number, height: number, view: Size): LabelBox[] {
  'worklet';
  const out: LabelBox[] = [];
  const order: number[] = [];
  if (selected >= 0 && selected < mids.length) order.push(selected);
  for (let i = 0; i < mids.length; i++) if (i !== selected) order.push(i);
  for (let i = 0; i < mids.length; i++) out.push({ x: 0, y: 0, visible: false });
  const placed: { x: number; y: number; w: number }[] = [];
  const pad = 4;
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    const w = widths[i];
    let x = mids[i].x - w / 2;
    let y = mids[i].y - height - 10;
    if (y < pad) y = mids[i].y + 10;
    x = Math.max(pad, Math.min(view.width - w - pad, x));
    y = Math.max(pad, Math.min(view.height - height - pad, y));
    const offscreen = mids[i].x < -w || mids[i].x > view.width + w || mids[i].y < -height || mids[i].y > view.height + height;
    let overlap = false;
    for (let j = 0; j < placed.length; j++) {
      const q = placed[j];
      if (x < q.x + q.w + 2 && x + w + 2 > q.x && y < q.y + height + 2 && y + height + 2 > q.y) {
        overlap = true;
        break;
      }
    }
    const visible = i === selected || (!overlap && !offscreen);
    out[i] = { x, y, visible };
    if (visible) placed.push({ x, y, w });
  }
  return out;
}

/** Listeden seçilen ölçüyü görünür alana getirir: orta noktayı ortalar; çizgi sığmıyorsa uzaklaştırır. */
export function focusTransform(a: Point, b: Point, t: ViewTransform, image: Size, view: Size, minScale: number, maxScale: number, margin = 48): ViewTransform {
  'worklet';
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.y - a.y);
  let scale = t.scale;
  const fitW = w > 0 ? (view.width - margin * 2) / w : Infinity;
  const fitH = h > 0 ? (view.height - margin * 2) / h : Infinity;
  const fit = Math.min(fitW, fitH);
  if (scale > fit) scale = Math.max(minScale, fit);
  scale = Math.min(maxScale, Math.max(minScale, scale));
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  return clampTransform({ scale, tx: view.width / 2 - mx * scale, ty: view.height / 2 - my * scale }, image, view);
}

/**
 * Önizleme (küçültülmüş) görsel ile orijinal arasındaki ölçek. Koordinatlar her zaman orijinal uzayında;
 * önizleme yalnızca çizim için kullanılır ve koordinatları değiştirmez.
 */
export function previewToOriginal(p: Point, preview: Size, original: Size): Point {
  'worklet';
  return { x: (p.x * original.width) / preview.width, y: (p.y * original.height) / preview.height };
}

/**
 * Dik orijinal boyut: türetilmiş dik önizlemenin oranı, seçicinin bildirdiği boyutla karşılaştırılır.
 * Seçici ham (yönü uygulanmamış) boyut bildirdiyse genişlik/yükseklik yer değiştirir — EXIF yönü iki kez uygulanmaz.
 */
export function uprightOriginalSize(reported: Size, uprightPreview: Size): Size {
  const r = reported.width / reported.height;
  const p = uprightPreview.width / uprightPreview.height;
  const swapped = reported.height / reported.width;
  return Math.abs(Math.log(r / p)) <= Math.abs(Math.log(swapped / p)) ? { width: reported.width, height: reported.height } : { width: reported.height, height: reported.width };
}
