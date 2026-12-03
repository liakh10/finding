// node program/test/lab/tally.mjs <case>   the cranks: assign (when not yet) and tally (when every seat is resolved or the window ended).
// Prints {case, status, option, assigned}; status = the Finding's (0 pending, 1 provisional, 2 final, 3 overturned, 4 no finding).
import { web3 } from '../../ops.mjs';
import { labKey, client, out } from './common.mjs';
try {
  const caseKey = new web3.PublicKey(process.argv[2]);
  const kp = await labKey();
  const { fof, send } = client(kp);
  const { K, m } = fof;
  let c = await fof.fetch('case', caseKey);
  if (!c) out({ error: 'no such case' });
  const pages = [...new Set(c.seats.map(s => s.provider))].map(p => ({ pubkey: K.roll(p, 0), isWritable: false, isSigner: false }));
  if (Number(c.assignedSlot) === 0) await send([await m.assign(await fof.assignBounds(caseKey)).accountsPartial({ cranker: kp.publicKey, config: K.config, case: caseKey, review: null, slotHashes: K.slotHashes }).remainingAccounts(pages).instruction()], 'assign');
  c = await fof.fetch('case', caseKey);
  const slot = await fof.program.provider.connection.getSlot('confirmed');
  const ready = c.status === 1 && !c.seats.some(s => s.status === 5) && (c.seats.every(s => s.status !== 0) || slot > Number(c.answerEndSlot));
  if (ready) await send([await m.tally().accountsPartial({ cranker: kp.publicKey, config: K.config, case: caseKey, finding: K.finding(caseKey), payer: c.payer }).instruction()], 'tally');
  const f = await fof.fetch('finding', K.finding(caseKey));
  out({ case: caseKey.toBase58(), assigned: true, tallied: ready || c.status === 2, status: f.status, option: f.option === 255 ? null : 'ABCDEF'[f.option] });
} catch (e) { out({ error: String(e.message || e).slice(0, 300) }); }
