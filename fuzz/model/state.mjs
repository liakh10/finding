// The money and lifecycle model of Finding of Fact, written from SPEC §4-§7 and CONTRACT §5-§7 notes (never from the program's code).
// Every program-owned account is a ledger entry with its rent; every operation moves lamports with mv(), which refuses to go below
// zero. Where CONTRACT §7 is still silent the model takes one reading, named A-NN in INVARIANTS.md, so the chain driver can compare
// account by account once the program fixes §7; a reading that differs from the program is a BOARD line, not a silent change here.
//
// Two rule switches model the cherry-pick design space (FZ-01):
//   rules.salt  'public'    salt = sha256(FOF-SALT-1 ‖ case ‖ seat ‖ clerk)  (CONTRACT §5 draft: anyone can compute it at assign)
//               'committed' the clerk commits h(secret) on chain before its call and the salt includes the secret (revealed at post)
//   rules.cheat 'response'  an earlier receipt with a different response commit proves a cheat (CONTRACT §5 draft)
//               'letter'    the program's evidence rule (vectors, FF-03): bit5 clear and another readable letter, or streamed
// Economics follow the program's vectors (finding bond, crank reserve 2 (+1 callback), slash = bond × cheat_bps, overturn paid from
// the asker's finding bond then from this case's own fund inflow, upheld stake × upheld_clerk_bps to the bench's clerks).
import { tally, STANDARD, GRADE, NONE } from './tally.mjs';
import { caseFees, reward as rewardOf, cheat as cheatOf, overturn as overturnOf, split } from './fees.mjs';

export const SOL = 1_000_000_000n;
export const DEFAULT_PARAMS = {
  court_fee_bps: 1000n, review_fund_share_bps: 6000n, holder_threshold: 1_000_000n * 1_000_000n, crank_fee: 20_000n,
  clerk_bond_sealed: SOL / 10n, clerk_bond_attested: SOL / 2n, designated_slots: 300n, answer_min: 300n, answer_max: 216_000n,
  review_max: 216_000n, exit_slots: 9_000n, cheat_bps: 5000n, cheat_cap: SOL, miss_bps: 1000n, stake_min: SOL / 20n,
  reward_fund_bps: 200n, reward_bps: 200n, reward_court_mult: 20n, reward_cap: SOL, max_seats: 9, upheld_clerk_bps: 5000n, review_stake_min: SOL / 20n, review_stake_mult_bps: 20_000n,
};
export const CAPS = { court_fee_bps: 2000n, crank_fee: 100_000n, review_fund_share_bps: 10_000n, cheat_bps: 10_000n, miss_bps: 10_000n };
export const FLOORS = { clerk_bond_sealed: SOL / 10n, clerk_bond_attested: SOL / 2n, exit_slots: 9_000n };
export const RENT = { config: 2_500_000n, pool: 890_880n, clerk: 1_600_000n, roll: 0n, record: 3_000_000n, case: 4_000_000n, finding: 1_500_000n, review: 3_500_000n, buffer: 1_000_000n };
export const CRANKS_PER_CASE = 2n; // program vectors: crank reserve = 2 × crank_fee (+1 with a callback); the model pays assign and tally
export const CRANKS_PER_REVIEW = 2n;
const ATT = GRADE.attested;

export class Refused extends Error { constructor(code) { super(code); this.code = code; } }
const need = (c, code) => { if (!c) throw new Refused(code); };
const maxb = (...a) => a.reduce((x, y) => (y > x ? y : x)), minb = (...a) => a.reduce((x, y) => (y < x ? y : x));

export class World {
  constructor({ params = {}, rules = {}, benches } = {}) {
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.rules = { salt: 'public', cheat: 'response', exitAfterLastPost: true, postWhileExiting: false, redraw: false, ...rules };
    this.slot = 1000n;
    this.wallets = new Map(); this.minted = 0n;
    this.acc = new Map(); // name → {lamports, rent, rentTo, kind}
    this.paused = false;
    this.clerks = new Map(); this.rolls = new Map();
    this.cases = new Map(); this.log = []; this.notaryPos = new Map(); this.receiptSeq = 0;
    this.saltCommits = new Map();
    this.stats = { toClerks: 0n, fundIn: 0n, fundOut: 0n, treasuryIn: 0n, treasuryOut: 0n, refunds: 0n, crankPaid: 0n, slashed: 0n, toProvers: 0n, rewards: 0n, overturned: 0, upheld: 0, cheats: 0, honestSlashed: 0n, closedAccounts: 0 };
    this.benches = benches || defaultBenches();
    this.admin = 'admin'; this.dev = 'dev';
    this.fund(this.admin, 10n * SOL);
    this.open('config', RENT.config, this.admin, 'config');
    this.open('treasury', RENT.pool, this.admin, 'pool');
    this.open('fund', RENT.pool, this.admin, 'pool');
  }

  /* ---------------------------------------------------------------- ledger */
  fund(w, l) { this.wallets.set(w, (this.wallets.get(w) || 0n) + l); this.minted += l; }
  bal(ref) { return ref.startsWith('w:') ? this.wallets.get(ref.slice(2)) || 0n : this.acc.get(ref)?.lamports ?? 0n; }
  mv(from, to, l) {
    if (l < 0n) throw Error(`negative move ${from}→${to}`);
    if (l === 0n) return;
    const take = ref => {
      if (ref.startsWith('w:')) { const w = ref.slice(2), v = this.wallets.get(w) || 0n; need(v >= l, 'InsufficientFunds'); this.wallets.set(w, v - l); }
      else { const a = this.acc.get(ref); if (!a) throw Error('no account ' + ref); if (a.lamports - l < a.rent) throw Error(`model bug: ${ref} below rent`); a.lamports -= l; }
    };
    const give = ref => {
      if (ref.startsWith('w:')) this.wallets.set(ref.slice(2), (this.wallets.get(ref.slice(2)) || 0n) + l);
      else { const a = this.acc.get(ref); if (!a) throw Error('no account ' + ref); a.lamports += l; }
    };
    take(from); give(to);
  }
  open(name, rent, payer, kind) { if (this.acc.has(name)) throw new Refused('AccountExists'); const v = this.wallets.get(payer) || 0n; need(v >= rent, 'InsufficientFunds'); this.wallets.set(payer, v - rent); this.acc.set(name, { lamports: rent, rent, rentTo: payer, kind }); }
  close(name, restTo) {
    const a = this.acc.get(name); if (!a) throw Error('no account ' + name);
    if (a.lamports > a.rent) this.wallets.set(restTo, (this.wallets.get(restTo) || 0n) + (a.lamports - a.rent));
    this.wallets.set(a.rentTo, (this.wallets.get(a.rentTo) || 0n) + a.rent);
    this.acc.delete(name); this.stats.closedAccounts++;
  }
  /** run fn atomically: a refusal leaves the world exactly as it was (invariant L4) */
  tx(fn) {
    const snap = this.snapshot();
    try { const r = fn(); return { ok: true, ...(r || {}) }; }
    catch (e) { if (!(e instanceof Refused)) throw e; this.restore(snap); return { ok: false, err: e.code }; }
  }
  snapshot() { return structuredClone({ w: this.wallets, a: this.acc, c: this.clerks, r: this.rolls, k: this.cases, l: this.log, n: this.notaryPos, s: this.stats, p: this.params, z: this.paused, q: this.receiptSeq, sc: this.saltCommits, m: this.minted }); }
  // a refusal restores in place, so every object a caller holds (a case, a seat) stays the live one
  restore(s) { this.wallets = s.w; this.acc = s.a; this.rolls = s.r; this.log = s.l; this.notaryPos = s.n; this.stats = s.s; this.params = s.p; this.paused = s.z; this.receiptSeq = s.q; this.saltCommits = s.sc; this.minted = s.m; restoreMap(this.cases, s.k); restoreMap(this.clerks, s.c); }
  advance(n) { this.slot += BigInt(n); }

  /* ---------------------------------------------------------------- governance */
  setParams(by, p) {
    return this.tx(() => {
      need(by === this.admin, 'NotAdmin');
      for (const [k, v] of Object.entries(p)) {
        if (CAPS[k] !== undefined) need(v <= CAPS[k], 'AboveCap');
        if (FLOORS[k] !== undefined) need(v >= FLOORS[k], 'BelowFloor');
      }
      Object.assign(this.params, p);
    });
  }
  setPaused(by, v) { return this.tx(() => { need(by === this.admin, 'NotAdmin'); this.paused = v; }); }
  withdrawTreasury(by, l) {
    return this.tx(() => {
      need(by === this.admin, 'NotAdmin');
      need(this.bal('treasury') - RENT.pool >= l, 'InsufficientFunds');
      this.mv('treasury', 'w:' + this.dev, l); this.stats.treasuryOut += l;
    });
  }

  /* ---------------------------------------------------------------- clerks */
  registerClerk(owner, key, bond, caps, o = {}) {
    return this.tx(() => {
      need(!this.clerks.has(key), 'ClerkExists');
      const min = o.attested ? this.params.clerk_bond_attested : this.params.clerk_bond_sealed;
      need(bond >= min, 'BondTooSmall');
      this.open('clerk:' + key, RENT.clerk, owner, 'clerk');
      this.mv('w:' + owner, 'clerk:' + key, bond);
      this.clerks.set(key, { owner, bond, earned: 0n, caps: [...caps], status: 'active', exitAfter: 0n, lastPost: 0n, pending: 0, cheats: 0, honest: !!o.honest, attested: !!o.attested });
      for (const p of caps) this.rollAdd(p, key);
    });
  }
  // FF-36 (program 6daea6d): rolls are append-only; a leave leaves a tombstone (null) in place and nothing moves
  rollAdd(p, key) { const r = this.rolls.get(p) || []; if (!r.includes(key)) r.push(key); this.rolls.set(p, r); }
  rollDel(p, key) { const r = this.rolls.get(p) || []; const i = r.indexOf(key); if (i >= 0) r[i] = null; }
  live(p) { return (this.rolls.get(p) || []).filter(Boolean); }
  setCaps(owner, key, caps) {
    return this.tx(() => {
      const c = this.clerks.get(key); need(c && c.owner === owner, 'NotOwner'); need(c.status === 'active', 'NotActive');
      for (const p of c.caps) this.rollDel(p, key);
      c.caps = [...caps]; for (const p of caps) this.rollAdd(p, key);
    });
  }
  requestExit(owner, key) {
    return this.tx(() => {
      const c = this.clerks.get(key); need(c && c.owner === owner, 'NotOwner'); need(c.status === 'active', 'NotActive');
      for (const p of c.caps) this.rollDel(p, key);
      c.status = 'exiting';
      c.exitAfter = this.slot + this.params.exit_slots;
      if (this.rules.exitAfterLastPost) c.exitAfter = maxb(c.exitAfter, c.lastPost + this.params.exit_slots);
    });
  }
  exitClerk(owner, key) {
    return this.tx(() => {
      const c = this.clerks.get(key); need(c && c.owner === owner, 'NotOwner');
      need(c.status === 'exiting' || c.status === 'cheated', 'NotExiting');
      need(this.slot > c.exitAfter, 'ExitTooSoon');
      need(c.pending === 0, 'SeatsUnpaid'); // A-08: a clerk with counted seats not yet paid keeps its account
      this.close('clerk:' + key, owner); // bond + earned + rent → owner
      c.status = 'gone'; c.bond = 0n; c.earned = 0n;
    });
  }
  /** FZ-17 (program 50a54b2): an active clerk adds to its bond */
  topUpBond(owner, key, amount) {
    return this.tx(() => {
      const c = this.clerks.get(key); need(c && c.owner === owner, 'NotOwner'); need(c.status === 'active' && amount > 0n, 'ClerkState');
      this.mv('w:' + owner, 'clerk:' + key, amount); c.bond += amount;
    });
  }
  claimClerk(owner, key) {
    return this.tx(() => {
      const c = this.clerks.get(key); need(c && c.owner === owner, 'NotOwner'); need(c.status !== 'gone', 'Gone'); need(c.earned > 0n, 'NothingToClaim');
      this.mv('clerk:' + key, 'w:' + owner, c.earned); c.earned = 0n;
    });
  }

  /* ---------------------------------------------------------------- cases */
  bench(id) { const b = this.benches[id]; if (!b) throw new Refused('NoBench'); return b; }
  ask(asker, payer, nonce, benchId, standard, nOptions, o = {}) {
    return this.tx(() => {
      need(!this.paused, 'Paused');
      const b = this.bench(benchId);
      need(nOptions >= 2 && nOptions <= 6, 'BadOptionCount');
      const answer = BigInt(o.answerSlots ?? 1500), review = BigInt(o.reviewSlots ?? 9000);
      need(answer >= this.params.answer_min && answer <= this.params.answer_max, 'BadWindow');
      need(review >= 0n && review <= this.params.review_max, 'BadWindow');
      need(b.seats.length <= this.params.max_seats, 'TooManySeats');
      const id = `${asker}/${nonce}`;
      need(!this.cases.has(id), 'CaseExists');
      const seatFees = b.seats.reduce((s, x) => s + x.fee, 0n);
      const courtFees = review > 0n && this.benches[b.reviewBench] ? this.benches[b.reviewBench].seats.reduce((s, x) => s + x.fee, 0n) : 0n;
      const F = caseFees(this.params, seatFees, { holder: o.holder, callback: o.callback, reviewSlots: Number(review), courtFees });
      const court = F.court_fee;
      const cranks = CRANKS_PER_CASE + (o.callback ? 1n : 0n);
      const crankReserve = F.crank_reserve;
      this.open('record:' + id, RENT.record, asker, 'record');
      this.open('case:' + id, RENT.case, payer, 'case');
      this.mv('w:' + payer, 'case:' + id, seatFees + crankReserve + F.finding_bond);
      const toFund = F.to_review_fund;
      this.mv('w:' + payer, 'fund', toFund); this.stats.fundIn += toFund;
      this.mv('w:' + payer, 'treasury', court - toFund); this.stats.treasuryIn += court - toFund;
      const c = {
        id, asker, payer, benchId, standard, nOptions, askSlot: this.slot, answerEnd: this.slot + answer, reviewSlots: review,
        seatFees, court, toFund, bondHeld: F.finding_bond, crankLeft: crankReserve, cranksLeft: cranks, status: 'open', finding: null, finalAfter: null, review: null,
        panel: this.newPanel(b, this.slot + answer, false), paidOut: false, truth: o.truth, callback: !!o.callback, closed: false,
      };
      this.cases.set(id, c);
      return { id };
    });
  }
  newPanel(b, answerEnd, court) {
    return { court, mode: b.mode, minGrade: b.minGrade, minSeats: b.minSeats, answerEnd, designatedUntil: null, assigned: false,
      seats: b.seats.map(s => ({ provider: s.provider, weight: s.weight, fee: s.fee, template: s.template, designated: null, status: 'open', clerk: null, letter: null, grade: null, receipt: null, postSlot: null, att: b.mode === 'attested' ? { clerks: [], commits: {}, reveals: {}, third: false } : null })) };
  }
  payCrank(c, cranker, holder = c) {
    if (holder.cranksLeft > 0n && holder.crankLeft >= this.params.crank_fee) {
      const from = holder === c ? 'case:' + c.id : 'review:' + c.id;
      const f = minb(this.params.crank_fee, holder.crankLeft);
      this.mv(from, 'w:' + cranker, f); holder.crankLeft -= f; holder.cranksLeft -= 1n; this.stats.crankPaid += f;
    }
  }
  /** crank: draw each seat's clerk from its provider roll with a slot-hash-like seed (the model uses a counter) */
  assign(cranker, id, court = false, seed = 0) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview'); need(!panel.assigned, 'AlreadyAssigned');
      need(this.slot >= (court ? c.review.slot : c.askSlot) + 2n, 'TooSoon');
      panel.seats.forEach((s, i) => {
        const roll = this.rolls.get(s.provider) || []; // a draw over the whole roll: a tombstone designates nobody this phase
        if (panel.mode === 'attested') {
          const pick = pickDistinct(roll.filter(k => k && this.clerks.get(k).bond >= this.params.clerk_bond_attested), 2, seed + i);
          s.att.clerks = pick; s.designated = pick[0] ?? null;
        } else { s.designated = roll.length ? roll[(seed * 31 + i * 7) % roll.length] : null; if (roll.length && !s.designated) s.nobody = true; }
      });
      panel.assigned = true; panel.designatedUntil = this.slot + this.params.designated_slots;
      this.payCrank(c, cranker, court ? c.review : c);
    });
  }
  isBenchClerkSameModel() { return false; }

  /** A2-02: the designated clerk takes a seat (its commitment); the model records the taker and its slot */
  takeSeat(owner, id, court, seat, clerk) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel && panel.assigned, 'NotAssigned');
      const s = panel.seats[seat]; need(s && s.status === 'open', 'SeatClosed');
      const k = this.clerks.get(clerk); need(k && k.owner === owner && k.status === 'active', 'ClerkNotActive');
      need(s.designated === clerk && this.slot < (s.drawnSlot ?? panel.designatedUntil - this.params.designated_slots) + this.params.designated_slots, 'NotDesignated');
      need(this.slot + LATE_TAKE <= panel.answerEnd, 'WindowOver');
      need(!(s.takers || []).includes(clerk), 'AlreadyTaken');
      (s.takers ||= []).push(clerk); s.taker = clerk; s.takerKey = clerk; s.takenSlot = this.slot;
      k.lastPost = maxb(k.lastPost, this.slot); // a take locks the bond like an answer
    });
  }
  /** R2-02/R3-04/R4-04: the taker gives the seat back (an answer that cannot count, or a notary that refused): no receipt, no penalty;
   *  step 1 frees the seat and that Take never posts, but the salt stays secret until revealRelease (step 2) */
  releaseSeat(owner, id, court, seat, clerk) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview');
      const s = panel.seats[seat]; need(s && s.status === 'open', 'SeatState');
      const k = this.clerks.get(clerk); need(k && k.owner === owner, 'NotOwner');
      need((s.takers || []).includes(clerk) && !(s.released || []).includes(clerk), 'WrongAccount');
      (s.released ||= []).push(clerk); (s.releasedSlot ||= {})[clerk] = this.slot; if (s.taker === clerk) s.taker = null;
      (s.releaseFee ||= {})[clerk] = s.fee;
    });
  }
  /** R4-04 step 2: the salt is revealed from releasedSlot + EVIDENCE_GAP until RELEASE_REVEAL slots later */
  revealRelease(owner, id, court, seat, clerk) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview');
      const s = panel.seats[seat]; const k = this.clerks.get(clerk); need(k && k.owner === owner, 'NotOwner');
      need(s && (s.released || []).includes(clerk) && !(s.revealedRelease || []).includes(clerk) && !(s.chargedRelease || []).includes(clerk), 'ReleaseState');
      const r0 = s.releasedSlot[clerk];
      need(this.slot >= r0 + EVIDENCE_GAP, 'TooEarly');
      need(this.slot <= r0 + EVIDENCE_GAP + RELEASE_REVEAL, 'WindowOver');
      (s.revealedRelease ||= []).push(clerk);
      const sc = this.saltCommits.get(`${id}|${court ? 1 : 0}|${seat}|${clerk}`); if (sc) sc.revealed = true;
    });
  }
  /** R4-04/R5-02: anyone, once the reveal window passed with no reveal: the clerk pays bond × cheat_bps + max(bond × miss_bps, the
   *  seat fee), at most its bond, and is barred like a proven drop */
  chargeRelease(cranker, id, court, seat, clerk) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview');
      const s = panel.seats[seat];
      need(s && (s.released || []).includes(clerk) && !(s.revealedRelease || []).includes(clerk) && !(s.chargedRelease || []).includes(clerk), 'ReleaseState');
      need(this.slot > s.releasedSlot[clerk] + EVIDENCE_GAP + RELEASE_REVEAL, 'TooEarly');
      const k = this.clerks.get(clerk); need(k && k.status !== 'gone', 'WrongClerk');
      let m = (k.bond * this.params.miss_bps) / 10_000n; const fee = s.releaseFee?.[clerk] ?? s.fee; if (fee > m) m = fee; m += (k.bond * this.params.cheat_bps) / 10_000n; if (m > k.bond) m = k.bond;
      this.mv('clerk:' + clerk, 'fund', m); k.bond -= m; this.stats.fundIn += m; k.cheats++; this.stats.cheats++;
      if (k.status === 'active') { for (const p of k.caps) this.rollDel(p, clerk); k.status = 'cheated'; }
      if (k.honest) this.stats.honestMissed = (this.stats.honestMissed || 0) + 1;
      (s.chargedRelease ||= []).push(clerk);
      return { charged: m };
    });
  }
  /** R3-01/FF-37/R4-04: anyone shows a sealed answer under a released and revealed commit, started at or before the release, that the
   *  answer check reads (its bytes: only who holds them), or any streamed one: cheat_bps of the bond, the prover half (cap), the clerk
   *  banned. An unreadable 200 or an upstream error proves nothing. */
  proveReleased(prover, id, court, seat, clerk, receiptId) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview');
      const s = panel.seats[seat]; need(s && (s.released || []).includes(clerk) && (s.revealedRelease || []).includes(clerk) && !(s.provenReleased || []).includes(clerk), 'NotACherryPick');
      const x = this.receipt(receiptId); need(x && this.slot >= x.beforeSlot && x.rq === this.ownRequestCommit(id, court, seat, clerk), 'NotACherryPick');
      need(x.afterSlot <= s.releasedSlot[clerk] && !x.error, 'NotACherryPick');
      const bytesKnown = x.published || this.clerks.get(x.caller)?.owner === prover || x.caller === prover || (o_holders.get(x.id) || []).includes(prover);
      need(x.streamed || (bytesKnown && x.letter !== null), 'NotACherryPick');
      const k = this.clerks.get(clerk);
      const { slash, to_prover: toProver } = cheatOf(this.params, k.bond);
      this.mv('clerk:' + clerk, 'w:' + prover, toProver); this.mv('clerk:' + clerk, 'fund', slash - toProver); k.bond -= slash; k.cheats++;
      this.stats.fundIn += slash - toProver; this.stats.cheats++;
      if (k.honest) this.stats.honestSlashed += slash;
      if (k.status === 'active') { for (const p of k.caps) this.rollDel(p, clerk); k.status = 'cheated'; }
      (s.provenReleased ||= []).push(clerk);
      return { slash, toProver };
    });
  }
  /** R2-03: a seat still held by its phase taker at the tally: the taker pays max(bond × miss_bps, the seat fee), at most its bond */
  chargeSilentTakers(panel) {
    let charged = 0n;
    for (const s of panel.seats) {
      if (s.status !== 'open' || !s.taker) continue;
      const k = this.clerks.get(s.taker); s.taker = null;
      if (!k || k.status === 'gone') continue;
      let m = (k.bond * this.params.miss_bps) / 10_000n; if (s.fee > m) m = s.fee; if (m > k.bond) m = k.bond;
      this.mv('clerk:' + s.takerKey, 'fund', m); k.bond -= m; this.stats.fundIn += m; charged += m;
      if (k.honest) this.stats.honestMissed = (this.stats.honestMissed || 0) + 1;
    }
    return charged;
  }

  /** A2-01/A2-02/FF-35: once a phase ended with the seat open, anyone moves it to a newly drawn clerk; the phase's taker that posted
   *  nothing pays miss_bps of its bond to the fund, but only after take + LATE_TAKE (the honest window a post needs) */
  redesignate(cranker, id, court, seat, nextClerk) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel && panel.assigned, 'NotAssigned');
      const s = panel.seats[seat]; need(s && s.status === 'open', 'SeatClosed');
      need(this.slot <= panel.answerEnd, 'WindowOver');
      const drawn = s.drawnSlot ?? panel.designatedUntil - this.params.designated_slots;
      need(this.slot >= drawn + this.params.designated_slots, 'TooEarly');
      const takenNow = s.taker && s.takenSlot >= drawn;
      need(!takenNow || this.slot >= s.takenSlot + LATE_TAKE, 'TooEarly');
      let toFund = 0n;
      if (takenNow) {
        const k = this.clerks.get(s.taker);
        if (k && k.status !== 'gone') { toFund = (k.bond * this.params.miss_bps) / 10_000n; if (s.fee > toFund) toFund = s.fee; if (toFund > k.bond) toFund = k.bond; this.mv('clerk:' + s.taker, 'fund', toFund); k.bond -= toFund; this.stats.fundIn += toFund; if (k.honest) this.stats.honestMissed = (this.stats.honestMissed || 0) + 1; }
        s.taker = null;
      }
      s.designated = nextClerk ?? null; s.drawnSlot = this.slot; s.phase = (s.phase || 0) + 1;
      return { toFund };
    });
  }

  /* ---------------------------------------------------------------- Apostille (model): calls, receipts, the public log */
  /** the request commit of (case, seat, clerk) as the world can compute it; null while the salt is secret (rules.salt 'committed') */
  publicRequestCommit(id, court, seat, clerk) {
    const k = `${id}|${court ? 1 : 0}|${seat}|${clerk}`;
    if (this.rules.salt === 'public') return 'rq:' + k;
    const sc = this.saltCommits.get(k);
    return sc && sc.revealed ? 'rq:' + k + '|' + sc.secret : null;
  }
  ownRequestCommit(id, court, seat, clerk) {
    const k = `${id}|${court ? 1 : 0}|${seat}|${clerk}`;
    if (this.rules.salt === 'public') return 'rq:' + k;
    const sc = this.saltCommits.get(k); return sc ? 'rq:' + k + '|' + sc.secret : null;
  }
  commitSalt(owner, id, court, seat, clerk, secret) {
    return this.tx(() => {
      need(this.rules.salt === 'committed', 'NotUsed');
      const c = this.clerks.get(clerk); need(c && c.owner === owner, 'NotOwner');
      const k = `${id}|${court ? 1 : 0}|${seat}|${clerk}`; need(!this.saltCommits.has(k), 'AlreadyCommitted');
      this.saltCommits.set(k, { secret, revealed: false, slot: this.slot });
    });
  }
  /** a call through notary n under request commit rq: a fresh response commit every time (the provider's id differs per call) */
  call(caller, n, rq, letter, o = {}) {
    const pos = (this.notaryPos.get(n) || 0) + 1; this.notaryPos.set(n, pos);
    const r = { id: ++this.receiptSeq, notary: n, pos, caller, rq, resp: 'rs:' + this.receiptSeq, letter: o.error ? null : letter, error: !!o.error, streamed: !!o.streamed, published: !!o.published,
      grade: o.grade ?? GRADE.A, afterSlot: this.slot, beforeSlot: this.slot + BigInt(o.delay ?? 3), tab: o.tab ?? caller };
    this.log.push(r); return r;
  }
  receipt(id) { return this.log.find(r => r.id === id); }
  /** CONTRACT §5 order: notary log position on the same notary, else the posted slot */
  static earlier(x, y) { return (x.notary === y.notary && x.pos < y.pos) || x.beforeSlot < y.beforeSlot; }

  /* ---------------------------------------------------------------- sealed seats */
  post(poster, id, seat, clerk, receiptId, court = false) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel && panel.mode !== 'attested', 'NotSealed');
      need(panel.assigned, 'NotAssigned');
      const s = panel.seats[seat]; need(s, 'NoSeat'); need(s.status === 'open', 'SeatClosed');
      need(this.slot <= panel.answerEnd, 'WindowClosed');
      need(court ? c.review.status === 'open' : c.status === 'open', 'CaseNotOpen');
      const k = this.clerks.get(clerk); need(k && k.owner === poster, 'NotClerkOwner');
      need(k.status === 'active' || (this.rules.postWhileExiting && k.status === 'exiting'), 'ClerkNotActive');
      need(k.caps.includes(s.provider), 'NoCapability');
      if (s.designated && this.slot <= panel.designatedUntil) need(s.designated === clerk, 'NotDesignated');
      const r = this.receipt(receiptId); need(r, 'VerifyFailed'); need(this.slot >= r.beforeSlot, 'VerifyFailed'); // batched on chain
      need(r.grade >= panel.minGrade, 'GradeTooLow'); need(!r.error, 'UpstreamError'); need(!r.streamed, 'Streamed');
      need(r.rq === this.ownRequestCommit(id, court, seat, clerk), 'RequestMismatch');
      need(!(s.released || []).includes(clerk), 'Released');
      need(r.letter !== null && r.letter < c.nOptions, 'BadLetter');
      Object.assign(s, { status: 'answered', clerk, letter: r.letter, grade: r.grade, receipt: r.id, postSlot: this.slot, taker: null });
      k.lastPost = this.slot; k.pending++;
      const sc = this.saltCommits.get(`${id}|${court ? 1 : 0}|${seat}|${clerk}`); if (sc) sc.revealed = true;
    });
  }

  /* ---------------------------------------------------------------- cherry-pick proof */
  proveCherryPick(prover, id, seat, receiptId, court = false) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview');
      const s = panel.seats[seat]; need(s && s.status === 'answered', 'SeatNotAnswered'); need(s.receipt !== null, 'NotSealed');
      const counted = this.receipt(s.receipt), x = this.receipt(receiptId);
      need(x && this.slot >= x.beforeSlot, 'VerifyFailed');
      need(x.rq === counted.rq, 'OtherRequest');
      // the letter of an earlier answer is evidence only with its response bytes: the caller has them, anyone else only if published
      const bytesKnown = x.published || this.clerks.get(x.caller)?.owner === prover || x.caller === prover;
      if (this.rules.cheat === 'letter') need(!x.error && (x.streamed || (bytesKnown && x.letter !== null && x.letter !== counted.letter)), 'NotEvidence');
      else need(x.resp !== counted.resp, 'SameResponse');
      need(World.earlier(x, counted), 'NotEarlier');
      const k = this.clerks.get(s.clerk);
      s.status = 'void'; k.pending--; k.cheats++; this.stats.cheats++;
      const { slash: forfeited, to_prover: toProver } = cheatOf(this.params, k.bond);
      this.mv('clerk:' + s.clerk, 'w:' + prover, toProver); this.mv('clerk:' + s.clerk, 'fund', forfeited - toProver);
      this.stats.fundIn += forfeited - toProver; this.stats.toProvers += toProver; this.stats.slashed += forfeited;
      if (k.honest) this.stats.honestSlashed += forfeited;
      k.bond -= forfeited;
      if (k.status === 'active') { for (const p of k.caps) this.rollDel(p, s.clerk); }
      // E1: the slash leaves (1 − cheat_bps) of the bond; the clerk still waits exit_slots after its last post, so its other seats stay provable
      if (k.status !== 'gone') { k.status = 'cheated'; k.exitAfter = maxb(k.exitAfter, this.slot, k.lastPost + this.params.exit_slots); }
      return { toProver, toFund: forfeited - toProver };
    });
  }

  voidRedraw(prover, id, seat, receiptId, court = false) {
    return this.tx(() => {
      need(this.rules.redraw, 'NotUsed');
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel, 'NoReview');
      const s = panel.seats[seat]; need(s && s.status === 'answered' && s.receipt !== null, 'SeatNotAnswered');
      const counted = this.receipt(s.receipt), x = this.receipt(receiptId);
      need(x && this.slot >= x.beforeSlot, 'VerifyFailed'); need(x.rq === counted.rq, 'OtherRequest');
      need(!x.error && !x.streamed && x.resp !== counted.resp, 'NotRedraw');
      // FF-23: the evidence call started before the post made the salt public (honest notaries date their receipts)
      need(x.afterSlot < s.postSlot, 'NotEarlier');
      // FF-30 (program c2c8f8f): a redraw costs miss_bps of the clerk's bond, all to the Review Fund
      // A2-03 (program 893ac1b): the prover takes half of it, so hunting redraws pays for its fees; the rest to the fund
      const k = this.clerks.get(s.clerk);
      const m = (k.bond * this.params.miss_bps) / 10_000n, toProver = m / 2n;
      this.mv('clerk:' + s.clerk, 'w:' + prover, toProver); this.mv('clerk:' + s.clerk, 'fund', m - toProver); k.bond -= m; this.stats.fundIn += m - toProver;
      if (k.honest) this.stats.honestRedrawn = (this.stats.honestRedrawn || 0) + 1;
      s.status = 'void'; s.redrawn = true; k.pending--; this.stats.redrawn = (this.stats.redrawn || 0) + 1;
      return { toFund: m - toProver, toProver, slash: m };
    });
  }

  /* ---------------------------------------------------------------- attested seats (§6) */
  commitAttested(owner, id, seat, clerk, commit, court = false) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel && panel.mode === 'attested' && panel.assigned, 'NotAttested');
      const s = panel.seats[seat]; need(s && s.status === 'open', 'SeatClosed');
      const k = this.clerks.get(clerk); need(k && k.owner === owner && k.status === 'active', 'ClerkNotActive');
      need(s.att.clerks.includes(clerk), 'NotDrawn');
      need(this.slot <= seatEnd(panel, s), 'WindowClosed');
      need(!(clerk in s.att.commits), 'AlreadyCommitted');
      s.att.commits[clerk] = commit; k.lastPost = this.slot;
    });
  }
  revealAttested(owner, id, seat, clerk, letter, nonce, court = false) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel && panel.mode === 'attested', 'NotAttested');
      const s = panel.seats[seat]; need(s && s.status === 'open', 'SeatClosed');
      const k = this.clerks.get(clerk); need(k && k.owner === owner, 'NotOwner');
      need(this.slot > seatEnd(panel, s) && this.slot <= seatEnd(panel, s) + REVEAL_SLOTS, 'NotRevealTime');
      need(clerk in s.att.commits && !(clerk in s.att.reveals), 'NothingToReveal');
      need(s.att.commits[clerk] === attCommit(id, seat, clerk, letter, nonce), 'RevealMismatch');
      need(letter < c.nOptions, 'BadLetter');
      s.att.reveals[clerk] = letter;
    });
  }
  /** crank after the reveal window: votes, splits (a third clerk drawn once), misses (miss_bps of the bond to the fund) */
  settleAttested(cranker, id, seat, court = false, seed = 0) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c, 'NoCase');
      const panel = court ? c.review?.panel : c.panel; need(panel && panel.mode === 'attested', 'NotAttested');
      const s = panel.seats[seat]; need(s && s.status === 'open', 'SeatClosed');
      need(this.slot > seatEnd(panel, s) + REVEAL_SLOTS, 'RevealOpen');
      s.att.missed ||= [];
      const missed = s.att.clerks.filter(k => k in s.att.commits && !(k in s.att.reveals) && !s.att.missed.includes(k));
      s.att.missed.push(...missed);
      let toFund = 0n;
      for (const k of missed) {
        const cl = this.clerks.get(k); const m = (cl.bond * this.params.miss_bps) / 10_000n;
        if (m > 0n) { this.mv('clerk:' + k, 'fund', m); cl.bond -= m; toFund += m; }
      }
      this.stats.fundIn += toFund;
      const rev = s.att.clerks.filter(k => k in s.att.reveals).map(k => s.att.reveals[k]);
      const counts = {}; for (const L of rev) counts[L] = (counts[L] || 0) + 1;
      const win = Object.entries(counts).find(([, n]) => n >= 2);
      if (win) {
        const L = Number(win[0]); const agree = s.att.clerks.filter(k => s.att.reveals[k] === L);
        Object.assign(s, { status: 'answered', letter: L, grade: ATT, clerk: agree, postSlot: this.slot });
        for (const k of agree) this.clerks.get(k).pending++;
        return { outcome: 'voted' };
      }
      if (!s.att.third && rev.length === 2) {
        // split: draw a third clerk once and reopen a short window for it (A-11)
        const roll = this.live(s.provider).filter(k => !s.att.clerks.includes(k) && this.clerks.get(k).bond >= this.params.clerk_bond_attested);
        if (roll.length) {
          s.att.third = true; s.att.clerks.push(roll[seed % roll.length]);
          s.att.end = this.slot + this.params.answer_min; // a window of its own for the third clerk (A-11)
          return { outcome: 'split' };
        }
      }
      s.status = 'void';
      return { outcome: 'void' };
    });
  }

  /* ---------------------------------------------------------------- tally, review, pay, close */
  panelDone(panel) { return panel.seats.every(s => s.status !== 'open') || panel.seats.every(s => s.status !== 'open' || this.slot > seatEnd(panel, s) + (panel.mode === 'attested' ? REVEAL_SLOTS : 0n)); }
  tallyCase(cranker, id) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && c.status === 'open', 'NotOpen'); need(c.panel.assigned || this.slot > c.answerEnd, 'NotAssigned');
      need(this.panelDone(c.panel), 'WindowOpen');
      c.charged = this.chargeSilentTakers(c.panel);
      const refund = this.closeSeats(c.panel, 'case:' + id, c.payer);
      const t = tally(c.panel.seats.map(s => ({ answered: s.status === 'answered', option: s.letter, weight: s.weight, grade: s.grade })), c.standard, this.bench(c.benchId).minSeats, c.nOptions);
      c.finding = t; c.tallySlot = this.slot;
      if (!t.met) { c.status = 'no_finding'; c.finalAfter = this.slot; }
      else { c.status = c.reviewSlots === 0n ? 'final' : 'provisional'; c.finalAfter = this.slot + c.reviewSlots; }
      this.payCrank(c, cranker);
      return { refund, finding: t };
    });
  }
  /** open seats at tally: their fees go back to the payer (refunds exact, invariant R1) */
  closeSeats(panel, from, to) {
    let refund = 0n;
    for (const s of panel.seats) {
      if (s.status === 'open') s.status = 'empty';
      if (s.status === 'empty' || s.status === 'void') { if (!s.refunded) { refund += s.fee; s.refunded = true; } }
    }
    if (refund) { this.mv(from, 'w:' + to, refund); this.stats.refunds += refund; }
    return refund;
  }
  requestReview(reviewer, id) {
    return this.tx(() => {
      need(!this.paused, 'Paused');
      const c = this.cases.get(id); need(c && c.status === 'provisional', 'NotProvisional');
      need(this.slot <= c.finalAfter, 'ReviewClosed'); need(!c.review, 'AlreadyReviewed');
      const fc = this.bench(this.bench(c.benchId).reviewBench);
      const fcFees = fc.seats.reduce((s, x) => s + x.fee, 0n);
      const stake = maxb(this.params.review_stake_min, ((c.seatFees + c.court) * this.params.review_stake_mult_bps) / 10_000n);
      const crank = this.params.crank_fee * CRANKS_PER_REVIEW;
      this.open('review:' + id, RENT.review, reviewer, 'review');
      this.mv('w:' + reviewer, 'review:' + id, fcFees + stake + crank);
      c.review = { reviewer, stake, fcFees, crankLeft: crank, cranksLeft: CRANKS_PER_REVIEW, status: 'open', slot: this.slot, panel: this.newPanel(fc, this.slot + this.params.answer_min * 5n, true) };
      c.status = 'in_review';
    });
  }
  tallyReview(cranker, id, o = {}) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && c.review && c.review.status === 'open', 'NoOpenReview');
      const R = c.review, panel = R.panel; need(this.panelDone(panel), 'WindowOpen');
      const refund = this.closeSeats(panel, 'review:' + id, R.reviewer);
      // the Full Court's answered seats are paid from the deposit now
      for (const s of panel.seats) if (s.status === 'answered') this.paySeat(s, 'review:' + id);
      const fcBench = this.bench(this.bench(c.benchId).reviewBench);
      const t = tally(panel.seats.map(s => ({ answered: s.status === 'answered' || s.status === 'paid', option: s.letter, weight: s.weight, grade: s.grade })), c.standard, fcBench.minSeats, c.nOptions);
      R.finding = t;
      const paidFc = panel.seats.filter(s => s.status === 'paid').reduce((a, s) => a + s.fee, 0n);
      // A-09: a Full Court with no finding upholds (nothing was shown wrong)
      const overturned = t.met && t.option !== c.finding.option;
      let reward = 0n, back = 0n, toClerks = 0n, toFund = 0n, fromBond = 0n, fromFund = 0n;
      if (overturned) {
        // FF-02 as the program's vectors fix it: the reviewer's pay = reward(fund, court fee), paid from the asker's finding bond, then
        // from what this case put into the fund, never more; the bond's rest goes to the fund; the stake comes back
        const fund = this.bal('fund') - RENT.pool;
        reward = rewardOf(this.params, fund, c.court);
        // the claim (SPEC §7): the Full Court's seat fees back + the reward; FF-02 caps what is paid at bond + this case's fund inflow
        const o = overturnOf(paidFc + reward, c.bondHeld, minb(c.toFund, fund));
        fromBond = o.from_bond; fromFund = o.from_fund;
        this.mv('case:' + id, 'w:' + R.reviewer, fromBond); this.mv('case:' + id, 'fund', o.bond_to_fund); this.stats.fundIn += o.bond_to_fund;
        this.mv('fund', 'w:' + R.reviewer, fromFund); this.stats.fundOut += fromFund; this.stats.rewards += o.pay;
        c.bondHeld = 0n;
        this.mv('review:' + id, 'w:' + R.reviewer, R.stake);
        c.finding = { ...t, overturnedFrom: c.finding.option }; c.status = 'final'; c.overturned = true; this.stats.overturned++;
        reward = o.pay;
      } else if (!t.met) {
        // A2-07 (program 893ac1b): a Full Court without a finding is no overturn, but half the stake goes to the Review Fund
        toFund = R.stake / 2n;
        this.mv('review:' + id, 'fund', toFund); this.stats.fundIn += toFund;
        this.mv('review:' + id, 'w:' + R.reviewer, R.stake - toFund);
        c.status = 'final'; this.stats.noCourtFinding = (this.stats.noCourtFinding || 0) + 1;
      } else {
        // upheld: upheld_clerk_bps of the stake split over the bench's voting clerks; A2-05: a clerk that is gone (or whose account the
        // crank did not pass) leaves its share to the fund
        const bench = c.panel.seats.filter(s => s.status === 'answered' || s.status === 'paid');
        const pool = (R.stake * this.params.upheld_clerk_bps) / 10_000n;
        if (bench.length) {
          const per = pool / BigInt(bench.length);
          for (const s of bench) { const ks = [].concat(s.clerk); const parts = split(per, ks.length); ks.forEach((k, j) => { const cl = this.clerks.get(k); if (!cl || cl.status === 'gone' || (o.missing || []).includes(k)) return; this.mv('review:' + id, 'clerk:' + k, parts[j]); cl.earned += parts[j]; toClerks += parts[j]; }); }
        }
        toFund = R.stake - toClerks;
        this.mv('review:' + id, 'fund', toFund); this.stats.fundIn += toFund; this.stats.toClerks += toClerks;
        c.status = 'final'; this.stats.upheld++;
      }
      R.status = 'done'; R.outcome = { overturned, reward, back, toClerks, toFund, refund, fromBond, fromFund };
      c.finalAfter = this.slot;
      this.payCrank(c, cranker, R);
      return R.outcome;
    });
  }
  paySeat(s, from) {
    const ks = [].concat(s.clerk), parts = split(s.fee, ks.length);
    ks.forEach((k, j) => { const cl = this.clerks.get(k); this.mv(from, 'clerk:' + k, parts[j]); cl.earned += parts[j]; cl.pending--; this.stats.toClerks += parts[j]; });
    s.dust = 0n; s.status = 'paid';
  }
  isFinal(c) { return c.status === 'final' || c.status === 'no_finding' || (c.status === 'provisional' && this.slot > c.finalAfter); }
  /** crank: after final, pay every answered seat and close Case, Record, Finding (and the Review); leftovers to the payer */
  closeCase(cranker, id) {
    return this.tx(() => {
      const c = this.cases.get(id); need(c && !c.closed, 'NoCase'); need(this.isFinal(c), 'NotFinal');
      // FZ-05 (program 50a54b2): the case stays open, and its seats provable, for exit_slots after the finding is final
      need(this.slot >= c.finalAfter + this.params.exit_slots, 'NotFinal');
      this.payCrank(c, cranker);
      for (const s of c.panel.seats) if (s.status === 'answered') this.paySeat(s, 'case:' + id);
      if (c.review) this.close('review:' + id, c.review.reviewer);
      this.close('case:' + id, c.payer);
      this.close('record:' + id, c.asker);
      c.closed = true; c.status = c.status === 'provisional' ? 'final' : c.status;
    });
  }

  /* ---------------------------------------------------------------- wind-down (code and LAUNCH.md only) */
  /** what wind-down owes each wallet, derived from the case, seat, review and clerk state (not from the ledger) */
  entitlements() {
    const E = new Map(); const add = (w, l) => { if (l) E.set(w, (E.get(w) || 0n) + l); };
    const clerkGets = new Map(); const cadd = (k, l) => clerkGets.set(k, (clerkGets.get(k) || 0n) + l);
    for (const c of this.cases.values()) {
      if (c.closed) continue;
      add(c.payer, RENT.case + c.crankLeft + c.bondHeld); add(c.asker, RENT.record);
      for (const s of c.panel.seats) {
        if (s.status === 'answered') { const ks = [].concat(s.clerk), parts = split(s.fee, ks.length); ks.forEach((k, j) => cadd(k, parts[j])); }
        else if (s.status === 'paid') add(c.payer, s.dust || 0n);
        else if (!s.refunded) add(c.payer, s.fee);
      }
      if (c.review) {
        const R = c.review; add(R.reviewer, RENT.review + R.crankLeft + (R.status === 'open' ? R.stake : 0n));
        for (const s of R.panel.seats) {
          if (s.status === 'answered') { const ks = [].concat(s.clerk), parts = split(s.fee, ks.length); ks.forEach((k, j) => cadd(k, parts[j])); }
          else if (s.status === 'paid') add(R.reviewer, s.dust || 0n);
          else if (!s.refunded) add(R.reviewer, s.fee);
        }
      }
    }
    for (const [k, c] of this.clerks) if (c.status !== 'gone') add(c.owner, RENT.clerk + c.bond + c.earned + (clerkGets.get(k) || 0n));
    add(this.dev, this.bal('fund') - RENT.pool + this.bal('treasury') - RENT.pool);
    add(this.admin, RENT.config + 2n * RENT.pool);
    return E;
  }
  windDown() {
    this.paused = true;
    for (const c of this.cases.values()) {
      if (c.closed) continue;
      for (const s of c.panel.seats) if (s.status === 'answered') this.paySeat(s, 'case:' + c.id);
      for (const s of c.panel.seats) if ((s.status === 'open' || s.status === 'empty' || s.status === 'void') && !s.refunded) { this.mv('case:' + c.id, 'w:' + c.payer, s.fee); s.refunded = true; this.stats.refunds += s.fee; }
      if (c.review) {
        const R = c.review;
        if (R.status === 'open') {
          for (const s of R.panel.seats) if (s.status === 'answered') this.paySeat(s, 'review:' + c.id);
          for (const s of R.panel.seats) if ((s.status === 'open' || s.status === 'empty' || s.status === 'void') && !s.refunded) { this.mv('review:' + c.id, 'w:' + R.reviewer, s.fee); s.refunded = true; }
        }
        this.close('review:' + c.id, R.reviewer); // stake + crank leftovers + rent
      }
      this.close('case:' + c.id, c.payer); this.close('record:' + c.id, c.asker); c.closed = true;
    }
    for (const [k, c] of this.clerks) if (c.status !== 'gone') { this.close('clerk:' + k, c.owner); c.status = 'gone'; c.bond = 0n; c.earned = 0n; c.pending = 0; }
    this.rolls.clear();
    this.close('fund', this.dev); this.close('treasury', this.dev); this.close('config', this.admin);
  }

  /* ---------------------------------------------------------------- invariants on the model's own books */
  check() {
    const bad = [];
    let sumW = 0n; for (const [, v] of this.wallets) { if (v < 0n) bad.push('L2 negative wallet'); sumW += v; }
    let sumA = 0n; for (const [n, a] of this.acc) { if (a.lamports < a.rent) bad.push('L2 below rent ' + n); sumA += a.lamports; }
    if (sumW + sumA !== this.minted) bad.push(`L1 conservation ${sumW + sumA} ≠ ${this.minted}`);
    // account by account (the same equalities the chain driver checks on chain)
    if (this.acc.has('fund') && this.bal('fund') !== RENT.pool + this.stats.fundIn - this.stats.fundOut) bad.push('L3 fund books');
    if (this.acc.has('treasury') && this.bal('treasury') !== RENT.pool + this.stats.treasuryIn - this.stats.treasuryOut) bad.push('L3 treasury books');
    for (const [k, c] of this.clerks) {
      if (c.status === 'gone') { if (this.acc.has('clerk:' + k)) bad.push('L5 gone clerk has an account'); continue; }
      if (this.bal('clerk:' + k) !== RENT.clerk + c.bond + c.earned) bad.push(`L5 clerk ${k} books`);
      if (c.pending < 0) bad.push('L5 pending < 0');
      if ((c.status === 'active') !== c.caps.every(p => this.live(p).includes(k))) bad.push(`E3 roll membership ${k} ${c.status}`);
    }
    for (const [p, r0] of this.rolls) { const r = r0.filter(Boolean); if (new Set(r).size !== r.length) bad.push('E3 roll duplicate'); for (const k of r) if (this.clerks.get(k)?.status !== 'active') bad.push(`E3 inactive clerk in roll ${p}`); }
    for (const c of this.cases.values()) {
      if (c.closed) { for (const n of ['case:', 'record:']) if (this.acc.has(n + c.id)) bad.push('C1 closed case left an account'); continue; }
      const held = c.panel.seats.reduce((a, s) => a + ((s.status === 'open' || s.status === 'answered' || ((s.status === 'empty' || s.status === 'void') && !s.refunded)) ? s.fee : 0n) + (s.status === 'paid' ? s.dust || 0n : 0n), 0n);
      if (this.bal('case:' + c.id) !== RENT.case + held + c.crankLeft + c.bondHeld) bad.push(`L6 case ${c.id} escrow ${this.bal('case:' + c.id)} ≠ ${RENT.case + held + c.crankLeft + c.bondHeld}`);
      if (c.review) {
        const R = c.review;
        const rh = R.status === 'open' ? R.stake + R.panel.seats.reduce((a, s) => a + ((s.status === 'open' || s.status === 'answered' || ((s.status === 'empty' || s.status === 'void') && !s.refunded)) ? s.fee : 0n) + (s.status === 'paid' ? s.dust || 0n : 0n), 0n) : R.panel.seats.reduce((a, s) => a + (s.status === 'paid' ? s.dust || 0n : 0n), 0n);
        if (this.bal('review:' + c.id) !== RENT.review + rh + R.crankLeft) bad.push(`L7 review ${c.id} books`);
      }
      if (c.finding && c.finding.met) { const t = c.finding; if (!standardHolds(t, c.standard)) bad.push('T1 finding stronger than its standard'); }
    }
    return bad;
  }
}

function deepAssign(t, src) {
  if (Array.isArray(t)) { t.length = src.length; for (let i = 0; i < src.length; i++) t[i] = isPlain(t[i]) && isPlain(src[i]) && Array.isArray(t[i]) === Array.isArray(src[i]) ? deepAssign(t[i], src[i]) : src[i]; return t; }
  for (const k of Object.keys(t)) if (!(k in src)) delete t[k];
  for (const [k, v] of Object.entries(src)) t[k] = isPlain(t[k]) && isPlain(v) && Array.isArray(t[k]) === Array.isArray(v) ? deepAssign(t[k], v) : v;
  return t;
}
const isPlain = v => v !== null && typeof v === 'object' && !(v instanceof Map);
function restoreMap(live, snap) {
  for (const k of [...live.keys()]) if (!snap.has(k)) live.delete(k);
  for (const [k, v] of snap) { const cur = live.get(k); if (isPlain(cur) && isPlain(v)) deepAssign(cur, v); else live.set(k, v); }
}
export const REVEAL_SLOTS = 300n;
/** who holds a receipt's response bytes besides its caller (a test may hand them on) */
export const o_holders = new Map();
export const EVIDENCE_GAP = 64n; // FF-23
export const RELEASE_REVEAL = 9000n; // R4-04: the reveal window of a release, after EVIDENCE_GAP
export const LATE_TAKE = 1100n; // CONTRACT §1 (6daea6d): take gap 64 + call and notary clock 150 + merge 600 + post gap 128 + margin
const seatEnd = (panel, s) => s.att?.end ?? panel.answerEnd;
export const attCommit = (id, seat, clerk, letter, nonce) => `cm:${id}|${seat}|${clerk}|${letter}|${nonce}`;
export function standardHolds(t, standard) {
  const w = BigInt(t.weights[t.option]), total = BigInt(t.seated);
  if (standard === STANDARD.balance) return 2n * w > total;
  if (standard === STANDARD.clear) return 3n * w >= 2n * total;
  return w === total;
}
function pickDistinct(roll, n, seed) { const out = []; for (let i = 0; i < roll.length && out.length < n; i++) { const k = roll[(seed + i) % roll.length]; if (!out.includes(k)) out.push(k); } return out; }

export function defaultBenches() {
  const s = (provider, fee, weight = 1) => ({ provider, fee, weight, template: provider + ':m' });
  const f = 8_000_000n;
  return {
    1: { name: 'Bench of Three', mode: 'sealed', minGrade: GRADE.B, minSeats: 2, reviewBench: 7, seats: [s('anthropic', 2_000_000n), s('openai', f), s('google', f)] },
    2: { name: 'Bench of Five', mode: 'sealed', minGrade: GRADE.B, minSeats: 4, reviewBench: 7, seats: [s('anthropic', f), s('openai', f), s('google', f), s('xai', f), s('openrouter', 2_000_000n)] },
    3: { name: 'Attested Three', mode: 'attested', minGrade: ATT, minSeats: 2, reviewBench: 7, seats: [s('anthropic', 2_000_000n), s('openai', f), s('google', f)] },
    7: { name: 'Full Court', mode: 'sealed', minGrade: GRADE.B, minSeats: 6, reviewBench: 7, seats: [s('anthropic', f), s('openai', f), s('google', f), s('xai', f), s('openrouter', f), s('anthropic', f), s('openai', f)] },
  };
}
export { STANDARD, GRADE, NONE };
