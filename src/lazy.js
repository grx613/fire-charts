// Fire Charts — feature modules that load on demand. A module listed here is
// not in features/index.js: the terminal starts with a light stand-in (the top
// bar button, the state slice, the public methods — plugins.js, lazyFeature)
// and fetches the module itself with import() when the user opens it or when
// the saved state already has its data. One entry per module; how and when to
// make a module lazy — docs/FEATURES.md, "A module that loads on demand".
import { lazyFeature } from './plugins.js';
import strings, { tester as testerStrings } from './lazy.i18n.js';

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
  wake: { 'indicators:list': (args) => args[1]?.refresh?.(), 'scripts:open': (args) => args[0]?.retry?.() },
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
  wake: { 'scripts:strategy': null },
  methods: ['open', 'close', 'result'],
});
