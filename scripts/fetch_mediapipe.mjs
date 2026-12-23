#!/usr/bin/env node
// Downloads the body-tracking files for webcam batting into public/vendor/mediapipe/, so that the browser build and the
// desktop app can track the player with no network at all. The folder is git-ignored: run this once per checkout, and in
// CI before `vite build`, because the build copies public/ into the bundle.
//
//   node scripts/fetch_mediapipe.mjs            the runtime and the Lite pose model (the default in the game)
//   node scripts/fetch_mediapipe.mjs --full     the runtime and the Full pose model
//   node scripts/fetch_mediapipe.mjs --all      the runtime and both models
//   node scripts/fetch_mediapipe.mjs --check    only verify what is already there (no network)
//   node scripts/fetch_mediapipe.mjs --force    download again even if the files are intact
//
// The runtime comes from the npm registry tarball and the models from Google's public model bucket. Every file is
// pinned by size and SHA-256: this code runs next to a live camera feed, so it must be exactly the code we chose.
// Node built-ins only, so it works before `npm install`.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

const PACKAGE = '@mediapipe/tasks-vision';
const VERSION = '0.10.35';
const TARBALL = {
  url: `https://registry.npmjs.org/${PACKAGE}/-/tasks-vision-${VERSION}.tgz`,
  bytes: 10231005,
  sha512: 'HOvadwVRE6JC+45nyYhmnywnr5h/J8KZvOeUNVOG9q/0875pZgItznFB9bRTvLc264YSJqiZ1NsIpCStJw/egg==',
};
// Only the ES-module SIMD build is kept. The pose worker is a module worker, which cannot run the classic script build,
// and every engine with module workers also has WebAssembly SIMD, so the other two builds would be 22 MB of dead weight
// in the installer.
const RUNTIME = {
  'vision_bundle.mjs': { bytes: 136993, sha256: '55d7ab624fbb70dcc5adc4ae6d7ea9cfcb569139d3dbfbf2b1deafcb966bc0fe' },
  'wasm/vision_wasm_module_internal.js': { bytes: 322082, sha256: '1f1d6215324a1fe62f6742d49a3db911170987ca18ad8c1b75f1a1c82acf2b44' },
  'wasm/vision_wasm_module_internal.wasm': { bytes: 11153641, sha256: '617b8e0248dbd27e9d7ece4218004eae4cefb499196d1bb4fa0e3fef21708756' },
};
const MODEL_BUCKET = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker';
const MODELS = {
  lite: {
    name: 'pose_landmarker_lite.task', url: `${MODEL_BUCKET}/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
    bytes: 5777746, sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  },
  full: {
    name: 'pose_landmarker_full.task', url: `${MODEL_BUCKET}/pose_landmarker_full/float16/1/pose_landmarker_full.task`,
    bytes: 9398198, sha256: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
  },
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'vendor', 'mediapipe');
const STALL_MS = 30000;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const mb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`);
const reason = (e) => [e?.message, e?.cause?.code || e?.cause?.message].filter(Boolean).join(': ') || String(e);

/** Node's own fetch. It ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY is set, hence the curl route below. */
async function viaFetch(url) {
  const abort = new AbortController();
  let timer = setTimeout(() => abort.abort(new Error('no data for 30 s')), STALL_MS);
  try {
    const res = await fetch(url, { signal: abort.signal, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const chunks = [];
    for await (const chunk of res.body) {
      chunks.push(chunk);
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(new Error('no data for 30 s')), STALL_MS);
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
  }
}

/** curl, which honours HTTPS_PROXY and the system certificate store and is part of macOS, Windows 10+ and most Linuxes. */
async function viaCurl(url) {
  const tmp = join(OUT, `.download-${randomBytes(6).toString('hex')}`);
  const args = ['--fail', '--location', '--silent', '--show-error', '--retry', '3', '--connect-timeout', '20',
    '--speed-limit', '1024', '--speed-time', '30', '--output', tmp, url];
  try {
    await new Promise((done, fail) => {
      const child = spawn('curl', args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', (e) => fail(new Error(e.code === 'ENOENT' ? 'curl is not installed' : e.message)));
      child.on('close', (code) => (code === 0 ? done() : fail(new Error(err.trim().split('\n').pop() || `exit code ${code}`))));
    });
    return readFileSync(tmp);
  } finally {
    rmSync(tmp, { force: true });
  }
}

async function download(url) {
  const behindProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy);
  const fetchUsesProxy = process.env.NODE_USE_ENV_PROXY === '1';
  // with a proxy configured, a direct connection would hang or go round it, so curl goes first
  const routes = behindProxy && !fetchUsesProxy ? [['curl', viaCurl], ['fetch', viaFetch]] : [['fetch', viaFetch], ['curl', viaCurl]];
  const failures = [];
  for (const [name, route] of routes) {
    try {
      return { data: await route(url), route: name };
    } catch (e) {
      failures.push(`${name}: ${reason(e)}`);
    }
  }
  throw new Error(`could not download ${url}\n    ${failures.join('\n    ')}`);
}

/** Regular files of a ustar archive, as npm packs them. */
function* untar(buf) {
  const text = (at, len) => { const s = buf.toString('utf8', at, at + len), end = s.indexOf('\0'); return end < 0 ? s : s.slice(0, end); };
  for (let at = 0; at + 512 <= buf.length;) {
    if (buf[at] === 0) return;
    const prefix = text(at + 345, 155), name = text(at, 100), type = buf[at + 156];
    const size = Number.parseInt(text(at + 124, 12).trim() || '0', 8);
    at += 512;
    if (type === 0x30 || type === 0) yield { name: prefix ? `${prefix}/${name}` : name, data: buf.subarray(at, at + size) };
    at += Math.ceil(size / 512) * 512;
  }
}

function assertPinned(name, data, want) {
  if (data.length !== want.bytes) throw new Error(`${name}: expected ${want.bytes} bytes, got ${data.length}`);
  const got = sha256(data);
  if (got !== want.sha256) throw new Error(`${name}: SHA-256 mismatch\n    expected ${want.sha256}\n    got      ${got}`);
}

/** Written beside its destination and renamed, so an interrupted run never leaves a half file that looks finished. */
function save(name, data) {
  const file = join(OUT, name), part = `${file}.part`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(part, data);
  renameSync(part, file);
}

function intact(name, want) {
  const file = join(OUT, name);
  return existsSync(file) && statSync(file).size === want.bytes && sha256(readFileSync(file)) === want.sha256;
}

const line = (name, want, note) => console.log(`  ${name.padEnd(40)} ${mb(want.bytes).padStart(8)}  sha256 ${want.sha256}  ${note}`);

/** What the game reads to learn which files are here. Only files that verified are listed. */
function writeManifest() {
  const files = {};
  for (const [name, want] of [...Object.entries(RUNTIME), ...Object.values(MODELS).map((m) => [m.name, m])]) {
    if (intact(name, want)) files[name] = { bytes: want.bytes, sha256: want.sha256 };
  }
  const manifest = {
    package: PACKAGE, version: VERSION, license: 'Apache-2.0 (https://www.apache.org/licenses/LICENSE-2.0)',
    sources: [TARBALL.url, ...Object.values(MODELS).filter((m) => files[m.name]).map((m) => m.url)], files,
  };
  save('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
}

const HELP = `Fetch the MediaPipe pose tracking files into public/vendor/mediapipe/

  --lite    runtime + Lite model, 17 MB (default)
  --full    runtime + Full model, 21 MB (more accurate, needs a faster computer)
  --all     runtime + both models, 27 MB
  --check   verify the files on disk, download nothing
  --force   download again even if the files are intact`;

async function main() {
  const { values: opt } = parseArgs({
    options: {
      lite: { type: 'boolean' }, full: { type: 'boolean' }, all: { type: 'boolean' },
      check: { type: 'boolean' }, force: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (opt.help) { console.log(HELP); return; }
  const picked = Object.keys(MODELS).filter((k) => opt.all || opt[k] || (k === 'lite' && !opt.full));
  console.log(`${PACKAGE}@${VERSION} + pose model: ${picked.join(', ')} -> ${relative(process.cwd(), OUT) || OUT}`);
  mkdirSync(OUT, { recursive: true });

  if (opt.check) {
    const wanted = [...Object.entries(RUNTIME), ...picked.map((k) => [MODELS[k].name, MODELS[k]])];
    const bad = wanted.filter(([name, want]) => { const ok = intact(name, want); line(name, want, ok ? 'ok' : 'MISSING OR CHANGED'); return !ok; });
    if (bad.length) throw new Error(`${bad.length} file(s) missing or changed: run npm run fetch:mediapipe`);
    console.log('all files present and intact');
    return;
  }

  let fetched = 0;
  if (opt.force || Object.entries(RUNTIME).some(([name, want]) => !intact(name, want))) {
    const { data, route } = await download(TARBALL.url);
    if (data.length !== TARBALL.bytes) throw new Error(`npm tarball: expected ${TARBALL.bytes} bytes, got ${data.length}`);
    if (createHash('sha512').update(data).digest('base64') !== TARBALL.sha512) throw new Error('npm tarball: SHA-512 does not match the registry');
    console.log(`  npm tarball ${mb(data.length)} via ${route}, SHA-512 verified`);
    const missing = new Set(Object.keys(RUNTIME));
    for (const entry of untar(gunzipSync(data))) {
      const name = entry.name.replace(/^package\//, '');
      if (!missing.delete(name)) continue;
      assertPinned(name, entry.data, RUNTIME[name]);
      save(name, entry.data);
      line(name, RUNTIME[name], 'downloaded');
      fetched++;
    }
    if (missing.size) throw new Error(`not in the npm tarball: ${[...missing].join(', ')}`);
  } else {
    for (const [name, want] of Object.entries(RUNTIME)) line(name, want, 'up to date');
  }

  for (const key of picked) {
    const model = MODELS[key];
    if (!opt.force && intact(model.name, model)) { line(model.name, model, 'up to date'); continue; }
    const { data, route } = await download(model.url);
    assertPinned(model.name, data, model);
    save(model.name, data);
    line(model.name, model, `downloaded via ${route}`);
    fetched++;
  }

  writeManifest();
  console.log(fetched ? `done: ${fetched} file(s) downloaded and verified` : 'done: everything was already in place');
}

main().catch((e) => {
  console.error(`fetch_mediapipe failed: ${e?.message || e}`);
  console.error('Webcam batting still works without these files, with the simpler built-in motion tracker.');
  process.exitCode = 1;
});
