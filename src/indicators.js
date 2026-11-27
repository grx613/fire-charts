// Fire Charts — the indicator pack: the built-in indicators that are not needed
// for the first frame, the settings of all built-in indicators and the painter
// of everything plain lines cannot show (clouds, columns, steps, marks, session
// bands, the part of a line beyond the last candle).
//
// The terminal loads this file on demand — when the Indicators dialog opens or
// a chart asks for one of these indicators — so nothing here runs at start-up.
// Calculations are pure functions without DOM and without the chart engine:
// the same file runs in Node tests, every formula is checked there against a
// hand calculation. An entry has the shape of calc.EXTRA_INDICATORS:
//   name, main (drawn over price), params (defaults), lines ([key, legend
//   title]), calc(bars, params) → one { key: value } per bar; a missing key is
//   "no value yet" — nothing is made up before an indicator has enough bars.
// Extra fields: `look` (how it is painted, see indicatorTemplate), `scale`
// ([min, max] of its pane), `future` of a result — values for the candles to
// come, `note` of a result — why there is nothing to show.
import { series, rows } from './calc.js';

const { sma, ema, rma, wma, highest, lowest, stdev, trueRange, rsi } = series;

// ---------------------------------------------------------------- series helpers
const has = (v) => v !== null && v !== undefined;
const col = (bars, key) => bars.map((b) => b[key]);
const closes = (bars) => col(bars, 'close');
const volumes = (bars) => bars.map((b) => b.volume || 0);
const hl2 = (bars) => bars.map((b) => (b.high + b.low) / 2);
const hlc3 = (bars) => bars.map((b) => (b.high + b.low + b.close) / 3);
const zip = (a, b, f) => a.map((x, i) => (has(x) && has(b[i]) ? f(x, b[i], i) : null));
const each = (a, f) => a.map((x, i) => (has(x) ? f(x, i) : null));
// The value k bars back
const ago = (a, k) => a.map((_, i) => (i >= k && has(a[i - k]) ? a[i - k] : null));
const sum = (a, n) => each(sma(a, n), (x) => x * n);
const diff = (a, k = 1) => a.map((x, i) => (i >= k && has(x) && has(a[i - k]) ? x - a[i - k] : null));
// Rate of change over k bars, percent
const roc = (a, k) => a.map((x, i) => (i >= k && has(x) && has(a[i - k]) && a[i - k] !== 0 ? (x / a[i - k] - 1) * 100 : null));
const ratio = (a, b, zero = 0) => zip(a, b, (x, y) => (y ? x / y : zero));
// True range that needs the previous close: nothing on the first bar
const range1 = (bars) => bars.map((b, i) => (i ? Math.max(b.high, bars[i - 1].close) - Math.min(b.low, bars[i - 1].close) : null));
const atrOf = (bars, n) => rma(trueRange(bars), n);
/** Least squares line through y[from .. from + n - 1] with x = 0 .. n - 1: [value at x = 0, slope]. */
export function leastSquares(y, from, n) {
  let sy = 0;
  let sxy = 0;
  for (let j = 0; j < n; j++) {
    sy += y[from + j];
    sxy += j * y[from + j];
  }
  const sx = (n * (n - 1)) / 2;
  const sxx = ((n - 1) * n * (2 * n - 1)) / 6;
  const den = n * sxx - sx * sx;
  const slope = den ? (n * sxy - sx * sy) / den : 0;
  return [(sy - slope * sx) / n, slope];
}
// The end point of the least squares line of the last n values
const linreg = (a, n) => a.map((_, i) => {
  if (i < n - 1) return null;
  for (let j = i - n + 1; j <= i; j++) if (!has(a[j])) return null;
  const [base, slope] = leastSquares(a, i - n + 1, n);
  return base + slope * (n - 1);
});

// ---------------------------------------------------------------- calendar periods
const DAY = 86400_000;
/** The step between candles: the smallest gap among the first ones (a weekend is not a step). */
export function barStep(bars) {
  let step = Infinity;
  for (let i = 1; i < Math.min(bars.length, 30); i++) step = Math.min(step, bars[i].timestamp - bars[i - 1].timestamp);
  return Number.isFinite(step) ? step : 0;
}
// Periods: 1 — day (UTC), 2 — week from Monday, 3 — month, 4 — quarter, 5 — year
export function periodKey(ts, period) {
  if (period === 1) return Math.floor(ts / DAY);
  if (period === 2) return Math.floor((Math.floor(ts / DAY) + 3) / 7);
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  return period === 3 ? y * 12 + m : period === 4 ? y * 4 + Math.floor(m / 3) : y;
}
// A period is never shorter than a few candles: on daily candles the shortest is a week, on weekly — a month
const minPeriod = (step) => (step < DAY ? 1 : step < 7 * DAY ? 2 : step < 28 * DAY ? 3 : 4);
const fitPeriod = (period, step) => Math.max(Math.min(5, Math.max(1, Math.round(period) || 1)), minPeriod(step));
// What "Auto" means for levels of the previous period, by the candle step
const autoPivot = (step) => (step < DAY ? 1 : step < 7 * DAY ? 3 : 5);
const autoPrev = (step) => (step < DAY ? 1 : step < 7 * DAY ? 2 : step < 28 * DAY ? 3 : 5);
// The choice "Auto, Day, Week, Month, Year" (0 .. 4) as a period
const periodChoice = (choice, auto, step) => fitPeriod(choice > 0 ? [1, 2, 3, 5][Math.min(3, Math.round(choice) - 1)] : auto(step), step);
/**
 * Candles by calendar period: for every bar — the open, high, low and close
 * of the PREVIOUS period (`prev`, null in the first one) and the open of its
 * own period (`open`), plus the running number of the period (`seq`).
 */
export function previousPeriods(bars, period) {
  const out = [];
  let key = null;
  let seq = -1;
  let cur = null;
  let prev = null;
  for (const b of bars) {
    const k = periodKey(b.timestamp, period);
    if (k !== key) {
      key = k;
      seq++;
      prev = cur;
      cur = { open: b.open, high: b.high, low: b.low, close: b.close };
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
    out.push({ seq, prev, open: cur.open });
  }
  return out;
}

/** Pivot levels from the previous period (h, l, c) and the open of the current one. type: 1 classic, 2 Fibonacci, 3 Camarilla, 4 Woodie. */
export function pivotLevels(type, h, l, c, open) {
  const r = h - l;
  if (type === 2) {
    const p = (h + l + c) / 3;
    return { p, r1: p + 0.382 * r, r2: p + 0.618 * r, r3: p + r, s1: p - 0.382 * r, s2: p - 0.618 * r, s3: p - r };
  }
  if (type === 3) {
    const k = 1.1 * r;
    return { p: (h + l + c) / 3, r1: c + k / 12, r2: c + k / 6, r3: c + k / 4, r4: c + k / 2, s1: c - k / 12, s2: c - k / 6, s3: c - k / 4, s4: c - k / 2 };
  }
  // Woodie weighs the open of the current period twice
  const p = type === 4 ? (h + l + 2 * open) / 4 : (h + l + c) / 3;
  return { p, r1: 2 * p - l, r2: p + r, r3: h + 2 * (p - l), s1: 2 * p - h, s2: p - r, s3: l - 2 * (h - p) };
}

// ---------------------------------------------------------------- swings
/**
 * Swing points by percent reversal: a high is confirmed when the price has
 * come down `pct` percent from it, a low — when it has risen that much. Returns
 * [{ i, v, top }] in order; the last point is the extreme of the leg that is
 * still running and moves with it.
 */
export function swings(bars, pct) {
  const d = pct / 100;
  const out = [];
  if (!bars.length || !(d > 0)) return out;
  let dir = 0;
  let hi = 0;
  let lo = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    if (dir === 0) {
      if (b.high > bars[hi].high) hi = i;
      if (b.low < bars[lo].low) lo = i;
      if (b.high >= bars[lo].low * (1 + d) && lo < i) {
        out.push({ i: lo, v: bars[lo].low, top: false });
        dir = 1;
        hi = i;
      } else if (b.low <= bars[hi].high * (1 - d) && hi < i) {
        out.push({ i: hi, v: bars[hi].high, top: true });
        dir = -1;
        lo = i;
      }
    } else if (dir > 0) {
      if (b.high > bars[hi].high) hi = i;
      else if (b.low <= bars[hi].high * (1 - d)) {
        out.push({ i: hi, v: bars[hi].high, top: true });
        dir = -1;
        lo = i;
      }
    } else if (b.low < bars[lo].low) lo = i;
    else if (b.high >= bars[lo].low * (1 + d)) {
      out.push({ i: lo, v: bars[lo].low, top: false });
      dir = 1;
      hi = i;
    }
  }
  if (dir > 0) out.push({ i: hi, v: bars[hi].high, top: true });
  if (dir < 0) out.push({ i: lo, v: bars[lo].low, top: false });
  return out;
}

// ---------------------------------------------------------------- trading sessions
// Exchange hours in local time, minutes from midnight: Tokyo, London, New York
export const SESSIONS = [
  { key: 'asia', zone: 'Asia/Tokyo', from: 9 * 60, to: 15 * 60 + 30 },
  { key: 'europe', zone: 'Europe/London', from: 8 * 60, to: 16 * 60 + 30 },
  { key: 'america', zone: 'America/New_York', from: 9 * 60 + 30, to: 16 * 60 },
];
const zoneClock = new Map();
// Minutes between UTC and the local clock of a zone at this moment (daylight saving included)
function zoneOffset(zone, ts) {
  let fmt = zoneClock.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    zoneClock.set(zone, fmt);
  }
  const p = {};
  for (const part of fmt.formatToParts(ts)) p[part.type] = Number(part.value);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ts / 60_000) * 60_000) / 60_000);
}
/** Which sessions a candle opens in: { asia, europe, america } with 1 for "inside". Weekends are outside. */
export function sessionsAt(bars) {
  // The offset of a zone is asked once per UTC day and zone: the clock changes at night, outside any session
  const memo = new Map();
  return bars.map((b) => {
    const day = Math.floor(b.timestamp / DAY);
    const o = {};
    for (const s of SESSIONS) {
      const id = `${s.zone}|${day}`;
      let off = memo.get(id);
      if (off === undefined) {
        off = zoneOffset(s.zone, day * DAY + DAY / 2);
        memo.set(id, off);
      }
      const local = b.timestamp + off * 60_000;
      const week = new Date(local).getUTCDay();
      const minute = Math.floor((((local % DAY) + DAY) % DAY) / 60_000);
      if (week !== 0 && week !== 6 && minute >= s.from && minute < s.to) o[s.key] = 1;
    }
    return o;
  });
}

// ---------------------------------------------------------------- the pack
// Shifts of the Alligator lines into the future, in bars
const GATOR_SHIFT = { jaw: 8, teeth: 5, lips: 3 };
const FIB = [['f0', 0], ['f236', 0.236], ['f382', 0.382], ['f5', 0.5], ['f618', 0.618], ['f786', 0.786], ['f1', 1]];
const line = (name, key, title, params, fn, more = {}) => ({ name, main: true, params, lines: [[key, title]], calc: (bars, p) => rows(bars.length, { [key]: fn(bars, p) }), ...more });
const pane = (name, key, title, params, fn, more = {}) => ({ ...line(name, key, title, params, fn, more), main: false });

export const PACK_INDICATORS = [
  // ------------------------------------------------------------ trend
  // Wilder's smoothing: the first value is a simple average, then (previous × (n − 1) + price) / n
  line('SMMA', 'smma', 'SMMA', [7], (bars, [n]) => rma(closes(bars), n)),
  {
    // Kaufman: the smoothing constant follows the efficiency ratio — the net move
    // over n bars divided by the sum of the moves bar to bar. The start is the
    // close before the first full window.
    name: 'KAMA', main: true, params: [10, 2, 30], lines: [['kama', 'KAMA']],
    calc: (bars, [n, fast, slow]) => {
      const c = closes(bars);
      const out = new Array(c.length).fill(null);
      const f = 2 / (fast + 1);
      const s = 2 / (slow + 1);
      let noise = 0;
      let prev = null;
      for (let i = 1; i < c.length; i++) {
        noise += Math.abs(c[i] - c[i - 1]);
        if (i > n) noise -= Math.abs(c[i - n] - c[i - n - 1]);
        if (i < n) continue;
        if (prev === null) prev = c[i - 1];
        const er = noise > 1e-12 ? Math.abs(c[i] - c[i - n]) / noise : 0;
        prev += (er * (f - s) + s) ** 2 * (c[i] - prev);
        out[i] = prev;
      }
      return rows(c.length, { kama: out });
    },
  },
  // Arnaud Legoux: a Gaussian window whose peak sits at `offset` of the way to the newest bar
  line('ALMA', 'alma', 'ALMA', [9, 0.85, 6], (bars, [n, offset, sigma]) => {
    const c = closes(bars);
    const m = offset * (n - 1);
    const s = n / sigma;
    const w = Array.from({ length: n }, (_, j) => Math.exp(-((j - m) ** 2) / (2 * s * s)));
    const norm = w.reduce((a, x) => a + x, 0);
    return c.map((_, i) => {
      if (i < n - 1) return null;
      let acc = 0;
      for (let j = 0; j < n; j++) acc += w[j] * c[i - n + 1 + j];
      return acc / norm;
    });
  }),
  // Zero-lag EMA: an EMA of the price plus its change over half the length
  line('ZLEMA', 'zlema', 'ZLEMA', [20], (bars, [n]) => {
    const c = closes(bars);
    const lag = Math.floor((n - 1) / 2);
    return ema(c.map((x, i) => (i >= lag ? 2 * x - c[i - lag] : null)), n);
  }),
  // Tillson T3: six EMAs in a row mixed with the volume factor v
  line('T3', 't3', 'T3', [5, 0.7], (bars, [n, v]) => {
    const e = [ema(closes(bars), n)];
    for (let k = 1; k < 6; k++) e.push(ema(e[k - 1], n));
    const c1 = -(v ** 3);
    const c2 = 3 * v * v + 3 * v ** 3;
    const c3 = -6 * v * v - 3 * v - 3 * v ** 3;
    const c4 = 1 + 3 * v + v ** 3 + 3 * v * v;
    return e[5].map((x, i) => (has(x) ? c1 * x + c2 * e[4][i] + c3 * e[3][i] + c4 * e[2][i] : null));
  }),
  // McGinley Dynamic: MD += (price − MD) / (0.6 × n × (price / MD)^4), started from a simple average
  line('MCGINLEY', 'md', 'MD', [14], (bars, [n]) => {
    const c = closes(bars);
    const seed = sma(c, n);
    let md = null;
    return c.map((x, i) => {
      if (md === null) {
        if (!has(seed[i])) return null;
        md = seed[i];
        return md;
      }
      const k = 0.6 * n * (x / md) ** 4;
      md = Number.isFinite(k) && k > 0 ? md + (x - md) / k : x;
      return md;
    });
  }),
  // The end point of the least squares line of the last n closes (LSMA)
  line('LINREG', 'lr', 'LR', [25], (bars, [n]) => linreg(closes(bars), n)),
  {
    // One straight line through the last n closes and a band of k standard
    // deviations of the closes from it; drawn over those n candles only
    name: 'LRC', main: true, params: [100, 2], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    look: { lines: { mid: { dash: true } }, fills: [['up', 'dn', 'accent', 0.07]] },
    calc: (bars, [n, k]) => {
      const c = closes(bars);
      const len = c.length;
      const mid = new Array(len).fill(null);
      const up = mid.slice();
      const dn = mid.slice();
      if (len >= n) {
        const from = len - n;
        const [base, slope] = leastSquares(c, from, n);
        let dev = 0;
        for (let j = 0; j < n; j++) dev += (c[from + j] - (base + slope * j)) ** 2;
        const sd = Math.sqrt(dev / n);
        for (let j = 0; j < n; j++) {
          mid[from + j] = base + slope * j;
          up[from + j] = mid[from + j] + k * sd;
          dn[from + j] = mid[from + j] - k * sd;
        }
      }
      return rows(len, { up, mid, dn });
    },
  },
  {
    // Eight exponential averages: first, first + step, ...
    name: 'RIBBON', main: true, params: [10, 10], lines: Array.from({ length: 8 }, (_, k) => [`m${k + 1}`, `${k + 1}`]),
    look: { ramp: true },
    calc: (bars, [first, step]) => {
      const c = closes(bars);
      const cols = {};
      for (let k = 0; k < 8; k++) cols[`m${k + 1}`] = ema(c, first + k * step);
      return rows(c.length, cols);
    },
  },
  {
    // Two simple averages; `up` / `dn` mark the bar where the fast one crosses the slow one
    name: 'MACROSS', main: true, params: [50, 200], lines: [['fast', 'Fast'], ['slow', 'Slow']],
    look: { marks: [['up', 'up', 'below', 'up'], ['dn', 'down', 'above', 'down']] },
    calc: (bars, [a, b]) => {
      const c = closes(bars);
      const fast = sma(c, a);
      const slow = sma(c, b);
      const up = new Array(c.length).fill(null);
      const dn = up.slice();
      for (let i = 1; i < c.length; i++) {
        if (!has(fast[i - 1]) || !has(slow[i - 1])) continue;
        if (fast[i - 1] <= slow[i - 1] && fast[i] > slow[i]) up[i] = slow[i];
        if (fast[i - 1] >= slow[i - 1] && fast[i] < slow[i]) dn[i] = slow[i];
      }
      return rows(c.length, { fast, slow, up, dn });
    },
  },
  {
    // VWAP that starts anew every period, with bands of the volume-weighted
    // standard deviation of the typical price around it
    name: 'VWAPB', main: true, params: [1, 1, 2], lines: [['vwap', 'VWAP'], ['up1', 'UP1'], ['dn1', 'DN1'], ['up2', 'UP2'], ['dn2', 'DN2']],
    look: { lines: { vwap: { width: 2, gap: 'seq', color: 0 }, up1: { gap: 'seq', color: 2 }, dn1: { gap: 'seq', color: 2 }, up2: { gap: 'seq', color: 7 }, dn2: { gap: 'seq', color: 7 } }, fills: [['up1', 'dn1', 2, 0.06]], tiny: ['vwap', 'up1', 'dn1'] },
    calc: (bars, [period, k1, k2]) => {
      const p = fitPeriod(period, barStep(bars));
      const cols = { vwap: [], up1: [], dn1: [], up2: [], dn2: [], seq: [] };
      let key = null;
      let seq = 0;
      let pv = 0;
      let pv2 = 0;
      let vol = 0;
      for (const b of bars) {
        const k = periodKey(b.timestamp, p);
        if (k !== key) {
          key = k;
          seq++;
          pv = 0;
          pv2 = 0;
          vol = 0;
        }
        const tp = (b.high + b.low + b.close) / 3;
        const v = b.volume || 0;
        pv += tp * v;
        pv2 += tp * tp * v;
        vol += v;
        const m = vol ? pv / vol : null;
        const sd = vol ? Math.sqrt(Math.max(0, pv2 / vol - m * m)) : null;
        cols.vwap.push(m);
        cols.up1.push(vol ? m + k1 * sd : null);
        cols.dn1.push(vol ? m - k1 * sd : null);
        cols.up2.push(vol ? m + k2 * sd : null);
        cols.dn2.push(vol ? m - k2 * sd : null);
        cols.seq.push(vol ? seq : null);
      }
      return rows(bars.length, cols);
    },
  },
  {
    // VWAP counted from one date on (YYYYMMDD). 0 — from the start of the
    // year on daily and longer candles, from Monday of the last week inside a day
    name: 'AVWAP', main: true, params: [0], lines: [['avwap', 'AVWAP']],
    look: { lines: { avwap: { width: 2 } } },
    calc: (bars, [date]) => {
      const len = bars.length;
      const out = new Array(len).fill(null);
      if (!len) return rows(0, {});
      const last = bars[len - 1].timestamp;
      const from = date > 0
        ? Date.UTC(Math.floor(date / 10000), (Math.floor(date / 100) % 100) - 1, date % 100)
        : barStep(bars) < DAY ? (periodKey(last, 2) * 7 - 3) * DAY : Date.UTC(new Date(last).getUTCFullYear(), 0, 1);
      // The first candle on the chart is later than the start: the true line cannot be counted yet
      if (bars[0].timestamp > from) {
        const res = rows(len, {});
        res.note = 'history';
        return res;
      }
      let pv = 0;
      let vol = 0;
      for (let i = 0; i < len; i++) {
        if (bars[i].timestamp < from) continue;
        const v = bars[i].volume || 0;
        pv += ((bars[i].high + bars[i].low + bars[i].close) / 3) * v;
        vol += v;
        if (vol) out[i] = pv / vol;
      }
      return rows(len, { avwap: out });
    },
  },
  {
    // Chandelier Exit: the highest high of n bars minus k ATR — a stop for a
    // long position; the lowest low plus k ATR — for a short one
    name: 'CHANDELIER', main: true, params: [22, 3], lines: [['long', 'Long'], ['short', 'Short']],
    look: { lines: { long: { color: 'up' }, short: { color: 'down' } } },
    calc: (bars, [n, k]) => {
      const atr = atrOf(bars, n);
      return rows(bars.length, { long: zip(highest(col(bars, 'high'), n), atr, (h, a) => h - k * a), short: zip(lowest(col(bars, 'low'), n), atr, (l, a) => l + k * a) });
    },
  },
  {
    // Williams Alligator: smoothed averages of the median price, each drawn
    // several bars ahead (8, 5 and 3); the part beyond the last candle — `future`
    name: 'ALLIGATOR', main: true, params: [13, 8, 5], lines: [['jaw', 'Jaw'], ['teeth', 'Teeth'], ['lips', 'Lips']],
    look: { lines: { jaw: { color: 2 }, teeth: { color: 'down' }, lips: { color: 'up' } }, future: true },
    calc: (bars, p) => {
      const med = hl2(bars);
      const len = bars.length;
      const raw = { jaw: rma(med, p[0]), teeth: rma(med, p[1]), lips: rma(med, p[2]) };
      const cols = {};
      for (const [key, shift] of Object.entries(GATOR_SHIFT)) cols[key] = ago(raw[key], shift);
      const out = rows(len, cols);
      out.future = [];
      for (let k = 1; k <= GATOR_SHIFT.jaw; k++) {
        const o = {};
        for (const [key, shift] of Object.entries(GATOR_SHIFT)) {
          const v = k <= shift && len - 1 + k - shift >= 0 ? raw[key][len - 1 + k - shift] : null;
          if (has(v)) o[key] = v;
        }
        out.future.push(o);
      }
      return out;
    },
  },
  {
    // Aroon: how recently, within the last n bars, the highest high (Up) and
    // the lowest low (Down) were made: 100 — on this bar, 0 — n bars ago
    name: 'AROON', main: false, params: [25], lines: [['up', 'Up'], ['dn', 'Down']], scale: [0, 100],
    look: { lines: { up: { color: 'up' }, dn: { color: 'down' } }, levels: [30, 70] },
    calc: (bars, [n]) => {
      const up = new Array(bars.length).fill(null);
      const dn = up.slice();
      for (let i = n; i < bars.length; i++) {
        let hi = i - n;
        let lo = i - n;
        for (let j = i - n + 1; j <= i; j++) {
          if (bars[j].high >= bars[hi].high) hi = j;
          if (bars[j].low <= bars[lo].low) lo = j;
        }
        up[i] = (100 * (n - (i - hi))) / n;
        dn[i] = (100 * (n - (i - lo))) / n;
      }
      return rows(bars.length, { up, dn });
    },
  },
  {
    // Vortex: VI+ = sum |high − previous low| / sum of true ranges, VI− = sum |low − previous high| / the same
    name: 'VORTEX', main: false, params: [14], lines: [['plus', 'VI+'], ['minus', 'VI-']],
    look: { lines: { plus: { color: 'up' }, minus: { color: 'down' } } },
    calc: (bars, [n]) => {
      const tr = sum(range1(bars), n);
      const vp = sum(bars.map((b, i) => (i ? Math.abs(b.high - bars[i - 1].low) : null)), n);
      const vm = sum(bars.map((b, i) => (i ? Math.abs(b.low - bars[i - 1].high) : null)), n);
      return rows(bars.length, { plus: zip(vp, tr, (a, t) => (t ? a / t : null)), minus: zip(vm, tr, (a, t) => (t ? a / t : null)) });
    },
  },
  // Choppiness: 100 × log10(sum of true ranges / (highest high − lowest low)) / log10(n)
  pane('CHOP', 'chop', 'CHOP', [14], (bars, [n]) => {
    const tr = sum(trueRange(bars), n);
    const hi = highest(col(bars, 'high'), n);
    const lo = lowest(col(bars, 'low'), n);
    return tr.map((t, i) => (has(t) && has(hi[i]) && hi[i] > lo[i] && t > 0 && n > 1 ? (100 * Math.log10(t / (hi[i] - lo[i]))) / Math.log10(n) : null));
  }, { scale: [0, 100], look: { levels: [38.2, 61.8] } }),

  // ------------------------------------------------------------ oscillators
  // Ultimate Oscillator: buying pressure / true range over three windows, weighted 4 : 2 : 1
  pane('UO', 'uo', 'UO', [7, 14, 28], (bars, [a, b, c]) => {
    const bp = bars.map((x, i) => (i ? x.close - Math.min(x.low, bars[i - 1].close) : null));
    const tr = range1(bars);
    const avg = (n) => ratio(sum(bp, n), sum(tr, n));
    const [x, y, z] = [avg(a), avg(b), avg(c)];
    return x.map((v, i) => (has(v) && has(y[i]) && has(z[i]) ? (100 * (4 * v + 2 * y[i] + z[i])) / 7 : null));
  }, { scale: [0, 100], look: { levels: [30, 70] } }),
  // Accelerator: the Awesome Oscillator minus its own simple average
  pane('AC', 'ac', 'AC', [5, 34, 5], (bars, [a, b, c]) => {
    const med = hl2(bars);
    const ao = zip(sma(med, a), sma(med, b), (x, y) => x - y);
    return zip(ao, sma(ao, c), (x, y) => x - y);
  }, { look: { lines: { ac: { as: 'hist', by: 'rise' } } } }),
  // Coppock curve: a weighted average of the sum of two rates of change
  pane('COPPOCK', 'cc', 'Coppock', [14, 11, 10], (bars, [a, b, n]) => {
    const c = closes(bars);
    return wma(zip(roc(c, a), roc(c, b), (x, y) => x + y), n);
  }, { look: { levels: [0] } }),
  // Detrended price: the close n / 2 + 1 bars back minus the simple average
  pane('DPO', 'dpo', 'DPO', [20], (bars, [n]) => {
    const c = closes(bars);
    return zip(ago(c, Math.floor(n / 2) + 1), sma(c, n), (x, m) => x - m);
  }, { look: { levels: [0] } }),
  {
    // Know Sure Thing: four smoothed rates of change weighted 1, 2, 3, 4, and a signal line
    name: 'KST', main: false, params: [10, 15, 20, 30, 9], lines: [['kst', 'KST'], ['signal', 'Signal']],
    look: { levels: [0] },
    calc: (bars, [a, b, c, d, s]) => {
      const x = closes(bars);
      const parts = [sma(roc(x, a), 10), sma(roc(x, b), 10), sma(roc(x, c), 10), sma(roc(x, d), 15)];
      const kst = parts[0].map((v, i) => (parts.every((p) => has(p[i])) ? v + 2 * parts[1][i] + 3 * parts[2][i] + 4 * parts[3][i] : null));
      return rows(x.length, { kst, signal: sma(kst, s) });
    },
  },
  {
    // Elder Ray: bull power = high − EMA, bear power = low − EMA
    name: 'ELDERRAY', main: false, params: [13], lines: [['bull', 'Bull'], ['bear', 'Bear']],
    look: { lines: { bull: { as: 'hist', color: 'up' }, bear: { as: 'hist', color: 'down' } } },
    calc: (bars, [n]) => {
      const e = ema(closes(bars), n);
      return rows(bars.length, { bull: each(e, (x, i) => bars[i].high - x), bear: each(e, (x, i) => bars[i].low - x) });
    },
  },
  // Chande Momentum: 100 × (sum of rises − sum of falls) / (sum of rises + sum of falls) over n bars
  pane('CMO', 'cmo', 'CMO', [14], (bars, [n]) => {
    const d = diff(closes(bars));
    const up = sum(each(d, (x) => Math.max(x, 0)), n);
    const dn = sum(each(d, (x) => Math.max(-x, 0)), n);
    return zip(up, dn, (u, w) => (u + w ? (100 * (u - w)) / (u + w) : 0));
  }, { scale: [-100, 100], look: { levels: [-50, 0, 50] } }),
  {
    // Relative Vigor Index: (close − open) against (high − low), both smoothed
    // with weights 1, 2, 2, 1 over four bars and summed over n; the signal is
    // the same four-bar smoothing of the index
    name: 'RVGI', main: false, params: [10], lines: [['rvgi', 'RVGI'], ['signal', 'Signal']],
    look: { levels: [0] },
    calc: (bars, [n]) => {
      const tri = (a) => a.map((x, i) => (i >= 3 && has(x) && has(a[i - 3]) ? (x + 2 * a[i - 1] + 2 * a[i - 2] + a[i - 3]) / 6 : null));
      const num = sum(tri(bars.map((b) => b.close - b.open)), n);
      const den = sum(tri(bars.map((b) => b.high - b.low)), n);
      const rvgi = zip(num, den, (x, y) => (y ? x / y : 0));
      return rows(bars.length, { rvgi, signal: tri(rvgi) });
    },
  },
  // Connors RSI: the average of a short RSI, the RSI of the up/down streak and the percent rank of the last one-bar change
  pane('CRSI', 'crsi', 'CRSI', [3, 2, 100], (bars, [a, b, n]) => {
    const c = closes(bars);
    const streak = [0];
    for (let i = 1; i < c.length; i++) streak.push(c[i] > c[i - 1] ? Math.max(streak[i - 1], 0) + 1 : c[i] < c[i - 1] ? Math.min(streak[i - 1], 0) - 1 : 0);
    const ret = roc(c, 1);
    const rank = ret.map((x, i) => {
      if (i < n + 1 || !has(x)) return null;
      let below = 0;
      for (let j = i - n; j < i; j++) if (has(ret[j]) && ret[j] < x) below++;
      return (100 * below) / n;
    });
    const r1 = rsi(c, a);
    const r2 = rsi(streak, b);
    return rank.map((x, i) => (has(x) && has(r1[i]) && has(r2[i]) ? (r1[i] + r2[i] + x) / 3 : null));
  }, { scale: [0, 100], look: { levels: [10, 90] } }),
  {
    // Fisher Transform of the median price placed inside its n-bar range (Ehlers)
    name: 'FISHER', main: false, params: [10], lines: [['fisher', 'Fisher'], ['trigger', 'Trigger']],
    look: { levels: [0] },
    calc: (bars, [n]) => {
      const med = hl2(bars);
      const hi = highest(med, n);
      const lo = lowest(med, n);
      const fisher = new Array(med.length).fill(null);
      let v = 0;
      let f = 0;
      for (let i = 0; i < med.length; i++) {
        if (!has(hi[i])) continue;
        const pos = hi[i] > lo[i] ? (med[i] - lo[i]) / (hi[i] - lo[i]) : 0.5;
        v = Math.max(-0.999, Math.min(0.999, 0.66 * (pos - 0.5) + 0.67 * v));
        f = 0.5 * Math.log((1 + v) / (1 - v)) + 0.5 * f;
        fisher[i] = f;
      }
      return rows(med.length, { fisher, trigger: ago(fisher, 1) });
    },
  },
  // Schaff Trend Cycle: the stochastic of MACD, smoothed by half, taken twice
  pane('STC', 'stc', 'STC', [23, 50, 10], (bars, [fast, slow, cycle]) => {
    const c = closes(bars);
    const macd = zip(ema(c, fast), ema(c, slow), (x, y) => x - y);
    const pass = (src) => {
      const hi = highest(src, cycle);
      const lo = lowest(src, cycle);
      let k = 0;
      let d = null;
      return src.map((x, i) => {
        if (!has(hi[i])) return null;
        if (hi[i] > lo[i]) k = (100 * (x - lo[i])) / (hi[i] - lo[i]);
        d = d === null ? k : d + 0.5 * (k - d);
        return d;
      });
    };
    return pass(pass(macd));
  }, { scale: [0, 100], look: { levels: [25, 75] } }),
  {
    // True Strength Index: the double-smoothed change of the price over the double-smoothed absolute change
    name: 'TSI', main: false, params: [25, 13, 13], lines: [['tsi', 'TSI'], ['signal', 'Signal']],
    look: { levels: [0] },
    calc: (bars, [long, short, sig]) => {
      const m = diff(closes(bars));
      const tsi = zip(ema(ema(m, long), short), ema(ema(each(m, Math.abs), long), short), (x, y) => (y ? (100 * x) / y : 0));
      return rows(bars.length, { tsi, signal: ema(tsi, sig) });
    },
  },
  {
    // Percentage Price Oscillator: MACD as a percent of the slow average
    name: 'PPO', main: false, params: [12, 26, 9], lines: [['ppo', 'PPO'], ['signal', 'Signal'], ['hist', 'Hist']],
    look: { lines: { hist: { as: 'hist', by: 'sign' } } },
    calc: (bars, [fast, slow, sig]) => {
      const c = closes(bars);
      const ppo = zip(ema(c, fast), ema(c, slow), (x, y) => (y ? (100 * (x - y)) / y : null));
      const signal = ema(ppo, sig);
      return rows(c.length, { ppo, signal, hist: zip(ppo, signal, (x, y) => x - y) });
    },
  },
  // Balance of Power: (close − open) / (high − low), averaged
  pane('BOP', 'bop', 'BOP', [14], (bars, [n]) => sma(bars.map((b) => (b.high > b.low ? (b.close - b.open) / (b.high - b.low) : 0)), n), { scale: [-1, 1], look: { levels: [0] } }),
  {
    // Squeeze: Bollinger Bands inside the Keltner Channel (`on` = 1) mean low
    // volatility; the columns are the momentum — the least squares value of the
    // close minus the middle of the n-bar range and the average
    name: 'SQUEEZE', main: false, params: [20, 2, 1.5], lines: [['mom', 'Mom']],
    look: { lines: { mom: { as: 'hist', by: 'rise' } }, dots: [['dot', 'on', 'down', 'up']] },
    calc: (bars, [n, bb, kc]) => {
      const c = closes(bars);
      const basis = sma(c, n);
      const sd = stdev(c, n);
      const rng = sma(trueRange(bars), n);
      const hi = highest(col(bars, 'high'), n);
      const lo = lowest(col(bars, 'low'), n);
      const src = c.map((x, i) => (has(basis[i]) ? x - ((hi[i] + lo[i]) / 2 + basis[i]) / 2 : null));
      return rows(c.length, { mom: linreg(src, n), dot: each(basis, () => 0), on: each(basis, (_, i) => (bb * sd[i] < kc * rng[i] ? 1 : 0)) });
    },
  },

  // ------------------------------------------------------------ volume
  // Accumulation / Distribution: the running sum of volume × ((close − low) − (high − close)) / (high − low)
  pane('ADL', 'adl', 'A/D', [], (bars) => {
    let acc = 0;
    return bars.map((b) => (acc += b.high > b.low ? (((b.close - b.low) - (b.high - b.close)) / (b.high - b.low)) * (b.volume || 0) : 0));
  }),
  // Chaikin Oscillator: the fast EMA of the A/D line minus the slow one
  pane('CHO', 'cho', 'CHO', [3, 10], (bars, [fast, slow]) => {
    let acc = 0;
    const adl = bars.map((b) => (acc += b.high > b.low ? (((b.close - b.low) - (b.high - b.close)) / (b.high - b.low)) * (b.volume || 0) : 0));
    return zip(ema(adl, fast), ema(adl, slow), (x, y) => x - y);
  }, { look: { levels: [0] } }),
  // Force Index: EMA of (close − previous close) × volume
  pane('FORCE', 'fi', 'FI', [13], (bars, [n]) => ema(bars.map((b, i) => (i ? (b.close - bars[i - 1].close) * (b.volume || 0) : null)), n), { look: { levels: [0] } }),
  {
    // Klinger: volume force = volume × |2 × dm / cm − 1| × trend × 100, where
    // trend is the direction of high + low + close, dm = high − low and cm — dm
    // summed while the trend holds; the oscillator is the difference of two EMAs of it
    name: 'KVO', main: false, params: [34, 55, 13], lines: [['kvo', 'KVO'], ['signal', 'Signal']],
    look: { levels: [0] },
    calc: (bars, [fast, slow, sig]) => {
      const vf = [null];
      let trend = 0;
      let cm = 0;
      for (let i = 1; i < bars.length; i++) {
        const b = bars[i];
        const p = bars[i - 1];
        const t = b.high + b.low + b.close > p.high + p.low + p.close ? 1 : -1;
        const dm = b.high - b.low;
        cm = (t === trend ? cm : p.high - p.low) + dm;
        vf.push(cm ? (b.volume || 0) * Math.abs((2 * dm) / cm - 1) * t * 100 : 0);
        trend = t;
      }
      const kvo = zip(ema(vf, fast), ema(vf, slow), (x, y) => x - y);
      return rows(bars.length, { kvo, signal: ema(kvo, sig) });
    },
  },
  // Volume Oscillator: the fast EMA of volume against the slow one, percent
  pane('VOSC', 'vosc', 'VOSC', [5, 10], (bars, [fast, slow]) => {
    const v = volumes(bars);
    return zip(ema(v, fast), ema(v, slow), (x, y) => (y ? (100 * (x - y)) / y : null));
  }, { look: { lines: { vosc: { as: 'hist', by: 'sign' } } } }),
  {
    // Relative volume: the volume of the bar over the average of the n bars
    // before it; `dir` (the candle went up or down) only colors the columns
    name: 'RVOL', main: false, params: [20], lines: [['rvol', 'RVOL']],
    look: { lines: { rvol: { as: 'hist', by: 'dir' } }, levels: [1] },
    calc: (bars, [n]) => {
      const avg = ago(sma(volumes(bars), n), 1);
      return rows(bars.length, { rvol: each(avg, (a, i) => (a ? (bars[i].volume || 0) / a : null)), dir: each(avg, (a, i) => (bars[i].close < bars[i].open ? -1 : 1)) });
    },
  },
  ...[['NVI', -1], ['PVI', 1]].map(([name, side]) => ({
    // Negative / Positive Volume Index: starts at 1000 and takes the percent
    // change of the close only on bars whose volume is lower / higher than on the bar before
    name, main: false, params: [255], lines: [[name.toLowerCase(), name], ['signal', 'EMA']],
    calc: (bars, [n]) => {
      let v = 1000;
      const idx = bars.map((b, i) => {
        if (i && bars[i - 1].close && Math.sign((b.volume || 0) - (bars[i - 1].volume || 0)) === side) v += (v * (b.close - bars[i - 1].close)) / bars[i - 1].close;
        return v;
      });
      return rows(bars.length, { [name.toLowerCase()]: idx, signal: ema(idx, n) });
    },
  })),

  // ------------------------------------------------------------ volatility
  {
    // Close ± k ATR: how far a stop sits from the price in average ranges
    name: 'ATRBANDS', main: true, params: [14, 3], lines: [['up', 'UP'], ['dn', 'DN']],
    calc: (bars, [n, k]) => {
      const atr = atrOf(bars, n);
      return rows(bars.length, { up: each(atr, (a, i) => bars[i].close + k * a), dn: each(atr, (a, i) => bars[i].close - k * a) });
    },
  },
  // ATR as a percent of the close
  pane('NATR', 'natr', 'NATR', [14], (bars, [n]) => each(atrOf(bars, n), (a, i) => (bars[i].close ? (100 * a) / bars[i].close : null))),
  // %B: where the close is between the Bollinger Bands — 0 on the lower, 1 on the upper
  pane('PCTB', 'b', '%B', [20, 2], (bars, [n, k]) => {
    const c = closes(bars);
    return zip(sma(c, n), stdev(c, n), (m, sd, i) => (sd ? (c[i] - (m - k * sd)) / (2 * k * sd) : 0.5));
  }, { look: { levels: [0, 0.5, 1] } }),
  // Bandwidth: the distance between the Bollinger Bands as a percent of the middle one
  pane('BBW', 'bbw', 'BBW', [20, 2], (bars, [n, k]) => {
    const c = closes(bars);
    return zip(sma(c, n), stdev(c, n), (m, sd) => (m ? (100 * 2 * k * sd) / m : null));
  }),
  // Relative Volatility Index: RSI built on the standard deviation — it is added to the rises on up bars and to the falls on down bars (Wilder's smoothing)
  pane('RVI', 'rvi', 'RVI', [10, 14], (bars, [n, m]) => {
    const c = closes(bars);
    const sd = stdev(c, n);
    const up = rma(sd.map((s, i) => (has(s) && i ? (c[i] > c[i - 1] ? s : 0) : null)), m);
    const dn = rma(sd.map((s, i) => (has(s) && i ? (c[i] < c[i - 1] ? s : 0) : null)), m);
    return zip(up, dn, (u, d) => (u + d ? (100 * u) / (u + d) : 50));
  }, { scale: [0, 100], look: { levels: [50] } }),
  // Chaikin Volatility: the change of the EMA of the high–low range over m bars, percent
  pane('CHV', 'chv', 'CHV', [10, 10], (bars, [n, m]) => roc(ema(bars.map((b) => b.high - b.low), n), m), { look: { levels: [0] } }),
  // Mass Index: the sum over m bars of EMA(range) / EMA(EMA(range))
  pane('MASS', 'mass', 'Mass', [9, 25], (bars, [n, m]) => {
    const e1 = ema(bars.map((b) => b.high - b.low), n);
    return sum(zip(e1, ema(e1, n), (x, y) => (y ? x / y : 1)), m);
  }, { look: { levels: [26.5, 27] } }),
  // Ulcer Index: the root mean square of the percent drawdown of the close from its n-bar high
  pane('UI', 'ui', 'UI', [14], (bars, [n]) => {
    const c = closes(bars);
    const dd = zip(c, highest(c, n), (x, m) => (m ? ((100 * (x - m)) / m) ** 2 : 0));
    return each(sma(dd, n), Math.sqrt);
  }),

  // ------------------------------------------------------------ levels
  {
    // Pivot points from the previous period. type: 1 classic, 2 Fibonacci,
    // 3 Camarilla (adds R4 / S4), 4 Woodie. period: 0 auto (a day inside a day,
    // a month on daily candles, a year above), 1 day, 2 week, 3 month, 4 year
    name: 'PIVOT', main: true, params: [1, 0], lines: [['p', 'P'], ['r1', 'R1'], ['r2', 'R2'], ['r3', 'R3'], ['r4', 'R4'], ['s1', 'S1'], ['s2', 'S2'], ['s3', 'S3'], ['s4', 'S4']],
    look: { lines: { p: { as: 'step', color: 0 }, r1: { as: 'step', color: 'down' }, r2: { as: 'step', color: 'down' }, r3: { as: 'step', color: 'down' }, r4: { as: 'step', color: 'down' }, s1: { as: 'step', color: 'up' }, s2: { as: 'step', color: 'up' }, s3: { as: 'step', color: 'up' }, s4: { as: 'step', color: 'up' } }, labels: true, tiny: ['p', 'r1', 's1'] },
    calc: (bars, [type, choice]) => {
      const per = previousPeriods(bars, periodChoice(choice, autoPivot, barStep(bars)));
      return per.map((x) => (x.prev ? pivotLevels(type, x.prev.high, x.prev.low, x.prev.close, x.open) : {}));
    },
  },
  {
    // High, low and close of the previous period. period: 0 auto (a day inside
    // a day, a week on daily candles, a month on weekly), 1 day, 2 week, 3 month, 4 year
    name: 'PREVHLC', main: true, params: [0], lines: [['ph', 'High'], ['pl', 'Low'], ['pc', 'Close']],
    look: { lines: { ph: { as: 'step', color: 'down' }, pl: { as: 'step', color: 'up' }, pc: { as: 'step', color: 'muted', dash: true } }, labels: true },
    calc: (bars, [choice]) => previousPeriods(bars, periodChoice(choice, autoPrev, barStep(bars))).map((x) => (x.prev ? { ph: x.prev.high, pl: x.prev.low, pc: x.prev.close } : {})),
  },
  {
    // The highest high and the lowest low of the last 365 days; nothing until the chart holds a full year
    name: 'WEEK52', main: true, params: [], lines: [['hi', 'High'], ['lo', 'Low']],
    look: { lines: { hi: { as: 'step', color: 'up' }, lo: { as: 'step', color: 'down' } }, labels: true },
    calc: (bars) => {
      const span = 365 * DAY;
      const step = barStep(bars);
      const out = bars.map(() => ({}));
      const hi = [];
      const lo = [];
      let a = 0;
      let b = 0;
      for (let i = 0; i < bars.length; i++) {
        const from = bars[i].timestamp - span;
        while (hi.length > a && bars[hi[hi.length - 1]].high <= bars[i].high) hi.pop();
        hi.push(i);
        while (lo.length > b && bars[lo[lo.length - 1]].low >= bars[i].low) lo.pop();
        lo.push(i);
        while (bars[hi[a]].timestamp <= from) a++;
        while (bars[lo[b]].timestamp <= from) b++;
        if (bars[0].timestamp <= from + step) out[i] = { hi: bars[hi[a]].high, lo: bars[lo[b]].low };
      }
      if (bars.length && !Object.keys(out[out.length - 1]).length) out.note = 'history';
      return out;
    },
  },
  {
    // Fibonacci retracement of the last swing (see ZIGZAG): 0 — where the move
    // is now, 1 — where it started; drawn from the start of the move
    name: 'AUTOFIB', main: true, params: [5], lines: FIB.map(([key, r]) => [key, String(r)]),
    look: { lines: Object.fromEntries(FIB.map(([key], k) => [key, { as: 'step', color: k === 0 || k === FIB.length - 1 ? 'muted' : k }])), labels: true, tiny: ['f0', 'f382', 'f618', 'f1'] },
    calc: (bars, [pct]) => {
      const pts = swings(bars, pct);
      const out = bars.map(() => ({}));
      if (pts.length < 2) return out;
      const start = pts[pts.length - 2];
      const end = pts[pts.length - 1];
      const levels = Object.fromEntries(FIB.map(([key, r]) => [key, end.v - r * (end.v - start.v)]));
      for (let i = start.i; i < bars.length; i++) out[i] = levels;
      return out;
    },
  },
  {
    // ZigZag: straight lines between swing points that are at least `pct` percent apart
    name: 'ZIGZAG', main: true, params: [5], lines: [['zz', 'ZZ']],
    look: { lines: { zz: { width: 2 } } },
    calc: (bars, [pct]) => {
      const pts = swings(bars, pct);
      const zz = new Array(bars.length).fill(null);
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const b = pts[k];
        for (let i = a.i; i <= b.i; i++) zz[i] = b.i === a.i ? b.v : a.v + ((b.v - a.v) * (i - a.i)) / (b.i - a.i);
      }
      return rows(bars.length, { zz });
    },
  },
  {
    // Williams fractals: a high above the highs of n bars on each side (`up`),
    // a low below the lows of n bars on each side (`dn`); known n bars later
    name: 'FRACTALS', main: true, params: [2], lines: [],
    look: { marks: [['up', 'up', 'above', 'up'], ['dn', 'down', 'below', 'down']] },
    calc: (bars, [n]) => {
      const out = bars.map(() => ({}));
      for (let i = n; i < bars.length - n; i++) {
        let top = true;
        let bottom = true;
        for (let j = i - n; j <= i + n; j++) {
          if (j === i) continue;
          if (bars[j].high >= bars[i].high) top = false;
          if (bars[j].low <= bars[i].low) bottom = false;
        }
        if (top) out[i].up = bars[i].high;
        if (bottom) out[i].dn = bars[i].low;
      }
      return out;
    },
  },
  {
    // Trading sessions as background bands: Tokyo, London, New York — by the
    // local hours of the exchanges; inside a day only
    name: 'SESSIONS', main: true, params: [], lines: [],
    look: { zones: [['asia', 1], ['europe', 2], ['america', 0]] },
    calc: (bars) => (bars.length > 1 && barStep(bars) < DAY ? sessionsAt(bars) : bars.map(() => ({}))),
  },
];

// ---------------------------------------------------------------- settings of every built-in indicator
// One entry per parameter: [label, min, max, step] — a number (a whole one
// unless the step is a fraction); [label, [options], first] — a choice kept
// as a number (first + position); [label, 'date'] — a date kept as YYYYMMDD
// (0 — none). Labels are English phrases translated in indicators.<lang>.i18n.js; a
// label that repeats inside one indicator is numbered when shown.
const LEN = ['Length', 1, 1000];
const AVG = ['Average', 1, 1000];
const FAST = ['Fast', 1, 1000];
const SLOW = ['Slow', 1, 1000];
const SIG = ['Signal', 1, 1000];
const MULT = ['Multiplier', 0.1, 20, 0.1];
const DEV = ['Deviations', 0.1, 10, 0.1];
const REV = ['Reversal, %', 0.1, 50, 0.1];
const PERIOD = ['Period', ['Auto', 'Day', 'Week', 'Month', 'Year'], 0];
export const INDICATOR_INPUTS = {
  MA: [LEN, LEN, LEN, LEN], EMA: [LEN, LEN, LEN], SMA: [LEN, ['Weight', 1, 100]], BBI: [LEN, LEN, LEN, LEN], BOLL: [['Length', 2, 1000], DEV],
  SAR: [['Start, %', 0.1, 100, 0.1], ['Step, %', 0.1, 100, 0.1], ['Maximum, %', 0.1, 100, 0.1]],
  VOL: [AVG, AVG, AVG], MACD: [FAST, SLOW, SIG], RSI: [LEN, LEN, LEN], KDJ: [LEN, ['%K smooth', 1, 100], ['%D smooth', 1, 100]], CCI: [LEN], DMI: [LEN, ['ADXR', 1, 1000]],
  WR: [LEN, LEN, LEN], OBV: [AVG], MTM: [LEN, AVG], ROC: [LEN, AVG], TRIX: [LEN, AVG], AO: [FAST, SLOW], BIAS: [LEN, LEN, LEN], BRAR: [LEN], CR: [LEN, AVG, AVG, AVG, AVG], PSY: [LEN, AVG],
  DMA: [FAST, SLOW, AVG], VR: [LEN, AVG], EMV: [LEN, AVG], PVT: [], AVP: [],
  WMA: [LEN], HMA: [LEN], VWMA: [LEN], DEMA: [LEN], TEMA: [LEN], VWAP: [], DC: [LEN], KC: [LEN, MULT], ENV: [LEN, ['Percent', 0.1, 50, 0.1]],
  ICHIMOKU: [['Tenkan', 1, 500], ['Kijun', 1, 500], ['Span B', 1, 500]], SUPERTREND: [LEN, MULT], ATR: [LEN],
  STOCH: [LEN, ['%K smooth', 1, 100], ['%D smooth', 1, 100]], STOCHRSI: [['RSI', 1, 1000], ['Stochastic', 1, 1000], ['%K smooth', 1, 100], ['%D smooth', 1, 100]],
  MFI: [LEN], CMF: [LEN], STDDEV: [['Length', 2, 1000]], HV: [['Length', 2, 1000], ['Per year', 1, 100000]],
  SMMA: [LEN], KAMA: [LEN, FAST, SLOW], ALMA: [LEN, ['Offset', 0, 1, 0.05], ['Sigma', 0.5, 20, 0.5]], ZLEMA: [LEN], T3: [LEN, ['Factor', 0, 1, 0.05]], MCGINLEY: [LEN], LINREG: [['Length', 2, 1000]],
  LRC: [['Length', 2, 1000], DEV], RIBBON: [['First', 1, 500], ['Step', 1, 100]], MACROSS: [FAST, SLOW],
  VWAPB: [['Period', ['Session', 'Week', 'Month', 'Quarter', 'Year'], 1], ['Band 1', 0, 10, 0.1], ['Band 2', 0, 10, 0.1]], AVWAP: [['Start date', 'date']],
  CHANDELIER: [LEN, MULT], ALLIGATOR: [['Jaw', 1, 500], ['Teeth', 1, 500], ['Lips', 1, 500]], AROON: [LEN], VORTEX: [['Length', 2, 1000]], CHOP: [['Length', 2, 1000]],
  UO: [LEN, LEN, LEN], AC: [FAST, SLOW, AVG], COPPOCK: [['ROC', 1, 500], ['ROC', 1, 500], AVG], DPO: [LEN], KST: [['ROC', 1, 500], ['ROC', 1, 500], ['ROC', 1, 500], ['ROC', 1, 500], SIG],
  ELDERRAY: [LEN], CMO: [LEN], RVGI: [LEN], CRSI: [['RSI', 1, 100], ['Streak', 1, 100], ['Rank', 2, 500]], FISHER: [['Length', 2, 1000]], STC: [FAST, SLOW, ['Cycle', 2, 500]],
  TSI: [SLOW, FAST, SIG], PPO: [FAST, SLOW, SIG], BOP: [LEN], SQUEEZE: [['Length', 2, 500], DEV, MULT],
  ADL: [], CHO: [FAST, SLOW], FORCE: [LEN], KVO: [FAST, SLOW, SIG], VOSC: [FAST, SLOW], RVOL: [LEN], NVI: [AVG], PVI: [AVG],
  ATRBANDS: [LEN, MULT], NATR: [LEN], PCTB: [['Length', 2, 1000], DEV], BBW: [['Length', 2, 1000], DEV], RVI: [['Length', 2, 1000], AVG], CHV: [LEN, ['ROC', 1, 500]], MASS: [LEN, ['Sum', 1, 500]], UI: [LEN],
  PIVOT: [['Type', ['Classic', 'Fibonacci', 'Camarilla', 'Woodie'], 1], PERIOD], PREVHLC: [PERIOD], WEEK52: [], AUTOFIB: [REV], ZIGZAG: [REV], FRACTALS: [['Bars a side', 1, 50]], SESSIONS: [],
};
export const inputKind = (input) => (Array.isArray(input?.[1]) ? 'choice' : input?.[1] === 'date' ? 'date' : 'number');
/** One parameter brought into its range; anything that is not a number becomes the default. */
export function fitInput(input, value, fallback) {
  let v = Number(value);
  if (!Number.isFinite(v) || value === null || value === '') v = Number(fallback);
  const kind = inputKind(input);
  if (kind === 'choice') {
    v = Math.round(v);
    return v >= input[2] && v < input[2] + input[1].length ? v : Number(fallback);
  }
  if (kind === 'date') {
    v = Math.round(v);
    const month = Math.floor(v / 100) % 100;
    const day = v % 100;
    return v >= 19000101 && v <= 99991231 && month >= 1 && month <= 12 && day >= 1 && day <= 31 ? v : 0;
  }
  if (!Number.isFinite(v)) return 0;
  const step = input[3] || 1;
  v = Math.min(input[2], Math.max(input[1], v));
  return Number.isInteger(step) ? Math.round(v) : v;
}
/** Parameters of an indicator ready for its calculation: as many as it has, each in its range. */
export const fitParams = (name, params, defaults) => (INDICATOR_INPUTS[name] || []).map((input, k) => fitInput(input, params?.[k], defaults?.[k]));
// A saved or shared chart may carry any numbers: the calculation always gets its parameters in range
for (const ind of PACK_INDICATORS) {
  const raw = ind.calc;
  const defaults = ind.params;
  ind.calc = (bars, params) => raw(bars || [], fitParams(ind.name, params?.length ? params : defaults, defaults));
}

// ---------------------------------------------------------------- the painter
// indicatorTemplate() turns an entry into an indicator of the chart engine.
// `look` of an entry:
//   lines: { key: { as, color, by, width, dash, gap } } —
//     as: 'hist' (columns from zero), 'step' (a level: a horizontal stroke per
//       candle with no slope between different values; levels are painted here
//       and do not stretch the price scale), 'hide' (a value in the legend only);
//     color: 'up' | 'down' | 'muted' | 'accent' | a number of the line palette;
//     by: what picks 'up' or 'down' per candle — 'sign' (of the value), 'rise'
//       (against the value before) or a key of the row (its sign);
//     gap: a key of the row — the line is not joined where that value changes;
//   fills: [[keyA, keyB, color | 'updown', opacity]] — the area between two lines;
//   levels: [value] — dashed guide lines; marks: [[key, 'up' | 'down',
//   'above' | 'below', color]] — triangles at the value of `key`; dots:
//   [[key, byKey, colorWhenSet, colorOtherwise]]; zones: [[key, palette number]]
//   — background bands where row[key] is set; labels: true — the legend title
//   of a line next to its last value; ramp: true — lines fade from the first
//   to the last; future: true — the result's `future` rows are drawn beyond
//   the last candle; tiny: [keys] — the only lines kept on a tiny pane (the
//   charts of a 12 or 16 layout), so that the candles stay readable.
// `env` comes from the terminal: tone(name) → CSS color, alpha(color, opacity),
// font, lineColors, word(text) → translation.
const precisionFor = (maxAbs) => (!(maxAbs > 0) ? 2 : maxAbs >= 10 ? 2 : maxAbs >= 1 ? 3 : maxAbs >= 0.01 ? 4 : maxAbs >= 0.0001 ? 6 : 8);
/** Whether a pane is too small for texts and thick fills: the small charts of big layouts. */
export const isSmallPane = (bounding) => bounding.width < 420 || bounding.height < 150;
/** The pane of a chart in the biggest layouts: only the main lines of a many-line indicator are drawn. */
export const isTinyPane = (bounding) => bounding.width < 240 || bounding.height < 100;
/** Text of a parameter for the legend: an option of a choice, a date, or the number itself. */
export function inputText(input, value, word = (s) => s) {
  const kind = inputKind(input);
  if (kind === 'choice') return word(input[1][Math.round(value) - input[2]] || '');
  if (kind === 'date') return value > 0 ? `${Math.floor(value / 10000)}-${String(Math.floor(value / 100) % 100).padStart(2, '0')}-${String(value % 100).padStart(2, '0')}` : word('Auto');
  return String(value);
}
export function indicatorTemplate(ind, env) {
  const look = ind.look || {};
  const styleOf = look.lines || {};
  const inputs = INDICATOR_INPUTS[ind.name] || [];
  const keys = ind.lines.map(([key]) => key);
  const paletteAt = (k) => env.lineColors[((k % env.lineColors.length) + env.lineColors.length) % env.lineColors.length];
  const tone = (c) => (typeof c === 'number' ? paletteAt(c) : env.tone(c));
  // Color of a line at a candle: fixed, or 'up' / 'down' by the rule of `by`
  const colorAt = (o, key, data) => {
    if (o.by) {
      const row = data.current || {};
      const v = o.by === 'sign' ? row[key] : o.by === 'rise' ? row[key] - (data.prev?.[key] ?? row[key]) : row[o.by];
      return env.tone(v < 0 ? 'down' : 'up');
    }
    return o.color === undefined ? null : tone(o.color);
  };
  const state = new WeakMap(); // engine indicator → { small, tiny }
  const NONE = 'rgba(0,0,0,0)';
  // A line that a tiny pane leaves out
  const dropped = (indicator, key, k) => Boolean(state.get(indicator)?.tiny) && (look.tiny ? !look.tiny.includes(key) : look.ramp ? ![0, 3, keys.length - 1].includes(k) : false);
  // Levels are not figures of the engine: it would fit the price scale to them and squeeze the candles
  const steps = ind.lines.filter(([key]) => (styleOf[key] || {}).as === 'step');
  const figures = ind.lines.filter((x) => !steps.includes(x)).map(([key, title], k) => {
    const o = styleOf[key] || {};
    const fig = { key };
    if (title) fig.title = `${title}: `;
    if (o.as === 'hide') return fig;
    if (o.as === 'hist') {
      fig.type = 'bar';
      fig.baseValue = 0;
      fig.styles = ({ data }) => {
        const c = colorAt(o.by || o.color !== undefined ? o : { by: 'sign' }, key, data);
        return { style: 'fill', color: env.alpha(c, 0.75), borderColor: c };
      };
      return fig;
    }
    fig.type = 'line';
    fig.styles = ({ data, indicator }) => {
      const st = { size: o.width || 1 };
      if (o.dash) {
        st.style = 'dashed';
        st.dashedValue = [4, 3];
      }
      const c = dropped(indicator, key, k) ? NONE : look.ramp ? env.alpha(paletteAt(2), state.get(indicator)?.small ? (k % 2 ? 0 : 0.8) : 1 - (0.75 * k) / Math.max(1, keys.length - 1)) : colorAt(o, key, data);
      if (c) st.color = c;
      return st;
    };
    if (o.gap) fig.attrs = ({ data, coordinate }) => (data.next && data.current && data.next[o.gap] !== data.current[o.gap] ? { coordinates: [{ x: coordinate.current.x, y: coordinate.current[key] }, { x: coordinate.current.x, y: coordinate.current[key] }] } : undefined);
    return fig;
  });
  // Dots and marks are painted in draw(); a figure without a type keeps their values in the scale of the pane
  for (const [key] of look.dots || []) figures.push({ key });
  const defaultColor = (key) => {
    const o = styleOf[key] || {};
    return o.color !== undefined ? tone(o.color) : paletteAt(keys.indexOf(key));
  };

  function draw({ ctx: g, chart, indicator, bounding, xAxis, yAxis }) {
    const res = indicator.result || [];
    const future = (look.future && res.future) || [];
    const range = chart.getVisibleRange();
    const from = Math.max(0, range.from - 1);
    const to = Math.min(res.length + future.length, range.to + 2);
    const small = isSmallPane(bounding);
    const tiny = isTinyPane(bounding);
    state.set(indicator, { small, tiny });
    const at = (i) => (i < res.length ? res[i] : future[i - res.length]) || {};
    const X = (i) => xAxis.convertToPixel(i);
    const Y = (v) => yAxis.convertToPixel(v);
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    g.lineJoin = 'round';

    // Background bands of sessions, behind everything already painted
    if (look.zones && !small) {
      const half = Math.max(0.5, (X(1) - X(0)) / 2);
      g.globalCompositeOperation = 'destination-over';
      for (const [key, color] of look.zones) {
        g.fillStyle = env.alpha(paletteAt(color), 0.08);
        let start = -1;
        for (let i = from; i <= to; i++) {
          const inside = i < to && at(i)[key] === 1;
          if (inside && start < 0) start = i;
          if (!inside && start >= 0) {
            g.fillRect(X(start) - half, 0, X(i - 1) - X(start) + 2 * half, bounding.height);
            start = -1;
          }
        }
      }
      g.globalCompositeOperation = 'source-over';
    }
    // Areas between two lines: one path per color, behind the candles
    for (const [a, b, color, opacity] of look.fills || []) {
      const paths = { up: [], down: [] };
      for (let i = from; i < to - 1; i++) {
        const p = at(i);
        const q = at(i + 1);
        if (!num(p[a]) || !num(p[b]) || !num(q[a]) || !num(q[b])) continue;
        paths[p[a] + q[a] >= p[b] + q[b] ? 'up' : 'down'].push([X(i), Y(p[a]), X(i + 1), Y(q[a]), Y(q[b]), Y(p[b])]);
      }
      g.globalCompositeOperation = 'destination-over';
      for (const side of ['up', 'down']) {
        if (!paths[side].length) continue;
        g.beginPath();
        for (const [x1, ya1, x2, ya2, yb2, yb1] of paths[side]) {
          g.moveTo(x1, ya1);
          g.lineTo(x2, ya2);
          g.lineTo(x2, yb2);
          g.lineTo(x1, yb1);
          g.closePath();
        }
        g.fillStyle = env.alpha(color === 'updown' ? env.tone(side) : tone(color), (opacity || 0.14) * (small ? 0.7 : 1));
        g.fill();
      }
      g.globalCompositeOperation = 'source-over';
    }
    // Levels: a horizontal stroke over every candle that has the value
    if (steps.length) {
      const half = (X(1) - X(0)) / 2;
      for (const [key] of steps) {
        const o = styleOf[key] || {};
        if (dropped(indicator, key)) continue;
        g.beginPath();
        for (let i = from; i < Math.min(to, res.length); i++) {
          const v = at(i)[key];
          if (!num(v)) continue;
          const y = Math.round(Y(v)) + 0.5;
          if (y < -1 || y > bounding.height + 1) continue;
          g.moveTo(X(i) - half, y);
          g.lineTo(X(i) + half, y);
        }
        g.strokeStyle = defaultColor(key);
        g.lineWidth = o.width || 1;
        g.setLineDash(o.dash ? [4, 3] : []);
        g.stroke();
      }
      g.setLineDash([]);
    }
    // Guide lines of a pane
    if (look.levels) {
      g.strokeStyle = env.alpha(env.tone('muted'), 0.55);
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      g.beginPath();
      for (const v of look.levels) {
        const y = Math.round(Y(v)) + 0.5;
        if (!(y >= 0 && y <= bounding.height)) continue;
        g.moveTo(0, y);
        g.lineTo(bounding.width, y);
      }
      g.stroke();
      g.setLineDash([]);
    }
    // The part of the lines beyond the last candle
    if (future.length) {
      for (const key of keys) {
        if (dropped(indicator, key)) continue;
        g.beginPath();
        let open = false;
        for (let i = Math.max(from, res.length - 1); i < to; i++) {
          const v = at(i)[key];
          if (!num(v)) {
            open = false;
            continue;
          }
          if (open) g.lineTo(X(i), Y(v));
          else g.moveTo(X(i), Y(v));
          open = true;
        }
        g.strokeStyle = defaultColor(key);
        g.lineWidth = (styleOf[key] || {}).width || 1;
        g.stroke();
      }
    }
    // Dots on a level, colored by another value of the row
    for (const [key, by, on, off] of look.dots || []) {
      const r = small ? 1.5 : Math.max(1.5, Math.min(3, (X(1) - X(0)) / 3));
      for (const flag of [1, 0]) {
        g.beginPath();
        for (let i = from; i < Math.min(to, res.length); i++) {
          const p = at(i);
          if (!num(p[key]) || (p[by] === 1 ? 1 : 0) !== flag) continue;
          g.moveTo(X(i) + r, Y(p[key]));
          g.arc(X(i), Y(p[key]), r, 0, Math.PI * 2);
        }
        g.fillStyle = env.tone(flag ? on : off);
        g.fill();
      }
    }
    // Triangles above or below a value
    for (const [key, shape, place, color] of look.marks || []) {
      const s = small ? 3 : 4.5;
      const gap = small ? 5 : 8;
      g.beginPath();
      for (let i = from; i < Math.min(to, res.length); i++) {
        const v = at(i)[key];
        if (!num(v)) continue;
        const x = X(i);
        const y = Y(v) + (place === 'above' ? -gap : gap);
        const tip = shape === 'up' ? -s : s;
        g.moveTo(x, y + tip);
        g.lineTo(x - s, y - tip);
        g.lineTo(x + s, y - tip);
        g.closePath();
      }
      g.fillStyle = env.tone(color);
      g.fill();
    }
    // Titles of level lines next to their last values: a narrow chart (a phone) keeps them, a low one does not
    if (look.labels && bounding.height >= 150 && bounding.width >= 240) {
      const last = Math.min(res.length, range.to) - 1;
      const row = last >= 0 ? at(last) : {};
      const x = Math.min(X(last) + 44, bounding.width - 4);
      g.font = `10px ${env.font}`;
      g.textBaseline = 'bottom';
      g.textAlign = 'right';
      let taken = [];
      for (const [key, title] of ind.lines) {
        if (!num(row[key]) || !title) continue;
        const y = Y(row[key]) - 2;
        if (!(y > 10 && y < bounding.height) || taken.some((t) => Math.abs(t - y) < 10)) continue;
        taken.push(y);
        g.fillStyle = defaultColor(key);
        g.fillText(title, x, y);
      }
      taken = null;
    }
    return false;
  }

  const needsDraw = Boolean(steps.length || look.zones || look.fills || look.levels || look.future || look.dots || look.marks || look.labels || look.ramp || look.tiny);
  const special = inputs.some((input) => inputKind(input) !== 'number');
  const template = {
    name: ind.name,
    shortName: ind.name,
    series: ind.main ? 'price' : 'normal',
    calcParams: ind.params,
    shouldOhlc: Boolean(ind.main),
    figures,
    calc: (bars, indicator) => {
      const out = ind.calc(bars, indicator.calcParams.length ? indicator.calcParams : ind.params);
      // A pane of its own shows as many digits as its values need
      if (!ind.main) {
        let top = 0;
        for (let i = Math.max(0, out.length - 500); i < out.length; i++) for (const key of keys) if (Math.abs(out[i][key]) > top) top = Math.abs(out[i][key]);
        indicator.precision = precisionFor(top);
        indicator.shouldFormatBigNumber = top >= 1e6;
      }
      return out;
    },
  };
  if (!ind.main) template.precision = 2;
  if (ind.scale) [template.minValue, template.maxValue] = ind.scale;
  if (needsDraw) template.draw = draw;
  // The legend: options and dates by their names, and why there is nothing to show
  template.createTooltipDataSource = ({ chart, indicator, crosshair, bounding }) => {
    const out = {};
    const res = indicator.result || [];
    if (res.note) out.name = `${ind.name} — ${env.word(NOTES[res.note] || res.note)}`;
    if (special) {
      const p = fitParams(ind.name, indicator.calcParams.length ? indicator.calcParams : ind.params, ind.params);
      out.calcParamsText = `(${inputs.map((input, k) => inputText(input, p[k], env.word)).join(', ')})`;
    }
    // Levels have no figures, so their values are put into the legend here: the ones the candle under the crosshair has
    if (steps.length) {
      // On a narrow pane nine values would cover the candles: the lines carry their titles, the legend keeps the name
      const narrow = bounding && bounding.width < 420;
      const at = crosshair?.dataIndex;
      const row = res[Number.isInteger(at) && at >= 0 && at < res.length ? at : res.length - 1] || {};
      const digits = chart.getSymbol?.()?.pricePrecision ?? 2;
      out.legends = narrow ? [] : steps.filter(([key]) => typeof row[key] === 'number').map(([key, title]) => ({ title: { text: `${title}: `, color: defaultColor(key) }, value: { text: row[key].toFixed(digits), color: defaultColor(key) } }));
    }
    return out;
  };
  return template;
}
// Why an indicator has nothing to show (`note` of a result), as a phrase for the legend
export const NOTES = { history: 'needs more history: scroll the chart back' };
