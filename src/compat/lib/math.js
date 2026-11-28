// Fire Charts — Pine Script compatible mode: math.* and str.*. Numbers as text
// follow the two formatters of the language (numfmt.js), regular expressions
// run on our own linear matcher (regex.js). docs/COMPAT.md, "Built-ins" and "Texts".
import { def, defConst } from '../registry.js';
import { fail } from '../errors.js';
import { num, int, isNa, finite, textOf, PArray, checkSize, spend } from '../values.js';
import { defaultText, maskText, javaDouble, tickDecimals, toTicks, volumeText } from '../numfmt.js';
import { regexMatch, RegexError } from '../regex.js';
import { formatTime, zoneRec } from './time.js';

// ---------------------------------------------------------------- math
const m1 = (name, f) => def(`math.${name}`, 'number', (rt, st, [x]) => finite(f(num(x))));
m1('abs', Math.abs);
m1('ceil', Math.ceil);
m1('floor', Math.floor);
m1('sqrt', Math.sqrt);
m1('exp', Math.exp);
m1('log', (x) => (x > 0 ? Math.log(x) : NaN));
m1('log10', (x) => (x > 0 ? Math.log10(x) : NaN));
m1('sign', (x) => (x > 0 ? 1 : x < 0 ? -1 : x === 0 ? 0 : NaN));
m1('sin', Math.sin);
m1('cos', Math.cos);
m1('tan', Math.tan);
m1('asin', Math.asin);
m1('acos', Math.acos);
m1('atan', Math.atan);
m1('todegrees', (x) => (x * 180) / Math.PI);
m1('toradians', (x) => (x * Math.PI) / 180);
// Half away from zero; a tie is decided with the tolerance of the language (1e-10 short of it still goes up)
const halfUp = (m) => {
  const whole = Math.floor(m);
  return m - whole - 0.5 >= -1e-10 ? whole + 1 : whole;
};
/**
 * math.round: without a precision, or with one of zero or less — to a whole
 * number; with a precision — the fraction alone is rounded to that many places
 * (above 16 — as 16). Ties go away from zero.
 */
export function roundTo(x, p) {
  if (x !== x || x - x !== 0) return NaN;
  const neg = x < 0;
  const m = neg ? -x : x;
  let r;
  if (p === undefined || p !== p || p <= 0) {
    if (m >= 2 ** 52) return x;
    const whole = Math.floor(m);
    r = m - whole >= 0.5 ? whole + 1 : whole;
  } else {
    const scale = 1 / Math.pow(10, -Math.min(p, 16));
    const frac = m % 1;
    r = m - frac + halfUp(frac * scale) / scale;
  }
  return neg ? 0 - r : r;
}
def('math.round', 'number, precision?', (rt, st, [x, p]) => roundTo(num(x), p === undefined ? undefined : num(p)));
def('math.round_to_mintick', 'number', (rt, st, [x]) => {
  const v = num(x);
  const t = rt.sym.mintick;
  if (v !== v || !(t > 0)) return v;
  // on the grid of ticks: the price scale is whole, so the count is |x| × scale
  const scale = Math.round(1 / t);
  const units = halfUp(Math.abs(v) * (Math.abs(scale * t - 1) < 1e-9 ? scale : 1 / t));
  const out = Math.abs(scale * t - 1) < 1e-9 ? units / scale : units * t;
  return v < 0 ? -out : out;
});
def('math.pow', 'base, exponent', (rt, st, [a, b]) => {
  const x = num(a);
  const y = num(b);
  return finite(y === 2 ? x * x : Math.pow(x, y));
});
const extreme = (better) => (rt, st, list) => {
  let best = NaN;
  for (const x of list) {
    if (x === undefined) continue;
    const v = num(x);
    if (v !== v) return NaN;
    if (best !== best || better(v, best)) best = v;
  }
  return best;
};
def('math.max', 'number0, number1, ...more', extreme((a, b) => a > b));
def('math.min', 'number0, number1, ...more', extreme((a, b) => a < b));
// Two numbers are added plainly, three and more — with a compensated sum, as the language does
def('math.avg', 'number0, number1, ...more', (rt, st, list) => {
  const xs = list.filter((x) => x !== undefined).map(num);
  if (!xs.length || xs.some((v) => v !== v)) return NaN;
  if (xs.length <= 2) return xs.reduce((a, b) => a + b, 0) / xs.length;
  let s = 0;
  let c = 0;
  for (const v of xs) {
    const y = v - c;
    const t = s + y;
    c = t - s - y;
    s = t;
  }
  return (s - c) / xs.length;
});
// A repeatable random number per place of the call (mulberry32)
def('math.random', 'min?, max?, seed?', (rt, st, [lo, hi, seed]) => {
  if (st.s === undefined) st.s = (seed === undefined ? 20261127 : int(seed)) >>> 0;
  st.s = (st.s + 0x6d2b79f5) >>> 0;
  let t = st.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  const a = lo === undefined ? 0 : num(lo);
  const b = hi === undefined ? 1 : num(hi);
  return a + r * (b - a);
}, { state: true });
defConst('math.pi', Math.PI);
defConst('math.e', Math.E);
defConst('math.phi', (1 + Math.sqrt(5)) / 2);
defConst('math.rphi', (Math.sqrt(5) - 1) / 2);

// ---------------------------------------------------------------- texts
// A text argument: na is the empty text
const S = (x) => (typeof x === 'string' ? x : isNa(x) ? '' : textOf(x));
// The work of a search or a replacement in a text: one unit per 16 characters of a short one (indexOf and
// slice are native and fast — a list of 40 symbols cut one by one on every bar was 70% of a scanner's
// budget), one per character past 4096 (a long text is copied)
export const textCost = (n) => (n <= 4096 ? 1 + (n >> 4) : n);
const runtime = (node, text) => fail('E_RUNTIME', node, { text });

/** str.tostring(value, format): the chart formatter of the language. */
export function formatValue(rt, v, format) {
  if (v instanceof PArray) return `[${v.a.map((x) => formatValue(rt, x, format)).join(', ')}]`;
  if (typeof v !== 'number') return textOf(v);
  if (format === undefined || isNa(format) || format === 'inherit' || format === '') return defaultText(v);
  if (format === 'mintick' || format === 'price') {
    if (v !== v || v - v !== 0) return format === 'mintick' && v - v !== 0 && v === v ? (v > 0 ? 'Infinity' : '-Infinity') : 'NaN';
    const d = tickDecimals(rt.sym.mintick);
    return maskText(toTicks(v + 0, rt.sym.mintick), d ? `0.${'0'.repeat(d)}` : '0');
  }
  // the chart formatter does not scale a percent: 0.5 is "0.50%"
  if (format === 'percent') return v === v && v - v === 0 ? `${maskText(v, '0.00')}%` : 'NaN%';
  if (format === 'volume') return volumeText(v);
  if (typeof format === 'string') return maskText(v + 0, format, false);
  return defaultText(v);
}
def('str.tostring', 'value, format?', (rt, st, [v, f]) => formatValue(rt, v, f));
def('str.tonumber', 'string', (rt, st, [s]) => {
  const t = S(s).trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return finite(Number(t));
});
// The named styles of a date and a time in str.format (as Java's MessageFormat prints them in English); a pattern — the letters of str.format_time (lib/time.js)
const DATE_STYLES = { 'date,': 'MMM d, yyyy', 'date,short': 'M/d/yy', 'date,medium': 'MMM d, yyyy', 'date,long': 'MMMM d, yyyy', 'date,full': 'EEEE, MMMM d, yyyy', 'time,': 'h:mm:ss a', 'time,short': 'h:mm a', 'time,medium': 'h:mm:ss a', 'time,long': 'h:mm:ss a z', 'time,full': 'h:mm:ss a z' };

// ---------------------------------------------------------------- str.format: message patterns
// "{0}", "{1,number,#.##}", "{0,number,percent}"; text in '…' is kept as it is, '' is a quote
const patterns = new Map();
function parseMessage(src, node) {
  let parts = patterns.get(src);
  if (parts) return parts;
  parts = [];
  let raw = '';
  let seg = null; // [index, type, style] of the placeholder being read
  let part = 0;
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (!seg) {
      if (ch === "'") {
        if (src[i + 1] === "'") {
          raw += "'";
          i++;
        } else quoted = !quoted;
      } else if (ch === '{' && !quoted) {
        if (raw) parts.push(raw);
        raw = '';
        seg = ['', '', ''];
        part = 0;
      } else raw += ch;
      continue;
    }
    if (quoted) {
      seg[part] += ch;
      if (ch === "'") quoted = false;
    } else if (ch === ',') {
      if (part < 2) part++;
      else seg[part] += ch;
    } else if (ch === '{') {
      depth++;
      seg[part] += ch;
    } else if (ch === '}') {
      if (depth) {
        depth--;
        seg[part] += ch;
      } else {
        parts.push(seg);
        seg = null;
      }
    } else if (ch === "'") {
      quoted = true;
      seg[part] += ch;
    } else if (!(ch === ' ' && part === 1 && !seg[1])) seg[part] += ch;
  }
  if (seg && !depth) throw runtime(node, `str.format(): the pattern "${src.slice(0, 80)}" has a "{" that is not closed`);
  if (raw) parts.push(raw);
  if (patterns.size > 64) patterns.clear();
  patterns.set(src, parts);
  return parts;
}
// A value without a number style: the message formatter's default '#,##0.###'
function messageValue(v) {
  if (v instanceof PArray) {
    const t = v.type;
    // An int array prints whole numbers without a fraction; a value that is not whole (the kind was guessed by the
    // form of the script, compiler.js intNode) keeps it — a number is never shown cut
    return `[${v.a.map((x) => (typeof x === 'string' ? x : typeof x === 'boolean' ? String(x) : isNa(x) ? 'NaN' : typeof x === 'number' ? (t === 'int' && Number.isInteger(x) ? String(x) : javaDouble(x)) : textOf(x))).join(', ')}]`;
  }
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return v === v ? maskText(v, '#,##0.###', true) : 'NaN';
  return isNa(v) ? 'NaN' : textOf(v);
}
function messageNumber(rt, v, style) {
  const key = style.trim().toLowerCase();
  if (v !== v) return 'NaN';
  switch (key) {
    case '':
      return maskText(v, '#,##0.###', true);
    case 'integer':
      return maskText(v, '#,##0', true);
    case 'percent':
      return `${maskText(v * 100, '#,##0', true)}%`;
    case 'currency':
    case 'price':
      return v - v !== 0 ? `${v < 0 ? '-$' : '$'}∞` : `${v < 0 ? '-' : ''}$${maskText(Math.abs(v), '#,##0.00', false)}`;
    case 'mintick': {
      const t = rt.sym.mintick;
      const d = tickDecimals(t);
      // round half to even on the grid of ticks
      const q = v / t;
      const f = Math.floor(q);
      const r = q - f > 0.5 || (q - f === 0.5 && f % 2 !== 0) ? f + 1 : f;
      return maskText(r * t, d ? `#.${'#'.repeat(d)}` : '#', true);
    }
    case 'volume': {
      const a = Math.abs(v);
      if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
      if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
      if (a >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
      return String(Math.trunc(v));
    }
    case 'inherit':
      return maskText(v, '#,##0.###', true);
    default:
      return maskText(v, style, true);
  }
}
def('str.format', 'formatString, ...args', (rt, st, [fmt, ...args], node) => {
  const src = S(fmt);
  spend(rt, src.length + args.length, node);
  let out = '';
  for (const p of parseMessage(src, node)) {
    if (typeof p === 'string') {
      out += p;
      continue;
    }
    const [index, type, style] = p;
    if (!/^\+?\d+$/.test(index)) throw runtime(node, `str.format(): "{${index}}" is not a number of an argument`);
    const k = Number(index);
    if (k >= args.length || args[k] === undefined) {
      // an index without an argument is printed as it is
      out += `{${k}}`;
      continue;
    }
    const v = args[k];
    if (isNa(v) && !(v instanceof PArray)) out += 'NaN';
    else if (/^(date|time)$/i.test(type.trim()) && typeof v === 'number') {
      // {0,date,…} / {0,time,…}: a named style or the letters of str.format_time, in the zone of the exchange
      const kind = type.trim().toLowerCase();
      out += formatTime(v, DATE_STYLES[`${kind},${style.trim().toLowerCase()}`] || style.trim() || DATE_STYLES[`${kind},`], zoneRec(rt.tz) || zoneRec('UTC'));
    } else if (type.trim().toLowerCase() !== 'number') out += messageValue(v);
    else out += messageNumber(rt, num(v), style);
  }
  return out;
});
// str.format_time() — lib/time.js
def('str.length', 'string', (rt, st, [s]) => S(s).length);
def('str.contains', 'source, str', (rt, st, [a, b]) => S(a).includes(S(b)));
def('str.startswith', 'source, str', (rt, st, [a, b]) => S(a).startsWith(S(b)));
def('str.endswith', 'source, str', (rt, st, [a, b]) => S(a).endsWith(S(b)));
def('str.pos', 'source, str', (rt, st, [a, b]) => {
  const k = S(a).indexOf(S(b));
  return k < 0 ? NaN : k;
});
def('str.substring', 'source, begin_pos, end_pos?', (rt, st, [s, b, e], node) => {
  const t = S(s);
  // na begin — 0, na end — the end of the text
  const from = isNa(b) ? 0 : int(b);
  if (from < 0) throw runtime(node, `str.substring(): "begin_pos" (${from}) must be >= 0`);
  const to = e === undefined || isNa(e) ? t.length : int(e);
  if (to < from) throw runtime(node, `str.substring(): "end_pos" (${to}) must be >= "begin_pos" (${from})`);
  return t.slice(from, to);
});
def('str.replace', 'source, target, replacement, occurrence?', (rt, st, [s, t, r, occ], node) => {
  const src = S(s);
  const what = S(t);
  const n = occ === undefined || isNa(occ) ? 0 : int(occ);
  if (n < 0) return src;
  // an empty target is a place: the replacement goes in at the n-th character
  if (!what) {
    const at = Math.min(n, src.length);
    return src.slice(0, at) + S(r) + src.slice(at);
  }
  spend(rt, textCost(src.length), node);
  // occurrences may overlap: "aa" is at 0 and at 1 in "aaa"
  let k = -1;
  for (let i = 0; i <= n; i++) {
    k = src.indexOf(what, k + 1);
    if (k < 0) return src;
  }
  return src.slice(0, k) + S(r) + src.slice(k + what.length);
});
def('str.replace_all', 'source, target, replacement', (rt, st, [s, t, r], node) => {
  const what = S(t);
  const src = S(s);
  // an empty target goes character by character
  spend(rt, what ? textCost(src.length) : src.length, node);
  if (!what) {
    // an empty target: the replacement between all the characters and at both ends
    checkSize(src.length + 1, node);
    return S(r) + Array.from(src).join(S(r)) + (src ? S(r) : '');
  }
  return src.split(what).join(S(r));
});
def('str.lower', 'source', (rt, st, [s]) => S(s).toLowerCase());
def('str.upper', 'source', (rt, st, [s]) => S(s).toUpperCase());
def('str.trim', 'source', (rt, st, [s]) => S(s).trim());
def('str.split', 'string, separator', (rt, st, [s, sep], node) => {
  const src = S(s);
  const by = S(sep);
  // an empty separator: the characters, one by one ("" gives one empty piece)
  const parts = by ? src.split(by) : src ? Array.from(src) : [''];
  checkSize(parts.length, node);
  spend(rt, parts.length, node);
  return new PArray('string', parts);
});
def('str.repeat', 'source, repeat, separator?', (rt, st, [s, n, sep], node) => {
  if (isNa(s) || isNa(n)) return '';
  const k = int(n);
  if (!(k > 0)) return '';
  const piece = S(s);
  const join = sep === undefined ? '' : S(sep);
  if ((piece.length + join.length) * k > 1000000) spend(rt, Infinity, node);
  spend(rt, k, node);
  return Array.from({ length: k }, () => piece).join(join);
});
// The first part of the text that the pattern matches, or ""; the pattern runs on our linear matcher
def('str.match', 'source, regex', (rt, st, [s, re], node) => {
  try {
    return regexMatch(S(re), S(s), (k) => spend(rt, k, node));
  } catch (e) {
    if (e instanceof RegexError) throw runtime(node, `str.match(): ${e.message}`);
    throw e;
  }
});
