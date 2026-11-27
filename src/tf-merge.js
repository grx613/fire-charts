// Fire Charts — bars of a custom interval merged from the bars of a base
// interval the datafeed has: aggregateBars() is the pure merge on the grid of
// the trading day (rules — in the header of intervals.js), mergedBars() asks
// the datafeed for as many base bars as a chunk needs. The core loads this
// file on demand, with the first custom interval (fire-charts.js, feedBars).
// No DOM here: the same file runs in Node tests.
import { parseTf } from './intervals.js';

const MIN = 60_000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const MONDAY0 = Date.UTC(1970, 0, 5);
const monthStart = (mi) => Date.UTC(Math.floor(mi / 12), mi % 12, 1);

// ---------------------------------------------------------------- session
// Minutes from local midnight: a number or 'HH:MM'
const openMs = (open) => {
  if (typeof open === 'number' && Number.isFinite(open)) return Math.max(0, Math.min(1439, Math.floor(open))) * MIN;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(open || ''));
  return m ? Math.min(1439, Number(m[1]) * 60 + Number(m[2])) * MIN : 0;
};
// What to add to a UTC time to get the wall clock of the zone, ms. Asked once
// per half an hour of data: zones change their offset on such a boundary
const zones = new Map();
function zoneOffset(tz, t) {
  if (!tz || tz === 'UTC') return 0;
  let z = zones.get(tz);
  if (z === undefined) {
    try {
      z = { fmt: new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }), memo: new Map() };
    } catch {
      z = null;
    }
    zones.set(tz, z);
  }
  if (!z) return 0;
  const slot = Math.floor(t / 1_800_000);
  let off = z.memo.get(slot);
  if (off === undefined) {
    const at = slot * 1_800_000;
    const p = {};
    for (const x of z.fmt.formatToParts(new Date(at))) p[x.type] = Number(x.value);
    off = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - at;
    if (z.memo.size > 4000) z.memo.clear();
    z.memo.set(slot, off);
  }
  return off;
}

/**
 * The place of a bar that opens at `t` on the grid of `tf`: `key` — the same
 * for every base bar of one bar, `start` — the time the bar opens, `group` —
 * what the counting is tied to (the trading day, the calendar year; null when
 * the key needs no context). Intraday, weeks and months only — N-day bars
 * are counted, see aggregateBars.
 */
function slotOf(p, t, session) {
  if (p.unit === 'w') {
    const key = Math.floor(Math.floor((t - MONDAY0) / WEEK) / p.n);
    return { key, start: MONDAY0 + key * p.n * WEEK };
  }
  if (p.unit === 'mo') {
    const d = new Date(t);
    const key = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / p.n);
    return { key, start: monthStart(key * p.n) };
  }
  const local = t + zoneOffset(session.tz, t);
  const day = Math.floor(local / DAY);
  const into = local - day * DAY - session.open;
  const idx = Math.floor(into / p.ms);
  return { key: `${day}:${idx}`, start: t - (into - idx * p.ms) };
}

const sessionOf = (s) => ({ tz: typeof s?.tz === 'string' && s.tz ? s.tz : 'UTC', open: openMs(s?.open) });
const merge = (out, b, start) => {
  const last = out[out.length - 1];
  if (last && last.timestamp === start) {
    if (b.high > last.high) last.high = b.high;
    if (b.low < last.low) last.low = b.low;
    last.close = b.close;
    // Fractions of a coin add up with a binary tail (29.990699999999997): keep eight digits
    if (Number.isFinite(b.volume)) last.volume = Number(((last.volume ?? 0) + b.volume).toFixed(8));
    return;
  }
  const bar = { timestamp: start, open: b.open, high: b.high, low: b.low, close: b.close };
  if (Number.isFinite(b.volume)) bar.volume = b.volume;
  out.push(bar);
};

/**
 * Bars of a base interval merged into bars of `tf`.
 *   bars    — base bars, oldest first: { timestamp (ms), open, high, low, close, volume? };
 *   session — { tz, open } of the symbol: the time zone of its exchange and the
 *             time its trading day opens ('HH:MM' or minutes), UTC midnight by default;
 *   partial — older bars exist beyond this chunk: the first bar would be
 *             incomplete (and N-day bars could not be counted from the start of
 *             the year), so the chunk is cut to its first safe boundary;
 *   since   — a time where a bar is known to open (the last bar on the chart
 *             while it is refreshed): older base bars are skipped and N-day
 *             bars are counted from it.
 * Returns { bars, from } — `from` is the index of the first base bar taken.
 * A bar's `timestamp` is the time it opens; its volume is the sum of the
 * volumes its base bars have.
 */
export function aggregateBars(bars, tf, { session = null, partial = false, since = null } = {}) {
  const p = parseTf(tf);
  const src = Array.isArray(bars) ? bars : [];
  if (!p || !src.length) return { bars: [], from: 0 };
  const ses = sessionOf(session);
  let from = 0;
  if (since !== null && Number.isFinite(since)) while (from < src.length && src[from].timestamp < since) from++;
  const out = [];
  if (p.unit === 'd') {
    const yearOf = (b) => new Date(b.timestamp).getUTCFullYear();
    // Without an anchor the count starts at the first year boundary of the chunk
    if (since === null && partial) {
      let i = 1;
      while (i < src.length && yearOf(src[i]) === yearOf(src[i - 1])) i++;
      if (i < src.length) from = i;
    }
    let year = null;
    let count = 0;
    let start = 0;
    for (let i = from; i < src.length; i++) {
      const y = yearOf(src[i]);
      if (y !== year || count === p.n) {
        year = y;
        count = 0;
        start = src[i].timestamp;
      }
      count++;
      merge(out, src[i], start);
    }
    return { bars: out, from };
  }
  let key = null;
  let start = 0;
  let cut = partial && since === null;
  for (let i = from; i < src.length; i++) {
    const s = slotOf(p, src[i].timestamp, ses);
    if (s.key !== key) {
      // The first bar of a chunk that has older bars behind it may be incomplete: drop it
      if (cut && key !== null) {
        cut = false;
        out.length = 0;
        from = i;
      }
      key = s.key;
      start = s.start;
    }
    merge(out, src[i], start);
  }
  return { bars: out, from };
}

/**
 * A chunk of bars of a custom interval from the datafeed `feed`.
 *   ask   — { symbol, tf, before, limit }: the request as for a ready-made interval;
 *   plan  — planOf(tf, symbol.tfs): the base interval and how many of its bars make one;
 *   since — the time the last bar on the chart opens: a refresh asks only for the
 *           few base bars after it; `gap` in the answer means they did not reach back to it;
 *   max   — the most bars the datafeed gives at once; rounds — how many requests
 *           may fill a first chunk that would otherwise be a handful of bars.
 * Returns { bars, more, pending, gap } — the same shape as datafeed.getBars().
 */
export async function mergedBars(feed, ask, { plan, since = null, max = 1000, rounds = 4 } = {}) {
  const want = Math.max(1, ask.limit || 1);
  const live = since !== null;
  let before = ask.before ?? null;
  let out = [];
  let more = false;
  let pending = false;
  let gap = false;
  for (let round = 0; round < (live ? 1 : rounds); round++) {
    const limit = Math.min(max, live ? Math.ceil(plan.per) * 3 + 5 : Math.ceil(want * plan.per) + plan.slack);
    const got = (await feed.getBars({ ...ask, tf: plan.base, before, limit })) || {};
    const base = Array.isArray(got.bars) ? got.bars : [];
    pending = Boolean(got.pending);
    more = Boolean(got.more);
    if (!base.length) break;
    if (live && base[0].timestamp > since && more) gap = true;
    const part = aggregateBars(base, ask.tf, { session: ask.symbol?.session, partial: more, since }).bars;
    if (!part.length) break;
    out = part.concat(out);
    if (!more || out.length >= want / 2) break;
    before = out[0].timestamp;
  }
  return { bars: out, more, pending, gap };
}
