// Fire Charts — paints the output of a script (script-output.js, docs/API.md,
// "Script output") on a pane's canvas: everything the engine's own figures do
// not draw. Lines, columns and circles of plot() are engine figures (see
// features/scripts.js, figuresOf); here are the areas behind the candles
// (fill(), background(), area plots), bar colors, the script's own candles,
// the bridges of lines that join over missing values, levels, marks, labels,
// drawing objects and tables.
//
// Only a canvas 2D context is touched, so the painter is tested in Node with a
// fake one. Texts reach the canvas with fillText only — never markup.
//
// How much is drawn depends on the size of the chart (drawMode): a big chart
// gets everything; a small chart of a big layout gets dots in place of labels
// and no texts or tables; a phone keeps the texts in a smaller font.
import { formatValue, fillValue, OBJECT_KINDS } from './script-output.js';

/** Caps of one paint: condition labels with their texts, the dots drawn for those that did not fit, the places of tooltips kept for the pointer. */
export const DRAW_LIMITS = Object.freeze({ labels: 200, dots: 2000, tips: 500 });
// The same sizes as isSmallPane / isTinyPane of indicators.js (a test keeps them equal)
export const SMALL = Object.freeze({ width: 420, height: 150 });
export const TINY = Object.freeze({ width: 240, height: 100 });
/**
 * What a chart can show, by the size of its price pane: 'full'; 'compact' —
 * a small chart on a narrow screen (a phone): texts in a smaller font;
 * 'dots' — a small chart of a big layout on a wide screen, or a tiny one
 * anywhere: labels become dots, no texts and no tables.
 */
export function drawMode(pane, narrow = false) {
  const w = pane?.width;
  const h = pane?.height;
  if (!(w >= TINY.width) || !(h >= TINY.height)) return 'dots';
  if (w < SMALL.width || h < SMALL.height) return narrow ? 'compact' : 'dots';
  return 'full';
}
const FONT_PX = { tiny: 9, small: 10, normal: 11, large: 13, huge: 16 };
const DASH = { dashed: [6, 4], dotted: [1, 3] };
// Opacity of an area without its own: an area between two series, a column behind a candle
const FILL_ALPHA = 0.2;
const BG_ALPHA = 0.12;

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

// ---------------------------------------------------------------- colors
// '#rgb[a]', '#rrggbb[aa]' or 'rgb[a](…)' → [r, g, b, a], null when it is neither
export function rgbaOf(color) {
  if (typeof color !== 'string') return null;
  const s = color.trim().toLowerCase();
  if (s[0] === '#') {
    const h = s.slice(1);
    if (!/^[0-9a-f]+$/.test(h) || ![3, 4, 6, 8].includes(h.length)) return null;
    const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
    const n = (k) => parseInt(full.slice(k * 2, k * 2 + 2), 16);
    return [n(0), n(1), n(2), full.length === 8 ? n(3) / 255 : 1];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number.parseFloat);
  if (p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(x))) return null;
  return [p[0], p[1], p[2], Number.isFinite(p[3]) ? p[3] : 1];
}
/**
 * A color at an opacity: `opacity` (0–1) multiplies the color's own alpha;
 * without it a color that has its own alpha keeps it, an opaque one gets `fallback`.
 */
export function tint(color, opacity, fallback = 1) {
  const c = rgbaOf(color);
  if (!c) return null;
  const own = c[3];
  const a = opacity === null || opacity === undefined ? (own < 1 ? own : own * fallback) : own * opacity;
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.round(a * 1000) / 1000})`;
}
const alphaOf = (color) => rgbaOf(color)?.[3] ?? 1;
/** Dark or white text — whichever reads better on `color`; `fallback` when the plate is mostly transparent. */
export function inkOn(color, fallback = '#ffffff') {
  const c = rgbaOf(color);
  if (!c) return fallback;
  if (c[3] < 0.5) return fallback;
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 > 0.58 ? '#10141a' : '#ffffff';
}

// ---------------------------------------------------------------- texts
const widths = new Map();
function measure(g, font, text) {
  const key = `${font}\u0001${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    g.font = font;
    w = g.measureText(text).width;
    if (widths.size > 5000) widths.clear();
    widths.set(key, w);
  }
  return w;
}
const WRAP_LINES = 20;
/** Lines of `text` that fit `max` px: words go on to the next line, a word longer than the line is cut by characters. */
export function wrapLines(g, text, font, max) {
  const out = [];
  for (const line of String(text).split('\n')) {
    if (measure(g, font, line) <= max || max <= 0) {
      out.push(line);
      if (out.length >= WRAP_LINES) return out;
      continue;
    }
    let cur = '';
    for (const word of line.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (measure(g, font, next) <= max) {
        cur = next;
        continue;
      }
      if (cur) out.push(cur);
      cur = word;
      // A word wider than the line: by characters
      while (cur.length > 1 && measure(g, font, cur) > max) {
        let k = cur.length - 1;
        while (k > 1 && measure(g, font, cur.slice(0, k)) > max) k--;
        out.push(cur.slice(0, k));
        cur = cur.slice(k);
        if (out.length >= WRAP_LINES) return out;
      }
      if (out.length >= WRAP_LINES) return out;
    }
    out.push(cur);
    if (out.length >= WRAP_LINES) return out;
  }
  return out;
}
// The text of a box laid out in its rectangle: the font size (size 'auto' — the largest of 7–16 px, 14 on a phone, that fits) and the lines
const boxTexts = new Map();
function boxText(g, b, w, h, family, mode) {
  const key = `${b.text}\u0001${Math.round(w)}\u0001${Math.round(h)}\u0001${b.size}\u0001${b.wrap || ''}\u0001${mode}\u0001${labelFont(b, 0, family)}`;
  let lay = boxTexts.get(key);
  if (lay !== undefined) return lay;
  const room = w - 8;
  const layout = (px) => {
    const f = labelFont(b, px, family);
    const lines = b.wrap === 'auto' ? wrapLines(g, b.text, f, room) : b.text.split('\n');
    let widest = 0;
    for (const line of lines) widest = Math.max(widest, measure(g, f, line));
    return { px, f, lines, fits: lines.length * (px + 2) <= h - 4 && widest <= room };
  };
  if (b.size !== 'auto') lay = layout((FONT_PX[b.size] || 11) - (mode === 'compact' ? 1 : 0));
  else {
    lay = null;
    for (let px = mode === 'compact' ? 14 : 16; px >= 7 && !lay; px--) {
      const l = layout(px);
      if (l.fits) lay = l;
    }
  }
  if (boxTexts.size > 1000) boxTexts.clear();
  boxTexts.set(key, lay);
  return lay;
}
// Texts of a label set, made once per set and language (the set is the same object until the next run)
const setTexts = new WeakMap();
function textOf(set, k, lang) {
  let cache = setTexts.get(set);
  if (!cache || cache.lang !== lang) setTexts.set(set, (cache = { lang, list: new Array(set.at.length) }));
  let t = cache.list[k];
  if (t === undefined) {
    const raw = set.texts ? set.texts[k] : set.text;
    t = fillValue(raw, set.values ? set.values[k] : undefined, set.digits, lang);
    cache.list[k] = t;
  }
  return t;
}
function roundRect(g, x, y, w, h, r) {
  const q = Math.min(r, w / 2, h / 2);
  g.moveTo(x + q, y);
  g.lineTo(x + w - q, y);
  g.arcTo(x + w, y, x + w, y + q, q);
  g.lineTo(x + w, y + h - q);
  g.arcTo(x + w, y + h, x + w - q, y + h, q);
  g.lineTo(x + q, y + h);
  g.arcTo(x, y + h, x, y + h - q, q);
  g.lineTo(x, y + q);
  g.arcTo(x, y, x + q, y, q);
  g.closePath();
}
const overlaps = (a, list) => list.some((b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0);

// ---------------------------------------------------------------- marks
// A mark of `shape` centered at (x, y), `s` — half its size; `up` / `down` point to the candle
function markPath(g, shape, x, y, s) {
  switch (shape) {
    case 'up':
      g.moveTo(x, y - s);
      g.lineTo(x - s, y + s * 0.8);
      g.lineTo(x + s, y + s * 0.8);
      g.closePath();
      return true;
    case 'down':
      g.moveTo(x, y + s);
      g.lineTo(x - s, y - s * 0.8);
      g.lineTo(x + s, y - s * 0.8);
      g.closePath();
      return true;
    case 'circle':
      g.moveTo(x + s * 0.9, y);
      g.arc(x, y, s * 0.9, 0, Math.PI * 2);
      return true;
    case 'square':
      g.rect(x - s * 0.8, y - s * 0.8, s * 1.6, s * 1.6);
      return true;
    case 'diamond':
      g.moveTo(x, y - s);
      g.lineTo(x + s, y);
      g.lineTo(x, y + s);
      g.lineTo(x - s, y);
      g.closePath();
      return true;
    case 'flag':
      // The cloth; the pole is a stroke (drawMark)
      g.moveTo(x - s * 0.7, y - s);
      g.lineTo(x + s, y - s * 0.5);
      g.lineTo(x - s * 0.7, y);
      g.closePath();
      return true;
    default:
      return false;
  }
}
// The strokes of the shapes that are lines, not areas
function markStroke(g, shape, x, y, s) {
  if (shape === 'cross') {
    g.moveTo(x - s, y);
    g.lineTo(x + s, y);
    g.moveTo(x, y - s);
    g.lineTo(x, y + s);
    return true;
  }
  if (shape === 'xcross') {
    g.moveTo(x - s * 0.8, y - s * 0.8);
    g.lineTo(x + s * 0.8, y + s * 0.8);
    g.moveTo(x + s * 0.8, y - s * 0.8);
    g.lineTo(x - s * 0.8, y + s * 0.8);
    return true;
  }
  return false;
}
function drawMark(g, shape, x, y, s, color) {
  g.beginPath();
  if (markPath(g, shape, x, y, s)) {
    g.fillStyle = color;
    g.fill();
    if (shape === 'flag') {
      g.beginPath();
      g.moveTo(x - s * 0.7, y - s);
      g.lineTo(x - s * 0.7, y + s);
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.stroke();
    }
    return;
  }
  if (markStroke(g, shape, x, y, s)) {
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.stroke();
  }
}

// ---------------------------------------------------------------- a plate with a text
/**
 * Where a label of w × h goes relative to its point (ax, ay): the rectangle and
 * the pointer — the tip at the point — for a callout. Kept inside the pane.
 */
const DIAGONAL = new Set(['above-left', 'above-right', 'below-left', 'below-right']);
export function placePlate(ax, ay, w, h, position, shape, bounding, tail = 5) {
  const gap = shape === 'callout' ? tail : 3;
  let x0;
  let y0;
  if (position === 'left') {
    x0 = ax - gap - w;
    y0 = ay - h / 2;
  } else if (position === 'right') {
    x0 = ax + gap;
    y0 = ay - h / 2;
  } else if (position === 'center') {
    x0 = ax - w / 2;
    y0 = ay - h / 2;
  } else if (DIAGONAL.has(position)) {
    // A corner of the plate at the point: 'above-right' — the plate goes up and to the right of it
    const [v, side] = position.split('-');
    x0 = side === 'right' ? ax - 2 : ax + 2 - w;
    y0 = v === 'below' ? ay + gap : ay - gap - h;
  } else {
    x0 = ax - w / 2;
    y0 = position === 'below' ? ay + gap : ay - gap - h;
  }
  x0 = Math.max(2, Math.min(bounding.width - w - 2, x0));
  y0 = Math.max(2, Math.min(bounding.height - h - 2, y0));
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}
function paintPlate(g, rect, { ax, ay, position, shape, color, ink, text, font, px, align = 'center', outline = null }) {
  const lines = text.split('\n');
  if (shape === 'callout' || shape === 'box') {
    g.beginPath();
    roundRect(g, rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0, 3);
    // The pointer: from the edge of the plate that faces the point to the point itself
    if (shape === 'callout' && position !== 'center') {
      const cx = Math.max(rect.x0 + 4, Math.min(rect.x1 - 4, ax));
      const cy = Math.max(rect.y0 + 4, Math.min(rect.y1 - 4, ay));
      if (position === 'above' && ay > rect.y1) {
        g.moveTo(cx - 4, rect.y1);
        g.lineTo(ax, ay);
        g.lineTo(cx + 4, rect.y1);
      } else if (position === 'below' && ay < rect.y0) {
        g.moveTo(cx - 4, rect.y0);
        g.lineTo(ax, ay);
        g.lineTo(cx + 4, rect.y0);
      } else if (position === 'left' && ax > rect.x1) {
        g.moveTo(rect.x1, cy - 4);
        g.lineTo(ax, ay);
        g.lineTo(rect.x1, cy + 4);
      } else if (position === 'right' && ax < rect.x0) {
        g.moveTo(rect.x0, cy - 4);
        g.lineTo(ax, ay);
        g.lineTo(rect.x0, cy + 4);
      } else if (DIAGONAL.has(position)) {
        // From the corner nearest to the point, along its bottom (or top) edge
        const edge = position.startsWith('above') ? rect.y1 : rect.y0;
        if ((edge === rect.y1 && ay > edge) || (edge === rect.y0 && ay < edge)) {
          const corner = position.endsWith('right') ? rect.x0 + 2 : rect.x1 - 2;
          const along = position.endsWith('right') ? 7 : -7;
          g.moveTo(corner, edge);
          g.lineTo(ax, ay);
          g.lineTo(corner + along, edge);
        }
      }
      g.closePath();
    }
    g.fillStyle = color;
    g.fill();
  }
  if (!text) return;
  g.font = font;
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  g.textAlign = align;
  const tx = align === 'left' ? rect.x0 + 4 : align === 'right' ? rect.x1 - 4 : (rect.x0 + rect.x1) / 2;
  const lh = px + 2;
  const top = (rect.y0 + rect.y1) / 2 - ((lines.length - 1) * lh) / 2;
  // An outlined text: the outline under the letters, in the color of the label
  if (outline) {
    g.strokeStyle = outline;
    g.lineWidth = 3;
    g.lineJoin = 'round';
    lines.forEach((line, k) => g.strokeText(line, tx, top + k * lh));
    g.lineWidth = 1;
  }
  lines.forEach((line, k) => g.fillText(line, tx, top + k * lh));
}
function textBox(g, text, font, px, shape) {
  const lines = text.split('\n');
  let w = 0;
  for (const line of lines) w = Math.max(w, measure(g, font, line));
  const pad = shape === 'text' ? 1 : px <= 10 ? 3 : 4;
  return { w: Math.ceil(w) + pad * 2, h: lines.length * (px + 2) + (shape === 'text' ? 0 : px <= 10 ? 3 : 5) };
}

// ---------------------------------------------------------------- the painter
/**
 * Draws a normalized output (normOutput) on the pane of an indicator. `env`:
 * out, overlay (the script is drawn over the price), bars (the chart's data,
 * the same the script ran on), range ({ from, to } — visible bars), bounding,
 * xAxis / yAxis (convertToPixel), palette ({ up, down, muted, text, accent,
 * bg, line, lineColors }), font, mode (drawMode), lang, lineIndex (the engine's
 * palette index of each plot), candles ({ type, gapBar, halfGapBar } — the
 * engine's candles, to paint bar colors over; null — not candles), stack
 * (key, height) → offset (tables of several scripts at one corner).
 */
export function drawOutput(g, env) {
  const { out, overlay, bars, range, bounding, xAxis, yAxis, palette, font } = env;
  const mode = env.mode || 'full';
  const lang = env.lang || 'en';
  const X = (i) => xAxis.convertToPixel(i);
  const Y = (v) => yAxis.convertToPixel(v);
  const n = bars.length;
  const from = Math.max(0, Math.floor(range.from) - 1);
  const to = Math.min(n, Math.ceil(range.to) + 1);
  const dim = mode === 'dots' ? 0.7 : 1;
  const plots = out.plots || [];
  const fills = out.fills || [];
  const backgrounds = out.backgrounds || [];
  const objects = out.objects || {};
  const half = n > 1 ? Math.max(0.5, Math.abs(X(1) - X(0)) / 2) : 3;
  const lineColorOf = (p, k) => p.color || (palette.lineColors?.length ? palette.lineColors[(env.lineIndex?.[k] ?? k) % palette.lineColors.length] : palette.accent);

  // Areas behind everything already painted (the candles, the grid); the first painted stays on top
  if (fills.length || backgrounds.length || plots.some((p) => p.type === 'area')) {
    g.globalCompositeOperation = 'destination-over';
    fills.forEach((f) => paintFill(g, f, { from, to, X, Y, palette, dim }));
    plots.forEach((p, k) => {
      if (p.type === 'area') paintArea(g, p, { from, to, X, Y, bounding, color: lineColorOf(p, k), dim });
    });
    backgrounds.forEach((b) => paintBackground(g, b, { from, to, X, half, bounding, palette, dim }));
    g.globalCompositeOperation = 'source-over';
  }
  if (out.barColors && env.candles && overlay) paintCandles(g, out.barColors, bars, { from, to, X, Y, candles: env.candles });
  if (out.candles?.length) paintScriptCandles(g, out.candles, { from, to, X, Y, half, palette });
  // Lines that go on over missing values: the engine breaks them, the bridge is drawn here
  plots.forEach((p, k) => {
    if (p.join) paintBridges(g, p, { from, to, n, X, Y, color: lineColorOf(p, k) });
  });
  if (OBJECT_KINDS.some((kind) => kind !== 'tables' && objects[kind]?.length)) paintObjects(g, objects, { X, Y, bars, bounding, palette, font, mode, from, to, tips: Array.isArray(env.tips) ? env.tips : null });

  for (const h of out.hlines || []) {
    if (typeof h.value !== 'number' || !Number.isFinite(h.value)) continue;
    const y = Math.round(Y(h.value)) + 0.5;
    if (!(y >= 0 && y <= bounding.height)) continue;
    g.beginPath();
    g.strokeStyle = h.color || palette.muted;
    g.lineWidth = h.width || 1;
    g.setLineDash(DASH[h.style] || []);
    g.moveTo(0, y);
    g.lineTo(bounding.width, y);
    g.stroke();
    if (h.title && mode !== 'dots') {
      // On the right: the left corner of a pane belongs to the legend
      g.font = `11px ${font}`;
      g.fillStyle = h.color || palette.muted;
      g.textAlign = 'right';
      g.textBaseline = 'bottom';
      g.fillText(h.title, bounding.width - 4, y - 2);
    }
  }
  g.setLineDash([]);
  // Several marks on one candle stack away from it; labels go on after them
  const taken = new Map();
  for (const m of out.markers || []) {
    const below = m.position === 'below' || m.position === 'bottom';
    const fixed = m.position === 'price' && m.y;
    const color = m.color || (m.shape === 'up' ? palette.up : m.shape === 'down' ? palette.down : palette.accent);
    const s = mode === 'dots' ? 3.5 : 5;
    let labelEnd = -Infinity;
    for (let k = lowerBound(m.at, range.from); k < m.at.length && m.at[k] < range.to; k++) {
      const i = m.at[k];
      const bar = bars[i];
      if (!bar) continue;
      const x = X(i);
      let y;
      if (fixed) {
        if (typeof m.y[k] !== 'number') continue;
        y = Y(m.y[k]);
      } else {
        const slotKey = below ? i : -i - 1;
        const slot = taken.get(slotKey) || 0;
        taken.set(slotKey, slot + 1);
        const onCandle = overlay && m.position !== 'top' && m.position !== 'bottom';
        const edge = onCandle ? Y(below ? bar.low : bar.high) : below ? bounding.height : 0;
        // In a pane of its own the top edge is taken by the legend line
        const gap = (onCandle ? 9 : below ? 8 : 26) + slot * 13;
        y = below ? edge + (onCandle ? gap : -gap) : edge + (onCandle ? -gap : gap);
      }
      const shapeColor = m.colors?.[k] || color;
      if (m.shape === 'up' || m.shape === 'down') {
        const up = m.shape === 'up';
        g.beginPath();
        g.fillStyle = shapeColor;
        g.moveTo(x, y + (up ? -s : s));
        g.lineTo(x - s, y + (up ? s - 1 : 1 - s));
        g.lineTo(x + s, y + (up ? s - 1 : 1 - s));
        g.closePath();
        g.fill();
      } else drawMark(g, m.shape, x, y, s - 0.5, shapeColor);
      if (!m.title || mode === 'dots') continue;
      g.font = `11px ${font}`;
      const w = g.measureText(m.title).width;
      if (x - w / 2 < labelEnd + 6) continue;
      labelEnd = x + w / 2;
      g.textAlign = 'center';
      // The text goes away from the candle; in a pane of its own — towards the middle
      const outward = fixed ? !below : overlay ? below : !below;
      g.textBaseline = outward ? 'top' : 'bottom';
      g.fillText(m.title, x, y + (outward ? 7 : -7));
    }
  }
  if (out.labels?.length) paintLabelSets(g, out.labels, { X, Y, bars, range, bounding, palette, font, mode, lang, overlay, taken });
  // Tables last, over everything: a small chart has no room for them
  if (mode !== 'dots') for (const t of objects.tables || []) paintTable(g, t, { bounding, palette, font, mode, lang, stack: env.stack, overlay, tips: Array.isArray(env.tips) ? env.tips : null });
}

// ---------------------------------------------------------------- areas
// fill(): the area between a and b, split at the crossings; each part takes the
// color (and `when`) of the candle it is nearer to; parts of one color in a row are one shape
function paintFill(g, f, { from, to, X, Y, palette, dim }) {
  const shapes = new Map(); // color → [[top points], [bottom points]]
  let run = null;
  const flush = () => {
    if (run && run.top.length > 1) {
      if (!shapes.has(run.color)) shapes.set(run.color, []);
      shapes.get(run.color).push(run);
    }
    run = null;
  };
  const colorAt = (i, d) => {
    if (f.when && !f.when[i]) return null;
    const c = f.colors ? f.colors[i] : f.color;
    if (f.colors && !c) return null;
    return c || (d < 0 ? palette.down : palette.up);
  };
  const last = Math.min(to, f.a.length - 1);
  // Candles narrower than a pixel and a half: the area goes from every k-th candle (the eye sees no difference, the work is k times less)
  const stride = Math.max(1, Math.ceil(1.5 / Math.max(1e-6, Math.abs(X(1) - X(0)))));
  for (let i = from; i < last; i += stride) {
    const j = Math.min(last, i + stride);
    const ai = f.a[i];
    const bi = f.b[i];
    const aj = f.a[j];
    const bj = f.b[j];
    if (ai === null || bi === null || aj === null || bj === null) {
      flush();
      continue;
    }
    const di = ai - bi;
    const dj = aj - bj;
    const t = di * dj < 0 ? di / (di - dj) : 0.5;
    const xi = X(i);
    const xj = X(j);
    const pt = (u, a0, a1) => [xi + u * (xj - xi), Y(a0 + u * (a1 - a0))];
    for (const [owner, u0, u1, d] of [[i, 0, t, di || dj], [j, t, 1, dj || di]]) {
      const color = colorAt(owner, d);
      if (!color) {
        flush();
        continue;
      }
      if (!run || run.color !== color) {
        flush();
        run = { color, top: [pt(u0, ai, aj)], bottom: [pt(u0, bi, bj)] };
      }
      run.top.push(pt(u1, ai, aj));
      run.bottom.push(pt(u1, bi, bj));
    }
  }
  flush();
  for (const [color, list] of shapes) {
    const fillStyle = tint(color, f.opacity === null || f.opacity === undefined ? null : f.opacity * dim, FILL_ALPHA * dim);
    if (!fillStyle || alphaOf(fillStyle) === 0) continue;
    g.beginPath();
    for (const r of list) {
      g.moveTo(r.top[0][0], r.top[0][1]);
      for (let k = 1; k < r.top.length; k++) g.lineTo(r.top[k][0], r.top[k][1]);
      for (let k = r.bottom.length - 1; k >= 0; k--) g.lineTo(r.bottom[k][0], r.bottom[k][1]);
      g.closePath();
    }
    g.fillStyle = fillStyle;
    g.fill();
  }
}
// An area plot: from its line down (or up) to its base, 0 by default, within the pane
function paintArea(g, p, { from, to, X, Y, bounding, color, dim }) {
  const base = Math.max(0, Math.min(bounding.height, Y(typeof p.base === 'number' ? p.base : 0)));
  const fillStyle = tint(color, null, FILL_ALPHA * dim);
  if (!fillStyle) return;
  g.beginPath();
  let start = -1;
  let prevX = 0;
  const close = () => {
    if (start >= 0) {
      g.lineTo(prevX, base);
      g.lineTo(X(start), base);
      g.closePath();
    }
    start = -1;
  };
  for (let i = from; i < Math.min(to, p.values.length); i++) {
    const v = p.values[i];
    if (v === null) {
      if (!p.join) close();
      continue;
    }
    const x = X(i);
    if (start < 0) {
      start = i;
      g.moveTo(x, Y(v));
    } else g.lineTo(x, Y(v));
    prevX = x;
  }
  close();
  g.fillStyle = fillStyle;
  g.fill();
}
// background(): a column of the candle's width through the whole pane; neighbours of one color are one rectangle
function paintBackground(g, b, { from, to, X, half, bounding, palette, dim }) {
  const paths = new Map();
  const at = b.at;
  let k = lowerBound(at, from);
  while (k < at.length && at[k] < to) {
    const color = (b.colors ? b.colors[k] : b.color) || (b.colors ? null : palette.accent);
    let end = k;
    while (end + 1 < at.length && at[end + 1] === at[end] + 1 && at[end + 1] < to && ((b.colors ? b.colors[end + 1] : b.color) || (b.colors ? null : palette.accent)) === color) end++;
    if (color) {
      if (!paths.has(color)) paths.set(color, []);
      paths.get(color).push([X(at[k]) - half, X(at[end]) + half]);
    }
    k = end + 1;
  }
  for (const [color, list] of paths) {
    const fillStyle = tint(color, b.opacity === null || b.opacity === undefined ? null : b.opacity * dim, BG_ALPHA * dim);
    if (!fillStyle || alphaOf(fillStyle) === 0) continue;
    g.beginPath();
    for (const [x0, x1] of list) g.rect(x0, 0, x1 - x0, bounding.height);
    g.fillStyle = fillStyle;
    g.fill();
  }
}
// barcolor(): the candles of those bars painted again in their color, with the geometry of the engine's candles
function paintCandles(g, colors, bars, { from, to, X, Y, candles }) {
  const { type, gapBar = 1, halfGapBar = 0 } = candles;
  const even = gapBar % 2 === 0 ? 1 : 0;
  let thick = 0;
  if (type === 'ohlc') {
    thick = Math.min(Math.max(Math.round(0.2 * gapBar), 1), 8);
    if (thick > 2 && thick % 2 === 1) thick--;
  }
  const halfThick = Math.floor(thick / 2);
  for (let i = from; i < Math.min(to, colors.length); i++) {
    const color = colors[i];
    const bar = bars[i];
    if (!color || !bar) continue;
    const x = X(i);
    const [yo, yc, yh, yl] = [Y(bar.open), Y(bar.close), Y(bar.high), Y(bar.low)];
    if (![yo, yc, yh, yl].every(Number.isFinite)) continue;
    const top = Math.min(yo, yc, yh, yl);
    const bottom = Math.max(yo, yc, yh, yl);
    const b0 = Math.min(yo, yc);
    const b1 = Math.max(yo, yc);
    g.fillStyle = color;
    if (type === 'ohlc') {
      g.fillRect(x - halfThick, top, thick, bottom - top);
      g.fillRect(x - halfGapBar, yo + thick > bottom ? bottom - thick : yo, halfGapBar - halfThick, thick);
      g.fillRect(x + halfThick, yc + thick > bottom ? bottom - thick : yc, halfGapBar - halfThick, thick);
      continue;
    }
    const hollow = type === 'candle_stroke' || (type === 'candle_up_stroke' && bar.close > bar.open) || (type === 'candle_down_stroke' && bar.open > bar.close);
    if (hollow) {
      g.fillRect(x, top, 1, b0 - top);
      g.fillRect(x, b1, 1, bottom - b1);
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.strokeRect(x - halfGapBar + 0.5, b0 + 0.5, gapBar + even - 1, Math.max(1, b1 - b0) - 1);
    } else {
      g.fillRect(x, top, 1, bottom - top);
      g.fillRect(x - halfGapBar, b0, gapBar + even, Math.max(1, b1 - b0));
    }
  }
}
// Candles and bars of the script (plotcandle, plotbar): a body ~70% of the step between candles with its wick,
// or a bar with the open to the left and the close to the right. No color of its own — the up and down colors
// of the theme; a color per candle that is null — no candle there
function paintScriptCandles(g, sets, { from, to, X, Y, half, palette }) {
  const step = 2 * half;
  let w = Math.max(1, Math.round(step * 0.7));
  if (w > 2 && w % 2 === 0) w--;
  const t = Math.max(1, Math.min(3, Math.round(step * 0.12)));
  const arm = Math.max(2, Math.round(step * 0.35));
  for (const c of sets) {
    if (c.none) continue;
    const end = Math.min(to, c.open.length);
    for (let i = from; i < end; i++) {
      const o = c.open[i];
      const h = c.high[i];
      const l = c.low[i];
      const cl = c.close[i];
      if (o === null || h === null || l === null || cl === null) continue;
      const fill = c.colors ? c.colors[i] : c.color || (cl >= o ? palette.up : palette.down);
      if (!fill) continue;
      const x = Math.round(X(i));
      const yo = Y(o);
      const yc = Y(cl);
      const yh = Y(Math.max(h, o, cl));
      const yl = Y(Math.min(l, o, cl));
      if (![x, yo, yc, yh, yl].every(Number.isFinite)) continue;
      const top = Math.min(yh, yl);
      const tall = Math.max(1, Math.abs(yl - yh));
      if (c.kind === 'bar') {
        g.fillStyle = fill;
        g.fillRect(x - Math.floor(t / 2), top, t, tall);
        g.fillRect(x - arm, Math.round(yo) - Math.floor(t / 2), arm, t);
        g.fillRect(x, Math.round(yc) - Math.floor(t / 2), arm, t);
        continue;
      }
      g.fillStyle = (c.wicks ? c.wicks[i] : c.wick) || fill;
      g.fillRect(x, top, 1, tall);
      const b0 = Math.min(yo, yc);
      const b1 = Math.max(yo, yc);
      const left = x - Math.floor(w / 2);
      g.fillStyle = fill;
      g.fillRect(left, b0, w, Math.max(1, b1 - b0));
      const border = (c.borders ? c.borders[i] : c.border) || fill;
      if (border !== fill && w > 2) {
        g.strokeStyle = border;
        g.lineWidth = 1;
        g.strokeRect(left + 0.5, b0 + 0.5, w - 1, Math.max(1, b1 - b0 - 1));
      }
    }
  }
}
function paintBridges(g, p, { from, to, n, X, Y, color }) {
  const v = p.values;
  // From the last value before the visible part to the first one after it
  let i = from;
  while (i > 0 && v[i] === null) i--;
  const end = Math.min(n, v.length);
  let last = v[i] === null ? -1 : i;
  g.lineWidth = p.width || 1;
  g.setLineDash(DASH[p.style] || []);
  for (let k = i + 1; k < end; k++) {
    if (v[k] === null) continue;
    if (last >= 0 && k - last > 1) {
      g.beginPath();
      g.moveTo(X(last), Y(v[last]));
      g.lineTo(X(k), Y(v[k]));
      g.strokeStyle = p.colors?.[k] || color;
      g.stroke();
    }
    last = k;
    if (k >= to) break;
  }
  g.setLineDash([]);
}

// ---------------------------------------------------------------- labels by condition
function paintLabelSets(g, sets, { X, Y, bars, range, bounding, palette, font, mode, lang, overlay, taken }) {
  const placed = [];
  const dots = new Map(); // color → [[x, y]]
  let drawn = 0;
  let dotted = 0;
  const stacked = new Map(); // bar and side → the offset taken by labels
  const dot = (color, x, y) => {
    if (dotted >= DRAW_LIMITS.dots) return;
    if (!dots.has(color)) dots.set(color, []);
    const list = dots.get(color);
    // On a zoomed-out chart the dots of neighbouring candles would be one smear: a dot within 3 px of the last one is skipped
    const last = list[list.length - 1];
    if (last && Math.abs(last[0] - x) < 3 && Math.abs(last[1] - y) < 3) return;
    dotted++;
    list.push([x, y]);
  };
  for (const set of sets) {
    const below = set.position === 'below';
    const px = (FONT_PX[set.size] || 11) - (mode === 'compact' ? 1 : 0);
    const f = `${px}px ${font}`;
    // The newest labels first: when they do not all fit, the latest stay
    const start = lowerBound(set.at, range.from);
    for (let k = Math.min(set.at.length, lowerBound(set.at, range.to)) - 1; k >= start; k--) {
      const i = set.at[k];
      const bar = bars[i];
      if (!bar) continue;
      const x = X(i);
      const plate = set.colors ? set.colors[k] : set.color;
      if (set.colors && !plate) continue;
      const color = plate || (below ? palette.up : palette.down);
      // The point of the label: its own y, the candle, or the edge of a pane of its own
      let side = below;
      let ay;
      let edge = false;
      let sideKey = below ? i : -i - 1;
      const onCandle = (under) => {
        const key = under ? i : -i - 1;
        const marks = taken.get(key) || 0;
        const extra = (marks ? marks * 13 + 6 : 0) + (stacked.get(key) || 0);
        return { key, ay: under ? Y(bar.low) + 2 + extra : Y(bar.high) - 2 - extra };
      };
      if (set.y) {
        if (typeof set.y[k] !== 'number') continue;
        ay = Y(set.y[k]);
      } else if (overlay) {
        ({ key: sideKey, ay } = onCandle(below));
      } else {
        edge = true;
        const extra = stacked.get(sideKey) || 0;
        ay = below ? bounding.height - 4 - extra : 24 + extra;
      }
      if (mode === 'dots' || drawn >= DRAW_LIMITS.labels) {
        dot(color, x, below ? ay + 4 : ay - 4);
        continue;
      }
      const text = textOf(set, k, lang);
      const shape = edge && set.shape === 'callout' ? 'box' : set.shape;
      const size = textBox(g, text, f, px, shape);
      // A label of a candle at the top (or the bottom) of the pane goes to the other side of it
      if (overlay && !set.y) {
        const need = size.h + (shape === 'callout' ? 5 : 3);
        const other = onCandle(!side);
        if (!side && ay - need < 2 && other.ay + need <= bounding.height - 2) side = true;
        else if (side && ay + need > bounding.height - 2 && other.ay - need >= 2) side = false;
        if (side !== below) ({ key: sideKey, ay } = other);
      }
      const position = side ? 'below' : 'above';
      // At an edge of its own pane the plate stands on the edge, inwards
      const rect = edge
        ? { x0: Math.max(2, Math.min(bounding.width - size.w - 2, x - size.w / 2)), y0: below ? ay - size.h : ay, x1: 0, y1: 0 }
        : placePlate(x, ay, size.w, size.h, set.y ? set.position : position, shape, bounding);
      if (edge) {
        rect.x1 = rect.x0 + size.w;
        rect.y1 = rect.y0 + size.h;
      }
      if (overlaps(rect, placed)) {
        dot(color, x, side ? ay + 4 : ay - 4);
        continue;
      }
      placed.push(rect);
      drawn++;
      if (!set.y) stacked.set(sideKey, (stacked.get(sideKey) || 0) + size.h + 3 + (shape === 'callout' ? 5 : 0));
      const ink = set.textColor || (shape === 'text' ? plate || palette.text : inkOn(color, palette.text));
      paintPlate(g, rect, { ax: x, ay, position: set.y ? set.position : position, shape, color, ink, text, font: f, px });
    }
  }
  for (const [color, list] of dots) {
    g.beginPath();
    for (const [x, y] of list) {
      g.moveTo(x + 2.5, y);
      g.arc(x, y, 2.5, 0, Math.PI * 2);
    }
    g.fillStyle = color;
    g.fill();
  }
}

// ---------------------------------------------------------------- drawing objects
// Where a line of the pane is drawn, after its extension to the edges: [x1, y1, x2, y2] in pixels
function lineEnds(l, X, Y, bounding) {
  let x1 = X(l.x1);
  let y1 = Y(l.y1);
  let x2 = X(l.x2);
  let y2 = Y(l.y2);
  if (l.extend === 'none' || (x1 === x2 && y1 === y2)) return [x1, y1, x2, y2];
  const far = Math.max(bounding.width, bounding.height) * 4 + 10000;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  if (l.extend === 'left' || l.extend === 'both') {
    x1 -= (dx / len) * far;
    y1 -= (dy / len) * far;
  }
  if (l.extend === 'right' || l.extend === 'both') {
    x2 += (dx / len) * far;
    y2 += (dy / len) * far;
  }
  return [x1, y1, x2, y2];
}
function arrowHead(g, x, y, fromX, fromY, s) {
  const a = Math.atan2(y - fromY, x - fromX);
  g.moveTo(x, y);
  g.lineTo(x - s * Math.cos(a - 0.45), y - s * Math.sin(a - 0.45));
  g.moveTo(x, y);
  g.lineTo(x - s * Math.cos(a + 0.45), y - s * Math.sin(a + 0.45));
}
// x of a bar index on the pane, and whether something between two indexes can be on screen
const seen = (a, b, from, to) => Math.max(a, b) >= from - 1 && Math.min(a, b) <= to + 1;
// The font of a label, a box or a table cell: its size, monospace, bold, italic
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
export const labelFont = (o, px, family) => `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${px}px ${o.mono ? MONO : family}`;
// A smooth curve through the points (pixels): pieces of cubic curves whose tangent at a point is parallel to the chord of its neighbours
function curveThrough(g, pts, closed) {
  const n = pts.length;
  const at = (k) => (closed ? pts[(k + n) % n] : pts[Math.max(0, Math.min(n - 1, k))]);
  g.moveTo(pts[0][0], pts[0][1]);
  for (let k = 0; k < (closed ? n : n - 1); k++) {
    const [p0, p1, p2, p3] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
    g.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
}
function paintObjects(g, objects, { X, Y, bars, bounding, palette, font, mode, from, to, tips }) {
  const lines = objects.lines || [];
  const ends = new Map();
  for (const l of lines) if (l.id !== undefined) ends.set(l.id, lineEnds(l, X, Y, bounding));
  // Fills between two lines, under them
  for (const f of objects.linefills || []) {
    const a = ends.get(f.lines[0]);
    const b = ends.get(f.lines[1]);
    const fillStyle = a && b ? tint(f.color || palette.accent, typeof f.opacity === 'number' ? f.opacity : null, FILL_ALPHA) : null;
    if (!fillStyle) continue;
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.lineTo(a[2], a[3]);
    g.lineTo(b[2], b[3]);
    g.lineTo(b[0], b[1]);
    g.closePath();
    g.fillStyle = fillStyle;
    g.fill();
  }
  for (const b of objects.boxes || []) {
    if (b.extend === 'none' && !seen(b.left, b.right, from, to)) continue;
    const x0 = b.extend === 'left' || b.extend === 'both' ? -2 : X(b.left);
    const x1 = b.extend === 'right' || b.extend === 'both' ? bounding.width + 2 : X(b.right);
    const y0 = Y(b.top);
    const y1 = Y(b.bottom);
    const r = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
    const fillStyle = tint(b.bg || palette.accent, null, b.bg ? 1 : FILL_ALPHA);
    if (fillStyle && alphaOf(fillStyle) > 0) {
      g.fillStyle = fillStyle;
      g.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    }
    if (b.width > 0 && alphaOf(b.color || palette.accent) > 0) {
      g.strokeStyle = b.color || palette.accent;
      g.lineWidth = b.width;
      g.setLineDash(DASH[b.style] || []);
      g.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      g.setLineDash([]);
    }
    // A text sized to the box that does not fit even at 7 px is left out; wrapped lines below the box are cut off
    const lay = b.text && mode !== 'dots' && alphaOf(b.textColor || palette.text) > 0 ? boxText(g, b, r.x1 - r.x0, r.y1 - r.y0, font, mode) : null;
    if (lay) {
      const lh = lay.px + 2;
      const list = lay.lines;
      if (b.wrap === 'auto') {
        g.save();
        g.beginPath();
        g.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        g.clip();
      }
      g.font = lay.f;
      g.fillStyle = b.textColor || palette.text;
      g.textAlign = b.halign;
      g.textBaseline = 'middle';
      const tx = b.halign === 'left' ? r.x0 + 4 : b.halign === 'right' ? r.x1 - 4 : (r.x0 + r.x1) / 2;
      const total = list.length * lh;
      const ty = b.valign === 'top' ? r.y0 + 3 + lh / 2 : b.valign === 'bottom' ? r.y1 - 3 - total + lh / 2 : (r.y0 + r.y1) / 2 - total / 2 + lh / 2;
      list.forEach((line, k) => g.fillText(line, tx, ty + k * lh));
      if (b.wrap === 'auto') g.restore();
    }
  }
  for (const p of objects.polylines || []) {
    const xs = p.points.map((q) => q[0]);
    if (!seen(Math.min(...xs), Math.max(...xs), from, to)) continue;
    g.beginPath();
    if (p.curved && p.points.length > 2) curveThrough(g, p.points.map(([x, y]) => [X(x), Y(y)]), p.closed);
    else p.points.forEach(([x, y], k) => (k ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
    if (p.closed) g.closePath();
    if (p.bg) {
      const fillStyle = tint(p.bg, null, 1);
      if (fillStyle && alphaOf(fillStyle) > 0) {
        g.fillStyle = fillStyle;
        g.fill();
      }
    }
    g.strokeStyle = p.color || palette.accent;
    g.lineWidth = p.width;
    g.setLineDash(DASH[p.style] || []);
    g.stroke();
    g.setLineDash([]);
  }
  for (const l of lines) {
    if (l.extend === 'none' && !seen(l.x1, l.x2, from, to)) continue;
    const [x1, y1, x2, y2] = ends.get(l.id) || lineEnds(l, X, Y, bounding);
    const color = l.color || palette.accent;
    if (alphaOf(color) === 0) continue;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.strokeStyle = color;
    g.lineWidth = l.width;
    g.setLineDash(DASH[l.style] || []);
    g.stroke();
    g.setLineDash([]);
    if (l.arrows !== 'none') {
      g.beginPath();
      const s = 6 + l.width;
      if (l.arrows === 'end' || l.arrows === 'both') arrowHead(g, x2, y2, x1, y1, s);
      if (l.arrows === 'start' || l.arrows === 'both') arrowHead(g, x1, y1, x2, y2, s);
      g.stroke();
    }
  }
  const placed = [];
  for (const o of objects.labels || []) {
    if (!seen(o.x, o.x, from, to)) continue;
    const bar = bars[Math.round(o.x)];
    const ax = X(o.x);
    const ay = o.yloc === 'above' && bar ? Y(bar.high) - 3 : o.yloc === 'below' && bar ? Y(bar.low) + 3 : o.y === null ? null : Y(o.y);
    if (ay === null || !Number.isFinite(ay)) continue;
    const position = o.yloc === 'above' ? 'above' : o.yloc === 'below' ? 'below' : o.position;
    const color = o.color || palette.accent;
    const mark = !['callout', 'box', 'text'].includes(o.shape);
    // A label with a tooltip: where it is, for the hint under the pointer (the caller shows it)
    const tip = (x0, y0, x1, y1) => {
      if (o.tooltip && tips && tips.length < DRAW_LIMITS.tips) tips.push({ x0, y0, x1, y1, text: o.tooltip });
    };
    if (mode === 'dots') {
      g.beginPath();
      if (mark) drawMark(g, o.shape, ax, ay, 3, color);
      else {
        g.moveTo(ax + 2.5, ay);
        g.arc(ax, ay, 2.5, 0, Math.PI * 2);
        g.fillStyle = color;
        g.fill();
      }
      tip(ax - 5, ay - 5, ax + 5, ay + 5);
      continue;
    }
    const px = (FONT_PX[o.size] || 11) - (mode === 'compact' ? 1 : 0);
    const f = labelFont(o, px, font);
    if (mark) {
      // A mark at the point and the text beside it, on the side of `position`
      const s = Math.max(3, px * 0.45);
      drawMark(g, o.shape, ax, ay, s, color);
      tip(ax - s - 2, ay - s - 2, ax + s + 2, ay + s + 2);
      if (!o.text) continue;
      const size = textBox(g, o.text, f, px, 'text');
      const side = position === 'center' ? (o.shape === 'down' ? 'above' : 'below') : position;
      const rect = placePlate(ax, ay + (side === 'below' ? s : side === 'above' ? -s : 0), size.w, size.h, side, 'text', bounding);
      paintPlate(g, rect, { ax, ay, position: side, shape: 'text', color, ink: o.textColor || color, text: o.text, font: f, px, align: o.align });
      continue;
    }
    const size = textBox(g, o.text, f, px, o.shape);
    const rect = placePlate(ax, ay, Math.max(size.w, o.shape === 'text' ? 0 : 12), size.h, position, o.shape, bounding);
    placed.push(rect);
    tip(rect.x0, rect.y0, rect.x1, rect.y1);
    const outline = o.outline && o.shape === 'text' ? color : null;
    const ink = o.textColor || (outline ? inkOn(color, palette.text) : o.shape === 'text' ? o.color || palette.text : inkOn(color, palette.text));
    paintPlate(g, rect, { ax, ay, position, shape: o.shape, color, ink, text: o.text, font: f, px, align: o.align, outline });
  }
}

// ---------------------------------------------------------------- tables
/**
 * Columns and rows of a table: their widths and heights in pixels, from the
 * texts of its cells (several lines — one under another) or the sizes of their
 * own (`w`, `h` — percent of the pane, `bounding`). A merged cell (`cols`,
 * `rows`) widens the last column and row of its span when it needs more room.
 */
export function tableLayout(g, t, { font, mode, lang, bounding }) {
  const cols = [];
  const rows = [];
  const compact = mode === 'compact';
  const spans = [];
  const cells = t.cells.map((c) => {
    const px = (FONT_PX[c.size] || 11) - (compact ? 1 : 0);
    const text = c.value !== undefined ? formatValue(c.value, c.digits, lang) : c.text;
    const f = labelFont(c, px, font);
    const lines = text.split('\n');
    let tw = 0;
    for (const line of lines) tw = Math.max(tw, measure(g, f, line));
    const w = c.w && bounding ? Math.max(1, Math.round((bounding.width * c.w) / 100)) : Math.ceil(tw) + (compact ? 8 : 12);
    const h = c.h && bounding ? Math.max(1, Math.round((bounding.height * c.h) / 100)) : lines.length * px + (lines.length - 1) * 3 + (compact ? 6 : 8);
    const cell = { ...c, text, f, px, lines, cols: c.cols || 1, rows: c.rows || 1 };
    for (let k = 0; k < cell.cols; k++) cols[c.col + k] = cols[c.col + k] || 0;
    for (let k = 0; k < cell.rows; k++) rows[c.row + k] = rows[c.row + k] || 0;
    if (cell.cols > 1 || cell.rows > 1) spans.push([cell, w, h]);
    if (cell.cols === 1) cols[c.col] = Math.max(cols[c.col], w);
    if (cell.rows === 1) rows[c.row] = Math.max(rows[c.row], h);
    return cell;
  });
  for (let k = 0; k < cols.length; k++) cols[k] = cols[k] || 0;
  for (let k = 0; k < rows.length; k++) rows[k] = rows[k] || 0;
  for (const [c, w, h] of spans) {
    let have = 0;
    for (let k = 0; k < c.cols; k++) have += cols[c.col + k];
    if (w > have) cols[c.col + c.cols - 1] += w - have;
    have = 0;
    for (let k = 0; k < c.rows; k++) have += rows[c.row + k];
    if (h > have) rows[c.row + c.rows - 1] += h - have;
  }
  return { cells, cols, rows, width: cols.reduce((a, b) => a + b, 0), height: rows.reduce((a, b) => a + b, 0) };
}
function paintTable(g, t, { bounding, palette, font, mode, lang, stack, overlay, tips = null }) {
  const lay = tableLayout(g, t, { font, mode, lang, bounding });
  if (!lay.width || !lay.height) return;
  let [v, h] = t.position.split('-');
  // On a phone the legend takes the whole top of the price pane: a table from the top goes to the bottom left
  if (mode === 'compact' && overlay && v === 'top') [v, h] = ['bottom', 'left'];
  const margin = 6;
  // The top left corner of a pane is its legend
  const legend = v === 'top' && h === 'left' ? (overlay ? 40 : 22) : 0;
  const offset = typeof stack === 'function' ? stack(`${v}-${h}`, lay.height + 4) : 0;
  const x0 = h === 'left' ? margin : h === 'right' ? bounding.width - margin - lay.width : (bounding.width - lay.width) / 2;
  let y0 = v === 'top' ? margin + legend + offset : v === 'bottom' ? bounding.height - margin - lay.height - offset : (bounding.height - lay.height) / 2 + offset;
  y0 = Math.max(0, y0);
  // A fully transparent background ('#00000000') — none: the texts stand over the chart
  const bg = tint(t.bg || palette.bg, null, t.bg ? 1 : 0.86) || 'rgba(0,0,0,0.6)';
  if (alphaOf(bg) > 0) {
    g.fillStyle = bg;
    g.fillRect(x0, y0, lay.width, lay.height);
  }
  const colX = [x0];
  for (const w of lay.cols) colX.push(colX[colX.length - 1] + w);
  const rowY = [y0];
  for (const hh of lay.rows) rowY.push(rowY[rowY.length - 1] + hh);
  const pad = mode === 'compact' ? 4 : 6;
  for (const c of lay.cells) {
    const cx0 = colX[c.col];
    const cy0 = rowY[c.row];
    const w = colX[c.col + c.cols] - cx0;
    const hh = rowY[c.row + c.rows] - cy0;
    if (c.bg) {
      g.fillStyle = c.bg;
      g.fillRect(cx0, cy0, w, hh);
    }
    // A cell with a tooltip: where it is, for the hint under the pointer (the caller shows it, as for labels)
    if (c.tooltip && tips && tips.length < DRAW_LIMITS.tips) tips.push({ x0: cx0, y0: cy0, x1: cx0 + w, y1: cy0 + hh, text: c.tooltip });
    if (!c.text) continue;
    // A cell of a size of its own cuts off what does not fit
    const clip = Boolean(c.w || c.h);
    if (clip) {
      g.save();
      g.beginPath();
      g.rect(cx0, cy0, w, hh);
      g.clip();
    }
    g.font = c.f;
    g.fillStyle = c.color || (c.muted ? palette.muted : palette.text);
    g.textBaseline = 'middle';
    g.textAlign = c.align;
    const lh = c.px + 3;
    const block = c.lines.length * lh - 3;
    const top = c.valign === 'top' ? cy0 + pad / 2 + 1 : c.valign === 'bottom' ? cy0 + hh - pad / 2 - 1 - block : cy0 + (hh - block) / 2;
    const x = c.align === 'left' ? cx0 + pad : c.align === 'right' ? cx0 + w - pad : cx0 + w / 2;
    c.lines.forEach((line, k) => g.fillText(line, x, top + c.px / 2 + k * lh));
    if (clip) g.restore();
  }
  // Lines between cells: the right and the bottom edge of each cell inside the table (a merged cell has none inside)
  const bw = t.borderWidth ?? 1;
  if (t.border && bw > 0 && alphaOf(t.border) > 0) {
    g.lineWidth = bw;
    g.strokeStyle = t.border;
    g.beginPath();
    const right = colX[colX.length - 1];
    const bottom = rowY[rowY.length - 1];
    for (const c of lay.cells) {
      const xr = Math.round(colX[c.col + c.cols]) + 0.5;
      const yb = Math.round(rowY[c.row + c.rows]) + 0.5;
      if (colX[c.col + c.cols] < right - 0.5) {
        g.moveTo(xr, rowY[c.row]);
        g.lineTo(xr, rowY[c.row + c.rows]);
      }
      if (rowY[c.row + c.rows] < bottom - 0.5) {
        g.moveTo(colX[c.col], yb);
        g.lineTo(colX[c.col + c.cols], yb);
      }
    }
    g.stroke();
  }
  const fw = t.frameWidth ?? 1;
  const frame = t.frame || palette.line || palette.muted;
  if (fw > 0 && alphaOf(frame) > 0) {
    g.lineWidth = fw;
    g.strokeStyle = frame;
    g.strokeRect(Math.round(x0) + fw / 2, Math.round(y0) + fw / 2, Math.round(lay.width) - fw, Math.round(lay.height) - fw);
  }
  g.lineWidth = 1;
}

/**
 * The offsets of tables that several scripts put in one corner of one pane
 * during one paint: `key` — the pane and the corner. The record is cleared
 * once the paint is over (a microtask after it), so every paint starts anew.
 */
export function createTableStack(schedule = (f) => queueMicrotask(f)) {
  const used = new Map();
  let pending = false;
  return (key, height) => {
    if (!pending) {
      pending = true;
      schedule(() => {
        used.clear();
        pending = false;
      });
    }
    const at = used.get(key) || 0;
    used.set(key, at + height);
    return at;
  };
}
