// Fire Charts — pure calculations: candle parsing, extra indicators on top of
// the engine's built-in ones, Heikin Ashi, the state object (tabs, drawings),
// CSV export and bottom-bar ranges. No DOM and no chart engine here, so the
// same file runs in Node tests.

// ---------------------------------------------------------------- candles
// toBars() accepts rows [time, open, high, low, close, volume?] where time is
// 'YYYY-MM-DD' (daily and longer) or unix seconds (intraday) and returns the
// bar objects the library works with: { timestamp (ms), open, high, low, close, volume? }
// (test/unit/trading-calc.test.mjs).
import { STANDARD, canonTf, okTf, tfDaily, tfPeriod } from './intervals.js';

export const tsOf = (t) => (typeof t === 'number' ? t * 1000 : Date.parse(`${String(t).slice(0, 10)}T00:00:00Z`));
export function toBars(candles) {
  const out = [];
  for (const c of candles || []) {
    if (!Array.isArray(c) || c.length < 5) continue;
    const timestamp = tsOf(c[0]);
    const [open, high, low, close] = [Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4])];
    if (!Number.isFinite(timestamp) || ![open, high, low, close].every(Number.isFinite)) continue;
    const bar = { timestamp, open, high, low, close };
    const v = Number(c[5]);
    if (Number.isFinite(v)) bar.volume = v;
    if (out.length && timestamp <= out[out.length - 1].timestamp) continue;
    out.push(bar);
  }
  return out;
}
// What to pass as `before` to get candles older than this one, in the same time format
export const beforeOf = (timestamp, daily) => (daily ? new Date(timestamp).toISOString().slice(0, 10) : String(Math.round(timestamp / 1000)));

// Intervals: the ten ready-made ones (INTERVALS) and custom ones like "45min",
// "3h", "2d", "30s" — their ids, lengths and the way they are built from the
// bars of a shorter interval live in intervals.js
export const periodOf = (tf) => tfPeriod(tf);
export const isDaily = (tf) => tfDaily(tf);

/** A box with no room to draw in: zero width or height (hidden, collapsed). */
export const hiddenBox = (r) => !(r?.width >= 1 && r?.height >= 1);

/**
 * Is the last candle on screen (the chart follows the latest bar)? `range` —
 * the engine's visible range, `count` — candles in the chart. A chart that
 * shows the last candle stays there when its width changes: the engine alone
 * keeps the left edge and loses the free room after the last candle, and a
 * width that changes and comes back (a page scrollbar appears and goes) moved
 * the candles out of sight.
 */
export function atRealTime(range, count) {
  if (!range || !(count > 0)) return false;
  const to = Number.isFinite(range.realTo) ? range.realTo : range.to;
  return Number.isFinite(to) && to >= count;
}
export const INTERVALS = STANDARD;
/** True for any interval id the terminal understands, a custom one included. */
export const okInterval = (tf) => okTf(tf);

// Price decimals by the last price
export function precisionOf(price) {
  const a = Math.abs(Number(price));
  if (!Number.isFinite(a) || a === 0) return 2;
  return a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : a >= 0.0001 ? 6 : 8;
}

/**
 * Volume with its moving averages — what the engine's own VOL indicator
 * counts, except for a candle that has no volume: the engine takes it for a
 * zero, shows "VOLUME: 0" and pulls the averages down. A datafeed often has no
 * volume for the candle that is still open (the day is built from a live
 * quote), so such a candle gets no volume and no averages — the legend shows a
 * dash and nothing is drawn. Its place in later windows counts as zero.
 *   bars — candles; periods — the lengths of the averages; keys — their figure keys.
 */
export function volumeCalc(bars, periods = [5, 10, 20], keys = periods.map((_, i) => `ma${i + 1}`)) {
  const sums = [];
  const has = (b) => Number.isFinite(b?.volume);
  return (bars || []).map((b, i) => {
    const known = has(b);
    const volume = known ? b.volume : 0;
    const out = { open: b.open, close: b.close };
    if (known) out.volume = volume;
    periods.forEach((n, k) => {
      sums[k] = (sums[k] ?? 0) + volume;
      if (i >= n - 1) {
        if (known) out[keys[k]] = sums[k] / n;
        const gone = bars[i - (n - 1)];
        sums[k] -= has(gone) ? gone.volume : 0;
      }
    });
    return out;
  });
}

/**
 * Average traded price since the first candle: turnover divided by volume —
 * what the engine's own AVP counts. A datafeed without turnover would leave
 * the line at zero, so for such candles the typical price times volume stands
 * in for the money traded. No value until some volume has been traded.
 */
export function avpCalc(bars) {
  let money = 0;
  let volume = 0;
  return (bars || []).map((b) => {
    const v = Number.isFinite(b?.volume) ? b.volume : 0;
    money += Number.isFinite(b?.turnover) ? b.turnover : ((b.high + b.low + b.close) / 3) * v;
    volume += v;
    return volume ? { avp: money / volume } : {};
  });
}

// Heikin Ashi: close is the average of the four prices, open is the middle of the previous HA body
export function heikinAshi(bars) {
  const out = [];
  let pOpen = null;
  let pClose = null;
  for (const b of bars) {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = pOpen === null ? (b.open + b.close) / 2 : (pOpen + pClose) / 2;
    out.push({ ...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close) });
    pOpen = open;
    pClose = close;
  }
  return out;
}

// ---------------------------------------------------------------- series helpers
const sma = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) {
      sum = 0;
      cnt = 0;
      continue;
    }
    sum += v;
    cnt++;
    if (cnt > n) {
      sum -= vals[i - n];
      cnt = n;
    }
    if (cnt === n) out[i] = sum / n;
  }
  return out;
};
const ema = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) continue;
    if (prev === null) {
      sum += v;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
};
const rma = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  let prev = null;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) continue;
    if (prev === null) {
      sum += v;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = (prev * (n - 1) + v) / n;
      out[i] = prev;
    }
  }
  return out;
};
const wma = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  const den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < vals.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = vals[i - j];
      if (v === null || v === undefined) {
        ok = false;
        break;
      }
      s += v * (n - j);
    }
    if (ok) out[i] = s / den;
  }
  return out;
};
// Highest / lowest of the last n values in one pass (a queue of candidates):
// no value until the window is full, none while it holds a missing value
const extreme = (vals, n, top) => {
  const out = new Array(vals.length).fill(null);
  if (!(n >= 1)) return out;
  const q = [];
  let head = 0;
  let gap = -1;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) {
      gap = i;
      q.length = 0;
      head = 0;
      continue;
    }
    while (q.length > head && (top ? vals[q[q.length - 1]] <= v : vals[q[q.length - 1]] >= v)) q.pop();
    q.push(i);
    if (q[head] <= i - n) head++;
    if (i - gap >= n) out[i] = vals[q[head]];
  }
  return out;
};
const highest = (vals, n) => extreme(vals, n, true);
const lowest = (vals, n) => extreme(vals, n, false);
const stdev = (vals, n) => {
  const m = sma(vals, n);
  return vals.map((_, i) => {
    if (m[i] === null) return null;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (vals[j] - m[i]) ** 2;
    return Math.sqrt(s / n);
  });
};
const trueRange = (bars) => bars.map((b, i) => (i ? Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)) : b.high - b.low));
const closes = (bars) => bars.map((b) => b.close);
const typical = (bars) => bars.map((b) => (b.high + b.low + b.close) / 3);
const rsiOf = (vals, n) => {
  const up = [null];
  const dn = [null];
  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  }
  const au = rma(up, n);
  const ad = rma(dn, n);
  return vals.map((_, i) => (au[i] === null || ad[i] === null ? null : ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i])));
};
export const series = { sma, ema, rma, wma, highest, lowest, stdev, trueRange, rsi: rsiOf };

// ---------------------------------------------------------------- the set of indicators
// Where the hundred built-in indicators come from:
//   ENGINE_INDICATORS — the chart engine's own (name → drawn over price);
//   EXTRA_INDICATORS (below) — ours, in this file, there from the first frame;
//   the pack (indicators.js) — the rest of ours, loaded on demand: when the
//     Indicators dialog opens or a chart asks for one of them.
// INDICATOR_GROUPS lists all of them by section of the Indicators dialog, in
// the order they are shown; a name that is in neither of the first two lists
// belongs to the pack. Titles — `ind` of i18n.js, descriptions and parameter
// labels — indicators.<lang>.i18n.js.
export const ENGINE_INDICATORS = {
  MA: true, EMA: true, SMA: true, BBI: true, BOLL: true, SAR: true, AVP: true,
  VOL: false, MACD: false, RSI: false, KDJ: false, CCI: false, DMI: false, WR: false, OBV: false, MTM: false, ROC: false, TRIX: false, AO: false, BIAS: false, BRAR: false, CR: false, PSY: false, DMA: false, VR: false, EMV: false, PVT: false,
};
export const INDICATOR_GROUPS = {
  trend: ['MA', 'EMA', 'SMA', 'WMA', 'HMA', 'VWMA', 'DEMA', 'TEMA', 'SMMA', 'KAMA', 'ALMA', 'ZLEMA', 'T3', 'MCGINLEY', 'LINREG', 'LRC', 'RIBBON', 'MACROSS', 'BBI', 'VWAP', 'VWAPB', 'AVWAP', 'AVP', 'ICHIMOKU', 'SUPERTREND', 'SAR', 'CHANDELIER', 'ALLIGATOR', 'DMI', 'AROON', 'VORTEX', 'CHOP', 'DMA'],
  oscillators: ['RSI', 'MACD', 'STOCH', 'STOCHRSI', 'KDJ', 'CCI', 'WR', 'MTM', 'ROC', 'TRIX', 'AO', 'AC', 'PPO', 'TSI', 'UO', 'CMO', 'CRSI', 'STC', 'FISHER', 'RVGI', 'KST', 'COPPOCK', 'DPO', 'ELDERRAY', 'BOP', 'SQUEEZE', 'BIAS', 'BRAR', 'CR', 'PSY'],
  volume: ['VOL', 'OBV', 'MFI', 'CMF', 'ADL', 'CHO', 'FORCE', 'KVO', 'VOSC', 'RVOL', 'NVI', 'PVI', 'VR', 'EMV', 'PVT'],
  volatility: ['BOLL', 'KC', 'DC', 'ENV', 'ATR', 'ATRBANDS', 'NATR', 'PCTB', 'BBW', 'STDDEV', 'HV', 'RVI', 'CHV', 'MASS', 'UI'],
  levels: ['PIVOT', 'PREVHLC', 'WEEK52', 'AUTOFIB', 'ZIGZAG', 'FRACTALS', 'SESSIONS'],
};

// ---------------------------------------------------------------- extra indicators
// Each entry: name (engine id), main (drawn over price), params (defaults),
// lines ([key, legend title]), calc(bars, params) → array of { key: value }
// per bar (a missing key means “no value yet”). Formulas are the common
// textbook ones and are checked against hand calculations in the tests.
// `look` — how the indicator is painted when plain lines are not enough (a
// cloud, colors by direction, a part beyond the last candle); the painter
// lives in the pack, so an entry with `look` waits for the pack like its own.
export const rows = (len, cols) => Array.from({ length: len }, (_, i) => {
  const o = {};
  for (const [k, arr] of Object.entries(cols)) if (arr[i] !== null && arr[i] !== undefined && Number.isFinite(arr[i])) o[k] = arr[i];
  return o;
});
export const EXTRA_INDICATORS = [
  {
    name: 'WMA', main: true, params: [20], lines: [['wma', 'WMA']],
    calc: (bars, [n]) => rows(bars.length, { wma: wma(closes(bars), n) }),
  },
  {
    name: 'HMA', main: true, params: [20], lines: [['hma', 'HMA']],
    calc: (bars, [n]) => {
      const c = closes(bars);
      const half = wma(c, Math.max(1, Math.floor(n / 2)));
      const full = wma(c, n);
      const diff = c.map((_, i) => (half[i] === null || full[i] === null ? null : 2 * half[i] - full[i]));
      return rows(bars.length, { hma: wma(diff, Math.max(1, Math.round(Math.sqrt(n)))) });
    },
  },
  {
    name: 'VWMA', main: true, params: [20], lines: [['vwma', 'VWMA']],
    calc: (bars, [n]) => {
      const pv = sma(bars.map((b) => b.close * (b.volume || 0)), n);
      const v = sma(bars.map((b) => b.volume || 0), n);
      return rows(bars.length, { vwma: pv.map((x, i) => (x === null || !v[i] ? null : x / v[i])) });
    },
  },
  {
    name: 'DEMA', main: true, params: [20], lines: [['dema', 'DEMA']],
    calc: (bars, [n]) => {
      const e1 = ema(closes(bars), n);
      const e2 = ema(e1, n);
      return rows(bars.length, { dema: e1.map((x, i) => (x === null || e2[i] === null ? null : 2 * x - e2[i])) });
    },
  },
  {
    name: 'TEMA', main: true, params: [20], lines: [['tema', 'TEMA']],
    calc: (bars, [n]) => {
      const e1 = ema(closes(bars), n);
      const e2 = ema(e1, n);
      const e3 = ema(e2, n);
      return rows(bars.length, { tema: e1.map((x, i) => (x === null || e2[i] === null || e3[i] === null ? null : 3 * x - 3 * e2[i] + e3[i])) });
    },
  },
  {
    name: 'VWAP', main: true, params: [], lines: [['vwap', 'VWAP']],
    calc: (bars) => {
      const out = [];
      let day = null;
      let pv = 0;
      let vol = 0;
      const intraday = bars.length > 1 && bars[1].timestamp - bars[0].timestamp < 20 * 3600_000;
      for (const b of bars) {
        const d = intraday ? Math.floor(b.timestamp / 86400_000) : 0;
        if (d !== day) {
          day = d;
          pv = 0;
          vol = 0;
        }
        const v = b.volume || 0;
        pv += ((b.high + b.low + b.close) / 3) * v;
        vol += v;
        out.push(vol ? pv / vol : null);
      }
      return rows(bars.length, { vwap: out });
    },
  },
  {
    name: 'DC', main: true, params: [20], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    calc: (bars, [n]) => {
      const up = highest(bars.map((b) => b.high), n);
      const dn = lowest(bars.map((b) => b.low), n);
      return rows(bars.length, { up, dn, mid: up.map((x, i) => (x === null ? null : (x + dn[i]) / 2)) });
    },
  },
  {
    name: 'KC', main: true, params: [20, 2], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    calc: (bars, [n, k]) => {
      const mid = ema(closes(bars), n);
      const atr = rma(trueRange(bars), n);
      return rows(bars.length, { mid, up: mid.map((x, i) => (x === null || atr[i] === null ? null : x + k * atr[i])), dn: mid.map((x, i) => (x === null || atr[i] === null ? null : x - k * atr[i])) });
    },
  },
  {
    name: 'ENV', main: true, params: [20, 2.5], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    calc: (bars, [n, p]) => {
      const mid = sma(closes(bars), n);
      return rows(bars.length, { mid, up: mid.map((x) => (x === null ? null : x * (1 + p / 100))), dn: mid.map((x) => (x === null ? null : x * (1 - p / 100))) });
    },
  },
  {
    // Tenkan and Kijun — middles of the high–low range of the last a and b
    // candles. The leading spans are drawn b candles ahead counting the current
    // one (b - 1 forward), Chikou — the close the same distance back. What falls
    // beyond the last candle is in `future` of the result: one entry per candle to come.
    name: 'ICHIMOKU', main: true, params: [9, 26, 52], lines: [['tenkan', 'Tenkan'], ['kijun', 'Kijun'], ['spanA', 'Span A'], ['spanB', 'Span B'], ['chikou', 'Chikou']],
    look: { lines: { spanA: { color: 'up' }, spanB: { color: 'down' }, chikou: { color: 'muted' } }, fills: [['spanA', 'spanB', 'updown']], future: true, tiny: ['kijun', 'spanA', 'spanB'] },
    calc: (bars, [a, b, c]) => {
      const hi = bars.map((x) => x.high);
      const lo = bars.map((x) => x.low);
      const len = bars.length;
      const mid = (n) => {
        const h = highest(hi, n);
        const l = lowest(lo, n);
        return h.map((x, i) => (x === null ? null : (x + l[i]) / 2));
      };
      const tenkan = mid(a);
      const kijun = mid(b);
      const lead = tenkan.map((x, i) => (x === null || kijun[i] === null ? null : (x + kijun[i]) / 2));
      const far = mid(c);
      const d = Math.max(0, Math.min(500, Math.round(b) - 1));
      const back = (arr) => arr.map((_, i) => (i >= d ? arr[i - d] : null));
      const out = rows(len, { tenkan, kijun, spanA: back(lead), spanB: back(far), chikou: bars.map((_, i) => (i + d < len ? bars[i + d].close : null)) });
      out.future = [];
      for (let k = 1; k <= d; k++) out.future.push(rows(1, { spanA: [len - d - 1 + k >= 0 ? lead[len - d - 1 + k] : null], spanB: [len - d - 1 + k >= 0 ? far[len - d - 1 + k] : null] })[0]);
      return out;
    },
  },
  {
    // `dir` (1 — the line is under the price, -1 — above it) is not a line: it colors `st`
    name: 'SUPERTREND', main: true, params: [10, 3], lines: [['st', 'ST']],
    look: { lines: { st: { by: 'dir', gap: 'dir', width: 2 } } },
    calc: (bars, [n, k]) => {
      const atr = rma(trueRange(bars), n);
      const st = new Array(bars.length).fill(null);
      const way = new Array(bars.length).fill(null);
      let up = null;
      let dn = null;
      let dir = 1;
      for (let i = 0; i < bars.length; i++) {
        if (atr[i] === null) continue;
        const mid = (bars[i].high + bars[i].low) / 2;
        const bu = mid + k * atr[i];
        const bd = mid - k * atr[i];
        const pc = i ? bars[i - 1].close : bars[i].close;
        up = up === null || bu < up || pc > up ? bu : up;
        dn = dn === null || bd > dn || pc < dn ? bd : dn;
        if (bars[i].close > up) dir = 1;
        else if (bars[i].close < dn) dir = -1;
        st[i] = dir > 0 ? dn : up;
        way[i] = dir;
      }
      return rows(bars.length, { st, dir: way });
    },
  },
  {
    name: 'ATR', main: false, params: [14], lines: [['atr', 'ATR']],
    calc: (bars, [n]) => rows(bars.length, { atr: rma(trueRange(bars), n) }),
  },
  {
    name: 'STOCH', main: false, params: [14, 3, 3], lines: [['k', '%K'], ['d', '%D']],
    calc: (bars, [n, sk, sd]) => {
      const hi = highest(bars.map((b) => b.high), n);
      const lo = lowest(bars.map((b) => b.low), n);
      const raw = bars.map((b, i) => (hi[i] === null ? null : hi[i] === lo[i] ? 50 : ((b.close - lo[i]) / (hi[i] - lo[i])) * 100));
      const k = sma(raw, sk);
      return rows(bars.length, { k, d: sma(k, sd) });
    },
  },
  {
    name: 'STOCHRSI', main: false, params: [14, 14, 3, 3], lines: [['k', '%K'], ['d', '%D']],
    calc: (bars, [rn, n, sk, sd]) => {
      const r = rsiOf(closes(bars), rn);
      const raw = r.map((x, i) => {
        if (x === null || i < n - 1) return null;
        const win = r.slice(i - n + 1, i + 1);
        if (win.some((y) => y === null)) return null;
        const hi = Math.max(...win);
        const lo = Math.min(...win);
        return hi === lo ? 50 : ((x - lo) / (hi - lo)) * 100;
      });
      const k = sma(raw, sk);
      return rows(bars.length, { k, d: sma(k, sd) });
    },
  },
  {
    name: 'MFI', main: false, params: [14], lines: [['mfi', 'MFI']],
    calc: (bars, [n]) => {
      const tp = typical(bars);
      const mfi = bars.map((_, i) => {
        if (i < n) return null;
        let pos = 0;
        let neg = 0;
        for (let j = i - n + 1; j <= i; j++) {
          const flow = tp[j] * (bars[j].volume || 0);
          if (tp[j] > tp[j - 1]) pos += flow;
          else if (tp[j] < tp[j - 1]) neg += flow;
        }
        return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
      });
      return rows(bars.length, { mfi });
    },
  },
  {
    name: 'CMF', main: false, params: [20], lines: [['cmf', 'CMF']],
    calc: (bars, [n]) => {
      const mfv = bars.map((b) => (b.high === b.low ? 0 : (((b.close - b.low) - (b.high - b.close)) / (b.high - b.low)) * (b.volume || 0)));
      const a = sma(mfv, n);
      const v = sma(bars.map((b) => b.volume || 0), n);
      return rows(bars.length, { cmf: a.map((x, i) => (x === null || !v[i] ? null : x / v[i])) });
    },
  },
  {
    name: 'STDDEV', main: false, params: [20], lines: [['sd', 'SD']],
    calc: (bars, [n]) => rows(bars.length, { sd: stdev(closes(bars), n) }),
  },
  {
    name: 'HV', main: false, params: [20, 252], lines: [['hv', 'HV']],
    calc: (bars, [n, year]) => {
      const r = bars.map((b, i) => (i && bars[i - 1].close > 0 && b.close > 0 ? Math.log(b.close / bars[i - 1].close) : null));
      const sd = r.map((_, i) => {
        if (i < n) return null;
        const win = r.slice(i - n + 1, i + 1);
        if (win.some((x) => x === null)) return null;
        const m = win.reduce((a, x) => a + x, 0) / n;
        return Math.sqrt(win.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1));
      });
      return rows(bars.length, { hv: sd.map((x) => (x === null ? null : x * Math.sqrt(year) * 100)) });
    },
  },
];

// ---------------------------------------------------------------- state
// Tabs, charts, drawings and drawing options live in one object. Everything
// read from storage or from the network goes through normState(): unknown
// and malformed parts are dropped, sizes are capped by LIMITS.
export const STATE_KEY = 'fire-charts-state';
// cells — charts in one tab (the biggest layout), charts — in all tabs together;
// indParams: numbers kept per indicator (a formula script has up to 16 inputs);
// extState / extCell: JSON size of one feature's slice of the state; a feature
// that stores texts may ask for more than extState, up to extStateMax (`state.max`)
// indFav / indRecent: favourite and recently added indicators of the Indicators dialog
// favTfs: favourite custom intervals of the interval row
export const LIMITS = { tabs: 40, cells: 16, charts: 160, inds: 40, indParams: 16, drawRefs: 300, drawPer: 400, text: 200, name: 40, extState: 32768, extStateMax: 131072, extCell: 2048, favTfs: 12, indFav: 60, indRecent: 8 };
export const LAYOUTS = { 1: 1, '2h': 2, '2v': 2, 4: 4 };
// The first six are drawn by the engine as they are; the next five are other
// drawings of the same candles; the last five have an axis of their own
// (series.js) — kinds.js draws and builds both groups
export const CHART_TYPES = ['candle', 'hollow', 'bars', 'line', 'area', 'heikin', 'hl', 'columns', 'markers', 'step', 'baseline', 'renko', 'linebreak', 'kagi', 'pnf', 'range'];
export const BASIC_TYPES = CHART_TYPES.slice(0, 6);
export const TIMELESS_TYPES = ['renko', 'linebreak', 'kagi', 'pnf', 'range'];
// Settings of the kinds that have them — [field, min, max, default]. mode: 0 —
// the block is the average true range over `len` candles, 1 — the number `size`
const BLOCK = [['mode', 0, 1, 0], ['size', 0, 1e9, 0], ['len', 2, 100, 14]];
export const KIND_PARAMS = { renko: BLOCK, kagi: BLOCK, range: BLOCK, pnf: [...BLOCK, ['rev', 1, 10, 3]], linebreak: [['lines', 1, 10, 3]], baseline: [['pct', 0, 100, 50]] };
/** Settings of a chart kind: the saved ones (cell.tp[kind]) over the defaults; null for a kind without settings. */
export function kindParams(cellState, kind) {
  const spec = KIND_PARAMS[kind];
  if (!spec) return null;
  const saved = cellState?.tp?.[kind] || {};
  const out = {};
  for (const [k, min, max, def] of spec) {
    const v = saved[k];
    out[k] = typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? (k === 'size' || k === 'pct' ? v : Math.round(v)) : def;
  }
  return out;
}
// cell.tp — { kind: { field: number } }, only for kinds with settings and only what differs from the defaults
function normKinds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const [kind, spec] of Object.entries(KIND_PARAMS)) {
    if (!raw[kind] || typeof raw[kind] !== 'object') continue;
    const clean = kindParams({ tp: raw }, kind);
    const own = {};
    for (const [k, , , def] of spec) if (clean[k] !== def) own[k] = clean[k];
    if (Object.keys(own).length) out[kind] = own;
  }
  return Object.keys(out).length ? out : null;
}
export const SCALES = ['normal', 'log', 'percent'];
// A symbol reference is an opaque id of the datafeed: 'BTCUSDT', 'NASDAQ:AAPL', 'RU:SBER'
const REF_OK = /^[A-Za-z0-9^][A-Za-z0-9.:\-_^=/]{0,59}$/;
export const okRef = (ref) => typeof ref === 'string' && REF_OK.test(ref);
const IND_OK = /^[A-Z][A-Z0-9_]{0,15}$/;
export const okIndicator = (name) => typeof name === 'string' && IND_OK.test(name);
const DRAW_OK = /^[a-zA-Z][a-zA-Z0-9]{1,30}$/;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
let seq = 0;
export const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

// Feature modules (features/*.js, docs/FEATURES.md) keep their own data in
// the same object: state.x[name] for the whole terminal and cell.x[name] for
// one chart. `ext` carries their normalizers — { state: { name: fn },
// cell: { name: fn }, layouts: { key: charts } } (plugins.js builds it from
// the feature list). A normalizer gets the stored value (undefined when there
// is none) and returns a clean one, or undefined for "nothing to keep". The
// result is copied as plain JSON and dropped if it is bigger than the cap or
// the normalizer throws, so one module cannot break or bloat the state.
// `caps` ({ name: size }) holds the bigger caps some features asked for.
const EXT_HELP = { okRef: (ref) => okRef(ref), num: (v) => num(v), newId: () => newId(), get LIMITS() { return LIMITS; }, get INTERVALS() { return INTERVALS; } };
function normSlices(raw, norms, cap, caps = null) {
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const [name, norm] of Object.entries(norms || {})) {
    try {
      const v = norm(Object.hasOwn(src, name) ? src[name] : undefined, EXT_HELP);
      if (v === undefined || v === null) continue;
      const json = JSON.stringify(v);
      const own = Number(caps && Object.hasOwn(caps, name) ? caps[name] : 0);
      if (json === undefined || json.length > (own > cap ? Math.min(own, LIMITS.extStateMax) : cap)) continue;
      out[name] = JSON.parse(json);
    } catch {
      // a faulty normalizer loses its own slice only
    }
  }
  return out;
}

export function normCell(raw, fallbackRef, ext = null) {
  const ref = REF_OK.test(String(raw?.ref || '')) ? raw.ref : fallbackRef;
  if (!ref) return null;
  const inds = [];
  for (const x of Array.isArray(raw?.inds) ? raw.inds : []) {
    if (!x || !IND_OK.test(String(x.n || '')) || inds.length >= LIMITS.inds) continue;
    const p = Array.isArray(x.p) ? x.p.map(num).filter((v) => v !== null).slice(0, LIMITS.indParams) : [];
    inds.push({ n: x.n, p, main: Boolean(x.main) });
  }
  const cell = {
    ref,
    tf: canonTf(raw?.tf) || '1d',
    type: CHART_TYPES.includes(raw?.type) ? raw.type : 'candle',
    scale: SCALES.includes(raw?.scale) ? raw.scale : 'normal',
    inds,
  };
  const tp = normKinds(raw?.tp);
  if (tp) cell.tp = tp;
  if (ext?.cell) {
    const x = normSlices(raw?.x, ext.cell, LIMITS.extCell);
    if (Object.keys(x).length) cell.x = x;
  }
  return cell;
}
export function normDrawing(raw) {
  if (!raw || !DRAW_OK.test(String(raw.n || ''))) return null;
  const p = [];
  for (const pt of Array.isArray(raw.p) ? raw.p.slice(0, 600) : []) {
    const ts = num(pt?.[0]);
    const v = num(pt?.[1]);
    if (ts === null && v === null) continue;
    p.push([ts, v]);
  }
  if (!p.length) return null;
  const d = { n: raw.n, p };
  if (typeof raw.t === 'string' && raw.t) d.t = raw.t.slice(0, LIMITS.text);
  if (typeof raw.c === 'string' && /^#[0-9a-f]{6}$/i.test(raw.c)) d.c = raw.c;
  if (raw.lock) d.lock = 1;
  return d;
}
export function normState(raw, defaults = ['US:AAPL'], ext = null) {
  const st = { v: 1, at: num(raw?.at) || 0, tabs: [], cur: '', draw: {}, opts: { magnet: 0, keep: false, hide: false, lock: false } };
  const layouts = ext?.layouts ? { ...ext.layouts, ...LAYOUTS } : LAYOUTS;
  const ids = new Set();
  let charts = 0;
  for (const t of Array.isArray(raw?.tabs) ? raw.tabs : []) {
    if (st.tabs.length >= LIMITS.tabs) break;
    let layout = Object.hasOwn(layouts, String(t?.layout)) ? String(t.layout) : '1';
    let cells = (Array.isArray(t?.cells) ? t.cells : []).map((c) => normCell(c, undefined, ext)).filter(Boolean).slice(0, layouts[layout]);
    if (!cells.length) continue;
    // A tab that would take all tabs over LIMITS.charts opens as one chart — the one that was active
    if (layouts[layout] > 1 && charts + layouts[layout] > LIMITS.charts) {
      cells = [cells[Math.min(cells.length - 1, Math.max(0, Math.floor(num(t.on) || 0)))]];
      layout = '1';
    }
    charts += layouts[layout];
    // cells are plain JSON: a missing chart of the layout is a deep copy of the last one
    while (cells.length < layouts[layout]) cells.push(JSON.parse(JSON.stringify(cells[cells.length - 1])));
    let id = typeof t.id === 'string' && /^[a-z0-9]{1,24}$/.test(t.id) && !ids.has(t.id) ? t.id : newId();
    while (ids.has(id)) id = newId();
    ids.add(id);
    const tab = { id, layout, cells, on: Math.min(cells.length - 1, Math.max(0, Math.floor(num(t.on) || 0))) };
    if (typeof t.name === 'string' && t.name.trim()) tab.name = t.name.trim().slice(0, LIMITS.name);
    st.tabs.push(tab);
  }
  if (!st.tabs.length) {
    for (const ref of defaults.filter((r) => REF_OK.test(r)).slice(0, 3)) st.tabs.push({ id: newId(), layout: '1', cells: [normCell({ ref, inds: [{ n: 'VOL', p: [], main: false }] }, undefined, ext)], on: 0 });
  }
  st.cur = st.tabs.some((t) => t.id === raw?.cur) ? raw.cur : st.tabs[0]?.id || '';
  let refs = 0;
  for (const [ref, list] of Object.entries(raw?.draw && typeof raw.draw === 'object' ? raw.draw : {})) {
    if (!REF_OK.test(ref) || !Array.isArray(list) || refs >= LIMITS.drawRefs) continue;
    const ok = list.map(normDrawing).filter(Boolean).slice(0, LIMITS.drawPer);
    if (ok.length) {
      st.draw[ref] = ok;
      refs++;
    }
  }
  const o = raw?.opts || {};
  st.opts = { magnet: [0, 1, 2].includes(o.magnet) ? o.magnet : 0, keep: Boolean(o.keep), hide: Boolean(o.hide), lock: Boolean(o.lock) };
  // The Indicators dialog: favourites and the indicators added last. The key is
  // there only when there is something to keep — a state without it is unchanged
  const names = (list, max) => [...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string' && IND_OK.test(n)))].slice(0, max);
  const fav = names(raw?.ind?.fav, LIMITS.indFav);
  const recent = names(raw?.ind?.recent, LIMITS.indRecent);
  if (fav.length || recent.length) st.ind = { fav, recent };
  // Favourite custom intervals: buttons in the interval row next to the ready-made ones
  const favs = [...new Set((Array.isArray(o.tfs) ? o.tfs : []).map(canonTf).filter((tf) => tf && !STANDARD.includes(tf)))].slice(0, LIMITS.favTfs);
  if (favs.length) st.opts.tfs = favs;
  if (ext?.state) {
    const x = normSlices(raw?.x, ext.state, LIMITS.extState, ext.max);
    if (Object.keys(x).length) st.x = x;
  }
  return st;
}

// ---------------------------------------------------------------- export and ranges
// `extra` — more columns after the candle ones: [{ name, values }] with one
// value per bar (feature modules add them through the 'csv:columns' filter)
export function toCsv(bars, daily, extra = []) {
  const cols = (Array.isArray(extra) ? extra : []).filter((c) => c && Array.isArray(c.values));
  const text = (v) => (v === null || v === undefined ? '' : String(v).replace(/[",\r\n]/g, ' '));
  const head = `time,open,high,low,close,volume${cols.map((c) => `,${text(c.name)}`).join('')}`;
  const line = (b, i) => `${daily ? new Date(b.timestamp).toISOString().slice(0, 10) : new Date(b.timestamp).toISOString()},${b.open},${b.high},${b.low},${b.close},${b.volume ?? ''}${cols.map((c) => `,${text(c.values[i])}`).join('')}`;
  return [head, ...bars.map(line)].join('\n');
}

export const RANGES = [
  { key: '1d', ms: 86400_000, tf: '5min' },
  { key: '5d', ms: 5 * 86400_000, tf: '15min' },
  { key: '1m', ms: 31 * 86400_000, tf: '1h' },
  { key: '3m', ms: 92 * 86400_000, tf: '1d' },
  { key: '6m', ms: 183 * 86400_000, tf: '1d' },
  { key: 'ytd', ms: 0, tf: '1d' },
  { key: '1y', ms: 366 * 86400_000, tf: '1d' },
  { key: '5y', ms: 5 * 366 * 86400_000, tf: '1w' },
  { key: 'all', ms: -1, tf: '1mo' },
];
export function rangeStart(bars, key, now = Date.now()) {
  const r = RANGES.find((x) => x.key === key);
  if (!r || !bars.length || r.ms < 0) return 0;
  const last = bars[bars.length - 1].timestamp;
  const from = r.key === 'ytd' ? Date.UTC(new Date(now).getUTCFullYear(), 0, 1) : last - r.ms;
  let i = bars.findIndex((b) => b.timestamp >= from);
  if (i < 0) i = bars.length - 1;
  return i;
}
