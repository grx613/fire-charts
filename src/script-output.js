// Fire Charts — the output format of a script engine: what a run of a script
// may ask the chart to draw, independent of the language it was written in.
// The formula engine (script.js) produces it, so may any other engine with the
// same interface (compile(source) → { …, run(bars) }); the "My indicators"
// module (features/scripts.js) draws only what passes normOutput() below.
// Format reference: docs/API.md, "Script output".
//
//   const out = normOutput(script.run(bars), bars.length);
//   out.plots, out.hlines, out.markers         // lines, levels, marks (as before)
//   out.labels, out.fills, out.backgrounds     // texts by condition, areas between two series, columns behind candles
//   out.barColors                              // a color per candle, or null
//   out.objects                                // labels, lines, boxes, polylines, linefills, tables alive after the last bar
//   out.candles                                // candles and bars of the script's own (open, high, low, close per bar)
//
// Drawing objects with a life of their own (made on one bar, changed and deleted
// on later bars) are kept by createObjectPool(): a per-kind cap, the oldest object
// of a kind goes first when a new one does not fit.
//
// No interface and no chart engine here: the file runs in Node tests. Texts are
// data for the canvas (fillText) only, never markup.

/** Caps of one normalized output; anything over them is dropped, never an error. */
export const OUTPUT_LIMITS = Object.freeze({
  bars: 100000, // values per series
  sets: 64, // entries of plots, hlines, markers, labels, fills, backgrounds each
  title: 80, // characters of a title
  text: 200, // characters of a label or a table cell
  lines: 10, // lines of text in one label or box
  objects: 500, // live drawing objects of one kind
  points: 2000, // points of one polyline
  cells: 500, // cells of one table
  tables: 20, // live tables
  reach: 100000, // how far (in bars) an object may stand beyond the first or the last candle
});
/** Drawing objects: the kinds and how many of each a script keeps by default. */
export const OBJECT_KINDS = Object.freeze(['labels', 'lines', 'boxes', 'polylines', 'linefills', 'tables']);
export const OBJECT_DEFAULTS = Object.freeze({ labels: 50, lines: 50, boxes: 50, polylines: 50, linefills: 50, tables: 20 });

export const PLOT_TYPES = Object.freeze(['line', 'step', 'hist', 'area', 'circles']);
export const LINE_STYLES = Object.freeze(['solid', 'dashed', 'dotted']);
export const MARKER_SHAPES = Object.freeze(['up', 'down', 'circle', 'square', 'diamond', 'cross', 'xcross', 'flag']);
export const MARKER_PLACES = Object.freeze(['above', 'below', 'top', 'bottom', 'price']);
/** Shapes of a label: a plate with a pointer to its place, a plain plate, a bare text — or a mark with the text beside it. */
export const LABEL_SHAPES = Object.freeze(['callout', 'box', 'text', ...MARKER_SHAPES]);
/** Where a label stands relative to its point; 'above-right' — up and to the right, its corner at the point. */
export const LABEL_PLACES = Object.freeze(['above', 'below', 'left', 'right', 'center', 'above-left', 'above-right', 'below-left', 'below-right']);
export const LABEL_SIZES = Object.freeze(['tiny', 'small', 'normal', 'large', 'huge']);
/** What the y of a label object means: a price, or "above the high / below the low of its candle". */
export const LABEL_YLOC = Object.freeze(['price', 'above', 'below']);
export const EXTENDS = Object.freeze(['none', 'left', 'right', 'both']);
export const ARROWS = Object.freeze(['none', 'start', 'end', 'both']);
export const ALIGNS = Object.freeze(['left', 'center', 'right']);
export const VALIGNS = Object.freeze(['top', 'middle', 'bottom']);
export const TABLE_POSITIONS = Object.freeze(['top-left', 'top-center', 'top-right', 'middle-left', 'middle-center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']);
/** The text of a box may also be sized to fit the box ('auto'). */
export const BOX_SIZES = Object.freeze([...LABEL_SIZES, 'auto']);
// Optional text styles of boxes and table cells: wrapping to the box, a monospace font, bold and italic — set only when not the default
function textStyle(o, out) {
  if (o.mono === true) out.mono = true;
  if (o.bold === true) out.bold = true;
  if (o.italic === true) out.italic = true;
  return out;
}

// ---------------------------------------------------------------- values
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
/** '#hex' in lower case, or null for anything else (no names, no rgb(), no url()). */
export const hexColor = (v) => (typeof v === 'string' && HEX.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null);
const num = (v) => (typeof v === 'number' && v - v === 0 ? v : null);
const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);
const intIn = (v, min, max, fallback) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback);
// One line of text, control characters dropped
export function cleanText(v, max = OUTPUT_LIMITS.title) {
  if (typeof v !== 'string') return '';
  let s = '';
  for (let i = 0; i < v.length && s.length < max; i++) {
    const c = v.charCodeAt(i);
    s += c < 32 || c === 127 ? ' ' : v[i];
  }
  return s;
}
// Text that may keep line breaks (labels, boxes): up to OUTPUT_LIMITS.lines lines
export function cleanLines(v, max = OUTPUT_LIMITS.text) {
  if (typeof v !== 'string') return '';
  return v.slice(0, max).split(/\r\n?|\n/).slice(0, OUTPUT_LIMITS.lines).map((line) => cleanText(line, max)).join('\n');
}
const opacityOf = (v) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : null);

// A series as an array of `count` numbers or nulls: the given array when it is
// already one, a fixed-up copy otherwise; a single number fills every bar
function seriesOf(v, count) {
  if (typeof v === 'number') return new Array(count).fill(num(v));
  if (!Array.isArray(v)) return new Array(count).fill(null);
  let clean = v.length === count;
  for (let i = 0; clean && i < count; i++) {
    const x = v[i];
    if (x !== null && !(typeof x === 'number' && x - x === 0)) clean = false;
  }
  if (clean) return v;
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = i < v.length ? num(v[i]) : null;
  return out;
}
function colorsOf(v, count) {
  if (!Array.isArray(v)) return undefined;
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = i < v.length ? hexColor(v[i]) : null;
  return out;
}
// A set of bars (`at`, ascending bar indexes inside the data) with values per
// entry in `per` (arrays of the same length as `at`): kept when it is already
// clean, sorted and filtered otherwise
function hitsOf(at, per, count) {
  if (!Array.isArray(at)) return { at: [], per: {} };
  let clean = true;
  let prev = -1;
  for (let k = 0; k < at.length && clean; k++) {
    const i = at[k];
    if (!Number.isInteger(i) || i <= prev || i >= count) clean = false;
    prev = i;
  }
  if (clean) {
    const out = {};
    for (const [key, list] of Object.entries(per)) if (Array.isArray(list)) out[key] = list.length === at.length ? list : at.map((_, k) => list[k]);
    return { at, per: out };
  }
  const order = [];
  const seen = new Set();
  for (let k = 0; k < at.length; k++) {
    const i = at[k];
    if (Number.isInteger(i) && i >= 0 && i < count && !seen.has(i)) {
      seen.add(i);
      order.push(k);
    }
  }
  order.sort((a, b) => at[a] - at[b]);
  const out = {};
  for (const [key, list] of Object.entries(per)) if (Array.isArray(list)) out[key] = order.map((k) => list[k]);
  return { at: order.map((k) => at[k]), per: out };
}
const listOf = (v, max = OUTPUT_LIMITS.sets) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : []);

// ---------------------------------------------------------------- the parts
function normPlot(p, count) {
  const type = pick(p.type, PLOT_TYPES, 'line');
  const out = { type, title: cleanText(p.title), color: hexColor(p.color), values: seriesOf(p.values, count) };
  const colors = colorsOf(p.colors, count);
  if (colors) out.colors = colors;
  if (type !== 'hist') {
    out.width = intIn(p.width, 1, 8, 1);
    out.style = pick(p.style, LINE_STYLES, 'solid');
  }
  if (p.join === true && (type === 'line' || type === 'step' || type === 'area')) out.join = true;
  if ((type === 'hist' || type === 'area') && num(p.base) !== null) out.base = p.base;
  return out;
}
const normHline = (h) => ({ title: cleanText(h.title), color: hexColor(h.color), width: intIn(h.width, 1, 8, 1), style: pick(h.style, LINE_STYLES, 'dashed'), value: num(h.value) });
function normMarker(m, count) {
  const shape = pick(m.shape, MARKER_SHAPES, 'up');
  const { at, per } = hitsOf(m.at, { y: m.y, colors: m.colors }, count);
  const out = { shape, position: pick(m.position, MARKER_PLACES, shape === 'down' ? 'above' : 'below'), title: cleanText(m.title), color: hexColor(m.color), at };
  if (per.y) out.y = per.y.map(num);
  if (per.colors) out.colors = per.colors.map(hexColor);
  if (out.position === 'price' && !out.y) out.position = shape === 'down' ? 'above' : 'below';
  return out;
}
function normLabelSet(l, count) {
  const { at, per } = hitsOf(l.at, { texts: l.texts, values: l.values, y: l.y, colors: l.colors }, count);
  const out = {
    at,
    text: l.text === null || l.text === undefined ? null : cleanText(String(l.text), OUTPUT_LIMITS.text),
    position: pick(l.position, ['above', 'below'], 'above'),
    shape: pick(l.shape, LABEL_SHAPES, 'callout'),
    size: pick(l.size, LABEL_SIZES, 'normal'),
    color: hexColor(l.color),
    textColor: hexColor(l.textColor),
    digits: intIn(l.digits, 0, 10, null),
  };
  if (per.texts) out.texts = per.texts.map((t) => cleanText(typeof t === 'string' ? t : '', OUTPUT_LIMITS.text));
  if (per.values) out.values = per.values.map(num);
  if (per.y) out.y = per.y.map(num);
  if (per.colors) out.colors = per.colors.map(hexColor);
  if (out.text === null && !out.texts) out.text = '';
  return out;
}
function normFill(f, count) {
  const out = { a: seriesOf(f.a, count), b: seriesOf(f.b, count), color: hexColor(f.color), opacity: opacityOf(f.opacity) };
  const colors = colorsOf(f.colors, count);
  if (colors) out.colors = colors;
  if (Array.isArray(f.when)) out.when = Array.from({ length: count }, (_, i) => f.when[i] === true || f.when[i] === 1);
  return out;
}
function normBackground(b, count) {
  const { at, per } = hitsOf(b.at, { colors: b.colors }, count);
  const out = { at, color: hexColor(b.color), opacity: opacityOf(b.opacity) };
  if (per.colors) out.colors = per.colors.map(hexColor);
  return out;
}

// Candles of a script (plotcandle, plotbar of Pine Script): open, high, low, close per bar; the body color
// (one, or per bar: null — no candle on that bar), the wick and the border (the body's when not given);
// none — the color is given and is na: nothing is drawn. Without a color: the up and down colors of the theme
export const CANDLE_KINDS = Object.freeze(['candle', 'bar']);
function normCandles(c, count) {
  const out = { kind: pick(c.kind, CANDLE_KINDS, 'candle'), title: cleanText(c.title), color: hexColor(c.color), wick: hexColor(c.wick), border: hexColor(c.border), open: seriesOf(c.open, count), high: seriesOf(c.high, count), low: seriesOf(c.low, count), close: seriesOf(c.close, count) };
  for (const [from, to] of [['colors', 'colors'], ['wicks', 'wicks'], ['borders', 'borders']]) {
    const list = colorsOf(c[from], count);
    if (list) out[to] = list;
  }
  if (c.none === true) out.none = true;
  return out;
}

// Drawing objects: x is a bar index (fractions and bars beyond the data are allowed), y a price
const reachOf = (count) => ({ min: -OUTPUT_LIMITS.reach, max: count - 1 + OUTPUT_LIMITS.reach });
const xOf = (v, r) => (typeof v === 'number' && v - v === 0 && v >= r.min && v <= r.max ? v : null);
function normObjects(raw, count) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const r = reachOf(count);
  const cap = (list, max = OUTPUT_LIMITS.objects) => {
    const all = Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : [];
    // The newest objects win: a producer over the cap lost the oldest ones
    return all.length > max ? all.slice(all.length - max) : all;
  };
  const idOf = (o) => (Number.isInteger(o.id) || (typeof o.id === 'string' && o.id.length <= 40) ? o.id : undefined);
  const withId = (o, out) => {
    const id = idOf(o);
    if (id !== undefined) out.id = id;
    return out;
  };
  const labels = [];
  for (const o of cap(src.labels)) {
    const x = xOf(o.x, r);
    const yloc = pick(o.yloc, LABEL_YLOC, 'price');
    const y = num(o.y);
    if (x === null || (yloc === 'price' && y === null)) continue;
    const label = {
      x, y, yloc,
      text: cleanLines(o.text),
      shape: pick(o.shape, LABEL_SHAPES, 'callout'),
      position: pick(o.position, LABEL_PLACES, 'above'),
      size: pick(o.size, LABEL_SIZES, 'normal'),
      align: pick(o.align, ALIGNS, 'center'),
      color: hexColor(o.color),
      textColor: hexColor(o.textColor),
    };
    // A hint shown when the pointer is over the label; the font: monospace, bold, italic
    const tip = cleanLines(o.tooltip);
    if (tip) label.tooltip = tip;
    for (const k of ['mono', 'bold', 'italic']) if (o[k] === true) label[k] = true;
    // A bare text outlined with `color` (the text itself in `textColor`)
    if (o.outline === true && label.shape === 'text') label.outline = true;
    labels.push(withId(o, label));
  }
  const lines = [];
  for (const o of cap(src.lines)) {
    const x1 = xOf(o.x1, r);
    const x2 = xOf(o.x2, r);
    const y1 = num(o.y1);
    const y2 = num(o.y2);
    if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
    lines.push(withId(o, { x1, y1, x2, y2, color: hexColor(o.color), width: intIn(o.width, 1, 8, 1), style: pick(o.style, LINE_STYLES, 'solid'), extend: pick(o.extend, EXTENDS, 'none'), arrows: pick(o.arrows, ARROWS, 'none') }));
  }
  const boxes = [];
  for (const o of cap(src.boxes)) {
    const left = xOf(o.left, r);
    const right = xOf(o.right, r);
    const top = num(o.top);
    const bottom = num(o.bottom);
    if (left === null || right === null || top === null || bottom === null) continue;
    const box = withId(o, {
      left: Math.min(left, right), right: Math.max(left, right), top: Math.max(top, bottom), bottom: Math.min(top, bottom),
      color: o.color === null ? null : hexColor(o.color), bg: hexColor(o.bg), width: intIn(o.width, 0, 8, 1), style: pick(o.style, LINE_STYLES, 'solid'), extend: pick(o.extend, EXTENDS, 'none'),
      text: cleanLines(o.text), textColor: hexColor(o.textColor), size: pick(o.size, BOX_SIZES, 'normal'), halign: pick(o.halign, ALIGNS, 'center'), valign: pick(o.valign, VALIGNS, 'middle'),
    });
    // The text goes on to the next line at the right edge of the box
    if (o.wrap === 'auto') box.wrap = 'auto';
    boxes.push(textStyle(o, box));
  }
  const polylines = [];
  for (const o of cap(src.polylines)) {
    const points = [];
    for (const p of Array.isArray(o.points) ? o.points.slice(0, OUTPUT_LIMITS.points) : []) {
      const x = Array.isArray(p) ? xOf(p[0], r) : null;
      const y = Array.isArray(p) ? num(p[1]) : null;
      if (x !== null && y !== null) points.push([x, y]);
    }
    if (points.length < 2) continue;
    const poly = { points, color: hexColor(o.color), width: intIn(o.width, 1, 8, 1), style: pick(o.style, LINE_STYLES, 'solid'), closed: o.closed === true, bg: hexColor(o.bg) };
    // A smooth curve through the points instead of straight pieces
    if (o.curved === true) poly.curved = true;
    polylines.push(withId(o, poly));
  }
  const ids = new Set(lines.map((l) => l.id).filter((id) => id !== undefined));
  const linefills = [];
  for (const o of cap(src.linefills)) {
    const pair = Array.isArray(o.lines) ? o.lines : [];
    // A fill whose line is gone goes with it
    if (pair.length !== 2 || !ids.has(pair[0]) || !ids.has(pair[1]) || pair[0] === pair[1]) continue;
    const fill = { lines: [pair[0], pair[1]], color: hexColor(o.color) };
    // Without its own opacity an opaque color is drawn at the usual opacity of an area
    const opacity = opacityOf(o.opacity);
    if (opacity !== null) fill.opacity = opacity;
    linefills.push(withId(o, fill));
  }
  const tables = [];
  for (const o of cap(src.tables, OUTPUT_LIMITS.tables)) {
    const cells = [];
    for (const c of Array.isArray(o.cells) ? o.cells.slice(0, OUTPUT_LIMITS.cells) : []) {
      if (!c || typeof c !== 'object') continue;
      const row = intIn(c.row, 0, 99, null);
      const col = intIn(c.col, 0, 49, null);
      if (row === null || col === null) continue;
      const cell = { row, col, text: cleanLines(typeof c.text === 'string' ? c.text : '', OUTPUT_LIMITS.text), color: hexColor(c.color), bg: hexColor(c.bg), align: pick(c.align, ALIGNS, 'left'), size: pick(c.size, LABEL_SIZES, 'normal') };
      // A title cell: in the theme's muted color unless the cell has a color of its own
      if (c.muted === true) cell.muted = true;
      if (c.valign === 'top' || c.valign === 'bottom') cell.valign = c.valign;
      // A merged cell spans `cols` columns and `rows` rows from its own; a width or height of its own — percent of the pane (0 — by the text)
      const cols = intIn(c.cols, 1, 50, 1);
      const rows = intIn(c.rows, 1, 100, 1);
      if (cols > 1) cell.cols = cols;
      if (rows > 1) cell.rows = rows;
      if (typeof c.w === 'number' && c.w > 0 && c.w <= 100) cell.w = c.w;
      if (typeof c.h === 'number' && c.h > 0 && c.h <= 100) cell.h = c.h;
      // A hint under the pointer over the cell, as at a label
      const tip = cleanLines(c.tooltip);
      if (tip) cell.tooltip = tip;
      textStyle(c, cell);
      // A number is formatted by the chart, in the language of the page
      if (num(c.value) !== null || c.value === null) {
        cell.value = num(c.value);
        cell.digits = intIn(c.digits, 0, 10, null);
      }
      cells.push(cell);
    }
    if (!cells.length) continue;
    const table = withId(o, { position: pick(o.position, TABLE_POSITIONS, 'top-right'), bg: hexColor(o.bg), border: hexColor(o.border), frame: hexColor(o.frame), cells });
    // Widths of the lines between cells and of the frame: 1 px by default, 0 — none
    if (Number.isInteger(o.borderWidth) && o.borderWidth >= 0) table.borderWidth = Math.min(8, o.borderWidth);
    if (Number.isInteger(o.frameWidth) && o.frameWidth >= 0) table.frameWidth = Math.min(8, o.frameWidth);
    tables.push(table);
  }
  return { labels, lines, boxes, polylines, linefills, tables };
}

/**
 * The output of a run as the chart draws it: every part present, every value
 * of the right kind, sizes within OUTPUT_LIMITS. `count` is the number of bars
 * the script ran on. Series that are already clean arrays are kept as they are
 * (no copy), so normalizing the output of the formula engine is cheap.
 */
export function normOutput(out, count) {
  const n = Math.max(0, Math.min(OUTPUT_LIMITS.bars, Math.floor(Number(count)) || 0));
  const o = out && typeof out === 'object' ? out : {};
  return {
    plots: listOf(o.plots).map((p) => normPlot(p, n)),
    hlines: listOf(o.hlines).map(normHline),
    markers: listOf(o.markers).map((m) => normMarker(m, n)),
    labels: listOf(o.labels).map((l) => normLabelSet(l, n)),
    fills: listOf(o.fills).map((f) => normFill(f, n)),
    backgrounds: listOf(o.backgrounds).map((b) => normBackground(b, n)),
    barColors: Array.isArray(o.barColors) ? colorsOf(o.barColors, n) : null,
    objects: normObjects(o.objects, n),
    candles: listOf(o.candles).map((c) => normCandles(c, n)),
  };
}
/** Whether a normalized output has anything the chart draws itself (beyond the engine's lines and columns). */
export const drawsExtras = (out) =>
  Boolean(out.hlines.length || out.markers.length || out.labels.length || out.fills.length || out.backgrounds.length || out.barColors || out.plots.some((p) => p.join || p.type === 'area') || OBJECT_KINDS.some((k) => out.objects[k].length) || out.candles?.some((c) => !c.none));

// ---------------------------------------------------------------- drawing objects with a life
/**
 * Live drawing objects of one run, for an engine that executes a script bar by
 * bar: an object is made on some bar, may be changed on later bars and deleted.
 * Each kind has its cap (`limits`, default OBJECT_DEFAULTS, at most
 * OUTPUT_LIMITS.objects — tables OUTPUT_LIMITS.tables); a new object over the
 * cap deletes the oldest live object of its kind first. A linefill goes when
 * either of its lines is deleted. list() is the `objects` part of the output.
 *
 *   const pool = createObjectPool({ labels: 100 });
 *   const id = pool.add('labels', { x: bar, y: high, text: 'Top' });
 *   pool.set(id, { y: high2 });
 *   pool.remove(id);
 */
export function createObjectPool(limits = {}) {
  const caps = {};
  for (const kind of OBJECT_KINDS) {
    const most = kind === 'tables' ? OUTPUT_LIMITS.tables : OUTPUT_LIMITS.objects;
    const want = limits && Number.isInteger(limits[kind]) ? limits[kind] : OBJECT_DEFAULTS[kind];
    caps[kind] = Math.max(1, Math.min(most, want));
  }
  const live = Object.fromEntries(OBJECT_KINDS.map((k) => [k, new Map()])); // kind → id → props, in the order of creation
  const kindOf = new Map(); // id → kind
  let next = 1;
  let dropped = 0;
  const own = (props) => {
    const o = {};
    if (props && typeof props === 'object') for (const [k, v] of Object.entries(props)) if (k !== 'id' && k !== '__proto__') o[k] = v;
    return o;
  };
  function remove(id) {
    const kind = kindOf.get(id);
    if (!kind) return false;
    live[kind].delete(id);
    kindOf.delete(id);
    if (kind === 'lines') {
      for (const [fid, f] of live.linefills) if (Array.isArray(f.lines) && f.lines.includes(id)) remove(fid);
    }
    return true;
  }
  return {
    caps: { ...caps },
    /** A new object of `kind`; returns its id (a positive whole number), or 0 for an unknown kind. */
    add(kind, props) {
      const map = live[kind];
      if (!map || !Object.hasOwn(live, kind)) return 0;
      while (map.size >= caps[kind]) {
        remove(map.keys().next().value);
        dropped++;
      }
      const id = next++;
      map.set(id, own(props));
      kindOf.set(id, kind);
      return id;
    },
    /** The live object (read only by convention), or null when it was deleted. */
    get: (id) => {
      const kind = kindOf.get(id);
      return kind ? live[kind].get(id) : null;
    },
    /** Changes some fields of a live object; false when it was deleted. */
    set(id, patch) {
      const kind = kindOf.get(id);
      if (!kind) return false;
      Object.assign(live[kind].get(id), own(patch));
      return true;
    },
    remove,
    kindOf: (id) => kindOf.get(id) || null,
    count: (kind) => live[kind]?.size || 0,
    /** The live objects of one kind as they are kept (no copies, read only by convention), oldest first. */
    items: (kind) => (Object.hasOwn(live, kind) ? [...live[kind].values()] : []),
    /** How many objects were deleted because their kind was full. */
    dropped: () => dropped,
    /** The `objects` part of a run output: copies of the live objects with their ids, oldest first. */
    list() {
      const out = {};
      for (const kind of OBJECT_KINDS) out[kind] = [...live[kind]].map(([id, o]) => ({ ...o, id }));
      return out;
    },
  };
}

/** A bar index for a time: the bar that holds it, fractional between bars, extrapolated by the last step beyond the data. */
export function indexOfTime(times, t) {
  const n = Array.isArray(times) ? times.length : 0;
  if (!n || typeof t !== 'number' || t - t !== 0) return null;
  if (n === 1) return 0;
  if (t <= times[0]) return (t - times[0]) / (times[1] - times[0] || 1);
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / (times[n - 1] - times[n - 2] || 1);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - times[lo]) / (times[hi] - times[lo] || 1);
}

// ---------------------------------------------------------------- numbers in texts
const formats = new Map();
const formatter = (lang, min, max, compact) => {
  const key = `${lang}|${min}|${max}|${compact ? 1 : 0}`;
  let f = formats.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(lang || 'en', compact ? { notation: 'compact', maximumFractionDigits: max } : { minimumFractionDigits: min, maximumFractionDigits: max });
    } catch {
      f = new Intl.NumberFormat('en', { minimumFractionDigits: min, maximumFractionDigits: max });
    }
    if (formats.size > 200) formats.clear();
    formats.set(key, f);
  }
  return f;
};
/** Decimals for a value shown without an explicit number of digits, by its size. */
export const autoDigits = (v) => {
  const a = Math.abs(v);
  return !(a > 0) ? 2 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : a >= 0.0001 ? 6 : 8;
};
/**
 * A number for a label or a table in the language `lang`: `digits` decimals,
 * or by default as many as its size needs with the trailing zeros dropped (a
 * million and more — "1.2M" in that language). `sign` puts "+" before a
 * positive number; a negative one has "−". No value — "—".
 */
export function formatValue(v, digits = null, lang = 'en', sign = false) {
  if (typeof v !== 'number' || v - v !== 0) return '—';
  const a = Math.abs(v);
  let text;
  if (digits === null || digits === undefined) text = a >= 1e6 ? formatter(lang, 0, 2, true).format(a) : formatter(lang, 0, autoDigits(a), false).format(a);
  else text = formatter(lang, digits, digits, false).format(a);
  // A number rounded to zero has no sign
  const zero = /^[^1-9]*$/.test(text);
  return `${v < 0 && !zero ? '−' : sign && v > 0 && !zero ? '+' : ''}${text}`;
}
/** Whether a label text asks for a value: "{}" or "{value}" (the value), "{+}" (with its sign). */
export const wantsValue = (text) => typeof text === 'string' && (text.includes('{}') || text.includes('{+}') || text.includes('{value}'));
/**
 * The text of a label with its value put in: every "{}" and "{value}" becomes the value,
 * "{+}" — the value with its sign; a value without a place in the text is
 * added after a space. `value` undefined — the text as it is.
 */
export function fillValue(text, value, digits = null, lang = 'en') {
  const t = typeof text === 'string' ? text : '';
  if (value === undefined) return t;
  if (!wantsValue(t)) return t ? `${t} ${formatValue(value, digits, lang)}` : formatValue(value, digits, lang);
  return t.replace(/\{(?:\+|value)?\}/g, (m) => formatValue(value, digits, lang, m === '{+}'));
}
