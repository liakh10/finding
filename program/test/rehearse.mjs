// Launch day and closing of Finding of Fact, rehearsed on a fresh chain with pump.fun cloned, Apostille's quick build loaded and no
// `finding`, with the dev key as a BASE58 STRING file (the real key path): launch.mjs makes the house clerk key (in a scratch keys dir),
// deploys the LAUNCH build through sol-ops, runs init_config, writes the CA first (a scratch config.js served with a stand-in coin.png on a
// local port), creates the coin with all its creator fees to the dev, sets the root mint, proposes and publishes the launch templates
// (from finding/templates/) and benches (their public notice starts), opens the provider rolls and registers the house clerk; a second
// run finds everything done and spends nothing; --dry simulates. Then a first day: a holder buys 1,000,000+ $FACT on the curve (a
// Token-2022 account), a clerk registers and joins a roll, someone writes a record and leaves it. wind-down.mjs then closes everything in
// one run from that live state (the clerk's bond to its owner, the record's rent to its payer, the house clerk's bond to the dev, rolls,
// templates, benches, pools and config to the dev, our key swept, the program closed); a second run has nothing to do.
// Run: zsh test/rehearse.sh
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { web3, makeFof, makeSender, authorityOf } from '../ops.mjs';
import * as F from '../lib/bytes.mjs';
const require = createRequire(import.meta.url);
const bs58 = (m => m.default || m)(require('bs58'));
const P = require('@pump-fun/pump-sdk');
const { BN } = require('@coral-xyz/anchor');
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL: SOL } = web3;
const T22 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');

const RPC = 'http://127.0.0.1:30899';
const conn = new Connection(RPC, 'confirmed');
const here = path.dirname(fileURLToPath(import.meta.url));
const prog = path.join(here, '..'), site = path.join(prog, '..'), run = path.join(here, '.run');
let pass = 0, total = 0;
const ok = (cond, name, extra = '') => { total++; if (cond) { pass++; console.log('  ok   ' + name); } else console.log('  FAIL ' + name + (extra ? '  ' + String(extra).slice(-2500) : '')); };
const lam = async a => BigInt(await conn.getBalance(new PublicKey(a), 'confirmed'));
const airdrop = async (k, s) => conn.confirmTransaction(await conn.requestAirdrop(k, s * SOL), 'confirmed');
const node = (file, args) => new Promise(res => {
  const p = spawn('node', [file, ...args], { cwd: prog, env: { ...process.env } });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('exit', code => res({ code, out }));
});
const show = r => r.out.split('\n').filter(l => l.trim()).map(l => '      ' + l).join('\n');

const dev = Keypair.generate();
const devFile = path.join(run, 'dev-b58.txt');
fs.writeFileSync(devFile, bs58.encode(dev.secretKey) + '\n', { mode: 0o600 });
await airdrop(dev.publicKey, 60);
const keysDir = path.join(run, 'keys');
fs.rmSync(keysDir, { recursive: true, force: true });

const www = path.join(run, 'www');
fs.mkdirSync(www, { recursive: true });
const cfg = path.join(www, 'config.js');
fs.copyFileSync(path.join(site, 'config.js'), cfg);
fs.writeFileSync(path.join(www, 'coin.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const server = http.createServer((q, s) => { const f = path.join(www, path.basename((q.url || '/').split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isFile()) { s.writeHead(200); s.end(fs.readFileSync(f)); } else { s.writeHead(404); s.end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const host = `http://127.0.0.1:${server.address().port}`;
const mintFile = path.join(run, 'root-mint.json');
fs.rmSync(mintFile, { force: true });
const field = k => (new RegExp(`\\b${k}\\s*[:=]\\s*"([^"]*)"`).exec(fs.readFileSync(cfg, 'utf8')) || [])[1] || '';
const args = ['--url', RPC, '--keypair', devFile, '--config', cfg, '--host', host, '--keys-dir', keysDir, '--mint-key', mintFile, '--grind-secs', '5'];
const PLAN = JSON.parse(fs.readFileSync(path.join(prog, 'launch', 'benches.json'), 'utf8'));

/* launch */
const d0 = await lam(dev.publicKey);
const r1 = await node('launch.mjs', args);
ok(r1.code === 0 && r1.out.includes('done.'), 'launch.mjs runs to the end', show(r1));
const fof = makeFof(conn, dev.publicKey);
const { K, PID, m } = fof;
ok((await authorityOf(conn, PID))?.equals?.(dev.publicKey), 'finding deployed by sol-ops (launch build), the dev is its upgrade authority');
const c = await fof.fetch('config', K.config);
ok(c && c.admin.equals(dev.publicKey) && c.dev.equals(dev.publicKey) && c.apostilleProgram.toBase58() === '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym' && Buffer.from(c.domain).equals(Buffer.from(bs58.decode(await conn.getGenesisHash()))), 'init_config: admin = dev = the dev, Apostille id, domain = this cluster\'s genesis hash');
ok(c && Number(c.params.noticeDelay) === 216000 && Number(c.params.designatedSlots) === 750 && Number(c.params.minAnswerSlots) === 3000 && c.params.courtFeeBps === 1000, 'the launch parameters (notice 216,000, designated 750, answer >= 3,000, court fee 10%)');
const MINT = c ? c.rootMint : PublicKey.default;
ok(c && c.rootDecimals === 6, 'set_root_mint: the coin (6 decimals)');
ok(field('CA') === MINT.toBase58() && field('PROGRAM') === PID.toBase58(), 'config.js: CA (the root mint) and PROGRAM written');
const curve = await conn.getAccountInfo(P.bondingCurvePda(MINT));
ok(curve && new PublicKey(curve.data.subarray(49, 81)).equals(dev.publicKey), 'the coin is on pump.fun, created by the dev (creator fees 100% to it)');
const tpls = await Promise.all(PLAN.templates.map(id => fof.fetch('template', K.template(Buffer.from(JSON.parse(fs.readFileSync(path.join(site, 'templates', id + '.json'), 'utf8')).template_hash, 'hex')))));
ok(tpls.every(x => x && x.status === 1 && Number(x.activeAfterSlot) > 216000 - 10), `the ${tpls.length} launch templates proposed, written and published (hash checked on chain), in their public notice`);
const benches = await Promise.all(PLAN.benches.map(b => fof.fetch('bench', K.bench(b.id))));
ok(benches.every(x => x && x.status === 1), `the ${benches.length} benches proposed (Full Court, Bench of Three, Bench of Five, attested fallback), in their public notice`);
const providers = [...new Set(tpls.map(x => x.provider))];
ok((await Promise.all(providers.map(p => conn.getAccountInfo(K.roll(p, 0))))).every(Boolean), `roll page 0 open for providers ${providers.join(', ')}`);
const housePub = new PublicKey(JSON.parse(fs.readFileSync(path.join(keysDir, 'house-clerk.json'), 'utf8')).slice(32, 64));
const house = await fof.fetch('clerk', K.clerk(housePub));
ok(house && house.owner.equals(dev.publicKey) && Number(house.bond) === SOL / 10 && (house.caps & 2) && (fs.statSync(path.join(keysDir, 'house-clerk.json')).mode & 0o777) === 0o600, 'the house clerk: key made chmod 600, registered (bond 0.1 SOL, owner = the dev), in the Anthropic roll');
const cost = d0 - await lam(dev.publicKey);
console.log(`       the launch cost the dev ${(Number(cost) / 1e9).toFixed(4)} SOL here (program rent, templates, benches, rolls, house clerk bond and float, the coin)`);
fs.writeFileSync(path.join(run, 'launch-cost.txt'), `${(Number(cost) / 1e9).toFixed(4)}\n`);

const d1 = await lam(dev.publicKey);
const r2 = await node('launch.mjs', args);
ok(r2.code === 0 && await lam(dev.publicKey) === d1 && r2.out.includes('public notice until slot'), 'a second run finds everything done (templates and benches wait for their notice) and spends nothing', show(r2));
const r3 = await node('launch.mjs', ['--url', RPC, '--dry', '--as', dev.publicKey.toBase58(), '--config', cfg, '--host', host, '--keys-dir', keysDir, '--mint-key', mintFile]);
ok(r3.code === 0, 'launch.mjs --dry --as <dev> simulates without a key', show(r3));

/* a first day */
const user = Keypair.generate(), clerkKey = Keypair.generate(), clerkOwnerKp = Keypair.generate(), clerkOwner = clerkOwnerKp.publicKey;
await airdrop(user.publicKey, 10); await airdrop(clerkKey.publicKey, 2);
const sendAs = kp => makeSender(conn, kp.publicKey, { local: true, signer: kp, quiet: true });
let dayOne = true;
try {
  const online = new P.OnlinePumpSdk(conn), sdk = new P.PumpSdk();
  const global = await online.fetchGlobal();
  const st = await online.fetchBuyState(MINT, user.publicKey, T22);
  const lamports = 200_000_000;
  const amount = P.getBuyTokenAmountFromSolAmount({ global, feeConfig: null, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: new BN(String(lamports)) });
  await sendAs(user)(await sdk.buyInstructions({ global, ...st, mint: MINT, user: user.publicKey, amount, solAmount: new BN(String(lamports)), slippage: 20, tokenProgram: T22 }), 'buy');
  const ata = PublicKey.findProgramAddressSync([user.publicKey.toBuffer(), T22.toBuffer(), MINT.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
  const bal = (await conn.getTokenAccountBalance(ata)).value;
  ok(BigInt(bal.amount) >= 1_000_000n * 10n ** 6n, `day one: a buyer holds ${bal.uiAmountString} $FACT (Token-2022), enough for no court fee`);
  await makeSender(conn, clerkKey.publicKey, { local: true, signer: clerkKey, quiet: true })([await m.registerClerk(clerkOwner, new BN(SOL / 10), 44).accountsPartial({ key: clerkKey.publicKey, ownerAccount: clerkOwner, config: K.config, clerk: K.clerk(clerkKey.publicKey) }).instruction(), await m.setCap(1, true, fof.NO_POS).accountsPartial({ key: clerkKey.publicKey, config: K.config, clerk: K.clerk(clerkKey.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'clerk', { extra: [clerkOwnerKp] });
  const rec = F.encodeRecord({ question: 'Is the sky blue on this record?', options: ['Yes', 'No'], record: 'The sky is blue.' });
  await sendAs(user)([await m.createRecord(new BN(1), rec.length, F.escapedPrompt(K.case(user.publicKey, 1), { question: 'Is the sky blue on this record?', options: ['Yes', 'No'], record: 'The sky is blue.' }).length).accountsPartial({ payer: user.publicKey, asker: user.publicKey, config: K.config, record: K.record(user.publicKey, 1) }).instruction(), await m.writeRecord(new BN(1), 0, rec).accountsPartial({ asker: user.publicKey, record: K.record(user.publicKey, 1) }).instruction()], 'record');
  ok(!!(await fof.fetch('clerk', K.clerk(clerkKey.publicKey))) && !!(await conn.getAccountInfo(K.record(user.publicKey, 1))), 'day one: a clerk registers with its bond and joins a roll; a record is written (benches still in notice)');
} catch (e) { dayOne = false; console.log('       ' + e.message); }
ok(dayOne, 'day one ran');

/* closing from that live state */
const dry = await node('wind-down.mjs', ['--url', RPC, '--dry', '--as', dev.publicKey.toBase58(), '--keys-dir', keysDir]);
ok(dry.code === 0, 'wind-down.mjs --dry simulates', show(dry));
const u0 = await lam(user.publicKey), o0 = await lam(clerkOwner), dd = await lam(dev.publicKey);
const w = await node('wind-down.mjs', ['--url', RPC, '--keypair', devFile, '--keys-dir', keysDir]);
ok(w.code === 0 && w.out.includes('the program owns no account'), 'wind-down.mjs closes everything in one run', show(w));
const shut = await authorityOf(conn, PID);
ok((await conn.getProgramAccounts(PID)).length === 0 && (shut === undefined || shut === 'closed'), 'the program owns nothing and is closed', String(shut));
ok(await lam(clerkOwner) - o0 >= BigInt(SOL / 10), "the clerk's bond and rent went to its owner");
ok(await lam(user.publicKey) > u0, "the unasked record's rent went back to its payer");
ok(await lam(housePub) === 0n, 'our house clerk key holds nothing (bond to the dev as its owner, the float swept)');
ok(await lam(dev.publicKey) > dd, `the dev got the program rent, templates, benches, rolls, pools and the house clerk back (+${(Number(await lam(dev.publicKey) - dd) / 1e9).toFixed(4)} SOL)`);
const w2 = await node('wind-down.mjs', ['--url', RPC, '--keypair', devFile, '--keys-dir', keysDir]);
ok(w2.code === 0 && w2.out.includes('already closed'), 'a second wind-down has nothing to do', show(w2));
const back = await lam(dev.publicKey);
console.log(`       launch cost ${(Number(cost) / 1e9).toFixed(4)} SOL; after the wind-down the dev is down ${(Number(d0 - back) / 1e9).toFixed(4)} SOL (fees, the coin's create, the user's buy fees stay on pump.fun)`);
fs.writeFileSync(path.join(run, 'net-cost.txt'), `${(Number(d0 - back) / 1e9).toFixed(4)}\n`);

server.close();
fs.writeFileSync(path.join(run, 'rehearse.txt'), `${pass}/${total}\n`);
console.log(`\nfinding rehearse: ${pass}/${total}`);
process.exit(pass === total ? 0 : 1);
