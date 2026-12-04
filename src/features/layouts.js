// Fire Charts feature: layouts for many charts and links between the charts
// of a tab.
//
// Layouts: 3, 6, 8, 9, 12 and 16 charts as even grids, plus "one large chart
// and several small ones" for 3, 6 and 8. They join the built-in 1, 2 and 4
// in the layout menu, which this module turns into a grid of icons. On a
// narrow screen a big layout becomes a scrolling column (phone: two charts on
// screen, tablet: two columns by three rows) — nothing is squeezed to nothing.
//
// Links (the same menu, saved with the tab): the charts of a tab may share the
// symbol, the interval, the crosshair (the cursor on one chart shows the same
// moment on the others — on by default) and the time position (scrolling and
// zooming one chart moves the others to the same date).
//
// Many charts must stay cheap:
//   - a chart smaller than SMALL gets a compact look: a short legend that
//     follows the cursor, smaller axis labels, no high/low marks, lower
//     indicator panes; when even the largest chart is narrower than DENSE
//     without the left toolbar, the toolbar is hidden;
//   - refreshes are thinned out through the 'poll' filter: with more than
//     FULL_RATE charts only the active one refreshes on every beat, the rest —
//     on every 2nd, 3rd or 4th, spread evenly over the beats (charts with the
//     same symbol and interval on the same beat, so the core merges their
//     requests); a chart scrolled out of view does not refresh at all.
// The first chunks are queued and equal requests are shared by the core
// (options.parallel, docs/API.md).
//
// Options (features: { layouts: { … } }):
//   links   — false switches the links off (layouts only)
//   compact — false keeps the full look on small charts
// Control object: chart.layouts.list() → [{ key, charts }], chart.layouts.links(),
// chart.layouts.link(name, on) — name is 'symbol', 'interval', 'crosshair' or 'time'.
// Events: 'layouts:link' ({ symbol, interval, crosshair, time }).
import strings from './layouts.i18n.js';

/**
 * Layouts of this module: key → charts, columns and rows of the grid.
 * `big: [rows, columns]` — the first chart spans that many cells (the large
 * chart of "one large and several small"); `wide` — the first column is twice
 * as wide as the others.
 */
export const GRIDS = {
  3: { n: 3, cols: 3, rows: 1 },
  '3s': { n: 3, cols: 2, rows: 2, big: [2, 1], wide: true },
  6: { n: 6, cols: 3, rows: 2 },
  '6s': { n: 6, cols: 3, rows: 3, big: [2, 2] },
  8: { n: 8, cols: 4, rows: 2 },
  '8s': { n: 8, cols: 4, rows: 4, big: [3, 3] },
  9: { n: 9, cols: 3, rows: 3 },
  12: { n: 12, cols: 4, rows: 3 },
  16: { n: 16, cols: 4, rows: 4 },
};
/** The order of the layouts in the menu (object keys that look like numbers would go first). */
export const ORDER = ['3', '3s', '6', '6s', '8', '8s', '9', '12', '16'];
/** The most charts one tab can show with this module. */
export const MAX_CHARTS = Math.max(...Object.values(GRIDS).map((g) => g.n));

/** Up to this many charts every chart refreshes on every beat. */
export const FULL_RATE = 4;
/**
 * A chart narrower or lower than this (px) gets the compact look; below TINY
 * the indicator legends go too. Four charts on a laptop screen (about 500×220
 * each) stay as they were: the full legend still fits them.
 */
export const SMALL = { w: 420, h: 190 };
export const TINY = { w: 240, h: 130 };
/** The left toolbar is hidden when the charts would be narrower or lower than this (px) even without it. */
export const DENSE = { w: 300, h: 190 };

/** Normalizer of cell.x.layouts — the links of the tab, kept on every chart of it: { sym?, tf?, time?, cross? }. */
export function normLinks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = {};
  for (const k of ['sym', 'tf', 'time']) if (raw[k] === 1 || raw[k] === true) out[k] = 1;
  // the crosshair link is on by default: only "off" is stored
  if (raw.cross === 0 || raw.cross === false) out.cross = 0;
  return Object.keys(out).length ? out : undefined;
}
/** The stored slice as plain switches. */
export const linksOf = (slice) => ({ symbol: Boolean(slice?.sym), interval: Boolean(slice?.tf), crosshair: slice?.cross !== 0, time: Boolean(slice?.time) });
const LINK_KEYS = { symbol: 'sym', interval: 'tf', crosshair: 'cross', time: 'time' };
/** The slice with one switch changed (undefined when everything is at its default). */
export function withLink(slice, name, on) {
  const key = LINK_KEYS[name];
  if (!key) return normLinks(slice);
  const next = { ...(normLinks(slice) || {}) };
  if (key === 'cross') {
    if (on) delete next.cross;
    else next.cross = 0;
  } else if (on) next[key] = 1;
  else delete next[key];
  return normLinks(next);
}

/** Every which beat a chart that is not active refreshes when the tab shows `n` charts. */
export const pollEvery = (n) => Math.max(1, Math.ceil(n / FULL_RATE));
/**
 * The turn of a chart among the charts of the tab: the place of the first
 * chart with the same symbol and interval. Equal charts get the same turn (the
 * core merges their requests), different ones are spread evenly over the beats.
 */
export const slotOf = (cells, i) => {
  const first = cells.findIndex((c) => c.ref === cells[i]?.ref && c.tf === cells[i]?.tf);
  return first < 0 ? i : first;
};
/** Whether a chart refreshes on this beat: the active one — always, the others — on their turn. */
export function pollTurn(n, beat, slot, isActive) {
  const every = pollEvery(n);
  if (isActive || every === 1) return true;
  return (Math.floor(beat) + slot) % every === 0;
}

/** Look of a chart by the size of its box: '' (full), 'small' or 'tiny'. */
export function sizeClass(w, h) {
  if (!(w > 0) || !(h > 0)) return '';
  if (w < TINY.w || h < TINY.h) return 'tiny';
  return w < SMALL.w || h < SMALL.h ? 'small' : '';
}
/**
 * Whether the left toolbar should go: more than four charts and the largest
 * one (w × h) stays below DENSE even with the toolbar's width given back to
 * the charts (so hiding the toolbar cannot flip the answer).
 */
export function isDense(n, w, h, cols, toolsWidth) {
  if (!(n > FULL_RATE) || !(w > 0) || !(h > 0)) return false;
  return w + (toolsWidth > 0 ? toolsWidth / Math.max(1, cols) : 0) < DENSE.w || h < DENSE.h;
}
/** Height of one indicator pane of a small chart: all panes together take at most 40% of what the header and the time axis leave. */
export function paneHeight(boxHeight, panes, regular) {
  const share = Math.floor((Math.max(0, boxHeight - 40) * 0.4) / Math.max(1, panes));
  return Math.max(14, Math.min(regular, share));
}
/** Width of one candle on a small chart: about 45 candles across, 3–8 px each. */
export const barSpaceFor = (chartWidth) => Math.max(3, Math.min(8, Math.round(Math.max(0, chartWidth - 50) / 45)));

// What the compact look changes in the engine styles, and the engine defaults to put back
const pad = (n) => ({ paddingLeft: n, paddingRight: n, paddingTop: n, paddingBottom: n });
const lookOf = (size) => {
  const on = Boolean(size);
  const text = on ? 10 : 12;
  return {
    candle: { priceMark: { high: { show: !on }, low: { show: !on }, last: { text: { size: text, ...pad(on ? 2 : 4) } } } },
    indicator: { tooltip: { showRule: size === 'tiny' ? 'none' : on ? 'follow_cross' : 'always' } },
    xAxis: { tickText: { size: text, marginStart: on ? 2 : 4, marginEnd: on ? 2 : 4 }, tickLine: { show: !on } },
    yAxis: { tickText: { size: text, marginStart: on ? 2 : 4, marginEnd: on ? 2 : 4 }, tickLine: { show: !on } },
    crosshair: { horizontal: { text: { size: text, ...pad(on ? 2 : 4) } }, vertical: { text: { size: text, ...pad(on ? 2 : 4) } } },
  };
};
// The legend of a small chart: close and change only, next to the cursor; the core's theme puts the full one back.
// A fresh object every time: the engine keeps the arrays it is given and merges the next styles into them
const smallText = () => ({ size: 10, marginLeft: 4, marginTop: 2, marginRight: 2, marginBottom: 0 });
const smallLegend = () => ({
  candle: { tooltip: { showRule: 'follow_cross', title: { show: false }, legend: { ...smallText(), template: [{ title: '', value: '{close}' }, { title: '', value: '{change}' }] } } },
  indicator: { tooltip: { title: smallText(), legend: smallText() } },
});

const frame = '<rect x="3" y="4" width="14" height="12" rx="1.500"/>';
const ICONS = {
  3: 'M7.700 4v12M12.300 4v12',
  '3s': 'M11 4v12M11 10h6',
  6: 'M3 10h14M7.700 4v12M12.300 4v12',
  '6s': 'M12.300 4v12M3 12h14M12.300 8h4.700M7.700 12v4',
  8: 'M3 10h14M6.500 4v12M10 4v12M13.500 4v12',
  '8s': 'M13.500 4v12M3 13h14M13.500 7h3.500M13.500 10h3.500M6.500 13v3M10 13v3',
  9: 'M3 8h14M3 12h14M7.700 4v12M12.300 4v12',
  12: 'M3 8h14M3 12h14M6.500 4v12M10 4v12M13.500 4v12',
  16: 'M3 7h14M3 10h14M3 13h14M6.500 4v12M10 4v12M13.500 4v12',
};

const track = (n) => `repeat(${n}, minmax(0, 1fr))`;
const gridCss = Object.entries(GRIDS)
  .map(([key, g]) => `.fc-l-${key} { grid-template: ${track(g.rows)} / ${g.wide ? `minmax(0, 2fr) ${track(g.cols - 1)}` : track(g.cols)}; }${g.big ? ` .fc-l-${key} > .fc-cell:first-child { grid-area: span ${g.big[0]} / span ${g.big[1]}; }` : ''}`)
  .join('\n');
const all = (suffix = '') => Object.keys(GRIDS).map((key) => `.fc-l-${key}${suffix}`).join(', ');
const many = (suffix = '') => Object.entries(GRIDS).filter(([, g]) => g.n > 6).map(([key]) => `.fc-l-${key}${suffix}`).join(', ');
const css = `${gridCss}
.fc-pop.fc-layouts-menu { display: grid; grid-template-columns: repeat(5, 40px); gap: 2px; min-width: 0; overflow-y: auto; }
.fc-layouts-menu > .fc-layouts-tile { justify-content: center; padding: 8px 0; }
.fc-layouts-menu > .fc-layouts-tile > span { display: none; }
.fc-layouts-menu > .fc-layouts-tile:disabled { opacity: .35; cursor: default; }
.fc-layouts-menu > .fc-layouts-row { grid-column: 1 / -1; }
.fc-layouts-menu > .fc-layouts-head { margin-top: 4px; border-top: 1px solid var(--fc-line); padding-top: 8px; }
.fc-layouts-box { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 16px; height: 16px; border: 1px solid var(--fc-muted); border-radius: 4px; color: var(--fc-bg); }
.fc-layouts-row.on > .fc-layouts-box { border-color: var(--fc-accent); background: var(--fc-accent); }
.fc-layouts-row.on > .fc-layouts-box::after { content: ''; width: 8px; height: 4px; margin-top: -2px; border-left: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); }
.fc-layouts-menu > .fc-layouts-row.on { color: var(--fc-text); font-weight: 400; }
.fc-layouts-dense > .fc-body > .fc-tools { display: none; }
.fc-layouts-small > .fc-cell-h { padding: 2px 6px; font-size: 11px; }
.fc-layouts-small > .fc-cell-h span { display: none; }
.fc-layouts-small > .fc-msg { padding: 2px 6px; font-size: 11px; }
@media (max-width: 1024px) {
  ${many()} { grid-template: none; grid-template-columns: ${track(2)}; grid-auto-rows: calc((100% - 2px) / 3); overflow-y: auto; }
  ${many(' > .fc-cell:first-child')} { grid-area: auto; }
  ${many(' .fc-chart > div')} { touch-action: pan-y !important; }
  .fc-l-6, .fc-l-6s { grid-template: ${track(3)} / ${track(2)}; }
  .fc-l-6s > .fc-cell:first-child { grid-area: auto; }
}
@media (max-width: 640px) {
  ${all()} { grid-template: none; grid-template-columns: minmax(0, 1fr); grid-auto-rows: calc((100% - 1px) / 2); overflow-y: auto; }
  ${all(' > .fc-cell:first-child')} { grid-area: auto; }
  ${all(' .fc-chart > div')} { touch-action: pan-y !important; }
  .fc-pop.fc-layouts-menu { width: auto; }
}`;

export default {
  name: 'layouts',
  order: 300,
  strings,
  css,
  layouts: Object.fromEntries(Object.entries(GRIDS).map(([key, g]) => [key, g.n])),
  state: { cell: normLinks },
  setup(ctx) {
    const { T, ui } = ctx;
    const cfg = ctx.config || {};
    const linking = cfg.links !== false;
    const TITLES = {
      3: T('Three side by side'),
      '3s': T('One large and two small'),
      6: T('Six charts'),
      '6s': T('One large and five small'),
      8: T('Eight charts'),
      '8s': T('One large and seven small'),
      9: T('Nine charts'),
      12: T('Twelve charts'),
      16: T('Sixteen charts'),
    };
    for (const key of ORDER) ctx.layouts.add(key, { title: TITLES[key], icon: ui.icon(`${frame}<path d="${ICONS[key]}"/>`) });

    // ------------------------------------------------------------ links of the tab
    // The switches live on every chart of the tab (cell.x.layouts), so a tab
    // made from a chart inherits them and a closed tab takes them away
    const slice = () => ctx.tab()?.cells[0]?.x?.layouts;
    const links = () => (linking ? linksOf(slice()) : { symbol: false, interval: false, crosshair: false, time: false });
    function writeLinks(next) {
      for (const st of ctx.tab().cells) {
        if (next) (st.x || (st.x = {})).layouts = { ...next };
        else if (st.x) {
          delete st.x.layouts;
          if (!Object.keys(st.x).length) delete st.x;
        }
      }
      ctx.save();
    }
    // What the charts last showed: a change of the symbol or the interval of one chart is passed on to the others
    const seen = new WeakMap();
    const remember = (cell) => seen.set(cell, { ref: cell.st.ref, tf: cell.st.tf });
    let passing = false;
    function pass(from, what) {
      if (passing) return;
      passing = true;
      try {
        for (const other of ctx.cells()) {
          if (other === from) continue;
          if (what.symbol && other.st.ref !== from.st.ref) ctx.setSymbol(other, from.st.ref);
          if (what.interval && other.st.tf !== from.st.tf) ctx.setInterval(other, from.st.tf);
        }
      } finally {
        passing = false;
      }
    }
    function setLink(name, on) {
      if (!linking || !LINK_KEYS[name]) return;
      writeLinks(withLink(slice(), name, Boolean(on)));
      const cell = ctx.active();
      if (on && cell && (name === 'symbol' || name === 'interval')) pass(cell, { [name]: true });
      if (name === 'crosshair' && !on) clearCross(null);
      ctx.emit('layouts:link', links());
    }
    ctx.on('cell:load', (cell) => {
      const was = seen.get(cell);
      remember(cell);
      if (passing || !was || !linking || ctx.cells().length < 2) return;
      const now = links();
      const what = { symbol: now.symbol && was.ref !== cell.st.ref, interval: now.interval && was.tf !== cell.st.tf };
      if (what.symbol || what.interval) pass(cell, what);
    });
    // The chart may have settled on another interval than asked (the symbol does not have it)
    ctx.on('cell:ready', remember);

    // ------------------------------------------------------------ crosshair and time position
    // The source is the chart under the pointer: what the others do in answer is not passed on again
    let hover = null;
    let crossJob = 0;
    let crossWant = null;
    let timeJob = 0;
    const later = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16));
    const unlater = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));
    function clearCross(except) {
      for (const other of ctx.cells()) {
        if (other === except || !other.raw?.length) continue;
        try {
          other.chart.executeAction('onCrosshairChange', null);
        } catch {
          // an engine without executeAction: no shared crosshair
        }
      }
    }
    function drawCross() {
      crossJob = 0;
      const want = crossWant;
      crossWant = null;
      if (!want || want.cell !== hover || !links().crosshair) return;
      for (const other of ctx.cells()) {
        if (other === want.cell || !other.raw?.length) continue;
        try {
          const at = other.chart.convertToPixel({ timestamp: want.timestamp }, { paneId: 'candle_pane' });
          // y above the pane: the vertical line and the legend only, the price lines stay with their own chart
          if (Number.isFinite(at?.x)) other.chart.executeAction('onCrosshairChange', { x: at.x, y: -1000, paneId: 'candle_pane' });
        } catch {
          // the chart is between two loads
        }
      }
    }
    function onCross(cell, data) {
      if (hover !== cell || !Number.isFinite(data?.x) || ctx.cells().length < 2 || !links().crosshair) return;
      let timestamp = null;
      try {
        timestamp = cell.chart.convertFromPixel({ x: data.x }, { paneId: 'candle_pane' })?.timestamp;
      } catch {
        return;
      }
      if (!Number.isFinite(timestamp)) return;
      crossWant = { cell, timestamp };
      if (!crossJob) crossJob = later(drawCross);
    }
    function moveTime(cell) {
      timeJob = 0;
      if (hover !== cell || !links().time) return;
      try {
        const list = cell.chart.getDataList();
        const range = cell.chart.getVisibleRange();
        if (!list.length || !range) return;
        const atEnd = range.realTo >= list.length;
        const right = list[Math.max(0, Math.min(list.length - 1, range.realTo - 1))];
        const space = cell.chart.getBarSpace?.();
        for (const other of ctx.cells()) {
          if (other === cell || !other.raw?.length) continue;
          if (other.st.tf === cell.st.tf && Number.isFinite(space?.bar)) other.chart.setBarSpace(space.bar);
          if (atEnd) other.chart.scrollToRealTime();
          else other.chart.scrollToTimestamp(right.timestamp);
        }
      } catch {
        // the chart is between two loads
      }
    }
    const onMove = (cell) => {
      if (hover !== cell || ctx.cells().length < 2 || !links().time) return;
      if (!timeJob) timeJob = later(() => moveTime(cell));
    };

    // ------------------------------------------------------------ small charts
    const sizes = new WeakMap();
    const wasCompact = new WeakSet();
    const compactOn = cfg.compact !== false;
    const tools = ctx.root.querySelector('.fc-tools');
    const gridBox = () => ctx.cells()[0]?.box.parentNode || null;
    // With several charts on screen the indicator panes of every chart share at
    // most 40% of its height (paneHeight): a chart of regular size but low — four
    // on a laptop, with volume and RSI — would otherwise leave the candles a strip
    function fitPanes(cell) {
      const size = sizes.get(cell);
      if (!size && !(compactOn && ctx.cells().length > 1)) return;
      const subs = cell.st.inds.filter((x) => !x.main);
      for (const x of subs) cell.chart.setPaneOptions({ id: `sub_${x.n}`, height: paneHeight(cell.box.clientHeight, subs.length, x.n === 'VOL' ? 72 : 96), minHeight: 14 });
    }
    // A small chart shows about as many candles as a big one, not a dozen wide ones
    function fitBars(cell) {
      if (sizes.get(cell) && cell.raw?.length) cell.chart.setBarSpace(barSpaceFor(cell.box.clientWidth));
    }
    function styleCell(cell) {
      const size = sizes.get(cell) || '';
      if (!size && !wasCompact.has(cell)) return;
      cell.chart.setStyles(lookOf(size));
      if (size) {
        wasCompact.add(cell);
        cell.chart.setStyles(smallLegend());
      } else wasCompact.delete(cell);
    }
    let measureJob = 0;
    function measure() {
      measureJob = 0;
      const cells = ctx.cells();
      const grid = gridBox();
      if (!cells.length || !grid) return;
      // the largest chart decides about the toolbar: "one large and several small" keeps it for the large one
      let w = 0;
      let h = 0;
      for (const cell of cells) {
        const cw = cell.box.clientWidth;
        const ch = cell.box.clientHeight;
        w = Math.max(w, cw);
        h = Math.max(h, ch);
        const size = compactOn && cells.length > 1 ? sizeClass(cw, ch) : '';
        if ((sizes.get(cell) || '') === size) {
          fitPanes(cell);
          continue;
        }
        const before = sizes.get(cell) || '';
        sizes.set(cell, size);
        cell.box.classList.toggle('fc-layouts-small', Boolean(size));
        // the core puts the full theme and the regular pane heights back; 'cell:look' and 'cell:indicators' then make them compact
        if (cell.raw?.length || before) {
          ctx.applyLook(cell);
          if (before && !size) ctx.applyIndicators(cell);
          else fitPanes(cell);
          if (!before) fitBars(cell);
        }
      }
      const shown = tools && !ctx.root.classList.contains('fc-layouts-dense');
      const cols = Math.max(1, Math.round(grid.clientWidth / Math.max(1, w)));
      ctx.root.classList.toggle('fc-layouts-dense', compactOn && isDense(cells.length, w, h, cols, shown ? tools.offsetWidth : 0));
    }
    const measureSoon = () => {
      if (!measureJob) measureJob = later(measure);
    };
    ctx.on('cell:look', styleCell);
    ctx.on('cell:indicators', fitPanes);
    // a view the user had (another tab and back, a reload) wins over the fitted width
    ctx.on('cell:ready', (cell) => {
      if (!cell.viewPut) fitBars(cell);
    });
    ctx.on('resize', measureSoon);
    ctx.on('tab:change', measure);

    // ------------------------------------------------------------ refreshes
    // A chart scrolled out of the grid (a phone shows two of sixteen) does not refresh
    const offscreen = new WeakSet();
    const byBox = new WeakMap();
    const watch = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
          for (const e of entries) {
            const cell = byBox.get(e.target);
            if (!cell) continue;
            if (e.isIntersecting) offscreen.delete(cell);
            else offscreen.add(cell);
          }
        })
      : null;
    const beats = new WeakMap();
    ctx.filter('poll', (ok, cell, beat) => {
      if (ok === false) return undefined;
      if (offscreen.has(cell)) return false;
      const n = ctx.cells().length;
      // a core without the common beat: count the chart's own refreshes
      let at = beat;
      if (!Number.isFinite(at)) {
        at = (beats.get(cell) || 0) + 1;
        beats.set(cell, at);
      }
      return pollTurn(n, at, slotOf(ctx.tab().cells, cell.i), cell === ctx.active()) ? undefined : false;
    });

    // Touch on a grid that scrolls (a big layout on a phone or a tablet): the
    // engine takes every touch on a chart for itself, so a swipe that starts
    // mostly up or down is taken away from it — the engine gets a cancel, the
    // browser scrolls the grid (the charts there have touch-action: pan-y).
    // A swipe sideways and a long tap (the crosshair under the finger) stay with the chart.
    function bindTouch(cell) {
      let touch = null;
      const how = { capture: true, passive: true };
      cell.box.addEventListener('touchstart', (e) => {
        const grid = gridBox();
        const one = e.touches?.length === 1 ? e.touches[0] : null;
        touch = one && grid && grid.scrollHeight > grid.clientHeight + 2 ? { x: one.clientX, y: one.clientY, at: Date.now() } : null;
      }, how);
      cell.box.addEventListener('touchmove', (e) => {
        if (!touch) return;
        const one = e.touches?.[0];
        const dx = Math.abs((one?.clientX ?? touch.x) - touch.x);
        const dy = Math.abs((one?.clientY ?? touch.y) - touch.y);
        // the same threshold as the engine's: both decide on the same move
        if (dx + dy < 5) return;
        const scroll = e.touches.length === 1 && dy > dx && Date.now() - touch.at < 450;
        touch = null;
        if (!scroll) return;
        const cancel = new Event('touchcancel', { bubbles: true });
        cancel.changedTouches = [];
        document.documentElement.dispatchEvent(cancel);
      }, how);
    }

    ctx.on('cell:create', (cell) => {
      remember(cell);
      byBox.set(cell.box, cell);
      watch?.observe(cell.box);
      bindTouch(cell);
      cell.box.addEventListener('pointerenter', () => {
        hover = cell;
      });
      cell.box.addEventListener('pointerleave', () => {
        if (hover !== cell) return;
        hover = null;
        crossWant = null;
        if (links().crosshair) clearCross(cell);
      });
      if (!linking) return;
      cell.chart.subscribeAction('onCrosshairChange', (data) => onCross(cell, data));
      cell.chart.subscribeAction('onScroll', () => onMove(cell));
      cell.chart.subscribeAction('onZoom', () => onMove(cell));
    });
    ctx.on('cell:dispose', (cell) => {
      watch?.unobserve(cell.box);
      if (hover === cell) hover = null;
    });
    ctx.on('destroy', () => {
      watch?.disconnect();
      if (crossJob) unlater(crossJob);
      if (timeJob) unlater(timeJob);
      if (measureJob) unlater(measureJob);
      ctx.root.classList.remove('fc-layouts-dense');
    });

    // ------------------------------------------------------------ the layout menu
    const LINKS = [['symbol', T('Symbol')], ['interval', T('Interval')], ['crosshair', T('Crosshair')], ['time', T('Time position')]];
    ctx.on('popup', (name, box) => {
      if (name !== 'layout') return;
      box.classList.add('fc-layouts-menu');
      const tiles = [...box.children];
      for (const b of tiles) {
        b.classList.add('fc-layouts-tile');
        // the tile shows the icon only: the name goes to the tooltip (with the reason when the core disabled it)
        b.title = b.title ? `${b.textContent} — ${b.title}` : b.textContent;
        b.setAttribute('aria-label', b.title);
      }
      // three charts go before four: the menu reads by the number of charts
      const first = tiles.findIndex((b) => b.textContent === TITLES[3]);
      if (first > 0) for (const b of tiles.slice(first, first + 2)) box.insertBefore(b, tiles[first - 1]);
      if (!linking) return;
      const head = ui.el('div', 'fc-hint fc-layouts-row fc-layouts-head');
      head.textContent = T('Shared by the charts of the tab');
      box.appendChild(head);
      const now = links();
      for (const [key, label] of LINKS) {
        const b = ui.btn(`fc-mi fc-layouts-row${now[key] ? ' on' : ''}`, `<i class="fc-layouts-box"></i><span>${ui.esc(label)}</span>`);
        b.setAttribute('role', 'menuitemcheckbox');
        b.setAttribute('aria-checked', now[key] ? 'true' : 'false');
        b.addEventListener('click', () => {
          const on = !links()[key];
          setLink(key, on);
          b.classList.toggle('on', on);
          b.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        box.appendChild(b);
      }
    });

    ctx.expose({
      layouts: {
        list: () => ORDER.map((key) => ({ key, charts: GRIDS[key].n })),
        links,
        link: setLink,
      },
    });
  },
};
