// Fire Charts feature: more shapes for the left toolbar (group "shapes").
//
//   Ellipse — three points: the ends of one axis (at any angle) and a point
//     whose distance from that axis is the other half-axis;
//   Rotated rectangle — three points: one side (at any angle) and a point
//     that sets the width;
//   Arc — three points: the start, a point the arc passes through, the end
//     (a piece of the circle through the three);
//   Curve — three points: the start, the bend the curve passes through, the end;
//   Double curve — four points: the start, two bends, the end (an S-curve
//     through all four);
//   Polyline — up to POLY_RULES.points clicks, finished by a double click (a
//     double tap) or Esc; ended on its first point it closes and is filled;
//   Path — the same broken line with an arrowhead at its end;
//   Highlighter — freehand like the brush, a wide half-transparent stroke.
//
// It also gives the core's Brush (the engine's template, re-registered under
// its own name) what the freehand tools share: points closer than
// FREEHAND_RULES.stepPx on screen are dropped while drawing, a stroke keeps at
// most FREEHAND_RULES.strokeMax points (simplified in place when it grows over),
// and all freehand strokes of the account together keep at most
// FREEHAND_RULES.accountMax points: a stroke started over that budget is not put,
// and the chart says how much is taken and how to free it. The budget keeps the
// saved state (synced to the host as a whole) small; a hundred strokes of 200
// points scroll as smoothly as candles (README, "Shapes and freehand").
//
// All drawings are ordinary drawings of the terminal: saved with the symbol,
// undo, lock, hide, color. The math is in the pure functions below, in screen
// pixels — what the user sees is what is computed.
import strings from './draw-shapes.i18n.js';
import decl from './draw-shapes.tools.js';

/** Names of the tools this module adds (the terminal and its host count them). */
export const SHAPE_TOOLS = decl.tools.map((t) => t.name);
/** Freehand tools: their points count against the budget of the account. */
export const FREEHAND_TOOLS = ['brush', 'highlighter'];
/**
 * Freehand limits. stepPx — a new point closer than this to the last kept one
 * is dropped; strokeMax — points of one stroke; accountMax — points of all
 * freehand strokes of the account (every symbol); drawPx — when drawn, points
 * closer than this on screen are skipped (zoomed out, a stroke is a few pixels).
 */
export const FREEHAND_RULES = Object.freeze({ stepPx: 3, strokeMax: 200, accountMax: 5000, drawPx: 1.5 });
/** Polyline and path: at most `points` clicks (then the drawing ends by itself); `closePx` — a click this near the first point closes the polyline. */
export const POLY_RULES = Object.freeze({ points: 50, closePx: 8 });
/** Highlighter look: stroke width and opacity. */
export const HIGHLIGHTER = Object.freeze({ size: 12, alpha: 0.35 });

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const okPt = (p) => fin(p?.x) && fin(p?.y);
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Ellipse through its axis a–b and a point c (the other half-axis is c's distance from the line a–b), as a closed list of `n` points. */
export function ellipsePoints(a, b, c, n = 72) {
  if (!okPt(a) || !okPt(b)) return [];
  const rx = dist(a, b) / 2;
  if (rx < 0.5) return [];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  // distance of c from the axis line; no third point yet — a circle
  const ry = okPt(c) ? Math.abs((c.x - a.x) * Math.sin(ang) - (c.y - a.y) * Math.cos(ang)) : rx;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    out.push({ x: cx + x * cos - y * sin, y: cy + x * sin + y * cos });
  }
  return out;
}

/** Rectangle with the side a–b and the width set by c (its signed distance from the line a–b): four corners. */
export function rotatedRect(a, b, c) {
  if (!okPt(a) || !okPt(b)) return [];
  const len = dist(a, b);
  if (len < 0.5) return [];
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  const h = okPt(c) ? (c.x - a.x) * nx + (c.y - a.y) * ny : 0;
  return [a, b, { x: b.x + nx * h, y: b.y + ny * h }, { x: a.x + nx * h, y: a.y + ny * h }];
}

/** The circle through three points { x, y, r }, or null when they are on one line. */
export function circleThrough(a, b, c) {
  if (![a, b, c].every(okPt)) return null;
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { x, y, r: Math.hypot(a.x - x, a.y - y) };
}

/** Arc from `a` to `b` through `m`, as `n` + 1 points; a straight segment when the three are on one line. */
export function arcPoints(a, m, b, n = 48) {
  if (!okPt(a) || !okPt(b)) return [];
  const o = circleThrough(a, m, b);
  if (!o) return [a, b];
  const angle = (p) => Math.atan2(p.y - o.y, p.x - o.x);
  const norm = (v) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const s = angle(a);
  // Going counter-clockwise from a: is m before b? If not, the arc goes the other way
  const toB = norm(angle(b) - s);
  const toM = norm(angle(m) - s);
  const sweep = toM <= toB ? toB : toB - 2 * Math.PI;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = s + (sweep * i) / n;
    out.push({ x: o.x + o.r * Math.cos(t), y: o.y + o.r * Math.sin(t) });
  }
  return out;
}

/** Quadratic curve from a to b through m (m is the curve's point at t = 0.5), as `n` + 1 points. */
export function curvePoints(a, m, b, n = 32) {
  if (!okPt(a) || !okPt(b)) return [];
  if (!okPt(m)) return [a, b];
  // control point: B(0.5) = a/4 + c/2 + b/4 = m
  const cx = 2 * m.x - (a.x + b.x) / 2;
  const cy = 2 * m.y - (a.y + b.y) / 2;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
  }
  return out;
}

/** The two control points of the cubic curve from a to b that passes m1 at t = 1/3 and m2 at t = 2/3. */
export function cubicControls(a, m1, m2, b) {
  const r1 = { x: 27 * m1.x - 8 * a.x - b.x, y: 27 * m1.y - 8 * a.y - b.y };
  const r2 = { x: 27 * m2.x - a.x - 8 * b.x, y: 27 * m2.y - a.y - 8 * b.y };
  // 12·c1 + 6·c2 = r1, 6·c1 + 12·c2 = r2
  return [{ x: (2 * r1.x - r2.x) / 18, y: (2 * r1.y - r2.y) / 18 }, { x: (2 * r2.x - r1.x) / 18, y: (2 * r2.y - r1.y) / 18 }];
}
/** Double curve: a cubic curve through four points in the order they were clicked, as `n` + 1 points. */
export function doubleCurvePoints(a, m1, m2, b, n = 48) {
  if (!okPt(a)) return [];
  if (!okPt(m1)) return [a];
  if (!okPt(m2)) return curvePoints(a, null, m1);
  if (!okPt(b)) return curvePoints(a, m1, m2, n);
  const [c1, c2] = cubicControls(a, m1, m2, b);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push({ x: k[0] * a.x + k[1] * c1.x + k[2] * c2.x + k[3] * b.x, y: k[0] * a.y + k[1] * c1.y + k[2] * c2.y + k[3] * b.y });
  }
  return out;
}

/** Consecutive points closer than `px` merged (a double click puts its point twice). */
export function dedupe(points, px = 0.5) {
  const out = [];
  for (const p of points || []) if (okPt(p) && (!out.length || dist(out[out.length - 1], p) > px)) out.push(p);
  return out;
}
/** Points of a polyline on screen and whether it is closed (its last point stands on its first). */
export function polyShape(points) {
  const pts = dedupe(points);
  const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) <= 0.5;
  return { pts: closed ? pts.slice(0, -1) : pts, closed };
}
/** Arrowhead of the path at its last point: two short lines, `size` px. */
export function arrowHead(from, to, size = 11) {
  if (!okPt(from) || !okPt(to) || dist(from, to) < 0.5) return null;
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  const side = (d) => ({ x: to.x - size * Math.cos(ang + d), y: to.y - size * Math.sin(ang + d) });
  return [side(0.45), to, side(-0.45)];
}

/** Squared distance of p from the segment a–b. */
function segDist2(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  const x = a.x + t * dx - p.x;
  const y = a.y + t * dy - p.y;
  return x * x + y * y;
}
/** Indices of the points a line simplification (Ramer–Douglas–Peucker) keeps with tolerance `eps` px; the ends always stay. */
export function simplify(points, eps) {
  const n = points.length;
  if (n < 3) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const e2 = eps * eps;
  while (stack.length) {
    const [from, to] = stack.pop();
    let far = -1;
    let best = e2;
    for (let i = from + 1; i < to; i++) {
      const d = segDist2(points[i], points[from], points[to]);
      if (d > best) {
        best = d;
        far = i;
      }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([from, far], [far, to]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}
/**
 * Indices that keep a stroke within `max` points: the line simplification with
 * the smallest tolerance that is enough (found by halving between 0.25 and
 * 4096 px). A scribble that zigzags at every step loses everything to any
 * tolerance above its zigzag; then — evenly spaced points, so its shape stays.
 */
export function fitStroke(points, max) {
  const n = points.length;
  if (n <= max) return points.map((_, i) => i);
  let lo = 0.25;
  let hi = 4096;
  let best = simplify(points, hi);
  for (let i = 0; i < 16; i++) {
    const mid = Math.sqrt(lo * hi);
    const keep = simplify(points, mid);
    if (keep.length <= max) {
      best = keep;
      hi = mid;
    } else lo = mid;
  }
  if (best.length >= max / 2) return best;
  const out = [];
  for (let k = 0; k < max; k++) out.push(Math.round((k * (n - 1)) / (max - 1)));
  return [...new Set(out)];
}
/** Points on screen to draw: closer than `px` to the last drawn one are skipped (the last point always stays). */
export function thinForDraw(points, px = FREEHAND_RULES.drawPx) {
  const pts = (points || []).filter(okPt);
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) if (dist(out[out.length - 1], pts[i]) >= px) out.push(pts[i]);
  out.push(pts[pts.length - 1]);
  return out;
}
/**
 * Drawings about to be added (a paste, a duplicate) against the freehand budget: strokes
 * that would take the account over FREEHAND_RULES.accountMax are dropped, the rest pass.
 * `used` — the points freehand strokes take now. Returns { list, dropped }.
 */
export function fitBudget(list, used, max = FREEHAND_RULES.accountMax) {
  let left = max - used;
  let dropped = 0;
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    if (d && FREEHAND_TOOLS.includes(d.n)) {
      const n = Array.isArray(d.p) ? d.p.length : 0;
      if (n > left) {
        dropped++;
        continue;
      }
      left -= n;
    }
    out.push(d);
  }
  return { list: out, dropped };
}
/** Points of freehand strokes kept in the saved drawings (state.draw: symbol → list of { n, p }). */
export function freehandUsed(draw) {
  let n = 0;
  for (const list of Object.values(draw && typeof draw === 'object' ? draw : {})) {
    if (!Array.isArray(list)) continue;
    for (const d of list) if (d && FREEHAND_TOOLS.includes(d.n) && Array.isArray(d.p)) n += d.p.length;
  }
  return n;
}

// chart (engine instance) → what the terminal that owns it gave
const envs = new WeakMap();
// a stroke being drawn → its kept points on screen and its cap
const strokes = new WeakMap();

export default {
  name: 'draw-shapes',
  order: decl.order,
  strings,
  tools: SHAPE_TOOLS,
  css: '.fc-draw-shapes-note { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); z-index: 6; max-width: calc(100% - 24px); padding: 6px 10px; border-radius: var(--fc-radius); background: var(--fc-bg); color: var(--fc-text); border: 1px solid var(--fc-line); font-size: 12px; line-height: 1.35; pointer-events: none; }\n.fc-draw-shapes-note[hidden] { display: none; }',
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    const cellOf = new WeakMap();
    const notes = new WeakMap();
    const own = {
      used: () => freehandUsed(ctx.state.draw),
      alpha: (c, a) => theme.alpha(c, a),
      // A short note over the chart: why a stroke was not put
      note: (chart, text) => {
        const cell = cellOf.get(chart);
        if (!cell?.box) return;
        let box = notes.get(cell);
        if (!box) notes.set(cell, (box = cell.box.appendChild(ui.el('div', 'fc-draw-shapes-note'))));
        box.textContent = text;
        box.hidden = false;
        clearTimeout(box.timer);
        box.timer = setTimeout(() => (box.hidden = true), 5000);
      },
      full: (used) => T('Freehand drawings are full: {used} of {max} points are taken. Delete old brush or highlighter strokes to draw more').replace('{used}', used).replace('{max}', FREEHAND_RULES.accountMax),
    };
    const attach = (cell) => {
      if (!cell?.chart) return;
      envs.set(cell.chart, own);
      cellOf.set(cell.chart, cell);
    };
    ctx.on('cell:create', attach);
    // The pack comes on demand, after the charts are there: they are ours too
    for (const cell of ctx.cells()) attach(cell);
    // A paste, a duplicate or ctx.addDrawings must not take the freehand strokes over the budget either
    ctx.filter('drawing:add', (list) => {
      const fits = fitBudget(list, own.used());
      if (fits.dropped) {
        const chart = ctx.active()?.chart;
        if (chart) own.note(chart, own.full(own.used()));
      }
      return fits.list;
    });
    const envOf = (chart) => envs.get(chart) || own;
    // The drawing's look: its color and settings (width, line) — the common settings of the core
    const lookOf = (chart, overlay) => (ctx.tools.look ? ctx.tools.look(chart, overlay) : { color: overlay?.styles?.line?.color || theme.color('--fc-accent', '#2962ff'), width: 1 });
    const lineColor = (chart, overlay) => lookOf(chart, overlay).color;

    const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };
    const line = (coordinates, styles) => ({ type: 'line', attrs: { coordinates }, ...(styles ? { styles } : {}) });
    const area = (coordinates) => ({ type: 'polygon', attrs: { coordinates }, styles: { style: 'stroke_fill' } });

    K.registerOverlay({
      name: 'ellipse', totalStep: 4, ...base,
      createPointFigures: ({ coordinates: c }) => (c.length < 2 ? [] : [area(ellipsePoints(c[0], c[1], c[2]))].filter((f) => f.attrs.coordinates.length)),
    });
    K.registerOverlay({
      name: 'rotatedRect', totalStep: 4, ...base,
      createPointFigures: ({ coordinates: c }) => {
        if (c.length < 2) return [];
        if (c.length < 3) return [line([c[0], c[1]])];
        const r = rotatedRect(c[0], c[1], c[2]);
        return r.length ? [area(r)] : [];
      },
    });
    K.registerOverlay({
      name: 'arcLine', totalStep: 4, ...base,
      createPointFigures: ({ coordinates: c }) => (c.length < 2 ? [] : [line(c.length < 3 ? [c[0], c[1]] : arcPoints(c[0], c[1], c[2]))]),
    });
    K.registerOverlay({
      name: 'curveLine', totalStep: 4, ...base,
      createPointFigures: ({ coordinates: c }) => (c.length < 2 ? [] : [line(c.length < 3 ? [c[0], c[1]] : curvePoints(c[0], c[1], c[2]))]),
    });
    K.registerOverlay({
      name: 'doubleCurve', totalStep: 5, ...base,
      createPointFigures: ({ coordinates: c }) => {
        const pts = doubleCurvePoints(c[0], c[1], c[2], c[3]);
        return pts.length > 1 ? [line(pts)] : [];
      },
    });
    // Polyline and path: the engine counts one step more than points; a double click (or Esc, below) ends earlier
    const snapClose = ({ chart, overlay }) => {
      // The point being placed snaps onto the first one when it is near: the polyline closes
      const pts = overlay.points;
      const last = pts.length - 1;
      if (overlay.name !== 'polyline' || last < 3 || !chart?.convertToPixel) return;
      try {
        const [a, b] = chart.convertToPixel([pts[0], pts[last]], { paneId: 'candle_pane' });
        if (okPt(a) && okPt(b) && dist(a, b) <= POLY_RULES.closePx) pts[last] = { ...pts[0] };
      } catch {
        // no coordinates — no snapping
      }
    };
    K.registerOverlay({
      name: 'polyline', totalStep: POLY_RULES.points + 1, ...base,
      onDrawing: snapClose,
      createPointFigures: ({ coordinates }) => {
        const { pts, closed } = polyShape(coordinates);
        if (pts.length < 2) return [];
        return [closed ? area(pts) : line(pts)];
      },
    });
    K.registerOverlay({
      name: 'pathLine', totalStep: POLY_RULES.points + 1, ...base,
      createPointFigures: ({ coordinates }) => {
        const pts = dedupe(coordinates);
        if (pts.length < 2) return [];
        const head = arrowHead(pts[pts.length - 2], pts[pts.length - 1]);
        return [line(pts), ...(head ? [line(head)] : [])];
      },
    });

    // Freehand: brush (the core's tool, the engine's template re-registered) and highlighter
    const freehand = (name, look) => ({
      name, totalStep: 2, drawingMode: 'continuous', needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
      onDrawStart: ({ chart, overlay, x, y }) => {
        const env = envOf(chart);
        const used = env.used();
        const left = FREEHAND_RULES.accountMax - used;
        if (left < 2) {
          env.note(chart, env.full(used));
          chart.removeOverlay?.({ id: overlay.id });
          return;
        }
        strokes.set(overlay, { kept: fin(x) && fin(y) ? [{ x, y }] : [], cap: Math.min(FREEHAND_RULES.strokeMax, left) });
      },
      onDrawing: ({ overlay, x, y }) => {
        const s = strokes.get(overlay);
        if (!s || !fin(x) || !fin(y)) return;
        const pts = overlay.points;
        // the engine has just pushed the point under the finger
        const p = { x, y };
        if (s.kept.length && dist(s.kept[s.kept.length - 1], p) < FREEHAND_RULES.stepPx) {
          if (pts.length > 1) pts.pop();
          return;
        }
        s.kept.push(p);
        if (s.kept.length !== pts.length) {
          // out of step (a point the engine dropped): start counting from what is there
          s.kept = s.kept.slice(-pts.length);
        }
        if (pts.length > s.cap) {
          const keep = fitStroke(s.kept, Math.max(2, Math.floor(s.cap * 0.75)));
          const nextPts = keep.map((i) => pts[i]);
          s.kept = keep.map((i) => s.kept[i]);
          pts.splice(0, pts.length, ...nextPts);
        }
      },
      createPointFigures: ({ chart, overlay, coordinates }) => {
        const pts = thinForDraw(coordinates);
        if (pts.length < 2) return [];
        return [line(pts, look(chart, overlay))];
      },
    });
    K.registerOverlay(freehand('brush', () => ({ smooth: true, lineCap: 'round', lineJoin: 'round' })));
    // the width setting (1–4) makes the stroke 12, 16, 20 or 24 px
    K.registerOverlay(freehand('highlighter', (chart, overlay) => {
      const look = lookOf(chart, overlay);
      return { size: HIGHLIGHTER.size + 4 * ((look.width || 1) - 1), color: envOf(chart).alpha(look.color, HIGHLIGHTER.alpha), style: 'solid', lineCap: 'round', lineJoin: 'round' };
    }));

    // Esc while a polyline or a path is being put ends it with the points placed so far
    ctx.on('key', (e, cell) => {
      if (e.key !== 'Escape' || !cell?.chart?.getOverlays) return;
      const o = cell.chart.getOverlays({ groupId: 'draw' }).find((x) => x.isDrawing?.() && (x.name === 'polyline' || x.name === 'pathLine'));
      if (!o) return;
      const placed = o.points.slice(0, Math.max(0, (o.currentStep ?? o.points.length) - 1)).filter((p) => fin(p?.timestamp) && fin(p?.value));
      e.preventDefault();
      ctx.setTool(null);
      if (placed.length >= 2) ctx.addDrawings(cell.st.ref, [{ n: o.name, p: placed.map((p) => [p.timestamp, p.value]) }]);
    });

    // The tools — from the pack's declaration, so the toolbar and the module agree
    const titles = { ellipse: T('Ellipse'), rotatedRect: T('Rotated rectangle'), polyline: T('Polyline'), pathLine: T('Path'), arcLine: T('Arc'), curveLine: T('Curve'), doubleCurve: T('Double curve'), highlighter: T('Highlighter') };
    const subs = { 'More shapes': T('More shapes'), 'Lines and curves': T('Lines and curves'), 'Freehand': T('Freehand') };
    for (const t of decl.tools) ctx.tools.add(t.group, { ...t, title: titles[t.name] || T(t.title), sub: subs[t.sub] || t.sub, icon: ui.icon(t.icon) });
  },
};
