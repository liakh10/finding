// node program/test/lab/ask.mjs [--bench 1] [--question "..."] [--options "A|B|C"] [--record "..."] [--review 300]
// States a case from the lab key: the Record (created, grown, written), then ask. Prints {case, record, bench, answer_end_slot}.
import { web3 } from '../../ops.mjs';
import * as F from '../../lib/bytes.mjs';
import { createRequire } from 'node:module';
import { labKey, client, arg, out } from './common.mjs';
const { BN } = createRequire(import.meta.url)('@coral-xyz/anchor');
try {
  const kp = await labKey();
  const { fof, send } = client(kp);
  const { K, m } = fof;
  const bench = Number(arg('bench', '1'));
  const rec = { question: arg('question', 'Did the grant recipient publish the milestone 2 report by the end of week 12, as the record states?'), options: arg('options', 'Yes, on time|No, late|Undeterminable from the record').split('|'), record: arg('record', 'Clause 4: the milestone 2 report is due at the end of week 12.\nLog: week 12, final report published.') };
  const cfg = await fof.fetch('config', K.config);
  if (!cfg) out({ error: 'no finding config on this chain' });
  const nonce = Date.now();
  const raw = F.encodeRecord(rec), caseKey = K.case(kp.publicKey, nonce);
  const promptLen = F.escapedPrompt(caseKey, rec).length;
  await send([await m.createRecord(new BN(nonce), raw.length, promptLen).accountsPartial({ payer: kp.publicKey, asker: kp.publicKey, config: K.config, record: K.record(kp.publicKey, nonce) }).instruction()], 'record');
  for (let i = 0; i < 3; i++) await send([await m.growRecord(new BN(nonce)).accountsPartial({ payer: kp.publicKey, record: K.record(kp.publicKey, nonce) }).instruction()], 'grow');
  for (let o = 0; o < raw.length; o += 900) await send([await m.writeRecord(new BN(nonce), o, raw.subarray(o, o + 900)).accountsPartial({ asker: kp.publicKey, record: K.record(kp.publicKey, nonce) }).instruction()], 'write');
  await fof.prepare((ixs, label) => send(ixs, label), kp.publicKey, nonce);  // the lab key is the asker and signs
  const b = await fof.fetch('bench', K.bench(bench));
  const review = b && b.reviewBench !== 0xffff ? Number(arg('review', '300')) : 0;
  await send([await m.ask(new BN(nonce), bench, 0, new BN(Number(cfg.params.minAnswerSlots)), new BN(review), null).accountsPartial({ payer: kp.publicKey, asker: kp.publicKey, config: K.config, bench: K.bench(bench), reviewBench: review ? K.bench(b.reviewBench) : null, record: K.record(kp.publicKey, nonce), case: caseKey, finding: K.finding(caseKey), reviewFund: K.reviewFund, treasury: K.treasury, holderToken: null, slotHashes: K.slotHashes }).instruction()], 'ask');
  const c = await fof.fetch('case', caseKey);
  out({ case: caseKey.toBase58(), record: K.record(kp.publicKey, nonce).toBase58(), bench, answer_end_slot: Number(c.answerEndSlot) });
} catch (e) { out({ error: String(e.message || e).slice(0, 300) }); }
