// Fire Charts — how the settings of one drawing (`s` of a saved drawing,
// calc.normDrawStyle) turn into what the engine draws. Pure functions, no DOM:
// the core (fire-charts.js) and the drawing tools of feature modules use them,
// tests call them directly. What the settings are and how a module declares
// which of them its tool has — docs/FEATURES.md, "Settings of a drawing".

// Named colors a theme or a host may give; anything else unknown is left as it is
const NAMED = { black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], orange: [255, 165, 0], purple: [128, 0, 128], gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192], teal: [0, 128, 128], navy: [0, 0, 128], lime: [0, 255, 0], aqua: [0, 255, 255], cyan: [0, 255, 255], magenta: [255, 0, 255], fuchsia: [255, 0, 255], maroon: [128, 0, 0], olive: [128, 128, 0], pink: [255, 192, 203] };

/**
 * A CSS color → [r, g, b, a] (a 0…1), or null when it cannot be read: '#rgb',
 * '#rgba', '#rrggbb', '#rrggbbaa', 'rgb(…)' and 'rgba(…)' with commas or spaces
 * (and '/ alpha'), a few color names, 'transparent'. The theme colors come from
 * getComputedStyle as 'rgb(r, g, b)', a user's color as '#rrggbb'.
 */
export function parseColor(c) {
  const t = String(c ?? '').trim().toLowerCase();
  if (!t) return null;
  if (t === 'transparent') return [0, 0, 0, 0];
  if (Object.hasOwn(NAMED, t)) return [...NAMED[t], 1];
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(t);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((x) => x + x).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1];
  }
  m = /^rgba?\(\s*([^)]*)\)$/.exec(t);
  if (!m) return null;
  const parts = m[1].split(/\s*[,/]\s*|\s+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const ch = (x) => (x.endsWith('%') ? (Number.parseFloat(x) / 100) * 255 : Number.parseFloat(x));
  const rgb = parts.slice(0, 3).map(ch);
  const a = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3]);
  if (![...rgb, a].every(Number.isFinite)) return null;
  const cut = (v, hi) => Math.max(0, Math.min(hi, v));
  return [...rgb.map((v) => Math.round(cut(v, 255))), cut(a, 1)];
}

/** A color + opacity 0…1 → 'rgba(…)' (the color's own alpha is multiplied); a color that cannot be read comes back as it is. */
export function rgbaOf(color, a) {
  const c = parseColor(color);
  if (!c) return color;
  const alpha = Math.round(Math.max(0, Math.min(1, a)) * c[3] * 1000) / 1000;
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

/** The default fill opacity of a shape, in percent (what the core always drew). */
export const FILL_ALPHA = 14;

/** The dash of a line: [] for a solid one, else the engine's dashedValue for this width. */
export function dashOf(s) {
  const w = s?.w || 1;
  if (s?.d === 1) return [w * 4, w * 3];
  if (s?.d === 2) return [w, w * 2];
  return [];
}

/**
 * The width of a drawing's line without its own `w`: the "1 px" of the Line
 * menu, the same 1 px as the engine's last-price line. The engine scales the
 * canvas by devicePixelRatio itself and puts an odd width on the half pixel,
 * so a width of 1 stays one crisp CSS pixel; it was 1.5 before 03.12.2026,
 * which the engine smeared over two to three pixels.
 */
export const LINE_WIDTH = 1;

/**
 * The handles of a drawing (the engine's points, shown on a hovered or a
 * selected drawing): a small dot of `dot` px radius and, around it, a ring the
 * color of nothing that the engine still counts as the handle — the hit zone,
 * `hit` px for a mouse, `touch` px for a finger. On hover the ring shows faintly.
 */
export const HANDLE = Object.freeze({ dot: 3, hit: 6, touch: 14 });

/** The engine point style of the handles in color `col`; `coarse` — a finger may press them (a wider hit zone). */
export function handleStyle(col, coarse = false) {
  const ring = (coarse ? HANDLE.touch : HANDLE.hit) - HANDLE.dot;
  return {
    color: col,
    radius: HANDLE.dot,
    borderSize: ring,
    borderColor: 'rgba(0,0,0,0)',
    activeColor: col,
    activeRadius: HANDLE.dot,
    activeBorderSize: ring,
    activeBorderColor: rgbaOf(col, coarse ? 0.15 : 0.3),
  };
}

/**
 * The engine styles of a drawing: line color `c` (or `accent` — the theme color
 * when the drawing has none), settings `s`. `null` when the drawing has neither —
 * the theme's own overlay styles (themeOverlay) stay. Every size and kind of
 * line is given in full: the engine merges a new style into the old one, so a
 * style without them would keep the width of the previous setting.
 */
export function engineStyles(c, s, accent, coarse = false) {
  if (!c && !s) return null;
  const col = c || accent || '#2f81f7';
  const w = s?.w || LINE_WIDTH;
  const dash = dashOf(s);
  const style = dash.length ? 'dashed' : 'solid';
  const fill = s?.bg === 0 ? 'rgba(0,0,0,0)' : rgbaOf(s?.f || col, (s?.a ?? FILL_ALPHA) / 100);
  const shape = { color: fill, borderColor: col, borderSize: w, borderStyle: style, borderDashedValue: dash.length ? dash : [2, 2] };
  return {
    line: { color: col, size: w, style, dashedValue: dash.length ? dash : [2, 2] },
    rect: { ...shape },
    polygon: { ...shape },
    circle: { ...shape },
    arc: { color: col, size: w, style, dashedValue: dash.length ? dash : [2, 2] },
    point: handleStyle(col, coarse),
    text: { backgroundColor: col, borderColor: col },
  };
}

/** The overlay styles of the theme (accent color, font): what a drawing without its own color and settings looks like. */
export function themeOverlay(accent, font, coarse = false) {
  const st = engineStyles(accent, {}, accent, coarse);
  for (const k of ['rect', 'polygon', 'circle']) st[k].style = 'stroke_fill';
  st.text = { family: font, color: '#fff', borderColor: accent, backgroundColor: accent };
  return st;
}

/**
 * The levels of a drawing: its own list (`s.lv`) or the tool's defaults —
 * [{ v, color, on }], `color` '' for "the drawing's color". `rv` turns them
 * over (1 − v). Up to 24, as calc.normDrawStyle keeps.
 */
export function levelsOf(s, defaults = []) {
  const src = Array.isArray(s?.lv) ? s.lv : defaults;
  return src.map((x) => ({ v: s?.rv === 1 ? Math.round((1 - x[0]) * 1e6) / 1e6 : x[0], color: x[1] || '', on: x[2] !== 0 }));
}

// Default levels of the Fibonacci tools: [value, color, shown] — the ones the
// tools always showed are on, the usual others are in the list, switched off
export const FIB_LEVELS = [[0, '', 1], [0.236, '', 1], [0.382, '', 1], [0.5, '', 1], [0.618, '', 1], [0.786, '', 1], [1, '', 1], [1.272, '', 0], [1.618, '', 0], [2, '', 0], [2.618, '', 0], [3.618, '', 0], [4.236, '', 0]];
export const FIB_EXT_LEVELS = [[0, '', 1], [0.236, '', 0], [0.382, '', 0], [0.5, '', 0], [0.618, '', 1], [0.786, '', 0], [1, '', 1], [1.272, '', 1], [1.618, '', 1], [2, '', 1], [2.618, '', 1], [3.618, '', 0], [4.236, '', 0]];

/**
 * A line through `a` and `b` (pixels) on a pane of `width` × `height`, cut to
 * the pane: from `a` to `b`, then on past `a` when `left` and past `b` when
 * `right` (left/right — along the direction from `a` to `b`). Returns two
 * points or null when nothing of it is on the pane. The ray of the engine is
 * { left: false, right: true }, the extended line both.
 */
export function extendLine(a, b, width, height, left = false, right = false) {
  if (![a?.x, a?.y, b?.x, b?.y].every(Number.isFinite)) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if ((!dx && !dy) || (!left && !right)) return [a, b];
  // Liang–Barsky: the part of the endless line inside the pane, as t of a + t·(b − a)
  let u0 = -Infinity;
  let u1 = Infinity;
  let inside = true;
  for (const [p, q] of [[-dx, a.x], [dx, Math.max(width, 0) - a.x], [-dy, a.y], [dy, Math.max(height, 0) - a.y]]) {
    if (p === 0) {
      if (q < 0) inside = false;
      continue;
    }
    const r = q / p;
    if (p < 0) u0 = Math.max(u0, r);
    else u1 = Math.min(u1, r);
  }
  if (!inside || u0 > u1) return [a, b];
  // An extended side reaches the edge of the pane, and is never shorter than the drawn part
  const t0 = left ? Math.min(0, u0) : 0;
  const t1 = right ? Math.max(1, u1) : 1;
  return [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }];
}

/**
 * A coordinate of a box edge put where a `w` px stroke is crisp: on the half
 * pixel for an odd width, on the whole pixel for an even one — the same shift
 * the engine gives its horizontal and vertical lines.
 */
export function crispCoord(v, w = LINE_WIDTH) {
  const r = Math.round(v);
  return Math.round(w) % 2 === 1 ? r + 0.5 : r;
}

/** Whether a closed polygon is a box: every edge horizontal or vertical. */
export function isBox(pts) {
  if (!Array.isArray(pts) || pts.length < 4 || !pts.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return false;
  return pts.every((p, i) => {
    const q = pts[(i + 1) % pts.length];
    return Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6;
  });
}

/**
 * The attrs of an engine polygon figure with the borders of its boxes made
 * crisp. The engine strokes a polygon at its raw coordinates, so a 1 px border
 * on whole pixels was smeared over two half-bright pixels and a rectangle
 * looked twice as thick as a line of the same width. Boxes (rectangles, price
 * ranges, zones) get their corners moved as `crispCoord`; slanted shapes and
 * shapes without a border are returned as they are.
 */
export function crispPolygon(attrs, styles) {
  const style = styles?.style ?? 'fill';
  const w = styles?.borderSize ?? 1;
  if (style === 'fill' || !(w > 0)) return attrs;
  const one = (a) => (isBox(a?.coordinates)
    ? { ...a, coordinates: a.coordinates.map((p) => ({ x: crispCoord(p.x, w), y: crispCoord(p.y, w) })) }
    : a);
  return Array.isArray(attrs) ? attrs.map(one) : one(attrs);
}

/**
 * The corners of a rectangle by its two opposite points `a` and `b` (pixels)
 * on a pane `width` wide: as drawn, or on to the left edge of the pane when
 * `left` and to the right edge when `right` (the settings s.l, s.r of the
 * rectangle). An extended side is never shorter than the drawn rectangle, so a
 * rectangle off the screen keeps its own width. Returns the four corners or
 * null for points that cannot be read.
 */
export function rectCorners(a, b, width, left = false, right = false) {
  if (![a?.x, a?.y, b?.x, b?.y].every(Number.isFinite)) return null;
  const x0 = left ? Math.min(0, a.x, b.x) : Math.min(a.x, b.x);
  const x1 = right ? Math.max(Math.max(width, 0), a.x, b.x) : Math.max(a.x, b.x);
  return [{ x: x0, y: a.y }, { x: x1, y: a.y }, { x: x1, y: b.y }, { x: x0, y: b.y }];
}

/**
 * Where the text of a drawing (`s.tx`) stands: along the segment `a` → `b`
 * at its start, middle or end (`ta` 'l', 'c', 'r'), above, on or below it
 * (`tb` 't', 'm', 'b'), turned along the line. Returns the engine text figure,
 * or null without a text.
 */
export function lineText(a, b, s, color) {
  if (!s?.tx || ![a?.x, a?.y, b?.x, b?.y].every(Number.isFinite)) return null;
  const left = a.x <= b.x ? a : b;
  const right = a.x <= b.x ? b : a;
  const k = { l: 0.02, c: 0.5, r: 0.98 }[s.ta || 'c'];
  const x = left.x + (right.x - left.x) * k;
  const y = left.y + (right.y - left.y) * k;
  const size = s.ts || 12;
  const tb = s.tb || 't';
  return {
    type: 'text',
    attrs: { x, y: tb === 't' ? y - 4 : tb === 'b' ? y + 4 : y, text: s.tx, align: { l: 'left', c: 'center', r: 'right' }[s.ta || 'c'], baseline: tb === 't' ? 'bottom' : tb === 'b' ? 'top' : 'middle' },
    styles: { color, size, weight: s.bo ? 'bold' : 'normal', backgroundColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
  };
}

// Taking a drawing by a click or a finger (README, "Trading…" → "Drawing tools: taking a drawing").
// A figure marked `ignoreEvent` still takes the click for its drawing, but the engine then skips onSelected:
// the drawing is not selected, and the next click on it is lost too — no figure of a drawing tool carries it.
// The engine never hits a 'path' (it has no box): such a mark gets a see-through box under it, and a small
// dot or mark — a see-through area of at least GRAB pixels around it, enough for a finger.
export const GRAB = 22;
export const SEE_THROUGH = Object.freeze({ style: 'fill', color: 'rgba(0,0,0,0.001)' });
/** A see-through box around (x, y, w, h), at least `grab` on each side, centred on it. */
export function hitBox(x, y, w, h, grab = GRAB) {
  const gw = Math.max(w, grab);
  const gh = Math.max(h, grab);
  return { type: 'rect', attrs: { x: x - (gw - w) / 2, y: y - (gh - h) / 2, width: gw, height: gh }, styles: SEE_THROUGH };
}
/** Figures with a see-through circle of radius grab / 2 under every smaller circle. */
export function grabbable(figures, grab = GRAB) {
  return (figures || []).flatMap((f) => (f?.type === 'circle' && !Array.isArray(f.attrs) && f.attrs?.r < grab / 2 ? [{ type: 'circle', attrs: { ...f.attrs, r: grab / 2 }, styles: SEE_THROUGH }, f] : [f]));
}

/** The engine text style of a text tool: size, bold and italic, a frame in the line color, the fill as its background. */
export function textBoxStyles(s, color) {
  const size = s?.ts || 12;
  const bg = s?.f ? rgbaOf(s.f, (s.a ?? 100) / 100) : 'transparent';
  return {
    color,
    size,
    weight: s?.bo ? 'bold' : 'normal',
    style: s?.it ? 'italic' : 'normal',
    backgroundColor: bg,
    borderColor: color,
    borderSize: s?.fr ? Math.max(1, s.w || 1) : 0,
    borderRadius: 3,
    paddingLeft: s?.fr || s?.f ? 6 : 0,
    paddingRight: s?.fr || s?.f ? 6 : 0,
    paddingTop: s?.fr || s?.f ? 3 : 0,
    paddingBottom: s?.fr || s?.f ? 3 : 0,
  };
}

/**
 * A point tied to the screen ([null, null, x, y] — shares of the pane) → pixels
 * of a pane `width` × `height`, and back. The core keeps such drawings in place
 * while the chart scrolls and zooms (docs/FEATURES.md, "Points tied to the screen").
 */
export const screenToPixel = (pt, width, height) => ({ x: pt[2] * width, y: pt[3] * height });
export function pixelToScreen(p, width, height) {
  const cut = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1e4) / 1e4;
  return [null, null, width > 0 ? cut(p.x / width) : 0, height > 0 ? cut(p.y / height) : 0];
}

/** A copy of a saved drawing moved by `dx`, `dy` pixels through `toPx` / `fromPx` (the chart's converters); screen points by shares. */
export function shiftDrawing(d, dx, dy, { toPx, fromPx, width = 0, height = 0 }) {
  const p = d.p.map((pt) => {
    if (pt.length === 4) return [null, null, Math.min(1, pt[2] + (width ? dx / width : 0)), Math.min(1, pt[3] + (height ? dy / height : 0))];
    if (pt[0] === null || pt[1] === null) return pt;
    const px = toPx(pt);
    if (!px || !Number.isFinite(px.x) || !Number.isFinite(px.y)) return pt;
    const back = fromPx({ x: px.x + dx, y: px.y + dy });
    return back && Number.isFinite(back[0]) && Number.isFinite(back[1]) ? back : pt;
  });
  return { ...d, p };
}

/**
 * A copy of a saved drawing put into view of another symbol: its time span is
 * centered on `ts`, its prices are scaled so that their middle lands on `value`
 * (the shape keeps its proportions in percent). Screen points and drawings
 * without a time or a price stay as they are.
 */
export function moveDrawingTo(d, ts, value) {
  const pts = d.p.filter((pt) => pt.length === 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
  if (!pts.length || !Number.isFinite(ts) || !Number.isFinite(value)) return d;
  const times = pts.map((pt) => pt[0]);
  const prices = pts.map((pt) => pt[1]);
  const dt = ts - (Math.min(...times) + Math.max(...times)) / 2;
  const mid = (Math.min(...prices) + Math.max(...prices)) / 2;
  const k = mid > 0 && value > 0 ? value / mid : 1;
  const shiftV = k === 1 ? value - mid : 0;
  return { ...d, p: d.p.map((pt) => (pt.length === 2 ? [pt[0] === null ? null : Math.round(pt[0] + dt), pt[1] === null ? null : pt[1] * k + shiftV] : pt)) };
}
