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
// hist() columns, hline() levels and marker() marks, over the price or in a
// pane of its own.
//
// The texts live in the module's slice of the state (state.x.scripts =
// { list: [{ id, name, src, at }] }), so they are saved locally and synced to
// the host's backend with the rest of the state. A script is the user's text:
// it is run only by the formula engine and reaches the page only as text
// (textContent) or on the chart's canvas, never as markup.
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
// Options (features: { scripts: { … } }):
//   docs — address of the language reference the cheat sheet links to
// Events: 'scripts:change' (list) — a script was saved or deleted;
//   'scripts:apply' ({ id, cell, on }) — a script was put on a chart, taken off
//   it, or got other parameter values there; 'scripts:strategy' (cell) — a chart
//   has a strategy on it (the tester loads on this).
// For other modules: ctx.pipe('scripts:strategies', [], cell) → the strategies
// that stand on the chart, [{ id, title, script, values, applied, explain }]
// (script — the result of compile(), values — the input() values in order,
// applied — put on by the user in this session, explain(error) — the text of
// an engine error in the user's language);
// ctx.pipe('scripts:params', null, { id, cell, values }) sets the parameters of
// a script on a chart; ctx.emit('scripts:open', { id } | { example } | { strategy: true })
// opens the editor — on a script, on an example, on a blank strategy.
// Control object: chart.scripts.open(id?) / list() / save({ id?, name, source }) /
// apply(id, cell?) / unapply(id, cell?) / remove(id).
import strings from './scripts.i18n.js';
import { compile, LIMITS, FUNCTIONS, SERIES, STATE, COLORS } from '../script.js';

/**
 * Caps: saved scripts, script indicators on one chart, name length, characters
 * in one script (the engine's own limit) and UTF-8 bytes of the whole saved
 * slice as JSON — together the texts stay below the cap of a module slice.
 */
export const SCRIPT_LIMITS = { scripts: 50, perChart: 10, name: 40, source: LIMITS.source, bytes: 120000, shareBytes: 48000 };
/** Cap of state.x.scripts asked from the core (`state.max`): characters of JSON, never more than its bytes. */
export const SCRIPT_STATE_MAX = 131072;
/** Engine names of script indicators: FCS_<script id>. */
export const SCRIPT_PREFIX = 'FCS_';
const ID_OK = /^[A-Z0-9]{4,12}$/;
const DOCS_URL = 'https://github.com/grx613/fire-charts/blob/main/docs/SCRIPT.md';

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

/** Bytes of a string in UTF-8 (what the backend receives). */
export function utf8Size(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
// A title as one line: control characters and runs of white space become a single space
const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, SCRIPT_LIMITS.name).trim() : '');
/** Script text as it is stored: \n line ends, no control characters except tab and line feed. */
export const cleanSource = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : '');
const sizeOf = (item) => utf8Size(JSON.stringify(item)) + 1;
// {"list":[ … ]}
const SLICE_FRAME = 11;

/**
 * Normalizer of state.x.scripts: { list: [{ id, name, src, at }] }. Junk,
 * entries without a valid id or text and repeated ids are dropped; a text over
 * the engine's limit is cut to it; no more than SCRIPT_LIMITS.scripts entries
 * and SCRIPT_LIMITS.bytes of JSON — a script that does not fit is skipped, the
 * ones before it are kept, so the slice never goes over the core's cap and is
 * never lost as a whole. Nothing to keep → undefined.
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
    const src = cleanSource(it.src).slice(0, SCRIPT_LIMITS.source);
    if (!src.trim()) continue;
    const item = { id: it.id, name: cleanName(it.name), src, at: Number.isFinite(it.at) && it.at > 0 ? Math.floor(it.at) : 0 };
    const cost = sizeOf(item);
    if (cost > left) continue;
    left -= cost;
    seen.add(item.id);
    list.push(item);
  }
  return list.length ? { list } : undefined;
}
/** Share of the storage the saved scripts take, 0–100. */
export const usedPercent = (list) => Math.min(100, Math.round(((SLICE_FRAME + (list || []).reduce((s, x) => s + sizeOf(x), 0)) / SCRIPT_LIMITS.bytes) * 100));

/**
 * `list` with the script saved: an existing id is replaced in place, a new
 * script (no id, or an unknown one) is appended under a fresh id. Returns
 * { list, id } or { why }: 'empty', 'long' (over the engine's limit), 'count'
 * (too many scripts), 'full' (the texts together do not fit).
 */
export function withScript(list, { id = null, name = '', source = '' } = {}, now = Date.now()) {
  const src = cleanSource(source);
  if (!src.trim()) return { why: 'empty' };
  if (src.length > SCRIPT_LIMITS.source) return { why: 'long' };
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
    const item = it ? { id: it.id, name: it.name, src: it.src, at: it.at } : null;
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
 */
export function mergeScripts(own, shared, now = Date.now()) {
  let list = Array.isArray(own) ? own.slice() : [];
  const rename = new Map();
  const skipped = [];
  let added = 0;
  for (const it of normScripts({ list: shared })?.list || []) {
    const same = list.find((x) => x.src === it.src);
    if (same) {
      rename.set(it.id, same.id);
      continue;
    }
    const id = list.some((x) => x.id === it.id) ? newScriptId(new Set(list.map((x) => x.id))) : it.id;
    const next = [...list, { id, name: it.name, src: it.src, at: Math.floor(now) }];
    const fit = normScripts({ list: next });
    if (!fit || fit.list.length !== next.length) {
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
 * depends on the bar), h<k> — the level of hline k (so that the scale keeps
 * the levels in view). A bar without a value has no key.
 */
export function toRows(out, count) {
  const rows = Array.from({ length: count }, () => ({}));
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
  return rows;
}
/**
 * Engine figures for the outputs of a compiled script (known before the first
 * run): a line per plot(), bars from zero per hist(), and a figure without a
 * shape per hline() — it only widens the scale, the level itself is drawn
 * across the whole pane by the indicator's `draw`.
 */
export function figuresOf(outputs) {
  const figs = outputs.plots.map((p, k) => {
    const key = `p${k}`;
    const title = p.title ? `${p.title}: ` : '';
    if (p.type === 'hist') {
      return {
        key, title, type: 'bar', baseValue: 0,
        styles: ({ data, defaultStyles }) => {
          const row = data.current || {};
          const bar = defaultStyles?.bars?.[0] || {};
          const color = row[`c${k}`] || p.color || (row[key] < 0 ? bar.downColor : bar.upColor);
          return color ? { style: 'fill', color, borderColor: color } : { style: 'fill' };
        },
      };
    }
    return {
      key, title, type: 'line',
      styles: ({ data }) => {
        const st = { size: p.width || 1, style: DASH[p.style] ? 'dashed' : 'solid' };
        if (DASH[p.style]) st.dashedValue = DASH[p.style];
        const color = data.current?.[`c${k}`] || p.color;
        if (color) st.color = color;
        return st;
      },
    };
  });
  outputs.hlines.forEach((h, k) => figs.push({ key: `h${k}` }));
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
/** Runs a compiled script and prepares everything the chart needs: { rows, out, error, precision, big }. */
export function runScript(script, bars, values) {
  const out = script.run(bars, values);
  if (!out.ok) return { rows: [], out, error: (script.ok ? out.errors : script.errors)[0] || out.errors[0], precision: 2, big: false };
  let maxAbs = 0;
  for (const p of out.plots) for (const v of p.values) if (typeof v === 'number' && Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
  for (const h of out.hlines) if (Math.abs(h.value) > maxAbs) maxAbs = Math.abs(h.value);
  return { rows: toRows(out, bars.length), out, error: null, precision: precisionFor(maxAbs), big: maxAbs >= 1e6 };
}
/** Index of the first element of the ascending list `at` that is >= `from`. */
export function lowerBound(at, from) {
  let lo = 0;
  let hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/**
 * Draws what the engine's figures cannot: hline() levels across the pane and
 * marker() marks — under or above the candle on the price chart, at the
 * bottom or the top edge in a pane of its own. `g` is a canvas 2D context.
 */
export function drawExtras(g, { out, overlay, bars, range, bounding, xAxis, yAxis, palette, font }) {
  for (const h of out.hlines) {
    if (typeof h.value !== 'number' || !Number.isFinite(h.value)) continue;
    const y = Math.round(yAxis.convertToPixel(h.value)) + 0.5;
    if (!(y >= 0 && y <= bounding.height)) continue;
    g.beginPath();
    g.strokeStyle = h.color || palette.muted;
    g.lineWidth = h.width || 1;
    g.setLineDash(DASH[h.style] || []);
    g.moveTo(0, y);
    g.lineTo(bounding.width, y);
    g.stroke();
    if (h.title) {
      // On the right: the left corner of a pane belongs to the legend
      g.font = `11px ${font}`;
      g.fillStyle = h.color || palette.muted;
      g.textAlign = 'right';
      g.textBaseline = 'bottom';
      g.fillText(h.title, bounding.width - 4, y - 2);
    }
  }
  g.setLineDash([]);
  // Several marks on one candle stack away from it
  const taken = new Map();
  for (const m of out.markers) {
    const below = m.position === 'below';
    const color = m.color || (m.shape === 'up' ? palette.up : palette.down);
    let labelEnd = -Infinity;
    for (let k = lowerBound(m.at, range.from); k < m.at.length && m.at[k] < range.to; k++) {
      const i = m.at[k];
      const bar = bars[i];
      if (!bar) continue;
      const slotKey = below ? i : -i - 1;
      const slot = taken.get(slotKey) || 0;
      taken.set(slotKey, slot + 1);
      const x = xAxis.convertToPixel(i);
      const edge = overlay ? yAxis.convertToPixel(below ? bar.low : bar.high) : below ? bounding.height : 0;
      // In a pane of its own the top edge is taken by the legend line
      const gap = (overlay ? 9 : below ? 8 : 26) + slot * 13;
      const y = below ? edge + (overlay ? gap : -gap) : edge + (overlay ? -gap : gap);
      const up = m.shape === 'up';
      g.beginPath();
      g.fillStyle = color;
      g.moveTo(x, y + (up ? -5 : 5));
      g.lineTo(x - 5, y + (up ? 4 : -4));
      g.lineTo(x + 5, y + (up ? 4 : -4));
      g.closePath();
      g.fill();
      if (!m.title) continue;
      g.font = `11px ${font}`;
      const w = g.measureText(m.title).width;
      if (x - w / 2 < labelEnd + 6) continue;
      labelEnd = x + w / 2;
      g.textAlign = 'center';
      // The text goes away from the candle; in a pane of its own — towards the middle
      const outward = overlay ? below : !below;
      g.textBaseline = outward ? 'top' : 'bottom';
      g.fillText(m.title, x, y + (outward ? 7 : -7));
    }
  }
}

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
  E_INTERNAL: T('Internal error'),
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
  breakout: `overlay(true)
len = input(20, "Channel", 2, 500)
upper = highest(high, len)[1]
lower = lowest(low, len)[1]
busy = volume > 2 * sma(volume, len)
plot(upper, "Upper", "teal")
plot(lower, "Lower", "teal")
marker(close > upper and busy, "up", "Breakout")
marker(close < lower and busy, "down", "Breakdown")`,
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
/** What a new script starts from. */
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
const OPERATORS = ['+', '-', '*', '/', '%', '^', '==', '!=', '<', '<=', '>', '>=', 'and', 'or', 'not', 'c ? a : b', 'x[n]', 'na', 'true', 'false'];
/** Functions of the engine by group, in the order of the cheat sheet: [group, [{ name, args }]]. */
export function functionGroups() {
  const order = ['average', 'window', 'indicator', 'logic', 'math', 'setting', 'output', 'strategy'];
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
.fc-scripts-err { display: flex; gap: 8px; width: 100%; padding: 3px 4px; border: 0; border-radius: var(--fc-radius); background: none; text-align: left; }
.fc-scripts-err:hover { background: color-mix(in srgb, var(--fc-text) 8%, transparent); }
.fc-scripts-err b { flex: none; color: var(--fc-down); font-weight: 600; white-space: nowrap; }
.fc-scripts-err span { min-width: 0; overflow-wrap: anywhere; }
.fc-scripts-params { display: flex; flex-wrap: wrap; gap: 6px 12px; flex: none; align-items: center; max-height: 88px; overflow-y: auto; font-size: 12px; }
.fc-scripts-params > b { color: var(--fc-muted); font-weight: 600; }
.fc-scripts-param { display: inline-flex; align-items: center; gap: 6px; color: var(--fc-muted); }
.fc-scripts-param .fc-ip { width: 76px; }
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
    const txt = (tag, cls, text) => {
      const n = ui.el(tag, cls);
      n.textContent = String(text ?? '');
      return n;
    };
    const ICON = {
      fx: ui.icon('<path d="M8.5 4.2c-1.700-.3-2.600.6-2.600 2.300v6.800c0 1.600-.700 2.500-2.200 2.300M3.600 9h4.500"/><path d="M11 9.500l5.500 6M16.500 9.500l-5.500 6"/>'),
      help: ui.icon('<circle cx="10" cy="10" r="7"/><path d="M7.800 7.900a2.300 2.300 0 1 1 3.300 2.100c-.700.400-1.100.800-1.100 1.600"/>', ui.dot(10, 14.200)),
      close: ui.icon('<path d="M5 5l10 10M15 5L5 15"/>'),
      back: ui.icon('<path d="M12 4l-6 6 6 6"/>'),
    };

    // ------------------------------------------------------------ saved scripts and their indicators
    const list = () => ctx.store.get()?.list || [];
    const byId = (id) => list().find((x) => x.id === id) || null;
    // id → { src, script }: a script is compiled once per text
    const compiled = new Map();
    const compileOf = (item) => {
      const hit = compiled.get(item.id);
      if (hit && hit.src === item.src) return hit.script;
      const script = compile(item.src);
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
    const colors = () => palette || (palette = { up: ctx.theme.color('--fc-up', '#2ebd85'), down: ctx.theme.color('--fc-down', '#f6465d'), muted: ctx.theme.color('--fc-muted', '#8b949e') });
    ctx.on('theme', () => {
      palette = null;
    });

    function register(item) {
      const script = compileOf(item);
      const title = legendOf(item, script);
      const overlay = Boolean(script.meta.overlay);
      // The same bars and parameters give the same rows: the engine asks again
      // whenever indicators are re-created, the answer is kept per data set
      const memo = new Map();
      ctx.indicators.register({
        name: indicatorName(item.id),
        title: titleOf(item, script),
        label: titleOf(item, script),
        main: overlay,
        hidden: true,
        params: script.inputs.map((x) => x.default),
        settings: () => open({ id: item.id }),
        template: {
          shortName: title,
          series: overlay ? 'price' : 'normal',
          shouldOhlc: overlay,
          figures: figuresOf(script.outputs),
          calc: (bars, indicator) => {
            const values = paramsOf(script.inputs, indicator.calcParams);
            const key = dataKey(bars, values);
            let run = memo.get(key);
            if (!run) {
              run = runScript(script, bars, values);
              memo.set(key, run);
              if (memo.size > 8) memo.delete(memo.keys().next().value);
            }
            runs.set(indicator, run);
            if (!overlay && !run.error) {
              indicator.precision = run.precision;
              indicator.shouldFormatBigNumber = run.big;
            }
            return run.rows;
          },
          draw: ({ ctx: g, chart, indicator, bounding, xAxis, yAxis }) => {
            const run = runs.get(indicator);
            if (run && !run.error && (run.out.hlines.length || run.out.markers.length)) drawExtras(g, { out: run.out, overlay, bars: chart.getDataList(), range: chart.getVisibleRange(), bounding, xAxis, yAxis, palette: colors(), font: ctx.theme.font });
            return false;
          },
          // A script that cannot be calculated keeps its place and says why in the legend
          createTooltipDataSource: ({ indicator }) => {
            const run = runs.get(indicator);
            return run?.error ? { name: `${title} — ${T('error')}: ${errorLine(run.error)}`, calcParamsText: '', legends: [] } : {};
          },
        },
      });
    }
    const registerAll = () => {
      for (const id of [...compiled.keys()]) if (!byId(id)) compiled.delete(id);
      for (const item of list()) register(item);
    };
    registerAll();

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

    // ------------------------------------------------------------ strategies, for the tester module
    // What the tester needs to know about a chart: the strategies that stand on it, compiled, with their values
    const strategiesOn = (cell) =>
      (cell?.st?.inds || []).flatMap((x) => {
        const item = byId(scriptIdOf(x.n));
        const script = item ? compileOf(item) : null;
        return script?.ok && script.strategy ? [{ id: item.id, title: legendOf(item, script), script, values: paramsOf(script.inputs, x.p), applied: justApplied.get(cell)?.has(item.id) || false, explain: (err) => errorLine(err) }] : [];
      });
    // cell → ids of the strategies the user put on it in this session (a restored chart has none):
    // the tester opens its report for these
    const justApplied = new WeakMap();
    ctx.filter('scripts:strategies', (found, cell) => [...(Array.isArray(found) ? found : []), ...strategiesOn(cell)]);
    // The tester is a module that loads on demand: this event is what it wakes up on
    const announce = (cell) => {
      if (strategiesOn(cell).length) ctx.emit('scripts:strategy', cell);
    };
    ctx.on('cell:indicators', announce);

    // ------------------------------------------------------------ a shared chart
    // The link carries the texts of the scripts that stand on the chart; one
    // that does not fit is left out together with its indicator, and the user is told
    ctx.filter('share:payload', (payload) => {
      const inds = Array.isArray(payload?.cell?.inds) ? payload.cell.inds : [];
      const ids = inds.map((x) => scriptIdOf(x?.n)).filter(Boolean);
      if (!ids.length) return undefined;
      const got = sharedScripts(list(), ids);
      const left = new Set(got.left);
      const next = { ...payload, cell: { ...payload.cell, inds: inds.filter((x) => !left.has(scriptIdOf(x?.n))) } };
      if (got.list.length) next.x = { ...payload.x, [ctx.name]: { list: got.list } };
      if (got.left.some((id) => byId(id))) next.notes = [...(Array.isArray(payload.notes) ? payload.notes : []), T('An indicator of yours is too long for a link and was left out.')];
      return next;
    });
    // The chart is added to the user's own layout: its scripts join "My
    // indicators" (no duplicates) and its indicators point at the ids they live under here
    ctx.filter('share:accept', (payload) => {
      const got = mergeScripts(list(), payload?.x?.[ctx.name]?.list);
      if (!got.rename.size && !got.skipped.length) return undefined;
      if (got.added) {
        ctx.store.set({ list: got.list });
        registerAll();
        ctx.emit('scripts:change', list().map((x) => ({ ...x })));
      }
      const inds = (Array.isArray(payload.cell?.inds) ? payload.cell.inds : []).map((x) => {
        const id = scriptIdOf(x?.n);
        return id && got.rename.has(id) && got.rename.get(id) !== id ? { ...x, n: indicatorName(got.rename.get(id)) } : x;
      });
      return { ...payload, cell: { ...payload.cell, inds } };
    });

    /** Saves a script (a new one without `id`) and redraws the charts that show it. */
    function save({ id = null, name = '', source = '' } = {}) {
      const old = id ? byId(id) : null;
      const before = old ? compileOf(old) : null;
      const res = withScript(list(), { id: old ? id : null, name, source });
      if (!res.list) return res;
      ctx.store.set({ list: res.list });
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
      const rest = list().filter((x) => x.id !== id);
      ctx.store.set(rest.length ? { list: rest } : undefined);
      compiled.delete(id);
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
    const EXAMPLE_LIST = [
      ['macd', T('MACD with a histogram')],
      ['bollinger', T('Bollinger Bands')],
      ['cross', T('Moving average cross with marks')],
      ['rsi', T('RSI with levels')],
      ['breakout', T('Volume spikes on a price channel')],
      ['crossStrategy', T('Strategy: moving average cross')],
      ['breakoutStrategy', T('Strategy: channel breakout')],
      ['rsiStrategy', T('Strategy: RSI reversal')],
    ];
    const GROUP_TITLES = { average: T('Averages'), window: T('Windows and history'), indicator: T('Ready-made indicators'), logic: T('Conditions'), math: T('Math'), setting: T('Settings'), output: T('Output'), strategy: T('Strategy') };
    // dirty — there is something to save; unsaved — the user typed something that would be lost
    const dirty = () => Boolean(draft) && (!draft.base || draft.base.src !== draft.src || draft.base.name !== draft.name);
    const unsaved = () => dirty() && Boolean(draft.touched) && Boolean(draft.src.trim());
    const draftOf = (item) => ({ id: item.id, example: '', name: item.name, src: item.src, base: { name: item.name, src: item.src }, vals: {}, touched: false });
    const freshDraft = (src = STARTER, name = '', example = '') => ({ id: null, example, name, src, base: null, vals: {}, touched: false });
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

    function open({ id = null, example = '', fresh = false, strategy = false } = {}) {
      const want = id && byId(id) ? draftOf(byId(id)) : example && EXAMPLES[example] ? freshDraft(EXAMPLES[example], EXAMPLE_LIST.find((e) => e[0] === example)[1], example) : strategy ? freshDraft(STRATEGY_STARTER) : fresh ? freshDraft() : null;
      // The script of the draft was deleted meanwhile (another device): the text stays as a new one
      if (draft?.id && !byId(draft.id)) draft = { ...draft, id: null, base: null };
      // Unsaved typing is kept: for the same script silently, for another one — unless the user agrees to drop it
      const same = Boolean(want && draft && draft.id && draft.id === want.id);
      if (want && (!draft || !unsaved() || (!same && confirm(T('Discard unsaved changes?'))))) draft = want;
      const first = !draft;
      if (!draft) draft = list().length ? draftOf(list()[0]) : freshDraft();
      loadVals();
      const pop = ui.openDialog('fc-scripts', (box) => build(box), () => {
        view?.dispose();
        view = null;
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
      ta.maxLength = SCRIPT_LIMITS.source;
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
        long: () => T('The script is longer than {max} characters').replace('{max}', SCRIPT_LIMITS.source),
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
        saveBtn.disabled = !dirty();
        delBtn.hidden = !draft.id;
      };
      const renderSide = () => {
        side.textContent = '';
        const add = ui.btn('fc-ri fc-scripts-item fc-scripts-new', '');
        add.append(txt('b', '', T('New indicator')));
        add.addEventListener('click', () => pick(() => freshDraft()));
        side.appendChild(add);
        const all = list();
        side.appendChild(txt('div', 'fc-hint', `${T('Saved indicators')} · ${all.length}/${SCRIPT_LIMITS.scripts}`));
        if (!all.length) side.appendChild(txt('p', 'fc-scripts-empty', T('Nothing saved yet: open an example or start a new indicator')));
        const cell = ctx.active();
        for (const item of all) {
          const sc = compileOf(item);
          const b = ui.btn(`fc-ri fc-scripts-item${draft.id === item.id ? ' on' : ''}`, '');
          b.append(txt('b', '', titleOf(item, sc)), txt('span', '', !sc.ok ? T('has errors') : cell && entryOf(cell.st, item.id) ? T('on the chart') : ''));
          b.addEventListener('click', () => (draft.id === item.id ? setView('edit') : pick(() => draftOf(byId(item.id) || item))));
          side.appendChild(b);
        }
        side.appendChild(txt('div', 'fc-hint', T('Examples')));
        for (const [key, title] of EXAMPLE_LIST) {
          // Strategies — the scripts that trade and are tested on history — have a heading of their own
          if (key === STRATEGY_EXAMPLES[0]) side.appendChild(txt('div', 'fc-hint', T('Strategy examples')));
          const b = ui.btn(`fc-ri fc-scripts-item${!draft.id && draft.example === key ? ' on' : ''}`, '', title);
          b.append(txt('b', '', title), txt('span', '', T('example')));
          b.addEventListener('click', () => pick(() => freshDraft(EXAMPLES[key], title, key)));
          side.appendChild(b);
        }
        if (all.length) side.appendChild(txt('div', 'fc-scripts-room', T('Storage used: {pct}%').replace('{pct}', usedPercent(all))));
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
          const label = ui.el('label', 'fc-scripts-param');
          const field = ui.el('input', 'fc-ip');
          field.type = 'number';
          if (inp.min !== null && inp.min !== undefined) field.min = String(inp.min);
          if (inp.max !== null && inp.max !== undefined) field.max = String(inp.max);
          field.step = inp.integer ? '1' : String(inp.step || 'any');
          field.value = String(Object.hasOwn(draft.vals, inp.id) ? draft.vals[inp.id] : inp.default);
          field.addEventListener('change', () => {
            let v = Number(field.value);
            if (field.value === '' || !Number.isFinite(v)) v = inp.default;
            if (inp.integer) v = Math.round(v);
            v = Math.min(inp.max ?? Infinity, Math.max(inp.min ?? -Infinity, v));
            field.value = String(v);
            draft.vals[inp.id] = v;
            // A saved script on the chart is recalculated at once; a draft — with the next "Apply"
            if (onChart() && !dirty()) apply(draft.id, ctx.active(), valuesOf(script));
            check();
          });
          label.append(txt('span', '', inp.title || inp.id), field);
          params.appendChild(label);
        }
      };
      // Compiles the draft and tries it on the bars of the active chart
      function check() {
        clearTimeout(timer);
        script = compile(draft.src);
        failed = !script.ok;
        if (!script.ok) showErrors(script.errors);
        else {
          const bars = ctx.active()?.chart.getDataList() || [];
          const out = script.run(bars, valuesOf(script));
          failed = !out.ok;
          if (!out.ok) showErrors(out.errors, T('On this chart the script fails:'));
          else {
            status.textContent = '';
            marks.textContent = '';
            // A strategy says what the test on the candles of this chart gives: the full report is under the chart once it is applied
            const trades = out.strategy ? ` · ${T('Strategy: {n} trades on the loaded candles').replace('{n}', out.strategy.trades.length)}` : '';
            status.appendChild(txt('div', 'fc-scripts-ok', `${T('No errors')} · ${script.meta.overlay ? T('On the price chart') : T('Below the chart')}${trades}${dirty() ? ` · ${T('not saved')}` : draft.id ? ` · ${T('saved')}` : ''}`));
          }
        }
        renderParams();
        syncButtons();
      }
      const fill = () => {
        nameIn.value = draft.name;
        ta.value = draft.src;
        nums.dataset.n = '';
        renderNums();
        onScroll();
        renderSide();
        check();
      };
      // Another script into the editor: unsaved changes are asked about first
      function pick(make) {
        if (unsaved() && !confirm(T('Discard unsaved changes?'))) return;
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
        if (ta.value.length - (to - from) + text.length > SCRIPT_LIMITS.source) return;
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
        if (!draft.id || !confirm(T('Delete this indicator? It will be removed from all charts.'))) return;
        remove(draft.id);
        draft = list().length ? draftOf(list()[0]) : freshDraft();
        loadVals();
        fill();
        setView('list');
      });
      backBtn.addEventListener('click', () => setView('list'));
      closeBtn.addEventListener('click', () => ui.closePop());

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
      const buildHelp = () => {
        const toEditor = ui.btn('fc-ri fc-scripts-item fc-scripts-new', '');
        toEditor.appendChild(txt('b', '', `← ${T('To the editor')}`));
        toEditor.addEventListener('click', () => {
          showHelp(false);
          setView('edit');
        });
        helpBox.append(
          toEditor,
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
          if (group === 'output') helpBox.appendChild(txt('p', 'fc-scripts-text', T('plot draws a line, hist — columns from zero, hline — a level, marker — a mark on the candles where the condition is true.')));
          if (group === 'strategy') {
            helpBox.append(
              txt('p', 'fc-scripts-text', T('strategy() turns the script into a strategy that is tested on history. long and short open a position, exit closes it: an order placed on a candle is filled on the next one — at its open, or at the limit or stop price.')),
              chips(STATE),
              txt('p', 'fc-scripts-text', T('The state of the position at the close of a candle: its size (below zero — short), entry price, candles held, open profit and equity.'))
            );
          }
        }
        helpBox.append(txt('div', 'fc-hint', T('Colors')), chips(Object.keys(COLORS), (n) => `"${n}"`), txt('p', 'fc-scripts-text', T('A color is "#rrggbb" or a name; it may depend on the candle: color = close > open ? "green" : "red".')));
        const link = txt('a', 'fc-scripts-link', `${T('Full language reference')} →`);
        link.href = docsUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        helpBox.appendChild(link);
      };
      function showHelp(yes) {
        if (yes && !helpBox.children.length) buildHelp();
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
      const vv = globalThis.visualViewport;
      const fit = () => {
        const phone = getComputedStyle(box).position === 'fixed';
        box.style.height = phone && vv ? `${Math.round(vv.height)}px` : '';
        box.style.top = phone && vv ? `${Math.round(vv.offsetTop)}px` : '';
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
        dispose() {
          clearTimeout(timer);
          clearTimeout(noteTimer);
          vv?.removeEventListener('resize', fit);
          vv?.removeEventListener('scroll', fit);
          offActive();
        },
      };
      fill();
    }

    ui.topButton({ icon: ICON.fx, title: T('My indicators'), priority: 45, onClick: () => (view ? ui.closePop() : open()) });
    // Another module asks for the editor (the tester: "edit the strategy", "open an example")
    ctx.on('scripts:open', (target) => open(typeof target?.id === 'string' ? { id: target.id } : typeof target?.example === 'string' ? { example: target.example } : target?.strategy ? { strategy: true } : {}));
    // Charts that got their indicators before this module was there
    ctx.cells().forEach(announce);
    ctx.on('destroy', () => view?.dispose());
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
  },
};
