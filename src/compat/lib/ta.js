// Fire Charts — Pine Script compatible mode: ta.* and math.sum. Every call
// place keeps its own memory (state), as the language requires. The formulas,
// the order of the operations and the handling of na follow the language
// (docs/COMPAT.md, "ta.*"):
//   - sums and averages (math.sum, sma, stdev, variance, correlation, cog,
//     median, mode) work on the last `length` values that are not na: an na
//     is skipped, the warm-up lasts until there are `length` of them; the sum
//     is a compensated rolling sum (the low bits do not drift);
//   - ema and rma start from the simple average of their first `length`
//     values, return na on an na bar and keep their state;
//   - wma, linreg, alma, swma, percentile_*, percentrank and change count
//     bars: an na in the window gives na;
//   - highest, lowest (and pivots built on them) keep a window addressed by
//     the bar of the chart; an na resets it; the warm-up is `length - 1` bars
//     of the chart;
//   - the comparisons that the language makes with its tolerance (1e-10) —
//     rising, falling, cmo, mfi, dmi, sar, the rank of percentrank — make it
//     here too.
import { def, defBar } from '../registry.js';
import { fail, LIMITS } from '../errors.js';
import { Window, PArray, num, int, truthy, spend } from '../values.js';
import { barDays } from './time.js';

// The tolerance of the language's comparisons
export const EPS = 1e-10;
const S = { state: true };
const sub = (st, key) => st[key] || (st[key] = {});
const mod = (a, m) => ((a % m) + m) % m;
// A finite number or na: the language has no infinities (1 / 0 is na)
const fin = (x) => (x - x === 0 ? x : NaN);
const div = (a, b) => fin(a / b);

/** A length argument: an integer ≥ min (na stays na: the result is na). */
export function len(v, node, name = 'length', min = 1) {
  const k = int(v);
  if (k !== k) return NaN;
  if (!(k >= min)) throw fail('E_RUNTIME', node, { text: `Invalid value of the "${name}" argument (${k}) in the ta function: it must be ${min ? '> 0' : '>= 0'}` });
  if (k > LIMITS.length) throw fail('E_RUNTIME', node, { text: `The "${name}" argument (${k}) is larger than ${LIMITS.length}` });
  return k;
}
// The history of one argument at one call place: the newest value is get(0)
function hist(st, v, need, key = 'h') {
  const w = st[key] || (st[key] = new Window());
  w.ensure(need);
  w.push(v);
  return w;
}

// ---------------------------------------------------------------- the rolling sum
// One compensated add (the error of every add is kept in c, the sum is s + c)
function addTo(st, v) {
  const s = st.s;
  const t = s + v;
  st.c += Math.abs(s) >= Math.abs(v) ? s - t + v : v - t + s;
  st.s = t;
}
/**
 * The sum of the last n values that are not na, or na while there are fewer.
 * An na bar that does not move the window returns the sum as it stands. A
 * length that changes drops or takes back the values around the window one by
 * one, as the language does.
 */
export function rollSum(rt, st, v, n, node) {
  if (st.s === undefined) {
    st.s = 0;
    st.c = 0;
    st.width = 0;
    st.w = new Window();
  }
  const w = st.w;
  const na = v !== v;
  const seen = w.n + (na ? 0 : 1);
  const prevW = st.width;
  const newW = Math.min(n, seen);
  if (na && prevW === newW) return newW >= n ? st.s + st.c : NaN;
  w.ensure(Math.max(n, prevW) + 2);
  if (!na) w.push(v);
  const shift = na ? 0 : 1;
  if (prevW + shift > newW) {
    // the window got shorter: the values that leave, oldest first
    const top = prevW - 1 + shift;
    if (top > newW) {
      spend(rt, top - newW, node);
      for (let k = top; k > newW; k--) addTo(st, -w.get(k));
    }
  } else if (newW > prevW + shift || (newW < seen && !na)) {
    // the window got longer: the values it takes back, newest first
    const top = na ? newW : newW < seen ? newW + 1 : seen;
    spend(rt, Math.max(0, top - prevW - shift), node);
    for (let k = prevW + shift; k < top; k++) addTo(st, w.get(k));
  }
  if (newW < seen && (shift || prevW > newW)) addTo(st, -w.get(newW));
  if (!na) addTo(st, v);
  st.width = newW;
  return newW >= n ? st.s + st.c : NaN;
}
export const smaStep = (rt, st, v, n, node) => rollSum(rt, st, v, n, node) / n;

// ema (wilder = false) and rma (wilder = true): seeded with the average of the first n values
export function smooth(rt, st, v, n, node, wilder) {
  if (n === 1) return v;
  if (v !== v) return NaN;
  const last = st.last;
  if (last === undefined || last !== last) {
    st.last = smaStep(rt, sub(st, 'm'), v, n, node);
    return st.last;
  }
  st.last = wilder ? (last * (n - 1) + v) / n : last + (2 / (n + 1)) * (v - last);
  return st.last;
}
export const emaStep = (rt, st, v, n, node) => smooth(rt, st, v, n, node, false);
export const rmaStep = (rt, st, v, n, node) => smooth(rt, st, v, n, node, true);

// wma: the window of the last n bars, an na bar carries the previous value on and returns na
function wmaStep(rt, st, v, n, node) {
  if (v === v) {
    st.cnt = (st.cnt || 0) + 1;
    st.last = v;
  }
  const w = hist(st, st.last === undefined ? NaN : st.last, n);
  if (v !== v || !(st.cnt >= n)) return NaN;
  spend(rt, n, node);
  let sum = 0;
  for (let k = n - 1, weight = 1; k >= 0; k--, weight++) sum += w.get(k) * weight;
  return sum / ((n * (n + 1)) / 2);
}

// ---------------------------------------------------------------- a window by the bar of the chart
// A slot per bar (bar % capacity), written only on the bars the call runs: a bar
// that skipped the call leaves the value of a whole capacity earlier there, a
// never written slot holds 0 — as in the language. The capacity grows with the length.
class BarRing {
  constructor() {
    this.cap = 0;
    this.b = null;
  }
  fit(n, bi) {
    if (n < this.cap) return;
    const cap = n + 1;
    const next = new Float64Array(cap);
    for (let j = 0; j < this.cap; j++) next[mod(bi - 1 - mod(bi - 1 - j, this.cap), cap)] = this.b[j];
    this.b = next;
    this.cap = cap;
  }
  put(bar, v) {
    this.b[mod(bar, this.cap)] = v;
  }
  at(bar) {
    return this.b[mod(bar, this.cap)];
  }
}

// highest (up) or lowest of the window; st.at — how many bars back it is.
// Equal values: the oldest one, or the newest with `newest` (pivots).
function extremeStep(rt, st, v, n, up, newest, node) {
  const bi = rt.i;
  if (!st.r) {
    st.r = new BarRing();
    st.lastBar = -1;
    st.kept = NaN;
    st.age = 0;
    st.avail = 0;
    st.prevLen = 0;
  }
  const r = st.r;
  r.fit(n, bi);
  const gap = bi - st.lastBar;
  if (st.lastBar >= 0 && gap > 0) {
    st.age += gap;
    st.avail = Math.min(st.avail + gap, r.cap - 1);
  }
  st.lastBar = bi;
  r.put(bi, v);
  if (v !== v) {
    // na starts the window over
    st.kept = NaN;
    st.age = 0;
    st.avail = 0;
    st.prevLen = n;
    st.at = bi < n - 1 ? NaN : 0;
    return NaN;
  }
  const kept = st.kept;
  if (kept !== kept || (up ? v > kept : v < kept) || (newest && kept === v)) {
    st.kept = v;
    st.age = 0;
  }
  const grown = n > st.prevLen;
  st.prevLen = n;
  if (st.age >= n || grown) {
    st.kept = v;
    st.age = 0;
    const reach = st.avail >= n ? n : st.avail + 1;
    spend(rt, reach, node);
    for (let k = 1; k < reach; k++) {
      const s = r.at(bi - k);
      if (s !== s) break; // the window started over there
      if (up ? s > st.kept : s < st.kept) {
        st.kept = s;
        st.age = k;
      } else if (!newest && s === st.kept) st.age = k;
    }
  }
  if (bi < n - 1) {
    st.at = NaN;
    return NaN;
  }
  st.at = st.age;
  return st.kept;
}
// ta.highest(source, length), ta.highest(length) or ta.highest(length = n): the source by default
const srcLen = (a, dflt, node, name) => {
  const out = a[1] === undefined ? [dflt, a[0]] : a[0] === undefined ? [dflt, a[1]] : a;
  if (out[1] === undefined) throw fail('E_ARG_MISSING', node, { name, arg: 'length' });
  return out;
};

// ---------------------------------------------------------------- averages
def('ta.sma', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  return k === k ? smaStep(rt, st, num(x), k, node) : NaN;
}, S);
def('ta.ema', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  return k === k ? emaStep(rt, st, num(x), k, node) : NaN;
}, S);
def('ta.rma', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  return k === k ? rmaStep(rt, st, num(x), k, node) : NaN;
}, S);
def('ta.wma', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  return k === k ? wmaStep(rt, st, num(x), k, node) : NaN;
}, S);
def('ta.vwma', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const vol = rt.v[rt.i];
  return div(smaStep(rt, sub(st, 'a'), num(x) * vol, k, node), smaStep(rt, sub(st, 'b'), vol, k, node));
}, S);
def('ta.swma', 'source', (rt, st, [x]) => {
  const v = num(x);
  const w = hist(st, v, 4);
  if (v !== v) return NaN;
  return (v + 2 * w.get(1) + 2 * w.get(2) + w.get(3)) / 6;
}, S);
def('ta.hma', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const v = num(x);
  if (k !== k || v !== v) return NaN;
  const half = wmaStep(rt, sub(st, 'a'), v, Math.max(1, Math.floor(k / 2)), node);
  const whole = wmaStep(rt, sub(st, 'b'), v, k, node);
  if (half !== half || whole !== whole) return NaN;
  return wmaStep(rt, sub(st, 'c'), 2 * half - whole, Math.max(1, Math.floor(Math.sqrt(k))), node);
}, S);
def('ta.alma', 'series, length, offset?, sigma?, floor?', (rt, st, [x, n, off, sig, fl], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const v = num(x);
  const w = hist(st, v, k);
  if (v !== v) return NaN;
  const o = off === undefined ? 0.85 : num(off);
  const sg = sig === undefined ? 6 : num(sig);
  const floor = truthy(fl);
  // The weights: once per set of parameters, divided by their sum up front
  if (st.wk !== k || st.wo !== o || st.ws !== sg || st.wf !== floor) {
    spend(rt, k, node);
    const m = floor ? Math.floor(o * (k - 1)) : o * (k - 1);
    const s = k / sg;
    const wts = new Float64Array(k);
    let norm = 0;
    for (let i = 0; i < k; i++) {
      wts[i] = Math.exp((-1 * ((i - m) * (i - m))) / (2 * (s * s)));
      norm += wts[i];
    }
    for (let i = 0; i < k; i++) wts[i] /= norm;
    Object.assign(st, { wk: k, wo: o, ws: sg, wf: floor, wts });
  }
  spend(rt, k, node);
  let sum = 0;
  for (let i = 0; i < k; i++) sum += w.get(k - 1 - i) * st.wts[i];
  return sum;
}, S);
// The line of least squares over the window (oldest first, x = 1 … n), evaluated `offset` bars back from its end
function linFit(ys, n, offset) {
  let sx = 0;
  let sx2 = 0;
  for (let i = 1; i <= n; i++) {
    sx += i;
    sx2 += i * i;
  }
  const den = n * sx2 - sx * sx;
  let sy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const y = ys[i];
    if (y !== y) return NaN;
    sy += y;
    sxy += y * (i + 1);
  }
  const slope = (n * sxy - sx * sy) / den;
  const intercept = sy / n - (slope * sx) / n + slope;
  return intercept + slope * (n - 1 - offset);
}
def('ta.linreg', 'source, length, offset', (rt, st, [x, n, off], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const v = num(x);
  if (k === 1) return v;
  const bi = rt.i;
  const r = st.r || (st.r = new BarRing());
  r.fit(k, bi);
  r.put(bi, v);
  if (bi < k - 1) return NaN;
  spend(rt, 2 * k, node);
  const ys = new Float64Array(k);
  for (let i = 0; i < k; i++) ys[i] = r.at(bi - k + 1 + i);
  return linFit(ys, k, int(off) || 0);
}, S);

// ---------------------------------------------------------------- windows and history
def('ta.highest', 'source?, length?', (rt, st, a, node) => {
  const [x, n] = srcLen(a, rt.h[rt.i], node, 'ta.highest');
  const k = len(n, node);
  return k === k ? extremeStep(rt, st, num(x), k, true, false, node) : NaN;
}, S);
def('ta.lowest', 'source?, length?', (rt, st, a, node) => {
  const [x, n] = srcLen(a, rt.l[rt.i], node, 'ta.lowest');
  const k = len(n, node);
  return k === k ? extremeStep(rt, st, num(x), k, false, false, node) : NaN;
}, S);
const barsOf = (up) => (rt, st, a, node) => {
  const [x, n] = srcLen(a, up ? rt.h[rt.i] : rt.l[rt.i], node, up ? 'ta.highestbars' : 'ta.lowestbars');
  const k = len(n, node);
  if (k !== k) return NaN;
  extremeStep(rt, st, num(x), k, up, false, node);
  return st.at === 0 ? 0 : -st.at;
};
def('ta.highestbars', 'source?, length?', barsOf(true), S);
def('ta.lowestbars', 'source?, length?', barsOf(false), S);
def('ta.range', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const v = num(x);
  if (k !== k || v !== v) return NaN;
  return extremeStep(rt, sub(st, 'a'), v, k, true, false, node) - extremeStep(rt, sub(st, 'b'), v, k, false, false, node);
}, S);
def('ta.max', 'source', (rt, st, [x]) => {
  const v = num(x);
  if (v === v && !(st.m >= v)) st.m = v;
  return st.m === undefined ? NaN : st.m;
}, S);
def('ta.min', 'source', (rt, st, [x]) => {
  const v = num(x);
  if (v === v && !(st.m <= v)) st.m = v;
  return st.m === undefined ? NaN : st.m;
}, S);
// x and its value `k` calls back at this place
function back(rt, st, x, n, node) {
  const k = n === undefined ? 1 : len(n, node);
  if (k !== k) return NaN;
  if (k > LIMITS.history) throw fail('E_HISTORY', node, { back: k, max: LIMITS.history });
  st.calls = (st.calls || 0) + 1;
  return hist(st, x, k + 1).get(k);
}
def('ta.change', 'source, length?', (rt, st, [x, n], node) => {
  if (typeof x === 'boolean') {
    const prev = back(rt, st, x ? 1 : 0, n, node);
    const k = n === undefined ? 1 : int(n);
    // fewer bars than the length: false in version 6, na in version 5
    if (!(st.calls > k)) return rt.version === 5 ? NaN : false;
    return prev !== (x ? 1 : 0);
  }
  const v = num(x);
  const p = back(rt, st, v, n, node);
  return v - p;
}, S);
def('ta.mom', 'source, length', (rt, st, [x, n], node) => {
  const v = num(x);
  return v - back(rt, st, v, n, node);
}, S);
def('ta.roc', 'source, length', (rt, st, [x, n], node) => {
  const v = num(x);
  const p = back(rt, st, v, n, node);
  return div(100 * (v - p), p);
}, S);
// rising / falling: the value went up (down) on each of the last `length` steps, beyond the tolerance
const trend = (dir) => (rt, st, [x, n], node) => {
  const k = len(n, node);
  const v = num(x);
  const last = st.last;
  if (last === undefined || last !== last) {
    st.last = v;
    st.cnt = 0;
    return false;
  }
  st.cnt = dir * (v - last) > EPS ? st.cnt + 1 : 0;
  st.last = v;
  return k === k && st.cnt >= k;
};
def('ta.rising', 'source, length', trend(1), S);
def('ta.falling', 'source, length', trend(-1), S);
def('ta.cum', 'source', (rt, st, [x]) => {
  const v = num(x);
  if (v !== v) return NaN;
  st.s = (st.s || 0) + v;
  return st.s;
}, S);
def('math.sum', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  return k === k ? rollSum(rt, st, num(x), k, node) : NaN;
}, S);

// ---------------------------------------------------------------- dispersion
// Variance from the rolling sums of x and x²; never below zero
function variance(rt, st, v, n, biased, node) {
  const p = rollSum(rt, sub(st, 'p'), v, n, node);
  const q = rollSum(rt, sub(st, 'q'), v * v, n, node);
  if (p !== p || q !== q) return NaN;
  if (!biased && n === 1) return NaN;
  const m = p / n;
  const r = biased ? q / n - m * m : q / (n - 1) - (p * m) / (n - 1);
  return Math.max(0, r);
}
const isBiased = (b) => b === undefined || truthy(b);
def('ta.variance', 'source, length, biased?', (rt, st, [x, n, b], node) => {
  const k = len(n, node);
  return k === k ? variance(rt, st, num(x), k, isBiased(b), node) : NaN;
}, S);
def('ta.stdev', 'source, length, biased?', (rt, st, [x, n, b], node) => {
  const k = len(n, node);
  return k === k ? Math.sqrt(variance(rt, st, num(x), k, isBiased(b), node)) : NaN;
}, S);
// Mean absolute deviation from the mean of the window (the mean skips na, the deviations read the bars)
function devStep(rt, st, v, n, node) {
  const mean = smaStep(rt, sub(st, 'm'), v, n, node);
  const w = hist(st, v, n);
  if (n === 1) return [mean, 0];
  if (mean !== mean) return [NaN, NaN];
  spend(rt, n, node);
  let s = 0;
  for (let k = 0; k < n; k++) s += Math.abs(w.get(k) - mean);
  return [mean, s / n];
}
def('ta.dev', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  return k === k ? devStep(rt, st, num(x), k, node)[1] : NaN;
}, S);
def('ta.cci', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const v = num(x);
  const [mean, d] = devStep(rt, st, v, k, node);
  return div(v - mean, 0.015 * d);
}, S);
def('ta.correlation', 'source1, source2, length', (rt, st, [a, b, n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const x = num(a);
  const y = num(b);
  const sx = rollSum(rt, sub(st, 'x'), x, k, node);
  const sy = rollSum(rt, sub(st, 'y'), y, k, node);
  const sxy = rollSum(rt, sub(st, 'xy'), x * y, k, node);
  const sx2 = rollSum(rt, sub(st, 'xx'), x * x, k, node);
  const sy2 = rollSum(rt, sub(st, 'yy'), y * y, k, node);
  if (sx !== sx || sy !== sy || sxy !== sxy || sx2 !== sx2 || sy2 !== sy2) return NaN;
  const mx = sx / k;
  const my = sy / k;
  const cov = sxy / k - mx * my;
  if (cov >= -EPS && cov <= EPS) return 0;
  const vp = Math.max(0, sx2 / k - mx * mx) * Math.max(0, sy2 / k - my * my);
  return vp === 0 ? NaN : cov / Math.sqrt(vp);
}, S);
// The last n values that are not na (newest first), or null while there are fewer
function lastValid(st, v, n) {
  const w = st.nv || (st.nv = new Window());
  w.ensure(n);
  if (v === v) w.push(v);
  if (w.valid < n) return null;
  return w;
}
def('ta.cog', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const v = num(x);
  const sum = rollSum(rt, sub(st, 's'), v, k, node);
  const w = lastValid(st, v, k);
  if (v !== v) return w ? st.val : NaN;
  if (!w) return NaN;
  spend(rt, k, node);
  let s = 0;
  for (let i = 0; i < k; i++) s += w.get(i) * (i + 1);
  st.val = div(-s, sum);
  return st.val;
}, S);
const sortedValid = (rt, st, x, n, node) => {
  const w = lastValid(st, num(x), n);
  if (!w) return null;
  spend(rt, n * 4, node);
  const a = new Float64Array(n);
  for (let k = 0; k < n; k++) a[k] = w.get(k);
  return a.sort();
};
def('ta.median', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const s = k === k ? sortedValid(rt, st, x, k, node) : null;
  if (!s) return NaN;
  return k % 2 ? s[(k - 1) / 2] : (s[k / 2 - 1] + s[k / 2]) / 2;
}, S);
def('ta.mode', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const s = k === k ? sortedValid(rt, st, x, k, node) : null;
  if (!s) return NaN;
  // the most frequent value; of equally frequent ones — the smallest
  let best = s[0];
  let most = 0;
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j < s.length && s[j] === s[i]) j++;
    if (j - i > most) [best, most] = [s[i], j - i];
    i = j;
  }
  return best;
}, S);

// ---------------------------------------------------------------- ranks: percentiles
// The window in the order of its values, by the language's rules: a value goes in
// front of the values it ties with (within the tolerance), an na never holds a
// value back, an na that arrives goes behind everything; one that leaves takes
// the first na slot, a value — the last of its ties.
function rankInsert(ranks, v) {
  let lo = 0;
  let hi = ranks.length;
  const vna = v !== v;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const o = ranks[mid];
    if (vna || o !== o || o - v < -EPS) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function rankRemove(ranks, v) {
  if (v !== v) {
    const k = ranks.findIndex((o) => o !== o);
    return k < 0 ? 0 : k;
  }
  let lo = 0;
  let hi = ranks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const o = ranks[mid];
    if (o !== o || v - o >= -EPS) lo = mid + 1;
    else hi = mid;
  }
  const pos = lo - 1;
  if (pos >= 0 && pos < ranks.length && ranks[pos] === ranks[pos] && Math.abs(v - ranks[pos]) <= EPS) return pos;
  let found = -1;
  ranks.forEach((o, k) => {
    if (o === o && Math.abs(v - o) <= EPS) found = k;
  });
  return found >= 0 ? found : Math.max(0, pos);
}
// Moves the window of the call place on by one value; returns the ranks
function rankStep(rt, st, v, n, node) {
  const win = st.win || (st.win = []);
  const ranks = st.ranks || (st.ranks = []);
  spend(rt, n + 4, node);
  win.push(v);
  ranks.splice(rankInsert(ranks, v), 0, v);
  if (win.length < n) {
    // the first call: the window is filled up to its length with na from before the chart
    const fill = n - win.length;
    for (let k = 0; k < fill; k++) {
      win.unshift(NaN);
      ranks.unshift(NaN);
    }
  }
  while (win.length > n) {
    const old = win.shift();
    ranks.splice(rankRemove(ranks, old), 1);
  }
  return ranks;
}
const percentOf = (p, node, name) => {
  const v = num(p);
  if (v === v && !(v >= 0 && v <= 100)) throw fail('E_RUNTIME', node, { text: `${name}: the percentage (${v}) must be from 0 to 100` });
  return v;
};
def('ta.percentile_nearest_rank', 'source, length, percentage', (rt, st, [x, n, p], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const ranks = rankStep(rt, st, num(x), k, node);
  if (rt.i < k - 1) return NaN;
  const pct = percentOf(p, node, 'ta.percentile_nearest_rank');
  const rank = Math.max(1, Math.min(k, Math.ceil(((pct === pct ? pct : 0) * k) / 100)));
  return ranks[rank - 1];
}, S);
def('ta.percentile_linear_interpolation', 'source, length, percentage', (rt, st, [x, n, p], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const ranks = rankStep(rt, st, num(x), k, node);
  if (rt.i < k - 1) return NaN;
  const pct = percentOf(p, node, 'ta.percentile_linear_interpolation');
  if (pct !== pct) return NaN;
  let pos = (k * pct) / 100 + 0.5;
  const near = Math.round(pos);
  if (Math.abs(pos - near) < 1e-9) pos = near;
  if (pos <= 1) return ranks[0];
  if (pos >= k) return ranks[k - 1];
  const lo = Math.floor(pos);
  const f = pos - lo;
  return ranks[lo - 1] * (1 - f) + ranks[lo] * f;
}, S);
def('ta.percentrank', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const v = num(x);
  const w = hist(st, v, k + 1);
  if (v !== v || rt.i < k) return NaN;
  spend(rt, k, node);
  // the share of the previous `length` values at or below the current one (within the tolerance)
  let le = 0;
  for (let j = 1; j <= k; j++) {
    const o = w.get(j);
    if (o === o && (o <= v || o - v <= EPS)) le++;
  }
  return (le * 100) / k;
}, S);
def('ta.rci', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const v = num(x);
  const w = hist(st, v, k);
  if (v !== v || rt.i < k) return NaN;
  spend(rt, k * 6, node);
  const vals = Array.from({ length: k }, (_, i) => w.get(i)); // newest first
  if (vals.some((y) => y !== y)) return NaN;
  // ranks by value, highest first; ties (closer than the tolerance to the smallest of a group) share the average rank
  const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
  const ranks = new Float64Array(k);
  for (let i = 0, pos = 0; i < k; ) {
    const anchor = vals[order[i]];
    let j = i;
    while (j < k && vals[order[j]] - anchor < EPS) j++;
    const avg = k - 1 - (pos + pos + (j - i) - 1) / 2;
    for (let t = i; t < j; t++) ranks[order[t]] = avg;
    pos += j - i;
    i = j;
  }
  let sx = 0;
  let sy = 0;
  let sx2 = 0;
  let sy2 = 0;
  for (let i = 0; i < k; i++) {
    sx += i;
    sy += ranks[i];
    sx2 += i * i;
    sy2 += ranks[i] * ranks[i];
  }
  const mx = sx / k;
  const my = sy / k;
  const vx = sx2 / k - mx * mx;
  const vy = sy2 / k - my * my;
  if (vx <= 0 || vy <= 0) return NaN;
  let cov = 0;
  for (let i = 0; i < k; i++) cov += (i - mx) * (ranks[i] - my);
  cov /= k;
  return (100 * cov) / (Math.sqrt(vx) * Math.sqrt(vy));
}, S);

// ---------------------------------------------------------------- crossings and events
// An na bar leaves the memory as it is: the comparison is with the last bar where both were defined
def('ta.crossover', 'source1, source2', (rt, st, [a, b]) => {
  const x = num(a);
  const y = num(b);
  if (x !== x || y !== y) return false;
  const out = x > y && st.le === true;
  st.le = x <= y;
  return out;
}, S);
def('ta.crossunder', 'source1, source2', (rt, st, [a, b]) => {
  const x = num(a);
  const y = num(b);
  if (x !== x || y !== y) return false;
  const out = x < y && st.ge === true;
  st.ge = x >= y;
  return out;
}, S);
// ta.cross remembers the last relation that was unequal beyond the tolerance and fires on a strict jump out of it
def('ta.cross', 'source1, source2', (rt, st, [a, b]) => {
  const x = num(a);
  const y = num(b);
  if (x !== x || y !== y) return false;
  const armed = st.armed || 0;
  const out = (armed < 0 && x > y) || (armed > 0 && x < y);
  const d = x - y;
  if (d < -EPS) st.armed = -1;
  else if (d > EPS) st.armed = 1;
  return out;
}, S);
def('ta.barssince', 'condition', (rt, st, [c]) => {
  if (truthy(c)) st.k = 0;
  else if (st.k === undefined) return NaN;
  else st.k++;
  return st.k;
}, S);
def('ta.valuewhen', 'condition, source, occurrence', (rt, st, [c, x, occ], node) => {
  const k = int(occ);
  if (!(k >= 0)) {
    if (k !== k) return NaN;
    throw fail('E_RUNTIME', node, { text: `Invalid value of the "occurrence" argument (${k}) in ta.valuewhen: it must be >= 0` });
  }
  if (k > LIMITS.history) throw fail('E_HISTORY', node, { back: k, max: LIMITS.history });
  const w = st.w || (st.w = []);
  if (truthy(c)) {
    w.push(x);
    if (w.length > LIMITS.history + 1) w.splice(0, w.length - LIMITS.history - 1);
  }
  return k < w.length ? w[w.length - 1 - k] : NaN;
}, S);
// A pivot: the newest extreme of the leftbars + rightbars + 1 bars is rightbars back
const pivot = (up) => (rt, st, a, node) => {
  const dflt = up ? rt.h[rt.i] : rt.l[rt.i];
  const [x, l, r] = a[2] === undefined ? [dflt, a[0], a[1]] : a[0] === undefined ? [dflt, a[1], a[2]] : a;
  if (l === undefined || r === undefined) throw fail('E_ARG_MISSING', node, { name: up ? 'ta.pivothigh' : 'ta.pivotlow', arg: l === undefined ? 'leftbars' : 'rightbars' });
  const left = len(l, node, 'leftbars', 0);
  const right = len(r, node, 'rightbars', 0);
  const v = num(x);
  if (left !== left || right !== right || v !== v) return NaN;
  const value = extremeStep(rt, st, v, left + right + 1, up, true, node);
  return st.at === right ? value : NaN;
};
def('ta.pivothigh', 'source?, leftbars?, rightbars?', pivot(true), S);
def('ta.pivotlow', 'source?, leftbars?, rightbars?', pivot(false), S);
/** Levels of a period (high, low, close, open): [P, R1, S1, R2, S2, R3, S3, R4, S4, R5, S5]; a type without a level — na there. */
export function pivotLevels(type, h, l, c, o) {
  const na = NaN;
  const r = h - l;
  switch (String(type).toLowerCase()) {
    case 'traditional': {
      const p = (h + l + c) / 3;
      return [p, p * 2 - l, p * 2 - h, p + r, p - r, p * 2 + (h - 2 * l), p * 2 - (2 * h - l), p * 3 + (h - 3 * l), p * 3 - (3 * h - l), p * 4 + (h - 4 * l), p * 4 - (4 * h - l)];
    }
    case 'fibonacci': {
      const p = (h + l + c) / 3;
      return [p, p + 0.382 * r, p - 0.382 * r, p + 0.618 * r, p - 0.618 * r, p + r, p - r, na, na, na, na];
    }
    case 'woodie': {
      const p = (h + l + 2 * o) / 4;
      const r3 = h + 2 * (p - l);
      const s3 = l - 2 * (h - p);
      return [p, p * 2 - l, p * 2 - h, p + r, p - r, r3, s3, r3 + r, s3 - r, na, na];
    }
    case 'classic': {
      const p = (h + l + c) / 3;
      return [p, p * 2 - l, p * 2 - h, p + r, p - r, p + 2 * r, p - 2 * r, p + 3 * r, p - 3 * r, na, na];
    }
    case 'dm': {
      const x = c < o ? h + 2 * l + c : c > o ? 2 * h + l + c : h + l + 2 * c;
      return [x / 4, x / 2 - l, x / 2 - h, na, na, na, na, na, na, na, na];
    }
    case 'camarilla': {
      const p = (h + l + c) / 3;
      const k = 1.1 * r;
      const r3 = c + k / 4;
      const s3 = c - k / 4;
      const r4 = c + k / 2;
      const s4 = c - k / 2;
      return [p, c + k / 12, c - k / 12, c + k / 6, c - k / 6, r3, s3, r4, s4, r4 + 1.168 * (r4 - r3), s4 - 1.168 * (s3 - s4)];
    }
    default:
      return Array(11).fill(na);
  }
}
def('ta.pivot_point_levels', 'type, anchor, developing?', (rt, st, [type, anchor, dev], node) => {
  const i = rt.i;
  const kind = String(type).toLowerCase();
  const developing = truthy(dev);
  if (developing && kind === 'woodie') throw fail('E_RUNTIME', node, { text: 'ta.pivot_point_levels(): "developing" cannot be true for the "Woodie" type' });
  if (st.ch === undefined) Object.assign(st, { ph: NaN, pl: NaN, pc: NaN, po: NaN, ch: NaN, cl: NaN, co: NaN, fresh: true, had: false });
  const h = rt.h[i];
  const l = rt.l[i];
  const o = rt.o[i];
  if (truthy(anchor)) {
    // the period that ended: its high, low, open and its last close
    st.ph = st.ch;
    st.pl = st.cl;
    st.po = st.co;
    st.pc = i > 0 ? rt.c[i - 1] : rt.c[i];
    st.ch = h;
    st.cl = l;
    st.co = o;
    st.fresh = false;
    st.had = true;
  } else if (st.fresh || st.ch !== st.ch) {
    st.ch = h;
    st.cl = l;
    st.co = o;
    st.fresh = false;
  } else {
    if (h > st.ch) st.ch = h;
    if (l < st.cl) st.cl = l;
  }
  const none = () => new PArray('float', Array(11).fill(NaN));
  if (!st.had) return none();
  const [H, L, C, O] = developing ? [st.ch, st.cl, rt.c[i], st.co] : [st.ph, st.pl, st.pc, st.po];
  if (H !== H || L !== L || C !== C) return none();
  // Woodie weighs the open of the current period
  const open = kind === 'woodie' ? st.co : O;
  if (open !== open && (kind === 'woodie' || kind === 'dm')) return none();
  return new PArray('float', pivotLevels(kind, H, L, C, open));
}, S);

// ---------------------------------------------------------------- oscillators and bands
// The true range of candle j: with na — the high minus the low when handleNa, na otherwise
export function trueRange(rt, j, handleNa) {
  const hl = rt.h[j] - rt.l[j];
  const pc = j > 0 ? rt.c[j - 1] : NaN;
  if (pc !== pc) return handleNa ? hl : NaN;
  return Math.max(hl, Math.abs(rt.h[j] - pc), Math.abs(rt.l[j] - pc));
}
def('ta.rsi', 'source, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const v = num(x);
  if (k !== k || v !== v) return NaN;
  const prev = st.p;
  st.p = v;
  if (prev === undefined) return NaN;
  const u = rmaStep(rt, sub(st, 'u'), Math.max(v - prev, 0), k, node);
  const d = rmaStep(rt, sub(st, 'd'), Math.max(prev - v, 0), k, node);
  // a side that has died out (within the tolerance) saturates the result
  if (d <= EPS) return 100;
  if (u <= EPS) return 0;
  return 100 - 100 / (1 + u / d);
}, S);
def('ta.tr', 'handle_na?', (rt, st, [h]) => trueRange(rt, rt.i, truthy(h)));
def('ta.atr', 'length', (rt, st, [n], node) => {
  const k = len(n, node);
  return k === k ? rmaStep(rt, st, trueRange(rt, rt.i, true), k, node) : NaN;
}, S);
def('ta.macd', 'source, fastlen, slowlen, siglen', (rt, st, [x, f, s, g], node) => {
  const v = num(x);
  const fast = emaStep(rt, sub(st, 'f'), v, len(f, node, 'fastlen'), node);
  const slow = emaStep(rt, sub(st, 's'), v, len(s, node, 'slowlen'), node);
  if (fast !== fast || slow !== slow) return [NaN, NaN, NaN];
  const macd = fast - slow;
  const signal = emaStep(rt, sub(st, 'g'), macd, len(g, node, 'siglen'), node);
  return signal === signal ? [macd, signal, macd - signal] : [macd, NaN, NaN];
}, S);
function bands(rt, st, [x, n, m], node) {
  const k = len(n, node);
  if (k !== k) return [NaN, NaN, NaN];
  const v = num(x);
  const sd = Math.sqrt(variance(rt, sub(st, 'v'), v, k, true, node));
  const mid = smaStep(rt, sub(st, 'a'), v, k, node);
  if (mid !== mid) return [NaN, NaN, NaN];
  const dev = sd * num(m);
  return [mid, mid + dev, mid - dev];
}
def('ta.bb', 'series, length, mult', bands, S);
// The width in percent of the middle (version 6 of the language and its reference formula)
def('ta.bbw', 'series, length, mult', (rt, st, a, node) => {
  const [b, u, l] = bands(rt, st, a, node);
  return b !== b || b === 0 ? NaN : ((u - l) / b) * 100;
}, S);
function keltner(rt, st, [x, n, m, useTr], node) {
  const k = len(n, node);
  if (k !== k) return [NaN, NaN, NaN];
  const base = emaStep(rt, sub(st, 'a'), num(x), k, node);
  const span = useTr === undefined || truthy(useTr) ? trueRange(rt, rt.i, false) : rt.h[rt.i] - rt.l[rt.i];
  const r = emaStep(rt, sub(st, 'b'), span, k, node);
  if (base !== base) return [NaN, NaN, NaN];
  if (r !== r) return [base, NaN, NaN];
  const w = r * num(m);
  return [base, base + w, base - w];
}
def('ta.kc', 'series, length, mult, useTrueRange?', keltner, S);
def('ta.kcw', 'series, length, mult, useTrueRange?', (rt, st, a, node) => {
  const [b, u, l] = keltner(rt, st, a, node);
  return b !== b || b === 0 ? NaN : (u - l) / b;
}, S);
def('ta.stoch', 'source, high, low, length', (rt, st, [x, h, l, n], node) => {
  const k = len(n, node);
  const v = num(x);
  const hv = num(h);
  const lv = num(l);
  if (k !== k || v !== v || hv !== hv || lv !== lv) return NaN;
  const hi = extremeStep(rt, sub(st, 'h'), hv, k, true, false, node);
  const lo = extremeStep(rt, sub(st, 'l'), lv, k, false, false, node);
  if (rt.i < k - 1) return NaN;
  return div(100 * (v - lo), hi - lo);
}, S);
def('ta.wpr', 'length', (rt, st, [n], node) => {
  const k = len(n, node);
  if (k !== k) return NaN;
  const c = rt.c[rt.i];
  if (k === 1) return c;
  const hi = extremeStep(rt, sub(st, 'h'), rt.h[rt.i], k, true, false, node);
  const lo = extremeStep(rt, sub(st, 'l'), rt.l[rt.i], k, false, false, node);
  return div(100 * (c - hi), hi - lo);
}, S);
def('ta.mfi', 'series, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const v = num(x);
  if (k !== k || v !== v) return NaN;
  const prev = st.p;
  st.p = v;
  const ch = prev === undefined ? NaN : v - prev;
  const vol = rt.v[rt.i];
  // the flow is up or down only beyond the tolerance; the first bar counts on both sides
  let up = rollSum(rt, sub(st, 'u'), vol * (ch === ch && ch <= EPS ? 0 : v), k, node);
  let dn = rollSum(rt, sub(st, 'd'), vol * (ch === ch && ch >= -EPS ? 0 : v), k, node);
  if (up !== up || dn !== dn) return NaN;
  if (up >= -EPS && up <= EPS) up = 0;
  if (dn >= -EPS && dn <= EPS) dn = 0;
  if (dn === 0) return 100;
  return 100 - 100 / (1 + up / dn);
}, S);
def('ta.cmo', 'series, length', (rt, st, [x, n], node) => {
  const k = len(n, node);
  const v = num(x);
  const prev = st.p;
  if (v === v) st.p = v;
  const m = prev === undefined || v !== v ? NaN : v - prev;
  if (k !== k || m !== m) return NaN;
  const rising = m >= -EPS;
  const s1 = rollSum(rt, sub(st, 'u'), rising ? m : 0, k, node);
  const s2 = rollSum(rt, sub(st, 'd'), rising ? 0 : -m, k, node);
  const total = s1 + s2;
  if (total === 0) return NaN;
  return (100 * (s1 - s2)) / total;
}, S);
def('ta.tsi', 'source, short_length, long_length', (rt, st, [x, s, l], node) => {
  const ls = len(l, node, 'long_length');
  const ss = len(s, node, 'short_length');
  const v = num(x);
  if (ls !== ls || ss !== ss || v !== v) return NaN;
  const prev = st.p;
  st.p = v;
  if (prev === undefined) return NaN;
  const m = v - prev;
  const a = emaStep(rt, sub(st, 'a'), m, ls, node);
  const b = emaStep(rt, sub(st, 'c'), Math.abs(m), ls, node);
  if (a !== a || b !== b) return NaN;
  const top = emaStep(rt, sub(st, 'b'), a, ss, node);
  const bottom = emaStep(rt, sub(st, 'd'), b, ss, node);
  return bottom !== bottom ? NaN : div(top, bottom);
}, S);
def('ta.supertrend', 'factor, atrPeriod', (rt, st, [f, n], node) => {
  const k = len(n, node, 'atrPeriod');
  const i = rt.i;
  const atr = k === k ? rmaStep(rt, sub(st, 'a'), trueRange(rt, i, true), k, node) : NaN;
  // the language returns 0 and the down direction on the first bar of the chart
  if (i === 0) return [0, 1];
  const src = (rt.h[i] + rt.l[i]) / 2;
  if (src !== src || atr !== atr) return [NaN, st.dir === undefined ? 1 : st.dir];
  const up = src + num(f) * atr;
  const lo = src - num(f) * atr;
  const c = rt.c[i];
  if (st.dir === undefined) {
    Object.assign(st, { dir: 1, st: up, lo, up, pc: c });
    return [up, 1];
  }
  const curLo = lo > st.lo || st.pc < st.lo ? lo : st.lo;
  const curUp = up < st.up || st.pc > st.up ? up : st.up;
  const dir = st.st === st.up ? (c > curUp ? -1 : 1) : c < curLo ? 1 : -1;
  const value = dir === 1 ? curUp : curLo;
  Object.assign(st, { dir, st: value, lo: curLo, up: curUp, pc: c });
  return [value, dir];
}, S);
def('ta.dmi', 'diLength, adxSmoothing', (rt, st, [n, s], node) => {
  const k = len(n, node, 'diLength');
  const ks = len(s, node, 'adxSmoothing');
  if (k !== k || ks !== ks) return [NaN, NaN, NaN];
  const i = rt.i;
  const up = i > 0 ? rt.h[i] - rt.h[i - 1] : NaN;
  const down = i > 0 ? -(rt.l[i] - rt.l[i - 1]) : NaN;
  const inNa = up !== up || down !== down;
  const tr = rmaStep(rt, sub(st, 't'), trueRange(rt, i, false), k, node);
  // a movement counts beyond the tolerance only
  const plusDM = inNa ? NaN : up - down > EPS && up > EPS ? up : 0;
  const minusDM = inNa ? NaN : down - up > EPS && down > EPS ? down : 0;
  const p = rmaStep(rt, sub(st, 'p'), plusDM, k, node);
  const m = rmaStep(rt, sub(st, 'm'), minusDM, k, node);
  if (tr !== tr || p !== p || m !== m || tr === 0) return [NaN, NaN, NaN];
  const plus = (100 * p) / tr;
  const minus = (100 * m) / tr;
  const sum = plus + minus;
  const adx = rmaStep(rt, sub(st, 'x'), Math.abs(plus - minus) / (sum !== 0 ? sum : 1), ks, node) * 100;
  return [plus, minus, adx];
}, S);
// Parabolic SAR: the language's own procedure, with its warm-up on bar 1 of the
// chart and its tolerant reversal tests; the previous bars are those of the calls here
def('ta.sar', 'start, inc, max', (rt, st, [s0, inc, mx]) => {
  const i = rt.i;
  const start = num(s0);
  const step = num(inc);
  const top = num(mx);
  const h = rt.h[i];
  const l = rt.l[i];
  const c = rt.c[i];
  const hh = hist(st, h, 3, 'hh');
  const lh = hist(st, l, 3, 'lh');
  const ch = hist(st, c, 2, 'ch');
  if (st.result === undefined) Object.assign(st, { result: NaN, maxMin: NaN, acc: NaN, below: false });
  let first = false;
  if (i === 1) {
    if (c - ch.get(1) > EPS) {
      st.below = true;
      st.maxMin = h;
      st.result = lh.get(1);
    } else {
      st.below = false;
      st.maxMin = l;
      st.result = hh.get(1);
    }
    first = true;
    st.acc = start;
  }
  st.result += st.acc * (st.maxMin - st.result);
  if (st.below) {
    if (st.result - l > EPS) {
      first = true;
      st.below = false;
      st.result = Math.max(h, st.maxMin);
      st.maxMin = l;
      st.acc = start;
    }
  } else if (st.result - h < -EPS) {
    first = true;
    st.below = true;
    st.result = Math.min(l, st.maxMin);
    st.maxMin = h;
    st.acc = start;
  }
  if (!first) {
    if (st.below) {
      if (h - st.maxMin > EPS) {
        st.maxMin = h;
        st.acc = Math.min(st.acc + step, top);
      }
    } else if (l - st.maxMin < -EPS) {
      st.maxMin = l;
      st.acc = Math.min(st.acc + step, top);
    }
  }
  // na stays na: the result goes first into min and max
  const lo = (a, b) => (a !== a || b !== b ? NaN : Math.min(a, b));
  const hi = (a, b) => (a !== a || b !== b ? NaN : Math.max(a, b));
  if (st.below) {
    st.result = lo(st.result, lh.get(1));
    if (i > 1) st.result = lo(st.result, lh.get(2));
  } else {
    st.result = hi(st.result, hh.get(1));
    if (i > 1) st.result = hi(st.result, hh.get(2));
  }
  return fin(st.result);
}, S);

// ---------------------------------------------------------------- the volume weighted average
// Whether bar j opens a new trading day (every bar on daily and longer intervals): by the sessions of the
// exchange (time.js, barDays) — a stock from the open of its session, a session that opens the evening
// before from that evening, a coin from midnight UTC
function newDays(rt) {
  let col = rt.cache.get('ta:newday');
  if (col) return col;
  spend(rt, rt.n, null);
  col = new Uint8Array(rt.n);
  const daily = rt.tf && (rt.tf.unit === 'D' || rt.tf.unit === 'W' || rt.tf.unit === 'M');
  const days = daily ? null : barDays(rt);
  for (let j = 0; j < rt.n; j++) col[j] = daily || j === 0 || days[j] !== days[j - 1] ? 1 : 0;
  rt.cache.set('ta:newday', col);
  return col;
}
// One step of the anchored sums: [vwap, deviation], or null — not started yet (the anchor has not come)
function vwapStep(st, v, vol, fresh) {
  if (fresh) {
    st.vol = vol;
    st.pv = v * vol;
    st.ppv = v * v * vol;
    st.had = true;
  } else if (st.had) {
    st.vol += vol;
    st.pv += v * vol;
    st.ppv += v * v * vol;
  } else return null;
  const vwap = div(st.pv, st.vol);
  if (vwap !== vwap) return null;
  return [vwap, Math.sqrt(Math.max(0, st.ppv / st.vol - vwap * vwap))];
}
def('ta.vwap', 'source, anchor?, stdev_mult?', (rt, st, [x, anchor, mult]) => {
  const v = num(x);
  const bandsWanted = mult !== undefined;
  const none = bandsWanted ? [NaN, NaN, NaN] : NaN;
  if (v !== v) return none;
  const fresh = anchor === undefined ? newDays(rt)[rt.i] === 1 : truthy(anchor);
  const r = vwapStep(st, v, rt.v[rt.i], fresh);
  if (!r) return none;
  if (!bandsWanted) return r[0];
  const w = r[1] * num(mult);
  return [r[0], r[0] + w, r[0] - w];
}, S);

// ---------------------------------------------------------------- series of the whole chart: ta.tr, ta.obv, ta.vwap…
// They depend on the candles only, so each is built once per run and read by candle
function chartSeries(name, build) {
  defBar(name, (rt, j) => {
    let col = rt.cache.get(name);
    if (!col) {
      spend(rt, rt.n * 2, null);
      col = build(rt);
      rt.cache.set(name, col);
    }
    return j >= 0 && j < rt.n ? col[j] : NaN;
  });
}
// A running total of add(j); a bar whose part is na is na, the total goes on
const cumulative = (rt, add) => {
  const out = new Float64Array(rt.n);
  let s = 0;
  for (let j = 0; j < rt.n; j++) {
    const a = add(j);
    if (a === a) {
      s += a;
      out[j] = s;
    } else out[j] = NaN;
  }
  return out;
};
const signOf = (d) => (d > 0 ? 1 : d < 0 ? -1 : 0);
chartSeries('ta.tr', (rt) => Float64Array.from({ length: rt.n }, (_, j) => trueRange(rt, j, false)));
chartSeries('ta.obv', (rt) => cumulative(rt, (j) => (j === 0 ? NaN : rt.v[j] * signOf(rt.c[j] - rt.c[j - 1]))));
chartSeries('ta.accdist', (rt) => {
  const out = new Float64Array(rt.n);
  let ad = 0;
  for (let j = 0; j < rt.n; j++) {
    const mfv = ((rt.c[j] - rt.l[j] - (rt.h[j] - rt.c[j])) / (rt.h[j] - rt.l[j])) * rt.v[j];
    if (mfv - mfv === 0) ad += mfv;
    out[j] = ad;
  }
  return out;
});
chartSeries('ta.pvt', (rt) => cumulative(rt, (j) => (j === 0 ? NaN : fin(((rt.c[j] - rt.c[j - 1]) / rt.c[j - 1]) * rt.v[j]))));
chartSeries('ta.wad', (rt) => cumulative(rt, (j) => {
  if (j === 0) return 0;
  const pc = rt.c[j - 1];
  const c = rt.c[j];
  const mom = c - pc;
  return mom > 0 ? c - Math.min(rt.l[j], pc) : mom < 0 ? c - Math.max(rt.h[j], pc) : 0;
}));
chartSeries('ta.iii', (rt) => Float64Array.from({ length: rt.n }, (_, j) => div(2 * rt.c[j] - rt.h[j] - rt.l[j], (rt.h[j] - rt.l[j]) * rt.v[j])));
chartSeries('ta.wvad', (rt) => Float64Array.from({ length: rt.n }, (_, j) => fin(((rt.c[j] - rt.o[j]) / (rt.h[j] - rt.l[j])) * rt.v[j])));
// Volume indexes: start at 1, move by the change of the close on the bars where the volume fell (nvi) or rose (pvi)
const volumeIndex = (fell) => (rt) => {
  const out = new Float64Array(rt.n);
  let idx = 1;
  let pc = 0;
  let pv = 0;
  for (let j = 0; j < rt.n; j++) {
    const c = rt.c[j];
    const v = rt.v[j];
    const moved = fell ? v < pv : v > pv;
    if (c !== 0 && pc !== 0 && moved) {
      const next = idx + ((c - pc) / pc) * idx;
      if (next - next === 0) idx = next;
    }
    pc = c;
    pv = v;
    out[j] = idx;
  }
  return out;
};
chartSeries('ta.nvi', volumeIndex(true));
chartSeries('ta.pvi', volumeIndex(false));
chartSeries('ta.vwap', (rt) => {
  const out = new Float64Array(rt.n);
  const fresh = newDays(rt);
  const st = {};
  for (let j = 0; j < rt.n; j++) {
    const p = (rt.h[j] + rt.l[j] + rt.c[j]) / 3;
    const r = p === p ? vwapStep(st, p, rt.v[j], fresh[j] === 1) : null;
    out[j] = r ? r[0] : NaN;
  }
  return out;
});
