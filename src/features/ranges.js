// Fire Charts feature: the range buttons of the bottom bar (1D … All). A range
// switches the chart to the interval that suits it and fits the span on
// screen. The labels are `range` of the locale (i18n.js), so the module has
// no phrases of its own.

// cell → the range to fit once the bars of its new interval are on the chart
const pending = new WeakMap();

export default {
  name: 'ranges',
  order: 100,
  setup(ctx) {
    const { C, L, ui } = ctx;
    const fit = (cell, key) => {
      const bars = cell.chart.getDataList();
      if (!bars.length) return;
      const from = C.rangeStart(bars, key);
      const count = Math.max(10, bars.length - from);
      const w = cell.chart.getSize('candle_pane', 'main')?.width || cell.holder.clientWidth - 60;
      cell.chart.setBarSpace(Math.max(1, Math.min(50, (w - 20) / count)));
      cell.chart.scrollToRealTime();
    };
    const box = ui.el('div', 'fc-ranges');
    for (const r of C.RANGES) {
      const b = ui.btn('fc-tf', ui.esc((L.range || {})[r.key] || r.key));
      b.addEventListener('click', () => {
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
      });
      box.appendChild(b);
    }
    ui.add('bottom', box);
    ctx.on('cell:ready', (cell) => {
      const key = pending.get(cell);
      if (!key) return;
      pending.delete(cell);
      fit(cell, key);
    });
  },
};
