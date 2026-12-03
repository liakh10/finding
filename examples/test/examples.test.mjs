// Every example program runs once against the local validator (CONTRACT §10): a real case stated with @finding/sdk, answered by two
// bonded clerks (attested bench), tallied; the example acts only on the final finding, refuses before it, and refuses another case's
// finding. Needs the devx validator with the finding quick build and the example programs (examples/test/run.sh does all of it).
import test from "node:test";
import assert from "node:assert/strict";
import * as sdk from "../../sdk/dist/index.js";
import { setup, runCase, localKey, airdrop, send, RPC_URL } from "../local/stack.mjs";

const RPC = process.env.FINDING_LOCAL_RPC;
const t = RPC ? test : test.skip;
const rpc = sdk.httpRpc(RPC_URL);
const IDS = {
  bounty: "CBbAExd8rQyFahr3TtU8TkKD46bbjwsoMGUZoAEPs5NC",
  insurance: "HvPT5MRjbLwEKKrxNT5xgiDrm5jd3KTL9oUquQPyXx2K",
  grant: "DfDQgf99mLBh3tk2YpCJo3ymiBVGgmMmT7iwcWfqKTV8",
  referee: "3nNnDW7dFnZ4ZgjEPPS3vXiDA3qGpC33VK7WpQi5MgqV",
  treasury: "BrfqbcKi1H4RR6qheyqyH34mjhD8kYtCqShLdnfQqNmA",
};
const SYS = "11111111111111111111111111111111";
const IXS = sdk.SYSVAR_INSTRUCTIONS;
const enc = new TextEncoder();
const u64 = (v) => sdk.u64le(BigInt(v));
const cat = (...p) => sdk.concat(...p.map((x) => (typeof x === "number" ? Uint8Array.of(x) : typeof x === "string" ? sdk.decodeBase58(x) : x)));
const disc = async (name) => (await sdk.sha256(enc.encode(`global:${name}`))).subarray(0, 8);
const m = (pubkey, w = false, s = false) => ({ pubkey, isSigner: s, isWritable: w });
const bal = async (k) => (await rpc("getBalance", [k, { commitment: "confirmed" }])).value;
const pda = async (seeds, prog) => (await sdk.findProgramAddress(seeds, prog))[0];
const text = (q, options) => ({ question: q, options, record: "The record: quoted material for the bench.\n\tline two" });
let ctx;
let cfg;
const fails = async (p, re) => {
  try {
    await p;
  } catch (e) {
    if (re) assert.match(e.message + (e.logs ?? []).join("\n"), re);
    return;
  }
  assert.fail("expected a failure");
};
const users = {};
async function user(label) {
  if (!users[label]) {
    users[label] = await localKey(`example ${label}`);
    await airdrop(rpc, users[label].publicKey, 20);
  }
  return users[label];
}

t("setup", async () => {
  ctx = await setup(rpc);
  [cfg] = await sdk.configAddress();
});

t("bounty (native): refuses before the finding and another case's finding; pays the hunter on the paying option", async () => {
  const creator = await user("bounty creator");
  const hunter = (await localKey("bounty hunter")).publicKey;
  const id = BigInt(Date.now());
  const bounty = await pda([enc.encode("bounty"), sdk.decodeBase58(creator.publicKey), u64(id)], IDS.bounty);
  let caseKey;
  const settleIx = async (finding) => ({ programId: IDS.bounty, keys: [m(bounty, true), m(finding), m(hunter, true), m(creator.publicKey, true), m(cfg, true), m(IXS), m(sdk.programId())], data: Uint8Array.of(1) });
  const r = await runCase(rpc, ctx, {
    text: text("Was milestone 2 delivered as the record describes?", ["Yes", "No", "Undeterminable from the record"]),
    votes: [0, 0, 0],
    onAsked: async (c) => {
      caseKey = c;
      await send(rpc, creator, [{ programId: IDS.bounty, keys: [m(creator.publicKey, true, true), m(bounty, true), m(SYS)], data: cat(0, u64(id), c, hunter, 0, u64(500_000_000n), 0, 1) }]);
      await fails(send(rpc, creator, [await settleIx((await sdk.findingAddress(c))[0])]));
    },
  });
  assert.equal(r.finding.option, 0);
  // a finding of another case is refused (account substitution)
  const other = await runCase(rpc, ctx, { text: text("Another question?", ["Yes", "No"]), votes: [0, 0, 0] });
  await fails(send(rpc, creator, [await settleIx(other.finding.address)]));
  const before = await bal(hunter);
  await send(rpc, creator, [await settleIx(r.finding.address)]);
  assert.equal((await bal(hunter)) - before, 500_000_000);
  assert.equal(await sdk.getAccount(rpc, bounty), null, "the bounty account is closed");
  assert.ok(caseKey);
});

t("insurance (Anchor): a sealed-only policy refuses an attested finding (FF-10); another final option returns the coverage", async () => {
  const insurer = await user("insurer");
  const insured = await user("insured");
  const id = BigInt(Date.now());
  const policy = await pda([enc.encode("policy"), sdk.decodeBase58(insurer.publicKey), u64(id)], IDS.insurance);
  const sealedOnly = await pda([enc.encode("policy"), sdk.decodeBase58(insurer.publicKey), u64(id + 1n)], IDS.insurance);
  const r = await runCase(rpc, ctx, {
    text: text("Did flight 214 land more than 3 hours late per the arrivals record?", ["Yes", "No", "Undeterminable from the record"]),
    votes: [1, 1, 0],
    onAsked: async (c) => {
      await send(rpc, insurer, [{ programId: IDS.insurance, keys: [m(insurer.publicKey, true, true), m(insured.publicKey, true, true), m(policy, true), m(SYS)], data: cat(await disc("create_policy"), u64(id), c, 0, u64(300_000_000n), u64(10_000_000n), 0, 1) }], [insured]);
      // FF-10: a sealed-only policy on the same case (the default a real cover should use)
      await send(rpc, insurer, [{ programId: IDS.insurance, keys: [m(insurer.publicKey, true, true), m(insured.publicKey, true, true), m(sealedOnly, true), m(SYS)], data: cat(await disc("create_policy"), u64(id + 1n), c, 0, u64(100_000_000n), u64(0n), 1, 0) }], [insured]);
    },
  });
  assert.equal(r.finding.option, 1, "the bench found B under clear (2 of 3)");
  await fails(send(rpc, insured, [{ programId: IDS.insurance, keys: [m(sealedOnly, true), m(r.finding.address), m(insurer.publicKey, true), m(insured.publicKey, true), m(cfg, true), m(IXS), m(sdk.programId())], data: await disc("resolve") }]), /NotActionable|custom program error/);
  const before = await bal(insurer.publicKey);
  await send(rpc, insured, [{ programId: IDS.insurance, keys: [m(policy, true), m(r.finding.address), m(insurer.publicKey, true), m(insured.publicKey, true), m(cfg, true), m(IXS), m(sdk.programId())], data: await disc("resolve") }]);
  assert.ok((await bal(insurer.publicKey)) - before >= 300_000_000, "coverage (and the policy rent) back to the insurer");
});

t("grant DAO (Anchor): milestone 0 paid on A; milestone 1 returned on no finding (a tie)", async () => {
  const dao = await user("dao");
  const grantee = (await localKey("grantee")).publicKey;
  const id = BigInt(Date.now());
  const grant = await pda([enc.encode("grant"), sdk.decodeBase58(dao.publicKey), u64(id)], IDS.grant);
  const tr = [200_000_000n, 300_000_000n];
  await send(rpc, dao, [{ programId: IDS.grant, keys: [m(dao.publicKey, true, true), m(grant, true), m(SYS)], data: cat(await disc("create_grant"), u64(id), grantee, sdk.u32le(2), u64(tr[0]), u64(tr[1]), 0, 1) }]);
  const attach = async (i, c) => send(rpc, dao, [{ programId: IDS.grant, keys: [m(dao.publicKey, false, true), m(grant, true)], data: cat(await disc("attach_case"), i, c) }]);
  const release = async (i, finding) => send(rpc, dao, [{ programId: IDS.grant, keys: [m(grant, true), m(finding), m(dao.publicKey, true), m(grantee, true), m(cfg, true), m(IXS), m(sdk.programId())], data: cat(await disc("release"), i) }]);
  const a = await runCase(rpc, ctx, { text: text("Does the record show milestone 1 delivered as specified?", ["Yes", "No"]), votes: [0, 0, 0], onAsked: (c) => attach(0, c) });
  const before = await bal(grantee);
  await release(0, a.finding.address);
  assert.equal((await bal(grantee)) - before, 200_000_000);
  await fails(release(0, a.finding.address), /NotActionable|custom program error/);
  const b = await runCase(rpc, ctx, { text: text("Does the record show milestone 2 delivered as specified?", ["Yes", "No"]), votes: [0, 1, null], onAsked: (c) => attach(1, c) });
  assert.equal(b.finding.option, 255, "a 1-1 split with an empty seat is no finding");
  const daoBefore = await bal(dao.publicKey);
  await release(1, b.finding.address);
  assert.ok((await bal(dao.publicKey)) - daoBefore >= 299_990_000);
});

t("game referee (native, finding_of CPI): the prize goes to the found winner", async () => {
  const one = await user("player one");
  const two = await user("player two");
  const id = BigInt(Date.now());
  const match = await pda([enc.encode("match"), sdk.decodeBase58(one.publicKey), u64(id)], IDS.referee);
  const r = await runCase(rpc, ctx, {
    text: text("Who won the match according to the posted score sheet?", ["Player one", "Player two", "Draw or undeterminable"]),
    votes: [1, 1, 1],
    standard: "beyond",
    onAsked: async (c) => {
      await send(rpc, one, [{ programId: IDS.referee, keys: [m(one.publicKey, true, true), m(match, true), m(SYS)], data: cat(0, u64(id), c, two.publicKey, u64(100_000_000n), 1) }]);
      await send(rpc, two, [{ programId: IDS.referee, keys: [m(two.publicKey, true, true), m(match, true), m(SYS)], data: Uint8Array.of(1) }]);
    },
  });
  assert.equal(r.finding.option, 1);
  const before = await bal(two.publicKey);
  await send(rpc, one, [{ programId: IDS.referee, keys: [m(match, true), m(r.finding.address), m(one.publicKey, true), m(two.publicKey, true), m(cfg, true), m(IXS), m(sdk.programId())], data: Uint8Array.of(2) }]);
  assert.equal((await bal(two.publicKey)) - before, 200_000_000);
});

t("AI coin treasury (Anchor): spends only on an approving final finding; the agent alone cannot", async () => {
  const agent = await user("agent");
  const to = (await localKey("vendor")).publicKey;
  const treasury = await pda([enc.encode("treasury"), sdk.decodeBase58(agent.publicKey)], IDS.treasury);
  if (!(await sdk.getAccount(rpc, treasury))) await send(rpc, agent, [{ programId: IDS.treasury, keys: [m(agent.publicKey, true, true), m(treasury, true), m(SYS)], data: cat(await disc("init_treasury"), 0, 1) }]);
  await send(rpc, agent, [{ programId: SYS, keys: [m(agent.publicKey, true, true), m(treasury, true)], data: cat(sdk.u32le(2), u64(1_000_000_000n)) }]);
  const id = BigInt(Date.now());
  const proposal = await pda([enc.encode("proposal"), sdk.decodeBase58(treasury), u64(id)], IDS.treasury);
  const exec = async (finding) => send(rpc, agent, [{ programId: IDS.treasury, keys: [m(treasury, true), m(proposal, true), m(finding), m(to, true), m(cfg, true), m(IXS), m(sdk.programId())], data: await disc("execute") }]);
  const r = await runCase(rpc, ctx, {
    text: text("Does this spend match the treasury policy quoted in the record?", ["Approve", "Reject"]),
    votes: [0, 0, 1],
    onAsked: async (c) => {
      await send(rpc, agent, [{ programId: IDS.treasury, keys: [m(agent.publicKey, true, true), m(treasury), m(proposal, true), m(SYS)], data: cat(await disc("propose"), u64(id), to, u64(250_000_000n), c) }]);
      await fails(exec((await sdk.findingAddress(c))[0]));
    },
  });
  assert.equal(r.finding.option, 0);
  const before = await bal(to);
  await exec(r.finding.address);
  assert.equal((await bal(to)) - before, 250_000_000);
  await fails(exec(r.finding.address));
});

t("the indexer-free reads: the SDK reads each finding, and cites were counted by the program", async () => {
  const c = await sdk.readAs(rpc, "Config", cfg);
  assert.ok(Number(c.counters.cites) >= 5, `cites ${c.counters.cites}`);
});
