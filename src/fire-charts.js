// Fire Charts — a ready-made trading chart terminal for the browser:
// tabs, up to 16 charts on screen, drawing tools, 100 indicators, chart
// types and scales, snapshot and CSV export, state saved locally and
// (optionally) to your backend. You bring the data through a small datafeed
// object; the library does the rest.
//
// Built on the open-source KLineChart engine (Apache-2.0), which draws the
// candles, axes, crosshair, built-in indicators and basic lines. Everything
// on top — the app shell, extra indicators and shapes, persistence, themes —
// is this library. License: MIT-0 (free, no attribution required).
//
// Files: fire-charts.js (this module: shell, tabs, loader, drawings,
// indicators), calc.js (pure math and state), indicators.js (the indicator
// pack, loaded on demand) with indicators.<lang>.i18n.js, i18n.js (en, ru, es, fr),
// plugins.js (the machinery of feature modules), features/ (one file per
// feature, listed in features/index.js), fire-charts.css.
// Docs: docs/API.md, docs/FEATURES.md (how to add a feature as a module).

import * as C from './calc.js';
import * as IV from './intervals.js';
import { LOCALES } from './i18n.js';
import * as PL from './plugins.js';
import * as BUILTIN from './features/index.js';
import * as LAZY from './lazy.js';
import * as EM from './embed.js';

export const VERSION = '0.3.0';
export { C as calc, LOCALES };
/**
 * Built-in feature modules: features/index.js and the ones that load on
 * demand (lazy.js) — a module listed in both is taken from the first.
 */
export const FEATURES = [...Object.values(BUILTIN), ...Object.values(LAZY).filter((lazy) => !Object.values(BUILTIN).some((f) => f?.name === lazy.name))];

// How often the last candles are asked again, ms: intervals of seconds, of minutes and hours, of days and longer
const DEFAULT_POLL = { second: 2000, intraday: 20_000, daily: 60_000 };

/**
 * Create a chart terminal inside `root` (give the element a height).
 * See docs/API.md for every option. Returns a small control object.
 */
export async function createFireChart(root, opts = {}) {
  const K = opts.klinecharts || globalThis.klinecharts;
  if (!root) throw new Error('fire-charts: container element is required');
  if (!K) throw new Error('fire-charts: KLineChart engine not found (load vendor/klinecharts.min.js or pass options.klinecharts)');
  const feed = opts.datafeed;
  if (!feed || typeof feed.resolveSymbol !== 'function' || typeof feed.getBars !== 'function') throw new Error('fire-charts: options.datafeed with resolveSymbol() and getBars() is required');
  const lang = opts.locale || 'en';
  const L = { ...LOCALES.en, ...(LOCALES[lang] || {}), ...((opts.locales || {})[lang] || {}) };
  const T = PL.translator(lang, L.strings || {}, opts.strings || {});
  // A problem of one feature module (a failed setup, a throwing handler) is
  // reported and does not stop the terminal
  const report = (e, where) => {
    try {
      if (typeof opts.onError === 'function') opts.onError(e, where);
      else console.error(`fire-charts: ${where}`, e);
    } catch {
      // the host's own reporter failed: nothing more to do
    }
  };
  // A callback a feature module handed to the core: its error is reported, the core goes on
  const guard = (fn, where) => {
    try {
      return fn();
    } catch (e) {
      report(e, where);
      return undefined;
    }
  };
  // Feature modules of this terminal and the bus they talk through (docs/FEATURES.md)
  const features = PL.resolveFeatures(FEATURES, opts, (f, why) => report(new Error(`feature "${String(f?.name || '?')}" skipped: ${why}`), 'features'));
  const bus = PL.createBus(report);
  const { on, emit, filter, pipe } = bus;
  for (const [name, fns] of Object.entries(opts.on || {})) for (const fn of [].concat(fns)) on(name, fn);
  const defaults = Array.isArray(opts.defaults) ? opts.defaults : [];
  const poll = { ...DEFAULT_POLL, ...(opts.poll || {}) };
  const CHUNK = opts.chunk || 700;
  const HISTORY_CHUNK = opts.historyChunk || 1000;
  root.classList.add('fc-app');
  if (opts.theme === 'light') root.classList.add('fc-light');
  // The embedded mode: one chart inside a page (options.embed, embed.js;
  // docs/API.md, "Embedded chart"). EMB is null in a regular terminal
  const EMB = EM.embedOptions(opts.embed, C.okRef, C.INTERVALS);
  if (EMB) root.classList.add('fc-embed', `fc-embed-${EMB.bar}`);
  const el = (tag, cls, html) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const svg = (d, extra = '') => `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}${extra}</svg>`;
  const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.6" fill="currentColor" stroke="none"/>`;
  // Styles of feature modules: one <style> per feature per document
  for (const f of features) {
    const id = `fc-css-${f.name}`;
    if (!f.css || document.getElementById(id)) continue;
    const st = el('style');
    st.id = id;
    if (opts.nonce) st.nonce = opts.nonce;
    st.textContent = f.css;
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------- state
  // One object: tabs with cells, drawings per symbol, drawing options.
  // `storage` keeps it locally (localStorage by default), `sync` — remotely.
  // An embedded chart keeps a state of its own: its one tab must not replace the tabs of a full terminal
  const storageKey = opts.storageKey || (EMB ? `${C.STATE_KEY}-embed` : C.STATE_KEY);
  const storage =
    opts.storage === null
      ? { load: () => null, save: () => {} }
      : opts.storage || {
          load: () => {
            try {
              return JSON.parse(localStorage.getItem(storageKey) || 'null');
            } catch {
              return null;
            }
          },
          save: (st) => {
            try {
              localStorage.setItem(storageKey, JSON.stringify(st));
            } catch {
              // storage is closed or full: keep working until the tab is closed
            }
          },
        };
  const sync = opts.sync || null;
  let me = false;
  // Feature modules keep their data in the same object (state.x, cell.x):
  // their normalizers and extra layouts go along with every normalization
  const EXT = PL.stateExt(features);
  const LAY = { ...EXT.layouts, ...C.LAYOUTS };
  const normCell = (raw, fallbackRef) => C.normCell(raw, fallbackRef, EXT);
  let state = C.normState(storage.load(), defaults, EXT);
  if (EMB) EM.embedState(state, EMB, normCell);
  let postTimer = 0;
  // How the last save to the host's backend went: '' — fine, 'size' — the
  // backend does not take a state this big, 'fail' — it could not be reached.
  // sync.save() says so by resolving to { ok: false, reason? } (a Response
  // with ok: false counts too) or by rejecting; the status line tells the
  // user, and a failed save is tried once more a little later.
  let syncIssue = '';
  let retried = false;
  const SYNC_RETRY_MS = 30_000;
  const post = (delay = opts.syncDelay ?? 3000) => {
    clearTimeout(postTimer);
    if (!me || !sync?.save) return;
    postTimer = setTimeout(() => {
      Promise.resolve()
        .then(() => sync.save(state))
        .then(
          (r) => (r && r.ok === false ? (r.reason === 'size' ? 'size' : 'fail') : ''),
          () => 'fail'
        )
        .then((issue) => {
          if (issue === 'fail' && !retried) {
            retried = true;
            post(SYNC_RETRY_MS);
          } else if (issue !== 'fail') retried = false;
          if (issue === syncIssue) return;
          syncIssue = issue;
          renderStatus();
        });
    }, delay);
  };
  const save = () => {
    state.at = Date.now();
    emit('state:save', state);
    storage.save(state);
    post();
  };
  const tab = () => state.tabs.find((t) => t.id === state.cur) || state.tabs[0];
  const cellState = () => tab().cells[tab().on] || tab().cells[0];

  // ---------------------------------------------------------------- symbols
  const infoCache = new Map();
  // A symbol the datafeed does not know (resolveSymbol answered with nothing)
  // is remembered for MISSING_MS: a saved chart, comparison or list entry with
  // such a symbol does not ask the datafeed again on every load. A call that
  // failed (resolveSymbol threw) is not remembered — the next one tries again.
  // With the default storage the memory survives a page reload (its own key
  // next to the state, this browser only — it is a cache, not a part of the state).
  const MISSING_MS = 3600_000;
  const MISSING_MAX = 100;
  const missingKey = opts.storage || opts.storage === null ? null : `${storageKey}-missing`;
  const missing = new Map();
  if (missingKey) {
    try {
      const now = Date.now();
      for (const [ref, at] of Object.entries(JSON.parse(localStorage.getItem(missingKey) || '{}'))) if (C.okRef(ref) && Number.isFinite(at) && at <= now && now - at < MISSING_MS && missing.size < MISSING_MAX) missing.set(ref, at);
    } catch {
      // no storage, or junk in it: start with nothing remembered
    }
  }
  const keepMissing = () => {
    if (!missingKey) return;
    try {
      if (missing.size) localStorage.setItem(missingKey, JSON.stringify(Object.fromEntries(missing)));
      else localStorage.removeItem(missingKey);
    } catch {
      // storage is closed or full: the memory lives until the page is closed
    }
  };
  const isMissing = (ref) => {
    const at = missing.get(ref);
    if (at === undefined) return false;
    if (Date.now() - at < MISSING_MS) return true;
    missing.delete(ref);
    keepMissing();
    return false;
  };
  const symbolInfo = (ref) => {
    if (isMissing(ref)) return Promise.resolve(null);
    if (!infoCache.has(ref)) {
      infoCache.set(
        ref,
        Promise.resolve()
          .then(() => feed.resolveSymbol(ref))
          .then(
            (j) => {
              if (!j) {
                infoCache.delete(ref);
                missing.set(ref, Date.now());
                if (missing.size > MISSING_MAX) missing.delete(missing.keys().next().value);
                keepMissing();
              }
              return j ? { ref, sym: ref, name: '', ...j } : null;
            },
            () => {
              infoCache.delete(ref);
              return null;
            }
          )
      );
    }
    return infoCache.get(ref);
  };
  const shortRef = (ref) => (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref);

  // ---------------------------------------------------------------- theme
  // Chart colors are read from CSS variables on the container (--fc-bg,
  // --fc-text, --fc-muted, --fc-accent, --fc-up, --fc-down), so the terminal
  // follows the host page theme.
  const cssVar = (name, fb) => getComputedStyle(root).getPropertyValue(name).trim() || fb;
  const rgba = (hex, a) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const probe = el('span');
  probe.style.display = 'none';
  root.appendChild(probe);
  const color = (name, fb) => {
    probe.style.color = '';
    probe.style.color = cssVar(name, fb);
    return getComputedStyle(probe).color || fb;
  };
  const alpha = (c, a) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return rgba(c, a);
    const [r, g, b] = m[1].split(',').map((x) => Number.parseFloat(x));
    return `rgba(${r},${g},${b},${a})`;
  };
  const LINE_COLORS = ['#f5a524', '#a16ee8', '#3b9eff', '#e5488d', '#19c3c0', '#8bc34a', '#ff7043', '#9e9e9e'];
  const DRAW_COLORS = ['', '#f5a524', '#3fb950', '#f85149', '#a16ee8', '#e5488d', '#9e9e9e'];
  const FONT = 'Inter, system-ui, sans-serif';
  // Chart kinds drawn by kinds.js instead of the engine's candles (the same list is there, DRAWN)
  const OWN_DRAWN = ['hl', 'columns', 'markers', 'step', 'baseline', 'kagi', 'pnf'];
  // kinds.js once it is loaded (loadKinds below), null until then
  let kinds = null;
  let kindsLoad = null;
  const X_PATH = 'M3 3 L9 9 M9 3 L3 9';
  const CARET = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3.500l3 3 3-3"/></svg>';
  const GEAR_PATH = 'M6 3.2 A2.8 2.8 0 1 0 6 8.8 A2.8 2.8 0 1 0 6 3.2 M6 0.5 V2 M6 10 V11.5 M0.5 6 H2 M10 6 H11.5';
  // Icons feature modules put into the legend of an indicator, between the gear and the cross (ctx.indicators.legendButton)
  const legendButtons = [];
  function themeStyles(type, multi = false) {
    const up = color('--fc-up', '#3fb950');
    const down = color('--fc-down', '#f85149');
    const text = color('--fc-muted', '#8b949e');
    const strong = color('--fc-text', '#e6edf3');
    const accent = color('--fc-accent', '#2f81f7');
    const grid = alpha(strong, 0.07);
    const axis = alpha(strong, 0.16);
    const bg = color('--fc-bg', '#161b22');
    const kind = { candle: 'candle_solid', hollow: 'candle_up_stroke', bars: 'ohlc', line: 'area', area: 'area', heikin: 'candle_solid' }[type] || 'candle_solid';
    // A kind that kinds.js draws itself: the engine's candles stay as data (axes, crosshair, legend) and are not painted
    const own = Boolean(kinds) && OWN_DRAWN.includes(type);
    const bodyUp = own ? 'transparent' : up;
    const bodyDown = own ? 'transparent' : down;
    const bodyFlat = own ? 'transparent' : text;
    const feature = (id, path) => ({ id, position: 'right', marginLeft: 6, marginTop: 3, marginRight: 0, marginBottom: 0, paddingLeft: 1, paddingTop: 1, paddingRight: 1, paddingBottom: 1, size: 12, color: text, activeColor: strong, backgroundColor: 'transparent', activeBackgroundColor: alpha(strong, 0.12), borderRadius: 3, type: 'path', content: { style: 'stroke', path, lineWidth: 1.2 } });
    const tipText = { size: 12, family: FONT, weight: 'normal', color: text, marginLeft: 8, marginTop: 4, marginRight: 4, marginBottom: 2 };
    const crossText = { color: bg, family: FONT, borderColor: strong, backgroundColor: strong };
    return {
      grid: { horizontal: { color: grid, style: 'solid' }, vertical: { color: grid, style: 'solid' } },
      candle: {
        type: kind,
        bar: { upColor: bodyUp, downColor: bodyDown, noChangeColor: bodyFlat, upBorderColor: bodyUp, downBorderColor: bodyDown, noChangeBorderColor: bodyFlat, upWickColor: bodyUp, downWickColor: bodyDown, noChangeWickColor: bodyFlat },
        area: { lineSize: 2, lineColor: accent, backgroundColor: type === 'line' ? [{ offset: 0, color: 'rgba(0,0,0,0)' }, { offset: 1, color: 'rgba(0,0,0,0)' }] : [{ offset: 0, color: alpha(accent, 0.02) }, { offset: 1, color: alpha(accent, 0.28) }], point: { color: accent, rippleColor: alpha(accent, 0.3) } },
        priceMark: {
          high: { color: text, textFamily: FONT },
          low: { color: text, textFamily: FONT },
          last: { upColor: up, downColor: down, noChangeColor: text, text: { family: FONT, color: '#fff' } },
        },
        tooltip: {
          // Embedded: the host may show the candle under the cursor by itself (embed.legend: false); under a bar that lies over the chart the legends start lower
          showRule: EMB && !EMB.legend ? 'none' : multi ? 'follow_cross' : 'always',
          ...(EMB?.bar === 'over' ? { offsetTop: 38 } : {}),
          title: { ...tipText, size: 13, color: strong, show: !multi },
          // A value the datafeed does not have (the volume of the open day) is a dash, not the engine's "n/a"
          legend: { ...tipText, defaultValue: '—', template: [
            { title: `${L.loc.open} `, value: '{open}' }, { title: `${L.loc.high} `, value: '{high}' }, { title: `${L.loc.low} `, value: '{low}' }, { title: `${L.loc.close} `, value: '{close}' }, { title: `${L.loc.change} `, value: '{change}' }, { title: `${L.loc.volume} `, value: '{volume}' },
          ] },
        },
      },
      indicator: {
        ohlc: { upColor: alpha(up, 0.7), downColor: alpha(down, 0.7), noChangeColor: text },
        bars: [{ style: 'fill', borderStyle: 'solid', borderSize: 1, borderDashedValue: [2, 2], upColor: alpha(up, 0.55), downColor: alpha(down, 0.55), noChangeColor: text }],
        lines: LINE_COLORS.map((c) => ({ style: 'solid', smooth: false, size: 1, dashedValue: [2, 2], color: c })),
        // Embedded: on a low chart the legends of indicators show next to the crosshair or not at all (EM.legendRule)
        tooltip: { ...(EMB ? { showRule: legendsNow() } : {}), title: tipText, legend: { ...tipText, defaultValue: '—' }, features: [feature('gear', GEAR_PATH), ...legendButtons.map((b) => feature(`x-${b.id}`, b.path)), feature('close', X_PATH)] },
      },
      xAxis: { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text, family: FONT } },
      yAxis: { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text, family: FONT } },
      separator: { color: axis, activeBackgroundColor: alpha(accent, 0.12) },
      crosshair: {
        horizontal: { line: { color: alpha(strong, 0.45) }, text: crossText },
        vertical: { line: { color: alpha(strong, 0.45) }, text: crossText },
      },
      overlay: {
        point: { color: accent, borderColor: alpha(accent, 0.35), activeColor: accent, activeBorderColor: alpha(accent, 0.35) },
        line: { color: accent, size: 1.5 },
        rect: { style: 'stroke_fill', color: alpha(accent, 0.14), borderColor: accent },
        polygon: { style: 'stroke_fill', color: alpha(accent, 0.14), borderColor: accent },
        circle: { style: 'stroke_fill', color: alpha(accent, 0.14), borderColor: accent },
        arc: { color: accent },
        text: { family: FONT, color: '#fff', borderColor: accent, backgroundColor: accent },
      },
    };
  }
  const bgColor = () => color('--fc-bg', '#161b22');

  // ---------------------------------------------------------------- engine: locale, indicators, shapes
  const LOCALE = `fire-${lang}`;
  K.registerLocale(LOCALE, L.loc);
  const engineIndicator = (ind) => ({
    name: ind.name,
    shortName: ind.name,
    series: ind.main ? 'price' : 'normal',
    calcParams: ind.params,
    precision: 2,
    shouldOhlc: Boolean(ind.main),
    figures: ind.lines.map(([key, title]) => ({ key, title: `${title}: `, type: 'line' })),
    calc: (dataList, indicator) => ind.calc(dataList, indicator.calcParams.length ? indicator.calcParams : ind.params),
  });
  // Ours that need nothing but lines are there from the start; the ones with a
  // `look` wait for the painter of the pack together with the pack's own
  for (const ind of C.EXTRA_INDICATORS) if (!ind.look) K.registerIndicator(engineIndicator(ind));
  const ENGINE_NAMES = Object.keys(C.ENGINE_INDICATORS);
  const MAIN_INDICATORS = [...ENGINE_NAMES.filter((n) => C.ENGINE_INDICATORS[n]), ...C.EXTRA_INDICATORS.filter((x) => x.main).map((x) => x.name)];
  const SUB_INDICATORS = [...ENGINE_NAMES.filter((n) => !C.ENGINE_INDICATORS[n]), ...C.EXTRA_INDICATORS.filter((x) => !x.main).map((x) => x.name)];
  // Indicators of feature modules (ctx.indicators.register): defaults and titles
  const moreIndicators = new Map();
  const indTitle = (n) => moreIndicators.get(n)?.title || (L.ind || {})[n] || n;

  // The indicator pack (indicators.js with its dictionary): the built-in
  // indicators that are not registered above, the painter of clouds, columns
  // and marks, descriptions and parameter labels of all the built-in ones. It
  // is fetched when the Indicators dialog opens or a chart asks for one of its
  // indicators; until then such an indicator is simply not on the chart yet.
  // The dictionary is one file per language: English (descriptions to fall
  // back on, search aliases) and the language of the terminal if it has one.
  const IND_GROUP = new Map(Object.entries(C.INDICATOR_GROUPS).flatMap(([group, names]) => names.map((n) => [n, group])));
  const packNames = new Set([...IND_GROUP.keys()].filter((n) => !ENGINE_NAMES.includes(n) && !C.EXTRA_INDICATORS.some((x) => x.name === n && !x.look)));
  const packDefs = new Map();
  // Languages the pack has a dictionary for besides English (indicators.<lang>.i18n.js)
  const PACK_LANGS = ['ru', 'es', 'fr'];
  let pack = null; // { inputs, fit, kind, text: { desc, words, alias, more } } once loaded
  let packJob = null;
  let packTry = 0; // failed attempts to load the pack
  let gone = false; // the terminal was destroyed
  let packTones = null;
  const packEnv = {
    // 'up' | 'down' | 'muted' | 'accent' → the color of the theme; anything else is a CSS color already
    tone: (name) => {
      if (!packTones) packTones = { up: color('--fc-up', '#3fb950'), down: color('--fc-down', '#f85149'), muted: color('--fc-muted', '#8b949e'), accent: color('--fc-accent', '#2f81f7') };
      return packTones[name] || name;
    },
    alpha: (c, a) => alpha(c, a),
    get font() {
      return FONT;
    },
    get lineColors() {
      return LINE_COLORS;
    },
    word: (text) => pack?.text.words?.[text] || text,
  };
  on('theme', () => {
    packTones = null;
  });
  function loadPack() {
    if (!packJob) {
      // A browser remembers a module that failed to load and does not ask for it again: after a
      // failure (no connection) the same files are fetched under another address
      const again = (file) => import(/* @vite-ignore */ /* webpackIgnore: true */ new URL(`./${file}?retry=${packTry}`, import.meta.url).href);
      const local = PACK_LANGS.includes(lang);
      const files = packTry
        ? [again('indicators.js'), again('indicators.en.i18n.js'), local ? again(`indicators.${lang}.i18n.js`).catch(() => null) : null]
        : [import('./indicators.js'), import('./indicators.en.i18n.js'), local ? import(`./indicators.${lang}.i18n.js`).catch(() => null) : null];
      packJob = Promise.all(files).then(([mod, base, extra]) => {
        const en = base.default || {};
        const own = extra?.default || {};
        const text = { desc: { ...en.desc, ...(own.desc || {}) }, words: own.words || {}, alias: en.alias || {}, more: own.alias || {} };
        pack = { inputs: mod.INDICATOR_INPUTS, fit: mod.fitInput, kind: mod.inputKind, text };
        if (gone) return pack;
        for (const ind of [...C.EXTRA_INDICATORS.filter((x) => x.look), ...mod.PACK_INDICATORS]) {
          K.registerIndicator(mod.indicatorTemplate(ind, packEnv));
          packDefs.set(ind.name, ind);
          const names = ind.main ? MAIN_INDICATORS : SUB_INDICATORS;
          if (!names.includes(ind.name)) names.push(ind.name);
        }
        for (const cell of cells) if (cell.chart && cell.st.inds.some((x) => packNames.has(x.n))) applyIndicators(cell);
        emit('indicators:ready');
        return pack;
      }).catch((e) => {
        packJob = null;
        packTry++;
        report(e, 'indicators');
        return null;
      });
    }
    return packJob;
  }
  // What the dialog shows instead of the engine id when a module gave its indicator a `label`
  const indLabel = (n) => moreIndicators.get(n)?.label || n;

  const priceText = (chart, v) => Number(v).toFixed(chart.getSymbol()?.pricePrecision ?? 2);
  const rectOf = (a, b) => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
  K.registerOverlay({
    name: 'rect', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => (c.length > 1 ? [{ type: 'polygon', attrs: { coordinates: rectOf(c[0], c[1]) }, styles: { style: 'stroke_fill' } }] : []),
  });
  K.registerOverlay({
    name: 'circle', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => (c.length > 1 ? [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) }, styles: { style: 'stroke_fill' } }] : []),
  });
  K.registerOverlay({
    name: 'triangle', totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => (c.length > 2 ? [{ type: 'polygon', attrs: { coordinates: c }, styles: { style: 'stroke_fill' } }] : c.length > 1 ? [{ type: 'line', attrs: { coordinates: c } }] : []),
  });
  K.registerOverlay({
    name: 'arrow', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => {
      if (c.length < 2) return [];
      const ang = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
      const head = (d) => ({ x: c[1].x - 11 * Math.cos(ang + d), y: c[1].y - 11 * Math.sin(ang + d) });
      return [{ type: 'line', attrs: [{ coordinates: c }, { coordinates: [head(0.45), c[1], head(-0.45)] }] }];
    },
  });
  K.registerOverlay({
    name: 'fibExt', totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
      const p = overlay.points;
      if (c.length < 3) return c.length > 1 ? [{ type: 'line', attrs: { coordinates: c } }] : [];
      const dy = c[1].y - c[0].y;
      const dv = p[1].value - p[0].value;
      const lines = [];
      const texts = [];
      for (const k of [0, 0.618, 1, 1.272, 1.618, 2, 2.618]) {
        const y = c[2].y + dy * k;
        lines.push({ coordinates: [{ x: c[2].x, y }, { x: bounding.width, y }] });
        texts.push({ x: c[2].x, y, text: `${priceText(chart, p[2].value + dv * k)} (${(k * 100).toFixed(1)}%)`, baseline: 'bottom' });
      }
      return [{ type: 'line', attrs: [{ coordinates: [c[0], c[1], c[2]] }], styles: { style: 'dashed' } }, { type: 'line', attrs: lines }, { type: 'text', isCheckEvent: false, attrs: texts }];
    },
  });
  K.registerOverlay({
    name: 'measure', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, overlay }) => {
      const p = overlay.points;
      if (c.length < 2) return [];
      const d = p[1].value - p[0].value;
      const pct = p[0].value ? (d / p[0].value) * 100 : 0;
      const bars = Math.abs((p[1].dataIndex ?? 0) - (p[0].dataIndex ?? 0));
      const sign = d >= 0 ? '+' : '−';
      const text = `${sign}${priceText(chart, Math.abs(d))} (${sign}${Math.abs(pct).toFixed(2)}%) · ${bars} ${T('bars')}`;
      return [
        { type: 'polygon', attrs: { coordinates: rectOf(c[0], c[1]) }, styles: { style: 'stroke_fill' } },
        { type: 'text', isCheckEvent: false, attrs: { x: (c[0].x + c[1].x) / 2, y: Math.min(c[0].y, c[1].y) - 6, text, align: 'center', baseline: 'bottom' } },
      ];
    },
  });
  K.registerOverlay({
    name: 'note', totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates: c, overlay }) => (c.length ? [{ type: 'text', attrs: { x: c[0].x + 8, y: c[0].y, text: String(overlay.extendData || ''), baseline: 'middle' } }] : []),
  });

  const P = {
    cursor: svg('<path d="M5 3l9 8-4.2.6L12 16l-1.8.8-2.1-4.3L5 15z"/>'),
    segment: svg(`<path d="M4 15L16 5"/>${dot(4, 15)}${dot(16, 5)}`),
    rayLine: svg(`<path d="M4 15L18 3.5"/>${dot(4, 15)}${dot(10, 10)}`),
    straightLine: svg(`<path d="M2 16.5L18 3.5"/>${dot(7, 12.5)}${dot(13, 7.5)}`),
    hline: svg(`<path d="M2 10h16"/>${dot(10, 10)}`),
    hray: svg(`<path d="M5 10h13"/>${dot(5, 10)}`),
    hseg: svg(`<path d="M4 10h12"/>${dot(4, 10)}${dot(16, 10)}`),
    vline: svg(`<path d="M10 2v16"/>${dot(10, 10)}`),
    vray: svg(`<path d="M10 15V2"/>${dot(10, 15)}`),
    vseg: svg(`<path d="M10 4v12"/>${dot(10, 4)}${dot(10, 16)}`),
    priceLine: svg('<path d="M2 10h10"/><path d="M12 7h6v6h-6z"/>'),
    arrow: svg('<path d="M4 15L15 5"/><path d="M10 5h5v5"/>'),
    channel: svg(`<path d="M3 13L15 4M5 17L17 8"/>${dot(3, 13)}${dot(15, 4)}`),
    priceChannel: svg('<path d="M3 12L17 5M3 16L17 9M3 8L17 1" />'),
    fib: svg('<path d="M3 4h14M3 8h14M3 12h14M3 16h14"/><path d="M5 16L15 4" stroke-dasharray="2 2"/>'),
    fibExt: svg('<path d="M3 15l5-8 4 5"/><path d="M12 12h6M12 8h6M12 4h6"/>'),
    rect: svg('<rect x="3.5" y="5" width="13" height="10" rx="1"/>'),
    circle: svg('<circle cx="10" cy="10" r="6.5"/>'),
    triangle: svg('<path d="M10 4l7 12H3z"/>'),
    brush: svg('<path d="M3 15c3-1 3-5 6-5s2 4 5 3 3-6 3-8"/>'),
    note: svg('<path d="M5 5h10M10 5v11"/>'),
    annotation: svg('<path d="M10 16V9"/><path d="M4 3h12v6H4z"/>'),
    tag: svg('<path d="M3 7h9l4 3-4 3H3z"/>'),
    measure: svg('<path d="M3 13L13 3l4 4L7 17z"/><path d="M6.5 12.5l1.5 1.5M9 10l1.5 1.5M11.5 7.500l1.5 1.5"/>'),
    magnet: svg('<path d="M5 4v6a5 5 0 0010 0V4h-3v6a2 2 0 01-4 0V4z"/>'),
    keep: svg('<path d="M4 16l3-1 8-8-2-2-8 8z"/><path d="M12 6l2 2"/><path d="M3 4h4M5 2v4"/>'),
    lock: svg('<rect x="5" y="9" width="10" height="7" rx="1.5"/><path d="M7 9V7a3 3 0 016 0v2"/>'),
    hide: svg('<path d="M2.500 10s3-5 7.500-5 7.500 5 7.500 5-3 5-7.500 5-7.500-5-7.500-5z"/><circle cx="10" cy="10" r="2"/><path d="M4 16L16 4"/>'),
    trash: svg('<path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.600L14 6"/>'),
    info: svg('<circle cx="10" cy="10" r="7"/><path d="M10 9.500v4"/>', dot(10, 6.700)),
    star: svg('<path d="M10 3.200l2.100 4.300 4.700.700-3.400 3.300.800 4.700L10 14l-4.200 2.200.800-4.700-3.400-3.300 4.700-.700z"/>'),
    undo: svg('<path d="M7 5L3 9l4 4"/><path d="M3 9h8a5 5 0 010 10H9" transform="translate(0 -3)"/>'),
    redo: svg('<path d="M13 5l4 4-4 4"/><path d="M17 9H9a5 5 0 000 10h2" transform="translate(0 -3)"/>'),
    plus: svg('<path d="M10 4v12M4 10h12"/>'),
    search: svg('<circle cx="9" cy="9" r="5"/><path d="M13 13l4 4"/>'),
    ind: svg('<path d="M3 15l4-6 3 3 3-7 4 6"/><path d="M3 18h14"/>'),
    full: svg('<path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/>'),
    l1: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/>'),
    l2h: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12"/>'),
    l2v: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M3 10h14"/>'),
    l4: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12M3 10h14"/>'),
    candle: svg('<path d="M6 3v14M14 3v14"/><rect x="4" y="6" width="4" height="7" fill="currentColor"/><rect x="12" y="8" width="4" height="5"/>'),
    page: svg('<path d="M11 4H5.500A1.500 1.500 0 004 5.500v9A1.500 1.500 0 005.500 16h9a1.500 1.500 0 001.500-1.500V9"/><path d="M12 3h5v5M17 3l-7 7"/>'),
    gear: svg('<circle cx="10" cy="10" r="2.500"/><path d="M10 2.500v2.500M10 15v2.500M2.500 10H5M15 10h2.500M4.700 4.700l1.800 1.800M13.500 13.500l1.800 1.800M4.700 15.300l1.800-1.800M13.500 6.500l1.800-1.800"/>'),
  };
  // Left toolbar: group → tools as [engine overlay name, title, icon]
  const TOOL_GROUPS = [
    { key: 'lines', tools: [
      ['segment', 'Trend line', P.segment], ['rayLine', 'Ray', P.rayLine], ['straightLine', 'Extended line', P.straightLine], ['arrow', 'Arrow', P.arrow],
      ['horizontalStraightLine', 'Horizontal line', P.hline], ['horizontalRayLine', 'Horizontal ray', P.hray], ['horizontalSegment', 'Horizontal segment', P.hseg],
      ['verticalStraightLine', 'Vertical line', P.vline], ['verticalRayLine', 'Vertical ray', P.vray], ['verticalSegment', 'Vertical segment', P.vseg],
      ['priceLine', 'Price line', P.priceLine],
    ] },
    { key: 'channels', tools: [['parallelStraightLine', 'Parallel channel', P.channel], ['priceChannelLine', 'Price channel', P.priceChannel]] },
    { key: 'fib', tools: [['fibonacciLine', 'Fibonacci retracement', P.fib], ['fibExt', 'Fibonacci extension', P.fibExt]] },
    { key: 'shapes', tools: [['rect', 'Rectangle', P.rect], ['circle', 'Circle', P.circle], ['triangle', 'Triangle', P.triangle], ['brush', 'Brush', P.brush]] },
    { key: 'text', tools: [['note', 'Text', P.note], ['simpleAnnotation', 'Label', P.annotation], ['simpleTag', 'Price label', P.tag]] },
    { key: 'measure', tools: [['measure', 'Measure', P.measure]] },
  ];
  const TEXT_TOOLS = new Set(['note', 'simpleAnnotation', 'simpleTag']);
  // Tool name → extra buttons on the bar of a selected drawing (ctx.tools.add(…, { actions }))
  const toolActions = new Map();
  const lastTool = {};

  root.textContent = '';
  root.appendChild(probe);
  // ---------------------------------------------------------------- shell
  const tabsBar = el('div', 'fc-tabs');
  const topBar = el('div', 'fc-top');
  const body = el('div', 'fc-body');
  const tools = el('div', 'fc-tools');
  const grid = el('div', 'fc-grid');
  const bottom = el('div', 'fc-bottom');
  body.append(tools, grid);
  root.append(tabsBar, topBar, body, bottom);
  const btn = (cls, html, title) => {
    const b = el('button', cls, html);
    b.type = 'button';
    if (title) {
      b.title = title;
      b.setAttribute('aria-label', title);
    }
    return b;
  };

  // In the embedded mode menus and dialogs open in a layer above the page: a
  // small container would cut them. While the terminal fills the screen by
  // itself they stay inside it, as in a regular terminal
  let portal = null;
  let popScroll = null;
  const POP_VARS = ['--fc-bg', '--fc-text', '--fc-muted', '--fc-line', '--fc-accent', '--fc-up', '--fc-down', '--fc-radius'];
  const popHost = () => {
    if (!EMB || root.classList.contains('fc-full') || document.fullscreenElement === root) return root;
    if (!portal) portal = document.body.appendChild(el('div'));
    portal.className = `${root.className} fc-portal`;
    const from = getComputedStyle(root);
    for (const v of POP_VARS) portal.style.setProperty(v, from.getPropertyValue(v));
    return portal;
  };
  // A menu in that layer does not follow the page: it closes once the page has been scrolled away
  const onPageScroll = () => {
    if (pop && popScroll && !pop.classList.contains('fc-dialog') && Math.abs(globalThis.scrollX - popScroll.x) + Math.abs(globalThis.scrollY - popScroll.y) > 48) closePop();
  };
  if (EMB) globalThis.addEventListener?.('scroll', onPageScroll, { passive: true });

  let pop = null;
  const closePop = () => {
    const p = pop;
    pop = null;
    p?.remove();
    p?._onClose?.();
  };
  function openPop(anchor, cls, fill, onClose) {
    const same = pop && pop._anchor === anchor;
    closePop();
    if (same) return null;
    pop = el('div', `fc-pop ${cls || ''}`);
    pop._anchor = anchor;
    pop._onClose = onClose;
    fill(pop);
    const host = popHost();
    host.appendChild(pop);
    // A top bar button that sits in the "More" menu has no place of its own: its popup opens under "More"
    const a = (topFit.includes(anchor) ? moreBtn : anchor).getBoundingClientRect();
    const side = cls?.includes('fc-pop-side');
    popScroll = null;
    if (host !== root) {
      // The layer above the page: window coordinates and the whole window to fit in
      const view = document.documentElement;
      const at = EM.popPlace(a, { width: pop.offsetWidth || 0, height: pop.offsetHeight || 0 }, { width: view.clientWidth || globalThis.innerWidth || 0, height: view.clientHeight || globalThis.innerHeight || 0 }, { side });
      pop.style.left = `${at.left}px`;
      pop.style.top = `${at.top}px`;
      popScroll = { x: globalThis.scrollX || 0, y: globalThis.scrollY || 0 };
      return pop;
    }
    const r = root.getBoundingClientRect();
    let left = side ? a.right - r.left + 6 : a.left - r.left;
    let top = side ? a.top - r.top : a.bottom - r.top + 6;
    left = Math.max(6, Math.min(left, r.width - pop.offsetWidth - 6));
    top = Math.max(6, Math.min(top, r.height - pop.offsetHeight - 6));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    return pop;
  }
  // A window in the middle of the terminal (settings and editors of feature modules)
  function openDialog(cls, fill, onClose) {
    closePop();
    pop = el('div', `fc-pop fc-dialog ${cls || ''}`);
    pop._anchor = pop;
    pop._onClose = onClose;
    fill(pop);
    popScroll = null;
    popHost().appendChild(pop);
    return pop;
  }
  // Embedded: the last press was inside the chart or its menus — the shortcuts are still its own
  // when the focus has fallen back to the page body (a menu that was clicked is gone)
  let embedPressed = false;
  const onDocPointer = (e) => {
    if (EMB) embedPressed = root.contains(e.target) || Boolean(portal?.contains(e.target));
    if (pop && !pop.contains(e.target) && !pop._anchor.contains(e.target)) closePop();
  };
  document.addEventListener('pointerdown', onDocPointer);

  // ---------------------------------------------------------------- charts of the current tab
  // cells: live charts { i (place in the tab), st (cell state), box, head, holder, msg,
  // chart (KLineChart instance), info, raw (loaded bars), gen, timer, feed }
  let cells = [];
  const active = () => cells[tab().on] || cells[0];

  // `phase` tells the 'request' filter what the bars are for: 'init' (first
  // chunk), 'history' (scrolled left) or 'poll' (refresh of the last candles)
  // `asked` — the moment (loadClock) the load was asked for, see sharedBars
  async function loadBars(cell, { before = null, n = CHUNK, phase = 'init', asked = Infinity } = {}) {
    const info = cell.info || (cell.info = await symbolInfo(cell.st.ref));
    if (!info) throw new Error('symbol');
    // refreshes of charts on the same beat may be a few ms apart
    const grace = phase === 'poll' ? Math.min(1000, pollOf(cell.st.tf) / 10) : 0;
    const req = { symbol: info, tf: cell.st.tf, before, limit: n };
    // A refresh of a merged interval continues from the bar the chart ends with (feedBars)
    if (phase === 'poll' && cell.raw?.length && !IV.planOf(cell.st.tf, info.tfs)?.native) req.since = cell.raw[cell.raw.length - 1].timestamp;
    const got = (await sharedBars(pipe('request', req, cell, phase), asked, grace)) || {};
    return { bars: Array.isArray(got.bars) ? got.bars : [], more: Boolean(got.more), pending: Boolean(got.pending), gap: Boolean(got.gap) };
  }
  const pollOf = (tf) => (C.isDaily(tf) ? poll.daily : IV.tfSeconds(tf) ? poll.second : poll.intraday);
  // Bars of any interval from the datafeed. An interval the datafeed has is
  // asked as is; a custom one ("45min", "3h", "2d", "30s") is merged from its
  // base interval (intervals.js, tf-merge.js): the datafeed never sees its id.
  // `since` — the time the last bar on the chart opens: a refresh asks for the
  // few base bars after it; `gap` in the answer means they did not reach back
  // to it. A datafeed gives at most `maxBars` bars at once (options.maxBars).
  const MAX_BARS = Math.max(100, Math.floor(Number(opts.maxBars)) || 1000);
  let mergeLib = null;
  async function feedBars(req) {
    const { since = null, ...ask } = req || {};
    const plan = IV.planOf(ask.tf, ask.symbol?.tfs);
    if (!plan || plan.native) return feed.getBars(ask);
    // The merging code arrives with the first custom interval (tf-merge.js)
    mergeLib = mergeLib || (typeof opts.loadMerge === 'function' ? opts.loadMerge() : import('./tf-merge.js'));
    const lib = await mergeLib.catch((e) => {
      mergeLib = null;
      throw e;
    });
    return lib.mergedBars(feed, { ...ask, limit: Math.max(1, ask.limit || CHUNK) }, { plan, since, max: MAX_BARS });
  }
  // Equal requests of several charts (the same symbol, interval and range —
  // a layout of copies, charts that refresh on the same beat) are one call to
  // the datafeed. A request joins an equal one that is on the way; a first
  // load that was asked for before the answer came (it waited in the load
  // queue) takes that answer too; refreshes share for `grace` ms. A load asked
  // for after the answer came — another interval and back, ctx.reload — always
  // reaches the datafeed. Every chart gets its own copy of the bars: the
  // shared answer itself is never handed out, so what one chart does with its
  // bars (a filter that trims them, a refreshed last candle) cannot reach
  // another chart.
  const SHARE_MS = 2000;
  const sharedCalls = new Map();
  let loadClock = 0;
  const ownBars = (got) => (got && Array.isArray(got.bars) ? { ...got, bars: got.bars.map((b) => ({ ...b })) } : got);
  function sharedBars(req, asked = Infinity, grace = 0) {
    let key = null;
    try {
      key = JSON.stringify({ ...req, symbol: req?.symbol?.ref });
    } catch {
      // a request that cannot be written down is not shared
    }
    const now = Date.now();
    for (const [k, v] of sharedCalls) if (v.at && now - v.at > SHARE_MS) sharedCalls.delete(k);
    const hit = key ? sharedCalls.get(key) : null;
    // grace 0 means "never by time": an answer that came in this very millisecond is still an old one
    if (hit && (!hit.at || hit.seq > asked || (grace > 0 && now - hit.at <= grace))) return hit.call.then(ownBars);
    const entry = { at: 0, seq: 0, call: Promise.resolve().then(() => feedBars(req)) };
    if (key) {
      sharedCalls.set(key, entry);
      const drop = () => sharedCalls.get(key) === entry && sharedCalls.delete(key);
      // an empty or unfinished answer is not kept: the next request asks again
      entry.call.then((got) => {
        if (!Array.isArray(got?.bars) || !got.bars.length || got.pending) return drop();
        entry.at = Date.now();
        entry.seq = ++loadClock;
      }, drop);
      return entry.call.then(ownBars);
    }
    return entry.call;
  }
  // First chunks of the charts load a few at a time (options.parallel, 4 by
  // default): a tab with many charts does not fire all its requests at once.
  // When there are more charts than free slots the active chart goes first.
  // A load that hangs gives its slot back after LOAD_SLOT_MS, so a datafeed
  // that never answers cannot stop the other charts for good.
  const LOAD_PARALLEL = Math.max(1, Math.floor(Number(opts.parallel)) || 4);
  const LOAD_SLOT_MS = 15_000;
  const loadWaiting = [];
  let loadRunning = 0;
  function loadPump() {
    if (loadWaiting.length > LOAD_PARALLEL - loadRunning) {
      const i = loadWaiting.findIndex((w) => w.cell === active());
      if (i > 0) loadWaiting.unshift(...loadWaiting.splice(i, 1));
    }
    while (loadRunning < LOAD_PARALLEL && loadWaiting.length) {
      const w = loadWaiting.shift();
      loadRunning++;
      // turn.free() gives the slot back early (a chart that waits for its data to be prepared)
      const turn = { held: true, free: () => {
        if (!turn.held) return;
        turn.held = false;
        loadRunning--;
        loadPump();
      } };
      const giveUp = setTimeout(turn.free, LOAD_SLOT_MS);
      Promise.resolve(turn).then(w.task).catch(() => {}).then(() => {
        clearTimeout(giveUp);
        turn.free();
        w.done();
      });
    }
  }
  const loadTurn = (cell, task) => new Promise((done) => {
    loadWaiting.push({ cell, task, done });
    if (loadWaiting.length === 1) Promise.resolve().then(loadPump);
  });
  // Charts with the same refresh period tick on a common beat (counted from
  // the start of the terminal), so their equal requests merge into one
  const BEAT0 = Date.now();
  // a timer may fire a moment before or after the beat: the nearest one is meant
  const beatOf = (every) => Math.round((Date.now() - BEAT0) / every);
  const untilBeat = (every) => {
    const left = every - ((Date.now() - BEAT0) % every);
    return left < every / 2 ? left + every : left;
  };
  // Bars of any symbol straight from the datafeed, past the cells and the
  // filters (feature modules: comparison, replay, the series of scripts and
  // the like). Equal calls that are on the way at the same moment are one
  // request (sharedBars): a comparison line and a script that read the same
  // symbol refresh it on the same beat
  async function fetchBars(ref, tf, { before = null, limit = CHUNK } = {}) {
    const info = await symbolInfo(ref);
    if (!info) throw new Error('symbol');
    const got = (await sharedBars({ symbol: info, tf, before, limit })) || {};
    return { symbol: info, bars: Array.isArray(got.bars) ? got.bars : [], more: Boolean(got.more), pending: Boolean(got.pending) };
  }
  // One more bar for the chart: a newer one is appended, a bar with the time
  // of the last one replaces it. Works once the first chunk is on the chart.
  function pushBar(cell, bar) {
    const raw = cell.raw || (cell.raw = []);
    const last = raw.length ? raw[raw.length - 1].timestamp : -Infinity;
    if (!cell.feed || !bar || !(bar.timestamp >= last)) return false;
    if (bar.timestamp === last) raw[raw.length - 1] = bar;
    else raw.push(bar);
    if (cell.st.type === 'heikin') cell.feed(C.heikinAshi(raw.slice(-60)).pop());
    else if (ownAxis(cell)) feedView(cell);
    else cell.feed(bar);
    return true;
  }
  // What the engine gets instead of the loaded bars: Heikin Ashi, or the bars
  // of a kind with an axis of its own (Renko, line break, Kagi, point and
  // figure, range bars — kinds.js; cell.view keeps them for the next refresh)
  const ownAxis = (cell) => Boolean(kinds) && C.TIMELESS_TYPES.includes(cell.st.type);
  const shown = (cell, bars, fresh = true) => {
    if (cell.st.type === 'heikin') return C.heikinAshi(bars);
    if (!ownAxis(cell)) return bars;
    cell.view = kinds.transform(cell, bars, fresh);
    return cell.view;
  };
  // One more candle on a chart with its own axis: its bars are built again
  // and the engine gets what changed — the last bar and the ones after it. The
  // builders keep everything before the last bar as it was (series.js); if
  // they did not (the block had to grow), the chart is loaded anew
  function feedView(cell) {
    const prev = cell.view || [];
    const next = kinds.transform(cell, cell.raw, false);
    const same = (a, b) => a.timestamp === b.timestamp && a.open === b.open && a.close === b.close;
    let ok = next.length >= prev.length && (!prev.length || next[prev.length - 1].timestamp === prev[prev.length - 1].timestamp);
    for (let k = 0; ok && k < prev.length - 1; k++) ok = same(prev[k], next[k]);
    if (!ok) {
      if (Date.now() - (cell.viewReset || 0) > 30_000) {
        cell.viewReset = Date.now();
        loadCell(cell);
      }
      return;
    }
    cell.view = next;
    for (let k = Math.max(0, prev.length - 1); k < next.length; k++) cell.feed(next[k]);
  }
  // The code of the kinds the engine does not draw arrives on demand (kinds.js):
  // a visitor who stays with candles and lines never loads it
  const needsKinds = (type) => C.CHART_TYPES.includes(type) && !C.BASIC_TYPES.includes(type);
  const loadKinds = () =>
    kindsLoad ||
    (kindsLoad = (typeof opts.loadKinds === 'function' ? opts.loadKinds() : import('./kinds.js')).then(
      (mod) => {
        for (const [code, table] of Object.entries(mod.strings || {})) if (code === lang) Object.assign(KIND_STRINGS, table);
        kinds = mod.createKinds({ K, C, T: (phrase) => KIND_STRINGS[phrase] ?? T(phrase), theme: ctx.theme, ui: ctx.ui, cellOf: (chart) => cells.find((c) => c.chart === chart) || null, save, reload: loadCell, look: applyLook });
        return kinds;
      },
      (e) => {
        kindsLoad = null;
        report(e, 'kinds');
        return null;
      }
    ));
  const KIND_STRINGS = {};
  const note = (cell, text) => {
    cell.msg.textContent = text || '';
    cell.msg.hidden = !text;
  };

  // Data loader for the engine. In KLineChart 10 setSymbol(), setPeriod() and
  // setDataLoader() each restart loading, so the first chunk is fetched in
  // loadCell() before them, and every loader remembers its load number `my`:
  // a stale loader stays silent. Never call setSymbol() from inside getBars —
  // the chart would reload forever and wipe the drawings. Feature modules do
  // not get a loader of their own: they change what passes through this one
  // (filters 'request', 'bars', 'tick', 'poll') and ask for ctx.reload(cell).
  function loaderOf(cell, my, first) {
    return {
      getBars: async ({ type, timestamp, callback }) => {
        if (my !== cell.gen) return;
        if (type === 'backward') return callback([], { backward: false });
        try {
          const init = type === 'init';
          const got = init && first ? first : await loadBars(cell, init || !timestamp ? {} : { before: timestamp, n: HISTORY_CHUNK, phase: 'history' });
          first = null;
          if (my !== cell.gen) return;
          const phase = init ? 'init' : 'history';
          const bars = pipe('bars', got.bars, cell, phase);
          if (init) {
            cell.raw = bars;
            note(cell, bars.length ? '' : T('No data for this interval'));
          } else cell.raw = bars.concat(cell.raw || []);
          // A kind with its own axis is built from one chunk: older candles would move every block
          callback(init || !ownAxis(cell) ? shown(cell, bars) : bars, { forward: got.more && !ownAxis(cell), backward: false });
          emit('cell:data', cell, { phase, bars });
          if (init) afterInit(cell);
        } catch {
          if (my !== cell.gen) return;
          if (type === 'init') note(cell, T('Could not load'));
          callback([], { forward: false, backward: false });
        }
      },
      subscribeBar: ({ callback }) => {
        clearInterval(cell.timer);
        if (my !== cell.gen) return;
        cell.feed = callback;
        const every = pollOf(cell.st.tf);
        const tick = async () => {
          if (document.hidden || my !== cell.gen || !cell.raw?.length) return;
          if (pipe('poll', true, cell, beatOf(every)) === false) return;
          try {
            const { bars, gap } = await loadBars(cell, { n: 20, phase: 'poll' });
            if (my !== cell.gen) return;
            const last = cell.raw[cell.raw.length - 1].timestamp;
            // The page was away for longer than a refresh covers: candles are missing between
            // the chart and the answer — the chart is loaded anew, not continued over a hole
            if (gap || (bars.length > 1 && bars[0].timestamp > last)) return void loadCell(cell);
            const fed = [];
            for (const b of bars) {
              if (b.timestamp < last) continue;
              const bar = pipe('tick', b, cell);
              if (bar && pushBar(cell, bar)) fed.push(bar);
            }
            if (fed.length) emit('cell:data', cell, { phase: 'tick', bars: fed });
          } catch {
          }
        };
        // Every tick is aimed at the next beat anew, so the timers of different charts cannot drift apart
        const arm = () => {
          cell.timer = setTimeout(() => {
            if (my !== cell.gen) return;
            arm();
            tick();
          }, untilBeat(every));
        };
        arm();
      },
      unsubscribeBar: () => {
        if (my !== cell.gen) return;
        clearInterval(cell.timer);
        cell.feed = null;
      },
    };
  }

  function applyIndicators(cell) {
    // An indicator of the pack that is not loaded yet: the chart is drawn without it now and once more when the pack is in
    if (!pack && cell.st.inds.some((x) => packNames.has(x.n))) loadPack();
    cell.chart.removeIndicator();
    // Panes below the price take at most 60% of the chart together: with five of them at full height the candles would get a strip
    const panes = cell.st.inds.filter((x) => !x.main && (pack || !packNames.has(x.n))).length;
    const room = (cell.holder?.clientHeight || 0) * 0.6;
    const paneHeight = (regular) => (room > 0 && panes ? Math.max(40, Math.min(regular, Math.floor(room / panes))) : regular);
    for (const x of cell.st.inds) {
      // not registered yet: the engine has nothing to create
      if (!pack && packNames.has(x.n)) continue;
      const create = { name: x.n };
      if (x.p?.length) create.calcParams = x.p;
      // A candle without volume (the open day of some datafeeds) is "no data", not a zero bar — C.volumeCalc
      if (x.n === 'VOL') create.calc = (bars, ind) => C.volumeCalc(bars, ind.calcParams, ind.figures.slice(0, ind.calcParams.length).map((f) => f.key));
      // The engine counts the average traded price from turnover; a datafeed without it would get a line at zero — C.avpCalc
      if (x.n === 'AVP') create.calc = (bars) => C.avpCalc(bars);
      if (x.main) cell.chart.createIndicator({ ...create, paneId: 'candle_pane' }, true);
      else {
        const paneId = subPane(x.n);
        cell.chart.createIndicator({ ...create, paneId }, false);
        cell.chart.setPaneOptions({ id: paneId, height: paneHeight(x.n === 'VOL' ? 72 : 96), minHeight: 40 });
      }
    }
    // removeIndicator() above took everything off: the drawing of the chart kind and the modules' own indicators too
    cell.kindOn = false;
    kinds?.attach(cell);
    emit('cell:indicators', cell);
  }
  const subPane = (name) => `sub_${name}`;
  const paneOf = (x) => (x.main ? 'candle_pane' : subPane(x.n));
  const scaleName = (s) => ({ normal: 'normal', log: 'logarithm', percent: 'percentage' })[s] || 'normal';
  // The scale on screen: the one saved with the chart unless a feature module
  // forces another one for now (filter 'scale' — a comparison needs percent)
  const scaleOf = (cell) => pipe('scale', cell.st.scale, cell);
  const markScale = (cell) => scaleBox.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === scaleOf(cell)));
  function applyLook(cell) {
    cell.chart.setStyles(themeStyles(cell.st.type, tab().cells.length > 1));
    cell.chart.overrideYAxis({ paneId: 'candle_pane', name: scaleName(scaleOf(cell)) });
    kinds?.attach(cell);
    if (cell === active()) markScale(cell);
    emit('cell:look', cell);
  }

  // Drawings ↔ state. A point is [timestamp, price]; drawings belong to the
  // symbol and show on every chart and interval of that symbol.
  const DRAW_GROUP = 'draw';
  const overlayMode = () => ['normal', 'weak_magnet', 'strong_magnet'][state.opts.magnet] || 'normal';
  const stylesOf = (c) => (c ? { line: { color: c }, rect: { borderColor: c, color: rgba(c, 0.14) }, polygon: { borderColor: c, color: rgba(c, 0.14) }, circle: { borderColor: c, color: rgba(c, 0.14) }, point: { color: c, borderColor: rgba(c, 0.35), activeColor: c, activeBorderColor: rgba(c, 0.35) }, text: { backgroundColor: c, borderColor: c } } : null);
  const overlayEvents = (cell) => ({
    onDrawEnd: () => {
      commitDrawings(cell);
      if (state.opts.keep && cell.tool) startTool(cell, cell.tool);
      else setTool(null);
    },
    onPressedMoveEnd: (e) => {
      commitDrawings(cell);
      if (cell.selected && e?.overlay?.id === cell.selected) placeSelBar(cell, e.overlay);
    },
    // The engine reports a removal before it takes the overlay off its list:
    // the drawing must be left out by id, or the state would keep it (and it
    // would come back after a reload)
    onRemoved: (e) => {
      if (!cell.silent) commitDrawings(cell, { without: e?.overlay?.id });
      if (cell.selected) selectOverlay(cell, null);
    },
    onSelected: (e) => selectOverlay(cell, e.overlay),
    onDeselected: () => selectOverlay(cell, null),
    // The engine removes a drawing on a right click: the chart menu stays closed for that click
    onRightClick: () => {
      cell.menuSkip = Date.now();
    },
  });
  const drawingOf = (cell, o) => C.normDrawing({ n: o.name, p: o.points.map((p) => [p.timestamp ?? null, p.value ?? null]), t: typeof o.extendData === 'string' ? o.extendData : '', c: o.extendData?.c || cell.colors.get(o.id) || '', lock: o.lock && !state.opts.lock });
  function serialize(cell, without = null) {
    const out = [];
    for (const o of cell.chart.getOverlays({ groupId: DRAW_GROUP })) {
      if (o.isDrawing?.() || (without && o.id === without)) continue;
      const d = drawingOf(cell, o);
      if (!d) continue;
      out.push(d);
      cell.drawn.set(o.id, d);
    }
    return out;
  }
  // Is a drawing on screen: not while "Hide drawings" is on, and not when a
  // feature module says no (filter 'drawing:show' — a replay keeps what was
  // drawn on later candles out of sight). A hidden drawing stays in the state.
  const drawShown = (cell, d) => !state.opts.hide && pipe('drawing:show', true, cell, d) !== false;
  // Re-asks the filter for every drawing of the chart (ctx.refreshDrawings):
  // only the drawings whose answer changed are touched
  function showDrawings(cell) {
    for (const o of cell.chart.getOverlays({ groupId: DRAW_GROUP })) {
      if (o.isDrawing?.()) continue;
      // The drawing as it is saved (cell.drawn), so that the filter sees the same data on every pass
      const d = cell.drawn.get(o.id) || drawingOf(cell, o);
      const want = d ? drawShown(cell, d) : !state.opts.hide;
      if (o.visible !== want) cell.chart.overrideOverlay({ id: o.id, visible: want });
    }
  }
  function drawFromState(cell) {
    cell.silent = true;
    cell.chart.removeOverlay({ groupId: DRAW_GROUP });
    cell.silent = false;
    cell.colors = new Map();
    cell.drawn = new Map();
    for (const d of state.draw[cell.st.ref] || []) {
      const id = cell.chart.createOverlay({
        name: d.n,
        groupId: DRAW_GROUP,
        points: d.p.map(([timestamp, value]) => ({ ...(timestamp !== null ? { timestamp } : {}), ...(value !== null ? { value } : {}) })),
        extendData: d.t || undefined,
        styles: stylesOf(d.c),
        lock: Boolean(d.lock) || state.opts.lock,
        visible: drawShown(cell, d),
        mode: overlayMode(),
        ...overlayEvents(cell),
      });
      if (id && d.c) cell.colors.set(id, d.c);
      if (id) cell.drawn.set(id, d);
    }
  }
  // Undo / redo history of drawings, per symbol
  const hist = new Map();
  const histOf = (ref) => {
    if (!hist.has(ref)) hist.set(ref, { undo: [], redo: [] });
    return hist.get(ref);
  };
  function commitDrawings(cell, { keepRedo = false, without = null } = {}) {
    const ref = cell.st.ref;
    const next = serialize(cell, without);
    const prev = state.draw[ref] || [];
    if (JSON.stringify(next) === JSON.stringify(prev)) return;
    const h = histOf(ref);
    h.undo.push(prev);
    if (h.undo.length > 60) h.undo.shift();
    if (!keepRedo) h.redo = [];
    if (next.length) state.draw[ref] = next;
    else delete state.draw[ref];
    save();
    for (const other of cells) if (other !== cell && other.st.ref === ref) drawFromState(other);
    syncButtons();
    emit('drawings', ref, { prev, next });
  }
  function stepHistory(dir) {
    const cell = active();
    if (!cell) return;
    const ref = cell.st.ref;
    const h = histOf(ref);
    const from = dir < 0 ? h.undo : h.redo;
    const to = dir < 0 ? h.redo : h.undo;
    if (!from.length) return;
    const prev = state.draw[ref] || [];
    to.push(prev);
    const next = from.pop();
    if (next.length) state.draw[ref] = next;
    else delete state.draw[ref];
    save();
    for (const c of cells) if (c.st.ref === ref) drawFromState(c);
    syncButtons();
    emit('drawings', ref, { prev, next });
  }

  const selBar = el('div', 'fc-sel');
  selBar.hidden = true;
  root.appendChild(selBar);
  function selectOverlay(cell, overlay) {
    cell.selected = overlay ? overlay.id : null;
    cell.scroll?.sync();
    if (!overlay) {
      selBar.hidden = true;
      return;
    }
    selBar.textContent = '';
    for (const c of DRAW_COLORS) {
      const b = btn(`fc-sw${(cell.colors.get(overlay.id) || '') === c ? ' on' : ''}`, '', c ? c : T('Theme color'));
      b.style.setProperty('--sw', c || 'var(--fc-accent)');
      b.addEventListener('click', () => {
        if (c) cell.colors.set(overlay.id, c);
        else cell.colors.delete(overlay.id);
        cell.chart.overrideOverlay({ id: overlay.id, styles: stylesOf(c) || themeStyles(cell.st.type).overlay });
        commitDrawings(cell);
        selectOverlay(cell, overlay);
      });
      selBar.appendChild(b);
    }
    // Buttons a feature module gave its tool (ctx.tools.add(…, { actions })): settings and the like
    for (const a of toolActions.get(overlay.name) || []) {
      // `drawing` — the saved form of the drawing; `on` — whether the button shows as active right now
      const drawing = () => cell.drawn.get(overlay.id) || drawingOf(cell, overlay);
      const b = btn(`fc-ib${typeof a.on === 'function' && guard(() => a.on({ cell, overlay, drawing: drawing() }), 'tool action') ? ' on' : ''}`, a.icon || '', a.title || '');
      b.addEventListener('click', () => a.onClick({ cell, overlay, drawing: drawing(), button: b, setText: (text) => setDrawingText(cell, overlay, text) }));
      selBar.appendChild(b);
    }
    const del = btn('fc-ib', P.trash, T('Delete'));
    del.addEventListener('click', () => cell.chart.removeOverlay({ id: overlay.id }));
    selBar.appendChild(del);
    selBar.hidden = false;
    placeSelBar(cell, overlay);
  }
  // The bar stands over the chart of the drawing and away from its handles:
  // at the top of the chart, or at its bottom when a point of the drawing is
  // under the top place (PL.selectionBarPlace) — a handle under the bar could
  // not be taken, with a finger least of all
  function placeSelBar(cell, overlay) {
    const area = cell.holder.getBoundingClientRect();
    const base = root.getBoundingClientRect();
    if (!area.width || !area.height) return;
    let ys = [];
    try {
      const points = (overlay.points || []).filter((p) => Number.isFinite(p?.value));
      ys = [].concat(cell.chart.convertToPixel?.(points.map((p) => ({ timestamp: p.timestamp, dataIndex: p.dataIndex, value: p.value })), { paneId: 'candle_pane', absolute: true }) || []).map((c) => c?.y);
    } catch {
      // no coordinates — the bar takes its usual place at the top
    }
    const bar = selBar.offsetHeight || 40;
    // A chart taller than the window (a phone, a page scrolled half way): the bottom place is the bottom of what is seen
    const seen = Math.min(area.bottom, Number(globalThis.innerHeight) || Infinity) - area.top;
    const cut = seen < area.height && seen > 3 * bar;
    const place = PL.selectionBarPlace(ys, cut ? seen : area.height, cut ? { bar, foot: 0 } : { bar });
    const half = (selBar.offsetWidth || 0) / 2;
    const center = area.left - base.left + area.width / 2;
    selBar.style.top = `${Math.round(area.top - base.top + place.y)}px`;
    selBar.style.left = `${Math.round(Math.max(half + 6, Math.min(base.width - half - 6, center)))}px`;
    selBar.dataset.at = place.at;
  }
  // The text of a drawing (overlay.extendData, saved as `t`) replaced from a
  // tool action: a tool keeps its per-drawing settings there. Saved and undoable
  // like any other change of a drawing.
  function setDrawingText(cell, overlay, text) {
    const v = typeof text === 'string' ? text.trim().slice(0, C.LIMITS.text) : '';
    cell.chart.overrideOverlay({ id: overlay.id, extendData: v || undefined });
    commitDrawings(cell);
  }

  function afterInit(cell) {
    // A kind with its own axis may have a few dozen bars: they are spread over the
    // pane instead of standing in its corner; the width of a candle comes back with candles
    const space = cell.chart.getBarSpace?.()?.bar;
    if (ownAxis(cell)) {
      const width = cell.chart.getSize?.('candle_pane', 'main')?.width;
      const fit = width && cell.view?.length ? Math.min(22, Math.floor(width / (cell.view.length + 8))) : 0;
      if (space && fit > space) {
        cell.spaceWas = cell.spaceWas || space;
        cell.chart.setBarSpace(fit);
      }
    } else if (cell.spaceWas) {
      cell.chart.setBarSpace(cell.spaceWas);
      cell.spaceWas = 0;
    }
    drawFromState(cell);
    // An embedded chart may be told how many candles its first frame shows (embed.bars)
    if (EMB?.bars && !cell.fitted) {
      cell.fitted = true;
      fitBars(cell, EMB.bars);
    }
    emit('cell:ready', cell);
  }

  // The menu of a chart: a right click or a long press. The core has no
  // entries of its own — feature modules add them through the 'menu' filter
  // (docs/FEATURES.md); with no entries nothing opens. `point` is the place
  // of the click inside the chart holder and, over the price pane, its price
  // and time.
  function chartMenu(cell, clientX, clientY) {
    clearTimeout(cell.press);
    if (Date.now() - (cell.menuSkip || 0) < 400) return false;
    const r = cell.holder.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const pane = cell.chart.getSize?.('candle_pane', 'main');
    const inside = pane && x >= pane.left && x <= pane.left + pane.width && y >= pane.top && y <= pane.top + pane.height;
    const at = inside ? [].concat(cell.chart.convertFromPixel?.([{ x: x - pane.left, y }], { paneId: 'candle_pane', absolute: true }) || [])[0] : null;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const point = { x, y, price: num(at?.value), timestamp: num(at?.timestamp) };
    const items = [].concat(pipe('menu', [], cell, point) || []).filter((it) => it && it.title && typeof it.onClick === 'function');
    if (!items.length) return false;
    const anchor = el('i');
    anchor.style.cssText = `position:absolute;width:0;height:0;left:${Math.round(x + cell.holder.offsetLeft)}px;top:${Math.round(y + cell.holder.offsetTop)}px`;
    cell.box.appendChild(anchor);
    openPop(anchor, 'fc-menu', (p) => {
      for (const it of items) {
        const b = btn('fc-mi', `${it.icon || ''}<span>${esc(it.title)}</span>`);
        b.addEventListener('click', () => {
          closePop();
          it.onClick(cell, point);
        });
        p.appendChild(b);
      }
    }, () => anchor.remove());
    return true;
  }

  function makeCell(st, i) {
    const box = el('div', 'fc-cell');
    const head = el('button', 'fc-cell-h');
    head.type = 'button';
    const holder = el('div', 'fc-chart');
    const msg = el('div', 'fc-msg');
    msg.hidden = true;
    box.append(head, holder, msg);
    grid.appendChild(box);
    const chart = K.init(holder, {
      locale: LOCALE,
      styles: themeStyles(st.type),
      timezone: C.isDaily(st.tf) ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      formatter: { formatDate: ({ dateTimeFormat, timestamp, template }) => K.utils.formatDate(dateTimeFormat, timestamp, C.isDaily(st.tf) ? template.replace(/\s*HH:mm(:ss)?/, '') || 'YYYY-MM-DD' : template) },
    });
    const cell = { i, st, box, head, holder, msg, chart, info: null, gen: 0, timer: 0, feed: null, raw: [], colors: new Map(), drawn: new Map(), selected: null, tool: null, silent: false, press: 0, menuSkip: 0 };
    if (EMB) embedCell(cell);
    // Where the chart stands while it is on screen: at the last candle or not (resizeWatch)
    chart.subscribeAction('onVisibleRangeChange', (range) => {
      // the engine's own size lags behind the box: the box tells whether the chart is hidden now
      if (!C.hiddenBox({ width: holder.clientWidth, height: holder.clientHeight })) cell.pin = { live: C.atRealTime(range, chart.getDataList().length), right: chart.getOffsetRightDistance?.() };
    });
    box.addEventListener('pointerdown', () => activate(i), true);
    // The chart menu (filter 'menu'): a right click, or a finger held still for a moment
    holder.addEventListener('contextmenu', (e) => {
      // Whole pixels, as the engine's own mouse events have them
      if (chartMenu(cell, Math.floor(e.clientX), Math.floor(e.clientY))) e.preventDefault();
    });
    let pressAt = null;
    holder.addEventListener('pointerdown', (e) => {
      clearTimeout(cell.press);
      pressAt = e.pointerType === 'touch' && e.isPrimary !== false ? { x: e.clientX, y: e.clientY } : null;
      if (pressAt) cell.press = setTimeout(() => chartMenu(cell, pressAt.x, pressAt.y), 600);
    });
    holder.addEventListener('pointermove', (e) => {
      if (pressAt && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 8) clearTimeout(cell.press);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) holder.addEventListener(type, () => clearTimeout(cell.press));
    head.addEventListener('click', () => {
      activate(i);
      openSearch(head);
    });
    chart.subscribeAction('onIndicatorTooltipFeatureClick', (d) => {
      const name = d?.indicator?.name;
      if (!name) return;
      const idx = cell.st.inds.findIndex((x) => x.n === name && Boolean(x.main) === (d.paneId === 'candle_pane'));
      if (idx < 0) return;
      if (d.feature?.id === 'close') {
        cell.st.inds.splice(idx, 1);
        chart.removeIndicator({ paneId: d.paneId, name });
        save();
      } else if (d.feature?.id === 'gear') {
        // An indicator of a feature module may have a settings window of its own (ctx.indicators.register({ settings }))
        const own = moreIndicators.get(name)?.settings;
        if (typeof own === 'function') own(cell, cell.st.inds[idx]);
        else openIndicators(indBtn, name);
      } else {
        // An icon a feature module added to the legend (ctx.indicators.legendButton)
        const own = legendButtons.find((b) => `x-${b.id}` === d.feature?.id);
        if (own) guard(() => own.onClick(cell, cell.st.inds[idx], d.indicator), `legend button ${own.id}`);
      }
    });
    return cell;
  }
  // ---------------------------------------------------------------- embedded mode
  // The page scrolls through the chart (embed.js, pageScroll): a vertical swipe
  // and a plain wheel are the page's unless the chart needs them — a drawing
  // tool is armed, a drawing is selected, the chart fills the window (its own
  // full screen, or the host said so through chart.embed.pageScroll(false))
  let embedOwnsScroll = false;
  let embedLegends = 'always';
  const legendsNow = () => EM.legendRule(grid.clientHeight);
  const embedBusy = (cell) => Boolean(!EMB.pageScroll || embedOwnsScroll || cell.tool || cell.selected || root.classList.contains('fc-full') || document.fullscreenElement === root);
  const paneWidth = (cell) => cell.chart.getSize?.('candle_pane', 'main')?.width || 0;
  function embedCell(cell) {
    cell.scroll = EM.pageScroll(cell.chart, cell.holder, () => embedBusy(cell));
    // The engine puts its container first in the tab order of the page (tabindex 1): in a page it is an ordinary stop
    const box = cell.holder.firstElementChild;
    if (box) box.tabIndex = 0;
    // "Go to latest" is on screen only while the last candle is not
    cell.chart.subscribeAction('onVisibleRangeChange', (range) => {
      if (cell === active()) liveBtn.hidden = !(range && cell.chart.getDataList().length - range.realTo >= 1);
    });
  }
  // Keys of a focused embedded chart: arrows scroll, + and − zoom, Home and End
  // go to the ends (EM.keyAction). Called after the feature modules and the
  // built-in shortcuts had their say (onKey)
  function embedKey(e, cell) {
    const act = EM.keyAction(e, { width: paneWidth(cell), bar: cell.chart.getBarSpace?.().bar });
    if (!act) return;
    e.preventDefault();
    if (act.scroll) cell.chart.scrollByDistance(act.scroll);
    else if (act.zoom) zoomBy(cell, act.zoom);
    else if (act.to === 'latest') cell.chart.scrollToRealTime();
    else {
      // The oldest loaded candles fill the pane: the first one at its left edge
      const bar = cell.chart.getBarSpace?.().bar || 1;
      const last = Math.floor(paneWidth(cell) / bar) - 1;
      cell.chart.scrollToDataIndex?.(Math.max(0, Math.min(cell.chart.getDataList().length - 1, last)));
    }
  }
  // Zoom that keeps the right edge of the chart in place, as the + and − buttons and keys expect
  function zoomBy(cell, k) {
    const w = paneWidth(cell);
    cell.chart.zoomAtCoordinate(k, w ? { x: w, y: 0 } : undefined, 120);
  }
  // `n` candles across the price pane, the last one at the right edge
  function fitBars(cell, n, gap = EMB.gap) {
    const fit = EM.fitSpace(paneWidth(cell), n, gap);
    if (!fit) return false;
    cell.chart.setOffsetRightDistance?.(fit.right);
    cell.chart.setBarSpace(fit.bar);
    cell.chart.scrollToRealTime?.();
    return true;
  }

  async function loadCell(cell) {
    const my = ++cell.gen;
    clearInterval(cell.timer);
    cell.feed = null;
    note(cell, T('Loading…'));
    emit('cell:load', cell);
    const asked = ++loadClock;
    return loadTurn(cell, (turn) => (my === cell.gen ? loadFirst(cell, my, turn, asked) : null));
  }
  async function loadFirst(cell, my, turn, asked) {
    const info = (cell.info = await symbolInfo(cell.st.ref));
    if (my !== cell.gen) return;
    cell.head.innerHTML = info ? `<b>${esc(info.sym)}</b><span>${esc(info.name === info.sym ? '' : info.name)}</span><i>${esc(tfShort(cell.st.tf))}</i>` : `<b>${esc(cell.st.ref)}</b>`;
    if (!info) {
      note(cell, isMissing(cell.st.ref) ? T('No data for this symbol') : T('Could not load'));
      return;
    }
    // An interval the symbol neither has nor can be merged from (seconds of a stock) gives way to its default one
    if (info.tfs?.length && !IV.planOf(cell.st.tf, info.tfs)) cell.st.tf = info.tfs.includes(info.tf) ? info.tf : info.tfs[info.tfs.length - 1];
    cell.head.querySelector('i').textContent = tfShort(cell.st.tf);
    if (cell === active()) syncTop();
    if (needsKinds(cell.st.type) && !kinds) {
      await loadKinds();
      if (my !== cell.gen) return;
    }
    let first = null;
    try {
      // A kind with its own axis is built from one chunk — the biggest the datafeed gives at once
      first = await loadBars(cell, { asked, n: C.TIMELESS_TYPES.includes(cell.st.type) ? Math.max(CHUNK, MAX_BARS) : CHUNK });
      if (!first.bars.length && first.pending) {
        turn.free();
        await new Promise((res) => setTimeout(res, 4000));
        if (my !== cell.gen) return;
        first = await loadBars(cell);
      }
    } catch {
      first = null;
    }
    if (my !== cell.gen) return;
    if (!first) {
      note(cell, T('Could not load'));
      return;
    }
    cell.chart.setTimezone(C.isDaily(cell.st.tf) ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    applyLook(cell);
    cell.chart.setSymbol({ ticker: info.label || cell.st.ref, pricePrecision: C.precisionOf(first.bars[first.bars.length - 1]?.close), volumePrecision: 0 });
    cell.chart.setPeriod(C.periodOf(cell.st.tf));
    applyIndicators(cell);
    cell.chart.setDataLoader(loaderOf(cell, my, first));
  }
  // Names of the intervals: the ready-made ones are in the locale, a custom one is "45m" on its button and "45 min" in a list
  const UNIT_WORDS = { s: T('sec'), min: T('min'), h: T('hr'), d: T('days'), w: T('wk'), mo: T('mo') };
  const UNIT_LETTER = { s: 'second', min: 'minute', h: 'hour', d: 'day', w: 'week', mo: 'month' };
  const tfShort = (tf) => {
    const p = (L.tfShort || {})[tf] ? null : IV.parseTf(tf);
    if (!p) return (L.tfShort || {})[tf] || tf;
    return p.unit === 'mo' && p.n === 12 ? `1${L.loc.year}` : `${p.n}${L.loc[UNIT_LETTER[p.unit]]}`;
  };
  const tfTitle = (tf) => {
    const p = (L.tf || {})[tf] ? null : IV.parseTf(tf);
    if (!p) return (L.tf || {})[tf] || tf;
    if (p.unit === 'mo' && (p.n === 3 || p.n === 12)) return p.n === 3 ? T('Quarter') : T('Year');
    return `${p.n} ${UNIT_WORDS[p.unit]}`;
  };

  function buildGrid() {
    for (const c of cells) {
      emit('cell:dispose', c);
      clearInterval(c.timer);
      clearTimeout(c.press);
      c.gen++;
      c.scroll?.off();
      K.dispose(c.holder);
    }
    cells = [];
    grid.textContent = '';
    const t = tab();
    grid.className = `fc-grid fc-l-${t.layout}`;
    t.cells.forEach((st, i) => cells.push(makeCell(st, i)));
    cells.forEach((c) => emit('cell:create', c));
    cells.forEach((c) => loadCell(c));
    markActive();
    syncAll();
    emit('tab:change', t);
  }
  function markActive() {
    cells.forEach((c, i) => c.box.classList.toggle('on', i === tab().on && cells.length > 1));
  }
  function activate(i) {
    if (tab().on === i) return;
    setTool(null);
    tab().on = i;
    markActive();
    syncAll();
    save();
    emit('cell:active', cells[i]);
  }
  const resizeWatch = new ResizeObserver((entries) => {
    if (entries?.some((e) => e.target === topBar)) fitTop();
    if (entries && !entries.some((e) => e.target === grid)) return;
    // A hidden grid (a collapsed card, a parent with display: none) has no room:
    // the engine lays the candles out on a zero width and loses its place in the
    // history. Nothing to do while hidden; when the grid is back, a chart that
    // stood at the last candle before (cell.pin, kept while on screen) goes there again
    const box = entries?.find((e) => e.target === grid)?.contentRect || grid.getBoundingClientRect();
    if (C.hiddenBox(box)) return;
    cells.forEach((c) => {
      const pin = c.pin || { live: C.atRealTime(c.chart.getVisibleRange?.(), c.chart.getDataList?.()?.length || 0), right: c.chart.getOffsetRightDistance?.() };
      c.chart.resize();
      if (!pin.live) return;
      // The engine lays itself out on the next frame: back to the last candle after that
      requestAnimationFrame(() => {
        if (!cells.includes(c) || C.hiddenBox({ width: c.holder.clientWidth, height: c.holder.clientHeight })) return;
        if (Number.isFinite(pin.right) && pin.right >= 0) c.chart.setOffsetRightDistance?.(pin.right);
        c.chart.scrollToRealTime?.();
      });
    });
    // Embedded: the legends of indicators come and go with the height of the chart
    if (EMB && legendsNow() !== embedLegends) {
      embedLegends = legendsNow();
      cells.forEach((c) => c.chart.setStyles(themeStyles(c.st.type)));
    }
    emit('resize');
  });
  resizeWatch.observe(grid);
  resizeWatch.observe(topBar);

  // ---------------------------------------------------------------- tabs
  // A tab of many charts is named by its first symbols: 'AAA · BBB · CCC +13'
  const tabLabel = (t) => {
    const names = [...new Set(t.cells.map((c) => shortRef(c.ref)))];
    return t.name || (names.length > 4 ? `${names.slice(0, 3).join(' · ')} +${names.length - 3}` : names.join(' · '));
  };
  function renderTabs() {
    tabsBar.textContent = '';
    const list = el('div', 'fc-tablist');
    list.setAttribute('role', 'tablist');
    for (const t of state.tabs) {
      const b = el('div', `fc-tab${t.id === state.cur ? ' on' : ''}`);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', t.id === state.cur ? 'true' : 'false');
      const name = btn('fc-tab-n', esc(tabLabel(t)));
      name.addEventListener('click', () => {
        if (state.cur === t.id) return;
        state.cur = t.id;
        save();
        setTool(null);
        renderTabs();
        buildGrid();
      });
      name.addEventListener('dblclick', () => {
        const v = prompt(T('Tab name'), t.name || tabLabel(t));
        if (v === null) return;
        if (v.trim()) t.name = v.trim().slice(0, C.LIMITS.name);
        else delete t.name;
        save();
        renderTabs();
      });
      b.appendChild(name);
      if (state.tabs.length > 1) {
        const x = btn('fc-tab-x', '×', T('Close tab'));
        x.addEventListener('click', () => {
          const i = state.tabs.indexOf(t);
          state.tabs.splice(i, 1);
          if (state.cur === t.id) {
            state.cur = state.tabs[Math.max(0, i - 1)].id;
            buildGrid();
          }
          save();
          renderTabs();
        });
        b.appendChild(x);
      }
      list.appendChild(b);
    }
    const add = btn('fc-tab-add', P.plus, T('New tab'));
    add.addEventListener('click', () => {
      if (state.tabs.length >= C.LIMITS.tabs) return;
      const src = cellState();
      const t = { id: C.newId(), layout: '1', cells: [normCell({ ...src, inds: src.inds })], on: 0 };
      state.tabs.push(t);
      state.cur = t.id;
      save();
      renderTabs();
      buildGrid();
      openSearch(symBtn);
    });
    list.appendChild(add);
    const status = el('div', 'fc-status');
    tabsBar.append(list, status);
    renderStatus();
    // The active tab into view — by scrolling the strip itself. scrollIntoView would
    // move the page as well: on a page with a sticky header (scroll-padding) every
    // change of the symbol or the layout made the page jump on a phone
    const cur = list.querySelector('.fc-tab.on');
    if (cur?.getBoundingClientRect) {
      const strip = list.getBoundingClientRect();
      const tabBox = cur.getBoundingClientRect();
      if (tabBox.left < strip.left) list.scrollLeft = (list.scrollLeft || 0) - (strip.left - tabBox.left);
      else if (tabBox.right > strip.right) list.scrollLeft = (list.scrollLeft || 0) + (tabBox.right - strip.right);
    }
  }
  // Where the state is kept — and a warning when the account did not take it
  function renderStatus() {
    const status = tabsBar.querySelector('.fc-status');
    if (!status) return;
    status.classList.toggle('fc-status-bad', me && Boolean(syncIssue));
    status.innerHTML = !me
      ? `<span>${esc(T('Saved in this browser'))}</span>${opts.loginUrl ? ` <a href="${esc(typeof opts.loginUrl === 'function' ? opts.loginUrl() : opts.loginUrl)}">${esc(T('Sign in'))}</a>` : ''}`
      : `<span>${esc(syncIssue === 'size' ? T('Not saved to your account: the layout is too large. Remove some drawings or indicators') : syncIssue ? T('Not saved to your account yet: no connection') : T('Saved to your account'))}</span>`;
    // The line is cut where the tabs need the room: the whole text is in the hint
    status.title = me && syncIssue ? status.textContent : '';
  }

  // ---------------------------------------------------------------- top bar
  const symBtn = btn('fc-sym', '', T('Symbol search'));
  const tfBox = el('div', 'fc-tfs');
  const typeBtn = btn('fc-ib fc-tb', P.candle, T('Chart type'));
  const indBtn = btn('fc-tb', `${P.ind}<span>${esc(T('Indicators'))}</span>`, T('Indicators'));
  const layBtn = btn('fc-ib fc-tb', P.l1, T('Layout'));
  const undoBtn = btn('fc-ib fc-tb', P.undo, T('Undo'));
  const redoBtn = btn('fc-ib fc-tb', P.redo, T('Back'));
  const fullBtn = btn('fc-ib fc-tb', P.full, T('Full screen'));
  const pageLink = el('a', 'fc-tb fc-page');
  const sep = () => el('span', 'fc-sep');
  const topGrow = el('span', 'fc-grow');
  // Buttons of feature modules go before the spacer (slot 'top') and before
  // "More" and "Full screen" (slot 'top-right': snapshot, CSV — features/snapshot.js, csv.js)
  const moreBtn = btn('fc-ib fc-tb fc-top-more', svg(`${dot(4.5, 10)}${dot(10, 10)}${dot(15.5, 10)}`), T('More'));
  moreBtn.hidden = true;
  // The embedded mode: zoom buttons and the switch of the drawing toolbar on
  // the bar; no layouts and no link to the symbol page (the chart is on it),
  // the search, the intervals and "Full screen" — when the host left them on
  const zoomOutBtn = btn('fc-ib fc-tb', svg('<path d="M5 10h10"/>'), T('Zoom out'));
  const zoomInBtn = btn('fc-ib fc-tb', P.plus, T('Zoom in'));
  const drawBtn = btn('fc-ib fc-tb', svg('<path d="M4 16l1-4 8.500-8.500 3 3L8 15z"/><path d="M11.500 5.500l3 3"/>'), T('Drawing tools'));
  if (EMB) {
    topBar.append(...[EMB.search && symBtn, EMB.intervals && tfBox, EMB.zoom && zoomOutBtn, EMB.zoom && zoomInBtn, EMB.tools && drawBtn, typeBtn, indBtn, undoBtn, redoBtn, topGrow, moreBtn, EMB.fullscreen && fullBtn].filter(Boolean));
    zoomOutBtn.addEventListener('click', () => active() && zoomBy(active(), 1 / 1.4));
    zoomInBtn.addEventListener('click', () => active() && zoomBy(active(), 1.4));
    drawBtn.addEventListener('click', () => {
      const open = root.classList.toggle('fc-tools-on');
      drawBtn.classList.toggle('on', open);
      drawBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
      if (!open) setTool(null);
    });
  } else topBar.append(symBtn, sep(), tfBox, sep(), typeBtn, indBtn, layBtn, sep(), undoBtn, redoBtn, topGrow, pageLink, moreBtn, fullBtn);

  // The top bar never scrolls. What does not fit gives way by importance:
  // first the text labels go (the icon and its tooltip stay), then the buttons
  // move to the "More" menu, and the row of intervals becomes a drop-down
  // (PL.fitToolbar; docs/FEATURES.md, "The top bar"). A button of a feature
  // module names its importance in ctx.ui.topButton({ priority })
  const topRules = new Map([
    [symBtn, { pin: true }],
    [tfBox, { pin: true, late: true, keep: 42 }],
    [indBtn, { keep: 950 }],
    [drawBtn, { keep: 900 }],
    [zoomInBtn, { keep: 880 }],
    [zoomOutBtn, { keep: 880 }],
    [fullBtn, { keep: 850 }],
    [undoBtn, { keep: 800 }],
    [redoBtn, { keep: 800 }],
    [typeBtn, { keep: 750 }],
    [layBtn, { keep: 700 }],
    [pageLink, { keep: 15 }],
  ]);
  const TOP_FORMS = ['fc-compact', 'fc-off'];
  let topFit = [];
  let topWatch = null;
  function fitTop() {
    const room = topBar.clientWidth;
    if (!room || typeof topBar.getClientRects !== 'function') return;
    const style = getComputedStyle(topBar);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const pad = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const widthOf = (n) => n.getBoundingClientRect().width + gap;
    // Measure both forms of every item: nothing is painted in between. A button
    // its module hides for this symbol (`hidden`) is measured as well and keeps
    // its place in the count — the layout then depends on the width only
    const kids = [...topBar.children].filter((n) => n !== moreBtn);
    for (const n of kids) n.classList.remove(...TOP_FORMS);
    topBar.classList.add('fc-fit');
    const shown = kids.filter((n) => n.getClientRects().length);
    const full = shown.map(widthOf);
    for (const n of shown) n.classList.add('fc-compact');
    const items = shown.map((n, k) => ({ ...(topRules.get(n) || {}), full: full[k], compact: widthOf(n), sep: n.classList.contains('fc-sep'), space: n === topGrow }));
    const fit = PL.fitToolbar(items, room - pad + gap, { more: widthOf(moreBtn) });
    topBar.classList.remove('fc-fit');
    shown.forEach((n, k) => {
      n.classList.toggle('fc-compact', fit.forms[k] === 'compact');
      n.classList.toggle('fc-off', fit.forms[k] === 'more' || fit.forms[k] === 'off');
    });
    topFit = shown.filter((n, k) => fit.forms[k] === 'more' && !n.hidden);
    moreBtn.hidden = !topFit.length;
    // The class changes above are our own: they must not start another pass
    topWatch?.takeRecords();
  }
  if (typeof MutationObserver === 'function') {
    topWatch = new MutationObserver(fitTop);
    topWatch.observe(topBar, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  }
  // The "More" menu: a row for every button that did not fit, in bar order
  moreBtn.addEventListener('click', () =>
    openPop(moreBtn, 'fc-menu fc-top-menu', (p) => {
      for (const n of topFit) {
        for (const b of n.matches?.('button, a') ? [n] : n.querySelectorAll?.('button, a') || []) {
          const name = b.getAttribute('aria-label') || b.title || b.textContent.trim();
          const face = `${b.querySelector('svg')?.outerHTML || svg('')}<span>${esc(name)}</span>`;
          let item;
          if (b.tagName === 'A') {
            item = el('a', 'fc-mi', face);
            item.href = b.href;
            if (b.target) item.target = b.target;
          } else {
            item = btn(`fc-mi${b.classList.contains('on') ? ' on' : ''}`, face);
            item.disabled = b.disabled;
            item.addEventListener('click', () => {
              closePop();
              b.click();
            });
          }
          p.appendChild(item);
        }
      }
    })
  );

  function syncTop() {
    const cell = active();
    if (!cell) return;
    const info = cell.info;
    symBtn.innerHTML = `${P.search}<b>${esc(info?.sym || shortRef(cell.st.ref))}</b><span>${esc(info && info.name !== info.sym ? info.name : '')}</span>`;
    tfBox.textContent = '';
    // The row: the intervals of the symbol (seconds stay in the menu), the user's
    // favourite custom ones this symbol can show, and the current one if it is neither
    const tfs = (info?.tfs || [cell.st.tf]).filter((tf) => !IV.tfSeconds(tf));
    // The symbol's own intervals keep the order the datafeed gave; the others stand among them by length
    const extra = (state.opts.tfs || []).filter((tf) => !info?.tfs?.length || IV.planOf(tf, info.tfs));
    for (const tf of [...extra, cell.st.tf]) {
      if (tfs.includes(tf)) continue;
      const at = tfs.findIndex((x) => IV.tfMs(x) > IV.tfMs(tf));
      tfs.splice(at < 0 ? tfs.length : at, 0, tf);
    }
    for (const tf of tfs) {
      const b = btn(`fc-tf${tf === cell.st.tf ? ' on' : ''}`, esc(tfShort(tf)), tfTitle(tf));
      // The chosen interval is told to assistive technology (and to automated checks), not by color alone
      b.setAttribute('aria-pressed', tf === cell.st.tf ? 'true' : 'false');
      b.addEventListener('click', () => setTf(cell, tf));
      tfBox.appendChild(b);
    }
    // The same intervals as a drop-down: the form the row takes on a narrow bar (fitTop)
    const tfDrop = btn('fc-tf fc-tf-drop on', `${esc(tfShort(cell.st.tf))}${CARET}`, T('Interval'));
    tfDrop.addEventListener('click', () =>
      openPop(tfDrop, 'fc-menu', (p) => {
        for (const tf of tfs) {
          const b = btn(`fc-mi${tf === cell.st.tf ? ' on' : ''}`, esc(tfTitle(tf)));
          b.addEventListener('click', () => {
            closePop();
            setTf(cell, tf);
          });
          p.appendChild(b);
        }
        const more = btn('fc-mi fc-tf-other', esc(T('More intervals…')));
        more.addEventListener('click', () => {
          closePop();
          openIntervals(tfDrop);
        });
        p.appendChild(more);
      })
    );
    // Custom and second-based intervals: a menu that arrives on demand (tf-menu.js)
    const tfMore = btn('fc-tf fc-tf-more', CARET, T('More intervals…'));
    tfMore.addEventListener('click', () => openIntervals(tfMore));
    tfBox.append(tfMore, tfDrop);
    pageLink.hidden = !info?.href;
    if (info?.href) {
      pageLink.href = info.href;
      pageLink.title = T('Symbol page');
      pageLink.innerHTML = `${P.page}<span>${esc(T('Symbol page'))}</span>`;
    }
    layBtn.innerHTML = layoutMenu.find((x) => x.key === tab().layout)?.icon || P.l1;
    markScale(cell);
    emit('sync', cell);
  }
  function syncButtons() {
    const cell = active();
    const h = cell ? histOf(cell.st.ref) : { undo: [], redo: [] };
    undoBtn.disabled = !h.undo.length;
    redoBtn.disabled = !h.redo.length;
  }
  function syncAll() {
    syncTop();
    syncButtons();
    syncTools();
    syncUrl();
  }
  // Keep the page address in sync with the active chart (options.urlParam)
  function syncUrl() {
    const cell = active();
    if (!cell || !opts.urlParam) return;
    try {
      const u = new URL(location.href);
      u.searchParams.set(opts.urlParam, cell.st.ref);
      history.replaceState(history.state, '', u.pathname + u.search.replace(/%3A/gi, ':') + u.hash);
    } catch {
      // the address is a convenience, not a requirement
    }
  }
  // The intervals menu: ready-made custom ones, seconds where the symbol has them, a
  // field for any other, and the star that keeps the current one in the row
  let tfMenu = null;
  async function openIntervals(anchor) {
    const cell = active();
    if (!cell) return;
    try {
      tfMenu = tfMenu || (await (typeof opts.loadIntervals === 'function' ? opts.loadIntervals() : import('./tf-menu.js')));
    } catch (e) {
      return report(e, 'intervals');
    }
    if (cell !== active()) return;
    const own = (tfMenu.strings || {})[lang] || {};
    tfMenu.openMenu({
      IV,
      T: (phrase) => own[phrase] ?? T(phrase),
      ui: ctx.ui,
      anchor: anchor.getClientRects().length ? anchor : tfBox.querySelector('.fc-tf-drop') || tfBox,
      cell,
      available: cell.info?.tfs || null,
      short: tfShort,
      title: tfTitle,
      favourites: () => state.opts.tfs || [],
      max: C.LIMITS.favTfs,
      pick: (tf) => {
        closePop();
        setTf(cell, tf);
      },
      toggle: (tf) => {
        const list = state.opts.tfs || [];
        const next = list.includes(tf) ? list.filter((x) => x !== tf) : [...list, tf].slice(-C.LIMITS.favTfs);
        if (next.length) state.opts.tfs = next;
        else delete state.opts.tfs;
        save();
        syncTop();
      },
    });
  }
  function setTf(cell, raw) {
    const tf = IV.canonTf(raw);
    if (!tf || cell.st.tf === tf) return;
    cell.st.tf = tf;
    save();
    loadCell(cell);
  }
  function setRef(cell, ref) {
    if (cell.st.ref === ref) return;
    setTool(null);
    cell.st.ref = ref;
    save();
    loadCell(cell).then(() => {
      renderTabs();
      syncAll();
    });
  }

  typeBtn.addEventListener('click', () =>
    openPop(typeBtn, 'fc-menu', (p) => {
      p.classList.add('fc-scroll');
      for (const group of TYPE_MENU) {
        if (group !== TYPE_MENU[0]) p.appendChild(el('i', 'fc-menu-sep'));
        for (const [k, label] of group) {
          const on = active().st.type === k;
          const b = btn(`fc-mi${on ? ' on' : ''}`, `<span>${esc(T(label))}</span>`);
          b.dataset.type = k;
          b.addEventListener('click', () => {
            closePop();
            setType(active(), k);
          });
          // The kind on screen has settings: the gear opens them (the block of Renko, the lines of a line break…)
          if (on && C.KIND_PARAMS[k]) {
            const gear = el('span', 'fc-mi-act', P.gear);
            gear.title = T('Settings');
            gear.addEventListener('click', (e) => {
              e.stopPropagation();
              closePop();
              loadKinds().then((lib) => lib?.settings(active()));
            });
            b.appendChild(gear);
          }
          p.appendChild(b);
        }
      }
      // A kind with its own axis says what it stands on
      if (C.TIMELESS_TYPES.includes(active().st.type)) p.appendChild(el('p', 'fc-menu-note', esc(T('Built from the candles of the interval; older history is not loaded for this type.'))));
      emit('popup', 'type', p, active());
    })
  );
  // Another kind of chart. Kinds the engine does not draw wait for their code;
  // Heikin Ashi and the kinds with their own axis change the bars — the chart is loaded anew
  async function setType(cell, k) {
    if (!cell || cell.st.type === k || !C.CHART_TYPES.includes(k)) return;
    if (needsKinds(k) && !(await loadKinds())) return;
    const was = cell.st.type;
    const rebuilt = (t) => t === 'heikin' || C.TIMELESS_TYPES.includes(t);
    cell.st.type = k;
    save();
    if (rebuilt(was) || rebuilt(k)) loadCell(cell);
    else applyLook(cell);
    if (cell === active()) syncTop();
  }
  const TYPE_MENU = [
    [['candle', 'Candles'], ['hollow', 'Hollow candles'], ['bars', 'Bars'], ['heikin', 'Heikin Ashi'], ['hl', 'High-low'], ['columns', 'Columns']],
    [['line', 'Line'], ['markers', 'Line with markers'], ['step', 'Step line'], ['area', 'Area'], ['baseline', 'Baseline']],
    [['renko', 'Renko'], ['linebreak', 'Line break'], ['kagi', 'Kagi'], ['pnf', 'Point and figure'], ['range', 'Range bars']],
  ];
  // The layout menu; a feature module adds entries (ctx.layouts.add) for the keys it declares in `layouts`
  const layoutMenu = [['1', 'One chart'], ['2h', 'Two side by side'], ['2v', 'Two stacked'], ['4', 'Four charts']].map(([key, label]) => ({ key, title: T(label), icon: P[`l${key}`] }));
  // All tabs together hold at most LIMITS.charts charts: the state stays small enough to sync
  const layoutFits = (k) => LAY[k] <= tab().cells.length || state.tabs.reduce((sum, x) => sum + x.cells.length, 0) - tab().cells.length + LAY[k] <= C.LIMITS.charts;
  function setLayout(k) {
    const t = tab();
    const n = LAY[k];
    if (!n || !layoutFits(k)) return;
    t.layout = k;
    while (t.cells.length < n) t.cells.push(normCell(JSON.parse(JSON.stringify(t.cells[t.cells.length - 1]))));
    t.cells.length = n;
    t.on = Math.min(t.on, n - 1);
    save();
    renderTabs();
    buildGrid();
  }
  layBtn.addEventListener('click', () =>
    openPop(layBtn, 'fc-menu', (p) => {
      for (const { key, title, icon } of layoutMenu) {
        const b = btn(`fc-mi${tab().layout === key ? ' on' : ''}`, `${icon}<span>${esc(title)}</span>`);
        if (!layoutFits(key)) {
          b.disabled = true;
          b.title = T('Too many charts in all tabs');
        }
        b.addEventListener('click', () => {
          closePop();
          setLayout(key);
        });
        p.appendChild(b);
      }
      emit('popup', 'layout', p, active());
    })
  );
  undoBtn.addEventListener('click', () => stepHistory(-1));
  redoBtn.addEventListener('click', () => stepHistory(1));
  // File helpers for feature modules (ctx.ui.download, ctx.ui.fileBase)
  const download = (href, name) => {
    const a = el('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const fileBase = (cell) => `${cell.st.ref.replace(':', '-')}-${cell.st.tf}`;
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (root.requestFullscreen) root.requestFullscreen().catch(() => root.classList.toggle('fc-full'));
    else root.classList.toggle('fc-full');
  });

  // ---------------------------------------------------------------- symbol search
  let searchSeq = 0;
  // `onPick(ref)` — where the chosen symbol goes; without it the active chart
  // opens it. Feature modules reuse the search through ctx.ui.searchSymbol and
  // may add a block of their own to the popup it returns
  function openSearch(anchor, onPick) {
    const p = openPop(anchor, 'fc-search', (box) => {
      box.innerHTML = `<input type="search" class="fc-in" placeholder="${esc(T('Name or ticker'))}" aria-label="${esc(T('Symbol search'))}" autocomplete="off" spellcheck="false"><div class="fc-res" role="listbox"></div>`;
    });
    if (!p) return null;
    const input = p.querySelector('input');
    const res = p.querySelector('.fc-res');
    const pick = (ref) => {
      closePop();
      if (typeof onPick === 'function') onPick(ref);
      else setRef(active(), ref);
    };
    const show = (items, hint) => {
      res.textContent = '';
      if (hint) res.appendChild(el('div', 'fc-hint', esc(hint)));
      for (const it of items) {
        const b = btn('fc-ri', `<b>${esc(it.sym || shortRef(it.ref))}</b><span>${esc(it.name || '')}</span><i>${esc(it.tag || '')}</i>`);
        b.setAttribute('role', 'option');
        b.addEventListener('click', () => pick(it.ref));
        res.appendChild(b);
      }
      if (!items.length && !hint) res.appendChild(el('div', 'fc-hint', esc(T('Nothing found'))));
    };
    const quick = async () => {
      const refs = [...new Set([...state.tabs.flatMap((t) => t.cells.map((c) => c.ref)), ...defaults])].slice(0, 12);
      const infos = await Promise.all(refs.map(symbolInfo));
      if (!input.value.trim()) show(infos.filter(Boolean).map((i) => ({ ref: i.ref, name: i.name, tag: i.tag || '' })), T('Recent'));
    };
    quick();
    let timer = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) return quick();
      const my = ++searchSeq;
      timer = setTimeout(async () => {
        try {
          const items = feed.searchSymbols ? await feed.searchSymbols(q) : [];
          if (my === searchSeq) show((items || []).slice(0, 30));
        } catch {
          if (my === searchSeq) show([]);
        }
      }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') res.querySelector('.fc-ri')?.click();
      if (e.key === 'Escape') closePop();
    });
    input.focus();
    return p;
  }
  symBtn.addEventListener('click', () => openSearch(symBtn));

  // ---------------------------------------------------------------- indicators dialog
  // Sections of the dialog: everything, what is on the chart, favourites, the
  // groups of calc.INDICATOR_GROUPS and the user's own (groups that feature
  // modules add on 'indicators:list')
  const IND_VIEWS = [['all', 'All'], ['chart', 'On this chart'], ['fav', 'Favourites'], ['trend', 'Trend'], ['oscillators', 'Oscillators'], ['volume', 'Volume'], ['volatility', 'Volatility'], ['levels', 'Levels'], ['mine', 'Mine']];
  // How many "On this chart" rows the common list shows before the link to all of them
  const IND_ON_SHOWN = 4;
  const isMain = (n) => MAIN_INDICATORS.includes(n);
  const indKnown = (n) => MAIN_INDICATORS.includes(n) || SUB_INDICATORS.includes(n) || packNames.has(n);
  // An indicator the host or a module added: the section it named, or one by where it is drawn
  const indGroup = (n) => IND_GROUP.get(n) || (moreIndicators.get(n) || C.EXTRA_INDICATORS.find((x) => x.name === n))?.group || (isMain(n) ? 'trend' : 'oscillators');
  // Built-in indicators of a section in their order, then the ones feature modules registered into it
  const indsOf = (group) => [...C.INDICATOR_GROUPS[group], ...[...MAIN_INDICATORS, ...SUB_INDICATORS].filter((n) => !IND_GROUP.has(n) && indGroup(n) === group)];
  // What a search looks through: the id, the title in the language of the terminal and in English, other names
  const indHay = (n) => `${indLabel(n)} ${indTitle(n)} ${LOCALES.en.ind[n] || ''} ${pack?.text.alias[n] || ''} ${pack?.text.more[n] || ''}`.toLowerCase();
  function openIndicators(anchor, focusName = '') {
    const cell = active();
    let view = focusName ? 'chart' : 'all';
    let hasMine = false;
    let act = ''; // the highlighted indicator of the list
    // The dialog is built inside openPop: the popup is placed by its real height and stays within the terminal
    let p = null;
    let input = null;
    if (!openPop(anchor, 'fc-inds', (box) => {
      p = box;
      build();
    })) return;
    emit('popup', 'indicators', p, cell);
    if (!focusName) input.focus();

    function build() {
      input = el('input', 'fc-in');
      input.type = 'search';
      input.placeholder = T('Find an indicator');
      input.setAttribute('aria-label', T('Find an indicator'));
      input.autocomplete = 'off';
      input.spellcheck = false;
      const chips = el('div', 'fc-ichips');
      chips.setAttribute('role', 'tablist');
      const scroll = el('div', 'fc-iscroll');
      const onBox = el('div', 'fc-ion');
      const list = el('div', 'fc-ilist');
      list.setAttribute('role', 'listbox');
      const note = el('div', 'fc-idesc');
      note.setAttribute('aria-live', 'polite');
      scroll.append(onBox, list);
      p.append(input, chips, scroll, note);
      const memo = () => state.ind || { fav: [], recent: [] };
      const remember = (key, names) => {
        const next = { ...memo(), [key]: names.slice(0, key === 'fav' ? C.LIMITS.indFav : C.LIMITS.indRecent) };
        if (next.fav.length || next.recent.length) state.ind = next;
        else delete state.ind;
        save();
      };
      const onChart = (n) => cell.st.inds.some((x) => x.n === n);
      // The line under the list: what the highlighted indicator shows and how it is read
      const describe = (n, text = '') => {
        note.textContent = '';
        if (text) note.textContent = text;
        else if (n) {
          const about = pack?.text.desc[n] || (indTitle(n) === n ? '' : indTitle(n));
          note.appendChild(el('b', '', esc(indLabel(n))));
          if (about) note.appendChild(el('span', '', esc(` — ${about}`)));
          // Where it is drawn; for an indicator of the pack this is known once the pack is in
          if (MAIN_INDICATORS.includes(n) || SUB_INDICATORS.includes(n)) note.appendChild(el('i', '', esc(` ${isMain(n) ? T('On the price chart') : T('Below the chart')}.`)));
        }
      };
      const add = (n) => {
        // The pack is still on its way (or did not come: no connection) — the indicator is added once it is in
        if (packNames.has(n) && !pack) {
          return void loadPack().then(() => {
            if (pop !== p) return;
            if (pack) add(n);
            else describe('', T('Could not load the indicator: check the connection and try again'));
          });
        }
        const main = isMain(n);
        if (!indKnown(n) || cell.st.inds.some((x) => x.n === n && x.main === main)) return undefined;
        if (cell.st.inds.length >= C.LIMITS.inds) return describe('', T('A chart holds up to {n} indicators: remove one to add another').replace('{n}', C.LIMITS.inds));
        cell.st.inds.push({ n, p: [], main });
        remember('recent', [n, ...memo().recent.filter((x) => x !== n)]);
        applyIndicators(cell);
        return render();
      };

      // ------------------------------------------------------------ what is on the chart: parameters, removal
      const labelsOf = (inputs) => inputs.map((x, k) => {
        const same = inputs.filter((y) => y[0] === x[0]).length;
        return `${packEnv.word(x[0])}${same > 1 ? ` ${inputs.slice(0, k + 1).filter((y) => y[0] === x[0]).length}` : ''}`;
      });
      const renderOn = () => {
        onBox.textContent = '';
        onBox.hidden = !(view === 'all' || view === 'chart');
        if (onBox.hidden) return;
        if (!cell.st.inds.length) {
          if (view === 'chart') onBox.appendChild(el('div', 'fc-hint', esc(T('No indicators on this chart yet'))));
          return;
        }
        // Parameters of a pack indicator are known when the pack is: its rows come with it
        if (!pack && cell.st.inds.some((x) => packNames.has(x.n))) loadPack().then(() => pop === p && pack && renderOn());
        onBox.appendChild(el('div', 'fc-hint', esc(T('On this chart'))));
        // In the common list the section must not push the indicators to add out of sight: the ones added last, the rest by a link
        const from = view === 'all' ? Math.max(0, cell.st.inds.length - IND_ON_SHOWN) : 0;
        cell.st.inds.forEach((x, i) => {
          if (i < from) return;
          const row = el('div', `fc-ia${x.n === focusName ? ' focus' : ''}`);
          row.appendChild(el('b', '', esc(indLabel(x.n))));
          const def = defaultParams(x.n);
          const own = moreIndicators.get(x.n)?.settings;
          const inputs = (!own && pack?.inputs[x.n]) || [];
          const cur = typeof own === 'function' ? [] : def.length ? def.map((d, k) => (Number.isFinite(x.p?.[k]) ? x.p[k] : d)) : (x.p || []).slice();
          const labels = labelsOf(inputs);
          if (typeof own === 'function') {
            const gear = btn('fc-ib', P.gear, T('Settings'));
            gear.addEventListener('click', () => {
              closePop();
              own(cell, x);
            });
            row.appendChild(gear);
          }
          // "Reset to defaults" is there while some value differs from its default
          const reset = cur.length && def.length ? btn('fc-ib', P.undo, T('Reset to defaults')) : null;
          const changed = () => cur.some((v, k) => v !== def[k]);
          const set = (k, v) => {
            cur[k] = v;
            x.p = cur.slice();
            save();
            cell.chart.overrideIndicator({ name: x.n, paneId: paneOf(x), calcParams: cur.slice() });
            if (reset) reset.hidden = !changed();
          };
          cur.forEach((v, k) => {
            const lim = inputs[k];
            const kind = lim ? pack.kind(lim) : 'number';
            const box = el('label', 'fc-il');
            if (labels[k]) box.title = labels[k];
            if (IND_GROUP.has(x.n)) box.appendChild(el('span', '', esc(labels[k] || '')));
            let inp;
            if (kind === 'choice') {
              inp = el('select', 'fc-ip fc-ip-wide');
              lim[1].forEach((text, at) => {
                const o = el('option', '', esc(packEnv.word(text)));
                o.value = String(lim[2] + at);
                inp.appendChild(o);
              });
              inp.value = String(v);
              inp.addEventListener('change', () => set(k, pack.fit(lim, inp.value, def[k])));
            } else if (kind === 'date') {
              inp = el('input', 'fc-ip fc-ip-wide');
              inp.type = 'date';
              const d = Math.round(v);
              if (d > 0) inp.value = `${Math.floor(d / 10000)}-${String(Math.floor(d / 100) % 100).padStart(2, '0')}-${String(d % 100).padStart(2, '0')}`;
              inp.addEventListener('change', () => set(k, pack.fit(lim, inp.value.replace(/-/g, ''), 0)));
            } else {
              inp = el('input', 'fc-ip');
              inp.type = 'number';
              inp.step = lim && lim[3] ? String(lim[3]) : 'any';
              if (lim) {
                inp.min = String(lim[1]);
                inp.max = String(lim[2]);
              }
              inp.value = v;
              inp.addEventListener('change', () => {
                const n = Number(inp.value);
                if (inp.value === '' || !Number.isFinite(n) || (!lim && n <= 0)) return;
                const next = lim ? pack.fit(lim, n, def[k]) : n;
                if (lim) inp.value = next;
                set(k, next);
              });
            }
            inp.setAttribute('aria-label', labels[k] ? `${x.n}: ${labels[k]}` : `${x.n} ${k + 1}`);
            box.appendChild(inp);
            row.appendChild(box);
          });
          if (reset) {
            reset.hidden = !changed();
            reset.addEventListener('click', () => {
              x.p = [];
              save();
              cell.chart.overrideIndicator({ name: x.n, paneId: paneOf(x), calcParams: def.slice() });
              renderOn();
            });
            row.appendChild(reset);
          }
          const del = btn('fc-ib', P.trash, T('Remove'));
          del.addEventListener('click', () => {
            cell.st.inds.splice(i, 1);
            save();
            applyIndicators(cell);
            render();
          });
          row.appendChild(del);
          onBox.appendChild(row);
        });
        if (from > 0) {
          const more = btn('fc-mi fc-ion-more', esc(T('Show all {n}').replace('{n}', cell.st.inds.length)));
          more.addEventListener('click', () => {
            view = 'chart';
            render();
          });
          onBox.appendChild(more);
        }
      };

      // ------------------------------------------------------------ what can be added
      const rowOf = (n) => {
        const row = el('div', 'fc-ir');
        const title = indTitle(n);
        const b = btn('fc-ri', `<b>${esc(indLabel(n))}</b><span>${esc(title === n ? '' : title)}</span>${onChart(n) ? `<i>${esc(T('on the chart'))}</i>` : ''}`);
        b.setAttribute('role', 'option');
        b.dataset.n = n;
        b.addEventListener('click', () => add(n));
        const info = btn('fc-ib fc-ir-info', P.info, T('About the indicator'));
        info.addEventListener('click', () => mark(b));
        const fav = memo().fav.includes(n);
        const star = btn(`fc-ib fc-ir-fav${fav ? ' on' : ''}`, P.star, fav ? T('Remove from favourites') : T('Add to favourites'));
        star.setAttribute('aria-pressed', String(fav));
        star.addEventListener('click', () => {
          remember('fav', fav ? memo().fav.filter((x) => x !== n) : [...memo().fav, n]);
          fill();
        });
        row.append(b, info, star);
        return row;
      };
      const group = (title, names) => {
        if (!names.length) return;
        list.appendChild(el('div', 'fc-hint', esc(title)));
        for (const n of names) list.appendChild(rowOf(n));
      };
      const fill = () => {
        const q = input.value.trim().toLowerCase();
        const top = scroll.scrollTop;
        list.textContent = '';
        // What was searched for comes first; without a query — what is on the chart
        if (q) scroll.appendChild(onBox);
        else scroll.insertBefore(onBox, list);
        const sections = Object.keys(C.INDICATOR_GROUPS);
        if (q) {
          // Best matches first: the id starts with the query, has it inside, then titles and other names
          const hits = sections.flatMap(indsOf).map((n) => [n, indLabel(n).toLowerCase().startsWith(q) ? 0 : indLabel(n).toLowerCase().includes(q) ? 1 : indHay(n).includes(q) ? 2 : 3]).filter((x) => x[1] < 3);
          for (const [n] of hits.sort((a, b) => a[1] - b[1])) list.appendChild(rowOf(n));
        } else if (view === 'all') {
          group(T('Recent'), memo().recent.filter(indKnown));
          for (const [key, title] of IND_VIEWS) if (sections.includes(key)) group(T(title), indsOf(key));
        } else if (view === 'fav') {
          const fav = memo().fav.filter(indKnown);
          group(T('Favourites'), fav);
          if (!fav.length) list.appendChild(el('div', 'fc-hint fc-hint-text', esc(T('No favourites yet: press the star next to an indicator'))));
        } else if (sections.includes(view)) group(T(IND_VIEWS.find((v) => v[0] === view)[1]), indsOf(view));
        // Feature modules add groups of their own (formula scripts); `refresh` redraws the dialog
        if (view === 'all' || view === 'mine') {
          const before = list.children.length;
          emit('indicators:list', list, { cell, query: q, refresh: render, view });
          if (list.children.length > before) hasMine = true;
        }
        if (!list.children.length && view !== 'chart') list.appendChild(el('div', 'fc-hint', esc(q ? T('Nothing found') : T('No indicators of your own yet'))));
        for (const b of chips.children) {
          b.classList.toggle('on', b.dataset.v === view);
          b.setAttribute('aria-selected', String(b.dataset.v === view));
          if (b.dataset.v === 'mine') b.hidden = !hasMine;
        }
        onCount.textContent = cell.st.inds.length ? String(cell.st.inds.length) : '';
        scroll.scrollTop = top;
        // the highlighted row survives a redraw of the list
        const again = act ? options().find((b) => b.dataset.n === act) : null;
        if (again) again.classList.add('act');
        else act = '';
        describe(act);
      };
      function render() {
        renderOn();
        fill();
      }
      // How many indicators the chart has — on its chip
      const onCount = el('i');
      for (const [key, title] of IND_VIEWS) {
        const b = btn('fc-ichip', '');
        b.appendChild(el('span', '', esc(T(title))));
        if (key === 'chart') b.appendChild(onCount);
        b.dataset.v = key;
        b.setAttribute('role', 'tab');
        b.addEventListener('click', () => {
          view = key;
          input.value = '';
          scroll.scrollTop = 0;
          render();
        });
        chips.appendChild(b);
      }

      // ------------------------------------------------------------ pointer and keys
      function options() {
        return [...list.querySelectorAll('.fc-ri')];
      }
      const mark = (b, reveal = false) => {
        for (const x of list.querySelectorAll('.fc-ri.act')) if (x !== b) x.classList.remove('act');
        act = b?.dataset.n || '';
        if (!b) return describe('');
        b.classList.add('act');
        describe(act);
        if (reveal) {
          // the list is scrolled by hand: scrollIntoView would move the page too
          const r = b.getBoundingClientRect();
          const s = scroll.getBoundingClientRect();
          if (r.top < s.top) scroll.scrollTop -= s.top - r.top + 4;
          else if (r.bottom > s.bottom) scroll.scrollTop += r.bottom - s.bottom + 4;
        }
        return undefined;
      };
      list.addEventListener('pointerover', (e) => {
        const b = e.target.closest?.('.fc-ri');
        if (b && e.pointerType !== 'touch') mark(b);
      });
      input.addEventListener('input', () => {
        if (input.value.trim() && view !== 'all') view = 'all';
        scroll.scrollTop = 0;
        render();
      });
      input.addEventListener('keydown', (e) => {
        const all = options();
        const at = all.findIndex((b) => b.classList.contains('act'));
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (all.length) mark(all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1) + (at < 0 && e.key === 'ArrowUp' ? 1 : 0)) % all.length], true);
        } else if (e.key === 'Enter') (all[at] || (input.value.trim() ? all[0] : null))?.click();
        else if (e.key === 'Escape') closePop();
      });
      render();
      // The pack brings descriptions and parameter labels: nothing in the list changes when it arrives
      if (!pack) loadPack().then(() => pop === p && pack && renderOn());
    }
  }
  const defaultParams = (name) => {
    const extra = C.EXTRA_INDICATORS.find((x) => x.name === name) || packDefs.get(name) || moreIndicators.get(name);
    if (extra) return extra.params.slice();
    return { MA: [5, 10, 30, 60], EMA: [6, 12, 20], SMA: [12, 2], BBI: [3, 6, 12, 24], BOLL: [20, 2], SAR: [2, 2, 20], VOL: [5, 10, 20], MACD: [12, 26, 9], RSI: [6, 12, 24], KDJ: [9, 3, 3], CCI: [20], DMI: [14, 6], WR: [6, 10, 14], OBV: [30], MTM: [12, 6], ROC: [12, 6], TRIX: [12, 9], AO: [5, 34], BIAS: [6, 12, 24], BRAR: [26], CR: [26, 10, 20, 40, 60], PSY: [12, 6], DMA: [10, 50, 10], VR: [26, 6], EMV: [14, 9], PVT: [], AVP: [] }[name] || [];
  };
  indBtn.addEventListener('click', () => openIndicators(indBtn));

  // ---------------------------------------------------------------- drawing tools
  const toolBtns = new Map();
  let curTool = null;
  function startTool(cell, name) {
    let extendData;
    if (TEXT_TOOLS.has(name)) {
      const v = prompt(T('Enter text'), '');
      if (!v || !v.trim()) return setTool(null);
      extendData = v.trim().slice(0, C.LIMITS.text);
    }
    cell.tool = name;
    cell.chart.createOverlay({ name, groupId: DRAW_GROUP, mode: overlayMode(), extendData, visible: true, lock: false, ...overlayEvents(cell) });
  }
  function cancelDrawing(cell) {
    for (const o of cell.chart.getOverlays({ groupId: DRAW_GROUP })) {
      if (o.isDrawing?.()) {
        cell.silent = true;
        cell.chart.removeOverlay({ id: o.id });
        cell.silent = false;
      }
    }
  }
  function setTool(name) {
    const cell = active();
    curTool = name;
    if (cell) {
      cancelDrawing(cell);
      cell.tool = null;
      if (name) startTool(cell, name);
    }
    syncTools();
  }
  function syncTools() {
    for (const [key, b] of toolBtns) b.classList.toggle('on', key === 'cursor' ? !curTool : TOOL_GROUPS.find((g) => g.key === key)?.tools.some((t) => t[0] === curTool));
    magnetBtn.classList.toggle('on', state.opts.magnet > 0);
    magnetBtn.classList.toggle('strong', state.opts.magnet === 2);
    keepBtn.classList.toggle('on', state.opts.keep);
    lockBtn.classList.toggle('on', state.opts.lock);
    hideBtn.classList.toggle('on', state.opts.hide);
    for (const c of cells) c.scroll?.sync();
  }
  const cursorBtn = btn('fc-ib', P.cursor, T('Cursor'));
  cursorBtn.addEventListener('click', () => setTool(null));
  const magnetBtn = btn('fc-ib', P.magnet, T('Magnet: weak or strong'));
  const keepBtn = btn('fc-ib', P.keep, T('Stay in drawing mode'));
  const lockBtn = btn('fc-ib', P.lock, T('Lock drawings'));
  const hideBtn = btn('fc-ib', P.hide, T('Hide drawings'));
  const clearBtn = btn('fc-ib', P.trash, T('Remove all drawings'));
  // Controls of feature modules at the end of the toolbar (slot 'tools')
  const toolsExtra = [];
  let toolsBuilt = false;
  // The toolbar is built after the feature modules are set up and again when
  // one of them adds a tool later (ctx.tools.add)
  function renderTools() {
    toolsBuilt = true;
    tools.textContent = '';
    toolBtns.clear();
    toolBtns.set('cursor', cursorBtn);
    tools.appendChild(cursorBtn);
    for (const g of TOOL_GROUPS) {
      const first = g.tools[0];
      const face = lastTool[g.key] || first;
      const b = btn('fc-ib', face[2], T(face[1]));
      if (g.tools.length > 1) b.classList.add('fc-more');
      toolBtns.set(g.key, b);
      const choose = (t) => {
        lastTool[g.key] = t;
        b.innerHTML = t[2];
        b.title = T(t[1]);
        b.setAttribute('aria-label', T(t[1]));
        setTool(t[0]);
      };
      b.addEventListener('click', () => {
        if (g.tools.length === 1) return choose(first);
        openPop(b, 'fc-menu fc-pop-side', (p) => {
          for (const t of g.tools) {
            const item = btn(`fc-mi${curTool === t[0] ? ' on' : ''}`, `${t[2]}<span>${esc(T(t[1]))}</span>`);
            item.addEventListener('click', () => {
              closePop();
              choose(t);
            });
            p.appendChild(item);
          }
        });
      });
      tools.appendChild(b);
    }
    tools.appendChild(el('span', 'fc-tsep'));
    tools.append(magnetBtn, keepBtn, lockBtn, hideBtn, clearBtn, ...toolsExtra);
    syncTools();
  }
  const forDrawings = (fn) => cells.forEach((c) => fn(c));
  magnetBtn.addEventListener('click', () => {
    state.opts.magnet = (state.opts.magnet + 1) % 3;
    save();
    forDrawings((c) => c.chart.overrideOverlay({ groupId: DRAW_GROUP, mode: overlayMode() }));
    syncTools();
  });
  keepBtn.addEventListener('click', () => {
    state.opts.keep = !state.opts.keep;
    save();
    syncTools();
  });
  lockBtn.addEventListener('click', () => {
    state.opts.lock = !state.opts.lock;
    save();
    forDrawings(drawFromState);
    syncTools();
  });
  hideBtn.addEventListener('click', () => {
    state.opts.hide = !state.opts.hide;
    save();
    forDrawings(showDrawings);
    syncTools();
  });
  clearBtn.addEventListener('click', () => {
    const cell = active();
    if (!cell || !(state.draw[cell.st.ref] || []).length) return;
    if (!confirm(T('Remove all drawings on this chart?'))) return;
    cell.silent = true;
    cell.chart.removeOverlay({ groupId: DRAW_GROUP });
    cell.silent = false;
    commitDrawings(cell);
  });

  // ---------------------------------------------------------------- bottom bar
  // Controls of feature modules go before the spacer (slot 'bottom': the
  // range buttons — features/ranges.js) and before "Go to latest" (slot 'bottom-right')
  const scaleBox = el('div', 'fc-scales');
  // Embedded: an arrow at the corner of the chart, on screen only while the last candle is not
  const liveBtn = btn(EMB ? 'fc-ib fc-live' : 'fc-tb', EMB ? svg('<path d="M4 5l5 5-5 5M11 5l5 5-5 5"/>') : esc(T('Go to latest')), T('Go to latest'));
  if (EMB) liveBtn.hidden = true;
  const bottomGrow = el('span', 'fc-grow');
  bottom.append(bottomGrow, liveBtn, scaleBox);
  for (const [k, label, title] of [['normal', 'Auto', 'Regular scale'], ['log', 'Log', 'Logarithmic scale'], ['percent', '%', 'Percent scale']]) {
    const b = btn('fc-tf', esc(T(label)), T(title));
    b.dataset.s = k;
    b.addEventListener('click', () => {
      const cell = active();
      if (!cell) return;
      cell.st.scale = k;
      save();
      applyLook(cell);
      syncTop();
    });
    scaleBox.appendChild(b);
  }
  liveBtn.addEventListener('click', () => active()?.chart.scrollToRealTime(200));

  // ---------------------------------------------------------------- keyboard
  // Esc — close a popup or drop the tool, Delete — remove the selected drawing,
  // Ctrl+Z / Ctrl+Y — undo and redo
  const onKey = (e) => {
    if (e.key === 'Escape' && pop) return closePop();
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    // An embedded chart shares the page: its shortcuts work while the focus is inside it
    // (or nowhere — on the page body — right after a press inside the chart)
    if (EMB && !(root.contains(e.target) || portal?.contains(e.target) || (embedPressed && (e.target === document.body || e.target === document.documentElement)))) return;
    const cell = active();
    if (!cell) return;
    // Feature modules see the key first; preventDefault() takes it away from the shortcuts below
    emit('key', e, cell);
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') setTool(null);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && cell.selected) {
      e.preventDefault();
      cell.chart.removeOverlay({ id: cell.selected });
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      stepHistory(e.shiftKey ? 1 : -1);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      stepHistory(1);
    } else if (EMB && cell.holder.contains(e.target)) embedKey(e, cell);
  };
  document.addEventListener('keydown', onKey);
  // Theme: colors come from --fc-* CSS variables; repaint when the page theme
  // changes (class, data-theme or style on <html> or on the container)
  const repaint = () => {
    cells.forEach(applyLook);
    emit('theme');
  };
  const themeWatch = new MutationObserver(repaint);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  const onFull = () => root.classList.toggle('fc-full', document.fullscreenElement === root);
  document.addEventListener('fullscreenchange', onFull);

  // ---------------------------------------------------------------- start
  // ?<urlParam>=REF opens that symbol: the tab that has it, or a new one
  const asked = opts.urlParam ? new URLSearchParams(location.search).get(opts.urlParam) : null;
  const askedRef = asked && C.okRef(asked) ? (opts.upperCaseRefs === false ? asked : asked.toUpperCase()) : null;
  const openRef = (ref) => {
    if (!ref) return;
    const hit = state.tabs.find((t) => t.cells.some((c) => c.ref === ref));
    if (hit) {
      state.cur = hit.id;
      hit.on = hit.cells.findIndex((c) => c.ref === ref);
    } else if (state.tabs.length < C.LIMITS.tabs) {
      const t = { id: C.newId(), layout: '1', cells: [normCell({ ...cellState(), ref })], on: 0 };
      state.tabs.push(t);
      state.cur = t.id;
    }
  };

  // ---------------------------------------------------------------- feature modules
  // Everything a module may use is on `ctx` (docs/FEATURES.md). The core does
  // not know the modules: they hook in through events, filters, slots and
  // registries, keep their state in state.x / cell.x and get their own
  // translator, options and store on top of the shared `ctx`.
  const slots = {
    top: (node) => topBar.insertBefore(node, topGrow),
    'top-right': (node) => topBar.insertBefore(node, moreBtn),
    bottom: (node) => bottom.insertBefore(node, bottomGrow),
    'bottom-right': (node) => bottom.insertBefore(node, liveBtn),
    tools: (node) => {
      toolsExtra.push(node);
      tools.appendChild(node);
    },
  };
  function topButton({ icon = '', title = '', label = '', side = 'left', priority, onClick } = {}) {
    const b = btn(label ? 'fc-tb' : 'fc-ib fc-tb', label ? `${icon}<span>${esc(label)}</span>` : icon, title || label);
    if (onClick) b.addEventListener('click', () => onClick(b, active()));
    return addTo(side === 'right' ? 'top-right' : 'top', b, { priority });
  }
  // A dock to the right of the charts for panels of feature modules; it is
  // created with the first panel and shown while at least one panel is open
  let dock = null;
  function sidePanel({ title = '', width = 280, cls = '' } = {}) {
    if (!dock) {
      dock = el('div', 'fc-side');
      dock.hidden = true;
      body.appendChild(dock);
    }
    const box = el('section', `fc-panel ${cls}`.trim());
    box.hidden = true;
    const head = el('div', 'fc-panel-h');
    const close = btn('fc-ib', svg('<path d="M5 5l10 10M15 5L5 15"/>'), T('Close'));
    head.append(el('b', '', esc(title)), close);
    const content = el('div', 'fc-panel-b');
    box.append(head, content);
    dock.appendChild(box);
    const panel = {
      box: content,
      head,
      onToggle: null,
      get shown() {
        return !box.hidden;
      },
      show(yes = true) {
        if (box.hidden === !yes) return;
        box.hidden = !yes;
        if (yes) dock.style.setProperty('--fc-side-w', `${Math.max(160, Math.min(480, Number(width) || 280))}px`);
        dock.hidden = ![...dock.children].some((c) => !c.hidden);
        panel.onToggle?.(Boolean(yes));
      },
      toggle: () => panel.show(box.hidden),
    };
    close.addEventListener('click', () => panel.show(false));
    return panel;
  }
  // A shelf under the charts for the wide panels of feature modules (a report,
  // a table): created with the first panel, shown while at least one is open.
  // The charts give it their room and are resized by the grid's observer
  let shelf = null;
  function bottomPanel({ title = '', height = 260, cls = '' } = {}) {
    if (!shelf) {
      shelf = el('div', 'fc-shelf');
      shelf.hidden = true;
      root.insertBefore(shelf, bottom);
    }
    const box = el('section', `fc-panel ${cls}`.trim());
    box.hidden = true;
    const head = el('div', 'fc-panel-h');
    const close = btn('fc-ib', svg('<path d="M5 5l10 10M15 5L5 15"/>'), T('Close'));
    head.append(el('b', '', esc(title)), close);
    const content = el('div', 'fc-panel-b');
    box.append(head, content);
    shelf.appendChild(box);
    const panel = {
      box: content,
      head,
      onToggle: null,
      get shown() {
        return !box.hidden;
      },
      show(yes = true) {
        if (box.hidden === !yes) return;
        box.hidden = !yes;
        if (yes) shelf.style.setProperty('--fc-shelf-h', `${Math.max(120, Math.min(640, Number(height) || 260))}px`);
        shelf.hidden = ![...shelf.children].some((c) => !c.hidden);
        panel.onToggle?.(Boolean(yes));
      },
      toggle: () => panel.show(box.hidden),
    };
    close.addEventListener('click', () => panel.show(false));
    return panel;
  }
  function registerIndicator(def) {
    if (!def || !C.okIndicator(def.name)) throw new Error('fire-charts: indicator name — capital latin letters, digits and _, up to 16 characters');
    const ind = { main: false, lines: [], ...def, params: Array.isArray(def.params) ? def.params.slice() : [] };
    // `template` is a raw engine indicator (own figures, draw); without it the same shape as calc.EXTRA_INDICATORS
    // An indicator of the price pane follows the price precision of the symbol
    // (series 'price') unless its template says otherwise: with a precision of
    // its own the engine takes the lower one for the price axis, and the axis of
    // a symbol with more digits cannot zoom in — its candles go flat
    K.registerIndicator(def.template ? { name: ind.name, shortName: ind.name, calcParams: ind.params, series: ind.main ? 'price' : 'normal', ...def.template } : engineIndicator(ind));
    moreIndicators.set(ind.name, ind);
    // Registered again (an edited formula): the indicator may have moved between the two lists or become hidden
    for (const names of [MAIN_INDICATORS, SUB_INDICATORS]) {
      const at = names.indexOf(ind.name);
      if (at >= 0 && (ind.hidden || names !== (ind.main ? MAIN_INDICATORS : SUB_INDICATORS))) names.splice(at, 1);
    }
    const list = ind.main ? MAIN_INDICATORS : SUB_INDICATORS;
    if (!ind.hidden && !list.includes(ind.name)) list.push(ind.name);
  }
  function addTool(group, { name, title, icon, text = false, actions } = {}) {
    if (!C.normDrawing({ n: name, p: [[0, 0]] }) || !icon) throw new Error('fire-charts: a drawing tool needs { name (letters and digits), title, icon }');
    let g = TOOL_GROUPS.find((x) => x.key === group);
    if (!g) TOOL_GROUPS.push((g = { key: String(group), tools: [] }));
    if (g.tools.some((t) => t[0] === name)) return;
    g.tools.push([name, title || name, icon]);
    if (text) TEXT_TOOLS.add(name);
    const own = (Array.isArray(actions) ? actions : []).filter((a) => a && typeof a.onClick === 'function');
    if (own.length) toolActions.set(name, [...own, ...(toolActions.get(name) || [])]);
    if (toolsBuilt) renderTools();
  }
  // One more button on the bar of a selected drawing — for tools that exist already,
  // the core's and other modules' (ctx.tools.action): names — a tool name or a list
  function addToolAction(names, action) {
    if (!action || typeof action.onClick !== 'function') return;
    for (const name of [].concat(names)) if (typeof name === 'string' && name) toolActions.set(name, [...(toolActions.get(name) || []), action]);
  }
  // An icon in the legend of every indicator the user added, between the gear and the
  // cross (ctx.indicators.legendButton): path — a 12×12 stroke path, onClick(cell, entry, indicator)
  function addLegendButton({ id, path, onClick } = {}) {
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(String(id || '')) || typeof path !== 'string' || typeof onClick !== 'function' || legendButtons.some((b) => b.id === id)) return;
    legendButtons.push({ id, path, onClick });
    for (const cell of cells) applyLook(cell);
  }
  function addLayout(key, { title, icon } = {}) {
    if (!LAY[key]) throw new Error(`fire-charts: layout "${key}" is not declared in "layouts" of the feature`);
    if (!layoutMenu.some((x) => x.key === key)) layoutMenu.push({ key, title: title || key, icon: icon || P.l4 });
  }
  // A feature's own slice of the state: state.x[name] and cell.x[name]
  const sliceSet = (holder, name, value) => {
    if (value === undefined || value === null) {
      if (holder.x) delete holder.x[name];
      if (holder.x && !Object.keys(holder.x).length) delete holder.x;
    } else (holder.x || (holder.x = {}))[name] = value;
    save();
  };
  const storeOf = (name) => ({
    get: () => state.x?.[name],
    set: (value) => sliceSet(state, name, value),
    cell: (cell) => cell.st.x?.[name],
    setCell: (cell, value) => sliceSet(cell.st, name, value),
  });
  // Labels that modules pin to the price axis are laid out together (ctx.labels)
  const labelBoard = PL.createLabelBoard();
  // The control object the host gets; feature modules add their methods to it (ctx.expose)
  const api = {};
  const CORE_API = ['version', 'state', 'cells', 'setSymbol', 'setInterval', 'openSymbol', 'refreshTheme', 'destroy', 'on', 'embed'];
  // `priority` — for the top bar: how long the node stays on a narrow bar (fitTop)
  const addTo = (slot, node, { priority } = {}) => {
    if (!slots[slot]) throw new Error(`fire-charts: no slot "${slot}" (there are: ${Object.keys(slots).join(', ')})`);
    slots[slot](node);
    if (Number.isFinite(priority) && (slot === 'top' || slot === 'top-right')) topRules.set(node, { keep: Math.max(0, Math.min(100, priority)) });
    return node;
  };
  const ctx = {
    VERSION,
    K,
    C,
    root,
    opts,
    lang,
    L,
    T,
    get state() {
      return state;
    },
    save,
    signedIn: () => me,
    // The browser storage key of the state when the terminal keeps it in localStorage itself (the
    // default), null with a storage of the host's own: a module that keeps bigger data in the
    // browser (IndexedDB) names it after this key, and keeps nothing there when it is null
    storageKey: opts.storage || opts.storage === null ? null : storageKey,
    // Clean state of one chart, slices of feature modules (cell.x) included —
    // for a module that builds a chart from data it did not write itself
    normCell: (raw, fallbackRef) => normCell(raw, fallbackRef),
    tab,
    cells: () => cells,
    active,
    activate,
    setSymbol: (cell, ref) => {
      if (cell && C.okRef(ref)) setRef(cell, ref);
    },
    setInterval: (cell, tf) => {
      if (cell && C.okInterval(tf)) setTf(cell, tf);
    },
    setType: (cell, type) => setType(cell, type),
    intervals: { ...IV, short: tfShort, title: tfTitle },
    openSymbol: (ref) => {
      if (!C.okRef(ref)) return;
      openRef(ref);
      save();
      renderTabs();
      buildGrid();
    },
    reload: (cell) => loadCell(cell),
    rebuild: () => {
      renderTabs();
      buildGrid();
    },
    setLayout,
    setTool,
    applyLook,
    applyIndicators,
    refreshDrawings: (cell) => (cell ? showDrawings(cell) : cells.forEach(showDrawings)),
    symbolInfo,
    symbolMissing: isMissing,
    fetchBars,
    pushBar,
    on,
    emit,
    filter,
    pipe,
    provider: (name) => opts.providers?.[name] ?? null,
    expose(methods) {
      for (const [k, v] of Object.entries(methods || {})) {
        if (CORE_API.includes(k) || Object.hasOwn(api, k)) throw new Error(`fire-charts: "${k}" is already on the control object`);
        api[k] = v;
      }
    },
    indicators: { register: registerIndicator, title: indTitle, defaults: defaultParams, has: (name) => indKnown(name) || moreIndicators.has(name), ready: () => loadPack().then(() => undefined), legendButton: addLegendButton },
    tools: { add: addTool, action: addToolAction, list: () => TOOL_GROUPS.flatMap((g) => g.tools.map((t) => ({ group: g.key, name: t[0], title: T(t[1]) }))) },
    layouts: { add: addLayout },
    ui: { el, btn, esc, icon: svg, dot, icons: P, openPop, closePop, openDialog, searchSymbol: openSearch, download, fileBase, topButton, sidePanel, bottomPanel, add: addTo },
    theme: { color, alpha, rgba, bg: bgColor, styles: themeStyles, font: FONT, lineColors: LINE_COLORS },
  };
  for (const f of features) {
    if (!f.setup) continue;
    const own = opts.features?.[f.name];
    const fctx = Object.create(ctx, {
      name: { value: f.name, enumerable: true },
      T: { value: PL.translator(lang, L.strings || {}, opts.strings || {}, f), enumerable: true },
      config: { value: own && typeof own === 'object' ? own : {}, enumerable: true },
      store: { value: storeOf(f.name), enumerable: true },
      labels: { value: { place: (cell, items, o) => labelBoard.place(cell, f.name, items, o), clear: (cell) => labelBoard.clear(cell, f.name) }, enumerable: true },
    });
    try {
      const done = f.setup(fctx);
      if (typeof done?.catch === 'function') done.catch((e) => report(e, `feature ${f.name}`));
    } catch (e) {
      report(e, `feature ${f.name}`);
    }
  }
  renderTools();

  openRef(askedRef);
  renderTabs();
  buildGrid();

  // Remote state (options.sync): the fresher of the two wins — local or remote
  if (sync?.load) {
    try {
      const j = await sync.load();
      me = Boolean(j?.signedIn);
      if (me && j.state && Number(j.at) > state.at) {
        state = C.normState(j.state, defaults, EXT);
        if (EMB) EM.embedState(state, EMB, normCell);
        openRef(askedRef);
        storage.save(state);
        emit('state:load', state);
        buildGrid();
      } else if (me && state.at > Number(j?.at || 0)) post();
      renderTabs();
    } catch {
      // no network to the account: keep working from local storage
    }
  }
  root.dataset.ready = '1';
  emit('ready');
  return Object.assign(api, {
    version: VERSION,
    /** Current state object (tabs, drawings, options). */
    state: () => state,
    /** Live cells of the current tab: { st, chart, info, ... } — chart is the KLineChart instance. */
    cells: () => cells,
    /** Open a symbol in the active chart. */
    setSymbol: (ref) => active() && setRef(active(), ref),
    /** Switch the interval of the active chart ('1min' … '1mo'). */
    setInterval: (tf) => active() && setTf(active(), tf),
    /** Open a symbol in its own tab (or focus the tab that already has it). */
    openSymbol: (ref) => {
      openRef(ref);
      save();
      renderTabs();
      buildGrid();
    },
    /** Re-read --fc-* CSS variables and repaint. */
    refreshTheme: repaint,
    /** Listen to an event of the terminal or of a feature module (docs/FEATURES.md); returns the unsubscribe function. */
    on,
    /** The embedded mode (options.embed), null in a regular terminal — docs/API.md, "Embedded chart". */
    embed: EMB
      ? {
          /** Show `n` candles across the chart; `gap` — free pixels between the last one and the price axis. */
          fit: (n, { gap } = {}) => Boolean(active() && fitBars(active(), Number(n), gap ?? EMB.gap)),
          /** Zoom by a factor (> 1 — closer); the right edge stays in place. */
          zoom: (k) => active() && zoomBy(active(), Number(k) || 1),
          /** Scroll to the last candle. */
          toLatest: () => active()?.chart.scrollToRealTime(),
          /** Give the vertical swipe and the plain wheel to the page (true) or to the chart (false — while the host shows the chart in a full window). */
          pageScroll: (yes = true) => {
            embedOwnsScroll = !yes;
            for (const c of cells) c.scroll?.sync();
          },
          /** Whether a vertical swipe reaches the page: false means this build of the engine cannot give touches away. */
          touchScroll: () => cells.length > 0 && cells.every((c) => Boolean(c.scroll?.touch)),
        }
      : null,
    /** Remove charts and listeners. */
    destroy: () => {
      gone = true;
      emit('destroy');
      for (const c of cells) emit('cell:dispose', c);
      bus.clear();
      themeWatch.disconnect();
      resizeWatch.disconnect();
      topWatch?.disconnect();
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
      globalThis.removeEventListener?.('scroll', onPageScroll);
      closePop();
      portal?.remove();
      for (const c of cells) {
        clearInterval(c.timer);
        clearTimeout(c.press);
        c.gen++;
        c.scroll?.off();
        K.dispose(c.holder);
      }
      cells = [];
      root.textContent = '';
    },
  });
}
