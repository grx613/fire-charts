// Fire Charts feature: the Gann drawing tools — the Gann box, the Gann square,
// the fixed Gann square and the Gann fan. Ordinary drawings of the terminal
// (points dragged, color, lock, undo, saved with the symbol, a shared chart),
// drawn in the pixels of the price pane from the points of the drawing — none
// reads the bars, so bar replay has nothing to hide.
//
// Gann's angles are written "price × time": 2x1 — two units of price for one
// unit of time (steeper than 1x1), 1x2 — one unit of price for two of time.
// The unit is set by the drawing: the fan's second point is the end of 1x1,
// the square is five units by five.
//
// The geometry is a set of pure functions exported by name (tested by hand
// computation). Host options: createFireChart(el, { features: { gann: false } })
// — none of these tools (saved drawings stay in the state and are not drawn).
import strings from './gann.i18n.js';
import { fibChannelLabels, levelText } from './fibchannel.js';
import { rayToEdge, levelPalette, drawLook, label, band, fitRow } from './fibtools.js';
import decl, { GANN_DEFAULTS } from './gann.tools.js';

/** Names of the tools (as drawings are saved). */
export const GANN_TOOLS = Object.freeze({ box: 'gannBox', squareFixed: 'gannSquareFixed', square: 'gannSquare', fan: 'gannFan' });

/** Levels of the Gann box (shares of its height and width). */
export const GANN_BOX_LEVELS = Object.freeze([0, 0.25, 0.382, 0.5, 0.618, 0.75, 1]);
/** Angles of the Gann fan, [price, time], from the flattest to the steepest. */
export const GANN_FAN_ANGLES = Object.freeze([[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]].map((x) => Object.freeze(x)));
/** The Gann square: five units by five, the fans of its corner and the arcs "N×M" of radius sqrt(N^2 + M^2) units. */
export const GANN_SQUARE = Object.freeze({
  units: 5,
  fans: Object.freeze([[8, 1], [5, 1], [4, 1], [3, 1], [2, 1], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 8]].map((x) => Object.freeze(x))),
  arcs: Object.freeze([[1, 0], [1, 1], [1.5, 0], [2, 0], [2, 1], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1]].map((x) => Object.freeze(x))),
  arcSteps: 48,
});

/** Pixels at the top of the pane taken by the legend of the chart: labels of the fan stay below. */
const LEGEND_ROOM = 60;
const ok = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const two = (c) => Array.isArray(c) && c.length >= 2 && ok(c[0]) && ok(c[1]);
const fin = Number.isFinite;

/** An angle of the fan from its level — price per time: 2 → [2, 1], 0.25 → [1, 4]; nothing else — null. */
export function ratioAngle(v) {
  if (!(Number.isFinite(v) && v > 0)) return null;
  return v >= 1 ? [Number(v.toFixed(3)), 1] : [1, Number((1 / v).toFixed(3))];
}

/** The name of an angle: [2, 1] → "2x1". */
export const angleText = ([p, t]) => `${p}x${t}`;

/**
 * The Gann box a → b: horizontal price levels y = a.y + k × (b.y − a.y) and
 * vertical time levels x = a.x + k × (b.x − a.x), each across the box;
 * `reverse` counts from the other corner (k → 1 − k); `angles` — the two
 * diagonals of the box and the lines from each corner to the middle of the
 * far sides. Returns `{ price: [{ k, from, to }], time: [{ k, from, to }],
 * angles: [[from, to]] }`.
 */
export function gannBox(c, { price = GANN_BOX_LEVELS, time = GANN_BOX_LEVELS, reverse = false, angles = false } = {}) {
  const out = { price: [], time: [], angles: [] };
  if (!two(c)) return out;
  const [a, b] = c;
  const f = (k) => (reverse ? 1 - k : k);
  for (const k of price) {
    const y = a.y + f(k) * (b.y - a.y);
    out.price.push({ k, from: { x: a.x, y }, to: { x: b.x, y } });
  }
  for (const k of time) {
    const x = a.x + f(k) * (b.x - a.x);
    out.time.push({ k, from: { x, y: a.y }, to: { x, y: b.y } });
  }
  if (angles) {
    const A = { x: a.x, y: a.y };
    const B = { x: b.x, y: b.y };
    const C = { x: b.x, y: a.y };
    const D = { x: a.x, y: b.y };
    const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
    out.angles.push([A, B], [D, C], [A, mid(C, B)], [A, mid(D, B)], [D, mid(A, C)], [D, mid(C, B)]);
  }
  return out;
}

/**
 * The Gann fan from the first point `a`; the second sets the 1x1 angle: the
 * ray of [price, time] goes through (a.x + time × dx, a.y + price × dy) and on
 * to the edge of the pane. `reverse` mirrors the fan across the horizontal
 * through `a` (a rising fan falls, and back). Returns `[{ p, t, at, to }]` in
 * the order of the angles; nothing when the points coincide.
 */
export function gannFan(c, width, height, angles = GANN_FAN_ANGLES, reverse = false) {
  if (!two(c)) return [];
  const [a, b] = c;
  const dx = b.x - a.x;
  const dy = (reverse ? -1 : 1) * (b.y - a.y);
  if (!dx && !dy) return [];
  return angles.map(([p, t]) => {
    const at = { x: a.x + t * dx, y: a.y + p * dy };
    return { p, t, at, to: rayToEdge(a, at, width, height) };
  });
}

/**
 * The Gann square: the first point is its corner, the second the opposite
 * one, five units each way (u = (b − a) / 5; a rectangle on the screen when
 * the drawing is not square). Grid — lines at every unit; fans — rays from
 * the corner of [price, time] through a + (time × u.x, price × u.y) up to the
 * side of the square; arcs "N×M" — a quarter of the circle of radius sqrt(N^2 + M^2)
 * units around the corner (an ellipse on the screen when the units differ),
 * only its part inside the square, as runs of points. `reverse` puts the
 * corner of the fans and the arcs at the second point.
 * Returns `{ grid: [{ i, kind, from, to }], fans: [{ p, t, to }], arcs: [{ n, m, runs: [[{ x, y }]] }] }`.
 */
export function gannSquare(c, { fans = GANN_SQUARE.fans, arcs = GANN_SQUARE.arcs, reverse = false, steps = GANN_SQUARE.arcSteps } = {}) {
  const out = { grid: [], fans: [], arcs: [] };
  if (!two(c)) return out;
  const N = GANN_SQUARE.units;
  const [a, b] = reverse ? [c[1], c[0]] : c;
  const u = { x: (b.x - a.x) / N, y: (b.y - a.y) / N };
  for (let i = 0; i <= N; i++) {
    out.grid.push({ i, kind: 'time', from: { x: a.x + i * u.x, y: a.y }, to: { x: a.x + i * u.x, y: b.y } });
    out.grid.push({ i, kind: 'price', from: { x: a.x, y: a.y + i * u.y }, to: { x: b.x, y: a.y + i * u.y } });
  }
  if (!u.x && !u.y) return out;
  for (const [p, t] of fans) {
    // Up to the side of the square: the larger of price and time reaches N units
    const s = N / Math.max(p, t);
    out.fans.push({ p, t, to: { x: a.x + s * t * u.x, y: a.y + s * p * u.y } });
  }
  for (const [n, m] of arcs) {
    const R = Math.hypot(n, m);
    const runs = [];
    let run = null;
    for (let i = 0; i <= steps; i++) {
      const th = ((Math.PI / 2) * i) / steps;
      const tx = R * Math.cos(th);
      const py = R * Math.sin(th);
      if (tx <= N + 1e-9 && py <= N + 1e-9) {
        if (!run) runs.push((run = []));
        run.push({ x: a.x + tx * u.x, y: a.y + py * u.y });
      } else run = null;
    }
    out.arcs.push({ n, m, runs: runs.filter((r) => r.length > 1) });
  }
  return out;
}

/** The ratio kept by the fixed Gann square, from its text ("pb=0.25"): price per bar, or null. */
export function parseRatio(text) {
  const m = /(?:^|;)pb=([0-9.eE+-]+)(?:;|$)/.exec(typeof text === 'string' ? text : '');
  const v = m ? Number(m[1]) : NaN;
  return fin(v) && v > 0 ? v : null;
}

/** The text of a fixed Gann square with its ratio — other settings in the text are kept. */
export function withRatio(text, pb) {
  const rest = (typeof text === 'string' ? text : '').split(';').filter((x) => x && !x.startsWith('pb='));
  return [`pb=${Number(pb.toPrecision(8))}`, ...rest].join(';');
}

/**
 * Bar numbers of the points that have none: a drawing restored from the state
 * brings its points as [time, price] — the engine knows the bar number only of
 * the point being dragged. `indexAt(timestamp)` — the bar number of a time (the
 * chart's own conversion). Changes the points in place; a time it cannot place
 * leaves the point as it is.
 */
export function barsOfPoints(points, indexAt) {
  if (!Array.isArray(points) || typeof indexAt !== 'function') return;
  for (const p of points) {
    if (!p || fin(p.dataIndex) || !fin(p.timestamp)) continue;
    const i = indexAt(p.timestamp);
    if (fin(i)) p.dataIndex = Math.round(i);
  }
}

/**
 * The fixed Gann square keeps its ratio: the second point follows the first
 * so that the price side is `pb` × the bars of the time side, on the side
 * where the user put it (below when the two prices are equal). The point
 * being dragged (`lead`: 0 or 1) sets the bars; with the first point dragged
 * the second one stays at its time and its price follows, so the square
 * changes size and keeps the ratio. Changes the points in place; points
 * without a bar number or a price are left alone (barsOfPoints fills the bar
 * numbers of points restored from the state, which come with a time only).
 */
export function fixSquare(points, pb, lead = 1) {
  if (!Array.isArray(points) || points.length < 2 || !(pb > 0)) return;
  const [p, q] = points;
  if (![p?.value, q?.value, p?.dataIndex, q?.dataIndex].every(fin)) return;
  const bars = Math.abs(q.dataIndex - p.dataIndex);
  const sign = q.value > p.value ? 1 : q.value < p.value ? -1 : lead === 0 ? 1 : -1;
  q.value = p.value + sign * pb * bars;
}

/**
 * Price per bar that makes a square on the screen: `pxPerBar` — the width of a
 * bar, `pricePerPx` — the price of a pixel of height. Garbage — null.
 */
export function screenRatio(pxPerBar, pricePerPx) {
  const v = Math.abs(pxPerBar * pricePerPx);
  return fin(v) && v > 0 ? v : null;
}


export default {
  name: 'gann',
  strings,
  tools: decl.tools.map((t) => t.name),
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    let pal = null;
    const palette = () => (pal ||= levelPalette(theme));
    ctx.on('cell:look', () => (pal = null));
    ctx.on('theme', () => (pal = null));
    const modeOf = (bounding) => fibChannelLabels(bounding?.width ?? 0, bounding?.height ?? 0);
    const bgOf = Object.fromEntries(decl.tools.map((t) => [t.name, t.bgDefault ?? 0]));
    const look = (chart, overlay, name) => drawLook(ctx.tools.look?.(chart, overlay), palette(), GANN_DEFAULTS[name] || [], theme.alpha, bgOf[name]);
    let lk = null;
    // A line with the width and the dash of the settings of the drawing being drawn (lk)
    const line = (coordinates, color, extra = {}) => ({ type: 'line', attrs: { coordinates }, styles: lk ? lk.stroke(color, extra) : { color, ...extra } });
    const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };
    const numText = (v, d) => {
      try {
        return Number(v).toLocaleString(ctx.lang || 'en', { minimumFractionDigits: d, maximumFractionDigits: d });
      } catch {
        return Number(v).toFixed(d);
      }
    };

    // ------------------------------------------------------------ the Gann box
    K.registerOverlay({
      ...base,
      name: GANN_TOOLS.box,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        lk = look(chart, overlay, GANN_TOOLS.box);
        const box = gannBox(c, { price: lk.ks, time: lk.ks, reverse: lk.reverse });
        const out = [];
        box.price.forEach((l, i) => {
          const q = box.price[i + 1];
          const f = q && lk.fill(l.k, i);
          if (f) out.push(band([l.from, l.to, q.to, q.from], f));
        });
        box.price.forEach((l, i) => out.push(line([l.from, l.to], lk.color(l.k, i))));
        box.time.forEach((l, i) => out.push(line([l.from, l.to], lk.color(l.k, i))));
        for (const sd of box.angles) out.push(line(sd, lk.base, { style: 'dashed' }));
        const mode = modeOf(bounding);
        if (mode !== 'none' && lk.labels) {
          const left = Math.min(c[0].x, c[1].x);
          const right = Math.max(c[0].x, c[1].x);
          const top = Math.min(c[0].y, c[1].y);
          const bottom = Math.max(c[0].y, c[1].y);
          box.price.forEach((l, i) => {
            out.push(label(left - 4, l.from.y, levelText(l.k), lk.color(l.k, i), 'right', 'middle'));
            if (mode === 'full') out.push(label(right + 4, l.from.y, levelText(l.k), lk.color(l.k, i), 'left', 'middle'));
          });
          // Time levels under the box; above it too on a large pane. Labels that would run into each other give way
          const row = fitRow(box.time.map((l, i) => ({ x: l.from.x, text: levelText(l.k), color: lk.color(l.k, i) })), true);
          for (const it of row) {
            out.push(label(it.x, bottom + 3, it.text, it.color, 'center', 'top'));
            if (mode === 'full') out.push(label(it.x, top - 3, it.text, it.color, 'center', 'bottom'));
          }
        }
        return out;
      },
    });

    // ------------------------------------------------------------ the Gann fan
    K.registerOverlay({
      ...base,
      name: GANN_TOOLS.fan,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        lk = look(chart, overlay, GANN_TOOLS.fan);
        // The levels are the angles as price per time, sorted from the flattest; "Reverse" mirrors the fan across the horizontal
        const angles = [...new Set(lk.ks)].sort((p, q) => p - q).map((v) => ({ v, a: ratioAngle(v) })).filter((x) => x.a);
        const fan = gannFan(c, bounding?.width ?? 0, bounding?.height ?? 0, angles.map((x) => x.a), lk.reverse).map((r, i) => ({ ...r, v: angles[i].v }));
        const out = [];
        // 1x1 — muted, like the levels 0 and 1 of the Fibonacci tools
        const kOf = (r) => (r.v === 1 ? 1 : r.v);
        fan.forEach((r, i) => {
          const q = fan[i + 1];
          const f = q && lk.fill(kOf(r), i);
          if (f) out.push(band([c[0], r.to, q.to], f));
        });
        fan.forEach((r, i) => out.push(line([c[0], r.to], lk.color(kOf(r), i))));
        if (modeOf(bounding) !== 'none' && lk.labels) {
          // At the end of the ray inside the pane, pulled back a little from the edge
          fan.forEach((r, i) => {
            const dx = r.to.x - c[0].x;
            const dy = r.to.y - c[0].y;
            const len = Math.hypot(dx, dy) || 1;
            let back = Math.min(36, len / 2);
            // A ray that leaves through the top: its label goes down the ray below the legend of the chart
            if (r.to.y < LEGEND_ROOM && dy < 0) back = Math.min(len / 2, Math.max(back, ((LEGEND_ROOM - r.to.y) / -dy) * len));
            out.push(label(r.to.x - (dx / len) * back, r.to.y - (dy / len) * back - 2, angleText([r.p, r.t]), lk.color(kOf(r), i), 'center', 'bottom'));
          });
        }
        return out;
      },
    });

    // ------------------------------------------------------------ the Gann squares
    const squareFigures = ({ chart, coordinates: c, overlay, bounding, xAxis }) => {
      if (!two(c)) return [];
      lk = look(chart, overlay, overlay?.name);
      const sq = gannSquare(c);
      const muted = lk.base;
      const out = [];
      // The square itself is filled faintly: the grid and the arcs read better on it
      const sf = !lk.fill(null, 0) ? null : lk.s.f || lk.s.a !== undefined ? lk.fill(null, 0) : theme.alpha(lk.own || lk.pal.accent, 0.05);
      if (sf) out.push(band([c[0], { x: c[1].x, y: c[0].y }, c[1], { x: c[0].x, y: c[1].y }], sf));
      for (const g of sq.grid) out.push({ type: 'line', attrs: { coordinates: [g.from, g.to] }, styles: { color: g.i === 0 || g.i === GANN_SQUARE.units ? muted : theme.alpha(muted, 0.5) } });
      sq.fans.forEach((f, i) => out.push(line([sq.grid[0].from, f.to], lk.color(f.p === f.t ? 1 : null, i + 1))));
      sq.arcs.forEach((a, i) => {
        for (const run of a.runs) out.push({ type: 'line', attrs: { coordinates: run }, styles: { color: theme.alpha(lk.color(null, i + 2), 0.85), style: 'dashed' } });
      });
      // Ranges and the ratio at the far corner: price range · bars · price per bar
      if (modeOf(bounding) === 'full' && lk.labels) {
        const p = overlay?.points || [];
        const d = fin(p[0]?.value) && fin(p[1]?.value) ? Math.abs(p[1].value - p[0].value) : null;
        let bars = fin(p[0]?.dataIndex) && fin(p[1]?.dataIndex) ? Math.abs(p[1].dataIndex - p[0].dataIndex) : null;
        if (bars === null && xAxis?.convertFromPixel) bars = Math.abs(Math.round(xAxis.convertFromPixel(c[1].x)) - Math.round(xAxis.convertFromPixel(c[0].x)));
        if (d !== null && bars !== null) {
          const prec = chart?.getSymbol?.()?.pricePrecision ?? 2;
          const ratio = bars ? numText(d / bars, Math.min(8, prec + 2)) : '—';
          const text = `${numText(d, prec)} · ${bars} ${T('bars')} · ${ratio} ${T('per bar')}`;
          const below = c[1].y >= c[0].y;
          out.push(label(c[1].x, c[1].y + (below ? 4 : -4), text, lk.base, c[1].x >= c[0].x ? 'right' : 'left', below ? 'top' : 'bottom'));
        }
      }
      return out;
    };
    K.registerOverlay({ ...base, name: GANN_TOOLS.square, totalStep: 3, createPointFigures: squareFigures });

    // The fixed square keeps the price per bar it got when it was drawn (square on the screen then), in its text
    const pxPerBar = (chart, p) => {
      const x0 = chart.convertToPixel?.({ dataIndex: p.dataIndex }, { paneId: 'candle_pane' })?.x;
      const x1 = chart.convertToPixel?.({ dataIndex: p.dataIndex + 1 }, { paneId: 'candle_pane' })?.x;
      return fin(x0) && fin(x1) ? Math.abs(x1 - x0) : null;
    };
    const pricePerPx = (chart, p) => {
      const y = chart.convertToPixel?.({ value: p.value }, { paneId: 'candle_pane' })?.y;
      const v = fin(y) ? chart.convertFromPixel?.({ y: y + 100 }, { paneId: 'candle_pane' })?.value : null;
      return fin(v) ? Math.abs(p.value - v) / 100 : null;
    };
    K.registerOverlay({
      ...base,
      name: GANN_TOOLS.squareFixed,
      totalStep: 3,
      createPointFigures: squareFigures,
      onDrawing: ({ chart, overlay }) => {
        const [p, q] = overlay.points || [];
        if (!p || !q || !fin(p.dataIndex)) return;
        let pb = parseRatio(overlay.extendData);
        if (!pb) {
          pb = screenRatio(pxPerBar(chart, p), pricePerPx(chart, p));
          if (!pb) return;
          overlay.extendData = withRatio(overlay.extendData, pb);
        }
        fixSquare(overlay.points, pb, 1);
      },
      // The engine calls it with the overlay as `this` (also once when a saved drawing is restored)
      performEventPressedMove({ points, performPointIndex }) {
        if (this) this.fcLead = performPointIndex;
        fixSquare(points, parseRatio(this?.extendData), performPointIndex);
      },
      // Right after the engine moved a point: a restored drawing has bar numbers only at the moved
      // point — the other one gets its number from its time, and the ratio is kept from the first drag
      onPressedMoving: ({ chart, overlay }) => {
        const pts = overlay?.points;
        const pb = parseRatio(overlay?.extendData);
        if (!pb || !Array.isArray(pts)) return;
        barsOfPoints(pts, (timestamp) => {
          const x = chart?.convertToPixel?.({ timestamp }, { paneId: 'candle_pane' })?.x;
          return fin(x) ? chart?.convertFromPixel?.({ x }, { paneId: 'candle_pane' })?.dataIndex : null;
        });
        fixSquare(pts, pb, overlay.fcLead ?? 1);
      },
    });

    // The same tools as the declaration (gann.tools.js) says, with the same fields
    for (const t of decl.tools) ctx.tools.add(t.group, { name: t.name, title: T(t.title), icon: ui.icon(t.icon), settings: t.settings, ...(t.levels ? { levels: t.levels } : {}), ...(t.bgDefault !== undefined ? { bgDefault: t.bgDefault } : {}) });
  },
};
