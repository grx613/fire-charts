// Fire Charts feature: waves and chart patterns — a group of drawing tools of
// its own on the left toolbar. Every tool is a zigzag put point by point with
// letters or numbers at its vertices:
//
//   Elliott impulse (0-1-2-3-4-5), correction (0-A-B-C), triangle (0-A-B-C-D-E);
//   ABCD and XABCD — with the ratio of every leg to the leg before it written
//     on the dashed line across the turn (for XABCD also AD/XA and, when all
//     four ratios fit one of the classic harmonic patterns, its name);
//   Head and shoulders — with the neckline through the two lows (or highs);
//   Triangle — two sides through A–C and B–D carried to their apex;
//   Three drives — three pushes with the ratios of pushes and pullbacks.
//
// The drawings are ordinary drawings of the terminal: saved with the symbol,
// magnet, undo and redo, lock, hide, color. A drawing with fewer points than
// the pattern needs (a damaged or older state) shows what it has.
//
// The math is in the pure functions exported by name below.
import strings from './patterns.i18n.js';

/** Names of the tools this module adds (the terminal and its host count them). */
export const PATTERN_TOOLS = ['elliottImpulse', 'elliottCorrection', 'elliottTriangle', 'abcdPattern', 'xabcdPattern', 'headShoulders', 'trianglePattern', 'threeDrives'];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** The leg b→c measured in legs a→b, by price: 0.618 is a pullback of 61.8%. Null when a price is missing or the first leg is flat. */
export function legRatio(a, b, c) {
  if (![a, b, c].every(fin) || a === b) return null;
  return Math.abs(c - b) / Math.abs(b - a);
}
/** Ratios along a zigzag: item i is the leg p[i+1]→p[i+2] measured in legs p[i]→p[i+1]. */
export function legRatios(values) {
  const out = [];
  for (let i = 0; i + 2 < values.length; i++) out.push(legRatio(values[i], values[i + 1], values[i + 2]));
  return out;
}
/** Whether the prices form a zigzag: every leg goes against the one before it. */
export function alternates(values) {
  if (!Array.isArray(values) || values.length < 3 || !values.every(fin)) return false;
  for (let i = 0; i + 2 < values.length; i++) if (!((values[i + 1] - values[i]) * (values[i + 2] - values[i + 1]) < 0)) return false;
  return true;
}

/**
 * Classic harmonic patterns as ranges of four ratios: AB/XA, BC/AB, CD/BC and
 * AD/XA (how far D came back along XA).
 */
export const HARMONICS = [
  { name: 'Gartley', ab: [0.618, 0.618], bc: [0.382, 0.886], cd: [1.13, 1.618], ad: [0.786, 0.786] },
  { name: 'Bat', ab: [0.382, 0.5], bc: [0.382, 0.886], cd: [1.618, 2.618], ad: [0.886, 0.886] },
  { name: 'Butterfly', ab: [0.786, 0.786], bc: [0.382, 0.886], cd: [1.618, 2.24], ad: [1.27, 1.27] },
  { name: 'Crab', ab: [0.382, 0.618], bc: [0.382, 0.886], cd: [2.618, 3.618], ad: [1.618, 1.618] },
];
/** How far a ratio may be from its range and still count: 5% of the bound. */
export const HARMONIC_TOLERANCE = 0.05;
/** AD/XA of an XABCD pattern: the distance from A to D in legs X→A. */
export const adRatio = (x, a, d) => (![x, a, d].every(fin) || x === a ? null : Math.abs(d - a) / Math.abs(a - x));
/**
 * Name of the harmonic pattern the five prices make ('Gartley', 'Bat',
 * 'Butterfly', 'Crab'), or '' when they are not a zigzag or a ratio is out of
 * every range.
 */
export function harmonicName(x, a, b, c, d, tolerance = HARMONIC_TOLERANCE) {
  if (!alternates([x, a, b, c, d])) return '';
  const got = { ab: legRatio(x, a, b), bc: legRatio(a, b, c), cd: legRatio(b, c, d), ad: adRatio(x, a, d) };
  const within = (v, [lo, hi]) => v >= lo * (1 - tolerance) && v <= hi * (1 + tolerance);
  return HARMONICS.find((h) => ['ab', 'bc', 'cd', 'ad'].every((k) => within(got[k], h[k])))?.name || '';
}

/**
 * Side of a vertex its label goes to, by screen coordinates (y grows down):
 * -1 — above (the vertex is higher than its neighbour), 1 — below.
 */
export function labelSides(ys) {
  return ys.map((y, i) => {
    const other = i > 0 ? ys[i - 1] : ys[1];
    return other === undefined || y <= other ? -1 : 1;
  });
}
/** The point where the lines a→c and b→d meet, or null when they are parallel. Points are { x, y }. */
export function apexOf(a, c, b, d) {
  const [ux, uy, vx, vy] = [c.x - a.x, c.y - a.y, d.x - b.x, d.y - b.y];
  const den = ux * vy - uy * vx;
  if (!fin(den) || Math.abs(den) < 1e-9) return null;
  const t = ((b.x - a.x) * vy - (b.y - a.y) * vx) / den;
  return { x: a.x + t * ux, y: a.y + t * uy };
}
/** y of the line through p and q at the given x (the neckline carried sideways). */
export const lineAt = (p, q, x) => (q.x === p.x ? p.y : p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x));

// chart (engine instance) → what the terminal that owns it gave: translator, colors, titles
const envs = new WeakMap();

export default {
  name: 'patterns',
  order: 310,
  strings,
  tools: PATTERN_TOOLS,
  setup(ctx) {
    const { K, T, ui, theme } = ctx;

    // Ratio labels sit on the chart background: colors follow the theme
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      const text = theme.color('--fc-text', '#e6edf3');
      paint = { text, bg: theme.bg(), edge: theme.alpha(text, 0.25) };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));
    const own = { colors, harmonic: { Gartley: T('Gartley'), Bat: T('Bat'), Butterfly: T('Butterfly'), Crab: T('Crab') }, hs: ['', T('Left shoulder'), '', T('Head'), '', T('Right shoulder'), ''] };
    ctx.on('cell:create', (cell) => envs.set(cell.chart, own));
    const envOf = (chart) => envs.get(chart) || own;

    const vertexStyle = { weight: 'bold', paddingLeft: 5, paddingRight: 5, paddingTop: 2, paddingBottom: 2 };
    const ratioStyle = (chart) => {
      const col = envOf(chart).colors();
      return { size: 11, color: col.text, backgroundColor: col.bg, borderColor: col.edge, paddingLeft: 3, paddingRight: 3, paddingTop: 2, paddingBottom: 2 };
    };
    const vertexLabels = (c, labels) => {
      const sides = labelSides(c.map((p) => p.y));
      return c.map((p, i) => (labels[i] ? { x: p.x, y: p.y + sides[i] * 9, text: labels[i], align: 'center', baseline: sides[i] < 0 ? 'bottom' : 'top' } : null)).filter(Boolean);
    };
    const texts = (attrs, styles) => (attrs.length ? [{ type: 'text', ignoreEvent: true, attrs, styles }] : []);
    const middle = (p, q, text) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, text, align: 'center', baseline: 'middle' });

    // A zigzag with labels at the vertices; `fills` — triangles by point numbers,
    // `ratios` — leg ratios on dashed lines across every turn, `more` — figures
    // of the pattern itself (gets the points on screen and their prices)
    const zigzag = ({ labels, fills = [], ratios = false, more = null }) => (params) => {
      const { chart, overlay } = params;
      const names = typeof labels === 'function' ? labels(chart) : labels;
      const c = params.coordinates.slice(0, names.length);
      if (!c.length) return [];
      const values = overlay.points.slice(0, c.length).map((p) => p?.value);
      const out = [];
      const areas = fills.filter((f) => f.every((i) => i < c.length)).map((f) => ({ coordinates: f.map((i) => c[i]) }));
      if (areas.length) out.push({ type: 'polygon', attrs: areas, styles: { style: 'fill' } });
      if (c.length > 1) out.push({ type: 'line', attrs: { coordinates: c } });
      const links = [];
      const marks = [];
      if (ratios) {
        legRatios(values).forEach((r, i) => {
          if (r === null) return;
          links.push({ coordinates: [c[i], c[i + 2]] });
          marks.push(middle(c[i], c[i + 2], r.toFixed(3)));
        });
      }
      if (more) out.push(...more({ chart, c, values, links, marks }));
      if (links.length) out.push({ type: 'line', attrs: links, styles: { style: 'dashed' } });
      out.push(...texts(marks, ratioStyle(chart)), ...texts(vertexLabels(c, names), vertexStyle));
      return out;
    };
    // `points` clicks put the drawing: the engine counts one step more than there are points
    const register = (name, points, spec) => K.registerOverlay({ name, totalStep: points + 1, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true, createPointFigures: zigzag(spec) });

    register('elliottImpulse', 6, { labels: ['0', '1', '2', '3', '4', '5'] });
    register('elliottCorrection', 4, { labels: ['0', 'A', 'B', 'C'] });
    register('elliottTriangle', 6, { labels: ['0', 'A', 'B', 'C', 'D', 'E'] });
    register('abcdPattern', 4, { labels: ['A', 'B', 'C', 'D'], ratios: true });
    register('xabcdPattern', 5, {
      labels: ['X', 'A', 'B', 'C', 'D'],
      ratios: true,
      fills: [[0, 1, 2], [2, 3, 4]],
      // X–D: how far D came back along XA, and the name of the harmonic pattern when the ratios fit one
      more: ({ chart, c, values, links, marks }) => {
        const ad = c.length > 4 ? adRatio(values[0], values[1], values[4]) : null;
        if (ad === null) return [];
        const name = envOf(chart).harmonic[harmonicName(...values)] || '';
        links.push({ coordinates: [c[0], c[4]] });
        marks.push(middle(c[0], c[4], `${ad.toFixed(3)}${name ? ` · ${name}` : ''}`));
        return [];
      },
    });
    register('headShoulders', 7, {
      labels: (chart) => envOf(chart).hs,
      fills: [[0, 1, 2], [2, 3, 4], [4, 5, 6]],
      // The neckline through the two turns between the shoulders and the head, across the whole pattern
      more: ({ c }) => {
        if (c.length < 5 || c[2].x === c[4].x) return [];
        const from = Math.min(c[0].x, c[2].x);
        const to = Math.max(c[c.length - 1].x, c[4].x);
        return [{ type: 'line', attrs: { coordinates: [{ x: from, y: lineAt(c[2], c[4], from) }, { x: to, y: lineAt(c[2], c[4], to) }] }, styles: { style: 'dashed' } }];
      },
    });
    register('trianglePattern', 4, {
      labels: ['A', 'B', 'C', 'D'],
      // Sides through A–C and B–D; when they close ahead and not too far away, both are carried to the apex
      more: ({ c }) => {
        if (c.length < 4) return [];
        const [a, b, cc, d] = c;
        const far = Math.max(cc.x, d.x);
        const width = Math.max(1, far - Math.min(a.x, b.x));
        const apex = apexOf(a, cc, b, d);
        const tip = apex && apex.x > far && apex.x - far < width * 4 ? apex : null;
        return [
          { type: 'polygon', attrs: { coordinates: tip ? [a, tip, b] : [a, cc, d, b] }, styles: { style: 'fill' } },
          { type: 'line', attrs: [{ coordinates: [a, tip || cc] }, { coordinates: [b, tip || d] }] },
        ];
      },
    });
    register('threeDrives', 6, { labels: ['0', '1', 'A', '2', 'B', '3'], ratios: true });

    const icon = (d, extra = '') => ui.icon(`<path d="${d}"/>${extra}`);
    const dashed = (d) => `<path d="${d}" stroke-dasharray="2 2"/>`;
    const add = (name, title, svg) => ctx.tools.add('patterns', { name, title, icon: svg });
    add('elliottImpulse', T('Elliott impulse wave (1-2-3-4-5)'), icon('M2 16l3-6 3 3 4-9 3 4 3-5'));
    add('elliottCorrection', T('Elliott correction (A-B-C)'), icon('M3 5l5 8 4-5 5 8'));
    add('elliottTriangle', T('Elliott triangle (A-B-C-D-E)'), icon('M2 4l4 12 3-9 3 7 3-5 3 3'));
    add('abcdPattern', T('ABCD pattern'), icon('M3 15l4-10 5 6 5-8', dashed('M3 15l9-4M7 5l10-2')));
    add('xabcdPattern', T('XABCD pattern'), icon('M2 15l4-11 4 7 4-5 4 9', dashed('M2 15l8-4 8 4')));
    add('headShoulders', T('Head and shoulders'), icon('M2 15l3-5 2 3 3-9 3 9 2-3 3 5', dashed('M2 13h16')));
    add('trianglePattern', T('Triangle pattern'), icon('M3 4l14 6M3 16l14-6', '<path d="M3 4l4 10 4-7 3 4"/>'));
    add('threeDrives', T('Three drives'), icon('M2 16l3-4 2 2 3-5 2 2 3-5 2 2'));
  },
};
