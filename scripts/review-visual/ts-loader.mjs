// Üretim alan katmanını (src/domain, saf TypeScript) Node'da doğrudan yüklemek için: uzantısız göreli importları
// .ts dosyasına çözer; tip ayıklamayı Node 22.18+/24 yerleşik olarak yapar. Ayrı kopya veya derleme çıktısı yok.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.[cm]?[jt]s$/.test(spec) && ctx.parentURL?.endsWith('.ts')) {
      const url = new URL(spec + '.ts', ctx.parentURL);
      if (fs.existsSync(fileURLToPath(url))) return next(url.href, ctx);
    }
    return next(spec, ctx);
  },
});
