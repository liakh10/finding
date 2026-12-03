// House rule (owner): nothing about closing the project on any public surface. The reports are rendered from other parts' files,
// so the build filters them: a section whose heading mentions closing is dropped whole; in a paragraph the sentence goes; in a
// list item or a table row the clause (between commas, semicolons or brackets) goes; an audit item about closing is not
// published. A page that lost anything does not link its full source file. "closing quote" (and brace, bracket, tag, fence)
// is JSON or Markdown syntax, not the project, and stays.
export const CLOSING = /\b(wind[- ]?downs?|close_config|closing run|at closing|closing the (program|project)|close the (program|project)|shut ?downs?|sunset)\b|\bclosing\b(?!\s+(quote|quotes|brace|bracket|tag|fence|delimiter|parenthesis))/i;

export const mentionsClosing = s => CLOSING.test(String(s ?? ''));

/** drop clauses that mention closing from one line of text; keeps brackets balanced */
function clauses(text) {
  // split on ", " "; " and bracketed groups, keeping the separators
  const parts = text.split(/(\s*\([^()]*\)|,\s+|;\s+)/);
  let out = '', dropped = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (/^,\s+$|^;\s+$/.test(p)) { out += p; dropped = false; continue; }
    // the bracketed reference right after a dropped clause belongs to it, e.g. "... leaves no account (W1-W3)"
    if (dropped && /^\s*\([^()]*\)$/.test(p)) continue;
    dropped = false;
    if (mentionsClosing(p)) {
      dropped = true;
      const br = /^(\s*)\(([^()]*)\)$/.exec(p);
      if (br) { const inner = clauses(br[2]).trim(); if (inner && !mentionsClosing(inner)) out += `${br[1]}(${inner})`; continue; }
      out = out.replace(/(,|;)\s+$/, '');          // drop the separator before the clause
      if (parts[i + 1] && /^,\s+$|^;\s+$/.test(parts[i + 1]) && !out) i++;
      continue;
    }
    out += p;
  }
  out = out.replace(/^(,|;)\s+/, '').replace(/\s+(,|;)/g, '$1');
  // balance brackets a dropped clause may have broken
  const open = (out.match(/\(/g) || []).length, close = (out.match(/\)/g) || []).length;
  if (close > open) for (let k = close - open; k > 0; k--) out = out.replace(/\)(?![^(]*\()/, '');
  if (open > close) out = out.replace(/\s*\((?![^(]*\))[^(]*$/, '');
  return out;
}

/** a paragraph with the clauses that mention closing taken out (a sentence goes only when nothing else is left of it) */
function sentences(text) {
  const s = text.split(/(?<=[.!?])\s+(?=[A-Z`*(])/);
  return s.map(x => {
    if (!mentionsClosing(x)) return x;
    let k = clauses(x).trim();
    if (!k || mentionsClosing(k)) return '';
    if (!/[.!?:]$/.test(k)) k += '.';
    return k;
  }).filter(Boolean).join(' ');
}

/** filter a Markdown body; returns { body, changed } */
export function filterClosing(md) {
  const lines = String(md).split('\n');
  const out = [];
  let changed = false, skipDepth = 0, inCode = false;
  let para = [];
  const flush = () => {
    if (!para.length) return;
    const text = para.join('\n');
    if (mentionsClosing(text)) {
      changed = true;
      const kept = sentences(para.join(' ')).trim();
      if (kept) out.push(kept);
    } else out.push(...para);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) { flush(); inCode = !inCode; if (!skipDepth) out.push(line); continue; }
    const h = /^(#{1,6})\s/.exec(line);
    if (!inCode && h) {
      flush();
      const depth = h[1].length;
      if (skipDepth && depth > skipDepth) continue;
      skipDepth = 0;
      if (mentionsClosing(line)) { skipDepth = depth; changed = true; continue; }
      out.push(line); continue;
    }
    if (skipDepth) { changed = true; continue; }
    if (inCode) { if (mentionsClosing(line)) { changed = true; continue; } out.push(line); continue; }
    if (/^\s*\|/.test(line) || /^\s*([-*+]|\d+\.)\s/.test(line) || /^\s*>/.test(line)) {
      flush();
      if (!mentionsClosing(line)) { out.push(line); continue; }
      changed = true;
      if (/^\s*\|/.test(line)) {
        const cells = line.split('|').map(c => (mentionsClosing(c) ? ` ${clauses(c.trim())} ` : c));
        const row = cells.join('|');
        out.push(mentionsClosing(row) ? '' : row);
      } else {
        const m = /^(\s*(?:[-*+]|\d+\.|>)\s+)(.*)$/.exec(line);
        const kept = clauses(m[2]).trim();
        if (kept && !mentionsClosing(kept)) out.push(m[1] + kept);
      }
      continue;
    }
    if (!line.trim()) { flush(); out.push(line); continue; }
    para.push(line);
  }
  flush();
  return { body: out.join('\n').replace(/\n{3,}/g, '\n\n'), changed };
}
