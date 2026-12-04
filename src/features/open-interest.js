// Fire Charts feature: open interest in a pane under the chart, like volume.
//
// The indicator "OI" (Indicators → Volume) draws the open interest of the
// symbol as lines in a pane of its own. The numbers come from the host —
// the terminal cannot compute them from the bars — through the provider
// `openInterest`:
//
//   providers.openInterest({ ref, tf, intraday, tfMs, from, since }) → Promise<answer | null>
//     tfMs — the length of a candle, from — the time of the first loaded
//     candle, since — the last time the chart already has (ask only newer)
//   answer = {
//     unit: 'contracts' | 'usd',          // how the values are written ($ for usd)
//     every: 'day' | 'week' | 'hour',     // how often the base report comes (the legend says "weekly")
//     step?: ms,                          // intraday values come this often (shorter candles get a step)
//     cols: ['total', 'longA', …],        // names of the value columns of a row
//     rows: [[t, v1, v2, …], …],          // t — ms, the moment the value became known; oldest first
//     views: [{ title, lines: [[col, title, tone?], …] }, …],   // tone: 'up' | 'down'
//     pending?: true,                     // the host is still collecting: ask again soon
//     since?: ms,                         // only rows after `since`: append to what the chart has
//     delay?: minutes,                    // intraday values are this late (live after sign-in)
//     twoSided?: true,                    // "total" counts long and short positions together
//   }
//   null — the symbol has no open interest (the pane says so).
//
// A candle gets the last value known before it ended (the start of the next
// candle; the last candle — everything known so far), so a daily or weekly
// report draws as a step and never shows a number before it existed. In a bar
// replay nothing after the replay moment is used (docs/FEATURES.md, "Bar
// replay"). The first parameter of the indicator is the view (0 — the first
// one): a gear in the legend switches it. Without the provider the module
// stays off and registers nothing.
import strings from './open-interest.i18n.js';
import { volumeText } from './volume.js';

export const NAME = 'OI';
export const OI_LIMITS = { rows: 50000, cols: 8, views: 6, lines: 4, ttl: 5 * 60_000, intradayTtl: 30_000, retry: 15_000 };
const HOUR = 3600_000;
const KEYS = ['a', 'b', 'c', 'd'];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');

/** A clean answer of the provider, or null when it is not one. */
export function normOi(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cols = (Array.isArray(raw.cols) ? raw.cols : []).slice(0, OI_LIMITS.cols).map((c) => str(c, 24));
  if (!cols.length || cols.some((c) => !c)) return null;
  const views = (Array.isArray(raw.views) ? raw.views : [])
    .slice(0, OI_LIMITS.views)
    .map((v) => ({
      title: str(v?.title),
      lines: (Array.isArray(v?.lines) ? v.lines : [])
        .filter((l) => Array.isArray(l) && cols.includes(l[0]))
        .slice(0, OI_LIMITS.lines)
        .map((l) => ({ col: cols.indexOf(l[0]), title: str(l[1]) || l[0], tone: l[2] === 'up' || l[2] === 'down' ? l[2] : '' })),
    }))
    .filter((v) => v.lines.length);
  if (!views.length) return null;
  const rows = [];
  let last = -Infinity;
  for (const r of Array.isArray(raw.rows) ? raw.rows.slice(-OI_LIMITS.rows) : []) {
    if (!Array.isArray(r) || !fin(r[0]) || r[0] < last) continue;
    last = r[0];
    rows.push([r[0], ...cols.map((c, i) => (fin(r[i + 1]) ? r[i + 1] : null))]);
  }
  return {
    unit: raw.unit === 'usd' ? 'usd' : 'contracts',
    every: ['day', 'week', 'hour'].includes(raw.every) ? raw.every : 'day',
    cols,
    views,
    rows,
    pending: raw.pending === true,
    // The total of every contract of the asset (all expiries together), not of the front one
    whole: raw.whole === true,
    // Intraday values come this often (ms)
    step: fin(raw.step) && raw.step > 0 ? raw.step : 0,
    // Intraday values are this many minutes late (live after sign-in)
    delay: fin(raw.delay) && raw.delay > 0 ? Math.round(raw.delay) : 0,
    // "Total" counts long and short positions together, as the exchange does
    twoSided: raw.twoSided === true,
    // Only rows after this moment: they continue what the chart has
    since: fin(raw.since) ? raw.since : null,
  };
}

/** A partial answer (`since`) continues the previous one; a full one replaces it. */
export function mergeOi(prev, next) {
  if (!next || next.since === null || !prev?.rows?.length || prev.cols.join() !== next.cols.join()) return next;
  const rows = prev.rows.filter((r) => r[0] <= next.since).concat(next.rows.filter((r) => r[0] > next.since));
  // A partial answer describes only its new rows: what it does not say about
  // the series (the step, the delay, "two-sided") stays as the full answer had it
  const keep = {};
  for (const k of ['step', 'delay']) if (!next[k] && prev[k]) keep[k] = prev[k];
  if (!next.twoSided && prev.twoSided) keep.twoSided = true;
  return { ...next, ...keep, rows: rows.slice(-OI_LIMITS.rows), since: null };
}

/** The view number from the parameters of the indicator, within the views there are. */
export const viewIndex = (params, count) => {
  const v = Math.round(Number(Array.isArray(params) ? params[0] : params));
  return Number.isFinite(v) && v >= 0 && v < count ? v : 0;
};

/**
 * For every bar — the values known before the bar ended, or null. A bar ends
 * where the next one starts; the last one — at `lastEnd` (its own end by the
 * interval) or at `until` (exclusive; a replay moment), whichever comes first:
 * a replay held at midnight does not show the next day on the last daily bar. `rows` are sorted by time. A null in
 * a row means "not known in this row" (one exchange has not answered for the
 * last hour yet): the column keeps its last known value.
 */
export function alignRows(bars, rows, until = null, lastEnd = null) {
  const out = new Array(bars.length).fill(null);
  let j = -1;
  let cur = null;
  const cap = Math.min(fin(until) ? until : Infinity, fin(lastEnd) ? lastEnd : Infinity);
  for (let i = 0; i < bars.length; i++) {
    const end = Math.min(i + 1 < bars.length ? bars[i + 1].timestamp : Infinity, cap);
    while (j + 1 < rows.length && rows[j + 1][0] < end) {
      const r = rows[++j];
      const next = cur ? cur.slice() : new Array(r.length).fill(null);
      for (let k = 0; k < r.length; k++) if (k === 0 || fin(r[k])) next[k] = r[k];
      cur = next;
    }
    out[i] = cur;
  }
  return out;
}

/** A value as a short text: 5.49M, 845K, $6.3B. */
export const oiText = (v, unit) => (fin(v) ? `${unit === 'usd' ? '$' : ''}${volumeText(Math.abs(v))}` : '—');

// The answers by key, shared by every terminal on the page: the engine keeps
// indicator templates per page, and the calc finds its data by extendData.k
const DATA = new Map();
let terminals = 0;
// The end of a bar and its length by the interval (intervals.js, given by the terminal in setup)
let barEnd = null;
let tfLen = null;

function everyText(step, T, long = false) {
  const n = Math.round(step / 60_000);
  if (step >= HOUR) return long ? T('A new value every hour: on shorter candles it holds as a step.') : T('a value every hour');
  return (long ? T('A new value every {n} minutes: on shorter candles it holds as a step.') : T('a value every {n} min')).replace('{n}', n);
}

/**
 * Notes of the legend: the view, "weekly report", "no intraday data", "a value
 * every 5 min" (candles shorter than the step), "all contracts of the asset",
 * "15 min delay". tfMs — the length of a candle (0 — unknown).
 */
export function oiNotes(d, view, T, tfMs = 0) {
  const intraday = tfMs > 0 && tfMs < 86_400_000;
  return [
    d.views.length > 1 ? view.title : '',
    d.every === 'week' ? T('weekly report') : '',
    intraday && d.every === 'week' ? T('no intraday data') : '',
    intraday && d.every === 'day' && !d.step ? T('end-of-day values') : '',
    intraday && d.step && tfMs < d.step ? everyText(d.step, T) : '',
    d.whole ? T('all contracts of the asset') : '',
    d.delay ? T('{n} min delay; live after sign-in').replace('{n}', d.delay) : '',
  ].filter(Boolean);
}

/** Full sentences for the settings dialog, the same facts as the legend and a few more. */
export function oiExplain(d, T, tfMs = 0) {
  const intraday = tfMs > 0 && tfMs < 86_400_000;
  return [
    d.every === 'week' ? T('The report comes out once a week: a value holds until the next one.') : '',
    intraday && d.every === 'week' ? T('No intraday values for this market: the weekly report holds until the next one.') : '',
    intraday && d.every === 'day' && !d.step ? T('Within the day there is only the value of the end of the previous day.') : '',
    intraday && d.step ? everyText(d.step, T, true) : '',
    d.twoSided ? T('Total — as in the exchange’s contract card: long and short positions together; the number of contracts is half of it.') : '',
    d.whole ? T('All contracts of the asset together, every expiry.') : '',
    d.delay ? T('Within the day the values come with a {n}-minute delay; after sign-in — live.').replace('{n}', d.delay) : '',
  ].filter(Boolean);
}

const TEMPLATE = (T) => ({
  series: 'normal',
  precision: 0,
  shouldFormatBigNumber: true,
  figures: KEYS.map((key, k) => ({
    key,
    title: '',
    type: 'line',
    // A plain line through the values of the candles: a value holds over the
    // candles until the next report, so the line is flat between reports and
    // turns within one candle (a step drawn by the engine's line figure loses its risers)
    styles: ({ data }) => (data.current?.[`c${k}`] ? { color: data.current[`c${k}`], size: 1.5 } : { size: 1.5 }),
  })),
  // The engine recalculates only on new parameters or figures by default; new
  // data, a replay step or a theme come as new extendData (its counter `v`)
  shouldUpdate: (prev, cur) => {
    const calc = prev.extendData?.v !== cur.extendData?.v || JSON.stringify(prev.calcParams) !== JSON.stringify(cur.calcParams);
    return { calc, draw: true };
  },
  calc: (bars, indicator) => {
    const x = indicator.extendData || {};
    const d = DATA.get(x.k)?.data;
    if (!d || !d.rows.length) return bars.map(() => ({}));
    const view = d.views[viewIndex(indicator.calcParams, d.views.length)];
    const colors = view.lines.map((l, i) => x.colors?.[l.tone || `l${i}`] || '');
    const last = bars.length && x.tf && !x.free && barEnd ? barEnd(bars[bars.length - 1].timestamp, x.tf) : null;
    return alignRows(bars, d.rows, x.u ?? null, last).map((r) => {
      const o = {};
      if (!r) return o;
      view.lines.forEach((l, i) => {
        const v = r[l.col + 1];
        if (fin(v)) {
          o[KEYS[i]] = v;
          o[`c${i}`] = colors[i];
        }
      });
      return o;
    });
  },
  createTooltipDataSource: ({ indicator, crosshair }) => {
    const x = indicator.extendData || {};
    const e = DATA.get(x.k);
    const title = T('Open interest');
    if (!e || (e.busy && !e.data)) return { name: `${title} — ${T('loading…')}`, calcParamsText: '', legends: [] };
    if (e.none) return { name: `${title} — ${T('no data for this symbol')}`, calcParamsText: '', legends: [] };
    const d = e.data;
    if (!d) return { name: `${title} — ${T('could not load')}`, calcParamsText: '', legends: [] };
    if (!d.rows.length) return { name: `${title} — ${d.pending ? T('loading…') : T('no data for this symbol')}`, calcParamsText: '', legends: [] };
    const view = d.views[viewIndex(indicator.calcParams, d.views.length)];
    const res = indicator.result || [];
    const at = Number.isInteger(crosshair?.dataIndex) ? Math.min(crosshair.dataIndex, res.length - 1) : res.length - 1;
    const row = res[at] || {};
    const note = oiNotes(d, view, T, x.tf && tfLen && !x.free ? tfLen(x.tf) : 0).join(' · ');
    return {
      name: title,
      calcParamsText: note ? ` · ${note}` : '',
      legends: view.lines.map((l, i) => ({ title: { text: `${l.title}: `, color: row[`c${i}`] || x.colors?.l0 || '' }, value: { text: `${oiText(row[KEYS[i]], d.unit)}  `, color: row[`c${i}`] || x.colors?.l0 || '' } })),
    };
  },
});

export default {
  name: 'open-interest',
  order: 520,
  strings,
  css: `
.fc-oi-views { display: flex; flex-direction: column; gap: 4px; min-width: 220px; }
.fc-oi-views .fc-mi { justify-content: flex-start; }
.fc-oi-note { margin-top: 6px; color: var(--fc-muted); font-size: 12px; }
`,
  setup(ctx) {
    const { T, ui } = ctx;
    const provider = ctx.provider('openInterest');
    if (!provider) return;
    const tid = ++terminals;
    barEnd = ctx.intervals.tfBarEnd;
    tfLen = ctx.intervals.tfMs;
    const mine = new Set(); // keys of DATA this terminal asked for
    const has = (cell) => cell.st.inds.some((x) => x.n === NAME);
    const intraday = (tf) => !ctx.intervals.tfDaily(tf);
    // Minutes and hours ask the host for different steps: charts of a class share the answer
    const klass = (tf) => (!intraday(tf) ? 0 : ctx.intervals.tfMs(tf) < HOUR ? 1 : 2);
    const keyOf = (cell) => `${tid}|${cell.st.ref}|${klass(cell.st.tf)}`;
    const firstBar = (cell) => (cell.raw?.length && fin(cell.raw[0].timestamp) ? cell.raw[0].timestamp : null);
    const colors = () => {
      const list = ctx.theme.lineColors || [];
      return { up: ctx.theme.color('--fc-up', '#26a69a'), down: ctx.theme.color('--fc-down', '#ef5350'), l0: ctx.theme.color('--fc-accent', '#2962ff'), l1: list[0] || '#f5a524', l2: list[1] || '#a16ee8', l3: list[4] || '#19c3c0' };
    };
    let palette = null;
    let seq = 0;

    // Recalculate the pane of a chart with the data, the view and the replay moment it has now
    function paint(cell) {
      if (!has(cell)) return;
      palette ||= colors();
      // tf — the end of the last bar; a kind with an axis of its own (Renko…) has no end by the interval
      cell.chart.overrideIndicator({ name: NAME, extendData: { k: keyOf(cell), u: ctx.pipe('replay:until', null, cell), tf: cell.st.tf, free: (ctx.C.TIMELESS_TYPES || []).includes(cell.st.type), colors: palette, v: ++seq } });
    }
    const paintKey = (key) => ctx.cells().forEach((c) => keyOf(c) === key && paint(c));

    async function load(cell, force = false, full = false) {
      if (!has(cell) || !cell.st.ref) return;
      const key = keyOf(cell);
      const tf = cell.st.tf;
      let e = DATA.get(key);
      const ttl = intraday(tf) ? OI_LIMITS.intradayTtl : OI_LIMITS.ttl;
      // A full request asked while another one is on the way: once it is back
      if (e?.busy && full) e.again = true;
      if (e && (e.busy || (!force && Date.now() - e.at < ttl))) return paint(cell);
      e = { ...(e || {}), at: Date.now(), busy: true };
      DATA.set(key, e);
      mine.add(key);
      paint(cell);
      // Intraday: values from the first loaded candle; once there are rows —
      // only the newer ones (the host answers with `since`)
      const req = { ref: cell.st.ref, tf, intraday: intraday(tf), tfMs: ctx.intervals.tfMs(tf) };
      if (req.intraday) {
        const from = firstBar(cell);
        if (from !== null) req.from = Math.min(from, fin(e.from) ? e.from : Infinity);
        if (!full && e.data?.rows?.length && !e.data.pending && fin(e.from) && (from === null || e.from <= from)) req.since = e.data.rows[e.data.rows.length - 1][0];
      }
      let got;
      try {
        got = await provider(req);
        e.none = got === null;
        if (!e.none) {
          const next = normOi(got);
          e.data = next ? mergeOi(e.data, next) : e.data || null;
          if (next && next.since === null && fin(req.from)) e.from = req.from;
        }
        // Still collecting on the host side: ask again soon
        if (e.data?.pending) e.at = Date.now() - ttl + OI_LIMITS.retry;
      } catch {
        // Keep what was there, ask again a little later
        e.at = Date.now() - ttl + OI_LIMITS.retry;
        if (!e.data) e.data = null;
      }
      e.busy = false;
      paintKey(key);
      if (e.again) {
        e.again = false;
        load(cell, true, true);
      }
    }

    ctx.indicators.register({
      name: NAME,
      title: T('Open interest'),
      main: false,
      group: 'volume',
      params: [0],
      template: TEMPLATE(T),
      // The gear: which view the pane shows (the views come from the host)
      settings: (cell, entry) =>
        ui.openDialog('fc-oi-set', (box) => {
          const d = DATA.get(keyOf(cell))?.data;
          const views = d?.views?.length ? d.views : [{ title: T('Open interest') }];
          const fill = () => {
            box.textContent = '';
            box.appendChild(ui.el('div', 'fc-hint', ui.esc(T('Open interest'))));
            const list = ui.el('div', 'fc-oi-views');
            const cur = viewIndex(entry.p, views.length);
            views.forEach((v, i) => {
              const b = ui.btn(`fc-mi${i === cur ? ' on' : ''}`, ui.esc(v.title || T('Open interest')));
              b.setAttribute('role', 'menuitemradio');
              b.setAttribute('aria-checked', i === cur ? 'true' : 'false');
              b.addEventListener('click', () => {
                entry.p = [i];
                ctx.save();
                cell.chart.overrideIndicator({ name: NAME, calcParams: entry.p });
                paint(cell);
                fill();
              });
              list.appendChild(b);
            });
            box.appendChild(list);
            if (d) for (const line of oiExplain(d, T, ctx.C.TIMELESS_TYPES?.includes(cell.st.type) ? 0 : ctx.intervals.tfMs(cell.st.tf))) box.appendChild(ui.el('div', 'fc-oi-note', ui.esc(line)));
          };
          fill();
        }),
    });

    // The core re-creates every indicator of the chart: give ours its data again
    ctx.on('cell:indicators', (cell) => {
      if (!has(cell)) return;
      paint(cell);
      load(cell);
    });
    ctx.on('cell:ready', (cell) => load(cell));
    ctx.on('cell:data', (cell, { phase }) => {
      if (phase === 'tick') load(cell);
      // The first candles or older ones came in: intraday values from them on
      // (a request before the candles had no start; older candles — the daily part is there already)
      if ((phase === 'init' || phase === 'history') && has(cell) && intraday(cell.st.tf)) {
        const e = DATA.get(keyOf(cell));
        const from = firstBar(cell);
        if (from !== null && (!fin(e?.from) || from < e.from) && (phase === 'init' || e?.data?.step)) load(cell, true, true);
      }
    });
    ctx.on('replay:change', () => ctx.cells().forEach(paint));
    ctx.on('theme', () => {
      palette = null;
      ctx.cells().forEach(paint);
    });
    ctx.on('destroy', () => {
      for (const k of mine) DATA.delete(k);
      mine.clear();
    });
    ctx.expose({
      openInterest: {
        /** Ask the host again for every chart that shows open interest. */
        refresh: () => ctx.cells().forEach((cell) => load(cell, true)),
      },
    });
  },
};
