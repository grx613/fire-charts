// Fire Charts — Pine Script compatible mode: from the tree to closures.
// Every name is resolved here, once: a variable becomes a slot of a frame, a
// built-in — a row of registry.js, a user function — its compiled body. The
// result is a tree of plain JavaScript closures (never generated code) that
// index.js runs once per candle. docs/COMPAT.md, "How a script runs".
//
// Frames. The script and every place where a user function is called have a
// frame of their own: values of the variables (s), their history (r), the
// memory of the ta.* calls (t) and the frames of the calls made from there
// (c). So `var` and ta.* inside a function keep a separate memory for each
// place of the call, as the language requires.
//
// History. x[n] of a variable reads its value n executions back: a variable
// that is used with [] anywhere keeps a ring of its values (cap — the largest
// offset written in place, or LIMITS.history). x[n] of a candle series reads
// the candle n back; of any other expression — a ring of that expression.
import { FUNCS, VARS, LATER, SPACES, NA_METHODS } from './registry.js';
import './lib/core.js';
import './lib/ta.js';
import './lib/math.js';
import './lib/draw-boxes.js';
import './lib/collections.js';
import './lib/time.js';
import './lib/matrix.js';
import './lib/log.js';
import './lib/draw-lines.js';
import './lib/request.js';
import './lib/strategy.js';
import { LIMITS, fail, ScriptError } from './errors.js';
import { isNa, truthy, num, int, Ring, PArray, PMap, PMatrix, PObj, PEnum, PRef, textOf, spend } from './values.js';

const BREAK = 1;
// Functions without memory and without the candles: with arguments written in place, worked out at compile time
const PURE = /^(?:color\.(?:new|rgb)|math\.(?:abs|round|max|min|pow|sqrt|floor|ceil)|str\.tostring)$/;
const CONTINUE = 2;
// A literal can not be the object a built-in works on (the first parameter id, id1…)
const LITERAL = new Set(['num', 'str', 'bool', 'color']);
// footprint and volume_row are known so that a script with them stops at request.footprint() — "not supported", not "unknown type"
const BUILTIN_TYPES = new Set(['int', 'float', 'bool', 'color', 'string', 'line', 'label', 'box', 'table', 'linefill', 'polyline', 'chart.point', 'array', 'matrix', 'map', 'void', 'footprint', 'volume_row']);
const S = (x) => (typeof x === 'string' ? x : textOf(x));
// Names and functions whose values are whole numbers (int) in the language: an array made of them is an
// array<int> and prints without a fraction (str.format, str.tostring)
const INT_VARS = new Set(['bar_index', 'last_bar_index', 'time', 'time_close', 'timenow', 'time_tradingday', 'year', 'month', 'weekofyear', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second']);
const INT_FUNCS = new Set(['int', 'math.floor', 'math.ceil', 'array.size', 'array.indexof', 'array.lastindexof', 'array.binary_search', 'str.length', 'str.pos', 'ta.barssince', 'ta.highestbars', 'ta.lowestbars', 'timestamp', 'year', 'month', 'weekofyear', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second', 'matrix.rows', 'matrix.columns', 'map.size']);
const intType = (t) => Boolean(t && t.name === 'int' && !t.array);
const intArrayType = (t) => Boolean(t && ((t.name === 'int' && t.array) || (t.name === 'array' && t.args && t.args.length === 1 && intType(t.args[0]))));
// The kind of a value for choosing a method of the script: its type, or a built-in kind
const kindOf = (v) => (v instanceof PRef ? v.space : v instanceof PObj ? v.def.name : v instanceof PArray ? 'array' : v instanceof PMap ? 'map' : typeof v === 'number' ? 'float' : typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? (v.length === 9 && v[0] === '#' ? 'color' : 'string') : v instanceof PEnum ? v.type : null);
// What a method call on a value of a built-in kind means
const SPACE_OF = (v) => (v instanceof PRef ? v.space : v instanceof PArray ? 'array' : v instanceof PMap ? 'map' : v instanceof PMatrix ? 'matrix' : typeof v === 'string' ? (v.length === 9 && v[0] === '#' ? 'color' : 'str') : null);

class Fx {
  constructor(name, root) {
    this.name = name;
    this.root = root;
    this.nslots = 0;
    this.nstates = 0;
    this.ncalls = 0;
    // The function each place of a call enters (null — a method, chosen by the kind of the value at run
    // time): a run over the bars of another symbol makes the frame of a place it skips (lib/request.js)
    this.defs = [];
    this.hist = false;
  }
}
class Scope {
  constructor(parent, fx, kind) {
    this.vars = new Map();
    this.parent = parent;
    this.fx = fx;
    this.kind = kind;
    this.loop = kind === 'loop' || Boolean(parent && parent.loop && kind === 'block');
    this.local = kind !== 'root';
    this.fn = kind === 'fn' ? this : parent ? parent.fn : null;
  }
  find(name) {
    for (let s = this; s; s = s.parent) {
      const v = s.vars.get(name);
      if (v) return v;
    }
    return null;
  }
}
// id — the path of the frame from the script: the places of the calls, one
// inside another ('' — the script itself). The same place of a call has the
// same id in every run of the plan: a run over the bars of another symbol
// (lib/request.js) finds by it the values that belong to this place.
export function newFrame(fx, rt, root, id = '') {
  const f = { s: new Array(fx.nslots), r: fx.hist ? new Array(fx.nslots) : null, t: new Array(fx.nstates), c: new Array(fx.ncalls), rt, root, id };
  if (!root) f.root = f;
  return f;
}
const ringPush = (f, slot, cap, v) => {
  let r = f.r[slot];
  if (!r) r = f.r[slot] = new Ring(cap);
  r.push(v);
};

// ---------------------------------------------------------------- equality and operators
const eq = (x, y) => {
  if (typeof x === 'number' && typeof y === 'number') return x === y;
  if (isNa(x) || isNa(y)) return false;
  return x === y;
};
const BIN = {
  '-': (x, y) => x - y,
  '*': (x, y) => x * y,
  '/': (x, y) => (y === 0 ? NaN : x / y),
  '%': (x, y) => (y === 0 ? NaN : x % y),
  '<': (x, y) => (typeof x === 'string' && typeof y === 'string' ? x < y : num(x) < num(y)),
  '<=': (x, y) => (typeof x === 'string' && typeof y === 'string' ? x <= y : num(x) <= num(y)),
  '>': (x, y) => (typeof x === 'string' && typeof y === 'string' ? x > y : num(x) > num(y)),
  '>=': (x, y) => (typeof x === 'string' && typeof y === 'string' ? x >= y : num(x) >= num(y)),
  '==': eq,
  '!=': (x, y) => {
    if (typeof x === 'number' && typeof y === 'number') return x !== y && x === x && y === y;
    if (isNa(x) || isNa(y)) return false;
    return x !== y;
  },
};
const plus = (x, y) => (typeof x === 'string' || typeof y === 'string' ? S(x) + S(y) : x + y);
const arith = (op, x, y) => (op === '+' ? plus(x, y) : BIN[op](typeof x === 'boolean' ? num(x) : x, typeof y === 'boolean' ? num(y) : y));

/**
 * Compiles a parsed script. Returns the plan { meta, inputs, outputs, root,
 * main, version } or null when there are errors (they are in `errors`).
 */
export function compileProgram(body, version, errors) {
  const v6 = version !== 5;
  // A constant of the table: some have another value in version 5 (colors of the palette)
  const cval = (b) => (version === 5 && 'v5' in b ? b.v5 : b.value);
  const cc = {
    version,
    meta: { kind: '', title: '', shorttitle: '', overlay: false },
    inputs: [],
    outputs: { plots: [], hlines: [], markers: [], fills: [], backgrounds: [], barcolors: [], candles: [], alerts: [], calls: [] },
    hint: '',
    // Drawing objects are made somewhere (label.new, line.new…: a hook sets it) — the script draws even without plot()
    draws: false,
    constOf: (node) => constOf(node),
    // Is the value of the expression a whole number (int) in the language — by its form, before any run
    intOf: (node, sc) => intNode(node, sc),
  };
  const types = new Map(); // name → { name, fields: [{ name, def }], index }
  const enums = new Map(); // name → Map(member → PEnum)
  const fns = new Map(); // name → [def]
  const methods = new Map(); // name → [def]
  const consts = new Map(); // a global name → its value, when it is written in place and never changed
  const changed = new Set(); // names changed with := somewhere
  const histCap = new Map(); // names used with [] → how far back
  let cost = 0; // work of the statement being compiled
  let drew = false; // a function marked { draws: true } (label.new, line.new…) is called somewhere
  let current = null; // the function being compiled
  const report = (e) => {
    if (errors.length < LIMITS.errors) errors.push(e);
  };

  // ------------------------------------------------------------ first pass: names used with [], names changed, definitions
  (function scan(list) {
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      if (n.t === 'idx' && n.a && n.a.t === 'id') {
        const k = n.n && n.n.t === 'num' ? Math.trunc(n.n.v) + 1 : LIMITS.history + 1;
        histCap.set(n.a.name, Math.max(histCap.get(n.a.name) || 2, Math.min(k, LIMITS.history + 1)));
      }
      if (n.t === 'assign' && n.target && n.target.t === 'id') changed.add(n.target.name);
      for (const key of Object.keys(n)) if (key !== 'at' && typeof n[key] === 'object') walk(n[key]);
    };
    walk(list);
  })(body);
  let defined = 0;
  for (const st of body) {
    if (st.t === 'fn') {
      if (++defined > LIMITS.functions) {
        report(fail('E_NODES', st));
        break;
      }
      const def = { name: st.name, node: st, params: st.params, method: st.method, fx: null, run: null, calls: new Set(), compiled: false };
      const table = st.method ? methods : fns;
      if (!table.has(st.name)) table.set(st.name, []);
      table.get(st.name).push(def);
      st.def = def;
    }
  }

  // ------------------------------------------------------------ constants at compile time
  const dummyRt = { sym: { mintick: 0.01 }, tz: 'UTC', i: 0, n: 0 };
  function constOf(node) {
    if (!node) return undefined;
    switch (node.t) {
      case 'num':
      case 'str':
      case 'bool':
        return node.v;
      case 'color':
        return node.v.length === 7 ? `${node.v}ff` : node.v;
      case 'id': {
        if (node.name === 'na') return NaN;
        if (consts.has(node.name)) return consts.get(node.name);
        const v = VARS.get(node.name);
        return v && 'value' in v ? cval(v) : undefined;
      }
      case 'member': {
        const full = dotted(node);
        if (!full) return undefined;
        const v = VARS.get(full);
        if (v && 'value' in v) return cval(v);
        const dot = full.indexOf('.');
        const en = enums.get(full.slice(0, dot));
        return en ? en.get(full.slice(dot + 1)) : undefined;
      }
      case 'un': {
        const a = constOf(node.a);
        if (a === undefined) return undefined;
        return node.op === '-' ? -num(a) : node.op === 'not' ? !truthy(a) : num(a);
      }
      case 'bin': {
        const a = constOf(node.a);
        const b = constOf(node.b);
        if (a === undefined || b === undefined) return undefined;
        if (node.op === 'and') return truthy(a) && truthy(b);
        if (node.op === 'or') return truthy(a) || truthy(b);
        return arith(node.op, a, b);
      }
      case 'ter': {
        const c = constOf(node.c);
        if (c === undefined) return undefined;
        return constOf(truthy(c) ? node.a : node.b);
      }
      case 'tuple': {
        const out = node.items.map(constOf);
        return out.some((x) => x === undefined) ? undefined : out;
      }
      case 'call': {
        const full = node.callee.t === 'id' ? node.callee.name : dotted(node.callee);
        if (!full || !PURE.test(full)) return undefined;
        const spec = FUNCS.get(full);
        const args = node.list.map(constOf);
        if (node.named.length || args.some((x) => x === undefined)) return undefined;
        try {
          return spec.run(dummyRt, {}, args, node);
        } catch {
          return undefined;
        }
      }
      default:
        return undefined;
    }
  }
  // int by the form of the expression: a whole literal, a variable declared int (or with a whole value), an
  // int name or function of the language, + - * % of them; anything else — float
  function intNode(n, sc) {
    if (!n) return false;
    switch (n.t) {
      case 'num':
        return Boolean(n.int);
      case 'id': {
        const v = sc && sc.find(n.name);
        return v ? Boolean(v.int) : INT_VARS.has(n.name);
      }
      case 'un':
        return n.op === '-' || n.op === '+' ? intNode(n.a, sc) : false;
      case 'bin':
        return (n.op === '+' || n.op === '-' || n.op === '*' || n.op === '%') && intNode(n.a, sc) && intNode(n.b, sc);
      case 'ter':
        return intNode(n.a, sc) && intNode(n.b, sc);
      case 'idx':
        return intNode(n.a, sc);
      case 'call': {
        const full = n.callee.t === 'id' ? n.callee.name : dotted(n.callee);
        if (!full || (sc && sc.find(full.split('.')[0]) && full.includes('.'))) return false;
        if (full === 'math.round') return n.list.length + n.named.length === 1;
        return INT_FUNCS.has(full) && !fns.has(full);
      }
      default:
        return false;
    }
  }
  // a.b.c → "a.b.c" when every part is a plain name
  function dotted(node) {
    if (node.t === 'id') return node.name;
    if (node.t === 'member') {
      const base = dotted(node.obj);
      return base ? `${base}.${node.name}` : null;
    }
    return null;
  }

  // ------------------------------------------------------------ names
  function declare(sc, name, at, mode) {
    // "_" is a name to throw a value away: declared again and again (`_ = '…'` banners between parts of a script)
    if (sc.vars.has(name) && name !== '_') throw fail('E_REDECLARED', at, { name });
    const fx = sc.fx;
    const cap = histCap.get(name) || 0;
    const v = { name, slot: fx.nslots++, fx, mode, cap };
    if (cap) fx.hist = true;
    sc.vars.set(name, v);
    return v;
  }
  const charge = (n) => {
    cost += n;
  };
  function unknown(name, node) {
    if (LATER.has(name)) return fail('E_UNSUPPORTED', node, { name });
    return fail('E_UNKNOWN_NAME', node, { name });
  }

  // ------------------------------------------------------------ expressions
  function cx(node, sc) {
    charge(1);
    switch (node.t) {
      case 'num':
      case 'str':
      case 'bool': {
        const v = node.v;
        return () => v;
      }
      case 'color': {
        const v = node.v.length === 7 ? `${node.v}ff` : node.v;
        return () => v;
      }
      case 'id':
        return readName(node, sc);
      case 'member':
        return member(node, sc);
      case 'un': {
        const a = cx(node.a, sc);
        if (node.op === '-') return (f) => -num(a(f));
        if (node.op === 'not') return (f) => !truthy(a(f));
        return (f) => num(a(f));
      }
      case 'bin':
        return binary(node, sc);
      case 'ter': {
        const c = cx(node.c, sc);
        const a = cx(node.a, sc);
        const b = cx(node.b, sc);
        return (f) => (truthy(c(f)) ? a(f) : b(f));
      }
      case 'idx':
        return history(node, sc);
      case 'call':
        return call(node, sc);
      case 'tuple': {
        const items = node.items.map((x) => cx(x, sc));
        return (f) => items.map((g) => g(f));
      }
      case 'if':
      case 'switch':
      case 'for':
      case 'forin':
      case 'while':
        return statement(node, sc);
      default:
        throw fail('E_INTERNAL', node);
    }
  }
  function binary(node, sc) {
    const a = cx(node.a, sc);
    const b = cx(node.b, sc);
    const op = node.op;
    if (op === 'and') return v6 ? (f) => truthy(a(f)) && truthy(b(f)) : (f) => {
      const x = truthy(a(f));
      const y = truthy(b(f));
      return x && y;
    };
    if (op === 'or') return v6 ? (f) => truthy(a(f)) || truthy(b(f)) : (f) => {
      const x = truthy(a(f));
      const y = truthy(b(f));
      return x || y;
    };
    if (op === '+') return (f) => plus(a(f), b(f));
    const fn = BIN[op];
    if (op === '==' || op === '!=') return (f) => fn(a(f), b(f));
    if (op === '-' || op === '*' || op === '/' || op === '%') return (f) => fn(num(a(f)), num(b(f)));
    return (f) => fn(a(f), b(f));
  }
  function readVar(v, sc) {
    const slot = v.slot;
    if (v.fx === sc.fx) return (f) => f.s[slot];
    return (f) => f.root.s[slot];
  }
  function readName(node, sc) {
    const v = sc.find(node.name);
    if (v) return readVar(v, sc);
    const b = VARS.get(node.name);
    if (b) return builtinVar(b);
    if (fns.has(node.name) || FUNCS.has(node.name)) throw fail('E_UNKNOWN_NAME', node, { name: node.name });
    throw unknown(node.name, node);
  }
  function builtinVar(b) {
    if ('value' in b) {
      const v = cval(b);
      return () => v;
    }
    if (b.bar) {
      const bar = b.bar;
      return (f) => bar(f.rt, f.rt.i);
    }
    const get = b.get;
    return (f) => get(f.rt, f);
  }
  // a.b: a field of an object, or a built-in name with dots (color.red, barstate.isfirst, Mode.fast)
  function member(node, sc) {
    const full = dotted(node);
    const base = full ? full.slice(0, full.indexOf('.')) : null;
    if (full && sc.find(base) && (VARS.has(full) || LATER.has(full))) {
      const b = VARS.get(full);
      if (b) return builtinVar(b);
      throw fail('E_UNSUPPORTED', node, { name: full });
    }
    if (full && !sc.find(base)) {
      const b = VARS.get(full);
      if (b) return builtinVar(b);
      const en = enums.get(base);
      if (en && full.indexOf('.', base.length + 1) < 0) {
        const m = en.get(node.name);
        if (!m) throw fail('E_FIELD', node, { name: base, field: node.name });
        return () => m;
      }
      if (LATER.has(full)) throw fail('E_UNSUPPORTED', node, { name: full });
      if (SPACES.has(base) || types.has(base)) throw fail('E_UNKNOWN_NAME', node, { name: full });
      throw unknown(base, node.obj.t === 'id' ? node.obj : node);
    }
    const obj = cx(node.obj, sc);
    const name = node.name;
    return (f) => field(obj(f), name, node);
  }
  function field(o, name, node) {
    if (o instanceof PObj) {
      const k = o.def.index.get(name);
      if (k === undefined) throw fail('E_FIELD', node, { name: o.def.name, field: name });
      return o.v[k];
    }
    if (isNa(o)) throw fail('E_NA_OBJECT', node);
    throw fail('E_FIELD', node, { name: typeof o, field: name });
  }
  function history(node, sc) {
    const base = node.a;
    const c = constOf(node.n);
    const lit = typeof c === 'number' && c === c ? Math.trunc(c) : null;
    if (lit !== null && lit < 0) throw fail('E_OFFSET', node.n, { max: LIMITS.history });
    const off = lit === null ? cx(node.n, sc) : null;
    const backOf = (f) => {
      if (lit !== null) return lit;
      const k = int(off(f));
      if (k !== k) return Infinity; // x[na] is na
      if (!(k >= 0)) throw fail('E_OFFSET', node.n, { max: LIMITS.history });
      return k;
    };
    if (base.t === 'id' || base.t === 'member') {
      const full = dotted(base);
      const v = base.t === 'id' ? sc.find(base.name) : null;
      if (v) {
        charge(1);
        const slot = v.slot;
        const own = v.fx === sc.fx;
        // Inside its own declaration (x = nz(x[1]) + 1) this execution is not in the ring yet: x[1] is its newest value
        const early = v.early ? 1 : 0;
        return (f) => {
          const k = backOf(f) - early;
          const fr = own ? f : f.root;
          if (k < 0) return NaN;
          const r = fr.r && fr.r[slot];
          return r ? r.get(k) : k === 0 ? fr.s[slot] : NaN;
        };
      }
      const b = full && !(base.t === 'member' && sc.find(full.slice(0, full.indexOf('.')))) ? VARS.get(full) : null;
      if (b && b.bar) {
        charge(1);
        const bar = b.bar;
        return (f) => bar(f.rt, f.rt.i - backOf(f));
      }
      if (b && 'value' in b) {
        const value = cval(b);
        return () => value;
      }
    }
    // Any other expression keeps a ring of its own values
    const a = cx(base, sc);
    const sidx = sc.fx.nstates++;
    const cap = lit === null ? LIMITS.history + 1 : lit + 1;
    return (f) => {
      const v = a(f);
      let r = f.t[sidx];
      if (!r) r = f.t[sidx] = new Ring(cap);
      r.push(v);
      return r.get(backOf(f));
    };
  }

  // ------------------------------------------------------------ calls
  // Arguments in the order of the parameters: nodes, or null — left out
  function bind(spec, node, label) {
    const params = spec.params;
    const rest = params.length && params[params.length - 1].rest;
    const fixed = rest ? params.length - 1 : params.length;
    if (!rest && node.list.length > fixed) throw fail('E_ARG_COUNT', node.list[fixed], { name: label, max: fixed });
    const args = new Array(Math.max(fixed, node.list.length)).fill(null);
    node.list.forEach((a, k) => {
      args[k] = a;
    });
    for (const na of node.named) {
      const key = spec.alias && Object.hasOwn(spec.alias, na.name) ? spec.alias[na.name] : na.name;
      const k = params.findIndex((p) => p.name === key && !p.rest);
      if (k < 0) continue; // a named argument the table does not know is left out
      args[k] = na.value; // given twice: the language takes the named one
    }
    for (let k = 0; k < fixed; k++) if (!args[k] && !params[k].opt) throw fail('E_ARG_MISSING', node, { name: label, arg: params[k].name });
    return args;
  }
  function call(node, sc) {
    const callee = node.callee;
    // color.new(color.blue, 90) and the like: worked out once
    const folded = PURE.test(callee.t === 'member' ? dotted(callee) || '' : '') && !sc.find((dotted(callee) || '').split('.')[0]) ? constOf(node) : undefined;
    if (folded !== undefined && !Array.isArray(folded)) return () => folded;
    if (callee.t === 'id') {
      const name = callee.name;
      if (fns.has(name)) return userCall(pickDef(fns.get(name), node, name), node, sc);
      if (methods.has(name) && !FUNCS.has(name)) return userCall(pickDef(methods.get(name), node, name), node, sc);
      const spec = FUNCS.get(name);
      if (spec) return builtinCall(spec, node, sc, name);
      if (LATER.has(name)) throw fail('E_UNSUPPORTED', callee, { name });
      if (sc.find(name) || VARS.has(name)) throw fail('E_NOT_FUNCTION', callee, { name });
      throw fail('E_UNKNOWN_FUNCTION', callee, { name });
    }
    if (callee.t === 'member') {
      const full = dotted(callee);
      const base = full ? full.slice(0, full.indexOf('.')) : null;
      // A variable named like a namespace (var matrix = matrix.new<string>(), color = color.new(color, 90)):
      // as in the language, ns.f(…) is the built-in when its arguments fit it, and a method of the variable when not
      if (full && sc.find(base) && FUNCS.has(full) && fitsBuiltin(FUNCS.get(full), node)) return builtinCall(FUNCS.get(full), node, sc, full);
      if (full && !sc.find(base)) {
        const spec = FUNCS.get(full);
        if (spec) return builtinCall(spec, node, sc, full);
        const t = types.get(base);
        if (t && (callee.name === 'new' || callee.name === 'copy') && full.indexOf('.', base.length + 1) < 0) return construct(t, callee.name, node, sc);
        if (LATER.has(full)) throw fail('E_UNSUPPORTED', callee, { name: full });
        // A method of a built-in variable with dots: line.all.size()
        if (VARS.has(full.slice(0, full.lastIndexOf('.')))) return methodCall(node, sc);
        if (SPACES.has(base) || types.has(base)) throw fail('E_UNKNOWN_FUNCTION', callee, { name: full });
        if (!VARS.has(base) && !enums.has(base)) throw unknown(base, callee.obj.t === 'id' ? callee.obj : callee);
      }
      return methodCall(node, sc);
    }
    throw fail('E_UNEXPECTED', node, { text: '(' });
  }
  // The arguments of the call fit the built-in as they are: not too many, every required one given
  function fitsBuiltin(spec, node) {
    const params = spec.params;
    const rest = params.length && params[params.length - 1].rest;
    const fixed = rest ? params.length - 1 : params.length;
    if (!rest && node.list.length > fixed) return false;
    const given = new Array(fixed).fill(false);
    for (let k = 0; k < Math.min(fixed, node.list.length); k++) given[k] = true;
    for (const na of node.named) {
      const key = spec.alias && Object.hasOwn(spec.alias, na.name) ? spec.alias[na.name] : na.name;
      const k = params.findIndex((p) => p.name === key && !p.rest);
      if (k >= 0) given[k] = true;
    }
    for (let k = 0; k < fixed; k++) if (!given[k] && !params[k].opt) return false;
    const first = node.list[0];
    return !(first && params.length && /^id\d?$/.test(params[0].name) && LITERAL.has(first.t));
  }
  function pickDef(list, node, name) {
    const given = node.list.length + node.named.length;
    const fit = list.find((d) => d.params.length >= given && d.params.filter((p) => !p.def).length <= given && node.named.every((a) => d.params.some((p) => p.name === a.name)));
    if (fit) return fit;
    const d = list[0];
    if (given > d.params.length) throw fail('E_ARG_COUNT', node, { name, max: d.params.length });
    const unknownArg = node.named.find((a) => !d.params.some((p) => p.name === a.name));
    if (unknownArg) throw fail('E_ARG_UNKNOWN', unknownArg, { name, arg: unknownArg.name });
    const missing = d.params.find((p, k) => !p.def && k >= node.list.length && !node.named.some((a) => a.name === p.name));
    throw fail('E_ARG_MISSING', node, { name, arg: missing ? missing.name : '?' });
  }
  function builtinCall(spec, node, sc, label) {
    if (spec.top && sc.local) throw fail('E_LOCAL_OUTPUT', node, { name: label });
    if (spec.draws) drew = true;
    const args = bind(spec, node, label);
    if (spec.hook) {
      const hint = cc.hint;
      spec.hook(cc, node, args, sc);
      cc.hint = hint;
    }
    const argc = args.map((a) => (a ? cx(a, sc) : null));
    const k = argc.length;
    const vals = new Array(k);
    const run = spec.run;
    // lazy — the places of the arguments the function gets as they are, not
    // worked out: it calls them itself (request.security() works its
    // expression out over the bars of another symbol)
    const lazy = spec.lazy || null;
    if (lazy) {
      const sidx = spec.state ? sc.fx.nstates++ : -1;
      // The closures of the arguments and the place of the memory stay with the call: a run over the bars of
      // another symbol works the expression out on a bar where the script did not reach the call (lib/request.js)
      node.args = argc;
      node.sidx = sidx;
      return (f) => {
        const list = new Array(k);
        for (let i = 0; i < k; i++) list[i] = argc[i] === null ? undefined : lazy.includes(i) ? argc[i] : argc[i](f);
        let st = null;
        if (sidx >= 0) {
          st = f.t[sidx];
          if (!st) st = f.t[sidx] = {};
        }
        return run(f.rt, st, list, node, f);
      };
    }
    if (spec.state) {
      const sidx = sc.fx.nstates++;
      return (f) => {
        for (let i = 0; i < k; i++) vals[i] = argc[i] === null ? undefined : argc[i](f);
        let st = f.t[sidx];
        if (!st) st = f.t[sidx] = {};
        return run(f.rt, st, vals, node, f);
      };
    }
    if (k === 0) return (f) => run(f.rt, null, vals, node, f);
    return (f) => {
      for (let i = 0; i < k; i++) vals[i] = argc[i] === null ? undefined : argc[i](f);
      return run(f.rt, null, vals, node, f);
    };
  }
  // A user function: a frame per place of the call
  function userCall(def, node, sc) {
    if (current) current.calls.add(def);
    const params = def.params;
    const argc = new Array(params.length).fill(null);
    if (node.list.length > params.length) throw fail('E_ARG_COUNT', node, { name: def.name, max: params.length });
    node.list.forEach((a, k) => {
      argc[k] = cx(a, sc);
    });
    for (const na of node.named) {
      const k = params.findIndex((p) => p.name === na.name);
      if (k < 0) throw fail('E_ARG_UNKNOWN', na, { name: def.name, arg: na.name });
      if (argc[k]) throw fail('E_ARG_TWICE', na, { name: def.name, arg: na.name });
      argc[k] = cx(na.value, sc);
    }
    params.forEach((p, k) => {
      if (!argc[k] && !p.def) throw fail('E_ARG_MISSING', node, { name: def.name, arg: p.name });
    });
    const cidx = sc.fx.ncalls++;
    sc.fx.defs[cidx] = def;
    const n = params.length;
    const vals = new Array(n);
    return (f) => {
      for (let k = 0; k < n; k++) vals[k] = argc[k] ? argc[k](f) : undefined;
      return enter(def, f, cidx, vals, node);
    };
  }
  function enter(def, f, cidx, vals, node) {
    const rt = f.rt;
    let child = f.c[cidx];
    if (!child) {
      spend(rt, def.fx.nslots + 8, node);
      child = f.c[cidx] = newFrame(def.fx, rt, f.root, `${f.id}/${cidx}`);
    }
    const n = def.params.length;
    for (let k = 0; k < n; k++) {
      let v = vals[k];
      if (v === undefined) v = def.defaults[k] ? def.defaults[k](child) : NaN;
      child.s[def.pslots[k]] = v;
      if (def.pcaps[k]) ringPush(child, def.pslots[k], def.pcaps[k], v);
    }
    if (++rt.depth > LIMITS.calls) throw fail('E_CALL_DEPTH', node, { max: LIMITS.calls });
    spend(rt, 2, node);
    const out = def.run(child);
    rt.depth--;
    return out;
  }
  // x.name(…): a method of the script for that kind of value, or array.*, map.*, str.*, color.* with x first
  function methodCall(node, sc) {
    const callee = node.callee;
    const name = callee.name;
    const recv = cx(callee.obj, sc);
    const own = methods.get(name) || null;
    const list = node.list.map((a) => cx(a, sc));
    const named = node.named.map((a) => ({ name: a.name, value: cx(a.value, sc), at: a }));
    const cidx = sc.fx.ncalls++;
    sc.fx.defs[cidx] = null;
    const sidx = sc.fx.nstates++;
    const nl = list.length;
    // What the call means for each kind of value, found once: the script's method by kind, the built-in by namespace
    const defs = new Map();
    const specs = new Map();
    const pick = (kind) => {
      if (own.length === 1) return own[0];
      // Several methods of that name — the one for this kind of value (float and int are one kind here)
      return own.find((d) => {
        const t = d.params[0] && d.params[0].type;
        if (!t) return true;
        if (t.array) return kind === 'array';
        return t.name === kind || (kind === 'float' && t.name === 'int');
      }) || own.find((d) => !(d.params[0] && d.params[0].type)) || null;
    };
    const args = (f, self, size) => {
      const vals = new Array(Math.max(size, nl + 1));
      vals[0] = self;
      for (let k = 0; k < nl; k++) vals[k + 1] = list[k](f);
      return vals;
    };
    return (f) => {
      const self = recv(f);
      if (own) {
        const kind = kindOf(self);
        let def = defs.get(kind);
        if (def === undefined) defs.set(kind, (def = pick(kind)));
        // A drawing object takes the script's method only when it is written for its kind; otherwise line.delete() and the like
        const typed = def && def.params[0] && def.params[0].type;
        if (def && !(self instanceof PRef && typed && typed.name !== self.space)) {
          const vals = args(f, self, def.params.length);
          for (const a of named) {
            const k = def.params.findIndex((p) => p.name === a.name);
            if (k < 0) throw fail('E_ARG_UNKNOWN', a.at, { name, arg: a.name });
            vals[k] = a.value(f);
          }
          return enter(def, f, cidx, vals, node);
        }
      }
      if (self instanceof PObj && name === 'copy') return new PObj(self.def, self.v.slice());
      const space = SPACE_OF(self);
      let spec = specs.get(space);
      if (spec === undefined) specs.set(space, (spec = (space && FUNCS.get(`${space}.${name}`)) || null));
      if (!spec) {
        if (isNa(self) && NA_METHODS.has(name)) return NaN;
        if (isNa(self)) throw fail('E_NA_OBJECT', node);
        throw fail('E_METHOD', callee, { name });
      }
      const vals = args(f, self, 0);
      for (const a of named) {
        const k = spec.params.findIndex((p) => p.name === a.name);
        if (k >= 0) vals[k] = a.value(f);
      }
      let st = null;
      if (spec.state) {
        st = f.t[sidx];
        if (!st) st = f.t[sidx] = {};
      }
      return spec.run(f.rt, st, vals, node, f);
    };
  }
  // Type.new(…) and Type.copy(object)
  function construct(t, how, node, sc) {
    if (how === 'copy') {
      const src = node.list[0] ? cx(node.list[0], sc) : () => NaN;
      return (f) => {
        const o = src(f);
        if (!(o instanceof PObj)) {
          if (isNa(o)) return NaN;
          throw fail('E_NA_OBJECT', node);
        }
        return new PObj(o.def, o.v.slice());
      };
    }
    const fields = t.fields;
    const argc = new Array(fields.length).fill(null);
    if (node.list.length > fields.length) throw fail('E_ARG_COUNT', node, { name: `${t.name}.new`, max: fields.length });
    node.list.forEach((a, k) => {
      argc[k] = cx(a, sc);
    });
    for (const na of node.named) {
      const k = t.index.get(na.name);
      if (k === undefined) throw fail('E_ARG_UNKNOWN', na, { name: `${t.name}.new`, arg: na.name });
      argc[k] = cx(na.value, sc);
    }
    return (f) => {
      spend(f.rt, fields.length + 2, node);
      const v = new Array(fields.length);
      for (let k = 0; k < fields.length; k++) v[k] = argc[k] ? argc[k](f) : fields[k].def ? fields[k].def(f) : fields[k].blank;
      return new PObj(t, v);
    };
  }

  // ------------------------------------------------------------ statements
  // A statement closure pays for its own work first
  const paid = (work, node, fn) => (f) => {
    const rt = f.rt;
    rt.ops += work;
    if (rt.ops > rt.budget) throw fail('E_BUDGET', node);
    return fn(f);
  };
  // keep — a list for the statements of the script itself: { fn, node } of each (lib/request.js runs a part of them)
  function block(list, sc, keep = null) {
    const fns = [];
    for (const st of list) {
      if (errors.length >= LIMITS.errors) break;
      try {
        const g = statement(st, sc);
        if (g) fns.push(g);
        if (g && keep) keep.push({ fn: g, node: st });
      } catch (e) {
        if (!(e instanceof ScriptError)) throw e;
        report(e);
        if (e.fatal) throw e;
      }
    }
    const k = fns.length;
    if (k === 0) return () => NaN;
    if (k === 1) return fns[0];
    return (f) => {
      let v;
      for (let i = 0; i < k; i++) {
        v = fns[i](f);
        if (f.rt.jump) return v;
      }
      return v;
    };
  }
  function statement(st, sc) {
    const before = cost;
    cost = 0;
    try {
      const fn = statementOf(st, sc);
      return fn && st.t !== 'if' && st.t !== 'for' && st.t !== 'forin' && st.t !== 'while' && st.t !== 'switch' ? paid(cost + 1, st, fn) : fn;
    } finally {
      // A statement inside pays for itself: the one around it does not count it again
      cost = before;
    }
  }
  function statementOf(st, sc) {
    switch (st.t) {
      case 'expr':
        return cx(st.value, sc);
      case 'decl':
        return declaration(st, sc);
      case 'tdecl':
        return tuple(st, sc);
      case 'assign':
        return assignment(st, sc);
      case 'if': {
        const c = cx(st.cond, sc);
        const head = cost + 1;
        const then = block(st.then, new Scope(sc, sc.fx, 'block'));
        const els = st.els ? block(st.els, new Scope(sc, sc.fx, 'block')) : null;
        return paid(head, st, (f) => (truthy(c(f)) ? then(f) : els ? els(f) : NaN));
      }
      case 'switch':
        return switching(st, sc);
      case 'for':
        return forLoop(st, sc);
      case 'forin':
        return forIn(st, sc);
      case 'while':
        return whileLoop(st, sc);
      case 'break':
      case 'continue': {
        if (!sc.loop) throw fail('E_BREAK', st, { text: st.t });
        const j = st.t === 'break' ? BREAK : CONTINUE;
        return (f) => {
          f.rt.jump = j;
          return NaN;
        };
      }
      case 'fn':
        if (sc.local) throw fail('E_LOCAL_OUTPUT', st, { name: st.name });
        compileFunction(st.def, sc);
        return null;
      case 'type':
        if (sc.local) throw fail('E_LOCAL_OUTPUT', st, { name: st.name });
        defineType(st, sc);
        return null;
      case 'enum':
        defineEnum(st);
        return null;
      case 'import':
        throw fail('E_UNSUPPORTED', st, { name: 'import' });
      default:
        throw fail('E_INTERNAL', st);
    }
  }
  function checkType(type) {
    if (!type) return;
    if (BUILTIN_TYPES.has(type.name) || types.has(type.name) || enums.has(type.name)) {
      type.args.forEach(checkType);
      return;
    }
    throw fail('E_UNKNOWN_TYPE', type, { name: type.name });
  }
  // Does the formula read its own past values: x = nz(x[1]) + 1?
  const readsOwnPast = (node, name) => {
    let hit = false;
    const walk = (n) => {
      if (hit || !n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.t === 'idx' && n.a && n.a.t === 'id' && n.a.name === name) hit = true;
      if (n.t === 'fn') return;
      for (const key of Object.keys(n)) if (key !== 'at' && typeof n[key] === 'object') walk(n[key]);
    };
    walk(node);
    return hit;
  };
  function declaration(st, sc) {
    checkType(st.type);
    // A variable that reads its own past in its declaration exists from the start of it: the past is the previous bar's value
    if (!sc.vars.has(st.name) && readsOwnPast(st.value, st.name)) declare(sc, st.name, st, st.mode).early = true;
    const hint = cc.hint;
    cc.hint = st.name;
    let value;
    try {
      value = cx(st.value, sc);
    } catch (e) {
      // The name is still declared: its uses below are not reported once more
      if (!sc.vars.has(st.name)) declare(sc, st.name, st, st.mode);
      throw e;
    } finally {
      cc.hint = hint;
    }
    if (!sc.local && !st.mode && !changed.has(st.name)) {
      const c = constOf(st.value);
      if (c !== undefined) consts.set(st.name, c);
    }
    const early = sc.vars.get(st.name);
    const v = early && early.early ? early : declare(sc, st.name, st, st.mode);
    v.early = false;
    // int x = …, or a whole value without a type (x = 5): an int variable (array.from(x, …) — an array<int>)
    v.int = st.type ? intType(st.type) : intNode(st.value, sc);
    // array<int> a = array.from(…) / int[] a = …: the array keeps whole numbers
    if (intArrayType(st.type)) {
      const made = value;
      value = (f) => {
        const x = made(f);
        if (x instanceof PArray && x.type === 'float') x.type = 'int';
        return x;
      };
    }
    const slot = v.slot;
    const cap = v.cap;
    if (st.mode) {
      return (f) => {
        let x = f.s[slot];
        if (x === undefined) {
          x = value(f);
          if (x === undefined) x = NaN;
          f.s[slot] = x;
        }
        if (cap) ringPush(f, slot, cap, x);
        return x;
      };
    }
    if (cap) {
      return (f) => {
        const x = value(f);
        f.s[slot] = x;
        ringPush(f, slot, cap, x);
        return x;
      };
    }
    return (f) => {
      const x = value(f);
      f.s[slot] = x;
      return x;
    };
  }
  function tuple(st, sc) {
    let value;
    try {
      value = cx(st.value, sc);
    } catch (e) {
      for (const n of st.names) if (n.name !== '_' && !sc.vars.has(n.name)) declare(sc, n.name, n, st.mode);
      throw e;
    }
    const vars = st.names.map((n) => (n.name === '_' ? null : declare(sc, n.name, n, st.mode)));
    const want = st.names.length;
    const none = new Array(want).fill(NaN);
    return (f) => {
      let t = value(f);
      // na — an `if` that gives a tuple did not run its block: every name gets na
      if (!Array.isArray(t)) {
        if (!isNa(t)) throw fail('E_NOT_TUPLE', st);
        t = none;
      }
      // More parts than names: the first ones, as the language takes them; fewer — an error
      if (t.length < want) throw fail('E_TUPLE', st, { count: t.length, want });
      for (let k = 0; k < want; k++) {
        const v = vars[k];
        if (!v) continue;
        let x = t[k];
        if (st.mode && f.s[v.slot] !== undefined) x = f.s[v.slot];
        f.s[v.slot] = x;
        if (v.cap) ringPush(f, v.slot, v.cap, x);
      }
      return t;
    };
  }
  function assignment(st, sc) {
    const op = st.op;
    const value = cx(st.value, sc);
    const combine = op === ':=' ? null : op[0];
    if (st.target.t === 'member') {
      const obj = cx(st.target.obj, sc);
      const name = st.target.name;
      return (f) => {
        const o = obj(f);
        if (!(o instanceof PObj)) {
          if (isNa(o)) throw fail('E_NA_OBJECT', st.target);
          throw fail('E_FIELD', st.target, { name: typeof o, field: name });
        }
        const k = o.def.index.get(name);
        if (k === undefined) throw fail('E_FIELD', st.target, { name: o.def.name, field: name });
        const x = combine ? arith(combine, o.v[k], value(f)) : value(f);
        o.v[k] = x;
        return x;
      };
    }
    const name = st.target.name;
    const v = sc.find(name);
    if (!v) {
      if (VARS.has(name)) throw fail('E_GLOBAL_ASSIGN', st.target, { name });
      throw fail('E_UNDECLARED', st.target, { name });
    }
    if (v.fx !== sc.fx) throw fail('E_GLOBAL_ASSIGN', st.target, { name });
    const slot = v.slot;
    const cap = v.cap;
    return (f) => {
      const x = combine ? arith(combine, f.s[slot], value(f)) : value(f);
      f.s[slot] = x;
      if (cap) {
        const r = f.r[slot];
        if (r) r.set(x);
      }
      return x;
    };
  }
  function switching(st, sc) {
    const subject = st.subject ? cx(st.subject, sc) : null;
    const whens = st.cases.map((c) => (c.when ? cx(c.when, sc) : null));
    const head = cost + 1;
    const cases = st.cases.map((c, k) => ({ when: whens[k], body: block(c.body, new Scope(sc, sc.fx, 'block')) }));
    const dflt = cases.find((c) => !c.when);
    return paid(head, st, (f) => {
      const s = subject ? subject(f) : undefined;
      for (const c of cases) {
        if (!c.when) continue;
        const w = c.when(f);
        if (subject ? eq(s, w) : truthy(w)) return c.body(f);
      }
      return dflt ? dflt.body(f) : NaN;
    });
  }
  const loopCount = (st) => fail('E_LOOP_COUNT', st, { max: LIMITS.loop });
  function forLoop(st, sc) {
    const from = cx(st.from, sc);
    const to = cx(st.to, sc);
    const by = st.by ? cx(st.by, sc) : null;
    const inner = new Scope(sc, sc.fx, 'loop');
    const counter = declare(inner, st.name, st.nameAt, '');
    const body = block(st.body, inner);
    const slot = counter.slot;
    const cap = counter.cap;
    const head = cost + 1;
    return (f) => {
      const rt = f.rt;
      rt.ops += head;
      const a = num(from(f));
      const b = num(to(f));
      const step = by ? Math.abs(num(by(f))) : 1;
      if (a !== a || b !== b || step !== step) return NaN;
      if (step === 0) throw fail('E_RUNTIME', st, { text: 'The step of a for loop cannot be 0' });
      const dir = a <= b ? step : -step;
      let v = NaN;
      let count = 0;
      let end = b;
      // Version 6 works the end out again before every iteration (a loop over an array that shrinks), version 5 — once
      for (let x = a; dir > 0 ? x <= end : x >= end; x += dir, end = v6 ? num(to(f)) : end) {
        if (++count > LIMITS.loop) throw loopCount(st);
        if (++rt.ops > rt.budget) throw fail('E_BUDGET', st);
        f.s[slot] = x;
        if (cap) ringPush(f, slot, cap, x);
        v = body(f);
        if (rt.jump) {
          const j = rt.jump;
          rt.jump = 0;
          if (j === BREAK) break;
        }
      }
      return v;
    };
  }
  function forIn(st, sc) {
    const src = cx(st.src, sc);
    const inner = new Scope(sc, sc.fx, 'loop');
    const vars = st.names.map((n) => declare(inner, n.name, n, ''));
    const body = block(st.body, inner);
    const head = cost + 1;
    const pair = vars.length === 2;
    return (f) => {
      const rt = f.rt;
      rt.ops += head;
      const c = src(f);
      let v = NaN;
      const step = (a, b) => {
        if (++rt.ops > rt.budget) throw fail('E_BUDGET', st);
        if (pair) {
          f.s[vars[0].slot] = a;
          f.s[vars[1].slot] = b;
        } else f.s[vars[0].slot] = b;
        v = body(f);
        if (rt.jump) {
          const j = rt.jump;
          rt.jump = 0;
          return j === BREAK;
        }
        return false;
      };
      if (c instanceof PArray) {
        const a = c.a;
        for (let k = 0; k < a.length; k++) if (step(k, a[k])) break;
      } else if (c instanceof PMap) {
        for (const [k, x] of [...c.m]) if (step(k, x)) break;
      } else if (c instanceof PMatrix) {
        // A matrix goes row by row, each row an array
        for (let k = 0; k < c.r; k++) {
          rt.ops += c.c;
          if (step(k, new PArray(c.type, c.a.slice(k * c.c, (k + 1) * c.c)))) break;
        }
      } else if (!isNa(c)) throw fail('E_ARG_TYPE', st.src, { name: 'for … in', arg: 'collection' });
      return v;
    };
  }
  function whileLoop(st, sc) {
    const cond = cx(st.cond, sc);
    const body = block(st.body, new Scope(sc, sc.fx, 'loop'));
    const head = cost + 1;
    return (f) => {
      const rt = f.rt;
      let v = NaN;
      let count = 0;
      for (;;) {
        rt.ops += head;
        if (rt.ops > rt.budget) throw fail('E_BUDGET', st);
        if (!truthy(cond(f))) break;
        if (++count > LIMITS.loop) throw loopCount(st);
        v = body(f);
        if (rt.jump) {
          const j = rt.jump;
          rt.jump = 0;
          if (j === BREAK) break;
        }
      }
      return v;
    };
  }

  // ------------------------------------------------------------ functions, types, enums
  // A function sees its parameters, its own names and the global names declared above it
  function compileFunction(def, sc) {
    if (def.compiled) return;
    def.compiled = true;
    const outer = new Scope(null, sc.fx, 'outer');
    for (let s = sc; s; s = s.parent) for (const [k, v] of s.vars) if (!outer.vars.has(k)) outer.vars.set(k, v);
    outer.local = false;
    const fx = new Fx(def.name, false);
    const fsc = new Scope(outer, fx, 'fn');
    const saved = current;
    current = def;
    def.fx = fx;
    def.pslots = [];
    def.pcaps = [];
    def.defaults = [];
    try {
      for (const p of def.params) {
        checkType(p.type);
        const v = declare(fsc, p.name, p, '');
        def.pslots.push(v.slot);
        def.pcaps.push(v.cap);
        def.defaults.push(p.def ? cx(p.def, fsc) : null);
      }
      def.run = block(def.node.body, fsc);
    } finally {
      current = saved;
    }
  }
  function defineType(st, sc) {
    if (types.has(st.name) || BUILTIN_TYPES.has(st.name)) throw fail('E_REDECLARED', st, { name: st.name });
    const t = { name: st.name, fields: [], index: new Map() };
    types.set(st.name, t);
    st.fields.forEach((fl, k) => {
      checkType(fl.type);
      t.index.set(fl.name, k);
      const blank = fl.type && fl.type.name === 'bool' ? false : NaN;
      let def = null;
      if (fl.def) {
        const c = constOf(fl.def);
        if (c !== undefined) def = () => c;
        else {
          // float o = open: a formula of the field, worked out when an object is made — over the global names
          // declared above the type, in the frame of the script
          const g = cx(fl.def, sc);
          def = (f) => g(f.root);
        }
      }
      t.fields.push({ name: fl.name, def, blank });
    });
  }
  function defineEnum(st) {
    if (enums.has(st.name)) throw fail('E_REDECLARED', st, { name: st.name });
    const m = new Map();
    for (const x of st.members) m.set(x.name, new PEnum(st.name, x.name, x.title));
    enums.set(st.name, m);
  }

  // ------------------------------------------------------------ the script
  const rootFx = new Fx('', true);
  const rootScope = new Scope(null, rootFx, 'root');
  let main = () => NaN;
  // The statements of the script one by one: a run over the bars of another symbol takes only those its requests need
  const steps = [];
  try {
    main = block(body, rootScope, steps);
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    report(e);
  }
  // Functions defined but never reached by the walk above (after an error) are compiled for their own errors
  for (const list of [...fns.values(), ...methods.values()]) {
    for (const def of list) {
      if (def.compiled || errors.length) continue;
      try {
        compileFunction(def, rootScope);
      } catch (e) {
        if (!(e instanceof ScriptError)) throw e;
        report(e);
      }
    }
  }
  // No recursion: a function may not reach itself through the functions it calls; the chain is capped
  if (!errors.length) {
    const depth = new Map();
    const state = new Map();
    const visit = (def, trail) => {
      if (state.get(def) === 1) throw fail('E_RECURSION', def.node, { name: def.name });
      if (state.get(def) === 2) return depth.get(def);
      state.set(def, 1);
      let d = 1;
      for (const next of def.calls) d = Math.max(d, 1 + visit(next, trail + 1));
      state.set(def, 2);
      depth.set(def, d);
      if (d > LIMITS.calls) throw fail('E_CALL_DEPTH', def.node, { max: LIMITS.calls });
      return d;
    };
    try {
      for (const list of [...fns.values(), ...methods.values()]) for (const def of list) visit(def, 0);
    } catch (e) {
      if (!(e instanceof ScriptError)) throw e;
      report(e);
    }
  }
  if (errors.length) return null;
  const o = cc.outputs;
  const drawn = o.plots.length + o.hlines.length + o.markers.length + o.fills.length + o.backgrounds.length + o.barcolors.length + o.candles.length + o.alerts.length + o.calls.length;
  // A strategy may draw nothing: its trades are its output
  if (!drawn && !drew && !cc.draws && cc.meta.kind !== 'library' && cc.meta.kind !== 'strategy') {
    report(fail('E_NO_DRAW', { line: 1, col: 1 }));
    return null;
  }
  return { meta: cc.meta, inputs: cc.inputs, outputs: cc.outputs, root: rootFx, main, steps, body, version };
}
