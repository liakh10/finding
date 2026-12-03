#!/usr/bin/env node
// npm pack / publish: copy what the clerk needs from the repo into the package (templates and the two IDLs), so `npx @finding/clerk`
// runs without the repository. The copies (clerk/templates, clerk/vendor) are not committed; lib/ looks there after the repo paths.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const clerk = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), repo = path.resolve(clerk, '..');
fs.mkdirSync(path.join(clerk, 'templates'), { recursive: true });
fs.mkdirSync(path.join(clerk, 'vendor'), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, 'templates')).filter(x => x.endsWith('.json') && x !== 'specs.json')) fs.copyFileSync(path.join(repo, 'templates', f), path.join(clerk, 'templates', f));
fs.copyFileSync(path.join(repo, 'program/idl/finding.json'), path.join(clerk, 'vendor/finding.json'));
fs.copyFileSync(path.join(repo, 'vendor/apostille/apostille.json'), path.join(clerk, 'vendor/apostille.json'));
console.log('prepack: templates and IDLs copied into the package');
