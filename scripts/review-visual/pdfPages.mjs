// PDF sayfa içerik ölçümü (paket gerektirmez): her sayfanın içerik akışı zlib ile açılır, metin gösterme
// operatörlerindeki (Tj/TJ) glif sayısı ve metin parçası sayısı sayılır. Amaç: yalnızca altbilgi/başlık veya tek
// satır uyarı içeren "neredeyse boş" sayfaları yakalamak. Chromium (Skia) PDF çıktısı için yazılmıştır.
import zlib from 'node:zlib';

function objects(src) {
  const map = new Map();
  const re = /(\d+) 0 obj\b([\s\S]*?)endobj/g;
  for (let m; (m = re.exec(src)); ) map.set(Number(m[1]), { body: m[2], start: m.index + m[0].indexOf(m[2]) });
  return map;
}

function streamOf(buf, src, obj) {
  const i = obj.body.indexOf('stream');
  if (i < 0) return '';
  let start = obj.start + i + 'stream'.length;
  if (src[start] === '\r') start++;
  if (src[start] === '\n') start++;
  const len = Number(/\/Length (\d+)/.exec(obj.body)?.[1] ?? NaN);
  const raw = Number.isFinite(len) ? buf.subarray(start, start + len) : buf.subarray(start, obj.start + obj.body.indexOf('endstream'));
  try {
    return /FlateDecode/.test(obj.body) ? zlib.inflateSync(raw).toString('latin1') : raw.toString('latin1');
  } catch {
    return '';
  }
}

/** @returns {{ page: number, runs: number, glyphs: number }[]} sayfa sırasıyla */
export function pageTextStats(buf) {
  const src = buf.toString('latin1');
  const objs = objects(src);
  // Sayfa sırası: /Pages ağacındaki /Kids
  const root = [...objs.values()].find((o) => /\/Type\s*\/Pages\b/.test(o.body) && !/\/Parent/.test(o.body));
  const order = [];
  const walk = (o) => {
    for (const [, id] of (/\/Kids\s*\[([^\]]*)\]/.exec(o.body)?.[1] ?? '').matchAll(/(\d+) 0 R/g)) {
      const k = objs.get(Number(id));
      if (!k) continue;
      if (/\/Type\s*\/Pages\b/.test(k.body)) walk(k);
      else order.push(k);
    }
  };
  if (root) walk(root);
  return order.map((p, i) => {
    const ids = [...((/\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/.exec(p.body)?.[1] ?? '').matchAll(/(\d+) 0 R/g))].map((m) => Number(m[1]));
    const content = ids.map((id) => (objs.get(id) ? streamOf(buf, src, objs.get(id)) : '')).join('\n');
    let runs = 0;
    let glyphs = 0;
    for (const m of content.matchAll(/(\[(?:[^\]]*)\]\s*TJ|<[0-9A-Fa-f]*>\s*Tj|\((?:\\.|[^\\)])*\)\s*Tj)/g)) {
      runs++;
      for (const h of m[0].matchAll(/<([0-9A-Fa-f]*)>/g)) glyphs += h[1].length / 4;
      for (const s of m[0].matchAll(/\(((?:\\.|[^\\)])*)\)/g)) glyphs += s[1].replace(/\\./g, 'x').length;
    }
    return { page: i + 1, runs, glyphs: Math.round(glyphs) };
  });
}
