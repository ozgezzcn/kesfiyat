import {
  clampPointToImage,
  clampTransform,
  distanceToSegment,
  focusTransform,
  isInsideImage,
  layoutLabels,
  previewToOriginal,
  translateSegment,
  uprightOriginalSize,
  containTransform,
  hitHandle,
  imageToScreen,
  MAX_ZOOM,
  orientedSize,
  orientedToRaw,
  rawToOriented,
  roundImagePoint,
  screenLengthToImage,
  screenToImage,
  zoomAt,
  type Point,
} from './geometry';

const KITCHEN = { width: 1280, height: 853 };
const close = (a: Point, b: Point) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe('contain (Sığdır)', () => {
  test('iPhone 390×600 editör alanı: genişliğe sığar, dikeyde ortalanır', () => {
    const t = containTransform(KITCHEN, { width: 390, height: 600 });
    expect(t.scale).toBeCloseTo(390 / 1280, 10);
    expect(t.tx).toBe(0);
    expect(t.ty).toBeCloseTo((600 - 853 * (390 / 1280)) / 2, 10);
  });
  test('yatay geniş alan: yüksekliğe sığar, yatayda ortalanır', () => {
    const t = containTransform(KITCHEN, { width: 2000, height: 400 });
    expect(t.scale).toBeCloseTo(400 / 853, 10);
    expect(t.ty).toBeCloseTo(0, 10);
    expect(t.tx).toBeGreaterThan(0);
  });
  test.each([
    [320, 480],
    [375, 667],
    [390, 844],
    [430, 932],
    [744, 1133],
  ])('%i×%i: görselin tamamı görünür', (w, h) => {
    const t = containTransform(KITCHEN, { width: w, height: h });
    const tl = imageToScreen({ x: 0, y: 0 }, t);
    const br = imageToScreen({ x: 1280, y: 853 }, t);
    expect(tl.x).toBeGreaterThanOrEqual(-1e-9);
    expect(tl.y).toBeGreaterThanOrEqual(-1e-9);
    expect(br.x).toBeLessThanOrEqual(w + 1e-9);
    expect(br.y).toBeLessThanOrEqual(h + 1e-9);
  });
  test('sıfır boyut güvenli', () => expect(containTransform(KITCHEN, { width: 0, height: 0 })).toEqual({ scale: 1, tx: 0, ty: 0 }));
});

describe('görsel ↔ ekran', () => {
  test('gidiş-dönüş kayıpsız (zoom ve pan sonrası)', () => {
    const view = { width: 390, height: 600 };
    const base = containTransform(KITCHEN, view);
    const t = zoomAt(base, { x: 200, y: 300 }, 3.7, base.scale, base.scale * MAX_ZOOM);
    for (const p of [{ x: 0, y: 0 }, { x: 102, y: 563 }, { x: 1178, y: 563 }, { x: 1280, y: 853 }]) close(screenToImage(imageToScreen(p, t), t), p);
  });
  test('farklı ekranlarda aynı görsel noktası aynı kalır (ekran pikseli saklanmaz)', () => {
    const p = { x: 640, y: 426.5 };
    for (const view of [{ width: 320, height: 480 }, { width: 430, height: 932 }]) {
      const t = containTransform(KITCHEN, view);
      close(screenToImage(imageToScreen(p, t), t), p);
    }
  });
});

describe('zoom ve pan', () => {
  const view = { width: 390, height: 600 };
  const base = containTransform(KITCHEN, view);
  test('odak noktası yakınlaştırmada sabit kalır', () => {
    const focal = { x: 120, y: 333 };
    const before = screenToImage(focal, base);
    const t = zoomAt(base, focal, 2.5, base.scale, base.scale * MAX_ZOOM);
    close(imageToScreen(before, t), focal);
  });
  test('ölçek sığdırmanın altına ve 8 katın üstüne çıkmaz', () => {
    expect(zoomAt(base, { x: 0, y: 0 }, 0.1, base.scale, base.scale * MAX_ZOOM).scale).toBe(base.scale);
    expect(zoomAt(base, { x: 0, y: 0 }, 100, base.scale, base.scale * MAX_ZOOM).scale).toBeCloseTo(base.scale * MAX_ZOOM, 10);
  });
  test('kaydırma sınırı: büyütülmüş görsel kenar boşluğu bırakmaz', () => {
    const z = zoomAt(base, { x: 195, y: 300 }, 4, base.scale, base.scale * MAX_ZOOM);
    const c = clampTransform({ ...z, tx: 500, ty: 500 }, KITCHEN, view);
    expect(c.tx).toBe(0);
    expect(c.ty).toBe(0);
    const c2 = clampTransform({ ...z, tx: -1e6, ty: -1e6 }, KITCHEN, view);
    expect(c2.tx).toBeCloseTo(view.width - KITCHEN.width * z.scale, 6);
    expect(c2.ty).toBeCloseTo(view.height - KITCHEN.height * z.scale, 6);
  });
  test('görünümden küçük eksen ortalanır (sığdır konumuna sıfırlama)', () => {
    const c = clampTransform({ ...base, tx: 50, ty: -40 }, KITCHEN, view);
    expect(c.tx).toBeCloseTo(base.tx, 10);
    expect(c.ty).toBeCloseTo(base.ty, 10);
  });
});

describe('tutamaç, yuvarlama, sınır', () => {
  test('tutamaç ekranda sabit boyut: zoom arttıkça görsel uzayındaki karşılığı küçülür', () => {
    const base = containTransform(KITCHEN, { width: 390, height: 600 });
    const z = { ...base, scale: base.scale * 4 };
    expect(screenLengthToImage(24, z)).toBeCloseTo(screenLengthToImage(24, base) / 4, 10);
  });
  test('isabet: 24 pt yarıçap içindeki en yakın tutamaç', () => {
    const t = containTransform(KITCHEN, { width: 390, height: 600 });
    const handles = [{ x: 102, y: 563 }, { x: 1178, y: 563 }];
    const s1 = imageToScreen(handles[1], t);
    expect(hitHandle({ x: s1.x - 10, y: s1.y + 10 }, handles, t, 24)).toBe(1);
    expect(hitHandle({ x: 195, y: 20 }, handles, t, 24)).toBe(-1);
  });
  test('nokta görsel dışına taşamaz', () => expect(clampPointToImage({ x: -5, y: 900 }, KITCHEN)).toEqual({ x: 0, y: 853 }));
  test('0,01 piksel yuvarlama', () => expect(roundImagePoint({ x: 102.123456, y: 562.995 })).toEqual({ x: 102.12, y: 563 }));
});

describe('EXIF yönü', () => {
  const raw = { width: 4032, height: 3024 };
  test('5–8 boyut değiştirir', () => {
    expect(orientedSize(raw, 1)).toEqual(raw);
    expect(orientedSize(raw, 3)).toEqual(raw);
    expect(orientedSize(raw, 6)).toEqual({ width: 3024, height: 4032 });
    expect(orientedSize(raw, 8)).toEqual({ width: 3024, height: 4032 });
  });
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('yön %i: ham → dik → ham kayıpsız ve sınır içinde', (o) => {
    const p = { x: 100, y: 250 };
    const q = rawToOriented(p, raw, o);
    const s = orientedSize(raw, o);
    expect(q.x).toBeGreaterThanOrEqual(0);
    expect(q.x).toBeLessThanOrEqual(s.width);
    expect(q.y).toBeLessThanOrEqual(s.height);
    expect(orientedToRaw(q, raw, o)).toEqual(p);
  });
  test('yön 6 (iPhone dikey): sol üst köşe sağ üste gider', () => expect(rawToOriented({ x: 0, y: 0 }, raw, 6)).toEqual({ x: 3024, y: 0 }));
});

describe('editör geometrisi', () => {
  const portrait = { width: 3024, height: 4032 };
  const landscape = { width: 4032, height: 3024 };
  const square = { width: 3000, height: 3000 };
  const phone = { width: 390, height: 600 };
  const small = { width: 320, height: 400 };
  const tablet = { width: 800, height: 1000 };

  test.each([
    ['dikey', portrait],
    ['yatay', landscape],
    ['kare', square],
  ] as const)('%s fotoğraf: farklı görünüm boyutlarında aynı görsel noktası (ekran↔görsel gidiş-dönüş)', (_n, img) => {
    const p = { x: img.width * 0.37, y: img.height * 0.81 };
    for (const view of [phone, small, tablet]) {
      let t = containTransform(img, view);
      // içerik tamamen görünür
      expect(t.tx).toBeGreaterThanOrEqual(-1e-9);
      expect(t.ty).toBeGreaterThanOrEqual(-1e-9);
      t = clampTransform(zoomAt(t, { x: view.width / 3, y: view.height / 2 }, 3.2, t.scale, t.scale * MAX_ZOOM), img, view);
      t = clampTransform({ ...t, tx: t.tx - 57, ty: t.ty + 23 }, img, view);
      const back = screenToImage(imageToScreen(p, t), t);
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }
  });

  test('klavye görünümü küçültse de saklanan nokta değişmez (yalnızca dönüşüm değişir)', () => {
    const p = { x: 1500, y: 2000 };
    const a = containTransform(portrait, { width: 390, height: 700 });
    const b = containTransform(portrait, { width: 390, height: 380 });
    expect(screenToImage(imageToScreen(p, a), a)).toEqual(screenToImage(imageToScreen(p, b), b));
  });

  test('önizleme ↔ orijinal eşlemesi: koordinatlar orijinal uzayında', () => {
    const preview = { width: 1536, height: 2048 };
    expect(previewToOriginal({ x: 768, y: 1024 }, preview, portrait)).toEqual({ x: 1512, y: 2016 });
    expect(previewToOriginal({ x: 1536, y: 2048 }, preview, portrait)).toEqual({ x: 3024, y: 4032 });
  });

  test('dik orijinal boyut: ham boyut bildirilse de önizleme oranıyla düzeltilir', () => {
    expect(uprightOriginalSize({ width: 4032, height: 3024 }, { width: 1536, height: 2048 })).toEqual(portrait);
    expect(uprightOriginalSize({ width: 3024, height: 4032 }, { width: 1536, height: 2048 })).toEqual(portrait);
    expect(uprightOriginalSize({ width: 4032, height: 3024 }, { width: 2048, height: 1536 })).toEqual(landscape);
  });

  test('EXIF 6: ham → dik → ham gidiş-dönüş', () => {
    const raw = { width: 4032, height: 3024 };
    const p = { x: 100, y: 200 };
    expect(orientedToRaw(rawToOriented(p, raw, 6), raw, 6)).toEqual(p);
    expect(orientedSize(raw, 6)).toEqual(portrait);
  });

  test('görsel sınırı ve doğru parçası uzaklığı', () => {
    expect(isInsideImage({ x: -1, y: 5 }, square)).toBe(false);
    expect(isInsideImage({ x: 3000, y: 3000 }, square)).toBe(true);
    expect(distanceToSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(10);
    expect(distanceToSegment({ x: 130, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(30);
  });

  test('çizginin tamamını taşıma: boy ve yön korunur, görselden taşmaz', () => {
    const a = { x: 100, y: 100 };
    const b = { x: 400, y: 200 };
    const [a2, b2] = translateSegment(a, b, 5000, -5000, square);
    expect(b2.x - a2.x).toBe(300);
    expect(b2.y - a2.y).toBe(100);
    expect(b2.x).toBe(3000);
    expect(a2.y).toBe(0);
  });

  test('etiket yerleşimi: görünüm içinde, seçili öncelikli, çakışan gizlenir', () => {
    const view = { width: 320, height: 500 };
    const boxes = layoutLabels([{ x: 5, y: 5 }, { x: 160, y: 250 }, { x: 165, y: 252 }], [90, 90, 90], 2, 28, view);
    expect(boxes[0].x).toBeGreaterThanOrEqual(4);
    expect(boxes[0].y).toBeGreaterThanOrEqual(4);
    expect(boxes[2].visible).toBe(true);
    expect(boxes[1].visible).toBe(false);
    for (const b of boxes) expect(b.x + 90).toBeLessThanOrEqual(view.width - 4);
  });

  test('24 ölçü: yerleşim hepsini görünüm içinde tutar ve seçiliyi gösterir', () => {
    const mids = Array.from({ length: 24 }, (_, i) => ({ x: (i % 6) * 60 + 20, y: Math.floor(i / 6) * 80 + 40 }));
    const boxes = layoutLabels(mids, mids.map(() => 70), 13, 28, { width: 390, height: 600 });
    expect(boxes).toHaveLength(24);
    expect(boxes[13].visible).toBe(true);
    expect(boxes.filter((b) => b.visible).length).toBeGreaterThan(6);
  });

  test('listeden odaklama: çizgi görünür alana gelir', () => {
    const view = { width: 390, height: 600 };
    const base = containTransform(landscape, view);
    const t = focusTransform({ x: 3800, y: 2900 }, { x: 3900, y: 2950 }, { ...base, scale: base.scale * 4 }, landscape, view, base.scale, base.scale * MAX_ZOOM);
    const s = imageToScreen({ x: 3850, y: 2925 }, t);
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.x).toBeLessThanOrEqual(view.width);
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect(s.y).toBeLessThanOrEqual(view.height);
  });
});

describe('EXIF yönleri (oran tabanlı dik boyut)', () => {
  const raw = { width: 4032, height: 3024 };
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('EXIF %i: ham veya dik bildirilen boyut, dik önizlemeyle aynı sonuca varır', (o) => {
    const upright = orientedSize(raw, o); // 5–8 (aynalı dahil) yer değiştirir; 1–4 değiştirmez
    const preview = { width: Math.round((upright.width * 2048) / 4032), height: Math.round((upright.height * 2048) / 4032) };
    expect(uprightOriginalSize(raw, preview)).toEqual(upright);
    expect(uprightOriginalSize(upright, preview)).toEqual(upright);
  });
  test('kare fotoğraf: yön belirsizliği sonucu değiştirmez', () => {
    expect(uprightOriginalSize({ width: 3000, height: 3000 }, { width: 2048, height: 2048 })).toEqual({ width: 3000, height: 3000 });
  });
});

/**
 * EXIF 1–8 — boyut doğruluğu ile görüntü YÖNÜ doğruluğu ayrı değerlendirilir.
 * Fixture: 4×3 asimetrik piksel ızgarası; her pikselin benzersiz etiketi var, köşeler ayırt edilebilir.
 * Referans: EXIF tanımının bu testte bağımsız yazılmış piksel yeniden eşlemesi (üretim kodundan alınmadı).
 * Not: Gerçek cihazda dik önizlemeyi native çözücü (ImageManipulator) üretir; çözücünün EXIF'i doğru
 * uygulaması cihaz olmadan doğrulanamaz. Burada doğrulanan: koordinat eşlemesi ve boyut kararı.
 */
describe('EXIF 1–8 yön doğruluğu (asimetrik piksel fixture)', () => {
  const W = 4;
  const H = 3;
  const raw = { width: W, height: H };
  const label = (c: number, r: number) => `r${r}c${c}`; // r0c0 = ham sol üst ("A" köşesi)
  /** Bağımsız EXIF tanımı: dik görüntüdeki (x, y) pikseli hangi ham pikselden gelir */
  const spec: Record<number, (x: number, y: number) => [number, number]> = {
    1: (x, y) => [x, y],
    2: (x, y) => [W - 1 - x, y], // yatay ayna
    3: (x, y) => [W - 1 - x, H - 1 - y], // 180°
    4: (x, y) => [x, H - 1 - y], // dikey ayna
    5: (x, y) => [y, x], // devrik (ayna + 90°)
    6: (x, y) => [y, H - 1 - x], // 90° saat yönü
    7: (x, y) => [W - 1 - y, H - 1 - x], // ters devrik
    8: (x, y) => [W - 1 - y, x], // 270° saat yönü
  };
  const uprightGrid = (o: number) => {
    const s = orientedSize(raw, o);
    return Array.from({ length: s.height }, (_, y) => Array.from({ length: s.width }, (_, x) => label(...spec[o](x, y))));
  };

  test.each([1, 2, 3, 4, 5, 6, 7, 8])('EXIF %i: her ham piksel merkezi doğru dik piksele eşlenir (ayna ve 180° dahil)', (o) => {
    const grid = uprightGrid(o);
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const q = rawToOriented({ x: c + 0.5, y: r + 0.5 }, raw, o);
        expect(grid[Math.floor(q.y)][Math.floor(q.x)]).toBe(label(c, r));
        expect(orientedToRaw(q, raw, o)).toEqual({ x: c + 0.5, y: r + 0.5 });
      }
    }
  });

  test('ham sol üst köşe (A) her yönde beklenen dik köşede', () => {
    const where = (o: number) => {
      const g = uprightGrid(o);
      const h = g.length - 1;
      const w = g[0].length - 1;
      const corners: Record<string, string> = { [g[0][0]]: 'sol üst', [g[0][w]]: 'sağ üst', [g[h][0]]: 'sol alt', [g[h][w]]: 'sağ alt' };
      return corners[label(0, 0)];
    };
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(where)).toEqual(['sol üst', 'sağ üst', 'sağ alt', 'sol alt', 'sol üst', 'sağ üst', 'sağ alt', 'sol alt']);
  });

  test('oran tek başına yönü ayırt edemez: 1–4 aynı boyutu verir (boyut doğru ≠ yön doğru)', () => {
    const preview = { width: 2048, height: 1536 };
    const sizes = [1, 2, 3, 4].map((o) => uprightOriginalSize(orientedSize({ width: 4032, height: 3024 }, o), preview));
    expect(new Set(sizes.map((s) => `${s.width}x${s.height}`)).size).toBe(1);
  });

  test.each([1, 2, 3, 4, 5, 6, 7, 8])('EXIF %i: dik önizlemede çizilen ölçü, dik orijinalde ve hamda doğru özelliklere düşer', (o) => {
    const big = { width: 4032, height: 3024 };
    const upright = orientedSize(big, o);
    const preview = { width: (upright.width * 2048) / 4032, height: (upright.height * 2048) / 4032 };
    // ham görüntüde iki ayırt edilebilir özellik: A (sol üstte) ve B (sağ altta, asimetrik konum)
    const A = { x: 400, y: 300 };
    const B = { x: 3600, y: 2400 };
    const uA = rawToOriented(A, big, o);
    const uB = rawToOriented(B, big, o);
    // kullanıcı ölçüyü dik önizlemede çizer
    const k = preview.width / upright.width;
    const pa = { x: uA.x * k, y: uA.y * k };
    const pb = { x: uB.x * k, y: uB.y * k };
    const orig = uprightOriginalSize(big, preview); // seçici ham boyut bildirse bile
    expect(orig).toEqual(upright);
    const oa = previewToOriginal(pa, preview, orig);
    const ob = previewToOriginal(pb, preview, orig);
    for (const [got, want] of [[orientedToRaw(oa, big, o), A], [orientedToRaw(ob, big, o), B]] as const) {
      expect(got.x).toBeCloseTo(want.x, 6);
      expect(got.y).toBeCloseTo(want.y, 6);
    }
    // piksel uzunluğu yönden bağımsız (ölçü değeri zaten elle girilir; piksel değeri finansa girmez)
    expect(Math.hypot(ob.x - oa.x, ob.y - oa.y)).toBeCloseTo(Math.hypot(B.x - A.x, B.y - A.y), 6);
  });

  test.each([1, 2, 3, 4, 5, 6, 7, 8])('EXIF %i önizleme yedeği: önizleme yoksa küçük resim (yuvarlanmış) oranı yine doğru boyutu verir', (o) => {
    const big = { width: 4032, height: 3024 };
    const upright = orientedSize(big, o);
    const thumb = { width: Math.round((upright.width * 360) / 4032), height: Math.round((upright.height * 360) / 4032) };
    expect(uprightOriginalSize(big, thumb)).toEqual(upright);
    expect(uprightOriginalSize(upright, thumb)).toEqual(upright);
  });

  test('kare fotoğraf: boyut her yönde aynı; yön yalnızca piksel eşlemesiyle ayrışır', () => {
    const sq = { width: 3000, height: 3000 };
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) expect(uprightOriginalSize(sq, { width: 2048, height: 2048 })).toEqual(orientedSize(sq, o));
    expect(rawToOriented({ x: 10, y: 20 }, sq, 6)).toEqual({ x: 2980, y: 10 });
    expect(rawToOriented({ x: 10, y: 20 }, sq, 8)).toEqual({ x: 20, y: 2990 });
  });
});
