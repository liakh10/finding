/* Closing Finding of Fact, run with the dev wallet (the admin and the program's upgrade authority). One run, at any moment, no waiting on
   anyone, nothing announced anywhere; a second run says there is nothing to do:
     1. close_begin: no new case, clerk, capability or review from now on
     2. every case closed at once (force_close_case): answered seats were paid at their posts; the rest of each case's escrow
        (unanswered seat fees, cranks, the finding bond) and its rents to its payer; a review's escrow and rent to its reviewer
     3. every remaining Finding (of cases already closed) closed, rent to its payer
     4. stray Records (never asked), answer buffers and Takes closed, rents to whoever paid them
     5. every clerk closed: bond, unclaimed earnings and rent to its owner
     6. every roll page, template and bench closed, rents to the dev
     7. close_config: the Review Fund, the treasury and the config to the dev; the program owns nothing
     8. our service key (~/.config/finding/house-clerk) sends what it holds to the dev
     9. the program closed through sol-ops (its rent back to the dev); --keep-program skips this
   Nobody's money stays in Finding of Fact: every escrow back to its payer, every bond and earning to its clerk's owner.

     node program/wind-down.mjs --keypair ~/keys/finding-dev.json
     node program/wind-down.mjs --dry --as <dev pubkey>       what it would do, nothing sent
     --url http://127.0.0.1:<port> [--keys-dir <dir>] for a local chain
     --accounts <file>  the indexer's account registry (node indexer/bin/accounts.mjs > file): every account is then read by address,
                        no getProgramAccounts (A2-13; an RPC without account scans) */
import fs from 'node:fs';
import path from 'node:path';
import { web3, flag, has, home, sol, t, guard, pickUrl, isLocal, connOf, loadKey, makeFof, makeSender, solOps, authorityOf, bs58 } from './ops.mjs';
guard();
const { PublicKey, SystemProgram } = web3;

const DRY = has('dry');
const url = await pickUrl();
const LOCAL = isLocal(url);
const conn = connOf(url);
const keyFile = home(flag('keypair', '~/keys/finding-dev.json'));
const KEYS = home(flag('keys-dir', '~/.config/finding'));
let signer = null, dev;
if (DRY) dev = new PublicKey(flag('as'));
else { try { signer = loadKey(keyFile); } catch { console.log('\n  could not read the dev key file (pass --keypair)\n'); process.exit(1); } dev = signer.publicKey; }
const fof = makeFof(conn, dev);
const { K, PID, m } = fof;
const start = DRY ? 0 : await conn.getBalance(dev, 'confirmed');
const send = makeSender(conn, dev, { local: LOCAL, dry: DRY, signer, quiet: false });
console.log(`\n  closing · program ${PID.toBase58()}\n  dev ${dev.toBase58()} (${sol(start)} SOL)${DRY ? ' (simulation)' : ''}${LOCAL ? ' · local' : ''}`);
const run = async (ixs, label, units = 400_000) => { try { return await send(ixs, label, { units }); } catch (e) { console.log('  ' + e.message.split('\n')[0]); if (!DRY) process.exit(1); return null; } };
// an operator script, not product code: it lists the program's accounts to close each one, from the indexer's registry when given
// (read by address), else with getProgramAccounts
const REG = flag('accounts', '');
let registry = null;
if (REG) {
  const rows = JSON.parse(fs.readFileSync(home(REG), 'utf8'));
  const addrs = [...new Set(rows.map(r => r.address))].map(a => new PublicKey(a));
  registry = [];
  for (let i = 0; i < addrs.length; i += 100) {
    const chunk = addrs.slice(i, i + 100), infos = await conn.getMultipleAccountsInfo(chunk, 'confirmed');
    infos.forEach((info, j) => { if (info && info.owner.equals(PID)) registry.push({ pubkey: chunk[j], account: info }); });
  }
  console.log(`  registry: ${rows.length} rows, ${registry.length} live accounts read by address`);
}
const all = async kind => {
  if (registry) {
    const name = kind[0].toUpperCase() + kind.slice(1);
    const disc = Buffer.from(fof.idl.accounts.find(a => a.name === name).discriminator);
    return registry.filter(x => x.account.data.subarray(0, 8).equals(disc)).map(x => ({ publicKey: x.pubkey, account: fof.program.coder.accounts.decode(name, x.account.data) }));
  }
  try { return await fof.program.account[kind].all(); } catch (e) { console.log(`  could not list ${kind} accounts (${String(e.message).slice(0, 80)}): pass --accounts <registry> or an RPC that serves getProgramAccounts`); process.exit(1); }
};
const raw = async magic => {
  if (registry) return registry.filter(x => x.account.data.subarray(0, 8).equals(Buffer.from(magic)));
  try { return (await conn.getProgramAccounts(PID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(Buffer.from(magic)) } }] })); }
  catch (e) { console.log(`  could not list hand-laid accounts (${String(e.message).slice(0, 80)})`); process.exit(1); }
};

let c = await fof.fetch('config', K.config);
if (!c) console.log('  no config: the program state is already closed');
else {
  if (!c.admin.equals(dev)) { console.log(`  the admin is ${c.admin.toBase58()}, not this wallet: stopped\n`); process.exit(1); }
  const admin = { admin: dev, config: K.config };
  /* 1 */
  if (!c.closing) await run([await m.closeBegin().accountsPartial(admin).instruction()], 'close_begin: no new case, clerk or review');
  else console.log('  closing already begun');
  const live = DRY && !c.closing; // in a dry run the steps after close_begin are listed, not simulated
  const list = (label, n) => console.log(`  ${label}: ${n} would be closed`);
  /* 2 */
  const cases = await all('case');
  if (live) list('cases (escrow and rents to their payers, reviews to their reviewers)', cases.length);
  else for (const x of cases) {
    const a = x.account, hasReview = !a.review.equals(PublicKey.default);
    const reviewer = hasReview ? (await fof.fetch('review', a.review))?.reviewer || dev : dev;
    await run([await m.forceCloseCase().accountsPartial({ ...admin, case: x.publicKey, finding: K.finding(x.publicKey), record: a.record, review: hasReview ? a.review : null, payer: a.payer, reviewer }).instruction()], `case ${x.publicKey.toBase58().slice(0, 8)}… closed: ${sol(a.escrow)} SOL + rents to its payer${hasReview ? ', the review to its reviewer' : ''}`);
  }
  /* 3 */
  const findings = await all('finding');
  if (live) list('findings of closed cases', findings.length);
  else for (const x of findings) await run([await m.closeFinding().accountsPartial({ ...admin, finding: x.publicKey, case: x.account.case, payer: x.account.payer }).instruction()], `finding ${x.publicKey.toBase58().slice(0, 8)}… closed, rent to its payer`);
  /* 4 */
  const recs = await raw('FOFREC02'), bufs = await raw('FOFANS01');
  const takes = await all('take');
  if (live) { list('records never asked', recs.length); list('answer buffers', bufs.length); list('takes', takes.length); }
  else {
    for (const x of recs) await run([await m.closeStray().accountsPartial({ ...admin, account: x.pubkey, to: new PublicKey(x.account.data.subarray(40, 72)) }).instruction()], `record ${x.pubkey.toBase58().slice(0, 8)}… closed, rent to its payer`);
    for (const x of bufs) await run([await m.closeStray().accountsPartial({ ...admin, account: x.pubkey, to: new PublicKey(x.account.data.subarray(8, 40)) }).instruction()], `answer buffer ${x.pubkey.toBase58().slice(0, 8)}… closed, rent to its owner`);
    for (const x of takes) await run([await m.closeStray().accountsPartial({ ...admin, account: x.publicKey, to: x.account.clerk }).instruction()], `take ${x.publicKey.toBase58().slice(0, 8)}… closed, rent to its clerk`);
  }
  /* 5 */
  const clerks = await all('clerk');
  if (live) list('clerks (bond + earnings to their owners)', clerks.length);
  else for (const x of clerks) await run([await m.closeClerk().accountsPartial({ ...admin, clerk: x.publicKey, owner: x.account.owner }).instruction()], `clerk ${x.account.key.toBase58().slice(0, 8)}… closed: bond ${sol(x.account.bond)} + earned ${sol(x.account.unclaimed)} SOL to its owner`);
  /* 6 */
  const rolls = await all('rollPage'), tpls = await all('template'), benches = await all('bench');
  if (live) { list('roll pages', rolls.length); list('templates', tpls.length); list('benches', benches.length); }
  else for (const x of [...rolls, ...tpls, ...benches]) await run([await m.closeAdminAccount().accountsPartial({ ...admin, account: x.publicKey, dev: c.dev }).instruction()], `${x.publicKey.toBase58().slice(0, 8)}… closed, rent to the dev`);
  /* 7 */
  if (live) console.log('  close_config: the Review Fund, the treasury and the config to the dev (after the above)');
  else {
    const fund = await conn.getBalance(K.reviewFund);
    await run([await m.closeConfig().accountsPartial({ ...admin, reviewFund: K.reviewFund, treasury: K.treasury, dev: c.dev }).instruction()], `close_config: the Review Fund (${sol(fund)} SOL), the treasury and the config to the dev`);
  }
}
if (!DRY) {
  const left = registry ? (await Promise.all(registry.map(x => conn.getAccountInfo(x.pubkey, 'confirmed')))).filter(i => i && i.owner.equals(PID)) : await conn.getProgramAccounts(PID, { dataSlice: { offset: 0, length: 0 } }).catch(() => null);
  console.log(left === null ? '  (this RPC does not list program accounts: the counters in the config were zero at close_config)' : left.length ? `  WARNING: the program still owns ${left.length} account(s)` : '  the program owns no account');
}

/* 8: our service key sends what it holds to the dev */
for (const n of ['house-clerk']) {
  const f = path.join(KEYS, `${n}.json`);
  if (!fs.existsSync(f)) continue;
  const kp = loadKey(f);
  const bal = await conn.getBalance(kp.publicKey, 'confirmed');
  if (bal <= 5000) continue;
  if (DRY) { console.log(`  ${n} key: ${sol(bal)} SOL would go to the dev`); continue; }
  await makeSender(conn, kp.publicKey, { local: LOCAL, signer: kp })([SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: dev, lamports: bal - 5000 - (LOCAL ? 0 : 1000) })], `${n} key: ${sol(bal - 5000)} SOL to the dev`, { units: 1000 }).catch(e => console.log('  ' + e.message.split('\n')[0]));
}

/* 9 */
if (!has('keep-program')) {
  const auth = await authorityOf(conn, PID);
  if (auth === undefined || auth === 'closed') console.log('  program: already closed');
  else if (DRY) console.log('  program: would be closed through sol-ops (its rent back to the dev)');
  else {
    console.log(`  ${t()}  sol-ops close finding…`);
    const r = solOps('close', keyFile, url);
    console.log(r.tail);
  }
}
if (!DRY) console.log(`\n  done: ${sol((await conn.getBalance(dev, 'confirmed')) - start)} SOL back to the dev in this run\n`);
process.exit(0);
