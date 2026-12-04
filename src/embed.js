// Fire Charts — the embedded mode: one chart inside a page of yours instead
// of the whole terminal (createFireChart(el, { embed: { symbol: 'AAPL' } })).
//
// What the mode changes: no tabs, no layouts, no bottom bar; one compact bar
// (a row above the chart or a strip over it), the drawing toolbar opens by
// its button, menus and dialogs open in a layer above the page (they are not
// cut by a small container), and the page keeps scrolling through the chart —
// a vertical swipe and a plain wheel belong to the page, a horizontal drag,
// a pinch and Ctrl + wheel to the chart.
//
// This file holds the parts of the mode that do not need the shell: the
// options, the one-chart state, the page-scroll rules and the keyboard. The
// shell (fire-charts.js) calls them; docs/API.md, "Embedded chart".

/** What `options.embed` may hold and what it means when a key is left out. */
export const EMBED_DEFAULTS = {
  // The symbol and the interval of the chart; without them — the saved ones
  symbol: null,
  interval: null,
  // 'top' — the bar is a row above the chart; 'over' — a strip over its top
  // left corner (the chart keeps the whole container)
  bar: 'top',
  // Symbol search, the row of intervals, the "Full screen" button, the zoom
  // buttons, the drawing toolbar, the engine's own O/H/L/C line
  search: false,
  intervals: true,
  fullscreen: true,
  zoom: true,
  tools: true,
  legend: true,
  // How many candles the first frame shows (0 — as the engine decides) and
  // how many pixels stay free between the last candle and the price axis
  bars: 0,
  gap: 0,
  // A vertical swipe and a plain wheel scroll the page, not the chart
  pageScroll: true,
};

const BARS_MIN = 10;
const BARS_MAX = 2000;

/**
 * Normalizes `options.embed`. Returns null for a regular terminal.
 * `okRef(ref)` and `intervals` come from calc.js.
 */
export function embedOptions(raw, okRef = () => true, intervals = []) {
  if (!raw) return null;
  const o = raw && typeof raw === 'object' ? raw : {};
  const flag = (key) => (typeof o[key] === 'boolean' ? o[key] : EMBED_DEFAULTS[key]);
  const bars = Math.floor(Number(o.bars));
  return {
    symbol: typeof o.symbol === 'string' && okRef(o.symbol) ? o.symbol : null,
    interval: intervals.includes(o.interval) ? o.interval : null,
    bar: o.bar === 'over' ? 'over' : 'top',
    search: flag('search'),
    intervals: flag('intervals'),
    fullscreen: flag('fullscreen'),
    zoom: flag('zoom'),
    tools: flag('tools'),
    legend: flag('legend'),
    bars: bars >= BARS_MIN && bars <= BARS_MAX ? bars : 0,
    gap: Number(o.gap) > 0 ? Math.min(400, Number(o.gap)) : 0,
    pageScroll: flag('pageScroll'),
  };
}

/**
 * Bar space and right offset that put `n` candles across a price pane `width`
 * pixels wide with `gap` free pixels after the last one (never more than half
 * of the pane): { bar, right }, or null when there is nothing to fit.
 */
export function fitSpace(width, n, gap = 0) {
  if (!(width > 0) || !(n > 0)) return null;
  const free = Math.max(0, Math.min(width / 2, Number(gap) || 0));
  const bar = (width - free) / n;
  return { bar, right: Math.max(free, bar / 2) };
}

/**
 * When the legends of indicators (name, values, the gear and the cross) are on
 * screen in an embedded chart `height` pixels high: on a tall chart always, on
 * a lower one only next to the crosshair, on a very low one never — there they
 * would cover the candles. Indicators are still managed from the Indicators dialog.
 */
export const legendRule = (height) => (!(height > 0) || height >= 240 ? 'always' : height >= 180 ? 'follow_cross' : 'none');

/**
 * The state of an embedded terminal: one tab with one chart. The chart keeps
 * what the saved one had (type, scale, indicators, slices of feature modules)
 * and takes the symbol and the interval of the options. Drawings, drawing
 * options and the modules' own data stay as they are. Changes `state`.
 */
export function embedState(state, emb, normCell) {
  const tab = state.tabs.find((t) => t.id === state.cur) || state.tabs[0] || {};
  const src = (tab.cells || [])[tab.on] || (tab.cells || [])[0] || {};
  const ref = emb.symbol || src.ref;
  const cell = normCell({ ...src, ref, tf: emb.interval || src.tf }, ref);
  const id = tab.id || 'embed';
  state.tabs = [{ id, layout: '1', cells: [cell], on: 0 }];
  state.cur = id;
  return state;
}

/**
 * Whose is a wheel event over an embedded chart: 'page' — a plain vertical
 * wheel scrolls the page; 'zoom' — Ctrl or ⌘ + wheel (a touchpad pinch
 * arrives as Ctrl + wheel) zooms the chart; 'scroll' — a horizontal wheel
 * and Shift + wheel scroll the history.
 */
export function wheelOwner(e) {
  if (e.ctrlKey || e.metaKey) return 'zoom';
  if (Math.abs(e.deltaX || 0) > Math.abs(e.deltaY || 0) || e.shiftKey) return 'scroll';
  return 'page';
}

/**
 * Lets the page scroll through an embedded chart.
 *
 * The engine takes every touch move and every wheel turn for itself. Here a
 * vertical swipe is given back to the browser (the engine has a switch for
 * that; it is turned on, and the container allows a vertical pan), and a
 * plain wheel never reaches the engine. `busy()` — the chart needs the
 * gesture now (a drawing tool is armed, a drawing is selected, the chart
 * fills the window): then nothing is given away.
 *
 * Returns { touch, sync(), off() }: `touch` is false when the engine build
 * has no such switch — the host should then keep the chart off touch
 * screens; `sync()` re-reads `busy()` (call it when the answer may have
 * changed — the browser decides who owns a touch before the first move).
 */
export function pageScroll(chart, holder, busy = () => false) {
  const box = holder?.firstElementChild || null;
  const ev = chart?._chartEvent?._event || null;
  const o = ev?._options || null;
  const can = Boolean(box?.style && o && typeof o.treatVertDragAsPageScroll === 'function');
  const was = can ? { fn: o.treatVertDragAsPageScroll, action: box.style.touchAction, chain: box.style.overscrollBehavior } : null;
  const sync = () => {
    if (!can) return;
    box.style.touchAction = busy() ? 'none' : 'pan-y';
    box.style.overscrollBehavior = busy() ? 'none' : 'auto';
  };
  if (can) {
    // A finger that holds the crosshair (a long press) moves it in every direction
    o.treatVertDragAsPageScroll = () => !(ev._longTapActive || busy());
    sync();
  }
  const onWheel = (e) => {
    if (busy()) return;
    const owner = wheelOwner(e);
    // The page's wheel never reaches the engine; zooming and a horizontal wheel are the engine's own
    if (owner === 'page') return e.stopPropagation();
    // Shift + a vertical wheel: some browsers turn it into a horizontal one, the rest are helped here
    if (owner === 'scroll' && Math.abs(e.deltaY || 0) > Math.abs(e.deltaX || 0)) {
      e.stopPropagation();
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : 1;
      chart.scrollByDistance?.(-e.deltaY * k);
    }
  };
  holder?.addEventListener?.('wheel', onWheel, { capture: true, passive: false });
  return {
    touch: can,
    sync,
    off() {
      holder?.removeEventListener?.('wheel', onWheel, { capture: true });
      if (!can) return;
      o.treatVertDragAsPageScroll = was.fn;
      box.style.touchAction = was.action;
      box.style.overscrollBehavior = was.chain;
    },
  };
}

/**
 * What a key does on a focused embedded chart: { scroll: px } (positive —
 * into the past), { zoom: factor }, { to: 'latest' | 'oldest' } or null.
 * `width` is the width of the price pane, `bar` — of one candle.
 */
export function keyAction(e, { width = 300, bar = 6 } = {}) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const step = Math.max(bar, e.shiftKey ? width * 0.8 : width / 10);
  if (e.key === 'ArrowLeft') return { scroll: step };
  if (e.key === 'ArrowRight') return { scroll: -step };
  if (e.key === '+' || e.key === '=') return { zoom: 1.25 };
  if (e.key === '-' || e.key === '_') return { zoom: 0.8 };
  if (e.key === 'End') return { to: 'latest' };
  if (e.key === 'Home') return { to: 'oldest' };
  return null;
}

/**
 * The height a popup may have: no taller than `room` less `gap` at both
 * edges. A taller one — the menu of a group of drawing tools on a low window —
 * gets this height and scrolls inside. Null when it fits.
 */
export function popCap(height, room, gap = 6) {
  const max = Math.floor(room - 2 * gap);
  return Number.isFinite(max) && max > 0 && height > max ? max : null;
}

/**
 * The room for a popup inside the terminal: the part of the terminal that is in
 * the window (`rTop` — its top in the window, `rHeight` — its height, `winH` —
 * the window's height). The terminal cuts off what goes past its edges, so a
 * popup must fit in it; when almost none of it is on screen (less than `min`),
 * the whole terminal, as far as the window allows.
 */
export function popRoom({ rTop, rHeight, winH = Infinity, min = 200 }) {
  const seen = Math.min(winH, rTop + rHeight) - Math.max(0, rTop);
  return seen >= min ? seen : Math.min(winH, rHeight);
}

/**
 * Whether an open popup must be sized and placed again: its height changed
 * since the last fit (a module filled it after opening — the alerts window gets
 * its list from the server). A pixel of rounding is not a change.
 */
export function refitNeeded(seen, now) {
  return Number.isFinite(now) && Math.abs(now - (Number(seen) || 0)) > 1;
}

/**
 * The top of a popup inside the terminal, in the terminal's coordinates.
 * `top` — the wanted one (under the anchor, or beside it with `side`), `aTop` —
 * the anchor's top, `rTop`/`rHeight` — the terminal's top in the window and its
 * height, `h` — the popup's height (already capped by popCap with popRoom),
 * `winH` — the window's height. The popup stays within the part of the
 * terminal that is in the window; a menu that does not fit under its anchor
 * opens above it. Never above the terminal's top: the terminal cuts it off.
 */
export function popTop({ top, side = false, aTop, rTop, rHeight, h, winH = Infinity, gap = 6 }) {
  const lo = Math.max(gap, gap - rTop);
  const hi = Math.min(rHeight - h - gap, winH - rTop - h - gap);
  if (hi >= lo) {
    if (!side && top > hi && aTop - rTop - h - gap >= lo) top = aTop - rTop - h - gap;
    return Math.max(lo, Math.min(top, hi));
  }
  // Does not fit in what of the terminal is on screen: within the terminal, its top first
  return Math.max(gap, Math.min(top, rHeight - h - gap));
}

/**
 * Where a popup goes in the layer above the page. `a` — the anchor's box,
 * `size` — of the popup, `view` — of the window; all in window coordinates.
 * Under the anchor (to the right of it with `side`), moved so that the whole
 * popup is on screen, and above the anchor when there is no room below.
 */
export function popPlace(a, size, view, { side = false, gap = 6 } = {}) {
  let left = side ? a.right + gap : a.left;
  let top = side ? a.top : a.bottom + gap;
  if (!side && top + size.height > view.height - gap && a.top - gap - size.height >= gap) top = a.top - gap - size.height;
  left = Math.max(gap, Math.min(left, view.width - size.width - gap));
  top = Math.max(gap, Math.min(top, view.height - size.height - gap));
  return { left, top };
}
