// Fire Charts — Pine Script compatible mode: drawing objects label.*, line.*,
// linefill.*, polyline.* and chart.point.*, with the constants of their styles.
// An object is made on some bar (label.new, line.new…), lives until the script
// deletes it or the cap of its kind pushes it out (objects.js), may be changed
// on any later bar (set_*) and read back (get_*); the chart draws the objects
// alive after the last bar. Names and behavior follow the language; the code is
// ours. docs/COMPAT.md, "Drawing objects".
import { def, defVar, defConst, NA_METHODS } from '../registry.js';
import { fail } from '../errors.js';
import { isNa, num, truthy, textOf, PArray, PObj, PRef, spend, normColor, outColor, PALETTE } from '../values.js';
import { registerKind, addObject, alive, removeObject, liveOf } from '../objects.js';
import { langTimes } from './time.js';

// ---------------------------------------------------------------- constants
// label.style_* → [shape, place] of the output format (script-output.js: LABEL_SHAPES, LABEL_PLACES):
// a plate whose pointer looks down stands above its point, and so on
export const LABEL_STYLES = Object.freeze({
  label_down: ['callout', 'above'],
  label_up: ['callout', 'below'],
  label_left: ['callout', 'right'],
  label_right: ['callout', 'left'],
  label_lower_left: ['callout', 'above-right'],
  label_lower_right: ['callout', 'above-left'],
  label_upper_left: ['callout', 'below-right'],
  label_upper_right: ['callout', 'below-left'],
  label_center: ['box', 'center'],
  none: ['text', 'center'],
  text_outline: ['text', 'center'],
  xcross: ['xcross', 'center'],
  cross: ['cross', 'center'],
  triangleup: ['up', 'center'],
  triangledown: ['down', 'center'],
  arrowup: ['up', 'center'],
  arrowdown: ['down', 'center'],
  flag: ['flag', 'center'],
  circle: ['circle', 'center'],
  square: ['square', 'center'],
  diamond: ['diamond', 'center'],
});
for (const s of Object.keys(LABEL_STYLES)) defConst(`label.style_${s}`, s);
// line.style_*: the dash and the arrows
const LINE_STYLES = Object.freeze({ solid: ['solid', 'none'], dotted: ['dotted', 'none'], dashed: ['dashed', 'none'], arrow_left: ['solid', 'start'], arrow_right: ['solid', 'end'], arrow_both: ['solid', 'both'] });
for (const s of Object.keys(LINE_STYLES)) defConst(`line.style_${s}`, s);
// text.format_*: they add up (bold + italic)
defConst('text.format_none', 0);
defConst('text.format_bold', 1);
defConst('text.format_italic', 2);

const BLUE = PALETTE.blue;
const XLOC = new Set(['bar_index', 'bar_time']);
const YLOC = { price: 'price', abovebar: 'above', belowbar: 'below' };
const EXTEND = new Set(['none', 'left', 'right', 'both']);
const SIZES = new Set(['tiny', 'small', 'normal', 'large', 'huge']);
const ALIGN = new Set(['left', 'center', 'right']);
const xlocOf = (v, dflt = 'bar_index') => (XLOC.has(v) ? v : dflt);
const ylocOf = (v, dflt = 'price') => (Object.hasOwn(YLOC, v) ? v : dflt);
const textArg = (v) => (v === undefined || isNa(v) ? '' : typeof v === 'string' ? v : textOf(v));

// A color of the language → the output: '#rrggbb' or '#rrggbbaa'; na or a fully transparent one — '#00000000' (nothing drawn)
export function objColor(c) {
  const n = typeof c === 'string' ? normColor(c) : NaN;
  return (typeof n === 'string' && outColor(n)) || '#00000000';
}
// size.* of the language (or a size in points, version 6) → a size of the output; size.auto is small
export function sizeOf(v) {
  if (typeof v === 'number' && v === v) return v < 9 ? 'tiny' : v < 11 ? 'small' : v < 14 ? 'normal' : v < 20 ? 'large' : 'huge';
  if (v === 'auto') return 'small';
  return SIZES.has(v) ? v : 'normal';
}

// ---------------------------------------------------------------- chart.point
// A point is an object with fields, like the script's own types: p.index, p.time, p.price, p.price := …
const POINT = { name: 'chart.point', fields: ['index', 'time', 'price'].map((name) => ({ name, def: null, blank: NaN })), index: new Map([['index', 0], ['time', 1], ['price', 2]]) };
const point = (index, time, price) => new PObj(POINT, [num(index), num(time), num(price)]);
const isPoint = (v) => v instanceof PObj && v.def.name === 'chart.point';
export const pointFields = (p) => (isPoint(p) ? { index: p.v[0], time: p.v[1], price: p.v[2] } : null);
// The x of a point for an object placed by `xloc`: the index or the time field
const pointX = (p, xloc) => (xloc === 'bar_time' ? p.v[1] : p.v[0]);
def('chart.point.new', 'time, index, price', (rt, st, [t, i, p]) => point(i, t, p));
def('chart.point.from_index', 'index, price', (rt, st, [i, p]) => point(i, NaN, p));
def('chart.point.from_time', 'time, price', (rt, st, [t, p]) => point(NaN, t, p));
// The point of the current bar: its index and its time
def('chart.point.now', 'price?', (rt, st, [p]) => point(rt.i, langTimes(rt).t[rt.i], p === undefined ? rt.c[rt.i] : p));
def('chart.point.copy', 'id', (rt, st, [p]) => (isPoint(p) ? point(p.v[0], p.v[1], p.v[2]) : NaN));

// ---------------------------------------------------------------- shared
// The handle of a live object of `space`, or null: na, a deleted object and an object of another kind are left alone
const handle = (id, space) => (id instanceof PRef && id.space === space ? id : null);
// A function of one object: f(state, args) on the object's state; na or another kind — na
function onObject(space, name, params, fn, opts) {
  NA_METHODS.add(name);
  def(`${space}.${name}`, `id, ${params}`.replace(/, $/, ''), (rt, st, args, node) => {
    const ref = handle(args[0], space);
    if (!ref) return NaN;
    return fn(ref.s, args, rt, ref, node);
  }, opts);
}
// The overload with chart.point: `pts` points stand first in place of `coords` coordinates of
// the other form; the positional arguments after them go to the parameters after the coordinates
function pointForm(vals, npos, pts, coords) {
  const out = vals.slice();
  for (let j = coords; j < out.length; j++) {
    const from = j - coords + pts;
    out[j] = from < npos ? vals[from] : vals[j];
  }
  return out;
}
const copyOf = (space) => (rt, st, [id], node) => {
  const ref = handle(id, space);
  if (!ref) return NaN;
  spend(rt, 4, node);
  return addObject(rt, space, { ...ref.s });
};
const deleteOf = (space) => (rt, st, [id]) => {
  const ref = handle(id, space);
  if (ref) removeObject(rt, ref);
  return NaN;
};
// An object not made yet (na): x.delete() and x.copy() do nothing, as the functions do
NA_METHODS.add('delete');
NA_METHODS.add('copy');
// label.all, line.all…: the live objects, oldest first — a new array on every read
const allOf = (space) => (rt) => {
  const list = liveOf(rt, space);
  rt.ops += list.length + 1;
  return new PArray(space, list);
};

// ---------------------------------------------------------------- label
const LABEL_NEW = 'x?, y?, text?, xloc?, yloc?, color?, style?, textcolor?, size?, textalign?, tooltip?, text_font_family?, force_overlay?, text_formatting?, point?';
const LABEL_POINT = 14; // the slot of the named `point`
def('label.new', LABEL_NEW, (rt, st, vals, node) => {
  let a = vals;
  let pt = null;
  if (isPoint(vals[0])) {
    pt = vals[0];
    a = pointForm(vals, node.list.length, 1, 2);
  } else if (isPoint(vals[LABEL_POINT])) pt = vals[LABEL_POINT];
  else if (vals[0] === undefined && vals[1] === undefined) throw fail('E_ARG_MISSING', node, { name: 'label.new', arg: 'x' });
  const xloc = xlocOf(a[3]);
  spend(rt, 4, node);
  return addObject(rt, 'label', {
    x: pt ? pointX(pt, xloc) : num(a[0]),
    y: pt ? pt.v[2] : num(a[1]),
    text: textArg(a[2]),
    xloc,
    yloc: ylocOf(a[4]),
    color: a[5] === undefined ? BLUE : a[5],
    style: Object.hasOwn(LABEL_STYLES, a[6]) ? a[6] : 'label_down',
    textcolor: a[7],
    size: a[8],
    textalign: a[9],
    tooltip: textArg(a[10]),
    font: a[11],
    formatting: a[13],
  });
}, { draws: true });
def('label.copy', 'id', copyOf('label'), { draws: true });
def('label.delete', 'id', deleteOf('label'));
defVar('label.all', allOf('label'));
onObject('label', 'get_x', '', (s) => s.x);
onObject('label', 'get_y', '', (s) => s.y);
onObject('label', 'get_text', '', (s) => s.text);
const labelSet = (name, params, fn) => onObject('label', name, params, (s, a) => {
  fn(s, a);
  return NaN;
});
labelSet('set_x', 'x', (s, [, x]) => (s.x = num(x)));
labelSet('set_y', 'y', (s, [, y]) => (s.y = num(y)));
labelSet('set_xy', 'x, y', (s, [, x, y]) => {
  s.x = num(x);
  s.y = num(y);
});
labelSet('set_point', 'point', (s, [, p]) => {
  if (!isPoint(p)) return;
  s.x = pointX(p, s.xloc);
  s.y = p.v[2];
});
labelSet('set_xloc', 'x, xloc', (s, [, x, xloc]) => {
  s.x = num(x);
  s.xloc = xlocOf(xloc, s.xloc);
});
labelSet('set_yloc', 'yloc', (s, [, yloc]) => (s.yloc = ylocOf(yloc, s.yloc)));
labelSet('set_text', 'text', (s, [, t]) => (s.text = textArg(t)));
labelSet('set_color', 'color', (s, [, c]) => (s.color = c));
labelSet('set_textcolor', 'textcolor', (s, [, c]) => (s.textcolor = c));
labelSet('set_style', 'style', (s, [, v]) => {
  if (Object.hasOwn(LABEL_STYLES, v)) s.style = v;
});
labelSet('set_size', 'size', (s, [, v]) => (s.size = v));
labelSet('set_textalign', 'textalign', (s, [, v]) => (s.textalign = v));
labelSet('set_tooltip', 'tooltip', (s, [, v]) => (s.tooltip = textArg(v)));
labelSet('set_text_font_family', 'text_font_family', (s, [, v]) => (s.font = v));
labelSet('set_text_formatting', 'text_formatting', (s, [, v]) => (s.formatting = v));

/** A label of the language → a label object of the output format. */
export function labelOut(s, ctx) {
  const [shape, position] = LABEL_STYLES[s.style] || LABEL_STYLES.label_down;
  // label.style_text_outline: a bare text outlined with the color of the label
  const outline = s.style === 'text_outline';
  const text = shape === 'text' && !outline;
  const out = {
    x: ctx.x(s.x, s.xloc),
    y: typeof s.y === 'number' && s.y === s.y ? s.y : null,
    yloc: YLOC[s.yloc] || 'price',
    text: s.text,
    shape,
    position,
    size: sizeOf(s.size),
    align: ALIGN.has(s.textalign) ? s.textalign : 'center',
    // A bare text has no plate: its color is the text color (the theme's when not given)
    color: text ? null : objColor(s.color),
    textColor: s.textcolor === undefined ? null : objColor(s.textcolor),
  };
  if (outline) out.outline = true;
  if (s.tooltip) out.tooltip = s.tooltip;
  if (s.font === 'monospace') out.mono = true;
  const fmt = num(s.formatting);
  if (fmt === fmt && fmt > 0) {
    if (fmt & 1) out.bold = true;
    if (fmt & 2) out.italic = true;
  }
  return out.x === null ? null : out;
}
registerKind('label', labelOut);

// ---------------------------------------------------------------- line
const LINE_NEW = 'x1?, y1?, x2?, y2?, xloc?, extend?, color?, style?, width?, force_overlay?, first_point?, second_point?';
def('line.new', LINE_NEW, (rt, st, vals, node) => {
  let a = vals;
  let p1 = null;
  let p2 = null;
  if (isPoint(vals[0])) {
    p1 = vals[0];
    p2 = vals[1];
    a = pointForm(vals, node.list.length, 2, 4);
  } else if (isPoint(vals[10])) {
    p1 = vals[10];
    p2 = vals[11];
  } else if (vals[0] === undefined) throw fail('E_ARG_MISSING', node, { name: 'line.new', arg: 'x1' });
  if ((p1 || p2) && !(isPoint(p1) && isPoint(p2))) throw fail('E_ARG_MISSING', node, { name: 'line.new', arg: 'second_point' });
  const xloc = xlocOf(a[4]);
  spend(rt, 4, node);
  return addObject(rt, 'line', {
    x1: p1 ? pointX(p1, xloc) : num(a[0]),
    y1: p1 ? p1.v[2] : num(a[1]),
    x2: p2 ? pointX(p2, xloc) : num(a[2]),
    y2: p2 ? p2.v[2] : num(a[3]),
    xloc,
    extend: EXTEND.has(a[5]) ? a[5] : 'none',
    color: a[6] === undefined ? BLUE : a[6],
    style: Object.hasOwn(LINE_STYLES, a[7]) ? a[7] : 'solid',
    width: a[8] === undefined ? 1 : num(a[8]),
  });
}, { draws: true });
def('line.copy', 'id', copyOf('line'), { draws: true });
def('line.delete', 'id', deleteOf('line'));
defVar('line.all', allOf('line'));
onObject('line', 'get_x1', '', (s) => s.x1);
onObject('line', 'get_y1', '', (s) => s.y1);
onObject('line', 'get_x2', '', (s) => s.x2);
onObject('line', 'get_y2', '', (s) => s.y2);
// The price of the line at bar `x`, as if it went on both ways; a line by time takes the time of that bar
onObject('line', 'get_price', 'x', (s, [, x], rt) => {
  let at = num(x);
  if (s.xloc === 'bar_time') {
    const k = Math.round(at);
    at = k >= 0 && k < rt.n ? langTimes(rt).t[k] : NaN;
  }
  if (s.x1 === s.x2) return NaN;
  return s.y1 + ((at - s.x1) * (s.y2 - s.y1)) / (s.x2 - s.x1);
});
const lineSet = (name, params, fn) => onObject('line', name, params, (s, a) => {
  fn(s, a);
  return NaN;
});
lineSet('set_x1', 'x', (s, [, x]) => (s.x1 = num(x)));
lineSet('set_y1', 'y', (s, [, y]) => (s.y1 = num(y)));
lineSet('set_x2', 'x', (s, [, x]) => (s.x2 = num(x)));
lineSet('set_y2', 'y', (s, [, y]) => (s.y2 = num(y)));
lineSet('set_xy1', 'x, y', (s, [, x, y]) => {
  s.x1 = num(x);
  s.y1 = num(y);
});
lineSet('set_xy2', 'x, y', (s, [, x, y]) => {
  s.x2 = num(x);
  s.y2 = num(y);
});
lineSet('set_first_point', 'point', (s, [, p]) => {
  if (!isPoint(p)) return;
  s.x1 = pointX(p, s.xloc);
  s.y1 = p.v[2];
});
lineSet('set_second_point', 'point', (s, [, p]) => {
  if (!isPoint(p)) return;
  s.x2 = pointX(p, s.xloc);
  s.y2 = p.v[2];
});
lineSet('set_xloc', 'x1, x2, xloc', (s, [, x1, x2, xloc]) => {
  s.x1 = num(x1);
  s.x2 = num(x2);
  s.xloc = xlocOf(xloc, s.xloc);
});
lineSet('set_extend', 'extend', (s, [, v]) => {
  if (EXTEND.has(v)) s.extend = v;
});
lineSet('set_color', 'color', (s, [, c]) => (s.color = c));
lineSet('set_style', 'style', (s, [, v]) => {
  if (Object.hasOwn(LINE_STYLES, v)) s.style = v;
});
lineSet('set_width', 'width', (s, [, w]) => (s.width = num(w)));

const widthOf = (w) => (typeof w === 'number' && w === w ? Math.max(1, Math.min(8, Math.round(w))) : 1);
/** A line of the language → a line object of the output format. */
export function lineOut(s, ctx) {
  const [style, arrows] = LINE_STYLES[s.style] || LINE_STYLES.solid;
  const x1 = ctx.x(s.x1, s.xloc);
  const x2 = ctx.x(s.x2, s.xloc);
  const ok = (v) => typeof v === 'number' && v === v;
  if (x1 === null || x2 === null || !ok(s.y1) || !ok(s.y2)) return null;
  return { x1, y1: s.y1, x2, y2: s.y2, color: objColor(s.color), width: widthOf(s.width), style, extend: s.extend, arrows };
}
registerKind('line', lineOut);

// ---------------------------------------------------------------- linefill
// The pair of lines of each live fill: one fill between two lines — a new one replaces the old
const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
def('linefill.new', 'line1, line2, color', (rt, st, [l1, l2, color], node) => {
  const a = handle(l1, 'line');
  const b = handle(l2, 'line');
  if (!a || !b || a === b) return NaN;
  spend(rt, 4, node);
  const pairs = rt.fillPairs || (rt.fillPairs = new Map());
  const key = pairKey(a.id, b.id);
  const old = pairs.get(key);
  if (old) removeObject(rt, old);
  const ref = addObject(rt, 'linefill', { line1: a, line2: b, color }, { lines: [a.id, b.id] });
  pairs.set(key, ref);
  return ref;
}, { draws: true });
def('linefill.delete', 'id', deleteOf('linefill'));
defVar('linefill.all', allOf('linefill'));
onObject('linefill', 'get_line1', '', (s) => s.line1);
onObject('linefill', 'get_line2', '', (s) => s.line2);
onObject('linefill', 'set_color', 'color', (s, [, c]) => {
  s.color = c;
  return NaN;
});
/** A linefill → the output: the ids of its two lines (the fill goes with either). */
export const linefillOut = (s, ctx) => (alive(ctx.rt, s.line1, 'line') && alive(ctx.rt, s.line2, 'line') ? { lines: [s.line1.id, s.line2.id], color: objColor(s.color), opacity: 1 } : null);
registerKind('linefill', linefillOut);

// ---------------------------------------------------------------- polyline
// The points are copied when the polyline is made: changing the array or the points afterwards does not move it
const POLY_POINTS = 10000;
def('polyline.new', 'points, curved?, closed?, xloc?, line_color?, fill_color?, line_style?, line_width?, force_overlay?', (rt, st, [pts, curved, closed, xloc, lineColor, fillColor, style, width], node) => {
  if (!(pts instanceof PArray)) {
    if (isNa(pts)) return NaN;
    throw fail('E_ARG_TYPE', node, { name: 'polyline.new', arg: 'points' });
  }
  const list = pts.a;
  if (list.length > POLY_POINTS) throw fail('E_ITEMS', node, { max: POLY_POINTS });
  spend(rt, list.length + 4, node);
  const at = xlocOf(xloc);
  const points = [];
  for (const p of list) if (isPoint(p)) points.push([pointX(p, at), p.v[2]]);
  return addObject(rt, 'polyline', {
    points,
    curved: truthy(curved),
    closed: truthy(closed),
    xloc: at,
    color: lineColor === undefined ? BLUE : lineColor,
    fill: fillColor,
    style: Object.hasOwn(LINE_STYLES, style) ? style : 'solid',
    width: width === undefined ? 1 : num(width),
  });
}, { draws: true });
def('polyline.delete', 'id', deleteOf('polyline'));
defVar('polyline.all', allOf('polyline'));
/** A polyline → the output: points with na coordinates are left out. */
export function polylineOut(s, ctx) {
  const points = [];
  for (const [x, y] of s.points) {
    const bx = ctx.x(x, s.xloc);
    if (bx !== null && typeof y === 'number' && y === y) points.push([bx, y]);
  }
  if (points.length < 2) return null;
  const out = { points, color: objColor(s.color), width: widthOf(s.width), style: (LINE_STYLES[s.style] || LINE_STYLES.solid)[0], closed: s.closed };
  // No fill color (na, transparent) — no fill
  const bg = typeof s.fill === 'string' ? outColor(normColor(s.fill)) : null;
  if (bg) out.bg = bg;
  if (s.curved) out.curved = true;
  return out;
}
registerKind('polyline', polylineOut);
