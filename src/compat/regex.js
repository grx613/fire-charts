// Fire Charts — Pine Script compatible mode: regular expressions of str.match().
// Our own matcher, not RegExp: a pattern written by a user must not be able to
// hang the page or the server (a backtracking engine takes exponential time on
// "(a+)+b"). The pattern is compiled to a small program and run as a set of
// threads over the text (a Pike machine): the work is at most the length of
// the text times the length of the program, and it is paid for step by step.
// The syntax is the one of the language's patterns (Java style): literals, .,
// [classes] with ranges and negation, \d \w \s \D \W \S, \t \n \r \f \e \xhh
// \uhhhh, \Q…\E, groups (…) (?:…) (?<name>…), alternation |, quantifiers
// * + ? {n} {n,} {n,m} with lazy ? and possessive + forms, anchors ^ $ \A \z \Z
// \b \B, the flag (?i) at the start. Lookaround and back references are
// reported as unsupported. The leftmost match wins, then the order of the
// alternatives and the greed of the quantifiers — the same match a
// backtracking engine finds. docs/COMPAT.md, "Texts".

export const REGEX_LIMITS = Object.freeze({ pattern: 1000, program: 10000 });

export class RegexError extends Error {}

// ---------------------------------------------------------------- parsing → a tree
const isWord = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isDigit = (c) => c >= 48 && c <= 57;
const isSpace = (c) => c === 32 || (c >= 9 && c <= 13);
const isLineEnd = (c) => c === 10 || c === 13 || c === 0x85 || c === 0x2028 || c === 0x2029;
const CLASS = {
  d: isDigit,
  D: (c) => !isDigit(c),
  w: isWord,
  W: (c) => !isWord(c),
  s: isSpace,
  S: (c) => !isSpace(c),
};
const ESC = { t: 9, n: 10, r: 13, f: 12, e: 27, a: 7 };

function parse(src) {
  let i = 0;
  let flagI = false;
  if (src.startsWith('(?i)')) {
    flagI = true;
    i = 4;
  }
  const peek = () => src[i];
  const bad = (what) => {
    throw new RegexError(what);
  };
  // One escaped character after "\" → { char } or { test } or { assert }
  function escape(inClass) {
    const ch = src[i++];
    if (ch === undefined) bad('the pattern ends with "\\"');
    if (CLASS[ch]) return { test: CLASS[ch] };
    if (ESC[ch] !== undefined) return { char: ESC[ch] };
    if (ch === '0') {
      const m = /^[0-7]{1,3}/.exec(src.slice(i));
      if (!m) bad('bad octal escape');
      i += m[0].length;
      return { char: parseInt(m[0], 8) };
    }
    if (ch === 'x' || ch === 'u') {
      const n = ch === 'x' ? 2 : 4;
      const hex = src.slice(i, i + n);
      if (hex.length !== n || !/^[0-9a-fA-F]+$/.test(hex)) bad(`bad \\${ch} escape`);
      i += n;
      return { char: parseInt(hex, 16) };
    }
    if (!inClass && 'bBAzZG'.includes(ch)) return { assert: ch };
    if (/[0-9]/.test(ch) || ch === 'k') bad('back references are not supported');
    if (/[pPRXhHvVN]/.test(ch)) bad(`\\${ch} is not supported`);
    if (/[a-zA-Z]/.test(ch)) bad(`unknown escape \\${ch}`);
    return { char: ch.charCodeAt(0) };
  }
  function charClass() {
    // after "["
    let neg = false;
    if (peek() === '^') {
      neg = true;
      i++;
    }
    const items = [];
    let first = true;
    while (i < src.length && (src[i] !== ']' || first)) {
      first = false;
      if (src[i] === '[' || (src[i] === '&' && src[i + 1] === '&')) bad('nested classes are not supported');
      let lo;
      if (src[i] === '\\') {
        i++;
        const e = escape(true);
        if (e.test) {
          items.push(e.test);
          continue;
        }
        lo = e.char;
      } else lo = src.charCodeAt(i++);
      if (src[i] === '-' && src[i + 1] !== undefined && src[i + 1] !== ']') {
        i++;
        let hi;
        if (src[i] === '\\') {
          i++;
          const e = escape(true);
          if (e.test) bad('a range cannot end with a class');
          hi = e.char;
        } else hi = src.charCodeAt(i++);
        if (hi < lo) bad('bad range in a class');
        items.push((c) => c >= lo && c <= hi);
      } else {
        const one = lo;
        items.push((c) => c === one);
      }
    }
    if (src[i] !== ']') bad('a class is not closed');
    i++;
    return { t: 'set', test: (c) => items.some((f) => f(c)) !== neg };
  }
  function atom() {
    const ch = src[i];
    if (ch === '(') {
      i++;
      if (src[i] === '?') {
        if (src[i + 1] === ':') i += 2;
        else if (src[i + 1] === '<' && /[a-zA-Z]/.test(src[i + 2] || '')) {
          const end = src.indexOf('>', i);
          if (end < 0) bad('a group name is not closed');
          i = end + 1;
        } else bad('lookaround and inline flags inside the pattern are not supported');
      }
      const inner = alt();
      if (src[i] !== ')') bad('a group is not closed');
      i++;
      return inner;
    }
    if (ch === '[') {
      i++;
      return charClass();
    }
    if (ch === '.') {
      i++;
      return { t: 'set', test: (c) => !isLineEnd(c) };
    }
    if (ch === '^') {
      i++;
      return { t: 'assert', kind: '^' };
    }
    if (ch === '$') {
      i++;
      return { t: 'assert', kind: '$' };
    }
    if (ch === '\\') {
      i++;
      if (src[i] === 'Q') {
        const end = src.indexOf('\\E', i + 1);
        const text = end < 0 ? src.slice(i + 1) : src.slice(i + 1, end);
        i = end < 0 ? src.length : end + 2;
        return { t: 'seq', items: Array.from(text, (c) => ({ t: 'char', code: c.charCodeAt(0) })) };
      }
      const e = escape(false);
      if (e.assert) return { t: 'assert', kind: e.assert === 'Z' ? '$' : e.assert };
      if (e.test) return { t: 'set', test: e.test };
      return { t: 'char', code: e.char };
    }
    if (ch === ')' || ch === '|') return null;
    if (ch === '*' || ch === '+' || ch === '?' || ch === '{') bad(`nothing to repeat before "${ch}"`);
    i++;
    return { t: 'char', code: ch.charCodeAt(0) };
  }
  function repeat(node) {
    for (;;) {
      const ch = src[i];
      let min;
      let max;
      if (ch === '*') [min, max] = [0, Infinity];
      else if (ch === '+') [min, max] = [1, Infinity];
      else if (ch === '?') [min, max] = [0, 1];
      else if (ch === '{') {
        const m = /^\{(\d{1,4})(,(\d{0,4}))?\}/.exec(src.slice(i));
        if (!m) return node;
        min = Number(m[1]);
        max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3]);
        if (max < min) bad('bad repetition {n,m}');
        i += m[0].length - 1;
      } else return node;
      i++;
      let lazy = false;
      if (src[i] === '?') {
        lazy = true;
        i++;
      } else if (src[i] === '+') i++; // possessive: as greedy
      if (node.t === 'assert') continue; // a repeated anchor is the anchor
      node = { t: 'rep', node, min, max, lazy };
    }
  }
  function seq() {
    const items = [];
    while (i < src.length && src[i] !== '|' && src[i] !== ')') {
      const a = atom();
      if (!a) break;
      items.push(repeat(a));
    }
    return { t: 'seq', items };
  }
  function alt() {
    const list = [seq()];
    while (src[i] === '|') {
      i++;
      list.push(seq());
    }
    return list.length === 1 ? list[0] : { t: 'alt', list };
  }
  const tree = alt();
  if (i < src.length) bad(src[i] === ')' ? 'unmatched ")"' : `unexpected "${src[i]}"`);
  return { tree, flagI };
}

// ---------------------------------------------------------------- the program
// [op, a, b]: 0 test(a) → next, 1 split a | b (a first), 2 jump a, 3 assert a, 4 match
function compileTree({ tree, flagI }) {
  const prog = [];
  const emit = (ins) => {
    if (prog.length >= REGEX_LIMITS.program) throw new RegexError('the pattern is too large');
    prog.push(ins);
    return prog.length - 1;
  };
  const fold = (c) => (c >= 65 && c <= 90 ? c + 32 : c);
  const testOf = (node) => {
    if (node.t === 'char') {
      const code = node.code;
      if (!flagI) return (c) => c === code;
      const f = fold(code);
      return (c) => fold(c) === f;
    }
    const t = node.test;
    if (!flagI) return t;
    return (c) => t(c) || t(fold(c)) || (c >= 97 && c <= 122 && t(c - 32));
  };
  function gen(node) {
    switch (node.t) {
      case 'char':
      case 'set':
        emit([0, testOf(node)]);
        return;
      case 'assert':
        emit([3, node.kind]);
        return;
      case 'seq':
        for (const x of node.items) gen(x);
        return;
      case 'alt': {
        const jumps = [];
        node.list.forEach((x, k) => {
          if (k < node.list.length - 1) {
            const s = emit([1, 0, 0]);
            prog[s][1] = prog.length;
            gen(x);
            jumps.push(emit([2, 0]));
            prog[s][2] = prog.length;
          } else gen(x);
        });
        for (const j of jumps) prog[j][1] = prog.length;
        return;
      }
      case 'rep': {
        const { min, max, lazy } = node;
        for (let k = 0; k < min; k++) gen(node.node);
        if (max === Infinity) {
          const s = emit([1, 0, 0]);
          gen(node.node);
          emit([2, s]);
          const out = prog.length;
          prog[s][1] = lazy ? out : s + 1;
          prog[s][2] = lazy ? s + 1 : out;
        } else {
          const splits = [];
          for (let k = min; k < max; k++) {
            const s = emit([1, 0, 0]);
            splits.push(s);
            gen(node.node);
          }
          const out = prog.length;
          for (const s of splits) {
            prog[s][1] = lazy ? out : s + 1;
            prog[s][2] = lazy ? s + 1 : out;
          }
        }
        return;
      }
      default:
        throw new RegexError('bad pattern');
    }
  }
  gen(tree);
  emit([4]);
  return prog;
}

const progs = new Map();
/** Compiles a pattern once (a small cache): the program, or a RegexError. */
export function compileRegex(pattern) {
  const src = String(pattern);
  if (src.length > REGEX_LIMITS.pattern) throw new RegexError(`the pattern is longer than ${REGEX_LIMITS.pattern} characters`);
  let p = progs.get(src);
  if (!p) {
    p = compileTree(parse(src));
    if (progs.size > 64) progs.clear();
    progs.set(src, p);
  }
  return p;
}

// ---------------------------------------------------------------- running
function holds(kind, s, pos) {
  const len = s.length;
  const prev = pos > 0 ? s.charCodeAt(pos - 1) : -1;
  const next = pos < len ? s.charCodeAt(pos) : -1;
  switch (kind) {
    case '^':
    case 'A':
      return pos === 0;
    case '$':
      // the end, or before the final line terminator ("\r\n" is one)
      return pos === len || (pos === len - 1 && isLineEnd(next) && !(next === 10 && prev === 13)) || (pos === len - 2 && next === 13 && s.charCodeAt(pos + 1) === 10);
    case 'z':
      return pos === len;
    case 'b':
    case 'B': {
      const at = (prev >= 0 && isWord(prev)) !== (next >= 0 && isWord(next));
      return kind === 'b' ? at : !at;
    }
    case 'G':
      return pos === 0;
    default:
      return false;
  }
}

/**
 * The first match of `pattern` in `text` (leftmost; among matches starting
 * there — the one a backtracking engine prefers), or '' when there is none.
 * charge(k) is called as the work goes (it may throw to stop the run).
 */
export function regexMatch(pattern, text, charge = () => {}) {
  const prog = compileRegex(pattern);
  const s = String(text);
  const n = prog.length;
  let cur = [];
  let next = [];
  const mark = new Int32Array(n).fill(-1);
  let gen = 0;
  let found = null;
  let steps = 0;
  const pay = (k) => {
    steps += k;
    if (steps >= 1024) {
      charge(steps);
      steps = 0;
    }
  };
  // The closure of one thread at position pos, in the order of priority
  const stack = [];
  function add(list, pc0, start, pos) {
    stack.push(pc0);
    while (stack.length) {
      const pc = stack.pop();
      if (mark[pc] === gen) continue;
      mark[pc] = gen;
      pay(1);
      const ins = prog[pc];
      switch (ins[0]) {
        case 1:
          stack.push(ins[2], ins[1]);
          break;
        case 2:
          stack.push(ins[1]);
          break;
        case 3:
          if (holds(ins[1], s, pos)) stack.push(pc + 1);
          break;
        default:
          list.push(pc, start);
      }
    }
  }
  for (let pos = 0; pos <= s.length; pos++) {
    gen++;
    // the threads carried from the previous position are already in cur; a new start has the lowest priority
    if (!found) {
      const carried = cur;
      cur = [];
      for (let k = 0; k < carried.length; k += 2) add(cur, carried[k], carried[k + 1], pos);
      add(cur, 0, pos, pos);
    } else {
      const carried = cur;
      cur = [];
      for (let k = 0; k < carried.length; k += 2) add(cur, carried[k], carried[k + 1], pos);
    }
    if (!cur.length) {
      if (found) break;
      continue; // no thread here: the next position starts a new one
    }
    next = [];
    const c = pos < s.length ? s.charCodeAt(pos) : -1;
    for (let k = 0; k < cur.length; k += 2) {
      const pc = cur[k];
      const ins = prog[pc];
      pay(1);
      if (ins[0] === 4) {
        found = [cur[k + 1], pos];
        break; // the threads after this one have a lower priority
      }
      if (c >= 0 && ins[1](c)) next.push(pc + 1, cur[k + 1]);
    }
    cur = next;
  }
  if (steps) charge(steps);
  return found ? s.slice(found[0], found[1]) : '';
}
