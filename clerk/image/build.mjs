#!/usr/bin/env node
// Reproducible clerk image without Docker (technique of apostille/enclave/build.mjs): the pinned base (node 20.20.2 bookworm-slim,
// linux/amd64, by digest; its manifest and config committed in image/base/ and checked against their digests) + one uncompressed POSIX
// tar app layer: clerk/{package.json, package-lock.json, bin, lib}, templates/*.json, the finding and Apostille IDLs (vendor/), and
// node_modules from `npm ci --omit=dev --omit=peer
// --ignore-scripts` of the committed lockfile (sorted entries, uid/gid 0, fixed modes, mtime = SOURCE_DATE_EPOCH).
//   node image/build.mjs [--out dir]     write an OCI layout + build.json
//   zsh image/build.sh                   build twice in two empty dirs (two separate npm installs) and require the same digests
//   node image/build.mjs --check         rebuild and compare with image/build.lock.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLERK = path.resolve(here, '..');
const REPO = path.resolve(CLERK, '..');
export const IMAGE_REPO = process.env.FOF_IMAGE_REPO || 'ghcr.io/liakh10/finding-clerk';
export const SOURCE_DATE_EPOCH = Number(process.env.SOURCE_DATE_EPOCH || 1764633600);
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);
const canonical = v => JSON.stringify(sortKeys(v));

function tarHeader(name, { size = 0, mode, type }) {
  const h = Buffer.alloc(512);
  let prefix = '', nm = name;
  if (Buffer.byteLength(nm) > 100) { // ustar prefix split at a slash
    const cut = nm.lastIndexOf('/', nm.length - 2 > 155 ? 155 : nm.length - 2);
    prefix = nm.slice(0, cut); nm = nm.slice(cut + 1);
    if (Buffer.byteLength(nm) > 100 || Buffer.byteLength(prefix) > 155) throw Error('tar: name too long ' + name);
  }
  h.write(nm, 0, 100, 'utf8');
  const oct = (v, len) => v.toString(8).padStart(len - 1, '0') + '\0';
  h.write(oct(mode, 8), 100); h.write(oct(0, 8), 108); h.write(oct(0, 8), 116);
  h.write(oct(size, 12), 124); h.write(oct(SOURCE_DATE_EPOCH, 12), 136);
  h.write('        ', 148); h.write(type, 156);
  h.write('ustar\0', 257); h.write('00', 263);
  if (prefix) h.write(prefix, 345, 155, 'utf8');
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
function buildTar(files) {
  const dirs = new Set();
  for (const f of files) { const parts = f.name.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/') + '/'); }
  const entries = [...[...dirs].map(d => ({ name: d, dir: true })), ...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const out = [];
  for (const e of entries) {
    if (e.dir) { out.push(tarHeader(e.name, { mode: 0o755, type: '5' })); continue; }
    out.push(tarHeader(e.name, { size: e.data.length, mode: e.mode, type: '0' }), e.data);
    const pad = (512 - (e.data.length % 512)) % 512; if (pad) out.push(Buffer.alloc(pad));
  }
  out.push(Buffer.alloc(1024));
  return Buffer.concat(out);
}
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []));

/** the production node_modules from the committed lockfile, installed in a fresh staging dir */
function stageModules(stage) {
  fs.mkdirSync(stage, { recursive: true });
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(CLERK, f), path.join(stage, f));
  execFileSync('npm', ['ci', '--omit=dev', '--omit=peer', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: stage, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, npm_config_cache: path.join(stage, '.npm-cache') } });
  return path.join(stage, 'node_modules');
}
export function appFiles(stage) {
  const files = [];
  const add = (abs, name, mode = 0o644) => files.push({ name: 'app/clerk/' + name, data: fs.readFileSync(abs), mode });
  for (const f of ['package.json', 'package-lock.json']) add(path.join(CLERK, f), f);
  for (const d of ['bin', 'lib']) for (const f of fs.readdirSync(path.join(CLERK, d)).filter(x => x.endsWith('.mjs')).sort()) add(path.join(CLERK, d, f), `${d}/${f}`, d === 'bin' ? 0o755 : 0o644);
  for (const f of fs.readdirSync(path.join(REPO, 'templates')).filter(x => x.endsWith('.json') && x !== 'specs.json').sort()) add(path.join(REPO, 'templates', f), `templates/${f}`);
  // the two IDLs the clerk encodes against: the finding program's (committed) and the pinned Apostille one
  add(path.join(REPO, 'program/idl/finding.json'), 'vendor/finding.json');
  add(path.join(REPO, 'vendor/apostille/apostille.json'), 'vendor/apostille.json');
  const nm = stageModules(stage);
  for (const abs of walk(nm).sort()) {
    const rel = path.relative(nm, abs).split(path.sep).join('/');
    if (rel.startsWith('.') || /\/prebuilds\/(?!linux-x64)/.test(rel)) continue; // ws natives: only the image's platform
    add(abs, 'node_modules/' + rel, (fs.statSync(abs).mode & 0o111) ? 0o755 : 0o644);
  }
  return files.sort((a, b) => (a.name < b.name ? -1 : 1));
}
function loadBase() {
  const man = fs.readFileSync(path.join(here, 'base/manifest.amd64.json')), cfg = fs.readFileSync(path.join(here, 'base/config.amd64.json'));
  const lock = JSON.parse(fs.readFileSync(path.join(here, 'base/base.lock.json'), 'utf8'));
  if ('sha256:' + sha256(man) !== lock.manifest_digest || 'sha256:' + sha256(cfg) !== lock.config_digest) throw Error('base manifest/config do not match their pinned digests');
  return { lock, manifest: JSON.parse(man), config: JSON.parse(cfg) };
}
export function build(stage) {
  const base = loadBase();
  const files = appFiles(stage);
  const layer = buildTar(files);
  const layerDigest = 'sha256:' + sha256(layer);
  const created = new Date(SOURCE_DATE_EPOCH * 1000).toISOString();
  const bc = base.config;
  const config = {
    architecture: 'amd64', os: 'linux', created,
    config: {
      Env: [...bc.config.Env, 'NODE_ENV=production', 'FOF_DATA=/data', 'FOF_HEALTH_PORT=5952', 'FOF_HEALTH_HOST=0.0.0.0', 'FOF_KEYPAIR=/keys/clerk.json'],
      Entrypoint: ['node', '--disallow-code-generation-from-strings', '/app/clerk/bin/clerk.mjs'], Cmd: ['run'],
      WorkingDir: '/app/clerk', User: 'node', ExposedPorts: { '5952/tcp': {} }, Volumes: { '/data': {} },
      Labels: { 'org.opencontainers.image.title': 'finding-clerk', 'org.opencontainers.image.source': 'https://github.com/liakh10/finding' },
    },
    rootfs: { type: 'layers', diff_ids: [...bc.rootfs.diff_ids, layerDigest] },
    history: [...(bc.history || []), { created, created_by: 'finding clerk/image/build.mjs: app layer clerk + templates + production node_modules', comment: 'reproducible' }],
  };
  const configBytes = Buffer.from(canonical(config));
  const configDigest = 'sha256:' + sha256(configBytes);
  const manifest = {
    schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json',
    config: { mediaType: 'application/vnd.oci.image.config.v1+json', digest: configDigest, size: configBytes.length },
    layers: [...base.manifest.layers.map(l => ({ mediaType: l.mediaType, digest: l.digest, size: l.size })), { mediaType: 'application/vnd.oci.image.layer.v1.tar', digest: layerDigest, size: layer.length }],
  };
  const manifestBytes = Buffer.from(canonical(manifest));
  const imageDigest = 'sha256:' + sha256(manifestBytes);
  return { files, layer, layerDigest, configBytes, configDigest, manifestBytes, imageDigest, imageRef: `${IMAGE_REPO}@${imageDigest}`, base: base.lock };
}
export function write(b, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  const blobs = path.join(outDir, 'oci/blobs/sha256'); fs.mkdirSync(blobs, { recursive: true });
  for (const [d, bytes] of [[b.layerDigest, b.layer], [b.configDigest, b.configBytes], [b.imageDigest, b.manifestBytes]]) fs.writeFileSync(path.join(blobs, d.slice(7)), bytes);
  fs.writeFileSync(path.join(outDir, 'oci/oci-layout'), canonical({ imageLayoutVersion: '1.0.0' }));
  fs.writeFileSync(path.join(outDir, 'oci/index.json'), canonical({ schemaVersion: 2, manifests: [{ mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: b.imageDigest, size: b.manifestBytes.length, annotations: { 'org.opencontainers.image.ref.name': 'finding-clerk' } }] }));
  const s = { image: b.imageRef, image_digest: b.imageDigest, config_digest: b.configDigest, app_layer_digest: b.layerDigest, app_layer_bytes: b.layer.length, files: b.files.length, base: b.base.ref, base_manifest: b.base.manifest_digest, source_date_epoch: SOURCE_DATE_EPOCH };
  fs.writeFileSync(path.join(outDir, 'build.json'), JSON.stringify(s, null, 1) + '\n');
  return s;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const outDir = process.argv.includes('--out') ? path.resolve(process.argv[process.argv.indexOf('--out') + 1]) : check ? fs.mkdtempSync(path.join(os.tmpdir(), 'fof-clerk-image-')) : path.join(here, 'out');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'fof-clerk-stage-'));
  try {
    const s = write(build(stage), outDir);
    const keys = ['image_digest', 'config_digest', 'app_layer_digest'];
    const lockFile = path.join(here, 'build.lock.json');
    if (check) {
      const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      const bad = keys.filter(k => lock[k] !== s[k]);
      fs.rmSync(outDir, { recursive: true, force: true });
      if (bad.length) { console.error('clerk image: rebuild differs from build.lock.json in ' + bad.join(', ')); process.exit(1); }
      console.log('clerk image: rebuild matches build.lock.json: ' + s.image_digest);
    } else {
      if (process.argv.includes('--lock')) fs.writeFileSync(lockFile, JSON.stringify(Object.fromEntries([['image', s.image], ...keys.map(k => [k, s[k]])]), null, 1) + '\n');
      console.log(JSON.stringify(s, null, 1));
    }
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
