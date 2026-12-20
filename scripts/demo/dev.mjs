#!/usr/bin/env node
// Web demo geliştirme sunucusu:  npm run demo:web   (port 8085; doluysa sonraki boş port — 8081–8084 ve 8090 kullanılmaz)
// EXPO_PUBLIC_DEMO_MODE=true pakete gömüldüğü için Metro önbelleği temizlenerek başlatılır.
// Not: geliştirme sunucusu COOP/COEP başlıklarını metro.config.js'den ekler; üretim çıktısı için npm run demo:export.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RESERVED = new Set([8081, 8082, 8083, 8084, 8090]);
const free = (port) =>
  new Promise((r) => {
    const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true)));
    s.listen(port, '0.0.0.0');
  });
let port = 8085;
while (RESERVED.has(port) || !(await free(port))) port++;
console.log(`[demo:web] http://localhost:${port}`);
// port bu betikte üretilen bir sayıdır (kullanıcı girdisi kabuğa geçmez); Windows'ta npx.cmd için kabuk gerekir
const child = spawn(`npx expo start --web --port ${Number(port)} --clear`, {
  cwd: ROOT,
  shell: true,
  stdio: 'inherit',
  env: { ...process.env, EXPO_PUBLIC_DEMO_MODE: 'true', EXPO_NO_TELEMETRY: '1' },
});
child.on('exit', (code) => process.exit(code ?? 0));
