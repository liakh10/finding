// The provider key is never kept in clear: a child clerk process runs sealed seats with a recognisable key, then writes a V8 heap
// snapshot; the key (whole, head, tail) must be absent from the snapshot, the child's output and every file it wrote (journal). A
// control string the child holds must be found, so a zero means something. FOF_LEAK_LIVE=1 repeats it against the local gateway with
// the owner's real Anthropic key (two cheap Haiku calls under the gateway's budget guard).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
function spawnAsync(cmd, args, opts) {
  return new Promise(resolve => {
    const c = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    c.stdout.on('data', d => { stdout += d; }); c.stderr.on('data', d => { stderr += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), opts.timeout || 100_000);
    c.on('close', status => { clearTimeout(t); resolve({ status, stdout, stderr }); });
  });
}
import { fileURLToPath } from 'node:url';
import { loadTemplate } from '../lib/templates.mjs';
import { canonicalResponse, responseCommit } from '../lib/template.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

function check(dir, key, stdout) {
  const heap = fs.readFileSync(path.join(dir, 'clerk.heapsnapshot'));
  const needles = [key, key.slice(0, 16), key.slice(-16)].map(s => Buffer.from(s));
  const has = b => needles.some(n => b.includes(n));
  assert.ok(heap.includes(Buffer.from('anthropic')), 'control string found in the heap snapshot');
  assert.equal(has(heap), false, 'key in the heap snapshot');
  assert.equal(has(Buffer.from(stdout)), false, 'key in the output');
  for (const f of walk(dir)) if (!f.endsWith('.heapsnapshot')) assert.equal(has(fs.readFileSync(f)), false, `key in ${f}`);
  fs.rmSync(path.join(dir, 'clerk.heapsnapshot'));
}

test('mock notary: the key is absent from heap, output and journal after sealed seats', { timeout: 120_000 }, async () => {
  const KEY = 'sk-ant-api99-' + crypto.randomBytes(30).toString('base64url');
  const ROOT = crypto.randomBytes(32).toString('hex');
  let seen = 0;
  const srv = http.createServer(async (req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ status: 'closed', seq: '1', index: 0, receipt_hex: '01', head: { root: ROOT }, proof: { size: 1, path: [] }, receipt: { flags: 2 } })); }
    let b = ''; for await (const c of req) b += c;
    if (req.headers['x-api-key'] === KEY || req.headers.authorization === `Bearer ${KEY}`) seen++;
    const salt = Buffer.from(req.headers['apostille-salt'], 'hex');
    const chat = req.url.includes('chat');
    const body = Buffer.from(JSON.stringify(chat ? { id: 'c', object: 'chat.completion', model: 'claude-haiku-5-5', choices: [{ index: 0, message: { role: 'assistant', content: '{"finding":"A","reasons":"17 is prime."}' }, finish_reason: 'stop' }] } : { content: [{ type: 'text', text: '{"finding":"A","reasons":"17 is prime."}' }], id: 'msg_x', model: 'claude-haiku-5-5', role: 'assistant', stop_reason: 'end_turn', stop_sequence: null, type: 'message', usage: { input_tokens: 1, output_tokens: 1 } }));
    const t = loadTemplate(req.url.includes('chat') ? 'anthropic-chat-claude-haiku-5-5' : 'anthropic-messages-claude-haiku-5-5');
    const { requestCommit } = await import('../lib/template.mjs');
    const prompt = Buffer.from(JSON.parse(b).messages.find(m => m.role === 'user').content, 'utf8');
    res.writeHead(200, { 'apostille-id': crypto.randomBytes(8).toString('hex'), 'apostille-sealed': 'yes', 'apostille-notary': 'N', 'apostille-request-commit': requestCommit(t, salt, prompt).toString('hex'), 'apostille-response-commit': responseCommit(salt, canonicalResponse(200, body)).toString('hex') });
    res.end(body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fof-leak-'));
  const r = await spawnAsync(process.execPath, [path.join(here, 'keyleak-child.mjs')], { timeout: 100_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ANTHROPIC_API_KEY: KEY, FOF_LEAK_DIR: dir, FOF_NOTARY_URL: `http://127.0.0.1:${srv.address().port}`, FOF_LEAK_ROOT: ROOT, FOF_LEAK_TEMPLATES: 'anthropic-messages-claude-haiku-5-5,anthropic-chat-claude-haiku-5-5' } });
  srv.close();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(seen, 2, 'the key reached the notary (x-api-key and Bearer routes)');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'done.json'), 'utf8')).results, ['posted', 'posted']);
  check(dir, KEY, r.stdout + r.stderr);
});

test('live: the owner\'s real key through the local gateway leaves no trace', { skip: process.env.FOF_LEAK_LIVE !== '1' && 'set FOF_LEAK_LIVE=1 (needs the stack and ~/.config/anthropic/api_key)', timeout: 400_000 }, () => {
  const KEY = fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fof-leak-live-'));
  const r = spawnSync(process.execPath, [path.join(here, 'keyleak-child.mjs')], { encoding: 'utf8', timeout: 380_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ANTHROPIC_API_KEY: KEY, FOF_LEAK_DIR: dir, FOF_NOTARY_URL: process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5951', FOF_RPC: process.env.FOF_RPC || 'http://127.0.0.1:32899', FOF_APOSTILLE_IDL: process.env.FOF_APOSTILLE_IDL || '', FOF_LEAK_AP: 'chain', FOF_LEAK_TEMPLATES: 'anthropic-messages-claude-haiku-5-5,anthropic-chat-claude-haiku-5-5' } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'done.json'), 'utf8')).results, ['posted', 'posted']);
  check(dir, KEY, r.stdout + r.stderr);
  // the gateway's own output and data never hold it either
  const run = process.env.FOF_CLERK_RUN;
  if (run) for (const f of [path.join(run, 'gateway.out'), ...walk(path.join(run, 'data'))]) assert.equal(fs.readFileSync(f).includes(Buffer.from(KEY)), false, `key in ${f}`);
});
