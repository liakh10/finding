// The devx local stack: the finding program (quick build) on the devx validator (RPC 36899), set up and driven only through
// @finding/sdk (every instruction from the committed IDL). Keys here are deterministic local test keys derived from fixed labels:
// they exist only on the local validator, hold only local airdrops, and are never written anywhere.
//
//   setup(rpc)            init_config, quick params, roll page 0 for provider 1, one template, an attested bench (id 7, 3 seats,
//                         min 2, no review) and a sealed-or-attested bench with a review window; two clerks with bonds and caps
//   runCase(rpc, opts)    state a case through the SDK's stateCaseTxs, assign, both clerks commit and reveal on every seat,
//                         settle, tally: returns {case, finding}
import * as sdk from "../../sdk/dist/index.js";
import fs from "node:fs";

export const RPC_URL = process.env.FINDING_LOCAL_RPC || "http://127.0.0.1:36899";
export const PROGRAM = sdk.FINDING_IDL.address;
export const BENCH_ATTESTED = 7;
const PROVIDER = 1;
const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";

const enc = new TextEncoder();
export async function localKey(label) {
  const seed = await sdk.sha256(enc.encode(`finding devx local key: ${label}`));
  const pub = await sdk.apostille.ed25519PublicKey(seed);
  return sdk.signerFromSecret(sdk.apostille.concat(seed, pub));
}

export async function waitFor(fn, { tries = 120, ms = 250 } = {}) {
  for (let i = 0; i < tries; i++) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, ms));
  }
  throw new Error("timed out");
}

export async function airdrop(rpc, to, sol = 10) {
  const sig = await rpc("requestAirdrop", [to, sol * 1e9]);
  await waitFor(async () => {
    const st = await rpc("getSignatureStatuses", [[sig]]);
    return ["confirmed", "finalized"].includes(st.value[0]?.confirmationStatus);
  });
}

export async function slot(rpc) {
  return rpc("getSlot", [{ commitment: "confirmed" }]);
}
export async function waitSlot(rpc, target) {
  await waitFor(async () => (await slot(rpc)) >= target, { tries: 400, ms: 200 });
}

export async function send(rpc, signer, ixs, extra = []) {
  try {
    return await sdk.sendInstructions(rpc, { payer: signer, instructions: ixs, extraSigners: extra });
  } catch (e) {
    if (e.logs?.length) e.message += "\n" + e.logs.filter((l) => /Error|failed|AnchorError|Program log/.test(l)).slice(-6).join("\n");
    throw e;
  }
}

export async function keys() {
  return { admin: await localKey("admin"), clerkA: await localKey("clerk A"), clerkB: await localKey("clerk B"), asker: await localKey("asker"), cranker: await localKey("cranker") };
}

const tplFile = () => JSON.parse(fs.readFileSync(new URL("../../templates/anthropic-messages-claude-haiku-5-5.json", import.meta.url), "utf8"));

/** Idempotent: does each step only when its account is missing. */
export async function setup(rpc) {
  const k = await keys();
  for (const s of Object.values(k)) if (((await rpc("getBalance", [s.publicKey])).value ?? 0) < 3e9) await airdrop(rpc, s.publicKey, 20);
  const [config] = await sdk.configAddress();
  if (!(await sdk.getAccount(rpc, config))) {
    const genesis = await rpc("getGenesisHash", []);
    const [programData] = await sdk.findProgramAddress([sdk.decodeBase58(PROGRAM)], LOADER);
    const [rf] = await sdk.poolAddress(1);
    const [tr] = await sdk.poolAddress(2);
    await send(rpc, k.admin, [await sdk.buildIx("init_config", { accounts: { admin: k.admin.publicKey, review_fund: rf, treasury: tr, program_data: programData }, args: { apostille_program: sdk.APOSTILLE_PROGRAM_ID, domain: sdk.decodeBase58(genesis) } })]);
    const cfg = await sdk.readAs(rpc, "Config", config);
    const params = { ...cfg.params, notice_delay: 2n, designated_slots: 60n, reveal_slots: 30n, min_answer_slots: 120n, exit_slots: 2n };
    await send(rpc, k.admin, [await sdk.buildIx("set_params", { accounts: { admin: k.admin.publicKey }, args: { params } })]);
  }
  const [roll] = await sdk.rollAddress(PROVIDER, 0);
  if (!(await sdk.getAccount(rpc, roll))) await send(rpc, k.admin, [await sdk.buildIx("open_roll", { accounts: { payer: k.admin.publicKey, roll, previous: null }, args: { provider: PROVIDER, page: 0 } })]);
  // the template (clerk's committed Anthropic messages template)
  const t = tplFile();
  const hash = sdk.fromHex(t.template_hash);
  const [tpl] = await sdk.templateAddress(hash);
  if (!(await sdk.getAccount(rpc, tpl))) {
    const body = sdk.utf8(t.prefix + t.suffix);
    await send(rpc, k.admin, [await sdk.buildIx("propose_template", { accounts: { admin: k.admin.publicKey, template: tpl }, args: { hash, provider: Number(t.provider_id), endpoint: Number(t.endpoint_id), model: sdk.utf8(t.model), max_tokens: Number(t.max_tokens), prefix_len: sdk.utf8(t.prefix).length, body_len: body.length, locator: sdk.utf8(t.locator), stop_ok: sdk.utf8(t.stop_ok), close: sdk.utf8(t.close) } })]);
    for (let off = 0; off < body.length; off += 800) await send(rpc, k.admin, [await sdk.buildIx("write_template", { accounts: { admin: k.admin.publicKey, template: tpl }, args: { offset: off, bytes: body.subarray(off, off + 800) } })]);
    await send(rpc, k.admin, [await sdk.buildIx("publish_template", { accounts: { admin: k.admin.publicKey, template: tpl } })]);
  }
  let td = await sdk.readAs(rpc, "Template", tpl);
  if (td.status !== 2) {
    await waitSlot(rpc, Number(td.active_after_slot));
    await send(rpc, k.admin, [await sdk.buildIx("activate_template", { accounts: { template: tpl } })]);
  }
  // the attested bench: 3 seats of the template, min 2, no review bench
  const [bench] = await sdk.benchAddress(BENCH_ATTESTED);
  if (!(await sdk.getAccount(rpc, bench))) {
    const ix = await sdk.buildIx("propose_bench", { accounts: { admin: k.admin.publicKey, bench }, args: { id: BENCH_ATTESTED, name: sdk.utf8("Local attested three"), weights: [1, 1, 1], fees: [2_000_000n, 2_000_000n, 2_000_000n], min_grade: 0, mode: 2, min_seats: 2, require_witnessed: false, review_bench: 65535 } });
    ix.keys.push(...[tpl, tpl, tpl].map((p) => ({ pubkey: p, isSigner: false, isWritable: false })));
    await send(rpc, k.admin, [ix]);
  }
  let bd = await sdk.readAs(rpc, "Bench", bench);
  if (bd.status !== 2) {
    await waitSlot(rpc, Number(bd.active_after_slot));
    const ix = await sdk.buildIx("activate_bench", { accounts: { bench } });
    ix.keys.push(...[tpl, tpl, tpl].map((p) => ({ pubkey: p, isSigner: false, isWritable: false })));
    await send(rpc, k.admin, [ix]);
  }
  // two clerks with the attested bond, on provider 1's roll
  for (const c of [k.clerkA, k.clerkB]) {
    const [clerk] = await sdk.clerkAddress(c.publicKey);
    if (!(await sdk.getAccount(rpc, clerk))) await send(rpc, c, [await sdk.buildIx("register_clerk", { accounts: { key: c.publicKey, owner_account: c.publicKey, clerk }, args: { owner: c.publicKey, bond: 600_000_000n, region: 0 } })]);
    const cd = await sdk.readAs(rpc, "Clerk", clerk);
    if (!((BigInt(cd.caps) >> BigInt(PROVIDER)) & 1n)) {
      const ix = await sdk.buildIx("set_cap", { accounts: { key: c.publicKey, clerk }, args: { provider: PROVIDER, on: true } });
      ix.keys.push({ pubkey: roll, isSigner: false, isWritable: true });
      await send(rpc, c, [ix]);
    }
  }
  return { ...k, config, roll, template: tpl, bench };
}

/**
 * State a case on the attested bench with the SDK (as a wallet would: prepared transactions, signed, sent), assign, have both clerks
 * commit and reveal `votes[seat]` (an option index, or null to leave the seat), settle, tally. Returns the Finding.
 */
export async function runCase(rpc, ctx, { text, votes = [0, 0, 0], standard = "clear", asker = ctx.asker, callback = null, payerSigner = null, onAsked = null } = {}) {
  const payer = payerSigner ?? asker;
  const prepared = await sdk.stateCaseTxs({ rpc, payer: payer.publicKey, asker: asker.publicKey, text, bench: BENCH_ATTESTED, standard, answer_slots: 120, review_slots: 0, callback });
  for (const b64 of prepared.transactions) {
    const p = sdk.parseTransaction(sdk.fromBase64(b64));
    const sigs = [];
    for (let i = 0; i < p.header.numSigners; i++) sigs.push(await [payer, asker].find((s) => s.publicKey === p.accounts[i]).sign(p.message));
    await sdk.sendAndConfirm(rpc, sdk.serializeTransaction(p.message, sigs));
  }
  const c = prepared.case;
  if (onAsked) await onAsked(c);
  const cs = await sdk.readAs(rpc, "Case", c);
  await waitSlot(rpc, Number(cs.ask_slot) + 3);
  const assign = await sdk.buildIx("assign", { accounts: { cranker: ctx.cranker.publicKey, case: c, review: null, slot_hashes: sdk.SYSVAR_SLOT_HASHES }, data: { case: cs } });
  assign.keys.push({ pubkey: ctx.roll, isSigner: false, isWritable: false });
  await send(rpc, ctx.cranker, [assign]);
  const reveals = [];
  for (let seat = 0; seat < votes.length; seat++) {
    if (votes[seat] === null) continue;
    for (const clerk of [ctx.clerkA, ctx.clerkB]) {
      const reasons = await sdk.sha256(enc.encode(`reasons ${seat} ${clerk.publicKey}`));
      const nonce = await sdk.sha256(enc.encode(`nonce ${c} ${seat} ${clerk.publicKey}`));
      const commit = await sdk.attestedCommit({ case: c, seat, clerk: clerk.publicKey, option: votes[seat], reasonsHash: reasons, nonce });
      const [clerkAcc] = await sdk.clerkAddress(clerk.publicKey);
      const ix = await sdk.buildIx("commit_attested", { accounts: { key: clerk.publicKey, case: c, clerk: clerkAcc }, args: { seat, commit }, data: { case: cs } });
      ix.keys.push({ pubkey: ctx.roll, isSigner: false, isWritable: false });
      await send(rpc, clerk, [ix]);
      reveals.push({ seat, clerk, option: votes[seat], reasons, nonce });
    }
  }
  for (const r of reveals) await send(rpc, r.clerk, [await sdk.buildIx("reveal_attested", { accounts: { key: r.clerk.publicKey, case: c }, args: { seat: r.seat, option: r.option, reasons_hash: r.reasons, nonce: r.nonce }, data: { case: cs } })]);
  const [rf] = await sdk.poolAddress(1);
  for (let seat = 0; seat < votes.length; seat++) {
    if (votes[seat] === null) continue;
    const ix = await sdk.buildIx("settle_attested", { accounts: { cranker: ctx.cranker.publicKey, case: c, review_fund: rf }, args: { seat }, data: { case: cs } });
    for (const clerk of [ctx.clerkA, ctx.clerkB]) ix.keys.push({ pubkey: (await sdk.clerkAddress(clerk.publicKey))[0], isSigner: false, isWritable: true });
    await send(rpc, ctx.cranker, [ix]);
  }
  if (votes.some((v) => v === null)) await waitSlot(rpc, Number(cs.answer_end_slot) + 1);
  await send(rpc, ctx.cranker, [await sdk.buildIx("tally", { accounts: { cranker: ctx.cranker.publicKey, case: c, payer: cs.payer }, data: { case: cs } })]);
  return { case: c, prepared, finding: await sdk.readFinding(rpc, c) };
}
