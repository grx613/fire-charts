// Fire Charts — feature modules that load on demand. A module listed here is
// not in features/index.js: the terminal starts with a light stand-in (the top
// bar button, the state slice, the public methods — plugins.js, lazyFeature)
// and fetches the module itself with import() when the user opens it or when
// the saved state already has its data. One entry per module; how and when to
// make a module lazy — docs/FEATURES.md, "A module that loads on demand".
import { lazyFeature } from './plugins.js';
import { normHist } from './paper-hist.js';
import { normSignals } from './lazy-state.js';
import strings, { tester as testerStrings, paper as paperStrings, openInterest as openInterestStrings, values as valuesStrings, maximize as maximizeStrings, pick as pickStrings, signals as signalsStrings, orderbook as orderbookStrings } from './lazy.i18n.js';

// "My indicators": the editor (features/scripts.js with its dictionary) and
// the formula engine (script.js) — about a seventh of the library that a
// visitor without scripts of their own never needs
export const scripts = lazyFeature({
  name: 'scripts',
  order: 310,
  strings,
  load: () => import('./features/scripts.js'),
  // The same cap the module asks for (SCRIPT_STATE_MAX): a slice may still hold texts inside it (kept
  // so before the texts were kept apart, a shared chart, a terminal without a store of texts)
  max: 131072,
  keep: (raw) => (raw && typeof raw === 'object' && Array.isArray(raw.list) && raw.list.length ? { list: raw.list.slice(0, 50) } : undefined),
  // Saved scripts: their indicators may stand on the charts and are listed in the Indicators dialog
  eager: (slice) => Array.isArray(slice?.list) && slice.list.length > 0,
  // A shared chart saved by a user whose editor is not loaded: the texts of its scripts join the saved
  // ones (an id that is taken stays with the user's script). The module, once in memory, normalizes the list
  accept: (slice, extra) => {
    const own = Array.isArray(slice?.list) ? slice.list : [];
    const taken = new Set(own.map((x) => x?.id));
    const more = (Array.isArray(extra?.list) ? extra.list : []).filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && !taken.has(x.id));
    return more.length ? { list: [...own, ...more].slice(0, 50) } : undefined;
  },
  button: { title: 'My indicators', priority: 45, icon: '<path d="M8.5 4.2c-1.700-.3-2.600.6-2.600 2.300v6.800c0 1.600-.700 2.500-2.200 2.300M3.600 9h4.500"/><path d="M11 9.500l5.500 6M16.500 9.500l-5.500 6"/>' },
  // The Indicators dialog has a group of this module: it appears as soon as the module is there.
  // Another module asks for the editor ('scripts:open', the strategy tester): the request is repeated once it can be heard
  wake: { 'indicators:list': (args) => args[1]?.refresh?.(), 'scripts:open': (args) => args[0]?.retry?.(), 'scripts:add': (args) => args[0]?.retry?.() },
  methods: ['open', 'list', 'save', 'apply', 'unapply', 'remove'],
});

// The strategy tester: the report under the charts, the marks of the trades and
// the statistics (features/tester.js, backtest.js). Needed only by those who
// test strategies: it arrives with the first strategy on a chart (the event
// comes from "My indicators", which is loaded by then), on a click on its
// button, or at once when the report was left open
export const tester = lazyFeature({
  name: 'tester',
  order: 330,
  strings: testerStrings,
  load: () => import('./features/tester.js'),
  keep: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) && (raw.open === true || typeof raw.view === 'string') ? { open: raw.open === true, view: String(raw.view).slice(0, 12) } : undefined),
  eager: (slice) => slice?.open === true,
  button: { title: 'Strategy tester', priority: 20, icon: '<path d="M3 16h14"/><path d="M4 13l3.500-4 3 2.500L16 5"/><path d="M12.500 5H16v3.500"/>' },
  wake: { 'scripts:strategy': null, 'tester:show': (args) => args[0]?.retry?.() },
  methods: ['open', 'close', 'result'],
});

// Paper trading: a practice account with no real money (features/paper.js).
// The account lives with the host; the module is needed only by those who
// trade on it: it arrives on a click on its button, or at once when the user
// has opened the account before (its "Buy" and "Sell" and the lines of the
// orders are then on the charts from the start)
export const paper = lazyFeature({
  name: 'paper',
  order: 340,
  strings: paperStrings,
  load: () => import('./features/paper.js'),
  // `hist` — the account on history (bar replay): checked by its own small normalizer (paper-hist.js);
  // `btns: false` — "Buy" and "Sell" hidden from the charts: kept too, or a reload brings them back
  keep: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) && (raw.on === true || raw.open === true) ? { on: true, open: raw.open === true, view: String(raw.view || 'positions').slice(0, 12), ...(raw.btns === false ? { btns: false } : {}), ...(normHist(raw.hist) ? { hist: normHist(raw.hist) } : {}) } : undefined),
  eager: (slice) => slice?.on === true,
  button: { title: 'Paper trading', priority: 35, icon: '<rect x="3" y="5" width="14" height="11" rx="1.5"/><path d="M3 9h14M6 13h3"/>' },
  methods: ['refresh', 'open', 'close', 'snapshot'],
});

// The order book of the active chart's symbol (features/orderbook.js): a side
// panel that asks the host for the book while it is open. Needed only by those
// who open it: arrives on a click on its button, or at once when it was left open
export const orderbook = lazyFeature({
  name: 'orderbook',
  order: 345,
  strings: orderbookStrings,
  load: () => import('./features/orderbook.js'),
  keep: (raw) => (raw && typeof raw === 'object' && raw.open === true ? { open: true } : undefined),
  eager: (slice) => slice?.open === true,
  button: { title: 'Order book', priority: 38, icon: '<path d="M4 4.5h7M4 7.5h10M4 12.5h12M4 15.5h6"/>' },
  methods: ['open', 'close', 'shown'],
  needs: 'orderbook',
});

// Open interest under the chart (features/open-interest.js): an indicator that
// needs data from the host. It arrives when a chart has the indicator "OI" (a
// saved layout, a shared chart, a template) or when the Indicators dialog is
// opened — the dialog is drawn again with it in the section "Volume"
export const openInterest = lazyFeature({
  name: 'open-interest',
  order: 520,
  strings: openInterestStrings,
  load: () => import('./features/open-interest.js'),
  indicators: ['OI'],
  wake: { 'indicators:list': (args) => args[1]?.refresh?.() },
});

// The last values of indicator lines on the price scale (features/values.js) and a double click that
// unfolds a pane (features/maximize.js): not needed for the first picture of a chart, so they come right
// after it — when the first chart has its candles; out of the start weight of the page. Both set
// themselves up late on the charts there are (docs/API.md, "Indicators on a chart")
export const values = lazyFeature({
  name: 'values',
  order: 520,
  strings: valuesStrings,
  load: () => import('./features/values.js'),
  keep: (raw) => (raw && typeof raw === 'object' && raw.off === 1 ? { off: 1 } : undefined),
  wake: { 'cell:ready': null },
  methods: ['shown', 'show'],
});
export const maximize = lazyFeature({
  name: 'maximize',
  order: 530,
  strings: maximizeStrings,
  load: () => import('./features/maximize.js'),
  wake: { 'cell:ready': null },
  methods: ['state', 'open', 'close'],
});
// A click on a line of an indicator picks it — marks along the line and a little menu, a double click opens
// its settings (features/pick.js): comes with the first chart's candles, like the two above
export const pick = lazyFeature({
  name: 'pick',
  order: 535,
  strings: pickStrings,
  load: () => import('./features/pick.js'),
  wake: { 'cell:ready': null },
  methods: ['state', 'at', 'clear'],
});

// Signals of a built-in indicator (features/signals.js): the item "Show signals" of the pick menu and of the
// settings of an indicator, arrows and counters — nothing for the first picture of a chart, so the module comes
// with the first chart's candles, like the three above; a saved chart's signals are kept by normSignals until then
export const signals = lazyFeature({
  name: 'signals',
  order: 548,
  strings: signalsStrings,
  load: () => import('./features/signals.js'),
  cell: normSignals,
  wake: { 'cell:ready': null },
  methods: ['list', 'show', 'ready'],
});

// Daily bars for the ATR range probability (ATRPROB of the indicator pack) on an intraday chart
// (features/atr-daily.js): comes when a chart has the indicator; nothing on the screen of its own
export const atrDaily = lazyFeature({
  name: 'atr-daily',
  order: 545,
  load: () => import('./features/atr-daily.js'),
  indicators: ['ATRPROB'],
});
