// Fire Charts feature: the line of the last price across the chart can be turned off;
// the label of the last price on the price scale stays where it is.
//
// One switch for the whole terminal, in the menu of the chart type (the candles
// button of the top bar), under the kinds: "Price line". It is kept in the slice
// `state.x['price-line'] = { off: 1 }` — nothing means the line is drawn, as before.
// A shared chart takes the switch along (`share:payload` → payload.x), so the viewer
// sees the chart the way it was shared; added to the user's own layout it does not
// change the user's switch. The engine draws the line and the label apart:
// `candle.priceMark.last.line.show` is the line, `last.text` is the label.
import strings from './price-line.i18n.js';

/** The slice of the terminal: { off: 1 } — no line on any chart; anything else — the line is drawn. */
export function normPriceLine(raw) {
  return raw && typeof raw === 'object' && !Array.isArray(raw) && raw.off === 1 ? { off: 1 } : undefined;
}

/** The engine styles of the line: only the line is switched, the label on the scale is not touched. */
export const lineStyles = (off) => ({ candle: { priceMark: { last: { line: { show: !off } } } } });

const CSS = `
.fc-price-line-row { grid-column: 1 / -1; margin-top: 4px; border-top: 1px solid var(--fc-line); padding-top: 8px; }
.fc-price-line-box { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 16px; height: 16px; border: 1px solid var(--fc-muted); border-radius: 4px; color: var(--fc-bg); }
.fc-price-line-row.on > .fc-price-line-box { border-color: var(--fc-accent); background: var(--fc-accent); }
.fc-price-line-row.on > .fc-price-line-box::after { content: ''; width: 8px; height: 4px; margin-top: -2px; border-left: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); }
.fc-price-line-row.on { font-weight: 400; }
`;

export default {
  name: 'price-line',
  order: 545,
  strings,
  css: CSS,
  state: { norm: normPriceLine },
  setup(ctx) {
    const { T, ui } = ctx;
    const off = () => ctx.store.get()?.off === 1;
    // Charts this module took the line off: only they need it back when the switch goes on
    const hidden = new WeakSet();
    function apply(cell) {
      if (!cell?.chart) return;
      const now = off();
      if (!now && !hidden.has(cell)) return;
      try {
        cell.chart.setStyles(lineStyles(now));
      } catch {
        // an engine without the style: the line stays
      }
      if (now) hidden.add(cell);
      else hidden.delete(cell);
    }
    const applyAll = () => ctx.cells().forEach(apply);
    // The look of a chart is set anew (theme, a narrower box, a chart kind) and every new chart
    ctx.on('cell:look', apply);
    ctx.on('cell:ready', apply);
    // The switch changed on another device
    ctx.on('state:load', applyAll);
    function setShown(on) {
      ctx.store.set(on ? undefined : { off: 1 });
      applyAll();
      ctx.emit('price-line:change', on);
    }
    // The menu of the chart type: a checkbox row under the kinds
    ctx.on('popup', (name, box) => {
      if (name !== 'type' || !box) return;
      const shown = !off();
      const b = ui.btn(`fc-mi fc-price-line-row${shown ? ' on' : ''}`, `<i class="fc-price-line-box"></i><span>${ui.esc(T('Price line'))}</span>`, T('The line of the last price across the chart; its label on the price scale stays'));
      b.setAttribute('role', 'menuitemcheckbox');
      b.setAttribute('aria-checked', String(shown));
      b.addEventListener('click', () => {
        const on = off();
        setShown(on);
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      });
      box.appendChild(b);
    });
    // A shared chart looks the way it was shared: the viewer gets the switch too
    // (added to the user's own layout, the extras do not reach the user's state: the switch stays theirs)
    ctx.filter('share:payload', (payload) => (off() ? { ...payload, x: { ...payload.x, [ctx.name]: { off: 1 } } } : undefined));
    for (const cell of ctx.cells()) apply(cell);
    ctx.expose({
      priceLine: {
        /** Whether the line of the last price is drawn. */
        shown: () => !off(),
        /** Draw the line of the last price or take it off (the label on the scale stays). */
        show: (on) => setShown(Boolean(on)),
      },
    });
  },
};
