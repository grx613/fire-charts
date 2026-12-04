// Fire Charts feature: the strategy tester — a strategy written in the formula
// language (script.js, docs/SCRIPT.md, "Strategies") is run over the history of
// the chart, and the result is shown under the charts: a summary (net profit,
// winning trades, profit factor, drawdown, the average trade, "bought and
// held"), the equity curve with its drawdown, and the list of trades — a click
// on a trade takes the chart to it. Entries and exits are marked on the chart
// itself, on every chart of the tab that has a strategy.
//
// A strategy gets on a chart through "My indicators" (features/scripts.js):
// it is an ordinary script indicator there, and this module asks that one what
// stands on a chart — ctx.pipe('scripts:strategies', [], cell). The test
// itself is the pure function backtest() (backtest.js).
//
// History: the test takes the candles the chart has and loads older ones
// through ctx.fetchBars until the datafeed has no more or the cap is reached,
// and says under the result what it was run on: the dates and the number of
// candles. During a bar replay only the candles shown so far are used.
//
// Options (features: { tester: { … } }):
//   bars  — how many candles to test at most (20,000 by default, up to 100,000)
//   chunk — candles per history request (1000)
//   docs  — address of the page with the rules of order filling
//   pineDocs — the same for strategies in Pine Script (they are filled by the rules of that language)
// State (state.x.tester): { open, view } — whether the panel is open and which
// of its three views.
// Events: 'tester:result' ({ cell, id, result }) — a test has been run
// (result — what backtest() returned); 'tester:toggle' (open) — the panel was
// opened or closed.
// Control object: chart.tester.open(view?) / close() / result(cell?) — the last
// result for a chart (the active one by default), null before the first run.
import strings from './tester.i18n.js';
import { backtest, drawdown } from '../backtest.js';

/** Caps: candles in one test, history requests for one chart, candles per request, rows of the trade list shown at once. */
export const TESTER_LIMITS = { bars: 20000, maxBars: 100000, requests: 30, chunk: 1000, rows: 200 };
/** Engine name of the layer that marks the trades on a chart. */
export const TESTER_NAME = 'FCTESTER';
export const TESTER_VIEWS = ['summary', 'equity', 'trades'];
const DOCS_URL = 'https://github.com/grx613/fire-charts/blob/main/docs/SCRIPT.md#how-orders-are-filled';
// A Pine Script strategy is filled by the rules of that language (compat/lib/strategy.js): another page, another line
const PINE_DOCS_URL = 'https://github.com/grx613/fire-charts/blob/main/docs/COMPAT.md#how-orders-are-filled';
// A pane smaller than this gets the marks only: no lines between entry and exit, no texts
const SMALL_PANE = { w: 380, h: 150 };

/** Normalizer of state.x.tester: { open, view }; nothing to keep → undefined. */
export function normTester(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const view = TESTER_VIEWS.includes(raw.view) ? raw.view : 'summary';
  const open = raw.open === true;
  return open || view !== 'summary' ? { open, view } : undefined;
}

/** Index of the bar with exactly this timestamp in an ascending list, or -1. */
export function indexAt(bars, timestamp) {
  let lo = 0;
  let hi = (bars?.length || 0) - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = bars[mid].timestamp;
    if (t === timestamp) return mid;
    if (t < timestamp) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * The candles of a test: the older history (fetched by the module) followed by
 * the candles of the chart, without overlap and no more than `cap` of the
 * latest ones. Both lists are ascending; of two bars with one time the chart's wins.
 */
export function joinBars(older, raw, cap = TESTER_LIMITS.bars) {
  const tail = Array.isArray(raw) ? raw : [];
  const first = tail.length ? tail[0].timestamp : Infinity;
  const head = (Array.isArray(older) ? older : []).filter((b) => b && b.timestamp < first);
  const all = head.length ? head.concat(tail) : tail;
  return all.length > cap ? all.slice(all.length - cap) : all;
}

/** Decimals for a price or an amount of money by its size: 1234.5 → 2, 0.00412 → 6. */
export function digitsFor(value) {
  const a = Math.abs(value);
  if (!(a > 0)) return 2;
  return a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 5 : 8;
}
/** A number for the report: grouped, with a sign when asked. '—' for a value that cannot be told. */
export function formatNumber(value, lang, { digits = 2, sign = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const v = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value;
  let text;
  try {
    text = Math.abs(v).toLocaleString(lang, { minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits });
  } catch {
    text = Math.abs(v).toFixed(digits);
  }
  return `${v < 0 ? '−' : sign && v > 0 ? '+' : ''}${text}`;
}
export const formatPercent = (value, lang, sign = true) => (typeof value === 'number' && Number.isFinite(value) ? `${formatNumber(value, lang, { digits: Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2, sign })}%` : '—');

/**
 * The equity curve as a polyline for a canvas of `width` × `height` pixels:
 * { line, hold, base, min, max, falls } — points [x, y] of the strategy, of
 * "bought and held" (when `holdQty` and the bars are given), the y of the
 * starting capital and, per point, the fall from the peak as a share 0…1.
 * More candles than pixels are thinned to one point a pixel (the last value
 * of the column, so the right end is exact).
 */
export function equityShape(equity, { width, height, capital, bars = null, holdQty = 0, pad = 6 }) {
  const n = Array.isArray(equity) ? equity.length : 0;
  if (!n || !(width > 2 * pad) || !(height > 2 * pad)) return { line: [], hold: [], base: 0, min: 0, max: 0, falls: [] };
  const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(width - 2 * pad))));
  const at = [];
  for (let i = step - 1; i < n; i += step) at.push(i);
  if (at[at.length - 1] !== n - 1) at.push(n - 1);
  const held = holdQty > 0 && Array.isArray(bars) && bars.length === n ? at.map((i) => (Number.isFinite(bars[i]?.close) ? bars[i].close * holdQty : null)) : [];
  let min = capital;
  let max = capital;
  for (const i of at) {
    if (equity[i] < min) min = equity[i];
    if (equity[i] > max) max = equity[i];
  }
  for (const v of held) {
    if (v === null) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || Math.abs(max) || 1;
  const x = (k) => pad + (at.length > 1 ? (k / (at.length - 1)) * (width - 2 * pad) : 0);
  const y = (v) => pad + (1 - (v - min) / span) * (height - 2 * pad);
  let peak = capital;
  const falls = [];
  const line = at.map((i, k) => {
    // The peak is followed over every candle, not only the drawn ones
    for (let j = k ? at[k - 1] + 1 : 0; j <= i; j++) if (equity[j] > peak) peak = equity[j];
    falls.push(peak > 0 ? Math.max(0, (peak - equity[i]) / peak) : 0);
    return [x(k), y(equity[i])];
  });
  return { line, hold: held.map((v, k) => (v === null ? null : [x(k), y(v)])).filter(Boolean), base: y(capital), min, max, falls, at };
}

// chart (engine instance) → what the trade layer draws on it: { trades, open, picked, colors, font }
const layers = new WeakMap();
/** Draws the trades of a test on the price pane: `g` is a canvas 2D context. */
export function drawTrades(g, { trades, open, picked = -1, bars, range, bounding, xAxis, yAxis, colors, font, small = false }) {
  const from = Math.max(0, range.from - 1);
  const to = Math.min(bars.length, range.to + 1);
  if (!(to > from) || !bars.length) return 0;
  const t0 = bars[from].timestamp;
  const t1 = bars[to - 1].timestamp;
  const space = bars.length > 1 ? Math.abs(xAxis.convertToPixel(Math.min(bars.length - 1, from + 1)) - xAxis.convertToPixel(from)) : 10;
  const size = small ? 4 : 6;
  const labels = !small && space >= 5;
  let count = 0;
  let labelEnd = -Infinity;
  const arrow = (x, y, up, color, hollow) => {
    g.beginPath();
    g.moveTo(x, y + (up ? -size : size));
    g.lineTo(x - size, y + (up ? size - 1 : 1 - size));
    g.lineTo(x + size, y + (up ? size - 1 : 1 - size));
    g.closePath();
    if (hollow) {
      g.fillStyle = colors.bg;
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = color;
      g.stroke();
    } else {
      g.fillStyle = color;
      g.fill();
    }
  };
  const one = (t, k, live) => {
    const long = t.side === 'long';
    const a = indexAt(bars, t.entryTime);
    const b = live ? -1 : indexAt(bars, t.exitTime);
    const tone = t.profit > 0 ? colors.up : t.profit < 0 ? colors.down : colors.muted;
    const ax = a >= 0 ? xAxis.convertToPixel(a) : null;
    const bx = b >= 0 ? xAxis.convertToPixel(b) : null;
    // The way from the entry price to the exit price, in the color of the result
    if (!small && ax !== null && (bx !== null || live)) {
      g.beginPath();
      g.setLineDash([3, 3]);
      g.lineWidth = k === picked ? 2 : 1;
      g.strokeStyle = tone;
      g.moveTo(ax, yAxis.convertToPixel(t.entryPrice));
      if (bx !== null) g.lineTo(bx, yAxis.convertToPixel(t.exitPrice));
      else g.lineTo(xAxis.convertToPixel(bars.length - 1), yAxis.convertToPixel(bars[bars.length - 1].close));
      g.stroke();
      g.setLineDash([]);
    }
    if (ax !== null && a >= from && a < to) {
      // A buy — an arrow up under the candle, a sell — an arrow down above it
      const y = long ? yAxis.convertToPixel(bars[a].low) + size + 4 : yAxis.convertToPixel(bars[a].high) - size - 4;
      arrow(ax, y, long, long ? colors.up : colors.down, false);
      if (k === picked) {
        g.beginPath();
        g.lineWidth = 1.5;
        g.strokeStyle = colors.text;
        g.arc(ax, y, size + 4, 0, Math.PI * 2);
        g.stroke();
      }
      count++;
    }
    if (bx !== null && b >= from && b < to) {
      // The exit — a hollow arrow on the other side, with the result of the trade
      const y = long ? yAxis.convertToPixel(bars[b].high) - size - 4 : yAxis.convertToPixel(bars[b].low) + size + 4;
      arrow(bx, y, !long, tone, true);
      if (labels && typeof t.percent === 'number') {
        const text = `${t.percent > 0 ? '+' : t.percent < 0 ? '−' : ''}${Math.abs(t.percent).toFixed(Math.abs(t.percent) >= 10 ? 0 : 1)}%`;
        g.font = `600 11px ${font}`;
        const w = g.measureText(text).width;
        if (bx - w / 2 > labelEnd + 4) {
          labelEnd = bx + w / 2;
          g.fillStyle = tone;
          g.textAlign = 'center';
          g.textBaseline = long ? 'bottom' : 'top';
          g.fillText(text, bx, y + (long ? -size - 2 : size + 2));
        }
      }
      count++;
    }
  };
  // Trades come in the order of time: the first one that ends on the screen or later
  let lo = 0;
  let hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trades[mid].exitTime < t0) lo = mid + 1;
    else hi = mid;
  }
  for (let k = lo; k < trades.length && trades[k].entryTime <= t1; k++) one(trades[k], k, false);
  if (open && open.entryTime <= t1) one(open, trades.length, true);
  return count;
}

const CSS = `
.fc-tester .fc-panel-h { gap: 4px; padding-left: 10px; }
.fc-tester .fc-panel-h > b { flex: 0 1 auto; min-width: 0; }
.fc-tester-name { flex: 0 1 auto; min-width: 0; max-width: 240px; padding: 3px 6px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: none; color: var(--fc-text); font: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fc-tester .fc-panel-h > [hidden], .fc-tester-foot[hidden], .fc-tester-b > [hidden] { display: none; }
.fc-tester-tabs { display: flex; gap: 1px; flex: none; margin-left: 6px; }
.fc-tester-fill { flex: 1 1 auto; }
.fc-tester .fc-panel-b { display: flex; flex-direction: column; overflow: hidden; }
.fc-tester-b { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.fc-tester-msg { margin: auto; padding: 14px 16px; max-width: 560px; color: var(--fc-muted); text-align: center; line-height: 1.5; }
.fc-tester-msg b { display: block; margin-bottom: 4px; color: var(--fc-text); font-weight: 600; overflow-wrap: anywhere; }
.fc-tester-msg.bad b { color: var(--fc-down); }
.fc-tester-ex { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 10px; }
.fc-app .fc-tester-btn { min-height: 30px; padding: 4px 10px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: none; color: var(--fc-text); white-space: nowrap; }
.fc-tester-btn:hover { background: color-mix(in srgb, var(--fc-text) 8%, transparent); }
.fc-app .fc-tester-btn.main { border-color: var(--fc-accent); color: var(--fc-accent); font-weight: 600; }
.fc-tester-lead { flex: none; padding: 8px 12px 0; font-size: 13px; line-height: 1.4; }
.fc-tester-lead b { font-weight: 700; }
.fc-tester-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); flex: none; margin: 8px 12px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); overflow: hidden; }
.fc-tester-cell { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 7px 10px; box-shadow: 1px 0 0 var(--fc-line), 0 1px 0 var(--fc-line); }
.fc-tester-cell span { color: var(--fc-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-tester-cell b { font-size: 15px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.fc-tester-cell i { color: var(--fc-muted); font-size: 11px; font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.fc-tester-up { color: var(--fc-up); }
.fc-tester-down { color: var(--fc-down); }
.fc-tester-eq { position: relative; flex: 1 1 auto; min-height: 120px; margin: 6px 8px 0; }
.fc-tester-eq canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; touch-action: pan-y; }
.fc-tester-tip { position: absolute; left: 8px; top: 2px; padding: 2px 6px; border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-bg) 86%, transparent); color: var(--fc-muted); font-size: 11px; pointer-events: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
.fc-tester-key { display: flex; flex-wrap: wrap; gap: 4px 14px; flex: none; padding: 4px 12px 0; color: var(--fc-muted); font-size: 11px; }
.fc-tester-key span::before { content: ''; display: inline-block; width: 14px; height: 0; margin-right: 5px; border-top: 2px solid var(--fc-accent); vertical-align: middle; }
.fc-tester-key span.fc-tester-hold::before { border-top: 2px dashed var(--fc-muted); }
.fc-tester-key span.fc-tester-fall::before { height: 8px; border: 0; background: color-mix(in srgb, var(--fc-down) 45%, transparent); }
.fc-tester-scroll { flex: none; min-width: 0; }
.fc-tester-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.fc-tester-table th { position: sticky; top: 0; z-index: 1; padding: 6px 8px; background: var(--fc-bg); color: var(--fc-muted); font-size: 11px; font-weight: 600; text-align: right; white-space: nowrap; box-shadow: inset 0 -1px 0 var(--fc-line); }
.fc-tester-table td { padding: 5px 8px; border-bottom: 1px solid color-mix(in srgb, var(--fc-line) 60%, transparent); text-align: right; white-space: nowrap; }
.fc-tester-table th:nth-child(-n+2), .fc-tester-table td:nth-child(-n+2) { text-align: left; }
.fc-tester-table td small { display: block; color: var(--fc-muted); font-size: 11px; }
.fc-tester-table tbody tr { cursor: pointer; }
.fc-tester-table tbody tr:focus-visible { outline: 2px solid var(--fc-accent); outline-offset: -2px; }
.fc-tester-table tbody tr:hover, .fc-tester-table tbody tr.on { background: color-mix(in srgb, var(--fc-accent) 12%, transparent); }
.fc-tester-more { flex: none; margin: 8px auto; }
.fc-tester-foot { flex: none; padding: 5px 12px 6px; border-top: 1px solid var(--fc-line); color: var(--fc-muted); font-size: 11px; line-height: 1.45; }
.fc-tester-foot a { color: var(--fc-accent); }
.fc-tester-pop { width: 260px; padding: 8px; }
.fc-tester-pop label { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 4px; color: var(--fc-muted); font-size: 12px; }
.fc-tester-pop label span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.fc-tester-pop .fc-ip { flex: none; width: 84px; }
.fc-tester-pop .fc-tester-btn { width: 100%; margin-top: 6px; }
@media (max-width: 640px) {
  .fc-tester .fc-panel-h { flex-wrap: wrap; padding: 2px 4px 0 8px; }
  .fc-tester .fc-panel-h > b { display: none; }
  .fc-tester-name { flex: 1 1 0; max-width: none; }
  .fc-tester-fill { display: none; }
  .fc-tester-tabs { order: 9; flex: 1 0 100%; margin: 0 0 2px -4px; }
  .fc-tester .fc-panel-b { display: block; overflow-y: auto; }
  .fc-tester-b { display: block; overflow: visible; }
  .fc-tester-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 6px 8px; }
  .fc-tester-cell b { font-size: 14px; }
  .fc-tester-eq { height: 150px; margin: 4px 4px 0; }
  .fc-tester-msg { padding: 12px 10px; }
  .fc-tester-scroll { overflow-x: auto; }
  .fc-tester-table th, .fc-tester-table td { padding: 5px 6px; }
  .fc-tester-wide, .fc-tester-table th:first-child, .fc-tester-table td:first-child { display: none; }
  .fc-tester-foot { border-top: 0; padding: 6px 8px 8px; }
  .fc-tester-rules { display: none; }
}`;

export default {
  name: 'tester',
  order: 330,
  strings,
  css: CSS,
  state: { norm: normTester },
  setup(ctx) {
    const { T, C, ui } = ctx;
    const cap = Math.max(100, Math.min(TESTER_LIMITS.maxBars, Math.floor(Number(ctx.config.bars)) || TESTER_LIMITS.bars));
    const chunk = Math.max(50, Math.min(5000, Math.floor(Number(ctx.config.chunk)) || TESTER_LIMITS.chunk));
    const docsUrl = typeof ctx.config.docs === 'string' && /^https?:\/\//.test(ctx.config.docs) ? ctx.config.docs : DOCS_URL;
    const pineDocsUrl = typeof ctx.config.pineDocs === 'string' && /^https?:\/\//.test(ctx.config.pineDocs) ? ctx.config.pineDocs : PINE_DOCS_URL;
    const txt = (tag, cls, text) => {
      const n = ui.el(tag, cls);
      n.textContent = String(text ?? '');
      return n;
    };
    const ICON = {
      test: ui.icon('<path d="M3 16h14"/><path d="M4 13l3.500-4 3 2.500L16 5"/><path d="M12.500 5H16v3.500"/>'),
      gear: ui.icons.gear,
      edit: ui.icon('<path d="M4 16l1-4 8.500-8.500 3 3L8 15z"/><path d="M12 5l3 3"/>'),
    };
    const num = (v, o) => formatNumber(v, ctx.lang, o);
    const pct = (v, sign) => formatPercent(v, ctx.lang, sign);
    const toneOf = (v) => (v > 0 ? 'fc-tester-up' : v < 0 ? 'fc-tester-down' : '');
    let palette = null;
    const colors = () => palette || (palette = { up: ctx.theme.color('--fc-up', '#2ebd85'), down: ctx.theme.color('--fc-down', '#f6465d'), muted: ctx.theme.color('--fc-muted', '#8b949e'), text: ctx.theme.color('--fc-text', '#e6edf3'), accent: ctx.theme.color('--fc-accent', '#6c8cff'), line: ctx.theme.color('--fc-line', 'rgba(128,128,128,.3)'), bg: ctx.theme.bg() });
    // Daily candles are dated in UTC, like the chart does; a narrow terminal gets the dates in digits
    const dayFmt = new Intl.DateTimeFormat(ctx.lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const timeFmt = new Intl.DateTimeFormat(ctx.lang, { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
    const dayShort = new Intl.DateTimeFormat(ctx.lang, { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' });
    const timeShort = new Intl.DateTimeFormat(ctx.lang, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const narrow = () => ctx.root.clientWidth > 0 && ctx.root.clientWidth <= 640;
    const when = (ms, tf, short = false) => (typeof ms === 'number' ? (C.isDaily(tf) ? (short ? dayShort : dayFmt) : short ? timeShort : timeFmt).format(new Date(ms)) : '—');

    // ------------------------------------------------------------ state of the panel
    const saved = () => ctx.store.get() || {};
    let view = saved().view || 'summary';
    const remember = () => {
      const next = normTester({ open: panel.shown, view });
      if (JSON.stringify(next) !== JSON.stringify(ctx.store.get())) ctx.store.set(next);
    };

    // ------------------------------------------------------------ tests, one per chart
    // cell → { key, older, anchor, more, requests, loading, job, token, pick, strategies, result, bars, id, picked, rows }
    const recs = new WeakMap();
    const keyOf = (cell) => `${cell.st.ref}|${cell.st.tf}`;
    const recOf = (cell) => {
      let rec = recs.get(cell);
      if (!rec || rec.key !== keyOf(cell)) {
        rec = { key: keyOf(cell), older: [], anchor: null, more: true, requests: 0, loading: false, token: 0, job: null, pick: rec?.pick || null, strategies: [], result: null, bars: [], id: '', picked: -1, rows: TESTER_LIMITS.rows };
        recs.set(cell, rec);
      }
      return rec;
    };
    const strategiesOf = (cell) => ctx.pipe('scripts:strategies', [], cell) || [];
    const chosen = (rec) => rec.strategies.find((s) => s.id === rec.pick) || rec.strategies[0] || null;
    const replaying = (cell) => ctx.pipe('replay:until', null, cell) !== null;

    // Older candles than the chart has, back from its first one
    async function loadHistory(cell, rec) {
      if (rec.loading) return;
      rec.loading = true;
      try {
        for (;;) {
          const raw = cell.raw || [];
          if (!raw.length || rec.key !== keyOf(cell) || !ctx.cells().includes(cell)) return;
          const first = raw[0].timestamp;
          // The chart was loaded again from a later moment: what was fetched may not reach it
          if (rec.anchor === null || first > rec.anchor) {
            rec.older = [];
            rec.anchor = first;
            rec.more = true;
            rec.requests = 0;
          }
          const have = rec.older.filter((b) => b.timestamp < first).length + raw.length;
          if (!rec.more || have >= cap || rec.requests >= TESTER_LIMITS.requests) return;
          const before = rec.older.length ? rec.older[0].timestamp : rec.anchor;
          rec.requests++;
          const got = await ctx.fetchBars(cell.st.ref, cell.st.tf, { before, limit: chunk });
          if (rec.key !== keyOf(cell)) return;
          const bars = got.bars.filter((b) => b && b.timestamp < before);
          if (!bars.length) {
            rec.more = false;
            return;
          }
          rec.older = bars.concat(rec.older);
          rec.more = Boolean(got.more);
          if (cell === ctx.active()) render();
        }
      } catch {
        // No more history than the chart has: the test says what it was run on
        rec.more = false;
      } finally {
        rec.loading = false;
      }
    }

    // Whether there is older history worth asking for: the datafeed has more, the cap is not reached
    const wantsHistory = (cell, rec) => {
      const raw = cell.raw || [];
      if (!raw.length) return false;
      const first = raw[0].timestamp;
      if (rec.anchor === null || first > rec.anchor) return true;
      return rec.more && rec.requests < TESTER_LIMITS.requests && rec.older.filter((b) => b.timestamp < first).length + raw.length < cap;
    };
    // What the test of a chart is run on right now
    const barsOf = (cell, rec) => {
      const all = joinBars(rec.older, cell.raw, cap);
      const shown = ctx.pipe('replay:bars', all, cell);
      return Array.isArray(shown) ? shown : all;
    };
    function compute(cell) {
      const rec = recOf(cell);
      rec.strategies = strategiesOf(cell);
      const show = greet(cell, rec);
      const item = chosen(rec);
      const token = ++rec.token;
      if (!item) {
        rec.result = null;
        rec.bars = [];
        paint(cell);
        if (cell === ctx.active()) render();
        return;
      }
      const run = () => {
        if (token !== rec.token || rec.key !== keyOf(cell) || !ctx.cells().includes(cell)) return;
        const bars = barsOf(cell, rec);
        const before = rec.result?.ok && rec.id === item.id ? rec.result : null;
        // A strategy that reads other symbols gets their bars for these candles from "My indicators"
        rec.result = backtest(item.script, bars, item.values, typeof item.options === 'function' ? item.options(bars) : undefined);
        rec.bars = bars;
        // A test run again on new candles keeps the trade the user has picked and the length of the list
        const same = before && rec.result.ok && rec.picked >= 0 && (before.trades[rec.picked] || before.open)?.entryTime === (rec.result.trades[rec.picked] || rec.result.open)?.entryTime;
        if (!same) rec.picked = -1;
        if (!before) rec.rows = TESTER_LIMITS.rows;
        rec.id = item.id;
        paint(cell);
        if (cell === ctx.active()) render();
        ctx.emit('tester:result', { cell, id: item.id, result: rec.result });
      };
      // The first pass — on what is there; then again with the whole history
      run();
      if (show && !panel.shown) panel.show(true);
      if (rec.job || wantsHistory(cell, rec)) (rec.job || (rec.job = loadHistory(cell, rec).finally(() => (rec.job = null)))).then(() => token === rec.token && run());
    }
    // A test asked for again while one is already waiting runs once (a replay feeds candles ten times a second)
    const timers = new WeakMap();
    const soon = (cell, ms = 250) => {
      if (timers.has(cell) && ms > 0) return;
      clearTimeout(timers.get(cell));
      timers.set(cell, setTimeout(() => {
        timers.delete(cell);
        if (ctx.cells().includes(cell)) compute(cell);
      }, ms));
    };
    // A strategy the user has just put on a chart becomes the one its report shows; true — the
    // chart is the active one and the report should open (once per strategy and chart)
    const greeted = new WeakMap();
    function greet(cell, rec) {
      const seen = greeted.get(cell) || new Set();
      greeted.set(cell, seen);
      const fresh = rec.strategies.filter((s) => s.applied && !seen.has(s.id));
      for (const s of fresh) seen.add(s.id);
      if (!fresh.length) return false;
      rec.pick = fresh[fresh.length - 1].id;
      return cell === ctx.active();
    }
    const computeAll = () => ctx.cells().forEach((cell) => compute(cell));

    // ------------------------------------------------------------ trades on the chart
    ctx.indicators.register({
      name: TESTER_NAME,
      title: T('Strategy tester'),
      main: true,
      hidden: true,
      template: {
        figures: [],
        calc: () => [],
        draw: ({ ctx: g, chart, bounding, xAxis, yAxis }) => {
          const layer = layers.get(chart);
          if (!layer) return true;
          const pane = chart.getSize?.('candle_pane', 'main');
          const small = Boolean(pane) && ((pane.width > 0 && pane.width < SMALL_PANE.w) || (pane.height > 0 && pane.height < SMALL_PANE.h));
          drawTrades(g, { trades: layer.trades, open: layer.open, picked: layer.picked, bars: chart.getDataList(), range: chart.getVisibleRange(), bounding, xAxis, yAxis, colors: layer.colors(), font: layer.font, small });
          return true;
        },
        createTooltipDataSource: () => ({ name: '', calcParamsText: '', legends: [], features: [] }),
      },
    });
    let seq = 0;
    const onChart = (cell) => Boolean(cell.chart.getIndicators?.({ name: TESTER_NAME, paneId: 'candle_pane' })?.length);
    // Puts the trades of the chart's test on its price pane, or takes the layer off
    function paint(cell) {
      const rec = recs.get(cell);
      const res = rec?.result?.ok ? rec.result : null;
      if (!res) {
        if (layers.has(cell.chart)) {
          layers.delete(cell.chart);
          if (onChart(cell)) cell.chart.removeIndicator({ paneId: 'candle_pane', name: TESTER_NAME });
        }
        return;
      }
      layers.set(cell.chart, { trades: res.trades, open: res.open, picked: rec.picked, colors, font: ctx.theme.font });
      if (!onChart(cell)) cell.chart.createIndicator({ name: TESTER_NAME, paneId: 'candle_pane' }, true);
      // New parameters make the engine draw the pane again
      cell.chart.overrideIndicator({ name: TESTER_NAME, paneId: 'candle_pane', calcParams: [++seq] });
    }

    // Brings the chart to a moment of the test: scrolls when the candle is
    // loaded, otherwise asks the chart for older candles the way a scroll to its left edge does
    const jumps = new WeakMap();
    function goTo(cell, timestamp, tries = 0) {
      const list = cell.chart.getDataList();
      if (!list.length || typeof timestamp !== 'number') return;
      if (timestamp < list[0].timestamp) {
        if (tries >= TESTER_LIMITS.requests) return;
        jumps.set(cell, { timestamp, tries: tries + 1 });
        cell.chart.scrollToDataIndex?.(0);
        return;
      }
      jumps.delete(cell);
      let at = 0;
      while (at < list.length - 1 && list[at].timestamp < timestamp) at++;
      const range = cell.chart.getVisibleRange?.();
      const seen = range ? Math.max(10, range.to - range.from) : 60;
      // The candle stands a third of the screen from the right edge
      cell.chart.scrollToDataIndex?.(Math.min(list.length - 1, at + Math.round(seen / 3)));
    }

    // ------------------------------------------------------------ the panel
    const panel = ui.bottomPanel({ title: T('Strategy tester'), height: 286, cls: 'fc-tester' });
    const closeBtn = panel.head.children[panel.head.children.length - 1];
    const nameBox = ui.el('select', 'fc-tester-name');
    nameBox.setAttribute('aria-label', T('Strategy'));
    const tabs = ui.el('div', 'fc-tester-tabs');
    const VIEW_TITLES = { summary: T('Summary'), equity: T('Equity'), trades: T('Trades') };
    const tabBtns = TESTER_VIEWS.map((key) => {
      const b = ui.btn('fc-tf', '', '');
      b.textContent = VIEW_TITLES[key];
      b.addEventListener('click', () => {
        view = key;
        remember();
        render();
      });
      tabs.appendChild(b);
      return b;
    });
    const gearBtn = ui.btn('fc-ib', ICON.gear, T('Parameters'));
    const editBtn = ui.btn('fc-ib', ICON.edit, T('Edit the strategy'));
    panel.head.insertBefore(nameBox, closeBtn);
    panel.head.insertBefore(tabs, closeBtn);
    panel.head.insertBefore(ui.el('span', 'fc-tester-fill'), closeBtn);
    panel.head.insertBefore(gearBtn, closeBtn);
    panel.head.insertBefore(editBtn, closeBtn);
    const body = ui.el('div', 'fc-tester-b');
    const foot = ui.el('div', 'fc-tester-foot');
    panel.box.append(body, foot);

    const openEditor = (target) => ctx.emit('scripts:open', { ...target, retry: () => ctx.emit('scripts:open', target) });
    editBtn.addEventListener('click', () => {
      const rec = ctx.active() && recs.get(ctx.active());
      const item = rec && chosen(rec);
      openEditor(item ? { id: item.id } : {});
    });
    nameBox.addEventListener('change', () => {
      const cell = ctx.active();
      if (!cell) return;
      recOf(cell).pick = nameBox.value;
      compute(cell);
    });
    gearBtn.addEventListener('click', () => {
      const cell = ctx.active();
      const item = cell && chosen(recOf(cell));
      if (!item) return;
      ui.openPop(gearBtn, 'fc-tester-pop', (box) => {
        box.appendChild(txt('div', 'fc-hint', T('Parameters')));
        const values = item.values.slice();
        if (!item.script.inputs.length) box.appendChild(txt('p', 'fc-tester-msg', T('This strategy has no parameters: add input() to the script')));
        item.script.inputs.forEach((inp, k) => {
          const label = ui.el('label');
          const field = ui.el('input', 'fc-ip');
          field.type = 'number';
          if (inp.min !== null && inp.min !== undefined) field.min = String(inp.min);
          if (inp.max !== null && inp.max !== undefined) field.max = String(inp.max);
          field.step = inp.integer ? '1' : String(inp.step || 'any');
          field.value = String(values[k]);
          field.addEventListener('change', () => {
            let v = Number(field.value);
            if (field.value === '' || !Number.isFinite(v)) v = inp.default;
            if (inp.integer) v = Math.round(v);
            v = Math.min(inp.max ?? Infinity, Math.max(inp.min ?? -Infinity, v));
            field.value = String(v);
            values[k] = v;
            // The chart's own indicator and the test are recalculated at once
            ctx.pipe('scripts:params', null, { id: item.id, cell, values: values.slice() });
          });
          label.append(txt('span', '', inp.title || inp.id), field);
          box.appendChild(label);
        });
        const edit = txt('button', 'fc-tester-btn', T('Edit the strategy'));
        edit.type = 'button';
        edit.addEventListener('click', () => {
          ui.closePop();
          openEditor({ id: item.id });
        });
        box.appendChild(edit);
      });
    });

    const message = (title, text, bad = false) => {
      const box = ui.el('div', `fc-tester-msg${bad ? ' bad' : ''}`);
      if (title) box.appendChild(txt('b', '', title));
      if (text) box.appendChild(txt('span', '', text));
      return box;
    };
    const EXAMPLES = [
      ['crossStrategy', T('Moving average cross')],
      ['breakoutStrategy', T('Channel breakout')],
      ['rsiStrategy', T('RSI reversal')],
    ];
    function renderEmpty() {
      const box = message(T('No strategy on this chart'), T('A strategy is a script that places orders. Open an example, press “Apply to chart” — the trades and the report will appear here.'));
      const row = ui.el('div', 'fc-tester-ex');
      for (const [key, title] of EXAMPLES) {
        const b = txt('button', 'fc-tester-btn', title);
        b.type = 'button';
        b.addEventListener('click', () => openEditor({ example: key }));
        row.appendChild(b);
      }
      const own = txt('button', 'fc-tester-btn main', T('Write a strategy'));
      own.type = 'button';
      own.addEventListener('click', () => openEditor({ strategy: true }));
      row.appendChild(own);
      box.appendChild(row);
      return box;
    }

    const tile = (label, value, tone = '', sub = '') => {
      const box = ui.el('div', 'fc-tester-cell');
      box.append(txt('span', '', label), txt('b', tone, value));
      if (sub) box.appendChild(txt('i', '', sub));
      return box;
    };
    function renderSummary(res) {
      const s = res.stats;
      const frag = [];
      const total = s.capital > 0 ? ((s.equity - s.capital) / s.capital) * 100 : null;
      const lead = ui.el('div', 'fc-tester-lead');
      // The headline: the strategy against simply holding, over the same candles and with the same costs
      lead.append(txt('span', '', `${T('Strategy')}: `), txt('b', toneOf(total), pct(total)));
      if (res.hold) lead.append(txt('span', '', ` · ${T('bought and held')}: `), txt('b', toneOf(res.hold.percent), pct(res.hold.percent)));
      frag.push(lead);
      const grid = ui.el('div', 'fc-tester-grid');
      const money = (v, sign = true) => num(v, { digits: digitsFor(s.capital) > 2 ? digitsFor(s.capital) : 2, sign });
      grid.append(
        tile(T('Net profit'), money(s.profit), toneOf(s.profit), pct(s.percent)),
        tile(T('Trades'), String(s.trades), '', s.trades ? `${T('long')} ${s.longs} · ${T('short')} ${s.shorts}` : ''),
        tile(T('Winning trades'), pct(s.winRate, false), '', s.trades ? `${s.wins} / ${s.trades}` : ''),
        tile(T('Profit factor'), s.profitFactor === null ? (s.grossProfit > 0 ? '\u221e' : '—') : num(s.profitFactor, { digits: 2 }), s.profitFactor === null ? '' : s.profitFactor >= 1 ? 'fc-tester-up' : 'fc-tester-down'),
        tile(T('Max drawdown'), s.maxDrawdown > 0 ? money(-s.maxDrawdown) : money(0, false), s.maxDrawdown > 0 ? 'fc-tester-down' : '', s.maxDrawdown > 0 ? pct(-s.maxDrawdownPercent) : ''),
        tile(T('Average trade'), money(s.average), toneOf(s.average), pct(s.averagePercent)),
        tile(T('Best / worst trade'), money(s.best), toneOf(s.best), s.trades ? money(s.worst) : ''),
        tile(T('Commission paid'), money(s.fees, false), '', s.averageBars === null ? '' : `${T('candles in a trade')}: ${num(s.averageBars, { digits: 1 })}`),
        tile(T('Final equity'), money(s.equity, false), '', `${T('from')} ${money(s.capital, false)}`)
      );
      if (res.open) grid.appendChild(tile(T('Open position'), money(res.open.profit), toneOf(res.open.profit), `${res.open.side === 'long' ? T('Long') : T('Short')} · ${pct(res.open.percent)}`));
      frag.push(grid);
      if (!s.trades && !res.open) frag.push(message('', T('The strategy made no trades on these candles.')));
      if (res.halted) frag.push(message('', T('The account was emptied: after that the test placed no orders.'), true));
      else if (res.skipped) frag.push(message('', T('Orders skipped because the equity did not buy a single lot: {n}').replace('{n}', res.skipped)));
      return frag;
    }

    // The equity view keeps its canvas between renders; the shape is rebuilt for the size at hand
    let eq = null;
    function renderEquity(res, rec, cell) {
      const box = ui.el('div', 'fc-tester-eq');
      const canvas = ui.el('canvas');
      const tip = ui.el('div', 'fc-tester-tip');
      box.append(canvas, tip);
      const key = ui.el('div', 'fc-tester-key');
      key.append(txt('span', '', T('Strategy')));
      if (res.hold) key.appendChild(txt('span', 'fc-tester-hold', T('Bought and held')));
      key.appendChild(txt('span', 'fc-tester-fall', T('Drawdown')));
      eq = { box, canvas, tip, res, rec, cell, shape: null, hover: -1 };
      const pick = (e) => {
        const r = canvas.getBoundingClientRect();
        const shape = eq?.shape;
        if (!shape?.line.length) return -1;
        const x = e.clientX - r.left;
        let best = 0;
        for (let k = 1; k < shape.line.length; k++) if (Math.abs(shape.line[k][0] - x) < Math.abs(shape.line[best][0] - x)) best = k;
        return best;
      };
      canvas.addEventListener('pointermove', (e) => {
        if (!eq) return;
        eq.hover = pick(e);
        drawEquity();
      });
      canvas.addEventListener('pointerleave', () => {
        if (!eq) return;
        eq.hover = -1;
        drawEquity();
      });
      canvas.addEventListener('click', (e) => {
        const k = pick(e);
        if (k >= 0 && eq) goTo(cell, rec.bars[eq.shape.at[k]]?.timestamp);
      });
      return [key, box];
    }
    function drawEquity() {
      if (!eq || !eq.canvas.getContext) return;
      const { canvas, res, rec, tip } = eq;
      const w = eq.box.clientWidth;
      const h = eq.box.clientHeight;
      if (!(w > 20) || !(h > 20)) return;
      const ratio = Math.min(3, globalThis.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
        eq.shape = null;
      }
      // The lower fifth is the drawdown, the rest — the curves
      const fallH = Math.max(18, Math.round(h * 0.2));
      const mainH = h - fallH;
      const shape = eq.shape || (eq.shape = equityShape(res.equity, { width: w, height: mainH, capital: res.config.capital, bars: rec.bars, holdQty: res.hold?.qty || 0 }));
      const g = canvas.getContext('2d');
      const c = colors();
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      if (!shape.line.length) return;
      g.lineJoin = 'round';
      // The starting capital
      g.beginPath();
      g.setLineDash([2, 4]);
      g.strokeStyle = c.line;
      g.lineWidth = 1;
      g.moveTo(0, Math.round(shape.base) + 0.5);
      g.lineTo(w, Math.round(shape.base) + 0.5);
      g.stroke();
      const path = (points) => {
        g.beginPath();
        points.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      };
      if (shape.hold.length > 1) {
        path(shape.hold);
        g.setLineDash([4, 3]);
        g.strokeStyle = c.muted;
        g.lineWidth = 1.2;
        g.stroke();
      }
      g.setLineDash([]);
      // The curve of the strategy with a light fill down to the starting capital
      path(shape.line);
      g.strokeStyle = c.accent;
      g.lineWidth = 1.8;
      g.stroke();
      g.lineTo(shape.line[shape.line.length - 1][0], shape.base);
      g.lineTo(shape.line[0][0], shape.base);
      g.closePath();
      g.fillStyle = ctx.theme.alpha(c.accent, 0.12);
      g.fill();
      // The drawdown hangs from the line under the curves
      const worst = Math.max(0.0001, ...shape.falls);
      g.beginPath();
      g.moveTo(shape.line[0][0], mainH);
      shape.falls.forEach((f, k) => g.lineTo(shape.line[k][0], mainH + (f / worst) * (fallH - 4)));
      g.lineTo(shape.line[shape.line.length - 1][0], mainH);
      g.closePath();
      g.fillStyle = ctx.theme.alpha(c.down, 0.4);
      g.fill();
      g.beginPath();
      g.strokeStyle = c.line;
      g.moveTo(0, mainH + 0.5);
      g.lineTo(w, mainH + 0.5);
      g.stroke();
      const k = eq.hover >= 0 ? eq.hover : shape.line.length - 1;
      if (eq.hover >= 0) {
        g.beginPath();
        g.strokeStyle = c.muted;
        g.lineWidth = 1;
        g.moveTo(Math.round(shape.line[k][0]) + 0.5, 0);
        g.lineTo(Math.round(shape.line[k][0]) + 0.5, h);
        g.stroke();
        g.beginPath();
        g.fillStyle = c.accent;
        g.arc(shape.line[k][0], shape.line[k][1], 3.5, 0, Math.PI * 2);
        g.fill();
      }
      // The scale: the highest and the lowest value of the curves at the right edge
      g.font = `11px ${ctx.theme.font}`;
      g.fillStyle = c.muted;
      g.textAlign = 'right';
      g.textBaseline = 'top';
      g.fillText(num(shape.max, { digits: 0 }), w - 4, 2);
      g.textBaseline = 'bottom';
      if (shape.min < shape.max) g.fillText(num(shape.min, { digits: 0 }), w - 4, mainH - 2);
      const i = shape.at[k];
      const money = (v) => num(v, { digits: 2 });
      tip.textContent = `${when(rec.bars[i]?.timestamp, eq.cell.st.tf)} · ${T('equity')} ${money(res.equity[i])} · ${T('drawdown')} ${pct(-shape.falls[k] * 100 || 0, false)}`;
    }

    const REASONS = { signal: T('signal'), stop: T('stop'), target: T('target'), trail: T('trailing stop'), reverse: T('reversal'), liquidation: T('account emptied'), margin: T('margin call'), risk: T('risk rule') };
    function renderTrades(res, rec, cell) {
      if (!res.trades.length && !res.open) return [message('', T('The strategy made no trades on these candles.'))];
      const tf = cell.st.tf;
      const short = narrow();
      const table = ui.el('table', 'fc-tester-table');
      const head = ui.el('tr');
      for (const [title, cls] of [['#', ''], [T('Side'), ''], [T('Entry'), ''], [T('Exit'), ''], [T('Quantity'), 'fc-tester-wide'], [T('Profit'), ''], ['%', ''], [T('Equity'), 'fc-tester-wide']]) head.appendChild(txt('th', cls, title));
      const thead = ui.el('thead');
      thead.appendChild(head);
      const tbody = ui.el('tbody');
      const priceDigits = digitsFor(res.trades[0]?.entryPrice ?? res.open?.entryPrice ?? 1);
      const cell2 = (main, sub, cls = '') => {
        const td = txt('td', cls, main);
        if (sub) td.appendChild(txt('small', '', sub));
        return td;
      };
      const row = (t, k, label) => {
        const tr = ui.el('tr', k === rec.picked ? 'on' : '');
        tr.append(
          txt('td', '', label),
          txt('td', t.side === 'long' ? 'fc-tester-up' : 'fc-tester-down', t.side === 'long' ? T('Long') : T('Short')),
          cell2(num(t.entryPrice, { digits: priceDigits }), when(t.entryTime, tf, short)),
          t.exitTime === undefined ? cell2(T('open'), '') : cell2(num(t.exitPrice, { digits: priceDigits }), `${when(t.exitTime, tf, short)} · ${REASONS[t.reason] || t.reason}`),
          txt('td', 'fc-tester-wide', num(t.qty, { digits: t.qty >= 100 ? 2 : 4 })),
          txt('td', toneOf(t.profit), num(t.profit, { digits: 2, sign: true })),
          txt('td', toneOf(t.percent), pct(t.percent)),
          txt('td', 'fc-tester-wide', t.equity === undefined ? '' : num(t.equity, { digits: 2 }))
        );
        const pick = () => {
          rec.picked = k;
          paint(cell);
          for (const other of tbody.children) other.classList.remove('on');
          tr.classList.add('on');
          goTo(cell, t.entryTime);
        };
        tr.addEventListener('click', pick);
        // From the keyboard too: Tab to a trade, Enter takes the chart to it
        tr.tabIndex = 0;
        tr.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          pick();
        });
        return tr;
      };
      // The latest trades first; the open position on top
      if (res.open) tbody.appendChild(row(res.open, res.trades.length, '·'));
      const from = Math.max(0, res.trades.length - rec.rows);
      for (let k = res.trades.length - 1; k >= from; k--) tbody.appendChild(row(res.trades[k], k, String(k + 1)));
      table.append(thead, tbody);
      // A wide table scrolls inside its own box, not the whole panel
      const scroll = ui.el('div', 'fc-tester-scroll');
      scroll.appendChild(table);
      const out = [scroll];
      if (from > 0) {
        const more = txt('button', 'fc-tester-btn fc-tester-more', `${T('Show earlier trades')} (${from})`);
        more.type = 'button';
        more.addEventListener('click', () => {
          rec.rows += TESTER_LIMITS.rows * 5;
          render();
        });
        out.push(more);
      }
      return out;
    }

    function renderFoot(res, rec, cell) {
      foot.textContent = '';
      if (!res?.ok) {
        foot.hidden = true;
        return;
      }
      foot.hidden = false;
      const tf = cell.st.tf;
      let range = T('Tested from {from} to {to}, {n} candles').replace('{from}', when(res.range.from, tf)).replace('{to}', when(res.range.to, tf)).replace('{n}', num(res.range.bars, { digits: 0 }));
      if (replaying(cell)) range += ` · ${T('replay: only the candles shown so far')}`;
      else if (rec.loading) range += ` · ${T('loading older candles…')}`;
      else if (rec.more && rec.bars.length >= cap) range += ` · ${T('the latest {n} candles: the limit of one test').replace('{n}', num(cap, { digits: 0 }))}`;
      else if (!rec.more) range += ` · ${T('all the history there is for this interval')}`;
      foot.appendChild(txt('div', '', range));
      const pine = res.config?.rules === 'pine';
      const rules = txt('div', 'fc-tester-rules', `${pine ? T('Pine Script rules: a market order is filled at the open of the next candle; inside a candle the price goes first to the extreme nearer to the open.') : T('An order is filled on the candle after the signal. If a stop and a target are both within one candle, the stop is counted.')} `);
      const link = txt('a', '', T('The rules of the test'));
      link.href = pine ? pineDocsUrl : docsUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      rules.appendChild(link);
      foot.append(rules, txt('div', '', T('A test on history does not promise the same result in the future. This is not investment advice.')));
    }

    let shownFor = '';
    function render() {
      if (!panel.shown) return;
      const cell = ctx.active();
      eq = null;
      // The same report drawn again (new candles came) stays where the user has scrolled it
      const scrolled = [body.scrollTop, panel.box.scrollTop];
      body.textContent = '';
      tabBtns.forEach((b, k) => b.classList.toggle('on', TESTER_VIEWS[k] === view));
      const rec = cell ? recOf(cell) : null;
      // A chart whose test has not run yet (another tab was opened): its strategies are known already
      if (rec && !rec.result && !rec.strategies.length) rec.strategies = strategiesOf(cell);
      const item = rec ? chosen(rec) : null;
      // The names of the strategies are the user's text: options are filled as text
      nameBox.textContent = '';
      for (const s of rec?.strategies || []) {
        const o = txt('option', '', s.title);
        o.value = s.id;
        o.selected = Boolean(item) && s.id === item.id;
        nameBox.appendChild(o);
      }
      nameBox.hidden = !item;
      nameBox.disabled = (rec?.strategies.length || 0) < 2;
      tabs.hidden = !item;
      gearBtn.hidden = !item;
      editBtn.hidden = !item;
      const res = rec?.result;
      if (!item) {
        body.appendChild(renderEmpty());
        renderFoot(null);
        return;
      }
      if (!res) {
        body.appendChild(message('', T('Calculating…')));
        renderFoot(null);
        return;
      }
      if (!res.ok) {
        const err = res.errors?.[0];
        const text = res.why === 'empty' ? T('No candles to test on yet.') : err ? item.explain?.(err) || err.message : T('The strategy could not be calculated on these candles.');
        body.appendChild(message(res.why === 'empty' ? '' : T('The strategy has an error'), text, res.why !== 'empty'));
        renderFoot(null);
        return;
      }
      const parts = view === 'trades' ? renderTrades(res, rec, cell) : view === 'equity' ? renderEquity(res, rec, cell) : renderSummary(res);
      for (const p of parts) body.appendChild(p);
      renderFoot(res, rec, cell);
      if (view === 'equity') drawEquity();
      const now = `${rec.key}|${item.id}|${view}`;
      // (on a phone the whole panel scrolls, on a wide screen — the report inside it)
      if (now === shownFor) {
        if (scrolled[0] > 0) body.scrollTop = scrolled[0];
        if (scrolled[1] > 0) panel.box.scrollTop = scrolled[1];
      }
      shownFor = now;
    }

    const button = ui.topButton({ icon: ICON.test, title: T('Strategy tester'), priority: 20, onClick: () => panel.toggle() });
    panel.onToggle = (open) => {
      button.classList.toggle('on', open);
      remember();
      // The host may give the terminal more room while the report is open
      ctx.emit('tester:toggle', open);
      if (open) {
        const cell = ctx.active();
        if (cell && !recs.get(cell)?.result) compute(cell);
        render();
      }
    };

    // ------------------------------------------------------------ what makes a test run again
    ctx.on('cell:create', (cell) => layers.delete(cell.chart));
    ctx.on('cell:ready', (cell) => compute(cell));
    ctx.on('cell:indicators', (cell) => {
      // The engine took every indicator off: the trade layer goes back, and the set of strategies may be another one
      const rec = recs.get(cell);
      const had = (rec?.strategies || []).map((s) => s.id).join();
      if (strategiesOf(cell).map((s) => s.id).join() !== had) soon(cell, 0);
      else paint(cell);
    });
    ctx.on('cell:data', (cell, { phase }) => {
      const jump = jumps.get(cell);
      if (phase === 'history' && jump) goTo(cell, jump.timestamp, jump.tries);
      // New candles change the test; older ones the test has loaded itself
      if (phase === 'tick' && recs.get(cell)?.strategies.length) soon(cell, 400);
    });
    ctx.on('cell:active', () => render());
    ctx.on('tab:change', () => render());
    ctx.on('cell:dispose', (cell) => {
      clearTimeout(timers.get(cell));
      timers.delete(cell);
      layers.delete(cell.chart);
    });
    ctx.on('scripts:strategy', (cell) => soon(cell, 0));
    ctx.on('scripts:apply', ({ cell }) => cell && soon(cell, 0));
    ctx.on('scripts:change', () => computeAll());
    // The bars of other symbols a strategy reads came or changed
    ctx.on('scripts:data', ({ cell } = {}) => cell && recs.get(cell)?.strategies.length && soon(cell, 300));
    ctx.on('replay:change', () => ctx.cells().forEach((cell) => recs.get(cell)?.strategies.length && soon(cell, 300)));
    ctx.on('theme', () => {
      palette = null;
      ctx.cells().forEach(paint);
      if (view === 'equity') drawEquity();
    });
    ctx.on('resize', () => {
      if (panel.shown && view === 'equity') drawEquity();
    });
    ctx.on('state:load', () => {
      view = saved().view || 'summary';
      panel.show(saved().open === true);
      computeAll();
    });
    ctx.on('destroy', () => ctx.cells().forEach((cell) => clearTimeout(timers.get(cell))));
    // Another module asks for the report (the signals of an indicator: "Check on history")
    ctx.on('tester:show', () => {
      panel.show(true);
      remember();
      render();
    });

    // A shared chart with the report open is opened with the report
    ctx.filter('share:payload', (payload, cell) => (panel.shown && cell && strategiesOf(cell).length ? { ...payload, x: { ...payload.x, [ctx.name]: { open: true, view } } } : undefined));

    ctx.expose({
      tester: {
        /** Opens the panel, on one of its views ('summary', 'equity', 'trades') when given. */
        open: (name) => {
          if (TESTER_VIEWS.includes(name)) view = name;
          panel.show(true);
          remember();
          render();
        },
        close: () => panel.show(false),
        /** The last result of a chart's test (what backtest() returned), or null. */
        result: (cell = ctx.active()) => (cell && recs.get(cell)?.result) || null,
      },
    });

    // Set up late (the module loads on demand): the charts are there already
    ctx.cells().forEach((cell) => {
      if (cell.raw?.length) compute(cell);
    });
    if (saved().open === true) panel.show(true);
  },
};
