// Fire Charts — Pine Script compatible mode: box.* and table.*. A box is a
// rectangle between two bars and two prices, with a border, a fill and a text
// inside; a table is a grid of cells fixed in a corner of the pane (the usual
// "dashboard" of a script: made once with `var`, filled on barstate.islast).
// Both are drawing objects of the run (objects.js): a handle (PRef) holds the
// state in the values of the language — what the get_*() functions return —
// and the converters at the end of this file turn the live ones into boxes and
// tables of the shared output format (script-output.js, docs/API.md, "Drawing
// objects"). Names and behavior follow the language; the code is ours.
// docs/COMPAT.md, "Boxes and tables".
import { def, defVar, FUNCS, NA_METHODS } from '../registry.js';
import { fail } from '../errors.js';
import { isNa, num, int, textOf, spend, outColor, PArray, PObj, PRef, PALETTE } from '../values.js';
import { addObject, alive, removeObject, liveOf, registerKind } from '../objects.js';

// The border styles of a box are line.style_*, text formatting — text.format_* (draw-lines.js defines them)
const FMT = { bold: 1, italic: 2 };

// ---------------------------------------------------------------- values of the language → the output format
const BLUE = PALETTE.blue;
const BLACK = PALETTE.black;
const NONE = '#00000000'; // a fully transparent color: nothing drawn (null would mean "the theme's color")
// A color of the script for the chart: na or fully transparent — nothing drawn
const paint = (c) => (typeof c === 'string' && c.length === 9 && !c.endsWith('00') ? outColor(c) : NONE);
const styleOf = (v) => (typeof v === 'string' && v.includes('dot') ? 'dotted' : typeof v === 'string' && v.includes('dash') ? 'dashed' : 'solid');
const EXTEND = new Set(['none', 'left', 'right', 'both']);
const extendOf = (v) => (EXTEND.has(v) ? v : 'none');
const halignOf = (v) => (v === 'left' || v === 'right' ? v : 'center');
const valignOf = (v) => (v === 'top' || v === 'bottom' ? v : 'middle');
const SIZES = new Set(['tiny', 'small', 'normal', 'large', 'huge']);
// size.* or (version 6) a size in typographic points; 'auto' (or 0) — `auto`
function sizeOf(v, auto) {
  if (typeof v === 'string') return SIZES.has(v) ? v : v === 'auto' ? auto : 'normal';
  const pt = num(v);
  if (!(pt === pt)) return auto;
  if (pt <= 0) return auto;
  return pt < 10 ? 'tiny' : pt < 13 ? 'small' : pt < 17 ? 'normal' : pt < 24 ? 'large' : 'huge';
}
// text_formatting: the sum of the flags text.format_bold (1) and text.format_italic (2)
function formatOf(v, out) {
  const n = typeof v === 'number' && v === v ? v : 0;
  if (n & FMT.bold) out.bold = true;
  if (n & FMT.italic) out.italic = true;
  return out;
}
const textIn = (v) => (isNa(v) ? '' : typeof v === 'string' ? v : textOf(v));
const given = (v, dflt) => (v === undefined ? dflt : v);
const widthOf = (v, dflt) => {
  const w = int(v);
  return w === w ? Math.max(0, Math.min(8, w)) : dflt;
};

// A point of the language (chart.point: index, time, price) — read by its fields, whichever family makes it
function pointOf(v) {
  if (v instanceof PObj && v.def && v.def.index && v.def.index.has('price')) {
    const at = (k) => (v.def.index.has(k) ? v.v[v.def.index.get(k)] : NaN);
    return { index: num(at('index')), time: num(at('time')), price: num(at('price')) };
  }
  if (v instanceof PRef && v.s && 'price' in v.s) return { index: num(v.s.index), time: num(v.s.time), price: num(v.s.price) };
  return null;
}
const xOfPoint = (p, xloc) => (xloc === 'bar_time' ? p.time : p.index);

// ---------------------------------------------------------------- box.*
// The state of a box: the arguments of box.new() as the language has them
const box = (rt, ref) => (alive(rt, ref, 'box') ? ref.s : null);
const BOX_PARAMS = 'left?, top?, right?, bottom?, border_color?, border_width?, border_style?, extend?, xloc?, bgcolor?, text?, text_size?, text_color?, text_halign?, text_valign?, text_wrap?, text_font_family?, force_overlay?, text_formatting?, top_left?, bottom_right?';
def('box.new', BOX_PARAMS, (rt, st, args, node) => {
  let a = args;
  // box.new(top_left, bottom_right, …): two points instead of four coordinates, the rest moves by two places
  const p1 = pointOf(a[0]) || pointOf(a[19]);
  const p2 = pointOf(a[1]) || pointOf(a[20]);
  if (p1 && p2) {
    a = a.slice();
    if (pointOf(args[0])) {
      const positional = node.list.length;
      for (let k = positional - 1; k >= 2; k--) a[k + 2] = args[k];
      a[2] = a[3] = undefined;
    }
  }
  const xloc = a[8] === 'bar_time' ? 'bar_time' : 'bar_index';
  const s = {
    left: p1 && p2 ? xOfPoint(p1, xloc) : num(a[0]),
    top: p1 && p2 ? p1.price : num(a[1]),
    right: p1 && p2 ? xOfPoint(p2, xloc) : num(a[2]),
    bottom: p1 && p2 ? p2.price : num(a[3]),
    xloc,
    border_color: given(a[4], BLUE),
    border_width: widthOf(a[5], 1),
    border_style: given(a[6], 'solid'),
    extend: given(a[7], 'none'),
    bgcolor: given(a[9], BLUE),
    text: textIn(a[10]),
    text_size: given(a[11], 'auto'),
    text_color: given(a[12], BLACK),
    text_halign: given(a[13], 'center'),
    text_valign: given(a[14], 'center'),
    text_wrap: given(a[15], 'none'),
    text_font_family: given(a[16], 'default'),
    text_formatting: given(a[18], 0),
  };
  return addObject(rt, 'box', s);
}, { draws: true });
def('box.copy', 'id', (rt, st, [id]) => (id instanceof PRef && id.space === 'box' ? addObject(rt, 'box', { ...id.s }) : NaN), { draws: true });
def('box.delete', 'id', (rt, st, [id]) => {
  if (id instanceof PRef && id.space === 'box') removeObject(rt, id);
});
defVar('box.all', (rt) => new PArray('box', liveOf(rt, 'box')));
// Getters read the state of the handle (a deleted box keeps its last values); na — na
const getter = (field) => (rt, st, [id]) => (id instanceof PRef && id.space === 'box' ? id.s[field] : NaN);
def('box.get_left', 'id', getter('left'));
def('box.get_right', 'id', getter('right'));
def('box.get_top', 'id', getter('top'));
def('box.get_bottom', 'id', getter('bottom'));
// Setters change a live box; on na or a deleted box they do nothing
const setter = (params, apply) =>
  def(`box.${params[0]}`, `id, ${params[1]}`, (rt, st, [id, ...v]) => {
    const s = box(rt, id);
    if (s) apply(s, v);
  });
setter(['set_left', 'left'], (s, [v]) => (s.left = num(v)));
setter(['set_right', 'right'], (s, [v]) => (s.right = num(v)));
setter(['set_top', 'top'], (s, [v]) => (s.top = num(v)));
setter(['set_bottom', 'bottom'], (s, [v]) => (s.bottom = num(v)));
setter(['set_lefttop', 'left, top'], (s, [l, t]) => Object.assign(s, { left: num(l), top: num(t) }));
setter(['set_rightbottom', 'right, bottom'], (s, [r, b]) => Object.assign(s, { right: num(r), bottom: num(b) }));
setter(['set_top_left_point', 'point'], (s, [p]) => {
  const q = pointOf(p);
  if (q) Object.assign(s, { left: xOfPoint(q, s.xloc), top: q.price });
});
setter(['set_bottom_right_point', 'point'], (s, [p]) => {
  const q = pointOf(p);
  if (q) Object.assign(s, { right: xOfPoint(q, s.xloc), bottom: q.price });
});
setter(['set_xloc', 'left, right, xloc'], (s, [l, r, x]) => Object.assign(s, { left: num(l), right: num(r), xloc: x === 'bar_time' ? 'bar_time' : 'bar_index' }));
setter(['set_bgcolor', 'color'], (s, [v]) => (s.bgcolor = v));
setter(['set_border_color', 'color'], (s, [v]) => (s.border_color = v));
setter(['set_border_width', 'width'], (s, [v]) => (s.border_width = widthOf(v, 1)));
setter(['set_border_style', 'style'], (s, [v]) => (s.border_style = v));
setter(['set_extend', 'extend'], (s, [v]) => (s.extend = v));
setter(['set_text', 'text'], (s, [v]) => (s.text = textIn(v)));
setter(['set_text_color', 'text_color'], (s, [v]) => (s.text_color = v));
setter(['set_text_size', 'text_size'], (s, [v]) => (s.text_size = v));
setter(['set_text_halign', 'text_halign'], (s, [v]) => (s.text_halign = v));
setter(['set_text_valign', 'text_valign'], (s, [v]) => (s.text_valign = v));
setter(['set_text_wrap', 'text_wrap'], (s, [v]) => (s.text_wrap = v));
setter(['set_text_font_family', 'text_font_family'], (s, [v]) => (s.text_font_family = v));
setter(['set_text_formatting', 'text_formatting'], (s, [v]) => (s.text_formatting = v));

registerKind('box', (s, ctx) => {
  const left = ctx.x(s.left, s.xloc);
  const right = ctx.x(s.right, s.xloc);
  if (left === null || right === null || !(s.top - s.top === 0) || !(s.bottom - s.bottom === 0)) return null;
  const out = {
    left, right, top: s.top, bottom: s.bottom,
    color: s.border_width > 0 ? paint(s.border_color) : NONE,
    width: s.border_width,
    style: styleOf(s.border_style),
    extend: extendOf(s.extend),
    bg: paint(s.bgcolor),
    text: s.text,
    textColor: paint(s.text_color),
    size: sizeOf(s.text_size, 'auto'),
    halign: halignOf(s.text_halign),
    valign: valignOf(s.text_valign),
  };
  if (s.text_wrap === 'auto') out.wrap = 'auto';
  if (s.text_font_family === 'monospace') out.mono = true;
  return formatOf(s.text_formatting, out);
});

// ---------------------------------------------------------------- table.*
// A table: its place, its size, colors and widths, cells by row * KEY + column, merged ranges
const KEY = 1024;
const MOST = 1000; // columns or rows of one table (the output keeps 50 × 100 cells, 500 at most)
const POSITIONS = new Set(['top_left', 'top_center', 'top_right', 'middle_left', 'middle_center', 'middle_right', 'bottom_left', 'bottom_center', 'bottom_right']);
const positionOf = (v) => (POSITIONS.has(v) ? v : 'top_right');
const table = (rt, ref) => (alive(rt, ref, 'table') ? ref.s : null);
// One table per place: a new table (or a table moved there) takes the place of the one that stood there
function takePlace(rt, ref, position) {
  for (const other of liveOf(rt, 'table')) if (other !== ref && other.s.position === position) removeObject(rt, other);
}
const sizeArg = (v) => {
  const n = int(v);
  return n === n ? Math.max(1, Math.min(MOST, n)) : 1;
};
def('table.new', 'position, columns, rows, bgcolor?, frame_color?, frame_width?, border_color?, border_width?, force_overlay?', (rt, st, a) => {
  const position = positionOf(a[0]);
  const s = {
    position,
    columns: sizeArg(a[1]),
    rows: sizeArg(a[2]),
    bgcolor: given(a[3], NaN),
    frame_color: given(a[4], NaN),
    frame_width: widthOf(a[5], 0),
    border_color: given(a[6], NaN),
    border_width: widthOf(a[7], 0),
    cells: new Map(),
    merges: [],
  };
  takePlace(rt, null, position);
  return addObject(rt, 'table', s);
}, { draws: true });
def('table.delete', 'table_id', (rt, st, [id]) => {
  if (id instanceof PRef && id.space === 'table') removeObject(rt, id);
});
defVar('table.all', (rt) => new PArray('table', liveOf(rt, 'table')));
const tableSetter = (name, param, apply) =>
  def(`table.${name}`, `table_id, ${param}`, (rt, st, [id, v]) => {
    const s = table(rt, id);
    if (s) apply(s, v, rt, id);
  });
tableSetter('set_position', 'position', (s, v, rt, id) => {
  s.position = positionOf(v);
  takePlace(rt, id, s.position);
});
tableSetter('set_bgcolor', 'bgcolor', (s, v) => (s.bgcolor = v));
tableSetter('set_frame_color', 'frame_color', (s, v) => (s.frame_color = v));
tableSetter('set_frame_width', 'frame_width', (s, v) => (s.frame_width = widthOf(v, 0)));
tableSetter('set_border_color', 'border_color', (s, v) => (s.border_color = v));
tableSetter('set_border_width', 'border_width', (s, v) => (s.border_width = widthOf(v, 0)));

// A cell of the grid: column and row inside the size given to table.new(), otherwise an error, as in the language
function place(s, column, row, node) {
  const c = int(column);
  const r = int(row);
  if (!(c >= 0 && c < s.columns)) throw fail('E_INDEX', node, { index: c, size: s.columns });
  if (!(r >= 0 && r < s.rows)) throw fail('E_INDEX', node, { index: r, size: s.rows });
  return r * KEY + c;
}
const blankCell = () => ({ text: '', width: 0, height: 0, text_color: BLACK, text_halign: 'center', text_valign: 'center', text_size: 'normal', bgcolor: NaN, tooltip: '', text_font_family: 'default', text_formatting: 0 });
def('table.cell', 'table_id, column, row, text?, width?, height?, text_color?, text_halign?, text_valign?, text_size?, bgcolor?, tooltip?, text_font_family?, text_formatting?', (rt, st, a, node) => {
  const s = table(rt, a[0]);
  if (!s) return;
  // A new call sets the whole cell anew: what is left out gets its default
  s.cells.set(place(s, a[1], a[2], node), {
    text: textIn(a[3]),
    width: num(given(a[4], 0)),
    height: num(given(a[5], 0)),
    text_color: given(a[6], BLACK),
    text_halign: given(a[7], 'center'),
    text_valign: given(a[8], 'center'),
    text_size: given(a[9], 'normal'),
    bgcolor: given(a[10], NaN),
    tooltip: textIn(a[11]),
    text_font_family: given(a[12], 'default'),
    text_formatting: given(a[13], 0),
  });
});
// cell_set_*(): one property of a cell; a cell not made yet is made with the defaults
const cellSetter = (name, param, field, conv = (v) => v) =>
  def(`table.cell_set_${name}`, `table_id, column, row, ${param}`, (rt, st, [id, c, r, v], node) => {
    const s = table(rt, id);
    if (!s) return;
    const k = place(s, c, r, node);
    let cell = s.cells.get(k);
    if (!cell) s.cells.set(k, (cell = blankCell()));
    cell[field] = conv(v);
  });
cellSetter('text', 'text', 'text', textIn);
cellSetter('bgcolor', 'bgcolor', 'bgcolor');
cellSetter('text_color', 'text_color', 'text_color');
cellSetter('text_halign', 'text_halign', 'text_halign');
cellSetter('text_valign', 'text_valign', 'text_valign');
cellSetter('text_size', 'text_size', 'text_size');
cellSetter('width', 'width', 'width', num);
cellSetter('height', 'height', 'height', num);
cellSetter('tooltip', 'tooltip', 'tooltip', textIn);
cellSetter('text_font_family', 'text_font_family', 'text_font_family');
cellSetter('text_formatting', 'text_formatting', 'text_formatting');
// A range of cells: from the start to the end cell, either corner first
function range(s, c0, r0, c1, r1, node) {
  const a = place(s, c0, r0, node);
  const b = place(s, c1 === undefined ? c0 : c1, r1 === undefined ? r0 : r1, node);
  return { c0: Math.min(a % KEY, b % KEY), r0: Math.min(Math.floor(a / KEY), Math.floor(b / KEY)), c1: Math.max(a % KEY, b % KEY), r1: Math.max(Math.floor(a / KEY), Math.floor(b / KEY)) };
}
const overlap = (m, q) => m.c0 <= q.c1 && q.c0 <= m.c1 && m.r0 <= q.r1 && q.r0 <= m.r1;
def('table.merge_cells', 'table_id, start_column, start_row, end_column, end_row', (rt, st, [id, c0, r0, c1, r1], node) => {
  const s = table(rt, id);
  if (!s) return;
  const m = range(s, c0, r0, c1, r1, node);
  if (m.c0 === m.c1 && m.r0 === m.r1) return;
  // The same range again changes nothing (scripts merge on every bar); a range over an older one replaces it
  if (s.merges.some((x) => x.c0 === m.c0 && x.r0 === m.r0 && x.c1 === m.c1 && x.r1 === m.r1)) return;
  s.merges = s.merges.filter((x) => !overlap(x, m));
  s.merges.push(m);
});
def('table.clear', 'table_id, start_column, start_row, end_column?, end_row?', (rt, st, [id, c0, r0, c1, r1], node) => {
  const s = table(rt, id);
  if (!s) return;
  const q = range(s, c0, r0, c1, r1, node);
  const area = (q.c1 - q.c0 + 1) * (q.r1 - q.r0 + 1);
  spend(rt, Math.min(area, s.cells.size), node);
  // Cleared cells are no longer shown; merges that start in the range go with them
  if (area <= s.cells.size) {
    for (let r = q.r0; r <= q.r1; r++) for (let c = q.c0; c <= q.c1; c++) s.cells.delete(r * KEY + c);
  } else {
    for (const k of [...s.cells.keys()]) {
      const c = k % KEY;
      const r = Math.floor(k / KEY);
      if (c >= q.c0 && c <= q.c1 && r >= q.r0 && r <= q.r1) s.cells.delete(k);
    }
  }
  s.merges = s.merges.filter((m) => !(m.c0 >= q.c0 && m.c0 <= q.c1 && m.r0 >= q.r0 && m.r0 <= q.r1));
});

// The shared output format keeps 50 columns, 100 rows and 500 cells of a table: the cells are given row by row
const OUT_COLS = 50;
const OUT_ROWS = 100;
registerKind('table', (s) => {
  const anchors = new Map();
  for (const m of s.merges) anchors.set(m.r0 * KEY + m.c0, m);
  const covered = (r, c) => s.merges.some((m) => r >= m.r0 && r <= m.r1 && c >= m.c0 && c <= m.c1 && !(r === m.r0 && c === m.c0));
  const keys = [...s.cells.keys()].sort((a, b) => a - b);
  const cells = [];
  for (const k of keys) {
    const col = k % KEY;
    const row = Math.floor(k / KEY);
    if (col >= OUT_COLS || row >= OUT_ROWS || (s.merges.length && covered(row, col))) continue;
    const c = s.cells.get(k);
    const out = {
      row, col,
      text: c.text,
      color: paint(c.text_color),
      bg: typeof c.bgcolor === 'string' && c.bgcolor.length === 9 && !c.bgcolor.endsWith('00') ? outColor(c.bgcolor) : null,
      align: halignOf(c.text_halign),
      size: sizeOf(c.text_size, 'normal'),
    };
    const v = valignOf(c.text_valign);
    if (v !== 'middle') out.valign = v;
    const m = anchors.get(k);
    if (m) {
      if (m.c1 > m.c0) out.cols = Math.min(OUT_COLS - col, m.c1 - m.c0 + 1);
      if (m.r1 > m.r0) out.rows = Math.min(OUT_ROWS - row, m.r1 - m.r0 + 1);
    }
    if (c.width > 0) out.w = Math.min(100, c.width);
    if (c.height > 0) out.h = Math.min(100, c.height);
    if (c.text_font_family === 'monospace') out.mono = true;
    // A hint under the pointer over the cell (script-draw.js, the tooltips of labels)
    if (c.tooltip) out.tooltip = c.tooltip;
    cells.push(formatOf(c.text_formatting, out));
    if (cells.length >= 500) break;
  }
  if (!cells.length) return null;
  return {
    position: s.position.replace('_', '-'),
    bg: paint(s.bgcolor),
    frame: paint(s.frame_color),
    frameWidth: s.frame_width,
    border: paint(s.border_color),
    borderWidth: s.border_width,
    cells,
  };
});

// b.delete(), t.cell(…) and every other function of a box or a table do nothing on an na object (as box.delete(na)): the method is found by its name
for (const [name, f] of FUNCS) if (/^(?:box|table)\./.test(name) && /^(?:id|table_id)$/.test(f.params[0]?.name || '')) NA_METHODS.add(name.slice(name.indexOf('.') + 1));
