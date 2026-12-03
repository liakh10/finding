/* Sends a hunter finding on chain: the prover's own answer buffer (["answer", case, u8 seat, prover], payload = receipt ‖ proof ‖
   epoch hop ‖ response bytes, empty for a streamed receipt) via open_answer / write_answer, then prove_cherry_pick(seat) with
   Apostille's verify accounts. Uses the clerk's transaction layer (clerk/lib/finding.mjs, clerk/lib/apostille.mjs, payload.mjs) and
   the program's committed IDL. Local validators only unless the caller says otherwise; the prover key is a file the caller names. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');

export async function prover({ rpcUrl, findingIdl, apostilleIdl }) {
  const web3 = createRequire(path.join(repo, 'clerk/package.json'))('@solana/web3.js');
  const { FindingChain } = await import(path.join(repo, 'clerk/lib/finding.mjs'));
  const { ApostilleChain } = await import(path.join(repo, 'clerk/lib/apostille.mjs'));
  const { encodePayload, chunks } = await import(path.join(repo, 'clerk/lib/payload.mjs'));
  const conn = new web3.Connection(rpcUrl, 'confirmed');
  const fc = new FindingChain({ conn, idl: findingIdl });
  const ap = new ApostilleChain({ conn, idl: apostilleIdl });
  const pk = k => (k instanceof web3.PublicKey ? k : new web3.PublicKey(k));
  const hexb = h => (typeof h === 'string' ? Buffer.from(h, 'hex') : Buffer.from(h));

  /** f = a hunter finding (lib/hunter.mjs `found` item, bytes or hex); signer = web3 Keypair; returns the signature */
  async function prove(f, signer) {
    const ev = f.evidence;
    const epoch = ev.epoch ? { ...ev.epoch, signers_hash: hexb(ev.epoch.signers_hash), path: ev.epoch.path.map(hexb) } : null;
    const response = ev.response ? (typeof ev.response === 'string' ? Buffer.from(ev.response, 'base64') : Buffer.from(ev.response)) : Buffer.alloc(0);
    const payload = encodePayload({ receipt: hexb(ev.receipt), proof: ev.proof.map(hexb), epoch, response });
    const caseKey = pk(f.case);
    const cs = await fc.readCase(caseKey);
    if (!cs) throw new Error('the case account is gone (closed): nothing left to prove against');
    const hasReview = cs.review !== web3.PublicKey.default.toBase58();
    const s = f.seat >= 16 ? (await fc.readReview(fc.reviewPda(caseKey))).seats[f.seat - 16] : cs.seats[f.seat];
    const n = await ap.notary(f.other.notary);
    if (!n) throw new Error(`notary ${f.other.notary} unknown on this chain`);
    const me = signer.publicKey;
    const acc = {
      prover: me, owner: me, config: fc.config, case: caseKey, review: hasReview ? fc.reviewPda(caseKey) : null, finding: fc.findingPda(caseKey),
      template: pk(s.template), clerk: fc.clerkPda(f.clerk), payer: pk(cs.payer), review_fund: fc.pool(1), buffer: fc.answerPda(caseKey, f.seat, me),
      apostille_program: ap.program, apostille_config: ap.configPda, notary: ap.notaryPda(f.other.notary), batch_log: pk(n.batch_log),
      epoch: ev.epoch_account ? pk(ev.epoch_account) : null, event_authority: fc.pda('__event_authority'), program: fc.program,
      system_program: web3.SystemProgram.programId,
    };
    if (!(await fc.info(acc.buffer))) await fc.send([fc.ix('open_answer', { seat: f.seat, len: payload.length }, acc)], [signer]);
    for (const ch of chunks(payload)) await fc.send([fc.ix('write_answer', { seat: f.seat, offset: ch.offset, bytes: ch.bytes }, acc)], [signer]);
    return fc.send([fc.ix('prove_cherry_pick', { seat: f.seat }, acc)], [signer], { cu: 1_400_000 });
  }
  return { prove, fc, ap, web3 };
}

/** for bin/watch.mjs --prove: the key file is a Solana keypair JSON the operator made (never printed, never ~/keys) */
export async function proveCherryPick({ rpcUrl, keyFile, finding }) {
  if (!keyFile || !fs.existsSync(keyFile)) throw new Error('--key <prover keypair file> is required to prove');
  const findingIdl = JSON.parse(fs.readFileSync(path.join(repo, 'program/idl/finding.json'), 'utf8'));
  const apostilleIdl = JSON.parse(fs.readFileSync(path.join(repo, 'vendor/apostille/apostille.json'), 'utf8'));
  const p = await prover({ rpcUrl, findingIdl, apostilleIdl });
  const signer = p.web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyFile, 'utf8'))));
  return p.prove(finding, signer);
}
