// Fire Charts — the last values of indicator lines on the price scale: a label in the
// color of its line on the right axis of the pane the indicator is drawn in (over the
// price, in a pane of its own). The labels stand apart from each other and from the
// label of the last price (`spreadLabels`), a label that has no room is left out. On a
// small chart (layouts of many charts, a phone) there are none: the axis there is narrow
// and the legends are short already.
//
// Switches, both in the settings window of an indicator (the gear in its legend): one for
// all indicators (the slice `state.x.values = { off: 1 }`) and one for this indicator
// (`s.v: 0` of its item in cell.inds). The chart menu is left alone: with an entry of its
// own there the menu would open on every right click over a chart with indicators.
// A hidden indicator has no labels. The labels are drawn by an overlay of this module
// (one per pane, no points to drag, nothing to click) through `createYAxisFigures`, so
// they live on the axis the way the price label does and come along in a snapshot.
import strings from './values.i18n.js';
import { spreadLabels } from '../plugins.js';
import { figureLooks } from '../calc.js';

// Smaller than this (px) — no labels: the price pane of the chart, a pane of an indicator
export const VALUE_RULES = Object.freeze({ width: 420, height: 150, pane: 56, font: 11, padX: 4, padY: 2, gap: 1, reach: 3 });
const OVERLAY = 'fcIndValues';
const GROUP = 'fc-values';

/** The text of a value: the indicator's precision, millions and thousands for big ones (volume). */
export function valueText(v, precision = 2, big = false) {
  if (!Number.isFinite(v)) return '';
  const p = Math.max(0, Math.min(8, Math.round(Number(precision) || 0)));
  if (big) {
    const a = Math.abs(v);
    for (const [k, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= k) return `${(v / k).toFixed(2).replace(/\.?0+$/, '')}${s}`;
  }
  return v.toFixed(p);
}

/** Dark or light text over a label of this color ('#rrggbb', 'rgb(…)', 'rgba(…)'). */
export function inkOn(color) {
  const c = String(color || '').trim();
  let rgb = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1];
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const m = /^rgba?\(([^)]+)\)$/i.exec(c);
    if (m) rgb = m[1].split(',').slice(0, 3).map((x) => Number.parseFloat(x));
  }
  if (!rgb || rgb.some((x) => !Number.isFinite(x))) return '#ffffff';
  const [r, g, b] = rgb.map((x) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#111111' : '#ffffff';
}

/**
 * The labels of one pane: `lines` — [{ value, color, text }], `toPixel(value)` — the y
 * of a value, `height` — the pane, `block` — the y of the price label (or null). Returns
 * [{ y, color, text }] of the labels that found room.
 */
export function placeValues(lines, { toPixel, height, block = null, size = VALUE_RULES.font + 2 * VALUE_RULES.padY + 2 } = {}) {
  const items = lines.map((l) => ({ pos: toPixel(l.value), size, weight: 1 }));
  // The label of the last price stays where it is: the values step aside
  if (Number.isFinite(block)) items.push({ pos: block, size, weight: 1e6 });
  const at = spreadLabels(items, { min: 0, max: height, gap: VALUE_RULES.gap, reach: VALUE_RULES.reach });
  const out = [];
  lines.forEach((l, i) => {
    if (at[i] !== null && Number.isFinite(at[i])) out.push({ y: at[i], color: l.color, text: l.text });
  });
  return out;
}

/** What one indicator puts on the axis: its drawn lines with a value at the last candle. */
export function indicatorValues(indicator, styles) {
  const res = Array.isArray(indicator?.result) ? indicator.result : [];
  const last = res[res.length - 1];
  if (!last || indicator.visible === false) return [];
  const out = [];
  for (const look of figureLooks(indicator, styles)) {
    const v = last[look.key];
    const color = look.style.color || look.style.borderColor;
    if (typeof v !== 'number' || !Number.isFinite(v) || typeof color !== 'string' || /^rgba\([^)]*,\s*0\s*\)$/.test(color) || color === 'transparent') continue;
    out.push({ value: v, color, text: valueText(v, indicator.precision, indicator.shouldFormatBigNumber) });
  }
  return out;
}

export default {
  name: 'values',
  order: 520,
  strings,
  state: {
    // Only the switch for all indicators; per indicator — `s.v` of its item in cell.inds
    norm: (raw) => (raw && typeof raw === 'object' && raw.off === 1 ? { off: 1 } : undefined),
  },
  setup(ctx) {
    const { T, K } = ctx;
    const byChart = new WeakMap(); // engine chart → cell
    const looks = new WeakMap(); // cell → the indicator part of the chart's styles (cached at cell:look)
    const allOff = () => ctx.store.get()?.off === 1;
    const entryOf = (cell, ind, paneId) => cell.st.inds.find((x) => x.n === ind.name && Boolean(x.main) === (paneId === 'candle_pane'));
    // A pane of an indicator unfolded on the whole chart (features/maximize.js) folds the price pane
    // to nothing: the chart is not small then — the unfolded pane is measured instead
    const unfolded = (cell, paneId) => paneId !== 'candle_pane' && cell.chart.getPaneOptions?.(paneId)?.state === 'maximize';
    const small = (cell, paneId) => {
      const s = cell.chart.getSize?.(unfolded(cell, paneId) ? paneId : 'candle_pane', 'main');
      return !s || s.width < VALUE_RULES.width || s.height < VALUE_RULES.height;
    };
    K.registerOverlay({
      name: OVERLAY,
      totalStep: 2,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: () => [],
      createYAxisFigures: ({ chart, overlay, bounding, yAxis }) => {
        const cell = byChart.get(chart);
        const paneId = overlay.paneId;
        if (!cell || allOff() || !ctx.cells().includes(cell) || small(cell, paneId)) return [];
        if (paneId !== 'candle_pane' && !(bounding.height >= VALUE_RULES.pane)) return [];
        const styles = looks.get(cell) || chart.getStyles?.()?.indicator;
        const lines = [];
        for (const ind of [].concat(chart.getIndicators?.({ paneId }) || [])) {
          const x = entryOf(cell, ind, paneId);
          // Only the user's indicators (not the drawings of modules), shown, with the switch on
          if (!x || x.h === 1 || x.s?.v === 0) continue;
          lines.push(...indicatorValues(ind, styles));
        }
        if (!lines.length) return [];
        const toPixel = (v) => yAxis.convertToPixel(v);
        const bars = chart.getDataList?.() || [];
        const close = paneId === 'candle_pane' ? bars[bars.length - 1]?.close : null;
        const block = Number.isFinite(close) ? toPixel(close) : null;
        const left = Boolean(yAxis?.isFromZero?.());
        const font = ctx.theme.font;
        return placeValues(lines, { toPixel, height: bounding.height, block }).map((l) => ({
          type: 'text',
          ignoreEvent: true,
          attrs: { x: left ? 0 : bounding.width, y: l.y, text: l.text, align: left ? 'left' : 'right', baseline: 'middle' },
          styles: { style: 'fill', color: inkOn(l.color), backgroundColor: l.color, borderColor: l.color, borderSize: 0, borderRadius: 2, size: VALUE_RULES.font, family: font, weight: 'normal', paddingLeft: VALUE_RULES.padX, paddingRight: VALUE_RULES.padX, paddingTop: VALUE_RULES.padY, paddingBottom: VALUE_RULES.padY },
        }));
      },
    });

    // One overlay per pane that has indicators of the user: over the price and under it
    const mount = (cell) => {
      if (!cell?.chart?.createOverlay) return;
      byChart.set(cell.chart, cell);
      cell.chart.removeOverlay?.({ groupId: GROUP });
      const panes = new Set(cell.st.inds.filter((x) => x.h !== 1).map((x) => (x.main ? 'candle_pane' : `sub_${x.n}`)));
      for (const paneId of panes) cell.chart.createOverlay({ name: OVERLAY, groupId: GROUP, paneId, lock: true, points: [{ value: 0 }] });
    };
    const remember = (cell) => {
      try {
        looks.set(cell, cell.chart.getStyles?.()?.indicator);
      } catch {
        looks.delete(cell);
      }
    };
    ctx.on('cell:indicators', mount);
    ctx.on('cell:look', remember);
    // Set up late (lazy.js, after the first chart has its candles): the charts there are now
    for (const cell of ctx.cells()) {
      remember(cell);
      mount(cell);
    }
    // The switch for all indicators changed (here or on another device): the axes are drawn anew
    const repaint = () => ctx.cells().forEach((cell) => cell.chart.resize?.());
    ctx.on('state:load', repaint);
    const setAll = (on) => {
      ctx.store.set(on ? undefined : { off: 1 });
      repaint();
    };
    // The settings window of an indicator (ctx.ui event 'popup', name 'indicator'): both switches
    ctx.on('popup', (name, box, cell, entry) => {
      if (name !== 'indicator' || !box || !cell || !entry) return;
      const row = (label, on, change) => {
        const r = ctx.ui.el('label', 'fc-values-row');
        const c = ctx.ui.el('input');
        c.type = 'checkbox';
        c.checked = on;
        c.addEventListener('change', () => change(c.checked));
        const t = ctx.ui.el('span');
        t.textContent = label;
        r.append(c, t);
        box.appendChild(r);
        return c;
      };
      row(T('Value on the price scale'), entry.s?.v !== 0, (on) => {
        const s = { ...(entry.s || {}) };
        if (on) delete s.v;
        else s.v = 0;
        if (Object.keys(s).length) entry.s = s;
        else delete entry.s;
        ctx.save();
        cell.chart.resize?.();
      });
      row(T('Values of all indicators on the price scale'), !allOff(), (on) => setAll(on));
    });
    // The Indicators dialog, heading of "On this chart" (event 'indicators:on'): the switch for all
    // indicators of the terminal, the same as in the settings window of an indicator
    ctx.on('indicators:on', (head) => {
      if (!head) return;
      const r = ctx.ui.el('label', 'fc-values-row fc-values-all');
      const c = ctx.ui.el('input');
      c.type = 'checkbox';
      c.checked = !allOff();
      c.addEventListener('change', () => setAll(c.checked));
      const t = ctx.ui.el('span');
      t.textContent = T('Values on the price scale');
      r.title = T('Values of all indicators on the price scale');
      r.append(c, t);
      head.appendChild(r);
    });
    ctx.expose({
      values: {
        /** Whether the labels are on for all indicators. */
        shown: () => !allOff(),
        /** Turn the labels of all indicators on or off. */
        show: (on) => setAll(Boolean(on)),
      },
    });
  },
  css: '.fc-values-row { display: flex; align-items: center; gap: 8px; padding: 4px 2px; cursor: pointer; } .fc-values-row input { margin: 0; } .fc-values-all { gap: 4px; color: var(--fc-muted); font-size: 12px; }',
};
