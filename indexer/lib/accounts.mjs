/* Every account the finding program ever created, learned from its own history (events and instruction data), so the wind-down and
   any audit can enumerate them by address with no getProgramAccounts (A2-13, Agave 5.0). Kinds and their source:
     config, review_fund, treasury   fixed PDAs                       template   propose_template (drafts too), TemplateProposed
     bench      BenchProposed                                         roll       RollOpened (["roll", u16 provider, u16 page])
     clerk      ClerkRegistered (["clerk", key])                      record     create_record, CaseAsked.record
     case, finding   CaseAsked (["finding", case])                    review     ReviewRequested.review
     take       SeatTaken (["take", case, u8 seat, clerk])            answer     open_answer (["answer", case, u8 seat, owner])
   The registry keeps addresses; whether one still exists is a getMultipleAccounts away (bin/accounts.mjs --check). */
import { findPda, fromB58, u16le } from './bytes.mjs';

export function emptyRegistry() { return { v: 1, kinds: {} }; }

export function note(reg, kind, address, slot, extra = {}) {
  if (!address) return;
  const k = reg.kinds[kind] ||= {};
  if (!k[address]) k[address] = { slot, ...extra };
}

/** fold one decoded program instruction (name, accounts map) */
export function noteInstruction(reg, programId, ix, acc, slot) {
  if (ix.name === 'propose_template') note(reg, 'template', acc.template, slot);
  if (ix.name === 'create_record') note(reg, 'record', acc.record, slot);
  if (ix.name === 'open_answer') note(reg, 'answer', acc.buffer, slot, { case: acc.case, seat: ix.args?.seat, owner: acc.owner });
  if (ix.name === 'take_seat') note(reg, 'take', acc.take, slot, { case: acc.case, seat: ix.args?.seat, clerk: acc.key });
}

/** fold one event */
export function noteEvent(reg, programId, ev, slot) {
  const d = ev.data || {};
  const pda = (...s) => findPda(s, programId)[0];
  switch (ev.name) {
    case 'ConfigInitialized':
      note(reg, 'config', pda('config'), slot); note(reg, 'review_fund', pda('pool', Uint8Array.of(1)), slot); note(reg, 'treasury', pda('pool', Uint8Array.of(2)), slot); break;
    case 'TemplateProposed': note(reg, 'template', d.template, slot); break;
    case 'BenchProposed': note(reg, 'bench', pda('bench', u16le(d.bench_id)), slot, { id: d.bench_id }); break;
    case 'RollOpened': note(reg, 'roll', pda('roll', u16le(d.provider), u16le(d.page)), slot, { provider: d.provider, page: d.page }); break;
    case 'ClerkRegistered': note(reg, 'clerk', pda('clerk', fromB58(d.clerk, 32)), slot, { key: d.clerk }); break;
    case 'CaseAsked':
      note(reg, 'case', d.case, slot); note(reg, 'record', d.record, slot);
      note(reg, 'finding', pda('finding', fromB58(d.case, 32)), slot, { case: d.case }); break;
    case 'ReviewRequested': note(reg, 'review', d.review, slot, { case: d.case }); break;
    case 'SeatTaken': note(reg, 'take', pda('take', fromB58(d.case, 32), Uint8Array.of(Number(d.seat)), fromB58(d.clerk, 32)), slot, { case: d.case, seat: d.seat, clerk: d.clerk }); break;
    default: break;
  }
}

/** flat list [{kind, address, ...}] */
export function list(reg) {
  const out = [];
  for (const [kind, m] of Object.entries(reg.kinds)) for (const [address, x] of Object.entries(m)) out.push({ kind, address, ...x });
  return out;
}
