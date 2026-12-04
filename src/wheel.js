// Fire Charts — the wheel over the price scale, the way traders expect it: turned
// down (towards the user) it squeezes the candles — the price range gets wider;
// turned up it stretches them. The engine (KLineChart 10) does the opposite there
// (a turn down scales the axis by 1 − 0.05 and the candles grow), while over the
// candles its wheel is already the usual one: down — zoom out, more candles.
//
// So a vertical wheel over the price scale of any pane is turned over before the
// engine sees it: the event is stopped on the chart's box and the same one with the
// signs of its deltas swapped goes to the same target. A touchpad pinch (Ctrl +
// wheel) gets the same turn — spreading the fingers stretches; the small steps of a
// touchpad keep their size. A wheel the page has taken (an embedded chart lets a
// plain wheel scroll the page — embed.js, pageScroll stops it first) is left alone.

/** Whether (x, y) px of the chart is over the price scale: right of `main` — { left, width } of the price pane's main area. */
export function overPriceScale(main, x) {
  return Boolean(main) && Number.isFinite(main.width) && x > (Number(main.left) || 0) + main.width;
}

/** The init of a wheel event that turns `e` over: deltas with the other sign, the rest as it was. */
export function flippedWheel(e) {
  return {
    deltaX: -(e.deltaX || 0),
    deltaY: -(e.deltaY || 0),
    deltaZ: e.deltaZ || 0,
    deltaMode: e.deltaMode || 0,
    clientX: e.clientX,
    clientY: e.clientY,
    screenX: e.screenX,
    screenY: e.screenY,
    ctrlKey: Boolean(e.ctrlKey),
    shiftKey: Boolean(e.shiftKey),
    altKey: Boolean(e.altKey),
    metaKey: Boolean(e.metaKey),
    bubbles: true,
    cancelable: true,
  };
}

/**
 * Turns the vertical wheel over the price scale of `chart` (inside `holder`) the usual way.
 * Returns { off() }.
 */
export function priceScaleWheel(chart, holder) {
  const Wheel = globalThis.WheelEvent;
  if (!holder?.addEventListener || typeof Wheel !== 'function') return { off() {} };
  const ours = new WeakSet();
  const onWheel = (e) => {
    // Ours (already turned), taken by the page, or a horizontal wheel (it scrolls the history)
    if (ours.has(e) || e.cancelBubble || Math.abs(e.deltaX || 0) > Math.abs(e.deltaY || 0) || !e.deltaY) return;
    const r = holder.getBoundingClientRect();
    if (!overPriceScale(chart.getSize?.('candle_pane', 'main'), e.clientX - r.left)) return;
    const target = e.target;
    if (!target?.dispatchEvent) return;
    e.stopPropagation();
    e.preventDefault();
    const flip = new Wheel('wheel', flippedWheel(e));
    ours.add(flip);
    target.dispatchEvent(flip);
  };
  holder.addEventListener('wheel', onWheel, { capture: true, passive: false });
  return { off: () => holder.removeEventListener('wheel', onWheel, { capture: true }) };
}
