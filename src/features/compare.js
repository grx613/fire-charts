// Fire Charts feature: symbol comparison. The "Compare" button adds up to five
// other symbols to the price chart as lines. While a chart has comparisons its
// price scale is in percent of the first visible candle: every series starts
// from the same point on the left and is rebased as the chart is scrolled or
// zoomed. Removing the last comparison brings the saved scale back.
//
// Data comes from the same datafeed as the main candles (ctx.fetchBars) on the
// interval of the chart, is loaded further back as the chart is scrolled left
// and refreshed together with the main series. The lines are drawn only on the
// candles the chart has, so whatever trims the main series (a replay module
// cutting the future off) trims the comparisons at the same candle.
//
// State: cell.x.compare = { list: [{ ref, c, off? }] } — symbol, color slot and
// the "hidden" flag. Host API: chart.compare.list() / add(ref) / remove(ref) /
// toggle(ref) for the active chart; event 'compare:change' ({ ref, list }).
import strings from './compare.i18n.js';

const NAME = 'compare';
/** The most comparison symbols on one chart. */
export const MAX_SERIES = 5;
/** Line colors by slot; a symbol keeps its slot while it is on the chart. */
export const COLORS = ['#f5a524', '#a16ee8', '#19c3c0', '#e5488d', '#3b9eff'];
const IND = 'FCCOMPARE'; // engine indicator that draws one comparison line
const AXIS = 'fcCompare'; // engine price axis: percent of the first visible candle
const PANE = 'candle_pane';
const HIDE_ID = 'fcCompareHide';
const REMOVE_ID = 'fcCompareRemove';
const FIRST_CHUNK = 700;
const HISTORY_CHUNK = 1000;
const TAIL_CHUNK = 20;
const MAX_BARS = 30_000; // per comparison symbol
const BACK_STEPS = 8; // history requests in a row for one symbol
const TAG = 16; // height of the value mark at the right edge, px
const DAY = 86_400_000;
// 12×12 icons of the legend row
const EYE_PATH = 'M1 6 C3 2.6 9 2.6 11 6 C9 9.4 3 9.4 1 6 Z M6 4.5 A1.5 1.5 0 1 0 6 7.5 A1.5 1.5 0 1 0 6 4.5';
const EYE_OFF_PATH = `${EYE_PATH} M2 10.5 L10 1.5`;
const X_PATH = 'M3 3 L9 9 M9 3 L3 9';

// ---------------------------------------------------------------- pure math
// Exported by name and tested directly (the file does nothing at import time).

/**
 * The calendar bucket a candle belongs to. Daily and longer candles of two
 * markets rarely carry the same timestamp (another first trading day of the
 * week, a holiday), so they are matched by UTC day, ISO week (its Monday) or
 * month; intraday candles — by their own time.
 */
export function bucketOf(timestamp, tf) {
  if (tf === '1d') return Math.floor(timestamp / DAY) * DAY;
  if (tf === '1w') {
    const day = Math.floor(timestamp / DAY);
    return (day - ((((day + 3) % 7) + 7) % 7)) * DAY; // 1970-01-01 was a Thursday
  }
  if (tf === '1mo') {
    const d = new Date(timestamp);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  return timestamp;
}

/**
 * Comparison closes on the time grid of the main series: for every main
 * candle — the close of the latest comparison candle that started no later
 * (same bucket or earlier). A market that was closed keeps its last value
 * (no gaps), nothing is shifted and nothing from a later candle is used;
 * before the first comparison candle the value is null.
 *   times — timestamps of the main candles, oldest first
 *   bars  — comparison candles { timestamp, close }, oldest first
 */
export function alignSeries(times, bars, tf) {
  const out = new Array(times.length).fill(null);
  let j = 0;
  let last = null;
  for (let i = 0; i < times.length; i++) {
    const key = bucketOf(times[i], tf);
    while (j < bars.length && bucketOf(bars[j].timestamp, tf) <= key) {
      if (Number.isFinite(bars[j].close)) last = bars[j].close;
      j++;
    }
    out[i] = last;
  }
  return out;
}

/** The zero point of a line: the first candle of [from, to) that has a non-zero value, or -1. */
export function baseIndex(values, from, to) {
  for (let i = Math.max(0, from); i < Math.min(to, values.length); i++) if (Number.isFinite(values[i]) && values[i] !== 0) return i;
  return -1;
}

/** Change of values[i] against values[base], percent; null when there is no value. */
export function percentAt(values, base, i) {
  const b = values[base];
  const v = values[i];
  if (base < 0 || !Number.isFinite(b) || b === 0 || !Number.isFinite(v)) return null;
  return ((v - b) / Math.abs(b)) * 100;
}

/** What a line needs of the price axis in the window [from, to): { base, min, max } in percent, or null. */
export function percentSpan(values, from, to) {
  const base = baseIndex(values, from, to);
  if (base < 0) return null;
  let min = 0;
  let max = 0;
  for (let i = base; i < Math.min(to, values.length); i++) {
    const p = percentAt(values, base, i);
    if (p === null) continue;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return { base, min, max };
}

/**
 * The candles on screen as [from, to) of a series of `count` candles. The
 * engine reports two windows: from/to always spans a screenful of candles and
 * slides off the left edge when there is free space after the last candle;
 * realFrom/realTo is what is really on screen (and may run past the data).
 */
export function visibleWindow(range, count) {
  const from = Math.max(0, Math.min(count - 1, Math.round(range?.realFrom ?? range?.from ?? 0)));
  const to = Math.max(from, Math.min(count, Math.round(range?.realTo ?? range?.to ?? count)));
  return { from, to };
}

/** Percent to price and back on a chart whose zero is the close of the first visible candle. */
export const priceOf = (base, percent) => base + (Math.abs(base) * percent) / 100;
export const percentOf = (base, price) => ((price - base) / Math.abs(base)) * 100;

/** '+3.25%', '−0.40%', '0.00%'. */
export function formatPercent(p) {
  if (!Number.isFinite(p)) return '—';
  const text = Math.abs(p).toFixed(2);
  return `${Number(text) === 0 ? '' : p > 0 ? '+' : '−'}${text}%`;
}

/** Candles of the datafeed → what a comparison keeps: time and close, oldest first, no repeats. */
export function slimBars(bars) {
  const out = [];
  for (const b of Array.isArray(bars) ? bars : []) {
    if (!b || !Number.isFinite(b.timestamp) || !Number.isFinite(b.close)) continue;
    if (out.length && b.timestamp <= out[out.length - 1].timestamp) continue;
    out.push({ timestamp: b.timestamp, close: b.close });
  }
  return out;
}

/** Two candle lists as one, oldest first; a candle of `fresh` replaces the stored one with the same time. */
export function mergeBars(have, fresh) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < have.length || j < fresh.length) {
    const a = have[i];
    const b = fresh[j];
    if (b === undefined || (a !== undefined && a.timestamp < b.timestamp)) {
      out.push(a);
      i++;
    } else {
      out.push(b);
      j++;
      if (a !== undefined && a.timestamp === b.timestamp) i++;
    }
  }
  return out;
}

/** Black or white — whichever reads better on the color. */
export function inkOn(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150 ? '#000' : '#fff';
}

/**
 * The stored list of comparisons, cleaned: up to MAX_SERIES symbols, each a
 * valid reference and only once, each with its own color slot. Returns
 * undefined when nothing is left.
 */
export function normCompare(raw, okRef = (ref) => typeof ref === 'string' && ref.length > 0) {
  const items = [];
  for (const x of Array.isArray(raw?.list) ? raw.list : []) {
    if (items.length >= MAX_SERIES) break;
    const ref = x?.ref;
    if (!okRef(ref) || items.some((y) => y.ref === ref)) continue;
    items.push({ ref, c: Number.isInteger(x.c) && x.c >= 0 && x.c < MAX_SERIES ? x.c : -1, off: Boolean(x.off) });
  }
  const taken = new Set();
  for (const it of items) {
    if (it.c >= 0 && !taken.has(it.c)) taken.add(it.c);
    else it.c = -1;
  }
  for (const it of items) {
    if (it.c >= 0) continue;
    it.c = COLORS.findIndex((_, k) => !taken.has(k));
    taken.add(it.c);
  }
  return items.length ? { list: items.map((it) => (it.off ? { ref: it.ref, c: it.c, off: 1 } : { ref: it.ref, c: it.c })) } : undefined;
}

/** Comparison closes as extra CSV columns next to the candles of the chart. */
export function csvColumns(bars, tf, series) {
  const times = bars.map((b) => b.timestamp);
  return series.map((s) => ({ name: s.name, values: alignSeries(times, s.bars, tf) }));
}

// ---------------------------------------------------------------- engine side
// The indicator and the axis are registered in the engine once and serve every
// terminal on the page, so they find their chart through this map and keep
// nothing in closures.
const byChart = new WeakMap(); // engine chart → runtime of the cell
const idOf = (c) => `fc_compare_${c}`;
const shortRef = (ref) => (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref);
const nameOf = (s) => s.info?.sym || shortRef(s.ref);

// The candles on screen. The engine's window starts a candle before the left
// edge; the zero point of the chart is the first candle whose middle is on screen
function windowOf(chart, count) {
  const w = visibleWindow(chart.getVisibleRange(), count);
  while (w.from < w.to - 1 && chart.convertToPixel({ dataIndex: w.from }).x < 0) w.from++;
  return w;
}
// Aligned closes of one comparison on the candles the chart has now
function valuesOf(rt, s, bars) {
  // A chart held at a past moment (a bar replay) may have an open candle at its end: a comparison candle of
  // the same period that is not complete yet carries a close from the future, so only complete ones are used
  const until = rt.until ? rt.until() : null;
  const key = `${bars.length}|${bars[0]?.timestamp}|${bars[bars.length - 1]?.timestamp}|${rt.tf}|${s.ver}|${until}`;
  if (s.cache?.key !== key) s.cache = { key, values: alignSeries(bars.map((b) => b.timestamp), until === null ? s.bars : rt.shown(s.bars), rt.tf) };
  return s.cache.values;
}
// What is on screen for one comparison: values, the visible window and both zero points
function viewOf(rt, item, chart) {
  const s = rt.series.get(item.ref);
  if (!s || s.state !== 'ok') return null;
  const bars = chart.getDataList();
  const now = windowOf(chart, bars.length);
  // The zero candle is the one the price axis was built from: the engine may
  // move the window by a candle after that (the axis got wider), and a line
  // drawn from another candle would not match the percent on the axis
  const z = rt.zero;
  const from = z && bars[z.i]?.timestamp === z.t && z.i < now.to ? z.i : now.from;
  const to = now.to;
  const main = bars[from]?.close;
  if (!Number.isFinite(main) || main === 0) return null;
  const values = valuesOf(rt, s, bars);
  return { values, from, to, main, base: baseIndex(values, from, to), last: bars.length - 1 };
}
const itemOf = (rt, indicator) => rt.list().find((x) => x.c === indicator.extendData?.c);

// Value marks of the visible lines at the right edge, where the price axis
// would have them: [{ c, percent, y }], y — the middle of the mark or null when
// there is no room. They go through the board shared by all modules
// (ctx.labels), so the marks do not cover each other or the labels of others.
function tagsOf(rt, chart, yAxis, height) {
  const tags = [];
  for (const item of rt.list()) {
    const view = item.off ? null : viewOf(rt, item, chart);
    if (!view || view.base < 0) continue;
    const percent = percentAt(view.values, view.base, Math.min(view.to, view.values.length) - 1);
    if (percent !== null) tags.push({ c: item.c, percent, value: priceOf(view.main, percent) });
  }
  const toPixel = (value) => yAxis.convertToPixel(value);
  const spots = rt.labels ? rt.labels.place(rt.cell, tags.map((t) => ({ value: t.value, size: TAG, weight: 50 })), { toPixel, min: 0, max: height, gap: 2 }) : tags.map((t) => Math.max(TAG / 2, Math.min(height - TAG / 2, toPixel(t.value))));
  return tags.map((t, i) => ({ c: t.c, percent: t.percent, y: spots[i] ?? null }));
}

function drawLine({ ctx: g, chart, indicator, bounding, xAxis, yAxis }) {
  const rt = byChart.get(chart);
  const item = rt && itemOf(rt, indicator);
  if (!item) return true;
  // Every line reports the marks of the whole chart: the board keeps the latest list of the module
  const tag = tagsOf(rt, chart, yAxis, bounding.height).find((t) => t.c === item.c);
  const view = item.off ? null : viewOf(rt, item, chart);
  if (!view || view.base < 0) return true;
  const color = COLORS[item.c];
  const { values, to, main, base } = view;
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.lineJoin = 'round';
  g.setLineDash([]);
  g.beginPath();
  let pen = false;
  // One candle before the zero point as well: the line runs to the left edge
  for (let i = Math.max(0, base - 1); i < Math.min(to, values.length); i++) {
    const p = percentAt(values, base, i);
    if (p === null) continue;
    const y = yAxis.convertToPixel(priceOf(main, p));
    if (pen) g.lineTo(xAxis.convertToPixel(i), y);
    else g.moveTo(xAxis.convertToPixel(i), y);
    pen = true;
  }
  g.stroke();
  if (!tag || tag.y === null) return true;
  const text = formatPercent(tag.percent);
  g.font = `11px ${rt.theme.font}`;
  const w = Math.ceil(g.measureText(text).width) + 8;
  const top = tag.y - TAG / 2;
  g.fillStyle = color;
  g.fillRect(bounding.width - w, top, w, TAG);
  g.fillStyle = inkOn(color);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(text, bounding.width - w + 4, top + TAG / 2 + 0.5);
  return true;
}

/** A price pane smaller than this (px) gets the one-row legend: rows of five comparisons would cover its candles. */
export const COMPACT_PANE = { w: 420, h: 200 };
/** Whether a price pane of this size takes the one-row legend. */
export const compactLegend = (size) => Boolean(size) && ((size.width > 0 && size.width < COMPACT_PANE.w) || (size.height > 0 && size.height < COMPACT_PANE.h));

// One row of the chart legend: the symbol, its change at the candle under the
// crosshair (or at the last one) and the "hide" and "remove" icons.
// On a small price pane (a chart of a many-chart layout, a low chart with
// indicator panes) all comparisons share one row — short names and changes,
// no icons: hiding and removing stay in the menu of the "Compare" button
function legendOf({ chart, indicator, crosshair }) {
  const rt = byChart.get(chart);
  const item = rt && itemOf(rt, indicator);
  if (!item) return { name: '', calcParamsText: '', legends: [], features: [] };
  const look = rt.look || (rt.look = lookOf(rt));
  const entry = (it, short) => {
    const s = rt.series.get(it.ref);
    const title = `${s ? nameOf(s) : shortRef(it.ref)} `;
    let text = '…';
    let color = COLORS[it.c];
    if (it.off) {
      text = short ? '×' : `(${rt.T('hidden')})`;
      color = look.muted;
    } else if (s?.state === 'nodata') text = short ? '—' : `— ${rt.T('No data for this interval')}`;
    else if (s?.state === 'missing') text = short ? '—' : `— ${rt.T('No data for this symbol')}`;
    else if (s?.state === 'error') text = short ? '—' : `— ${rt.T('Could not load')}`;
    else if (s?.state === 'ok') {
      const view = viewOf(rt, it, chart);
      const at = Number.isInteger(crosshair?.dataIndex) ? Math.max(0, Math.min(crosshair.dataIndex, view ? view.last : 0)) : view ? view.last : 0;
      text = view ? formatPercent(percentAt(view.values, view.base, at)) : '—';
    }
    return { title: { text: title, color }, value: { text: short ? `${text}  ` : text, color } };
  };
  if (compactLegend(chart.getSize?.('candle_pane', 'main'))) {
    const all = rt.list();
    // The first comparison carries the row for all of them
    return { name: '', calcParamsText: '', legends: all[0] === item ? all.map((it) => entry(it, true)) : [], features: [] };
  }
  return { name: '', calcParamsText: '', legends: [entry(item, false)], features: item.off ? look.featuresOff : look.features };
}
// Legend icons in the style of the indicator icons of the terminal
function lookOf(rt) {
  const tip = rt.theme.styles(rt.cell.st.type).indicator.tooltip;
  const like = tip.features[tip.features.length - 1];
  const feature = (id, path) => ({ ...like, id, content: { ...like.content, path } });
  return { muted: tip.title.color, features: [feature(HIDE_ID, EYE_PATH), feature(REMOVE_ID, X_PATH)], featuresOff: [feature(HIDE_ID, EYE_OFF_PATH), feature(REMOVE_ID, X_PATH)] };
}

// The percent axis of the engine, made wide enough for the comparison lines
function createRange({ chart, defaultRange }) {
  const bars = chart.getDataList();
  const { from, to } = windowOf(chart, bars.length);
  const base = bars[from]?.close;
  if (!Number.isFinite(base) || base === 0) return defaultRange;
  let lo = defaultRange.from;
  let hi = defaultRange.to;
  const rt = byChart.get(chart);
  if (rt) rt.zero = { i: from, t: bars[from].timestamp };
  for (const item of rt ? rt.list() : []) {
    const s = rt.series.get(item.ref);
    if (item.off || !s || s.state !== 'ok') continue;
    const span = percentSpan(valuesOf(rt, s, bars), from, to);
    if (!span) continue;
    lo = Math.min(lo, priceOf(base, span.min));
    hi = Math.max(hi, priceOf(base, span.max));
  }
  const realFrom = percentOf(base, lo);
  const realTo = percentOf(base, hi);
  return { from: lo, to: hi, range: hi - lo, realFrom, realTo, realRange: realTo - realFrom, displayFrom: realFrom, displayTo: realTo, displayRange: realTo - realFrom };
}

function registerEngine(K) {
  K.registerIndicator({ name: IND, shortName: '', series: 'price', precision: 2, figures: [], calc: (bars) => bars.map(() => ({})), draw: drawLine, createTooltipDataSource: legendOf });
  // An engine without custom axes keeps its own percent axis: the lines are right, only the range ignores them
  if (typeof K.registerYAxis !== 'function') return false;
  K.registerYAxis({
    name: AXIS,
    minSpan: () => 0.01,
    displayValueToText: (value) => `${Number(value).toFixed(2)}%`,
    valueToRealValue: (value, { range }) => (range.range === 0 ? range.realFrom : ((value - range.from) / range.range) * range.realRange + range.realFrom),
    realValueToValue: (value, { range }) => (range.realRange === 0 ? range.from : ((value - range.realFrom) / range.realRange) * range.range + range.from),
    createRange,
  });
  return true;
}

// ---------------------------------------------------------------- the module
export default {
  name: NAME,
  order: 200,
  strings,
  css: [
    '.fc-compare-btn.on { color: var(--fc-accent); }',
    '.fc-compare-list { display: flex; flex-direction: column; flex: none; gap: 2px; margin-bottom: 6px; padding-bottom: 6px; border-bottom: 1px solid var(--fc-line); }',
    '.fc-compare-list[hidden] { display: none; }',
    '.fc-compare-row { display: flex; align-items: center; gap: 8px; min-width: 0; padding-left: 8px; }',
    '.fc-compare-dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--fc-compare-c, var(--fc-accent)); }',
    '.fc-compare-row b { flex: none; font-weight: 700; }',
    '.fc-compare-row span { flex: 1 1 auto; min-width: 0; color: var(--fc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    '.fc-compare-row.off b { color: var(--fc-muted); text-decoration: line-through; }',
    '.fc-compare-row.off .fc-compare-dot { opacity: .35; }',
    '.fc-compare-note { flex: none; padding: 2px 8px 4px; color: var(--fc-muted); font-size: 12px; }',
  ].join('\n'),
  state: { cell: (raw, h) => normCompare(raw, h.okRef) },
  setup(ctx) {
    const { T, ui } = ctx;
    const ownAxis = registerEngine(ctx.K);
    const listOf = (cell) => (cell ? ctx.store.cell(cell)?.list : null) || [];
    const has = (cell) => listOf(cell).length > 0;
    const rtOf = (cell) => byChart.get(cell.chart);
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

    // Redraw one line and its legend row; the engine lays the price axis out again
    const touch = (rt, item) => {
      if (!rt.dead) rt.cell.chart.overrideIndicator({ id: idOf(item.c), paneId: PANE, extendData: { c: item.c, v: ++rt.tick } });
    };
    const touchRef = (rt, ref) => {
      const item = rt.list().find((x) => x.ref === ref);
      if (item) touch(rt, item);
    };
    const mount = (cell, item) => cell.chart.createIndicator({ name: IND, id: idOf(item.c), paneId: PANE, extendData: { c: item.c, v: 0 } }, true);

    // ------------------------------------------------------------ data
    // One comparison of one chart: { ref, info, bars, more, state, ver, job }.
    // Requests of a symbol go one after another (job); a result that arrives
    // after the chart moved on (another interval, the symbol removed, the chart
    // gone) is dropped.
    const seriesOf = (rt, ref) => {
      if (!rt.series.has(ref)) rt.series.set(ref, { ref, info: null, bars: [], more: false, state: 'loading', ver: 0, job: Promise.resolve(), cache: null });
      return rt.series.get(ref);
    };
    const run = (rt, s, work) => {
      const alive = () => !rt.dead && rt.series.get(s.ref) === s;
      s.job = s.job.then(() => (alive() ? work(alive) : null)).catch((e) => ctx.opts.onError?.(e, `feature ${NAME}`));
      return s.job;
    };
    const settle = (rt, s, state) => {
      s.state = state;
      s.ver++;
      touchRef(rt, s.ref);
    };
    async function first(rt, s, alive) {
      if (s.state === 'ok') return;
      s.state = 'loading';
      s.info = await ctx.symbolInfo(s.ref);
      if (!alive()) return;
      // The datafeed said there is no such symbol (and the core remembers it): the line is marked, not retried
      if (!s.info) return settle(rt, s, ctx.symbolMissing?.(s.ref) ? 'missing' : 'error');
      // The datafeed may answer with another interval when the symbol does not have this one
      // …and a custom interval is merged from a shorter one the symbol has (intervals.js)
      if (s.info.tfs?.length && !ctx.intervals.planOf(rt.tf, s.info.tfs)) return settle(rt, s, 'nodata');
      try {
        let got = await ctx.fetchBars(s.ref, rt.tf, { limit: FIRST_CHUNK });
        if (!got.bars.length && got.pending) {
          await sleep(4000);
          if (!alive()) return;
          got = await ctx.fetchBars(s.ref, rt.tf, { limit: FIRST_CHUNK });
        }
        if (!alive()) return;
        s.bars = slimBars(got.bars);
        s.more = got.more && s.bars.length > 0;
        settle(rt, s, s.bars.length ? 'ok' : 'nodata');
      } catch {
        if (alive()) settle(rt, s, 'error');
      }
    }
    // Older candles until the comparison reaches as far back as the chart does
    async function back(rt, s, alive) {
      for (let step = 0; step < BACK_STEPS && s.state === 'ok' && s.more && s.bars.length < MAX_BARS; step++) {
        const oldest = rt.cell.raw?.[0]?.timestamp;
        if (!Number.isFinite(oldest) || bucketOf(s.bars[0].timestamp, rt.tf) <= bucketOf(oldest, rt.tf)) return;
        let got = null;
        try {
          got = await ctx.fetchBars(s.ref, rt.tf, { before: s.bars[0].timestamp, limit: HISTORY_CHUNK });
        } catch {
          return;
        }
        if (!alive()) return;
        const older = slimBars(got.bars).filter((b) => b.timestamp < s.bars[0].timestamp);
        s.more = got.more && older.length > 0;
        if (!older.length) return;
        s.bars = older.concat(s.bars);
        s.ver++;
        touchRef(rt, s.ref);
      }
    }
    // The last candles again — together with the refresh of the main series
    async function tail(rt, s, alive) {
      if (s.state !== 'ok') return;
      let got = null;
      try {
        got = await ctx.fetchBars(s.ref, rt.tf, { limit: TAIL_CHUNK });
      } catch {
        return;
      }
      if (!alive()) return;
      const fresh = slimBars(got.bars).filter((b) => b.timestamp >= s.bars[s.bars.length - 1].timestamp);
      const end = s.bars[s.bars.length - 1];
      if (!fresh.length || (fresh.length === 1 && fresh[0].timestamp === end.timestamp && fresh[0].close === end.close)) return;
      s.bars = mergeBars(s.bars, fresh);
      s.ver++;
      touchRef(rt, s.ref);
    }
    // Bring the data of a chart in line with its list and interval
    function load(cell, phase) {
      const rt = rtOf(cell);
      if (!rt) return;
      const list = listOf(cell);
      if (rt.tf !== cell.st.tf) {
        rt.tf = cell.st.tf;
        rt.series = new Map();
      }
      for (const ref of [...rt.series.keys()]) if (!list.some((x) => x.ref === ref)) rt.series.delete(ref);
      for (const item of list) {
        const s = seriesOf(rt, item.ref);
        if (phase === 'tick') {
          // A chart that is not refreshed (held at a past moment) gets its candles from a replay: the tail is the present
          if (ctx.pipe('poll', true, cell) === false) continue;
          if (!s.polling) {
            s.polling = true;
            run(rt, s, (alive) => tail(rt, s, alive)).then(() => (s.polling = false));
          }
          continue;
        }
        // A symbol without data is asked again only when the chart itself loads anew
        if (phase === 'history' && s.state !== 'ok') continue;
        run(rt, s, async (alive) => {
          await first(rt, s, alive);
          if (alive()) await back(rt, s, alive);
        });
      }
    }

    // ------------------------------------------------------------ the list of a chart
    const changed = (cell) => {
      button.classList.toggle('on', has(ctx.active() || cell));
      ctx.emit('compare:change', { ref: cell.st.ref, list: listOf(cell).map((x) => ({ ...x })) });
    };
    const write = (cell, list) => ctx.store.setCell(cell, list.length ? { list } : undefined);
    function add(cell, ref) {
      const list = listOf(cell);
      if (!cell || !ctx.C.okRef(ref) || ref === cell.st.ref || list.length >= MAX_SERIES || list.some((x) => x.ref === ref)) return false;
      const item = { ref, c: COLORS.findIndex((_, k) => !list.some((x) => x.c === k)) };
      write(cell, [...list, item]);
      mount(cell, item);
      if (!list.length) ctx.applyLook(cell);
      load(cell, 'add');
      changed(cell);
      return true;
    }
    function remove(cell, ref) {
      const list = listOf(cell);
      const item = list.find((x) => x.ref === ref);
      if (!cell || !item) return false;
      write(cell, list.filter((x) => x !== item));
      cell.chart.removeIndicator({ paneId: PANE, id: idOf(item.c) });
      rtOf(cell)?.series.delete(ref);
      // The last comparison is gone: the saved scale of the chart comes back, the marks leave the shared board
      if (list.length === 1) {
        ctx.labels?.clear(cell);
        ctx.applyLook(cell);
      }
      changed(cell);
      return true;
    }
    function toggle(cell, ref) {
      const list = listOf(cell);
      const item = list.find((x) => x.ref === ref);
      if (!cell || !item) return false;
      const next = item.off ? { ref: item.ref, c: item.c } : { ref: item.ref, c: item.c, off: 1 };
      write(cell, list.map((x) => (x === item ? next : x)));
      const rt = rtOf(cell);
      if (rt) touch(rt, next);
      changed(cell);
      return true;
    }

    // ------------------------------------------------------------ the button and its popup
    const eye = ui.icon('<path d="M2.500 10s3-5 7.500-5 7.500 5 7.500 5-3 5-7.500 5-7.500-5-7.500-5z"/><circle cx="10" cy="10" r="2"/>');
    function fillList(box, cell, reopen) {
      const list = listOf(cell);
      box.textContent = '';
      box.hidden = !list.length;
      for (const item of list) {
        const row = ui.el('div', `fc-compare-row${item.off ? ' off' : ''}`);
        const dot = ui.el('i', 'fc-compare-dot');
        dot.style.setProperty('--fc-compare-c', COLORS[item.c]);
        const sym = ui.el('b', '', ui.esc(shortRef(item.ref)));
        const name = ui.el('span');
        ctx.symbolInfo(item.ref).then((info) => {
          if (!info) return;
          sym.textContent = info.sym || shortRef(item.ref);
          name.textContent = info.name && info.name !== info.sym ? info.name : '';
        });
        const hide = ui.btn('fc-ib', item.off ? ui.icons.hide : eye, item.off ? T('Show') : T('Hide'));
        hide.addEventListener('click', () => {
          toggle(cell, item.ref);
          fillList(box, cell, reopen);
        });
        const del = ui.btn('fc-ib', ui.icons.trash, T('Remove'));
        del.addEventListener('click', () => {
          const full = listOf(cell).length >= MAX_SERIES;
          remove(cell, item.ref);
          // There is room again: bring the search back
          if (full) reopen();
          else fillList(box, cell, reopen);
        });
        row.append(dot, sym, name, hide, del);
        box.appendChild(row);
      }
    }
    function openMenu(anchor, cell) {
      if (!cell) return;
      const box = ui.el('div', 'fc-compare-list');
      const reopen = () => {
        ui.closePop();
        openMenu(anchor, cell);
      };
      if (listOf(cell).length >= MAX_SERIES) {
        // The chart is full: the list only, with a note instead of the search
        const pop = ui.openPop(anchor, 'fc-search', (p) => p.append(box, ui.el('div', 'fc-compare-note', ui.esc(`${T('Symbols on one chart, at most')}: ${MAX_SERIES}`))));
        if (pop) fillList(box, cell, reopen);
        return;
      }
      // The same search as for the symbol of the chart; a pick adds a line instead
      const pop = ui.searchSymbol(anchor, (ref) => add(cell, ref));
      if (!pop) return;
      pop.insertBefore(box, pop.firstChild);
      fillList(box, cell, reopen);
    }
    const button = ui.topButton({
      icon: ui.icon('<path d="M3 14l4-5 3 3 7-8"/><path d="M3 8l4 2 4-1 6 6" stroke-dasharray="2 2.500"/>'),
      title: T('Compare with another symbol'),
      label: T('Compare'),
      priority: 60,
      onClick: (b, cell) => openMenu(b, cell),
    });
    button.classList.add('fc-compare-btn');

    // ------------------------------------------------------------ hooks
    // While a chart has comparisons its scale is percent, whatever is saved
    ctx.filter('scale', (scale, cell) => (has(cell) ? 'percent' : undefined));
    ctx.on('cell:look', (cell) => {
      const rt = rtOf(cell);
      if (rt) rt.look = null;
      if (ownAxis && has(cell)) cell.chart.overrideYAxis({ paneId: PANE, name: AXIS });
    });
    ctx.on('cell:create', (cell) => {
      byChart.set(cell.chart, {
        cell, tf: '', series: new Map(), dead: false, look: null, zero: null, tick: 0, theme: ctx.theme, labels: ctx.labels || null, T, list: () => listOf(cell),
        // The questions to the replay module, when there is one (docs/FEATURES.md, "Bar replay: do not show the future")
        until: () => ctx.pipe('replay:until', null, cell),
        shown: (bars) => ctx.pipe('replay:bars', bars, cell),
      });
      cell.chart.subscribeAction('onIndicatorTooltipFeatureClick', (d) => {
        if (d?.indicator?.name !== IND) return;
        const item = listOf(cell).find((x) => x.c === d.indicator.extendData?.c);
        if (!item) return;
        if (d.feature?.id === REMOVE_ID) remove(cell, item.ref);
        else if (d.feature?.id === HIDE_ID) toggle(cell, item.ref);
      });
    });
    // The core took every indicator off the chart: put the lines back
    ctx.on('cell:indicators', (cell) => {
      for (const item of listOf(cell)) mount(cell, item);
    });
    ctx.on('cell:data', (cell, { phase }) => {
      if (has(cell)) load(cell, phase);
    });
    ctx.on('cell:dispose', (cell) => {
      const rt = rtOf(cell);
      if (rt) rt.dead = true;
      byChart.delete(cell.chart);
    });
    ctx.on('sync', (cell) => button.classList.toggle('on', has(cell)));
    // Comparison closes next to the candles in the CSV file
    ctx.filter('csv:columns', (columns, cell) => {
      const rt = cell && rtOf(cell);
      if (!rt) return columns;
      const series = listOf(cell).map((x) => rt.series.get(x.ref)).filter((s) => s?.state === 'ok').map((s) => ({ name: nameOf(s), bars: rt.shown(s.bars) }));
      return columns.concat(csvColumns(cell.raw || [], rt.tf, series));
    });
    ctx.expose({
      compare: {
        /** Comparisons of the active chart: [{ ref, c, off? }]. */
        list: () => listOf(ctx.active()).map((x) => ({ ...x })),
        add: (ref) => add(ctx.active(), ref),
        remove: (ref) => remove(ctx.active(), ref),
        toggle: (ref) => toggle(ctx.active(), ref),
      },
    });
  },
};
