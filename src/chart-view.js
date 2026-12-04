// Fire Charts — the view of a chart outlives the chart. A tab of the terminal
// builds its charts anew each time it is opened (the charts of the tab left
// are disposed), and a browser may drop a hidden page and load it again. What
// the user set by hand on a chart — the width of the candles, the place in the
// history, a price range dragged or wheeled on the price axis — is written
// down when the chart goes (takeView) and put back on the next chart of the
// same symbol, interval, kind, scale type and layout once its first bars are in
// (putView). The view is not a part of the saved state: it lives in memory
// and in the session storage of this browser tab (normViews checks what comes
// back from there), so another device or a shared link opens as before.

import { manualScales, restoreScales } from './price-scale.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// The fields of an engine price range (KLineChart 10: from/to, real*, display*)
const RANGE_KEYS = ['from', 'to', 'range', 'realFrom', 'realTo', 'realRange', 'displayFrom', 'displayTo', 'displayRange'];
/** At most this many views are kept: one per chart of every tab */
export const VIEW_LIMITS = Object.freeze({ views: 160, axes: 4, key: 80, text: 64 });

/**
 * What the user sees on `chart` now: { bar, live, right, at, y } or null.
 * bar — the width of a candle; live — the last candle is on screen, `right`
 * px of space after it; otherwise `at` — the time of the candle at the right
 * edge; y — the price ranges set by hand (manualScales), with the axis order.
 */
export function takeView(chart) {
  try {
    const list = chart?.getDataList?.() || [];
    const bar = num(chart?.getBarSpace?.()?.bar);
    if (!list.length || !bar) return null;
    const range = chart.getVisibleRange?.() || {};
    const to = num(range.realTo) ?? num(range.to);
    const live = to === null || to >= list.length;
    const view = { bar, live };
    if (live) view.right = Math.max(0, num(chart.getOffsetRightDistance?.()) ?? 0);
    else view.at = list[Math.max(0, Math.min(list.length - 1, Math.round(to) - 1))].timestamp;
    const axes = chart.getYAxes?.({ paneId: 'candle_pane' }) || [];
    const y = manualScales(chart).map((s) => ({ ...s, i: axes.findIndex((a) => a?.id === s.id) }));
    if (y.length) view.y = y;
    return view;
  } catch {
    // an engine without these calls: nothing to keep
    return null;
  }
}

/** Puts a view (takeView) on `chart`; true when something was put back. */
export function putView(chart, view) {
  if (!chart || !view || !num(view.bar)) return false;
  try {
    chart.setBarSpace?.(view.bar);
    if (view.live) {
      if (num(view.right) !== null) chart.setOffsetRightDistance?.(view.right);
    } else if (num(view.at) !== null && chart.getDataList?.()?.length) {
      chart.scrollToTimestamp?.(view.at, 0);
      // KLineChart 10 stops a candle short of the one asked: the candle itself goes to the right edge
      const list = chart.getDataList();
      const i = list.findIndex((b) => b.timestamp >= view.at);
      const to = num(chart.getVisibleRange?.()?.realTo);
      if (i >= 0 && to !== null && to - 1 !== i) chart.scrollByDistance?.((to - 1 - i) * view.bar, 0);
    }
    // A new chart has new axis ids: the range goes to the axis in the same place with the same scale type
    if (view.y?.length) {
      const axes = chart.getYAxes?.({ paneId: 'candle_pane' }) || [];
      const ids = new Set(axes.map((a) => a?.id));
      const saved = view.y.map((s) => (ids.has(s.id) || !axes[s.i] ? s : { ...s, id: axes[s.i].id }));
      restoreScales(chart, saved);
    }
    return true;
  } catch {
    // the chart shows its own default view
    return false;
  }
}

/** A view as it may come back from the session storage: clean, or null. */
export function normView(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const bar = num(raw.bar);
  if (!bar || bar < 0.1 || bar > 200) return null;
  const view = { bar, live: raw.live === true };
  if (view.live) view.right = Math.max(0, Math.min(10_000, num(raw.right) ?? 0));
  else {
    const at = num(raw.at);
    if (at === null || at <= 0) return null;
    view.at = at;
  }
  const y = [];
  for (const s of Array.isArray(raw.y) ? raw.y : []) {
    if (y.length >= VIEW_LIMITS.axes || !s || typeof s !== 'object' || !s.range || typeof s.range !== 'object') continue;
    if (typeof s.name !== 'string' || !s.name || s.name.length > VIEW_LIMITS.text) continue;
    const range = {};
    for (const k of RANGE_KEYS) if (num(s.range[k]) !== null) range[k] = s.range[k];
    if (num(range.from) === null || num(range.to) === null || !(range.to > range.from)) continue;
    y.push({ id: typeof s.id === 'string' ? s.id.slice(0, VIEW_LIMITS.text) : '', name: s.name, i: Number.isInteger(s.i) && s.i >= 0 && s.i < 16 ? s.i : 0, range });
  }
  if (y.length) view.y = y;
  return view;
}

/**
 * Remembered views by `<tab id>:<chart number>`: { sig, n, v }. `sig` — the
 * symbol, interval, kind, scale type and layout of a chart: a view goes back
 * only on a chart with the same; `n` — the place of the tab.
 */
export function normViews(raw) {
  const out = new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, x] of Object.entries(raw)) {
    if (out.size >= VIEW_LIMITS.views) break;
    if (typeof key !== 'string' || key.length > VIEW_LIMITS.key || !x || typeof x !== 'object') continue;
    const sig = typeof x.sig === 'string' && x.sig.length <= 400 ? x.sig : null;
    const v = normView(x.v);
    const n = Number.isInteger(x.n) && x.n >= 0 && x.n < 1000 ? x.n : -1;
    if (sig && v) out.set(key, { sig, n, v });
  }
  return out;
}
