// Fire Charts — a price scale set by hand stays set. Dragging or wheeling the
// price axis gives the engine (KLineChart 10) a manual range: the axis stops
// fitting itself to the candles until a double click on it. But the engine
// also goes back to the automatic range whenever an axis is overridden
// (chart.overrideYAxis — a new look, a scale type, an inverted axis, the gaps
// of an embedded chart) and when the chart is given a new symbol, period or
// data loader. Whatever the chart does by itself — a theme repaint, a narrower
// box, a reload over a hole in the bars — goes through keepPriceScale: the
// manual ranges are written down before and put back after, on every axis that
// still has the same scale type (log, percent and normal ranges are not
// interchangeable). What the user asks for — the "Auto" button, another scale
// type, a double click — is not wrapped and fits the axis again.

/** The axes of a pane whose range is manual now: [{ id, name, range }]. */
export function manualScales(chart, paneId = 'candle_pane') {
  const out = [];
  try {
    for (const ax of chart?.getYAxes?.({ paneId }) || []) {
      if (ax?.getAutoCalcTickFlag?.() !== false) continue;
      const range = ax.getRange?.();
      if (range && Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from) out.push({ id: ax.id, name: ax.name, range: { ...range } });
    }
  } catch {
    // an engine without these calls: nothing is kept
  }
  return out;
}

/** Puts `saved` (manualScales) back on the axes with the same id and scale type that fit themselves now; the number of axes restored. */
export function restoreScales(chart, saved, paneId = 'candle_pane') {
  if (!Array.isArray(saved) || !saved.length) return 0;
  let n = 0;
  try {
    for (const ax of chart?.getYAxes?.({ paneId }) || []) {
      const was = saved.find((s) => s.id === ax?.id);
      if (!was || was.name !== ax.name || ax.getAutoCalcTickFlag?.() !== true || typeof ax.setRange !== 'function') continue;
      ax.setRange({ ...was.range });
      n++;
    }
    // The engine lays out on the next microtask: the axis ticks are built from the range put back
    if (n) chart.layout?.({ update: true, buildYAxisTick: true });
  } catch {
    // the axis fits itself, as before
  }
  return n;
}

/** Runs `fn` and keeps the manual price ranges of `paneId` through it; returns what `fn` returns. */
export function keepPriceScale(chart, fn, paneId = 'candle_pane') {
  const saved = manualScales(chart, paneId);
  try {
    return fn();
  } finally {
    restoreScales(chart, saved, paneId);
  }
}
