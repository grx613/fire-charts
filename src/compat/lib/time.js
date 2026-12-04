// Fire Charts — Pine Script compatible mode: time, the calendar and trading
// sessions. time() and time_close() with an interval, a session and a time
// zone; timestamp() in all its forms; the calendar of a bar (year … second,
// as variables and as functions with a zone; dayofweek.*); the session of a
// bar (session.*); syminfo.timezone and syminfo.session; str.format_time();
// time_tradingday, last_bar_time, timenow. Names and behavior follow the
// language; the code is ours. docs/COMPAT.md, "Time and sessions".
//
// Time zones: IANA names ("America/New_York", "Etc/GMT+5"), "UTC", "GMT+3",
// "UTC-05:30", "GMT+0530". The offsets come from Intl — no tables of our own —
// asked once per UTC day and zone and searched to the minute on the day the
// clock changes, so daylight saving time is right in every year Intl knows.
// An unknown zone means the zone of the exchange.
//
// Sessions — strings of the language: "0930-1600", "0930-1200,1300-1600",
// "1700-1700:23456" (days: 1 — Sunday … 7 — Saturday; without days — every
// day), several groups with their own days joined by "|". A range whose end is
// not after its start goes over midnight: it starts the day before the trading
// day it belongs to ("1700-1600:23456" — Monday's session opens on Sunday at
// 17:00). The exchange's own sessions come from the host (index.js: the run
// option `session`, the `session` of the datafeed's symbol info).
//
// The time of a bar. Hosts stamp daily, weekly and monthly bars with 00:00 UTC
// of the trading day. The language sees the moment the trading day opens on
// the exchange — 09:30 New York for a NYSE stock, 17:00 of the day before for
// a market that opens in the evening, midnight of the exchange's zone when the
// sessions are not known — so `time` of such a bar is that moment, and
// `dayofweek`, `str.format_time(time)` and `time >= timestamp(2024, 1, 2)` give
// what the language gives. The bars keep their stamps (rt.t): langTimes(rt)
// gives both columns, barAtTime(rt, t) finds the bar of a time of the language.
//
// Holidays and short days are not in a session string. The host may give them
// with the exchange's hours (`session.off` — dates the exchange does not trade,
// `session.early` — date → the close of the regular session, "1300"), as a
// datafeed gives the holidays and the corrections of a session: the exchange's
// own sessions (regular, extended, the chart's) then know them — a weekly bar of
// a week with a Friday holiday closes on Thursday, a daily bar of a short day
// closes at 13:00 and so does the last bar of that day (session.islastbar), a
// bar ahead (bars_back < 0) skips the holiday. A session string the script
// writes itself does not know them, and a bar the datafeed has on a holiday
// is still inside its session.
import { def, defVar, defBar, defConst } from '../registry.js';
import { fail } from '../errors.js';
import { isNa, num, int, spend, textOf } from '../values.js';
import { intervalOf } from './core.js';

const MIN = 60000;
const DAY = 86400000;
const DAY_MIN = 1440;
const MONDAY0 = Date.UTC(1970, 0, 5) / DAY;
const fin = (t) => typeof t === 'number' && t - t === 0;
// Days since 1970-01-01 → 0 Sunday … 6 Saturday
const weekday = (d) => (((d + 4) % 7) + 7) % 7;
// How far time() may look back or ahead with bars_back (the limit of the language)
const BARS_BACK_MAX = 500;

// ---------------------------------------------------------------- time zones
const UTC_NAMES = new Set(['utc', 'gmt', 'ut', 'z', 'zulu', 'universal', 'greenwich', 'etc/utc', 'etc/gmt', 'etc/universal', 'etc/zulu', 'etc/uct', 'uct', 'gmt0', 'etc/gmt0', 'etc/gmt+0', 'etc/gmt-0', 'gmt+0', 'gmt-0']);
// "GMT+3", "UTC-05:30", "GMT+0530", "+03:00": the sign means what it says (east of Greenwich is +)
const FIXED_RE = /^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i;
const IANA_RE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/;
const UTC = Object.freeze({ fixed: 0, name: 'UTC' });
const zones = new Map();

/** A zone of the language → { fixed } (an offset, ms) or { iana, fmt, days }; null when the name is unknown. */
export function zoneRec(tz) {
  if (typeof tz !== 'string') return null;
  const key = tz.trim();
  if (!key || key.length > 64) return null;
  let z = zones.get(key);
  if (z !== undefined) return z;
  z = null;
  const m = FIXED_RE.exec(key);
  if (UTC_NAMES.has(key.toLowerCase())) z = UTC;
  else if (m) {
    const h = Number(m[2]);
    const mi = Number(m[3] || 0);
    if (h <= 14 && mi < 60) z = { fixed: (m[1] === '-' ? -1 : 1) * (h * 60 + mi) * MIN, name: key };
  } else if (IANA_RE.test(key)) {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', { timeZone: key, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
      z = { iana: fmt.resolvedOptions().timeZone || key, fmt, days: new Map(), name: key };
    } catch {
      z = null;
    }
  }
  if (zones.size > 500) zones.clear();
  zones.set(key, z);
  return z;
}
// The wall clock of an IANA zone minus UTC at `at` (a whole second), ms
function rawOffset(z, at) {
  const p = { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
  for (const x of z.fmt.formatToParts(new Date(at))) if (x.type in p) p[x.type] = Number(x.value);
  const wall = new Date(0);
  wall.setUTCFullYear(p.year, p.month - 1, p.day);
  wall.setUTCHours(p.hour % 24, p.minute, p.second, 0);
  return wall.getTime() - at;
}
// The moment the offset changes inside (lo, hi]: to the minute
function switchAt(z, lo, hi, before) {
  while (hi - lo > MIN) {
    const mid = lo + Math.max(1, Math.floor((hi - lo) / 2 / MIN)) * MIN;
    if (rawOffset(z, mid) === before) lo = mid;
    else hi = mid;
  }
  return hi;
}
/** The offset of the zone's wall clock from UTC at the moment t, ms (east of Greenwich — positive). */
export function offsetAt(z, t) {
  if (!z || z.fixed !== undefined) return z ? z.fixed : 0;
  if (!fin(t)) return 0;
  const d = Math.floor(t / DAY);
  let e = z.days.get(d);
  if (!e) {
    const a = rawOffset(z, d * DAY);
    const b = rawOffset(z, (d + 1) * DAY);
    // A clock changes at most once a day: the day is either one offset, or two with the moment between them
    e = a === b ? [a] : [a, switchAt(z, d * DAY, (d + 1) * DAY, a), b];
    if (z.days.size > 100000) z.days.clear();
    z.days.set(d, e);
  }
  return e.length === 1 || t < e[1] ? e[0] : e[2];
}
/**
 * A wall clock of the zone (given as if it were UTC) → the moment, ms. A time
 * the clock skips (spring forward) is moved later by the length of the gap; a
 * time it shows twice (fall back) is the first of the two.
 */
export function fromWall(z, w) {
  if (!fin(w)) return NaN;
  if (!z || z.fixed !== undefined) return w - (z ? z.fixed : 0);
  const before = offsetAt(z, w - DAY);
  const after = offsetAt(z, w + DAY);
  const t1 = w - before;
  if (before === after) return t1;
  const t2 = w - after;
  const ok1 = offsetAt(z, t1) === before;
  const ok2 = offsetAt(z, t2) === after;
  if (ok1 && ok2) return Math.min(t1, t2);
  if (ok2 && !ok1) return t2;
  return t1;
}
const wallOf = (z, t) => t + offsetAt(z, t);
// The zone a function is asked about: its argument, else the exchange's zone; an unknown name — the exchange's
const zoneOf = (rt, tz) => (typeof tz === 'string' && tz.trim() ? zoneRec(tz) : null) || ctxOf(rt).z;
/** The offset of a zone of the language at a moment, ms (an unknown zone — 0). */
export const zoneOffset = (tz, t) => offsetAt(zoneRec(tz) || UTC, t);

// ---------------------------------------------------------------- the calendar
// ISO 8601 week of the year (Monday-based; week 1 has the year's first Thursday)
function isoWeek(d) {
  const day = (d.getUTCDay() + 6) % 7;
  const thu = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3);
  const y = new Date(thu).getUTCFullYear();
  return { week: 1 + Math.floor((thu - Date.UTC(y, 0, 1)) / DAY / 7), year: y };
}
const CAL = {
  year: (d) => d.getUTCFullYear(),
  month: (d) => d.getUTCMonth() + 1,
  weekofyear: (d) => isoWeek(d).week,
  dayofmonth: (d) => d.getUTCDate(),
  dayofweek: (d) => d.getUTCDay() + 1,
  hour: (d) => d.getUTCHours(),
  minute: (d) => d.getUTCMinutes(),
  second: (d) => d.getUTCSeconds(),
};
const calendar = (part, z, t) => (fin(t) ? CAL[part](new Date(wallOf(z, t))) : NaN);

// ---------------------------------------------------------------- sessions
const RANGE_RE = /^(\d{2})(\d{2})-(\d{2})(\d{2})(?::([1-7]+))?$/;
const ALL_DAYS = 0x7f;
const specs = new Map();
const daysMask = (s) => {
  let m = 0;
  for (const ch of s) m |= 1 << (ch.charCodeAt(0) - 49);
  return m;
};
/**
 * A session of the language → { ranges: [{ a, b, days, over }], text } (a, b —
 * minutes of the wall clock, days — a mask of weekdays with bit 0 for Sunday,
 * over — the range starts the day before); null for an empty text (no
 * session), false for a text that is not a session.
 */
export function parseSession(text) {
  if (typeof text !== 'string') return null;
  const key = text.replace(/\s+/g, '');
  if (!key) return null;
  let out = specs.get(key);
  if (out !== undefined) return out;
  out = false;
  if (key.length <= 300) {
    const ranges = [];
    let ok = true;
    if (/^24x7$/i.test(key)) ranges.push({ a: 0, b: DAY_MIN, days: ALL_DAYS, over: false });
    else {
      for (const group of key.split('|')) {
        const parsed = [];
        for (const tok of group.split(',')) {
          const m = RANGE_RE.exec(tok);
          const h1 = m ? Number(m[1]) : 99;
          const m1 = m ? Number(m[2]) : 99;
          const h2 = m ? Number(m[3]) : 99;
          const m2 = m ? Number(m[4]) : 99;
          if (!m || h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59 || (h1 === 24 && m1) || (h2 === 24 && m2)) {
            ok = false;
            break;
          }
          const a = (h1 * 60 + m1) % DAY_MIN;
          const b = h2 * 60 + m2 || DAY_MIN; // "…-0000" ends at midnight: the end of the day
          parsed.push({ a, b, own: m[5] ? daysMask(m[5]) : null });
        }
        if (!ok || ranges.length + parsed.length > 32) {
          ok = false;
          break;
        }
        // "0930-1200,1300-1600:23456": the days written after the last range are the days of the ranges before it
        let days = null;
        for (let k = parsed.length - 1; k >= 0; k--) {
          if (parsed[k].own !== null) days = parsed[k].own;
          parsed[k].days = parsed[k].own ?? days ?? ALL_DAYS;
        }
        for (const p of parsed) ranges.push({ a: p.a, b: p.b, days: p.days, over: p.b <= p.a });
      }
    }
    if (ok && ranges.length) out = Object.freeze({ ranges, text: key });
  }
  if (specs.size > 500) specs.clear();
  specs.set(key, out);
  return out;
}
const isDay = (r, d) => (r.days >> weekday(d)) & 1;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM_RE = /^(\d{2})(\d{2})$/;
const DAYS_MAX = 1000;
/**
 * The holidays and the short days of the run option `session` ({ off:
 * ['2026-11-26', …], early: { '2026-11-27': '1300' } }) → { off: Set of days
 * since 1970, early: Map day → minute of the close } or null; a bad entry is
 * left out.
 */
export function sessionDays(ses) {
  if (!ses || typeof ses !== 'object') return null;
  const off = new Set();
  const early = new Map();
  if (Array.isArray(ses.off)) {
    for (const d of ses.off.slice(0, DAYS_MAX)) {
      const m = typeof d === 'string' ? DATE_RE.exec(d) : null;
      if (m) off.add(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY);
    }
  }
  if (ses.early && typeof ses.early === 'object' && !Array.isArray(ses.early)) {
    for (const [d, t] of Object.entries(ses.early).slice(0, DAYS_MAX)) {
      const m = DATE_RE.exec(d);
      const h = typeof t === 'string' ? HHMM_RE.exec(t) : null;
      if (m && h && Number(h[1]) < 24 && Number(h[2]) < 60) early.set(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY, Number(h[1]) * 60 + Number(h[2]));
    }
  }
  return off.size || early.size ? { off, early } : null;
}
// A session of the exchange with its calendar: the holidays (off) and, for the regular hours, the short days (early)
const withDays = (ses, days, regular) => (ses && days ? { ranges: ses.ranges, text: ses.text, off: days.off.size ? days.off : null, early: regular && days.early.size ? days.early : null } : ses);
// The close of a short day T of a session (wall minutes), or -1
const earlyOf = (ses, T) => (ses.early ? (ses.early.get(T) ?? -1) : -1);
// The range of a session the moment t falls in: { day (the trading day, days since 1970), start, end } or null.
// On a short day of the exchange the range ends at its early close
function rangeAt(ses, z, t) {
  const w = wallOf(z, t);
  const D = Math.floor(w / DAY);
  const m = (w - D * DAY) / MIN;
  let r = null;
  for (const x of ses.ranges) {
    if (!x.over) {
      if (m >= x.a && m < x.b && isDay(x, D)) r = { day: D, start: fromWall(z, D * DAY + x.a * MIN), end: fromWall(z, D * DAY + x.b * MIN) };
    } else if (m >= x.a) {
      if (isDay(x, D + 1)) r = { day: D + 1, start: fromWall(z, D * DAY + x.a * MIN), end: fromWall(z, (D + 1) * DAY + x.b * MIN) };
    } else if (m < x.b && isDay(x, D)) r = { day: D, start: fromWall(z, (D - 1) * DAY + x.a * MIN), end: fromWall(z, D * DAY + x.b * MIN) };
    if (r) break;
  }
  const e = r ? earlyOf(ses, r.day) : -1;
  if (e >= 0) {
    const cut = fromWall(z, r.day * DAY + e * MIN);
    if (t >= cut) return null;
    if (cut < r.end) r.end = cut;
  }
  return r;
}
// The trading day T of a session: from the open of its first range to the close of its last; null — no
// trading that day (a holiday of the exchange too); a short day closes early
function dayBounds(ses, z, T) {
  if (ses.off && ses.off.has(T)) return null;
  let s = Infinity;
  let e = -Infinity;
  for (const r of ses.ranges) {
    if (!isDay(r, T)) continue;
    const ws = (r.over ? T - 1 : T) * DAY + r.a * MIN;
    const we = T * DAY + r.b * MIN;
    if (ws < s) s = ws;
    if (we > e) e = we;
  }
  if (s === Infinity) return null;
  const early = earlyOf(ses, T);
  if (early >= 0 && T * DAY + early * MIN > s && T * DAY + early * MIN < e) e = T * DAY + early * MIN;
  return { start: fromWall(z, s), end: fromWall(z, e) };
}
// A calendar day of the zone, when no session is known
const calBounds = (z, T) => ({ start: fromWall(z, T * DAY), end: fromWall(z, (T + 1) * DAY) });
const bounds = (ses, z, T) => (ses ? dayBounds(ses, z, T) : calBounds(z, T));
// The trading days [first, last]: the open of the first one that trades and the close of the last one
function span(ses, z, first, last) {
  if (ses) {
    let a = null;
    let b = null;
    for (let d = first; d <= last && !a; d++) a = dayBounds(ses, z, d);
    for (let d = last; d >= first && !b; d--) b = dayBounds(ses, z, d);
    if (a) return { start: a.start, end: b.end, first, last };
  }
  return { start: fromWall(z, first * DAY), end: fromWall(z, (last + 1) * DAY), first, last };
}
// The trading day of a moment: of the session (when given and the moment is inside it) or of the calendar of the zone
function tradingDay(ses, z, t) {
  const r = ses ? rangeAt(ses, z, t) : null;
  return r ? r.day : Math.floor(wallOf(z, t) / DAY);
}
const intraday = (tf) => tf.unit === '' || tf.unit === 'S';

/**
 * The bar of the interval `tf` that the moment t belongs to: { start, end }
 * (and the trading days first, last for days and longer); null when a session
 * is given and t is outside it. Intraday bars count from the open of the
 * session range (from midnight of the zone without a session); days, weeks
 * and months go from the open of their first trading day to the close of the
 * last. N days count from the first day of the year, N weeks from 1970-01-05,
 * N months from January.
 */
export function bucketOf(t, tf, ses, z) {
  if (!fin(t)) return null;
  const r = ses ? rangeAt(ses, z, t) : null;
  if (ses && !r) return null;
  if (intraday(tf)) {
    let base;
    let stop;
    if (r) {
      base = r.start;
      stop = r.end;
    } else {
      const c = calBounds(z, Math.floor(wallOf(z, t) / DAY));
      base = c.start;
      stop = c.end;
    }
    const start = base + Math.floor((t - base) / tf.ms) * tf.ms;
    return { start, end: Math.min(start + tf.ms, stop) };
  }
  const T = r ? r.day : Math.floor(wallOf(z, t) / DAY);
  const n = Math.max(1, tf.multiplier | 0);
  if (tf.unit === 'D') {
    if (n === 1) return span(ses, z, T, T);
    const y0 = Date.UTC(new Date(T * DAY).getUTCFullYear(), 0, 1) / DAY;
    const first = y0 + Math.floor((T - y0) / n) * n;
    return span(ses, z, first, first + n - 1);
  }
  if (tf.unit === 'W') {
    const k = Math.floor((T - MONDAY0) / 7 / n) * n;
    const first = MONDAY0 + k * 7;
    return span(ses, z, first, first + 7 * n - 1);
  }
  const d = new Date(T * DAY);
  const mi = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / n) * n;
  const first = Date.UTC(Math.floor(mi / 12), mi % 12, 1) / DAY;
  const last = Date.UTC(Math.floor(mi / 12), (mi % 12) + n, 1) / DAY - 1;
  return span(ses, z, first, last);
}
// The bar of `tf` after the bar b (t — a moment inside b): over the closed hours and days without trading
function nextBucket(b, t, tf, ses, z) {
  if (intraday(tf)) {
    const at = b.end;
    if (!ses || rangeAt(ses, z, at)) return bucketOf(at, tf, ses, z);
    // The next range that opens: later the same trading day (after a lunch break) or on the next day that trades
    const T = tradingDay(ses, z, t);
    for (let d = T; d <= T + 14; d++) {
      if (ses.off && ses.off.has(d)) continue;
      let best = Infinity;
      for (const r of ses.ranges) {
        if (!isDay(r, d)) continue;
        const s = fromWall(z, (r.over ? d - 1 : d) * DAY + r.a * MIN);
        if (s >= at && s < best) best = s;
      }
      if (best < Infinity) return bucketOf(best, tf, ses, z);
    }
    return null;
  }
  for (let d = b.last + 1, k = 0; k < 400; k++, d++) {
    const x = bounds(ses, z, d);
    if (x) return bucketOf(x.start, tf, ses, z);
  }
  return null;
}

// ---------------------------------------------------------------- the bars as the language sees them
// The zone and the sessions of the exchange, once per run: regular hours, extended hours and the session of the chart
export function ctxOf(rt) {
  let x = rt.cache.get('time:ctx');
  if (!x) {
    const h = rt.sym.hours || {};
    const days = rt.sym.days || null;
    const regular = withDays(parseSession(h.regular) || null, days, true);
    const extended = withDays(parseSession(h.extended) || null, days, false);
    x = { z: zoneRec(rt.tz) || UTC, regular, extended, chart: rt.sym.session === 'extended' && extended ? extended : regular };
    rt.cache.set('time:ctx', x);
  }
  return x;
}
const dateStamped = (rt, t) => !intraday(rt.tf) && fin(t) && t % DAY === 0;
// The last day of the bar of a date-stamped interval that starts on day T
function lastDay(tf, T) {
  const n = Math.max(1, tf.multiplier | 0);
  if (tf.unit === 'D') return T + n - 1;
  if (tf.unit === 'W') return T + 7 * n - 1;
  const d = new Date(T * DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1) / DAY - 1;
}
/**
 * The open and close times of every bar as the language sees them, once per
 * run: { t, c } (Float64Array). Intraday bars and bars with a real time keep
 * it; date stamps of days, weeks and months become the open of their first
 * trading day and the close of their last.
 */
export function langTimes(rt) {
  let x = rt.cache.get('time:bars');
  if (x) return x;
  const n = rt.n;
  const t = new Float64Array(n);
  const c = new Float64Array(n);
  const { z, chart: ses } = ctxOf(rt);
  const ms = rt.tf.ms;
  const intra = intraday(rt.tf);
  spend(rt, n * 4, null);
  for (let j = 0; j < n; j++) {
    const raw = rt.t[j];
    if (!fin(raw)) {
      t[j] = NaN;
      c[j] = NaN;
    } else if (dateStamped(rt, raw)) {
      // From the open of the first trading day of the bar to the close of its last one
      const T = raw / DAY;
      const s = span(ses, z, T, lastDay(rt.tf, T));
      t[j] = s.start;
      c[j] = s.end;
    } else {
      t[j] = raw;
      const r = ses ? rangeAt(ses, z, raw) : null;
      if (intra) c[j] = r ? Math.min(raw + ms, r.end) : raw + ms;
      else c[j] = bucketOf(raw, rt.tf, r ? ses : null, z)?.end ?? raw + ms;
    }
  }
  x = { t, c };
  rt.cache.set('time:bars', x);
  return x;
}
/**
 * The trading day of every bar (a number of a day), once per run: by the
 * sessions of the exchange on the times of the language — a session that opens
 * the evening before belongs to the next day; a bar outside the sessions and a
 * symbol without them — the day of the calendar in the zone of the exchange.
 */
export function barDays(rt) {
  let col = rt.cache.get('time:days');
  if (col) return col;
  const { z, chart: ses } = ctxOf(rt);
  const T = langTimes(rt).t;
  spend(rt, rt.n, null);
  col = new Float64Array(rt.n);
  for (let j = 0; j < rt.n; j++) col[j] = fin(T[j]) ? tradingDay(ses, z, T[j]) : NaN;
  rt.cache.set('time:days', col);
  return col;
}
/** The bar a time of the language belongs to: the last bar that opens at it or before it; -1 before the first. */
export function barAtTime(rt, time) {
  const { t } = langTimes(rt);
  let lo = 0;
  let hi = rt.n - 1;
  if (!fin(time) || hi < 0 || !(time >= t[0])) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
const barTime = (rt, j) => (j >= 0 && j < rt.n ? langTimes(rt).t[j] : NaN);
const barClose = (rt, j) => (j >= 0 && j < rt.n ? langTimes(rt).c[j] : NaN);

// ---------------------------------------------------------------- time(), time_close()
// The session argument: a text of the language, or session.regular / session.extended — the exchange's own
function sessionArg(rt, s, node) {
  if (s === undefined || isNa(s) || s === '') return null;
  if (typeof s !== 'string') throw fail('E_ARG_TYPE', node, { name: node.callee ? calleeName(node) : 'time', arg: 'session' });
  // session.regular / session.extended — the exchange's own, with its holidays and short days
  if (s === 'regular') return ctxOf(rt).regular;
  if (s === 'extended') return ctxOf(rt).extended || ctxOf(rt).regular;
  const p = parseSession(s);
  if (p === false) throw fail('E_SESSION', node, { text: s.slice(0, 60) });
  return p;
}
const calleeName = (node) => (node.callee && node.callee.t === 'member' ? `${node.callee.obj.name || ''}.${node.callee.name}` : node.callee?.name || 'time');
const tfArg = (rt, tf) => (typeof tf === 'string' && tf.trim() ? intervalOf(tf) : rt.tf);
// time() / time_close() at bar i: open (close = false) or close of the bar of `tf` the bar belongs to.
// The zone argument is the zone of the session argument: without a session the exchange's zone counts
function timeAt(rt, tf, session, tz, back, tfBack, close, node) {
  const tfo = tfArg(rt, tf);
  const given = sessionArg(rt, session, node);
  const cx = ctxOf(rt);
  const ex = cx.z;
  const z = given ? zoneOf(rt, tz) : ex;
  const symSes = cx.chart;
  // The exchange's session where the moment is inside it, else the calendar of its zone
  const own = (t) => (symSes && rangeAt(symSes, ex, t) ? symSes : null);
  const lower = tfo.ms <= rt.tf.ms;
  let j = rt.i;
  let t = barTime(rt, j);
  let k = back === undefined || isNa(back) ? 0 : int(back);
  if (!(Math.abs(k) <= BARS_BACK_MAX)) return NaN;
  const tfb = tfBack === undefined || isNa(tfBack) || tfBack === '' ? null : intervalOf(String(tfBack));
  const step = tfb && tfb.ms > rt.tf.ms ? tfb : null;
  if (k > 0) {
    if (!step) {
      j -= k;
      t = barTime(rt, j);
    } else {
      // k bars of timeframe_bars_back back: by the bars of the chart, never ahead of the current one
      let cur = bucketOf(t, step, own(t), ex)?.start;
      let found = NaN;
      for (let x = j - 1, seen = 0; x >= 0; x--) {
        spend(rt, 2, node);
        const tx = barTime(rt, x);
        const s = bucketOf(tx, step, own(tx), ex)?.start;
        if (s !== cur) {
          cur = s;
          if (++seen === k) {
            found = s;
            break;
          }
        }
      }
      t = found;
      j = -1;
    }
  }
  if (!fin(t)) return NaN;
  // A future bar (bars_back < 0): counted over the hours and days the exchange trades
  let ahead = null;
  if (k < 0) {
    const by = step || rt.tf;
    const ses = own(t);
    let b = bucketOf(t, by, ses, ex);
    for (let s = 0; s < -k && b; s++) {
      spend(rt, 2, node);
      b = nextBucket(b, b.start, by, ses, ex);
    }
    if (!b) return NaN;
    t = b.start;
    ahead = b;
    j = -1;
  }
  if (lower) {
    const r = given ? rangeAt(given, z, t) : null;
    if (given && !r) return NaN;
    if (!close) return t;
    let c = j >= 0 && !(k > 0 && step) ? barClose(rt, j) : ahead && !step ? ahead.end : NaN;
    if (!fin(c)) c = t + rt.tf.ms;
    return r && intraday(rt.tf) ? Math.min(c, r.end) : c;
  }
  // A longer interval: its bar on the given session, or on the exchange's one
  let b = bucketOf(t, tfo, given || own(t), given ? z : ex);
  if (!b && !given) b = bucketOf(t, tfo, null, ex);
  if (!b) return NaN;
  return close ? b.end : b.start;
}
// Results of time() for one set of arguments are kept per bar for the run: several calls with the same arguments count once
function cachedTime(rt, args, close, node) {
  const [tf, session, tz, back, tfBack] = args;
  const plain = (back === undefined || isNa(back)) && (tfBack === undefined || isNa(tfBack));
  if (!plain || !(typeof tf === 'string' || tf === undefined) || !(typeof session === 'string' || session === undefined) || !(typeof tz === 'string' || tz === undefined)) return timeAt(rt, tf, session, tz, back, tfBack, close, node);
  const key = `time:${close ? 'c' : 'o'}|${tf ?? ''}|${session ?? ''}|${tz ?? ''}`;
  let col = rt.cache.get(key);
  if (!col) {
    if (rt.cache.size > 256) return timeAt(rt, tf, session, tz, back, tfBack, close, node);
    spend(rt, rt.n, node);
    col = { v: new Float64Array(rt.n), done: new Uint8Array(rt.n) };
    rt.cache.set(key, col);
  }
  const i = rt.i;
  if (!col.done[i]) {
    col.v[i] = timeAt(rt, tf, session, tz, back, tfBack, close, node);
    col.done[i] = 1;
  }
  return col.v[i];
}
// A session or a date written in place is checked when the script is compiled
const checkSession = (pos) => (cc, node, args) => {
  const s = cc.constOf(args[pos]);
  if (typeof s === 'string' && s !== 'regular' && s !== 'extended' && parseSession(s) === false) throw fail('E_SESSION', args[pos], { text: s.slice(0, 60) });
};
const TIME_PARAMS = 'timeframe?, session?, timezone?, bars_back?, timeframe_bars_back?';
def('time', TIME_PARAMS, (rt, st, a, node) => cachedTime(rt, a, false, node), { hook: checkSession(1) });
def('time_close', TIME_PARAMS, (rt, st, a, node) => cachedTime(rt, a, true, node), { hook: checkSession(1) });

// ---------------------------------------------------------------- the time of the bar
defBar('time', (rt, j) => barTime(rt, j));
defBar('time_close', (rt, j) => barClose(rt, j));
defBar('time_tradingday', (rt, j) => {
  const t = barTime(rt, j);
  if (!fin(t)) return NaN;
  const raw = rt.t[j];
  if (dateStamped(rt, raw) && rt.tf.unit === 'D') return raw;
  const cx = ctxOf(rt);
  return tradingDay(cx.chart, cx.z, t) * DAY;
});
defVar('last_bar_time', (rt) => barTime(rt, rt.n - 1));
// The whole run is "visible": its first and its last bar
defVar('chart.left_visible_bar_time', (rt) => barTime(rt, 0));
defVar('chart.right_visible_bar_time', (rt) => barTime(rt, rt.n - 1));
// timenow: the moment the host gives (run option `now`); on history — the time of the last bar, so a run repeats
defVar('timenow', (rt) => (fin(rt.now) ? rt.now : barTime(rt, rt.n - 1)));
for (const part of Object.keys(CAL)) {
  // As a variable — of the bar's time in the exchange's zone; as a function — of any time, in any zone
  defBar(part, (rt, j) => calendar(part, ctxOf(rt).z, barTime(rt, j)));
  def(part, 'time, timezone?', (rt, st, [t, tz]) => calendar(part, zoneOf(rt, tz), num(t)));
}
['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].forEach((d, k) => defConst(`dayofweek.${d}`, k + 1));
defVar('syminfo.timezone', (rt) => rt.sym.timezone);
defVar('syminfo.session', (rt) => rt.sym.session);

// ---------------------------------------------------------------- timestamp()
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "Jan", "January", "Sept": the English name or its first three letters (or more)
const monthOf = (s) => {
  const low = String(s).toLowerCase();
  const k = MONTHS.indexOf(low.slice(0, 3));
  return k >= 0 && (low.length === 3 || MONTH_NAMES[k].toLowerCase().startsWith(low) || (k === 8 && low === 'sept')) ? k + 1 : 0;
};
// The obsolete zone names of RFC 2822
const RFC_ZONES = { EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };
const ZONE_PART = '(Z|UTC|GMT|UT|[ECMP][SD]T|(?:UTC|GMT)?\\s*[+-]\\s*\\d{1,2}(?::?\\d{2})?)?';
const TIME_PART = '(?:[T\\s]\\s*(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.(\\d+))?)?)?';
const ISO_RE = new RegExp(`^(\\d{4})([-/])(\\d{1,2})\\2(\\d{1,2})${TIME_PART}\\s*${ZONE_PART}$`, 'i');
// "01-31-2024", "1/31/2024": month first, as the date parser of browsers reads it (scripts in use write dates so)
const NUM_MDY_RE = new RegExp(`^(\\d{1,2})([-/])(\\d{1,2})\\2(\\d{4})${TIME_PART}\\s*${ZONE_PART}$`, 'i');
const DMY_RE = new RegExp(`^(?:[a-z]{3,9},?\\s+)?(\\d{1,2})[\\s-]+([a-z]{3,9})\\.?[\\s,-]+(\\d{4})${TIME_PART}\\s*${ZONE_PART}$`, 'i');
const MDY_RE = new RegExp(`^(?:[a-z]{3,9},?\\s+)?([a-z]{3,9})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME_PART}\\s*${ZONE_PART}$`, 'i');
function zoneText(s) {
  if (!s) return 0;
  const k = s.replace(/\s+/g, '').toUpperCase();
  if (k === 'Z' || k === 'UTC' || k === 'GMT' || k === 'UT') return 0;
  if (Object.hasOwn(RFC_ZONES, k)) return RFC_ZONES[k] * 60 * MIN;
  const z = zoneRec(k);
  return z && z.fixed !== undefined ? z.fixed : NaN;
}
/**
 * A date of the language → ms: "2024-01-31", "2024-01-31T09:30", "2024-01-31
 * 09:30:15+03:00", "31 Jan 2024 09:30 +0300", "Wed, 31 Jan 2024", "Jan 31
 * 2024 22:10:05", "04 Dec 1995 00:12:00 GMT+5". Without a zone — UTC (as in
 * the language: a date string does not take the exchange's zone). NaN for
 * anything else.
 */
export function parseDate(text) {
  if (typeof text !== 'string' || text.length > 80) return NaN;
  const s = text.trim();
  let y;
  let mo;
  let d;
  let rest;
  let m = ISO_RE.exec(s);
  if (m) {
    [y, mo, d] = [Number(m[1]), Number(m[3]), Number(m[4])];
    rest = m.slice(5);
  } else if ((m = NUM_MDY_RE.exec(s))) {
    [mo, d, y] = [Number(m[1]), Number(m[3]), Number(m[4])];
    rest = m.slice(5);
  } else if ((m = DMY_RE.exec(s))) {
    [d, mo, y] = [Number(m[1]), monthOf(m[2]), Number(m[3])];
    rest = m.slice(4);
  } else if ((m = MDY_RE.exec(s))) {
    [mo, d, y] = [monthOf(m[1]), Number(m[2]), Number(m[3])];
    rest = m.slice(4);
  } else return NaN;
  const [hh = 0, mm = 0, ss = 0] = rest.slice(0, 3).map((x) => (x === undefined ? 0 : Number(x)));
  const frac = rest[3] ? Number(`0.${rest[3]}`) * 1000 : 0;
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && hh <= 24 && mm < 60 && ss < 61)) return NaN;
  const off = zoneText(rest[4]);
  if (!fin(off)) return NaN;
  const w = new Date(0);
  w.setUTCFullYear(y, mo - 1, d);
  if (w.getUTCDate() !== d) return NaN; // 31 Feb
  w.setUTCHours(hh, mm, ss, Math.round(frac));
  return w.getTime() - off;
}
// timestamp(year, month, day, hour?, minute?, second?) in a zone: the wall clock → the moment (out-of-range parts roll over)
function wallStamp(z, y, mo, d, h, mi, s) {
  if (![y, mo, d, h, mi, s].every(fin)) return NaN;
  const w = new Date(0);
  w.setUTCFullYear(Math.trunc(y), Math.trunc(mo) - 1, Math.trunc(d));
  w.setUTCHours(Math.trunc(h), Math.trunc(mi), Math.trunc(s), 0);
  return fromWall(z, w.getTime());
}
def('timestamp', 'timezone?, year?, month?, day?, hour?, minute?, second?, dateString?', (rt, st, a) => {
  // timestamp("2024-01-31") (or dateString = …); timestamp(year, month, day, …); timestamp(timezone, year, month, day, …)
  const only = a.slice(1).every((x) => x === undefined);
  if (a[7] !== undefined || (typeof a[0] === 'string' && only)) {
    const s = a[7] !== undefined ? a[7] : a[0];
    if (st.s !== s) {
      st.s = s;
      st.v = parseDate(textOf(s));
    }
    return st.v;
  }
  let z = ctxOf(rt).z;
  let parts;
  if (typeof a[0] === 'number') parts = a.slice(0, 6);
  else {
    if (typeof a[0] === 'string') z = zoneOf(rt, a[0]);
    parts = a.slice(1, 7);
  }
  const [y, mo, d, h = 0, mi = 0, s = 0] = parts.map((x) => (x === undefined ? undefined : num(x)));
  return wallStamp(z, y, mo, d, h ?? 0, mi ?? 0, s ?? 0);
}, {
  state: true,
  hook: (cc, node, args) => {
    const first = cc.constOf(args[0]);
    const named = cc.constOf(args[7]);
    const s = named !== undefined ? named : args.slice(1).every((x) => !x) ? first : undefined;
    if (typeof s === 'string' && !fin(parseDate(s))) throw fail('E_DATE', args[7] || args[0], { text: s.slice(0, 60) });
  },
});

// ---------------------------------------------------------------- str.format_time()
const pad = (v, k) => {
  const s = String(Math.abs(v));
  return (v < 0 ? '-' : '') + (s.length >= k ? s : '0'.repeat(k - s.length) + s);
};
const offsetText = (off, colon, short) => {
  const a = Math.abs(Math.round(off / MIN));
  const sign = off < 0 ? '-' : '+';
  const h = pad(Math.floor(a / 60), 2);
  const m = pad(a % 60, 2);
  if (short) return `${sign}${h}${a % 60 ? m : ''}`;
  return colon ? `${sign}${h}:${m}` : `${sign}${h}${m}`;
};
const zoneNames = new Map();
// The name of a zone at a moment: "EST", "GMT+3" (short) or "Eastern Standard Time" (long), by Intl
function zoneName(z, t, long) {
  if (z.fixed !== undefined) return z.fixed === 0 ? (long ? 'Coordinated Universal Time' : 'UTC') : `GMT${offsetText(z.fixed, true)}`;
  const key = `${z.iana}|${long ? 1 : 0}`;
  let fmt = zoneNames.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-US', { timeZone: z.iana, timeZoneName: long ? 'long' : 'short' });
    } catch {
      fmt = null;
    }
    if (zoneNames.size > 200) zoneNames.clear();
    zoneNames.set(key, fmt);
  }
  return fmt?.formatToParts(new Date(t)).find((x) => x.type === 'timeZoneName')?.value || '';
}
/**
 * A moment as a text by a pattern of the language (the letters of Java's
 * SimpleDateFormat): y, Y, M, L, w, W, D, d, F, E, u, a, H, k, K, h, m, s, S,
 * z, Z, X, G; text in '…' is kept as it is, '' is a quote. English names.
 */
export function formatTime(t, pattern, z) {
  if (!fin(t)) return 'NaN';
  const off = offsetAt(z, t);
  const d = new Date(t + off);
  const p = typeof pattern === 'string' ? pattern : "yyyy-MM-dd'T'HH:mm:ssZ";
  let out = '';
  for (let i = 0; i < p.length && out.length < 4096; ) {
    const ch = p[i];
    if (ch === "'") {
      const j = p.indexOf("'", i + 1);
      if (j === i + 1) out += "'";
      else out += j < 0 ? p.slice(i + 1) : p.slice(i + 1, j);
      i = j < 0 ? p.length : j + 1;
      continue;
    }
    if (!/[a-zA-Z]/.test(ch)) {
      out += ch;
      i++;
      continue;
    }
    let k = 1;
    while (p[i + k] === ch) k++;
    i += k;
    const y = d.getUTCFullYear();
    const mo = d.getUTCMonth();
    const h = d.getUTCHours();
    switch (ch) {
      case 'G':
        out += y > 0 ? 'AD' : 'BC';
        break;
      case 'y':
        out += k === 2 ? pad(y % 100, 2) : pad(y, k);
        break;
      case 'Y': {
        const wy = isoWeek(d).year;
        out += k === 2 ? pad(wy % 100, 2) : pad(wy, k);
        break;
      }
      case 'M':
      case 'L':
        out += k >= 4 ? MONTH_NAMES[mo] : k === 3 ? MONTH_NAMES[mo].slice(0, 3) : pad(mo + 1, k);
        break;
      case 'w':
        out += pad(isoWeek(d).week, k);
        break;
      case 'W': {
        const first = (new Date(Date.UTC(y, mo, 1)).getUTCDay() + 6) % 7;
        out += pad(Math.floor((d.getUTCDate() + first - 1) / 7) + 1, k);
        break;
      }
      case 'D':
        out += pad(Math.floor((Date.UTC(y, mo, d.getUTCDate()) - Date.UTC(y, 0, 1)) / DAY) + 1, k);
        break;
      case 'd':
        out += pad(d.getUTCDate(), k);
        break;
      case 'F':
        out += pad(Math.floor((d.getUTCDate() - 1) / 7) + 1, k);
        break;
      case 'E':
        out += k >= 4 ? DAY_NAMES[d.getUTCDay()] : DAY_NAMES[d.getUTCDay()].slice(0, 3);
        break;
      case 'u':
        out += pad(((d.getUTCDay() + 6) % 7) + 1, k);
        break;
      case 'a':
        out += h < 12 ? 'AM' : 'PM';
        break;
      case 'H':
        out += pad(h, k);
        break;
      case 'k':
        out += pad(h || 24, k);
        break;
      case 'K':
        out += pad(h % 12, k);
        break;
      case 'h':
        out += pad(h % 12 || 12, k);
        break;
      case 'm':
        out += pad(d.getUTCMinutes(), k);
        break;
      case 's':
        out += pad(d.getUTCSeconds(), k);
        break;
      case 'S':
        out += pad(d.getUTCMilliseconds(), Math.max(k, 3)).slice(0, Math.max(k, 3));
        break;
      case 'z':
        out += zoneName(z, t, k >= 4);
        break;
      case 'Z':
        out += offsetText(off, false);
        break;
      case 'X':
        out += off === 0 ? 'Z' : offsetText(off, k >= 3, k === 1);
        break;
      default:
        out += ch.repeat(k);
    }
  }
  return out;
}
def('str.format_time', 'time, format?, timezone?', (rt, st, [t, f, tz], node) => {
  const fmt = f === undefined || isNa(f) ? undefined : textOf(f);
  if (fmt) spend(rt, fmt.length, node);
  return formatTime(num(t), fmt, zoneOf(rt, tz));
});

// ---------------------------------------------------------------- session.*
// The session of every bar, once per run: regular hours, pre- and post-market, the first and the last bar of a session
function sessionCols(rt) {
  let x = rt.cache.get('time:sessions');
  if (x) return x;
  const n = rt.n;
  const flags = new Uint8Array(n);
  const MARKET = 1;
  const PRE = 2;
  const POST = 4;
  const FIRST = 8;
  const LAST = 16;
  const FIRST_REG = 32;
  const LAST_REG = 64;
  const { z, regular: reg, chart, extended: ext } = ctxOf(rt);
  const { t, c } = langTimes(rt);
  spend(rt, n * 6, null);
  if (!intraday(rt.tf)) {
    // A day, a week or a month holds whole sessions: every bar is the first and the last bar of its session
    for (let j = 0; j < n; j++) flags[j] = MARKET | FIRST | LAST | FIRST_REG | LAST_REG;
  } else {
    let prevDay = NaN;
    let prevReg = NaN;
    for (let j = 0; j < n; j++) {
      const tj = t[j];
      if (!fin(tj)) continue;
      let f = 0;
      const r = reg ? rangeAt(reg, z, tj) : null;
      if (!reg || r) f |= MARKET;
      else if (!ext || rangeAt(ext, z, tj)) {
        // Outside the regular hours on a trading day: before its open — pre-market, after its close — post-market
        const T = Math.floor(wallOf(z, tj) / DAY);
        const day = reg.ranges.some((x) => x.over) ? null : dayBounds(reg, z, T);
        if (day && tj < day.start) f |= PRE;
        else if (day && tj >= day.end) f |= POST;
      }
      // The trading day of the bar by the session of the chart; outside it — by the calendar of the zone
      const rc = chart ? rangeAt(chart, z, tj) : null;
      const day = rc ? rc.day : Math.floor(wallOf(z, tj) / DAY);
      const end = rc ? (dayBounds(chart, z, rc.day) || rc).end : calBounds(z, day).end;
      const start = rc ? (dayBounds(chart, z, rc.day) || rc).start : calBounds(z, day).start;
      if (day !== prevDay ? j > 0 || tj <= start : false) f |= FIRST;
      if (fin(c[j]) && c[j] >= end) f |= LAST;
      prevDay = day;
      if (r) {
        const rd = dayBounds(reg, z, r.day) || r;
        if (r.day !== prevReg ? j > 0 || tj <= rd.start : false) f |= FIRST_REG;
        if (fin(c[j]) && c[j] >= rd.end) f |= LAST_REG;
        prevReg = r.day;
      }
      flags[j] = f;
    }
  }
  x = { flags, MARKET, PRE, POST, FIRST, LAST, FIRST_REG, LAST_REG };
  rt.cache.set('time:sessions', x);
  return x;
}
const sessionFlag = (key) => (rt, j) => {
  if (!(j >= 0 && j < rt.n)) return false;
  const s = sessionCols(rt);
  return (s.flags[j] & s[key]) !== 0;
};
defBar('session.ismarket', sessionFlag('MARKET'));
defBar('session.ispremarket', sessionFlag('PRE'));
defBar('session.ispostmarket', sessionFlag('POST'));
defBar('session.isfirstbar', sessionFlag('FIRST'));
defBar('session.islastbar', sessionFlag('LAST'));
defBar('session.isfirstbar_regular', sessionFlag('FIRST_REG'));
defBar('session.islastbar_regular', sessionFlag('LAST_REG'));
