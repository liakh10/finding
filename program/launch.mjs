/* Launch day for Finding of Fact, run with the dev wallet (the program's upgrade authority, the config's admin and dev, the root coin's
   creator). One run, every step skipped when already done (a second run finishes a half-done launch and changes nothing on a finished
   one; run it again a day later and it activates the templates and benches whose public notice has passed):
     0. crons parked in vercel.crons.json (if any) go back into vercel.json, pushed, before anything else
     1. the service keys in ~/.config/finding/ (made here when missing, chmod 600, never printed): house-clerk.json (our house clerk's
        key; its owner is the dev)
     2. `finding` deployed through sol-ops when missing (the launch build), then init_config(Apostille's program id, this cluster's
        genesis hash): admin = dev = this wallet, the launch parameters (CONTRACT §2)
     3. the coin's address first: the owner's own CA (config.js `CA`, or --ca) or a mint key ending in "pump" (made into --mint-key);
        CA and PROGRAM into config.js, pushed, the live site checked until it shows the CA
     4. the root coin on pump.fun: with the owner's own CA the script waits for HIS create from this wallet (and checks its creator);
        otherwise a plain create_v2 from this wallet, 100% of creator fees to it, no fee sharing, no buy unless --buy
     5. set_root_mint: a payer holding 1,000,000 $FACT pays no court fee
     6. the templates of program/launch/benches.json from finding/templates/<id>.json: proposed, written, published (the public notice of
        216,000 slots starts); the benches proposed (same notice); on a later run, every template and bench whose notice passed activates
     7. page 0 of the clerk roll of every provider the benches use
     8. the house clerk: its key gets bond + rent + a small float from the dev, registers (owner = the dev) and joins its providers' rolls
   Nothing optional is spent: no dev buy, nothing into any pool.

     node program/launch.mjs --keypair ~/keys/finding-dev.json [--mint-key ~/keys/finding-mint.json] [--ca <CA>] [--buy 0]
     node program/launch.mjs --dry --as <dev pubkey>        what it would do, nothing sent
     --url http://127.0.0.1:<port> [--config <file>] [--host http://127.0.0.1:<port>] [--keys-dir <dir>] is a rehearsal on a local
     clone: nothing pushed, Vercel untouched. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { web3, here, SITE, flag, has, home, sleep, t, sol, guard, pickUrl, isLocal, connOf, loadKey, pubOf, makeFof, makeSender, solOps, authorityOf, bs58 } from './ops.mjs';
guard();
const require = createRequire(import.meta.url);
const P = require('@pump-fun/pump-sdk');
const BN = require('bn.js');
const { Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } = web3;
const APOSTILLE = new PublicKey('3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym');

const DRY = has('dry');
const url = await pickUrl();
const conn = connOf(url);
const LOCAL = isLocal(url);
const NO_PUSH = LOCAL || has('no-push');
const cfgFile = path.resolve(home(flag('config', path.join(SITE, 'config.js'))));
const coinFile = path.join(path.dirname(cfgFile), 'coin.json');
const KEYS = home(flag('keys-dir', '~/.config/finding'));
const PLAN = JSON.parse(fs.readFileSync(path.join(here, 'launch', 'benches.json'), 'utf8'));
// the plan checked before anything is spent (the program would refuse it half-way)
for (const b of PLAN.benches) {
  const bad = Buffer.byteLength(b.name) > 32 ? 'name over 32 bytes' : b.seats.length > 9 || b.seats.length !== b.fees.length ? 'seats' : b.seats.some(x => !PLAN.templates.includes(x)) ? 'a seat outside the templates list' : b.min_seats < 1 || b.min_seats > b.seats.length ? 'min_seats' : null;
  if (bad) { console.log(`\n  launch/benches.json: bench ${b.id} "${b.name}": ${bad}. Fix it first; nothing was sent.\n`); process.exit(1); }
}
const readCfg = () => fs.readFileSync(cfgFile, 'utf8');
const fieldRe = k => new RegExp(`(\\b${k}\\s*[:=]\\s*")([^"]*)(")`);
const field = k => (fieldRe(k).exec(readCfg()) || [])[2] || '';
const setField = (k, v) => { const b = readCfg(); if (!fieldRe(k).test(b)) { console.log(`  config.js has no ${k} field: not written`); return false; } const a = b.replace(fieldRe(k), `$1${v}$3`); if (a !== b) fs.writeFileSync(cfgFile, a); return a !== b; };
const NAME = 'Finding of Fact', TICKER = 'FACT';
const SITE_URL = `https://${(field('DOMAIN') || 'findingoffact.vercel.app').replace(/^https?:\/\//, '')}`;
const BUY = Math.round(Number(flag('buy', '0')) * LAMPORTS_PER_SOL);
const sdk = new P.PumpSdk();
const curveOf = m => P.bondingCurvePda(new PublicKey(m));

let signer = null, dev;
const devFile = home(flag('keypair', '~/keys/finding-dev.json'));
if (DRY) dev = new PublicKey(flag('as'));
else { try { signer = loadKey(devFile); } catch { console.log('\n  could not read the dev key file (pass --keypair)\n'); process.exit(1); } dev = signer.publicKey; }

/* 0 */
if (!LOCAL && fs.existsSync(path.join(SITE, 'vercel.crons.json'))) {
  const { restoreCrons } = await import(new URL('../../_solkit/ops/keeper-cron.mjs', import.meta.url));
  await restoreCrons(new URL('..', import.meta.url));
}

const fof = makeFof(conn, dev);
const { K, PID, m } = fof;
const start = DRY ? 0 : await conn.getBalance(dev, 'confirmed');
console.log(`\n  ${NAME} · program ${PID.toBase58()}\n  dev ${dev.toBase58()} (${sol(start)} SOL)${DRY ? ' (simulation)' : ''}${LOCAL ? ' · local rehearsal' : ''}`);
const spentSoFar = async () => (DRY ? '' : ` · dev spent ${sol(start - (await conn.getBalance(dev, 'confirmed')))} SOL so far`);
const sendRaw = makeSender(conn, dev, { local: LOCAL, dry: DRY, signer, spent: spentSoFar });
const send = async (...a) => { try { return await sendRaw(...a); } catch (e) { console.log('  ' + e.message); process.exit(1); } };
const git = (...a) => spawnSync('git', ['-C', SITE, ...a], { encoding: 'utf8' });
function push(files, message) {
  if (NO_PUSH || cfgFile !== path.join(SITE, 'config.js')) { console.log(`  (not pushed: ${LOCAL ? 'local rehearsal' : '--no-push or a scratch config'})`); return; }
  git('add', '--', ...files);
  const dirty = git('diff', '--cached', '--name-only', '--', ...files).stdout.trim();
  const c = dirty ? git('commit', '-m', message, '--', ...files) : git('commit', '--allow-empty', '-m', message);
  const p = git('push', 'origin', 'HEAD');
  console.log(c.status === 0 && p.status === 0 ? `  pushed: ${message}` : `  git: ${(c.stderr + p.stderr).trim().slice(0, 200)}`);
}

/* 1. the service keys (public keys only are printed) */
const keyFile = n => path.join(KEYS, `${n}.json`);
function ensureKey(n) {
  const f = keyFile(n);
  if (!fs.existsSync(f)) {
    if (DRY) return null;
    fs.mkdirSync(KEYS, { recursive: true, mode: 0o700 });
    const r = spawnSync('solana-keygen', ['new', '--no-bip39-passphrase', '-s', '-o', f], { encoding: 'utf8' });
    if (r.status !== 0) { console.log(`  could not make ${f}`); process.exit(1); }
    fs.chmodSync(f, 0o600);
    console.log(`  made ${f} (${pubOf(f).toBase58()})`);
  }
  return pubOf(f);
}
const HOUSE = ensureKey('house-clerk');
console.log(`  house clerk ${HOUSE ? HOUSE.toBase58() : '(made on the real run)'}`);

/* 2. the program and init_config */
{
  let auth = await authorityOf(conn, PID);
  if (auth === 'closed') { console.log('  this program id was closed for good: it cannot be deployed again (a new program id is needed)\n'); process.exit(1); }
  if (auth === undefined) {
    const so = fs.statSync(path.join(here, 'target/deploy/finding.so')).size;
    const rent = await conn.getMinimumBalanceForRentExemption(so + 45) + await conn.getMinimumBalanceForRentExemption(36);
    if (DRY) console.log(`  finding: would be deployed by sol-ops (${(so / 1024).toFixed(0)} KB, ${sol(rent)} SOL rent)`);
    else {
      console.log(`  ${t()}  sol-ops deploy finding (${(so / 1024).toFixed(0)} KB, ${sol(rent)} SOL rent)…`);
      const r = solOps('deploy', devFile, url);
      console.log(r.tail);
      auth = await authorityOf(conn, PID);
      if (r.status !== 0 || auth === undefined) { console.log('  the deploy did not finish: run the same command again (it resumes)\n'); process.exit(1); }
      const pd = await conn.getAccountInfo(new PublicKey((await conn.getAccountInfo(PID)).data.subarray(4, 36)));
      const at = Number(Buffer.from(pd.data).readBigUInt64LE(4));
      for (let i = 0; i < 60 && (await conn.getSlot('confirmed')) <= at + 1; i++) await sleep(500);
      console.log(`  finding deployed${await spentSoFar()}`);
    }
  }
  if (auth !== undefined && (!auth || !auth.equals(dev))) { console.log(`  this wallet is not the program's upgrade authority (${auth ? auth.toBase58() : 'none'}): stopped\n`); process.exit(1); }
}
const readConfig = () => fof.fetch('config', K.config);
let c = await readConfig();
const genesis = Buffer.from(bs58.decode(await conn.getGenesisHash()));
if (!c) {
  if (DRY) console.log('  init_config would run (admin = dev = this wallet, Apostille ' + APOSTILLE.toBase58().slice(0, 8) + '…, domain = this cluster\'s genesis hash)');
  else {
    await send([await m.initConfig(APOSTILLE, [...genesis]).accountsPartial({ admin: dev, config: K.config, reviewFund: K.reviewFund, treasury: K.treasury, programData: K.programData }).instruction()], 'init_config: admin and dev = this wallet, the launch parameters, Apostille, domain = this cluster', { units: 200_000 });
    c = await readConfig();
  }
}
if (c) {
  if (!c.admin.equals(dev)) { console.log(`  the admin is ${c.admin.toBase58()}, not this wallet: stopped\n`); process.exit(1); }
  if (!Buffer.from(c.domain).equals(genesis) || !c.apostilleProgram.equals(APOSTILLE)) { console.log('  the config\'s domain or Apostille id is not this cluster\'s: stopped\n'); process.exit(1); }
  console.log(`  config: court fee ${c.params.courtFeeBps / 100}%, split ${c.params.reviewFundShareBps / 100}/${100 - c.params.reviewFundShareBps / 100}, designated ${c.params.designatedSlots} slots, notice ${c.params.noticeDelay} slots`);
}
if (!(await conn.getAccountInfo(APOSTILLE))) console.log('  NOTE: Apostille is not deployed on this cluster: sealed seats wait for it (attested benches still work)');

/* 3. the CA first */
const rootSet = c && !c.rootMint.equals(PublicKey.default);
const mintFile = home(flag('mint-key', LOCAL ? path.join(here, 'test/.run/root-mint.json') : '~/keys/finding-mint.json'));
let mintKp = null, MINT;
const ownCa = flag('ca', !fs.existsSync(mintFile) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(field('CA')) ? field('CA') : '');
if (rootSet) MINT = c.rootMint;
else if (ownCa) MINT = new PublicKey(ownCa);
else if (DRY && !fs.existsSync(mintFile)) MINT = Keypair.generate().publicKey;
else {
  if (!fs.existsSync(mintFile)) {
    const secs = Number(flag('grind-secs', LOCAL ? '20' : '300'));
    console.log(`  ${t()}  making the coin's address: a key ending in "pump" (up to ${Math.round(secs / 60) || 1} min, a plain key after that)…`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-grind-'));
    const made = await new Promise(res => {
      const g = spawn('solana-keygen', ['grind', '--ends-with', 'pump:1'], { cwd: dir, stdio: 'ignore' });
      const stop = setTimeout(() => g.kill('SIGKILL'), secs * 1000);
      g.on('exit', () => { clearTimeout(stop); res(fs.readdirSync(dir).find(f => f.endsWith('pump.json')) || null); });
    });
    fs.mkdirSync(path.dirname(mintFile), { recursive: true });
    if (made) { fs.copyFileSync(path.join(dir, made), mintFile); fs.unlinkSync(path.join(dir, made)); }
    else fs.writeFileSync(mintFile, JSON.stringify(Array.from(Keypair.generate().secretKey)));
    fs.chmodSync(mintFile, 0o600);
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    fs.rmdirSync(dir);
    console.log(made ? '  a "pump" address found' : '  no "pump" address in time: a plain address instead');
  }
  mintKp = loadKey(mintFile);
  MINT = mintKp.publicKey;
}
console.log(`  $${TICKER} ${MINT.toBase58()}`);
if (ownCa && !DRY && !rootSet && !(await conn.getAccountInfo(curveOf(MINT)).catch(() => null))) console.log(`  ${t()}  waiting for ${MINT.toBase58()} to be created on pump.fun from ${dev.toBase58()}…: create it NOW (a plain create: name ${NAME}, ticker ${TICKER}, no fee sharing)`);
const xUrl = field('X'), domain = field('DOMAIN');
const statusOf = u => fetch(u, { cache: 'no-store', redirect: 'follow' }).then(r => r.status).catch(() => 0);
const HOST = LOCAL && flag('host', '') ? flag('host', '') : domain ? `https://${domain.replace(/^https?:\/\//, '')}` : SITE_URL;
if (DRY) {
  const [a, b] = await Promise.all([statusOf(`${HOST}/config.js?t=${Date.now()}`), statusOf(`${HOST}/coin.png`)]);
  console.log(`  site: ${HOST}/config.js: ${a}; coin.png: ${b}${b === 200 || ownCa ? '' : ' (a create by this script would be REFUSED until it is 200)'}`);
} else {
  const meta = { name: NAME, symbol: TICKER, description: 'A bench of AI models any Solana program can ask. Every answer sealed, rebuilt and read on chain.', image: `${HOST}/coin.png`, showName: true, createdOn: 'https://pump.fun', ...(xUrl ? { twitter: xUrl } : {}), website: HOST };
  const before = fs.existsSync(coinFile) ? fs.readFileSync(coinFile, 'utf8') : '';
  const next = JSON.stringify(meta, null, 1) + '\n';
  if (before !== next) fs.writeFileSync(coinFile, next);
  const changed = [setField('CA', MINT.toBase58()), setField('PROGRAM', PID.toBase58())].some(Boolean);
  if (changed || before !== next) { console.log('  config.js: CA, PROGRAM written · coin.json written'); push(['config.js', 'coin.json'], `CA ${MINT.toBase58()}`); }
  else console.log('  config.js: CA already there');
  if (!NO_PUSH) {
    process.stdout.write(`  ${t()}  waiting for the live site to show the CA (${HOST}/config.js)`);
    let live = false;
    for (let i = 0; i < 90 && !live; i++) {
      const r1 = await fetch(`${HOST}/config.js?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
      if (r1 && r1.ok && (await r1.text()).includes(MINT.toBase58())) { live = true; process.stdout.write(' · live\n'); break; }
      process.stdout.write('.'); await sleep(4000);
    }
    if (!live) { console.log(`\n  STOPPED: after 6 minutes the live site still does not show the CA. Nothing was created; check the deploy, then run the same command again.\n`); process.exit(1); }
  }
}

/* 4. the root coin */
if (!(await conn.getAccountInfo(curveOf(MINT)))) {
  if (DRY) console.log(`  $${TICKER}: ${ownCa ? 'the owner creates it on pump.fun from this wallet' : `would be created by ${dev.toBase58().slice(0, 6)}…`}, creator fees 100% to it`);
  else if (!mintKp) {
    console.log(`  ${t()}  waiting for ${MINT.toBase58()} to be created on pump.fun from ${dev.toBase58()}… (a plain create: name ${NAME}, ticker ${TICKER}, no fee sharing)`);
    while (!(await conn.getAccountInfo(curveOf(MINT)).catch(() => null))) await sleep(4000);
    console.log(`  ${t()}  $${TICKER} is on pump.fun`);
  } else {
    const img = `${HOST}/coin.png`;
    const st = await statusOf(img);
    if (st !== 200) { console.log(`  STOPPED before the create: the coin's image ${img} answers ${st}, and pump.fun keeps the metadata for good. Publish it, then run the same command again.\n`); process.exit(1); }
    const uri = `${HOST}/coin.json`;
    let ixs;
    if (BUY > 0) {
      const global = await new P.OnlinePumpSdk(conn).fetchGlobal();
      const amount = P.getBuyTokenAmountFromSolAmount({ global, feeConfig: null, mintSupply: null, bondingCurve: null, amount: new BN(BUY) });
      ixs = await sdk.createV2AndBuyInstructions({ global, mint: MINT, name: NAME, symbol: TICKER, uri, creator: dev, user: dev, amount, solAmount: new BN(Math.floor(BUY * 1.05)), mayhemMode: false });
    } else ixs = [await sdk.createV2Instruction({ mint: MINT, name: NAME, symbol: TICKER, uri, creator: dev, user: dev, mayhemMode: false })];
    ixs.splice(1, 0, SystemProgram.transfer({ fromPubkey: dev, toPubkey: MINT, lamports: 20_000 }));
    await send(ixs, `$${TICKER} created on pump.fun, creator fees 100% to the dev${BUY ? `, first buy ${BUY / LAMPORTS_PER_SOL} SOL` : ''}`, { extra: [mintKp], units: 400_000 });
  }
}
const curve = await conn.getAccountInfo(curveOf(MINT));
if (curve) {
  const creator = new PublicKey(curve.data.subarray(49, 81));
  if (!creator.equals(dev)) { console.log(`  $${TICKER}'s creator is ${creator.toBase58()}, not this wallet: stopped\n`); process.exit(1); }
  console.log(`  $${TICKER}: creator fees 100% to the dev, no sharing config`);
}

/* 5. the holder exemption */
c = DRY ? c : await readConfig();
if (c && c.rootMint.equals(PublicKey.default) && !DRY) await send([await m.setRootMint().accountsPartial({ admin: dev, config: K.config, mint: MINT }).instruction()], `set_root_mint: 1,000,000 $${TICKER} in the payer's account = no court fee`, { units: 60_000 });
else if (c && !DRY) console.log(`  set_root_mint: $${TICKER} already set`);

/* 6. templates and benches (public notice, then activation on a later run) */
const tplDir = path.join(SITE, 'templates');
const tpl = id => JSON.parse(fs.readFileSync(path.join(tplDir, `${id}.json`), 'utf8'));
const now = DRY ? 0 : await conn.getSlot('confirmed');
const tKey = {};
for (const id of PLAN.templates) {
  const x = tpl(id);
  const hash = Buffer.from(x.template_hash, 'hex');
  const key = K.template(hash);
  tKey[id] = key;
  let T = await fof.fetch('template', key);
  if (!T) {
    if (DRY || !c) { console.log(`  template ${id}: would be proposed and written (public notice ${c ? c.params.noticeDelay : 216000} slots)`); continue; }
    const prefix = Buffer.from(x.prefix, 'utf8'), suffix = Buffer.from(x.suffix, 'utf8'), body = Buffer.concat([prefix, suffix]);
    await send([await m.proposeTemplate([...hash], x.provider_id, x.endpoint_id, Buffer.from(x.model), x.max_tokens, prefix.length, body.length, Buffer.from(x.locator), Buffer.from(x.stop_ok), Buffer.from(x.close || '')).accountsPartial({ admin: dev, config: K.config, template: key }).instruction()], `template ${id}: proposed`, { units: 100_000 });
    T = await fof.fetch('template', key);
  }
  if (T && T.status === 0 && !DRY) {
    const prefix = Buffer.from(x.prefix, 'utf8'), body = Buffer.concat([prefix, Buffer.from(x.suffix, 'utf8')]);
    for (let o = 0; o < body.length; o += 800) await send([await m.writeTemplate(o, body.subarray(o, o + 800)).accountsPartial({ admin: dev, config: K.config, template: key }).instruction()], `template ${id}: bytes ${o}..${Math.min(o + 800, body.length)}`, { units: 60_000 });
    await send([await m.publishTemplate().accountsPartial({ admin: dev, config: K.config, template: key }).instruction()], `template ${id}: published (hash checked on chain), public notice starts`, { units: 100_000 });
    T = await fof.fetch('template', key);
  }
  if (T && T.status === 1 && !DRY) {
    if (now >= Number(T.activeAfterSlot)) await send([await m.activateTemplate().accountsPartial({ template: key }).instruction()], `template ${id}: active`, { units: 40_000 });
    else console.log(`  template ${id}: in its public notice until slot ${T.activeAfterSlot} (now ${now}); run this again after it`);
  } else if (T && T.status === 2) console.log(`  template ${id}: active`);
}
for (const b of PLAN.benches) {
  let B = await fof.fetch('bench', K.bench(b.id));
  if (!B) {
    if (DRY || !c) { console.log(`  bench ${b.id} "${b.name}": would be proposed (${b.seats.length} seats)`); continue; }
    await send([await m.proposeBench(b.id, Buffer.from(b.name), b.seats.map(() => 1), b.fees.map(f => new BN(f)), b.min_grade, b.mode, b.min_seats, b.witnessed, b.review).accountsPartial({ admin: dev, config: K.config, bench: K.bench(b.id) }).remainingAccounts(b.seats.map(s => ({ pubkey: tKey[s], isWritable: false, isSigner: false }))).instruction()], `bench ${b.id} "${b.name}": proposed, public notice starts`, { units: 200_000 });
    B = await fof.fetch('bench', K.bench(b.id));
  }
  if (B && B.status === 1 && !DRY) {
    const ready = now >= Number(B.activeAfterSlot) && (await Promise.all(b.seats.map(s => fof.fetch('template', tKey[s])))).every(x => x && x.status === 2);
    if (ready) await send([await m.activateBench().accountsPartial({ bench: K.bench(b.id) }).remainingAccounts(b.seats.map(s => ({ pubkey: tKey[s], isWritable: false, isSigner: false }))).instruction()], `bench ${b.id} "${b.name}": active`, { units: 100_000 });
    else console.log(`  bench ${b.id} "${b.name}": in its public notice until slot ${B.activeAfterSlot}; run this again after it`);
  } else if (B && B.status === 2) console.log(`  bench ${b.id} "${b.name}": active`);
}

/* 7. roll page 0 of every provider */
const providers = [...new Set(PLAN.templates.map(id => tpl(id).provider_id))].sort();
for (const p of providers) {
  if (await conn.getAccountInfo(K.roll(p, 0))) continue;
  if (DRY || !c) { console.log(`  roll of provider ${p}: page 0 would be opened (~0.058 SOL rent)`); continue; }
  await send([await m.openRoll(p, 0).accountsPartial({ payer: dev, config: K.config, roll: K.roll(p, 0), previous: null }).instruction()], `roll of provider ${p}: page 0 opened`, { units: 60_000 });
}

/* 7b. R5-04: an address lookup table holding every roll page (and the config, SlotHashes, the Review Fund), so a crank can pass every
   page a draw may land on (FOF_CRANK_LOOKUP=<address>; a crank also keeps its own table for pages opened later). Made once (its
   address in <keys dir>/roll-lookup.json), extended with the pages opened since on every later run. Rent: ~0.0016 SOL + 32 bytes a page. */
if (c) {
  const lkFile = path.join(KEYS, 'roll-lookup.json');
  let lk = null;
  try { lk = new PublicKey(JSON.parse(fs.readFileSync(lkFile, 'utf8')).address); } catch { /* first run */ }
  const want = [K.config, web3.SYSVAR_SLOT_HASHES_PUBKEY, K.reviewFund];
  for (const p of providers) {
    const p0 = await conn.getAccountInfo(K.roll(p, 0), 'confirmed');
    const pages = p0 ? Math.max(1, Math.ceil(p0.data.readUInt32LE(16) / 220)) : 0;
    for (let g = 0; g < pages; g++) if (await conn.getAccountInfo(K.roll(p, g), 'confirmed')) want.push(K.roll(p, g));
  }
  const table = lk ? (await conn.getAddressLookupTable(lk, { commitment: 'confirmed' })).value : null;
  const have = new Set((table?.state.addresses || []).map(a => a.toBase58()));
  const missing = want.filter(a => !have.has(a.toBase58()));
  if (DRY) console.log(`  roll lookup table: ${table ? `${missing.length} addresses would be added` : `would be made with ${want.length} addresses (~${sol(await conn.getMinimumBalanceForRentExemption(56 + 32 * want.length))} SOL rent)`}`);
  else {
    if (!table) {
      const [ix, addr] = web3.AddressLookupTableProgram.createLookupTable({ authority: dev, payer: dev, recentSlot: await conn.getSlot('finalized') });
      await send([ix], `roll lookup table ${addr.toBase58()} made`, { units: 20_000 });
      fs.mkdirSync(KEYS, { recursive: true, mode: 0o700 });
      fs.writeFileSync(lkFile, JSON.stringify({ address: addr.toBase58() }));
      lk = addr;
    }
    for (let i = 0; i < missing.length; i += 20) await send([web3.AddressLookupTableProgram.extendLookupTable({ lookupTable: lk, authority: dev, payer: dev, addresses: missing.slice(i, i + 20) })], `roll lookup table: ${missing.slice(i, i + 20).length} addresses added`, { units: 20_000 });
    console.log(`  roll lookup table ${lk.toBase58()} (cranks: FOF_CRANK_LOOKUP=${lk.toBase58()})`);
  }
}

/* 8. the house clerk */
if (HOUSE && c) {
  const H = PLAN.house_clerk;
  let k = await fof.fetch('clerk', K.clerk(HOUSE));
  if (!k) {
    const bond = BigInt(Math.round(H.bond_sol * LAMPORTS_PER_SOL));
    const need = bond + BigInt(await conn.getMinimumBalanceForRentExemption(8 + 200)) + BigInt(Math.round(H.float_sol * LAMPORTS_PER_SOL));
    const have = BigInt(await conn.getBalance(HOUSE, 'confirmed'));
    if (DRY) console.log(`  house clerk: would get ${sol(need)} SOL (bond ${sol(bond)}, rent, float) and register, owner = the dev`);
    else {
      if (have < need) await send([SystemProgram.transfer({ fromPubkey: dev, toPubkey: HOUSE, lamports: need - have })], `house clerk: ${sol(need - have)} SOL for its bond, rent and float`, { units: 1000 });
      const hk = loadKey(keyFile('house-clerk'));
      await makeSender(conn, HOUSE, { local: LOCAL, signer: hk })([await m.registerClerk(dev, new BN(bond.toString()), 0).accountsPartial({ key: HOUSE, ownerAccount: dev, config: K.config, clerk: K.clerk(HOUSE) }).instruction()], `house clerk registered (bond ${sol(bond)} SOL, owner = the dev, who co-signs)`, { units: 60_000, extra: [signer] });
      k = await fof.fetch('clerk', K.clerk(HOUSE));
    }
  }
  if (k && !DRY) {
    const hk = loadKey(keyFile('house-clerk'));
    for (const p of H.providers) {
      if (k.caps & (1 << p)) continue;
      await makeSender(conn, HOUSE, { local: LOCAL, signer: hk })([await m.setCap(p, true, fof.NO_POS).accountsPartial({ key: HOUSE, config: K.config, clerk: K.clerk(HOUSE) }).remainingAccounts(await fof.capPages(p, HOUSE)).instruction()], `house clerk: joins the roll of provider ${p}`, { units: 60_000 });
    }
    k = await fof.fetch('clerk', K.clerk(HOUSE));
    console.log(`  house clerk: bond ${sol(k.bond)} SOL, providers bitmask ${k.caps}`);
  }
}

if (!DRY) push(['config.js'], 'Finding of Fact is live on chain');
const done = DRY ? '' : ` · the launch cost the dev ${sol(start - (await conn.getBalance(dev, 'confirmed')))} SOL in all`;
console.log(`\n  done. ${NAME} is on chain${done}\n`);
process.exit(0);
