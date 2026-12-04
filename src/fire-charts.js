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
import * as DS from './draw-style.js';
import * as DRAW_PACKS from './draw-packs.js';
import * as BUILTIN from './features/index.js';
import * as LAZY from './lazy.js';
import * as EM from './embed.js';
import * as TC from './touch.js';
import * as WH from './wheel.js';
import * as PS from './price-scale.js';
import * as CV from './chart-view.js';
import { isExprRef, parseExprRef, exprText } from './expr.js';

export const VERSION = '0.4.0';
export { C as calc, LOCALES };
/**
 * Built-in feature modules: features/index.js and the ones that load on
 * demand (lazy.js) — a module listed in both is taken from the first.
 */
export const FEATURES = [...Object.values(BUILTIN), ...[...Object.values(LAZY), ...Object.values(DRAW_PACKS)].filter((lazy) => !Object.values(BUILTIN).some((f) => f?.name === lazy.name))];
// The settings of a drawing for an overlay template: the engine passes the
// chart, the chart leads to its terminal (several terminals may share a page
// and one template). Filled for every chart a terminal creates
const DRAW_OF = new WeakMap();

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
  let feed = opts.datafeed;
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
  // A module may stand between the terminal and the datafeed (docs/FEATURES.md,
  // "Wrapping the datafeed"): symbols of its own made of the host's ones —
  // expression charts, features/ratio.js. A wrapper that fails is left out
  for (const f of features) {
    if (typeof f.datafeed !== 'function') continue;
    try {
      const own = opts.features?.[f.name];
      const wrapped = f.datafeed(feed, { C, T: PL.translator(lang, L.strings || {}, opts.strings || {}, f), config: own && typeof own === 'object' ? own : {} });
      if (wrapped && typeof wrapped.resolveSymbol === 'function' && typeof wrapped.getBars === 'function') feed = wrapped;
    } catch (e) {
      report(e, `feature ${f.name}: datafeed`);
    }
  }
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
          // false — the browser did not keep it (storage closed or full): the status line says so
          save: (st) => {
            try {
              localStorage.setItem(storageKey, JSON.stringify(st));
              return true;
            } catch {
              // storage is closed or full: keep working until the tab is closed
              return false;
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
  // user. The state is in the browser storage before it is sent, so a failed
  // save loses nothing: it is tried again — after 30 s, 1, 2, 4 and then every
  // 5 minutes, at once when the browser says it is online again, and on the
  // next visit (the local state is fresher than the account's and goes up by
  // itself). A send that is waiting goes out when the page is hidden or closed.
  // Two answers stop the sending for the rest of the visit, the state staying
  // in the browser: 'login' — the sign-in has expired (after signing in again
  // the fresher browser state goes up by itself, as on any visit); 'stale' —
  // the account has a newer state from another device: this tab does not send
  // its own over it, and after a reload the account's state opens (a mark in
  // the browser storage — staleKey — makes it win over this tab's later edits,
  // which the status line says are kept only here).
  let syncIssue = '';
  const STOP = new Set(['login', 'stale']);
  const staleKey = opts.storage || opts.storage === null ? null : `${storageKey}-stale`;
  const markStale = (at) => {
    if (!staleKey) return;
    try {
      localStorage.setItem(staleKey, String(at));
    } catch {
      // storage closed: the fresher of the two wins on the next visit, as before
    }
  };
  const staleMark = () => {
    if (!staleKey) return 0;
    try {
      return Number(localStorage.getItem(staleKey)) || 0;
    } catch {
      return 0;
    }
  };
  const clearStale = () => {
    try {
      if (staleKey) localStorage.removeItem(staleKey);
    } catch {
      // nothing to clear
    }
  };
  // Whose state the browser keeps: 'acct' — it was opened signed in, 'guest' —
  // signed out (a guest's edits). On sign-in a guest's state never goes over a
  // state the account already has, however fresh its time: it was built
  // without the account's tabs and lists, and replacing the account with it
  // lost them (a reader, 03.12.2026). The account opens instead; a guest's
  // state goes up only into an account that has none yet. No mark (storage
  // closed or cleared) counts as a guest. A host's own storage keeps no mark:
  // the fresher of the two wins, as before.
  const ownerKey = staleKey ? `${storageKey}-owner` : null;
  const ownerMark = () => {
    if (!ownerKey) return 'acct';
    try {
      return localStorage.getItem(ownerKey) || '';
    } catch {
      return '';
    }
  };
  const markOwner = (who) => {
    try {
      if (ownerKey) localStorage.setItem(ownerKey, who);
    } catch {
      // storage closed: the next sign-in opens the account's state
    }
  };
  // The browser storage did not take the state (closed or full)
  let localIssue = false;
  let fails = 0;
  const SYNC_RETRY_MS = 30_000;
  const SYNC_RETRY_MAX = 300_000;
  const send = () => {
    postTimer = 0;
    const sent = state.at;
    Promise.resolve()
      .then(() => sync.save(state))
      .then(
        (r) => {
          if (!r || r.ok !== false) return '';
          if (r.reason === 'size' || r.reason === 'login') return r.reason;
          // The account answered with what it has: newer than what was sent — another device
          // (the same state sent again after a lost answer comes back with the same time: saved)
          if (r.reason === 'stale') return Number(r.at) > sent ? 'stale' : '';
          return 'fail';
        },
        () => 'fail'
      )
      .then((issue) => {
        if (gone || STOP.has(syncIssue)) return;
        if (issue === 'stale') markStale(sent);
        fails = issue === 'fail' ? fails + 1 : 0;
        // A newer change already waits for its own send — that one is the retry
        if (issue === 'fail' && !postTimer) post(Math.min(SYNC_RETRY_MS * 2 ** (fails - 1), SYNC_RETRY_MAX));
        if (issue === syncIssue) return;
        syncIssue = issue;
        if (STOP.has(issue)) {
          clearTimeout(postTimer);
          postTimer = 0;
        }
        renderStatus();
      });
  };
  const post = (delay = opts.syncDelay ?? 3000) => {
    clearTimeout(postTimer);
    postTimer = 0;
    if (!me || !sync?.save || STOP.has(syncIssue)) return;
    postTimer = setTimeout(send, delay);
  };
  // Page hidden or closed: what waits goes out now (the host keeps the request
  // alive after the page is gone — keepalive in its fetch)
  const flush = () => {
    if (!postTimer || !me || !sync?.save) return;
    clearTimeout(postTimer);
    send();
  };
  const onHide = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  const onOnline = () => {
    if (syncIssue === 'fail') post(0);
  };
  const keepLocal = () => {
    const bad = storage.save(state) === false;
    if (bad === localIssue) return;
    localIssue = bad;
    renderStatus();
  };
  const save = () => {
    state.at = Date.now();
    emit('state:save', state);
    keepLocal();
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
  // The view of each chart set by hand — the width of the candles, the place in
  // the history, a price range — outlives the chart (chart-view.js): another tab
  // and back, a hidden page the browser dropped and loaded again. Memory of this
  // terminal plus the session storage of the browser tab (its own key next to
  // the state); not a part of the state: another device opens as before.
  // An embedded chart fits its candles itself (embed.bars) and keeps nothing.
  const viewKey = EMB || opts.storage || opts.storage === null ? null : `${storageKey}-view`;
  let views = new Map();
  if (viewKey) {
    try {
      views = CV.normViews(JSON.parse(globalThis.sessionStorage?.getItem(viewKey) || 'null'));
    } catch {
      // no session storage or junk in it: the charts open with their default view
    }
  }
  const isMissing = (ref) => {
    const at = missing.get(ref);
    if (at === undefined) return false;
    if (Date.now() - at < MISSING_MS) return true;
    missing.delete(ref);
    keepMissing();
    return false;
  };
  // A short name for tabs (SymbolInfo.tab): a symbol whose ref is a long code
  // (an ISIN) is named on its tab as the datafeed asks, not by the code
  const tabNames = new Map();
  const noteTabName = (ref, j) => {
    const name = typeof j?.tab === 'string' ? j.tab.trim().slice(0, 24) : '';
    if (!name || tabNames.get(ref) === name) return;
    tabNames.set(ref, name);
    // Before the tab bar is built (the first symbols resolve during start-up)
    // there is nothing to redraw: the bar is drawn with the name later
    try {
      renderTabs();
    } catch {
      // not built yet
    }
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
              } else noteTabName(ref, j);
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
  const plainShort = (ref) => (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref);
  // An expression ('=RU:SBER/VIZ:IMOEX', expr.js) is shown without its markets: 'SBER/IMOEX'
  const shortRef = (ref) => {
    const e = isExprRef(ref) ? parseExprRef(ref) : null;
    return e ? exprText(e.tree, plainShort) : plainShort(ref);
  };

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
  // Icons feature modules put into the legend of an indicator, between the gear and the cross (ctx.indicators.legendButton)
  const legendButtons = [];
  // A finger may press here (any coarse pointer, a touch laptop too): handles of drawings get a wider hit zone
  const coarseTouch = () => Boolean(globalThis.matchMedia?.('(any-pointer: coarse)')?.matches);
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
    // The buttons of a legend stand right after its name ('middle'), not after the changing values
    // On a large chart they are 14 px, the settings button on a light plate of its own — a reader could not find
    // it at 12 px; charts of a layout keep 12 px (C.legendButton)
    const feature = (id, path) => ({ id, position: 'middle', marginLeft: 6, marginTop: 3, marginRight: 0, marginBottom: 0, borderRadius: 3, type: 'path', ...C.legendButton(id, multi, { text, strong, plate: alpha(strong, 0.1), active: alpha(strong, 0.16) }), content: { style: 'stroke', path, lineWidth: multi ? 1.2 : 1.4 } });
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
        tooltip: { ...(EMB ? { showRule: legendsNow() } : {}), title: tipText, legend: { ...tipText, defaultValue: '—' }, features: [feature('gear', C.LEGEND_PATHS.gear), ...legendButtons.filter((b) => !b.when).map((b) => feature(`x-${b.id}`, b.path)), feature('close', X_PATH)] },
      },
      xAxis: { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text, family: FONT } },
      yAxis: { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text, family: FONT } },
      separator: { color: axis, activeBackgroundColor: alpha(accent, 0.12) },
      crosshair: {
        horizontal: { line: { color: alpha(strong, 0.45) }, text: crossText },
        vertical: { line: { color: alpha(strong, 0.45) }, text: crossText },
      },
      // Drawings: 1 px lines, small handles with a wider hit zone (draw-style.js)
      overlay: DS.themeOverlay(accent, FONT, coarseTouch()),
    };
  }
  const bgColor = () => color('--fc-bg', '#161b22');

  // ---------------------------------------------------------------- engine: locale, indicators, shapes
  const LOCALE = `fire-${lang}`;
  K.registerLocale(LOCALE, L.loc);
  // The legend of every indicator we register (its createTooltipDataSource): the
  // chart wraps it so that on a small pane the values give way (C.fitTooltip)
  const ownTips = new Map();
  const registerEngineIndicator = (tpl) => {
    ownTips.set(tpl.name, typeof tpl.createTooltipDataSource === 'function' ? tpl.createTooltipDataSource : null);
    K.registerIndicator(tpl);
  };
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
  for (const ind of C.EXTRA_INDICATORS) if (!ind.look) registerEngineIndicator(engineIndicator(ind));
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
          registerEngineIndicator(mod.indicatorTemplate(ind, packEnv));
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
  // Every polygon of every drawing and module goes through the engine's 'polygon'
  // figure: it is registered again with the borders of boxes made crisp
  // (DS.crispPolygon), so a 1 px rectangle is as thin as a 1 px line
  const Poly = typeof K.getFigureClass === 'function' ? K.getFigureClass('polygon') : null;
  if (Poly && !Poly.fcCrisp && typeof K.registerFigure === 'function') {
    const proto = Poly.prototype;
    try {
      K.registerFigure({
        name: 'polygon',
        checkEventOn: (p, attrs, styles) => proto.checkEventOnImp(p, attrs, styles),
        draw: (ctx, attrs, styles) => proto.drawImp(ctx, DS.crispPolygon(attrs, styles), styles),
      });
      const Now = K.getFigureClass('polygon');
      if (Now) Now.fcCrisp = true;
    } catch (e) {
      report(e, 'crisp polygon');
    }
  }
  const rectOf = (a, b) => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
  // The sides a rectangle goes on to are its settings (s.l, s.r, as of the lines below):
  // by default it ends at its points, as it always did
  K.registerOverlay({
    name: 'rect', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, bounding, overlay }) => {
      if (c.length < 2) return [];
      const st = drawSet(chart, overlay)?.s;
      const box = DS.rectCorners(c[0], c[1], bounding?.width ?? 0, st?.l === 1, st?.r === 1);
      return box ? [{ type: 'polygon', attrs: { coordinates: box }, styles: { style: 'stroke_fill' } }] : [];
    },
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
  // The settings of a drawing (`s`, its color) for a template; null while nothing is set
  const drawSet = (chart, overlay) => (chart && DRAW_OF.get(chart)?.(overlay)) || null;
  // Lines of the three line tools: one template, the sides it goes on to are its
  // settings (s.l, s.r) — by default as the engine drew them: a segment ends at
  // its points, a ray goes on past the second one, an extended line both ways
  for (const [name, l0, r0] of [['segment', 0, 0], ['rayLine', 0, 1], ['straightLine', 1, 1]]) {
    K.registerOverlay({
      name, totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, coordinates: c, bounding, overlay }) => {
        if (c.length < 2) return [];
        const st = drawSet(chart, overlay)?.s;
        const line = DS.extendLine(c[0], c[1], bounding?.width ?? 0, bounding?.height ?? 0, (st?.l ?? l0) === 1, (st?.r ?? r0) === 1);
        return line ? [{ type: 'line', attrs: { coordinates: line } }] : [];
      },
    });
  }
  // Fibonacci levels: the list, their colors and which are shown, the sides,
  // the labels and the fill between levels are settings of the drawing. Without
  // settings both tools look as they always did (levels over the whole width
  // for the retracement, from the third point to the right for the extension)
  const fibFigures = ({ chart, overlay, bounding, ys, x0, x1, price, defaults }) => {
    const set = drawSet(chart, overlay);
    const st = set?.s;
    const base = set?.color || null;
    const shown = DS.levelsOf(st, defaults).filter((x) => x.on).sort((a, b) => a.v - b.v);
    const lines = [];
    const texts = [];
    const fills = [];
    shown.forEach((lv, i) => {
      const y = ys(lv.v);
      if (!Number.isFinite(y)) return;
      const col = lv.color || base;
      lines.push({ type: 'line', attrs: { coordinates: [{ x: x0, y }, { x: x1, y }] }, ...(col ? { styles: { color: col } } : {}) });
      if (st?.lb !== 0) texts.push({ type: 'text', isCheckEvent: false, attrs: { x: x0, y, text: `${priceText(chart, price(lv.v))} (${(lv.v * 100).toFixed(1)}%)`, baseline: 'bottom' }, ...(col ? { styles: { color: col, backgroundColor: 'transparent', borderSize: 0 } } : {}) });
      const next = shown[i + 1];
      if (st?.bg === 1 && next) {
        const y2 = ys(next.v);
        if (Number.isFinite(y2)) fills.push({ type: 'polygon', attrs: { coordinates: [{ x: x0, y }, { x: x1, y }, { x: x1, y: y2 }, { x: x0, y: y2 }] }, styles: { style: 'fill', color: DS.rgbaOf(lv.color || st.f || base || '#2f81f7', (st.a ?? 12) / 100) } });
      }
    });
    return [...fills, ...lines, ...texts];
  };
  K.registerOverlay({
    name: 'fibonacciLine', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
      const p = overlay.points;
      if (c.length < 2 || !Number.isFinite(p[0]?.value) || !Number.isFinite(p[1]?.value)) return [];
      const st = drawSet(chart, overlay)?.s;
      const x0 = (st?.l ?? 1) === 1 ? 0 : Math.min(c[0].x, c[1].x);
      const x1 = (st?.r ?? 1) === 1 ? bounding.width : Math.max(c[0].x, c[1].x);
      // Level 1 is at the first point, level 0 at the second, as the engine counts them
      const dy = c[0].y - c[1].y;
      const dv = p[0].value - p[1].value;
      return fibFigures({ chart, overlay, bounding, x0, x1, ys: (k) => c[1].y + dy * k, price: (k) => p[1].value + dv * k, defaults: DS.FIB_LEVELS });
    },
  });
  K.registerOverlay({
    name: 'fibExt', totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
      const p = overlay.points;
      if (c.length < 3) return c.length > 1 ? [{ type: 'line', attrs: { coordinates: c } }] : [];
      const st = drawSet(chart, overlay)?.s;
      const dy = c[1].y - c[0].y;
      const dv = p[1].value - p[0].value;
      const x0 = st?.l === 1 ? 0 : c[2].x;
      const x1 = (st?.r ?? 1) === 1 ? bounding.width : Math.max(c[2].x, c[1].x);
      return [{ type: 'line', attrs: [{ coordinates: [c[0], c[1], c[2]] }], styles: { style: 'dashed' } }, ...fibFigures({ chart, overlay, bounding, x0, x1, ys: (k) => c[2].y + dy * k, price: (k) => p[2].value + dv * k, defaults: DS.FIB_EXT_LEVELS })];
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
  // A text: its size, bold, italic, a frame and a background are settings of the drawing (s.ts, bo, it, fr, f)
  K.registerOverlay({
    name: 'note', totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates: c, overlay }) => {
      if (!c.length) return [];
      const set = drawSet(chart, overlay);
      const fig = { type: 'text', attrs: { x: c[0].x + 8, y: c[0].y, text: String(overlay.extendData || ''), baseline: 'middle' } };
      if (set?.s) fig.styles = DS.textBoxStyles(set.s, set.color);
      return [fig];
    },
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
    // A closed eye, as wide as its neighbours (lock, magnet, trash): the crossed open eye
    // was 15 px wide and its slash ran through the pupil
    hide: svg('<path d="M4 7.500c1.500 2.300 3.500 3.500 6 3.500s4.500-1.200 6-3.500"/><path d="M10 11v2.500M6.800 10.300l-1.200 2.100M13.200 10.300l1.200 2.100"/>'),
    trash: svg('<path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.600L14 6"/>'),
    info: svg('<circle cx="10" cy="10" r="7"/><path d="M10 9.500v4"/>', dot(10, 6.700)),
    star: svg('<path d="M10 3.200l2.100 4.300 4.700.700-3.400 3.300.800 4.700L10 14l-4.200 2.200.800-4.700-3.400-3.300 4.700-.700z"/>'),
    // The arrowhead starts where the curve does (until 03.12.2026 the curve was moved up by a transform and
    // the head hung 3 px below it — a reader saw "broken arrows"); everything inside 3…17 of the box
    undo: svg('<path d="M7.500 3.500L4 7l3.500 3.500"/><path d="M4 7h8a4.500 4.500 0 010 9H8"/>'),
    redo: svg('<path d="M12.500 3.500L16 7l-3.500 3.500"/><path d="M16 7H8a4.500 4.500 0 000 9h4"/>'),
    plus: svg('<path d="M10 4v12M4 10h12"/>'),
    search: svg('<circle cx="9" cy="9" r="5"/><path d="M13 13l4 4"/>'),
    ind: svg('<path d="M3 15l4-6 3 3 3-7 4 6"/><path d="M3 18h14"/>'),
    full: svg('<path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/>'),
    // "Fill the browser window": a window of the browser with its tab strip, the corners going out
    window: svg('<rect x="2.500" y="3.500" width="15" height="13" rx="1.500"/><path d="M2.500 7h15M6 10.500V9h1.500M14 13.500V15h-1.500"/>'),
    // "Hide drawings and indicators": two eyes, crossed out
    hideAll: svg('<path d="M1.500 12s2.500-4 6.500-4 6.500 4 6.500 4-2.500 4-6.500 4-6.500-4-6.500-4z"/><path d="M6.500 5C7.500 4.300 8.700 4 10 4c4 0 7 4 7 4s-.600 1-1.800 2.100"/><path d="M3 17.500L17 3"/>'),
    expand: svg('<path d="M12 3h5v5M8 17H3v-5M17 3l-5.500 5.500M3 17l5.500-5.500"/>'),
    shrink: svg('<path d="M16 8.500h-4.500V4M4 11.500h4.500V16M11.500 8.500L17 3M8.500 11.500L3 17"/>'),
    popout: svg('<path d="M11 3h6v6M17 3l-7 7"/><path d="M15 12v3.500a1.500 1.500 0 01-1.500 1.500h-9A1.500 1.500 0 013 15.500v-9A1.500 1.500 0 014.500 5H8"/>'),
    l1: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/>'),
    l2h: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12"/>'),
    l2v: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M3 10h14"/>'),
    l4: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12M3 10h14"/>'),
    candle: svg('<path d="M6 3v14M14 3v14"/><rect x="4" y="6" width="4" height="7" fill="currentColor"/><rect x="12" y="8" width="4" height="5"/>'),
    page: svg('<path d="M11 4H5.500A1.500 1.500 0 004 5.500v9A1.500 1.500 0 005.500 16h9a1.500 1.500 0 001.500-1.500V9"/><path d="M12 3h5v5M17 3l-7 7"/>'),
    dots: svg('', `${dot(5, 10)}${dot(10, 10)}${dot(15, 10)}`),
    grip: svg('', `${dot(7.5, 5)}${dot(12.5, 5)}${dot(7.5, 10)}${dot(12.5, 10)}${dot(7.5, 15)}${dot(12.5, 15)}`),
    copy: svg('<rect x="7" y="7" width="9" height="9" rx="1.500"/><path d="M13 7V5.500A1.500 1.500 0 0011.500 4h-6A1.500 1.500 0 004 5.500v6A1.500 1.500 0 005.500 13H7"/>'),
    tree: svg('<path d="M4 5h3M4 10h3M4 15h3M9 5h7M9 10h7M9 15h7"/>'),
    eye: svg('<path d="M4 10s2.400-4 6-4 6 4 6 4-2.400 4-6 4-6-4-6-4z"/><circle cx="10" cy="10" r="1.750"/>'),
    front: svg('<rect x="8" y="8" width="8" height="8" rx="1" fill="currentColor" fill-opacity=".35"/><path d="M4 12V5a1 1 0 011-1h7"/>'),
    back: svg('<rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" fill-opacity=".35"/><path d="M8 16h7a1 1 0 001-1V8"/>'),
    text: svg('<path d="M5 5h10M10 5v10M8 15h4"/>'),
    style: svg('<path d="M3 6h14M3 10h14M3 14h14"/><circle cx="7" cy="6" r="1.600"/><circle cx="13" cy="10" r="1.600"/><circle cx="9" cy="14" r="1.600"/>'),
    gear: svg('<circle cx="10" cy="10" r="2.500"/><path d="M10 2.500v2.500M10 15v2.500M2.500 10H5M15 10h2.500M4.700 4.700l1.800 1.800M13.500 13.500l1.800 1.800M4.700 15.300l1.800-1.800M13.500 6.500l1.800-1.800"/>'),
  };
  // Settings a tool has besides its color, points, visibility, layer and lock
  // (docs/FEATURES.md, "Settings of a drawing"): a module names them in
  // ctx.tools.add(…, { settings }); the core's own tools — here
  const S_LINE = ['line', 'extend', 'text'];
  const S_SHAPE = ['line', 'fill', 'text'];
  const S_FIB = ['line', 'levels', 'extend', 'fill'];
  // Left toolbar: groups in their order (title, icon of an empty group button), tools as
  // [engine overlay name, title, icon, { sub, settings, levels, load, anchor }]. Groups
  // without tools are not shown; a module adds tools to them (ctx.tools.add) or declares
  // tools of a pack loaded on demand (draw-packs.js, ctx.tools.declare)
  const TOOL_GROUPS = [
    { key: 'lines', title: 'Lines', tools: [
      ['segment', 'Trend line', P.segment, { settings: S_LINE }], ['rayLine', 'Ray', P.rayLine, { settings: S_LINE }], ['straightLine', 'Extended line', P.straightLine, { settings: S_LINE }], ['arrow', 'Arrow', P.arrow, { settings: ['line', 'text'] }],
      ['horizontalStraightLine', 'Horizontal line', P.hline, { settings: ['line', 'text'] }], ['horizontalRayLine', 'Horizontal ray', P.hray, { settings: ['line', 'text'] }], ['horizontalSegment', 'Horizontal segment', P.hseg, { settings: ['line', 'text'] }],
      ['verticalStraightLine', 'Vertical line', P.vline, { settings: ['line', 'text'] }], ['verticalRayLine', 'Vertical ray', P.vray, { settings: ['line', 'text'] }], ['verticalSegment', 'Vertical segment', P.vseg, { settings: ['line', 'text'] }],
      ['priceLine', 'Price line', P.priceLine, { settings: ['line'] }],
    ] },
    { key: 'channels', title: 'Channels', tools: [['parallelStraightLine', 'Parallel channel', P.channel, { settings: ['line', 'text'] }], ['priceChannelLine', 'Price channel', P.priceChannel, { settings: ['line', 'text'] }]] },
    { key: 'pitchforks', title: 'Pitchforks', tools: [] },
    { key: 'fib', title: 'Fibonacci', tools: [['fibonacciLine', 'Fibonacci retracement', P.fib, { settings: S_FIB, levels: DS.FIB_LEVELS }], ['fibExt', 'Fibonacci extension', P.fibExt, { settings: S_FIB, levels: DS.FIB_EXT_LEVELS }]] },
    { key: 'gann', title: 'Gann', tools: [] },
    { key: 'patterns', title: 'Patterns', tools: [] },
    { key: 'shapes', title: 'Shapes', tools: [['rect', 'Rectangle', P.rect, { settings: ['line', 'fill', 'extend', 'text'] }], ['circle', 'Circle', P.circle, { settings: S_SHAPE }], ['triangle', 'Triangle', P.triangle, { settings: S_SHAPE }], ['brush', 'Brush', P.brush, { settings: ['line'] }]] },
    { key: 'text', title: 'Annotations', tools: [['note', 'Text', P.note, { settings: ['font'] }], ['simpleAnnotation', 'Label', P.annotation, { settings: [] }], ['simpleTag', 'Price label', P.tag, { settings: ['line'] }]] },
    { key: 'measure', title: 'Forecast and measurement', tools: [['measure', 'Measure', P.measure, { settings: ['line', 'fill'] }]] },
  ];
  const GROUP_TITLES = { lines: T('Lines'), channels: T('Channels'), pitchforks: T('Pitchforks'), fib: T('Fibonacci'), gann: T('Gann'), patterns: T('Patterns'), shapes: T('Shapes'), text: T('Annotations'), measure: T('Forecast and measurement') };
  const toolOf = (name) => {
    for (const g of TOOL_GROUPS) for (const t of g.tools) if (t[0] === name) return t;
    return null;
  };
  const toolMeta = (name) => toolOf(name)?.[3] || {};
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
    p?._fit?.disconnect();
    p?.remove();
    p?._onClose?.();
  };
  // Size and place of an open popup. Called on opening and again whenever its height changes: a
  // module may fill its popup after opening it (the alerts window gets its list from the server),
  // and a popup measured empty would grow past the bottom of the window (docs/FEATURES.md, "Interface")
  function fitPop(p, host) {
    // Measured without our own cap: the content may have grown or shrunk since the last fit
    p.style.maxHeight = '';
    p.style.overflowY = '';
    // Never taller than its room: a longer popup scrolls inside.
    // In the layer above the page the room is the window; inside the terminal — the part of the
    // terminal that is on screen (the terminal cuts off what goes past its edges)
    const winH = Number(globalThis.innerHeight) || document.documentElement?.clientHeight || Infinity;
    const box = host === root ? root.getBoundingClientRect() : null;
    const cap = EM.popCap(p.offsetHeight || 0, box ? EM.popRoom({ rTop: box.top, rHeight: box.height, winH }) : winH);
    if (cap) {
      p.style.maxHeight = `${cap}px`;
      p.style.overflowY = 'auto';
    }
    // A popup cut by its own height in the styles (a long "More" menu) scrolls too, not hides its last rows
    else if ((p.scrollHeight || 0) > (p.clientHeight || 0) + 1) p.style.overflowY = 'auto';
    // A top bar button that sits in the "More" menu has no place of its own: its popup opens under "More"
    const a = (topFit.includes(p._anchor) ? moreBtn : p._anchor).getBoundingClientRect();
    const side = p.classList.contains('fc-pop-side');
    if (host !== root) {
      // The layer above the page: window coordinates and the whole window to fit in
      const view = document.documentElement;
      const at = EM.popPlace(a, { width: p.offsetWidth || 0, height: p.offsetHeight || 0 }, { width: view.clientWidth || globalThis.innerWidth || 0, height: view.clientHeight || globalThis.innerHeight || 0 }, { side });
      p.style.left = `${at.left}px`;
      p.style.top = `${at.top}px`;
      return;
    }
    const r = root.getBoundingClientRect();
    let left = side ? a.right - r.left + 6 : a.left - r.left;
    let top = side ? a.top - r.top : a.bottom - r.top + 6;
    left = Math.max(6, Math.min(left, r.width - p.offsetWidth - 6));
    // Within the part of the terminal that is on screen: a terminal taller than the window (a phone, a
    // page scrolled half way) would put the end of a long menu — "Delete" of a drawing — below the
    // screen; a menu that does not fit under its anchor opens above it; never above the terminal (EM.popTop)
    const h = cap || p.offsetHeight || 0;
    top = EM.popTop({ top, side, aTop: a.top, rTop: r.top, rHeight: r.height, h, winH });
    p.style.left = `${left}px`;
    p.style.top = `${top}px`;
  }
  function openPop(anchor, cls, fill, onClose) {
    const same = pop && pop._anchor === anchor;
    closePop();
    if (same) return null;
    const p = el('div', `fc-pop ${cls || ''}`);
    pop = p;
    p._anchor = anchor;
    p._onClose = onClose;
    fill(p);
    const host = popHost();
    host.appendChild(p);
    fitPop(p, host);
    popScroll = host !== root ? { x: globalThis.scrollX || 0, y: globalThis.scrollY || 0 } : null;
    // Filled or changed later — fitted again (EM.refitNeeded: only a real change of height)
    if (typeof ResizeObserver === 'function') {
      let seen = p.offsetHeight || 0;
      p._fit = new ResizeObserver(() => {
        if (pop !== p || !EM.refitNeeded(seen, p.offsetHeight || 0)) return;
        fitPop(p, host);
        seen = p.offsetHeight || 0;
      });
      p._fit.observe(p);
    }
    return p;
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
  // ui.openWindow: a window that stays open beside the chart — docs/FEATURES.md, "Interface"
  const wins = new Map();
  const WIN_PHONE = 640;
  const freeWindows = () => (Number(globalThis.innerWidth) || 0) > WIN_PHONE && popHost() === root;
  function closeWindow(key) {
    const w = wins.get(key);
    if (!w) return;
    wins.delete(key);
    w._ro?.disconnect?.();
    if (w._max) maxWin(key, w, false);
    w.remove();
    if (w._out) {
      const out = w._out;
      w._out = null;
      try {
        out.close();
      } catch {
        // the separate window is gone already
      }
    }
    if (w._docked && wdock) {
      wdock.hidden = true;
      root.classList.remove('fc-docked');
    }
    w._onClose?.();
  }
  // A window pinned to the right of the charts (openWindow with `dock`): it stands in a column of
  // the terminal's body, the charts give it their room (the grid's observer resizes them). One at a
  // time; the place is state.opts.dock = [key, share of the terminal's width] (C.normDock). A terminal
  // narrower than DOCK_ROOM px shows the pinned window floating, and pinned again once it is wider
  const DOCK_ROOM = 760;
  let wdock = null;
  const canDock = () => freeWindows() && (root.getBoundingClientRect().width || 0) >= DOCK_ROOM;
  const PIN_ICON = svg('<path d="M3 4h14v12H3zM12 4v12"/>');
  function dockColumn() {
    if (wdock) return wdock;
    wdock = el('div', 'fc-wdock');
    wdock.hidden = true;
    // The left edge changes the width: the share is kept once the user lets go
    const edge = el('div', 'fc-wdock-edge');
    edge.title = T('Drag to change the width');
    edge.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      const r = root.getBoundingClientRect();
      const from = e.clientX;
      const start = wdock.getBoundingClientRect().width;
      let share = state.opts.dock?.[1] ?? C.DOCK_SHARE.start;
      const move = (m) => {
        share = Math.min(C.DOCK_SHARE.max, Math.max(C.DOCK_SHARE.min, (start + from - m.clientX) / (r.width || 1)));
        wdock.style.width = `${Math.round(share * 1000) / 10}%`;
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        const key = state.opts.dock?.[0];
        if (!key) return;
        state.opts.dock = C.normDock([key, share]);
        save();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
    wdock.appendChild(edge);
    // Before the side panels of modules (the watchlist), after the charts
    body.insertBefore(wdock, [...body.children].find((c) => c.classList.contains('fc-side')) || null);
    return wdock;
  }
  // keep: write the choice into the state (a press on the pin), or only show it (opening, the terminal resized)
  function setDocked(key, w, yes, keep = true) {
    if (yes) {
      for (const [k, o] of wins) if (o !== w && o._docked) setDocked(k, o, false, false);
      const col = dockColumn();
      const share = state.opts.dock?.[0] === key ? state.opts.dock[1] : C.DOCK_SHARE.start;
      col.style.width = `${Math.round(share * 1000) / 10}%`;
      col.appendChild(w);
      col.hidden = false;
      Object.assign(w.style, { left: '', top: '', width: '', height: '', transform: '', maxWidth: '', maxHeight: '' });
      w._put = null;
      w._docked = true;
      w.classList.add('fc-win-docked');
      root.classList.add('fc-docked');
      if (keep) state.opts.dock = [key, share];
    } else {
      w._docked = false;
      w.classList.remove('fc-win-docked');
      root.classList.remove('fc-docked');
      popHost().appendChild(w);
      if (wdock) wdock.hidden = true;
      placeWin(key, w);
      if (keep && state.opts.dock?.[0] === key) delete state.opts.dock;
    }
    if (keep) save();
    if (w._pin) {
      const t = yes ? T('Unpin') : T('Pin to the right');
      w._pin.title = t;
      w._pin.setAttribute('aria-label', t);
      w._pin.setAttribute('aria-pressed', String(Boolean(yes)));
      w._pin.classList.toggle('on', Boolean(yes));
    }
  }
  // [left, top, width, height] within the part of the terminal on screen
  const fitWin = (b, r) => {
    const winH = Number(globalThis.innerHeight) || r.height;
    let top = Math.max(0, -r.top);
    let bottom = Math.min(r.height, winH - r.top);
    if (!(bottom - top >= 200)) {
      top = 0;
      bottom = r.height;
    }
    const width = Math.max(240, Math.min(b.width, r.width - 8));
    const height = Math.max(140, Math.min(b.height, bottom - top - 8));
    return [Math.round(Math.max(0, Math.min(b.left, r.width - width))), Math.round(Math.max(top, Math.min(b.top, bottom - height))), Math.round(width), Math.round(height)];
  };
  const putWin = (w, [left, top, width, height]) => {
    w._put = [width, height];
    Object.assign(w.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, transform: 'none', maxWidth: 'none', maxHeight: 'none' });
  };
  // Where a window stands now, in pixels of the terminal
  const winBox = (w, r = root.getBoundingClientRect()) => {
    const b = w.getBoundingClientRect();
    return { left: b.left - r.left, top: b.top - r.top, width: b.width, height: b.height };
  };
  function keepWin(key, w) {
    const r = root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const b = winBox(w, r);
    const g = C.normWin([b.left / r.width, b.top / r.height, b.width / r.width, b.height / r.height]);
    if (!g || JSON.stringify(state.opts.wins?.[key]) === JSON.stringify(g)) return;
    state.opts.wins = { ...(state.opts.wins || {}), [key]: g };
    const names = Object.keys(state.opts.wins);
    if (names.length > C.LIMITS.wins) delete state.opts.wins[names[0]];
    save();
  }
  function placeWin(key, w) {
    const r = root.getBoundingClientRect();
    const g = state.opts.wins?.[key];
    let b;
    if (g) b = { left: g[0] * r.width, top: g[1] * r.height, width: g[2] * r.width, height: g[3] * r.height };
    // The first time: where the module's styles put it
    else b = winBox(w, r);
    putWin(w, fitWin(b, r));
  }
  // "Expand" (openWindow with `expand`): the window over the whole terminal and the terminal over the whole
  // browser window (setWinFull); the second press — the place and the size it had, the terminal as it was
  function maxWin(key, w, yes) {
    if (Boolean(w._max) === Boolean(yes)) return;
    if (yes) {
      w._max = { winfull: root.classList.contains('fc-winfull'), docked: Boolean(w._docked) };
      if (w._docked) setDocked(key, w, false, false);
      setWinFull(true);
    } else {
      const was = w._max;
      w._max = null;
      if (!was.winfull) setWinFull(false);
      if (was.docked && canDock() && wins.get(key) === w) setDocked(key, w, true, false);
    }
    w.classList.toggle('fc-win-max', Boolean(yes));
    if (w._exp) {
      const t = yes ? T('Restore the size') : T('Expand');
      w._exp.innerHTML = yes ? P.shrink : P.expand;
      w._exp.title = t;
      w._exp.setAttribute('aria-label', t);
      w._exp.setAttribute('aria-pressed', String(Boolean(yes)));
      w._exp.classList.toggle('on', Boolean(yes));
    }
    if (w._pin) w._pin.hidden = Boolean(yes) || !canDock();
  }
  // "Open in a separate window" (openWindow with `popout`): the same window — the same elements, their
  // handlers and the module behind them — moves into a small window of the browser (another monitor),
  // so whatever it does (saves, applies a script to the chart) is done here as before. The page's styles
  // and the theme go with it. Closing that window closes this one; "Back to the terminal" brings it back
  const popoutOk = () => !EMB && freeWindows() && typeof globalThis.open === 'function' && !globalThis.matchMedia?.('(pointer: coarse)')?.matches;
  const OUT_ATTRS = ['class', 'data-theme', 'style', 'lang', 'dir'];
  function outLook(w) {
    const d = w._out?.document;
    if (!d) return;
    for (const a of OUT_ATTRS) {
      const v = document.documentElement.getAttribute(a);
      if (v === null) d.documentElement.removeAttribute(a);
      else d.documentElement.setAttribute(a, v);
    }
    d.documentElement.classList.remove('fc-winfull-page');
    d.body.className = document.body.className;
    const app = w.parentNode;
    if (app) {
      app.className = `${root.className} fc-popout`.replace(/\bfc-(winfull|full|docked)\b/g, '');
      app.style.cssText = root.style.cssText;
    }
  }
  function popOut(key, w, yes) {
    if (!yes) {
      const out = w._out;
      w._out = null;
      if (!out) return;
      popHost().appendChild(w);
      try {
        out.close();
      } catch {
        // closed by the user already
      }
      w.classList.add('fc-win-free');
      if (typeof ResizeObserver === 'function' && w._ro) w._ro.observe(w);
      placeWin(key, w);
      outButton(w);
      return;
    }
    const size = winBox(w);
    const out = globalThis.open('', `fc-${key}`, `popup,width=${Math.round(Math.max(480, size.width))},height=${Math.round(Math.max(360, size.height))}`);
    const d = out?.document;
    if (!d) return void report(new Error('the browser did not open a window'), 'separate window');
    if (w._max) maxWin(key, w, false);
    if (w._docked) setDocked(key, w, false, false);
    d.open();
    d.write('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title></title></head><body style="margin:0"></body></html>');
    d.close();
    d.title = w.getAttribute('aria-label') || T('Window');
    // The page's styles, copied as text: nothing to load, the window is styled at once. A sheet of another
    // site the page may not read (fonts) goes by its address
    for (const n of document.querySelectorAll('link[rel="stylesheet"], style')) {
      let text = null;
      try {
        text = n.tagName === 'LINK' ? [...(n.sheet?.cssRules || [])].map((r) => r.cssText).join('\n') : n.textContent;
      } catch {
        text = null;
      }
      if (text === null && n.tagName === 'LINK') {
        const l = d.createElement('link');
        l.rel = 'stylesheet';
        l.href = n.href;
        d.head.appendChild(l);
        continue;
      }
      const st = d.createElement('style');
      if (n.media) st.media = n.media;
      st.textContent = text || '';
      d.head.appendChild(st);
    }
    const app = d.createElement('div');
    d.body.appendChild(app);
    w._ro?.unobserve?.(w);
    w.classList.remove('fc-win-free');
    Object.assign(w.style, { left: '', top: '', width: '', height: '', transform: '', maxWidth: '', maxHeight: '' });
    w._put = null;
    app.appendChild(d.adoptNode(w));
    w._out = out;
    outLook(w);
    outButton(w);
    // The user closed that window: so is this one (the module keeps what it had — a draft of a script)
    out.addEventListener('pagehide', () => {
      if (w._out === out && wins.get(key) === w) closeWindow(key);
    });
    try {
      out.focus();
    } catch {
      // the browser keeps the focus where it is
    }
  }
  function outButton(w) {
    if (!w._pop) return;
    const t = w._out ? T('Back to the terminal') : T('Open in a separate window');
    w._pop.title = t;
    w._pop.setAttribute('aria-label', t);
    w._pop.classList.toggle('on', Boolean(w._out));
    if (w._exp) w._exp.hidden = Boolean(w._out);
    if (w._pin) w._pin.hidden = Boolean(w._out) || !canDock();
    if (w._size) w._size.hidden = Boolean(w._out);
  }
  // The page closes or the theme changes: the separate windows follow
  const onPageHide = () => {
    for (const [k, w] of [...wins]) if (w._out) closeWindow(k);
  };
  globalThis.addEventListener?.('pagehide', onPageHide);
  on('theme', () => wins.forEach((w) => w._out && outLook(w)));
  on('destroy', () => globalThis.removeEventListener?.('pagehide', onPageHide));
  function openWindow(key, cls, fill, { onClose, handle, dock: dockable = false, expand = false, popout = false } = {}) {
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(String(key || ''))) throw new Error(`fire-charts: a window needs a key, got "${key}"`);
    closeWindow(key);
    closePop();
    const w = el('div', `fc-pop fc-dialog fc-win ${cls || ''}`);
    w._onClose = onClose;
    w.close = () => closeWindow(key);
    fill(w);
    popHost().appendChild(w);
    wins.set(key, w);
    // Esc inside the window closes it (outside — the chart's own Esc: a popup, a drawing tool)
    w.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.stopPropagation();
      closeWindow(key);
    });
    if (!freeWindows()) return w;
    w.classList.add('fc-win-free');
    placeWin(key, w);
    // Moved by its header (not by the buttons and fields in it)
    const grip = (handle && w.querySelector(handle)) || w.firstElementChild || w;
    grip.classList?.add('fc-win-grip');
    grip.addEventListener('pointerdown', (e) => {
      if (w._docked || w._max || w._out || e.button || e.target.closest?.('button, input, select, textarea, a, label')) return;
      e.preventDefault();
      const r = root.getBoundingClientRect();
      const at = winBox(w, r);
      const from = { x: e.clientX, y: e.clientY };
      const move = (m) => putWin(w, fitWin({ ...at, left: at.left + m.clientX - from.x, top: at.top + m.clientY - from.y }, r));
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        keepWin(key, w);
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
    // Resized by its corner (CSS resize): the size is kept once the user lets go
    if (typeof ResizeObserver === 'function') {
      let timer = 0;
      w._ro = new ResizeObserver(() => {
        if (w._docked || w._max || w._out) return;
        const b = w.getBoundingClientRect();
        if (w._put && Math.abs(b.width - w._put[0]) < 1 && Math.abs(b.height - w._put[1]) < 1) return;
        clearTimeout(timer);
        timer = setTimeout(() => wins.get(key) === w && keepWin(key, w), 400);
      });
      w._ro.observe(w);
    }
    // "Pin to the right": a button in the header, before its last button (the cross)
    if (dockable) {
      const pin = btn('fc-ib fc-win-pin', PIN_ICON, T('Pin to the right'));
      pin.setAttribute('aria-pressed', 'false');
      pin.addEventListener('click', () => {
        if (w._docked) setDocked(key, w, false);
        else if (canDock()) setDocked(key, w, true);
      });
      w._pin = pin;
      pin.hidden = !canDock();
      const last = grip.children ? [...grip.children].pop() : null;
      grip.insertBefore(pin, last?.matches?.('button') ? last : null);
      if (state.opts.dock?.[0] === key && canDock()) setDocked(key, w, true, false);
    }
    // "Expand" and "Open in a separate window": buttons in the header before the cross, as the pin
    const headButton = (icon, title, onClick) => {
      const b = btn('fc-ib fc-win-act', icon, title);
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', onClick);
      const last = grip.children ? [...grip.children].pop() : null;
      grip.insertBefore(b, last?.matches?.('button') ? last : null);
      return b;
    };
    if (expand && !EMB) w._exp = headButton(P.expand, T('Expand'), () => maxWin(key, w, !w._max));
    if (popout && popoutOk()) w._pop = headButton(P.popout, T('Open in a separate window'), () => popOut(key, w, !w._out));
    // The corner for a finger (CSS resize has no handle for touch; shown on a coarse pointer only — fire-charts.css)
    const size = el('span', 'fc-win-size');
    size.title = T('Drag to resize');
    size.addEventListener('pointerdown', (e) => {
      if (w._docked || w._max || w._out || e.button) return;
      e.preventDefault();
      e.stopPropagation();
      const r = root.getBoundingClientRect();
      const at = winBox(w, r);
      const from = { x: e.clientX, y: e.clientY };
      const move = (m) => putWin(w, fitWin({ ...at, width: at.width + m.clientX - from.x, height: at.height + m.clientY - from.y }, r));
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        keepWin(key, w);
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
    w._size = size;
    w.appendChild(size);
    return w;
  }
  // The terminal changed its width: a pinned window floats while the terminal is narrow, and is pinned again once wider.
  // Called on 'resize' and on a change of the width of the top bar (the terminal's width): with a pinned window the
  // charts may already be at their least width (360 px), the grid does not change, and 'resize' never comes
  function fitDock() {
    for (const [key, w] of wins) {
      if (!w._pin) continue;
      w._pin.hidden = !canDock();
      if (w._docked && !canDock()) setDocked(key, w, false, false);
      else if (!w._docked && state.opts.dock?.[0] === key && canDock()) setDocked(key, w, true, false);
    }
  }
  // The terminal changed its size: the windows stay inside it
  on('resize', () => {
    fitDock();
    for (const [key, w] of wins) if (!w._docked && w.classList.contains('fc-win-free')) placeWin(key, w);
  });
  on('destroy', () => [...wins.keys()].forEach(closeWindow));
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
            if (gap || (bars.length > 1 && bars[0].timestamp > last)) return void loadCell(cell, { keepScale: true });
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

  // The legend of an indicator: its own (C.fitTooltip), the buttons, the fold of the price pane
  const tipOf = (cell, x) => {
    const own = C.fitTooltip(ownTips.get(x.n));
    return (args) => {
      const out = own(args) || {};
      if (!Array.isArray(cell.tipBase)) return out;
      const mains = x.main ? cell.st.inds.filter((y) => y.main && cell.made?.has(y)) : [];
      const first = mains.length > 1 && mains[0] === x;
      // "Hide all" / "Show all": on the first legend of the chart (over the price if any there), with two indicators or more
      const made = cell.st.inds.filter((y) => cell.made?.has(y));
      const lead = made.length > 1 && (made.find((y) => y.main) || made[0]) === x;
      const all = lead ? (made.every((y) => y.h === 1) ? 'hidden' : 'shown') : '';
      const features = ownButtons(cell, x, C.legendFeatures(cell.tipBase, { hidden: x.h === 1, fold: first ? (cell.st.fold === 1 ? 'shut' : 'open') : '', all }));
      if (mains.length > 1 && cell.st.fold === 1) return C.foldedTip(out, { first, label: T('Indicators ({n})').replace('{n}', mains.length), features: features.filter((f) => f.id === 'fold' || f.id === 'eyes') });
      return { ...out, features };
    };
  };
  // The icons of modules with `when` (ctx.indicators.legendButton): not in the default list of the theme
  // (a legend drawn without tipOf would show them always) — asked here, legend by legend, and put
  // before the close button, in its look
  const ownButtons = (cell, x, features) => {
    const asked = legendButtons.filter((b) => b.when);
    const close = features.findIndex((f) => f?.id === 'close');
    if (!asked.length || close < 0) return features;
    const plain = features[close];
    const add = [];
    for (const b of asked) {
      let v = false;
      try {
        v = b.when(cell, x);
      } catch (e) {
        report(e, `legend button ${b.id}`);
      }
      if (v) add.push({ ...plain, id: `x-${b.id}`, content: { ...plain.content, path: typeof v === 'string' ? v : b.path } });
    }
    return add.length ? [...features.slice(0, close), ...add, ...features.slice(close)] : features;
  };
  // The height of the pane of a hidden indicator: the row of its legend, to show it again
  const HIDDEN_PANE = 28;
  function applyIndicators(cell) {
    // An indicator of the pack that is not loaded yet: the chart is drawn without it now and once more when the pack is in
    if (!pack && cell.st.inds.some((x) => packNames.has(x.n))) loadPack();
    cell.chart.removeIndicator();
    // Panes below the price take at most 60% of the chart together: with five of them at full height the candles would get a strip
    const panes = cell.st.inds.filter((x) => !x.main && x.h !== 1 && (pack || !packNames.has(x.n))).length;
    const room = (cell.holder?.clientHeight || 0) * 0.6;
    const paneHeight = (regular) => (room > 0 && panes ? Math.max(40, Math.min(regular, Math.floor(room / panes))) : regular);
    cell.made = new Set();
    for (const x of cell.st.inds) {
      // not registered yet: the engine has nothing to create
      if (!pack && packNames.has(x.n)) continue;
      // On a narrow or low pane the legend keeps the name, the parameters and the buttons; the values show with the crosshair
      const create = { name: x.n, createTooltipDataSource: tipOf(cell, x) };
      // `p` (empty — the engine's own lengths); an indicator with its moving averages off gets none (C.engineParams)
      const params = C.engineParams(x, x.p?.length ? x.p : null);
      if (params) create.calcParams = params;
      // A candle without volume (the open day of some datafeeds) is "no data", not a zero bar — C.volumeCalc
      if (x.n === 'VOL') create.calc = (bars, ind) => C.volumeCalc(bars, ind.calcParams, ind.figures.slice(0, ind.calcParams.length).map((f) => f.key));
      // The engine counts the average traded price from turnover; a datafeed without it would get a line at zero — C.avpCalc
      if (x.n === 'AVP') create.calc = (bars) => C.avpCalc(bars);
      // Hidden: on the chart with its legend (the eye shows it again), but neither counted nor drawn
      if (x.h === 1) {
        create.visible = false;
        create.calc = (bars) => bars.map(() => ({}));
        // and its pane of a legend row widens no axis: no decimals of the engine's default (the width of the
        // crosshair label is measured with them) and no ticks — "6.0000" there made the price axis wider
        if (!x.main) create.precision = 0;
      }
      if (x.main) cell.chart.createIndicator({ ...create, paneId: 'candle_pane' }, true);
      else {
        const paneId = subPane(x.n);
        cell.chart.createIndicator({ ...create, paneId }, false);
        cell.chart.setPaneOptions(x.h === 1 ? { id: paneId, height: HIDDEN_PANE, minHeight: HIDDEN_PANE } : { id: paneId, height: paneHeight(x.n === 'VOL' ? 72 : 96), minHeight: 40 });
        if (x.h === 1) cell.chart.overrideYAxis?.({ paneId, createTicks: () => [] });
      }
      cell.made.add(x);
      lookIndicator(cell, x);
    }
    // removeIndicator() above took everything off: the drawing of the chart kind and the modules' own indicators too
    cell.kindOn = false;
    kinds?.attach(cell);
    emit('cell:indicators', cell);
  }
  /** Hide an indicator of a chart or show it again: it stays on the chart and in the state, with its legend. */
  function setHidden(cell, x, hide) {
    if (!x || (x.h === 1) === Boolean(hide)) return;
    if (hide) x.h = 1;
    else delete x.h;
    save();
    applyIndicators(cell);
  }
  // All indicators of a chart at once (the two eyes on its first legend, "Hide all" in the Indicators dialog):
  // the same field `h` of each item, one rebuild
  function setAllHidden(cell, hide) {
    const change = cell.st.inds.filter((x) => (x.h === 1) !== Boolean(hide));
    if (!change.length) return;
    for (const x of change) {
      if (hide) x.h = 1;
      else delete x.h;
    }
    save();
    applyIndicators(cell);
  }
  const subPane = (name) => `sub_${name}`;
  const paneOf = (x) => (x.main ? 'candle_pane' : subPane(x.n));
  // An item of cell.st.inds off its chart: the cross of its legend, ctx.indicators.remove (a line picked on the chart)
  function removeInd(cell, x) {
    const idx = cell.st.inds.indexOf(x);
    if (idx < 0) return false;
    cell.st.inds.splice(idx, 1);
    cell.chart.removeIndicator({ paneId: paneOf(x), name: x.n });
    save();
    return true;
  }
  // The engine's indicator of an item of cell.st.inds, or null
  const indicatorOf = (cell, x) => [].concat(cell.chart.getIndicators?.({ paneId: paneOf(x), name: x.n }) || [])[0] || null;
  // The user's look of the lines (`s.l`, C.styleFigures) over the indicator's own figures, regenerated ones too
  const ownFigures = new WeakMap(); // engine indicator → { figures, regen }
  function lookIndicator(cell, x) {
    const ind = indicatorOf(cell, x);
    if (!ind) return;
    let base = ownFigures.get(ind);
    const lines = x.s?.l;
    if (!lines && !base) return;
    if (!base) ownFigures.set(ind, (base = { figures: ind.figures, regen: typeof ind.regenerateFigures === 'function' ? ind.regenerateFigures : null }));
    let looks = null;
    const colorOf = (f) => {
      if (!looks) looks = C.figureLooks({ ...ind, figures: base.figures, result: [] }, cell.chart.getStyles?.()?.indicator);
      return looks.find((l) => l.key === f.key)?.style.color || null;
    };
    const opt = { colorOf, main: Boolean(x.main) };
    const regen = base.regen;
    const figures = regen ? regen.call(ind, ind.calcParams) : base.figures;
    cell.chart.overrideIndicator({
      name: x.n,
      paneId: paneOf(x),
      figures: lines ? C.styleFigures(figures, lines, opt) : figures,
      ...(regen ? { regenerateFigures(params) { const own = regen.call(this, params); return lines ? C.styleFigures(own, lines, opt) : own; } } : {}),
    });
  }
  const scaleName = (s) => ({ normal: 'normal', log: 'logarithm', percent: 'percentage' })[s] || 'normal';
  // The scale on screen: the one saved with the chart unless a feature module
  // forces another one for now (filter 'scale' — a comparison needs percent)
  const scaleOf = (cell) => pipe('scale', cell.st.scale, cell);
  const markScale = (cell) => scaleBox.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === scaleOf(cell)));
  // A chart of a layout and a narrow one (a phone) show the candle legend next to the crosshair, without the title
  const compactLook = (cell) => tab().cells.length > 1 || C.narrowChart(cell.holder?.clientWidth);
  // A price range the user set by hand outlives a new look (price-scale.js):
  // the theme, a narrower box, a chart kind, the modules on 'cell:look' all
  // override the axis. `fit` — the user asked for a scale (its button): the
  // axis fits the candles again.
  function applyLook(cell, { fit = false } = {}) {
    const run = () => {
      cell.compact = compactLook(cell);
      const look = themeStyles(cell.st.type, cell.compact);
      cell.tipBase = look.indicator.tooltip.features;
      cell.chart.setStyles(look);
      cell.chart.overrideYAxis({ paneId: 'candle_pane', name: scaleName(scaleOf(cell)) });
      kinds?.attach(cell);
      if (cell === active()) markScale(cell);
      emit('cell:look', cell);
    };
    if (fit) run();
    else PS.keepPriceScale(cell.chart, run);
  }

  // Drawings ↔ state. A point is [timestamp, price]; drawings belong to the
  // symbol and show on every chart and interval of that symbol.
  const DRAW_GROUP = 'draw';
  const overlayMode = () => ['normal', 'weak_magnet', 'strong_magnet'][state.opts.magnet] || 'normal';
  // The engine styles of a saved drawing: its color and settings (s) through
  // draw-style.js, every size in full (the engine merges styles: a color alone
  // kept the width of the previous setting); neither — null, the theme's own
  const accentColor = () => color('--fc-accent', '#2f81f7');
  const styleFor = (c, st) => DS.engineStyles(c, st || (c ? {} : undefined), accentColor(), coarseTouch());
  const overlayEvents = (cell) => ({
    onDrawEnd: () => {
      commitDrawings(cell);
      const t = cell.tool;
      if (t) noteRecent(t);
      if (state.opts.keep && t) startTool(cell, t);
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
    // A right click on a drawing opens the menu of that drawing (copy, lock, settings…);
    // the engine would remove it — that is now the menu's "Delete"
    onRightClick: (e) => {
      cell.menuSkip = Date.now();
      e?.preventDefault?.();
      // A shape still being put (the first point is down, the finger aims the second) or a tool in hand:
      // no menu of a drawing — it would offer to copy a shape of one point
      if (!e?.overlay?.id || cell.tool || e.overlay.isDrawing?.()) return;
      cell.rightOn = { overlay: e.overlay, at: Date.now() };
      // The browser's own contextmenu event opens the menu at the pointer; without one (a pen, an old browser) — at the drawing
      setTimeout(() => {
        if (cell.rightOn && cell.rightOn.overlay === e.overlay) {
          cell.rightOn = null;
          drawingMenu(cell, e.overlay, null);
        }
      }, 60);
    },
  });
  // What a template draws a drawing with: its settings and color; a drawing being
  // put takes the default look of its tool ("Save as default", state.dt)
  function drawingLook(cell, o) {
    if (!o) return null;
    const own = o.id ? cell.styles.get(o.id) : undefined;
    const c = (o.id && cell.colors.get(o.id)) || '';
    if (own || c) return { s: own || null, color: c || accentColor() };
    const def = !cell.drawn.has(o.id) ? state.dt?.[o.name] : null;
    if (!def) return null;
    const { c: dc, ...ds } = def;
    return { s: Object.keys(ds).length ? ds : null, color: dc || accentColor() };
  }
  // Points tied to the screen (a tool with anchor: 'screen'): shares of the price pane ↔ the engine's time and price
  const paneSize = (cell) => cell.chart.getSize?.('candle_pane', 'main') || { width: 0, height: 0 };
  function screenToPoint(cell, pt) {
    const { width, height } = paneSize(cell);
    const at = [].concat(cell.chart.convertFromPixel?.([DS.screenToPixel(pt, width, height)], { paneId: 'candle_pane' }) || [])[0];
    return at ? { ...(Number.isFinite(at.timestamp) ? { timestamp: at.timestamp } : {}), ...(Number.isFinite(at.dataIndex) ? { dataIndex: at.dataIndex } : {}), ...(Number.isFinite(at.value) ? { value: at.value } : {}) } : {};
  }
  function pointsToScreen(cell, points) {
    const { width, height } = paneSize(cell);
    const px = [].concat(cell.chart.convertToPixel?.(points.map((p) => ({ timestamp: p.timestamp, dataIndex: p.dataIndex, value: p.value })), { paneId: 'candle_pane' }) || []);
    return points.map((p, i) => (px[i] && Number.isFinite(px[i].x) && Number.isFinite(px[i].y) ? DS.pixelToScreen(px[i], width, height) : null));
  }
  // Drawings tied to the screen keep their place while the chart scrolls, zooms and changes size
  function placeScreen(cell) {
    for (const [id, d] of cell.drawn) {
      if (!d.p.some(C.screenPoint) || cell.chart.getOverlays({ id })[0]?.isDrawing?.()) continue;
      cell.chart.overrideOverlay({ id, points: d.p.map((pt) => (C.screenPoint(pt) ? screenToPoint(cell, pt) : { timestamp: pt[0], value: pt[1] })) });
    }
  }
  const drawingOf = (cell, o) => {
    // A drawing just put: the default look of its tool becomes its own
    if (!cell.drawn.has(o.id) && !cell.styles.has(o.id) && !cell.colors.has(o.id) && state.dt?.[o.name]) {
      const { c: dc, ...ds } = state.dt[o.name];
      if (dc) cell.colors.set(o.id, dc);
      if (Object.keys(ds).length) cell.styles.set(o.id, ds);
    }
    const screen = toolMeta(o.name).anchor === 'screen' ? pointsToScreen(cell, o.points) : null;
    return C.normDrawing({
      n: o.name,
      p: o.points.map((p, i) => screen?.[i] || [p.timestamp ?? null, p.value ?? null]),
      t: typeof o.extendData === 'string' ? o.extendData : '',
      c: o.extendData?.c || cell.colors.get(o.id) || '',
      lock: cell.locks.has(o.id),
      s: cell.styles.get(o.id),
    });
  };
  // The list of the symbol in its order. A drawing of a tool this terminal does not
  // have (a pack switched off or still on its way, a newer version of the library)
  // is not on the chart but stays in the list at its place (cell.slots)
  function serialize(cell, without = null) {
    const out = [];
    const seen = new Set();
    const live = new Map();
    for (const o of cell.chart.getOverlays({ groupId: DRAW_GROUP })) {
      if (o.isDrawing?.()) continue;
      live.set(o.id, o);
    }
    const slots = [];
    const take = (o) => {
      seen.add(o.id);
      if (without && o.id === without) return;
      const d = drawingOf(cell, o);
      if (!d) return;
      out.push(d);
      slots.push({ id: o.id });
      cell.drawn.set(o.id, d);
    };
    for (const slot of cell.slots || []) {
      if (slot.pending) {
        out.push(slot.pending);
        slots.push(slot);
      } else if (live.has(slot.id)) take(live.get(slot.id));
    }
    for (const o of live.values()) if (!seen.has(o.id)) take(o);
    // The order of the chart's drawings as now saved: the list of drawings and the next save read it
    cell.slots = slots.slice(0, C.LIMITS.drawPer);
    return out.slice(0, C.LIMITS.drawPer);
  }
  // Is a drawing on screen: not while "Hide drawings" is on, not when the drawing
  // itself is hidden or set to other intervals (s.h, s.iv), and not when a
  // feature module says no (filter 'drawing:show' — a replay keeps what was
  // drawn on later candles out of sight). A hidden drawing stays in the state.
  const drawShown = (cell, d) => !state.opts.hide && C.drawShownOn(d?.s, IV.tfMs(cell.st.tf)) && pipe('drawing:show', true, cell, d) !== false;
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
    cell.styles = new Map();
    cell.locks = new Set();
    cell.slots = [];
    for (const d of state.draw[cell.st.ref] || []) {
      // A tool of a pack that is not loaded yet: the pack is asked for, the drawing waits in its slot
      const meta = toolMeta(d.n);
      if (meta.load && !meta.loaded) wantPack(meta).catch(() => {});
      const id = meta.load && !meta.loaded ? null : cell.chart.createOverlay({
        name: d.n,
        groupId: DRAW_GROUP,
        points: d.p.map((pt) => (C.screenPoint(pt) ? screenToPoint(cell, pt) : { ...(pt[0] !== null ? { timestamp: pt[0] } : {}), ...(pt[1] !== null ? { value: pt[1] } : {}) })),
        extendData: d.t || undefined,
        styles: styleFor(d.c, d.s),
        lock: Boolean(d.lock) || state.opts.lock,
        visible: drawShown(cell, d),
        ...(d.s?.z ? { zLevel: d.s.z } : {}),
        mode: overlayMode(),
        ...overlayEvents(cell),
      });
      if (!id) {
        cell.slots.push({ pending: d });
        continue;
      }
      cell.slots.push({ id });
      if (d.c) cell.colors.set(id, d.c);
      if (d.s) cell.styles.set(id, d.s);
      if (d.lock) cell.locks.add(id);
      cell.drawn.set(id, d);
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
  // Drawings a module adds for the user (ctx.addDrawings): saved form, cleaned
  // by normDrawing, appended to the symbol's list within LIMITS.drawPer and
  // undoable in one step, like a drawing made by hand
  function addDrawings(ref, list) {
    if (!C.okRef(ref)) return 0;
    const prev = state.draw[ref] || [];
    if (!prev.length && Object.keys(state.draw).length >= C.LIMITS.drawRefs) return 0;
    const next = [...prev, ...addable(ref, (Array.isArray(list) ? list : []).map(C.normDrawing).filter(Boolean))].slice(0, C.LIMITS.drawPer);
    if (next.length <= prev.length) return 0;
    const h = histOf(ref);
    h.undo.push(prev);
    if (h.undo.length > 60) h.undo.shift();
    h.redo = [];
    state.draw[ref] = next;
    save();
    for (const c of cells) if (c.st.ref === ref) drawFromState(c);
    syncButtons();
    emit('drawings', ref, { prev, next });
    return next.length - prev.length;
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
    const id = overlay.id;
    // The color: one button with the color of the drawing; the palette under it
    const sw = btn('fc-sw fc-sw-pick', '', T('Color'));
    sw.style.setProperty('--sw', cell.colors.get(id) || 'var(--fc-accent)');
    sw.addEventListener('click', () => openPop(sw, 'fc-menu fc-draw-pal', colorFill(cell, overlay)));
    selBar.appendChild(sw);
    // Width and kind of the line
    const st = cell.styles.get(id) || {};
    const lineBtn = btn('fc-ib', lineIcon(st.w || 1, st.d || 0), T('Line'));
    lineBtn.addEventListener('click', () => openPop(lineBtn, 'fc-menu', lineFill(cell, overlay)));
    selBar.appendChild(lineBtn);
    const gear = btn('fc-ib', P.gear, T('Settings'));
    gear.addEventListener('click', () => openDrawSettings(cell, overlay));
    selBar.appendChild(gear);
    const locked = cell.locks.has(id);
    const lockOne = btn(`fc-ib${locked ? ' on' : ''}`, P.lock, locked ? T('Unlock') : T('Lock'));
    lockOne.addEventListener('click', () => {
      restyle(cell, overlay, { lock: !cell.locks.has(id) });
      selectOverlay(cell, overlay);
    });
    selBar.appendChild(lockOne);
    // A copy of the drawing a little aside (the same as "Duplicate" in its menu)
    const dup = btn('fc-ib', P.copy, T('Duplicate'));
    dup.addEventListener('click', () => duplicateDrawing(cell, overlay));
    selBar.appendChild(dup);
    const more = btn('fc-ib', P.dots, T('More'));
    more.addEventListener('click', () => drawingMenu(cell, overlay, more));
    selBar.appendChild(more);
    // Buttons a feature module gave its tool (ctx.tools.add(…, { actions })): settings and the like
    for (const a of toolActions.get(overlay.name) || []) {
      // `drawing` — the saved form of the drawing; `on` — whether the button shows as active right now
      const drawing = () => cell.drawn.get(overlay.id) || drawingOf(cell, overlay);
      const b = btn(`fc-ib${typeof a.on === 'function' && guard(() => a.on({ cell, overlay, drawing: drawing() }), 'tool action') ? ' on' : ''}`, a.icon || '', a.title || '');
      // `off` — shown dimmed (the tool has no such thing yet); the click still goes to onClick, which says why
      if (a.off) {
        b.classList.add('off');
        b.setAttribute('aria-disabled', 'true');
      }
      b.addEventListener('click', () => a.onClick({ cell, overlay, drawing: drawing(), button: b, setText: (text) => setDrawingText(cell, overlay, text) }));
      selBar.appendChild(b);
    }
    const del = btn('fc-ib', P.trash, T('Delete'));
    del.addEventListener('click', () => cell.chart.removeOverlay({ id: overlay.id }));
    selBar.appendChild(del);
    selBar.hidden = false;
    placeSelBar(cell, overlay);
  }
  // The bar of a selected drawing shows what it has now: after a change from the bar or from the menu of
  // the drawing — drawn anew, but only while that drawing is the selected one
  const reselect = (cell, overlay) => cell.selected === overlay.id && selectOverlay(cell, overlay);
  // The palette and the line popup: one fill for the bar of a selected drawing and for its menu (a right
  // click, a long press), so both change the drawing the same way
  const colorFill = (cell, overlay) => (p) => {
    const now = cell.colors.get(overlay.id) || '';
    const row = el('div', 'fc-draw-sws');
    for (const c of DRAW_COLORS) {
      const b = btn(`fc-sw${now === c ? ' on' : ''}`, '', c ? c : T('Theme color'));
      b.style.setProperty('--sw', c || 'var(--fc-accent)');
      b.addEventListener('click', () => {
        closePop();
        restyle(cell, overlay, { c });
        reselect(cell, overlay);
      });
      row.appendChild(b);
    }
    // Any color: the browser's own picker
    const own = el('input', 'fc-draw-own');
    own.type = 'color';
    own.title = T('Other color');
    own.value = /^#[0-9a-f]{6}$/i.test(now) ? now : '#2f81f7';
    own.addEventListener('change', () => {
      closePop();
      restyle(cell, overlay, { c: own.value.toLowerCase() });
      reselect(cell, overlay);
    });
    row.appendChild(own);
    p.appendChild(row);
  };
  const lineFill = (cell, overlay) => (p) => {
    const id = overlay.id;
    const st = cell.styles.get(id) || {};
    for (const w of C.DRAW_STYLE.widths) {
      const b = btn(`fc-mi${(st.w || 1) === w ? ' on' : ''}`, `${lineIcon(w, 0)}<span>${w} px</span>`);
      b.addEventListener('click', () => {
        closePop();
        restyle(cell, overlay, { s: { ...(cell.styles.get(id) || {}), w } });
        reselect(cell, overlay);
      });
      p.appendChild(b);
    }
    for (const [d, title] of [[0, T('Solid')], [1, T('Dashed')], [2, T('Dotted')]]) {
      const b = btn(`fc-mi${(st.d || 0) === d ? ' on' : ''}`, `${lineIcon(2, d)}<span>${esc(title)}</span>`);
      b.addEventListener('click', () => {
        closePop();
        restyle(cell, overlay, { s: { ...(cell.styles.get(id) || {}), d: d || undefined } });
        reselect(cell, overlay);
      });
      p.appendChild(b);
    }
  };
  // A dot of the color of a drawing for its menu
  const colorDot = (c) => `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="6" fill="${esc(c || 'var(--fc-accent)')}"/></svg>`;
  // An icon of a line of this width and kind (0 solid, 1 dashed, 2 dotted)
  const lineIcon = (w, d) => `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${Math.min(4, w)}" stroke-linecap="${d === 2 ? 'round' : 'butt'}"${d === 1 ? ' stroke-dasharray="4 3"' : d === 2 ? ' stroke-dasharray="0.1 4"' : ''}><path d="M3 10h14"/></svg>`;
  // One drawing changed in place: color (c), settings (s), lock — on screen at once,
  // saved and undoable like a move (commitDrawings), the selection stays
  function restyle(cell, overlay, { c, s: next, lock } = {}, commit = true) {
    const id = overlay.id;
    if (c !== undefined) {
      if (c) cell.colors.set(id, c);
      else cell.colors.delete(id);
    }
    if (next !== undefined) {
      const clean = C.normDrawStyle(next);
      if (clean) cell.styles.set(id, clean);
      else cell.styles.delete(id);
    }
    if (lock !== undefined) {
      if (lock) cell.locks.add(id);
      else cell.locks.delete(id);
    }
    const st = cell.styles.get(id);
    const col = cell.colors.get(id) || '';
    const was = cell.drawn.get(id);
    cell.chart.overrideOverlay({
      id,
      styles: styleFor(col, st) || themeStyles(cell.st.type).overlay,
      lock: cell.locks.has(id) || state.opts.lock,
      zLevel: st?.z || 0,
      visible: drawShown(cell, { n: overlay.name, p: was?.p || [], ...(st ? { s: st } : {}) }),
    });
    if (commit) commitDrawings(cell);
  }
  // A new list of drawings of a symbol as one undoable step (paste, duplicate,
  // "remove all of this kind", removing a drawing of a missing tool): every
  // chart of the symbol redraws, the 'drawings' event says what changed
  function setDrawList(ref, next) {
    const prev = state.draw[ref] || [];
    const list = next.map(C.normDrawing).filter(Boolean).slice(0, C.LIMITS.drawPer);
    if (JSON.stringify(prev) === JSON.stringify(list)) return false;
    if (!prev.length && list.length && Object.keys(state.draw).length >= C.LIMITS.drawRefs) return false;
    const h = histOf(ref);
    h.undo.push(prev);
    if (h.undo.length > 60) h.undo.shift();
    h.redo = [];
    if (list.length) state.draw[ref] = list;
    else delete state.draw[ref];
    save();
    for (const c of cells) if (c.st.ref === ref) drawFromState(c);
    syncButtons();
    emit('drawings', ref, { prev, next: list });
    return true;
  }
  // Drawings about to be added in one go — a paste, a duplicate, ctx.addDrawings — pass the
  // filter 'drawing:add' (list, ref): a module may drop or change them (the shapes pack keeps
  // freehand strokes within its budget). An empty answer adds nothing
  const addable = (ref, list) => {
    const got = pipe('drawing:add', list, ref);
    return Array.isArray(got) ? got : list;
  };
  // The copied drawing (Ctrl+C, "Copy"): one per page, so it can be pasted on another tab and another symbol
  let drawClip = null;
  const savedOf = (cell, overlay) => cell.drawn.get(overlay.id) || drawingOf(cell, overlay);
  function copyDrawing(cell, overlay) {
    const d = savedOf(cell, overlay);
    if (d) drawClip = { ...JSON.parse(JSON.stringify(d)), ref: cell.st.ref };
  }
  // A copy stands a little lower and to the right of the original, so that both are seen, and is
  // not locked: a copy is made to be moved, a locked one would stay stuck beside the original
  function shifted(cell, d, px = 16) {
    const { lock, ...free } = d;
    return DS.shiftDrawing(free, px, px, {
      toPx: ([timestamp, value]) => [].concat(cell.chart.convertToPixel?.([{ timestamp, value }], { paneId: 'candle_pane' }) || [])[0],
      fromPx: (p) => {
        const at = [].concat(cell.chart.convertFromPixel?.([p], { paneId: 'candle_pane' }) || [])[0];
        return at && Number.isFinite(at.timestamp) && Number.isFinite(at.value) ? [at.timestamp, at.value] : null;
      },
      ...paneSize(cell),
    });
  }
  function pasteDrawing(cell) {
    if (!drawClip || !cell) return false;
    const list = state.draw[cell.st.ref] || [];
    const { ref, ...d } = drawClip;
    // On the same symbol the copy moves aside; on another one it goes to the middle of what
    // the chart shows (its prices scaled to this symbol), or it would stand off the screen
    let add;
    if (ref === cell.st.ref) add = shifted(cell, d);
    else {
      const { width, height } = paneSize(cell);
      const at = [].concat(cell.chart.convertFromPixel?.([{ x: width / 2, y: height / 2 }], { paneId: 'candle_pane' }) || [])[0];
      const { lock, ...free } = d;
      add = at ? DS.moveDrawingTo(free, at.timestamp, at.value) : free;
    }
    const ok = addable(cell.st.ref, [add]);
    return ok.length ? setDrawList(cell.st.ref, [...list, ...ok]) : false;
  }
  function duplicateDrawing(cell, overlay) {
    const d = savedOf(cell, overlay);
    const ok = d ? addable(cell.st.ref, [shifted(cell, d)]) : [];
    if (ok.length) setDrawList(cell.st.ref, [...(state.draw[cell.st.ref] || []), ...ok]);
  }
  function removeKind(cell, name) {
    const list = state.draw[cell.st.ref] || [];
    const n = list.filter((d) => d.n === name).length;
    if (!n || !confirm(`${T('Remove all drawings of this kind on this chart?')} (${n})`)) return;
    setDrawList(cell.st.ref, list.filter((d) => d.n !== name));
  }
  // Layers: a drawing goes above or below all the others (s.z)
  function layer(cell, overlay, up) {
    const zs = [...cell.styles.values()].map((x) => x.z || 0);
    const z = up ? Math.min(C.DRAW_STYLE.layer, Math.max(0, ...zs) + 1) : Math.max(-C.DRAW_STYLE.layer, Math.min(0, ...zs) - 1);
    restyle(cell, overlay, { s: { ...(cell.styles.get(overlay.id) || {}), z } });
  }
  // The text of a drawing after it was put: a text tool's own text (t), another tool's text on it (s.tx)
  function editText(cell, overlay) {
    const d = savedOf(cell, overlay);
    if (TEXT_TOOLS.has(overlay.name)) {
      const v = prompt(T('Enter text'), d?.t || '');
      if (v !== null && v.trim()) setDrawingText(cell, overlay, v);
      return;
    }
    const v = prompt(T('Enter text'), cell.styles.get(overlay.id)?.tx || '');
    if (v !== null) restyle(cell, overlay, { s: { ...(cell.styles.get(overlay.id) || {}), tx: v.trim() || undefined } });
  }
  const hasSetting = (name, key) => (toolMeta(name).settings || ['line']).includes(key);
  // The menu of a drawing: a right click on it or "More" on its bar
  function drawingMenu(cell, overlay, anchor, at = null) {
    if (!overlay) return;
    // `at` — a place inside the chart holder; without it — the first point of the drawing
    const spotXY = () => {
      const r = cell.holder.getBoundingClientRect();
      const b = cell.box.getBoundingClientRect();
      const pt = at || [].concat(cell.chart.convertToPixel?.([overlay.points?.[0] || {}], { paneId: 'candle_pane', absolute: true }) || [])[0] || { x: 40, y: 40 };
      return { left: Math.round((pt.x || 0) + r.left - b.left), top: Math.round((pt.y || 0) + r.top - b.top) };
    };
    // Where what the menu opens next (the palette, the line, a module's own popup) stands: under
    // "More" when the menu came from it, else one spot of the chart at the place of the menu
    const spot = () => {
      if (anchor) return anchor;
      if (!cell.menuSpot || !cell.box.contains(cell.menuSpot)) {
        cell.menuSpot = el('i', 'fc-menu-spot');
        cell.box.appendChild(cell.menuSpot);
      }
      const { left, top } = spotXY();
      cell.menuSpot.style.cssText = `position:absolute;width:0;height:0;left:${left}px;top:${top}px`;
      return cell.menuSpot;
    };
    let place = anchor;
    if (!place) {
      place = el('i');
      const { left, top } = spotXY();
      place.style.cssText = `position:absolute;width:0;height:0;left:${left}px;top:${top}px`;
      cell.box.appendChild(place);
    }
    const id = overlay.id;
    const locked = cell.locks.has(id);
    const title = T(toolOf(overlay.name)?.[1] || overlay.name);
    const st = cell.styles.get(id) || {};
    // Buttons a feature module gave the tool (the alert on a drawing, sides of a channel…): the same as on the bar
    const drawing = () => cell.drawn.get(id) || drawingOf(cell, overlay);
    const modItems = (toolActions.get(overlay.name) || []).map((a) => [
      a.icon || '',
      a.title || '',
      () => a.onClick({ cell, overlay, drawing: drawing(), button: spot(), setText: (text) => setDrawingText(cell, overlay, text) }),
      typeof a.on === 'function' && Boolean(guard(() => a.on({ cell, overlay, drawing: drawing() }), 'tool action')),
      Boolean(a.off),
      true,
    ]);
    const items = [
      [P.gear, T('Settings'), () => openDrawSettings(cell, overlay)],
      ...(TEXT_TOOLS.has(overlay.name) || hasSetting(overlay.name, 'text') ? [[P.text, T('Edit text'), () => editText(cell, overlay)]] : []),
      [colorDot(cell.colors.get(id)), `${T('Color')}…`, () => openPop(spot(), 'fc-menu fc-draw-pal', colorFill(cell, overlay)), false, false, true],
      ...(hasSetting(overlay.name, 'line') || hasSetting(overlay.name, 'levels') ? [[lineIcon(st.w || 1, st.d || 0), `${T('Line')}…`, () => openPop(spot(), 'fc-menu', lineFill(cell, overlay)), false, false, true]] : []),
      [P.lock, locked ? T('Unlock') : T('Lock'), () => restyle(cell, overlay, { lock: !locked }), locked],
      [P.copy, T('Duplicate'), () => duplicateDrawing(cell, overlay)],
      [P.copy, `${T('Copy')}  Ctrl+C`, () => copyDrawing(cell, overlay)],
      ...(drawClip ? [[P.copy, `${T('Paste')}  Ctrl+V`, () => pasteDrawing(cell)]] : []),
      ...modItems,
      [P.hide, T('Hide'), () => restyle(cell, overlay, { s: { ...(cell.styles.get(id) || {}), h: 1 } })],
      [P.front, T('Bring to front'), () => layer(cell, overlay, true)],
      [P.back, T('Send to back'), () => layer(cell, overlay, false)],
      [P.tree, T('Drawings on this chart'), () => openTree()],
      [P.trash, `${T('Remove all of this kind')}: ${title}`, () => removeKind(cell, overlay.name)],
      [P.trash, T('Delete'), () => cell.chart.removeOverlay({ id })],
    ];
    openPop(place, 'fc-menu', (p) => {
      // [icon, label, action, ticked, off, opens a popup of its own]
      for (const [icon, label, fn, on, off, opens] of items) {
        const b = btn(`fc-mi${on ? ' on' : ''}${off ? ' off' : ''}`, `${icon}<span>${esc(label)}</span>`);
        b.addEventListener('click', () => {
          closePop();
          fn();
          // The bar of the selected drawing shows the change (the lock, a module's side); a popup the item opened stays
          if (!opens || !pop) reselect(cell, overlay);
        });
        p.appendChild(b);
      }
    }, () => place !== anchor && place.remove());
  }
  // The settings window and the list of drawings live in draw-ui.js, fetched
  // the first time somebody opens one of them
  let drawUi = null;
  const loadDrawUi = () => drawUi || (drawUi = import('./draw-ui.js').catch((e) => {
    drawUi = null;
    throw e;
  }));
  const drawKit = () => ({
    lang, T, el, btn, esc, openDialog, closePop, svg, icons: P, C, DS, IV, colors: DRAW_COLORS,
    meta: toolMeta, toolOf, title: (name) => T(toolOf(name)?.[1] || name), textTool: (name) => TEXT_TOOLS.has(name),
    state: () => state, save, cells: () => cells, active, restyle, setDrawingText, commit: (cell) => commitDrawings(cell), setDrawList, savedOf,
    pointsOf: (cell, overlay) => cell.chart.getOverlays({ id: overlay.id })[0]?.points || overlay.points || [],
    setPoints: (cell, overlay, points) => {
      cell.chart.overrideOverlay({ id: overlay.id, points });
      commitDrawings(cell);
    },
    screen: { toPoint: screenToPoint, fromPoints: pointsToScreen },
    priceText: (cell, v) => priceText(cell.chart, v),
    select: (cell, id) => {
      const o = cell.chart.getOverlays({ id })[0];
      if (o) selectOverlay(cell, o);
    },
    goTo: (cell, overlay) => centerOn(cell, overlay),
    report,
  });
  // "Go to the drawing": the middle of the drawing's time span in the middle of the pane
  // (scrollToTimestamp alone leaves the point at the right edge and the drawing past it)
  function centerOn(cell, overlay) {
    const ts = (overlay?.points || []).map((p) => p.timestamp).filter(Number.isFinite);
    if (!ts.length) return;
    const mid = (Math.min(...ts) + Math.max(...ts)) / 2;
    cell.chart.scrollToTimestamp?.(mid, 0);
    const { width } = paneSize(cell);
    const x = [].concat(cell.chart.convertToPixel?.([{ timestamp: mid }], { paneId: 'candle_pane' }) || [])[0]?.x;
    if (width && Number.isFinite(x)) cell.chart.scrollByDistance?.(width / 2 - x, 0);
  }
  // The settings window of an indicator (ind-ui.js, on demand) — docs/API.md, "Indicators on a chart"
  let indUi = null;
  const loadIndUi = () => indUi || (indUi = import('./ind-ui.js').catch((e) => {
    indUi = null;
    throw e;
  }));
  const figuresOf = (cell, x) => {
    const ind = indicatorOf(cell, x);
    if (!ind) return [];
    const base = ownFigures.get(ind);
    const figures = base ? (base.regen ? base.regen.call(ind, ind.calcParams) : base.figures) : ind.figures;
    return C.figureLooks({ ...ind, figures }, cell.chart.getStyles?.()?.indicator);
  };
  const indKit = () => ({
    lang, T, el, btn, esc, svg, icons: P, C, emit, save, openWindow, closeWindow,
    colors: LINE_COLORS,
    label: indLabel,
    title: indTitle,
    alive: (cell, x) => cells.includes(cell) && cell.st.inds.includes(x),
    own: (n) => (typeof moreIndicators.get(n)?.settings === 'function' ? moreIndicators.get(n).settings : null),
    // The words on the button of the module's own window ("Code" of a script); null — "More settings…"
    ownTitle: (n) => (typeof moreIndicators.get(n)?.settingsTitle === 'string' ? moreIndicators.get(n).settingsTitle : null),
    paramFields: (cell, x, row, refresh) => paramFields(cell, x, row, refresh),
    figures: figuresOf,
    setHidden,
    // `keep` — store it (a color being dragged is shown only)
    setLook: (cell, x, look, keep = true) => {
      const clean = C.normIndLook(look);
      if (clean) x.s = clean;
      else delete x.s;
      if (keep) save();
      lookIndicator(cell, x);
    },
    report,
  });
  // A module's indicator without lines (the volume profile) goes straight to its own settings
  const hasLines = (n) => {
    const d = moreIndicators.get(n);
    const figs = d?.template ? d.template.figures : d?.lines;
    return Array.isArray(figs) && figs.some((f) => Array.isArray(f) || ['line', 'bar', 'circle'].includes(f?.type));
  };
  function openIndSettings(cell, x) {
    if (!x) return;
    const own = moreIndicators.get(x.n)?.settings;
    if (typeof own === 'function' && !hasLines(x.n) && typeof moreIndicators.get(x.n)?.fields !== 'function') return void own(cell, x);
    loadIndUi().then((m) => m.openSettings(indKit(), cell, x), (e) => {
      report(e, 'indicator settings');
      // No connection for the window: the settings that were there before it
      const own = moreIndicators.get(x.n)?.settings;
      if (typeof own === 'function') own(cell, x);
      else openIndicators(indBtn, x.n);
    });
  }
  function openDrawSettings(cell, overlay) {
    loadDrawUi().then((m) => m.openSettings(drawKit(), cell, overlay), (e) => report(e, 'drawing settings'));
  }
  let treePanel = null;
  function openTree() {
    if (!treePanel) treePanel = sidePanel({ title: T('Drawings on this chart'), width: 280, cls: 'fc-draw-tree' });
    treePanel.show(true);
    loadDrawUi().then((m) => m.fillTree(drawKit(), treePanel), (e) => report(e, 'drawings list'));
  }
  on('drawings', () => treePanel?.shown && drawUi?.then((m) => m.fillTree(drawKit(), treePanel)));
  for (const ev of ['cell:active', 'tab:change', 'cell:ready']) on(ev, () => treePanel?.shown && drawUi?.then((m) => m.fillTree(drawKit(), treePanel)));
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
    const keep = cell.scaleKeep;
    cell.scaleKeep = null;
    // cell.viewPut: a view the user had is back on these bars — modules leave its candle width alone
    cell.viewPut = Boolean(keep && keep.ref === cell.st.ref && keep.tf === cell.st.tf && CV.putView(cell.chart, keep.view));
    // The first bars of a chart built anew (another tab and back, a reload of the page): the view it had
    if (!cell.viewSet) {
      cell.viewSet = true;
      const was = EMB || ownAxis(cell) ? null : viewFor(cell);
      if (was && CV.putView(cell.chart, was.v)) cell.viewPut = true;
    }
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
    const r = cell.holder.getBoundingClientRect();
    // A right click on a drawing: the menu of that drawing, at the pointer
    if (cell.rightOn && Date.now() - cell.rightOn.at < 400) {
      const { overlay } = cell.rightOn;
      cell.rightOn = null;
      drawingMenu(cell, overlay, null, { x: clientX - r.left, y: clientY - r.top });
      return true;
    }
    if (Date.now() - (cell.menuSkip || 0) < 400) return false;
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

  // A finger held on a drawing: the same menu as a right click on it. The engine finds the drawing
  // under a point by itself (a locked one too — only a press that moves it is refused): it is asked
  // with a right button press at that point, its onRightClick (overlayEvents) marks the drawing for
  // chartMenu. Nothing under the finger — the chart menu opens as before
  function pressDrawing(cell, x, y) {
    const target = globalThis.document?.elementFromPoint?.(x, y);
    if (!target || !cell.holder.contains(target) || typeof MouseEvent !== 'function') return;
    guard(() => target.dispatchEvent(new MouseEvent('mousedown', { button: 2, buttons: 2, clientX: x, clientY: y, bubbles: true, cancelable: true })), 'drawing menu');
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
    const cell = { i, tabId: tab().id, layout: tab().layout, st, box, head, holder, msg, chart, info: null, gen: 0, timer: 0, feed: null, raw: [], colors: new Map(), drawn: new Map(), styles: new Map(), locks: new Set(), slots: [], selected: null, tool: null, silent: false, press: 0, menuSkip: 0 };
    if (EMB) embedCell(cell);
    // A long press shows the crosshair and the finger then moves it (touch.js); not while a drawing has the touch
    cell.touch = TC.touchCrosshair(chart, holder, () => Boolean(cell.tool || cell.selected || cell.panes?.active()));
    // A finger moves the border between two panes from a wider strip than the engine's 7 px (touch.js, touchPanes);
    // not on an embedded chart: there a vertical swipe belongs to the page
    cell.panes = EMB ? null : TC.touchPanes(chart, holder, () => Boolean(cell.tool));
    // The wheel over the price scale the usual way: down — squeeze the candles, up — stretch them (wheel.js)
    cell.wheel = WH.priceScaleWheel(chart, holder);
    // Overlay templates ask for the settings of a drawing by its chart (drawSet)
    DRAW_OF.set(chart, (o) => drawingLook(cell, o));
    // Drawings tied to the screen stay in place while the chart scrolls and zooms
    for (const action of ['onScroll', 'onZoom']) chart.subscribeAction(action, () => cell.drawn.size && placeScreen(cell));
    // Where the chart stands while it is on screen: at the last candle or not (resizeWatch)
    chart.subscribeAction('onVisibleRangeChange', (range) => {
      // the engine's own size lags behind the box: the box tells whether the chart is hidden now
      if (!C.hiddenBox({ width: holder.clientWidth, height: holder.clientHeight })) cell.pin = { live: C.atRealTime(range, chart.getDataList().length), right: chart.getOffsetRightDistance?.() };
    });
    box.addEventListener('pointerdown', () => activate(i), true);
    // The chart menu (filter 'menu'): a right click, or a finger held still for a while — longer than the
    // press that shows the crosshair (touch.js, TOUCH_RULES.menu), so that reading the values does not open it
    let pressAt = null;
    holder.addEventListener('contextmenu', (e) => {
      // A finger is down: the browser's own long-press menu is not ours, the timer below decides
      if (pressAt || e.pointerType === 'touch') return e.preventDefault();
      // Whole pixels, as the engine's own mouse events have them
      if (chartMenu(cell, Math.floor(e.clientX), Math.floor(e.clientY))) e.preventDefault();
    });
    holder.addEventListener('pointerdown', (e) => {
      clearTimeout(cell.press);
      pressAt = e.pointerType === 'touch' && e.isPrimary !== false ? { x: e.clientX, y: e.clientY } : null;
      if (pressAt)
        cell.press = setTimeout(() => {
          const at = pressAt;
          pressAt = null;
          if (at && !cell.panes?.active()) {
            if (!cell.tool) pressDrawing(cell, at.x, at.y);
            chartMenu(cell, at.x, at.y);
          }
        }, TC.TOUCH_RULES.menu);
    });
    holder.addEventListener('pointermove', (e) => {
      if (pressAt && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > TC.TOUCH_RULES.slop) clearTimeout(cell.press);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'])
      holder.addEventListener(type, () => {
        clearTimeout(cell.press);
        pressAt = null;
      });
    head.addEventListener('click', () => {
      activate(i);
      openSearch(head);
    });
    chart.subscribeAction('onIndicatorTooltipFeatureClick', (d) => {
      const name = d?.indicator?.name;
      if (!name) return;
      const idx = cell.st.inds.findIndex((x) => x.n === name && Boolean(x.main) === (d.paneId === 'candle_pane'));
      if (idx < 0) return;
      if (d.feature?.id === 'close') removeInd(cell, cell.st.inds[idx]);
      else if (d.feature?.id === 'gear') openIndSettings(cell, cell.st.inds[idx]);
      else if (d.feature?.id === 'eye') setHidden(cell, cell.st.inds[idx], cell.st.inds[idx].h !== 1);
      else if (d.feature?.id === 'eyes') setAllHidden(cell, !cell.st.inds.every((x) => x.h === 1));
      else if (d.feature?.id === 'fold') {
        if (cell.st.fold === 1) delete cell.st.fold;
        else cell.st.fold = 1;
        save();
        // The legends are drawn from cell.st on every frame: one repaint shows the change
        chart.resize?.();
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

  // keepScale — the same chart loaded anew (a hole in the bars after a refresh,
  // live prices after a hidden page): a price range set by hand, the width of the
  // candles and the place in the history come back once the bars are in (afterInit)
  async function loadCell(cell, { keepScale = false } = {}) {
    cell.scaleKeep = keepScale ? { ref: cell.st.ref, tf: cell.st.tf, view: CV.takeView(cell.chart) } : null;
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
    cell.chart.setSymbol({ ticker: info.label || cell.st.ref, pricePrecision: C.symbolPrecision(info, first.bars[first.bars.length - 1]?.close), volumePrecision: 0 });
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

  // Where a view is remembered: the tab and the place of the chart in it; what it fits: the symbol, interval,
  // kind, scale and the layout of the tab (another layout — another size of the chart: its own candle width)
  const viewSlot = (cell) => `${cell.tabId}:${cell.i}`;
  const viewSig = (cell) => [cell.st.ref, cell.st.tf, cell.st.type, scaleOf(cell), cell.layout].join('|');
  const tabNo = (cell) => state.tabs.findIndex((t) => t.id === cell.tabId);
  // The view of this chart: by the tab id; a page loaded again whose default tabs were never
  // saved has new ids — then by the place of the tab and the chart. Only with the same signature
  function viewFor(cell) {
    const sig = viewSig(cell);
    const own = views.get(viewSlot(cell));
    if (own) return own.sig === sig ? own : null;
    const n = tabNo(cell);
    for (const [k, x] of views) if (x.n === n && x.sig === sig && k.endsWith(`:${cell.i}`)) return x;
    return null;
  }
  // The charts on screen write their views down: before they are disposed, when the page is hidden or closed
  function noteViews() {
    if (EMB) return;
    for (const c of cells) {
      // A chart whose first bars have not come yet keeps the view remembered before
      const v = c.viewSet && !ownAxis(c) ? CV.takeView(c.chart) : null;
      if (!v) continue;
      // The latest goes last: the oldest views go first when there are too many
      views.delete(viewSlot(c));
      views.set(viewSlot(c), { sig: viewSig(c), n: tabNo(c), v });
    }
    while (views.size > CV.VIEW_LIMITS.views) views.delete(views.keys().next().value);
    if (!viewKey) return;
    try {
      if (views.size) globalThis.sessionStorage?.setItem(viewKey, JSON.stringify(Object.fromEntries(views)));
      else globalThis.sessionStorage?.removeItem(viewKey);
    } catch {
      // storage closed or full: the views live in memory until the page is closed
    }
  }
  const onViewHide = () => {
    if (document.visibilityState === 'hidden') noteViews();
  };
  function buildGrid() {
    noteViews();
    for (const c of cells) {
      emit('cell:dispose', c);
      clearInterval(c.timer);
      clearTimeout(c.press);
      c.gen++;
      c.scroll?.off();
      c.touch?.off();
      c.panes?.off();
      c.wheel?.off();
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
    if (entries?.some((e) => e.target === topBar)) {
      fitTop();
      fitDock();
    }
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
    // The bottom bar: "Go to latest" as an icon on a narrow bar — before the modules fit their controls (resize)
    if (!EMB) liveBtn.classList.toggle('fc-compact', C.latestIcon(bottom.clientWidth));
    // A chart that became narrow (a phone turned, a panel opened) or wide again: the candle legend follows
    cells.forEach((c) => {
      if (c.compact !== undefined && compactLook(c) !== c.compact) applyLook(c);
    });
    // Embedded: the legends of indicators come and go with the height of the chart
    if (EMB && legendsNow() !== embedLegends) {
      embedLegends = legendsNow();
      cells.forEach((c) => c.chart.setStyles(themeStyles(c.st.type, Boolean(c.compact))));
    }
    for (const c of cells) if (c.drawn?.size) placeScreen(c);
    emit('resize');
  });
  resizeWatch.observe(grid);
  resizeWatch.observe(topBar);

  // ---------------------------------------------------------------- tabs
  // A tab of many charts is named by its first symbols: 'AAA · BBB · CCC +13'
  const tabLabel = (t) => {
    const names = [...new Set(t.cells.map((c) => tabNames.get(c.ref) || shortRef(c.ref)))];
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
  // Where the state is kept, in calm words; it changes only when the place
  // changes, not on every save. Each line is true at the moment it is shown:
  // the state is in the browser storage before it is sent anywhere.
  function statusLine() {
    const acc = me && sync?.save;
    if (acc && !syncIssue) return { text: T('Saved to your account') };
    if (localIssue) {
      return acc
        ? { bad: true, short: T('Not saved'), text: T('Not saved: no connection to your account, and this browser does not keep data'), hint: T('Do not close the tab: the changes will be sent to your account when the connection is back') }
        : { bad: true, short: T('Not saved'), text: T('Not saved: this browser does not keep data'), hint: T('Private mode or full storage. The changes stay until the tab is closed') };
    }
    if (acc && syncIssue === 'login') {
      return opts.loginUrl
        ? { wait: true, text: T('Saved in this browser.'), title: T('Saved in this browser. Sign in again to save to your account'), short: T('In this browser'), link: [T('Sign in again to save to your account'), T('Sign in again')] }
        : { wait: true, short: T('Sign in again'), text: T('Saved in this browser. Sign in again to save to your account') };
    }
    if (acc && syncIssue === 'stale') return { bad: true, short: T('Newer in your account'), text: T('Your account has a newer version — reload the page'), hint: T('The layout was changed on another device. This tab no longer saves to your account: after a reload the version from your account opens, and the changes made here are gone') };
    if (acc && syncIssue === 'size') return { bad: true, short: T('Only in this browser'), text: T('Saved only in this browser: the layout is too large for your account'), hint: T('Remove some drawings or indicators — then it goes to your account') };
    if (acc) return { wait: true, short: T('Saved, waiting for connection'), text: T('Saved in this browser, goes to your account once online'), title: T('Saved in this browser. It will be sent to your account when the connection is back — you can close the tab') };
    return { text: T('Saved in this browser'), link: [T('Sign in to keep it'), T('Sign in')] };
  }
  function renderStatus() {
    const status = tabsBar.querySelector('.fc-status');
    if (!status) return;
    const line = statusLine();
    status.classList.toggle('fc-status-bad', Boolean(line.bad));
    status.classList.toggle('fc-status-wait', Boolean(line.wait));
    // Narrow screens (≤640 px) show the short words: the tabs need the room,
    // and a hint cannot be opened by touch — the short line is true by itself
    const two = (full, short) => `<span class="fc-st-l">${esc(full)}</span>${short ? `<span class="fc-st-s">${esc(short)}</span>` : ''}`;
    const login = line.link && opts.loginUrl ? ` <a href="${esc(typeof opts.loginUrl === 'function' ? opts.loginUrl() : opts.loginUrl)}">${two(...line.link)}</a>` : '';
    const html = `${two(line.text, line.short)}${login}`;
    if (status.innerHTML !== html) status.innerHTML = html;
    // The line is cut where the tabs need the room: the whole text is in the hint
    status.title = line.title || (line.hint ? `${line.text}. ${line.hint}` : line.bad || line.wait ? line.text : '');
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
  // The second full screen: the terminal over the whole page of the browser tab, without the site around it
  const winBtn = btn('fc-ib fc-tb', P.window, T('Fill the browser window'));
  winBtn.setAttribute('aria-pressed', 'false');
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
  } else topBar.append(symBtn, sep(), tfBox, sep(), typeBtn, indBtn, layBtn, sep(), undoBtn, redoBtn, topGrow, pageLink, moreBtn, winBtn, fullBtn);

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
    // Between "Share" (30) and "Snapshot" (25)… above them both: it gives way after the buttons of modules that are seldom used
    [winBtn, { keep: 31 }],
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

  // The user's favourite intervals for the row of a chart (IV.tfRow): the symbol's own, added, taken out
  const tfFavs = (cell) => ({ own: cell?.info?.tfs || [], added: state.opts.tfs || [], removed: state.opts.tfx || [] });
  /** The star of an interval pressed (either menu): into the row or out of it, kept in state.opts. */
  function toggleTfFav(cell, tf) {
    const next = IV.toggleRow(tf, tfFavs(cell), C.LIMITS.favTfs);
    if (next.added.length) state.opts.tfs = next.added;
    else delete state.opts.tfs;
    if (next.removed.length) state.opts.tfx = next.removed;
    else delete state.opts.tfx;
    save();
    syncTop();
  }
  // Whether the star of an interval can add it: the list of added ones has room (taking one out always can)
  const tfCanAdd = (cell, tf) => IV.inRow(tf, tfFavs(cell)) || (!IV.tfSeconds(tf) && tfFavs(cell).own.includes(tf)) || (state.opts.tfs || []).length < C.LIMITS.favTfs;
  const TF_STAR = '<path d="M10 3l2.200 4.500 4.900.700-3.550 3.450.850 4.850L10 14.200 5.600 16.500l.850-4.850L2.900 8.200l4.900-.700z"/>';
  // The star next to an interval in a menu; `after` — redraw the menu
  function tfStar(cell, tf, after) {
    const on = IV.inRow(tf, tfFavs(cell));
    const b = btn(`fc-tf-star${on ? ' on' : ''}`, svg(TF_STAR), on ? T('Remove from the top bar') : T('Add to the top bar'));
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.disabled = !tfCanAdd(cell, tf);
    b.addEventListener('click', (e) => {
      e.stopPropagation?.();
      toggleTfFav(cell, tf);
      after?.();
    });
    return b;
  }
  function syncTop() {
    const cell = active();
    if (!cell) return;
    const info = cell.info;
    const symText = info?.sym || shortRef(cell.st.ref);
    const symName = info && info.name !== info.sym ? info.name : '';
    // A long symbol (an expression) is cut with an ellipsis in the fixed-width field; the whole one is in
    // the tooltip of the text (the field's own title stays "Symbol search": the toolbar knows buttons by it)
    const whole = esc(`${symText}${symName ? ` — ${symName}` : ''}`);
    symBtn.innerHTML = `${P.search}<b title="${whole}">${esc(symText)}</b><span title="${whole}">${esc(symName)}</span>`;
    tfBox.textContent = '';
    // The row: the intervals of the symbol (seconds stay in the menu) and the user's favourites
    // (the star in both interval menus: added ones this symbol can show, ready-made ones taken
    // out), by length; the current one while it is chosen — IV.tfRow
    const tfs = IV.tfRow({ ...tfFavs(cell), current: cell.st.tf });
    for (const tf of tfs) {
      const b = btn(`fc-tf${tf === cell.st.tf ? ' on' : ''}`, esc(tfShort(tf)), tfTitle(tf));
      // The chosen interval is told to assistive technology (and to automated checks), not by color alone
      b.setAttribute('aria-pressed', tf === cell.st.tf ? 'true' : 'false');
      b.addEventListener('click', () => setTf(cell, tf));
      tfBox.appendChild(b);
    }
    // The same intervals as a drop-down: the form the row takes on a narrow bar (fitTop). It lists
    // the symbol's own intervals too, the ones taken out of the row among them: the star brings them back
    const tfDrop = btn('fc-tf fc-tf-drop on', `${esc(tfShort(cell.st.tf))}${CARET}`, T('Interval'));
    tfDrop.addEventListener('click', () =>
      openPop(tfDrop, 'fc-menu fc-tf-menu', (p) => {
        const fill = () => {
          p.textContent = '';
          const f = tfFavs(cell);
          for (const tf of IV.tfRow({ ...f, removed: [], current: cell.st.tf })) {
            const item = el('div', 'fc-tf-it');
            const b = btn(`fc-mi${tf === cell.st.tf ? ' on' : ''}`, esc(tfTitle(tf)));
            b.addEventListener('click', () => {
              closePop();
              setTf(cell, tf);
            });
            item.append(b, tfStar(cell, tf, fill));
            p.appendChild(item);
          }
          const more = btn('fc-mi fc-tf-other', esc(T('More intervals…')));
          more.addEventListener('click', () => {
            closePop();
            openIntervals(tfDrop);
          });
          p.appendChild(more);
        };
        fill();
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
      inRow: (tf) => IV.inRow(tf, tfFavs(cell)),
      canAdd: (tf) => tfCanAdd(cell, tf),
      star: TF_STAR,
      pick: (tf) => {
        closePop();
        setTf(cell, tf);
      },
      toggle: (tf) => toggleTfFav(cell, tf),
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
  // A file name: an expression ('=RU:SBER/VIZ:IMOEX') has characters a file name cannot have
  const fileBase = (cell) => `${cell.st.ref.replace(':', '-').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+/, '')}-${cell.st.tf}`;
  // "Fill the browser window" (class fc-winfull): no Fullscreen API — the tabs of the browser stay, the site's
  // header and the rest of the page are under the terminal. Esc leaves it (when nothing else takes the key)
  function setWinFull(on) {
    on = Boolean(on);
    if (EMB || root.classList.contains('fc-winfull') === on) return;
    if (on && document.fullscreenElement === root) document.exitFullscreen?.()?.catch?.(() => {});
    // Left by its own button or Esc while a window was expanded: the window gets its place back too
    if (!on)
      for (const [k, w] of wins)
        if (w._max) {
          w._max.winfull = true;
          maxWin(k, w, false);
        }
    root.classList.toggle('fc-winfull', on);
    document.documentElement.classList.toggle('fc-winfull-page', on);
    const title = on ? T('Leave the browser window') : T('Fill the browser window');
    winBtn.title = title;
    winBtn.setAttribute('aria-label', title);
    winBtn.setAttribute('aria-pressed', String(on));
    winBtn.classList.toggle('on', on);
    emit('winfull', on);
  }
  winBtn.addEventListener('click', () => setWinFull(!root.classList.contains('fc-winfull')));
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (root.requestFullscreen) root.requestFullscreen().catch(() => root.classList.toggle('fc-full'));
    else root.classList.toggle('fc-full');
  });

  // ---------------------------------------------------------------- symbol search
  let searchSeq = 0;
  // The datafeed's popular symbols (optional popularSymbols(), docs/API.md,
  // "Datafeed"): asked once per page and kept for ten minutes; a failure is not kept
  let popular = null;
  const popularList = () => {
    if (typeof feed.popularSymbols !== 'function') return Promise.resolve([]);
    if (!popular || Date.now() - popular.at > 600_000) {
      const at = Date.now();
      popular = { at, p: Promise.resolve().then(() => feed.popularSymbols()).then((a) => (Array.isArray(a) ? a.filter((it) => it?.ref).slice(0, 20) : []), () => { popular = null; return []; }) };
    }
    return popular.p;
  };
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
    // `more` — add a block below the shown one (popular, then recent)
    const show = (items, hint, more) => {
      if (!more) res.textContent = '';
      if (hint) res.appendChild(el('div', 'fc-hint', esc(hint)));
      for (const it of items) {
        // A row of the datafeed with only a hint (no ref): a line of text, not a choice
        if (!it?.ref) {
          if (typeof it?.hint === 'string' && it.hint) res.appendChild(el('div', 'fc-hint fc-hint-text', esc(it.hint)));
          continue;
        }
        const b = btn('fc-ri', `<b>${esc(it.sym || shortRef(it.ref))}</b><span>${esc(it.name || '')}</span><i>${esc(it.tag || '')}</i>`);
        b.setAttribute('role', 'option');
        b.addEventListener('click', () => pick(it.ref));
        res.appendChild(b);
      }
      if (!items.some((it) => it?.ref || it?.hint) && !hint && !more) res.appendChild(el('div', 'fc-hint', esc(T('Nothing found'))));
    };
    // Empty query: the datafeed's popular symbols on top, then the open charts;
    // without popular ones — the open charts and `defaults`, as before
    const quick = async () => {
      const open = state.tabs.flatMap((t) => t.cells.map((c) => c.ref));
      const top = await popularList();
      const inTop = new Set(top.map((it) => it.ref));
      const refs = [...new Set(top.length ? open : [...open, ...defaults])].filter((r) => !inTop.has(r)).slice(0, 12);
      const infos = await Promise.all(refs.map(symbolInfo));
      if (input.value.trim()) return;
      const recent = infos.filter(Boolean).map((i) => ({ ref: i.ref, name: i.name, tag: i.tag || '' }));
      if (!top.length) return show(recent, T('Recent'));
      show(top, T('Popular'));
      if (recent.length) show(recent, T('Recent'), true);
    };
    quick();
    let timer = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      // A search still in flight must not replace the empty-query list
      const my = ++searchSeq;
      if (!q) return quick();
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
  // The parameter fields of an indicator (the Indicators dialog and the settings window), appended to `row`
  const labelsOf = (inputs) => inputs.map((x, k) => {
    const same = inputs.filter((y) => y[0] === x[0]).length;
    return `${packEnv.word(x[0])}${same > 1 ? ` ${inputs.slice(0, k + 1).filter((y) => y[0] === x[0]).length}` : ''}`;
  });
  function paramFields(cell, x, row, refresh) {
    // A module's indicator that builds the fields of its parameters itself (a script of "My indicators": its inputs)
    const fields = moreIndicators.get(x.n)?.fields;
    if (typeof fields === 'function') return void guard(() => fields(cell, x, row, refresh), `fields of ${x.n}`);
    // An item that has the parameters of a new one (RSI 14) shows them, not the engine's three lengths
    const fresh = C.newParams(x.n);
    const def = fresh.length && x.p?.length === fresh.length ? fresh : defaultParams(x.n);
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
      cell.chart.overrideIndicator({ name: x.n, paneId: paneOf(x), calcParams: C.engineParams(x, cur.slice()) });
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
        // An item with the parameters of a new one (RSI 14) goes back to them; `p: []` would mean the engine's three lengths
        x.p = def === fresh ? fresh.slice() : [];
        save();
        cell.chart.overrideIndicator({ name: x.n, paneId: paneOf(x), calcParams: C.engineParams(x, def.slice()) });
        refresh();
      });
      row.appendChild(reset);
    }
  }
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
        // RSI and %R start as one line of 14 (C.NEW_PARAMS); the rest — with the indicator's own defaults
        cell.st.inds.push({ n, p: C.newParams(n), main });
        remember('recent', [n, ...memo().recent.filter((x) => x !== n)]);
        applyIndicators(cell);
        return render();
      };

      // ------------------------------------------------------------ what is on the chart: parameters, removal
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
        // The heading: "Hide all" / "Show all" with two indicators or more, and the switches of feature
        // modules for the whole chart (event 'indicators:on' — the values on the price scale)
        const onHead = el('div', 'fc-ion-h');
        onHead.appendChild(el('div', 'fc-hint', esc(T('On this chart'))));
        if (cell.st.inds.length > 1) {
          const none = cell.st.inds.every((x) => x.h === 1);
          const all = btn('fc-tb fc-ion-all', `${none ? P.hide : P.eye}<span>${esc(none ? T('Show all') : T('Hide all'))}</span>`, none ? T('Show all indicators') : T('Hide all indicators'));
          all.addEventListener('click', () => {
            setAllHidden(cell, !none);
            renderOn();
          });
          onHead.appendChild(all);
        }
        emit('indicators:on', onHead, cell);
        onBox.appendChild(onHead);
        // In the common list the section must not push the indicators to add out of sight: the ones added last, the rest by a link
        const from = view === 'all' ? Math.max(0, cell.st.inds.length - IND_ON_SHOWN) : 0;
        cell.st.inds.forEach((x, i) => {
          if (i < from) return;
          const row = el('div', `fc-ia${x.n === focusName ? ' focus' : ''}`);
          row.appendChild(el('b', '', esc(indLabel(x.n))));
          paramFields(cell, x, row, renderOn);
          // The settings window: the look of the lines, and the parameters again
          const look = btn('fc-ib', P.style, T('Style and settings'));
          look.addEventListener('click', () => {
            closePop();
            openIndSettings(cell, x);
          });
          row.appendChild(look);
          // Hide without removing (the eye in the legend does the same)
          const eye = btn(`fc-ib${x.h === 1 ? ' on' : ''}`, x.h === 1 ? P.hide : P.eye, x.h === 1 ? T('Show') : T('Hide'));
          eye.setAttribute('aria-pressed', String(x.h === 1));
          eye.addEventListener('click', () => {
            setHidden(cell, x, x.h !== 1);
            renderOn();
          });
          row.appendChild(eye);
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
  // The bar of favourite tools floats over the bottom left corner of the charts, above the time
  // axis (FAV_HOME); the user drags it anywhere over the charts by its grip (not over the tools
  // column or a side panel), the place is kept in state.tl.pos (shares of the room, C.barPos).
  // A double click on the grip or "Back to the corner" of the star menu takes the place off
  const favBar = el('div', 'fc-favbar');
  favBar.hidden = true;
  body.appendChild(favBar);
  let favPos = null;
  // The corner of a bar that was not moved: px from the left edge of the charts and from their
  // bottom edge (the time axis of the bottom chart and a gap stay free)
  const FAV_HOME = { left: 8, bottom: 34 };
  // The charts inside the terminal body, where the bar is positioned
  const chartsBox = () => {
    const b = body.getBoundingClientRect();
    const g = grid.getBoundingClientRect();
    return { l: g.left - b.left, t: g.top - b.top, w: g.width, h: g.height };
  };
  // left = x·width of the charts and translate(−x·100%) of the bar itself: the bar never leaves
  // the charts; when they change size (window, side panel, tools column) it is placed again
  function placeFavBar(pos) {
    favPos = pos || null;
    const g = chartsBox();
    if (!pos) {
      favBar.style.left = `${Math.round(g.l + FAV_HOME.left)}px`;
      favBar.style.top = `${Math.round(g.t + Math.max(0, g.h - FAV_HOME.bottom))}px`;
      favBar.style.transform = 'translateY(-100%)';
      return;
    }
    const [x, y] = pos;
    favBar.style.left = `${Math.round(g.l + x * g.w)}px`;
    favBar.style.top = `${Math.round(g.t + y * g.h)}px`;
    favBar.style.transform = `translate(${-x * 100}%, ${-y * 100}%)`;
  }
  // Back to the bottom left corner: the place is forgotten
  function homeFavBar() {
    setToolsPref({ ...toolsPref(), pos: null });
    renderFavBar();
  }
  const favWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => !favBar.hidden && placeFavBar(favPos)) : null;
  favWatch?.observe(grid);
  function dragFavBar(e) {
    if (e.button) return;
    e.preventDefault();
    const area = grid.getBoundingClientRect();
    const bar = favBar.getBoundingClientRect();
    const room = { w: Math.max(0, area.width - bar.width), h: Math.max(0, area.height - bar.height) };
    const at = { x: bar.left - area.left, y: bar.top - area.top, cx: e.clientX, cy: e.clientY };
    const share = (v, max) => (max > 0 ? Math.min(1, Math.max(0, v / max)) : 0);
    let pos = null;
    const move = (m) => {
      pos = [share(at.x + m.clientX - at.cx, room.w), share(at.y + m.clientY - at.cy, room.h)];
      placeFavBar(pos);
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      favBar.classList.remove('fc-moving');
      if (pos) setToolsPref({ ...toolsPref(), pos: C.barPos(pos) });
    };
    favBar.classList.add('fc-moving');
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }
  let curTool = null;
  function startTool(cell, name) {
    let extendData;
    if (TEXT_TOOLS.has(name)) {
      const v = prompt(T('Enter text'), '');
      if (!v || !v.trim()) return setTool(null);
      extendData = v.trim().slice(0, C.LIMITS.text);
    }
    cell.tool = name;
    // The tool's default look ("Save as default") is there while the drawing is being put
    const def = state.dt?.[name];
    const look = def ? (({ c, ...st }) => styleFor(c || '', Object.keys(st).length ? st : null))(def) : null;
    cell.chart.createOverlay({ name, groupId: DRAW_GROUP, mode: overlayMode(), extendData, visible: true, lock: false, ...(look ? { styles: look } : {}), ...overlayEvents(cell) });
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
    const meta = name ? toolMeta(name) : {};
    if (cell) {
      cancelDrawing(cell);
      cell.tool = null;
      // A tool of a pack that is not here yet: the pack is fetched, the tool starts when it is set up
      if (name && meta.load && !meta.loaded) {
        wantPack(meta).then(() => curTool === name && toolMeta(name).loaded && setTool(name), () => curTool === name && setTool(null));
      } else if (name) startTool(cell, name);
    }
    syncTools();
  }
  // Packs of drawing tools (draw-packs.js): asked for once; a failed fetch may be asked again
  function wantPack(meta) {
    if (!meta.wait) meta.wait = Promise.resolve().then(() => meta.load()).catch((e) => {
      meta.wait = null;
      report(e, 'drawing tools pack');
      throw e;
    });
    return meta.wait;
  }
  // Favourite tools and the ones used last (state.tl): the star menu, the bar of favourites
  const toolsPref = () => state.tl || { fav: [], recent: [] };
  function setToolsPref(next) {
    const fav = [...new Set(next.fav)].slice(0, C.LIMITS.toolFav);
    const recent = [...new Set(next.recent)].slice(0, C.LIMITS.toolRecent);
    const pos = C.barPos(next.pos);
    if (fav.length || recent.length) state.tl = { fav, recent, ...(next.bar === 0 ? { bar: 0 } : {}), ...(pos ? { pos } : {}) };
    else delete state.tl;
    save();
  }
  function noteRecent(name) {
    const p = toolsPref();
    if (p.recent[0] === name) return;
    setToolsPref({ ...p, recent: [name, ...p.recent.filter((n) => n !== name)] });
    renderFavBar();
  }
  function toggleFav(name) {
    const p = toolsPref();
    setToolsPref({ ...p, fav: p.fav.includes(name) ? p.fav.filter((n) => n !== name) : [...p.fav, name] });
    renderFavBar();
  }
  function syncTools() {
    for (const [key, b] of toolBtns) b.classList.toggle('on', key === 'cursor' ? !curTool : TOOL_GROUPS.find((g) => g.key === key)?.tools.some((t) => t[0] === curTool));
    for (const b of favBar.children) b.classList.toggle('on', Boolean(curTool) && b.title === T(toolOf(curTool)?.[1] || ''));
    magnetBtn.classList.toggle('on', state.opts.magnet > 0);
    magnetBtn.classList.toggle('strong', state.opts.magnet === 2);
    keepBtn.classList.toggle('on', state.opts.keep);
    lockBtn.classList.toggle('on', state.opts.lock);
    hideBtn.classList.toggle('on', state.opts.hide);
    const all = allHidden();
    hideAllBtn.classList.toggle('on', all);
    hideAllBtn.setAttribute('aria-pressed', String(all));
    const allTitle = all ? T('Show drawings and indicators') : T('Hide drawings and indicators');
    hideAllBtn.title = allTitle;
    hideAllBtn.setAttribute('aria-label', allTitle);
    for (const c of cells) c.scroll?.sync();
  }
  const cursorBtn = btn('fc-ib', P.cursor, T('Cursor'));
  cursorBtn.addEventListener('click', () => setTool(null));
  const magnetBtn = btn('fc-ib', P.magnet, T('Magnet: weak or strong'));
  const keepBtn = btn('fc-ib', P.keep, T('Stay in drawing mode'));
  const lockBtn = btn('fc-ib', P.lock, T('Lock drawings'));
  const hideBtn = btn('fc-ib', P.hide, T('Hide drawings'));
  const hideAllBtn = btn('fc-ib', P.hideAll, T('Hide drawings and indicators'));
  hideAllBtn.setAttribute('aria-pressed', 'false');
  const allHidden = () => Boolean(state.opts.hide) && cells.every((c) => c.st.inds.every((x) => x.h === 1));
  const clearBtn = btn('fc-ib', P.trash, T('Remove all drawings'));
  // Controls of feature modules at the end of the toolbar (slot 'tools')
  const toolsExtra = [];
  let toolsBuilt = false;
  // The toolbar is built after the feature modules are set up and again when
  // one of them adds a tool later (ctx.tools.add)
  // The left toolbar: the cursor, one button per group that has tools (its face —
  // the tool used last in the group), favourites and the list of drawings, then the
  // switches for all drawings. A group opens a menu of its tools, in sections
  // (`sub`), each with a star; the packs of the group are fetched as it opens
  // One button for the favourite and recent tools and the list of drawings: the toolbar fits 1280×800 without scrolling
  const favBtn = btn('fc-ib', P.star, T('Favourite tools'));
  const starOf = (name) => {
    const on = toolsPref().fav.includes(name);
    const star = el('span', `fc-mi-act fc-star${on ? ' on' : ''}`, P.star);
    star.title = on ? T('Remove from favourites') : T('Add to favourites');
    star.setAttribute('role', 'button');
    star.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFav(name);
      const now = toolsPref().fav.includes(name);
      star.classList.toggle('on', now);
      star.title = now ? T('Remove from favourites') : T('Add to favourites');
    });
    return star;
  };
  const toolItem = (t, onPick) => {
    const item = btn(`fc-mi${curTool === t[0] ? ' on' : ''}`, `${t[2]}<span>${esc(T(t[1]))}</span>`);
    item.appendChild(starOf(t[0]));
    item.addEventListener('click', () => {
      closePop();
      onPick(t);
    });
    return item;
  };
  function pickTool(t) {
    const g = TOOL_GROUPS.find((x) => x.tools.includes(t));
    if (g) lastTool[g.key] = t;
    setTool(t[0]);
    renderTools();
  }
  favBtn.addEventListener('click', () => openPop(favBtn, 'fc-menu fc-pop-side fc-draw-fav', (p) => {
    const pref = toolsPref();
    const block = (title, names) => {
      const list = names.map(toolOf).filter(Boolean);
      if (!list.length) return;
      p.appendChild(el('div', 'fc-hint', esc(title)));
      for (const t of list) p.appendChild(toolItem(t, pickTool));
    };
    block(T('Favourites'), pref.fav);
    block(T('Recent'), pref.recent);
    if (!pref.fav.length && !pref.recent.length) p.appendChild(el('div', 'fc-hint', esc(T('Mark tools with a star in their groups'))));
    const list = btn(`fc-mi${treePanel?.shown ? ' on' : ''}`, `${P.tree}<span>${esc(T('Drawings on this chart'))}</span>`);
    list.addEventListener('click', () => {
      closePop();
      if (treePanel?.shown) treePanel.show(false);
      else openTree();
    });
    p.appendChild(list);
    if (pref.fav.length) {
      const bar = btn(`fc-mi${pref.bar === 0 ? '' : ' on'}`, `${P.star}<span>${esc(T('Show the favourites bar'))}</span>`);
      bar.addEventListener('click', () => {
        closePop();
        setToolsPref({ ...toolsPref(), bar: toolsPref().bar === 0 ? 1 : 0 });
        renderFavBar();
      });
      p.appendChild(bar);
      // A bar that was moved goes back to its corner
      if (pref.bar !== 0 && pref.pos) {
        const home = btn('fc-mi', `${P.grip}<span>${esc(T('Back to the bottom left corner'))}</span>`);
        home.addEventListener('click', () => {
          closePop();
          homeFavBar();
        });
        p.appendChild(home);
      }
    }
  }));
  function renderFavBar() {
    const pref = toolsPref();
    const list = pref.bar === 0 ? [] : pref.fav.map(toolOf).filter(Boolean);
    favBar.textContent = '';
    favBar.hidden = !list.length || Boolean(EMB);
    if (favBar.hidden) return;
    const grip = el('span', 'fc-favbar-grip', P.grip);
    grip.title = T('Drag to move');
    grip.addEventListener('pointerdown', dragFavBar);
    grip.addEventListener('dblclick', homeFavBar);
    favBar.appendChild(grip);
    placeFavBar(pref.pos);
    for (const t of list) {
      const b = btn(`fc-ib${curTool === t[0] ? ' on' : ''}`, t[2], T(t[1]));
      b.addEventListener('click', () => (curTool === t[0] ? setTool(null) : pickTool(t)));
      favBar.appendChild(b);
    }
  }
  function renderTools() {
    toolsBuilt = true;
    tools.textContent = '';
    toolBtns.clear();
    toolBtns.set('cursor', cursorBtn);
    tools.appendChild(cursorBtn);
    for (const g of TOOL_GROUPS) {
      if (!g.tools.length) continue;
      const first = g.tools[0];
      const face = (g.tools.includes(lastTool[g.key]) && lastTool[g.key]) || first;
      const title = GROUP_TITLES[g.key] || T(g.title || g.key);
      const b = btn('fc-ib', face[2], T(face[1]));
      if (g.tools.length > 1) b.classList.add('fc-more');
      toolBtns.set(g.key, b);
      b.addEventListener('click', () => {
        if (g.tools.length === 1) return pickTool(first);
        // The packs of this group come while the user looks at the menu
        for (const t of g.tools) if (t[3]?.load && !t[3].loaded) wantPack(t[3]).catch(() => {});
        openPop(b, 'fc-menu fc-pop-side fc-tool-menu', (p) => {
          p.appendChild(el('div', 'fc-hint fc-tool-group', esc(title)));
          let sub = '';
          for (const t of g.tools) {
            const own = t[3]?.sub || '';
            if (own && own !== sub) p.appendChild(el('div', 'fc-hint', esc(T(own))));
            sub = own;
            p.appendChild(toolItem(t, pickTool));
          }
        });
      });
      tools.appendChild(b);
    }
    tools.append(favBtn);
    tools.appendChild(el('span', 'fc-tsep'));
    tools.append(magnetBtn, keepBtn, lockBtn, hideBtn, hideAllBtn, clearBtn, ...toolsExtra);
    syncTools();
    renderFavBar();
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
  // "Hide drawings and indicators" — everything over the candles of the tab at once; the second press brings back
  // what was there before the first: the drawings hidden or not, the indicators hidden one by one (`h`). What was
  // hidden before is kept in the state with the hiding (opts.hideAll, C.normHideAll: the tab, the drawings, per
  // chart a 0/1 per indicator), so a reload, another device or the account bring back exactly the same. A chart
  // whose indicators changed since (another count) gets all of them shown; another tab — everything shown
  function hideEverything(hide) {
    if (hide) {
      state.opts.hideAll = { t: tab().id, d: state.opts.hide ? 1 : 0, h: cells.map((c) => c.st.inds.map((x) => (x.h === 1 ? 1 : 0))) };
      state.opts.hide = true;
    } else {
      const back = state.opts.hideAll?.t === tab().id ? state.opts.hideAll : null;
      state.opts.hide = back ? back.d === 1 : false;
      delete state.opts.hideAll;
      cells.forEach((c, k) => {
        const was = back?.h[k]?.length === c.st.inds.length ? back.h[k] : null;
        c.st.inds.forEach((x, n) => {
          if (was?.[n] === 1) x.h = 1;
          else delete x.h;
        });
      });
    }
    for (const c of cells) {
      if (hide) for (const x of c.st.inds) x.h = 1;
      applyIndicators(c);
    }
    save();
    forDrawings(showDrawings);
    syncTools();
  }
  hideAllBtn.addEventListener('click', () => hideEverything(!allHidden()));
  // An indicator hidden or shown one by one, another tab: the button says what the next press does
  for (const ev of ['cell:indicators', 'tab:change']) on(ev, () => toolsBuilt && syncTools());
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
  // On a narrow bar (a phone) the text button keeps only its icon: the bottom bar never scrolls (C.latestIcon)
  const LATEST_ICON = svg('<path d="M4 5l5 5-5 5M11 5l5 5-5 5"/>');
  const liveBtn = btn(EMB ? 'fc-ib fc-live' : 'fc-tb fc-latest', EMB ? LATEST_ICON : `${LATEST_ICON}<span>${esc(T('Go to latest'))}</span>`, T('Go to latest'));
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
      applyLook(cell, { fit: true });
      syncTop();
    });
    scaleBox.appendChild(b);
  }
  liveBtn.addEventListener('click', () => active()?.chart.scrollToRealTime(200));

  // ---------------------------------------------------------------- keyboard
  // Esc — close a popup or drop the tool, Delete — remove the selected drawing,
  // Ctrl+C / Ctrl+V — copy the selected drawing and paste it, Ctrl+Z / Ctrl+Y — undo and redo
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
    const ctrl = e.ctrlKey || e.metaKey;
    const sel = cell.selected ? cell.chart.getOverlays({ id: cell.selected })[0] : null;
    // Esc: the drawing tool first; without one — the window opened last (the editor, the settings of an indicator)
    if (e.key === 'Escape') {
      if (cell.tool) setTool(null);
      // A window moved into a browser window of its own (popout) is not this page's to close: its own Esc does it
      else if ([...wins.values()].some((w) => !w._out)) closeWindow([...wins].filter(([, w]) => !w._out).pop()[0]);
      else if (root.classList.contains('fc-winfull')) setWinFull(false);
      else setTool(null);
    } else if (ctrl && e.key.toLowerCase() === 'c' && sel && !String(globalThis.getSelection?.() ?? '')) {
      e.preventDefault();
      copyDrawing(cell, sel);
    } else if (ctrl && e.key.toLowerCase() === 'v' && drawClip) {
      e.preventDefault();
      pasteDrawing(cell);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && cell.selected) {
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
  // changes (class, data-theme or style on <html> or on the container). A host
  // page changes classes on <html> for many other reasons (an idle mark, a
  // hidden header, a busy flag): only a change of the variables repaints
  const THEME_VARS = ['--fc-bg', '--fc-text', '--fc-muted', '--fc-line', '--fc-accent', '--fc-up', '--fc-down'];
  const themeSig = () => THEME_VARS.map((n) => cssVar(n, '')).join('|');
  let themeWas = themeSig();
  // force === true — chart.refreshTheme(): the host knows the theme changed (an observer passes its records here)
  const repaint = (force) => {
    const sig = themeSig();
    if (force !== true && sig === themeWas) return;
    themeWas = sig;
    cells.forEach((c) => applyLook(c));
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
    registerEngineIndicator(def.template ? { name: ind.name, shortName: ind.name, calcParams: ind.params, series: ind.main ? 'price' : 'normal', ...def.template } : engineIndicator(ind));
    moreIndicators.set(ind.name, ind);
    // Registered again (an edited formula): the indicator may have moved between the two lists or become hidden
    for (const names of [MAIN_INDICATORS, SUB_INDICATORS]) {
      const at = names.indexOf(ind.name);
      if (at >= 0 && (ind.hidden || names !== (ind.main ? MAIN_INDICATORS : SUB_INDICATORS))) names.splice(at, 1);
    }
    const list = ind.main ? MAIN_INDICATORS : SUB_INDICATORS;
    if (!ind.hidden && !list.includes(ind.name)) list.push(ind.name);
  }
  // A tool's meta: its section in the group menu, its settings (docs/FEATURES.md, "Settings
  // of a drawing"), the default levels, points tied to the screen
  const SETTING_KEYS = ['line', 'fill', 'extend', 'text', 'levels', 'font'];
  const cleanMeta = ({ sub, settings, levels, anchor, ends, bgDefault } = {}) => ({
    // The tool's own default of the fill (draw-ui.js, fillDefault): 1 — on, 0 — off
    ...(bgDefault === 0 || bgDefault === 1 ? { bgDefault } : {}),
    ...(Array.isArray(ends) && ends.length === 2 ? { ends: ends.map((x) => (x ? 1 : 0)) } : {}),
    ...(typeof sub === 'string' && sub ? { sub } : {}),
    settings: Array.isArray(settings) ? settings.filter((k) => SETTING_KEYS.includes(k)) : ['line'],
    ...(Array.isArray(levels) ? { levels: C.normDrawStyle({ lv: levels })?.lv || [] } : {}),
    ...(anchor === 'screen' ? { anchor } : {}),
  });
  const groupOf = (group) => {
    let g = TOOL_GROUPS.find((x) => x.key === group);
    if (!g) TOOL_GROUPS.push((g = { key: String(group), tools: [] }));
    return g;
  };
  function addTool(group, { name, title, icon, text = false, actions, ...more } = {}) {
    if (!C.normDrawing({ n: name, p: [[0, 0]] }) || !icon) throw new Error('fire-charts: a drawing tool needs { name (letters and digits), title, icon }');
    const meta = cleanMeta(more);
    const had = toolOf(name);
    if (had && !had[3]?.load) return;
    if (had) {
      // The tool of a pack declared before its code came: the real one takes its place
      had[1] = title || had[1];
      had[2] = icon;
      had[3] = { ...had[3], ...meta, loaded: true, sub: meta.sub || had[3].sub };
    } else groupOf(group).tools.push([name, title || name, icon, meta]);
    if (text) TEXT_TOOLS.add(name);
    const own = (Array.isArray(actions) ? actions : []).filter((a) => a && typeof a.onClick === 'function');
    if (own.length) toolActions.set(name, [...own, ...(toolActions.get(name) || [])]);
    if (meta.settings.includes('text')) decorate(name);
    if (toolsBuilt) renderTools();
    // Drawings of this tool that waited for it (a saved layout, a shared chart) go on the charts
    if (had) for (const cell of cells) if (cell.chart && cell.slots?.some((x) => x.pending?.n === name)) drawFromState(cell);
  }
  // A tool of a pack loaded on demand (draw-packs.js): on the toolbar from the start,
  // its code comes with load() — when the user picks it, opens its group, or a chart
  // has a drawing of it. The pack's module then adds the tool for real (addTool)
  function declareTool(group, { name, title, icon, ...more } = {}, load) {
    if (!C.normDrawing({ n: name, p: [[0, 0]] }) || !icon || typeof load !== 'function' || toolOf(name)) return;
    groupOf(group).tools.push([name, title || name, icon, { ...cleanMeta(more), load, loaded: false }]);
    if (toolsBuilt) renderTools();
  }
  // A tool the terminal has already whose template a pack replaces (drawPack `takes`: the
  // brush of the shapes pack keeps its strokes within limits): picking it from anywhere —
  // the group, favourites, recent tools — and its saved drawings wait for the pack, as a
  // tool of the pack itself does, so the old template never draws in its place
  function takeTool(name, load) {
    const t = toolOf(name);
    if (!t || t[3]?.load || typeof load !== 'function') return;
    t[3] = { ...t[3], load: () => Promise.resolve().then(load).then((x) => {
      const now = toolOf(name);
      if (now) now[3] = { ...now[3], loaded: true };
      // Its drawings that waited (a saved layout, a shared chart) go on the charts, as addTool does
      for (const cell of cells) if (cell.chart && cell.slots?.some((s) => s.pending?.n === name)) drawFromState(cell);
      return x;
    }), loaded: false };
  }
  // Text on a drawing (s.tx) for a tool whose template draws none: the template is
  // registered again under its own name with the text added after its figures.
  // Needs the engine's getOverlayClass; without it nothing changes.
  // The same wrap makes every figure of the template take a click for its drawing: the engine's
  // price line, label and price tag mark theirs `ignoreEvent`, which takes the click but never
  // selects the drawing (draw-style.js, GRAB); the label's thin stem gets a see-through box for a finger
  const ENGINE_MUTED = new Map([
    ['priceLine', null],
    ['simpleTag', null],
    ['simpleAnnotation', (c) => DS.hitBox(c.x - 4, c.y - 61, 8, 55)],
  ]);
  const TEMPLATE_KEYS = ['totalStep', 'needDefaultPointFigure', 'needDefaultXAxisFigure', 'needDefaultYAxisFigure', 'createXAxisFigures', 'createYAxisFigures', 'performEventPressedMove', 'performEventMoveForDrawing', 'onDrawStart', 'onDrawing', 'onDrawEnd', 'onClick', 'onDoubleClick', 'onRightClick', 'onPressedMoveStart', 'onPressedMoving', 'onPressedMoveEnd', 'onMouseMove', 'onMouseEnter', 'onMouseLeave', 'onRemoved', 'onSelected', 'onDeselected', 'styles', 'modeSensitivity', 'drawingMode'];
  function decorate(name) {
    const Cls = typeof K.getOverlayClass === 'function' ? K.getOverlayClass(name) : null;
    if (!Cls) return;
    let inst;
    try {
      inst = new Cls();
    } catch {
      return;
    }
    const inner = inst.createPointFigures;
    if (inner?.fcText) return;
    const tpl = { name };
    for (const k of TEMPLATE_KEYS) if (inst[k] !== null && inst[k] !== undefined) tpl[k] = inst[k];
    const grip = ENGINE_MUTED.get(name);
    const createPointFigures = function createPointFigures(args) {
      const c = args?.coordinates || [];
      const out = [].concat((typeof inner === 'function' ? inner.call(this, args) : []) || []).map((f) => {
        if (!f?.ignoreEvent) return f;
        const { ignoreEvent, ...rest } = f;
        return rest;
      });
      if (grip && c.length) out.unshift(grip(c[0]));
      const look = drawSet(args?.chart, args?.overlay);
      if (!look?.s?.tx || !c.length) return out;
      const fig = DS.lineText(c[0], c[1] || { x: c[0].x + 1, y: c[0].y }, look.s, look.color);
      return fig ? [...out, fig] : out;
    };
    createPointFigures.fcText = true;
    try {
      K.registerOverlay({ ...tpl, createPointFigures });
    } catch (e) {
      report(e, `drawing text ${name}`);
    }
  }
  // What a module's template draws a drawing with (ctx.tools.look): its settings,
  // its line color and its levels — the user's list or the tool's defaults
  const lookOf = (chart, overlay) => {
    const got = drawSet(chart, overlay);
    const meta = toolMeta(overlay?.name);
    const st = got?.s || null;
    return { s: st, color: got?.color || accentColor(), width: st?.w || 1, dash: DS.dashOf(st), levels: DS.levelsOf(st, meta.levels || []) };
  };
  // One more button on the bar of a selected drawing — for tools that exist already,
  // the core's and other modules' (ctx.tools.action): names — a tool name or a list
  function addToolAction(names, action) {
    if (!action || typeof action.onClick !== 'function') return;
    for (const name of [].concat(names)) if (typeof name === 'string' && name) toolActions.set(name, [...(toolActions.get(name) || []), action]);
  }
  // An icon in the legend of every indicator the user added, between the gear and the
  // cross (ctx.indicators.legendButton): path — a 12×12 stroke path, onClick(cell, entry, indicator);
  // when(cell, entry) — optional, asked on every drawing of a legend: falsy leaves the icon out, a string is the path for now
  function addLegendButton({ id, path, onClick, when } = {}) {
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(String(id || '')) || typeof path !== 'string' || typeof onClick !== 'function' || legendButtons.some((b) => b.id === id)) return;
    legendButtons.push({ id, path, onClick, ...(typeof when === 'function' ? { when } : {}) });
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
    // keepScale: true — the same chart loaded anew keeps a price range set by hand (features/live.js)
    reload: (cell, { keepScale = false } = {}) => loadCell(cell, { keepScale: keepScale === true }),
    rebuild: () => {
      renderTabs();
      buildGrid();
    },
    setLayout,
    setTool,
    applyLook,
    // Run fn (an overrideYAxis of the price pane of its own) keeping a price range the user set by hand (price-scale.js)
    keepScale: (cell, fn) => (cell?.chart && typeof fn === 'function' ? PS.keepPriceScale(cell.chart, fn) : undefined),
    applyIndicators,
    refreshDrawings: (cell) => (cell ? showDrawings(cell) : cells.forEach(showDrawings)),
    addDrawings,
    // Replace the drawings of a symbol with a list in the saved form (cleaned, capped, undoable) —
    // the drawings made in another window of the same user (features/windows.js); true when changed
    setDrawings: (ref, list) => (C.okRef(ref) && Array.isArray(list) ? setDrawList(ref, list) : false),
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
    indicators: {
      register: registerIndicator,
      title: indTitle,
      // The short name of the legend (RSI, the title of a script), as the "On this chart" rows show it
      label: indLabel,
      defaults: defaultParams,
      has: (name) => indKnown(name) || moreIndicators.has(name),
      ready: () => loadPack().then(() => undefined),
      legendButton: addLegendButton,
      // An item of cell.st.inds: its settings window, hide or show it, take it off the chart (docs/FEATURES.md, "Indicators")
      settings: (cell, x) => cells.includes(cell) && cell.st.inds.includes(x) && openIndSettings(cell, x),
      hide: (cell, x, yes = true) => cells.includes(cell) && cell.st.inds.includes(x) && setHidden(cell, x, yes),
      remove: (cell, x) => cells.includes(cell) && removeInd(cell, x),
    },
    tools: {
      add: addTool,
      action: addToolAction,
      declare: declareTool,
      take: takeTool,
      look: lookOf,
      group: (key, { title } = {}) => {
        if (!/^[a-z][a-z0-9-]{1,23}$/.test(String(key || ''))) return;
        groupOf(key);
        if (title && !GROUP_TITLES[key]) GROUP_TITLES[key] = String(title);
      },
      list: () => TOOL_GROUPS.flatMap((g) => g.tools.map((t) => ({ group: g.key, name: t[0], title: T(t[1]), ...(t[3]?.sub ? { sub: t[3].sub } : {}), loaded: !t[3]?.load || Boolean(t[3].loaded) }))),
    },
    // size(key) — how many charts a layout has, 0 for a layout nobody declared
    layouts: { add: addLayout, size: (key) => (Object.hasOwn(LAY, String(key)) ? LAY[String(key)] : 0) },
    ui: { el, btn, esc, icon: svg, dot, icons: P, openPop, closePop, openDialog, openWindow, closeWindow, searchSymbol: openSearch, download, fileBase, topButton, sidePanel, bottomPanel, add: addTo },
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
  // Templates are final once the modules are set up: tools with a text on them get it now, the engine's muted ones their clicks
  for (const g of TOOL_GROUPS) for (const t of g.tools) if ((t[3]?.settings?.includes('text') || ENGINE_MUTED.has(t[0])) && !t[3].load) decorate(t[0]);
  renderTools();

  openRef(askedRef);
  renderTabs();
  buildGrid();

  if (!EMB) {
    document.addEventListener('visibilitychange', onViewHide);
    globalThis.addEventListener?.('pagehide', noteViews);
  }
  if (sync?.save) {
    document.addEventListener('visibilitychange', onHide);
    globalThis.addEventListener?.('pagehide', flush);
    globalThis.addEventListener?.('online', onOnline);
  }
  // Remote state (options.sync): the fresher of the two wins — local or remote
  if (sync?.load) {
    try {
      const j = await sync.load();
      me = Boolean(j?.signedIn);
      // This browser saw a newer state in the account and said so: the account's opens
      const mark = me ? staleMark() : 0;
      if (me) clearStale();
      // A guest's state (see ownerKey) does not replace the account's
      const guest = me && ownerMark() !== 'acct';
      markOwner(me ? 'acct' : 'guest');
      if (me && j.state && (guest || Number(j.at) > state.at || (mark && Number(j.at) >= mark))) {
        state = C.normState(j.state, defaults, EXT);
        if (EMB) EM.embedState(state, EMB, normCell);
        openRef(askedRef);
        keepLocal();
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
    refreshTheme: () => repaint(true),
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
      // A save still waiting goes out now, as when the page is closed; no retries after
      flush();
      gone = true;
      emit('destroy');
      for (const c of cells) emit('cell:dispose', c);
      bus.clear();
      themeWatch.disconnect();
      resizeWatch.disconnect();
      favWatch?.disconnect();
      topWatch?.disconnect();
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
      document.documentElement.classList.remove('fc-winfull-page');
      globalThis.removeEventListener?.('scroll', onPageScroll);
      document.removeEventListener('visibilitychange', onHide);
      globalThis.removeEventListener?.('pagehide', flush);
      document.removeEventListener('visibilitychange', onViewHide);
      globalThis.removeEventListener?.('pagehide', noteViews);
      globalThis.removeEventListener?.('online', onOnline);
      closePop();
      portal?.remove();
      for (const c of cells) {
        clearInterval(c.timer);
        clearTimeout(c.press);
        c.gen++;
        c.scroll?.off();
        c.touch?.off();
      c.panes?.off();
      c.wheel?.off();
        K.dispose(c.holder);
      }
      cells = [];
      root.textContent = '';
    },
  });
}
