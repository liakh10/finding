#!/usr/bin/env node
// The last step of the Vercel build (vercel.json buildCommand, outputDirectory "public"): copies what the site serves into
// public/ by an allow list, so nothing else in the repository is ever a public file. The functions under api/ are built from
// the repository root as before and load their own files (sdk/dist, mcp/, indexer/lib, templates/, deploy/empty-state.json)
// through vercel.json includeFiles; none of those is copied here. What never has to reach Vercel at all is in .vercelignore.
//   node deploy/publish.mjs            write public/ (the Vercel build)
//   node deploy/publish.mjs --dry      print the list and write nothing
// Served: the built pages (root *.html, docs/, reports/), ui/, config.js, favicon.svg, llms.txt, skill/finding.zip.
// Not served: /lab (the local harness drives a local validator through site/serve.mjs and has nothing to talk to here).
// House rule (owner): nothing about closing the project on a public surface. site/build.mjs checks the pages; this step checks
// every text file it publishes and fails the deploy when one mentions it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public');
const DRY = process.argv.includes('--dry');

const ROOT_FILE = /\.(html|txt|svg|png|jpg|jpeg|webp|avif|gif|ico|xml|webmanifest|mp4|webm|mp3)$/;
const SKIP = new Set(['lab.html', 'ui/lab.js', 'ui/package.json']);
/** directory → the files in it that are public */
const DIRS = [['docs', /\.html$/], ['reports', /\.html$/], ['ui', /./], ['assets', /./], ['skill', /\.zip$/]];

const files = [];
for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (e.isFile() && (ROOT_FILE.test(e.name) || e.name === 'config.js') && !SKIP.has(e.name)) files.push(e.name);
}
const walk = (dir, re) => {
  const d = path.join(ROOT, dir);
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.name.startsWith('.') || SKIP.has(rel)) continue;
    if (e.isDirectory()) walk(rel, re);
    else if (e.isFile() && re.test(e.name)) files.push(rel);
  }
};
for (const [dir, re] of DIRS) walk(dir, re);
files.sort();

const { CLOSING } = await import('../site/closing.mjs');
const problems = [];
for (const f of files) {
  if (!/\.(html|js|mjs|css|txt|svg|xml|json|webmanifest)$/.test(f)) continue;
  const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (CLOSING.test(text) || /close_config/i.test(text)) problems.push(`${f}: closing on a public surface`);
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

if (!DRY) {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const f of files) {
    const to = path.join(OUT, f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), to);
  }
}
console.log(`${DRY ? 'would publish' : 'published to public/'}: ${files.length} files\n${files.join('\n')}`);
