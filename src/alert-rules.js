// Fire Charts — alerts by a rule: "the price crossed a drawing" and "an
// indicator line crossed a number, another line or the border of a range".
// Pure functions, no DOM and no chart engine: the same file answers "has it
// happened" in the browser (alerts kept by the terminal itself) and on a
// server that checks alerts while the page is closed (docs/API.md, "Alerts by
// a rule"). Everything here follows what the chart draws:
//
//   - a drawing is a line in (bar number, price) space, not in (time, price):
//     a point's time is mapped to a bar the way the engine does it
//     (barIndex), so a weekend or a night shifts nothing;
//   - on a logarithmic scale a drawn line is straight in log(price);
//   - an indicator is counted by the very functions the chart uses for it —
//     calc.js for the library's own indicators, ENGINE below for the ones
//     built into the engine (the same formulas, checked against the engine's
//     output bar by bar in the tests).
import { EXTRA_INDICATORS, avpCalc, heikinAshi, periodOf, volumeCalc } from './calc.js';
import { bandOf } from './linegeo.js';

/** Bounds of a rule: what a normalizer keeps and a checker works with. */
export const RULE_LIMITS = { bars: 700, params: 16, name: 16, note: 120, title: 40, text: 80, signals: 16 };
/** What may happen: a line is crossed (up, down, any side) or a range is entered or left. */
export const CROSS_OPS = ['up', 'down', 'any'];
export const BAND_OPS = ['enter', 'exit', 'exitUp', 'exitDown'];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------- time → bar
const SPAN_MS = { second: 1000, minute: 60_000, hour: 3600_000, day: 86400_000, week: 7 * 86400_000 };

/**
 * The bar a moment belongs to — as the engine places a saved point of a
 * drawing. Inside the loaded bars it is the last bar that opened no later;
 * before the first and after the last bar the engine counts whole periods of
 * the interval (so a point in the future has a place before its bar exists).
 */
export function barIndex(bars, ts, tf) {
  const n = bars.length;
  if (!n) return 0;
  const first = bars[0].timestamp;
  const last = bars[n - 1].timestamp;
  let base = null;
  let at = 0;
  if (ts > last) {
    base = last;
    at = n - 1;
  }
  if (ts < first) {
    base = first;
    at = 0;
  }
  if (base !== null) {
    const { type, span } = periodOf(tf);
    if (type === 'month') {
      const a = new Date(base);
      const b = new Date(ts);
      return at + Math.floor((12 * (b.getUTCFullYear() - a.getUTCFullYear()) + (b.getUTCMonth() - a.getUTCMonth())) / span);
    }
    return at + Math.floor((ts - base) / (span * SPAN_MS[type]));
  }
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].timestamp <= ts) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** When a bar that opened at `ts` is complete, by the clock alone. */
export function barEnd(ts, tf) {
  const { type, span } = periodOf(tf);
  if (type === 'month') {
    const d = new Date(ts);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + span, 1);
  }
  return ts + span * SPAN_MS[type];
}

/**
 * How many bars of the series are complete: all but the last one, and the
 * last one too once its period is over. A host that knows the trading hours
 * may say more ("the market has closed for the day") and pass its own count.
 */
export function closedCount(bars, tf, now = Date.now()) {
  const n = bars.length;
  if (!n) return 0;
  return now >= barEnd(bars[n - 1].timestamp, tf) ? n : n - 1;
}

// ---------------------------------------------------------------- drawings
// name → what the drawing is for an alert. `line` — the price crosses it;
// `band` — the price enters or leaves the space between two borders.
//   reach: 'all' — endless both ways; 'right' — from its first point on (a
//   segment is watched along its continuation to the right); 'left' — up to
//   its last point; 'ray' — from the first point towards the second; 'span' —
//   between its points only.
//   ends: the user chooses the sides (a channel: features/channels.js) — the
//   figure of the rule says it, fig.l = 1 — on to the left, fig.r = 0 — not on
//   to the right; without them the channel goes on to the right only (reachOf).
//   An array [left, right] gives another default: the rectangle ends at its
//   points ([0, 0]) unless its settings say "Extend left / right" (fig.l = 1,
//   fig.r = 1).
export const FIGURES = {
  segment: { points: 2, kind: 'line', reach: 'right' },
  rayLine: { points: 2, kind: 'line', reach: 'ray' },
  straightLine: { points: 2, kind: 'line', reach: 'all' },
  horizontalStraightLine: { points: 1, kind: 'line', reach: 'all', flat: true },
  priceLine: { points: 1, kind: 'line', reach: 'right', flat: true },
  horizontalRayLine: { points: 2, kind: 'line', reach: 'ray', flat: true },
  horizontalSegment: { points: 2, kind: 'line', reach: 'right', flat: true },
  parallelStraightLine: { points: 3, kind: 'band', reach: 'right', ends: true, mirror: false },
  priceChannelLine: { points: 3, kind: 'band', reach: 'right', ends: true, mirror: true },
  rect: { points: 2, kind: 'band', reach: 'span', box: true, ends: [0, 0] },
  // features/trendtools.js: the info line and the trend angle are trend lines, the cross line —
  // a horizontal line through its point
  infoLine: { points: 2, kind: 'line', reach: 'right' },
  trendAngle: { points: 2, kind: 'line', reach: 'right' },
  crossLine: { points: 1, kind: 'line', reach: 'all', flat: true },
  // pair: the band lies between two segments of linegeo.js (bandOf) — channels with sides of their
  // own (features/trendtools.js) and pitchforks between their outer tines (features/pitchforks.js)
  flatChannel: { points: 3, kind: 'band', reach: 'right', ends: true, pair: true },
  disjointChannel: { points: 3, kind: 'band', reach: 'right', ends: true, pair: true },
  // levels: the band is between the tines of the outermost level the drawing shows — fig.k (no field — 1)
  pitchfork: { points: 3, kind: 'band', reach: 'right', pair: true, levels: true },
  schiffPitchfork: { points: 3, kind: 'band', reach: 'right', pair: true, levels: true },
  modSchiffPitchfork: { points: 3, kind: 'band', reach: 'right', pair: true, levels: true },
  insidePitchfork: { points: 3, kind: 'band', reach: 'right', pair: true, levels: true },
};
/** The sides a drawing goes on to when its rule says nothing: [left, right], 1 — on (a channel: to the right). */
export const endsDefault = (def) => (Array.isArray(def?.ends) ? def.ends : [0, 1]);
export const figureKind = (name) => (Object.hasOwn(FIGURES, name) ? FIGURES[name].kind : null);
/**
 * How far a drawing goes, as the chart draws it: the `reach` of its tool, and
 * for a tool with `ends` (a channel) — the sides the user switched on, from
 * fig.l / fig.r: 'all', 'right' (the default), 'left' or 'span'. null — not a
 * drawing an alert knows.
 */
export function reachOf(fig) {
  const def = Object.hasOwn(FIGURES, fig?.n) ? FIGURES[fig.n] : null;
  if (!def) return null;
  if (!def.ends) return def.reach;
  const [l0, r0] = endsDefault(def);
  const left = (fig.l ?? l0) === 1;
  const right = (fig.r ?? r0) === 1;
  return left ? (right ? 'all' : 'left') : right ? 'right' : 'span';
}

/**
 * A drawing as a function of the bar number. `fig` is the saved form of a
 * drawing, { n, p: [[timestamp, price], …], l?, r? } (l, r — the sides of a
 * channel, see reachOf); `log` — the chart has a
 * logarithmic scale. Returns null for a drawing an alert cannot follow (an
 * unknown tool, too few points, a vertical line), otherwise
 *   { kind: 'line', at(i) → price | null, from, to }
 *   { kind: 'band', at(i) → [low, high] | null, from, to }
 * `from` / `to` — the first and the last bar the drawing exists on (null —
 * no end on that side); `at` answers null outside of them.
 */
export function figureAt(fig, bars, tf, log = false) {
  const def = Object.hasOwn(FIGURES, fig?.n) ? FIGURES[fig.n] : null;
  const pts = Array.isArray(fig?.p) ? fig.p : [];
  if (!def || pts.length < def.points || !bars.length) return null;
  const vals = pts.slice(0, def.points).map((p) => num(p?.[1]));
  if (vals.some((v) => v === null) || (log && vals.some((v) => !(v > 0)))) return null;
  const f = log ? Math.log : (v) => v;
  const g = log ? Math.exp : (v) => v;
  // A level has no place in time at all; the other drawings need the time of every point
  const needTime = !(def.flat && def.reach === 'all');
  const times = pts.slice(0, def.points).map((p) => num(p?.[0]));
  if (needTime && times.some((t) => t === null)) return null;
  const idx = times.map((t) => (t === null ? 0 : barIndex(bars, t, tf)));
  const y = vals.map(f);
  // The ends of a drawing are its first two points: the third point of a channel sets only its width
  const ends = idx.slice(0, 2);
  const reach = reachOf(fig);
  let from = null;
  let to = null;
  if (reach === 'right') from = Math.min(...ends);
  else if (reach === 'left') to = Math.max(...ends);
  else if (reach === 'span') {
    from = Math.min(...ends);
    to = Math.max(...ends);
  } else if (reach === 'ray') {
    if (idx[1] > idx[0]) from = idx[0];
    else to = idx[0];
  }
  const inside = (i) => (from === null || i >= from) && (to === null || i <= to);
  if (def.pair) return pairBand(fig.n, idx, y, reach, g, fig.k ?? 1);
  if (def.box) {
    const band = [Math.min(vals[0], vals[1]), Math.max(vals[0], vals[1])];
    return { kind: 'band', from, to, at: (i) => (inside(i) ? band : null) };
  }
  if (def.flat) return { kind: 'line', from, to, at: (i) => (inside(i) ? vals[0] : null) };
  // A vertical line has no price at a bar
  if (idx[0] === idx[1]) return null;
  const slope = (y[1] - y[0]) / (idx[1] - idx[0]);
  const base = (i) => y[0] + slope * (i - idx[0]);
  if (def.kind === 'line') return { kind: 'line', from, to, at: (i) => (inside(i) ? g(base(i)) : null) };
  // A channel: the line through the first two points and its parallel through the third; the price
  // channel has one more parallel, at the same distance on the other side
  const d = y[2] - base(idx[2]);
  const lo = def.mirror ? -Math.abs(d) : Math.min(0, d);
  const hi = def.mirror ? Math.abs(d) : Math.max(0, d);
  if (lo === hi) return null;
  return { kind: 'band', from, to, at: (i) => (inside(i) ? [g(base(i) + lo), g(base(i) + hi)] : null) };
}

/**
 * A band between two segments of linegeo.js (bandOf) in (bar number, price)
 * space: a pitchfork between its outer tines, a flat or a disjoint channel
 * between its lines. `reach` — as reachOf says: 'right' — from the left end of
 * the segments on, 'span' — between their ends, 'left', 'all'. null — a
 * segment upright in time (no price at a bar) or not such a drawing.
 */
function pairBand(name, idx, y, reach, g, level = 1) {
  const segs = bandOf(name, idx.map((x, k) => ({ x, y: y[k] })), level);
  if (!segs || segs.some((s) => s.a.x === s.b.x)) return null;
  const lo = Math.min(...segs.map((s) => Math.min(s.a.x, s.b.x)));
  const hi = Math.max(...segs.map((s) => Math.max(s.a.x, s.b.x)));
  const from = reach === 'right' || reach === 'span' ? lo : null;
  const to = reach === 'left' || reach === 'span' ? hi : null;
  const val = (s, i) => s.a.y + ((s.b.y - s.a.y) / (s.b.x - s.a.x)) * (i - s.a.x);
  return {
    kind: 'band',
    from,
    to,
    at: (i) => {
      if ((from !== null && i < from) || (to !== null && i > to)) return null;
      const [p, q] = segs.map((s) => val(s, i));
      return p === q ? null : [g(Math.min(p, q)), g(Math.max(p, q))];
    },
  };
}

// ---------------------------------------------------------------- indicators built into the engine
// The engine counts its own indicators inside; a server has no engine. These
// are the same formulas, written out: test/alert-rules.test.mjs compares every
// one of them with what the engine itself returned for a recorded series.
// Each: [default parameters, lines(params) → [[key, title]], calc(bars, params) → [{ key: value }]].
const perParam = (name, byValue) => (p) => p.map((n, i) => [`${name.toLowerCase()}${i + 1}`, `${name}${byValue ? n : i + 1}`]);
const fixed = (...lines) => () => lines;
const vol = (b) => b.volume ?? 0;
const hiLo = (bars, from, to) => {
  let hi = Number.MIN_SAFE_INTEGER;
  let lo = Number.MAX_SAFE_INTEGER;
  for (let j = from; j <= to; j++) {
    hi = Math.max(hi, bars[j].high ?? Number.MIN_SAFE_INTEGER);
    lo = Math.min(lo, bars[j].low ?? Number.MAX_SAFE_INTEGER);
  }
  return [hi, lo];
};
// A simple average of a value over `n` items: the sum is kept running
const rollingMean = (bars, params, key, value) => {
  const sums = [];
  return bars.map((b, i) => {
    const out = {};
    params.forEach((n, k) => {
      sums[k] = (sums[k] ?? 0) + value(b);
      if (i >= n - 1) {
        out[key(k)] = sums[k] / n;
        sums[k] -= value(bars[i - (n - 1)]);
      }
    });
    return out;
  });
};
export const ENGINE = {
  MA: [[5, 10, 30, 60], perParam('MA', true), (bars, p) => rollingMean(bars, p, (k) => `ma${k + 1}`, (b) => b.close)],
  EMA: [[6, 12, 20], perParam('EMA', true), (bars, p) => {
    let total = 0;
    const ema = [];
    return bars.map((b, i) => {
      const out = {};
      total += b.close;
      p.forEach((n, k) => {
        if (i >= n - 1) {
          ema[k] = i > n - 1 ? (2 * b.close + (n - 1) * ema[k]) / (n + 1) : total / n;
          out[`ema${k + 1}`] = ema[k];
        }
      });
      return out;
    });
  }],
  SMA: [[12, 2], fixed(['sma', 'SMA']), (bars, [n, m]) => {
    let total = 0;
    let v = 0;
    return bars.map((b, i) => {
      const out = {};
      total += b.close;
      if (i >= n - 1) {
        v = i > n - 1 ? (b.close * m + v * (n - m + 1)) / (n + 1) : total / n;
        out.sma = v;
      }
      return out;
    });
  }],
  BBI: [[3, 6, 12, 24], fixed(['bbi', 'BBI']), (bars, p) => {
    const most = Math.max(...p);
    const sums = [];
    const avg = [];
    return bars.map((b, i) => {
      const out = {};
      p.forEach((n, k) => {
        sums[k] = (sums[k] ?? 0) + b.close;
        if (i >= n - 1) {
          avg[k] = sums[k] / n;
          sums[k] -= bars[i - (n - 1)].close;
        }
      });
      if (i >= most - 1) out.bbi = p.length ? avg.reduce((a, x) => a + x, 0) / p.length : 0;
      return out;
    });
  }],
  BOLL: [[20, 2], fixed(['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']), (bars, [n, k]) => {
    let sum = 0;
    return bars.map((b, i) => {
      const out = {};
      sum += b.close;
      if (i >= n - 1) {
        out.mid = sum / n;
        let sq = 0;
        for (let j = i - (n - 1); j <= i; j++) sq += (bars[j].close - out.mid) ** 2;
        const sd = Math.sqrt(Math.abs(sq) / n);
        out.up = out.mid + k * sd;
        out.dn = out.mid - k * sd;
        sum -= bars[i - (n - 1)].close;
      }
      return out;
    });
  }],
  SAR: [[2, 2, 20], fixed(['sar', 'SAR']), (bars, [a0, a1, a2]) => {
    const start = a0 / 100;
    const step = a1 / 100;
    const max = a2 / 100;
    let af = start;
    let ep = -100;
    let up = false;
    let sar = 0;
    return bars.map((b, i) => {
      const was = sar;
      const prev = bars[Math.max(1, i) - 1];
      if (up) {
        if (ep === -100 || ep < b.high) {
          ep = b.high;
          af = Math.min(af + step, max);
        }
        sar = was + af * (ep - was);
        const floor = Math.min(prev.low, b.low);
        if (sar > b.low) {
          sar = ep;
          af = start;
          ep = -100;
          up = !up;
        } else if (sar > floor) sar = floor;
      } else {
        if (ep === -100 || ep > b.low) {
          ep = b.low;
          af = Math.min(af + step, max);
        }
        sar = was + af * (ep - was);
        const roof = Math.max(prev.high, b.high);
        if (sar < b.high) {
          sar = ep;
          af = start;
          ep = -100;
          up = !up;
        } else if (sar < roof) sar = roof;
      }
      return { sar };
    });
  }],
  // The chart counts the volume with calc.js too (a candle without volume has no value)
  VOL: [[5, 10, 20], (p) => [['volume', 'VOLUME'], ...p.map((n, i) => [`ma${i + 1}`, `MA${n}`])], (bars, p) => volumeCalc(bars, p)],
  MACD: [[12, 26, 9], fixed(['dif', 'DIF'], ['dea', 'DEA'], ['macd', 'MACD']), (bars, [fast, slow, sig]) => {
    let total = 0;
    let e1 = 0;
    let e2 = 0;
    let difSum = 0;
    let dea = 0;
    const most = Math.max(fast, slow);
    return bars.map((b, i) => {
      const out = {};
      total += b.close;
      if (i >= fast - 1) e1 = i > fast - 1 ? (2 * b.close + (fast - 1) * e1) / (fast + 1) : total / fast;
      if (i >= slow - 1) e2 = i > slow - 1 ? (2 * b.close + (slow - 1) * e2) / (slow + 1) : total / slow;
      if (i >= most - 1) {
        const dif = e1 - e2;
        out.dif = dif;
        difSum += dif;
        if (i >= most + sig - 2) {
          dea = i > most + sig - 2 ? (2 * dif + dea * (sig - 1)) / (sig + 1) : difSum / sig;
          out.macd = 2 * (dif - dea);
          out.dea = dea;
        }
      }
      return out;
    });
  }],
  RSI: [[6, 12, 24], perParam('RSI', false), (bars, p) => {
    const ups = [];
    const downs = [];
    const au = [];
    const ad = [];
    return bars.map((b, i) => {
      const out = {};
      const d = i === 0 ? 0 : b.close - bars[i - 1].close;
      const gain = Math.max(d, 0);
      const loss = Math.max(-d, 0);
      p.forEach((n, k) => {
        ups[k] = (ups[k] ?? 0) + gain;
        downs[k] = (downs[k] ?? 0) + loss;
        if (i < n) return;
        if (au[k] === undefined || ad[k] === undefined) {
          au[k] = ups[k] / n;
          ad[k] = downs[k] / n;
        } else {
          au[k] = (au[k] * (n - 1) + gain) / n;
          ad[k] = (ad[k] * (n - 1) + loss) / n;
        }
        out[`rsi${k + 1}`] = ad[k] === 0 ? 100 : au[k] === 0 ? 0 : 100 - 100 / (1 + au[k] / ad[k]);
      });
      return out;
    });
  }],
  KDJ: [[9, 3, 3], fixed(['k', 'K'], ['d', 'D'], ['j', 'J']), (bars, [n, m1, m2]) => {
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      if (i >= n - 1) {
        const [hi, lo] = hiLo(bars, i - (n - 1), i);
        const span = hi - lo;
        const rsv = ((b.close - lo) / (span === 0 ? 1 : span)) * 100;
        out.k = ((m1 - 1) * (rows[i - 1]?.k ?? 50) + rsv) / m1;
        out.d = ((m2 - 1) * (rows[i - 1]?.d ?? 50) + out.k) / m2;
        out.j = 3 * out.k - 2 * out.d;
      }
      rows.push(out);
    });
    return rows;
  }],
  CCI: [[20], fixed(['cci', 'CCI']), (bars, [n]) => {
    let sum = 0;
    const tps = [];
    return bars.map((b, i) => {
      const out = {};
      const tp = (b.high + b.low + b.close) / 3;
      sum += tp;
      tps.push(tp);
      if (i >= n - 1) {
        const mean = sum / n;
        let dev = 0;
        for (let j = i - (n - 1); j <= i; j++) dev += Math.abs(tps[j] - mean);
        const md = dev / n;
        out.cci = md !== 0 ? (tp - mean) / md / 0.015 : 0;
        sum -= tps[i - (n - 1)];
      }
      return out;
    });
  }],
  DMI: [[14, 6], fixed(['pdi', 'PDI'], ['mdi', 'MDI'], ['adx', 'ADX'], ['adxr', 'ADXR']), (bars, [n, m]) => {
    let trSum = 0;
    let hSum = 0;
    let lSum = 0;
    let tr = 0;
    let h = 0;
    let l = 0;
    let dxSum = 0;
    let adx = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      const prev = bars[i - 1] ?? b;
      const up = b.high - prev.high;
      const down = prev.low - b.low;
      const range = Math.max(Math.max(b.high - b.low, Math.abs(b.high - prev.close)), Math.abs(prev.close - b.low));
      const plus = up > 0 && up > down ? up : 0;
      const minus = down > 0 && down > up ? down : 0;
      trSum += range;
      hSum += plus;
      lSum += minus;
      if (i >= n - 1) {
        if (i > n - 1) {
          tr = tr - tr / n + range;
          h = h - h / n + plus;
          l = l - l / n + minus;
        } else {
          tr = trSum;
          h = hSum;
          l = lSum;
        }
        let pdi = 0;
        let mdi = 0;
        if (tr !== 0) {
          pdi = (100 * h) / tr;
          mdi = (100 * l) / tr;
        }
        out.pdi = pdi;
        out.mdi = mdi;
        let dx = 0;
        if (mdi + pdi !== 0) dx = (Math.abs(mdi - pdi) / (mdi + pdi)) * 100;
        dxSum += dx;
        if (i >= 2 * n - 2) {
          adx = i > 2 * n - 2 ? (adx * (n - 1) + dx) / n : dxSum / n;
          out.adx = adx;
          if (i >= 2 * n + m - 3) out.adxr = ((rows[i - (m - 1)].adx ?? 0) + adx) / 2;
        }
      }
      rows.push(out);
    });
    return rows;
  }],
  WR: [[6, 10, 14], perParam('WR', false), (bars, p) => bars.map((b, i) => {
    const out = {};
    p.forEach((n, k) => {
      if (i < n - 1) return;
      const [hi, lo] = hiLo(bars, i - (n - 1), i);
      out[`wr${k + 1}`] = hi - lo === 0 ? 0 : ((b.close - hi) / (hi - lo)) * 100;
    });
    return out;
  })],
  OBV: [[30], fixed(['obv', 'OBV'], ['maObv', 'MAOBV']), (bars, [n]) => {
    let sum = 0;
    let obv = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const prev = bars[i - 1] ?? b;
      if (b.close < prev.close) obv -= vol(b);
      else if (b.close > prev.close) obv += vol(b);
      const out = { obv };
      sum += obv;
      if (i >= n - 1) {
        out.maObv = sum / n;
        sum -= rows[i - (n - 1)].obv ?? 0;
      }
      rows.push(out);
    });
    return rows;
  }],
  MTM: [[12, 6], fixed(['mtm', 'MTM'], ['maMtm', 'MAMTM']), (bars, [n, m]) => {
    let sum = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      if (i >= n) {
        out.mtm = b.close - bars[i - n].close;
        sum += out.mtm;
        if (i >= n + m - 1) {
          out.maMtm = sum / m;
          sum -= rows[i - (m - 1)].mtm ?? 0;
        }
      }
      rows.push(out);
    });
    return rows;
  }],
  ROC: [[12, 6], fixed(['roc', 'ROC'], ['maRoc', 'MAROC']), (bars, [n, m]) => {
    let sum = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      if (i >= n) {
        const old = bars[i - n].close;
        out.roc = old !== 0 ? ((b.close - old) / old) * 100 : 0;
        sum += out.roc;
        if (i >= n + m - 1) {
          out.maRoc = sum / m;
          sum -= rows[i - (m - 1)].roc ?? 0;
        }
      }
      rows.push(out);
    });
    return rows;
  }],
  TRIX: [[12, 9], fixed(['trix', 'TRIX'], ['maTrix', 'MATRIX']), (bars, [n, m]) => {
    let total = 0;
    let e1 = 0;
    let e1Sum = 0;
    let e2 = 0;
    let e2Sum = 0;
    let e3 = 0;
    let trixSum = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      total += b.close;
      if (i >= n - 1) {
        e1 = i > n - 1 ? (2 * b.close + (n - 1) * e1) / (n + 1) : total / n;
        e1Sum += e1;
        if (i >= 2 * n - 2) {
          e2 = i > 2 * n - 2 ? (2 * e1 + (n - 1) * e2) / (n + 1) : e1Sum / n;
          e2Sum += e2;
          if (i >= 3 * n - 3) {
            let next = 0;
            let trix = 0;
            if (i > 3 * n - 3) {
              next = (2 * e2 + (n - 1) * e3) / (n + 1);
              trix = ((next - e3) / e3) * 100;
            } else next = e2Sum / n;
            e3 = next;
            out.trix = trix;
            trixSum += trix;
            if (i >= 3 * n + m - 4) {
              out.maTrix = trixSum / m;
              trixSum -= rows[i - (m - 1)].trix ?? 0;
            }
          }
        }
      }
      rows.push(out);
    });
    return rows;
  }],
  AO: [[5, 34], fixed(['ao', 'AO']), (bars, [fast, slow]) => {
    const most = Math.max(fast, slow);
    let s1 = 0;
    let s2 = 0;
    let a1 = 0;
    let a2 = 0;
    const mid = (b) => (b.low + b.high) / 2;
    return bars.map((b, i) => {
      const out = {};
      s1 += mid(b);
      s2 += mid(b);
      if (i >= fast - 1) {
        a1 = s1 / fast;
        s1 -= mid(bars[i - (fast - 1)]);
      }
      if (i >= slow - 1) {
        a2 = s2 / slow;
        s2 -= mid(bars[i - (slow - 1)]);
      }
      if (i >= most - 1) out.ao = a1 - a2;
      return out;
    });
  }],
  BIAS: [[6, 12, 24], perParam('BIAS', true), (bars, p) => {
    const sums = [];
    return bars.map((b, i) => {
      const out = {};
      p.forEach((n, k) => {
        sums[k] = (sums[k] ?? 0) + b.close;
        if (i >= n - 1) {
          const mean = sums[k] / n;
          out[`bias${k + 1}`] = ((b.close - mean) / mean) * 100;
          sums[k] -= bars[i - (n - 1)].close;
        }
      });
      return out;
    });
  }],
  BRAR: [[26], fixed(['br', 'BR'], ['ar', 'AR']), (bars, [n]) => {
    let hcy = 0;
    let cyl = 0;
    let ho = 0;
    let ol = 0;
    return bars.map((b, i) => {
      const out = {};
      const pc = (bars[i - 1] ?? b).close;
      ho += b.high - b.open;
      ol += b.open - b.low;
      hcy += b.high - pc;
      cyl += pc - b.low;
      if (i >= n - 1) {
        out.ar = ol !== 0 ? (ho / ol) * 100 : 0;
        out.br = cyl !== 0 ? (hcy / cyl) * 100 : 0;
        const old = bars[i - (n - 1)];
        const oldPc = (bars[i - n] ?? old).close;
        hcy -= old.high - oldPc;
        cyl -= oldPc - old.low;
        ho -= old.high - old.open;
        ol -= old.open - old.low;
      }
      return out;
    });
  }],
  CR: [[26, 10, 20, 40, 60], fixed(['cr', 'CR'], ['ma1', 'MA1'], ['ma2', 'MA2'], ['ma3', 'MA3'], ['ma4', 'MA4']), (bars, p) => {
    const n = p[0];
    const lens = p.slice(1, 5);
    const shift = lens.map((m) => Math.ceil(m / 2.5 + 1));
    const sums = [0, 0, 0, 0];
    const lists = [[], [], [], []];
    let up = 0;
    let down = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      const prev = bars[i - 1] ?? b;
      const mid = (prev.high + prev.low) / 2;
      up += Math.max(0, b.high - mid);
      down += Math.max(0, mid - b.low);
      if (i >= n) {
        const old = bars[i - n];
        const before = bars[i - n - 1] ?? old;
        const oldMid = (before.high + before.low) / 2;
        up -= Math.max(0, old.high - oldMid);
        down -= Math.max(0, oldMid - old.low);
      }
      if (i >= n - 1) {
        out.cr = down !== 0 ? (up / down) * 100 : 0;
        lens.forEach((m, k) => {
          sums[k] += out.cr;
          if (i >= n + m - 2) {
            lists[k].push(sums[k] / m);
            if (i >= n + m + shift[k] - 3) out[`ma${k + 1}`] = lists[k][lists[k].length - 1 - shift[k]];
            sums[k] -= rows[i - (m - 1)].cr ?? 0;
          }
        });
      }
      rows.push(out);
    });
    return rows;
  }],
  PSY: [[12, 6], fixed(['psy', 'PSY'], ['maPsy', 'MAPSY']), (bars, [n, m]) => {
    let ups = 0;
    let sum = 0;
    const flags = [];
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      const flag = b.close - (bars[i - 1] ?? b).close > 0 ? 1 : 0;
      flags.push(flag);
      ups += flag;
      if (i >= n - 1) {
        out.psy = (ups / n) * 100;
        sum += out.psy;
        if (i >= n + m - 2) {
          out.maPsy = sum / m;
          sum -= rows[i - (m - 1)].psy ?? 0;
        }
        ups -= flags[i - (n - 1)];
      }
      rows.push(out);
    });
    return rows;
  }],
  DMA: [[10, 50, 10], fixed(['dma', 'DMA'], ['ama', 'AMA']), (bars, [fast, slow, m]) => {
    const most = Math.max(fast, slow);
    let s1 = 0;
    let s2 = 0;
    let sum = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      s1 += b.close;
      s2 += b.close;
      let a1 = 0;
      let a2 = 0;
      if (i >= fast - 1) {
        a1 = s1 / fast;
        s1 -= bars[i - (fast - 1)].close;
      }
      if (i >= slow - 1) {
        a2 = s2 / slow;
        s2 -= bars[i - (slow - 1)].close;
      }
      if (i >= most - 1) {
        out.dma = a1 - a2;
        sum += out.dma;
        if (i >= most + m - 2) {
          out.ama = sum / m;
          sum -= rows[i - (m - 1)].dma ?? 0;
        }
      }
      rows.push(out);
    });
    return rows;
  }],
  VR: [[26, 6], fixed(['vr', 'VR'], ['maVr', 'MAVR']), (bars, [n, m]) => {
    let up = 0;
    let down = 0;
    let flat = 0;
    let sum = 0;
    const rows = [];
    bars.forEach((b, i) => {
      const out = {};
      const pc = (bars[i - 1] ?? b).close;
      if (b.close > pc) up += vol(b);
      else if (b.close < pc) down += vol(b);
      else flat += vol(b);
      if (i >= n - 1) {
        const half = flat / 2;
        out.vr = down + half === 0 ? 0 : ((up + half) / (down + half)) * 100;
        sum += out.vr;
        if (i >= n + m - 2) {
          out.maVr = sum / m;
          sum -= rows[i - (m - 1)].vr ?? 0;
        }
        const old = bars[i - (n - 1)];
        const before = bars[i - n] ?? old;
        if (old.close > before.close) up -= vol(old);
        else if (old.close < before.close) down -= vol(old);
        else flat -= vol(old);
      }
      rows.push(out);
    });
    return rows;
  }],
  EMV: [[14, 9], fixed(['emv', 'EMV'], ['maEmv', 'MAEMV']), (bars, [n]) => {
    let sum = 0;
    const list = [];
    return bars.map((b, i) => {
      const out = {};
      if (i > 0) {
        const prev = bars[i - 1];
        const move = (b.high + b.low) / 2 - (prev.high + prev.low) / 2;
        out.emv = vol(b) === 0 || b.high - b.low === 0 ? 0 : move / (vol(b) / 1e8 / (b.high - b.low));
        sum += out.emv;
        list.push(out.emv);
        if (i >= n) {
          out.maEmv = sum / n;
          sum -= list[i - n];
        }
      }
      return out;
    });
  }],
  PVT: [[], fixed(['pvt', 'PVT']), (bars) => {
    let sum = 0;
    return bars.map((b, i) => {
      const pc = (bars[i - 1] ?? b).close;
      if (pc !== 0) sum += ((b.close - pc) / pc) * (b.volume ?? 1);
      return { pvt: sum };
    });
  }],
  // The chart counts the average traded price with calc.js as well: the engine's own needs
  // turnover, and a datafeed without it would get a line at zero
  AVP: [[], fixed(['avp', 'AVP']), (bars) => avpCalc(bars)],
};

const extraOf = (name) => EXTRA_INDICATORS.find((x) => x.name === name) || null;
/** Whether an alert can be set on this indicator: one of the engine's or of calc.js. */
export const indicatorKnown = (name) => Object.hasOwn(ENGINE, name) || Boolean(extraOf(name));
/** Parameters as the chart would use them: the saved ones, or the defaults of the indicator. */
export function indicatorParams(name, params) {
  const def = Object.hasOwn(ENGINE, name) ? ENGINE[name][0] : extraOf(name)?.params || [];
  const own = (Array.isArray(params) ? params : []).map(num).filter((v) => v !== null).slice(0, RULE_LIMITS.params);
  return own.length ? own : def.slice();
}
/** Lines of an indicator: [[key, title], …] — what a rule may refer to. */
export function indicatorLines(name, params) {
  const p = indicatorParams(name, params);
  if (Object.hasOwn(ENGINE, name)) return ENGINE[name][1](p);
  return (extraOf(name)?.lines || []).map(([k, title]) => [k, title]);
}
/** Values of an indicator, one object per bar, or null for an indicator this file does not know. */
export function indicatorRows(name, params, bars) {
  const p = indicatorParams(name, params);
  if (Object.hasOwn(ENGINE, name)) return ENGINE[name][2](bars, p);
  const extra = extraOf(name);
  return extra ? extra.calc(bars, p) : null;
}

// ---------------------------------------------------------------- the rule
const IND_NAME = /^[A-Z][A-Z0-9_]{0,15}$/;
const LINE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;
// A line of a user's script: plot k (p<k>) or hline k (h<k>), the keys of the script's rows
const SCRIPT_LINE = /^[ph]\d{1,2}$/;
// A title or a text written by the user: one line, control characters dropped
const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '');
function cleanOperand(raw, allowed) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.k === 'num' && allowed.includes('num')) {
    const v = num(raw.v);
    return v === null || Math.abs(v) > 1e15 ? null : { k: 'num', v };
  }
  if (raw.k === 'price' && allowed.includes('price')) return { k: 'price' };
  if (raw.k === 'ind' && allowed.includes('ind')) {
    if (!IND_NAME.test(String(raw.n || '')) || !LINE_KEY.test(String(raw.l || '')) || !indicatorKnown(raw.n)) return null;
    const p = indicatorParams(raw.n, raw.p);
    // A period or a multiplier: positive and within reason
    if (p.some((v) => !(v > 0 && v <= 100000))) return null;
    if (!indicatorLines(raw.n, p).some(([k]) => k === raw.l)) return null;
    return { k: 'ind', n: raw.n, p, l: raw.l };
  }
  // A line of the alert's own script: the script itself travels with the alert, here — only
  // which of its lines and the line's title for the texts
  if (raw.k === 'fcs' && allowed.includes('fcs')) {
    const l = String(raw.l || '');
    return SCRIPT_LINE.test(l) ? { k: 'fcs', l, t: oneLine(raw.t, RULE_LIMITS.title) } : null;
  }
  return null;
}
const sameOperand = (a, b) => a.k === b.k && a.n === b.n && a.l === b.l && a.v === b.v && JSON.stringify(a.p || []) === JSON.stringify(b.p || []);
/**
 * Whether a rule needs a user's script to be counted: a line of the script
 * (an operand { k: 'fcs' }) or a signal of the script (t: 'sig').
 */
export const scripted = (rule) => Boolean(rule) && (rule.t === 'sig' || rule.a?.k === 'fcs' || rule.b?.k === 'fcs');

/**
 * A rule from whatever the storage, the network or a form gave — or null.
 *   { t: 'draw', op, fig: { n, p: [[timestamp, price], …] }, log? }
 *       the price against a drawing: op is 'up' | 'down' | 'any' for a line,
 *       'enter' | 'exit' | 'exitUp' | 'exitDown' for a channel or a rectangle
 *   { t: 'ind', op: 'up' | 'down' | 'any', a, b, ha? }
 *       line `a` of an indicator against `b` — a number, the price or another
 *       line; or the price (`a`) against a line of an indicator (`b`)
 *   { t: 'ind', op: 'enter' | 'exit', a, lo, hi, ha? }
 *       line `a` enters or leaves the range from `lo` to `hi`
 *   { t: 'sig', i, m, s, ha? }
 *       signal number `i` of the alert's script (its alert() calls, in order)
 *       came true: `m` — the text of the signal, `s` — the title of the script
 * An operand is { k: 'ind', n, p, l } (indicator, its parameters, the key of
 * the line), { k: 'num', v }, { k: 'price' } or { k: 'fcs', l, t } — line `l`
 * (p<k> — plot k, h<k> — hline k) of the alert's own script, `t` its title; a
 * rule with a line of a script carries the title of the script in `s`. The
 * script is not part of the rule: the host keeps it with the alert and gives
 * its rows to the check (`script` of evaluate()). `ha` — count on Heikin Ashi bars.
 */
export function cleanRule(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.t === 'draw') {
    const def = Object.hasOwn(FIGURES, raw.fig?.n) ? FIGURES[raw.fig.n] : null;
    if (!def || !(def.kind === 'line' ? CROSS_OPS : BAND_OPS).includes(raw.op)) return null;
    const pts = Array.isArray(raw.fig.p) ? raw.fig.p.slice(0, def.points) : [];
    if (pts.length < def.points) return null;
    const p = [];
    for (const pt of pts) {
      const ts = num(pt?.[0]);
      const v = num(pt?.[1]);
      if (v === null || Math.abs(v) > 1e15 || (ts !== null && !(ts > 0 && ts < 1e14))) return null;
      p.push([ts, v]);
    }
    if (raw.log && p.some((pt) => !(pt[1] > 0))) return null;
    const fig = { n: raw.fig.n, p };
    // The sides of a channel or a rectangle: kept only where they differ from the default of the
    // tool (endsDefault: a channel — on to the right only, a rectangle — neither)
    if (def.ends) {
      const [l0, r0] = endsDefault(def);
      const bitOf = (v) => (v === 1 || v === true ? 1 : v === 0 || v === false ? 0 : null);
      const l = bitOf(raw.fig.l);
      const r = bitOf(raw.fig.r);
      if (l !== null && l !== l0) fig.l = l;
      if (r !== null && r !== r0) fig.r = r;
    }
    // The level of a pitchfork's band (features/pitchforks.js): kept only where it is not 1
    if (def.levels && Number.isFinite(raw.fig.k) && raw.fig.k > 0 && raw.fig.k <= 10 && raw.fig.k !== 1) fig.k = Math.round(raw.fig.k * 1e6) / 1e6;
    const rule = { t: 'draw', op: raw.op, fig };
    if (raw.log) rule.log = 1;
    return rule;
  }
  if (raw.t === 'sig') {
    const i = raw.i;
    if (!Number.isInteger(i) || i < 0 || i >= RULE_LIMITS.signals) return null;
    const rule = { t: 'sig', i, m: oneLine(raw.m, RULE_LIMITS.text), s: oneLine(raw.s, RULE_LIMITS.title) };
    if (raw.ha) rule.ha = 1;
    return rule;
  }
  if (raw.t === 'ind') {
    const a = cleanOperand(raw.a, ['ind', 'price', 'fcs']);
    if (!a) return null;
    let rule = null;
    if (CROSS_OPS.includes(raw.op)) {
      // The price on the left stands against a line of an indicator only: the price against a number is a price alert
      const b = cleanOperand(raw.b, a.k === 'price' ? ['ind', 'fcs'] : ['num', 'price', 'ind', 'fcs']);
      if (!b || sameOperand(a, b)) return null;
      rule = { t: 'ind', op: raw.op, a, b };
    } else if (a.k !== 'price' && (raw.op === 'enter' || raw.op === 'exit')) {
      const lo = num(raw.lo);
      const hi = num(raw.hi);
      if (lo === null || hi === null || !(lo < hi) || Math.abs(lo) > 1e15 || Math.abs(hi) > 1e15) return null;
      rule = { t: 'ind', op: raw.op, a, lo, hi };
    }
    if (rule && scripted(rule)) rule.s = oneLine(raw.s, RULE_LIMITS.title);
    if (rule && raw.ha) rule.ha = 1;
    return rule;
  }
  return null;
}
/** Two rules are the same condition (used to refuse a duplicate). */
export const sameRule = (a, b) => JSON.stringify(cleanRule(a)) === JSON.stringify(cleanRule(b));

// ---------------------------------------------------------------- the check
// What the rule compares, bar by bar: x against y (a cross) or x against
// [lo, hi] (a range). null — no value on that bar (an indicator that has not
// gathered its period yet, a drawing that has not started). `memo` (a Map)
// keeps the rows of an indicator between the rules of one series. `script`
// (bars) → { rows, signals } | null — the rows of the alert's own script on
// these bars (scriptRows in script-alerts.js), for the operands { k: 'fcs' }.
function operandValues(o, bars, memo, script) {
  if (o.k === 'num') return bars.map(() => o.v);
  if (o.k === 'price') return bars.map((b) => b.close);
  if (o.k === 'fcs') {
    const got = typeof script === 'function' ? script(bars) : null;
    return got?.rows ? bars.map((_, i) => num(got.rows[i]?.[o.l])) : null;
  }
  const key = `${o.n}|${o.p.join(',')}`;
  let rows = memo?.get(key);
  if (!rows) {
    rows = indicatorRows(o.n, o.p, bars);
    if (rows && memo) memo.set(key, rows);
  }
  return rows ? rows.map((r) => num(r?.[o.l])) : null;
}
export function ruleSeries(rule, bars, tf, memo = null, script = null) {
  if (rule.t === 'draw') {
    const fig = figureAt(rule.fig, bars, tf, Boolean(rule.log));
    if (!fig) return null;
    const x = bars.map((b) => b.close);
    if (fig.kind === 'line') return { kind: 'cross', x, y: bars.map((_, i) => fig.at(i)), from: fig.from, to: fig.to };
    const band = bars.map((_, i) => fig.at(i));
    return { kind: 'band', x, lo: band.map((v) => (v ? v[0] : null)), hi: band.map((v) => (v ? v[1] : null)), from: fig.from, to: fig.to };
  }
  // Heikin Ashi bars are a series of their own: the rows of the two kinds must not mix in one memo
  let src = bars;
  let own = memo;
  if (rule.ha) {
    src = memo?.get('ha:bars') || heikinAshi(bars);
    own = memo?.get('ha:memo') || new Map();
    if (memo) {
      memo.set('ha:bars', src);
      memo.set('ha:memo', own);
    }
  }
  if (rule.t === 'sig') {
    // A signal of the script: the bars its alert() call came true on and the value it gave there
    const sig = typeof script === 'function' ? script(src)?.signals?.[rule.i] : null;
    if (!sig || !Array.isArray(sig.at)) return null;
    const n = src.length;
    const hit = new Uint8Array(n);
    const x = new Array(n).fill(null);
    const texts = Array.isArray(sig.texts) ? new Array(n).fill(null) : null;
    // A signal of the compatible mode may say per hit how eager it is on a bar in progress
    // ('close' — it waits for the close, 'all' — it may fire on every check) and what it says then
    const freqs = Array.isArray(sig.freqs) ? new Array(n).fill(null) : null;
    const early = Array.isArray(sig.early) ? new Array(n).fill(null) : null;
    sig.at.forEach((k, j) => {
      if (!(Number.isInteger(k) && k >= 0 && k < n)) return;
      hit[k] = 1;
      x[k] = num(sig.values?.[j]);
      if (texts) texts[k] = typeof sig.texts[j] === 'string' ? sig.texts[j] : null;
      if (freqs) freqs[k] = ['bar', 'close', 'all'].includes(sig.freqs[j]) ? sig.freqs[j] : null;
      if (early) early[k] = typeof sig.early[j] === 'string' ? sig.early[j] : null;
    });
    return { kind: 'sig', hit, x, texts, freqs, early, from: null, to: null };
  }
  const x = operandValues(rule.a, src, own, script);
  if (!x) return null;
  if (rule.op === 'enter' || rule.op === 'exit') return { kind: 'band', x, lo: src.map(() => rule.lo), hi: src.map(() => rule.hi), from: null, to: null };
  const y = operandValues(rule.b, src, own, script);
  return y ? { kind: 'cross', x, y, from: null, to: null } : null;
}

// Where x stands on bar i: above (1), below (−1), on the line or inside the range (0), unknown (null)
function sideAt(s, i) {
  if (s.kind === 'sig') return s.hit[i] ? 1 : 0;
  const x = s.x[i];
  if (x === null || x === undefined) return null;
  if (s.kind === 'cross') {
    const y = s.y[i];
    return y === null || y === undefined ? null : x > y ? 1 : x < y ? -1 : 0;
  }
  const lo = s.lo[i];
  const hi = s.hi[i];
  return lo === null || lo === undefined || hi === null || hi === undefined ? null : x > hi ? 1 : x < lo ? -1 : 0;
}
// What happened on bar i, if anything. A cross is a change of side; a bar
// that stands exactly on the line is on neither side and decides nothing.
// A range is entered from outside and left from inside — between two bars
// that both have a value.
function happened(s, i) {
  // A signal is not a cross: it is there on every bar its condition is true on
  if (s.kind === 'sig') return s.hit[i] ? 'sig' : null;
  const cur = sideAt(s, i);
  if (cur === null) return null;
  if (s.kind === 'cross') {
    if (cur === 0) return null;
    // The side before: the nearest earlier bar that has a value and is not on the line itself
    for (let j = i - 1; j >= 0; j--) {
      const prev = sideAt(s, j);
      if (prev) return prev !== cur ? (cur > 0 ? 'up' : 'down') : null;
    }
    return null;
  }
  const prev = i > 0 ? sideAt(s, i - 1) : null;
  if (prev === null) return null;
  if (prev !== 0 && cur === 0) return 'enter';
  if (prev === 0 && cur !== 0) return cur > 0 ? 'exitUp' : 'exitDown';
  return null;
}
const wanted = (op, what) => what !== null && (op === what || (op === 'any' && what !== 'sig') || (op === 'exit' && (what === 'exitUp' || what === 'exitDown')));
const opOf = (rule) => (rule.t === 'sig' ? 'sig' : rule.op);

/**
 * Has the rule of an alert come true on the bars it has not seen yet.
 *   alert  { rule, intra?, repeat?, seen?, lastAt? } — `seen` is the time of the last
 *          complete bar already checked, `lastAt` — of the bar it last fired on;
 *          `repeat` — with `intra`, the bar in progress may fire on every check,
 *          not once per bar: the user's "every minute while it holds, until the bar
 *          closes" or a script's signal that asks for it. How often the checks come
 *          is the host's business (the site: about once a minute); once the bar
 *          closes, or the rule stops holding on it, nothing repeats
 *   bars   the series of the alert's interval, oldest first; the close of the
 *          last bar is the current price while that bar is not complete
 *   closed how many bars are complete (closedCount)
 * Returns { ok, seen, lastAt, fire, ended }:
 *   fire  — null, or { at, what, x, y | lo, hi, intra } for the latest bar the
 *           rule came true on: `what` is 'up' | 'down' | 'enter' | 'exitUp' | 'exitDown';
 *           a signal of a script — { at, what: 'sig', x, text?, intra }
 *   seen, lastAt — what to remember for the next check
 *   ended — the drawing is over: it can never come true any more
 *   ok: false — the rule cannot be counted on this series (an unknown indicator, a broken drawing)
 * By default only complete bars count. With `intra` the bar still in progress
 * counts too, once per bar. The first check of a new alert fires nothing: it
 * marks where the alert begins. `script` — the rows of the alert's own script
 * (ruleSeries), for a rule that needs one.
 */
export function evaluate(alert, bars, { tf, closed = closedCount(bars, tf), memo = null, script = null } = {}) {
  const s = ruleSeries(alert.rule, bars, tf, memo, script);
  if (!s) return { ok: false, seen: alert.seen ?? null, lastAt: alert.lastAt ?? null, fire: null, ended: false };
  const n = bars.length;
  const done = Math.max(0, Math.min(closed, n));
  const lastAt = alert.lastAt ?? null;
  const ended = s.to !== null && n - 1 > s.to;
  const eventAt = (i, intra) => {
    const what = happened(s, i);
    if (!wanted(opOf(alert.rule), what)) return null;
    if (s.kind === 'sig') {
      // On a bar in progress a hit that waits for the close does not count yet, and the text is that of
      // the calls that do not wait
      if (intra && s.freqs?.[i] === 'close') return null;
      const text = intra && s.early ? s.early[i] : s.texts?.[i];
      return { at: bars[i].timestamp, what, x: s.x[i], ...(text ? { text } : {}), intra };
    }
    return s.kind === 'cross' ? { at: bars[i].timestamp, what, x: s.x[i], y: s.y[i], intra } : { at: bars[i].timestamp, what, x: s.x[i], lo: s.lo[i], hi: s.hi[i], intra };
  };
  const newest = done ? bars[done - 1].timestamp : null;
  // A new alert: nothing behind it counts
  if (alert.seen === null || alert.seen === undefined) return { ok: true, seen: newest ?? 0, lastAt, fire: null, ended };
  let fire = null;
  // A hit that says its own frequency repeats on one bar only when it says so ('all')
  const again = alert.repeat && (!s.freqs || s.freqs[n - 1] === 'all');
  if (alert.intra && done < n && (lastAt === null || bars[n - 1].timestamp > lastAt || (again && bars[n - 1].timestamp === lastAt))) fire = eventAt(n - 1, true);
  for (let i = done - 1; !fire && i >= 0 && bars[i].timestamp > alert.seen; i--) {
    if (lastAt !== null && bars[i].timestamp <= lastAt) break;
    fire = eventAt(i, false);
  }
  return { ok: true, seen: newest === null ? alert.seen : Math.max(alert.seen, newest), lastAt: fire ? fire.at : lastAt, fire, ended };
}

/**
 * Where the rule came true on the complete bars of a series — "what would
 * this alert have done on the history": [{ at, what }], oldest first.
 */
export function occurrences(rule, bars, tf, closed = closedCount(bars, tf), memo = null, script = null) {
  const s = ruleSeries(rule, bars, tf, memo, script);
  const out = [];
  if (!s) return out;
  for (let i = s.kind === 'sig' ? 0 : 1; i < Math.min(closed, bars.length); i++) {
    const what = happened(s, i);
    if (wanted(opOf(rule), what)) out.push({ at: bars[i].timestamp, what });
  }
  return out;
}

/**
 * The value an alert watches right now — for a mark on the chart and for the
 * text of a list: { x, y } or { x, lo, hi } on the last bar, null when the
 * rule has no value there.
 */
export function watched(rule, bars, tf, memo = null, script = null) {
  const s = ruleSeries(rule, bars, tf, memo, script);
  const i = bars.length - 1;
  if (!s || i < 0 || sideAt(s, i) === null) return null;
  if (s.kind === 'sig') return { on: Boolean(s.hit[i]), x: s.x[i] };
  return s.kind === 'cross' ? { x: s.x[i], y: s.y[i] } : { x: s.x[i], lo: s.lo[i], hi: s.hi[i] };
}

// ---------------------------------------------------------------- names
/**
 * A short name of an indicator line: "RSI 14", "EMA 12", "MACD (12, 26, 9) DIF".
 * An indicator with a line per parameter is named by that parameter.
 */
export function operandLabel(o) {
  // A line of a script: its own title, or its number ("plot 2" — p1) when it has none
  if (o?.k === 'fcs') return o.t || `#${Number(o.l.slice(1)) + 1}`;
  if (!o || o.k !== 'ind') return '';
  const p = indicatorParams(o.n, o.p);
  const lines = indicatorLines(o.n, p);
  const at = lines.findIndex(([k]) => k === o.l);
  const title = lines[at]?.[1] || o.l;
  // One line per parameter (MA, EMA, RSI, WR, BIAS and the averages of the volume)
  const own = /^(ma|ema|rsi|wr|bias)(\d+)$/.exec(o.l);
  if (own && ['MA', 'EMA', 'RSI', 'WR', 'BIAS', 'VOL'].includes(o.n) && p[Number(own[2]) - 1] !== undefined) return `${o.n === 'VOL' ? 'VOL MA' : o.n} ${p[Number(own[2]) - 1]}`;
  const args = p.length ? ` (${p.join(', ')})` : '';
  return lines.length > 1 || title.toUpperCase() !== o.n ? `${o.n}${args} ${title}` : `${o.n}${args}`;
}
