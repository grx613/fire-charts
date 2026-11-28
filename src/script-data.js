// Fire Charts — the data of other symbols and other intervals for formula
// scripts: the contract between a script engine and the host that loads the
// bars, and the alignment of another series to the candles of the chart. Pure
// functions: no DOM, no network, no timers — the engine (script.js) relies on
// this file, and so may any other engine with the same interface (compile() →
// { requests, run }), so that a second language gets other symbols the same
// way. The terminal's loader of these bars is script-feeds.js. Docs:
// docs/SCRIPT.md, "Other symbols and intervals", and docs/API.md, "Data of
// other symbols in scripts".
//
// 1. The engine says what it needs before the run:
//      script.requests(inputValues, { symbol, interval }) → [{ key, symbol, interval }]
//    — concrete symbols and intervals (the chart's own put in where the script
//    means "this chart"), each pair once, at most DATA_LIMITS.perScript.
// 2. The host loads every request and runs the script:
//      script.run(bars, inputValues, { symbol, interval, data })
//    `symbol` and `interval` are the chart's; data[key] is
//      Bar[]                  — the bars of the request, oldest first;
//      null or no key         — not loaded yet: the run fails with E_DATA_WAIT
//                               and the host runs it again when they come;
//      { error: 'missing' }   — the datafeed has no such symbol;
//      { error: 'interval' }  — the symbol has no bars on that interval;
//      { error: 'limit', max }— over the host's cap of series on one chart;
//      { error: 'failed' }    — the datafeed did not answer.
//    A host that shows the past (bar replay) gives only the bars complete by
//    that moment — the engine never sees more than the host gave.
// 3. The engine puts the other series on the candles of the chart with
//    alignIndex(): nothing from a bar that is not complete by the end of the
//    chart's candle (see the function).
import { parseTf, canonTf, tfBarEnd, tfMs } from './intervals.js';

const DAY = 86_400_000;

/**
 * Caps of other series. perScript — distinct (symbol, interval) pairs one
 * script may ask for; perChart — all the scripts of one chart together (the
 * host's cap: every series is a request on every refresh of the chart); max —
 * the most a host may allow with its own options.
 */
export const DATA_LIMITS = Object.freeze({ perScript: 8, perChart: 12, max: 40 });

// The same rule as okRef in calc.js (a test keeps them equal)
const SYMBOL_OK = /^[A-Za-z0-9^][A-Za-z0-9.:\-_^=/]{0,59}$/;
/** A symbol as a datafeed knows it: letters, digits and . : - _ ^ = /, up to 60 characters. */
export const okSymbol = (s) => typeof s === 'string' && SYMBOL_OK.test(s);
/** The key of a request in run({ data }). */
export const requestKey = (symbol, interval) => `${symbol}@${interval}`;
/** How a request is named in messages: "SPY (1d)". */
export const requestLabel = (symbol, interval) => (symbol && interval ? `${symbol} (${interval})` : symbol || interval || '');
/** The engine error for an entry of run({ data }) that carries { error }. */
export const DATA_ERRORS = Object.freeze({ missing: 'E_DATA_MISSING', interval: 'E_DATA_NO_INTERVAL', limit: 'E_DATA_TOO_MANY', failed: 'E_DATA_FAILED' });
/** True when the interval `tf` is shorter than `chartTf` (a month counts as 31 days). */
export const shorterTf = (tf, chartTf) => Boolean(parseTf(tf) && parseTf(chartTf)) && tfMs(tf) < tfMs(chartTf);

/**
 * Requests as the script wrote them ({ symbol, interval }, null — "of this
 * chart") made concrete for a chart { symbol, interval }: each pair once,
 * in order. A request that cannot be made concrete (the chart's symbol is
 * not known) is left out; so is one the filter `skip` refuses.
 */
export function concreteRequests(list, chart, skip = null) {
  const sym = okSymbol(chart?.symbol) ? chart.symbol : null;
  const tf = canonTf(chart?.interval);
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(list) ? list : []) {
    const symbol = r?.symbol || sym;
    const interval = canonTf(r?.interval) || tf;
    if (!symbol || !interval || (skip && skip({ symbol, interval }, { symbol: sym, interval: tf }))) continue;
    const key = requestKey(symbol, interval);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, symbol, interval });
  }
  return out;
}

// ---------------------------------------------------------------- alignment
// A bar is "known" at the moment it is complete. For the other series we need
// a moment that is surely not earlier than that (an upper bound), for the
// chart — one that is surely not later (a lower bound): then "complete by the
// end of the chart's candle" never takes anything from the future.
//   upper: the nominal end of the bar's period (tfBarEnd), or the opening of
//          the next bar when that comes first — an N-day bar is known to be
//          complete once the next one has opened;
//   lower: the nominal end; an N-day bar lasts at least N days.
function endsOf(times, tf, lower) {
  const n = times.length;
  const out = new Float64Array(n);
  const p = parseTf(tf);
  const days = p && p.unit === 'd' && p.n > 1 ? p.n * DAY : 0;
  for (let i = 0; i < n; i++) {
    const t = times[i];
    if (!(t - t === 0)) {
      out[i] = NaN;
      continue;
    }
    let e = lower && days ? t + days : tfBarEnd(t, tf);
    if (!lower) {
      const next = times[i + 1];
      if (next - next === 0 && next > t && next < e) e = next;
    }
    out[i] = e;
  }
  return out;
}

/**
 * Which bar of another series stands on each candle of the chart:
 * Int32Array, one index per chart candle (-1 — none yet).
 *   chartTimes, otherTimes — opening times of the bars, ms, oldest first
 *     (NaN — a hole: such a bar is never used and such a candle gets -1);
 *   chartTf, otherTf — their intervals ('1h', '1d', '45min'…).
 * Rules:
 *   default — the latest bar that is complete by the end of the chart's
 *     candle: on an hourly chart the daily value is yesterday's until the
 *     day is over; on the same interval — the bar of the same period; on a
 *     shorter interval — the last one inside the candle. A market that was
 *     closed keeps its last value (a holiday, a weekend, a gap in the data);
 *     before the first bar of the series — -1.
 *   lookahead: true — the bar that was open when the chart's candle opened,
 *     with its final values: on history this shows what was not known yet.
 *     Only for a language that asks for it explicitly.
 *   gaps: true — the index only on the first candle after the bar became
 *     known, -1 on the others.
 * Without both intervals the bars are matched by their opening times, which
 * is right only when the two intervals are the same.
 */
export function alignIndex(chartTimes, chartTf, otherTimes, otherTf, { lookahead = false, gaps = false } = {}) {
  const n = chartTimes?.length || 0;
  const m = otherTimes?.length || 0;
  const idx = new Int32Array(n).fill(-1);
  const byEnds = !lookahead && Boolean(parseTf(chartTf) && parseTf(otherTf));
  const mine = byEnds ? endsOf(chartTimes, chartTf, true) : chartTimes;
  const theirs = byEnds ? endsOf(otherTimes, otherTf, false) : otherTimes;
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

/** Values of the other series (one per its bar, or one number) on the candles of the chart; NaN where there is none. */
export function alignValues(values, idx) {
  const n = idx.length;
  const out = new Float64Array(n);
  const one = typeof values === 'number';
  for (let i = 0; i < n; i++) {
    const j = idx[i];
    out[i] = j < 0 ? NaN : one ? values : values[j];
  }
  return out;
}
