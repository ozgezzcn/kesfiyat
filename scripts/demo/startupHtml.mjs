// Web demo index.html açılış eklemeleri (export.mjs kullanır). Yalnızca web demo çıktısını etkiler.
//
// 1. Statik açılış görünümü (#kd-splash): native uygulamadaki splash ekranının web karşılığı. JS paketleri inene
//    kadar ziyaretçi boş sayfa yerine Keşfiyat sembolünü görür. Sembol, uygulamanın açılış katmanıyla
//    (src/features/launch/LaunchOverlay.tsx: 140 pt, ekran ortası, sistem görünümü) aynı boyut ve konumdadır;
//    katman DOM'a girdiği anda statik görünüm kaldırılır (geçiş fark edilmez). İlerleme yüzdesi, zamanlayıcı veya
//    yapay bekleme yoktur. Bir paket yüklenemezse görünüm kaldırılır (sonsuz açılış ekranı olmaz).
// 2. Ön yükleme: açılışta gereken dosyalar ana paketlerle aynı anda istenir. Önceden sırayla iniyorlardı
//    (paketler → _layout → yazı tipleri → worker/wasm → örnek veri → mutfak fotoğrafı → ana sayfa → ikon fontu);
//    her adım bir öncekini bekliyordu. İstenen dosya kümesi değişmez, yalnızca daha erken istenir.
//    - _layout parçaları: <link rel="preload" as="script"> (her iki görünüm de hemen kullanır).
//    - Yazı tipleri, ikon fontu, SQLite worker'ı ve wasm, ana sayfa rotası, ilk açılışta mutfak fotoğrafı: fetch ile
//      HTTP önbelleğine alınır (dosyalar uzun süreli, değişmez önbellek başlığıyla sunulur). Bunları worker, FontFace
//      API'si veya dinamik yükleyici ister; <link rel="preload"> ile eşleşmezler ve tarayıcılar "kullanılmayan ön
//      yükleme" uyarısı verirdi. Önbellek isabeti hem Chrome'da hem Firefox'ta ölçüldü (aktarım iki kez sayılmaz).
import fs from 'node:fs';
import path from 'node:path';

const BRAND = { emerald: '#047857', mint: '#34D399', onDark: '#F4F7F6', bgLight: '#F6F8F7', bgDark: '#101416' };
const SYMBOL_SIZE = 140; // LaunchOverlay LAUNCH.symbol
const SYMBOL_SVG = (main, accent) =>
  `<svg width="${SYMBOL_SIZE}" height="${SYMBOL_SIZE}" viewBox="0 0 100 100" focusable="false">` +
  `<g fill="none" stroke="${main}" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M28.5 19 L28.5 81" stroke-width="11.5"/><path d="M28.5 61 L67.5 22" stroke-width="10.5"/><path d="M44.5 45 L67.5 79" stroke-width="10.5"/></g>` +
  `<circle cx="69.5" cy="20" r="9.5" fill="${accent}"/><circle cx="69.5" cy="81" r="9.5" fill="${accent}"/></svg>`;

// Satır içi betikler (ES5, bağımlılıksız). Hata olursa sessizce hiçbir şey yapmaz; uygulama her durumda normal açılır.
function inlinePreload({ urls, kitchen, seedKey }) {
  return `(function(){try{
var w=window,cold=true;
if(!w.fetch)return;
try{var seed=w.localStorage.getItem(${JSON.stringify(seedKey)});cold=!seed||seed==='pending'}catch(e){}
var list=${JSON.stringify(urls)};
if(cold)list.push(${JSON.stringify(kitchen)});
for(var i=0;i<list.length;i++)w.fetch(list[i],{credentials:'same-origin'})['catch'](function(){});
}catch(e){}})();`.replace(/\n/g, '');
}
// Açılış katmanı (veya bir hata ekranı) DOM'a girince ya da bir betik yüklenemeyince statik görünüm kaldırılır.
const INLINE_SPLASH_REMOVAL = `(function(){
var s=document.getElementById('kd-splash'),r=document.getElementById('root'),mo=null;
if(!s||!r)return;
function done(){if(s.parentNode)s.parentNode.removeChild(s);if(mo)mo.disconnect();window.removeEventListener('error',onErr,true)}
function onErr(e){var t=e&&e.target;if(t&&t.tagName==='SCRIPT')done()}
function check(){if(r.querySelector('[data-testid="launch-overlay"],[role="button"],[role="alert"],[role="alertdialog"]'))done()}
window.addEventListener('error',onErr,true);
if(window.MutationObserver){mo=new MutationObserver(check);mo.observe(r,{childList:true,subtree:true})}
check();
})();`.replace(/\n/g, '');

/** Uygulamadaki marka ve açılış değerleri buradakilerle aynı mı (sapma olursa dışa aktarım durur). */
function assertBrandInSync(root) {
  const mark = fs.readFileSync(path.join(root, 'src/components/brand/BrandMark.tsx'), 'utf8');
  const launch = fs.readFileSync(path.join(root, 'src/features/launch/LaunchOverlay.tsx'), 'utf8');
  const tokens = fs.readFileSync(path.join(root, 'src/theme/tokens.ts'), 'utf8');
  const need = [
    [mark, 'd="M28.5 19 L28.5 81" strokeWidth={11.5}'],
    [mark, 'd="M28.5 61 L67.5 22" strokeWidth={10.5}'],
    [mark, 'd="M44.5 45 L67.5 79" strokeWidth={10.5}'],
    [mark, 'cx={69.5} cy={20} r={9.5}'],
    [mark, 'cx={69.5} cy={81} r={9.5}'],
    [mark, `emerald: '${BRAND.emerald}'`],
    [mark, `mint: '${BRAND.mint}'`],
    [mark, `onDark: '${BRAND.onDark}'`],
    [mark, "full: '0 0 100 100'"],
    [launch, `symbol: ${SYMBOL_SIZE},`],
    [launch, "top: '50%', marginLeft: -LAUNCH.symbol / 2, marginTop: -LAUNCH.symbol / 2"],
    [launch, 'testID="launch-overlay"'],
    [tokens, BRAND.bgLight],
    [tokens, BRAND.bgDark],
  ];
  const missing = need.filter(([src, s]) => !src.includes(s)).map(([, s]) => s);
  if (missing.length) throw new Error(`Statik açılış görünümü uygulamanın marka/açılış değerleriyle uyuşmuyor: ${missing.join(' | ')}`);
}

function list(dir, re) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)) : [];
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
function one(items, what) {
  if (items.length !== 1) throw new Error(`Ön yükleme: ${what} için 1 dosya beklendi, ${items.length} bulundu`);
  return items[0];
}

/** dist içindeki açılış dosyalarının adresleri (bulunamazsa veya belirsizse hata). */
export function startupAssets(outDir) {
  const js = path.join(outDir, '_expo/static/js/web');
  const url = (abs) => '/' + path.relative(outDir, abs).replace(/\\/g, '/');
  const all = walk(outDir);
  const layouts = list(js, /^_layout-[0-9a-f]+\.js$/).map((n) => `/_expo/static/js/web/${n}`);
  if (!layouts.length) throw new Error('Ön yükleme: _layout parçası bulunamadı');
  const worker = one(list(js, /^worker-[0-9a-f]+\.js$/), 'SQLite worker');
  const wasmMatch = /["'](\/assets\/[^"']+\.wasm)["']/.exec(fs.readFileSync(path.join(js, worker), 'utf8'));
  if (!wasmMatch || !fs.existsSync(path.join(outDir, decodeURIComponent(wasmMatch[1])))) throw new Error('Ön yükleme: worker wasm adresi dist içinde yok');
  const inter = all.filter((p) => /[/\\]Inter_\d+\w+\.[0-9a-f]+\.ttf$/.test(p)).map(url);
  if (inter.length !== 4) throw new Error(`Ön yükleme: 4 Inter yazı tipi beklendi, ${inter.length} bulundu`);
  const feather = url(one(all.filter((p) => /[/\\]Feather\.[0-9a-f]+\.ttf$/.test(p)), 'Feather ikon fontu'));
  // Ana sayfa (src/app/(tabs)/index.tsx) rota parçası: içeriğindeki ekran metninden tanınır
  const home = one(
    list(js, /^index-[0-9a-f]+\.js$/).filter((n) => fs.readFileSync(path.join(js, n), 'utf8').includes('Bekleyen tahsilat')),
    'ana sayfa rotası',
  );
  const kitchen = url(one(all.filter((p) => /[/\\]kitchen\.[0-9a-f]+\.jpg$/.test(p)), 'örnek mutfak fotoğrafı'));
  return { layouts, fonts: [...inter, feather], worker: `/_expo/static/js/web/${worker}`, wasm: wasmMatch[1], home: `/_expo/static/js/web/${home}`, kitchen };
}

/**
 * index.html'e eklenecek parçalar. seedKey: örnek veri işareti (src/demo/config.ts DEMO_KEYS.seed).
 */
export function buildStartupHtml(outDir, root, { seedKey }) {
  assertBrandInSync(root);
  const a = startupAssets(outDir);
  const head = [
    ...a.layouts.map((h) => `<link rel="preload" href="${h}" as="script" />`),
    `<style id="kd-splash-style">#kd-splash{position:fixed;inset:0;z-index:2147483647;background:${BRAND.bgLight};pointer-events:none}#kd-splash svg{position:absolute;left:50%;top:50%;margin:-${SYMBOL_SIZE / 2}px 0 0 -${SYMBOL_SIZE / 2}px}#kd-splash .kd-d{display:none}@media (prefers-color-scheme:dark){#kd-splash{background:${BRAND.bgDark}}#kd-splash .kd-l{display:none}#kd-splash .kd-d{display:block}}</style>`,
    `<script id="kd-preload">${inlinePreload({ urls: [...a.fonts, a.worker, a.wasm, a.home], kitchen: a.kitchen, seedKey })}</script>`,
  ];
  const body =
    `<div id="kd-splash" aria-hidden="true"><span class="kd-l">${SYMBOL_SVG(BRAND.emerald, BRAND.mint)}</span><span class="kd-d">${SYMBOL_SVG(BRAND.onDark, BRAND.mint)}</span></div>` +
    `<script id="kd-splash-script">${INLINE_SPLASH_REMOVAL}</script>`;
  return { head, body, assets: a };
}
