// Fire Charts — the geometry of the line, channel and pitchfork drawing tools
// (features/trendtools.js, features/pitchforks.js) and of alerts on them
// (alert-rules.js). Pure functions on plain points { x, y }: the same code
// works on screen pixels, where the chart draws, and on (bar number, price),
// where an alert follows a drawing — every construction here is affine
// (midpoints, parallels, lines through points), so it means the same in both.
// No engine, no DOM: the server imports this file too.

const ok = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// ---------------------------------------------------------------- pitchforks
/**
 * The four kinds of the pitchfork, by tool name, and where the median line
 * starts. P1 — the first click (the start of the move), P2 and P3 — the two
 * ends of the reaction; the median always runs through the middle of P2–P3.
 *   pitchfork           — from P1 (Andrews);
 *   schiffPitchfork     — from P1 moved halfway to P2 in price, at the time of P1 (Schiff);
 *   modSchiffPitchfork  — from the middle of P1–P2, in time and in price (modified Schiff);
 *   insidePitchfork     — from P1, and the inner tines start at the middles of P1–P2 and P1–P3.
 */
export const PITCHFORKS = Object.freeze(['pitchfork', 'schiffPitchfork', 'modSchiffPitchfork', 'insidePitchfork']);
/** Levels of the tines: shares of the half-width P2–P3 on each side of the median; shown by default — 0.5 and 1. */
export const PITCHFORK_LEVELS = Object.freeze([0.25, 0.382, 0.5, 0.618, 0.75, 1, 1.5, 1.75, 2]);
export const PITCHFORK_SHOWN = Object.freeze([0.5, 1]);

/** The start of the median of a pitchfork of this kind (P1, P2 — the first two points). */
export function pitchforkOrigin(kind, p1, p2) {
  if (kind === 'schiffPitchfork') return { x: p1.x, y: (p1.y + p2.y) / 2 };
  if (kind === 'modSchiffPitchfork') return mid(p1, p2);
  return { x: p1.x, y: p1.y };
}

/**
 * A pitchfork: `pts` — its three points. Returns null for fewer points or
 * garbage, otherwise { origin, mid, dir, tines }: the median runs from
 * `origin` through `mid` (the middle of P2–P3) along `dir`; every tine
 * `{ k, a }` is parallel to it and starts at `a` — level k on the P3 side
 * (`k` > 0) or on the P2 side (`k` < 0): mid + k × (P3 − mid). The inside
 * pitchfork starts its 0.5 tines (both sides) at the middles of P1–P2 and P1–P3.
 * `levels` — the shares shown (positive; each gives two tines).
 */
export function pitchfork(kind, pts, levels = PITCHFORK_SHOWN) {
  if (!Array.isArray(pts) || pts.length < 3 || !pts.slice(0, 3).every(ok)) return null;
  const [p1, p2, p3] = pts;
  const m = mid(p2, p3);
  const origin = pitchforkOrigin(kind, p1, p2);
  const dir = { x: m.x - origin.x, y: m.y - origin.y };
  const half = { x: p3.x - m.x, y: p3.y - m.y };
  const tines = [];
  for (const k of [...levels].sort((a, b) => a - b)) {
    for (const s of [-1, 1]) {
      let a = { x: m.x + s * k * half.x, y: m.y + s * k * half.y };
      // Inside: the half-way tines go back to the middles of P1–P2 and P1–P3 — where they meet the handle's sides
      if (kind === 'insidePitchfork' && k === 0.5) a = mid(p1, s > 0 ? p3 : p2);
      tines.push({ k: s * k, a });
    }
  }
  return { origin, mid: m, dir, tines };
}

/**
 * The pitchfan: rays from P1 through points of P2–P3 — P2, its middle with
 * the middle of P2–P3, the middle, and so on to P3 (levels as shares of the
 * half-width, as the tines of a pitchfork). Returns null or
 * { origin, rays: [{ k, through }] }.
 */
export function pitchfan(pts, levels = PITCHFORK_SHOWN) {
  if (!Array.isArray(pts) || pts.length < 3 || !pts.slice(0, 3).every(ok)) return null;
  const [p1, p2, p3] = pts;
  const m = mid(p2, p3);
  const half = { x: p3.x - m.x, y: p3.y - m.y };
  const rays = [{ k: 0, through: m }];
  for (const k of levels) for (const s of [-1, 1]) rays.push({ k: s * k, through: { x: m.x + s * k * half.x, y: m.y + s * k * half.y } });
  rays.sort((a, b) => a.k - b.k);
  return { origin: { x: p1.x, y: p1.y }, rays };
}

// ---------------------------------------------------------------- lines to the edge
/**
 * Where a line from `a` along `dir` leaves the pane `width` × `height` (the
 * part of it at t ≥ 0): the far end, at least `a` itself. A line nearly along
 * the y axis ends at the top or the bottom; the pane's sides are x = 0 and
 * x = width, its height is allowed a margin — a steep line still reaches the
 * edge the eye expects.
 */
export function toEdge(a, dir, width, height) {
  if (!ok(a) || !ok(dir) || (dir.x === 0 && dir.y === 0)) return a;
  const ts = [];
  if (dir.x > 0) ts.push((width - a.x) / dir.x);
  if (dir.x < 0) ts.push(-a.x / dir.x);
  if (dir.y > 0) ts.push((height - a.y) / dir.y);
  if (dir.y < 0) ts.push(-a.y / dir.y);
  const t = Math.max(0, Math.min(...ts));
  return { x: a.x + dir.x * t, y: a.y + dir.y * t };
}

// ---------------------------------------------------------------- channels
/**
 * Flat top / bottom: the slanted line P1–P2 and a horizontal one at the
 * price of P3, over the same stretch of time. Returns null or two segments
 * [{ a, b }] (a — the left end).
 */
export function flatChannel(pts) {
  if (!Array.isArray(pts) || pts.length < 2 || !pts.slice(0, 2).every(ok)) return null;
  const [l, r] = pts[0].x <= pts[1].x ? [pts[0], pts[1]] : [pts[1], pts[0]];
  const out = [{ a: { ...l }, b: { ...r } }];
  if (pts.length > 2 && ok(pts[2])) out.push({ a: { x: l.x, y: pts[2].y }, b: { x: r.x, y: pts[2].y } });
  return out;
}

/**
 * Disjoint channel: the line P1–P2 and a line from P3 with the opposite
 * slope over the same stretch of time — the two widen (or narrow) away from
 * each other, a broadening or a wedge. Returns null or two segments [{ a, b }].
 */
export function disjointChannel(pts) {
  if (!Array.isArray(pts) || pts.length < 2 || !pts.slice(0, 2).every(ok)) return null;
  const [p1, p2] = pts;
  const out = [{ a: p1.x <= p2.x ? { ...p1 } : { ...p2 }, b: p1.x <= p2.x ? { ...p2 } : { ...p1 } }];
  if (pts.length > 2 && ok(pts[2])) {
    const p3 = pts[2];
    const q = { x: p3.x + (p2.x - p1.x), y: p3.y - (p2.y - p1.y) };
    out.push(p3.x <= q.x ? { a: { ...p3 }, b: q } : { a: q, b: { ...p3 } });
  }
  return out;
}

/** A segment { a, b } carried on past its ends: to the left edge (x = 0) and / or the right one. */
export function extendSegment(s, width, ends = { left: false, right: true }) {
  if (s.a.x === s.b.x) return s;
  const k = (s.b.y - s.a.y) / (s.b.x - s.a.x);
  const at = (x) => ({ x, y: s.a.y + k * (x - s.a.x) });
  return { a: ends?.left ? at(Math.min(0, s.a.x)) : s.a, b: ends?.right ? at(Math.max(width, s.b.x)) : s.b };
}

/**
 * The two borders of a drawing for an alert on it: two segments { a, b } —
 * the price is inside the band between them. `name` — the tool, `pts` — its
 * points (bar numbers and prices, or pixels). Pitchforks — the outer tines
 * at level `k` (the outermost level the drawing shows; 1 — through P2 and
 * P3), each from its start along the median, `b` one median length further;
 * channels — their two lines. null — not such a drawing.
 */
export function bandOf(name, pts, k = 1) {
  if (PITCHFORKS.includes(name)) {
    if (!(Number.isFinite(k) && k > 0)) return null;
    const f = pitchfork(name, pts, [k]);
    if (!f || f.dir.x <= 0) return null;
    return f.tines.map((t) => ({ a: t.a, b: { x: t.a.x + f.dir.x, y: t.a.y + f.dir.y } }));
  }
  const two = name === 'flatChannel' ? flatChannel(pts) : name === 'disjointChannel' ? disjointChannel(pts) : null;
  return two && two.length === 2 ? two : null;
}

// ---------------------------------------------------------------- regression
/**
 * The least squares line through `ys` (index 0, 1, … as x): { base, slope,
 * sd, r } — the line is base + slope × j, `sd` — the standard deviation of
 * the values from it (over n, as the LRC indicator counts it), `r` —
 * Pearson's correlation of the values with time (0 when they do not change).
 * Fewer than two values — null.
 */
export function regression(ys) {
  const n = Array.isArray(ys) ? ys.length : 0;
  if (n < 2 || !ys.every(Number.isFinite)) return null;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let j = 0; j < n; j++) {
    sx += j;
    sy += ys[j];
    sxy += j * ys[j];
    sxx += j * j;
    syy += ys[j] * ys[j];
  }
  const dx = n * sxx - sx * sx;
  const slope = (n * sxy - sx * sy) / dx;
  const base = (sy - slope * sx) / n;
  let dev = 0;
  for (let j = 0; j < n; j++) dev += (ys[j] - (base + slope * j)) ** 2;
  const dy = n * syy - sy * sy;
  const r = dy > 0 ? (n * sxy - sx * sy) / Math.sqrt(dx * dy) : 0;
  return { base, slope, sd: Math.sqrt(dev / n), r };
}

// ---------------------------------------------------------------- statistics of a line
/** The angle of a line on screen, degrees counterclockwise from the horizontal to the right: −180…180. */
export function screenAngle(a, b) {
  return (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
}

/**
 * How long a stretch of time is, in the largest units: { d, h, m } for
 * milliseconds `ms` (days, hours, minutes; whole ones, rounded down).
 */
export function spanParts(ms) {
  const min = Math.floor(Math.abs(Number(ms) || 0) / 60000);
  return { d: Math.floor(min / 1440), h: Math.floor((min % 1440) / 60), m: min % 60 };
}
