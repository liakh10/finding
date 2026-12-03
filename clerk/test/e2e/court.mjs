// The local court for the clerk's end to end (LOCAL ONLY): the finding program's config on this part's validator (the run's key is the
// upgrade authority), the live-tested templates proposed, written, published and activated, a bench, roll page 0, a registered clerk,
// and an asker who states cases and cranks them. Keys live in <run>/keys (never printed).
import fs from 'node:fs';
import path from 'node:path';
import web3 from '@solana/web3.js';
import { FindingChain } from '../../lib/finding.mjs';
import { loadTemplate } from '../../lib/templates.mjs';
import { recordBytes, promptBytes, b58decode } from '../../lib/case.mjs';
import { jsonEscape } from '../../lib/template.mjs';
import { IdlCoder } from '../../lib/idl.mjs';
import { ROLL_KEYS_AT } from '../../lib/draw.mjs';

const { Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } = web3;
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const NO_BENCH = 65535;

export class Court {
  constructor({ run, rpc }) {
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(rpc)) throw new Error('the court runs on a local validator only');
    this.run = run;
    this.conn = new Connection(rpc, 'confirmed');
    this.fc = new FindingChain({ conn: this.conn });
    this.lab = JSON.parse(fs.readFileSync(path.join(run, 'lab.json'), 'utf8'));
  }
  key(name) {
    const f = path.join(this.run, 'keys', `${name}.json`);
    if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 }); }
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
  }
  get admin() { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(this.run, 'authority.json'), 'utf8')))); }
  async fund(kp, sol = 20) { if ((await this.conn.getBalance(kp.publicKey, 'confirmed')) < (sol * LAMPORTS_PER_SOL) / 2) await this.conn.confirmTransaction(await this.conn.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL), 'confirmed'); }
  async slot() { return BigInt(await this.conn.getSlot('confirmed')); }
  async waitSlot(s) { while ((await this.slot()) < BigInt(s)) await sleep(150); }
  send(ixs, signers, o) { return this.fc.send(ixs, signers, o); }
  ix(name, args, accounts) { return this.fc.ix(name, args, accounts); }

  /** config + lab params, templates, bench `benchId` of the given templates, roll page 0 of provider 1 */
  async setup({ templates = ['anthropic-messages-claude-haiku-5-5', 'anthropic-chat-claude-haiku-5-5'], benchId = 1, seatFee = 2_000_000n, params = {}, mode = 0, minSeats = null, name = 'Lab Bench of Two', reviewBench = NO_BENCH } = {}) {
    const fc = this.fc, admin = this.admin;
    await this.fund(admin, 100);
    let cfg = await fc.readConfig();
    if (!cfg) {
      const programData = PublicKey.findProgramAddressSync([fc.program.toBuffer()], LOADER)[0];
      await this.send([this.ix('init_config', { apostille_program: new PublicKey(this.lab.apostille_program), domain: b58decode(this.lab.domain) },
        { admin: admin.publicKey, config: fc.config, review_fund: fc.pool(1), treasury: fc.pool(2), program_data: programData, system_program: SystemProgram.programId })], [admin]);
      cfg = await fc.readConfig();
      // phases of 300 slots (~30 s here): long enough for take + call + batch + post_gap, short enough that a phase whose draw lands on a
      // tombstone of the append-only roll (FF-36) moves on quickly
      const lab = { designated_slots: 300n, reveal_slots: 300n, notice_delay: 2n, exit_slots: 2n, min_answer_slots: 2n, ...params };
      await this.send([this.ix('set_params', { params: { ...cfg.params, ...lab } }, { admin: admin.publicKey, config: fc.config })], [admin]);
      cfg = await fc.readConfig();
    }
    this.templateKeys = [];
    for (const id of templates) {
      const t = typeof id === 'string' ? loadTemplate(id) : id; // a template file id, or a built template object (lab templates)
      const hash = Buffer.from(t.template_hash, 'hex');
      const tk = fc.templatePda(hash);
      this.templateKeys.push(tk);
      let acc = await fc.readTemplate(tk);
      if (!acc) {
        const prefix = Buffer.from(t.prefix, 'utf8'), body = Buffer.concat([prefix, Buffer.from(t.suffix, 'utf8')]);
        await this.send([this.ix('propose_template', { hash, provider: t.provider_id, endpoint: t.endpoint_id, model: Buffer.from(t.model), max_tokens: t.max_tokens, prefix_len: prefix.length, body_len: body.length, locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: Buffer.from(t.close) },
          { admin: admin.publicKey, config: fc.config, template: tk, system_program: SystemProgram.programId })], [admin]);
        for (let o = 0; o < body.length; o += 800) await this.send([this.ix('write_template', { offset: o, bytes: body.subarray(o, o + 800) }, { admin: admin.publicKey, config: fc.config, template: tk })], [admin]);
        await this.send([this.ix('publish_template', {}, { admin: admin.publicKey, config: fc.config, template: tk })], [admin]);
        acc = await fc.readTemplate(tk);
      }
      if (acc.status === 1) { await this.waitSlot(BigInt(acc.active_after_slot)); await this.send([this.ix('activate_template', {}, { template: tk })], [admin]); }
    }
    const bk = fc.benchPda(benchId);
    let b = await fc.decoded('Bench', bk);
    if (!b) {
      const n = this.templateKeys.length;
      const ixn = this.ix('propose_bench', { id: benchId, name: Buffer.from(name), weights: Array(n).fill(1), fees: Array(n).fill(seatFee), min_grade: 0, mode, min_seats: minSeats ?? n, require_witnessed: false, review_bench: reviewBench },
        { admin: admin.publicKey, config: fc.config, bench: bk, system_program: SystemProgram.programId });
      ixn.keys.push(...this.templateKeys.map(k => ({ pubkey: k, isSigner: false, isWritable: true })));
      await this.send([ixn], [admin]);
      b = await fc.decoded('Bench', bk);
    }
    if (b.status === 1) { await this.waitSlot(BigInt(b.active_after_slot)); const ab = this.ix('activate_bench', {}, { bench: bk }); ab.keys.push(...b.seats.map(x => ({ pubkey: new PublicKey(x.template), isSigner: false, isWritable: false }))); await this.send([ab], [admin]); }
    if (!(await fc.info(fc.rollPda(1, 0)))) await this.send([this.ix('open_roll', { provider: 1, page: 0 }, { payer: admin.publicKey, config: fc.config, roll: fc.rollPda(1, 0), previous: null, system_program: SystemProgram.programId })], [admin]);
    this.benchId = benchId;
    return { config: await fc.readConfig(), templates: this.templateKeys.map(String), bench: bk.toBase58() };
  }

  /** the asker writes the Record and states a case; returns {case, record, prompt} */
  async ask({ asker, payer = asker, nonce, question, options, record = '', standard = 0, answerSlots = 6000n, reviewSlots = 0n, reviewBench = null }) {
    const fc = this.fc;
    await this.fund(payer, 20);
    const rec = fc.recordPda(asker.publicKey, nonce), caseKey = fc.casePda(asker.publicKey, nonce);
    const raw = recordBytes({ question, options, record });
    const prompt = promptBytes({ caseKey, question, options, record });
    const esc = jsonEscape(prompt);
    await this.send([this.ix('create_record', { nonce: BigInt(nonce), raw_len: raw.length, prompt_len: esc.length }, { payer: payer.publicKey, asker: asker.publicKey, config: fc.config, record: rec, system_program: SystemProgram.programId })], [payer, asker].filter((k, i, a) => a.findIndex(x => x.publicKey.equals(k.publicKey)) === i));
    for (let o = 0; o < raw.length; o += 800) await this.send([this.ix('write_record', { nonce: BigInt(nonce), offset: o, bytes: raw.subarray(o, o + 800) }, { asker: asker.publicKey, record: rec })], [asker]);
    // FZ-16/FF-34: the program escapes the prompt in chunks before ask (signed by the asker; at most max_bytes of record text per call)
    for (let i = 0; i < 64; i++) {
      if ((await fc.readRecord(rec)).prepared) break;
      await this.send([this.ix('prepare_record', { nonce: BigInt(nonce), max_bytes: 4096 }, { asker: asker.publicKey, record: rec })], [payer, asker].filter((k, i, a) => a.findIndex(x => x.publicKey.equals(k.publicKey)) === i), { cu: 1_400_000 });
    }
    if (!(await fc.readRecord(rec)).prepared) throw new Error('prepare_record did not finish');
    const sig = await this.send([this.ix('ask', { nonce: BigInt(nonce), bench_id: this.benchId, standard, answer_slots: BigInt(answerSlots), review_slots: BigInt(reviewSlots), callback: null },
      { payer: payer.publicKey, asker: asker.publicKey, config: fc.config, bench: fc.benchPda(this.benchId), review_bench: reviewBench === null ? null : fc.benchPda(reviewBench), record: rec, case: caseKey, finding: fc.findingPda(caseKey), review_fund: fc.pool(1), treasury: fc.pool(2), holder_token: null, slot_hashes: SLOT_HASHES, system_program: SystemProgram.programId })],
      [payer, asker].filter((k, i, a) => a.findIndex(x => x.publicKey.equals(k.publicKey)) === i), { cu: 600_000 });
    return { case: caseKey, record: rec, prompt, sig };
  }
  /** crank: assign (roll page 0 of each provider in the bench) */
  async assign(caseKey, cranker) {
    const ixn = this.ix('assign', {}, { cranker: cranker.publicKey, config: this.fc.config, case: caseKey, review: null, slot_hashes: SLOT_HASHES });
    ixn.keys.push({ pubkey: this.fc.rollPda(1, 0), isSigner: false, isWritable: false });
    const c = await this.fc.readCase(caseKey);
    await this.waitSlot(BigInt(c.ask_slot) + 3n);
    return this.send([ixn], [cranker], { cu: 400_000 });
  }
  async tally(caseKey, cranker) {
    const c = await this.fc.readCase(caseKey);
    const ixn = this.ix('tally', {}, { cranker: cranker.publicKey, config: this.fc.config, review_fund: this.fc.pool(1), case: caseKey, finding: this.fc.findingPda(caseKey), payer: c.payer });
    // R2-03: the Clerk of every taker of a still-open seat (it pays its silence)
    for (const s of c.seats) if (s.status === 0 && new PublicKey(s.taker).toBase58() !== PublicKey.default.toBase58() && BigInt(s.taken_slot) >= BigInt(s.drawn_slot)) ixn.keys.push({ pubkey: this.fc.clerkPda(new PublicKey(s.taker)), isSigner: false, isWritable: true });
    return this.send([ixn], [cranker], { cu: 400_000 });
  }
  /** crank: settle an attested seat (remaining = the committers' Clerk accounts in commit order) */
  async settleAttested(caseKey, seat, cranker) {
    const c = await this.fc.readCase(caseKey);
    const st = c.seats[seat];
    const ixn = this.ix('settle_attested', { seat }, { cranker: cranker.publicKey, config: this.fc.config, case: caseKey, review_fund: this.fc.pool(1) });
    for (let i = 0; i < st.n_commits; i++) ixn.keys.push({ pubkey: this.fc.clerkPda(new PublicKey(st.committers[i])), isSigner: false, isWritable: true });
    return this.send([ixn], [cranker], { cu: 400_000 });
  }
  /** a clerk key leaves a provider's roll (set_cap off: its entry becomes a tombstone, FF-36); a clerk that may no longer answer
   *  (a proven cheat, a low bond, exiting) is removed by anyone with prune_clerk (same remaining accounts) */
  async leaveRoll(kp, provider = 1) {
    const fc = this.fc;
    const k = await fc.readClerk(kp.publicKey);
    if (!k || k.roll_pos[provider] === 0xffffffff) return null;
    const keys = [...new Set([fc.rollPda(provider, 0), fc.rollPda(provider, Math.floor(k.roll_pos[provider] / 256))].map(String))].map(x => ({ pubkey: new PublicKey(x), isSigner: false, isWritable: true }));
    const ixn = this.ix('set_cap', { provider, on: false }, { key: kp.publicKey, config: fc.config, clerk: fc.clerkPda(kp.publicKey) });
    ixn.keys.push(...keys);
    try { return await this.send([ixn], [kp]); } catch (e) {
      if (!fc.has('prune_clerk')) throw e;
      const px = this.ix('prune_clerk', { provider }, { config: fc.config, clerk: fc.clerkPda(kp.publicKey) });
      px.keys.push(...keys);
      return this.send([px], [this.admin]);
    }
  }
  /** the keys on a provider's roll (page 0) */
  async roll(provider = 1) {
    const a = await this.fc.info(this.fc.rollPda(provider, 0));
    if (!a) return [];
    const d = Buffer.from(a.data), total = d.readUInt32LE(16);
    // append-only (FF-36): a left clerk is a tombstone (the zero key); only live entries are listed
    return Array.from({ length: Math.min(total, 256) }, (_, i) => new PublicKey(d.subarray(ROLL_KEYS_AT + 32 * i, ROLL_KEYS_AT + 32 * (i + 1))).toBase58()).filter(k => k !== PublicKey.default.toBase58());
  }
  /** anyone sends a tallied, still provisional finding to the Full Court (deposit = the court's seat fees + the stake + two cranks) */
  async requestReview(caseKey, reviewer) {
    const fc = this.fc, c = await fc.readCase(caseKey);
    return this.send([this.ix('request_review', {}, { reviewer: reviewer.publicKey, config: fc.config, case: caseKey, finding: fc.findingPda(caseKey), court_bench: fc.benchPda(c.review_bench), review: fc.reviewPda(caseKey), slot_hashes: SLOT_HASHES, system_program: SystemProgram.programId })], [reviewer], { cu: 400_000 });
  }
  /** the example consumer (program/programs/finding-consumer): a bounty whose PDA states a case by CPI with a callback to on_finding */
  async consumerAsk({ creator, id, benchId, question, options, record = '', answerSlots = 6000n }) {
    const fc = this.fc;
    const cidl = JSON.parse(fs.readFileSync(process.env.FOF_CONSUMER_IDL || new URL('../../../program/idl/finding_consumer.json', import.meta.url), 'utf8'));
    const cc = new IdlCoder(cidl), CID = new PublicKey(cidl.address);
    const cix = (name, args, accounts) => { const { data, keys } = cc.instruction(name, args, accounts); return new web3.TransactionInstruction({ programId: CID, data: Buffer.from(data), keys: keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }); };
    const idb = Buffer.alloc(8); idb.writeBigUInt64LE(BigInt(id));
    const bounty = PublicKey.findProgramAddressSync([Buffer.from('bounty'), creator.publicKey.toBuffer(), idb], CID)[0];
    const rec = fc.recordPda(bounty, id), caseKey = fc.casePda(bounty, id);
    const raw = recordBytes({ question, options, record }), esc = jsonEscape(promptBytes({ caseKey, question, options, record }));
    const common = { creator: creator.publicKey, bounty, config: fc.config, record: rec, finding_program: fc.program, system_program: SystemProgram.programId };
    await this.send([cix('open_bounty', { id: BigInt(id), hunter: creator.publicKey, pay_option: 0, lamports: 10_000_000n, raw_len: raw.length, prompt_len: esc.length }, common)], [creator]);
    for (let o = 0; o < raw.length; o += 800) await this.send([cix('write', { offset: o, bytes: raw.subarray(o, o + 800) }, common)], [creator]);
    for (let i = 0; i < 64 && !(await fc.readRecord(rec)).prepared; i++) await this.send([cix('prepare', { max_bytes: 4096 }, common)], [creator], { cu: 1_400_000 });
    const sig = await this.send([cix('ask', { bench_id: benchId, standard: 0, answer_slots: BigInt(answerSlots), review_slots: 0n, with_callback: true },
      { ...common, bench: fc.benchPda(benchId), case: caseKey, finding: fc.findingPda(caseKey), review_fund: fc.pool(1), treasury: fc.pool(2), slot_hashes: SLOT_HASHES })], [creator], { cu: 1_000_000 });
    return { case: caseKey, bounty, consumer: CID, sig };
  }
  finding(caseKey) { return this.fc.decoded('Finding', this.fc.findingPda(caseKey)); }
  async events(sig) { let t = null; for (let i = 0; i < 20 && !t; i++) { t = await this.fc.tx(sig).catch(() => null); if (!t) await sleep(250); } return this.fc.eventsOf(t); }
}
