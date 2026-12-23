// Fire Charts feature: mentions and tone, a pane under a daily chart.
//
// The indicator "MOOD" (Indicators → Volume) draws how often people wrote about
// the symbol each day (bars) and the tone of those posts (a line on its own
// scale 0–100, the dashed line is 50). The numbers come from the host through
// the provider `mood`:
//
//   providers.mood({ ref, info }) → Promise<answer | null>
//     info — what datafeed.resolveSymbol() returned
//   answer = {
//     mentions: [{ date: 'YYYY-MM-DD', value: number | null }],
//     tone:     [{ date: 'YYYY-MM-DD', value: 0…100 | null }],
//   }
//   null — the source has nothing for the symbol (the legend says so).
// An error with a string `userMessage` has it shown in the legend.
//
// Days are UTC days. `null`, like a day that is missing, is "not known": no bar
// and a break in the line, never a zero. Only 1D candles are filled, each with
// the day it covers; in a bar replay a day shows once it is over. Without the
// provider the module stays off. examples/mood.html is a working source.
import strings from './mood.i18n.js';
import { volumeText } from './volume.js';

export const NAME = 'MOOD';
export const MOOD_LIMITS = { days: 1000, ttl: 60 * 60_000, retry: 5 * 60_000 };
const DAY = 86_400_000;

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** The answer of the provider as { 'YYYY-MM-DD': { mentions, tone } }, or null when it is not one. */
export function normMood(raw) {
  if (!raw || typeof raw !== 'object' || (!Array.isArray(raw.mentions) && !Array.isArray(raw.tone))) return null;
  const days = {};
  const take = (list, key, max) => {
    for (const p of Array.isArray(list) ? list.slice(-MOOD_LIMITS.days) : []) {
      if (!/^\d{4}-\d\d-\d\d$/.test(p?.date) || !fin(p.value) || p.value < 0 || p.value > max) continue;
      (days[p.date] ||= { mentions: null, tone: null })[key] = p.value;
    }
  };
  take(raw.mentions, 'mentions', Number.MAX_SAFE_INTEGER);
  take(raw.tone, 'tone', 100);
  return days;
}

/** The UTC day of a daily candle. Exchanges open their day within 12 hours of UTC midnight. */
export const dayOf = (timestamp) => new Date(timestamp + DAY / 2).toISOString().slice(0, 10);

/**
 * For every bar — { date, mentions?, tone? } of its day, {} when nothing is
 * known. `until` (ms, a replay moment) hides the days that were not over yet.
 */
export function alignMood(bars, days, until = null) {
  return bars.map((b) => {
    const date = dayOf(b.timestamp);
    const d = days?.[date];
    if (!d || (fin(until) && Date.parse(date) + DAY > until)) return {};
    const out = { date };
    if (fin(d.mentions)) out.mentions = d.mentions;
    if (fin(d.tone)) out.tone = d.tone;
    return out;
  });
}

/** The index of the last bar with a value, or -1: the newest day usually has none yet. */
export function lastKnown(result) {
  for (let i = result.length - 1; i >= 0; i--) if (fin(result[i]?.mentions) || fin(result[i]?.tone)) return i;
  return -1;
}

/** The tone line as pieces of neighbouring days: [[{ i, tone }, …], …]. */
export function toneRuns(result, from = 0, to = result.length) {
  const runs = [];
  let run = null;
  for (let i = Math.max(0, from); i < Math.min(result.length, to); i++) {
    if (!fin(result[i]?.tone)) {
      run = null;
      continue;
    }
    if (!run) runs.push((run = []));
    run.push({ i, tone: result[i].tone });
  }
  return runs;
}

// The answers by key, shared by every terminal on the page: the engine keeps
// indicator templates per page, and the calc finds its data by extendData.k
const DATA = new Map();
let terminals = 0;

const TEMPLATE = (T) => ({
  series: 'normal',
  precision: 0,
  minValue: 0,
  shouldFormatBigNumber: true,
  figures: [{ key: 'mentions', title: '', type: 'bar', baseValue: 0, styles: ({ indicator }) => ({ color: indicator.extendData?.colors?.bar }) }],
  shouldUpdate: (prev, cur) => ({ calc: prev.extendData?.v !== cur.extendData?.v, draw: true }),
  calc: (bars, indicator) => {
    const x = indicator.extendData || {};
    return alignMood(bars, x.daily ? DATA.get(x.k)?.days : null, x.u ?? null);
  },
  // The tone has a scale of its own, 0 at the bottom of the pane and 100 at the top,
  // so it is not a figure: the price axis of the pane belongs to the mentions
  draw: ({ ctx: g, chart, indicator, bounding, xAxis }) => {
    const res = indicator.result || [];
    const colors = indicator.extendData?.colors;
    if (lastKnown(res) < 0 || !colors) return false;
    const y = (tone) => 3 + (bounding.height - 6) * (1 - tone / 100);
    const x = (i) => xAxis.convertToPixel(i);
    const range = chart.getVisibleRange();
    g.save();
    g.strokeStyle = colors.mid;
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(0, y(50));
    g.lineTo(bounding.width, y(50));
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = g.fillStyle = colors.tone;
    g.lineWidth = 1.5;
    for (const run of toneRuns(res, range.realFrom - 1, range.realTo + 1)) {
      g.beginPath();
      if (run.length === 1) {
        g.arc(x(run[0].i), y(run[0].tone), 2, 0, Math.PI * 2);
        g.fill();
        continue;
      }
      run.forEach((p, n) => (n ? g.lineTo(x(p.i), y(p.tone)) : g.moveTo(x(p.i), y(p.tone))));
      g.stroke();
    }
    g.restore();
    return false; // the bars are drawn after the line, they are see-through
  },
  createTooltipDataSource: ({ indicator, crosshair }) => {
    const x = indicator.extendData || {};
    const e = DATA.get(x.k);
    const title = T('Mentions and tone');
    const only = (note) => ({ name: `${title} — ${note}`, calcParamsText: '', legends: [] });
    if (!x.daily) return only(T('daily candles only'));
    if (!e || (e.busy && !e.days)) return only(T('loading…'));
    if (e.none) return only(T('no data for this symbol'));
    if (!e.days) return only(e.why || T('could not load'));
    const res = indicator.result || [];
    // Away from the crosshair the legend shows the newest day there is, and names it
    // (the engine still gives the index of the last candle then, only without a pane)
    const hover = Boolean(crosshair?.paneId) && Number.isInteger(crosshair.dataIndex);
    const at = hover ? Math.min(crosshair.dataIndex, res.length - 1) : lastKnown(res);
    const row = res[at] || {};
    const legend = (name, value, color) => ({ title: { text: `${name}: `, color }, value: { text: `${value}  `, color } });
    return {
      name: title,
      calcParamsText: row.date ? ` · ${row.date}` : '',
      legends: [
        legend(T('Mentions'), fin(row.mentions) ? volumeText(row.mentions) : '—', x.colors?.text),
        legend(T('Tone 0–100'), fin(row.tone) ? String(Math.round(row.tone)) : '—', x.colors?.tone),
      ],
    };
  },
});

export default {
  name: 'mood',
  order: 525,
  strings,
  setup(ctx) {
    const { T } = ctx;
    const provider = ctx.provider('mood');
    if (!provider) return;
    const tid = ++terminals;
    const mine = new Set(); // keys of DATA this terminal asked for
    const has = (cell) => cell.st.inds.some((x) => x.n === NAME);
    const keyOf = (cell) => `${tid}|${cell.st.ref}`;
    let palette = null;
    let seq = 0;
    const colors = () => {
      const accent = ctx.theme.color('--fc-accent', '#2962ff');
      return { bar: ctx.theme.alpha(accent, 0.4), tone: ctx.theme.color('--fc-up', '#26a69a'), mid: ctx.theme.color('--fc-muted', '#8b949e'), text: accent };
    };

    // Recalculate the pane of a chart with the data, the interval and the replay moment it has now
    function paint(cell) {
      if (!has(cell)) return;
      palette ||= colors();
      // Renko and the other kinds with an axis of their own have no days
      const daily = cell.st.tf === '1d' && !(ctx.C.TIMELESS_TYPES || []).includes(cell.st.type);
      cell.chart.overrideIndicator({ name: NAME, extendData: { k: keyOf(cell), daily, u: ctx.pipe('replay:until', null, cell), colors: palette, v: ++seq } });
    }
    const paintKey = (key) => ctx.cells().forEach((c) => keyOf(c) === key && paint(c));

    async function load(cell, force = false) {
      if (!has(cell) || !cell.st.ref) return;
      if (cell.st.tf !== '1d') return paint(cell);
      const key = keyOf(cell);
      let e = DATA.get(key);
      if (e && (e.busy || (!force && Date.now() - e.at < MOOD_LIMITS.ttl))) return paint(cell);
      e = { ...(e || {}), at: Date.now(), busy: true };
      DATA.set(key, e);
      mine.add(key);
      paint(cell);
      const ref = cell.st.ref;
      try {
        const got = await provider({ ref, info: await ctx.symbolInfo(ref) });
        e.none = got === null;
        const days = e.none ? null : normMood(got);
        if (days) e.days = days;
        else if (!e.none) throw new Error('mood: not an answer');
        e.why = '';
      } catch (error) {
        e.why = typeof error?.userMessage === 'string' ? error.userMessage.slice(0, 160) : '';
        // Keep what was there, ask again a little later
        e.at = Date.now() - MOOD_LIMITS.ttl + MOOD_LIMITS.retry;
      }
      e.busy = false;
      paintKey(key);
    }

    ctx.indicators.register({
      name: NAME,
      title: T('Mentions and tone'),
      main: false,
      group: 'volume',
      params: [],
      template: TEMPLATE(T),
    });

    // The core re-creates every indicator of the chart: give ours its data again
    ctx.on('cell:indicators', (cell) => load(cell));
    ctx.on('cell:ready', (cell) => load(cell));
    ctx.on('cell:data', (cell, { phase }) => (phase === 'tick' ? load(cell) : paint(cell)));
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
      mood: {
        /** Put the pane on a chart (the active one by default). Returns false when it cannot. */
        show: (cell = ctx.active()) => {
          if (!cell) return false;
          if (has(cell)) return true;
          if (cell.st.inds.length >= ctx.C.LIMITS.inds) return false;
          cell.st.inds.push({ n: NAME, p: [], main: false });
          ctx.save();
          ctx.applyIndicators(cell);
          return true;
        },
        /** Ask the host again for every chart that shows the pane. */
        refresh: () => ctx.cells().forEach((cell) => load(cell, true)),
      },
    });
  },
};
