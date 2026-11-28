// Fire Charts — the formula language for custom indicators and trading
// strategies: parser and calculator, no interface and no chart engine here, so
// the same file runs in Node tests. Language reference: docs/SCRIPT.md.
//
//   const script = compile(source);
//   if (script.ok) {
//     const out = script.run(bars, [14, 2]);   // bars: [{ timestamp, open, high, low, close, volume? }]
//     out.plots[0].values;                      // one number (or null) per bar
//     out.strategy?.trades;                     // a script with strategy(): the simulated trades
//   }
//
// A script is a list of formulas over candle series: no loops, no user
// functions, no objects — every script finishes, and it cannot reach anything
// but the numbers it was given. A strategy adds orders — long(), short(),
// exit() — and the state of the position; the orders are filled by the
// simulator in this file ("strategy: orders and fills" below), statistics over
// its result are in backtest.js.
//
// Safety rules of this file (keep them when you change it):
// - The source is never executed as code: it is split into tokens, parsed by
//   recursive descent into a tree, and the tree is walked. No dynamic code
//   generation of any kind.
// - Names from a script are looked up only in Maps and Sets, never as object
//   properties, so "constructor" or "__proto__" are just unknown names.
// - The language has no member access, no indexing by name and no values other
//   than numbers, number series and short strings (titles and colors).
// - Size, nesting, number of outputs and the amount of work per run are capped
//   by LIMITS. Going over a cap is an error with a code, never a hang.
// - compile() and run() do not throw: problems come back as { ok: false, errors }.
//
// other(x, symbol?, interval?) — x over the bars of another symbol or interval —
// is the only thing that needs more than the chart's bars: compile() lists what
// a script needs (requires; requests() makes it concrete for a chart), the host
// loads it and gives it to run(bars, values, { symbol, interval, data }). The
// contract and the alignment in time are in script-data.js (pure functions,
// with intervals.js — the only other files the engine relies on), so that any
// other engine with the same interface can share them.
import { DATA_LIMITS, DATA_ERRORS, alignIndex, alignValues, concreteRequests, okSymbol, requestKey, requestLabel, shorterTf } from './script-data.js';
import { canonTf } from './intervals.js';

export const SCRIPT_VERSION = 1;

export const LIMITS = Object.freeze({
  source: 20000, // characters in a script
  nodes: 4000, // nodes of the syntax tree
  depth: 100, // nesting of brackets and operators
  name: 40, // characters in a name
  string: 80, // characters in a quoted text
  vars: 200, // named values
  inputs: 16, // input() calls
  plots: 32, // plot() and hist() calls together
  hlines: 32, // hline() calls
  markers: 16, // marker() calls
  labels: 16, // label() calls
  labelText: 40, // characters in the text of a label() or the title of a table() row
  fills: 16, // fill(), background() and barcolor() calls together
  rows: 12, // table() calls
  alerts: 16, // alert() calls
  orders: 16, // long(), short() and exit() calls together
  data: DATA_LIMITS.perScript, // other symbols and intervals of other() — distinct pairs
  trades: 20000, // closed trades in one run() of a strategy
  args: 10, // arguments of min(), max(), avg()
  errors: 20, // errors reported by one compile()
  length: 100000, // window length and history offset
  bars: 100000, // candles in one run()
  ops: 20000000, // elementary operations in one run()
});

// Error texts by code. The interface translates them by code and fills the
// same {placeholders} from error.args.
export const ERRORS = Object.freeze({
  E_TOO_LONG: 'The script is longer than {max} characters',
  E_CHAR: 'Unexpected character "{text}"',
  E_OPERATOR_WORD: 'Use the words "and", "or", "not" instead of "{text}"',
  E_STRING_OPEN: 'The text in quotes is not closed',
  E_STRING_LONG: 'A text in quotes is longer than {max} characters',
  E_NUMBER: 'Bad number "{text}"',
  E_NAME_LONG: 'A name is longer than {max} characters',
  E_UNEXPECTED: 'Unexpected "{text}"',
  E_UNEXPECTED_END: 'The line ends too early',
  E_CLOSE: 'Missing "{text}"',
  E_ASSIGN_COMPARE: 'Use "==" to compare: "=" only gives a name to a value',
  E_CHAIN_COMPARE: 'Comparisons cannot be chained: join them with "and"',
  E_RESERVED: '"{name}" is a reserved word and cannot be used as a name',
  E_ASSIGN_BUILTIN: '"{name}" is a built-in series and cannot be reassigned',
  E_UNKNOWN_NAME: 'Unknown name "{name}"',
  E_FUNCTION_VALUE: '"{name}" is a function: call it with parentheses',
  E_UNKNOWN_FUNCTION: 'Unknown function "{name}"',
  E_NOT_FUNCTION: '"{name}" is a value, not a function',
  E_ARG_COUNT: '{name}() takes at most {max} arguments',
  E_ARG_MISSING: '{name}() needs the argument "{arg}"',
  E_ARG_UNKNOWN: '{name}() has no argument "{arg}"',
  E_ARG_TWICE: '{name}(): the argument "{arg}" is given twice',
  E_ARG_ORDER: 'Arguments without a name must come before the named ones',
  E_ARG_NUMBER: '{name}(): "{arg}" must be a number or a series',
  E_ARG_SCALAR: '{name}(): "{arg}" must be a single number, not a series',
  E_ARG_LITERAL: '{name}(): "{arg}" must be a number written in place',
  E_ARG_BOOL: '{name}(): "{arg}" must be true or false',
  E_ARG_TEXT: '{name}(): "{arg}" must be a text in quotes',
  E_ARG_COLOR: '{name}(): "{arg}" must be a color',
  E_ARG_OPTION: '{name}(): "{arg}" must be one of: {list}',
  E_ARG_RANGE: '{name}(): "{arg}" must be from {min} to {max}',
  E_COLOR: 'Bad color "{text}": use "#rrggbb" or a color name',
  E_NEED_NUMBER: 'A number or a series is expected here, not a text',
  E_TERNARY_MIX: 'Both results of "? :" must be numbers, or both must be texts',
  E_NO_VALUE: '{name}() does not return a value',
  E_NO_EFFECT: 'This line does nothing: give the result a name or plot it',
  E_LENGTH: '{name}(): the length must be from 1 to {max}',
  E_OFFSET: 'The offset in [] must be a single number from 0 to {max}',
  E_INPUT_RANGE: 'input(): the default value must be between min and max',
  E_INPUT_STEP: 'input(): the step must be greater than zero',
  E_ONCE: '{name}() can be used only once',
  E_NO_OUTPUT: 'The script draws nothing: add plot(), hist(), hline() or marker()',
  E_NODES: 'The script is too large',
  E_DEPTH: 'The formula is too deep or too long: split it into several lines',
  E_VARS: 'Too many names: the limit is {max}',
  E_INPUTS: 'Too many inputs: the limit is {max}',
  E_PLOTS: 'Too many plots: the limit is {max}',
  E_HLINES: 'Too many horizontal lines: the limit is {max}',
  E_MARKERS: 'Too many marker sets: the limit is {max}',
  E_BARS: 'Too many candles: the limit is {max}',
  E_BUDGET: 'The script is too heavy for this number of candles',
  E_NOT_COMPILED: 'The script has errors and cannot run',
  E_STRATEGY_ONLY: '"{name}" works only in a strategy: add strategy() to the script',
  E_NO_ORDERS: 'The strategy places no orders: add long(), short() or exit()',
  E_ORDERS: 'Too many order commands: the limit is {max}',
  E_ORDER_PRICE: '{name}(): give "limit" or "stop", not both',
  E_ORDER_STATE: '{name}(): "{arg}" cannot take a history function of the position state — only the state itself, arithmetic and [n]',
  E_TRADES: 'The strategy makes more than {max} trades: test fewer candles',
  E_LABEL_CALLS: 'Too many {name}() calls: the limit is {max}',
  E_LABEL_TEXT: '{name}(): the text is longer than {max} characters',
  E_LABEL_VALUE: '{name}(): the text asks for a value, but no value is given',
  E_LABEL_OVERLAY: '{name}() colors the candles: add overlay(true)',
  E_DATA_LIMIT: 'A script may use at most {max} other symbols and intervals',
  E_DATA_SYMBOL: '{name}(): "{text}" is not a symbol',
  E_DATA_INTERVAL: '{name}(): "{text}" is not an interval: write 1min, 5min, 1h, 4h, 1d, 1w, 1mo or one of your own like 45min, 3h, 2d',
  E_DATA_SAME: '{name}(): give another symbol or another interval',
  E_DATA_NESTED: '{name}() cannot be used inside the formula of another {name}()',
  E_DATA_STATE: '{name}(): the formula cannot use the state of the position',
  E_DATA_LOWER: '{name}(): the interval {text} is shorter than the interval of the chart — use the same one or a longer one',
  E_DATA_CHART: '{name}(): the symbol and the interval of the chart are not known',
  E_DATA_WAIT: 'Waiting for the data of {text}',
  E_DATA_MISSING: 'There is no symbol {text}',
  E_DATA_NO_INTERVAL: 'There are no bars of {text}',
  E_DATA_FAILED: 'Could not load the data of {text}',
  E_DATA_TOO_MANY: 'Too many other symbols and intervals on this chart: the limit is {max}',
  E_ALERT_MANY: 'Too many alert() calls: the limit is {max}',
  E_INTERNAL: 'Internal error',
});

// Named colors a script may use instead of "#rrggbb". Output colors are always hex.
export const COLORS = Object.freeze({
  red: '#ef5350', green: '#26a69a', blue: '#3b9eff', orange: '#f5a524', yellow: '#f2c94c', purple: '#a66bff',
  pink: '#f06292', teal: '#14b8a6', aqua: '#22d3ee', lime: '#9ccc65', gray: '#8a8f98', white: '#ffffff', black: '#000000',
});
const COLOR_NAMES = new Map(Object.entries(COLORS));
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
// A color string of a script → '#hex', or null when it is not a color
export function colorOf(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim().toLowerCase();
  if (HEX_COLOR.test(s)) return s;
  return COLOR_NAMES.get(s) || null;
}

export const KEYWORDS = Object.freeze(['and', 'or', 'not', 'true', 'false', 'na']);
export const SERIES = Object.freeze(['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'time', 'index', 'tr']);
// State of a strategy's position at the close of each candle (only in a script with strategy())
export const STATE = Object.freeze(['position_size', 'position_price', 'position_bars', 'open_profit', 'equity']);
// How strategy(size = …) is read: percent of equity, amount of money, number of units
export const SIZINGS = Object.freeze(['percent', 'cash', 'units']);
const RESERVED = new Set(KEYWORDS);
const SERIES_SET = new Set(SERIES);
const STATE_SET = new Set(STATE);
const LINE_STYLES = ['solid', 'dashed', 'dotted'];
const MARKER_SHAPES = ['up', 'down', 'circle', 'square', 'diamond', 'cross', 'xcross', 'flag'];
const PLACES = ['above', 'below'];
const LABEL_SHAPES = ['callout', 'box', 'text'];
const LABEL_SIZES = ['small', 'normal', 'large'];
// A label text asks for its value: "{}" or "{value}" (as in alert()) — the value, "{+}" — the value with its sign
const wantsValue = (text) => text.includes('{}') || text.includes('{+}') || text.includes('{value}');

// ---------------------------------------------------------------- errors
class ScriptError extends Error {
  constructor(code, at, args, fatal) {
    super(code);
    this.code = code;
    this.line = at && at.line > 0 ? at.line : 1;
    this.col = at && at.col > 0 ? at.col : 1;
    this.args = args || {};
    this.fatal = Boolean(fatal);
  }
}
const fail = (code, at, args) => new ScriptError(code, at, args);
const fatal = (code, at, args) => new ScriptError(code, at, args, true);
// Thrown to drop a statement that depends on a name whose own line already has an error
const SKIP = { skip: true };
const fill = (code, args) => ERRORS[code].replace(/\{([a-z]+)\}/g, (m, k) => (Object.hasOwn(args, k) ? String(args[k]) : m));
const report = (e) => ({ line: e.line, col: e.col, code: e.code, message: fill(e.code, e.args), args: { ...e.args } });
const clip = (s) => (s.length > 24 ? `${s.slice(0, 24)}…` : s);

// ---------------------------------------------------------------- tokens
const isDigit = (c) => c >= 48 && c <= 57;
const isNameStart = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isNamePart = (c) => isNameStart(c) || isDigit(c);
const TWO_CHARS = new Set(['==', '!=', '<=', '>=']);
const ONE_CHAR = new Set(['+', '-', '*', '/', '%', '^', '(', ')', '[', ']', ',', '?', ':', '=', '<', '>']);
// A line break is not the end of a statement after these tokens…
const JOIN_AFTER = new Set(['+', '-', '*', '/', '%', '^', '?', ':', ',', '==', '!=', '<', '<=', '>', '>=']);
// …and before these (a statement always starts with a name)
const JOIN_BEFORE = new Set(['+', '-', '*', '/', '%', '^', '?', ':', '==', '!=', '<', '<=', '>', '>=']);
const joinsAfter = (t) => (t.k === 'op' ? JOIN_AFTER.has(t.v) : t.k === 'id' && (t.v === 'and' || t.v === 'or' || t.v === 'not'));
const joinsBefore = (t) => (t.k === 'op' ? JOIN_BEFORE.has(t.v) : t.k === 'id' && (t.v === 'and' || t.v === 'or'));

function tokenize(src, errors) {
  const raw = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  let lineStart = 0;
  let depth = 0;
  let fresh = true; // nothing but spaces on this line so far
  const here = (at) => ({ line, col: at - lineStart + 1 });
  const push = (k, v, at, text) => {
    raw.push({ k, v, text: text === undefined ? String(v) : text, line, col: at - lineStart + 1, first: fresh });
    fresh = false;
  };
  const bad = (code, at, args) => {
    if (errors.length < LIMITS.errors) errors.push(fail(code, here(at), args));
  };
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 10 || c === 13) {
      if (depth === 0) push('nl', '', i, '');
      if (c === 13 && src.charCodeAt(i + 1) === 10) i++;
      i++;
      line++;
      lineStart = i;
      fresh = true;
      continue;
    }
    if (c === 32 || c === 9 || c === 0xa0 || c === 0xfeff) {
      i++;
      continue;
    }
    if (c === 47 && src.charCodeAt(i + 1) === 47) {
      while (i < n && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++;
      continue;
    }
    if (isDigit(c) || (c === 46 && isDigit(src.charCodeAt(i + 1)))) {
      let j = i;
      while (isDigit(src.charCodeAt(j))) j++;
      if (src.charCodeAt(j) === 46 && isDigit(src.charCodeAt(j + 1))) {
        j++;
        while (isDigit(src.charCodeAt(j))) j++;
      }
      const e = src.charCodeAt(j);
      if (e === 69 || e === 101) {
        let k = j + 1;
        if (src.charCodeAt(k) === 43 || src.charCodeAt(k) === 45) k++;
        if (isDigit(src.charCodeAt(k))) {
          while (isDigit(src.charCodeAt(k))) k++;
          j = k;
        }
      }
      let end = j;
      while (isNamePart(src.charCodeAt(end)) || src.charCodeAt(end) === 46) end++;
      const text = src.slice(i, end);
      const v = Number(src.slice(i, j));
      if (end !== j || !Number.isFinite(v)) bad('E_NUMBER', i, { text: clip(text) });
      else push('num', v, i, text);
      i = end;
      continue;
    }
    if (isNameStart(c)) {
      let j = i + 1;
      while (isNamePart(src.charCodeAt(j))) j++;
      if (j - i > LIMITS.name) bad('E_NAME_LONG', i, { max: LIMITS.name });
      else push('id', src.slice(i, j), i);
      i = j;
      continue;
    }
    if (c === 34 || c === 39) {
      let j = i + 1;
      while (j < n && src.charCodeAt(j) !== c && src.charCodeAt(j) !== 10 && src.charCodeAt(j) !== 13) j++;
      if (src.charCodeAt(j) !== c) {
        bad('E_STRING_OPEN', i, {});
        i = j;
        continue;
      }
      // Control characters never get into titles
      let v = '';
      for (let k = i + 1; k < j; k++) {
        const x = src.charCodeAt(k);
        if (x >= 32 && x !== 127) v += src[k];
      }
      if (j - i - 1 > LIMITS.string) bad('E_STRING_LONG', i, { max: LIMITS.string });
      else push('str', v, i, src.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '&&' || two === '||') {
      bad('E_OPERATOR_WORD', i, { text: two });
      i += 2;
      continue;
    }
    if (TWO_CHARS.has(two)) {
      push('op', two, i);
      i += 2;
      continue;
    }
    const one = src[i];
    if (one === '!') {
      bad('E_OPERATOR_WORD', i, { text: one });
      i++;
      continue;
    }
    if (ONE_CHAR.has(one)) {
      if (one === '(' || one === '[') depth++;
      else if ((one === ')' || one === ']') && depth > 0) depth--;
      push('op', one, i);
      i++;
      continue;
    }
    // One code point, so that a surrogate pair is not cut in the message
    const cp = String.fromCodePoint(src.codePointAt(i));
    bad('E_CHAR', i, { text: cp });
    i += cp.length;
  }
  push('eof', '', i, '');
  // Line breaks that continue a formula are dropped; repeated ones are merged
  const toks = [];
  for (let k = 0; k < raw.length; k++) {
    const t = raw[k];
    if (t.k === 'nl') {
      const prev = toks[toks.length - 1];
      if (!prev || prev.k === 'nl' || joinsAfter(prev)) continue;
      let next = k + 1;
      while (raw[next].k === 'nl') next++;
      if (joinsBefore(raw[next])) continue;
    }
    toks.push(t);
  }
  return toks;
}

// ---------------------------------------------------------------- parser
// Grammar, lowest priority first:
//   statement := NAME '=' expr | expr
//   expr      := or ('?' expr ':' expr)?
//   or        := and ('or' and)*
//   and       := not ('and' not)*
//   not       := 'not' not | compare
//   compare   := sum (('==' | '!=' | '<' | '<=' | '>' | '>=') sum)?
//   sum       := product (('+' | '-') product)*
//   product   := unary (('*' | '/' | '%') unary)*
//   unary     := ('-' | '+') unary | power
//   power     := postfix ('^' unary)?
//   postfix   := primary ('[' expr ']')*
//   primary   := NUMBER | STRING | 'true' | 'false' | 'na' | NAME | NAME '(' args ')' | '(' expr ')'
//   args      := (arg (',' arg)*)?        arg := NAME '=' expr | expr
// Nodes are plain objects { t, line, col, h, … } built only here.
const COMPARE = new Set(['==', '!=', '<', '<=', '>', '>=']);

function parse(toks, errors) {
  let pos = 0;
  let count = 0;
  let depth = 0;
  const peek = () => toks[pos];
  const isOp = (t, v) => t.k === 'op' && t.v === v;
  const isWord = (t, v) => t.k === 'id' && t.v === v;
  const unexpected = (t) => (t.k === 'nl' || t.k === 'eof' ? fail('E_UNEXPECTED_END', t) : fail('E_UNEXPECTED', t, { text: clip(t.text) }));
  const node = (t, at, kids, extra) => {
    if (++count > LIMITS.nodes) throw fatal('E_NODES', at);
    let h = 1;
    for (const k of kids) if (k && k.h >= h) h = k.h + 1;
    if (h > LIMITS.depth) throw fatal('E_DEPTH', at);
    return { t, line: at.line, col: at.col, h, ...extra };
  };
  const enter = (at) => {
    if (++depth > LIMITS.depth) throw fatal('E_DEPTH', at);
  };
  // The closing bracket is expected. A name at the start of a later line means
  // a new statement began while the bracket is still open: point at the bracket
  const unclosed = (ch, open) => {
    const t = peek();
    if (t.k === 'nl' || t.k === 'eof') return fail('E_CLOSE', t, { text: ch });
    if (t.first && t.k === 'id' && t.line > open.line) return fail('E_CLOSE', open, { text: ch });
    return unexpected(t);
  };
  const close = (ch, open) => {
    if (!isOp(peek(), ch)) throw unclosed(ch, open);
    pos++;
  };

  function expr() {
    enter(peek());
    const c = or();
    let out = c;
    if (isOp(peek(), '?')) {
      const at = toks[pos++];
      const a = expr();
      if (!isOp(peek(), ':')) throw peek().k === 'nl' || peek().k === 'eof' ? fail('E_CLOSE', peek(), { text: ':' }) : unexpected(peek());
      pos++;
      const b = expr();
      out = node('ter', at, [c, a, b], { c, a, b });
    }
    depth--;
    return out;
  }
  function or() {
    let a = and();
    while (isWord(peek(), 'or')) {
      const at = toks[pos++];
      const b = and();
      a = node('bin', at, [a, b], { op: 'or', a, b });
    }
    return a;
  }
  function and() {
    let a = not();
    while (isWord(peek(), 'and')) {
      const at = toks[pos++];
      const b = not();
      a = node('bin', at, [a, b], { op: 'and', a, b });
    }
    return a;
  }
  function not() {
    if (!isWord(peek(), 'not')) return compare();
    const at = toks[pos++];
    enter(at);
    const a = not();
    depth--;
    return node('un', at, [a], { op: 'not', a });
  }
  function compare() {
    const a = sum();
    const t = peek();
    if (t.k !== 'op' || !COMPARE.has(t.v)) return a;
    pos++;
    const b = sum();
    if (peek().k === 'op' && COMPARE.has(peek().v)) throw fail('E_CHAIN_COMPARE', peek());
    return node('bin', t, [a, b], { op: t.v, a, b });
  }
  function sum() {
    let a = product();
    while (isOp(peek(), '+') || isOp(peek(), '-')) {
      const at = toks[pos++];
      const b = product();
      a = node('bin', at, [a, b], { op: at.v, a, b });
    }
    return a;
  }
  function product() {
    let a = unary();
    while (isOp(peek(), '*') || isOp(peek(), '/') || isOp(peek(), '%')) {
      const at = toks[pos++];
      const b = unary();
      a = node('bin', at, [a, b], { op: at.v, a, b });
    }
    return a;
  }
  function unary() {
    const t = peek();
    if (!isOp(t, '-') && !isOp(t, '+')) return power();
    pos++;
    enter(t);
    const a = unary();
    depth--;
    return node('un', t, [a], { op: t.v, a });
  }
  function power() {
    const a = postfix();
    if (!isOp(peek(), '^')) return a;
    const at = toks[pos++];
    enter(at);
    const b = unary();
    depth--;
    return node('bin', at, [a, b], { op: '^', a, b });
  }
  function postfix() {
    let a = primary();
    while (isOp(peek(), '[')) {
      const at = toks[pos++];
      const n = expr();
      close(']', at);
      a = node('idx', at, [a, n], { a, n });
    }
    return a;
  }
  function primary() {
    const t = peek();
    if (t.k === 'num') {
      pos++;
      return node('num', t, [], { v: t.v, whole: /^\d+$/.test(t.text) });
    }
    if (t.k === 'str') {
      pos++;
      return node('str', t, [], { v: t.v });
    }
    if (t.k === 'id') {
      if (t.v === 'true' || t.v === 'false') {
        pos++;
        return node('num', t, [], { v: t.v === 'true' ? 1 : 0, bool: true });
      }
      if (t.v === 'and' || t.v === 'or' || t.v === 'not') throw unexpected(t);
      pos++;
      if (isOp(peek(), '(')) return call(t);
      if (t.v === 'na') return node('na', t, [], {});
      return node('id', t, [], { name: t.v });
    }
    if (isOp(t, '(')) {
      pos++;
      const e = expr();
      close(')', t);
      return e;
    }
    if (isOp(t, '=')) throw fail('E_ASSIGN_COMPARE', t);
    throw unexpected(t);
  }
  function call(name) {
    const open = toks[pos++];
    const list = [];
    const named = [];
    const kids = [];
    while (!isOp(peek(), ')')) {
      if (list.length + named.length > 0) {
        if (!isOp(peek(), ',')) throw unclosed(')', open);
        pos++;
      }
      const t = peek();
      if (t.k === 'id' && isOp(toks[pos + 1], '=')) {
        pos += 2;
        const value = expr();
        named.push({ name: t.v, value, line: t.line, col: t.col });
        kids.push(value);
      } else {
        if (named.length) throw fail('E_ARG_ORDER', t);
        const value = expr();
        list.push(value);
        kids.push(value);
      }
    }
    pos++;
    return node('call', name, kids, { name: name.v, list, named });
  }
  function statement() {
    const t = peek();
    if (t.k === 'id' && isOp(toks[pos + 1], '=')) {
      if (RESERVED.has(t.v)) throw fail('E_RESERVED', t, { name: t.v });
      pos += 2;
      const value = expr();
      return { t: 'assign', name: t.v, value, line: t.line, col: t.col };
    }
    const value = expr();
    return { t: 'expr', value, line: t.line, col: t.col };
  }

  const body = [];
  while (peek().k !== 'eof') {
    if (peek().k === 'nl') {
      pos++;
      continue;
    }
    try {
      depth = 0;
      const st = statement();
      const end = peek();
      if (end.k !== 'nl' && end.k !== 'eof') throw isOp(end, '=') ? fail('E_ASSIGN_COMPARE', end) : unexpected(end);
      body.push(st);
    } catch (e) {
      if (!(e instanceof ScriptError)) throw e;
      errors.push(e);
      if (e.fatal || errors.length >= LIMITS.errors) break;
      // Recovery: the next statement starts on the next line
      while (peek().k !== 'nl' && peek().k !== 'eof') pos++;
    }
  }
  return body;
}

// ---------------------------------------------------------------- calculations
// Series are Float64Array with NaN for “no value”; scalars are plain numbers.
// Formulas match the indicators in calc.js: sma() restarts after a gap, ema()
// and rma() are seeded with the average of the first n values, stdev() divides
// by n, atr() is rma() of the true range, rsi() is built on rma().
const blank = (n) => new Float64Array(n).fill(NaN);
const truthy = (v) => v !== 0 && v === v;
// Infinity is “no value” too
const finite = (v) => (v - v === 0 ? v : NaN);

function sma(x, w, n) {
  const o = blank(n);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (v !== v) {
      sum = 0;
      cnt = 0;
      continue;
    }
    sum += v;
    cnt++;
    if (cnt > w) {
      sum -= x[i - w];
      cnt = w;
    }
    if (cnt === w) o[i] = sum / w;
  }
  return o;
}
function rollingSum(x, w, n) {
  const o = blank(n);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (v !== v) {
      sum = 0;
      cnt = 0;
      continue;
    }
    sum += v;
    cnt++;
    if (cnt > w) {
      sum -= x[i - w];
      cnt = w;
    }
    if (cnt === w) o[i] = sum;
  }
  return o;
}
// Shared by ema() (k = 2 / (n + 1)) and rma() (k = 1 / n): gaps are skipped, the state is kept
function smooth(x, w, n, k) {
  const o = blank(n);
  let prev = NaN;
  let seeded = false;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (v !== v) continue;
    if (!seeded) {
      sum += v;
      cnt++;
      if (cnt === w) {
        prev = sum / w;
        seeded = true;
        o[i] = prev;
      }
    } else {
      prev = k === 0 ? (prev * (w - 1) + v) / w : v * k + prev * (1 - k);
      o[i] = prev;
    }
  }
  return o;
}
const ema = (x, w, n) => smooth(x, w, n, 2 / (w + 1));
const rma = (x, w, n) => smooth(x, w, n, 0);
function wma(x, w, n) {
  const o = blank(n);
  const den = (w * (w + 1)) / 2;
  for (let i = w - 1; i < n; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < w; j++) {
      const v = x[i - j];
      if (v !== v) {
        ok = false;
        break;
      }
      s += v * (w - j);
    }
    if (ok) o[i] = s / den;
  }
  return o;
}
// Averages built from the ones above — the same formulas as the HMA, DEMA,
// TEMA and LINREG indicators (calc.js, indicators.js)
function hma(x, w, n) {
  const half = wma(x, Math.max(1, Math.floor(w / 2)), n);
  const full = wma(x, w, n);
  const d = blank(n);
  for (let i = 0; i < n; i++) d[i] = 2 * half[i] - full[i];
  return wma(d, Math.max(1, Math.round(Math.sqrt(w))), n);
}
function dema(x, w, n) {
  const a = ema(x, w, n);
  const b = ema(a, w, n);
  const o = blank(n);
  for (let i = 0; i < n; i++) o[i] = 2 * a[i] - b[i];
  return o;
}
function tema(x, w, n) {
  const a = ema(x, w, n);
  const b = ema(a, w, n);
  const c = ema(b, w, n);
  const o = blank(n);
  for (let i = 0; i < n; i++) o[i] = 3 * a[i] - 3 * b[i] + c[i];
  return o;
}
// The end point of the least squares line through the last w values
function linreg(x, w, n) {
  const o = blank(n);
  const sx = (w * (w - 1)) / 2;
  const den = (w * (w - 1) * w * (2 * w - 1)) / 6 - sx * sx;
  for (let i = w - 1; i < n; i++) {
    let sy = 0;
    let sxy = 0;
    let ok = true;
    for (let j = 0; j < w; j++) {
      const v = x[i - w + 1 + j];
      if (v !== v) {
        ok = false;
        break;
      }
      sy += v;
      sxy += j * v;
    }
    if (!ok) continue;
    const slope = den ? (w * sxy - sx * sy) / den : 0;
    o[i] = (sy - slope * sx) / w + slope * (w - 1);
  }
  return o;
}
function stdev(x, w, n) {
  const m = sma(x, w, n);
  const o = blank(n);
  for (let i = w - 1; i < n; i++) {
    const mean = m[i];
    if (mean !== mean) continue;
    let s = 0;
    for (let j = i - w + 1; j <= i; j++) s += (x[j] - mean) * (x[j] - mean);
    o[i] = Math.sqrt(s / w);
  }
  return o;
}
// highest() and lowest() in one pass: a queue of candidates, the best one at the head
function extreme(x, w, n, up) {
  const o = blank(n);
  const q = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let gap = -1;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (v !== v) {
      head = 0;
      tail = 0;
      gap = i;
      continue;
    }
    while (tail > head && (up ? x[q[tail - 1]] <= v : x[q[tail - 1]] >= v)) tail--;
    q[tail++] = i;
    if (q[head] <= i - w) head++;
    if (i - gap >= w) o[i] = x[q[head]];
  }
  return o;
}
function shift(x, k, n) {
  const o = blank(n);
  if (k < n) o.set(x.subarray(0, n - k), k);
  return o;
}
function change(x, k, n) {
  const o = blank(n);
  for (let i = k; i < n; i++) o[i] = x[i] - x[i - k];
  return o;
}
function roc(x, k, n) {
  const o = blank(n);
  for (let i = k; i < n; i++) {
    const p = x[i - k];
    if (p !== 0) o[i] = finite(((x[i] - p) / p) * 100);
  }
  return o;
}
function rsi(x, w, n) {
  const up = blank(n);
  const dn = blank(n);
  for (let i = 1; i < n; i++) {
    const d = x[i] - x[i - 1];
    if (d !== d) continue;
    up[i] = d > 0 ? d : 0;
    dn[i] = d < 0 ? -d : 0;
  }
  const au = rma(up, w, n);
  const ad = rma(dn, w, n);
  const o = blank(n);
  for (let i = 0; i < n; i++) {
    if (au[i] !== au[i] || ad[i] !== ad[i]) continue;
    o[i] = ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i]);
  }
  return o;
}
function trueRange(high, low, close, n) {
  const o = blank(n);
  for (let i = 0; i < n; i++) {
    const hl = high[i] - low[i];
    if (i === 0) {
      o[i] = hl;
      continue;
    }
    const pc = close[i - 1];
    o[i] = Math.max(hl, Math.abs(high[i] - pc), Math.abs(low[i] - pc));
  }
  return o;
}
function cum(x, n) {
  const o = blank(n);
  let s = 0;
  let seen = false;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (v === v) {
      s += v;
      seen = true;
    }
    if (seen) o[i] = s;
  }
  return o;
}
// dir: 1 — a crosses above b, -1 — below, 0 — either
function cross(a, b, n, dir) {
  const o = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const over = a[i] > b[i] && a[i - 1] <= b[i - 1];
    const under = a[i] < b[i] && a[i - 1] >= b[i - 1];
    if (dir > 0 ? over : dir < 0 ? under : over || under) o[i] = 1;
  }
  return o;
}
function barsSince(c, n) {
  const o = blank(n);
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (truthy(c[i])) last = i;
    if (last >= 0) o[i] = i - last;
  }
  return o;
}
function valueWhen(c, x, nth, n) {
  const o = blank(n);
  const hits = new Float64Array(n);
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    if (truthy(c[i])) hits[cnt++] = x[i];
    if (cnt > nth) o[i] = hits[cnt - 1 - nth];
  }
  return o;
}

// ---------------------------------------------------------------- run-time helpers
// Per-bar colors: idx[i] is 0 (none) or a 1-based position in list
class Colors {
  constructor(list, idx) {
    this.list = list;
    this.idx = idx;
  }
}
const isNum = (v) => typeof v === 'number';
// The budget counts simple operations; a power or a logarithm takes several times longer
const SLOW = 8;
// Charges the work of one pass over the bars before it is done
function spend(rt, k) {
  rt.ops += k;
  if (rt.ops > rt.budget) throw fail('E_BUDGET', rt.at);
}
// A scalar as a temporary series: only for reading inside one operation
function temp(rt, v, slot) {
  const buf = rt.scratch[slot] || (rt.scratch[slot] = new Float64Array(rt.n));
  buf.fill(v);
  return buf;
}
// A value as a series of its own (may be kept in a variable or returned)
function own(rt, v) {
  if (!isNum(v)) return v;
  spend(rt, rt.n);
  return new Float64Array(rt.n).fill(v);
}
const arg = (rt, v, slot) => (isNum(v) ? temp(rt, v, slot) : v);

function scalarOp(op, a, b) {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return b === 0 ? NaN : a / b;
    case '%': return a % b;
    case '^': return Math.pow(a, b);
    case '==': return a === b ? 1 : 0;
    case '!=': return a !== b && a === a && b === b ? 1 : 0;
    case '<': return a < b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    case 'and': return truthy(a) && truthy(b) ? 1 : 0;
    case 'or': return truthy(a) || truthy(b) ? 1 : 0;
    default: return NaN;
  }
}
function binary(rt, op, a, b) {
  if (isNum(a) && isNum(b)) return finite(scalarOp(op, a, b));
  const n = rt.n;
  spend(rt, op === '^' ? n * SLOW : n);
  const x = arg(rt, a, 0);
  const y = arg(rt, b, 1);
  const o = new Float64Array(n);
  switch (op) {
    case '+': for (let i = 0; i < n; i++) o[i] = x[i] + y[i]; break;
    case '-': for (let i = 0; i < n; i++) o[i] = x[i] - y[i]; break;
    case '*': for (let i = 0; i < n; i++) o[i] = x[i] * y[i]; break;
    case '/': for (let i = 0; i < n; i++) o[i] = y[i] === 0 ? NaN : finite(x[i] / y[i]); break;
    case '%': for (let i = 0; i < n; i++) o[i] = x[i] % y[i]; break;
    case '^': for (let i = 0; i < n; i++) o[i] = finite(Math.pow(x[i], y[i])); break;
    case '==': for (let i = 0; i < n; i++) o[i] = x[i] === y[i] ? 1 : 0; break;
    case '!=': for (let i = 0; i < n; i++) o[i] = x[i] !== y[i] && x[i] === x[i] && y[i] === y[i] ? 1 : 0; break;
    case '<': for (let i = 0; i < n; i++) o[i] = x[i] < y[i] ? 1 : 0; break;
    case '<=': for (let i = 0; i < n; i++) o[i] = x[i] <= y[i] ? 1 : 0; break;
    case '>': for (let i = 0; i < n; i++) o[i] = x[i] > y[i] ? 1 : 0; break;
    case '>=': for (let i = 0; i < n; i++) o[i] = x[i] >= y[i] ? 1 : 0; break;
    case 'and': for (let i = 0; i < n; i++) o[i] = truthy(x[i]) && truthy(y[i]) ? 1 : 0; break;
    case 'or': for (let i = 0; i < n; i++) o[i] = truthy(x[i]) || truthy(y[i]) ? 1 : 0; break;
    default: o.fill(NaN);
  }
  return o;
}
function unaryOp(rt, op, a) {
  if (isNum(a)) return op === '-' ? -a : op === 'not' ? (truthy(a) ? 0 : 1) : a;
  if (op === '+') return a;
  const n = rt.n;
  spend(rt, n);
  const o = new Float64Array(n);
  if (op === '-') for (let i = 0; i < n; i++) o[i] = -a[i];
  else for (let i = 0; i < n; i++) o[i] = truthy(a[i]) ? 0 : 1;
  return o;
}
function choose(rt, c, a, b) {
  if (isNum(c) && isNum(a) && isNum(b)) return truthy(c) ? a : b;
  const n = rt.n;
  spend(rt, n);
  if (isNum(c)) return own(rt, truthy(c) ? a : b);
  const x = arg(rt, a, 0);
  const y = arg(rt, b, 1);
  const o = new Float64Array(n);
  for (let i = 0; i < n; i++) o[i] = truthy(c[i]) ? x[i] : y[i];
  return o;
}
function chooseColor(rt, c, a, b) {
  const n = rt.n;
  spend(rt, n * 2);
  const list = [];
  const seen = new Map();
  const add = (s) => {
    let k = seen.get(s);
    if (k === undefined) {
      list.push(s);
      k = list.length;
      seen.set(s, k);
    }
    return k;
  };
  // Each side as a per-bar position in the joint list
  const side = (v) => {
    if (typeof v === 'string') {
      const k = add(v);
      return () => k;
    }
    const map = v.list.map(add);
    return (i) => (v.idx[i] ? map[v.idx[i] - 1] : 0);
  };
  const x = side(a);
  const y = side(b);
  const idx = new Uint16Array(n);
  if (isNum(c)) {
    const pick = truthy(c) ? x : y;
    for (let i = 0; i < n; i++) idx[i] = pick(i);
  } else {
    for (let i = 0; i < n; i++) idx[i] = truthy(c[i]) ? x(i) : y(i);
  }
  return new Colors(list, idx);
}
// Math functions: a scalar stays a scalar, a series is mapped bar by bar.
// cost — how many simple operations one call of f is worth (powers and logarithms are slow)
function map1(rt, a, f, cost = 1) {
  if (isNum(a)) return finite(f(a));
  const n = rt.n;
  spend(rt, n * cost);
  const o = new Float64Array(n);
  for (let i = 0; i < n; i++) o[i] = finite(f(a[i]));
  return o;
}
function map2(rt, a, b, f, cost = 1) {
  if (isNum(a) && isNum(b)) return finite(f(a, b));
  const n = rt.n;
  spend(rt, n * cost);
  const x = arg(rt, a, 0);
  const y = arg(rt, b, 1);
  const o = new Float64Array(n);
  for (let i = 0; i < n; i++) o[i] = finite(f(x[i], y[i]));
  return o;
}
const fold = (rt, list, f) => {
  let acc = list[0];
  for (let i = 1; i < list.length; i++) acc = map2(rt, acc, list[i], f);
  return acc;
};
// A whole number from a script value (rounded down), or -1 when it is out of range
const whole = (v, min) => {
  const k = Math.floor(v);
  return k >= min && k <= LIMITS.length ? k : -1;
};
function lengthOf(rt, v, call) {
  const w = whole(v, 1);
  if (w < 0) throw fail('E_LENGTH', rt.at, { name: call.name, max: LIMITS.length });
  return w;
}
// One pass over a window function: source as a series, length checked, work charged
const windowed = (f, heavy) => (rt, [x, len], call) => {
  const w = lengthOf(rt, len, call);
  spend(rt, heavy ? rt.n * Math.min(w, rt.n) : rt.n);
  return f(arg(rt, x, 0), w, rt.n);
};
// Half away from zero; a number too large to have decimals stays as it is
const roundTo = (x, d) => {
  const p = Math.pow(10, d);
  const y = Math.abs(x) * p;
  return y - y === 0 ? (Math.sign(x) * Math.round(y)) / p : x;
};

// ---------------------------------------------------------------- functions
// Argument kinds: 'x' — number or series; 'n' — single number; 'lit' — number
// written in place; 'bool' — true/false in place; 'text' — text in quotes;
// 'color' — color text (may differ per bar: cond ? "red" : "green").
// Results: 'series', 'same' (a single number when every argument is one), 'num', 'void'.
const FUNCS = new Map();
const P = (name, kind, opt = false, rest = false) => ({ name, kind, opt, rest });
const def = (name, group, params, ret, run, check = null) => FUNCS.set(name, { name, group, params, ret, run, check });
const X = P('x', 'x');
const LEN = P('length', 'n');

def('sma', 'average', [X, LEN], 'series', windowed(sma));
def('ema', 'average', [X, LEN], 'series', windowed(ema));
def('rma', 'average', [X, LEN], 'series', windowed(rma));
def('wma', 'average', [X, LEN], 'series', windowed(wma, true));
// hma() is three weighted averages (half the length, the length, its root), dema() and tema() — two and three passes
def('hma', 'average', [X, LEN], 'series', (rt, [x, len], call) => {
  const w = lengthOf(rt, len, call);
  spend(rt, 2 * rt.n * Math.min(w, rt.n));
  return hma(arg(rt, x, 0), w, rt.n);
});
def('dema', 'average', [X, LEN], 'series', (rt, [x, len], call) => {
  const w = lengthOf(rt, len, call);
  spend(rt, 2 * rt.n);
  return dema(arg(rt, x, 0), w, rt.n);
});
def('tema', 'average', [X, LEN], 'series', (rt, [x, len], call) => {
  const w = lengthOf(rt, len, call);
  spend(rt, 3 * rt.n);
  return tema(arg(rt, x, 0), w, rt.n);
});
def('linreg', 'average', [X, LEN], 'series', windowed(linreg, true));
def('stdev', 'window', [X, LEN], 'series', windowed(stdev, true));
def('highest', 'window', [X, LEN], 'series', windowed((x, w, n) => extreme(x, w, n, true)));
def('lowest', 'window', [X, LEN], 'series', windowed((x, w, n) => extreme(x, w, n, false)));
def('sum', 'window', [X, LEN], 'series', windowed(rollingSum));
def('change', 'window', [X, P('length', 'n', true)], 'series', (rt, [x, len], call) => windowed(change)(rt, [x, len === undefined ? 1 : len], call));
def('roc', 'window', [X, P('length', 'n', true)], 'series', (rt, [x, len], call) => windowed(roc)(rt, [x, len === undefined ? 1 : len], call));
def('cum', 'window', [X], 'series', (rt, [x]) => {
  spend(rt, rt.n);
  return cum(arg(rt, x, 0), rt.n);
});
def('rsi', 'indicator', [X, LEN], 'series', (rt, [x, len], call) => {
  const w = lengthOf(rt, len, call);
  spend(rt, rt.n * SLOW);
  return rsi(arg(rt, x, 0), w, rt.n);
});
def('tr', 'indicator', [], 'series', (rt) => series(rt, 'tr'));
def('atr', 'indicator', [LEN], 'series', (rt, [len], call) => {
  const w = lengthOf(rt, len, call);
  const tr = series(rt, 'tr');
  spend(rt, rt.n);
  return rma(tr, w, rt.n);
});
const crossing = (dir) => (rt, [a, b]) => {
  spend(rt, rt.n);
  return cross(arg(rt, a, 0), arg(rt, b, 1), rt.n, dir);
};
def('cross', 'logic', [P('a', 'x'), P('b', 'x')], 'series', crossing(0));
def('crossover', 'logic', [P('a', 'x'), P('b', 'x')], 'series', crossing(1));
def('crossunder', 'logic', [P('a', 'x'), P('b', 'x')], 'series', crossing(-1));
def('barssince', 'logic', [P('condition', 'x')], 'series', (rt, [c]) => {
  spend(rt, rt.n);
  return barsSince(arg(rt, c, 0), rt.n);
});
def('valuewhen', 'logic', [P('condition', 'x'), X, P('nth', 'n', true)], 'series', (rt, [c, x, nth = 0], call) => {
  const k = whole(nth, 0);
  if (k < 0) throw fail('E_ARG_RANGE', rt.at, { name: call.name, arg: 'nth', min: 0, max: LIMITS.length });
  spend(rt, rt.n * 2);
  return valueWhen(arg(rt, c, 0), arg(rt, x, 1), k, rt.n);
});
def('na', 'logic', [X], 'same', (rt, [x]) => {
  if (isNum(x)) return x !== x ? 1 : 0;
  spend(rt, rt.n);
  const o = new Float64Array(rt.n);
  for (let i = 0; i < rt.n; i++) o[i] = x[i] !== x[i] ? 1 : 0;
  return o;
});
def('nz', 'logic', [X, P('replacement', 'x', true)], 'same', (rt, [x, r = 0]) => {
  if (isNum(x) && isNum(r)) return x !== x ? r : x;
  spend(rt, rt.n);
  const a = arg(rt, x, 0);
  const b = arg(rt, r, 1);
  const o = new Float64Array(rt.n);
  for (let i = 0; i < rt.n; i++) o[i] = a[i] !== a[i] ? b[i] : a[i];
  return o;
});
def('abs', 'math', [X], 'same', (rt, [x]) => map1(rt, x, Math.abs));
def('sign', 'math', [X], 'same', (rt, [x]) => map1(rt, x, Math.sign));
def('sqrt', 'math', [X], 'same', (rt, [x]) => map1(rt, x, Math.sqrt));
def('exp', 'math', [X], 'same', (rt, [x]) => map1(rt, x, Math.exp, SLOW));
def('log', 'math', [X], 'same', (rt, [x]) => map1(rt, x, (v) => (v > 0 ? Math.log(v) : NaN), SLOW));
def('log10', 'math', [X], 'same', (rt, [x]) => map1(rt, x, (v) => (v > 0 ? Math.log10(v) : NaN), SLOW));
def('floor', 'math', [X], 'same', (rt, [x]) => map1(rt, x, Math.floor));
def('ceil', 'math', [X], 'same', (rt, [x]) => map1(rt, x, Math.ceil));
def('round', 'math', [X, P('digits', 'n', true)], 'same', (rt, [x, digits = 0], call) => {
  const d = Math.floor(digits);
  if (!(d >= 0 && d <= 10)) throw fail('E_ARG_RANGE', rt.at, { name: call.name, arg: 'digits', min: 0, max: 10 });
  return map1(rt, x, (v) => roundTo(v, d));
});
def('pow', 'math', [X, P('power', 'x')], 'same', (rt, [x, p]) => map2(rt, x, p, Math.pow, SLOW));
// Math.min and Math.max already give NaN when either side is NaN
def('min', 'math', [P('a', 'x'), P('b', 'x'), P('more', 'x', true, true)], 'same', (rt, list) => fold(rt, list, (a, b) => Math.min(a, b)));
def('max', 'math', [P('a', 'x'), P('b', 'x'), P('more', 'x', true, true)], 'same', (rt, list) => fold(rt, list, (a, b) => Math.max(a, b)));
def('avg', 'math', [P('a', 'x'), P('b', 'x'), P('more', 'x', true, true)], 'same', (rt, list) => map2(rt, fold(rt, list, (a, b) => a + b), list.length, (s, k) => s / k));

// ---------------------------------------------------------------- other symbols and intervals
// other(x, symbol?, interval?) — the formula x over the bars of another symbol
// and/or interval, put on the candles of the chart: on every candle — x on the
// latest bar of that series that is complete by the end of the candle
// (alignIndex, script-data.js), so a daily value on an hourly chart is the one
// of the last finished day. The symbol and the interval are texts known before
// the run: compile() lists them (requires), the host loads the bars and gives
// them to run() (options.data). x is never calculated over the chart's own
// bars: the call gets its argument as it is (lazy) and runs it in a runtime of
// its own over the other bars. A name that x uses stands for its formula there:
// with `fast = ema(close, 12)`, `other(fast, "SPY")` is the EMA of SPY.
function usesOther(node, seen) {
  if (!node || typeof node !== 'object' || seen.has(node)) return false;
  seen.add(node);
  switch (node.t) {
    case 'call':
      return node.name === 'other' || (node.args || []).some((a) => usesOther(a, seen));
    case 'id':
      return usesOther(node.src, seen);
    case 'un':
      return usesOther(node.a, seen);
    case 'bin':
      return usesOther(node.a, seen) || usesOther(node.b, seen);
    case 'ter':
      return usesOther(node.c, seen) || usesOther(node.a, seen) || usesOther(node.b, seen);
    case 'idx':
      return usesOther(node.a, seen) || usesOther(node.n, seen);
    default:
      return false;
  }
}
// The bars of a request in one run: a runtime of their own and their place on the chart's candles
function feedOf(rt, call) {
  const ready = rt.feeds.get(call.feed);
  if (ready) return ready;
  const name = call.name;
  const req = rt.requires[call.feed];
  const symbol = req.symbol || rt.chart.symbol;
  const tf = req.interval || rt.chart.interval;
  // Without the interval of the chart the end of its candle is not known, and without that — what is complete
  if (!symbol || !tf || !rt.chart.interval) throw fail('E_DATA_CHART', call, { name });
  if (shorterTf(tf, rt.chart.interval)) throw fail('E_DATA_LOWER', call, { name, text: tf });
  const key = requestKey(symbol, tf);
  const text = requestLabel(symbol, tf);
  let entry = rt.data !== null && typeof rt.data === 'object' && Object.hasOwn(rt.data, key) ? rt.data[key] : null;
  // The chart's own symbol on its own interval: its bars are the run's
  if ((entry === null || entry === undefined) && symbol === rt.chart.symbol && tf === rt.chart.interval) entry = rt.bars;
  if (entry === null || entry === undefined) throw fail('E_DATA_WAIT', call, { text });
  if (!Array.isArray(entry)) {
    const max = Number.isInteger(entry?.max) && entry.max > 0 ? entry.max : DATA_LIMITS.perChart;
    const code = DATA_ERRORS[entry?.error] || 'E_DATA_FAILED';
    // "There is no symbol SPY" — the interval does not matter there
    throw fail(code, call, { text: code === 'E_DATA_MISSING' ? symbol : text, max });
  }
  if (entry.length > LIMITS.bars) throw fail('E_BARS', call, { max: LIMITS.bars });
  const child = {
    n: entry.length, ops: rt.ops, budget: rt.budget, at: call, vars: rt.vars, series: new Map(), scratch: [], price: null,
    inputs: rt.inputs, outputs: rt.outputs, plots: [], hlines: [], markers: [], pre: null, slots: [], past: null, strategy: null, inline: null,
  };
  readBars(child, entry);
  // A name stands for its formula over these bars; each formula is calculated once per run
  const memo = new Map();
  child.inline = (node) => {
    if (!node.src) return rt.vars.get(node.name);
    if (memo.has(node.src)) return memo.get(node.src);
    const v = evaluate(node.src, child);
    memo.set(node.src, v);
    return v;
  };
  spend(child, rt.n + child.n);
  rt.ops = child.ops;
  const feed = { child, idx: alignIndex(rt.price.time, rt.chart.interval, child.price.time, tf) };
  rt.feeds.set(call.feed, feed);
  return feed;
}
def('other', 'data', [X, P('symbol', 'text', true), P('interval', 'text', true)], 'series',
  (rt, [x], call) => {
    const { child, idx } = feedOf(rt, call);
    child.ops = rt.ops;
    let v;
    try {
      v = evaluate(x, child);
    } finally {
      rt.ops = child.ops;
    }
    rt.at = call;
    spend(rt, rt.n);
    return alignValues(v, idx);
  },
  (c, call, [x, symbol, interval]) => {
    const name = call.name;
    const sym = symbol ? c.textOf(symbol).trim() : '';
    const text = interval ? c.textOf(interval).trim() : '';
    if (sym && !okSymbol(sym)) throw fail('E_DATA_SYMBOL', symbol, { name, text: clip(sym) });
    const tf = text ? canonTf(text) : null;
    if (text && !tf) throw fail('E_DATA_INTERVAL', interval, { name, text: clip(text) });
    if (!sym && !tf) throw symbol || interval ? fail('E_DATA_SAME', call, { name }) : fail('E_ARG_MISSING', call, { name, arg: 'symbol' });
    if (x.late) throw fail('E_DATA_STATE', x, { name });
    if (usesOther(x, new Set())) throw fail('E_DATA_NESTED', x, { name });
    let k = c.requires.findIndex((r) => r.symbol === (sym || null) && r.interval === tf);
    if (k < 0) {
      if (c.requires.length >= LIMITS.data) throw fatal('E_DATA_LIMIT', call, { max: LIMITS.data });
      k = c.requires.length;
      c.requires.push({ symbol: sym || null, interval: tf });
    }
    call.feed = k;
  });
// The argument x is not calculated over the chart's bars: the call runs it itself
FUNCS.get('other').lazy = true;

// Settings and outputs are described at compile time (check) and filled at run time (run)
const optionOf = (c, call, param, node, list) => {
  const v = c.textOf(node);
  if (!list.includes(v)) throw fail('E_ARG_OPTION', node, { name: call.name, arg: param, list: list.map((s) => `"${s}"`).join(', ') });
  return v;
};
const widthOf = (c, call, node) => {
  const v = c.numberOf(node);
  if (!Number.isInteger(v) || v < 1 || v > 8) throw fail('E_ARG_RANGE', node, { name: call.name, arg: 'width', min: 1, max: 8 });
  return v;
};
const titleOf = (c, node, source) => (node ? c.textOf(node) : source && source.t === 'id' ? source.name : '');

def('input', 'setting', [P('default', 'lit'), P('title', 'text', true), P('min', 'lit', true), P('max', 'lit', true), P('step', 'lit', true)], 'num',
  (rt, a, call) => rt.inputs[call.slot],
  (c, call, [dflt, title, min, max, step]) => {
    if (c.inputs.length >= LIMITS.inputs) throw fatal('E_INPUTS', call, { max: LIMITS.inputs });
    const d = c.numberOf(dflt);
    const lo = min ? c.numberOf(min) : null;
    const hi = max ? c.numberOf(max) : null;
    const st = step ? c.numberOf(step) : null;
    if (st !== null && !(st > 0)) throw fail('E_INPUT_STEP', step);
    if ((lo !== null && d < lo) || (hi !== null && d > hi) || (lo !== null && hi !== null && lo > hi)) throw fail('E_INPUT_RANGE', dflt);
    // A default written without a fraction (14, not 14.0) makes a whole-number input
    const literal = dflt.t === 'un' ? dflt.a : dflt;
    const integer = st === null ? Boolean(literal.whole) : Number.isInteger(st) && Number.isInteger(d);
    let id = c.hint || `input${c.inputs.length + 1}`;
    for (let k = 2; c.inputs.some((x) => x.id === id); k++) id = `${c.hint || 'input'}_${k}`;
    call.slot = c.inputs.length;
    c.inputs.push({ id, title: title ? c.textOf(title) : c.hint || '', default: d, min: lo, max: hi, step: st === null ? (integer ? 1 : null) : st, integer });
  });
def('overlay', 'setting', [P('on', 'bool')], 'void', () => undefined, (c, call, [on]) => {
  if (c.once.has('overlay')) throw fail('E_ONCE', call, { name: call.name });
  c.once.add('overlay');
  c.meta.overlay = on.v === 1;
});
def('title', 'setting', [P('text', 'text')], 'void', () => undefined, (c, call, [text]) => {
  if (c.once.has('title')) throw fail('E_ONCE', call, { name: call.name });
  c.once.add('title');
  c.meta.title = c.textOf(text);
});
const plotter = (type) => [
  (rt, [x, , color], call) => {
    spend(rt, rt.n * 4);
    const out = { ...rt.outputs.plots[call.slot], values: valuesOf(rt, x) };
    if (color instanceof Colors) out.colors = colorsOf(rt, color);
    rt.plots[call.slot] = out;
  },
  (c, call, [x, title, color, width, style, join]) => {
    if (c.outputs.plots.length >= LIMITS.plots) throw fatal('E_PLOTS', call, { max: LIMITS.plots });
    const out = { type, title: titleOf(c, title, x), color: color ? c.colorOf(call, 'color', color) : null, dynamicColor: Boolean(color && c.typeOf(color) === 'colors') };
    if (type === 'line') {
      out.width = width ? widthOf(c, call, width) : 1;
      out.style = style ? optionOf(c, call, 'style', style, LINE_STYLES) : 'solid';
      // join = true: the line goes on over the candles without a value instead of breaking
      if (join && join.v === 1) out.join = true;
    }
    call.slot = c.outputs.plots.length;
    c.outputs.plots.push(out);
  },
];
def('plot', 'output', [P('series', 'x'), P('title', 'text', true), P('color', 'color', true), P('width', 'lit', true), P('style', 'text', true), P('join', 'bool', true)], 'void', ...plotter('line'));
def('hist', 'output', [P('series', 'x'), P('title', 'text', true), P('color', 'color', true)], 'void', ...plotter('hist'));
def('hline', 'output', [P('value', 'n'), P('title', 'text', true), P('color', 'color', true), P('width', 'lit', true), P('style', 'text', true)], 'void',
  (rt, [v], call) => {
    rt.hlines[call.slot] = { ...rt.outputs.hlines[call.slot], value: v - v === 0 ? v : null };
  },
  (c, call, [, title, color, width, style]) => {
    if (c.outputs.hlines.length >= LIMITS.hlines) throw fatal('E_HLINES', call, { max: LIMITS.hlines });
    if (color && c.typeOf(color) === 'colors') throw fail('E_ARG_COLOR', color, { name: call.name, arg: 'color' });
    call.slot = c.outputs.hlines.length;
    c.outputs.hlines.push({
      title: titleOf(c, title, null),
      color: color ? c.colorOf(call, 'color', color) : null,
      width: width ? widthOf(c, call, width) : 1,
      style: style ? optionOf(c, call, 'style', style, LINE_STYLES) : 'dashed',
    });
  });
def('marker', 'output', [P('condition', 'x'), P('shape', 'text', true), P('title', 'text', true), P('color', 'color', true), P('position', 'text', true)], 'void',
  (rt, [c], call) => {
    spend(rt, rt.n * 2);
    rt.markers[call.slot] = { ...rt.outputs.markers[call.slot], at: hitsOf(rt, c) };
  },
  (c, call, [, shape, title, color, position]) => {
    if (c.outputs.markers.length >= LIMITS.markers) throw fatal('E_MARKERS', call, { max: LIMITS.markers });
    if (color && c.typeOf(color) === 'colors') throw fail('E_ARG_COLOR', color, { name: call.name, arg: 'color' });
    const sh = shape ? optionOf(c, call, 'shape', shape, MARKER_SHAPES) : 'up';
    call.slot = c.outputs.markers.length;
    // An up arrow goes under the candle, a down arrow and the other shapes — above it, unless the script says where
    const place = position ? optionOf(c, call, 'position', position, PLACES) : sh === 'up' ? 'below' : 'above';
    c.outputs.markers.push({ shape: sh, position: place, title: titleOf(c, title, null), color: color ? c.colorOf(call, 'color', color) : null });
  });

// ---------------------------------------------------------------- labels, areas, bar colors, the table
// Their result is the output format of docs/API.md ("Script output"), the same
// for any engine the chart runs; the chart draws it (features/scripts.js)
function hitsOf(rt, c) {
  const at = [];
  if (isNum(c)) {
    if (truthy(c)) for (let i = 0; i < rt.n; i++) at.push(i);
  } else {
    for (let i = 0; i < rt.n; i++) if (truthy(c[i])) at.push(i);
  }
  return at;
}
const valueAt = (v, i) => {
  const x = isNum(v) ? v : v[i];
  return x - x === 0 ? x : null;
};
// The per-bar color of a Colors value as '#hex' or null
const colorAt = (v, hex, i) => (v.idx[i] ? hex[v.idx[i] - 1] : null);
// The cap shared by fill(), background() and barcolor()
const areaCheck = (c, call) => {
  const o = c.outputs;
  if (o.fills.length + o.backgrounds.length + o.bars.length >= LIMITS.fills) throw fatal('E_LABEL_CALLS', call, { name: call.name, max: LIMITS.fills });
};
const opacityOf = (c, call, node) => {
  if (!node) return null;
  const v = c.numberOf(node);
  if (!(v >= 1 && v <= 100)) throw fail('E_ARG_RANGE', node, { name: call.name, arg: 'opacity', min: 1, max: 100 });
  return v / 100;
};
const digitsCheck = (c, call, node) => {
  const v = node ? c.numberOf(node) : undefined;
  if (v !== undefined && !(Math.floor(v) >= 0 && Math.floor(v) <= 10)) throw fail('E_ARG_RANGE', node, { name: call.name, arg: 'digits', min: 0, max: 10 });
};
const digitsRun = (rt, digits, call) => {
  if (digits === undefined) return null;
  const d = Math.floor(digits);
  if (!(d >= 0 && d <= 10)) throw fail('E_ARG_RANGE', rt.at, { name: call.name, arg: 'digits', min: 0, max: 10 });
  return d;
};
// A text in quotes, a name of one, or a choice between texts: every text it may take, with its place
const textsOf = (c, call, node, param) => {
  const info = node.info;
  if (info.ty === 'str') return [[info.text, node]];
  if (info.ty === 'colors') return [...info.palette];
  throw fail('E_ARG_TEXT', node, { name: call.name, arg: param });
};

def('label', 'output', [P('when', 'x'), P('text', 'texts'), P('value', 'x', true), P('y', 'x', true), P('position', 'text', true), P('shape', 'text', true), P('color', 'color', true), P('textcolor', 'color', true), P('size', 'text', true), P('digits', 'n', true)], 'void',
  (rt, [when, text, value, y, , , color, , , digits], call) => {
    const d = digitsRun(rt, digits, call);
    spend(rt, rt.n * 2);
    const at = hitsOf(rt, when);
    spend(rt, at.length * 4);
    const o = rt.outputs.labels[call.slot];
    const out = { text: o.text, position: o.position, shape: o.shape, size: o.size, color: o.color, textColor: o.textColor, digits: d, at };
    if (text instanceof Colors) out.texts = at.map((i) => (text.idx[i] ? text.list[text.idx[i] - 1] : ''));
    if (value !== undefined) out.values = at.map((i) => valueAt(value, i));
    if (y !== undefined) out.y = at.map((i) => valueAt(y, i));
    if (color instanceof Colors) {
      const hex = color.list.map(colorOf);
      out.colors = at.map((i) => colorAt(color, hex, i));
    }
    rt.labels[call.slot] = out;
  },
  (c, call, [, text, value, y, position, shape, color, textcolor, size, digits]) => {
    if (c.outputs.labels.length >= LIMITS.labels) throw fatal('E_LABEL_CALLS', call, { name: call.name, max: LIMITS.labels });
    const texts = textsOf(c, call, text, 'text');
    for (const [t, at] of texts) {
      if (t.length > LIMITS.labelText) throw fail('E_LABEL_TEXT', at, { name: call.name, max: LIMITS.labelText });
      if (!value && wantsValue(t)) throw fail('E_LABEL_VALUE', at, { name: call.name });
    }
    if (textcolor && c.typeOf(textcolor) === 'colors') throw fail('E_ARG_COLOR', textcolor, { name: call.name, arg: 'textcolor' });
    digitsCheck(c, call, digits);
    call.slot = c.outputs.labels.length;
    c.outputs.labels.push({
      text: c.typeOf(text) === 'str' ? c.textOf(text) : null,
      dynamicText: c.typeOf(text) !== 'str',
      position: position ? optionOf(c, call, 'position', position, PLACES) : 'above',
      shape: shape ? optionOf(c, call, 'shape', shape, LABEL_SHAPES) : 'callout',
      size: size ? optionOf(c, call, 'size', size, LABEL_SIZES) : 'normal',
      color: color ? c.colorOf(call, 'color', color) : null,
      dynamicColor: Boolean(color && c.typeOf(color) === 'colors'),
      textColor: textcolor ? c.colorOf(call, 'textcolor', textcolor) : null,
      hasValue: Boolean(value),
      hasY: Boolean(y),
    });
  });
def('fill', 'output', [P('a', 'x'), P('b', 'x'), P('color', 'color', true), P('opacity', 'lit', true), P('when', 'x', true)], 'void',
  (rt, [a, b, color, , when], call) => {
    spend(rt, rt.n * 4);
    const o = rt.outputs.fills[call.slot];
    const out = { color: o.color, opacity: o.opacity, a: valuesOf(rt, a), b: valuesOf(rt, b) };
    if (color instanceof Colors) out.colors = colorsOf(rt, color);
    if (when !== undefined) out.when = Array.from({ length: rt.n }, (_, i) => truthy(isNum(when) ? when : when[i]));
    rt.fills[call.slot] = out;
  },
  (c, call, [, , color, opacity]) => {
    areaCheck(c, call);
    call.slot = c.outputs.fills.length;
    c.outputs.fills.push({ color: color ? c.colorOf(call, 'color', color) : null, dynamicColor: Boolean(color && c.typeOf(color) === 'colors'), opacity: opacityOf(c, call, opacity) });
  });
def('background', 'output', [P('when', 'x'), P('color', 'color', true), P('opacity', 'lit', true)], 'void',
  (rt, [when, color], call) => {
    spend(rt, rt.n * 2);
    const o = rt.outputs.backgrounds[call.slot];
    const out = { color: o.color, opacity: o.opacity, at: hitsOf(rt, when) };
    if (color instanceof Colors) {
      const hex = color.list.map(colorOf);
      out.colors = out.at.map((i) => colorAt(color, hex, i));
    }
    rt.backgrounds[call.slot] = out;
  },
  (c, call, [, color, opacity]) => {
    areaCheck(c, call);
    call.slot = c.outputs.backgrounds.length;
    c.outputs.backgrounds.push({ color: color ? c.colorOf(call, 'color', color) : null, dynamicColor: Boolean(color && c.typeOf(color) === 'colors'), opacity: opacityOf(c, call, opacity) });
  });
def('barcolor', 'output', [P('color', 'color'), P('when', 'x', true)], 'void',
  (rt, [color, when]) => {
    spend(rt, rt.n * 2);
    const list = rt.barColors || (rt.barColors = new Array(rt.n).fill(null));
    const hex = color instanceof Colors ? color.list.map(colorOf) : null;
    const fixed = hex ? null : colorOf(color);
    // A later barcolor() paints over an earlier one on the candles where it has a color
    for (let i = 0; i < rt.n; i++) {
      if (when !== undefined && !truthy(isNum(when) ? when : when[i])) continue;
      const v = hex ? colorAt(color, hex, i) : fixed;
      if (v) list[i] = v;
    }
  },
  (c, call, [color]) => {
    areaCheck(c, call);
    c.colorOf(call, 'color', color);
    if (!c.barsAt) c.barsAt = call;
    c.outputs.bars.push({ color: c.typeOf(color) === 'str' ? colorOf(c.textOf(color)) : null, dynamicColor: c.typeOf(color) === 'colors' });
  });
def('table', 'output', [P('value', 'x'), P('title', 'text', true), P('color', 'color', true), P('digits', 'n', true)], 'void',
  (rt, [x, , color, digits], call) => {
    const last = rt.n - 1;
    const o = rt.outputs.table[call.slot];
    const hex = color instanceof Colors ? color.list.map(colorOf) : null;
    rt.table[call.slot] = {
      title: o.title,
      value: last >= 0 ? valueAt(x, last) : null,
      color: hex ? (last >= 0 ? colorAt(color, hex, last) : null) : o.color,
      digits: digitsRun(rt, digits, call),
    };
  },
  (c, call, [x, title, color, digits]) => {
    if (c.outputs.table.length >= LIMITS.rows) throw fatal('E_LABEL_CALLS', call, { name: call.name, max: LIMITS.rows });
    const name = titleOf(c, title, x);
    if (name.length > LIMITS.labelText) throw fail('E_LABEL_TEXT', title || call, { name: call.name, max: LIMITS.labelText });
    digitsCheck(c, call, digits);
    call.slot = c.outputs.table.length;
    c.outputs.table.push({ title: name, color: color ? c.colorOf(call, 'color', color) : null, dynamicColor: Boolean(color && c.typeOf(color) === 'colors') });
  });
// A signal for alerts: draws nothing, tells on which candles `when` is true
// and what `value` (the close by default) was there. Who is told and how
// often is the host's business — an alert the user sets on the script;
// `freq` null means the user chooses (another engine may fix it: 'bar',
// 'close', 'all' — docs/SCRIPT.md, "Alerts")
def('alert', 'output', [P('when', 'x'), P('text', 'text', true), P('value', 'x', true)], 'void',
  (rt, [c, , value], call) => {
    spend(rt, rt.n * 2);
    const at = [];
    const values = [];
    const v = value === undefined ? rt.price.close : value;
    for (let i = 0; i < rt.n; i++) {
      if (!truthy(isNum(c) ? c : c[i])) continue;
      at.push(i);
      const x = isNum(v) ? v : v[i];
      values.push(x - x === 0 ? x : null);
    }
    rt.alerts[call.slot] = { ...rt.outputs.alerts[call.slot], at, values };
  },
  (c, call, [, text]) => {
    if (c.outputs.alerts.length >= LIMITS.alerts) throw fatal('E_ALERT_MANY', call, { max: LIMITS.alerts });
    call.slot = c.outputs.alerts.length;
    c.outputs.alerts.push({ title: '', text: text ? c.textOf(text) : '', freq: null });
  });

// A strategy: its settings and its orders. An order is not calculated like a
// formula: the statement is executed candle by candle by simulate() below,
// here are only the checks before the first run
const never = () => undefined;
def('strategy', 'strategy', [P('capital', 'n', true), P('size', 'n', true), P('sizing', 'text', true), P('commission', 'n', true), P('slippage', 'n', true), P('lot', 'n', true)], 'void',
  (rt, [capital = 10000, size, , commission = 0, slippage = 0, lot = 0], call) => {
    const sizing = call.sizing;
    const within = (v, name, min, max) => {
      if (!(v >= min && v <= max)) throw fail('E_ARG_RANGE', rt.at, { name: call.name, arg: name, min, max });
      return v;
    };
    const cap = within(capital, 'capital', 1, 1e9);
    rt.strategy = {
      at: call,
      capital: cap,
      sizing,
      // Without a size: all the equity, all the capital as an amount, or one unit
      size: size === undefined ? (sizing === 'percent' ? 100 : sizing === 'cash' ? cap : 1) : within(size, 'size', sizing === 'units' ? 0.000001 : 0.01, sizing === 'percent' ? 100 : 1e9),
      commission: within(commission, 'commission', 0, 50) / 100,
      slippage: within(slippage, 'slippage', 0, 50) / 100,
      lot: within(lot, 'lot', 0, 1e6),
    };
  },
  (c, call, [, , sizing]) => {
    if (c.strategy) throw fail('E_ONCE', call, { name: call.name });
    c.strategy = call;
    call.sizing = sizing ? optionOf(c, call, 'sizing', sizing, SIZINGS) : 'percent';
  });
function orderCheck(c, call, args) {
  if (c.orders.length >= LIMITS.orders) throw fatal('E_ORDERS', call, { max: LIMITS.orders });
  // Candle by candle only the state itself can be followed: sma(position_size, 5) is known after the whole run
  args.forEach((a, k) => {
    if (a && a.late > 1) throw fail('E_ORDER_STATE', a, { name: call.name, arg: call.fn.params[k].name });
  });
  if (call.name === 'exit') {
    if (!args.some(Boolean)) throw fail('E_ARG_MISSING', call, { name: call.name, arg: 'when' });
  } else if (args[2] && args[3]) throw fail('E_ORDER_PRICE', args[3], { name: call.name });
  call.order = call.name;
  c.orders.push(call);
}
const ENTRY = [P('when', 'x'), P('size', 'x', true), P('limit', 'x', true), P('stop', 'x', true)];
def('long', 'strategy', ENTRY, 'void', never, orderCheck);
def('short', 'strategy', ENTRY, 'void', never, orderCheck);
def('exit', 'strategy', [P('when', 'x', true), P('stop', 'x', true), P('target', 'x', true), P('loss', 'x', true), P('profit', 'x', true), P('trail', 'x', true)], 'void', never, orderCheck);

// What the editor may show as a hint: name, arguments, group
export const FUNCTIONS = Object.freeze([...FUNCS.values()].map((f) => Object.freeze({
  name: f.name,
  group: f.group,
  args: f.params.map((p) => (p.rest ? '…' : p.opt ? `${p.name}?` : p.name)).join(', '),
})));

// ---------------------------------------------------------------- checks before the first run
// One pass over the statements in order: every name must be known, every
// argument of the right kind, limits kept. Fills node.kind / node.fn /
// node.args so that the run does no lookups by name except variables.
const numeric = (ty) => ty === 'num' || ty === 'series';
// Parts of `outputs`; the first four are always there, the others only when the script has them
const OUTPUT_KINDS = ['plots', 'hlines', 'markers', 'alerts', 'labels', 'fills', 'backgrounds', 'bars', 'table'];
const textual = (ty) => ty === 'str' || ty === 'colors';
// A number written in place: 14, -1, +0.5 (not true/false, not na)
const literalOf = (node) => {
  if (node.t === 'num' && !node.bool) return node.v;
  if (node.t === 'un' && (node.op === '-' || node.op === '+') && node.a.t === 'num' && !node.a.bool) return node.op === '-' ? -node.a.v : node.a.v;
  return undefined;
};

function analyze(body, errors) {
  const scope = new Map(); // name → { ty, text?, palette? }: kind of the value, the text itself, texts of a per-bar color
  const broken = new Set(); // names whose own line has an error
  const c = {
    inputs: [],
    outputs: { plots: [], hlines: [], markers: [], alerts: [], labels: [], fills: [], backgrounds: [], bars: [], table: [] },
    meta: { overlay: false, title: '' },
    once: new Set(),
    barsAt: null, // the first barcolor() call
    hint: '',
    strategy: null, // the strategy() call
    orders: [], // long(), short() and exit() calls
    stateUse: null, // the first use of a state series
    requires: [], // other symbols and intervals of other(): { symbol, interval }, null — the chart's
    numberOf: (node) => literalOf(node),
    textOf: (node) => node.info.text,
    typeOf: (node) => node.info.ty,
    // The static color of an argument; null when it changes from bar to bar
    colorOf: (call, param, node) => {
      const info = node.info;
      for (const [text, at] of info.ty === 'str' ? [[info.text, node]] : info.palette) {
        if (!colorOf(text)) throw fail('E_COLOR', at, { text: clip(text) });
      }
      return info.ty === 'str' ? colorOf(info.text) : null;
    },
  };

  // info.late: 0 — the value is known before the simulation; 1 — it depends on
  // the state of the position and is followed candle by candle; 2 — it needs
  // the whole history of the state (a window function over it, a color by it)
  // and is known only after the simulation
  function check(node, hint = '') {
    const info = infer(node, hint);
    node.info = info;
    node.ty = info.ty;
    node.late = info.late || 0;
    return info;
  }
  const later = (...infos) => Math.max(...infos.map((x) => x.late || 0));
  const number = (node, hint) => {
    const info = check(node, hint);
    if (info.ty === 'void') throw fail('E_NO_VALUE', node, { name: node.name });
    if (!numeric(info.ty)) throw fail('E_NEED_NUMBER', node);
    return info;
  };
  function infer(node, hint) {
    switch (node.t) {
      case 'num':
      case 'na':
        return { ty: 'num' };
      case 'str':
        return { ty: 'str', text: node.v };
      case 'id': {
        if (broken.has(node.name)) throw SKIP;
        const known = scope.get(node.name);
        if (known) {
          node.kind = 'var';
          // The formula behind the name: other() calculates it over other bars
          node.src = known.expr;
          // A name whose value depends on the position has a store of its own, by the statement that set it
          if (known.def !== undefined) node.def = known.def;
          return known;
        }
        if (SERIES_SET.has(node.name)) {
          node.kind = 'series';
          return { ty: 'series' };
        }
        if (STATE_SET.has(node.name)) {
          node.kind = 'state';
          if (!c.stateUse) c.stateUse = node;
          return { ty: 'series', late: 1 };
        }
        throw fail(FUNCS.has(node.name) ? 'E_FUNCTION_VALUE' : 'E_UNKNOWN_NAME', node, { name: node.name });
      }
      case 'un': {
        const a = number(node.a);
        return { ty: a.ty, late: later(a) };
      }
      case 'bin': {
        const a = number(node.a);
        const b = number(node.b);
        return { ty: a.ty === 'series' || b.ty === 'series' ? 'series' : 'num', late: later(a, b) };
      }
      case 'ter': {
        const cond = number(node.c);
        const a = check(node.a);
        const b = check(node.b);
        for (const [x, n] of [[a, node.a], [b, node.b]]) if (x.ty === 'void') throw fail('E_NO_VALUE', n, { name: n.name });
        if (numeric(a.ty) && numeric(b.ty)) return { ty: cond.ty === 'series' || a.ty === 'series' || b.ty === 'series' ? 'series' : 'num', late: later(cond, a, b) };
        if (!textual(a.ty) || !textual(b.ty)) throw fail('E_TERNARY_MIX', node);
        // Every text the result may take, once each (text → where it is written):
        // a chain of names built on one another must not double the list on every line
        const palette = new Map();
        for (const [x, n] of [[a, node.a], [b, node.b]]) {
          for (const [text, at] of x.ty === 'str' ? [[x.text, n]] : x.palette) if (!palette.has(text)) palette.set(text, at);
        }
        node.colors = true;
        return { ty: 'colors', palette, late: later(cond, a, b) ? 2 : 0 };
      }
      case 'idx': {
        const a = number(node.a);
        if (number(node.n).ty !== 'num') throw fail('E_OFFSET', node.n, { max: LIMITS.length });
        const k = literalOf(node.n);
        if (k !== undefined && whole(k, 0) < 0) throw fail('E_OFFSET', node.n, { max: LIMITS.length });
        return { ty: a.ty, late: later(a) };
      }
      case 'call':
        return inferCall(node, hint);
      default:
        throw fail('E_INTERNAL', node);
    }
  }
  function inferCall(node, hint) {
    const fn = FUNCS.get(node.name);
    if (!fn) {
      if (broken.has(node.name)) throw SKIP;
      throw fail(scope.has(node.name) || SERIES_SET.has(node.name) ? 'E_NOT_FUNCTION' : 'E_UNKNOWN_FUNCTION', node, { name: node.name });
    }
    const params = fn.params;
    const variadic = params.length > 0 && params[params.length - 1].rest;
    const max = variadic ? LIMITS.args : params.length;
    if (node.list.length + node.named.length > max) throw fail('E_ARG_COUNT', node.list[max] || node.named[0] || node, { name: fn.name, max });
    // Arguments in the order of the parameters; null — left out
    const args = new Array(variadic ? Math.max(params.length - 1, node.list.length) : params.length).fill(null);
    for (let i = 0; i < node.list.length; i++) args[i] = node.list[i];
    for (const na of node.named) {
      const at = params.findIndex((p) => !p.rest && p.name === na.name);
      if (at < 0) throw fail('E_ARG_UNKNOWN', na, { name: fn.name, arg: na.name });
      if (args[at]) throw fail('E_ARG_TWICE', na, { name: fn.name, arg: na.name });
      args[at] = na.value;
    }
    let series = false;
    let late = 0;
    for (let i = 0; i < args.length; i++) {
      const p = params[Math.min(i, params.length - 1)];
      const a = args[i];
      if (!a) {
        if (!p.opt) throw fail('E_ARG_MISSING', node, { name: fn.name, arg: p.name });
        continue;
      }
      const info = check(a);
      late = Math.max(late, info.late || 0);
      const where = { name: fn.name, arg: p.name };
      if (info.ty === 'void') throw fail('E_NO_VALUE', a, { name: a.name });
      if (p.kind === 'x') {
        if (!numeric(info.ty)) throw fail('E_ARG_NUMBER', a, where);
        if (info.ty === 'series') series = true;
      } else if (p.kind === 'n') {
        if (!numeric(info.ty)) throw fail('E_ARG_NUMBER', a, where);
        if (info.ty !== 'num') throw fail('E_ARG_SCALAR', a, where);
        const k = literalOf(a);
        if (p.name === 'length' && k !== undefined && whole(k, 1) < 0) throw fail('E_LENGTH', a, { name: fn.name, max: LIMITS.length });
      } else if (p.kind === 'lit') {
        if (literalOf(a) === undefined) throw fail('E_ARG_LITERAL', a, where);
      } else if (p.kind === 'bool') {
        if (!(a.t === 'num' && a.bool)) throw fail('E_ARG_BOOL', a, where);
      } else if (p.kind === 'text') {
        if (info.ty !== 'str') throw fail('E_ARG_TEXT', a, where);
      } else if (p.kind === 'color') {
        if (!textual(info.ty)) throw fail('E_ARG_COLOR', a, where);
      }
    }
    node.fn = fn;
    node.args = args;
    if (fn.check) {
      c.hint = hint;
      fn.check(c, node, args);
      c.hint = '';
    }
    // A function with history (a window, a crossing) over the state of the position is known only after the simulation
    return { ty: fn.ret === 'same' ? (series ? 'series' : 'num') : fn.ret, late: fn.ret === 'series' && late ? 2 : fn.ret === 'num' ? 0 : late };
  }

  // st.phase — when the statement is executed in a run: 0 — before the
  // simulation, for all candles at once (every statement of an indicator);
  // 1 — an order, 2 — a name that follows the state: both candle by candle
  // during the simulation; 3 — after it, for all candles at once
  for (let k = 0; k < body.length; k++) {
    const st = body[k];
    if (errors.length >= LIMITS.errors) break;
    try {
      if (st.t === 'assign') {
        if (SERIES_SET.has(st.name) || STATE_SET.has(st.name)) throw fail('E_ASSIGN_BUILTIN', st, { name: st.name });
        const info = check(st.value, st.name);
        if (info.ty === 'void') throw fail('E_NO_VALUE', st.value, { name: st.value.name });
        if (!scope.has(st.name) && scope.size >= LIMITS.vars) throw fatal('E_VARS', st, { max: LIMITS.vars });
        const late = info.late || 0;
        st.phase = late === 0 ? 0 : late === 1 && numeric(info.ty) ? 2 : 3;
        if (late) st.def = k;
        scope.set(st.name, late ? { ...info, def: k, expr: st.value } : { ...info, expr: st.value });
        broken.delete(st.name);
      } else {
        const info = check(st.value);
        if (info.ty !== 'void') throw fail('E_NO_EFFECT', st);
        st.phase = st.value.order ? 1 : info.late ? 3 : 0;
      }
    } catch (e) {
      if (st.t === 'assign') {
        broken.add(st.name);
        scope.delete(st.name);
      }
      if (e === SKIP) continue;
      if (!(e instanceof ScriptError)) throw e;
      errors.push(e);
      // Over a limit: the same error on every following line would only be noise
      if (e.fatal) break;
    }
  }
  const o = c.outputs;
  if (!errors.length) {
    // Orders and the state of the position need strategy(): the earlier of the two is reported
    const before = (a, b) => (!b || (a && (a.line < b.line || (a.line === b.line && a.col < b.col))) ? a : b);
    const lone = c.strategy ? null : before(c.orders[0], c.stateUse);
    if (lone) errors.push(fail('E_STRATEGY_ONLY', lone, { name: lone.name }));
    else if (c.strategy && !c.orders.length) errors.push(fail('E_NO_ORDERS', c.strategy));
    else if (!c.strategy && OUTPUT_KINDS.every((k) => o[k].length === 0)) errors.push(fail('E_NO_OUTPUT', { line: 1, col: 1 }));
  }
  // A strategy trades the price: its lines go over the candles unless the script says overlay(false)
  if (c.strategy && !c.once.has('overlay')) c.meta.overlay = true;
  // The candles are on the price chart: a script in a pane of its own cannot color them
  if (!errors.length && c.barsAt && !c.meta.overlay) errors.push(fail('E_LABEL_OVERLAY', c.barsAt, { name: c.barsAt.name }));
  c.strategy = Boolean(c.strategy);
  return c;
}

// ---------------------------------------------------------------- run
// Built-in series: candle columns are read once, the derived ones are made on first use
function series(rt, name) {
  const ready = rt.series.get(name);
  if (ready) return ready;
  const n = rt.n;
  const { open, high, low, close } = rt.price;
  spend(rt, n);
  let o = new Float64Array(n);
  if (name === 'hl2') for (let i = 0; i < n; i++) o[i] = (high[i] + low[i]) / 2;
  else if (name === 'hlc3') for (let i = 0; i < n; i++) o[i] = (high[i] + low[i] + close[i]) / 3;
  else if (name === 'ohlc4') for (let i = 0; i < n; i++) o[i] = (open[i] + high[i] + low[i] + close[i]) / 4;
  else if (name === 'tr') o = trueRange(high, low, close, n);
  else if (name === 'index') for (let i = 0; i < n; i++) o[i] = i;
  else o.fill(NaN);
  rt.series.set(name, o);
  return o;
}
const cell = (v) => (typeof v === 'number' && v - v === 0 ? v : NaN);
function readBars(rt, bars) {
  const n = rt.n;
  spend(rt, n * 6);
  const cols = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const ok = b !== null && typeof b === 'object';
    cols.time[i] = ok ? cell(b.timestamp) : NaN;
    cols.open[i] = ok ? cell(b.open) : NaN;
    cols.high[i] = ok ? cell(b.high) : NaN;
    cols.low[i] = ok ? cell(b.low) : NaN;
    cols.close[i] = ok ? cell(b.close) : NaN;
    cols.volume[i] = ok ? cell(b.volume) : NaN;
  }
  rt.price = cols;
  for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) rt.series.set(k, cols[k]);
}
function valuesOf(rt, v) {
  const n = rt.n;
  const out = new Array(n);
  if (isNum(v)) return out.fill(v - v === 0 ? v : null);
  for (let i = 0; i < n; i++) {
    const x = v[i];
    out[i] = x - x === 0 ? x : null;
  }
  return out;
}
function colorsOf(rt, v) {
  const n = rt.n;
  const hex = v.list.map(colorOf);
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = v.idx[i] ? hex[v.idx[i] - 1] : null;
  return out;
}
// Values from the interface → numbers the script may rely on
function inputsOf(defs, given) {
  const out = [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    let raw;
    if (Array.isArray(given)) raw = given[i];
    else if (given !== null && typeof given === 'object' && Object.hasOwn(given, d.id)) raw = given[d.id];
    let v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof v !== 'number' || v - v !== 0) v = d.default;
    if (d.integer) v = Math.round(v);
    if (d.min !== null && v < d.min) v = d.min;
    if (d.max !== null && v > d.max) v = d.max;
    out.push(v);
  }
  return out;
}

function evaluate(node, rt) {
  // A strategy: what does not depend on the position was calculated before the simulation (prepare)
  if (rt.pre !== null && !node.late) {
    const ready = rt.pre.get(node);
    if (ready !== undefined) return ready;
  }
  switch (node.t) {
    case 'num':
    case 'str':
      return node.v;
    case 'na':
      return NaN;
    case 'id':
      rt.at = node;
      // Inside other(): a name is its formula over the other bars
      if (rt.inline !== null && node.kind === 'var') return rt.inline(node);
      return node.kind === 'var' ? (node.def === undefined ? rt.vars.get(node.name) : rt.slots[node.def]) : series(rt, node.name);
    case 'un': {
      const a = evaluate(node.a, rt);
      rt.at = node;
      return unaryOp(rt, node.op, a);
    }
    case 'bin': {
      const a = evaluate(node.a, rt);
      const b = evaluate(node.b, rt);
      rt.at = node;
      return binary(rt, node.op, a, b);
    }
    case 'ter': {
      const c = evaluate(node.c, rt);
      const a = evaluate(node.a, rt);
      const b = evaluate(node.b, rt);
      rt.at = node;
      return node.colors ? chooseColor(rt, c, a, b) : choose(rt, c, a, b);
    }
    case 'idx': {
      const a = evaluate(node.a, rt);
      const k = evaluate(node.n, rt);
      rt.at = node.n;
      const back = whole(k, 0);
      if (back < 0) throw fail('E_OFFSET', rt.at, { max: LIMITS.length });
      if (isNum(a)) return a;
      spend(rt, rt.n);
      return shift(a, back, rt.n);
    }
    case 'call': {
      const list = node.args;
      rt.at = node;
      // other() calculates its formula itself, over other bars
      if (node.fn.lazy) return node.fn.run(rt, list, node);
      const vals = new Array(list.length);
      for (let i = 0; i < list.length; i++) vals[i] = list[i] ? evaluate(list[i], rt) : undefined;
      rt.at = node;
      return node.fn.run(rt, vals, node);
    }
    default:
      throw fail('E_INTERNAL', node);
  }
}

// ---------------------------------------------------------------- strategy: orders and fills
// The rules of the simulator (docs/SCRIPT.md, "How orders are filled"):
// - A script sees a candle only after it has closed: an order placed on candle
//   i can be filled on candle i + 1 at the earliest, and lives for that candle
//   only. Nothing here reads a candle later than the one being filled.
// - A market order is filled at the open. A stop or a limit is filled inside
//   the candle if its price is within the range, and at the open if the candle
//   opens beyond it (a gap): a stop then gets a worse price, a limit a better one.
// - Inside a candle the price is taken to go open → one extreme → the other →
//   close. With a position open the extreme that is worse for it comes first,
//   so when both the stop and the target are within the candle the stop is
//   hit. Without a position the extreme nearer to the open comes first.
// - Market and stop fills pay the slippage, every fill pays the commission.
// - One position at a time, no leverage: an order is cut to what the equity buys.
const WORK_PER_CANDLE = 12;
function createBroker(cfg, rt) {
  const n = rt.n;
  const { open, high, low, close, time } = rt.price;
  const size = new Float64Array(n);
  const price = blank(n);
  const held = blank(n);
  const profit = new Float64Array(n);
  const equity = new Float64Array(n);
  const trades = [];
  let realized = 0; // closed profit less every commission paid so far
  let pos = null; // { dir, qty, price, ref, index, fee, best, inside }
  let halted = false;
  let skipped = 0;
  let lastClose = NaN;
  // Orders placed on the previous candle. dir: 1 — long, -1 — short; type: 1 — limit, 2 — stop
  const ord = { dir: 0, market: 0, marketSize: NaN, exit: false, stops: [], targets: [], loss: NaN, profit: NaN, trail: NaN, priced: [] };
  const stamp = (i) => (time[i] === time[i] ? time[i] : null);
  const buyAt = (p) => p * (1 + cfg.slippage);
  const sellAt = (p) => p * (1 - cfg.slippage);

  function openPos(dir, raw, slip, want, i, inside) {
    const fill = slip ? (dir > 0 ? buyAt(raw) : sellAt(raw)) : raw;
    const money = cfg.capital + realized;
    const unit = fill * (1 + cfg.commission);
    if (!(unit > 0) || !(money > 0)) {
      skipped++;
      return;
    }
    const amount = want === want ? want : cfg.size;
    let qty = cfg.sizing === 'percent' ? (money * Math.min(amount, 100)) / 100 / unit : cfg.sizing === 'cash' ? amount / fill : amount;
    if (qty > money / unit) qty = money / unit;
    if (cfg.lot > 0) qty = Math.floor(qty / cfg.lot + 1e-9) * cfg.lot;
    if (!(qty > 0)) {
      skipped++;
      return;
    }
    const fee = qty * fill * cfg.commission;
    realized -= fee;
    pos = { dir, qty, price: fill, ref: raw, index: i, fee, best: fill, inside };
  }
  function closePos(raw, slip, i, reason) {
    const p = pos;
    const fill = slip ? (p.dir > 0 ? sellAt(raw) : buyAt(raw)) : raw;
    const gross = (fill - p.price) * p.qty * p.dir;
    const fee = p.qty * fill * cfg.commission;
    realized += gross - fee;
    pos = null;
    if (trades.length >= LIMITS.trades) throw fail('E_TRADES', cfg.at, { max: LIMITS.trades });
    const net = gross - p.fee - fee;
    trades.push({
      side: p.dir > 0 ? 'long' : 'short', qty: p.qty,
      entryIndex: p.index, entryTime: stamp(p.index), entryPrice: p.price,
      exitIndex: i, exitTime: stamp(i), exitPrice: fill,
      reason, profit: net, percent: (net / (p.qty * p.price)) * 100, fees: p.fee + fee, bars: i - p.index, equity: cfg.capital + realized,
    });
  }
  // Stop and target of the open position on candle i: [stop, target, 'stop' | 'trail']
  function levels(i) {
    const long = pos.dir > 0;
    // On the candle of the entry a level on the wrong side of the entry price is
    // skipped: it was set before the entry was known, maybe for the other direction
    const fresh = pos.index === i;
    let stop = NaN;
    let target = NaN;
    let kind = 'stop';
    const tighter = (a, b) => (a !== a ? b : long ? Math.max(a, b) : Math.min(a, b));
    const nearer = (a, b) => (a !== a ? b : long ? Math.min(a, b) : Math.max(a, b));
    for (const x of ord.stops) if (!(fresh && (long ? x >= pos.ref : x <= pos.ref))) stop = tighter(stop, x);
    for (const x of ord.targets) if (!(fresh && (long ? x <= pos.ref : x >= pos.ref))) target = nearer(target, x);
    if (ord.loss === ord.loss) stop = tighter(stop, pos.price * (long ? 1 - ord.loss / 100 : 1 + ord.loss / 100));
    if (ord.profit === ord.profit) target = nearer(target, pos.price * (long ? 1 + ord.profit / 100 : 1 - ord.profit / 100));
    if (ord.trail === ord.trail) {
      const t = pos.best * (long ? 1 - ord.trail / 100 : 1 + ord.trail / 100);
      if (tighter(stop, t) !== stop) kind = 'trail';
      stop = tighter(stop, t);
    }
    return [stop, target, kind];
  }
  // How far along the way from `cur` to `to` the price meets `level`: 0 — it
  // is there already, -1 — not on this way. down: the level works on a fall
  const reach = (cur, to, level, down) => {
    if (level !== level) return -1;
    if (down ? cur <= level : cur >= level) return 0;
    return (down ? to <= level : to >= level) ? Math.abs(cur - level) : -1;
  };
  // The first thing that happens between `cur` and `to`; null — nothing
  function nextEvent(i, cur, to) {
    let best = null;
    const offer = (d, ev) => {
      if (d >= 0 && (!best || d < best.d)) best = { d, ...ev };
    };
    if (pos) {
      const long = pos.dir > 0;
      const [stop, target, kind] = levels(i);
      const ds = reach(cur, to, stop, long);
      offer(ds, { exit: kind, raw: ds === 0 ? cur : stop, slip: true });
      const dt = reach(cur, to, target, !long);
      offer(dt, { exit: 'target', raw: dt === 0 ? cur : target, slip: false });
    }
    for (const e of ord.priced) {
      // No second position in the same direction, and no way back into the one that was held when the order was placed
      if (e.done || e.dir === ord.dir || (pos && pos.dir === e.dir)) continue;
      // A stop works when the price goes the order's way (a buy stop — up), a limit — against it
      const down = e.type === 2 ? e.dir < 0 : e.dir > 0;
      const d = reach(cur, to, e.price, down);
      offer(d, { entry: e, raw: d === 0 ? cur : e.price, slip: e.type === 2 });
    }
    return best;
  }
  function walk(i, O, H, L, C) {
    const lowFirst = pos ? pos.dir > 0 : O - L <= H - O;
    const path = lowFirst ? [L, H, C] : [H, L, C];
    let cur = O;
    let turns = 0;
    for (let k = 0; k < 3; k++) {
      for (;;) {
        const ev = ++turns > 4 * LIMITS.orders + 8 ? null : nextEvent(i, cur, path[k]);
        if (!ev) break;
        cur = ev.raw;
        if (ev.exit) closePos(ev.raw, ev.slip, i, ev.exit);
        else {
          ev.entry.done = true;
          if (pos) closePos(ev.raw, ev.slip, i, 'reverse');
          openPos(ev.entry.dir, ev.raw, ev.slip, ev.entry.size, i, true);
        }
      }
      cur = path[k];
    }
  }

  return {
    state: new Map([['position_size', size], ['position_price', price], ['position_bars', held], ['open_profit', profit], ['equity', equity]]),
    // Candle i: fills the orders placed on candle i - 1, then values the position at the close
    fill(i) {
      const O = open[i];
      const H = high[i];
      const L = low[i];
      const C = close[i];
      // A candle with a hole in its prices fills nothing
      const sound = O === O && H === H && L === L && C === C;
      if (sound && !halted) {
        if (pos && ord.exit) closePos(O, true, i, 'signal');
        if (ord.market !== 0 && ord.market !== ord.dir) {
          if (pos) closePos(O, true, i, 'reverse');
          openPos(ord.market, O, true, ord.marketSize, i, false);
        }
        if (pos || ord.priced.length) walk(i, O, H, L, C);
      }
      if (sound) {
        lastClose = C;
        // The trailing level moves once a candle, by its extreme; on the candle of an
        // entry made inside it only the close is known to be later than the entry
        if (pos) pos.best = pos.dir > 0 ? Math.max(pos.best, pos.index === i && pos.inside ? C : H) : Math.min(pos.best, pos.index === i && pos.inside ? C : L);
      }
      let floating = pos && lastClose === lastClose ? (lastClose - pos.price) * pos.qty * pos.dir : 0;
      // The whole equity is lost (a short against a rally): the position is closed and the test trades no more
      if (pos && sound && cfg.capital + realized + floating <= 0) {
        closePos(C, true, i, 'liquidation');
        halted = true;
        floating = 0;
      }
      size[i] = pos ? pos.qty * pos.dir : 0;
      price[i] = pos ? pos.price : NaN;
      held[i] = pos ? i - pos.index : NaN;
      profit[i] = floating;
      equity[i] = cfg.capital + realized + floating;
      // A clean sheet for the orders of this candle
      ord.dir = pos ? pos.dir : 0;
      ord.market = 0;
      ord.marketSize = NaN;
      ord.exit = false;
      ord.stops.length = 0;
      ord.targets.length = 0;
      ord.loss = NaN;
      ord.profit = NaN;
      ord.trail = NaN;
      ord.priced.length = 0;
    },
    enter(dir, type, level, want) {
      if (halted || (want === want && !(want > 0))) return;
      if (type === 0) {
        // Of several market orders of one candle the one written last wins
        ord.market = dir;
        ord.marketSize = want;
      } else if (level > 0) ord.priced.push({ dir, type, price: level, size: want, done: false });
    },
    exit() {
      ord.exit = true;
    },
    protect(stop, target, loss, gain, trail) {
      const least = (a, b) => (b > 0 ? (a === a ? Math.min(a, b) : b) : a);
      if (stop > 0) ord.stops.push(stop);
      if (target > 0) ord.targets.push(target);
      ord.loss = least(ord.loss, loss);
      ord.profit = least(ord.profit, gain);
      ord.trail = least(ord.trail, trail);
    },
    result() {
      const last = n - 1;
      return {
        config: { capital: cfg.capital, sizing: cfg.sizing, size: cfg.size, commission: cfg.commission * 100, slippage: cfg.slippage * 100, lot: cfg.lot },
        trades,
        // The position that is still open after the last candle, valued at its close
        open: pos ? { side: pos.dir > 0 ? 'long' : 'short', qty: pos.qty, entryIndex: pos.index, entryTime: stamp(pos.index), entryPrice: pos.price, profit: profit[last], percent: (profit[last] / (pos.qty * pos.price)) * 100, bars: last - pos.index } : null,
        equity: Array.from(equity),
        skipped,
        halted,
      };
    },
  };
}

// The same candle-by-candle arithmetic as binary() does for whole series
function barOp(op, a, b) {
  if (op === '/') return b === 0 ? NaN : finite(a / b);
  if (op === '^') return finite(Math.pow(a, b));
  return scalarOp(op, a, b);
}
// The value of a formula on candle i, for the formulas that follow the state
// of the position (node.late === 1); the parts that do not are read from rt.pre
function at(node, rt, i) {
  if (!node.late) {
    const v = rt.pre.get(node);
    return typeof v === 'number' ? v : v[i];
  }
  switch (node.t) {
    case 'id':
      return (node.kind === 'state' ? rt.series.get(node.name) : rt.slots[node.def])[i];
    case 'un': {
      const a = at(node.a, rt, i);
      return node.op === '-' ? -a : node.op === 'not' ? (truthy(a) ? 0 : 1) : a;
    }
    case 'bin': {
      const a = at(node.a, rt, i);
      return barOp(node.op, a, at(node.b, rt, i));
    }
    case 'ter': {
      // Both sides are calculated on every candle: a history kept for x[n] must have no holes
      const c = at(node.c, rt, i);
      const a = at(node.a, rt, i);
      const b = at(node.b, rt, i);
      return truthy(c) ? a : b;
    }
    case 'idx': {
      const back = whole(rt.pre.get(node.n), 0);
      if (back < 0) throw fail('E_OFFSET', node.n, { max: LIMITS.length });
      const a = node.a;
      let past;
      if (a.t === 'id') past = a.kind === 'state' ? rt.series.get(a.name) : rt.slots[a.def];
      else {
        past = rt.past.get(node);
        if (!past) rt.past.set(node, (past = blank(rt.n)));
        past[i] = at(a, rt, i);
      }
      return i >= back ? past[i - back] : NaN;
    }
    case 'call': {
      // Only math functions get here (a function with history is late === 2): numbers in, a number out
      const list = node.args;
      const vals = new Array(list.length);
      for (let k = 0; k < list.length; k++) vals[k] = list[k] ? at(list[k], rt, i) : undefined;
      rt.at = node;
      return node.fn.run(rt, vals, node);
    }
    default:
      throw fail('E_INTERNAL', node);
  }
}
// Before the simulation: the parts of a late statement that do not depend on
// the position are calculated for all candles at once. Returns how many
// values the rest takes on every candle
function prepare(node, rt) {
  if (!node.late) {
    rt.pre.set(node, evaluate(node, rt));
    return 1;
  }
  let cost = 1;
  if (node.t === 'un') cost += prepare(node.a, rt);
  else if (node.t === 'bin') cost += prepare(node.a, rt) + prepare(node.b, rt);
  else if (node.t === 'ter') cost += prepare(node.c, rt) + prepare(node.a, rt) + prepare(node.b, rt);
  else if (node.t === 'idx') cost += prepare(node.a, rt) + prepare(node.n, rt);
  else if (node.t === 'call') for (const a of node.args) if (a) cost += prepare(a, rt);
  return cost;
}
// One order statement on candle i: every argument is calculated (see 'ter'
// above), the order is placed when `when` is true
function place(call, rt, i, broker) {
  const a = call.args;
  const v = (k) => (a[k] ? at(a[k], rt, i) : NaN);
  if (call.order === 'exit') {
    const when = a[0] ? at(a[0], rt, i) : 1;
    const stop = v(1);
    const target = v(2);
    const loss = v(3);
    const gain = v(4);
    const trail = v(5);
    if (!truthy(when)) return;
    if (a[1] || a[2] || a[3] || a[4] || a[5]) broker.protect(stop, target, loss, gain, trail);
    else broker.exit();
    return;
  }
  const when = v(0);
  const size = v(1);
  const limit = v(2);
  const stop = v(3);
  if (!truthy(when)) return;
  const dir = call.order === 'long' ? 1 : -1;
  if (a[2]) broker.enter(dir, 1, limit, size);
  else if (a[3]) broker.enter(dir, 2, stop, size);
  else broker.enter(dir, 0, NaN, size);
}
function simulate(body, rt, cost) {
  const n = rt.n;
  const steps = body.filter((st) => st.phase === 1 || st.phase === 2);
  spend(rt, n * (cost + WORK_PER_CANDLE));
  const broker = createBroker(rt.strategy, rt);
  for (const [name, values] of broker.state) rt.series.set(name, values);
  for (const st of steps) if (st.phase === 2) rt.slots[st.def] = blank(n);
  rt.past = new Map();
  for (let i = 0; i < n; i++) {
    broker.fill(i);
    for (let k = 0; k < steps.length; k++) {
      const st = steps[k];
      if (st.phase === 2) rt.slots[st.def][i] = at(st.value, rt, i);
      else place(st.value, rt, i, broker);
    }
  }
  return broker.result();
}

function runScript(body, plan, bars, given, options) {
  const list = Array.isArray(bars) ? bars : [];
  const cap = Number(options && options.budget);
  const rt = {
    n: list.length,
    ops: 0,
    budget: cap > 0 && cap < LIMITS.ops ? cap : LIMITS.ops,
    at: { line: 1, col: 1 },
    vars: new Map(),
    series: new Map(),
    scratch: [],
    price: null,
    inputs: inputsOf(plan.inputs, given),
    outputs: plan.outputs,
    plots: [],
    hlines: [],
    markers: [],
    alerts: [],
    labels: [],
    fills: [],
    backgrounds: [],
    table: [],
    barColors: null,
    // A strategy only: values ready before the simulation, names that follow the state, history for x[n], settings
    pre: plan.strategy ? new Map() : null,
    slots: [],
    past: null,
    strategy: null,
    // other(): the chart, the bars of other symbols and intervals by request key, their runtimes by request
    bars: list,
    chart: { symbol: okSymbol(options?.symbol) ? options.symbol : null, interval: canonTf(options?.interval) },
    data: options?.data ?? null,
    requires: plan.requires,
    feeds: new Map(),
    inline: null,
  };
  if (rt.n > LIMITS.bars) throw fail('E_BARS', rt.at, { max: LIMITS.bars });
  readBars(rt, list);
  if (!plan.strategy) {
    for (const st of body) {
      const v = evaluate(st.value, rt);
      if (st.t === 'assign') rt.vars.set(st.name, v);
    }
    return result(rt);
  }
  // A strategy runs in three passes: everything that does not depend on the
  // position — for all candles at once; then the simulation, candle by
  // candle, with the orders and the names that follow the state; then what
  // needs the finished state (plots of it, window functions over it)
  let cost = 0;
  for (const st of body) {
    if (st.phase === 0) {
      const v = evaluate(st.value, rt);
      if (st.t === 'assign') rt.vars.set(st.name, v);
    } else if (st.phase === 1) {
      for (const a of st.value.args) if (a) cost += prepare(a, rt);
    } else {
      const work = prepare(st.value, rt);
      if (st.phase === 2) cost += work;
    }
  }
  const strategy = simulate(body, rt, cost);
  for (const st of body) {
    if (st.phase !== 3) continue;
    const v = evaluate(st.value, rt);
    if (st.t === 'assign') rt.slots[st.def] = v;
  }
  return { ...result(rt), strategy };
}
// The result of a run: the parts a script without labels, areas, bar colors and
// a table always had (alerts included), and each of those only when the script has it
function result(rt) {
  const out = { ok: true, errors: [], inputs: rt.inputs, plots: rt.plots, hlines: rt.hlines, markers: rt.markers, alerts: rt.alerts, ops: rt.ops };
  const o = rt.outputs;
  if (o.labels.length) out.labels = rt.labels;
  if (o.fills.length) out.fills = rt.fills;
  if (o.backgrounds.length) out.backgrounds = rt.backgrounds;
  if (o.bars.length) out.barColors = rt.barColors || new Array(rt.n).fill(null);
  // table() rows: a table of two columns in the top right corner, the value of the last candle
  if (o.table.length) {
    const cells = [];
    rt.table.forEach((r, row) => {
      cells.push({ row, col: 0, text: r.title, muted: true });
      cells.push({ row, col: 1, text: '', value: r.value, digits: r.digits, color: r.color, align: 'right' });
    });
    out.objects = { tables: [{ position: 'top-right', cells }] };
  }
  return out;
}

// ---------------------------------------------------------------- public API
// compile(source) → {
//   ok, errors: [{ line, col, code, message, args }],
//   inputs:  [{ id, title, default, min, max, step, integer }],
//   meta:    { overlay, title },
//   outputs: { plots: [{ type, title, color, dynamicColor, width?, style? }], hlines: [...], markers: [...], alerts: [...] },
//   run(bars, inputValues?, options?) → {
//     ok, errors, inputs: number[], ops,
//     plots:   [{ type: 'line' | 'hist', title, color, width?, style?, values: (number | null)[], colors?: (string | null)[] }],
//     hlines:  [{ value, title, color, width, style }],
//     markers: [{ shape: 'up' | 'down', position: 'below' | 'above', title, color, at: number[] }],
//     alerts:  [{ title, text, freq, at: number[], values: (number | null)[], texts?: string[] }],
//   }
// }
// bars are the library's bar objects { timestamp, open, high, low, close, volume? };
// inputValues is an array in the order of inputs or an object by input id;
// options.budget lowers the work limit of one run (LIMITS.ops); options.symbol,
// options.interval and options.data — the chart and the bars of other()
// (requires / requests(), script-data.js).
const emptyRun = (errors) => ({ ok: false, errors, inputs: [], plots: [], hlines: [], markers: [], alerts: [], ops: 0 });
const internal = () => report(fail('E_INTERNAL', { line: 1, col: 1 }));

export function compile(source) {
  const errors = [];
  let body = [];
  let plan = null;
  try {
    const src = typeof source === 'string' ? source : '';
    if (src.length > LIMITS.source) {
      errors.push(fail('E_TOO_LONG', { line: 1, col: 1 }, { max: LIMITS.source }));
    } else {
      const toks = tokenize(src, errors);
      if (!errors.length) body = parse(toks, errors);
      if (!errors.length) plan = analyze(body, errors);
    }
  } catch (e) {
    // A stack overflow in a browser with a small stack is the same “too deep”
    errors.push(e instanceof ScriptError ? e : fail(e instanceof RangeError ? 'E_DEPTH' : 'E_INTERNAL', { line: 1, col: 1 }));
  }
  const list = errors.slice(0, LIMITS.errors).map(report);
  if (list.length || !plan) {
    const failed = list.length ? list : [internal()];
    return {
      ok: false,
      errors: failed,
      inputs: [],
      meta: { overlay: false, title: '' },
      outputs: { plots: [], hlines: [], markers: [], alerts: [] },
      strategy: false,
      run: () => emptyRun([report(fail('E_NOT_COMPILED', failed[0]))]),
    };
  }
  const copy = (rows) => rows.map((r) => ({ ...r }));
  // Only a script that reads other series has requires and requests(): the result of any other script
  // keeps exactly the fields it had, so a consumer that knows only those (a server check of alerts) is not surprised
  const data = plan.requires.length ? {
    // Other symbols and intervals the script reads with other(), as written: null — the chart's own
    requires: plan.requires.map((r) => ({ symbol: r.symbol, interval: r.interval })),
    // The same made concrete for a chart { symbol, interval } (script-data.js): what the host loads and
    // passes as run(bars, values, { symbol, interval, data: { [key]: bars } }). An interval shorter than
    // the chart's is not asked for: run() refuses it (E_DATA_LOWER)
    requests(inputValues, chart) {
      try {
        return concreteRequests(plan.requires, chart, (r, c) => Boolean(c.interval) && shorterTf(r.interval, c.interval));
      } catch {
        return [];
      }
    },
  } : {};
  return {
    ok: true,
    errors: [],
    inputs: copy(plan.inputs),
    meta: { ...plan.meta },
    outputs: Object.fromEntries(OUTPUT_KINDS.filter((k, i) => i < 4 || plan.outputs[k].length).map((k) => [k, copy(plan.outputs[k])])),
    // true — the script is a strategy: run() also returns `strategy` with the simulated trades
    strategy: plan.strategy,
    ...data,
    run(bars, inputValues, options) {
      try {
        return runScript(body, plan, bars, inputValues, options);
      } catch (e) {
        return emptyRun([e instanceof ScriptError ? report(e) : internal()]);
      }
    },
  };
}
