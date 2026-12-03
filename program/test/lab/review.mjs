// node program/test/lab/review.mjs <case>   request_review from the lab key, then assign the Full Court. Prints {case, review, deposit}.
import { web3 } from '../../ops.mjs';
import { labKey, client, out } from './common.mjs';
try {
  const caseKey = new web3.PublicKey(process.argv[2]);
  const kp = await labKey();
  const { fof, send } = client(kp);
  const { K, m } = fof;
  const c = await fof.fetch('case', caseKey);
  if (!c) out({ error: 'no such case' });
  await send([await m.requestReview().accountsPartial({ reviewer: kp.publicKey, config: K.config, case: caseKey, finding: K.finding(caseKey), courtBench: K.bench(c.reviewBench), review: K.review(caseKey), slotHashes: K.slotHashes }).instruction()], 'review');
  const r = await fof.fetch('review', K.review(caseKey));
  const pages = [...new Set(r.seats.map(s => s.provider))].map(p => ({ pubkey: K.roll(p, 0), isWritable: false, isSigner: false }));
  for (let i = 0; i < 20; i++) {
    try { await send([await m.assign(await fof.assignBounds(caseKey, K.review(caseKey))).accountsPartial({ cranker: kp.publicKey, config: K.config, case: caseKey, review: K.review(caseKey), slotHashes: K.slotHashes }).remainingAccounts(pages).instruction()], 'assign court'); break; }
    catch (e) { if (!String(e.message).includes('BadSlotHashes')) throw e; await new Promise(res => setTimeout(res, 500)); }
  }
  out({ case: caseKey.toBase58(), review: K.review(caseKey).toBase58(), deposit: String(r.escrow) });
} catch (e) { out({ error: String(e.message || e).slice(0, 300) }); }
