// Fire Charts — symbol expressions: a chart of 'SBER/IMOEX', 'SBER-SBERP',
// '2*GAZP-LKOH', 'BTC/ETH' (docs/API.md, "Expressions"). Here are only the
// text and the arithmetic: the parser, the canonical form of the reference,
// the display text and the evaluation. Bars of an expression are built by the
// feature module features/ratio.js. No DOM: the same file runs in Node tests
// and on a host's server, which checks shared charts with it.
//
// The reference of an expression chart is its canonical text after '=':
//   '=RU:SBER/VIZ:IMOEX'   '=2*RU:GAZP-RU:LKOH'   "='US:BRK-B'/US:AAPL"
// A plain reference never starts with '=' (calc.okRef), so the two never mix.
// In the canonical text a symbol that has a dash in it, or looks like a
// number, is written in single quotes: a bare '-' is always the operator.

export const EXPR_PREFIX = '=';
// symbols — distinct symbols; chars — the whole reference with its '='
export const EXPR_LIMITS = Object.freeze({ symbols: 3, chars: 120, tokens: 40, depth: 6 });

const OPS = '+-*/()';
// A symbol inside an expression: the characters of a plain reference without '/'
const SYM_OK = /^[A-Za-z0-9^][A-Za-z0-9.:\-_^=]{0,59}$/;
const NUM_OK = /^\d+(\.\d+)?$/;
// A symbol that may stand without quotes: no dash, not a number
const BARE_OK = /^[A-Za-z0-9^][A-Za-z0-9.:_^=]{0,59}$/;

// Signs a person may type for an operation (another keyboard layout, a copied text):
// '\' — easy to mix up with '/' on some keyboard layouts, '÷', '∕' (division slash), '×', '−' (minus
// sign) and '–' (en dash). No symbol has them, so they are always the operation.
const OP_ALIASES = Object.freeze({ '\\': '/', '÷': '/', '∕': '/', '×': '*', '−': '-', '–': '-' });

/**
 * What a person typed → the same text with the usual signs of operations
 * (OP_ALIASES), and a ':' with a space next to it as '/': 'SBER : IMOEX',
 * 'SBER: IMOEX'. A ':' with no space on either side is the market of a
 * reference ('RU:SBER', 'VIZ:USD-RUB') and stays: 'DOGE:BTC' is a reference,
 * not a ratio. Text in quotes is left as it is. parseExpr(…, { loose: true })
 * applies it itself; the canonical text never has these signs.
 */
export function exprInput(text) {
  if (typeof text !== 'string') return '';
  let out = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (OP_ALIASES[ch]) {
      out += OP_ALIASES[ch];
      continue;
    } else if (ch === ':' && (/\s/.test(text[i - 1] ?? '') || /\s/.test(text[i + 1] ?? ''))) {
      out += '/';
      continue;
    }
    out += ch;
  }
  return out;
}

/** True for a reference that is an expression (starts with '='). */
export const isExprRef = (ref) => typeof ref === 'string' && ref.startsWith(EXPR_PREFIX);

// Text → tokens: { t: 'op', v } | { t: 'num', v } | { t: 'sym', v }.
// loose — what a person types: spaces are allowed, and a '-' inside a
// reference with a market ('US:BRK-B') stays in it unless the rest starts a
// new symbol with a market, a number with '*' or a bracket. Strict (the
// canonical text) — no spaces, a bare '-' is the operator.
function tokenize(text, loose) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!loose) return null;
      i++;
      continue;
    }
    if (OPS.includes(ch)) {
      out.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    if (ch === "'" || (loose && ch === '"')) {
      const end = text.indexOf(ch, i + 1);
      if (end < 0) return null;
      const v = text.slice(i + 1, end).trim();
      if (!SYM_OK.test(v)) return null;
      out.push({ t: 'sym', v, q: true });
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < text.length) {
      const c = text[j];
      if (/\s/.test(c) || c === "'" || c === '"' || '+*/()'.includes(c)) break;
      if (c === '-') {
        const word = text.slice(i, j);
        const rest = text.slice(j + 1);
        if (!(loose && word.includes(':') && !/^\s*([A-Za-z]{2,6}:|\d+(\.\d+)?\s*\*|\(|["'])/.test(rest))) break;
      }
      j++;
    }
    const v = text.slice(i, j);
    if (!v) return null;
    if (NUM_OK.test(v)) out.push({ t: 'num', v: Number(v) });
    else if (SYM_OK.test(v)) out.push({ t: 'sym', v });
    else return null;
    i = j;
  }
  return out;
}

// Tokens → tree: { t: 'num', v } | { t: 'sym', ref } | { t: 'neg', a } | { t: 'op', op, a, b }
//   expr := term (('+' | '-') term)*     term := unary (('*' | '/') unary)*
//   unary := '-' unary | primary          primary := number | symbol | '(' expr ')'
function parseTokens(tokens) {
  let k = 0;
  let depth = 0;
  const peek = () => tokens[k];
  const isOp = (v) => peek()?.t === 'op' && peek().v === v;
  function primary() {
    const tok = tokens[k++];
    if (!tok) throw new Error('end');
    if (tok.t === 'num') return { t: 'num', v: tok.v };
    if (tok.t === 'sym') return { t: 'sym', ref: tok.v };
    if (tok.v === '(') {
      if (++depth > EXPR_LIMITS.depth) throw new Error('depth');
      const e = expr();
      if (!isOp(')')) throw new Error('bracket');
      k++;
      depth--;
      return e;
    }
    throw new Error('token');
  }
  function unary() {
    if (isOp('-')) {
      k++;
      if (++depth > EXPR_LIMITS.depth) throw new Error('depth');
      const a = unary();
      depth--;
      return { t: 'neg', a };
    }
    return primary();
  }
  function term() {
    let a = unary();
    while (isOp('*') || isOp('/')) {
      const op = tokens[k++].v;
      a = { t: 'op', op, a, b: unary() };
    }
    return a;
  }
  function expr() {
    let a = term();
    while (isOp('+') || isOp('-')) {
      const op = tokens[k++].v;
      a = { t: 'op', op, a, b: term() };
    }
    return a;
  }
  const tree = expr();
  if (k !== tokens.length) throw new Error('tail');
  return tree;
}

/** Distinct symbols of a tree, in the order they first appear. */
export function exprSymbols(tree) {
  const out = [];
  const walk = (n) => {
    if (n.t === 'sym') {
      if (!out.includes(n.ref)) out.push(n.ref);
    } else if (n.t === 'neg') walk(n.a);
    else if (n.t === 'op') {
      walk(n.a);
      walk(n.b);
    }
  };
  walk(tree);
  return out;
}

// A number of an expression: positive, not too big or too small to be written without an exponent
const okNum = (v) => Number.isFinite(v) && v >= 1e-6 && v < 1e9;
// Something that is a constant (no symbol in it) divides nothing by zero and has a value
function checkTree(n) {
  if (n.t === 'num') return okNum(n.v);
  if (n.t === 'sym') return true;
  if (n.t === 'neg') return checkTree(n.a);
  return checkTree(n.a) && checkTree(n.b);
}

/**
 * Parse an expression. `text` — the canonical text (after '='), or with
 * { loose: true } what a person typed: 'SBER / IMOEX', '2*GAZP - LKOH',
 * 'DOGE\BTC', 'SBER÷IMOEX', 'SBER : IMOEX' (exprInput).
 * → { tree, symbols } or null: not an expression (a lone symbol, a number),
 * a mistake in it, more than EXPR_LIMITS.symbols symbols.
 */
export function parseExpr(text, { loose = false } = {}) {
  if (typeof text !== 'string' || !text || text.length > EXPR_LIMITS.chars * (loose ? 2 : 1)) return null;
  const tokens = tokenize(loose ? exprInput(text) : text, loose);
  if (!tokens || !tokens.length || tokens.length > EXPR_LIMITS.tokens) return null;
  // At least one operation: a lone symbol is a plain chart, not an expression
  if (!tokens.some((x) => x.t === 'op' && x.v !== '(' && x.v !== ')')) return null;
  let tree;
  try {
    tree = parseTokens(tokens);
  } catch {
    return null;
  }
  const symbols = exprSymbols(tree);
  if (!symbols.length || symbols.length > EXPR_LIMITS.symbols || !checkTree(tree)) return null;
  return { tree, symbols };
}

// Binding strength of a node when it is printed
const PREC = { '+': 1, '-': 1, '*': 2, '/': 2 };
const precOf = (n) => (n.t === 'op' ? PREC[n.op] : n.t === 'neg' ? 3 : 4);
const numText = (v) => String(Number(v.toPrecision(12)));

/**
 * The text of a tree with as few brackets as it needs. nameOf(ref) — how a
 * symbol is written (the canonical form quotes one with a dash in it; a
 * display text puts tickers instead); spaced — spaces around + and − (and
 * around every operation of long names: 'Sberbank / MOEX Russia Index').
 */
export function exprText(tree, nameOf = (ref) => ref, { spaced = false } = {}) {
  const print = (n, min) => {
    let s;
    if (n.t === 'num') s = numText(n.v);
    else if (n.t === 'sym') s = nameOf(n.ref);
    else if (n.t === 'neg') s = `-${print(n.a, 3)}`;
    else {
      const p = PREC[n.op];
      // a - (b - c) and a / (b / c) keep their brackets; a + (b + c) does not need them
      const sp = spaced ? ' ' : '';
      s = `${print(n.a, p)}${sp}${n.op}${sp}${print(n.b, n.op === '-' || n.op === '/' ? p + 1 : p)}`;
    }
    return precOf(n) < min ? `(${s})` : s;
  };
  return print(tree, 0);
}

const quoted = (ref) => (BARE_OK.test(ref) && !NUM_OK.test(ref) ? ref : `'${ref}'`);

/** The reference of an expression chart: '=' and the canonical text. */
export const exprRef = (tree) => EXPR_PREFIX + exprText(tree, quoted);

/**
 * A reference of an expression chart → { tree, symbols, ref } — only for the
 * canonical text itself ('=RU:SBER/VIZ:IMOEX'); anything else (spaces, extra
 * brackets, junk) → null. What a state, a link or a server keeps is checked here.
 */
export function parseExprRef(ref) {
  if (!isExprRef(ref) || ref.length > EXPR_LIMITS.chars) return null;
  const got = parseExpr(ref.slice(EXPR_PREFIX.length));
  if (!got) return null;
  const canon = exprRef(got.tree);
  return canon === ref ? { ...got, ref: canon } : null;
}

/** True when `ref` is the canonical reference of a valid expression. */
export const okExprRef = (ref) => Boolean(parseExprRef(ref));

/** The value of a tree for the values of its symbols (a Map or an object ref → number); NaN when it has none. */
export function exprValue(tree, values) {
  const get = (ref) => (values instanceof Map ? values.get(ref) : values?.[ref]);
  const ev = (n) => {
    if (n.t === 'num') return n.v;
    if (n.t === 'sym') {
      const v = get(n.ref);
      return typeof v === 'number' ? v : NaN;
    }
    if (n.t === 'neg') return -ev(n.a);
    const a = ev(n.a);
    const b = ev(n.b);
    if (n.op === '+') return a + b;
    if (n.op === '-') return a - b;
    if (n.op === '*') return a * b;
    return b === 0 ? NaN : a / b;
  };
  const v = ev(tree);
  return Number.isFinite(v) ? v : NaN;
}

/** A copy of the tree with every symbol renamed (typed names → references of the datafeed). */
export function mapSymbols(tree, fn) {
  if (tree.t === 'sym') return { t: 'sym', ref: fn(tree.ref) };
  if (tree.t === 'neg') return { t: 'neg', a: mapSymbols(tree.a, fn) };
  if (tree.t === 'op') return { t: 'op', op: tree.op, a: mapSymbols(tree.a, fn), b: mapSymbols(tree.b, fn) };
  return { ...tree };
}
