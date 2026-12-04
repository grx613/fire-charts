// Fire Charts feature: "Show signals" of a built-in indicator in one click.
//
// A click on the line of an indicator (the pick menu) or its settings window
// switches its signals on: arrows of buys and sells on the candles and, at the
// bottom of the price pane, a counter — how many signals are in view and how
// many of them were in profit K bars later. From the counter: "Create an alert
// on the signal" (the alert form of the alerts module, filled with the rule),
// "Check on history" (a ready strategy in the tester) and K. Which signals an
// indicator has, the counting and the drawing — ../signals.js, loaded on demand
// once a chart has signals switched on. The module itself loads on demand too
// (lazy.js) — right after the first chart has its candles; the stand-in keeps
// the slice of a chart with normSignals (../lazy-state.js).
//
// Indicators with signals: SIGNAL_NAMES — MACD and KDJ (line × signal line),
// RSI (30 / 70), the stochastic (20 / 80), CCI (−100 / +100), the averages (price ×
// average, or the first line × the second when an average has several), the
// Bollinger Bands (the price out of the band).
//
// State: cell.x.signals = { on: [names of indicators], k?: bars later }.
// Events it sends: 'alerts:rule', 'scripts:add', 'tester:show'.
import strings from './signals.i18n.js';
import { AVERAGES, SIGNAL_NAMES, normSignals } from '../lazy-state.js';

export { AVERAGES, SIGNAL_NAMES, normSignals };
/** Indicators whose signals the strategy tester cannot replay yet: no such formula in the language. */
export const NO_TEST = ['KDJ', 'CCI', 'SMA', 'VWMA'];

const ICON = '<path d="M5 15V8M2.500 10.500L5 8l2.500 2.500"/><path d="M15 5v7M12.500 9.500L15 12l2.500-2.500"/><path d="M9 4v12" opacity=".45"/>';

export default {
  name: 'signals',
  order: 548,
  strings,
  css: '.fc-pick > .fc-pick-x.on { color: var(--fc-accent); } .fc-signals-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0 2px; } .fc-signals-row label { display: inline-flex; gap: 6px; align-items: center; }',
  state: { cell: (raw) => normSignals(raw) },
  setup(ctx) {
    const { T, ui } = ctx;
    const keysOf = (cell) => normSignals(ctx.store.cell(cell))?.on || [];
    const afterOf = (cell) => normSignals(ctx.store.cell(cell))?.k || 5;
    const write = (cell, on, k = afterOf(cell)) => ctx.store.setCell(cell, normSignals({ on, k }));
    let core = null;
    const loaded = () =>
      (core ||= import('../signals.js').then(
        (m) => m.startSignals(ctx, { keysOf, setKeys, afterOf, setAfter }),
        (e) => {
          core = null;
          throw e;
        },
      ));
    const report = (e) => ctx.opts?.onError?.(e, 'signals');
    function setKeys(cell, on) {
      write(cell, on);
      if (core || on.length) loaded().then((c) => c.refresh(cell), report);
    }
    function setAfter(cell, k) {
      write(cell, keysOf(cell), k);
    }
    const toggle = (cell, name) => {
      const on = keysOf(cell);
      setKeys(cell, on.includes(name) ? on.filter((x) => x !== name) : [...on, name]);
    };
    // A chart with signals switched on (a saved layout, a shared chart) brings the counting part at once
    const wake = (cell) => {
      if (keysOf(cell).length) loaded().catch(report);
    };
    ctx.on('cell:ready', wake);
    // The module comes on demand right after the first chart has its candles (lazy.js): the charts already there
    ctx.cells().forEach(wake);

    // ------------------------------------------------------------ the menu of a picked indicator line
    ctx.filter('pick:actions', (list, cell, item) => {
      if (!cell || !SIGNAL_NAMES.includes(item?.n)) return list;
      const on = keysOf(cell).includes(item.n);
      return [...list, { icon: ui.icon(ICON), title: on ? T('Hide signals') : T('Show signals'), on, onClick: (c, it) => toggle(c, it.n) }];
    });

    // ------------------------------------------------------------ the settings window of an indicator
    ctx.on('popup', (name, box, cell, entry) => {
      if (name !== 'indicator' || !cell || !SIGNAL_NAMES.includes(entry?.n)) return;
      const row = ui.el('div', 'fc-signals-row');
      const label = ui.el('label', 'fc-iset-check');
      const box2 = ui.el('input');
      box2.type = 'checkbox';
      box2.checked = keysOf(cell).includes(entry.n);
      box2.addEventListener('change', () => toggle(cell, entry.n));
      label.append(box2, ui.el('span', '', ui.esc(T('Show signals: arrows and their count'))));
      row.appendChild(label);
      const act = (title, fn) => {
        const b = ui.btn('fc-tf', ui.esc(title));
        b.addEventListener('click', () => loaded().then((c) => fn(c), report));
        row.appendChild(b);
      };
      if (ctx.pipe('alerts:ruleable', false)) act(T('Create an alert on the signal'), (c) => c.alertOn(cell, entry.n));
      if (!NO_TEST.includes(entry.n)) act(T('Check on history'), (c) => c.backtest(cell, entry.n));
      box.appendChild(row);
    });

    ctx.expose({
      signals: {
        /** Names of the indicators of the active chart that show signals. */
        list: (cell = ctx.active()) => (cell ? keysOf(cell).slice() : []),
        /** Switch the signals of an indicator of the active chart on or off. */
        show: (name, on = true, cell = ctx.active()) => {
          if (!cell || !SIGNAL_NAMES.includes(name)) return false;
          const keys = keysOf(cell).filter((x) => x !== name);
          setKeys(cell, on ? [...keys, name] : keys);
          return true;
        },
        /** Resolves when the counting part is loaded (tests, hosts). */
        ready: () => loaded().then(() => true),
      },
    });
  },
};
