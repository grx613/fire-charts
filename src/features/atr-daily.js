// Fire Charts — daily bars for the ATR range probability (ATRPROB of the indicator
// pack) on an intraday chart. The indicator counts the ATR and the shares of past days
// from whole days; a chart of 5 or 15 minutes holds a few days only, so the module
// gives it the daily bars of the same symbol as a second series — the same loader the
// formula scripts read other() with (script-feeds.js: one series per symbol and
// interval, its own refresh only when a daily bar may have closed). The levels are
// drawn on the intraday chart as before.
//
// No looking ahead: the indicator takes from the daily series only the days before the
// current one (the bar of today is still being built — its open only), and in a bar
// replay the series goes through 'replay:bars' — the days complete by its moment.
// While the daily bars are on their way (or failed), the indicator counts from the bars
// of the chart, as without the module. The module is loaded when a chart has ATRPROB
// (lazy.js, `indicators`); it registers nothing — the indicator is the pack's.
import { createFeedStore } from '../script-feeds.js';
import { PACK_INDICATORS } from '../indicators.js';

const NAME = 'ATRPROB';
const SOURCE_TF = '1d';
const DAY = 86400_000;
const PACK = PACK_INDICATORS.find((x) => x.name === NAME);

/** Whether a chart of this interval takes the daily series: an interval shorter than a day. */
export const needsDaily = (tfMs) => Number.isFinite(tfMs) && tfMs > 0 && tfMs < DAY;

export default {
  name: 'atr-daily',
  order: 545,
  setup(ctx) {
    const refreshing = new Set();
    let timer = 0;
    const store = createFeedStore({
      fetchBars: (ref, tf, ask) => ctx.fetchBars(ref, tf, ask),
      symbolInfo: (ref) => ctx.symbolInfo(ref),
      symbolMissing: (ref) => Boolean(ctx.symbolMissing?.(ref)),
      planOf: (tf, tfs) => Boolean(ctx.intervals.planOf(tf, tfs)),
      onChange: (feed) => feed.users.forEach(refresh),
      onError: (e) => ctx.opts?.onError?.(e, `feature ${ctx.name}`),
    });
    const items = (cell) => cell.st.inds.filter((x) => x.n === NAME && x.h !== 1);
    const wants = (cell) => Boolean(PACK) && items(cell).length > 0 && needsDaily(ctx.intervals.tfMs(cell.st.tf));
    // The daily bars for the bars of a chart: complete by the moment of a replay; null while there are none
    function sourceOf(cell, bars) {
      const got = store.get(cell.st.ref, SOURCE_TF, { from: bars?.length ? bars[0].timestamp : Infinity, user: cell });
      if (!Array.isArray(got) || !got.length) return null;
      return ctx.pipe('replay:bars', got, cell, SOURCE_TF);
    }
    // A calculation of its own for the indicator on this chart. A new function each time: the engine
    // counts an indicator again only when its calculation or its parameters change
    function bind(cell) {
      if (!wants(cell)) {
        store.release(cell);
        return;
      }
      const calc = (bars, indicator) => PACK.calc(bars, indicator?.calcParams?.length ? indicator.calcParams : PACK.params, { source: sourceOf(cell, bars) });
      cell.chart.overrideIndicator({ name: NAME, calc });
    }
    // The daily series came or changed: the indicator of its charts is counted again (once for a burst)
    function refresh(cell) {
      refreshing.add(cell);
      if (timer) return;
      timer = setTimeout(() => {
        timer = 0;
        const cells = [...refreshing];
        refreshing.clear();
        for (const c of cells) if (ctx.cells().includes(c)) bind(c);
      }, 0);
    }
    ctx.on('cell:indicators', bind);
    ctx.on('cell:load', (cell) => store.release(cell));
    ctx.on('cell:dispose', (cell) => store.release(cell));
    ctx.on('cell:data', (cell, { phase } = {}) => {
      if (phase === 'tick' && wants(cell)) store.tick(cell, { interval: cell.st.tf, live: ctx.pipe('poll', true, cell) !== false });
    });
    // Charts that had the indicator before the module came
    for (const cell of ctx.cells()) bind(cell);
    ctx.on('destroy', () => clearTimeout(timer));
  },
};
