// Fire Charts — Pine Script compatible mode: tokens and the layout of lines.
// The language marks blocks by indentation (4 spaces or a tab per level) and
// lets a long line go on on the next one; this file turns the text into
// tokens with explicit line ends (nl), block starts (in) and block ends (de),
// so the parser never looks at spaces. Our own code, no generated code:
// docs/COMPAT.md describes the mode.
//
// A line continues the previous one when
// - a bracket ( or [ of the previous line is still open;
// - the previous line ends with an operator or a comma (but not with "=>",
//   which opens a block);
// - it is indented deeper than the line it continues by a number of spaces
//   that is not a multiple of 4, or starts with an operator.
import { LIMITS, fail } from './errors.js';

const isDigit = (c) => c >= 48 && c <= 57;
const LETTER = /\p{L}/u;
const isNameStart = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || (c > 127 && c !== 0xa0 && c !== 0xfeff && LETTER.test(String.fromCharCode(c)));
const isNamePart = (c) => isNameStart(c) || isDigit(c);
const isHex = (c) => isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
const TWO = new Set([':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '=>']);
const ONE = new Set(['+', '-', '*', '/', '%', '=', '<', '>', '?', ':', ',', '.', '(', ')', '[', ']']);
// A line that ends with one of these goes on on the next line
const OPEN_END = new Set(['+', '-', '*', '/', '%', '=', ':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<', '<=', '>', '>=', '?', ':', ',', '.']);
const OPEN_END_WORDS = new Set(['and', 'or', 'not']);
// A line that starts with one of these is the end of the previous one
const JOIN_START = new Set(['*', '/', '%', '==', '!=', '<', '<=', '>', '>=', '?', ':', ',', '.', ')', ']', ':=']);
const JOIN_START_WORDS = new Set(['and', 'or']);

const clip = (s) => (s.length > 24 ? `${s.slice(0, 24)}…` : s);

/**
 * Splits a script into tokens. Returns { toks, version, annotations }.
 * Tokens: { k, v, text, line, col } where k is 'num' (v — the number, int —
 * written without a fraction), 'str', 'color' (v — '#rrggbb' or '#rrggbbaa'),
 * 'id', 'op', 'nl', 'in', 'de', 'eof'.
 */
export function lex(src, errors) {
  const bad = (code, line, col, args) => {
    if (errors.length < LIMITS.errors) errors.push(fail(code, { line, col }, args));
  };
  let version = null;
  const annotations = [];
  // Physical lines: their indentation and their tokens
  const lines = [];
  let depth = 0; // brackets open across lines
  const rows = src.split(/\r\n|\r|\n/);
  for (let r = 0; r < rows.length; r++) {
    const lineNo = r + 1;
    let text = rows[r];
    // Indentation: a tab counts as four spaces
    let i = 0;
    let indent = 0;
    for (; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 32) indent++;
      else if (c === 9) indent += 4 - (indent % 4);
      else if (c === 0xa0 || c === 0xfeff) indent++;
      else break;
    }
    const toks = [];
    const push = (k, v, at, raw) => toks.push({ k, v, text: raw === undefined ? String(v) : raw, line: lineNo, col: at + 1 });
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 0xa0 || c === 0xfeff) {
        i++;
        continue;
      }
      if (c === 47 && text.charCodeAt(i + 1) === 47) {
        const note = text.slice(i + 2).trim();
        const m = /^@version\s*=\s*(\d+)/.exec(note);
        if (m && version === null) version = Number(m[1]);
        else if (note.startsWith('@')) annotations.push(note);
        break;
      }
      if (isDigit(c) || (c === 46 && isDigit(text.charCodeAt(i + 1)))) {
        let j = i;
        while (isDigit(text.charCodeAt(j))) j++;
        let int = true;
        if (text.charCodeAt(j) === 46 && !isNameStart(text.charCodeAt(j + 1))) {
          int = false;
          j++;
          while (isDigit(text.charCodeAt(j))) j++;
        }
        const e = text.charCodeAt(j);
        if (e === 69 || e === 101) {
          let k = j + 1;
          if (text.charCodeAt(k) === 43 || text.charCodeAt(k) === 45) k++;
          if (isDigit(text.charCodeAt(k))) {
            while (isDigit(text.charCodeAt(k))) k++;
            j = k;
            int = false;
          }
        }
        let stop = j;
        while (isNamePart(text.charCodeAt(stop))) stop++;
        const raw = text.slice(i, stop);
        const v = Number(text.slice(i, j));
        if (stop !== j || !Number.isFinite(v)) bad('E_NUMBER', lineNo, i + 1, { text: clip(raw) });
        else toks.push({ k: 'num', v, int, text: raw, line: lineNo, col: i + 1 });
        i = stop;
        continue;
      }
      if (isNameStart(c)) {
        let j = i + 1;
        while (isNamePart(text.charCodeAt(j))) j++;
        if (j - i > LIMITS.name) bad('E_NAME_LONG', lineNo, i + 1, { max: LIMITS.name });
        else push('id', text.slice(i, j), i);
        i = j;
        continue;
      }
      if (c === 34 || c === 39) {
        let j = i + 1;
        let v = '';
        let closed = false;
        while (j < text.length) {
          const x = text.charCodeAt(j);
          if (x === c) {
            closed = true;
            break;
          }
          if (x === 92 && j + 1 < text.length) {
            const y = text[j + 1];
            v += y === 'n' ? '\n' : y === 't' ? '\t' : y;
            j += 2;
            continue;
          }
          v += text[j];
          j++;
        }
        // A text in quotes wrapped onto the next line (indented): it goes on there, the line break is not part of it.
        // The indent is spaces and tabs; what follows may be any character (a banner of a script: no-break spaces and dashes)
        if (!closed && r + 1 < rows.length && /^[ \t]+[^ \t]/.test(rows[r + 1]) && j - i < LIMITS.string) {
          text = text.slice(0, j) + rows[r + 1].replace(/^[ \t]+/, '');
          rows[r + 1] = '';
          r++;
          continue;
        }
        if (!closed) {
          bad('E_STRING_OPEN', lineNo, i + 1, {});
          i = text.length;
          continue;
        }
        if (v.length > LIMITS.string) bad('E_STRING_LONG', lineNo, i + 1, { max: LIMITS.string });
        else push('str', v, i, text.slice(i, j + 1));
        i = j + 1;
        continue;
      }
      if (c === 35) {
        let j = i + 1;
        while (isHex(text.charCodeAt(j))) j++;
        const hex = text.slice(i + 1, j).toLowerCase();
        if ((hex.length !== 6 && hex.length !== 8) || isNamePart(text.charCodeAt(j))) {
          bad('E_COLOR', lineNo, i + 1, { text: clip(text.slice(i, Math.max(j, i + 1))) });
          i = Math.max(j, i + 1);
          continue;
        }
        push('color', `#${hex}`, i, text.slice(i, j));
        i = j;
        continue;
      }
      const two = text.slice(i, i + 2);
      if (two === '&&' || two === '||') {
        bad('E_OPERATOR_WORD', lineNo, i + 1, { text: two });
        i += 2;
        continue;
      }
      if (TWO.has(two)) {
        push('op', two, i);
        i += 2;
        continue;
      }
      const one = text[i];
      if (ONE.has(one)) {
        if (one === '(' || one === '[') depth++;
        else if ((one === ')' || one === ']') && depth > 0) depth--;
        push('op', one, i);
        i++;
        continue;
      }
      if (one === '!') {
        bad('E_OPERATOR_WORD', lineNo, i + 1, { text: one });
        i++;
        continue;
      }
      const cp = String.fromCodePoint(text.codePointAt(i));
      bad('E_CHAR', lineNo, i + 1, { text: cp });
      i += cp.length;
    }
    lines.push({ line: lineNo, indent, toks, depth });
  }

  // Logical lines: a physical line either starts a statement or goes on with the previous one
  const logical = [];
  let cur = null;
  let open = 0;
  for (const ln of lines) {
    if (!ln.toks.length) continue;
    const first = ln.toks[0];
    let joins = false;
    if (cur) {
      const last = cur.toks[cur.toks.length - 1];
      const lastOpen = last.k === 'op' ? OPEN_END.has(last.v) : last.k === 'id' && OPEN_END_WORDS.has(last.v);
      const firstJoins = first.k === 'op' ? JOIN_START.has(first.v) : first.k === 'id' && JOIN_START_WORDS.has(first.v);
      if (open > 0 || lastOpen) joins = true;
      else if (ln.indent > cur.indent && (ln.indent % 4 !== 0 || firstJoins)) joins = true;
    }
    if (joins) {
      // A line joined only by its indentation: a wrong block indentation is the likely mistake if it does not parse
      if (!(open > 0) && ln.indent % 4 !== 0) ln.toks[0].joined = true;
      for (const t of ln.toks) cur.toks.push(t);
    } else {
      cur = { line: ln.line, indent: ln.indent, toks: ln.toks.slice() };
      logical.push(cur);
    }
    open = ln.depth;
  }

  // Blocks: indentation in steps of 4
  const toks = [];
  const stack = [0];
  const tok = (k, at) => ({ k, v: '', text: '', line: at.line, col: at.col });
  for (const ll of logical) {
    const at = ll.toks[0];
    const top = stack[stack.length - 1];
    if (ll.indent > top) {
      if (ll.indent % 4 !== 0) bad('E_INDENT', ll.line, 1, {});
      stack.push(ll.indent);
      toks.push(tok('in', at));
    } else if (ll.indent < top) {
      while (stack.length > 1 && stack[stack.length - 1] > ll.indent) {
        stack.pop();
        toks.push(tok('de', at));
      }
      if (stack[stack.length - 1] !== ll.indent) bad('E_INDENT', ll.line, 1, {});
    }
    for (const t of ll.toks) toks.push(t);
    const last = ll.toks[ll.toks.length - 1];
    toks.push({ k: 'nl', v: '', text: '', line: last.line, col: last.col + last.text.length });
  }
  const lastLine = lines.length ? lines[lines.length - 1].line : 1;
  const eofAt = { line: lastLine, col: 1 };
  while (stack.length > 1) {
    stack.pop();
    toks.push(tok('de', eofAt));
  }
  toks.push(tok('eof', eofAt));
  return { toks, version, annotations };
}
