// Fire Charts feature: more patterns and the cycle tools (group "patterns").
//
//   Cypher — X-A-B-C-D: on dashed lines AB/XA (X–B), XC/XA (X–C, how far C
//     went past A, measured from X) and CD/XC (X–D, how far D came back along
//     X→C); triangles X-A-B and X-C-D are filled; when all three fit the classic
//     ranges (CYPHER) the pattern is named;
//   Elliott double combination (0-W-X-Y) and triple combination (0-W-X-Y-X-Z);
//   Cyclic lines — two points give the cycle: vertical lines at that distance
//     from the first point on, to the right edge;
//   Time cycles — the same cycle as half-circles standing on the line of the
//     first point (above it when the second point is higher, below otherwise);
//   Sine line — the first point is a crest (or a trough), the second the next
//     trough (crest): a sine wave of that height and half-period across the chart.
//
// The cycle tools repeat by screen distance, which is the distance in bars: the
// engine puts every bar at the same width, so a cycle of 20 bars stays 20 bars
// at any zoom (gaps of the session — nights, weekends — are not bars). Nothing
// is computed from candles, so bar replay has nothing to hide here.
// On a small chart (layouts of 6–16) the Cypher's ratios are not written.
import strings from './draw-patterns.i18n.js';
import decl from './draw-patterns.tools.js';
import { legRatio, alternates, labelSides } from './patterns.js';

/** Names of the tools this module adds. */
export const MORE_PATTERN_TOOLS = decl.tools.map((t) => t.name);
/** Classic Cypher ranges: AB/XA, XC/XA, CD/XC; a ratio counts within 5% of its bounds. */
export const CYPHER = Object.freeze({ ab: [0.382, 0.618], xc: [1.272, 1.414], cd: [0.786, 0.786], tolerance: 0.05 });
/** Cycles: at most `lines` lines or arcs on screen; a cycle under `minPx` pixels draws only its first line. Sine: one sample every `sinePx` pixels. Ratios: no labels on a pane narrower or lower than `small`. */
export const CYCLE_RULES = Object.freeze({ lines: 300, minPx: 2, sinePx: 3, small: Object.freeze({ width: 260, height: 150 }) });

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const okPt = (p) => fin(p?.x) && fin(p?.y);

/** How far C went past A, in legs X→A, measured from X: |C − X| / |A − X|. */
export const xcRatio = (x, a, c) => (![x, a, c].every(fin) || x === a ? null : Math.abs(c - x) / Math.abs(a - x));
/** How far D came back along X→C: |D − C| / |C − X|. */
export const cdxcRatio = (x, c, d) => (![x, c, d].every(fin) || x === c ? null : Math.abs(d - c) / Math.abs(c - x));
/** Ratios of a Cypher X-A-B-C-D: { ab, xc, cd } (null where a price is missing). */
export const cypherRatios = (x, a, b, c, d) => ({ ab: legRatio(x, a, b), xc: xcRatio(x, a, c), cd: cdxcRatio(x, c, d) });
/** Whether five prices make a Cypher: a zigzag, C beyond A, and all three ratios within CYPHER. */
export function isCypher(x, a, b, c, d) {
  if (!alternates([x, a, b, c, d])) return false;
  const r = cypherRatios(x, a, b, c, d);
  const within = (v, [lo, hi]) => v !== null && v >= lo * (1 - CYPHER.tolerance) && v <= hi * (1 + CYPHER.tolerance);
  return within(r.ab, CYPHER.ab) && within(r.xc, CYPHER.xc) && within(r.cd, CYPHER.cd);
}

/** x of the cycle lines: from x0 every |x1 − x0| pixels up to `width` (those left of 0 skipped), at most CYCLE_RULES.lines. */
export function cycleXs(x0, x1, width) {
  if (!fin(x0) || !fin(width)) return [];
  const d = fin(x1) ? Math.abs(x1 - x0) : 0;
  if (d < CYCLE_RULES.minPx) return x0 >= 0 && x0 <= width ? [x0] : [];
  const out = [];
  const k0 = x0 < 0 ? Math.ceil(-x0 / d) : 0;
  for (let k = k0; out.length < CYCLE_RULES.lines; k++) {
    const x = x0 + k * d;
    if (x > width) break;
    out.push(x);
  }
  return out;
}
/** Half-circles of the time cycles: { x, y, r, startAngle, endAngle } on the line y of the first point, every cycle that reaches the screen. */
export function cycleArcs(p0, p1, width) {
  if (!okPt(p0) || !okPt(p1)) return [];
  const d = Math.abs(p1.x - p0.x);
  if (d < CYCLE_RULES.minPx) return [];
  // the second point above the first (y grows down) — the arcs stand up
  const up = p1.y <= p0.y;
  const out = [];
  // cycles that end left of the screen are skipped, at most CYCLE_RULES.lines on it
  const k0 = p0.x + d < 0 ? Math.floor(-(p0.x + d) / d) + 1 : 0;
  for (let k = k0; out.length < CYCLE_RULES.lines; k++) {
    const x = p0.x + k * d;
    if (x > width) break;
    out.push({ x: x + d / 2, y: p0.y, r: d / 2, startAngle: up ? Math.PI : 0, endAngle: up ? 2 * Math.PI : Math.PI });
  }
  return out;
}
/** Sine through a crest p0 and the next trough p1 (or the other way), sampled across 0…width. */
export function sinePoints(p0, p1, width, step = CYCLE_RULES.sinePx) {
  if (!okPt(p0) || !okPt(p1) || !fin(width) || width <= 0) return [];
  const half = p1.x - p0.x;
  if (Math.abs(half) < 1) return [];
  const mid = (p0.y + p1.y) / 2;
  const amp = (p0.y - p1.y) / 2;
  const out = [];
  for (let x = 0; x <= width + step; x += step) out.push({ x, y: mid + amp * Math.cos((Math.PI * (x - p0.x)) / half) });
  return out;
}

/** Pieces of a line that stay inside the pane (0…height): the engine does not cut drawings at the edge of their pane. */
export function inPane(points, height) {
  const runs = [];
  let run = [];
  for (const p of points) {
    if (okPt(p) && p.y >= 0 && p.y <= height) run.push(p);
    else {
      if (run.length > 1) runs.push(run);
      run = [];
    }
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

const envs = new WeakMap();

export default {
  name: 'draw-patterns',
  order: decl.order,
  strings,
  tools: MORE_PATTERN_TOOLS,
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      const text = theme.color('--fc-text', '#e6edf3');
      paint = { text, bg: theme.bg(), edge: theme.alpha(text, 0.25) };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));
    const own = { colors, cypher: T('Cypher') };
    ctx.on('cell:create', (cell) => envs.set(cell.chart, own));
    for (const cell of ctx.cells()) if (cell?.chart) envs.set(cell.chart, own);
    const envOf = (chart) => envs.get(chart) || own;

    const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };
    const vertexStyle = { weight: 'bold', paddingLeft: 5, paddingRight: 5, paddingTop: 2, paddingBottom: 2 };
    const ratioStyle = (chart) => {
      const col = envOf(chart).colors();
      return { size: 11, color: col.text, backgroundColor: col.bg, borderColor: col.edge, paddingLeft: 3, paddingRight: 3, paddingTop: 2, paddingBottom: 2 };
    };
    const labels = (c, names) => {
      const sides = labelSides(c.map((p) => p.y));
      return c.map((p, i) => (names[i] ? { x: p.x, y: p.y + sides[i] * 9, text: names[i], align: 'center', baseline: sides[i] < 0 ? 'bottom' : 'top' } : null)).filter(Boolean);
    };
    const texts = (attrs, styles) => (attrs.length ? [{ type: 'text', attrs, styles }] : []);
    const small = (b) => (b?.width ?? 1e9) < CYCLE_RULES.small.width || (b?.height ?? 1e9) < CYCLE_RULES.small.height;

    const zigzag = (names) => ({ coordinates }) => {
      const c = coordinates.slice(0, names.length).filter(okPt);
      if (!c.length) return [];
      return [...(c.length > 1 ? [{ type: 'line', attrs: { coordinates: c } }] : []), ...texts(labels(c, names), vertexStyle)];
    };
    K.registerOverlay({ name: 'elliottDoubleCombo', totalStep: 5, ...base, createPointFigures: zigzag(['0', 'W', 'X', 'Y']) });
    K.registerOverlay({ name: 'elliottTripleCombo', totalStep: 7, ...base, createPointFigures: zigzag(['0', 'W', 'X', 'Y', 'X', 'Z']) });

    K.registerOverlay({
      name: 'cypherPattern', totalStep: 6, ...base,
      createPointFigures: ({ chart, overlay, coordinates, bounding }) => {
        const c = coordinates.slice(0, 5);
        if (!c.length || !c.every(okPt)) return [];
        const v = overlay.points.slice(0, c.length).map((p) => p?.value);
        const out = [];
        const fills = [[0, 1, 2], [0, 3, 4]].filter((f) => f.every((i) => i < c.length)).map((f) => ({ coordinates: f.map((i) => c[i]) }));
        if (fills.length) out.push({ type: 'polygon', attrs: fills, styles: { style: 'fill' } });
        if (c.length > 1) out.push({ type: 'line', attrs: { coordinates: c } });
        const links = [];
        const marks = [];
        const mid = (p, q, text) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, text, align: 'center', baseline: 'middle' });
        const r = { ab: c.length > 2 ? legRatio(v[0], v[1], v[2]) : null, xc: c.length > 3 ? xcRatio(v[0], v[1], v[3]) : null, cd: c.length > 4 ? cdxcRatio(v[0], v[3], v[4]) : null };
        const named = c.length > 4 && isCypher(...v);
        for (const [key, to] of [['ab', 2], ['xc', 3], ['cd', 4]]) {
          if (r[key] === null) continue;
          links.push({ coordinates: [c[0], c[to]] });
          marks.push(mid(c[0], c[to], `${r[key].toFixed(3)}${key === 'cd' && named ? ` · ${envOf(chart).cypher}` : ''}`));
        }
        if (links.length) out.push({ type: 'line', attrs: links, styles: { style: 'dashed' } });
        if (!small(bounding)) out.push(...texts(marks, ratioStyle(chart)));
        out.push(...texts(labels(c, ['X', 'A', 'B', 'C', 'D']), vertexStyle));
        return out;
      },
    });

    K.registerOverlay({
      name: 'cyclicLines', totalStep: 3, ...base,
      createPointFigures: ({ coordinates: c, bounding }) => {
        if (!okPt(c[0])) return [];
        const h = bounding?.height ?? 0;
        const xs = cycleXs(c[0].x, c[1]?.x, bounding?.width ?? 0);
        return xs.length ? [{ type: 'line', attrs: xs.map((x) => ({ coordinates: [{ x, y: 0 }, { x, y: h }] })) }] : [];
      },
    });
    K.registerOverlay({
      name: 'timeCycles', totalStep: 3, ...base,
      createPointFigures: ({ coordinates: c, bounding }) => {
        if (c.length < 2) return [];
        const arcs = cycleArcs(c[0], c[1], bounding?.width ?? 0);
        return arcs.length ? [{ type: 'arc', attrs: arcs }, { type: 'line', attrs: { coordinates: [{ x: Math.max(0, c[0].x), y: c[0].y }, { x: bounding?.width ?? 0, y: c[0].y }] }, styles: { style: 'dashed' } }] : [];
      },
    });
    K.registerOverlay({
      name: 'sineLine', totalStep: 3, ...base,
      createPointFigures: ({ coordinates: c, bounding }) => {
        if (c.length < 2) return [];
        const runs = inPane(sinePoints(c[0], c[1], bounding?.width ?? 0), bounding?.height ?? 0);
        return runs.length ? [{ type: 'line', attrs: runs.map((coordinates) => ({ coordinates })) }] : [];
      },
    });

    // The tools — from the pack's declaration, so the toolbar and the module agree
    const titles = { cypherPattern: T('Cypher pattern'), elliottDoubleCombo: T('Elliott double combination (W-X-Y)'), elliottTripleCombo: T('Elliott triple combination (W-X-Y-X-Z)'), cyclicLines: T('Cyclic lines'), timeCycles: T('Time cycles'), sineLine: T('Sine line') };
    const subs = { 'Harmonic patterns': T('Harmonic patterns'), 'Elliott waves': T('Elliott waves'), 'Cycles': T('Cycles') };
    for (const t of decl.tools) ctx.tools.add(t.group, { ...t, title: titles[t.name] || T(t.title), sub: subs[t.sub] || t.sub, icon: ui.icon(t.icon) });
  },
};
