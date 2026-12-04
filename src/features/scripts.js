// Fire Charts feature: "My indicators" — an editor for indicators written in
// the formula language (script.js, docs/SCRIPT.md) and their place on the
// chart. A saved script becomes an ordinary indicator of the terminal: its
// name is FCS_<id>, its parameters are the script's input() values, so it is
// stored in cell.st.inds, restored and copied like a built-in one.
//
// What the user gets: the button "My indicators" in the top bar and a group in
// the Indicators dialog; a window with the saved scripts, ready-made examples
// and an editor (line numbers, errors by line and column in the user's
// language, a cheat sheet); "Apply to chart" draws the script — plot() lines,
// hist() columns, hline() levels, marker() marks, label() texts, fill() and
// background() areas, barcolor() candles and a table() of last values, over
// the price or in a pane of its own. What a run draws is the output format of
// script-output.js (the same for any engine with the interface of script.js),
// painted by script-draw.js.
//
// Where the texts are kept (script-texts.js). In a terminal that keeps its
// state in the browser itself (the default storage) every text is a record of
// its own in IndexedDB and, for a signed-in user, in the host's backend (the
// `scripts` provider), while the module's slice of the state holds only what
// it needs to know about it: state.x.scripts = { list: [{ id, name, lang, at,
// size, h }] } (h — the fingerprint of the version the state speaks of). So a
// Pine Script of 250,000 characters costs the state a hundred bytes, and the
// state that is synced whole on every change stays small. A text inside the
// slice ({ id, name, src, at } — how every script was kept before) still
// works: such texts move to the store by themselves once it answered (and, for
// a signed-in user, once the backend took them too), and a terminal without a
// store of its own (a host's own `storage`, a shared chart, a browser without
// IndexedDB) keeps its texts in the slice as before, within the old limits.
// A script is the user's text: it is run only by its engine and reaches the
// page only as text (textContent) or on the chart's canvas, never as markup.
//
// A shared chart (features/share.js) carries the texts of the scripts that
// stand on it — and only those — as the module's extras: filter
// 'share:payload' adds { list } within SCRIPT_LIMITS.shareBytes, a viewer
// terminal gets them as its state.x.scripts, and when the chart is added to
// the user's own layout ('share:accept') the texts join "My indicators": a
// script the user already has is not added twice.
//
// A script with strategy() is a trading strategy: here it is written, saved
// and put on a chart like any other script (its lines are drawn the same way);
// the test on history — trades, the equity curve, the report — is the module
// features/tester.js, which asks this one what stands on a chart.
//
// A script that reads other symbols or intervals (other(), script-data.js)
// gets their bars from this module: one store for all the charts of the
// terminal loads them through ctx.fetchBars, keeps their history back to the
// chart's first candle and refreshes them with the chart (a longer interval —
// only when a bar of it closes); while they are on the way the indicator waits
// ("loading data…" in its legend) instead of drawing a line without them. A
// bar replay gets only the bars complete by its moment (replay:bars).
//
// Options (features: { scripts: { … } }):
//   docs — address of the language reference the cheat sheet links to
//   compatDocs — the same for a script in Pine Script (with compat): the cheat sheet of such a script links there
//   series — other series on one chart, all its scripts together (12 by default, at most 40)
//   index — the symbol the examples with another symbol compare to ("SPY" by default)
//   texts — a store of texts of the host's own ({ all, put, remove }, script-texts.js) instead of IndexedDB
// Provider 'scripts' (ctx.provider): the copy of the texts in the host's backend for a
// signed-in user — { list(), get(ids), put(records), remove(ids) } (docs/API.md, "My indicators").
// Events: 'scripts:change' (list) — a script was saved or deleted;
//   'scripts:data' ({ cell }) — bars of other symbols for the scripts of a chart came or changed;
//   'scripts:apply' ({ id, cell, on }) — a script was put on a chart, taken off
//   it, or got other parameter values there; 'scripts:strategy' (cell) — a chart
//   has a strategy on it (the tester loads on this).
// For other modules: ctx.pipe('scripts:strategies', [], cell) → the strategies
// that stand on the chart, [{ id, title, script, values, applied, explain }]
// (script — the result of compile(), values — the input() values in order,
// applied — put on by the user in this session, explain(error) — the text of
// an engine error in the user's language, options(bars) — the third argument
// of run() and backtest(): the bars of other symbols for these candles);
// ctx.pipe('scripts:params', null, { id, cell, values }) sets the parameters of
// a script on a chart; ctx.emit('scripts:open', { id } | { example } | { strategy: true })
// opens the editor — on a script, on an example, on a blank strategy.
// For the alerts module (alert-rules-ui.js): ctx.pipe('scripts:alertable', [],
// cell) → the scripts that stand on the chart, [{ id, name, lang, title, src,
// script, values, explain, options }] (name — the engine name FCS_<id>, lang —
// the language of the text, options(bars) — the rest of the run options on
// that chart: the chart and the bars of other symbols the script reads);
// ctx.pipe('scripts:item', null, id) → the same for a
// saved script by id, on a chart or not (an alert set on an earlier version
// of it asks whether the text has changed), null when there is none.
// Control object: chart.scripts.open(id?) / list() / save({ id?, name, source }) /
// apply(id, cell?) / unapply(id, cell?) / remove(id).
import strings from './scripts.i18n.js';
import { compile, LIMITS, FUNCTIONS, SERIES, STATE, COLORS } from '../script.js';
import { normOutput, drawsExtras } from '../script-output.js';
import { drawOutput, drawMode, lowerBound, createTableStack } from '../script-draw.js';
import { DATA_LIMITS, okSymbol } from '../script-data.js';
import { createFeedStore } from '../script-feeds.js';
import { parseTf } from '../intervals.js';
import { detectLanguage } from '../compat/detect.js';
import { TEXT_LIMITS, TEXT_ID, utf8Size, cleanSource, textLang, charLimit, textHash, textProblem, textRecord, okRecord, okHash, idbTexts } from '../script-texts.js';

export { TEXT_LIMITS, utf8Size, cleanSource };

/**
 * Caps: saved scripts, script indicators on one chart, name length, characters
 * in one formula script (the engine's own limit) and UTF-8 bytes of the whole
 * saved slice as JSON — the texts kept inside it stay below the cap of a
 * module slice; shareBytes — the texts that go with one shared chart (they
 * travel inside its state, so the same cap). The texts kept apart have their
 * own limits: TEXT_LIMITS (script-texts.js).
 */
export const SCRIPT_LIMITS = { scripts: TEXT_LIMITS.scripts, perChart: 10, name: 40, source: LIMITS.source, bytes: 120000, shareBytes: 120000 };
/** Cap of state.x.scripts asked from the core (`state.max`): characters of JSON, never more than its bytes. */
export const SCRIPT_STATE_MAX = 131072;
/** Engine names of script indicators: FCS_<script id>. */
export const SCRIPT_PREFIX = 'FCS_';
const ID_OK = TEXT_ID;
const DOCS_URL = 'https://github.com/grx613/fire-charts/blob/main/docs/SCRIPT.md';
const COMPAT_DOCS_URL = 'https://github.com/grx613/fire-charts/blob/main/docs/COMPAT.md';

export const indicatorName = (id) => `${SCRIPT_PREFIX}${id}`;
/** 'FCS_AB12' → 'AB12'; null for any other indicator name. */
export const scriptIdOf = (name) => (typeof name === 'string' && name.startsWith(SCRIPT_PREFIX) && ID_OK.test(name.slice(SCRIPT_PREFIX.length)) ? name.slice(SCRIPT_PREFIX.length) : null);
/** A new script id that is not in `taken`. */
export function newScriptId(taken = new Set()) {
  for (;;) {
    let id = '';
    while (id.length < 8) id += Math.floor(Math.random() * 36).toString(36).toUpperCase();
    if (!taken.has(id)) return id;
  }
}

// A title as one line: control characters and runs of white space become a single space
const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, SCRIPT_LIMITS.name).trim() : '');
const sizeOf = (item) => utf8Size(JSON.stringify(item)) + 1;
// {"list":[ … ]}
const SLICE_FRAME = 11;
// A copy for the account that failed for the network is sent again after this long (once; then at the next start)
const TEXTS_RETRY_MS = 30_000;
// A text of this browser no saved script points at is removed after this long
const LOCAL_KEEP_MS = 30 * 86400_000;

/** Is this entry of the list a text inside the slice (the way scripts were kept before) rather than one kept apart? */
export const inlineItem = (it) => typeof it?.src === 'string';
/** UTF-8 bytes of the texts of a list: inside the slice — counted, kept apart — their `size`. */
export const textBytes = (list) => (Array.isArray(list) ? list : []).reduce((s, x) => s + (inlineItem(x) ? utf8Size(x.src) : Number(x?.size) || 0), 0);

/**
 * Normalizer of state.x.scripts: { list: [...] }, an entry of either kind —
 *   { id, name, lang, at, size, h } — a text kept apart (script-texts.js):
 *     the language, its UTF-8 size and fingerprint must be valid;
 *   { id, name, src, at } — a text inside the slice: cut to the limit of its
 *     language (a formula script to the engine's 20,000 characters).
 * Junk, entries without a valid id, empty texts and repeated ids are dropped;
 * no more than SCRIPT_LIMITS.scripts entries and SCRIPT_LIMITS.bytes of JSON —
 * an entry that does not fit is skipped, the ones before it are kept, so the
 * slice never goes over the core's cap and is never lost as a whole. An entry
 * keeps its kind: the normalizer never moves a text (that happens in the
 * module, once the store took it). Nothing to keep → undefined.
 */
export function normScripts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.list)) return undefined;
  const list = [];
  const seen = new Set();
  let left = SCRIPT_LIMITS.bytes - SLICE_FRAME;
  for (const it of raw.list) {
    if (list.length >= SCRIPT_LIMITS.scripts) break;
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    if (typeof it.id !== 'string' || !ID_OK.test(it.id) || seen.has(it.id)) continue;
    const at = Number.isFinite(it.at) && it.at > 0 ? Math.floor(it.at) : 0;
    let item;
    if (inlineItem(it)) {
      const whole = cleanSource(it.src);
      const src = whole.slice(0, charLimit(textLang(whole)));
      if (!src.trim()) continue;
      item = { id: it.id, name: cleanName(it.name), src, at };
    } else {
      const size = Number.isInteger(it.size) && it.size > 0 && it.size <= TEXT_LIMITS.bytes ? it.size : 0;
      if (!TEXT_LANGS_OK.has(it.lang) || !size || !okHash(it.h)) continue;
      item = { id: it.id, name: cleanName(it.name), lang: it.lang, at, size, h: it.h };
    }
    const cost = sizeOf(item);
    if (cost > left) continue;
    left -= cost;
    seen.add(item.id);
    list.push(item);
  }
  return list.length ? { list } : undefined;
}
const TEXT_LANGS_OK = new Set(['fcs', 'compat']);
/**
 * Share of the storage the saved scripts take, 0–100: of the slice (texts
 * inside it), or — `apart` — of TEXT_LIMITS.total (texts kept apart).
 */
export const usedPercent = (list, apart = false) =>
  Math.min(100, Math.round(apart ? (textBytes(list) / TEXT_LIMITS.total) * 100 : ((SLICE_FRAME + (list || []).reduce((s, x) => s + sizeOf(x), 0)) / SCRIPT_LIMITS.bytes) * 100));

/**
 * `list` with the script saved inside the slice: an existing id is replaced in
 * place, a new script (no id, or an unknown one) is appended under a fresh id.
 * Returns { list, id } or { why }: 'empty', 'long' (over the limit of its
 * language), 'big' (over TEXT_LIMITS.bytes), 'count' (too many scripts),
 * 'full' (the texts together do not fit).
 */
export function withScript(list, { id = null, name = '', source = '' } = {}, now = Date.now()) {
  const src = cleanSource(source);
  const bad = textProblem(src);
  if (bad) return { why: bad };
  const cur = Array.isArray(list) ? list : [];
  const at = cur.findIndex((x) => x.id === id);
  if (at < 0 && cur.length >= SCRIPT_LIMITS.scripts) return { why: 'count' };
  const item = { id: at >= 0 ? id : newScriptId(new Set(cur.map((x) => x.id))), name: cleanName(name), src, at: Math.floor(now) };
  const next = at >= 0 ? cur.map((x, i) => (i === at ? item : x)) : [...cur, item];
  const fit = normScripts({ list: next });
  if (!fit || fit.list.length !== next.length || !fit.list.some((x) => x.id === item.id && x.src === src)) return { why: 'full' };
  return { list: fit.list, id: item.id };
}

/**
 * `list` with the script saved apart: the same as withScript, but the text
 * goes to a record of the store and the list gets what the state keeps about
 * it. Returns { list, id, text } (text — the record: { id, src, lang, h, size,
 * at }) or { why }: 'empty', 'long', 'big', 'count', 'full' (all the texts
 * together would be over TEXT_LIMITS.total).
 */
export function withText(list, { id = null, name = '', source = '' } = {}, now = Date.now()) {
  const src = cleanSource(source);
  const bad = textProblem(src);
  if (bad) return { why: bad };
  const cur = Array.isArray(list) ? list : [];
  const at = cur.findIndex((x) => x.id === id);
  if (at < 0 && cur.length >= SCRIPT_LIMITS.scripts) return { why: 'count' };
  const text = textRecord(at >= 0 ? id : newScriptId(new Set(cur.map((x) => x.id))), src, Math.floor(now));
  const meta = { id: text.id, name: cleanName(name), lang: text.lang, at: text.at, size: text.size, h: text.h };
  const next = at >= 0 ? cur.map((x, i) => (i === at ? meta : x)) : [...cur, meta];
  if (textBytes(next) > TEXT_LIMITS.total) return { why: 'full' };
  const fit = normScripts({ list: next });
  if (!fit || fit.list.length !== next.length) return { why: 'full' };
  return { list: fit.list, id: text.id, text };
}

/**
 * The saved scripts that go with a shared chart: those whose ids are in `ids`
 * (the script indicators of the chart, in order), within
 * SCRIPT_LIMITS.shareBytes of JSON together. Returns { list, left }: `left` —
 * ids that are not saved or did not fit.
 */
export function sharedScripts(list, ids) {
  const out = [];
  const left = [];
  const seen = new Set();
  let room = SCRIPT_LIMITS.shareBytes - SLICE_FRAME;
  for (const id of Array.isArray(ids) ? ids : []) {
    if (seen.has(id)) continue;
    seen.add(id);
    const it = (Array.isArray(list) ? list : []).find((x) => x.id === id);
    // A text kept apart that is not here yet (loading, or on no device) cannot go with the link
    const item = it && typeof it.src === 'string' && it.src ? { id: it.id, name: it.name, src: it.src, at: it.at } : null;
    const cost = item ? sizeOf(item) : Infinity;
    if (cost > room) {
      left.push(id);
      continue;
    }
    room -= cost;
    out.push(item);
  }
  return { list: out, left };
}

/**
 * The user's scripts with the scripts of a shared chart taken in. A shared
 * script whose text the user already has is not added again; one whose id is
 * taken by another text gets a new id. Returns { list, rename, added,
 * skipped }: `rename` maps every shared id to the id it lives under now,
 * `skipped` — shared ids that did not fit (too many scripts or too much text).
 * The shared ones join as texts inside the slice; `srcOf(entry)` — the text of
 * an entry of `own` (one kept apart has it elsewhere), `apart` — the user's
 * texts are kept apart: then the room is TEXT_LIMITS.total, not the slice.
 */
export function mergeScripts(own, shared, now = Date.now(), { srcOf = (x) => x.src, apart = false } = {}) {
  let list = Array.isArray(own) ? own.slice() : [];
  const rename = new Map();
  const skipped = [];
  let added = 0;
  for (const it of normScripts({ list: shared })?.list || []) {
    const same = list.find((x) => srcOf(x) === it.src);
    if (same) {
      rename.set(it.id, same.id);
      continue;
    }
    const id = list.some((x) => x.id === it.id) ? newScriptId(new Set(list.map((x) => x.id))) : it.id;
    const next = [...list, { id, name: it.name, src: it.src, at: Math.floor(now) }];
    const fit = normScripts({ list: next });
    if (!fit || fit.list.length !== next.length || (apart && textBytes(next) > TEXT_LIMITS.total)) {
      skipped.push(it.id);
      continue;
    }
    list = fit.list;
    rename.set(it.id, id);
    added++;
  }
  return { list, rename, added, skipped };
}

/**
 * Indicators of a chart without the script indicators that cannot be drawn:
 * a script that is gone (`known(id)` is false) and everything over
 * SCRIPT_LIMITS.perChart. Returns the same array when nothing changes.
 */
export function pruneInds(inds, known) {
  if (!Array.isArray(inds)) return [];
  let mine = 0;
  const out = inds.filter((x) => {
    const id = scriptIdOf(x?.n);
    if (!id) return true;
    if (!known(id) || mine >= SCRIPT_LIMITS.perChart) return false;
    mine++;
    return true;
  });
  return out.length === inds.length ? inds : out;
}

/**
 * A color input of Pine Script is the number 0xRRGGBBAA (stored parameters are numbers): colorParamHex — its
 * '#rrggbb' for a color field, colorParamOf — the number of a picked '#rrggbb' with the transparency it had.
 */
const colorBits = (v) => Math.max(0, Math.min(0xffffffff, Math.round(Number(v) || 0))) >>> 0;
export const colorParamHex = (v) => `#${colorBits(v).toString(16).padStart(8, '0').slice(0, 6)}`;
export const colorParamOf = (hex, was) => (/^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) * 256 + (colorBits(was) & 255) : colorBits(was));
/** Values of the inputs in order: a stored number where there is one, the default elsewhere. */
export const paramsOf = (inputs, stored) => inputs.map((x, i) => (Array.isArray(stored) && typeof stored[i] === 'number' && Number.isFinite(stored[i]) ? stored[i] : x.default));
/**
 * Stored values after the script was edited: an input keeps its value by id,
 * a new input gets its default. [] when everything is at the defaults.
 */
export function remapParams(before, stored, after) {
  if (!Array.isArray(stored) || !stored.length) return [];
  const old = new Map(paramsOf(before || [], stored).map((v, i) => [before[i].id, v]));
  const next = after.map((x) => (old.has(x.id) ? Math.min(x.max ?? Infinity, Math.max(x.min ?? -Infinity, old.get(x.id))) : x.default));
  return next.every((v, i) => v === after[i].default) ? [] : next;
}

// ---------------------------------------------------------------- run result → engine indicator
const DASH = { dashed: [6, 4], dotted: [1, 3] };
/**
 * Result of script.run() as rows of an engine indicator, one object per bar:
 * p<k> — value of plot k, c<k> — its color on this bar (only when the color
 * depends on the bar), h<k> — the level of hline k, fa<k> / fb<k> — the two
 * sides of fill k, kh<k> / kl<k> — the high and the low of candles k of the
 * script (these four only keep the scale on what is drawn). A bar
 * without a value has no key.
 */
export function toRows(out, count) {
  const rows = Array.from({ length: count }, () => ({}));
  const put = (values, key) => {
    for (let i = 0; i < count; i++) {
      const v = values[i];
      if (typeof v === 'number' && Number.isFinite(v)) rows[i][key] = v;
    }
  };
  out.plots.forEach((p, k) => {
    const key = `p${k}`;
    const ck = `c${k}`;
    for (let i = 0; i < count; i++) {
      const v = p.values[i];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      rows[i][key] = v;
      if (p.colors && p.colors[i]) rows[i][ck] = p.colors[i];
    }
  });
  out.hlines.forEach((h, k) => {
    if (typeof h.value !== 'number' || !Number.isFinite(h.value)) return;
    for (let i = 0; i < count; i++) rows[i][`h${k}`] = h.value;
  });
  (out.fills || []).forEach((f, k) => {
    put(f.a, `fa${k}`);
    put(f.b, `fb${k}`);
  });
  // The candles of the script (plotcandle, plotbar) keep the scale on their highs and lows
  (out.candles || []).forEach((c, k) => {
    if (c.none) return;
    put(c.high, `kh${k}`);
    put(c.low, `kl${k}`);
  });
  return rows;
}
// Kinds of plots that are a line figure of the engine (the engine picks their default colors in this order)
const LINE_KINDS = new Set(['line', 'step', 'area']);
/** The engine's palette index of each plot without a color of its own: lines are counted, columns and circles are not. */
export function lineIndexOf(plots) {
  let m = 0;
  return plots.map((p) => (LINE_KINDS.has(p.type || 'line') ? m++ : -1));
}
/**
 * Engine figures for the outputs of a compiled script (known before the first
 * run): a line per plot() (a step line, an area's line, circles — by its type),
 * bars from zero per hist(), and a figure without a shape per hline() and per
 * side of a fill() — it only widens the scale, the level itself and the areas
 * are drawn by the indicator's `draw`.
 */
export function figuresOf(outputs) {
  const figs = outputs.plots.map((p, k) => {
    const key = `p${k}`;
    const title = p.title ? `${p.title}: ` : '';
    if (p.type === 'hist') {
      const fig = {
        key, title, type: 'bar', baseValue: typeof p.base === 'number' ? p.base : 0,
        styles: ({ data, defaultStyles }) => {
          const row = data.current || {};
          const bar = defaultStyles?.bars?.[0] || {};
          const color = row[`c${k}`] || p.color || (row[key] < (fig.baseValue || 0) ? bar.downColor : bar.upColor);
          return color ? { style: 'fill', color, borderColor: color } : { style: 'fill' };
        },
      };
      return fig;
    }
    if (p.type === 'circles') {
      return {
        key, title, type: 'circle',
        styles: ({ data }) => {
          const color = data.current?.[`c${k}`] || p.color;
          return color ? { style: 'fill', color, borderColor: color } : { style: 'fill' };
        },
      };
    }
    const fig = {
      key, title, type: 'line',
      styles: ({ data }) => {
        const st = { size: p.width || 1, style: DASH[p.style] ? 'dashed' : 'solid' };
        if (DASH[p.style]) st.dashedValue = DASH[p.style];
        const color = data.current?.[`c${k}`] || p.color;
        if (color) st.color = color;
        return st;
      },
    };
    // A step line: level to the next candle, then up or down to its value
    if (p.type === 'step') fig.attrs = ({ coordinate }) => (Number.isFinite(coordinate.next?.[key]) ? { coordinates: [{ x: coordinate.current.x, y: coordinate.current[key] }, { x: coordinate.next.x, y: coordinate.current[key] }, { x: coordinate.next.x, y: coordinate.next[key] }] } : undefined);
    return fig;
  });
  outputs.hlines.forEach((h, k) => figs.push({ key: `h${k}` }));
  (outputs.fills || []).forEach((f, k) => figs.push({ key: `fa${k}` }, { key: `fb${k}` }));
  (outputs.candles || []).forEach((c, k) => figs.push({ key: `kh${k}` }, { key: `kl${k}` }));
  return figs;
}
/** Decimals for the values of a script drawn in its own pane, by their size. */
export function precisionFor(maxAbs) {
  if (!(maxAbs > 0)) return 2;
  return maxAbs >= 10 ? 2 : maxAbs >= 1 ? 3 : maxAbs >= 0.01 ? 4 : maxAbs >= 0.0001 ? 6 : 8;
}
/** What the bars looked like at the last run: their number, the first one and the last candles (the ones a refresh may change). */
export function dataKey(bars, values) {
  const n = bars.length;
  let key = `${n}|${n ? bars[0].timestamp : ''}|${values.join(',')}`;
  for (let i = Math.max(0, n - 24); i < n; i++) {
    const b = bars[i];
    key += `|${b.timestamp},${b.open},${b.high},${b.low},${b.close},${b.volume}`;
  }
  return key;
}
/** What the bars of other symbols in run()'s options looked like: their number, the first and the last bar, or the state. */
export function feedStamp(options) {
  if (!options?.data) return '';
  let key = '';
  for (const [k, v] of Object.entries(options.data)) {
    key += Array.isArray(v) ? `|${k}:${v.length}:${v[0]?.timestamp}:${v[v.length - 1]?.timestamp}:${v[v.length - 1]?.close}` : `|${k}:${v ? v.error : 'wait'}`;
  }
  return key;
}
/**
 * Runs a compiled script and prepares everything the chart needs: { rows,
 * out, error, precision, big, extras, lineIndex }; `options` — run()'s third
 * argument (the bars of other symbols and intervals, script-data.js). `out` is the output as the
 * chart draws it (normOutput: the same for any engine with this interface),
 * `extras` — whether the indicator's `draw` has anything to paint.
 */
export function runScript(script, bars, values, options) {
  const raw = script.run(bars, values, options);
  if (!raw.ok) return { rows: [], out: raw, error: (script.ok ? raw.errors : script.errors)[0] || raw.errors[0], precision: 2, big: false, extras: false, lineIndex: [] };
  const out = normOutput(raw, bars.length);
  if (raw.strategy) out.strategy = raw.strategy;
  let maxAbs = 0;
  const widen = (v) => {
    if (typeof v === 'number' && Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
  };
  for (const p of out.plots) for (const v of p.values) widen(v);
  for (const h of out.hlines) widen(h.value);
  for (const f of out.fills) {
    for (const v of f.a) widen(v);
    for (const v of f.b) widen(v);
  }
  for (const c of out.candles) for (const v of c.high) widen(v);
  return { rows: toRows(out, bars.length), out, error: null, precision: precisionFor(maxAbs), big: maxAbs >= 1e6, extras: drawsExtras(out), lineIndex: lineIndexOf(out.plots) };
}
export { lowerBound };
/**
 * Draws what the engine's figures cannot (script-draw.js, drawOutput): levels
 * across the pane, marks, labels, areas, bar colors, drawing objects, tables.
 * `g` is a canvas 2D context.
 */
export const drawExtras = drawOutput;

// ---------------------------------------------------------------- errors
// Texts of the engine's errors (script.js, ERRORS) by code. Each phrase is the
// engine's English template, so it is translated like any other phrase of the
// module; a test keeps the two lists equal, code by code.
const errorPhrases = (T) => ({
  E_TOO_LONG: T('The script is longer than {max} characters'),
  E_CHAR: T('Unexpected character "{text}"'),
  E_OPERATOR_WORD: T('Use the words "and", "or", "not" instead of "{text}"'),
  E_STRING_OPEN: T('The text in quotes is not closed'),
  E_STRING_LONG: T('A text in quotes is longer than {max} characters'),
  E_NUMBER: T('Bad number "{text}"'),
  E_NAME_LONG: T('A name is longer than {max} characters'),
  E_UNEXPECTED: T('Unexpected "{text}"'),
  E_UNEXPECTED_END: T('The line ends too early'),
  E_CLOSE: T('Missing "{text}"'),
  E_ASSIGN_COMPARE: T('Use "==" to compare: "=" only gives a name to a value'),
  E_CHAIN_COMPARE: T('Comparisons cannot be chained: join them with "and"'),
  E_RESERVED: T('"{name}" is a reserved word and cannot be used as a name'),
  E_ASSIGN_BUILTIN: T('"{name}" is a built-in series and cannot be reassigned'),
  E_UNKNOWN_NAME: T('Unknown name "{name}"'),
  E_FUNCTION_VALUE: T('"{name}" is a function: call it with parentheses'),
  E_UNKNOWN_FUNCTION: T('Unknown function "{name}"'),
  E_NOT_FUNCTION: T('"{name}" is a value, not a function'),
  E_ARG_COUNT: T('{name}() takes at most {max} arguments'),
  E_ARG_MISSING: T('{name}() needs the argument "{arg}"'),
  E_ARG_UNKNOWN: T('{name}() has no argument "{arg}"'),
  E_ARG_TWICE: T('{name}(): the argument "{arg}" is given twice'),
  E_ARG_ORDER: T('Arguments without a name must come before the named ones'),
  E_ARG_NUMBER: T('{name}(): "{arg}" must be a number or a series'),
  E_ARG_SCALAR: T('{name}(): "{arg}" must be a single number, not a series'),
  E_ARG_LITERAL: T('{name}(): "{arg}" must be a number written in place'),
  E_ARG_BOOL: T('{name}(): "{arg}" must be true or false'),
  E_ARG_TEXT: T('{name}(): "{arg}" must be a text in quotes'),
  E_ARG_COLOR: T('{name}(): "{arg}" must be a color'),
  E_ARG_OPTION: T('{name}(): "{arg}" must be one of: {list}'),
  E_ARG_RANGE: T('{name}(): "{arg}" must be from {min} to {max}'),
  E_COLOR: T('Bad color "{text}": use "#rrggbb" or a color name'),
  E_NEED_NUMBER: T('A number or a series is expected here, not a text'),
  E_TERNARY_MIX: T('Both results of "? :" must be numbers, or both must be texts'),
  E_NO_VALUE: T('{name}() does not return a value'),
  E_NO_EFFECT: T('This line does nothing: give the result a name or plot it'),
  E_LENGTH: T('{name}(): the length must be from 1 to {max}'),
  E_OFFSET: T('The offset in [] must be a single number from 0 to {max}'),
  E_INPUT_RANGE: T('input(): the default value must be between min and max'),
  E_INPUT_STEP: T('input(): the step must be greater than zero'),
  E_ONCE: T('{name}() can be used only once'),
  E_NO_OUTPUT: T('The script draws nothing: add plot(), hist(), hline() or marker()'),
  E_NODES: T('The script is too large'),
  E_DEPTH: T('The formula is too deep or too long: split it into several lines'),
  E_VARS: T('Too many names: the limit is {max}'),
  E_INPUTS: T('Too many inputs: the limit is {max}'),
  E_PLOTS: T('Too many plots: the limit is {max}'),
  E_HLINES: T('Too many horizontal lines: the limit is {max}'),
  E_MARKERS: T('Too many marker sets: the limit is {max}'),
  E_BARS: T('Too many candles: the limit is {max}'),
  E_BUDGET: T('The script is too heavy for this number of candles'),
  E_NOT_COMPILED: T('The script has errors and cannot run'),
  E_STRATEGY_ONLY: T('"{name}" works only in a strategy: add strategy() to the script'),
  E_NO_ORDERS: T('The strategy places no orders: add long(), short() or exit()'),
  E_ORDERS: T('Too many order commands: the limit is {max}'),
  E_ORDER_PRICE: T('{name}(): give "limit" or "stop", not both'),
  E_ORDER_STATE: T('{name}(): "{arg}" cannot take a history function of the position state — only the state itself, arithmetic and [n]'),
  E_TRADES: T('The strategy makes more than {max} trades: test fewer candles'),
  E_LABEL_CALLS: T('Too many {name}() calls: the limit is {max}'),
  E_LABEL_TEXT: T('{name}(): the text is longer than {max} characters'),
  E_LABEL_VALUE: T('{name}(): the text asks for a value, but no value is given'),
  E_LABEL_OVERLAY: T('{name}() colors the candles: add overlay(true)'),
  E_DATA_LIMIT: T('A script may use at most {max} other symbols and intervals'),
  E_DATA_SYMBOL: T('{name}(): "{text}" is not a symbol'),
  E_DATA_INTERVAL: T('{name}(): "{text}" is not an interval: write 1min, 5min, 1h, 4h, 1d, 1w, 1mo or one of your own like 45min, 3h, 2d'),
  E_DATA_SAME: T('{name}(): give another symbol or another interval'),
  E_DATA_NESTED: T('{name}() cannot be used inside the formula of another {name}()'),
  E_DATA_STATE: T('{name}(): the formula cannot use the state of the position'),
  E_DATA_LOWER: T('{name}(): the interval {text} is shorter than the interval of the chart — use the same one or a longer one'),
  E_DATA_CHART: T('{name}(): the symbol and the interval of the chart are not known'),
  E_DATA_WAIT: T('Waiting for the data of {text}'),
  E_DATA_MISSING: T('There is no symbol {text}'),
  E_DATA_NO_INTERVAL: T('There are no bars of {text}'),
  E_DATA_FAILED: T('Could not load the data of {text}'),
  E_DATA_TOO_MANY: T('Too many other symbols and intervals on this chart: the limit is {max}'),
  E_ALERT_MANY: T('Too many alert() calls: the limit is {max}'),
  E_INTERNAL: T('Internal error'),
  // Pine Script compatible mode (compat/errors.js): the codes of its own; shared codes have the same texts
  E_VERSION: T('Pine Script version {version} is not supported: use version 5 or 6'),
  E_INDENT: T('Wrong indentation: a block is indented by 4 spaces or a tab more than its first line'),
  E_BLOCK: T('An indented block is expected here'),
  E_UNSUPPORTED: T('{name} is not supported yet'),
  E_NO_DRAW: T('The script draws nothing: add plot(), plotshape(), hline(), bgcolor() or another output'),
  E_UNDECLARED: T('The variable "{name}" is not declared: declare it with "=" before changing it with ":="'),
  E_REDECLARED: T('"{name}" is already declared in this block'),
  E_GLOBAL_ASSIGN: T('A function cannot change the global variable "{name}"'),
  E_RECURSION: T('{name}() calls itself: recursion is not allowed'),
  E_CALL_DEPTH: T('Functions call one another too deep: the limit is {max}'),
  E_LOCAL_OUTPUT: T('{name}() can be used only at the top level of the script, not inside a block or a function'),
  E_BREAK: T('"{text}" can be used only inside a loop'),
  E_TUPLE: T('The value has {count} parts, {want} names are given'),
  E_NOT_TUPLE: T('The value has only one part: use one name instead of [ ]'),
  E_UNKNOWN_TYPE: T('Unknown type "{name}"'),
  E_FIELD: T('"{name}" has no field "{field}"'),
  E_METHOD: T('Unknown method "{name}"'),
  E_ARG_TYPE: T('{name}(): "{arg}" has a wrong type'),
  E_CONST: T('{name}(): "{arg}" must be a constant written in place'),
  E_LOOP_COUNT: T('A loop runs more than {max} times'),
  E_INDEX: T('Index {index} is out of bounds: the size is {size}'),
  E_ITEMS: T('An array or a map cannot hold more than {max} elements'),
  E_NA_OBJECT: T('The object is na: it has no fields and no methods'),
  E_HISTORY: T('The value {back} bars back is not kept: the limit is {max}'),
  // request.security() and request.security_lower_tf() (compat/lib/request.js)
  E_REQ_INTERVAL: T('{name}(): "{text}" is not a time frame: write "1", "5", "15", "60", "240", "1D", "1W", "1M" or another one of the language'),
  E_REQ_HIGHER: T('{name}(): the time frame {text} is longer than the time frame of the chart and has no bars inside a candle'),
  E_REQ_SPREAD: T('{name}(): a spread of symbols ("{text}") is not supported: request each symbol on its own'),
  E_REQ_CALLS: T('A request is called more than {max} times on one bar'),
  E_SESSION: T('Bad session "{text}": write "HHMM-HHMM", several joined by commas, with ":days" after them if needed (1 — Sunday … 7 — Saturday)'),
  E_DATE: T('Bad date "{text}": write "2024-01-31", "2024-01-31T09:30+03:00" or "31 Jan 2024 09:30 +0300"'),
  E_MATRIX_SIZE: T('{name}(): the sizes do not fit — {a} and {b}'),
  E_MATRIX_SQUARE: T('{name}() needs a square matrix, this one is {a}'),
  E_EXIT_PRICE: T('{name}() needs a price to exit at: limit, stop, profit, loss or a trailing stop (trail_offset with trail_price or trail_points)'),
});
const phraseCache = new WeakMap();
/** Error codes the module has a text for, with the text in the language of `T`. */
export function errorTemplates(T) {
  if (!phraseCache.has(T)) phraseCache.set(T, errorPhrases(T));
  return phraseCache.get(T);
}
/** '{name}() is {x}' with the values of `args`; null when a value is missing. */
export function fillPhrase(template, args) {
  let ok = true;
  const text = String(template).replace(/\{([a-z]+)\}/g, (all, key) => {
    if (args && Object.hasOwn(args, key) && args[key] !== undefined && args[key] !== null) return String(args[key]);
    ok = false;
    return all;
  });
  return ok ? text : null;
}
/**
 * Text of an engine error in the language of `T`: the translated template of
 * its code with the error's own values. An unknown code or a missing value
 * falls back to the engine's English message. The result may contain names
 * and texts from the script — show it as text, never as markup.
 */
export function errorText(T, err) {
  const template = errorTemplates(T)[err?.code];
  return (template && fillPhrase(template, err.args)) || String(err?.message || err?.code || '');
}

// ---------------------------------------------------------------- examples and the cheat sheet
/** Ready-made scripts of the "Examples" list (the same texts as in docs/SCRIPT.md). */
export const EXAMPLES = {
  macd: `title("MACD")
macd = ema(close, input(12, "Fast")) - ema(close, input(26, "Slow"))
signal = ema(macd, input(9, "Signal"))
delta = macd - signal
plot(macd, "MACD", "blue")
plot(signal, "Signal", "orange")
hist(delta, "Histogram", color = delta >= 0 ? (delta > delta[1] ? "green" : "lime") : (delta < delta[1] ? "red" : "pink"))
hline(0)`,
  bollinger: `overlay(true)
title("Bollinger Bands")
len = input(20, "Length", 2, 500)
mult = input(2.0, "Deviation", 0.5, 10)
basis = sma(close, len)
dev = mult * stdev(close, len)
plot(basis, "Basis", "orange")
plot(basis + dev, "Upper", "blue")
plot(basis - dev, "Lower", "blue")`,
  cross: `overlay(true)
title("MA cross")
fast = ema(close, input(9, "Fast", 1, 500))
slow = ema(close, input(21, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red", 2)
marker(crossover(fast, slow), "up", "Buy", "green")
marker(crossunder(fast, slow), "down", "Sell", "red")`,
  rsi: `title("RSI")
len = input(14, "Length", 2, 200)
top = input(70, "Overbought", 50, 100)
bottom = input(30, "Oversold", 0, 50)
r = rsi(close, len)
plot(r, "RSI", color = r > top ? "red" : r < bottom ? "green" : "purple")
hline(top, "Overbought", "gray")
hline(bottom, "Oversold", "gray")
hline(50, style = "dotted")`,
  crossAlert: `overlay(true)
title("MA cross alerts")
fast = ema(close, input(9, "Fast", 1, 500))
slow = ema(close, input(21, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red", 2)
alert(crossover(fast, slow), "Fast EMA crossed above the slow one at {value}")
alert(crossunder(fast, slow), "Fast EMA crossed below the slow one at {value}")`,
  breakout: `overlay(true)
len = input(20, "Channel", 2, 500)
upper = highest(high, len)[1]
lower = lowest(low, len)[1]
busy = volume > 2 * sma(volume, len)
plot(upper, "Upper", "teal")
plot(lower, "Lower", "teal")
marker(close > upper and busy, "up", "Breakout")
marker(close < lower and busy, "down", "Breakdown")`,
  rsiLabels: `overlay(true)
title("RSI labels")
len = input(14, "Length", 2, 200)
top = input(70, "Overbought", 50, 100)
bottom = input(30, "Oversold", 0, 50)
r = rsi(close, len)
label(crossover(r, top), "RSI {}", r, color = "red", digits = 0)
label(crossunder(r, bottom), "RSI {}", r, position = "below", color = "green", digits = 0)
table(r, "RSI", color = r > top ? "red" : r < bottom ? "green" : "gray", digits = 1)`,
  maCloud: `overlay(true)
title("MA cloud")
fast = ema(close, input(20, "Fast", 1, 500))
slow = ema(close, input(50, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red")
fill(fast, slow, color = fast > slow ? "green" : "red", opacity = 20)`,
  trendBackground: `overlay(true)
title("Trend background")
trend = sma(close, input(50, "Trend", 2, 500))
big = input(3.0, "Big move, %", 0.5, 50)
move = roc(close, 1)
plot(trend, "Trend", "gray")
background(close > trend, "green", 8)
background(close < trend, "red", 8)
label(move >= big, "{+}%", move, color = "green", digits = 1, shape = "box")
label(move <= -big, "{+}%", move, position = "below", color = "red", digits = 1, shape = "box")`,
  relative: `title("Relative strength")
len = input(20, "Candles", 1, 500)
market = other(close, "SPY")
mine = roc(close, len)
theirs = roc(market, len)
hist(mine - theirs, "Ahead of the index, %", color = mine > theirs ? "green" : "red")
hline(0)`,
  daily: `overlay(true)
title("Daily levels")
len = input(20, "Days", 1, 500)
plot(other(sma(close, len), interval = "1d"), "Daily average", "orange", 2)
plot(other(high, interval = "1d"), "High of the last day", "green", style = "dashed")
plot(other(low, interval = "1d"), "Low of the last day", "red", style = "dashed")`,
  crossStrategy: `strategy(capital = 10000, size = 100, commission = 0.1)
title("MA cross strategy")
fast = ema(close, input(9, "Fast", 1, 500))
slow = ema(close, input(21, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red", 2)
long(crossover(fast, slow))
exit(crossunder(fast, slow))
exit(loss = input(5.0, "Stop, %", 0.5, 50))`,
  breakoutStrategy: `strategy(capital = 10000, size = 100, commission = 0.1)
title("Channel breakout")
entry = input(20, "Entry channel", 2, 500)
out = input(10, "Exit channel", 2, 500)
upper = highest(high, entry)
lower = lowest(low, out)
plot(upper, "Upper", "teal")
plot(lower, "Lower", "orange")
long(true, stop = upper)
exit(stop = lower)`,
  rsiStrategy: `overlay(false)
strategy(capital = 10000, size = 100, commission = 0.1)
title("RSI reversal")
len = input(14, "Length", 2, 200)
bottom = input(30, "Buy above", 1, 50)
top = input(70, "Sell below", 50, 99)
r = rsi(close, len)
plot(r, "RSI", "purple")
hline(bottom, "Buy", "green")
hline(top, "Sell", "red")
long(crossover(r, bottom))
exit(crossunder(r, top))
exit(loss = input(8.0, "Stop, %", 0.5, 50))`,
};
/** Keys of EXAMPLES that are strategies (the tester offers them when a chart has none). */
export const STRATEGY_EXAMPLES = ['crossStrategy', 'breakoutStrategy', 'rsiStrategy'];
/** Titles of the examples in the language of `T`, in the order of the list: [[key, title]]. */
export const exampleTitles = (T) => [
  ['macd', T('MACD with a histogram')],
  ['bollinger', T('Bollinger Bands')],
  ['cross', T('Moving average cross with marks')],
  ['rsi', T('RSI with levels')],
  ['crossAlert', T('Moving average cross with alerts')],
  ['breakout', T('Volume spikes on a price channel')],
  ['rsiLabels', T('Labels: RSI overbought and oversold')],
  ['maCloud', T('Cloud between moving averages')],
  ['trendBackground', T('Trend background and big moves')],
  ['relative', T('Relative strength to an index')],
  ['daily', T('Daily levels on an intraday chart')],
  ['crossStrategy', T('Strategy: moving average cross')],
  ['breakoutStrategy', T('Strategy: channel breakout')],
  ['rsiStrategy', T('Strategy: RSI reversal')],
];
/**
 * Texts of the examples a person reads on the chart and in the editor: the
 * titles, the names of inputs, lines and marks, the texts of alerts — the English
 * phrase and its translation by `T`. The examples are written in English
 * (EXAMPLES — the same texts as in docs/SCRIPT.md); exampleSource(key, T) puts
 * these phrases in the language of `T`. Colors, styles, symbols and intervals in
 * quotes are code and stay as they are — they are never in this list.
 */
export const examplePhrases = (T) => ({
  'Bollinger Bands': T('Bollinger Bands'), 'MA cross': T('MA cross'), 'MA cross alerts': T('MA cross alerts'), 'RSI labels': T('RSI labels'), 'MA cloud': T('MA cloud'),
  'Trend background': T('Trend background'), 'Relative strength': T('Relative strength'), 'Daily levels': T('Daily levels'), 'MA cross strategy': T('MA cross strategy'),
  'Channel breakout': T('Channel breakout'), 'RSI reversal': T('RSI reversal'), 'Fast': T('Fast'), 'Slow': T('Slow'), 'Signal': T('Signal'), 'Histogram': T('Histogram'),
  'Length': T('Length'), 'Deviation': T('Deviation'), 'Basis': T('Basis'), 'Upper': T('Upper'), 'Lower': T('Lower'), 'Buy': T('Buy'), 'Sell': T('Sell'), 'Overbought': T('Overbought'),
  'Oversold': T('Oversold'), 'Channel': T('Channel'), 'Breakout': T('Breakout'), 'Breakdown': T('Breakdown'), 'Trend': T('Trend'), 'Big move, %': T('Big move, %'),
  'Candles': T('Candles'), 'Ahead of the index, %': T('Ahead of the index, %'), 'Days': T('Days'), 'Daily average': T('Daily average'), 'High of the last day': T('High of the last day'),
  'Low of the last day': T('Low of the last day'), 'Stop, %': T('Stop, %'), 'Entry channel': T('Entry channel'), 'Exit channel': T('Exit channel'), 'Buy above': T('Buy above'),
  'Sell below': T('Sell below'), 'Fast EMA crossed above the slow one at {value}': T('Fast EMA crossed above the slow one at {value}'), 'Fast EMA crossed below the slow one at {value}': T('Fast EMA crossed below the slow one at {value}'),
});
/** The English phrases of examplePhrases. */
export const EXAMPLE_PHRASES = Object.keys(examplePhrases((s) => s));
// A translation goes into a script only as a plain text in quotes: no quotes,
// backslashes or line breaks, within the engine's limit, with the same {…}
// places as the English phrase (the alerts' {value}); otherwise the English one stays
const places = (s) => (s.match(/\{[^{}]*\}/g) || []).sort().join();
const quotable = (text, phrase) => typeof text === 'string' && text.trim() !== '' && text.length <= LIMITS.string && !/["\\\n\r]/.test(text) && places(text) === places(phrase);
/** `src` with every "phrase" of `words` ({ phrase: translation }) in quotes replaced by its translation. */
export function translateQuoted(src, words) {
  let out = String(src);
  for (const [phrase, text] of Object.entries(words || {})) {
    if (text !== phrase && quotable(text, phrase)) out = out.replaceAll(`"${phrase}"`, `"${text}"`);
  }
  return out;
}
// A translated example that would not compile is never shown: the English one is (checked once per text)
const exampleOk = new Map();
/** The example `key` with its titles and texts in the language of `T` ('' — no such example). */
export function exampleSource(key, T) {
  const src = Object.hasOwn(EXAMPLES, key) ? EXAMPLES[key] : '';
  const out = src && typeof T === 'function' ? translateQuoted(src, examplePhrases(T)) : src;
  if (out === src) return src;
  if (!exampleOk.has(out)) exampleOk.set(out, compile(out).ok);
  return exampleOk.get(out) ? out : src;
}
/** Characters the editor's field takes in the compatible mode (the engine's own limit, compat/errors.js). */
export const COMPAT_TEXT_MAX = TEXT_LIMITS.compat;
/** What a new Pine Script indicator starts from (the compatible mode, docs/COMPAT.md). */
export const COMPAT_STARTER = `//@version=6
indicator("My indicator", overlay = true)
len = input.int(20, "Length", minval = 1)
plot(ta.sma(close, len), "SMA", color.orange)`;
/** COMPAT_STARTER with the title and the input in the language of `T`: a plain text in quotes is the same in Pine Script. */
export const compatStarter = (T) => translateQuoted(COMPAT_STARTER, { 'My indicator': T('My indicator'), 'Length': T('Length') });
/**
 * The chart of a cell as the compatible engine reads it: the ticker and the
 * interval in the notation of the language ('15', '60', '1D', '1W', '1M', '30S').
 * The ref is "MARKET:TICKER" (the part before the colon is the prefix). `info` — the
 * symbol info of the datafeed: its `session` ({ tz, hours, extended }) gives the
 * engine the exchange's zone and trading hours (time(), session.*, hour…), its
 * `tick` (the price step) is syminfo.mintick, `lot` (the smallest quantity) —
 * syminfo.mincontract, `pointValue` — syminfo.pointvalue, `ccy` — syminfo.currency.
 */
export function chartInfo(st, info = null) {
  const ref = typeof st?.ref === 'string' ? st.ref : '';
  const colon = ref.indexOf(':');
  const ticker = (colon >= 0 ? ref.slice(colon + 1) : ref).slice(0, 40);
  const out = ticker ? { symbol: { ticker, tickerid: ref.slice(0, 60), root: ticker, prefix: colon > 0 ? ref.slice(0, colon).slice(0, 20) : '' } } : {};
  if (out.symbol && info && typeof info === 'object') {
    if (typeof info.tick === 'number' && info.tick > 0 && Number.isFinite(info.tick)) out.symbol.mintick = info.tick;
    if (typeof info.lot === 'number' && info.lot > 0 && Number.isFinite(info.lot)) out.symbol.mincontract = info.lot;
    if (typeof info.pointValue === 'number' && info.pointValue > 0 && Number.isFinite(info.pointValue)) out.symbol.pointvalue = info.pointValue;
    if (typeof info.ccy === 'string' && /^[A-Z]{3,5}$/.test(info.ccy)) out.symbol.currency = info.ccy;
  }
  // The library's own ids first ('15min', '1h', '1mo'), then the short ones ('15m', '1M')
  const own = parseTf(typeof st?.tf === 'string' ? st.tf : '');
  const m = own ? [own.id, String(own.n), { s: 's', min: 'm', h: 'h', d: 'd', w: 'w', mo: 'M' }[own.unit]] : /^(\d+)([smhdwM])$/.exec(typeof st?.tf === 'string' ? st.tf : '');
  if (m) {
    const n = Number(m[1]);
    out.interval = m[2] === 's' ? `${n}S` : m[2] === 'm' ? `${n}` : m[2] === 'h' ? `${n * 60}` : m[2] === 'd' ? `${n}D` : m[2] === 'w' ? `${n}W` : `${n}M`;
  }
  const ses = info?.session;
  if (ses && typeof ses === 'object' && typeof ses.tz === 'string') {
    out.session = { tz: ses.tz, ...(typeof ses.hours === 'string' ? { hours: ses.hours } : {}), ...(typeof ses.extended === 'string' ? { extended: ses.extended } : {}) };
    // Days the exchange does not trade and short days (compat/lib/time.js, "Holidays and short days")
    const off = Array.isArray(ses.off) ? ses.off.filter((d) => typeof d === 'string' && DAY_TEXT.test(d)).slice(0, SESSION_DAYS_MAX) : [];
    if (off.length) out.session.off = off;
    const early = ses.early && typeof ses.early === 'object' && !Array.isArray(ses.early) ? Object.entries(ses.early).filter(([d, t]) => DAY_TEXT.test(d) && typeof t === 'string' && HHMM.test(t)).slice(0, SESSION_DAYS_MAX) : [];
    if (early.length) out.session.early = Object.fromEntries(early);
  }
  return out;
}
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^\d{4}$/;
const SESSION_DAYS_MAX = 1000;
/** The language of a script for the editor: 'compat' (Pine Script) or 'formula' — only when the host turned the mode on. */
export const languageOf = (src, compatOn) => (compatOn && detectLanguage(src) === 'compat' ? 'compat' : 'formula');
/** What a new script starts from (the parameter is titled in English; starter(T) — in the user's language). */
export const STARTER = `overlay(true)
len = input(20, "Length", 1, 500)
plot(sma(close, len), "SMA", "orange")`;
/** What a new strategy starts from (the tester's "Write a strategy"). */
export const STRATEGY_STARTER = `strategy(capital = 10000, size = 100, commission = 0.1)
len = input(20, "Length", 1, 500)
average = sma(close, len)
plot(average, "SMA", "orange")
long(crossover(close, average))
exit(crossunder(close, average))`;
// The title of the starter's parameter in the user's language, as a text in
// quotes of the language: no line breaks, no quote of the same kind, within
// the engine's limit — otherwise the English one stays
const inputTitle = (title) => (typeof title === 'string' && title && title.length <= LIMITS.string && !/["\n\r]/.test(title) ? `"${title}"` : '"Length"');
/** STARTER with the parameter titled in the language of `T` (only new scripts start from it; saved texts are not touched). */
export const starter = (T) => STARTER.replace('"Length"', inputTitle(T('Length')));
/** STRATEGY_STARTER with the parameter titled in the language of `T`. */
export const strategyStarter = (T) => STRATEGY_STARTER.replace('"Length"', inputTitle(T('Length')));
const OPERATORS = ['+', '-', '*', '/', '%', '^', '==', '!=', '<', '<=', '>', '>=', 'and', 'or', 'not', 'c ? a : b', 'x[n]', 'na', 'true', 'false'];
/** Functions of the engine by group, in the order of the cheat sheet: [group, [{ name, args }]]. */
export function functionGroups() {
  const order = ['average', 'window', 'indicator', 'logic', 'math', 'data', 'setting', 'output', 'strategy'];
  const groups = new Map(order.map((g) => [g, []]));
  for (const f of FUNCTIONS) {
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group).push({ name: f.name, args: f.args });
  }
  return [...groups].filter(([, list]) => list.length);
}

const CSS = `
.fc-pop.fc-dialog.fc-scripts { top: 8px; transform: translateX(-50%); width: min(900px, calc(100% - 24px)); height: min(600px, calc(100% - 60px)); padding: 0; --fc-scripts-lh: 18px; }
.fc-scripts-h { display: flex; align-items: center; gap: 4px; flex: none; min-height: 40px; padding: 2px 4px 2px 12px; border-bottom: 1px solid var(--fc-line); }
.fc-scripts-h b { flex: 1 1 auto; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-scripts-b { display: flex; flex: 1 1 auto; min-height: 0; }
.fc-scripts-side { display: flex; flex-direction: column; flex: none; width: 240px; min-height: 0; padding: 6px; border-right: 1px solid var(--fc-line); overflow-y: auto; }
.fc-scripts-side > * { flex: none; }
.fc-scripts-side[hidden], .fc-scripts-params[hidden], .fc-scripts-btn[hidden], .fc-scripts-back { display: none; }
.fc-scripts-item b { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.fc-scripts-item span { flex: 1 0 auto; text-align: right; font-size: 11px; }
.fc-scripts-item.on { background: color-mix(in srgb, var(--fc-accent) 14%, transparent); }
.fc-app .fc-scripts-new { color: var(--fc-accent); font-weight: 600; }
.fc-scripts-empty, .fc-scripts-text { margin: 0; padding: 4px 8px; color: var(--fc-muted); font-size: 12px; line-height: 1.4; white-space: normal; }
.fc-scripts-room { margin-top: auto; padding: 8px 8px 2px; color: var(--fc-muted); font-size: 11px; }
.fc-scripts-ed { display: flex; flex-direction: column; gap: 6px; flex: 1 1 auto; min-width: 0; min-height: 0; padding: 8px; }
.fc-scripts-bar { display: flex; align-items: center; gap: 6px; flex: none; }
.fc-scripts-bar .fc-in { flex: 1 1 auto; min-width: 0; margin: 0; }
.fc-scripts-code { position: relative; display: flex; flex: 1 1 160px; min-height: 110px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-text) 4%, transparent); overflow: hidden; font: 12.5px/var(--fc-scripts-lh) ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; }
.fc-scripts-code:focus-within { border-color: var(--fc-accent); }
.fc-scripts-marks { position: absolute; left: 0; right: 0; top: 6px; pointer-events: none; }
.fc-scripts-mark { position: absolute; left: 0; right: 0; top: calc(var(--fc-scripts-i) * var(--fc-scripts-lh)); height: var(--fc-scripts-lh); background: color-mix(in srgb, var(--fc-down) 20%, transparent); box-shadow: inset 3px 0 0 var(--fc-down); }
.fc-scripts-gutter { flex: none; min-width: 36px; padding: 6px 6px 6px 8px; border-right: 1px solid var(--fc-line); color: var(--fc-muted); text-align: right; white-space: pre; overflow: hidden; user-select: none; }
.fc-scripts-src { flex: 1 1 auto; min-width: 0; margin: 0; padding: 6px 8px; border: 0; outline: 0; background: transparent; color: var(--fc-text); font: inherit; resize: none; white-space: pre; overflow: auto; tab-size: 2; }
.fc-app .fc-scripts-src:focus-visible { outline: 0; }
.fc-scripts-status { flex: none; max-height: 96px; min-height: 22px; overflow-y: auto; font-size: 12px; }
.fc-scripts-ok { padding: 3px 4px; color: var(--fc-up); }
.fc-scripts-warn { padding: 3px 4px; color: var(--fc-muted); }
.fc-scripts-log { display: grid; gap: 1px; padding: 3px 4px; border-top: 1px solid var(--fc-line); }
.fc-scripts-log > b { color: var(--fc-muted); font-weight: 600; }
.fc-scripts-log > div { display: flex; gap: 8px; }
.fc-scripts-log > div > span:first-child { flex: none; color: var(--fc-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.fc-scripts-log > div > span:last-child { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.fc-scripts-log .fc-scripts-log-warning > span:last-child { color: var(--fc-accent); }
.fc-scripts-log .fc-scripts-log-error > span:last-child { color: var(--fc-down); }
.fc-scripts-tip { position: absolute; z-index: 20; max-width: min(320px, calc(100% - 12px)); padding: 5px 8px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: var(--fc-bg); color: var(--fc-text); box-shadow: 0 6px 18px rgba(0, 0, 0, .3); font-size: 12px; line-height: 1.35; white-space: pre-line; overflow-wrap: anywhere; pointer-events: none; }
.fc-scripts-err { display: flex; gap: 8px; width: 100%; padding: 3px 4px; border: 0; border-radius: var(--fc-radius); background: none; text-align: left; }
.fc-scripts-err:hover { background: color-mix(in srgb, var(--fc-text) 8%, transparent); }
.fc-scripts-err b { flex: none; color: var(--fc-down); font-weight: 600; white-space: nowrap; }
.fc-scripts-err span { min-width: 0; overflow-wrap: anywhere; }
.fc-scripts-params { display: flex; flex-wrap: wrap; gap: 6px 12px; flex: none; align-items: center; max-height: 88px; overflow-y: auto; font-size: 12px; }
.fc-scripts-params > b { color: var(--fc-muted); font-weight: 600; }
.fc-scripts-param { display: inline-flex; align-items: center; gap: 6px; color: var(--fc-muted); }
.fc-scripts-param .fc-ip { width: 76px; }
.fc-scripts-param .fc-scripts-pick { width: auto; max-width: 160px; }
.fc-scripts-check { margin: 0; accent-color: var(--fc-accent); }
.fc-scripts-color { width: 34px; height: 22px; padding: 0 2px; margin: 0; border: 1px solid var(--fc-line); border-radius: 4px; background: var(--fc-bg); cursor: pointer; }
.fc-scripts-acts { display: flex; flex-wrap: wrap; gap: 6px; flex: none; align-items: center; }
.fc-scripts-btn { min-height: 32px; padding: 5px 12px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: none; color: var(--fc-text); white-space: nowrap; }
.fc-scripts-btn:hover { background: color-mix(in srgb, var(--fc-text) 8%, transparent); }
.fc-scripts-btn:disabled { opacity: 0.4; cursor: default; }
.fc-app .fc-scripts-main, .fc-app .fc-scripts-main:hover { border-color: var(--fc-accent); background: var(--fc-accent); color: #fff; font-weight: 600; }
.fc-scripts-main:hover { filter: brightness(1.1); }
.fc-scripts-note { flex: 1 1 auto; min-width: 0; color: var(--fc-muted); font-size: 12px; text-align: right; overflow-wrap: anywhere; }
.fc-scripts-note.bad { color: var(--fc-down); }
.fc-scripts-chips { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 8px 4px; }
.fc-app .fc-scripts-chip { padding: 2px 6px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: none; color: var(--fc-text); font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; white-space: nowrap; }
.fc-scripts-chip:hover { border-color: var(--fc-accent); }
.fc-scripts-sample { margin: 2px 8px 4px; padding: 6px 8px; border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-text) 5%, transparent); font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; white-space: pre; overflow-x: auto; }
.fc-scripts-link { display: block; margin: 6px 8px; color: var(--fc-accent); }
/* A narrow window (pinned to the right, or made narrow by its corner): a narrower list, and below 480 px
   one view at a time, as on a phone — the list or the editor, with the arrow back to the list */
.fc-pop.fc-dialog.fc-scripts { container: fc-scripts / inline-size; }
@container fc-scripts (max-width: 640px) {
  .fc-scripts-side { width: 190px; }
}
@container fc-scripts (max-width: 480px) {
  .fc-scripts-side { flex: 1 1 auto; width: auto; border-right: 0; }
  .fc-scripts-v-edit .fc-scripts-side, .fc-scripts-v-list .fc-scripts-ed { display: none; }
  .fc-scripts-back { display: inline-flex; }
  .fc-scripts-note { flex-basis: 100%; text-align: left; }
}
@media (max-width: 640px) {
  .fc-pop.fc-dialog.fc-scripts { position: fixed; left: 0; top: 0; z-index: 1001; transform: none; width: 100%; height: 100dvh; max-height: none; border: 0; border-radius: 0; --fc-scripts-lh: 22px; }
  .fc-scripts-side { flex: 1 1 auto; width: auto; border-right: 0; }
  .fc-scripts-v-edit .fc-scripts-side, .fc-scripts-v-list .fc-scripts-ed { display: none; }
  .fc-scripts-back { display: inline-flex; }
  .fc-scripts-bar { order: -2; }
  .fc-scripts-acts { order: -1; }
  .fc-scripts-code { font-size: 16px; }
  .fc-scripts-btn { padding: 5px 9px; }
  .fc-scripts-note { flex-basis: 100%; text-align: left; }
}`;

export default {
  name: 'scripts',
  order: 310,
  strings,
  css: CSS,
  state: { norm: normScripts, max: SCRIPT_STATE_MAX },
  setup(ctx) {
    const { T, C, ui } = ctx;
    const docsUrl = typeof ctx.config.docs === 'string' && /^https?:\/\//.test(ctx.config.docs) ? ctx.config.docs : DOCS_URL;
    const compatDocsUrl = typeof ctx.config.compatDocs === 'string' && /^https?:\/\//.test(ctx.config.compatDocs) ? ctx.config.compatDocs : COMPAT_DOCS_URL;
    // A question of the editor: in the window the editor is in — it may be a separate window of the browser (ui.openWindow, `popout`)
    const ask = (text) => (view?.box?.ownerDocument?.defaultView || globalThis).confirm(text);
    const txt = (tag, cls, text) => {
      const n = ui.el(tag, cls);
      n.textContent = String(text ?? '');
      return n;
    };
    // The field of one input() — in the editor under the text and in the settings window of the
    // indicator (`fields` of the registration): `commit(value)` gets the new value, a number either way.
    // A Pine Script input with a list (a text with options, a source, a number of a list) — a select of the choices;
    // a switch (input.bool, 0 or 1) — a box; a color (input.color) — a color field, its transparency stays as in the script
    function inputField(inp, current, commit) {
      const label = ui.el('label', 'fc-scripts-param');
      let now = current;
      const put = (v) => {
        now = v;
        commit(v);
      };
      let box;
      const list = Array.isArray(inp.choices) ? inp.choices.map((t, i) => [i, t]) : Array.isArray(inp.options) && inp.options.length ? inp.options.map((v) => [v, String(v)]) : null;
      if (inp.kind === 'color') {
        box = ui.el('input', 'fc-scripts-color');
        box.type = 'color';
        box.value = colorParamHex(current);
        box.addEventListener('change', () => put(colorParamOf(box.value, now)));
      } else if (list) {
        box = ui.el('select', 'fc-ip fc-scripts-pick');
        for (const [v, t] of list) {
          const o = ui.el('option');
          o.value = String(v);
          o.textContent = t;
          box.appendChild(o);
        }
        box.value = String(current);
        box.addEventListener('change', () => put(Number(box.value)));
      } else if (inp.kind === 'bool') {
        box = ui.el('input', 'fc-scripts-check');
        box.type = 'checkbox';
        box.checked = current !== 0;
        box.addEventListener('change', () => put(box.checked ? 1 : 0));
      } else {
        box = ui.el('input', 'fc-ip');
        box.type = 'number';
        if (inp.min !== null && inp.min !== undefined) box.min = String(inp.min);
        if (inp.max !== null && inp.max !== undefined) box.max = String(inp.max);
        box.step = inp.integer ? '1' : String(inp.step || 'any');
        box.value = String(current);
        box.addEventListener('change', () => {
          let v = Number(box.value);
          if (box.value === '' || !Number.isFinite(v)) v = inp.default;
          if (inp.integer) v = Math.round(v);
          v = Math.min(inp.max ?? Infinity, Math.max(inp.min ?? -Infinity, v));
          box.value = String(v);
          put(v);
        });
      }
      label.append(txt('span', '', inp.title || inp.id), box);
      return label;
    }
    const ICON = {
      fx: ui.icon('<path d="M8.5 4.2c-1.700-.3-2.600.6-2.600 2.300v6.800c0 1.600-.700 2.500-2.200 2.300M3.600 9h4.500"/><path d="M11 9.500l5.500 6M16.500 9.500l-5.500 6"/>'),
      help: ui.icon('<circle cx="10" cy="10" r="7"/><path d="M7.800 7.900a2.300 2.300 0 1 1 3.300 2.100c-.700.400-1.100.800-1.100 1.600"/>', ui.dot(10, 14.200)),
      close: ui.icon('<path d="M5 5l10 10M15 5L5 15"/>'),
      back: ui.icon('<path d="M12 4l-6 6 6 6"/>'),
    };

    // ------------------------------------------------------------ saved scripts and their indicators
    // ------------------------------------------------------------ where the texts are (script-texts.js)
    // The store of this browser: the host's own (option `texts`) or IndexedDB named after the
    // terminal's storage key — only when the terminal keeps its state in the browser itself.
    // A host's own `storage` (a shared chart: a copy that is written nowhere) gets no store:
    // its texts stay inside the slice, as they always were
    const hostTexts = ctx.config.texts && typeof ctx.config.texts.all === 'function' && typeof ctx.config.texts.put === 'function' && typeof ctx.config.texts.remove === 'function' ? ctx.config.texts : null;
    const ownState = Boolean(hostTexts) || (typeof ctx.storageKey === 'string' && Boolean(ctx.storageKey));
    const store0 = hostTexts || (ownState ? idbTexts(`${ctx.storageKey}-scripts`) : null);
    let local = null; // the store, once it answered
    let apart = false; // texts are kept apart from the state (local answered)
    let read = false; // the store was read: a text that is not there now is "not here", not "loading"
    let boot = null; // the start: reading the store of this browser
    // The host's backend (provider 'scripts'): only for a signed-in user and only in a terminal that keeps
    // its own state (not a copy); a browser whose store does not work still reads the texts from there
    const provider = ctx.provider('scripts');
    const remote = () => (ownState && ctx.signedIn() && provider && typeof provider.put === 'function' && typeof provider.list === 'function' && typeof provider.get === 'function' ? provider : null);
    // id → record { id, src, lang, h, size, at }: every text this page knows
    const texts = new Map();
    // ids whose text is nowhere — not in this browser, not in the account
    const gone = new Set();
    // id → 'wait' | 'ok' | 'refused': the copy in the account
    const synced = new Map();
    const slice = () => ctx.store.get()?.list || [];
    const srcOf = (it) => (inlineItem(it) ? it.src : texts.get(it.id)?.src ?? null);
    // An entry of the list with its text (null while it is not here): what the rest of the module reads
    const full = (it) => (inlineItem(it) ? it : { ...it, src: srcOf(it) });
    const list = () => slice().map(full);
    const byId = (id) => {
      const it = slice().find((x) => x.id === id);
      return it ? full(it) : null;
    };
    const langOf = (item) => item.lang || textLang(item.src || '');
    // id → { src, script }: a script is compiled once per text
    const compiled = new Map();
    // Pine Script (features: { scripts: { compat: true } }): its engine comes with import() at the first
    // script in that language; until it is here such a script waits, then the charts are drawn again
    const compatOn = ctx.config.compat === true;
    let compat = null;
    let compatWait = null;
    let recheck = null; // the editor's check, when the window is open
    const isCompat = (src) => languageOf(src, compatOn) === 'compat';
    // A script kept apart says its language before its text is here: the engine starts loading at once
    const isCompatItem = (item) => (typeof item.src === 'string' ? isCompat(item.src) : compatOn && item.lang === 'compat');
    const loadCompat = () => {
      if (!compatWait) {
        compatWait = import('../compat/index.js')
          .then((m) => {
            compat = m;
            for (const item of list()) {
              if (!isCompat(item.src)) continue;
              compiled.delete(item.id);
              register(item);
              for (const cell of liveWith(item.id)) ctx.applyIndicators(cell);
            }
            if (recheck) recheck();
          })
          .catch((e) => {
            compatWait = null;
            ctx.opts.onError?.(e, `feature ${ctx.name}`);
          });
      }
      return compatWait;
    };
    const engineLoading = () => {
      const err = { line: 1, col: 1, code: 'E_LOADING', message: T('The Pine Script engine is loading…'), args: {} };
      return { ok: false, loading: true, language: 'compat', errors: [err], inputs: [], meta: { overlay: false, title: '' }, outputs: { plots: [], hlines: [], markers: [] }, strategy: false, run: () => ({ ok: false, errors: [err], inputs: [], ops: 0, plots: [], hlines: [], markers: [] }) };
    };
    const compileAny = (src) => {
      if (!isCompat(src)) return compile(src);
      if (compat) return compat.compile(src);
      loadCompat();
      return engineLoading();
    };
    // A script whose text is not here: it waits for the store and the account (loading: true), or says
    // that the text is on no device — a pseudo result of compile() with the same shape
    const textMissing = (item) => {
      const lost = read && gone.has(item.id);
      const err = { line: 1, col: 1, code: lost ? 'E_TEXT_GONE' : 'E_TEXT_WAIT', message: lost ? T('The text of this script is not in this browser or in your account') : T('Loading the script…'), args: {} };
      return { ok: false, loading: !lost, missing: true, language: langOf(item) === 'compat' ? 'compat' : 'formula', errors: [err], inputs: [], meta: { overlay: false, title: '' }, outputs: { plots: [], hlines: [], markers: [] }, strategy: false, run: () => ({ ok: false, errors: [err], inputs: [], ops: 0, plots: [], hlines: [], markers: [] }) };
    };
    const compileOf = (item) => {
      if (typeof item.src !== 'string') return textMissing(item);
      const hit = compiled.get(item.id);
      if (hit && hit.src === item.src && !hit.script.loading) return hit.script;
      const script = compileAny(item.src);
      compiled.set(item.id, { src: item.src, script });
      return script;
    };
    // In the lists a script goes by the name it was saved under; on the chart — by its own title("…"), if it has one
    const titleOf = (item, script = compileOf(item)) => item.name || script.meta.title || T('My indicator');
    const legendOf = (item, script) => script.meta.title || item.name || T('My indicator');
    const errorLine = (err) => `${T('Line {line}, column {col}').replace('{line}', err.line).replace('{col}', err.col)}: ${errorText(T, err)}`;
    // engine indicator instance → its last run (for the legend and the marks)
    const runs = new WeakMap();
    let palette = null;
    const colors = () =>
      palette ||
      (palette = {
        up: ctx.theme.color('--fc-up', '#2ebd85'),
        down: ctx.theme.color('--fc-down', '#f6465d'),
        muted: ctx.theme.color('--fc-muted', '#8b949e'),
        text: ctx.theme.color('--fc-text', '#e6edf3'),
        accent: ctx.theme.color('--fc-accent', '#2f81f7'),
        line: ctx.theme.color('--fc-line', '#30363d'),
        bg: ctx.theme.bg?.() || ctx.theme.color('--fc-bg', '#161b22'),
        lineColors: ctx.theme.lineColors || [],
      });
    // Tables of several scripts in one corner of a pane stack instead of covering each other
    const tableStack = createTableStack();
    const chartIds = new WeakMap();
    const chartId = (chart) => {
      if (!chartIds.has(chart)) chartIds.set(chart, chartIds.size + 1 + Math.random());
      return chartIds.get(chart);
    };
    // Tooltips of drawing objects (label.new(…, tooltip = …)): the painter tells where such labels are on
    // this paint (env.tips), the pointer over one shows its text; a tap shows it too
    const tipLists = new Map(); // chart id | pane → { epoch, list } of the last paint of that pane
    let tipEpoch = 0;
    let tipFresh = false;
    const tipsFor = (key) => {
      if (!tipFresh) {
        tipFresh = true;
        tipEpoch++;
        queueMicrotask(() => (tipFresh = false));
      }
      let rec = tipLists.get(key);
      if (!rec || rec.epoch !== tipEpoch) tipLists.set(key, (rec = { epoch: tipEpoch, list: [] }));
      return rec.list;
    };
    let tipEl = null;
    const hideTip = () => {
      tipEl?.remove();
      tipEl = null;
    };
    const tipAt = (cell, e) => {
      const prefix = `${chartId(cell.chart)}|`;
      for (const [key, rec] of tipLists) {
        if (!rec.list.length || !key.startsWith(prefix)) continue;
        const rect = cell.chart.getDom?.(key.slice(prefix.length), 'main')?.getBoundingClientRect?.();
        if (!rect) continue;
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        // The label drawn last is on top
        for (let k = rec.list.length - 1; k >= 0; k--) {
          const h = rec.list[k];
          if (x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) return { h, rect };
        }
      }
      return null;
    };
    const showTip = (cell, { h, rect }) => {
      if (!tipEl) tipEl = ui.el('div', 'fc-scripts-tip');
      tipEl.textContent = h.text;
      if (tipEl.parentNode !== cell.box) cell.box.appendChild(tipEl);
      const box = cell.box.getBoundingClientRect();
      const w = tipEl.offsetWidth || 200;
      const hh = tipEl.offsetHeight || 24;
      const left = rect.left - box.left + (h.x0 + h.x1) / 2 - w / 2;
      const top = rect.top - box.top + h.y0 - hh - 6;
      tipEl.style.left = `${Math.max(6, Math.min(left, box.width - w - 6))}px`;
      tipEl.style.top = `${top >= 4 ? top : rect.top - box.top + h.y1 + 6}px`;
    };
    // The module may come after the charts (it loads on demand): the charts already there are bound too
    const tipBound = new WeakSet();
    const bindTips = (cell) => {
      const { holder } = cell;
      if (!holder?.addEventListener || tipBound.has(holder)) return;
      tipBound.add(holder);
      holder.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || e.buttons || !tipLists.size) return;
        const hit = tipAt(cell, e);
        if (hit) showTip(cell, hit);
        else hideTip();
      });
      holder.addEventListener('pointerleave', hideTip);
      holder.addEventListener('click', (e) => {
        const hit = tipLists.size ? tipAt(cell, e) : null;
        if (hit) showTip(cell, hit);
        else hideTip();
      });
    };
    ctx.on('cell:create', bindTips);
    ctx.cells().forEach(bindTips);
    ctx.on('cell:dispose', (cell) => {
      if (tipEl && tipEl.parentNode === cell.box) hideTip();
      const prefix = `${chartId(cell.chart)}|`;
      for (const key of [...tipLists.keys()]) if (key.startsWith(prefix)) tipLists.delete(key);
    });
    // The kinds of chart whose candles the engine paints (bar colors are painted over them)
    const CANDLE_KINDS = new Set(['candle', 'hollow', 'bars', 'heikin', 'renko', 'linebreak', 'range']);
    const candlesOf = (chart) => {
      const cell = ctx.cells().find((c) => c.chart === chart);
      if (cell && !CANDLE_KINDS.has(cell.st?.type || 'candle')) return null;
      const type = chart.getStyles?.()?.candle?.type;
      if (!['candle_solid', 'candle_stroke', 'candle_up_stroke', 'candle_down_stroke', 'ohlc'].includes(type)) return null;
      const space = chart.getBarSpace?.() || {};
      return { type, gapBar: space.gapBar || 1, halfGapBar: space.halfGapBar || 0 };
    };
    ctx.on('theme', () => {
      palette = null;
    });

    // ------------------------------------------------------------ other symbols and intervals (other())
    // One store for all the charts of the terminal (script-feeds.js): two scripts
    // or two charts that need the same symbol and interval share one series and
    // one set of requests. A chart is the "user" of the series its scripts read;
    // the open editor is one more user (EDITOR) — for the draft it checks
    const perChart = Math.max(1, Math.min(DATA_LIMITS.max, Math.floor(Number(ctx.config.series)) || DATA_LIMITS.perChart));
    const EDITOR = { editor: true };
    const refreshing = new Set();
    let refreshTimer = 0;
    const store = createFeedStore({
      fetchBars: (ref, tf, ask) => ctx.fetchBars(ref, tf, ask),
      symbolInfo: (ref) => ctx.symbolInfo(ref),
      symbolMissing: (ref) => Boolean(ctx.symbolMissing?.(ref)),
      planOf: (tf, tfs) => Boolean(ctx.intervals.planOf(tf, tfs)),
      onChange: (feed) => feed.users.forEach(refresh),
      onError: (e) => ctx.opts.onError?.(e, `feature ${ctx.name}`),
    });
    const chartOf = (cell) => ({ symbol: cell.st.ref, interval: cell.st.tf });
    const requestsOf = (script, values, cell) => (script?.ok && typeof script.requests === 'function' && cell ? script.requests(values, chartOf(cell)) || [] : []);
    const isSelf = (r, cell) => r.symbol === cell.st.ref && r.interval === cell.st.tf;
    // The script reads other series at all — even when on this chart it asks for none (an interval shorter
    // than the chart's is not asked for: the run says why). An engine that cannot tell without the values: requests()
    const needsData = (script, values, cell) => Boolean(script?.ok) && typeof script.requests === 'function' && (Array.isArray(script.requires) ? script.requires.length > 0 : requestsOf(script, values, cell).length > 0);
    // The other series all the scripts of a chart need, in the order of its indicators (and then
    // `extra` — the draft in the editor): the first `perChart` of them are loaded, the rest are refused
    function chartKeys(cell, extra = []) {
      const keys = [];
      const add = (list) => {
        for (const r of list) if (!isSelf(r, cell) && !keys.includes(r.key)) keys.push(r.key);
      };
      for (const x of cell.st.inds) {
        // A hidden indicator is not counted (the core gave it an empty calculation): it gets its own when shown again
        if (x.h === 1) continue;
        const item = byId(scriptIdOf(x.n));
        const script = item ? compileOf(item) : null;
        if (script?.ok) add(requestsOf(script, paramsOf(script.inputs, x.p), cell));
      }
      add(extra);
      return keys.slice(0, perChart);
    }
    /** The third argument of run() for a script on a chart: { symbol, interval, data }, or undefined when the script reads nothing else. */
    function dataFor(cell, script, values, bars, user = cell) {
      if (!cell || !needsData(script, values, cell)) return undefined;
      const reqs = requestsOf(script, values, cell);
      const allowed = chartKeys(cell, user === EDITOR ? reqs : []);
      const from = bars?.length ? bars[0].timestamp : Infinity;
      const data = {};
      for (const r of reqs) {
        if (isSelf(r, cell)) data[r.key] = bars;
        else if (!allowed.includes(r.key)) data[r.key] = { error: 'limit', max: perChart };
        else {
          const got = store.get(r.symbol, r.interval, { from, user });
          // A replay shows the past: only the bars complete by its moment (docs/FEATURES.md, "Bar replay")
          data[r.key] = Array.isArray(got) ? ctx.pipe('replay:bars', got, cell, r.interval) : got;
        }
      }
      return { ...chartOf(cell), data };
    }
    // Bars of a series came or changed: the scripts of its charts are calculated again (once for a burst)
    function refresh(user) {
      refreshing.add(user);
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = 0;
        const users = [...refreshing];
        refreshing.clear();
        for (const u of users) {
          if (u === EDITOR) view?.recheck();
          else if (ctx.cells().includes(u)) {
            bind(u);
            ctx.emit('scripts:data', { cell: u });
          }
        }
      }, 0);
    }
    // A script that reads other series needs to know its chart: the indicator of such a script gets
    // a calculation of its own on every chart. A new function each time — the engine counts again.
    // So does a Pine Script one: syminfo.* and timeframe.* of the language are those of its chart
    function bind(cell) {
      for (const x of cell.st.inds) {
        // A hidden indicator keeps the empty calculation the core gave it; shown again, the core re-creates
        // the indicators and 'cell:indicators' brings it here with its own
        if (x.h === 1) continue;
        const item = byId(scriptIdOf(x.n));
        const script = item ? compileOf(item) : null;
        if (script?.ok && (script.language === 'compat' || needsData(script, paramsOf(script.inputs, x.p), cell))) cell.chart.overrideIndicator({ name: x.n, calc: calcOf(item, cell) });
      }
    }
    // A Pine Script run knows its chart: syminfo.ticker and timeframe.* come from the cell (compat/index.js, run options)
    const withChart = (script, cell, options) => (script?.language === 'compat' && cell?.st ? { ...(options || {}), ...chartInfo(cell.st, cell.info) } : options);
    const waitRun = { rows: [], out: { plots: [], hlines: [], markers: [] }, error: { line: 1, col: 1, code: 'E_DATA_WAIT', message: '', args: { text: '' } }, precision: 2, big: false };
    // The rows of a script indicator for the engine; the run is kept for the legend and the marks.
    // The same bars, parameters and other series give the same rows: the engine asks again
    // whenever indicators are re-created, the answer is kept per data set (memo)
    function rowsOf(item, memo, bars, indicator, cell) {
      const script = compileOf(byId(item.id) || item);
      const overlay = Boolean(script.meta.overlay);
      const values = paramsOf(script.inputs, indicator.calcParams);
      // Not yet bound to a chart, and the script needs other series: it waits for its chart
      const loose = !cell && script.ok && typeof script.requests === 'function' && (script.requires === null || script.requires?.length > 0);
      const options = withChart(script, cell, cell ? dataFor(cell, script, values, bars) : undefined);
      const key = dataKey(bars, values) + feedStamp(options);
      let run = loose ? waitRun : memo.get(key);
      if (!run) {
        run = runScript(script, bars, values, options);
        memo.set(key, run);
        if (memo.size > 8) memo.delete(memo.keys().next().value);
      }
      runs.set(indicator, run);
      if (!overlay && !run.error) {
        indicator.precision = run.precision;
        indicator.shouldFormatBigNumber = run.big;
      }
      return run.rows;
    }
    const calcOf = (item, cell) => {
      const memo = new Map();
      return (bars, indicator) => rowsOf(item, memo, bars, indicator, cell);
    };
    const waiting = (run) => run?.error?.code === 'E_DATA_WAIT';
    // The text or the engine of a script is on its way: the legend says so instead of an error
    const coming = (run) => run?.error?.code === 'E_TEXT_WAIT' || run?.error?.code === 'E_LOADING';

    function register(item) {
      const script = compileOf(item);
      const title = legendOf(item, script);
      const overlay = Boolean(script.meta.overlay);
      const calc = calcOf(item, null);
      ctx.indicators.register({
        name: indicatorName(item.id),
        title: titleOf(item, script),
        label: titleOf(item, script),
        main: overlay,
        hidden: true,
        params: script.inputs.map((x) => x.default),
        settings: () => open({ id: item.id }),
        // The settings window of the indicator shows the inputs as fields, and "Code" opens the editor
        settingsTitle: T('Code'),
        fields: (cell, x, box) => {
          const now = byId(item.id);
          const script = now ? compileOf(now) : null;
          if (!script?.ok || !script.inputs.length) return;
          const values = paramsOf(script.inputs, x.p);
          script.inputs.forEach((inp, k) =>
            box.appendChild(
              inputField(inp, values[k], (v) => {
                values[k] = v;
                apply(item.id, cell, values.slice());
              })
            )
          );
        },
        template: {
          shortName: title,
          series: overlay ? 'price' : 'normal',
          shouldOhlc: overlay,
          figures: figuresOf(script.outputs),
          calc,
          draw: ({ ctx: g, chart, indicator, bounding, xAxis, yAxis }) => {
            const run = runs.get(indicator);
            if (!run || run.error || !run.extras) return false;
            // A small chart of a big layout gets dots instead of texts, a phone — smaller texts (script-draw.js, drawMode)
            const mode = drawMode(chart.getSize?.('candle_pane', 'main') || bounding, (globalThis.innerWidth || 1280) <= 640);
            const id = chartId(chart);
            drawOutput(g, {
              out: run.out, overlay, bars: chart.getDataList(), range: chart.getVisibleRange(), bounding, xAxis, yAxis, palette: colors(), font: ctx.theme.font,
              mode, lang: ctx.lang, lineIndex: run.lineIndex,
              candles: overlay && run.out.barColors ? candlesOf(chart) : null,
              stack: (corner, height) => tableStack(`${id}|${indicator.paneId}|${corner}`, height),
              tips: tipsFor(`${id}|${indicator.paneId}`),
            });
            return false;
          },
          // A script that cannot be calculated keeps its place and says why in the legend
          createTooltipDataSource: ({ indicator }) => {
            const run = runs.get(indicator);
            if (waiting(run)) return { name: `${title} — ${T('loading data…')}`, calcParamsText: '', legends: [] };
            if (coming(run)) return { name: `${title} — ${run.error.message}`, calcParamsText: '', legends: [] };
            if (run?.error?.code === 'E_TEXT_GONE') return { name: `${title} — ${T('error')}: ${run.error.message}`, calcParamsText: '', legends: [] };
            if (run?.error) return { name: `${title} — ${T('error')}: ${errorLine(run.error)}`, calcParamsText: '', legends: [] };
            // The numbers of color inputs (0xRRGGBBAA) are not shown among the parameters of the legend
            if (!script.inputs.some((x) => x.kind === 'color')) return {};
            const shown = paramsOf(script.inputs, indicator.calcParams).filter((v, k) => script.inputs[k].kind !== 'color');
            return { calcParamsText: shown.length ? `(${shown.join(',')})` : '' };
          },
        },
      });
    }
    const registerAll = () => {
      for (const id of [...compiled.keys()]) if (!byId(id)) compiled.delete(id);
      if (list().some((item) => isCompatItem(item))) loadCompat();
      for (const item of list()) register(item);
    };
    registerAll();

    // ------------------------------------------------------------ texts kept apart: arrival, moving, the account
    // Texts came (from the store of this browser or from the account) or turned out to be nowhere:
    // the scripts that use them are compiled and drawn again, the open editor shows them
    function textsChanged(ids) {
      const changed = new Set(ids);
      if (!changed.size) return;
      for (const id of changed) compiled.delete(id);
      for (const item of list()) {
        if (!changed.has(item.id)) continue;
        if (isCompatItem(item)) loadCompat();
        register(item);
        for (const cell of liveWith(item.id)) ctx.applyIndicators(cell);
      }
      view?.textsCame(changed);
      ctx.emit('scripts:change', list());
    }
    // Into the store of this browser; true when it took them
    const keepLocal = (records) => (local && records.length ? Promise.resolve().then(() => local.put(records)).then(() => true, () => false) : Promise.resolve(Boolean(local)));
    // Into the account (a signed-in user). The copy that failed for the network is sent once more
    // a little later and at the next start; one the backend refused stays in this browser
    // ('refused': the list says "only in this browser"). True when the account has all of them
    let retryTimer = 0;
    async function upload(records) {
      const api = remote();
      if (!api || !records.length) return !api;
      for (const r of records) synced.set(r.id, 'wait');
      view?.listChanged();
      let res;
      try {
        res = await api.put(records.map((r) => ({ id: r.id, src: r.src, at: r.at })));
      } catch {
        if (!retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = 0;
            const left = [...synced].filter(([, v]) => v === 'wait').map(([id]) => texts.get(id)).filter(Boolean);
            upload(left).catch(() => {});
          }, TEXTS_RETRY_MS);
        }
        return false;
      }
      const saved = new Set((Array.isArray(res?.saved) ? res.saved : []).map((x) => x?.id));
      const refused = new Set((Array.isArray(res?.refused) ? res.refused : []).map((x) => x?.id));
      for (const r of records) synced.set(r.id, saved.has(r.id) ? 'ok' : refused.has(r.id) ? 'refused' : 'wait');
      view?.listChanged();
      if (refused.size) view?.tell(T('The account has no room for this script: it is kept in this browser'), true);
      return records.every((r) => saved.has(r.id));
    }
    // Texts inside the slice (kept so before, a shared chart saved to the layout) move to the store:
    // first into this browser, then — a signed-in user — into the account; only after both took a
    // text does the slice drop it, so nothing is lost on the way. A text that does not fit stays inside
    let moving = null;
    function moveInline() {
      if (!apart) return Promise.resolve();
      moving ||= (async () => {
        const inline = slice().filter(inlineItem);
        if (!inline.length) return;
        let room = TEXT_LIMITS.total - textBytes(slice().filter((x) => !inlineItem(x)));
        const records = [];
        for (const it of inline) {
          const rec = textRecord(it.id, it.src, it.at || Date.now());
          if (textProblem(rec.src) || rec.size > room) continue;
          room -= rec.size;
          records.push(rec);
        }
        if (!records.length || !(await keepLocal(records))) return;
        for (const r of records) texts.set(r.id, r);
        if (remote() && !(await upload(records))) return;
        // The list may have changed meanwhile: only the entries that still hold the same text move
        const done = new Map(records.map((r) => [r.id, r]));
        let moved = 0;
        const next = slice().map((it) => {
          const r = inlineItem(it) ? done.get(it.id) : null;
          if (!r || r.src !== it.src) return it;
          moved++;
          return { id: it.id, name: it.name, lang: r.lang, at: it.at || r.at, size: r.size, h: r.h };
        });
        if (moved) ctx.store.set({ list: next });
      })().finally(() => {
        moving = null;
      });
      return moving;
    }
    // The texts the slice speaks of and this browser does not have (another device saved them) come
    // from the account; the ones only this browser has go there. A text that is nowhere is "gone".
    // Which copy is right: the one with the fingerprint the state speaks of; when no copy has it
    // (two devices saved one script at once) — the fresher of the two
    let fetchRetry = 0;
    async function fetchMissing() {
      const api = remote();
      const want = slice().filter((it) => !inlineItem(it));
      const theirs = new Map();
      if (api && want.length) {
        try {
          for (const r of await api.list()) if (r && typeof r.id === 'string') theirs.set(r.id, r);
        } catch {
          // No network to the account: what is here is drawn, the rest waits for one more try
          if (!fetchRetry)
            fetchRetry = setTimeout(() => {
              fetchRetry = -1;
              fetchMissing().catch(() => {});
            }, TEXTS_RETRY_MS);
          return;
        }
      }
      const ask = [];
      const send = [];
      for (const it of want) {
        const mine = texts.get(it.id);
        const t = theirs.get(it.id);
        if (mine && (mine.h === it.h || !t || (t.h !== it.h && !(Number(t.at) > mine.at)))) {
          if (!api) continue;
          if (t?.h === mine.h) synced.set(it.id, 'ok');
          else send.push(mine);
        } else if (t) ask.push(it.id);
      }
      const came = [];
      let failed = false;
      if (ask.length) {
        let got = [];
        try {
          got = await api.get(ask);
        } catch {
          failed = true;
        }
        const records = (Array.isArray(got) ? got : []).map(okRecord).filter((r) => r && ask.includes(r.id));
        for (const r of records) {
          texts.set(r.id, r);
          synced.set(r.id, 'ok');
          gone.delete(r.id);
          came.push(r.id);
        }
        if (records.length) keepLocal(records);
      }
      for (const it of slice()) {
        // A text the account has but the network did not bring is not "gone": it waits for the next start
        if (inlineItem(it) || texts.has(it.id) || gone.has(it.id) || (failed && ask.includes(it.id))) continue;
        gone.add(it.id);
        came.push(it.id);
      }
      textsChanged(came);
      if (send.length) upload(send).catch(() => {});
    }
    // Texts of this browser that no saved script points at any more (the state was replaced by a fresher
    // one from another device, a script deleted in another tab) — after a month
    const sweepLocal = (records) => {
      const keep = new Set(slice().map((x) => x.id));
      const old = records.filter((r) => !keep.has(r.id) && Date.now() - r.at > LOCAL_KEEP_MS).map((r) => r.id);
      if (local && old.length) local.remove(old).catch(() => {});
    };

    const entryOf = (st, id) => st.inds.find((x) => x.n === indicatorName(id)) || null;
    const liveWith = (id) => ctx.cells().filter((c) => entryOf(c.st, id));
    const everyCellState = () => ctx.state.tabs.flatMap((t) => t.cells);
    // Charts must not keep an indicator whose script is gone, nor more of them than the cap
    const prune = (cell) => {
      const next = pruneInds(cell.st.inds, (id) => Boolean(byId(id)));
      if (next !== cell.st.inds) cell.st.inds = next;
    };
    ctx.on('cell:load', prune);
    ctx.on('cell:indicators', prune);
    ctx.on('state:load', registerAll);
    // Other series: a chart that loads anew (another symbol or interval) asks for them again; a refresh
    // of its candles refreshes them; a chart that is gone uses nothing
    ctx.on('cell:indicators', bind);
    ctx.on('cell:load', (cell) => store.release(cell));
    ctx.on('cell:dispose', (cell) => store.release(cell));
    ctx.on('cell:data', (cell, { phase } = {}) => {
      if (phase === 'tick') store.tick(cell, { interval: cell.st.tf, live: ctx.pipe('poll', true, cell) !== false });
    });

    // ------------------------------------------------------------ strategies, for the tester module
    // What the tester needs to know about a chart: the strategies that stand on it, compiled, with their values
    const strategiesOn = (cell) =>
      (cell?.st?.inds || []).flatMap((x) => {
        const item = byId(scriptIdOf(x.n));
        const script = item ? compileOf(item) : null;
        if (!script?.ok || !script.strategy) return [];
        const values = paramsOf(script.inputs, x.p);
        return [{ id: item.id, title: legendOf(item, script), script, values, applied: justApplied.get(cell)?.has(item.id) || false, explain: (err) => errorLine(err), options: (bars) => withChart(script, cell, dataFor(cell, script, values, bars)) }];
      });
    // cell → ids of the strategies the user put on it in this session (a restored chart has none):
    // the tester opens its report for these
    const justApplied = new WeakMap();
    ctx.filter('scripts:strategies', (found, cell) => [...(Array.isArray(found) ? found : []), ...strategiesOn(cell)]);
    // ------------------------------------------------------------ alerts on scripts, for the alerts module
    // An alert on a script keeps a copy of its text, its language and its values: here is what it is made from
    // options(bars) — the rest of the run options on this chart, as the server gives them: the chart
    // (for Pine Script: syminfo.*, the interval, the exchange's hours) and the bars of other symbols the script reads
    const alertEntry = (item, values = null, cell = null) => {
      const script = compileOf(item);
      const vals = values || paramsOf(script.inputs, []);
      // lang — the language of the text: the server counts an alert with the engine of its language
      return script.ok ? { id: item.id, name: indicatorName(item.id), lang: langOf(item), title: legendOf(item, script), src: item.src, script, values: vals, explain: (err) => errorLine(err), ...(cell ? { options: (bars) => withChart(script, cell, dataFor(cell, script, vals, bars)) } : {}) } : null;
    };
    ctx.filter('scripts:alertable', (found, cell) => [
      ...(Array.isArray(found) ? found : []),
      ...(cell?.st?.inds || []).flatMap((x) => {
        const item = byId(scriptIdOf(x.n));
        const got = item ? alertEntry(item, paramsOf(compileOf(item).inputs, x.p), cell) : null;
        return got ? [got] : [];
      }),
    ]);
    ctx.filter('scripts:item', (found, id) => {
      const item = typeof id === 'string' ? byId(id) : null;
      return item ? alertEntry(item) || found : found;
    });
    // The tester is a module that loads on demand: this event is what it wakes up on
    const announce = (cell) => {
      if (strategiesOn(cell).length) ctx.emit('scripts:strategy', cell);
    };
    ctx.on('cell:indicators', announce);

    // ------------------------------------------------------------ a shared chart
    // The link carries the texts of the scripts that stand on the chart; one
    // that does not fit is left out together with its indicator, and the user is told
    // A shared tab (payload.tab): the scripts of every chart of it, the active chart's first
    const tabOf = (payload) => (Array.isArray(payload?.tab?.cells) ? payload.tab.cells : []);
    const indsOf = (c) => (Array.isArray(c?.inds) ? c.inds : []);
    ctx.filter('share:payload', (payload) => {
      const inds = indsOf(payload?.cell);
      const ids = [...inds, ...tabOf(payload).flatMap(indsOf)].map((x) => scriptIdOf(x?.n)).filter(Boolean);
      if (!ids.length) return undefined;
      const got = sharedScripts(list(), ids);
      const left = new Set(got.left);
      const keep = (c) => (c && typeof c === 'object' ? { ...c, inds: indsOf(c).filter((x) => !left.has(scriptIdOf(x?.n))) } : c);
      const next = { ...payload, cell: keep(payload.cell) };
      if (payload.tab && left.size) next.tab = { ...payload.tab, cells: tabOf(payload).map(keep) };
      if (got.list.length) next.x = { ...payload.x, [ctx.name]: { list: got.list } };
      if (got.left.some((id) => byId(id)?.src)) next.notes = [...(Array.isArray(payload.notes) ? payload.notes : []), T('An indicator of yours is too long for a link and was left out.')];
      return next;
    });
    // A link is not made before the texts of this browser are read: a script on the chart would be left out of it
    ctx.filter('share:wait', (waits) => (read || !boot ? undefined : [...(Array.isArray(waits) ? waits : []), boot.then(() => {}, () => {})]));
    // The chart is added to the user's own layout: its scripts join "My
    // indicators" (no duplicates) and its indicators point at the ids they live under here
    ctx.filter('share:accept', (payload) => {
      // The shared texts join inside the slice and then move to the store like any text kept there
      const got = mergeScripts(slice(), payload?.x?.[ctx.name]?.list, Date.now(), { srcOf, apart });
      if (!got.rename.size && !got.skipped.length) return undefined;
      if (got.added) {
        ctx.store.set({ list: got.list });
        registerAll();
        ctx.emit('scripts:change', list().map((x) => ({ ...x })));
        moveInline().catch(() => {});
      }
      const renamed = (c) =>
        c && typeof c === 'object'
          ? {
              ...c,
              inds: indsOf(c).map((x) => {
                const id = scriptIdOf(x?.n);
                return id && got.rename.has(id) && got.rename.get(id) !== id ? { ...x, n: indicatorName(got.rename.get(id)) } : x;
              }),
            }
          : c;
      return { ...payload, cell: renamed(payload.cell), ...(payload.tab ? { tab: { ...payload.tab, cells: tabOf(payload).map(renamed) } } : {}) };
    });

    /** Saves a script (a new one without `id`) and redraws the charts that show it. */
    function save({ id = null, name = '', source = '' } = {}) {
      const old = id ? byId(id) : null;
      const before = old ? compileOf(old) : null;
      // Kept apart: the text is a record of the store, the slice gets what it needs to know about it
      const res = (apart ? withText : withScript)(slice(), { id: old ? id : null, name, source });
      if (!res.list) return res;
      if (res.text) {
        texts.set(res.id, res.text);
        gone.delete(res.id);
      }
      ctx.store.set({ list: res.list });
      if (res.text) {
        const rec = res.text;
        keepLocal([rec]).then((ok) => {
          if (ok || remote()) return;
          // The store of this browser refused (full disk, closed meanwhile) and there is no account: the
          // text goes back inside the slice if it fits there, so it is not lost with the page
          const back = slice().map((x) => (x.id === rec.id && !inlineItem(x) && x.h === rec.h ? { id: x.id, name: x.name, src: rec.src, at: x.at } : x));
          const fit = normScripts({ list: back });
          if (fit && fit.list.length === back.length && fit.list.some((x) => x.id === rec.id && x.src === rec.src)) ctx.store.set(fit);
          else view?.tell(T('This browser did not keep the script: it will be lost when the page is closed'), true);
        });
        upload([rec]).catch(() => {});
      }
      const item = byId(res.id);
      register(item);
      if (old) {
        // The script may have moved between the price chart and a pane of its own,
        // and its inputs may have changed: stored values follow the inputs by id
        const script = compileOf(item);
        for (const st of everyCellState()) {
          const x = entryOf(st, res.id);
          if (!x) continue;
          x.main = Boolean(script.meta.overlay);
          x.p = remapParams(before.inputs, x.p, script.inputs);
        }
        ctx.save();
        for (const cell of liveWith(res.id)) ctx.applyIndicators(cell);
      }
      ctx.emit('scripts:change', list());
      return { id: res.id };
    }
    /** Puts a saved script on a chart (the active one by default). Returns { ok } or { why }. */
    function apply(id, cell = ctx.active(), values = null) {
      const item = byId(id);
      if (!item || !cell) return { why: 'unknown' };
      const script = compileOf(item);
      if (!script.ok) return { why: 'errors' };
      let x = entryOf(cell.st, id);
      if (!x) {
        if (cell.st.inds.filter((y) => scriptIdOf(y.n)).length >= SCRIPT_LIMITS.perChart) return { why: 'perChart' };
        if (cell.st.inds.length >= C.LIMITS.inds) return { why: 'inds' };
        x = { n: indicatorName(id), p: values ? remapParams(script.inputs, values, script.inputs) : [], main: Boolean(script.meta.overlay) };
        cell.st.inds.push(x);
        if (script.strategy) justApplied.set(cell, (justApplied.get(cell) || new Set()).add(id));
        ctx.save();
        ctx.applyIndicators(cell);
        ctx.emit('scripts:apply', { id, cell, on: true });
        return { ok: true };
      }
      // Already there: only the parameters change, the pane keeps its place and size
      if (values) {
        x.p = remapParams(script.inputs, values, script.inputs);
        ctx.save();
        cell.chart.overrideIndicator({ name: x.n, calcParams: paramsOf(script.inputs, x.p) });
        ctx.emit('scripts:apply', { id, cell, on: true });
      }
      return { ok: true };
    }
    function unapply(id, cell = ctx.active()) {
      if (!cell || !entryOf(cell.st, id)) return false;
      cell.st.inds = cell.st.inds.filter((x) => x.n !== indicatorName(id));
      ctx.save();
      ctx.applyIndicators(cell);
      ctx.emit('scripts:apply', { id, cell, on: false });
      return true;
    }
    ctx.filter('scripts:params', (done, ask) => (ask && byId(ask.id) && ask.cell && entryOf(ask.cell.st, ask.id) && Array.isArray(ask.values) ? apply(ask.id, ask.cell, ask.values) : done));
    /** Deletes a script and takes its indicator off every chart of every tab. */
    function remove(id) {
      if (!byId(id)) return false;
      const live = liveWith(id);
      for (const st of everyCellState()) st.inds = st.inds.filter((x) => x.n !== indicatorName(id));
      const rest = slice().filter((x) => x.id !== id);
      ctx.store.set(rest.length ? { list: rest } : undefined);
      compiled.delete(id);
      texts.delete(id);
      gone.delete(id);
      synced.delete(id);
      // The copies in this browser and in the account go too (a failed removal is only a stale copy:
      // nothing points at it, the backend clears such copies itself)
      if (local) Promise.resolve().then(() => local.remove([id])).catch(() => {});
      const api = remote();
      if (api && typeof api.remove === 'function') Promise.resolve().then(() => api.remove([id])).catch(() => {});
      for (const cell of live) ctx.applyIndicators(cell);
      ctx.emit('scripts:change', list());
      return true;
    }

    // ------------------------------------------------------------ the group in the Indicators dialog
    ctx.on('indicators:list', (box, { cell, query, refresh }) => {
      const group = ui.el('div', 'fc-scripts-group');
      const items = list().filter((item) => !query || titleOf(item).toLowerCase().includes(query));
      if (query && !items.length) return;
      group.appendChild(txt('div', 'fc-hint', T('My indicators')));
      for (const item of items) {
        const script = compileOf(item);
        const b = ui.btn('fc-ri fc-scripts-item', '');
        b.append(txt('b', '', titleOf(item, script)), txt('span', '', !script.ok ? T('has errors') : entryOf(cell.st, item.id) ? T('on the chart') : ''));
        b.addEventListener('click', () => {
          if (!script.ok) return open({ id: item.id });
          if (!entryOf(cell.st, item.id)) apply(item.id, cell);
          return refresh();
        });
        group.appendChild(b);
      }
      if (!query) {
        const more = ui.btn('fc-ri fc-scripts-item fc-scripts-new', '');
        more.appendChild(txt('b', '', T('Write your own indicator…')));
        more.addEventListener('click', () => open());
        group.appendChild(more);
      }
      box.insertBefore(group, box.firstChild);
    });

    // ------------------------------------------------------------ the editor window
    // The text being edited survives closing the window (Esc, a click outside)
    let draft = null; // { id, example, name, src, base: { name, src } | null, vals: { inputId: value } }
    let view = null; // elements of the open window
    const EXAMPLE_LIST = exampleTitles(T);
    // A new script and a new strategy start with the parameter titled in the user's language
    const STARTER_SRC = starter(T);
    const STRATEGY_SRC = strategyStarter(T);
    const COMPAT_SRC = compatStarter(T);
    const GROUP_TITLES = { average: T('Averages'), window: T('Windows and history'), indicator: T('Ready-made indicators'), logic: T('Conditions'), math: T('Math'), data: T('Other symbols and intervals'), setting: T('Settings'), output: T('Output'), strategy: T('Strategy') };
    // The examples speak the user's language (titles, inputs, lines, alert texts — exampleSource);
    // those that compare with an index use the host's one (option `index`): the symbol is the datafeed's own
    const exampleIndex = okSymbol(ctx.config.index) ? ctx.config.index : null;
    const exampleOf = (key) => (exampleIndex ? exampleSource(key, T).replaceAll('"SPY"', `"${exampleIndex}"`) : exampleSource(key, T));
    // dirty — there is something to save; unsaved — the user typed something that would be lost
    const dirty = () => Boolean(draft) && (!draft.base || draft.base.src !== draft.src || draft.base.name !== draft.name);
    const unsaved = () => dirty() && Boolean(draft.touched) && Boolean(draft.src.trim());
    // A script whose text is not here yet (or is nowhere) opens read-only, with the reason in the status line
    const draftOf = (item) =>
      typeof item.src === 'string'
        ? { id: item.id, example: '', name: item.name, src: item.src, base: { name: item.name, src: item.src }, vals: {}, touched: false }
        : { id: item.id, example: '', name: item.name, src: '', base: { name: item.name, src: '' }, vals: {}, touched: false, pending: true };
    const freshDraft = (src = STARTER_SRC, name = '', example = '') => ({ id: null, example, name, src, base: null, vals: {}, touched: false });
    const valuesOf = (script) => script.inputs.map((x) => (Object.hasOwn(draft.vals, x.id) ? draft.vals[x.id] : x.default));
    // Values of the inputs on the active chart, by input id
    const loadVals = () => {
      draft.vals = {};
      const item = draft.id ? byId(draft.id) : null;
      const x = item && ctx.active() ? entryOf(ctx.active().st, draft.id) : null;
      if (!x) return;
      const inputs = compileOf(item).inputs;
      paramsOf(inputs, x.p).forEach((v, i) => {
        draft.vals[inputs[i].id] = v;
      });
    };

    function open({ id = null, example = '', fresh = false, strategy = false, compat = false } = {}) {
      const want = id && byId(id) ? draftOf(byId(id)) : example && EXAMPLES[example] ? freshDraft(exampleOf(example), EXAMPLE_LIST.find((e) => e[0] === example)[1], example) : strategy ? freshDraft(STRATEGY_SRC) : compat && compatOn ? freshDraft(COMPAT_SRC) : fresh || compat ? freshDraft() : null;
      // The script of the draft was deleted meanwhile (another device): the text stays as a new one
      if (draft?.id && !byId(draft.id)) draft = { ...draft, id: null, base: null };
      // Unsaved typing is kept: for the same script silently, for another one — unless the user agrees to drop it
      const same = Boolean(want && draft && draft.id && draft.id === want.id);
      if (want && (!draft || !unsaved() || (!same && ask(T('Discard unsaved changes?'))))) draft = want;
      const first = !draft;
      if (!draft) draft = list().length ? draftOf(list()[0]) : freshDraft();
      loadVals();
      // A window, not a popup: it stays open while the chart is in use — "Apply to chart" and the
      // chart are seen side by side; moved by its header, resized by its corner, the place is kept
      // (ui.openWindow). On a phone — the whole screen, as before
      // "Pin to the right" (`dock`): the editor becomes a column beside the charts, the charts narrow
      const pop = ui.openWindow('scripts', 'fc-scripts', (box) => build(box), {
        handle: '.fc-scripts-h',
        dock: true,
        // "Expand" — over the whole browser window; "Open in a separate window" — the code on a second monitor
        expand: true,
        popout: true,
        onClose: () => {
          view?.dispose();
          view = null;
        },
      });
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', T('My indicators'));
      // On a phone the window opens on the list unless a script was asked for or is being edited
      setView(first || (!want && !unsaved()) ? 'list' : 'edit');
      view.fit();
      return pop;
    }

    function setView(name) {
      if (!view) return;
      view.box.classList.toggle('fc-scripts-v-list', name !== 'edit');
      view.box.classList.toggle('fc-scripts-v-edit', name === 'edit');
    }

    function build(box) {
      const head = ui.el('div', 'fc-scripts-h');
      const helpBtn = ui.btn('fc-ib', ICON.help, T('Cheat sheet'));
      const closeBtn = ui.btn('fc-ib', ICON.close, T('Close'));
      head.append(txt('b', '', T('My indicators')), helpBtn, closeBtn);
      const body = ui.el('div', 'fc-scripts-b');
      const side = ui.el('div', 'fc-scripts-side');
      const helpBox = ui.el('div', 'fc-scripts-side fc-scripts-help');
      helpBox.hidden = true;
      const ed = ui.el('div', 'fc-scripts-ed');
      body.append(side, helpBox, ed);
      box.append(head, body);

      const bar = ui.el('div', 'fc-scripts-bar');
      const backBtn = ui.btn('fc-ib fc-scripts-back', ICON.back, T('To the list'));
      const nameIn = ui.el('input', 'fc-in');
      nameIn.type = 'text';
      nameIn.maxLength = SCRIPT_LIMITS.name;
      nameIn.placeholder = T('Indicator name');
      nameIn.setAttribute('aria-label', T('Indicator name'));
      bar.append(backBtn, nameIn);

      const code = ui.el('div', 'fc-scripts-code');
      const marks = ui.el('div', 'fc-scripts-marks');
      const gutter = ui.el('div', 'fc-scripts-gutter');
      const nums = ui.el('div', 'fc-scripts-nums');
      gutter.setAttribute('aria-hidden', 'true');
      gutter.appendChild(nums);
      const ta = ui.el('textarea', 'fc-scripts-src');
      ta.spellcheck = false;
      // A pasted Pine Script is not cut by the field: a text longer than what is kept is refused on saving, with the reason
      ta.maxLength = compatOn ? COMPAT_TEXT_MAX : SCRIPT_LIMITS.source;
      for (const [k, v] of [['wrap', 'off'], ['autocomplete', 'off'], ['autocapitalize', 'off'], ['autocorrect', 'off'], ['aria-label', T('Formulas of the indicator')]]) ta.setAttribute(k, v);
      code.append(marks, gutter, ta);

      const status = ui.el('div', 'fc-scripts-status');
      status.setAttribute('aria-live', 'polite');
      const params = ui.el('div', 'fc-scripts-params');
      const acts = ui.el('div', 'fc-scripts-acts');
      const applyBtn = txt('button', 'fc-scripts-btn fc-scripts-main', T('Apply to chart'));
      const saveBtn = txt('button', 'fc-scripts-btn', T('Save'));
      const copyBtn = txt('button', 'fc-scripts-btn', T('Copy'));
      const delBtn = txt('button', 'fc-scripts-btn', T('Delete'));
      for (const b of [applyBtn, saveBtn, copyBtn, delBtn]) b.type = 'button';
      const note = ui.el('span', 'fc-scripts-note');
      acts.append(applyBtn, saveBtn, copyBtn, delBtn, note);
      ed.append(bar, code, status, params, acts);

      let timer = 0;
      let noteTimer = 0;
      let script = null; // the draft compiled
      let failed = false; // the draft does not compile or does not run on the active chart
      const onChart = () => Boolean(draft.id && ctx.active() && entryOf(ctx.active().st, draft.id));
      const say = (text, bad = false) => {
        clearTimeout(noteTimer);
        note.textContent = text;
        note.classList.toggle('bad', bad);
        if (text) noteTimer = setTimeout(() => say(''), 5000);
      };
      const WHY = {
        empty: () => T('The script is empty'),
        long: () => T('The script is longer than {max} characters').replace('{max}', charLimit(textLang(draft.src))),
        big: () => T('The script is bigger than {max} KB').replace('{max}', Math.round(TEXT_LIMITS.bytes / 1024)),
        count: () => T('No more than {n} saved indicators').replace('{n}', SCRIPT_LIMITS.scripts),
        full: () => T('Not enough room: shorten the script or delete one you no longer need'),
        errors: () => T('Fix the errors first'),
        perChart: () => T('No more than {n} of your own indicators on one chart').replace('{n}', SCRIPT_LIMITS.perChart),
        inds: () => T('Too many indicators on this chart'),
      };
      const explain = (why) => say((WHY[why] || WHY.errors)(), true);

      const syncButtons = () => {
        const applied = onChart() && !dirty();
        applyBtn.textContent = applied ? T('Remove from chart') : T('Apply to chart');
        applyBtn.classList.toggle('fc-scripts-main', !applied);
        applyBtn.disabled = !applied && failed;
        saveBtn.disabled = !dirty() || Boolean(draft.pending);
        copyBtn.disabled = Boolean(draft.pending);
        delBtn.hidden = !draft.id;
      };
      const renderSide = () => {
        side.textContent = '';
        const add = ui.btn('fc-ri fc-scripts-item fc-scripts-new', '');
        add.append(txt('b', '', T('New indicator')));
        add.addEventListener('click', () => pick(() => freshDraft()));
        side.appendChild(add);
        if (compatOn) {
          const viaCompat = ui.btn('fc-ri fc-scripts-item fc-scripts-new', '');
          viaCompat.append(txt('b', '', T('New Pine Script indicator')));
          viaCompat.addEventListener('click', () => pick(() => freshDraft(COMPAT_SRC)));
          side.appendChild(viaCompat);
        }
        const all = list();
        side.appendChild(txt('div', 'fc-hint', `${T('Saved indicators')} · ${all.length}/${SCRIPT_LIMITS.scripts}`));
        if (!all.length) side.appendChild(txt('p', 'fc-scripts-empty', T('Nothing saved yet: open an example or start a new indicator')));
        const cell = ctx.active();
        for (const item of all) {
          const sc = compileOf(item);
          const b = ui.btn(`fc-ri fc-scripts-item${draft.id === item.id ? ' on' : ''}`, '');
          const state = sc.missing && !sc.loading ? T('text not found') : sc.loading ? '' : !sc.ok ? T('has errors') : cell && entryOf(cell.st, item.id) ? T('on the chart') : '';
          // A signed-in user whose copy did not reach the account (no network, no room there)
          const away = remote() && ['wait', 'refused'].includes(synced.get(item.id)) ? T('only in this browser') : '';
          b.append(txt('b', '', titleOf(item, sc)), txt('span', '', [isCompatItem(item) ? 'Pine Script' : '', state, away].filter(Boolean).join(' · ')));
          b.addEventListener('click', () => (draft.id === item.id ? setView('edit') : pick(() => draftOf(byId(item.id) || item))));
          side.appendChild(b);
        }
        side.appendChild(txt('div', 'fc-hint', T('Examples')));
        for (const [key, title] of EXAMPLE_LIST) {
          // Strategies — the scripts that trade and are tested on history — have a heading of their own
          if (key === STRATEGY_EXAMPLES[0]) side.appendChild(txt('div', 'fc-hint', T('Strategy examples')));
          const b = ui.btn(`fc-ri fc-scripts-item${!draft.id && draft.example === key ? ' on' : ''}`, '', title);
          b.append(txt('b', '', title), txt('span', '', T('example')));
          b.addEventListener('click', () => pick(() => freshDraft(exampleOf(key), title, key)));
          side.appendChild(b);
        }
        if (all.length) side.appendChild(txt('div', 'fc-scripts-room', T('Storage used: {pct}%').replace('{pct}', apart ? usedPercent(slice(), true) : usedPercent(all))));
      };
      const renderNums = () => {
        const lines = ta.value.split('\n').length;
        if (nums.dataset.n === String(lines)) return;
        nums.dataset.n = String(lines);
        let s = '';
        for (let i = 1; i <= lines; i++) s += i === 1 ? '1' : `\n${i}`;
        nums.textContent = s;
      };
      const onScroll = () => {
        const shift = `translateY(${-ta.scrollTop}px)`;
        nums.style.transform = shift;
        marks.style.transform = shift;
      };
      const jump = (err) => {
        const lines = ta.value.split('\n');
        let pos = 0;
        for (let i = 0; i < Math.min(err.line - 1, lines.length); i++) pos += lines[i].length + 1;
        pos += Math.max(0, Math.min((lines[err.line - 1] || '').length, err.col - 1));
        ta.focus();
        ta.setSelectionRange?.(pos, pos);
      };
      // The log of a Pine Script run (log.info(), log.warning(), log.error()): the newest entries, as text
      const showLog = (logs) => {
        if (!Array.isArray(logs) || !logs.length) return;
        const box = ui.el('div', 'fc-scripts-log');
        box.appendChild(txt('b', '', T('Log of the script: {n}').replace('{n}', logs.length)));
        for (const e of logs.slice(-50)) {
          const row = ui.el('div', `fc-scripts-log-${e.level === 'error' ? 'error' : e.level === 'warning' ? 'warning' : 'info'}`);
          const when = Number.isFinite(e.time) ? ` · ${new Date(e.time).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
          row.append(txt('span', '', `${T('Bar {n}').replace('{n}', e.bar)}${when}`), txt('span', '', e.text));
          box.appendChild(row);
        }
        status.appendChild(box);
      };
      const showErrors = (errors, lead = '') => {
        status.textContent = '';
        marks.textContent = '';
        if (lead) status.appendChild(txt('div', 'fc-scripts-warn', lead));
        const lined = new Set();
        for (const err of errors) {
          const row = ui.btn('fc-scripts-err', '');
          row.append(txt('b', '', T('Line {line}, column {col}').replace('{line}', err.line).replace('{col}', err.col)), txt('span', '', errorText(T, err)));
          row.addEventListener('click', () => jump(err));
          status.appendChild(row);
          if (lined.has(err.line)) continue;
          lined.add(err.line);
          const mark = ui.el('div', 'fc-scripts-mark');
          mark.style.setProperty('--fc-scripts-i', String(err.line - 1));
          marks.appendChild(mark);
        }
      };
      const renderParams = () => {
        params.textContent = '';
        params.hidden = !script?.ok || !script.inputs.length;
        if (params.hidden) return;
        params.appendChild(txt('b', '', T('Parameters')));
        for (const inp of script.inputs) {
          const current = Object.hasOwn(draft.vals, inp.id) ? draft.vals[inp.id] : inp.default;
          params.appendChild(
            inputField(inp, current, (v) => {
              draft.vals[inp.id] = v;
              // A saved script on the chart is recalculated at once; a draft — with the next "Apply"
              if (onChart() && !dirty()) apply(draft.id, ctx.active(), valuesOf(script));
              check();
            })
          );
        }
      };
      recheck = () => {
        if (view) check();
      };
      // Compiles the draft and tries it on the bars of the active chart
      function check() {
        clearTimeout(timer);
        timer = 0;
        // The text is on its way from the store or the account, or is nowhere: nothing to check, the reason instead
        if (draft.pending) {
          const item = draft.id ? byId(draft.id) : null;
          script = item ? compileOf(item) : null;
          failed = true;
          status.textContent = '';
          marks.textContent = '';
          status.appendChild(txt('div', 'fc-scripts-warn', script?.errors?.[0]?.message || T('Loading the script…')));
          renderParams();
          syncButtons();
          return;
        }
        script = compileAny(draft.src);
        failed = !script.ok;
        if (!script.ok) showErrors(script.errors);
        else {
          const cell = ctx.active();
          const bars = cell?.chart.getDataList() || [];
          const values = valuesOf(script);
          // Other symbols and intervals of the draft load for the editor too: the check waits for them
          const out = script.run(bars, values, withChart(script, cell, cell ? dataFor(cell, script, values, bars, EDITOR) : undefined));
          const pending = waiting(out.ok ? null : { error: out.errors[0] });
          failed = !out.ok && !pending;
          if (pending) {
            status.textContent = '';
            marks.textContent = '';
            status.appendChild(txt('div', 'fc-scripts-warn', T('Loading the data of other symbols and intervals…')));
          } else if (!out.ok) showErrors(out.errors, T('On this chart the script fails:'));
          else {
            status.textContent = '';
            marks.textContent = '';
            // A strategy says what the test on the candles of this chart gives: the full report is under the chart once it is applied
            const trades = out.strategy ? ` · ${T('Strategy: {n} trades on the loaded candles').replace('{n}', out.strategy.trades.length)}` : '';
            status.appendChild(txt('div', 'fc-scripts-ok', `${T('No errors')}${script.language === 'compat' ? ' · Pine Script' : ''} · ${script.meta.overlay ? T('On the price chart') : T('Below the chart')}${trades}${dirty() ? ` · ${T('not saved')}` : draft.id ? ` · ${T('saved')}` : ''}`));
          }
          if (!pending) showLog(out.logs);
        }
        renderParams();
        syncButtons();
      }
      const fill = () => {
        nameIn.value = draft.name;
        ta.value = draft.src;
        ta.readOnly = Boolean(draft.pending);
        nameIn.readOnly = Boolean(draft.pending);
        nums.dataset.n = '';
        renderNums();
        onScroll();
        renderSide();
        check();
      };
      // Another script into the editor: unsaved changes are asked about first
      function pick(make) {
        if (unsaved() && !ask(T('Discard unsaved changes?'))) return;
        draft = make();
        loadVals();
        say('');
        fill();
        setView('edit');
      }
      const doSave = () => {
        if (!draft.name.trim() && script?.ok) draft.name = script.meta.title || '';
        const res = save({ id: draft.id, name: draft.name, source: draft.src });
        if (!res.id) {
          explain(res.why);
          return false;
        }
        const vals = draft.vals;
        draft = draftOf(byId(res.id));
        draft.vals = vals;
        nameIn.value = draft.name;
        if (ta.value !== draft.src) ta.value = draft.src;
        renderSide();
        check();
        return true;
      };
      const doApply = () => {
        if (onChart() && !dirty()) {
          unapply(draft.id);
          renderSide();
          return check();
        }
        if (failed) return explain('errors');
        if ((dirty() || !draft.id) && !doSave()) return null;
        const res = apply(draft.id, ctx.active(), valuesOf(compileOf(byId(draft.id))));
        if (!res.ok) return explain(res.why);
        renderSide();
        return check();
      };
      const insert = (text) => {
        const from = ta.selectionStart ?? ta.value.length;
        const to = ta.selectionEnd ?? from;
        if (draft.pending || ta.value.length - (to - from) + text.length > ta.maxLength) return;
        ta.value = ta.value.slice(0, from) + text + ta.value.slice(to);
        ta.setSelectionRange?.(from + text.length, from + text.length);
        draft.src = ta.value;
        draft.touched = true;
        renderNums();
        check();
      };

      ta.addEventListener('input', () => {
        draft.src = ta.value;
        draft.touched = true;
        renderNums();
        syncButtons();
        clearTimeout(timer);
        timer = setTimeout(check, 300);
      });
      ta.addEventListener('scroll', onScroll);
      ta.addEventListener('keydown', (e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 's') {
          e.preventDefault();
          if (dirty()) doSave();
        } else if (mod && e.key === 'Enter') {
          e.preventDefault();
          check();
          doApply();
        } else if (e.key === 'Tab' && !mod && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          insert('  ');
        }
      });
      nameIn.addEventListener('input', () => {
        draft.name = nameIn.value;
        draft.touched = true;
        syncButtons();
      });
      applyBtn.addEventListener('click', () => {
        check();
        doApply();
      });
      saveBtn.addEventListener('click', () => {
        if (doSave()) say('');
      });
      copyBtn.addEventListener('click', () => {
        const done = () => say(T('Copied'));
        const clip = globalThis.navigator?.clipboard;
        if (clip?.writeText) clip.writeText(draft.src).then(done, () => {});
        else {
          ta.focus();
          ta.select?.();
          if (document.execCommand?.('copy')) done();
        }
      });
      delBtn.addEventListener('click', () => {
        if (!draft.id || !ask(T('Delete this indicator? It will be removed from all charts.'))) return;
        remove(draft.id);
        draft = list().length ? draftOf(list()[0]) : freshDraft();
        loadVals();
        fill();
        setView('list');
      });
      backBtn.addEventListener('click', () => setView('list'));
      closeBtn.addEventListener('click', () => ui.closeWindow('scripts'));

      // The cheat sheet takes the place of the list; a click on a name inserts it
      const chips = (names, text = (n) => n) => {
        const row = ui.el('div', 'fc-scripts-chips');
        for (const n of names) {
          const b = txt('button', 'fc-scripts-chip', n);
          b.type = 'button';
          b.addEventListener('click', () => {
            insert(text(n));
            showHelp(false);
            setView('edit');
            ta.focus();
          });
          row.appendChild(b);
        }
        return row;
      };
      const docsLink = (label = T('Full language reference'), href = docsUrl) => {
        const link = txt('a', 'fc-scripts-link', `${label} →`);
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener';
        return link;
      };
      // The sheet is about the language of the text in the field: a Pine Script text gets a short
      // sheet of its own with the host's `compatDocs` page (the formula sheet would mislead there)
      const helpMode = () => (compatOn && isCompat(ta.value) ? 'compat' : 'formula');
      const buildHelp = () => {
        const toEditor = ui.btn('fc-ri fc-scripts-item fc-scripts-new', '');
        toEditor.appendChild(txt('b', '', `← ${T('To the editor')}`));
        toEditor.addEventListener('click', () => {
          showHelp(false);
          setView('edit');
        });
        helpBox.dataset.mode = helpMode();
        if (helpBox.dataset.mode === 'compat') {
          helpBox.append(
            toEditor,
            docsLink(T('Pine Script: what works'), compatDocsUrl),
            txt('p', 'fc-scripts-text', T('This script is in Pine Script. Versions 5 and 6 run as written: indicators and strategies, inputs, plots, drawings and tables, other symbols and intervals.')),
            txt('p', 'fc-scripts-text', T('Not supported: import of libraries published elsewhere, data such as request.financial, versions 1–4. An error under the code names the line and the reason.')),
            docsLink(T('Pine Script: what works'), compatDocsUrl)
          );
          return;
        }
        // The full reference (the host's `docs` page) — at the top of the sheet and again at its end
        helpBox.append(
          toEditor,
          docsLink(),
          txt('p', 'fc-scripts-text', T('Each line gives a name to a formula or calls a function. A comment starts with //.')),
          txt('div', 'fc-scripts-sample', 'fast = ema(close, 12)   // comment\nplot(fast, "Fast", "orange")'),
          txt('p', 'fc-scripts-text', T('Click a name to insert it into the script.')),
          txt('div', 'fc-hint', T('Series')),
          chips(SERIES),
          txt('div', 'fc-hint', T('Operators')),
          chips(OPERATORS, (n) => (n === 'x[n]' ? '[1]' : n === 'c ? a : b' ? ' ? 1 : 0' : ` ${n} `)),
          txt('p', 'fc-scripts-text', T('x[n] is the value n candles back; na means “no value”.'))
        );
        for (const [group, fns] of functionGroups()) {
          helpBox.append(txt('div', 'fc-hint', GROUP_TITLES[group] || group), chips(fns.map((f) => `${f.name}(${f.args})`), (sig) => `${sig.slice(0, sig.indexOf('('))}(`));
          if (group === 'setting') helpBox.appendChild(txt('p', 'fc-scripts-text', T('input adds a parameter you can change without editing the script; overlay(true) draws over the price.')));
          if (group === 'output') {
            helpBox.append(
              txt('p', 'fc-scripts-text', T('plot draws a line, hist — columns from zero, hline — a level, marker — a mark on the candles where the condition is true.')),
              txt('p', 'fc-scripts-text', T('label puts a text on the candles where the condition is true ({} is replaced by the value), fill — an area between two lines, background — a color behind the candle, barcolor — the color of the candle itself, table — a row of the table of last values in the corner.'))
            );
          }
          if (group === 'data') helpBox.appendChild(txt('p', 'fc-scripts-text', T('other(x, symbol, interval) calculates x over the bars of another symbol or interval: other(close, "SPY"), other(sma(close, 20), interval = "1d"). A longer interval gives the value of its last finished candle.').replaceAll('"SPY"', `"${exampleIndex || 'SPY'}"`)));
          if (group === 'strategy') {
            helpBox.append(
              txt('p', 'fc-scripts-text', T('strategy() turns the script into a strategy that is tested on history. long and short open a position, exit closes it: an order placed on a candle is filled on the next one — at its open, or at the limit or stop price.')),
              chips(STATE),
              txt('p', 'fc-scripts-text', T('The state of the position at the close of a candle: its size (below zero — short), entry price, candles held, open profit and equity.'))
            );
          }
        }
        helpBox.append(txt('div', 'fc-hint', T('Colors')), chips(Object.keys(COLORS), (n) => `"${n}"`), txt('p', 'fc-scripts-text', T('A color is "#rrggbb" or a name; it may depend on the candle: color = close > open ? "green" : "red".')));
        helpBox.appendChild(docsLink());
      };
      function showHelp(yes) {
        if (yes && helpBox.dataset.mode !== helpMode()) {
          helpBox.textContent = '';
          buildHelp();
        }
        helpBox.hidden = !yes;
        side.hidden = yes;
        helpBtn.classList.toggle('on', yes);
      }
      helpBtn.addEventListener('click', () => {
        const yes = helpBox.hidden;
        showHelp(yes);
        setView(yes ? 'list' : 'edit');
      });

      // On a phone the window is the visible part of the screen: when the
      // on-screen keyboard opens it shrinks with it, and the buttons (placed
      // above the text there) stay in view
      // On a wider screen the window keeps the place and the size the user gave it (ui.openWindow)
      const vv = globalThis.visualViewport;
      let fitted = false;
      const fit = () => {
        const phone = getComputedStyle(box).position === 'fixed' && !box.classList.contains('fc-win-free');
        if (!phone && !fitted) return;
        fitted = phone && Boolean(vv);
        box.style.height = fitted ? `${Math.round(vv.height)}px` : '';
        box.style.top = fitted ? `${Math.round(vv.offsetTop)}px` : '';
      };
      vv?.addEventListener('resize', fit);
      vv?.addEventListener('scroll', fit);
      const offActive = ctx.on('cell:active', () => {
        loadVals();
        renderSide();
        check();
      });
      view = {
        box,
        fit,
        // Texts came or turned out to be nowhere: a draft that waited for one of them shows it now
        textsCame: (ids) => {
          if (!draft?.pending || !draft.id || !ids.has(draft.id)) return renderSide();
          const item = byId(draft.id);
          if (item && typeof item.src === 'string') {
            draft = draftOf(item);
            loadVals();
          }
          return fill();
        },
        listChanged: () => renderSide(),
        tell: (text, bad) => say(text, bad),
        // The bars the draft reads came: check it again (unless the user is typing — the timer will)
        recheck: () => {
          if (!timer) check();
        },
        dispose() {
          clearTimeout(timer);
          clearTimeout(noteTimer);
          store.release(EDITOR);
          vv?.removeEventListener('resize', fit);
          vv?.removeEventListener('scroll', fit);
          offActive();
        },
      };
      fill();
    }

    ui.topButton({ icon: ICON.fx, title: T('My indicators'), priority: 45, onClick: () => (view ? ui.closeWindow('scripts') : open()) });
    // Another module asks for the editor (the tester: "edit the strategy", "open an example")
    ctx.on('scripts:open', (target) => open(typeof target?.id === 'string' ? { id: target.id } : typeof target?.example === 'string' ? { example: target.example } : target?.strategy ? { strategy: true } : {}));
    // Another module hands over a ready script (the signals of an indicator: "Check on history"): it is saved
    // as the user's own — a script of the same name is updated instead of a second copy — and put on the chart;
    // `done(result)` gets { id } or { why }
    ctx.on('scripts:add', ({ name, source, cell, done } = {}) => {
      if (typeof name !== 'string' || typeof source !== 'string' || !name || !source) return done?.({ why: 'empty' });
      const same = list().find((x) => x.name === name);
      const res = save({ id: same?.id || null, name, source });
      if (!res?.id) return done?.({ why: res?.why || 'save' });
      const put = apply(res.id, cell && ctx.cells().includes(cell) ? cell : ctx.active());
      done?.(put?.ok ? { id: res.id } : { why: put?.why || 'apply' });
    });
    // Charts that got their indicators before this module was there
    ctx.cells().forEach(announce);
    let destroyed = false;
    ctx.on('destroy', () => {
      destroyed = true;
      view?.dispose();
      clearTimeout(refreshTimer);
      clearTimeout(retryTimer);
      if (fetchRetry > 0) clearTimeout(fetchRetry);
    });
    ctx.expose({
      scripts: {
        /** Opens the editor: on a saved script by id, on an example by key ({ example }), or where the user left it. */
        open: (target) => open(typeof target === 'string' ? { id: target } : target || {}),
        list: () => list().map((x) => ({ ...x })),
        save,
        apply,
        unapply,
        remove,
      },
    });

    // ------------------------------------------------------------ the start: texts of this browser, then the account
    // The store is read first (the indicators that wait for their texts are drawn as soon as it answers;
    // a module that loads on demand is set up only then — lazy.js waits for this promise). What changes
    // the state — moving the texts out of the slice, the account — waits for the terminal to be ready:
    // until then the state may still be replaced by a fresher one from the account, and a save of ours
    // would win over it
    const whenReady = () =>
      ctx.root?.dataset?.ready === '1'
        ? Promise.resolve()
        : new Promise((done) => {
            const off = ctx.on('ready', () => {
              off?.();
              done();
            });
          });
    let found = [];
    boot = (async () => {
      if (store0) {
        try {
          found = await store0.all();
          local = store0;
          apart = true;
          for (const r of Array.isArray(found) ? found : []) {
            const ok = okRecord(r);
            if (ok) texts.set(ok.id, ok);
          }
        } catch {
          // No store (blocked, no answer): the texts stay inside the slice, as before
          local = null;
          apart = false;
        }
      }
      read = true;
      textsChanged(slice().filter((x) => !inlineItem(x) && texts.has(x.id)).map((x) => x.id));
    })();
    boot
      .then(whenReady)
      .then(() => (destroyed ? null : moveInline()))
      .then(() => (destroyed ? null : fetchMissing()))
      .then(() => sweepLocal(Array.isArray(found) ? found : []))
      .catch((e) => ctx.opts.onError?.(e, `feature ${ctx.name}`));
    return boot;
  },
};
