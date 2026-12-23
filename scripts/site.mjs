// What the scripts that look at the game share: a small web server for dist-web/, and a Chromium that draws without a graphics card.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.woff': 'font/woff' };

export function serve(site) {
  return new Promise((done) => {
    const server = createServer(async (q, r) => {
      const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^([/\\]|\.\.)+/, '');
      try { const file = join(site, path || 'index.html'), body = await readFile(file); r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }); r.end(body); }
      catch { r.writeHead(path === 'favicon.ico' ? 204 : 404); r.end(); }
    }).listen(0, '127.0.0.1', () => done(server));
  });
}

export async function browser() {
  const require = createRequire(import.meta.url), { chromium } = await import('playwright').catch(() => require('playwright'));
  return chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
}
