// Fire Charts feature: event marks along the time axis — news, earnings,
// dividends, splits or any other kind of event the host knows about. Small
// badges sit at the bottom edge of the price pane, each on its candle; several
// events of one candle (or of neighbouring candles when zoomed out) fold into
// one badge with a counter. Hover or tap opens a card: title, text, date and
// an "Open" link.
//
// The data comes from the host:
//   providers: { marks: (ref, from, to, symbol) => marks }
// `ref` is the symbol of the chart, `from` and `to` are UTC midnights in ms
// (both days included; `to` is null for "up to the future") and `symbol` is
// its SymbolInfo. Windows are calendar-aligned (a quarter for intraday charts,
// a year for daily, five and ten years for weekly and monthly), so the same
// addresses repeat and can be cached. The answer is an array (or { marks }) of
//   { t, kind, title, text?, href?, value?, status?, day?, settled? }
// t — unix seconds, or 'YYYY-MM-DD' for an event of a whole day; day — the
// exchange date of an event that has a moment (it puts the event on the right
// daily candle); kind — 'earnings', 'dividend', 'split', 'news' or your own;
// status — 'planned' or 'forecast' for an event that has not happened yet;
// settled — when the outcome the mark tells (its text and value) became known,
// if that is later than `t` (unix seconds, or a date — from the start of that
// day): a chart held at an earlier moment shows the mark as planned.
// No provider — the feature is off; no marks for a symbol — its button is hidden.
//
// Options (features: { marks: { … } }): kinds — { <kind>: { label, glyph,
// color, signed, thin } | false } on top of the four built-in ones, margin —
// how many screens to load on each side of the visible one (1), refresh — how
// often the newest window is asked again, ms (300000; 0 — never).
// Docs: docs/API.md, "Event marks".
import strings from './marks.i18n.js';
import { parseTf, tfDaily, tfMs } from '../intervals.js';

const DAY = 86_400_000;
const SPAN = { '1min': 60_000, '5min': 300_000, '10min': 600_000, '15min': 900_000, '30min': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '1d': DAY, '1w': 7 * DAY };
const KIND_OK = /^[a-z][a-z0-9-]{0,23}$/;
const DATE_OK = /^\d{4}-\d{2}-\d{2}$/;
const R = 8; // badge radius, px
const GAP = 2 * R + 2; // the least distance between the centres of two badges
/** Limits: marks kept per chart, text lengths, marks listed in one card, kinds in the saved settings, windows asked in one pass. */
export const MARK_LIMITS = { marks: 2000, title: 200, text: 600, card: 20, kinds: 16, windows: 8 };

// ---------------------------------------------------------------- pure helpers (tested directly)
const isDailyTf = (tf) => tfDaily(tf);
// A custom interval of days, weeks or months is handled as the ready-made one of its unit
const unitTf = (tf) => (tf === '1mo' || SPAN[tf] ? tf : { d: '1d', w: '1w', mo: '1mo' }[parseTf(tf)?.unit] || tf);
const dayOf = (ts) => Math.floor(ts / DAY) * DAY;
const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A link a card may open: http(s), or an address on the host's own site. Anything else — an empty string. */
export function safeHref(href) {
  const s = typeof href === 'string' ? href.trim() : '';
  // Browsers drop tabs and line breaks inside a scheme and read "\" as "/": such an address is never taken
  if (!s || s.length > 2000 || /[\u0000- \\]/.test(s)) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return /^https?:\/\/[^/]/i.test(s) ? s : '';
  return s.startsWith('//') ? '' : s;
}

/**
 * One mark of the provider → the shape the feature works with, or null:
 * { id, ts (ms), kind, title, dated?, day?, text?, href?, value?, status?, settled? (ms) }.
 * `dated` — the event is a whole day, not a moment. Already normalized marks pass unchanged.
 */
export function normMark(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let ts = NaN;
  let dated = false;
  if (Number.isFinite(raw.ts)) {
    ts = raw.ts;
    dated = raw.dated === true;
  } else if (typeof raw.t === 'number') ts = Math.abs(raw.t) < 1e11 ? raw.t * 1000 : raw.t;
  else if (typeof raw.t === 'string') {
    dated = DATE_OK.test(raw.t);
    ts = Date.parse(dated ? `${raw.t}T00:00:00Z` : raw.t);
  }
  const title = clean(raw.title, MARK_LIMITS.title);
  if (!Number.isFinite(ts) || !title) return null;
  const kind = typeof raw.kind === 'string' && KIND_OK.test(raw.kind) ? raw.kind : 'event';
  const mark = { id: `${kind}|${dated ? new Date(ts).toISOString().slice(0, 10) : Math.round(ts / 1000)}|${title}`, ts, kind, title };
  if (dated) mark.dated = true;
  if (typeof raw.day === 'string' && DATE_OK.test(raw.day) && Number.isFinite(Date.parse(`${raw.day}T00:00:00Z`))) mark.day = raw.day;
  const text = clean(raw.text, MARK_LIMITS.text);
  if (text) mark.text = text;
  const href = safeHref(raw.href);
  if (href) mark.href = href;
  if (typeof raw.value === 'number' && Number.isFinite(raw.value)) mark.value = raw.value;
  if (raw.status === 'planned' || raw.status === 'forecast') mark.status = raw.status;
  // The moment the outcome became known: ms as it is kept, unix seconds or a date from a provider
  const settled = typeof raw.settled === 'string' ? (DATE_OK.test(raw.settled) ? Date.parse(`${raw.settled}T00:00:00Z`) : NaN) : Number.isFinite(raw.ts) ? raw.settled : typeof raw.settled === 'number' && Math.abs(raw.settled) < 1e11 ? raw.settled * 1000 : raw.settled;
  if (Number.isFinite(settled) && settled > ts) mark.settled = settled;
  return mark;
}

/**
 * Marks the way they stood at a past moment `until` (ms, exclusive) — for a
 * chart held there by a replay. An event that had not happened yet is left
 * out; one whose outcome became known later (`settled`) is shown as it was on
 * the calendar: planned, without its text and value. Not a number — the same list.
 */
export function marksAt(marks, until) {
  if (!Number.isFinite(until)) return marks;
  const out = [];
  for (const m of marks) {
    if (m.ts >= until) continue;
    if (!(m.settled > until)) {
      out.push(m);
      continue;
    }
    const { text, value, settled, ...rest } = m;
    out.push({ ...rest, status: 'planned' });
  }
  return out;
}

/** A provider's answer → clean marks, oldest first, without repeats (the same kind, time and title is one event). */
export function normMarks(list) {
  const seen = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    const mark = normMark(raw);
    if (mark && !seen.has(mark.id)) seen.set(mark.id, mark);
  }
  return [...seen.values()].sort((a, b) => a.ts - b.ts).slice(-MARK_LIMITS.marks);
}

/** End of the period of the candle that starts at `ts`. */
export function barEnd(ts, tf) {
  if (tf !== '1mo') return ts + (SPAN[tf] || tfMs(tf));
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * The moment a mark is compared with the candles of an interval: on daily and
 * longer intervals — its day (`day`, the exchange date, when given), on
 * intraday ones — its time (a whole-day event starts at UTC midnight).
 */
export function eventTime(mark, tf) {
  if (!isDailyTf(tf)) return mark.ts;
  if (mark.day) return Date.parse(`${mark.day}T00:00:00Z`);
  return mark.dated ? mark.ts : dayOf(mark.ts);
}

/**
 * Index of the candle an event belongs to: the first one whose period ends
 * after the event — the candle that holds it, or the next one when the event
 * falls on a weekend, a holiday or between sessions. -1 — older than the
 * loaded history, bars.length — later than the last candle.
 */
export function barIndex(bars, at, tf) {
  const n = bars.length;
  if (!n || at < bars[0].timestamp) return -1;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (barEnd(bars[mid].timestamp, tf) > at) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Marks → their places on the chart: [{ i, mark, ahead }]. `ahead` — the
 * event is later than the last candle: a planned one stands as many candles
 * to the right as the average step of the loaded candles gives, one that has
 * happened waits in the place of the next candle. "Later" is told by the
 * candles, not by the clock: with `live: false` (the chart is held at a past
 * moment, e.g. a replay) nothing ahead of the last candle is placed at all.
 */
export function placeMarks(marks, bars, tf, { live = true } = {}) {
  const n = bars.length;
  const out = [];
  if (!n) return out;
  const last = bars[n - 1].timestamp;
  const step = n > 1 ? Math.max(1, (last - bars[0].timestamp) / (n - 1)) : SPAN[tf] || DAY;
  for (const mark of marks) {
    const at = eventTime(mark, tf);
    let i = barIndex(bars, at, tf);
    if (i < 0) continue;
    const ahead = i >= n;
    if (ahead) {
      if (!live) continue;
      i = mark.status ? n - 1 + Math.max(1, Math.round((at - last) / step)) : n;
    }
    out.push({ i, mark, ahead });
  }
  return out;
}

/** True when a mark is hidden at this candle width: rules are [{ bar, value }] — "narrower than `bar` px, show only marks with `value` or more". */
export function thinned(mark, bar, rules) {
  const value = Number.isFinite(mark.value) ? mark.value : 0;
  for (const r of rules || []) if (bar < r.bar && value < r.value) return true;
  return false;
}

/**
 * Placed marks → badges for candles `bar` px wide. A badge stands on the
 * candle of its newest mark; older marks closer than `gap` px fold into it.
 * Folding goes from the last candle back, so loading older history does not
 * regroup what is on screen. Marks ahead of the last candle never fold with
 * the ones on candles and start one `gap` to the right of the last candle.
 * A badge: { at (candle index), ahead, marks (oldest first), top }; `top` —
 * the mark the badge shows: the lowest `rank`, the latest among equals.
 */
export function groupMarks(placed, bar, last, rank = () => 0, gap = GAP) {
  const span = gap / Math.max(bar, 0.05); // the least distance between two badges, in candles
  const groups = [];
  let g = null;
  for (const p of placed.filter((x) => !x.ahead).sort((a, b) => b.i - a.i)) {
    if (!g || g.at - p.i >= span) groups.push((g = { at: p.i, ahead: false, marks: [] }));
    g.marks.push(p.mark);
  }
  g = null;
  const first = last + Math.max(1, Math.ceil(span));
  for (const p of placed.filter((x) => x.ahead).map((x) => ({ i: Math.max(x.i, first), mark: x.mark })).sort((a, b) => a.i - b.i)) {
    if (!g || p.i - g.at >= span) groups.push((g = { at: p.i, ahead: true, marks: [] }));
    g.marks.push(p.mark);
  }
  groups.sort((a, b) => a.at - b.at);
  for (const x of groups) {
    x.marks.sort((a, b) => a.ts - b.ts);
    x.top = x.marks.reduce((best, m) => (rank(m) < rank(best) || (rank(m) === rank(best) && m.ts >= best.ts) ? m : best));
  }
  return groups;
}

/** Start (UTC midnight) of the calendar block a moment falls into: a quarter for intraday intervals, a year for daily, five years for weekly, ten for monthly. */
export function chunkStart(ts, anyTf) {
  const tf = unitTf(anyTf);
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  if (tf === '1mo') return Date.UTC(Math.floor(y / 10) * 10, 0, 1);
  if (tf === '1w') return Date.UTC(Math.floor(y / 5) * 5, 0, 1);
  if (tf === '1d') return Date.UTC(y, 0, 1);
  return Date.UTC(y, Math.floor(d.getUTCMonth() / 3) * 3, 1);
}
/** Start of the block after the one that starts at `start`. */
export function chunkNext(start, anyTf) {
  const tf = unitTf(anyTf);
  const d = new Date(start);
  const y = d.getUTCFullYear();
  if (tf === '1mo') return Date.UTC(y + 10, 0, 1);
  if (tf === '1w') return Date.UTC(y + 5, 0, 1);
  if (tf === '1d') return Date.UTC(y + 1, 0, 1);
  return Date.UTC(y, d.getUTCMonth() + 3, 1);
}

/**
 * Windows to ask the provider for, so that the span from..to (timestamps of
 * candles) is covered: whole calendar blocks, [{ from, to }] with both days
 * included. The block of the last loaded candle is open-ended (to: null) — it
 * also brings what is planned for the future. At most `max` windows, the
 * latest ones.
 */
export function requestWindows({ from, to, last, tf, max = MARK_LIMITS.windows }) {
  if (![from, to, last].every(Number.isFinite)) return [];
  const open = chunkStart(last, tf);
  const end = Math.min(Math.max(from, to), last);
  const out = [];
  for (let s = chunkStart(Math.min(from, end), tf); s <= end; s = chunkNext(s, tf)) {
    out.push({ from: s, to: s >= open ? null : chunkNext(s, tf) - DAY });
    if (s >= open) break;
  }
  return out.slice(-Math.max(1, max));
}

/** The saved settings: { off?: true, hide?: [kind] }; nothing saved while everything is shown. */
export function normSettings(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const hide = [...new Set((Array.isArray(raw.hide) ? raw.hide : []).filter((k) => typeof k === 'string' && KIND_OK.test(k)))].slice(0, MARK_LIMITS.kinds);
  const out = {};
  if (raw.off === true) out.off = true;
  if (hide.length) out.hide = hide;
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------- drawing
// The badges are painted by an indicator of the price pane that has no lines:
// the engine calls its `draw` on every repaint, so the marks follow scrolling
// and zooming by themselves and get into the snapshot. The engine keeps
// indicator templates per page, not per terminal — the painter of a chart is
// found by the chart.
const IND = 'FCMARKS';
const PAINTERS = new WeakMap();
// `series: 'price'`: the indicator takes the price precision of the symbol. With a
// precision of its own the engine would use the lower of the two for the price
// axis, and an axis of whole numbers cannot be narrower than 8 units — a chart whose
// visible prices differ by less than 1 (a currency pair, a cheap share) went flat
const TEMPLATE = {
  series: 'price',
  figures: [],
  calc: () => [],
  shouldUpdate: () => ({ calc: false, draw: true }),
  // No line in the legend of the pane and no gear / close icons
  createTooltipDataSource: () => ({ name: '', calcParamsText: '', legends: [], features: [] }),
  draw: (a) => {
    PAINTERS.get(a.chart)?.(a);
    return false;
  },
};
const EDGE = R + 4 + GAP; // the strip at the right edge kept for the "upcoming" badge
const RETRY = 30_000;

export default {
  name: 'marks',
  order: 700,
  strings,
  css: `
.fc-marks-btn[hidden] { display: none; }
.fc-marks-hot, .fc-marks-hot * { cursor: pointer !important; }
.fc-marks-card { position: absolute; z-index: 20; display: flex; flex-direction: column; gap: 8px; width: min(300px, calc(100% - 12px)); max-height: 320px; padding: 10px 12px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: var(--fc-bg); color: var(--fc-text); box-shadow: 0 10px 28px rgba(0, 0, 0, .35); overflow-y: auto; font-size: 12px; line-height: 1.35; text-align: left; }
.fc-marks-head { display: flex; align-items: center; gap: 6px; color: var(--fc-muted); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
.fc-marks-head span { flex: 1 1 auto; }
.fc-marks-x { flex: none; margin: -4px -6px -4px 0; padding: 2px 6px; border: 0; background: none; color: var(--fc-muted); font-size: 16px; line-height: 1; }
.fc-marks-x:hover { color: var(--fc-text); }
.fc-marks-it { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.fc-marks-it + .fc-marks-it { padding-top: 8px; border-top: 1px solid var(--fc-line); }
.fc-marks-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; color: var(--fc-muted); font-size: 11px; }
.fc-marks-meta time { margin-left: auto; white-space: nowrap; }
.fc-marks-meta em { padding: 0 6px; border: 1px dashed var(--fc-muted); border-radius: 8px; font-style: normal; white-space: nowrap; }
.fc-marks-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--fc-marks-c, var(--fc-muted)); }
.fc-marks-it b { font-weight: 600; overflow-wrap: anywhere; }
.fc-marks-it p { margin: 0; color: var(--fc-muted); overflow-wrap: anywhere; }
.fc-marks-it a { align-self: flex-start; color: var(--fc-accent); font-weight: 600; text-decoration: none; }
.fc-marks-it a:hover { text-decoration: underline; }
.fc-marks-more { color: var(--fc-muted); font-size: 11px; }
.fc-marks-sep { flex: none; height: 1px; margin: 4px 0; background: var(--fc-line); }
.fc-marks-menu .fc-mi:disabled { opacity: .45; cursor: default; }
.fc-marks-menu .fc-marks-dot { background: none; box-shadow: inset 0 0 0 1px var(--fc-muted); }
.fc-marks-menu .fc-mi.on .fc-marks-dot { background: var(--fc-marks-c, var(--fc-muted)); box-shadow: none; }
`,
  state: { norm: normSettings },
  setup(ctx) {
    const provider = ctx.provider('marks');
    if (typeof provider !== 'function') return;
    const { T, ui } = ctx;
    const conf = ctx.config || {};
    const margin = Number.isFinite(conf.margin) ? Math.max(0, Math.min(5, conf.margin)) : 1;
    const refresh = Number.isFinite(conf.refresh) ? Math.max(0, conf.refresh) : 300_000;

    // ---- kinds: the built-in four in the order of their weight on a shared badge, then the host's own
    const builtIn = {
      earnings: { label: T('Earnings'), color: '#a16ee8', signed: true },
      split: { label: T('Splits'), color: '#19c3c0' },
      dividend: { label: T('Dividends'), color: '#f5a524' },
      news: { label: T('News'), color: '#3b9eff' },
    };
    const own = conf.kinds && typeof conf.kinds === 'object' ? conf.kinds : {};
    const kinds = new Map();
    const dropped = new Set();
    for (const k of [...Object.keys(builtIn), ...Object.keys(own)]) {
      if (!KIND_OK.test(k) || kinds.has(k) || dropped.has(k)) continue;
      if (own[k] === false) {
        dropped.add(k);
        continue;
      }
      const c = { ...builtIn[k], ...(own[k] && typeof own[k] === 'object' ? own[k] : {}) };
      const label = clean(c.label, 40) || k;
      const thin = (Array.isArray(c.thin) ? c.thin : c.thin ? [c.thin] : []).filter((r) => r && Number.isFinite(r.bar) && Number.isFinite(r.value)).map((r) => ({ bar: r.bar, value: r.value }));
      kinds.set(k, { label, glyph: ([...(clean(c.glyph, 4) || label)][0] || '*').toLocaleUpperCase(), color: typeof c.color === 'string' && c.color ? c.color : '--fc-muted', signed: Boolean(c.signed), thin, rank: kinds.size });
    }
    const other = { label: T('Events'), glyph: '*', color: '--fc-muted', signed: false, thin: [], rank: 99 };
    const kindOf = (k) => kinds.get(k) || other;
    // A kind the host did not describe shows its own first letter
    const glyphOf = (m) => (kinds.has(m.kind) ? kinds.get(m.kind).glyph : m.kind === 'event' ? other.glyph : m.kind[0].toUpperCase());
    const rank = (m) => kindOf(m.kind).rank;
    const thresholds = [...new Set([...kinds.values()].flatMap((k) => k.thin.map((r) => r.bar)))];
    // Color of a mark as a CSS value (the card) and as a computed color (the canvas)
    const cssColor = (m) => {
      const k = kindOf(m.kind);
      if (k.signed && m.value > 0) return 'var(--fc-up)';
      if (k.signed && m.value < 0) return 'var(--fc-down)';
      return k.color.startsWith('--') ? `var(${k.color})` : k.color;
    };
    let pal = null;
    const palette = () => {
      if (pal) return pal;
      const of = (c) => (c.startsWith('--') ? ctx.theme.color(c, '#8b949e') : c);
      pal = { bg: ctx.theme.bg(), text: of('--fc-text'), up: of('--fc-up'), down: of('--fc-down'), kinds: new Map([...kinds, ['', other]].map(([k, v]) => [k, of(v.color)])) };
      return pal;
    };
    const paintColor = (m, p) => {
      const k = kindOf(m.kind);
      if (k.signed && m.value > 0) return p.up;
      if (k.signed && m.value < 0) return p.down;
      return p.kinds.get(kinds.has(m.kind) ? m.kind : '');
    };

    // ---- settings (state.x.marks); read once and again when they change — the painter asks on every frame
    let saved = null;
    const settings = () => saved || (saved = normSettings(ctx.store.get()) || {});
    const hiddenKinds = () => new Set(settings().hide || []);

    // ---- data: windows of marks per symbol, shared by the charts of the terminal
    const cache = new Map(); // `${ref}|${from}|${to}` → { marks, at, pending, done, failed }
    const recs = new WeakMap(); // cell → its record
    let seq = 0;
    const live = () => ctx.cells().map((c) => recs.get(c)).filter(Boolean);
    const redraw = (rec) => rec.cell.chart.overrideIndicator?.({ name: IND, paneId: 'candle_pane', extendData: ++seq });
    function rebuild(rec) {
      const seen = new Map();
      for (const key of rec.keys) for (const m of cache.get(key)?.marks || []) if (!seen.has(m.id) && !dropped.has(m.kind)) seen.set(m.id, m);
      rec.list = [...seen.values()].sort((a, b) => a.ts - b.ts).slice(-MARK_LIMITS.marks);
      rec.version++;
      redraw(rec);
      syncButton();
    }
    function fetchWindow(key, ref, win, info) {
      const e = cache.get(key) || { marks: [], done: false };
      e.pending = true;
      e.at = Date.now();
      cache.delete(key);
      cache.set(key, e);
      Promise.resolve()
        .then(() => provider(ref, win.from, win.to, info))
        .then(
          (res) => {
            e.marks = normMarks(Array.isArray(res) ? res : res?.marks);
            e.done = true;
            e.failed = false;
          },
          () => {
            // No network or no such symbol at the host: the chart works without marks, the window is asked again later
            e.failed = true;
          }
        )
        .then(() => {
          e.pending = false;
          e.at = Date.now();
          const used = new Set(live().flatMap((r) => [...r.keys]));
          for (const k of cache.keys()) {
            if (cache.size <= 80) break;
            if (!used.has(k)) cache.delete(k);
          }
          for (const rec of live()) if (rec.keys.has(key)) rebuild(rec);
        });
    }
    // What the chart shows now, with a margin on both sides → the windows it needs
    function load(rec) {
      const { cell } = rec;
      const bars = cell.raw || [];
      const n = bars.length;
      if (settings().off || !n || !rec.tf) return;
      const vr = cell.chart.getVisibleRange?.() || { from: 0, to: n };
      const a = Math.max(0, Math.min(n - 1, vr.from));
      const b = Math.max(a, Math.min(n - 1, vr.to - 1));
      const pad = Math.ceil((b - a + 1) * margin);
      const wins = requestWindows({ from: bars[Math.max(0, a - pad)].timestamp, to: bars[Math.min(n - 1, b + pad)].timestamp, last: bars[n - 1].timestamp, tf: rec.tf });
      let grown = false;
      for (const win of wins) {
        const key = `${rec.ref}|${win.from}|${win.to ?? ''}`;
        if (!rec.keys.has(key)) {
          rec.keys.add(key);
          grown = true;
        }
        const e = cache.get(key);
        const age = e ? Date.now() - e.at : Infinity;
        if (!e || (!e.pending && (e.failed ? age > RETRY : win.to === null && refresh > 0 && age > refresh))) fetchWindow(key, rec.ref, win, cell.info);
      }
      if (grown) rebuild(rec);
    }
    // Scrolling asks once it stops, not on every frame
    function schedule(rec, delay) {
      clearTimeout(rec.timer);
      rec.timer = setTimeout(() => load(rec), delay);
    }
    function reset(rec) {
      clearTimeout(rec.timer);
      rec.keys.clear();
      rec.list = [];
      rec.ref = '';
      rec.tf = '';
      rec.version++;
      rec.hits = [];
      hideCard(rec);
    }

    // ---- layout: marks → places → badges, redone only when the candles, the marks or the zoom change
    function layout(rec, bars, bar) {
      const n = bars.length;
      // A chart may show the past (a bar replay): nothing from its future may show up. A module that holds
      // the refresh of the last candles says so with the 'poll' filter; one that knows the exact moment
      // the shown time ends at answers 'replay:until' (ms) — that also hides what is later inside a
      // candle that is still open
      const until = ctx.pipe('replay:until', null, rec.cell);
      const dataKey = `${n}|${bars[0].timestamp}|${bars[n - 1].timestamp}|${rec.version}|${until}`;
      if (rec.dataKey !== dataKey) {
        rec.dataKey = dataKey;
        const hide = hiddenKinds();
        const past = Number.isFinite(until);
        const isLive = !past && ctx.pipe('poll', true, rec.cell) !== false;
        // Other modules may drop marks or add their own (the same fields as from the provider)
        const own = marksAt(rec.list, past ? until : null).filter((m) => !hide.has(m.kind));
        const list = ctx.pipe('marks:list', own, rec.cell);
        rec.placed = placeMarks(list === own ? own : normMarks(list), bars, rec.tf, { live: isLive });
        rec.groupKey = '';
      }
      const groupKey = `${bar}|${thresholds.filter((t) => bar < t).length}`;
      if (rec.groupKey !== groupKey) {
        rec.groupKey = groupKey;
        rec.groups = groupMarks(rec.placed.filter((p) => !thinned(p.mark, bar, kindOf(p.mark.kind).thin)), bar, n - 1, rank);
      }
      return rec.groups;
    }
    function badge(g, x, y, group, p) {
      const m = group.top;
      const col = paintColor(m, p);
      const hollow = Boolean(m.status);
      g.beginPath();
      g.arc(x, y, R, 0, Math.PI * 2);
      g.lineWidth = 1.5;
      if (hollow) {
        // Not happened yet: an outline; a forecast — a dashed one
        g.fillStyle = p.bg;
        g.fill();
        g.strokeStyle = col;
        g.setLineDash(m.status === 'forecast' ? [3, 2.5] : []);
        g.stroke();
        g.setLineDash([]);
      } else {
        g.fillStyle = col;
        g.fill();
        g.strokeStyle = p.bg;
        g.stroke();
      }
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `700 10px ${ctx.theme.font}`;
      g.fillStyle = hollow ? col : '#fff';
      g.fillText(glyphOf(m), x, y + 0.5);
      const count = group.marks.length;
      if (count < 2) return;
      g.beginPath();
      g.arc(x + R - 1, y - R + 1, 5.5, 0, Math.PI * 2);
      g.fillStyle = p.text;
      g.fill();
      g.strokeStyle = p.bg;
      g.lineWidth = 1;
      g.stroke();
      g.font = `700 8px ${ctx.theme.font}`;
      g.fillStyle = p.bg;
      g.fillText(count > 9 ? '9+' : String(count), x + R - 1, y - R + 1.5);
    }
    // The "upcoming" badge stands at the right edge, where other modules pin
    // their labels to the price axis (levels, comparison marks): it takes a place
    // on the board they share (ctx.labels) as the lightest one — the labels and the
    // badge then move apart instead of covering each other. `wish` — the y the
    // badge wants, null — there is no badge. When that changes, the pane is drawn
    // once more: a module that had drawn before us did not know about the badge
    function edgeSpot(rec, wish, yAxis, height) {
      const key = wish === null ? '' : String(Math.round(wish));
      const changed = (rec.edgeKey || '') !== key;
      rec.edgeKey = key;
      let spot = wish;
      if (wish === null) {
        if (changed) ctx.labels.clear(rec.cell);
      } else if (yAxis?.convertFromPixel && yAxis.convertToPixel) {
        const got = ctx.labels.place(rec.cell, [{ value: yAxis.convertFromPixel(wish), size: 2 * R + 2, weight: 0 }], { toPixel: (v) => yAxis.convertToPixel(v), min: 0, max: height, gap: 2, reach: 6 })[0];
        if (Number.isFinite(got)) spot = got;
      }
      if (changed) {
        const again = () => {
          try {
            if (recs.get(rec.cell) === rec) redraw(rec);
          } catch {
            // the chart is gone
          }
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(again);
        else setTimeout(again, 0);
      }
      return spot;
    }
    function paint(rec, { ctx: g, chart, bounding, xAxis, yAxis }) {
      rec.hits = [];
      const groups = settings().off || !rec.tf || !chart.getDataList().length ? [] : layout(rec, chart.getDataList(), chart.getBarSpace().bar);
      if (!groups.length) {
        edgeSpot(rec, null);
        return;
      }
      const bars = chart.getDataList();
      const p = palette();
      const w = bounding.width;
      const y = bounding.height - R - 3;
      // What is ahead of the last candle shows only while that candle is on screen: at its own place when it
      // fits, folded into one badge at the right edge otherwise
      const lastSeen = xAxis.convertToPixel(bars.length - 1) <= w;
      const upcoming = [];
      for (const group of groups) {
        const x = xAxis.convertToPixel(group.at);
        if (group.ahead) {
          if (!lastSeen) continue;
          if (x > w - EDGE) {
            upcoming.push(...group.marks);
            continue;
          }
        } else if (x < -R || x > w + R) continue;
        badge(g, x, y, group, p);
        rec.hits.push({ x, y, group });
      }
      if (upcoming.length) {
        upcoming.sort((a, b) => a.ts - b.ts);
        const key = upcoming.map((m) => m.id).join('\n');
        // The same object while the set is the same: an open card knows its badge by it
        if (rec.edge?.key !== key) rec.edge = { key, edge: true, ahead: true, marks: upcoming, top: upcoming[0] };
        // Zoomed out, the last candle comes close to the edge: the badge goes one row up, not over its neighbour
        const ex = w - R - 4;
        const ey = edgeSpot(rec, rec.hits.some((h) => Math.abs(h.x - ex) < GAP) ? y - GAP : y, yAxis, bounding.height);
        badge(g, ex, ey, rec.edge, p);
        rec.hits.push({ x: ex, y: ey, group: rec.edge });
      } else edgeSpot(rec, null);
    }

    // ---- card
    let fmt = null;
    const formats = () => {
      if (fmt) return fmt;
      const make = (lang) => ({ day: new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }), time: new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) });
      try {
        fmt = make(ctx.lang);
      } catch {
        fmt = make('en');
      }
      return fmt;
    };
    const when = (m) => (m.dated ? formats().day.format(m.ts) : formats().time.format(m.ts));
    let card = null; // { el, rec, group, pinned }
    let hideTimer = 0;
    function hideCard(rec) {
      if (!card || (rec && card.rec !== rec)) return;
      clearTimeout(hideTimer);
      card.el.remove();
      card = null;
    }
    const hideSoon = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (card && !card.pinned) hideCard();
      }, 280);
    };
    // Everything that came from the host goes in as text, never as markup
    function item(rec, m) {
      const box = ui.el('div', 'fc-marks-it');
      const meta = ui.el('div', 'fc-marks-meta');
      const dot = ui.el('i', 'fc-marks-dot');
      dot.style.setProperty('--fc-marks-c', cssColor(m));
      const kind = ui.el('span');
      kind.textContent = kindOf(m.kind).label;
      meta.append(dot, kind);
      if (m.status) {
        const st = ui.el('em');
        st.textContent = m.status === 'forecast' ? T('Forecast') : T('Planned');
        meta.appendChild(st);
      }
      const time = ui.el('time');
      time.textContent = when(m);
      meta.appendChild(time);
      box.appendChild(meta);
      // A title that only repeats the name of the kind adds nothing
      if (m.title.toLowerCase() !== kindOf(m.kind).label.toLowerCase()) {
        const title = ui.el('b');
        title.textContent = m.title;
        box.appendChild(title);
      }
      if (m.text) {
        const text = ui.el('p');
        text.textContent = m.text;
        box.appendChild(text);
      }
      if (m.href) {
        const a = ui.el('a');
        a.href = m.href;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = T('Open');
        a.addEventListener('click', () => ctx.emit('marks:open', { ...m }, rec.ref));
        box.appendChild(a);
      }
      return box;
    }
    function showCard(rec, hit, pinned) {
      hideCard();
      const { cell } = rec;
      const { group } = hit;
      const el = ui.el('div', 'fc-marks-card');
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', T('Event marks'));
      if (group.edge || pinned) {
        const head = ui.el('div', 'fc-marks-head');
        const name = ui.el('span');
        name.textContent = group.edge ? T('Upcoming') : T('Event marks');
        head.appendChild(name);
        if (pinned) {
          const x = ui.btn('fc-marks-x', '×', T('Close'));
          x.addEventListener('click', () => hideCard());
          head.appendChild(x);
        }
        el.appendChild(head);
      }
      // The nearest first among the upcoming ones; otherwise by the weight of the kind, the latest first
      const order = group.edge ? group.marks : group.marks.slice().sort((a, b) => rank(a) - rank(b) || b.ts - a.ts);
      for (const m of order.slice(0, MARK_LIMITS.card)) el.appendChild(item(rec, m));
      if (order.length > MARK_LIMITS.card) {
        const more = ui.el('div', 'fc-marks-more');
        more.textContent = `+${order.length - MARK_LIMITS.card}`;
        el.appendChild(more);
      }
      cell.box.appendChild(el);
      // Above the badge, inside the cell; in a low cell — below it, where there is more room
      const boxRect = cell.box.getBoundingClientRect();
      const cx = hit.rect.left - boxRect.left + hit.x;
      const cy = hit.rect.top - boxRect.top + hit.y;
      const width = el.offsetWidth || 300;
      const above = cy - R - 12;
      const below = boxRect.height - cy - R - 12;
      el.style.left = `${Math.max(6, Math.min(cx - width / 2, boxRect.width - width - 6))}px`;
      if (above >= 120 || above >= below) el.style.bottom = `${boxRect.height - cy + R + 6}px`;
      else el.style.top = `${cy + R + 6}px`;
      el.style.maxHeight = `${Math.max(60, Math.min(320, Math.max(above, below)))}px`;
      el.addEventListener('pointerenter', () => clearTimeout(hideTimer));
      el.addEventListener('pointerleave', () => {
        if (!card?.pinned) hideSoon();
      });
      card = { el, rec, group, pinned };
    }

    // ---- button and menu
    const button = ui.topButton({
      side: 'right',
      icon: ui.icon('<path d="M5 17V3"/><path d="M5 4h10l-2.500 3L15 10H5"/>'),
      title: T('Event marks'),
      priority: 40,
      onClick: (b) => ui.openPop(b, 'fc-menu fc-marks-menu', fillMenu),
    });
    button.classList.add('fc-marks-btn');
    button.hidden = true;
    // No marks for the symbol — no button; it stays while the marks are switched off, to switch them back on
    function syncButton() {
      const s = settings();
      const rec = recs.get(ctx.active());
      button.hidden = !(s.off || rec?.list.length);
      button.classList.toggle('on', !s.off);
    }
    function applySettings(next) {
      ctx.store.set(normSettings(next));
      refreshAll();
    }
    // The settings changed (here, or the state came from the account): every chart is laid out again
    function refreshAll() {
      saved = null;
      const off = Boolean(settings().off);
      if (off) hideCard();
      for (const rec of live()) {
        rec.version++;
        redraw(rec);
        if (!off) schedule(rec, 0);
      }
      syncButton();
    }
    function fillMenu(box) {
      box.textContent = '';
      const s = settings();
      const hide = hiddenKinds();
      const entry = (label, on, color, toggle) => {
        const b = ui.btn(`fc-mi${on ? ' on' : ''}`, '');
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (color) {
          const dot = ui.el('i', 'fc-marks-dot');
          dot.style.setProperty('--fc-marks-c', color);
          b.appendChild(dot);
        }
        const text = ui.el('span');
        text.textContent = label;
        b.appendChild(text);
        b.addEventListener('click', () => {
          toggle();
          fillMenu(box);
        });
        box.appendChild(b);
        return b;
      };
      entry(T('Event marks'), !s.off, '', () => applySettings({ ...s, off: !s.off }));
      const present = new Set([...(recs.get(ctx.active())?.list || []).map((m) => (kinds.has(m.kind) ? m.kind : '')), ...[...hide].filter((k) => kinds.has(k))]);
      const rows = [...kinds.keys(), ''].filter((k) => present.has(k));
      if (rows.length) box.appendChild(ui.el('div', 'fc-marks-sep'));
      for (const k of rows) {
        // Kinds the host did not describe share one row; they cannot be hidden one by one
        if (!k) continue;
        const b = entry(kindOf(k).label, !hide.has(k), cssColor({ kind: k }), () => {
          const next = hiddenKinds();
          if (next.has(k)) next.delete(k);
          else next.add(k);
          applySettings({ ...settings(), hide: [...next] });
        });
        b.disabled = Boolean(s.off);
      }
    }

    // ---- wiring
    ctx.indicators.register({ name: IND, hidden: true, main: true, params: [], template: TEMPLATE });
    const paneRect = (cell) => cell.chart.getDom?.('candle_pane', 'main')?.getBoundingClientRect?.() || null;
    function hitAt(rec, e) {
      if (!rec.hits.length) return null;
      const rect = paneRect(rec.cell);
      if (!rect) return null;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const reach = e.pointerType === 'mouse' ? R + 3 : R + 10;
      let best = null;
      let dist = Infinity;
      for (const h of rec.hits) {
        const d = Math.hypot(h.x - x, h.y - y);
        if (d <= reach && d < dist) {
          best = h;
          dist = d;
        }
      }
      return best && { ...best, rect };
    }
    const drawing = (cell) => (cell.chart.getOverlays?.() || []).some((o) => o.isDrawing?.());
    ctx.on('cell:create', (cell) => {
      const rec = { cell, keys: new Set(), list: [], ref: '', tf: '', version: 0, timer: 0, hits: [], dataKey: '', groupKey: '', placed: [], groups: [], edge: null };
      recs.set(cell, rec);
      PAINTERS.set(cell.chart, (a) => paint(rec, a));
      // A new candle shifts the range by itself: only a card that follows the pointer goes away with it;
      // a pinned one closes when the user scrolls or zooms — its badge has moved
      cell.chart.subscribeAction?.('onVisibleRangeChange', () => {
        if (card && card.rec === rec && !card.pinned) hideCard(rec);
        if (rec.tf) schedule(rec, 350);
      });
      for (const action of ['onScroll', 'onZoom']) cell.chart.subscribeAction?.(action, () => hideCard(rec));
      const { holder } = cell;
      // Mouse: the card follows the pointer and stays while the pointer is on it
      holder.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || e.buttons) return;
        const hit = hitAt(rec, e);
        holder.classList.toggle('fc-marks-hot', Boolean(hit));
        if (hit) {
          clearTimeout(hideTimer);
          if (!card || card.rec !== rec || card.group !== hit.group) showCard(rec, hit, false);
        } else if (card && card.rec === rec && !card.pinned) hideSoon();
      });
      holder.addEventListener('pointerleave', () => {
        holder.classList.remove('fc-marks-hot');
        if (card && card.rec === rec && !card.pinned) hideSoon();
      });
      // A click or a tap on a badge pins the card; a second one, or a tap elsewhere on the chart, closes it
      let down = null;
      holder.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }), true);
      holder.addEventListener(
        'pointerup',
        (e) => {
          const from = down;
          down = null;
          if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
          const hit = hitAt(rec, e);
          if (!hit || drawing(cell)) return hideCard(rec);
          if (card?.pinned && card.group === hit.group) hideCard();
          else showCard(rec, hit, true);
        },
        true
      );
    });
    // The engine drops every indicator when the core re-applies the list of the chart
    ctx.on('cell:indicators', (cell) => {
      if (recs.has(cell) && !cell.chart.getIndicators?.({ name: IND, paneId: 'candle_pane' })?.length) cell.chart.createIndicator({ name: IND, paneId: 'candle_pane' }, true);
    });
    ctx.on('cell:load', (cell) => {
      const rec = recs.get(cell);
      if (rec) reset(rec);
      syncButton();
    });
    ctx.on('cell:data', (cell, { phase }) => {
      const rec = recs.get(cell);
      if (!rec || phase === 'tick') return;
      if (phase === 'init') {
        rec.ref = cell.st.ref;
        rec.tf = cell.st.tf;
      }
      schedule(rec, phase === 'init' ? 0 : 350);
    });
    ctx.on('cell:look', () => (pal = null));
    ctx.on('cell:dispose', (cell) => {
      const rec = recs.get(cell);
      if (!rec) return;
      clearTimeout(rec.timer);
      hideCard(rec);
      recs.delete(cell);
    });
    for (const name of ['cell:active', 'tab:change', 'sync']) ctx.on(name, syncButton);
    ctx.on('state:load', refreshAll);
    // The replay moment moved (an event of the replay module, when there is one): what is shown may change
    // even on a chart whose candles stayed the same
    ctx.on('replay:change', () => live().forEach(redraw));
    ctx.on('resize', () => hideCard());
    ctx.on('key', (e) => {
      if (e.key === 'Escape') hideCard();
    });
    const onDocPointer = (e) => {
      if (card?.pinned && !card.el.contains(e.target) && !card.rec.cell.holder.contains(e.target)) hideCard();
    };
    document.addEventListener('pointerdown', onDocPointer);
    // The newest window is asked again from time to time: fresh news and newly announced dates
    const tick = setInterval(() => {
      if (!document.hidden) for (const rec of live()) if (rec.tf) load(rec);
    }, 60_000);
    tick.unref?.();
    ctx.on('destroy', () => {
      clearInterval(tick);
      clearTimeout(hideTimer);
      document.removeEventListener('pointerdown', onDocPointer);
      card?.el.remove();
      card = null;
    });

    ctx.expose({
      marks: {
        /** Marks loaded for a chart (the active one by default). */
        list: (cell = ctx.active()) => (recs.get(cell)?.list || []).map((m) => ({ ...m })),
        /** Badges on screen: [{ x, y (viewport px), count, kind, ahead, edge, marks: [id] }]. */
        badges: (cell = ctx.active()) => {
          const rec = recs.get(cell);
          const rect = rec && paneRect(cell);
          return rect ? rec.hits.map((h) => ({ x: rect.left + h.x, y: rect.top + h.y, count: h.group.marks.length, kind: h.group.top.kind, ahead: Boolean(h.group.ahead), edge: Boolean(h.group.edge), marks: h.group.marks.map((m) => m.id) })) : [];
        },
        enabled: () => !settings().off,
        enable: (yes = true) => applySettings({ ...settings(), off: !yes }),
        /** Ask the provider again (and re-run the 'marks:list' filters). */
        refresh: () => {
          cache.clear();
          for (const rec of live()) {
            rec.keys.clear();
            if (rec.tf) schedule(rec, 0);
          }
        },
      },
    });
  },
};
