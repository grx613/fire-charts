// Fire Charts — trading hours of the symbol on a screenshot, for markup-geo.js.
// The time labels of a screenshot are laid onto bars, and the bars of the
// open chart are not always the bars of the screenshot: a futures contract
// with a weekend break pictured over a coin that trades round the clock, a
// stock with its regular session over a chart with extended hours, a thin
// series with holes. This file builds the grid of bar times the screenshot's
// exchange has (its sessions in the notation of Pine Script — "0930-1600:23456",
// "1700-1600:23456", "24x7" — in its time zone, with the host's holidays) and
// tells whether such a grid differs from the bars of the chart. Pure
// functions, no DOM; time zones come from Intl.

const MIN = 60_000;
const DAY = 86_400_000;
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Sessions of the exchanges a screenshot names most often. `kind` — the name
 * the host uses for the same exchange (its own `session` of a symbol, with
 * holidays, wins over this one when the kinds agree).
 */
export const SHOT_SESSIONS = Object.freeze({
  // Coins and their perpetual contracts: every day, bars from midnight UTC
  '24x7': Object.freeze({ kind: '24x7', tz: 'UTC', hours: '24x7' }),
  // CME Globex (index, energy, metal, currency and rate futures): Sunday 17:00 – Friday 16:00 Chicago, an hour's break daily
  cme: Object.freeze({ kind: 'cme', tz: 'America/Chicago', hours: '1700-1600:23456' }),
  // Currencies: Sunday 17:00 – Friday 17:00 New York
  fx: Object.freeze({ kind: 'fx', tz: 'America/New_York', hours: '1700-1700:23456' }),
  // NYSE and Nasdaq, the regular session
  nyse: Object.freeze({ kind: 'nyse', tz: 'America/New_York', hours: '0930-1600:23456' }),
  // Moscow Exchange shares: the main and evening sessions on weekdays, the weekend session
  moex: Object.freeze({ kind: 'moex', tz: 'Europe/Moscow', hours: '0650-2350:23456,1000-1900:17' }),
});

// The name of the exchange as a screenshot writes it next to the symbol
// ("Bitcoin CME Futures · 4h · CME", "NASDAQ:AAPL", "BINANCE:BTCUSDT") → kind.
// Order matters: a futures exchange before the coin it trades
const TEXT_KINDS = [
  ['cme', /\b(?:CME|CME_MINI|CBOT|NYMEX|COMEX|GLOBEX)\b|^[A-Z]{1,4}[12]!$/i],
  ['moex', /\b(?:MOEX|MICEX)\b/i],
  ['nyse', /\b(?:NASDAQ|NYSE|NYSEARCA|AMEX|ARCA|BATS)\b/i],
  ['fx', /\b(?:FX|FX_IDC|OANDA|FXCM|FOREXCOM|SAXO|PEPPERSTONE|FOREX)\b/i],
  ['24x7', /\b(?:BINANCE|BYBIT|OKX|COINBASE|KRAKEN|BITSTAMP|BITFINEX|KUCOIN|HTX|HUOBI|GATEIO|MEXC|BITGET|BINGX|DERIBIT|BITMEX|CRYPTO|PERP|PERPETUAL)\b|USDT|USDC/i],
];
/** The kind of sessions a screenshot's own words name, or ''. */
export function sessionFromText(...texts) {
  const s = texts.filter((x) => typeof x === 'string').join(' ').slice(0, 200);
  if (!s.trim()) return '';
  for (const [kind, re] of TEXT_KINDS) if (re.test(s)) return kind;
  return '';
}

const RANGE_RE = /^(\d{2})(\d{2})-(\d{2})(\d{2})(?::([1-7]{1,7}))?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM_RE = /^(\d{2})(\d{2})$/;
const dayNo = (s) => {
  const m = typeof s === 'string' ? DATE_RE.exec(s) : null;
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY : null;
};
/**
 * A session as a host or SHOT_SESSIONS gives it — `{ kind?, tz, hours, off?,
 * early? }` (the shape of the `session` of a datafeed's symbol info) or the
 * name of a kind above — → `{ kind, tz, ranges, off: Set, early: Map }`, or
 * null when it is not understood. Ranges: minutes of the day `a`–`b` in the
 * zone of the exchange; a range whose end is not after its start opens the
 * day before (Monday's "1700-1600" opens on Sunday); days — 1 Sunday … 7
 * Saturday, as in Pine Script. Holidays (`off`) and short days (`early`, date →
 * "1300") — at most a thousand of each.
 */
export function normSession(raw) {
  const x = typeof raw === 'string' ? (Object.hasOwn(SHOT_SESSIONS, raw) ? SHOT_SESSIONS[raw] : null) : raw;
  // Already normalized (shotSession's answer passed on)
  if (x && Array.isArray(x.ranges) && x.off instanceof Set && x.early instanceof Map && typeof x.tz === 'string') return x;
  if (!x || typeof x !== 'object' || typeof x.hours !== 'string' || x.hours.length > 300) return null;
  const tz = typeof x.tz === 'string' && x.tz && x.tz.length <= 64 ? x.tz : 'UTC';
  if (!zoneOk(tz)) return null;
  const ranges = [];
  const text = x.hours.replace(/\s+/g, '');
  if (/^24x7$/i.test(text)) ranges.push({ a: 0, b: 1440, days: 0x7f, over: false });
  else {
    for (const tok of text.split(/[,|]/)) {
      const m = RANGE_RE.exec(tok);
      if (!m) return null;
      const [h1, m1, h2, m2] = [m[1], m[2], m[3], m[4]].map(Number);
      if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
      const a = (h1 * 60 + m1) % 1440;
      const b = h2 * 60 + m2 || 1440;
      let days = 0x3e; // Monday to Friday when the days are not written
      if (m[5]) days = [...m[5]].reduce((s, d) => s | (1 << (Number(d) - 1)), 0);
      ranges.push({ a, b, days, over: b <= a });
    }
  }
  if (!ranges.length || ranges.length > 16) return null;
  const off = new Set((Array.isArray(x.off) ? x.off.slice(0, 1000) : []).map(dayNo).filter((d) => d !== null));
  const early = new Map();
  if (x.early && typeof x.early === 'object' && !Array.isArray(x.early)) {
    for (const [d, t] of Object.entries(x.early).slice(0, 1000)) {
      const m = typeof t === 'string' ? HHMM_RE.exec(t) : null;
      if (dayNo(d) !== null && m) early.set(dayNo(d), Number(m[1]) * 60 + Number(m[2]));
    }
  }
  return { kind: typeof x.kind === 'string' ? x.kind.slice(0, 16) : '', tz, ranges, off, early };
}

/**
 * The sessions of the screenshot's symbol: the exchange the screenshot names
 * (`text` — the symbol and the interval as read), the host's sessions of the
 * symbol it found (`found` — a kind name or a session object) when the kinds
 * agree or the screenshot names none. Null — not known.
 */
export function shotSession(text, found) {
  const kind = sessionFromText(...(Array.isArray(text) ? text : [text]));
  const host = normSession(found);
  if (kind) return host && host.kind === kind ? host : normSession(kind);
  return host;
}

// ------------------------------------------------------------ time zones
const fmts = new Map();
function zoneFmt(tz) {
  if (!fmts.has(tz)) {
    let f = null;
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      f = null;
    }
    fmts.set(tz, f);
  }
  return fmts.get(tz);
}
const zoneOk = (tz) => tz === 'UTC' || zoneFmt(tz) !== null;
// Minutes east of UTC of the zone at the moment t
function offsetMin(tz, t) {
  if (tz === 'UTC') return 0;
  const f = zoneFmt(tz);
  if (!f) return 0;
  const p = {};
  for (const x of f.formatToParts(new Date(t))) p[x.type] = x.value;
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
  return Math.round((wall - Math.floor(t / MIN) * MIN) / MIN);
}
// The moment of a wall clock time of the zone (ms of the wall clock read as UTC)
function fromWall(tz, w) {
  let t = w - offsetMin(tz, w) * MIN;
  t = w - offsetMin(tz, t) * MIN;
  return t;
}
const weekday = (d) => (((d + 4) % 7) + 7) % 7; // 0 — Sunday
const trades = (r, d) => (r.days >> weekday(d)) & 1;

/**
 * Bar times of the interval `stepMs` the session has between `from` and `to`
 * (ms), ascending: intraday bars count from the open of every range of a
 * trading day (as terminals draw them), daily bars are stamped with 00:00 UTC
 * of the trading day (as the chart's daily bars are). Weekly and longer bars
 * are the same on every calendar — null; null too when the grid would be
 * longer than `max` bars.
 */
export function sessionTimes(ses, stepMs, from, to, max = 40_000) {
  if (!ses || !(stepMs > 0) || stepMs > DAY || !fin(from) || !fin(to) || to < from) return null;
  const d0 = Math.floor(from / DAY) - 1;
  const d1 = Math.floor(to / DAY) + 1;
  if (stepMs === DAY) {
    if (d1 - d0 > max) return null;
    const out = [];
    for (let d = d0; d <= d1; d++) {
      const t = d * DAY;
      if (t >= from && t <= to && !ses.off.has(d) && ses.ranges.some((r) => trades(r, d))) out.push(t);
    }
    return out;
  }
  const out = [];
  for (let d = d0; d <= d1 + 1; d++) {
    if (ses.off.has(d)) continue;
    for (const r of ses.ranges) {
      if (!trades(r, d)) continue;
      const start = fromWall(ses.tz, ((r.over ? d - 1 : d) * 1440 + r.a) * MIN);
      let end = fromWall(ses.tz, (d * 1440 + r.b) * MIN);
      const e = ses.early.get(d);
      if (e !== undefined) end = Math.min(end, fromWall(ses.tz, (d * 1440 + e) * MIN));
      for (let t = start; t < end; t += stepMs) {
        if (t < from || t > to) continue;
        out.push(t);
        if (out.length > max) return null;
      }
    }
  }
  out.sort((p, q) => p - q);
  return out.filter((t, i) => i === 0 || t !== out[i - 1]);
}

/**
 * Whether the bars of a chart (`times`) follow the same grid as `grid`: over
 * the time both cover, about as many bars (within `share`). Alignment of the
 * bars does not matter, the hours and the days without trading do.
 */
export function sameGrid(times, grid, share = 0.1) {
  if (!Array.isArray(times) || !Array.isArray(grid) || times.length < 2 || grid.length < 2) return false;
  const lo = Math.max(times[0], grid[0]);
  const hi = Math.min(times[times.length - 1], grid[grid.length - 1]);
  if (!(hi > lo)) return false;
  const count = (list) => list.reduce((n, t) => n + (t >= lo && t <= hi ? 1 : 0), 0);
  const a = count(times);
  const b = count(grid);
  return b > 0 && Math.abs(a - b) <= share * b;
}
