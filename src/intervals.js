// Fire Charts — intervals: the ten ready-made ones, custom ones ("45min",
// "3h", "2d", "2w", "3mo", "30s") and the way a custom bar is built from the
// bars of a shorter interval the datafeed has. Pure functions, no DOM: the
// same file runs in Node tests.
//
// An interval id is `<number><unit>`: s (seconds), min, h, d, w, mo. A custom
// interval is never asked from the datafeed — the terminal asks for its base
// interval (planOf) and merges the bars (aggregateBars in tf-merge.js, a file
// the core loads when the first custom interval is opened):
//   seconds, minutes, hours — from the longest base interval that divides it;
//     the grid of every trading day starts at the session open of the symbol
//     (`session: { tz, open }` of the datafeed's symbol info, midnight UTC by
//     default), so 45-minute bars of a market that opens at 9:30 start at
//     9:30, 10:15, 11:00… and not at "every 45 minutes from midnight UTC";
//   days — N trading days in a row, counted from the first trading day of the
//     calendar year (the last bar of a year may be shorter);
//   weeks — N calendar weeks (Monday-based, counted from 1970-01-05);
//   months — N calendar months: 3mo is a quarter, 12mo a year.
// The last bar of the result is the one still being built.

const SEC = 1000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;
// The first Monday of the Unix era: weeks are counted from it
const MONDAY0 = Date.UTC(1970, 0, 5);
const UNIT_MS = { s: SEC, min: MIN, h: HOUR, d: DAY, w: WEEK, mo: 31 * DAY };
const UNIT_TYPE = { s: 'second', min: 'minute', h: 'hour', d: 'day', w: 'week', mo: 'month' };
// The largest number of units a custom interval may have
// (days up to a year, as in the time frames of Pine Script: "45D" of request.security() is a bar of 45 trading days)
export const TF_MAX = { s: 59, min: 720, h: 23, d: 365, w: 52, mo: 12 };
export const TF_UNITS = Object.keys(UNIT_MS);
/** The ready-made intervals, shortest first. */
export const STANDARD = ['1min', '5min', '10min', '15min', '30min', '1h', '4h', '1d', '1w', '1mo'];
/** The base interval of every second-based one: a datafeed that has it lists it in `tfs`. */
export const SECOND = '1s';

// The first day of month number `mi` (year × 12 + month)
const monthStart = (mi) => Date.UTC(Math.floor(mi / 12), mi % 12, 1);

const TF_RE = /^(\d{1,3})(s|min|h|d|w|mo)$/;
/**
 * { id, n, unit, ms } of an interval id, or null. `ms` is the nominal length
 * (a month counts as 31 days). Minutes that make whole hours are hours:
 * "120min" is "2h".
 */
export function parseTf(tf) {
  const m = typeof tf === 'string' ? TF_RE.exec(tf) : null;
  if (!m) return null;
  let n = Number(m[1]);
  let unit = m[2];
  if (unit === 'min' && n >= 60 && n % 60 === 0) {
    n /= 60;
    unit = 'h';
  }
  if (!(n >= 1) || n > TF_MAX[unit]) return null;
  return { id: `${n}${unit}`, n, unit, ms: n * UNIT_MS[unit] };
}
/** True for an id the terminal can work with: a ready-made or a custom one. */
export const okTf = (tf) => parseTf(tf) !== null;
/** The canonical id ("120min" → "2h"), or null. */
export const canonTf = (tf) => parseTf(tf)?.id || null;
export const isStandard = (tf) => STANDARD.includes(tf);
/** Days and longer: the bar time is a date, the chart shows no clock. */
export const tfDaily = (tf) => ['d', 'w', 'mo'].includes(parseTf(tf)?.unit);
export const tfSeconds = (tf) => parseTf(tf)?.unit === 's';
/** Nominal length of a bar, ms (a day for an unknown id). */
export const tfMs = (tf) => parseTf(tf)?.ms || DAY;
/** The period object of the chart engine. */
export function tfPeriod(tf) {
  const p = parseTf(tf) || parseTf('1d');
  return { type: UNIT_TYPE[p.unit], span: p.n };
}

/**
 * How to get bars of `tf` from a datafeed that has the intervals `available`
 * (all the ready-made ones when it does not say):
 *   { base, native: true } — ask the datafeed as is;
 *   { base, native: false, per, slack } — ask for `base` and merge: about
 *     `per` base bars make one bar, `slack` more are needed to find the place
 *     the counting starts from (the year of an N-day interval);
 *   null — the symbol has nothing to build it from.
 */
export function planOf(tf, available) {
  const p = parseTf(tf);
  if (!p) return null;
  const list = Array.isArray(available) && available.length ? available : STANDARD;
  if (list.includes(p.id)) return { base: p.id, native: true, per: 1, slack: 0 };
  const has = (id) => list.includes(id);
  if (p.unit === 's' || p.unit === 'min' || p.unit === 'h') {
    let best = null;
    for (const id of list) {
      const b = parseTf(id);
      // Minutes and hours are made of minutes and hours; one-second bars are for second-based intervals only
      if (!b || !['s', 'min', 'h'].includes(b.unit) || (b.unit === 's') !== (p.unit === 's') || b.ms >= p.ms || p.ms % b.ms !== 0) continue;
      if (!best || b.ms > best.ms) best = b;
    }
    return best ? { base: best.id, native: false, per: p.ms / best.ms, slack: 1 } : null;
  }
  if (p.unit === 'd') return p.n > 1 && has('1d') ? { base: '1d', native: false, per: p.n, slack: 370 } : null;
  if (p.unit === 'w') return has('1w') ? { base: '1w', native: false, per: p.n, slack: 1 } : has('1d') ? { base: '1d', native: false, per: p.n * 5, slack: 7 } : null;
  if (p.unit === 'mo') return has('1mo') ? { base: '1mo', native: false, per: p.n, slack: 1 } : has('1d') ? { base: '1d', native: false, per: p.n * 21, slack: 31 } : null;
  return null;
}

/**
 * The moment the bar of `tf` that opened at `timestamp` is complete — for
 * telling a finished bar from the one being built. Exact for seconds,
 * minutes, hours, weeks and months; for an N-day bar it is the latest moment
 * it may end (weekends and holidays inside it are not known here), so such a
 * bar is known to be complete once the next one has opened.
 */
export function tfBarEnd(timestamp, tf) {
  const p = parseTf(tf);
  if (!p) return timestamp + DAY;
  if (p.unit === 'mo') {
    const d = new Date(timestamp);
    const key = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / p.n);
    return monthStart((key + 1) * p.n);
  }
  if (p.unit === 'w') return MONDAY0 + (Math.floor(Math.floor((timestamp - MONDAY0) / WEEK) / p.n) + 1) * p.n * WEEK;
  if (p.unit === 'd' && p.n > 1) return timestamp + (Math.ceil((p.n * 7) / 5) + 12) * DAY;
  return timestamp + p.ms;
}

const zones = new Map();
/**
 * What to add to a UTC time to get the wall clock of the zone `tz`, ms (0 for
 * UTC, no zone or a zone the browser does not know). Asked once per half an
 * hour of data: zones change their offset on such a boundary.
 */
export function zoneOffset(tz, t) {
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
 * Check what a user typed: (number, unit) → the interval id, or null when it
 * is out of range. "60 min" becomes "1h".
 */
export function makeTf(n, unit) {
  const k = Math.floor(Number(n));
  if (!Number.isFinite(k) || k < 1 || !UNIT_MS[unit] || k > 999) return null;
  return canonTf(`${k}${unit}`);
}

/**
 * The row of intervals on the top bar. By default — the intervals the symbol has
 * (`own`, the datafeed's order; second-based ones stay in the menu); the user's
 * favourites change it: `added` — intervals put into the row (custom ones and the
 * ready-made ones the symbol does not list, built from a shorter one), `removed` —
 * ready-made ones taken out of it. An added interval stands there only when the
 * symbol can show it (planOf), among the others by length; `current` is in the row
 * while it is chosen. Returns the list of interval ids.
 */
export function tfRow({ own = [], added = [], removed = [], current = null } = {}) {
  const row = (Array.isArray(own) ? own : []).filter((tf) => !tfSeconds(tf) && !removed.includes(tf));
  const more = (Array.isArray(added) ? added : []).filter((tf) => !Array.isArray(own) || !own.length || planOf(tf, own));
  for (const tf of [...more, current]) {
    if (!tf || row.includes(tf)) continue;
    const at = row.findIndex((x) => tfMs(x) > tfMs(tf));
    row.splice(at < 0 ? row.length : at, 0, tf);
  }
  return row;
}

/** Whether an interval stands in the row by the user's choice or by default (not as the current one). */
export const inRow = (tf, { own = [], added = [], removed = [] } = {}) => tfRow({ own, added, removed }).includes(tf);

/**
 * The star of an interval was pressed: the new { added, removed } of the user. In the
 * row — it leaves it (out of `added`, and into `removed` when the symbol has it by
 * default); out of the row — it comes in. `max` caps each list (the oldest go first).
 */
export function toggleRow(tf, { own = [], added = [], removed = [] } = {}, max = 12) {
  const id = canonTf(tf);
  let add = (Array.isArray(added) ? added : []).filter((x) => x !== id);
  let rem = (Array.isArray(removed) ? removed : []).filter((x) => x !== id);
  if (!id) return { added: add, removed: rem };
  // The symbol's own second-based intervals are not in its row by default (tfRow): a star adds them like any other
  const ownList = (Array.isArray(own) ? own : []).filter((x) => !tfSeconds(x));
  if (inRow(id, { own: Array.isArray(own) ? own : [], added, removed })) {
    if (ownList.includes(id)) rem = [...rem, id].slice(-max);
  } else if (!ownList.includes(id)) add = [...add, id].slice(-max);
  return { added: add, removed: rem };
}
