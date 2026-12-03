// The other implementations the property suites cross-check, each loaded if present (read-only imports, nothing is written):
// Apostille's gateway canonicaliser (the reference the clerk and the program must match byte for byte), the clerk's template and case
// code, the clerk's templates and vectors, the program's vectors. A missing target is a note in the result, never a silent pass.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FUZZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = path.resolve(FUZZ, '..');
export const APOSTILLE = process.env.FOF_APOSTILLE_DIR || path.resolve(REPO, '../apostille');
const imp = async p => { try { return fs.existsSync(p) ? await import(pathToFileURL(p).href) : null; } catch (e) { return { __error: String(e.message || e).slice(0, 200) }; } };
const json = p => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);

export async function loadTargets() {
  const T = { notes: [] };
  const canon = await imp(path.join(APOSTILLE, 'gateway/src/canon.mjs'));
  const gjson = await imp(path.join(APOSTILLE, 'gateway/src/json.mjs'));
  if (canon && !canon.__error && gjson && !gjson.__error) T.gateway = { ...canon, ...gjson }; else T.notes.push('gateway canonicaliser not loaded');
  const ct = await imp(path.join(REPO, 'clerk/lib/template.mjs'));
  const cc = await imp(path.join(REPO, 'clerk/lib/case.mjs'));
  if (ct && !ct.__error && cc && !cc.__error) T.clerk = { template: ct, case: cc }; else T.notes.push('clerk lib not loaded' + (ct?.__error ? ': ' + ct.__error : '') + (cc?.__error ? ': ' + cc.__error : ''));
  const specs = json(path.join(REPO, 'templates/specs.json'));
  const tv = json(path.join(REPO, 'templates/vectors.json'));
  if (specs && tv) {
    T.templates = { specs, vectors: tv, files: Object.fromEntries(specs.map(s => [s.id, json(path.join(REPO, 'templates', s.id + '.json'))]).filter(([, f]) => f)) };
  } else T.notes.push('clerk templates not present');
  const pb = await imp(path.join(REPO, 'program/lib/bytes.mjs'));
  if (pb && !pb.__error) T.programBytes = { ...pb, checkRecord: rec => { try { pb.encodeRecord({ question: Buffer.from(rec.question).toString('utf8'), options: rec.options.map(l => Buffer.from(l).toString('utf8')), record: Buffer.from(rec.record ?? '').toString('utf8') }); return null; } catch (e) { return { error: e.message }; } } };
  else T.notes.push('program/lib/bytes.mjs not loaded');
  const pv = json(path.join(REPO, 'program/test/vectors.json'));
  if (pv) T.programVectors = pv; else T.notes.push('program/test/vectors.json not present yet');
  return T;
}
