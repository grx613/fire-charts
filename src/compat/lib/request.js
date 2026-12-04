// Fire Charts — Pine Script compatible mode: data of other symbols and other
// time frames. request.security(), request.security_lower_tf(), ticker.*,
// the time frame functions (timeframe.*) and the notation of symbols and time
// frames of the language. docs/COMPAT.md, "Other symbols and time frames";
// the contract with the host that loads the bars — script-data.js.
//
// What a request means. request.security(symbol, timeframe, expression)
// works its expression out in the context of the requested symbol and time
// frame: with `ma = ta.sma(close, 20)`, `request.security("SPY", "D", ma)` is
// the 20-day average of SPY, not of the chart. The calculator does just that:
// it runs the script once more over the bars of every requested context (a
// "context run": syminfo.* and timeframe.* are those of the context) — not
// all of it, only the statements of the script the requested expressions
// depend on (sliceOf below) — and at the places of the calls that asked for
// this context it records the value of the expression on every bar. The run
// of the chart puts these values on its candles — by default nothing from a
// bar that is not complete by the end of the chart's candle (the rule of
// alignIndex() in script-data.js), with the opens and closes of the bars as
// the language sees them: by the sessions and the zone of the exchange
// (time.js, langTimes) — a day of a NYSE stock closes at 16:00 New York.
//
// The order of work in one run() of the chart:
//   1. a short "find" run over the first and the last bar finds the places of
//      the calls and their contexts (the symbol and the time frame are
//      "simple" values of the language — known on the first bar);
//   2. every context runs once and records the places that asked for it;
//   3. the run of the chart. A place or a context that step 1 did not find
//      makes the calculator add it, run that context and start the run of the
//      chart anew (a few times at most).
// No run ever happens inside another one: the closures of a plan keep their
// argument lists between calls, and a run inside a call would overwrite them.
//
// A place of a call is the call in the tree plus the path of its frame
// (compiler.js, newFrame: a function called from two places has two frames),
// so a function with request.security() inside, called with "D" and with
// "W", asks for two contexts. A context works the expression of a place out
// once per bar — also on a bar where the script does not reach the call
// (inside `if barstate.islast`), as the language does; a loop over symbols
// asks a context per symbol.
import { def, defVar, defConst, FUNCS } from '../registry.js';
import { fail, LIMITS } from '../errors.js';
import { isNa, num, PArray, spend, textOf } from '../values.js';
import { requestKey, requestLabel, DATA_ERRORS, DATA_LIMITS } from '../../script-data.js';
import { parseTf, canonTf } from '../../intervals.js';
import { intervalOf } from './core.js';
import { ctxOf, langTimes, bucketOf } from './time.js';
import { heikinAshi } from '../../calc.js';
import { newFrame } from '../compiler.js';

/**
 * Caps of requests. pairs — distinct (symbol, time frame) pairs of data one
 * script may read: 40, as the language allows (every pair is a series the
 * host loads and refreshes; the host has a cap of its own on one chart,
 * DATA_LIMITS.perChart by default, and says so with E_DATA_TOO_MANY); calls — calls of one place on one bar (a loop over symbols);
 * rounds — how many times the run of the chart may start anew for a place
 * found late; find — the work of the find run; lower — the bars of a time
 * frame shorter than the chart's a context runs over (the latest ones, at
 * least as many as the chart has): hundreds of minutes per daily candle
 * would take all the work of a run, so older candles get na, as with a
 * datafeed that keeps a short history of minutes.
 */
export const REQUEST_LIMITS = Object.freeze({ pairs: DATA_LIMITS.max, calls: 100, rounds: 8, find: 3_000_000, lower: 5000 });

const DAY = 86_400_000;
// A month in timeframe.in_seconds(), as in the language
const MONTH_S = 2_628_003;
const RESTART = Object.freeze({ restart: true });

// ---------------------------------------------------------------- time frames
// A time frame of the language: "15" (minutes), "60", "D", "1D", "W", "3M", "30S"; "4H" is taken too
const PINE_TF = /^(\d{0,4})([SDWMH]?)$/;
const OWN_UNIT = { s: 'S', min: '', h: 'H', d: 'D', w: 'W', mo: 'M' };
const UNIT_S = { '': 60, S: 1, H: 3600, D: 86400, W: 604800, M: MONTH_S };
// { unit, n } of a time frame in either notation (ours: "1h", "15min", "1d"), or null
function tfParts(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim();
  const own = parseTf(s);
  if (own) return { unit: OWN_UNIT[own.unit], n: own.n };
  const m = PINE_TF.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const n = m[1] ? Number(m[1]) : 1;
  return n >= 1 ? { unit: m[2], n } : null;
}
/** A time frame of the language ("15", "60", "D", "1D", "W", "3M", "30S"; our "1h", "15min" too) → our id ("15min", "1h", "1d"…), or null. */
export function pineToTf(text) {
  const p = tfParts(text);
  if (!p) return null;
  const { unit, n } = p;
  if (unit === '') return n % 1440 === 0 ? canonTf(`${n / 1440}d`) : canonTf(`${n}min`);
  return canonTf(`${n}${{ S: 's', H: 'h', D: 'd', W: 'w', M: 'mo' }[unit]}`);
}
/** Our interval id → the notation of the language: "1h" → "60", "1d" → "1D" (version 5: "D"). */
export function tfToPine(tf, version = 6) {
  const p = parseTf(tf);
  if (!p) return null;
  const one = version === 5 && p.n === 1;
  if (p.unit === 's') return `${p.n}S`;
  if (p.unit === 'min') return String(p.n);
  if (p.unit === 'h') return String(p.n * 60);
  const u = OWN_UNIT[p.unit];
  return one ? u : `${p.n}${u}`;
}
/** Seconds of a time frame (a month is 2,628,003 seconds, as in the language); NaN for a text that is not one. */
export function secondsOf(text) {
  const p = tfParts(text);
  return p ? p.n * UNIT_S[p.unit] : NaN;
}
// The text of the interval of a run (rt.tf, core.js intervalOf) in the notation of the version:
// version 6 always has the number ("1D"), version 5 leaves out a 1 of days, weeks and months ("D")
function periodOf(tf, version) {
  const m = tf.multiplier;
  if (tf.unit === 'S') return `${m}S`;
  if (!tf.unit) return String(m);
  return version === 5 && m === 1 ? tf.unit : `${m}${tf.unit}`;
}
/** The time frame that `s` seconds make; with no exact one — the next longer one (as in the language). */
export function fromSeconds(s, version = 6) {
  const x = Math.ceil(num(s));
  const one = (u) => (version === 5 ? u : `1${u}`);
  if (!(x > 1)) return '1S';
  if (x < 60) {
    const k = [5, 10, 15, 30, 45].find((v) => v >= x);
    return k ? `${k}S` : '1';
  }
  if (x < 86400) return String(Math.ceil(x / 60));
  if (x < 604800) {
    const d = Math.ceil(x / 86400);
    return d === 1 ? one('D') : `${d}D`;
  }
  if (x < MONTH_S) {
    if (x % 604800 === 0) return x === 604800 ? one('W') : `${x / 604800}W`;
    return `${Math.ceil(x / 86400)}D`;
  }
  const mo = Math.min(12, Math.ceil(x / MONTH_S));
  return mo === 1 ? one('M') : `${mo}M`;
}
// ---------------------------------------------------------------- symbols
// A symbol as the datafeed knows it: letters, digits and . : - _ ^ = ! & (continuous futures "ES1!")
const SYMBOL_RE = /^[A-Z0-9^_][A-Z0-9.:\-_^=!&]{0,63}$/;
// A spread of symbols: "AAPL/MSFT", "BINANCE:BTCUSDT*2", "NYMEX:CL1!-NYMEX:CL2!" (one "-" inside a symbol, "VIZ:USD-RUB", is not)
const SPREAD_RE = /[*+()\s/]|:[^:]*-[^:]*:/;
const clip = (s) => String(s).slice(0, 60);
// parseTicker() of the texts seen lately: ticker.*() and request.*() parse the same few texts on every bar
const TICKERS = new Map();
/** A symbol text of the language → { symbol, type }: the plain symbol and the kind of its bars ('standard', 'heikinashi'). */
export function parseTicker(text) {
  if (typeof text !== 'string' || text.length > 400) return parseText(text);
  let t = TICKERS.get(text);
  if (t === undefined) {
    t = parseText(text);
    if (t) Object.freeze(t);
    TICKERS.set(text, t);
    if (TICKERS.size > 512) TICKERS.delete(TICKERS.keys().next().value);
  }
  return t;
}
function parseText(text) {
  const s = String(text).trim();
  if (s.startsWith('={') && s.length <= 400) {
    try {
      const o = JSON.parse(s.slice(1));
      if (o && typeof o.symbol === 'string') {
        const inner = parseTicker(o.symbol);
        return inner && { symbol: inner.symbol, type: o.type === 'heikinashi' ? 'heikinashi' : inner.type };
      }
    } catch {
      // not an encoded ticker: checked as a plain one below
    }
    return null;
  }
  // ":AAPL" — a symbol with an empty prefix (syminfo.prefix + ":" + …): the symbol itself
  const up = s.toUpperCase().replace(/^:(?=[A-Z0-9^_])/, '');
  if (SPREAD_RE.test(up)) return { spread: true };
  return SYMBOL_RE.test(up) ? { symbol: up, type: 'standard' } : null;
}
const encode = (symbol, type) => (type === 'heikinashi' ? `={"symbol":${JSON.stringify(symbol)},"type":"heikinashi"}` : symbol);
/** syminfo.* of a symbol text: "US:AAPL" → { tickerid, ticker, prefix, root }; futures "CME_MINI:ES1!" — root "ES". */
export function symbolInfoOf(text) {
  const t = parseTicker(text);
  const plain = t && t.symbol ? t.symbol : String(text || '').slice(0, 64);
  const colon = plain.indexOf(':');
  const ticker = colon >= 0 ? plain.slice(colon + 1) : plain;
  const root = /^([A-Z0-9]+?)\d+!$/.exec(ticker)?.[1] || ticker;
  return { tickerid: t && t.symbol ? encode(t.symbol, t.type) : plain, ticker, prefix: colon > 0 ? plain.slice(0, colon) : '', root };
}
/** The chart of a run from its options: { symbol, interval } — symbol "MARKET:TICKER" or null, interval our id or null. Either notation. */
export function chartOf(opt) {
  const o = opt && typeof opt === 'object' ? opt : {};
  const s = o.symbol;
  let symbol = null;
  if (typeof s === 'string') symbol = s;
  else if (s && typeof s === 'object') symbol = typeof s.tickerid === 'string' && s.tickerid ? s.tickerid : typeof s.ticker === 'string' && s.ticker ? (s.prefix ? `${s.prefix}:${s.ticker}` : s.ticker) : null;
  const t = symbol && parseTicker(symbol);
  const raw = o.interval || o.timeframe;
  return { symbol: t && t.symbol ? encode(t.symbol, t.type) : null, interval: typeof raw === 'string' ? pineToTf(raw) : null };
}
/** The interval of run() options in the language's notation ("1h" → "60"), or null. */
export const pineOf = (opt, version) => {
  const raw = opt && (opt.interval || opt.timeframe);
  const tf = typeof raw === 'string' ? pineToTf(raw) : null;
  return tf ? tfToPine(tf, version) : null;
};

// ---------------------------------------------------------------- what a call asks for
// { key, dataKey, symbol, interval, type, text, label } — key is the context (bars of a kind), dataKey — the bars the host loads
function wantOf(rt, symArg, tfArg, node, name) {
  const R = rt.req;
  const text = isNa(symArg) || symArg === '' ? R.text : symArg;
  if (!text) throw fail('E_DATA_CHART', node, { name });
  if (typeof text !== 'string') throw fail('E_DATA_SYMBOL', node, { name, text: clip(textOf(text)) });
  const t = parseTicker(text);
  if (t && t.spread) throw fail('E_REQ_SPREAD', node, { name, text: clip(text) });
  if (!t) throw fail('E_DATA_SYMBOL', node, { name, text: clip(textOf(text)) });
  // syminfo.tickerid of a chart whose symbol is not known
  if (R.symbol === null && text === rt.sym.tickerid) throw fail('E_DATA_CHART', node, { name });
  const tfText = isNa(tfArg) ? '' : tfArg;
  if (typeof tfText !== 'string') throw fail('E_REQ_INTERVAL', node, { name, text: clip(textOf(tfText)) });
  const interval = tfText.trim() === '' ? R.interval : pineToTf(tfText);
  if (!interval) throw tfText.trim() === '' ? fail('E_DATA_CHART', node, { name }) : fail('E_REQ_INTERVAL', node, { name, text: clip(tfText) });
  const dataKey = requestKey(t.symbol, interval);
  return { key: t.type === 'heikinashi' ? `ha:${dataKey}` : dataKey, dataKey, symbol: t.symbol, interval, type: t.type, text: encode(t.symbol, t.type), label: requestLabel(t.symbol, interval) };
}
// wantOf() of a place, kept while its symbol and time frame stay the same (they are "simple" values of the
// language: the same on every bar of a run): the parsing of the texts on every call of every bar was most of
// the time of a scanner with 40 symbols
function wantAt(rt, st, symArg, tfArg, node, name) {
  const R = rt.req;
  if (st.wr === R && st.ws === symArg && st.wt === tfArg) return st.w;
  const w = wantOf(rt, symArg, tfArg, node, name);
  st.wr = R;
  st.ws = symArg;
  st.wt = tfArg;
  st.w = w;
  return w;
}
// The place of a call and the number of its call on this bar
function placeOf(rt, st, node, f) {
  if (st.bar !== rt.i) {
    st.bar = rt.i;
    st.k = 0;
  }
  const e = st.k++;
  if (e >= REQUEST_LIMITS.calls) throw fail('E_REQ_CALLS', node, { max: REQUEST_LIMITS.calls });
  return { id: st.id || (st.id = `${node.rid}@${f.id}`), e };
}
// A value of the shape of `sample` that means "nothing": na, false for a condition, a tuple of them
const naLike = (v) => (Array.isArray(v) ? v.map(naLike) : typeof v === 'boolean' ? false : NaN);
// The values of a place recorded by its context show the shape; with none — the expression written in
// place ([open, close]), or the expression worked out here once (a function that returns a tuple)
function naOf(col, node, expr, f, st) {
  if (col) for (const v of col) if (v !== undefined) return naLike(v);
  if (st && st.na !== undefined) return naLike(st.na);
  const x = node.list[2] || node.named.find((a) => a.name === 'expression')?.value;
  const v = x && x.t === 'tuple' ? x.items.map(() => NaN) : expr ? naLike(guarded(expr, f)) : NaN;
  if (st) st.na = v;
  return v;
}
const kindOf = (v) => (typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? (v.length === 9 && v[0] === '#' ? 'color' : 'string') : 'float');
// A list of values (one per bar of the lower time frame) → an array; a tuple → a tuple of arrays
function arrays(list, sample) {
  if (Array.isArray(sample)) return sample.map((s, k) => new PArray(kindOf(s), list.map((v) => (Array.isArray(v) ? v[k] : NaN))));
  return new PArray(kindOf(sample), list);
}
const guarded = (expr, f) => {
  try {
    return expr(f);
  } catch {
    return NaN;
  }
};

// ---------------------------------------------------------------- what a context run needs
// A context run executes the statements of the script (plan.steps, compiler.js) that hold the calls it
// records, and every statement that changes a name those read — over and over until nothing new comes:
// a declaration or a change (x :=, p.x :=); for a name that may hold an object (an array, a map, a
// drawing, an object of a type of the script) also a change through it — array.push(a, …), a.push(…), a
// method of the script on it, a function of the script it is given to; and what the functions they call
// read and change. An over-estimate is safe (one more statement runs), a miss is not, so a name read
// anywhere in a statement — and in the functions it calls — counts.
const MUTATING = /^(?:array|map|matrix|label|line|box|table|linefill|polyline|chart\.point)\./;
const SCALAR_TYPES = new Set(['int', 'float', 'bool', 'color', 'string']);
// A value that may be an object: a constructor, a collection function, a call of the script, a method
const OBJECT_CALL = /^(?:array|map|matrix)\.|\.(?:new|copy)$|^request\.security_lower_tf$/;
const REQUEST_FNS = new Set(['request.security', 'request.security_lower_tf']);
const dottedOf = (n) => (n.t === 'id' ? n.name : n.t === 'member' ? ((b) => (b ? `${b}.${n.name}` : null))(dottedOf(n.obj)) : null);
const baseOf = (n) => {
  let x = n;
  while (x && (x.t === 'member' || x.t === 'idx')) x = x.t === 'member' ? x.obj : x.a;
  return x && x.t === 'id' ? x.name : null;
};
function analyze(plan) {
  if (plan.reqFacts) return plan.reqFacts;
  const body = plan.body || [];
  const fns = new Map(); // a name of a function or a method → its definitions
  const each = (root, visit) => {
    const seen = new Set();
    const stack = [root];
    while (stack.length) {
      const n = stack.pop();
      if (!n || typeof n !== 'object' || seen.has(n)) continue;
      seen.add(n);
      if (Array.isArray(n)) {
        for (const x of n) stack.push(x);
        continue;
      }
      visit(n);
      for (const k of Object.keys(n)) if (k !== 'at' && k !== 'def' && n[k] && typeof n[k] === 'object') stack.push(n[k]);
    }
  };
  for (const st of body) if (st.t === 'fn') (fns.get(st.name) || fns.set(st.name, []).get(st.name)).push(st);
  const objectType = (t) => Boolean(t) && (t.array || !SCALAR_TYPES.has(t.name));
  const objectValue = (v) => {
    if (!v || typeof v !== 'object') return false;
    if (v.t === 'ter') return objectValue(v.a) || objectValue(v.b);
    if (v.t !== 'call') return false;
    const full = dottedOf(v.callee);
    return (v.callee.t === 'id' && fns.has(v.callee.name)) || (v.callee.t === 'member' && (!full || !FUNCS.has(full) || OBJECT_CALL.test(full)));
  };
  // Names of the script itself (declared at its top level) — only these are followed; names that may hold an object
  const globals = new Set();
  const objects = new Set();
  for (const st of body) {
    if (st.t === 'decl') {
      globals.add(st.name);
      if (objectType(st.type) || objectValue(st.value)) objects.add(st.name);
    } else if (st.t === 'tdecl') {
      for (const x of st.names) {
        globals.add(x.name);
        if (objectValue(st.value)) objects.add(x.name);
      }
    }
  }
  each(body, (n) => {
    if (n.t === 'assign' && n.target.t === 'id' && objectValue(n.value)) objects.add(n.target.name);
  });
  // Names declared inside a statement or a function: its own, not the script's
  const localsOf = (root, params = []) => {
    const out = new Set(params);
    each(root, (n) => {
      if (n.t === 'decl') out.add(n.name);
      else if (n.t === 'tdecl') for (const x of n.names) out.add(x.name);
      else if (n.t === 'for') out.add(n.name);
      else if (n.t === 'forin') for (const x of n.names) out.add(x.name);
    });
    return out;
  };
  const factsOf = (root, locals) => {
    const out = { reads: new Set(), writes: new Set(), calls: new Set(), sites: new Set() };
    const own = (name) => globals.has(name) && !locals.has(name);
    // A change through a name (an object it holds), not of the name itself
    const write = (node) => {
      const b = node && baseOf(node);
      if (b && objects.has(b) && own(b)) out.writes.add(b);
    };
    each(root, (n) => {
      if (n.t === 'id') {
        if (own(n.name)) out.reads.add(n.name);
      } else if (n.t === 'assign') {
        if (n.target.t === 'id') {
          if (own(n.target.name)) out.writes.add(n.target.name);
        } else write(n.target);
      } else if (n.t === 'call') {
        const full = dottedOf(n.callee);
        if (full && REQUEST_FNS.has(full) && n.rid) out.sites.add(n.rid);
        if (n.callee.t === 'id' && fns.has(n.callee.name)) {
          // A function of the script may change the arrays and objects given to it
          out.calls.add(n.callee.name);
          for (const a of n.list) write(a);
          for (const a of n.named) write(a.value);
        } else if (n.callee.t === 'member') {
          if (full && MUTATING.test(full) && !globals.has(full.split('.')[0])) write(n.list[0]);
          else if (!full || !FUNCS.has(full)) {
            // x.method(…): a built-in one or one of the script — it may change x
            write(n.callee.obj);
            if (fns.has(n.callee.name)) out.calls.add(n.callee.name);
          }
        }
      }
    });
    return out;
  };
  const merge = (to, from) => {
    for (const k of ['reads', 'writes', 'sites']) for (const x of from[k]) to[k].add(x);
  };
  // Facts of a function with the functions it calls
  const fnFacts = new Map();
  const ofFn = (name, trail = new Set()) => {
    if (fnFacts.has(name)) return fnFacts.get(name);
    const all = { reads: new Set(), writes: new Set(), sites: new Set() };
    if (trail.has(name)) return all;
    trail.add(name);
    for (const st of fns.get(name) || []) {
      const f = factsOf(st.body, localsOf(st.body, (st.params || []).map((p) => p.name)));
      merge(all, f);
      for (const c of f.calls) merge(all, ofFn(c, trail));
    }
    trail.delete(name);
    fnFacts.set(name, all);
    return all;
  };
  const stmts = (plan.steps || []).map((step) => {
    const st = step.node;
    const locals = localsOf(st);
    // The statement's own declaration is of the script, not a local one
    if (st.t === 'decl') locals.delete(st.name);
    if (st.t === 'tdecl') for (const x of st.names) locals.delete(x.name);
    const f = factsOf(st, locals);
    if (st.t === 'decl') f.writes.add(st.name);
    if (st.t === 'tdecl') for (const x of st.names) f.writes.add(x.name);
    for (const c of f.calls) merge(f, ofFn(c));
    return f;
  });
  const writers = new Map();
  stmts.forEach((f, k) => {
    for (const x of f.writes) (writers.get(x) || writers.set(x, []).get(x)).push(k);
  });
  const nodes = new Map(); // rid → the call of request.*
  each(body, (n) => {
    if (n.t === 'call' && n.rid) nodes.set(n.rid, n);
  });
  // What the expression of each request reads and changes, with the functions it calls — of the closed
  // ones only (closedExpr): those are the places a context run may work out without their statement
  const exprs = new Map();
  for (const [rid, n] of nodes) {
    const x = n.closed ? exprOf(n) : null;
    if (!x) continue;
    const f = factsOf(x, new Set());
    for (const c of f.calls) merge(f, ofFn(c));
    exprs.set(rid, f);
  }
  plan.reqFacts = { stmts, writers, nodes, exprs, slices: new Map() };
  return plan.reqFacts;
}
const ridOf = (id) => Number(String(id).split('@')[0]);
// The functions a place of a call goes through from the script (the path of its frame, compiler.js
// newFrame), or null when one of them is a method — chosen by the kind of a value at run time
function framePath(rootFx, id) {
  const s = String(id);
  const out = [];
  let fx = rootFx;
  for (const part of s.slice(s.indexOf('@') + 1).split('/').slice(1)) {
    const def = fx && fx.defs ? fx.defs[Number(part)] : null;
    if (!def || !def.fx) return null;
    out.push(def);
    fx = def.fx;
  }
  return out;
}
/**
 * The statements a context run needs for the places `ids` it records, as one closure over the root frame
 * (null — all of them). A statement that is there only because it holds a place — a scanner's loop over
 * 40 symbols with a request inside, the table it fills — is left out when the place can be worked out
 * without it: its expression is closed (closedExpr), changes no name of the script, asks for no other
 * data, every name it reads is set by statements before that one, and its frame can be made from the
 * plan. Such a place is worked out at the end of every bar (reach) — once per bar, as in the language,
 * where the context computes the expression on each of its bars whatever the statement around it does.
 * The context of a scanner then runs the indicator once, not the loop over the list forty times a bar.
 */
export function sliceOf(plan, ids) {
  if (!plan || !plan.steps || !plan.body) return null;
  const info = analyze(plan);
  const idList = [...ids].map(String).sort();
  const rids = new Set(idList.map(ridOf));
  const key = idList.join(',');
  let run = info.slices.get(key);
  if (run) return run;
  // Places that need not have their statement run: rid → what the expression reads
  const free = new Map();
  for (const rid of rids) {
    const node = info.nodes.get(rid);
    const x = info.exprs.get(rid);
    if (!node || !x || x.writes.size || x.sites.size || !(node.sidx >= 0) || !node.args || !node.args[2]) continue;
    if (idList.some((id) => ridOf(id) === rid && framePath(plan.root, id) === null)) continue;
    free.set(rid, x);
  }
  const skip = new Set();
  info.stmts.forEach((f, k) => {
    let holds = false;
    for (const r of f.sites) {
      if (!rids.has(r)) continue;
      holds = true;
      const x = free.get(r);
      if (!x) return;
      // A name the expression reads set by this statement or a later one: the order of the bar matters
      for (const name of x.reads) for (const j of info.writers.get(name) || []) if (j >= k) return;
    }
    if (holds) skip.add(k);
  });
  const need = new Set();
  const read = new Set();
  const stack = [];
  const readName = (x) => {
    if (read.has(x)) return;
    read.add(x);
    for (const j of info.writers.get(x) || []) if (!need.has(j)) stack.push(j);
  };
  info.stmts.forEach((f, k) => {
    if (skip.has(k)) {
      for (const r of f.sites) if (rids.has(r)) for (const x of free.get(r).reads) readName(x);
      return;
    }
    for (const r of f.sites) if (rids.has(r)) {
      stack.push(k);
      break;
    }
  });
  while (stack.length) {
    const k = stack.pop();
    if (need.has(k)) continue;
    need.add(k);
    for (const x of info.stmts[k].reads) readName(x);
  }
  // Places worked out without their statement: those of a statement left out (one that turned out to be
  // needed after all runs and reaches its places itself)
  const forced = new Set();
  for (const id of idList) {
    const r = ridOf(id);
    if (!free.has(r)) continue;
    let out = false;
    info.stmts.forEach((f, k) => {
      if (f.sites.has(r) && skip.has(k) && !need.has(k)) out = true;
    });
    if (out) forced.add(id);
  }
  const list = plan.steps.filter((s, k) => need.has(k)).map((s) => s.fn);
  const n = list.length;
  const nodes = info.nodes;
  const rootFx = plan.root;
  run = (f) => {
    for (let i = 0; i < n; i++) list[i](f);
    reach(f.rt, f, nodes, forced, rootFx);
  };
  run.size = n;
  run.forced = forced.size;
  info.slices.set(key, run);
  while (info.slices.size > 64) info.slices.delete(info.slices.keys().next().value);
  return run;
}

// ---------------------------------------------------------------- the environment of one run()
function newEnv(spawn, opt, chart, version, data, bars, memo, plan = null) {
  const cap = Number(opt.budget);
  return {
    spawn,
    plan,
    version,
    opt,
    data: data !== null && typeof data === 'object' ? data : null,
    bars,
    memo,
    chart,
    chartKey: chart.symbol && chart.interval ? requestKey(parseTicker(chart.symbol)?.symbol || chart.symbol, chart.interval) : null,
    budget: cap > 0 && cap < LIMITS.ops ? cap : LIMITS.ops,
    ops: 0,
    live: opt.live === true,
    wants: new Map(), // context key → want + ids (the places that asked for it)
    pairs: new Set(), // data keys
    contexts: new Map(), // context key → { key, interval, rt, rec, targets } | { key, error, max, targets }
    stale: new Set(),
    stack: new Set(),
  };
}
// A place asks for a context: false when the data pair is one over the cap
function addWant(env, w, id, node) {
  let entry = env.wants.get(w.key);
  if (!entry) {
    if (!env.pairs.has(w.dataKey) && w.dataKey !== env.chartKey) {
      if (env.pairs.size >= REQUEST_LIMITS.pairs) {
        if (node) throw fail('E_DATA_LIMIT', node, { max: REQUEST_LIMITS.pairs });
        return false;
      }
      env.pairs.add(w.dataKey);
    }
    entry = { ...w, ids: new Set(), node };
    env.wants.set(w.key, entry);
  }
  if (!entry.ids.has(id)) {
    entry.ids.add(id);
    if (env.contexts.has(w.key)) env.stale.add(w.key);
  }
  return true;
}
function dataOf(env, w) {
  let entry = env.data && Object.hasOwn(env.data, w.dataKey) ? env.data[w.dataKey] : null;
  // The chart's own bars of another kind (Heikin Ashi of the chart)
  if ((entry === null || entry === undefined) && w.dataKey === env.chartKey) entry = env.bars;
  if (entry === null || entry === undefined) return { error: 'wait' };
  if (!Array.isArray(entry)) return { error: Object.hasOwn(DATA_ERRORS, entry?.error) ? entry.error : 'failed', max: entry?.max };
  if (entry.length > LIMITS.bars) return { error: 'bars' };
  let bars = entry;
  const cap = Math.max(REQUEST_LIMITS.lower, env.bars.length);
  if (env.chart.interval && bars.length > cap && parseTf(w.interval).ms < parseTf(env.chart.interval).ms) bars = bars.slice(-cap);
  return { bars: w.type === 'heikinashi' ? heikinAshi(bars.filter((b) => b && typeof b === 'object')) : bars };
}
// Runs a context over its bars, recording the places that asked for it. A request inside the
// expression of another one reads the context of the inner one when that is ready: the find run notes
// the inner one first (it is worked out before the outer is noted), and a variable of a request used in
// a later one (`d = request.security(…)`, then `request.security(…, d)`) comes first in the script
function runContext(env, key) {
  const w = env.wants.get(key);
  const got = dataOf(env, w);
  const targets = new Set(w.ids);
  if (got.error) {
    env.contexts.set(key, { key, error: got.error, max: got.max, targets });
    return;
  }
  const info = symbolInfoOf(w.text);
  env.stack.add(key);
  let crt;
  try {
    // The context's own hours are not known: the exchange's of the chart (opt.session), as for the same symbol
    crt = env.spawn(got.bars, { symbol: info, interval: tfToPine(w.interval, env.version), live: env.live, budget: env.budget, session: env.opt.session, timezone: env.opt.timezone }, { mode: 'ctx', env, key, symbol: w.text, text: w.text, interval: w.interval, targets, rec: new Map(), aligns: new Map(), ops: env.ops, main: sliceOf(env.plan, targets) });
  } finally {
    env.stack.delete(key);
  }
  env.ops = crt.ops;
  env.contexts.set(key, { key, interval: w.interval, rt: crt, rec: crt.req.rec, targets });
}
/**
 * Which bar of a context stands on each candle of a run: Int32Array, -1 —
 * none yet. The rules of alignIndex() (script-data.js), on the times of the
 * bars as the language sees them (time.js, langTimes: the open and the close
 * by the sessions of the exchange): by default the last bar of the context
 * that closes by the close of the candle; lookahead — the last one that opens
 * by its open; gaps — only on the first candle after a new bar.
 */
export function alignTimes(chartOpen, chartClose, otherOpen, otherClose, { lookahead = false, gaps = false } = {}) {
  const n = chartOpen.length;
  const m = otherOpen.length;
  const idx = new Int32Array(n).fill(-1);
  const mine = lookahead ? chartOpen : chartClose;
  const theirs = lookahead ? otherOpen : otherClose;
  let j = 0;
  let last = -1;
  let prev = -1;
  for (let i = 0; i < n; i++) {
    const at = mine[i];
    if (!(at - at === 0)) continue;
    while (j < m) {
      const e = theirs[j];
      if (e - e === 0) {
        if (e > at) break;
        last = j;
      }
      j++;
    }
    if (gaps) {
      if (last !== prev) idx[i] = last;
      prev = last;
    } else idx[i] = last;
  }
  return idx;
}
// A context on the candles of a run, kept per run
function alignOf(rt, c, lookahead, gaps) {
  const k = `${c.key}|${lookahead ? 1 : 0}|${gaps ? 1 : 0}`;
  let idx = rt.req.aligns.get(k);
  if (!idx) {
    spend(rt, rt.n + c.rt.n, null);
    const a = langTimes(rt);
    const b = langTimes(c.rt);
    idx = alignTimes(a.t, a.c, b.t, b.c, { lookahead, gaps });
    rt.req.aligns.set(k, idx);
  }
  return idx;
}
// The bars of a lower time frame inside each candle of a run: [from, to) per candle
function rangesOf(rt, c) {
  const k = `${c.key}|ltf`;
  let r = rt.req.aligns.get(k);
  if (r) return r;
  spend(rt, rt.n + c.rt.n, null);
  const n = rt.n;
  const from = new Int32Array(n);
  const to = new Int32Array(n);
  // The bars that open inside the candle, by the times of the language (a day of a stock — its session)
  const own = langTimes(rt);
  const ct = langTimes(c.rt).t;
  const m = c.rt.n;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t0 = own.t[i];
    const t1 = own.c[i];
    while (j < m && !(ct[j] >= t0)) j++;
    from[i] = j;
    let e = j;
    while (e < m && ct[e] < t1) e++;
    to[i] = e;
    j = e;
  }
  r = { from, to };
  rt.req.aligns.set(k, r);
  return r;
}
// The context a place reads, or a reason it has none: null — not ready (na in a context run, a new round in the chart's)
function contextFor(rt, w, id, node) {
  const R = rt.req;
  const env = R.env;
  const c = env.contexts.get(w.key);
  if (R.mode === 'main') {
    if (!c || (!c.error && !c.targets.has(id))) {
      addWant(env, w, id, node);
      if (!c) env.stale.add(w.key);
      throw RESTART;
    }
    return c;
  }
  return !c || c.error || !c.targets.has(id) || env.stack.has(w.key) ? null : c;
}
function failOf(c, w, node) {
  const code = c.error === 'wait' ? 'E_DATA_WAIT' : c.error === 'bars' ? 'E_BARS' : DATA_ERRORS[c.error] || 'E_DATA_FAILED';
  return fail(code, node, { text: code === 'E_DATA_MISSING' ? w.symbol : w.label, max: c.error === 'bars' ? LIMITS.bars : Number.isInteger(c.max) && c.max > 0 ? c.max : DATA_LIMITS.perChart });
}

// ---------------------------------------------------------------- request.security
const notes = (cc, node, args, sc) => {
  // The tree node is the place of the call; the plan remembers that it reads other data
  node.rid = cc.meta.requests = (cc.meta.requests || 0) + 1;
  node.closed = closedExpr(exprOf(node), sc);
};
// The expression of a request in the tree: the third argument, by place or by name
const exprOf = (node) => node.list[2] || node.named.find((a) => a.name === 'expression')?.value || null;
// Whether the expression of a request reads nothing local to where it is written (a parameter, a loop
// variable, a name declared inside a function or a block): such an expression can be worked out with the
// names of the script alone, so a run over another symbol need not run the statement around it (sliceOf)
function closedExpr(expr, sc) {
  if (!expr || !sc) return false;
  const local = (name) => {
    for (let s = sc; s; s = s.parent) if (s.vars.has(name)) return s.local;
    return false;
  };
  const seen = new Set();
  const stack = [expr];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object' || seen.has(n)) continue;
    seen.add(n);
    if (Array.isArray(n)) {
      for (const x of n) stack.push(x);
      continue;
    }
    if (n.t === 'id') {
      if (local(n.name)) return false;
      continue;
    }
    for (const k of Object.keys(n)) {
      if (k === 'at' || k === 'def' || k === 'args') continue;
      // f(…): the name of a function is not a value
      if (k === 'callee' && n.t === 'call' && n.callee && n.callee.t === 'id') continue;
      const v = n[k];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return true;
}
const flag = (v, on) => v === true || v === on;
function security(rt, st, args, node, f) {
  const [symArg, tfArg, expr, gaps, look, ignoreSymbol] = args;
  const R = rt.req;
  const name = 'request.security';
  if (!R) throw fail('E_DATA_CHART', node, { name });
  const at = placeOf(rt, st, node, f);
  if (R.mode === 'ctx' && R.targets.has(at.id)) return evaluate(rt, st, at.id, expr, f);
  let w;
  try {
    w = wantAt(rt, st, symArg, tfArg, node, name);
  } catch (e) {
    // ignore_invalid_symbol: a symbol that cannot be one gives na, as one the host does not have
    if (e.code === 'E_DATA_SYMBOL' && flag(ignoreSymbol, true)) return naOf(null, node, expr, f, st);
    throw e;
  }
  if (w.key === R.key) return expr(f);
  if (R.mode === 'find') {
    // The expression first: a request inside it is noted before this one (runContext)
    const v = guarded(expr, f);
    addWant(R.env, w, at.id, null);
    return v;
  }
  const c = contextFor(rt, w, at.id, node);
  if (!c) return naOf(null, node, expr, f, st);
  if (c.error) {
    if (c.error === 'missing' && flag(ignoreSymbol, true)) return naOf(null, node, expr, f, st);
    if (R.mode === 'ctx') return naOf(null, node, expr, f, st);
    throw failOf(c, w, node);
  }
  const lookahead = flag(look, 'lookahead_on');
  const gapsOn = flag(gaps, 'gaps_on');
  const col = c.rec.get(at.id);
  let j = alignOf(rt, c, lookahead, gapsOn)[rt.i];
  // The bar being built (a live chart): the language shows the value of the bar of the context that is
  // being built too, not the last finished one — what is known now, nothing from the future
  if (rt.live && R.mode === 'main' && rt.i === rt.n - 1 && !lookahead && !gapsOn) j = Math.max(j, alignOf(rt, c, true, false)[rt.i]);
  const v = j >= 0 && col ? col[j] : undefined;
  return v === undefined ? naOf(col, node, expr, f, st) : v;
}
// The expression of a place in its context: once per bar, as the language works a request out — every
// call of the place on that bar (a loop) gets the same value; recorded for the chart
function evaluate(rt, st, id, expr, f) {
  if (st.vbar === rt.i) return st.v;
  const v = expr(f);
  st.vbar = rt.i;
  st.v = v;
  const rec = rt.req.rec;
  let col = rec.get(id);
  if (!col) {
    spend(rt, rt.n, null);
    rec.set(id, (col = new Array(rt.n)));
  }
  col[rt.i] = v;
  return v;
}
// A place the script did not reach on this bar of the context (a call inside `if barstate.islast`, a
// function not called yet): its expression is worked out all the same — in the language the context
// computes the expression on each of its bars, the condition only says when the chart reads it.
// The frame of the place is found by its path; a function never called in the context has none yet.
// A place whose statement the context leaves out (`forced`, sliceOf) gets the frames of its path made
// here, the way a call makes them (compiler.js, enter — the parameters stay unset: a closed expression
// reads none of them), and an error of its expression is an error of the run, as in the statement
function reach(rt, root, nodes, forced = null, rootFx = null) {
  for (const id of rt.req.targets) {
    const at = id.indexOf('@');
    const node = nodes.get(Number(id.slice(0, at)));
    if (!node || !node.args || !node.args[2] || node.sidx < 0) continue;
    const make = forced !== null && forced.has(id);
    let f = root;
    let fx = rootFx;
    for (const part of id.slice(at + 1).split('/').slice(1)) {
      const k = Number(part);
      let child = f.c[k];
      if (make) {
        const def = fx.defs[k];
        if (!child) {
          spend(rt, def.fx.nslots + 8, node);
          child = f.c[k] = newFrame(def.fx, rt, f.root, `${f.id}/${k}`);
        }
        fx = def.fx;
      }
      f = child;
      if (!f) break;
    }
    if (!f) continue;
    const st = f.t[node.sidx] || (f.t[node.sidx] = {});
    if (st.vbar === rt.i) continue;
    if (make) {
      evaluate(rt, st, id, node.args[2], f);
      continue;
    }
    try {
      evaluate(rt, st, id, node.args[2], f);
    } catch (e) {
      // A local name of the place not set yet (the block did not run): no value on this bar
      if (e && e.code === 'E_BUDGET') throw e;
    }
  }
}
def('request.security', 'symbol, timeframe, expression, gaps?, lookahead?, ignore_invalid_symbol?, currency?, calc_bars_count?', security, { state: true, lazy: [2], hook: notes });

// request.security_lower_tf(): the values of the expression on every bar of a shorter time frame inside the candle — an array
def('request.security_lower_tf', 'symbol, timeframe, expression, ignore_invalid_symbol?, currency?, ignore_invalid_timeframe?, calc_bars_count?', (rt, st, args, node, f) => {
  const [symArg, tfArg, expr, ignoreSymbol, , ignoreTf] = args;
  const R = rt.req;
  const name = 'request.security_lower_tf';
  if (!R) throw fail('E_DATA_CHART', node, { name });
  const at = placeOf(rt, st, node, f);
  if (R.mode === 'ctx' && R.targets.has(at.id)) {
    const v = evaluate(rt, st, at.id, expr, f);
    return arrays([v], v);
  }
  const w = wantAt(rt, st, symArg, tfArg, node, name);
  // A time frame longer than the chart's has no bars inside a candle
  if (R.interval && parseTf(w.interval).ms > parseTf(R.interval).ms) {
    if (flag(ignoreTf, true) || R.mode !== 'main') return naOf(null, node, expr, f, st);
    throw fail('E_REQ_HIGHER', node, { name, text: tfToPine(w.interval, rt.version) });
  }
  if (w.key === R.key) {
    const v = expr(f);
    return arrays([v], v);
  }
  if (R.mode === 'find') {
    const v = guarded(expr, f);
    addWant(R.env, w, at.id, null);
    return arrays([v], v);
  }
  const c = contextFor(rt, w, at.id, node);
  const none = () => {
    const s = naOf(null, node, expr, f, st);
    return arrays([], s);
  };
  if (!c) return none();
  if (c.error) {
    if ((c.error === 'missing' && flag(ignoreSymbol, true)) || (c.error === 'interval' && flag(ignoreTf, true)) || R.mode === 'ctx') return none();
    throw failOf(c, w, node);
  }
  const col = c.rec.get(at.id);
  const { from, to } = rangesOf(rt, c);
  const a = from[rt.i];
  const b = to[rt.i];
  spend(rt, b - a, node);
  const list = new Array(Math.max(0, b - a));
  for (let k = a; k < b; k++) list[k - a] = col && col[k] !== undefined ? col[k] : NaN;
  const sample = col ? col.find((v) => v !== undefined) : undefined;
  return arrays(list, sample === undefined ? naOf(null, node, expr, f, st) : sample);
}, { state: true, lazy: [2], hook: notes });

// ---------------------------------------------------------------- running a plan with requests
/**
 * One run() of a plan that reads other symbols and time frames (index.js):
 * spawn(bars, options, req) runs the plan over `bars` and returns its
 * runtime (rt), finish(rt) makes the result of run(). plan.reqMemo keeps, per
 * chart, the pairs real runs asked for, so that requests() names them next time.
 */
export function runWithRequests(plan, spawn, finish, bars, options) {
  const version = plan.version;
  const opt = options && typeof options === 'object' ? options : {};
  const list = Array.isArray(bars) ? bars : [];
  const chart = chartOf(opt);
  if (!chart.interval) chart.interval = guessTf(list);
  const env = newEnv(spawn, opt, chart, version, opt.data, list, plan.reqMemo || null, plan);
  const base = { env, key: env.chartKey, symbol: chart.symbol, text: chart.symbol, interval: chart.interval, aligns: new Map() };
  // 1. The find run: the first and the last bar
  if (list.length) {
    const two = list.length > 2 ? [list[0], list[list.length - 1]] : list;
    const frt = spawn(two, { ...opt, interval: tfToPine(chart.interval, version), budget: Math.min(env.budget, REQUEST_LIMITS.find), live: false }, { ...base, mode: 'find', ops: 0 });
    env.ops = Math.min(frt.ops, REQUEST_LIMITS.find);
  }
  // 2. Every context once
  for (const key of [...env.wants.keys()]) if (!env.contexts.has(key)) runContext(env, key);
  env.stale.clear();
  // 3. The chart; a place found late — its context again and the chart anew
  for (let round = 0; ; round++) {
    try {
      const rt = spawn(list, { ...opt, interval: tfToPine(chart.interval, version) }, { ...base, mode: 'main', aligns: new Map(), ops: env.ops });
      keep(env);
      return finish(rt);
    } catch (e) {
      if (e !== RESTART) {
        keep(env);
        throw e;
      }
      if (round >= REQUEST_LIMITS.rounds) throw fail('E_DATA_LIMIT', { line: 1, col: 1 }, { max: REQUEST_LIMITS.pairs });
      const stale = [...env.stale];
      env.stale.clear();
      for (const key of stale) runContext(env, key);
    }
  }
}
// The pairs of a chart that runs asked for: requests() adds them to what the find run sees
function keep(env) {
  if (!env.memo || !env.chartKey) return;
  const pairs = [...env.wants.values()].filter((w) => w.dataKey !== env.chartKey).map((w) => ({ key: w.dataKey, symbol: w.symbol, interval: w.interval }));
  env.memo.delete(env.chartKey);
  env.memo.set(env.chartKey, pairs);
  while (env.memo.size > 20) env.memo.delete(env.memo.keys().next().value);
}
function guessTf(list) {
  const seen = new Map();
  for (let i = Math.max(1, list.length - 200); i < list.length; i++) {
    const d = list[i]?.timestamp - list[i - 1]?.timestamp;
    if (d > 0) seen.set(d, (seen.get(d) || 0) + 1);
  }
  let best = DAY;
  let most = 0;
  for (const [d, k] of seen) if (k > most) [best, most] = [d, k];
  return pineToTf(fromSeconds(best / 1000)) || '1d';
}

/**
 * requests(inputValues, chart) of a compiled plan: the pairs of data the
 * script reads on that chart — [{ key, symbol, interval }] (script-data.js),
 * the chart's own pair left out, at most REQUEST_LIMITS.pairs. Found by a run
 * over two bars made up for the purpose (the symbol and the time frame of a
 * request do not depend on prices), plus the pairs real runs on this chart
 * asked for (memo). `cache` keeps the find runs by `values` (the inputs) and
 * the chart: the host asks often.
 */
export function findRequests(spawn, chart, version, { memo = null, cache = null, values = '', now = Date.now() } = {}) {
  const c = chartOf({ symbol: chart?.symbol, interval: chart?.interval });
  if (!c.symbol || !c.interval) return [];
  const chartKey = requestKey(parseTicker(c.symbol)?.symbol || c.symbol, c.interval);
  const ck = `${values}|${chartKey}`;
  let found = cache ? cache.get(ck) : null;
  if (!found) {
    const ms = parseTf(c.interval).ms;
    const t1 = Math.floor(now / ms) * ms;
    const bars = [0, 1].map((k) => ({ timestamp: t1 - (1 - k) * ms, open: 1, high: 1, low: 1, close: 1, volume: 1 }));
    const env = newEnv(spawn, { budget: REQUEST_LIMITS.find }, c, version, null, bars, null);
    spawn(bars, { symbol: symbolInfoOf(c.symbol), interval: tfToPine(c.interval, version), budget: REQUEST_LIMITS.find }, { env, key: env.chartKey, symbol: c.symbol, text: c.symbol, interval: c.interval, aligns: new Map(), mode: 'find', ops: 0 });
    found = [...env.wants.values()].map((w) => ({ key: w.dataKey, symbol: w.symbol, interval: w.interval }));
    if (cache) {
      cache.set(ck, found);
      while (cache.size > 16) cache.delete(cache.keys().next().value);
    }
  }
  const out = [];
  const seen = new Set();
  for (const r of [...found, ...((memo && memo.get(chartKey)) || [])]) {
    if (r.key === chartKey || seen.has(r.key) || out.length >= REQUEST_LIMITS.pairs) continue;
    seen.add(r.key);
    out.push({ key: r.key, symbol: r.symbol, interval: r.interval });
  }
  return out;
}

// ---------------------------------------------------------------- ticker.*
const sym = (v, node, name) => {
  if (isNa(v)) return null;
  const t = parseTicker(textOf(v));
  if (!t || t.spread) throw fail('E_DATA_SYMBOL', node, { name, text: clip(textOf(v)) });
  return t;
};
// Our data has one session and one adjustment per symbol: session, adjustment, back adjustment and settlement are taken and do not change the bars
def('ticker.new', 'prefix, ticker, session?, adjustment?, backadjustment?, settlement_as_close?', (rt, st, [prefix, ticker], node) => {
  const p = isNa(prefix) ? '' : textOf(prefix).trim();
  const t = isNa(ticker) ? '' : textOf(ticker).trim();
  if (!t) return NaN;
  const s = sym(p ? `${p}:${t}` : t, node, 'ticker.new');
  return encode(s.symbol, s.type);
});
def('ticker.modify', 'tickerid, session?, adjustment?, backadjustment?, settlement_as_close?', (rt, st, [id], node) => {
  const s = sym(id, node, 'ticker.modify');
  return s ? encode(s.symbol, s.type) : NaN;
});
def('ticker.standard', 'symbol?', (rt, st, [id], node) => {
  const s = sym(id === undefined ? rt.sym.tickerid : id, node, 'ticker.standard');
  return s ? s.symbol : NaN;
});
def('ticker.inherit', 'from_tickerid, symbol', (rt, st, [from, id], node) => {
  const a = sym(from, node, 'ticker.inherit');
  const b = sym(id, node, 'ticker.inherit');
  return b ? encode(b.symbol, a ? a.type : 'standard') : NaN;
});
def('ticker.heikinashi', 'symbol', (rt, st, [id], node) => {
  const s = sym(id, node, 'ticker.heikinashi');
  return s ? encode(s.symbol, 'heikinashi') : NaN;
});
['inherit', 'on', 'off'].forEach((k) => {
  defConst(`backadjustment.${k}`, k);
  defConst(`settlement_as_close.${k}`, k);
});
// syminfo.ticker(symbol), syminfo.prefix(symbol): the parts of a symbol text ("NASDAQ:AAPL" → "AAPL", "NASDAQ")
def('syminfo.ticker', 'symbol', (rt, st, [s]) => (isNa(s) ? NaN : symbolInfoOf(textOf(s)).ticker));
def('syminfo.prefix', 'symbol', (rt, st, [s]) => (isNa(s) ? NaN : symbolInfoOf(textOf(s)).prefix));
defVar('syminfo.main_tickerid', (rt) => (rt.req && rt.req.env.chart.symbol) || rt.sym.tickerid);
// The price step (syminfo.mintick — the host's symbol info, or a guess from the prices) as the language splits it:
// mintick = minmove / pricescale, pricescale a power of ten (0.01 → 1 / 100, 0.5 → 5 / 10)
const scaleOf = (tick) => {
  if (!(tick > 0)) return NaN;
  let p = 1;
  while (p < 1e10 && Math.abs(Math.round(tick * p) - tick * p) > 1e-9 * p) p *= 10;
  return p;
};
defVar('syminfo.pricescale', (rt) => scaleOf(rt.sym.mintick));
// The smallest quantity (the host's symbol info: a lot of the exchange, a fraction of a coin); 1 when it is not known
defVar('syminfo.mincontract', (rt) => (rt.sym.mincontract > 0 ? rt.sym.mincontract : 1));
defVar('syminfo.minmove', (rt) => {
  const p = scaleOf(rt.sym.mintick);
  return p === p ? Math.round(rt.sym.mintick * p) : NaN;
});

// ---------------------------------------------------------------- timeframe.*
const chartTf = (rt) => (rt.req && rt.req.env.chart.interval ? tfToPine(rt.req.env.chart.interval, rt.version) : periodOf(rt.tf, rt.version));
defVar('timeframe.period', (rt) => periodOf(rt.tf, rt.version));
defVar('timeframe.main_period', chartTf);
def('timeframe.in_seconds', 'timeframe?', (rt, st, [tf]) => (tf === undefined || isNa(tf) || tf === '' ? secondsOf(periodOf(rt.tf, rt.version)) : secondsOf(textOf(tf))));
def('timeframe.from_seconds', 'seconds', (rt, st, [s]) => fromSeconds(s, rt.version));
// timeframe.change(): the first bar of a new bar of that time frame — the bars of time.js (bucketOf): by the
// sessions and the zone of the exchange (a week of a NYSE stock opens on Monday at 9:30 New York, of a coin —
// on Monday at 00:00 UTC), N days from the start of the year, months by the calendar
const bucketStart = (rt, t, p) => {
  const { z, chart } = ctxOf(rt);
  const b = bucketOf(t, p, chart, z) || bucketOf(t, p, null, z);
  return b ? b.start : NaN;
};
def('timeframe.change', 'timeframe?', (rt, st, [tf]) => {
  if (rt.i === 0) return true;
  const text = isNa(tf) || tf === '' ? periodOf(rt.tf, rt.version) : textOf(tf);
  const own = pineToTf(text);
  if (!own) return false;
  const p = intervalOf(tfToPine(own, 6));
  const T = langTimes(rt).t;
  const a = bucketStart(rt, T[rt.i], p);
  const b = st.at === rt.i - 1 && st.text === text ? st.key : bucketStart(rt, T[rt.i - 1], p);
  st.at = rt.i;
  st.text = text;
  st.key = a;
  return a === a && b === b && a !== b;
}, { state: true });
