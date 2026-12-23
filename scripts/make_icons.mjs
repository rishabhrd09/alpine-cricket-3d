#!/usr/bin/env node
// Rasterises public/icon.svg into every icon the desktop bundles and the web page need, and packs the ICO and ICNS
// containers by hand. Run it after editing the SVG and commit what it writes:
//
//   node scripts/make_icons.mjs
//
// Chromium draws the pictures because the SVG switches to a bolder seam below 72 px with a media query, and a browser is
// the one rasteriser certain to honour that. Playwright is not a dependency of the game: a local or a global copy will do
// (`npm install --no-save playwright && npx playwright install chromium`).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'public');
const desktop = join(root, 'src-tauri', 'icons');

function loadPlaywright() {
  const near = createRequire(import.meta.url);
  try { return near('playwright'); } catch { /* not installed beside the game: try the global folder */ }
  const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
  return near(join(globalRoot, 'playwright'));
}

const svg = readFileSync(join(web, 'icon.svg'), 'utf8');
const dataUrl = (text) => `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`;
const tile = dataUrl(svg);
// Home-screen icons are masked by the system, so that one is drawn to the corners.
const square = dataUrl(svg.replace(' clip-path="url(#tile)"', ''));

const browser = await loadPlaywright().chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

/** Draws `src` in a transparent size x size picture, at `scale` of its width, and returns the PNG and its RGBA pixels. */
async function draw(size, { src = tile, scale = 1, shadow = false } = {}) {
  const w = size * scale, at = (size - w) / 2;
  const drop = shadow ? `filter:drop-shadow(0 ${size * 0.0117}px ${size * 0.0137}px rgba(0,0,0,.42));` : '';
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}img{position:absolute;left:${at}px;top:${at}px;width:${w}px;height:${w}px;${drop}}</style><img src="${src}">`);
  await page.evaluate(() => document.images[0].decode());
  const png = await page.screenshot({ omitBackground: true, type: 'png' });
  const rgba = Buffer.from(await page.evaluate(async (b64) => {
    const bits = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob(), { premultiplyAlpha: 'none' });
    const ctx = new OffscreenCanvas(bits.width, bits.height).getContext('2d');
    ctx.drawImage(bits, 0, 0);
    let s = '';
    for (const v of ctx.getImageData(0, 0, bits.width, bits.height).data) s += String.fromCharCode(v);
    return btoa(s);
  }, png.toString('base64')), 'base64');
  return { size, png, rgba };
}

/** One ICO layer: PNG at 256 px, an uncompressed bitmap below, which every resource compiler and shell accepts. */
function icoLayer({ size, png, rgba }) {
  if (size >= 256) return png;
  const maskRow = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);          // colour rows plus mask rows
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  out.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4, to = 40 + ((size - 1 - y) * size + x) * 4;
      out[to] = rgba[from + 2]; out[to + 1] = rgba[from + 1]; out[to + 2] = rgba[from]; out[to + 3] = rgba[from + 3];
      if (rgba[from + 3] < 128) out[40 + size * size * 4 + (size - 1 - y) * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

function ico(images) {
  const layers = images.map(icoLayer);
  const head = Buffer.alloc(6 + 16 * layers.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(layers.length, 4);
  let at = head.length;
  layers.forEach((layer, i) => {
    const o = 6 + 16 * i, s = images[i].size;
    head[o] = head[o + 1] = s >= 256 ? 0 : s;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(layer.length, o + 8);
    head.writeUInt32LE(at, o + 12);
    at += layer.length;
  });
  return Buffer.concat([head, ...layers]);
}

/** The 16 and 32 px icons of an ICNS predate PNG in that format: run-length coded colour planes and a separate mask. */
function icnsPlanes({ rgba }) {
  const planes = [];
  for (let c = 0; c < 3; c++) {
    const plane = Buffer.from(rgba.filter((_, i) => i % 4 === c));
    // literal runs only: a valid encoding, and a few hundred bytes are not worth a packer
    for (let i = 0; i < plane.length; i += 128) {
      const run = plane.subarray(i, i + 128);
      planes.push(Buffer.from([run.length - 1]), run);
    }
  }
  return { colour: Buffer.concat(planes), mask: Buffer.from(rgba.filter((_, i) => i % 4 === 3)) };
}

function icns(bySize) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  };
  const small = icnsPlanes(bySize.get(16)), medium = icnsPlanes(bySize.get(32));
  const body = Buffer.concat([
    chunk('is32', small.colour), chunk('s8mk', small.mask), chunk('il32', medium.colour), chunk('l8mk', medium.mask),
    ...[['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]
      .map(([type, size]) => chunk(type, bySize.get(size).png)),
  ]);
  return chunk('icns', body);
}

const save = (path, data) => {
  writeFileSync(path, data);
  console.log(`${path.slice(root.length + 1).padEnd(36)} ${(data.length / 1024).toFixed(1).padStart(7)} KB`);
};

mkdirSync(desktop, { recursive: true });
const full = new Map();
for (const s of [16, 20, 24, 32, 40, 48, 64, 128, 192, 256, 512]) full.set(s, await draw(s));
// Icons on macOS sit on Apple's grid: an 824 px tile in a 1024 px canvas with a soft shadow. Full bleed would look
// a size too large in the Dock.
const mac = new Map();
for (const s of [16, 32, 64, 128, 256, 512, 1024]) mac.set(s, await draw(s, { scale: 824 / 1024, shadow: true }));

save(join(desktop, '32x32.png'), full.get(32).png);
save(join(desktop, '128x128.png'), full.get(128).png);
save(join(desktop, '128x128@2x.png'), full.get(256).png);
save(join(desktop, 'icon.png'), full.get(512).png);
// the first layer becomes the window's own icon, hence 32 px ahead of the rest
save(join(desktop, 'icon.ico'), ico([32, 16, 20, 24, 40, 48, 64, 256].map((s) => full.get(s))));
save(join(desktop, 'icon.icns'), icns(mac));
save(join(web, 'favicon.ico'), ico([32, 16, 48].map((s) => full.get(s))));
save(join(web, 'icon-192.png'), full.get(192).png);
save(join(web, 'icon-512.png'), full.get(512).png);
save(join(web, 'apple-touch-icon.png'), (await draw(180, { src: square })).png);

await browser.close();
