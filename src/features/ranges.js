// Fire Charts feature: the range buttons of the bottom bar (1D … All). A range
// switches the chart to the interval that suits it and fits the span on
// screen. The labels of the ranges are `range` of the locale (i18n.js).
//
// The bottom bar never scrolls: when the row of ranges does not fit (a phone),
// it becomes one drop-down button, the way the row of intervals does on the
// top bar (docs/FEATURES.md, "The bottom bar"). The module decides by the width
// the bar has: `rangesFit` below, on every resize of the chart.
import strings from './ranges.i18n.js';

// cell → the range to fit once the bars of its new interval are on the chart
const pending = new WeakMap();
const CARET = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3.500l3 3 3-3"/></svg>';

/**
 * Whether the row of ranges must become a drop-down: the bar's content with the
 * full row (`scrollWidth`) is wider than the bar. The caller measures with the
 * full row on screen (the class removed), so the answer does not depend on the
 * form the row had before.
 */
export const rangesFit = ({ scrollWidth, clientWidth } = {}) => (Number.isFinite(scrollWidth) && Number.isFinite(clientWidth) && clientWidth > 0 && scrollWidth > clientWidth + 1 ? 'compact' : 'full');

export default {
  name: 'ranges',
  order: 100,
  strings,
  css: `
.fc-ranges > .fc-ranges-drop { display: none; gap: 3px; }
.fc-ranges.fc-compact > .fc-tf { display: none; }
.fc-ranges.fc-compact > .fc-ranges-drop { display: inline-flex; }
`,
  setup(ctx) {
    const { C, L, T, ui } = ctx;
    const fit = (cell, key) => {
      const bars = cell.chart.getDataList();
      if (!bars.length) return;
      const from = C.rangeStart(bars, key);
      const count = Math.max(10, bars.length - from);
      const w = cell.chart.getSize('candle_pane', 'main')?.width || cell.holder.clientWidth - 60;
      cell.chart.setBarSpace(Math.max(1, Math.min(50, (w - 20) / count)));
      cell.chart.scrollToRealTime();
    };
    const labelOf = (r) => (L.range || {})[r.key] || r.key;
    const show = (r) => {
      const cell = ctx.active();
      if (!cell) return;
      // The symbol may not have the interval of the range: take the nearest one it has
      const tfs = cell.info?.tfs || [];
      const order = C.INTERVALS;
      let tf = r.tf;
      if (tfs.length && !tfs.includes(tf)) tf = tfs.slice().sort((a, b2) => Math.abs(order.indexOf(a) - order.indexOf(r.tf)) - Math.abs(order.indexOf(b2) - order.indexOf(r.tf)))[0];
      if (tf !== cell.st.tf) {
        pending.set(cell, r.key);
        ctx.setInterval(cell, tf);
      } else fit(cell, r.key);
    };
    const box = ui.el('div', 'fc-ranges');
    for (const r of C.RANGES) {
      const b = ui.btn('fc-tf', ui.esc(labelOf(r)));
      b.addEventListener('click', () => show(r));
      box.appendChild(b);
    }
    // The same ranges as a drop-down: the form the row takes on a narrow bar
    const drop = ui.btn('fc-tf fc-ranges-drop', `${ui.esc(T('Period'))}${CARET}`, T('Show a period'));
    drop.addEventListener('click', () => {
      const pop = ui.openPop(drop, 'fc-menu fc-ranges-menu', (p) => {
        for (const r of C.RANGES) {
          const item = ui.btn('fc-mi', ui.esc(labelOf(r)));
          item.addEventListener('click', () => {
            ui.closePop();
            show(r);
          });
          p.appendChild(item);
        }
      });
      // The bar is at the bottom of the chart: the list opens above its button
      if (pop && pop.parentNode === ctx.root && typeof drop.getBoundingClientRect === 'function') {
        const a = drop.getBoundingClientRect();
        const r = ctx.root.getBoundingClientRect();
        const h = pop.offsetHeight || 0;
        if (a.top - r.top - h - 6 >= 6) pop.style.top = `${a.top - r.top - h - 6}px`;
      }
    });
    box.appendChild(drop);
    ui.add('bottom', box);

    function fitBar() {
      const bar = box.parentNode;
      if (!bar || !bar.clientWidth) return;
      // Measured with the full row on screen: nothing is painted in between
      box.classList.remove('fc-compact');
      box.classList.toggle('fc-compact', rangesFit(bar) === 'compact');
    }
    ctx.on('resize', fitBar);
    fitBar();
    ctx.on('cell:ready', (cell) => {
      const key = pending.get(cell);
      if (!key) return;
      pending.delete(cell);
      fit(cell, key);
    });
  },
};
