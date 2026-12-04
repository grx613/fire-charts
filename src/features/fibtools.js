// Fire Charts feature: the Fibonacci drawing tools beyond the retracement, the
// extension and the channel — time zones, trend-based time, the speed
// resistance fan and arcs, circles, the spiral and the wedge. Each is an
// ordinary drawing of the terminal: points dragged, color, lock, undo, saved
// with the symbol, a shared chart.
//
// Every tool is drawn in the pixels of the price pane from the points of the
// drawing — none reads the bars, so bar replay has nothing to hide (a time
// zone to the right of the replayed bar is a line the user drew there). The
// geometry is a set of pure functions exported by name (tested by hand
// computation); the figures of the engine are built from them in setup.
// Round figures (arcs, circles, the wedge, the spiral) are round on the
// screen: their radius is the distance between the points in pixels, so an
// arc of level k crosses the trend line at k of its length whatever the zoom.
//
// Labels give way on small panes as the Fibonacci channel's do
// (fibChannelLabels: full → short → none on layouts of 6–16 charts).
// Host options: createFireChart(el, { features: { fibtools: false } }) — none
// of these tools (saved drawings stay in the state and are not drawn).
import strings from './fibtools.i18n.js';
import decl, { FIB_TOOL_DEFAULTS } from './fibtools.tools.js';
import { fibChannelLabels, levelText, thinLabels } from './fibchannel.js';

/** Names of the tools (as drawings are saved). */
export const FIB_TOOLS = Object.freeze({
  timeZone: 'fibTimeZone',
  trendTime: 'fibTrendTime',
  speedFan: 'fibSpeedFan',
  speedArcs: 'fibSpeedArcs',
  circles: 'fibCircles',
  spiral: 'fibSpiral',
  wedge: 'fibWedge',
});

/** Default levels of each tool. Time zones — the Fibonacci numbers, in widths of the first zone. */
export const FIB_TOOL_LEVELS = Object.freeze({
  timeZone: Object.freeze([0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]),
  trendTime: Object.freeze([0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618, 3, 3.618, 4.236]),
  speedFan: Object.freeze([0, 0.25, 0.382, 0.5, 0.618, 0.75, 1]),
  speedArcs: Object.freeze([0.236, 0.382, 0.5, 0.618, 0.786, 1]),
  circles: Object.freeze([0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236]),
  wedge: Object.freeze([0.236, 0.382, 0.5, 0.618, 0.786, 1]),
});

/** The golden ratio: the spiral grows by it every quarter turn. */
export const PHI = (1 + Math.sqrt(5)) / 2;

/** Points of a curve (the spiral, an arc made of segments): at most so many per figure. */
export const FIB_TOOL_RULES = Object.freeze({ spiralStep: Math.PI / 24, spiralMax: 480, minR: 0.5, arcSteps: 48 });

const ok = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const two = (c) => Array.isArray(c) && c.length >= 2 && ok(c[0]) && ok(c[1]);
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * The point where a ray from `a` through `b` leaves the pane `width` × `height`
 * — never nearer than `b` itself (a point outside the pane is kept). A ray of
 * zero length — `b`.
 */
export function rayToEdge(a, b, width, height) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (!dx && !dy) return { x: b.x, y: b.y };
  const ts = [];
  if (dx > 0) ts.push((width - a.x) / dx);
  if (dx < 0) ts.push(-a.x / dx);
  if (dy > 0) ts.push((height - a.y) / dy);
  if (dy < 0) ts.push(-a.y / dy);
  const t = Math.max(1, Math.min(...ts));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * Fibonacci time zones: vertical lines at x0 + k × (x1 − x0) for every level
 * k (the first two points set the width of zone 1). Lines off the pane
 * (further than a pixel) are left out; a zero width — the line 0 only.
 * `reverse` counts the zones from the second point back past the first:
 * x1 + k × (x0 − x1). Returns `[{ k, x }]` in the order of the levels.
 */
export function timeZoneLines(c, width, levels = FIB_TOOL_LEVELS.timeZone, reverse = false) {
  if (!two(c)) return [];
  const [from, to] = reverse ? [c[1], c[0]] : c;
  const unit = to.x - from.x;
  const ks = unit ? levels : levels.filter((k) => k === 0);
  return ks.map((k) => ({ k, x: from.x + k * unit })).filter((l) => l.x >= -1 && l.x <= width + 1);
}

/**
 * Trend-based Fibonacci time: the trend from the first point to the second
 * sets the length, the third point — where it is counted from: lines at
 * x2 + k × (x1 − x0). Fewer than three points — none (the trend line is drawn
 * by itself). `reverse` counts back in time from the third point:
 * x2 − k × (x1 − x0). Returns `[{ k, x }]`, lines off the pane left out.
 */
export function trendTimeLines(c, width, levels = FIB_TOOL_LEVELS.trendTime, reverse = false) {
  if (!two(c) || !ok(c[2])) return [];
  const unit = (reverse ? -1 : 1) * (c[1].x - c[0].x);
  const ks = unit ? levels : levels.filter((k) => k === 0);
  return ks.map((k) => ({ k, x: c[2].x + k * unit })).filter((l) => l.x >= -1 && l.x <= width + 1);
}

/**
 * The speed resistance fan from the first point `a` over the box a → b.
 * Price rays go from `a` through (b.x, a.y + k × (b.y − a.y)) — level 1 is the
 * trend line itself, level 0 the horizontal through `a`; time rays go through
 * (a.x + k × (b.x − a.x), b.y) — level 0 is the vertical through `a`. `reverse`
 * counts the levels from the other side of the box (k → 1 − k). Rays run to
 * the edge of the pane; the grid is the same levels as lines inside the box.
 * Returns `{ price: [{ k, to, at }], time: [{ k, to, at }], grid: [{ k, kind,
 * from, to }] }` — `at` is where the ray crosses the edge of the box (its
 * label stands there).
 */
export function speedFan(c, width, height, { price = FIB_TOOL_LEVELS.speedFan, time = FIB_TOOL_LEVELS.speedFan, reverse = false } = {}) {
  const out = { price: [], time: [], grid: [] };
  if (!two(c)) return out;
  const [a, b] = c;
  const f = (k) => (reverse ? 1 - k : k);
  for (const k of price) {
    const at = { x: b.x, y: a.y + f(k) * (b.y - a.y) };
    if (at.x === a.x && at.y === a.y) continue;
    out.price.push({ k, at, to: rayToEdge(a, at, width, height) });
    out.grid.push({ k, kind: 'price', from: { x: a.x, y: at.y }, to: { x: b.x, y: at.y } });
  }
  for (const k of time) {
    const at = { x: a.x + f(k) * (b.x - a.x), y: b.y };
    if (at.x === a.x && at.y === a.y) continue;
    out.time.push({ k, at, to: rayToEdge(a, at, width, height) });
    out.grid.push({ k, kind: 'time', from: { x: at.x, y: a.y }, to: { x: at.x, y: b.y } });
  }
  return out;
}

/**
 * Speed resistance arcs: half circles around the first point `a` (the second
 * one with `reverse` — the classic arcs around the end of the move) with the
 * radius k × |ab| (in pixels) on the side of the second point — above it when
 * `b` is higher on the screen, below when lower; `full` — whole circles. The
 * arc of level k crosses the trend line at k of its length (`cross`).
 * Returns `[{ k, x, y, r, startAngle, endAngle, cross }]` (angles of the
 * canvas: y goes down, an arc runs clockwise from start to end).
 */
export function speedArcs(c, levels = FIB_TOOL_LEVELS.speedArcs, full = false, reverse = false) {
  if (!two(c)) return [];
  const [a, b] = reverse ? [c[1], c[0]] : c;
  const len = dist(a, b);
  if (!len) return [];
  // Above on the screen — the upper half: the canvas angles pi…2pi; below — 0…pi
  const [s, e] = full ? [0, 2 * Math.PI] : b.y <= a.y ? [Math.PI, 2 * Math.PI] : [0, Math.PI];
  return levels.map((k) => ({ k, x: a.x, y: a.y, r: k * len, startAngle: s, endAngle: e, cross: { x: a.x + k * (b.x - a.x), y: a.y + k * (b.y - a.y) } }));
}

/**
 * Fibonacci circles: concentric circles around the middle of the trend line
 * a → b with the radius k × |ab| / 2 — the circle of level 1 goes through both
 * points. Returns `[{ k, x, y, r }]`.
 */
export function fibCircles(c, levels = FIB_TOOL_LEVELS.circles) {
  if (!two(c)) return [];
  const [a, b] = c;
  const half = dist(a, b) / 2;
  if (!half) return [];
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return levels.map((k) => ({ k, x: m.x, y: m.y, r: k * half }));
}

/**
 * The golden spiral: centre — the first point, the second sets the radius and
 * the direction where the curve passes it. The radius grows phi times every
 * quarter turn: r(th) = r0 × phi^((th − th0) / (pi/2)), clockwise on the screen by
 * default, `ccw` — the other way. Sampled from a radius of half a pixel out to
 * the farthest corner of the pane (`width` × `height`), at most
 * FIB_TOOL_RULES.spiralMax points. Returns the points `[{ x, y }]`.
 */
export function spiralPoints(c, width, height, ccw = false, rules = FIB_TOOL_RULES) {
  if (!two(c)) return [];
  const [a, b] = c;
  const r0 = dist(a, b);
  if (!r0) return [];
  const th0 = Math.atan2(b.y - a.y, b.x - a.x);
  const far = Math.max(...[[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => Math.hypot(x - a.x, y - a.y)), r0);
  // th − th0 for a radius r: (pi/2) × log_phi(r / r0)
  const turn = (r) => (Math.PI / 2) * (Math.log(r / r0) / Math.log(PHI));
  const from = turn(Math.min(rules.minR, r0));
  const to = turn(far);
  const step = Math.max(rules.spiralStep, (to - from) / rules.spiralMax);
  const dir = ccw ? -1 : 1;
  const out = [];
  for (let t = from; t < to + step; t += step) {
    const u = Math.min(t, to);
    const r = r0 * PHI ** (u / (Math.PI / 2));
    out.push({ x: a.x + r * Math.cos(th0 + dir * u), y: a.y + r * Math.sin(th0 + dir * u) });
    if (u === to) break;
  }
  return out;
}

/**
 * The Fibonacci wedge: the apex — the first point, the second sets the radius
 * of level 1 and one side, the third — the other side (its distance does not
 * matter). Arcs of radius k × |ab| between the sides, over the smaller angle.
 * Returns `{ sides: [[from, to], [from, to]], arcs: [{ k, x, y, r,
 * startAngle, endAngle }] }`; with two points — one side and no arcs.
 */
export function wedgeArcs(c, levels = FIB_TOOL_LEVELS.wedge) {
  const out = { sides: [], arcs: [] };
  if (!two(c)) return out;
  const [a, b] = c;
  const r1 = dist(a, b);
  if (!r1) return out;
  const al = Math.atan2(b.y - a.y, b.x - a.x);
  const reach = r1 * Math.max(1, ...levels);
  const sideTo = (ang) => ({ x: a.x + reach * Math.cos(ang), y: a.y + reach * Math.sin(ang) });
  out.sides.push([{ x: a.x, y: a.y }, sideTo(al)]);
  if (!ok(c[2]) || (c[2].x === a.x && c[2].y === a.y)) return out;
  const be = Math.atan2(c[2].y - a.y, c[2].x - a.x);
  out.sides.push([{ x: a.x, y: a.y }, sideTo(be)]);
  // The smaller of the two angles: d in (−pi, pi]; the canvas draws clockwise from start to end
  let d = be - al;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  const [s, e] = d >= 0 ? [al, al + d] : [be, be - d];
  for (const k of levels) out.arcs.push({ k, x: a.x, y: a.y, r: k * r1, startAngle: s, endAngle: e });
  return out;
}

/** Points of an arc (for a filled band between two arcs): `steps` segments from start to end. */
export function arcPath(arc, steps = FIB_TOOL_RULES.arcSteps) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const t = arc.startAngle + ((arc.endAngle - arc.startAngle) * i) / steps;
    out.push({ x: arc.x + arc.r * Math.cos(t), y: arc.y + arc.r * Math.sin(t) });
  }
  return out;
}

/**
 * Colors of the levels: the n-th level of a tool takes the n-th color of the
 * palette, round and round (0 and 1 — the muted one, as in the Fibonacci
 * channel); a color the user chose paints everything.
 */
export function levelPalette(theme) {
  const muted = theme.color('--fc-muted', '#8b949e');
  return {
    muted,
    accent: theme.color('--fc-accent', '#2f81f7'),
    list: [theme.color('--fc-down', '#f85149'), '#f5a524', theme.color('--fc-up', '#3fb950'), '#19c3c0', theme.color('--fc-accent', '#2f81f7'), '#a371f7', '#e5488d'],
  };
}

/** The color of level k (its place `i` among the levels) — the user's, muted for 0 and 1, else round the palette. */
export function levelColor(pal, k, i, own) {
  if (own) return own;
  if (k === 0 || k === 1) return pal.muted;
  return pal.list[i % pal.list.length];
}

/**
 * How a template paints a drawing: `got` — what ctx.tools.look gave (`s` —
 * the settings, `color` — the drawing's color or the theme color, `width`,
 * `dash`), `pal` — levelPalette, `defaults` — the tool's levels. Returns the
 * shown levels (`ks`, numbers, in the order of the list — `rv` is not applied:
 * each tool turns itself over in its own way), `reverse`, whether labels and
 * fills are on, and painters: `color(k, i)` — a level's own color from the
 * list, else the drawing's color, else the palette; `stroke(col)` — engine
 * styles of a line with the width and the dash of the settings; `fill(k, i)` —
 * the color of a band (the fill color and opacity of the settings), or null
 * when the fill is off.
 */
export function drawLook(got, pal, defaults = [], alpha = (c, a) => c, bgDefault = 0) {
  const s = got?.s || {};
  const own = typeof got?.color === 'string' && got.color && got.color !== pal.accent ? got.color : null;
  const list = (Array.isArray(s.lv) ? s.lv : defaults).filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && x[2] !== 0);
  const ks = list.map((x) => x[0]);
  const mine = new Map(list.map((x) => [x[0], x[1] || '']));
  const width = got?.width || 1;
  const dash = Array.isArray(got?.dash) ? got.dash : [];
  const color = (k, i) => mine.get(k) || levelColor(pal, k, i, own);
  return {
    s,
    own,
    pal,
    ks,
    reverse: s.rv === 1,
    labels: s.lb !== 0,
    base: own || pal.muted,
    color,
    stroke: (col, extra = {}) => ({ color: col, size: width, ...(dash.length ? { style: 'dashed', dashedValue: dash } : {}), ...extra }),
    fill: (k, i) => {
      // The fill is on when the drawing says so (s.bg) or, unset, by the tool's own default (bgDefault, as the settings window shows it)
      if ((s.bg ?? bgDefault) !== 1) return null;
      if (s.f) return alpha(s.f, (s.a ?? 10) / 100);
      const a = s.a !== undefined ? s.a / 100 : own ? (i % 2 ? 0.1 : 0.05) : 0.1;
      return alpha(color(k, i), a);
    },
  };
}

/**
 * Labels along a row that fit: `items` — `{ x, text }` (x — where the text
 * starts, or its middle with `center`), kept from left to right while a text
 * of ~6.5 pixels a character does not run into the one kept before it.
 * Returns the kept items in their order.
 */
export function fitRow(items, center = false, gap = 4) {
  const wOf = (t) => String(t).length * 6.5;
  const kept = [];
  let end = -Infinity;
  for (const it of [...items].sort((p, q) => p.x - q.x)) {
    const w = wOf(it.text);
    const from = center ? it.x - w / 2 : it.x;
    if (from < end + gap) continue;
    kept.push(it);
    end = from + w;
  }
  return kept;
}

/** A text figure of a label: no box, size 11. */
export const label = (x, y, text, color, align = 'left', baseline = 'bottom') => ({
  type: 'text',
  attrs: { x, y, text, align, baseline },
  styles: { color, size: 11, backgroundColor: 'transparent', borderColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
});

/** A filled band that clicks go through. */
export const band = (coordinates, color) => ({ type: 'polygon', attrs: { coordinates }, styles: { style: 'fill', color } });

export default {
  name: 'fibtools',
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
    const look = (chart, overlay, name) => drawLook(ctx.tools.look?.(chart, overlay), palette(), FIB_TOOL_DEFAULTS[name] || [], theme.alpha, bgOf[name]);
    const line = (coordinates, lk, col, extra) => ({ type: 'line', attrs: { coordinates }, styles: lk.stroke(col, extra) });
    // The trend line of a tool: thin and dashed whatever the settings — it is the frame, not a level
    const trend = (coordinates, lk) => ({ type: 'line', attrs: { coordinates }, styles: { style: 'dashed', color: lk.base } });
    const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };

    // Time zones and trend-based time: vertical lines, faint bands between them, the level at the bottom
    const verticals = (list, height, lk, mode) => {
      const out = [];
      list.forEach((l, i) => {
        const next = list[i + 1];
        const f = next && lk.fill(l.k, i);
        if (f) out.push(band([{ x: l.x, y: 0 }, { x: next.x, y: 0 }, { x: next.x, y: height }, { x: l.x, y: height }], lk.s.a === undefined && !lk.s.f ? theme.alpha(lk.color(l.k, i), 0.05) : f));
      });
      list.forEach((l, i) => out.push(line([{ x: l.x, y: 0 }, { x: l.x, y: height }], lk, lk.color(l.k, i))));
      if (mode !== 'none' && lk.labels) {
        // Labels that would run into each other give way: the time zones crowd on the left
        const row = fitRow(list.map((l, i) => ({ x: l.x + 3, text: levelText(l.k), color: lk.color(l.k, i) })));
        for (const it of row) out.push(label(it.x, height - 4, it.text, it.color));
      }
      return out;
    };
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.timeZone,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.timeZone);
        const list = timeZoneLines(c, bounding?.width ?? 0, lk.ks, lk.reverse);
        return [trend([c[0], c[1]], lk), ...verticals(list, bounding?.height ?? 0, lk, modeOf(bounding))];
      },
    });
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.trendTime,
      totalStep: 4,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.trendTime);
        return [trend(c.slice(0, 3), lk), ...verticals(trendTimeLines(c, bounding?.width ?? 0, lk.ks, lk.reverse), bounding?.height ?? 0, lk, modeOf(bounding))];
      },
    });

    // Speed resistance fan: the box grid, price rays (labels at the right edge of the box), time rays (labels at its far side)
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.speedFan,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.speedFan);
        const w = bounding?.width ?? 0;
        const h = bounding?.height ?? 0;
        const fan = speedFan(c, w, h, { price: lk.ks, time: lk.ks, reverse: lk.reverse });
        const out = [];
        fan.price.forEach((r, i) => {
          const q = fan.price[i + 1];
          const f = q && lk.fill(r.k, i);
          if (f) out.push(band([c[0], r.to, q.to], f));
        });
        for (const g of fan.grid) out.push({ type: 'line', attrs: { coordinates: [g.from, g.to] }, styles: { color: theme.alpha(lk.base, 0.45) } });
        fan.price.forEach((r, i) => out.push(line([c[0], r.to], lk, lk.color(r.k, i))));
        fan.time.forEach((r, i) => out.push(line([c[0], r.to], lk, lk.color(r.k, i))));
        const mode = modeOf(bounding);
        if (mode !== 'none' && lk.labels) {
          const right = c[1].x >= c[0].x;
          fan.price.forEach((r, i) => out.push(label(r.at.x + (right ? 4 : -4), r.at.y, levelText(r.k), lk.color(r.k, i), right ? 'left' : 'right', 'middle')));
          const below = c[1].y >= c[0].y;
          if (mode === 'full') {
            const row = fitRow(fan.time.map((r, i) => ({ x: r.at.x, y: r.at.y, text: levelText(r.k), color: lk.color(r.k, i) })), true);
            for (const it of row) out.push(label(it.x, it.y + (below ? 4 : -4), it.text, it.color, 'center', below ? 'top' : 'bottom'));
          }
        }
        return out;
      },
    });

    // Arcs, circles, the wedge: round figures, the level on the trend line
    const arcFig = (a, lk, col) => ({ type: 'arc', attrs: a, styles: lk.stroke(col) });
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.speedArcs,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.speedArcs);
        const arcs = speedArcs(c, lk.ks, false, lk.reverse);
        const out = [trend([c[0], c[1]], lk)];
        arcs.forEach((a, i) => {
          const q = arcs[i + 1];
          const f = q && lk.fill(a.k, i);
          if (f) out.push(band([...arcPath(a), ...arcPath(q).reverse()], f));
        });
        arcs.forEach((a, i) => out.push(arcFig(a, lk, lk.color(a.k, i))));
        // Labels closer than a line of text along the trend give way (thinLabels: 0 and 1 first, then from the middle)
        if (modeOf(bounding) !== 'none' && lk.labels) {
          const keep = new Set(thinLabels(arcs.map((a) => ({ k: a.k, y: a.r }))).map((x) => x.k));
          arcs.forEach((a, i) => keep.has(a.k) && out.push(label(a.cross.x + 4, a.cross.y, levelText(a.k), lk.color(a.k, i), 'left', 'middle')));
        }
        return out;
      },
    });
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.circles,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.circles);
        // "Reverse" — the levels counted from the other end (1 − k), as the core turns levels over
        const ks = lk.reverse ? lk.ks.map((k) => Math.round((1 - k) * 1e6) / 1e6).filter((k) => k > 0) : lk.ks;
        const list = fibCircles(c, ks);
        const out = [trend([c[0], c[1]], lk)];
        // Rings, not discs: a click inside a circle goes to the chart, only its line takes it
        list.forEach((o, i) => out.push(arcFig({ ...o, startAngle: 0, endAngle: 2 * Math.PI }, lk, lk.color(o.k, i))));
        if (modeOf(bounding) !== 'none' && lk.labels) {
          const keep = new Set(thinLabels(list.map((o) => ({ k: o.k, y: o.r }))).map((x) => x.k));
          list.forEach((o, i) => keep.has(o.k) && out.push(label(o.x, o.y - o.r - 2, levelText(o.k), lk.color(o.k, i), 'center', 'bottom')));
        }
        return out;
      },
    });
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.spiral,
      totalStep: 3,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.spiral);
        const pts = spiralPoints(c, bounding?.width ?? 0, bounding?.height ?? 0);
        return [trend([c[0], c[1]], lk), ...(pts.length > 1 ? [line(pts, lk, lk.own || palette().accent)] : [])];
      },
    });
    K.registerOverlay({
      ...base,
      name: FIB_TOOLS.wedge,
      totalStep: 4,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (!two(c)) return [];
        const lk = look(chart, overlay, FIB_TOOLS.wedge);
        const ks = lk.reverse ? lk.ks.map((k) => Math.round((1 - k) * 1e6) / 1e6).filter((k) => k > 0) : lk.ks;
        const wg = wedgeArcs(c, ks);
        const out = [];
        wg.arcs.forEach((a, i) => {
          const q = wg.arcs[i + 1];
          const f = q && lk.fill(a.k, i);
          if (f) out.push(band([...arcPath(a), ...arcPath(q).reverse()], f));
        });
        for (const sd of wg.sides) out.push(line(sd, lk, lk.base));
        wg.arcs.forEach((a, i) => out.push(arcFig(a, lk, lk.color(a.k, i))));
        if (modeOf(bounding) !== 'none' && lk.labels) {
          const keep = new Set(thinLabels(wg.arcs.map((a) => ({ k: a.k, y: a.r }))).map((x) => x.k));
          wg.arcs.forEach((a, i) => {
            if (!keep.has(a.k)) return;
            // Just outside the first side of the wedge, not on its line
            const t = a.startAngle - Math.min(0.25, 10 / Math.max(a.r, 1));
            out.push(label(a.x + a.r * Math.cos(t), a.y + a.r * Math.sin(t), levelText(a.k), lk.color(a.k, i), 'center', 'middle'));
          });
        }
        return out;
      },
    });

    // The same tools as the declaration (fibtools.tools.js) says, with the same fields
    for (const t of decl.tools) ctx.tools.add(t.group, { name: t.name, title: T(t.title), icon: ui.icon(t.icon), sub: t.sub, settings: t.settings, ...(t.levels ? { levels: t.levels } : {}), ...(t.bgDefault !== undefined ? { bgDefault: t.bgDefault } : {}) });
  },
};
