// Fire Charts feature: pitchforks — Andrews' pitchfork, Schiff, modified
// Schiff, the inside pitchfork, and the pitchfan. Three clicks each: P1 — the
// start of the move, P2 and P3 — the two ends of the reaction.
//
// A pitchfork: the median line from its origin (P1, or a point moved towards
// P2 — linegeo.js, pitchforkOrigin) through the middle of P2–P3, and tines
// parallel to it — through P2 and P3 (level 1) and halfway to them (level
// 0.5) — on to the edge of the chart; the bands between them are filled
// faintly, the segment P2–P3 closes the fork. The inside pitchfork starts its
// half-way tines at the middles of P1–P2 and P1–P3. The pitchfan: rays from
// P1 through P2, P3, the middle of P2–P3 and the points halfway to it.
//
// A pack loaded on demand (draw-packs.js, declaration — pitchforks.tools.js).
// Ordinary drawings of the terminal with the common settings of a drawing
// (docs/FEATURES.md, "Settings of a drawing"): width and kind of line, fill,
// a text on the handle, and the window "Levels" — which tines are drawn, their
// values (shares of the half-width P2–P3) and colors; 0.5 and 1 by default. No labels: a pitchfork is read by its lines,
// and on a small chart text would cover the candles. The geometry is
// linegeo.js — the same file alerts on a pitchfork use (its outer tines).
//
// Host options: createFireChart(el, { features: { pitchforks: false } }).
import strings from './pitchforks.i18n.js';
import decl, { PITCHFORK_DECL, PITCHFORK_ICONS } from './pitchforks.tools.js';
import { PITCHFORKS, PITCHFORK_SHOWN, pitchfan, pitchfork, toEdge } from '../linegeo.js';
import { rgbaOf } from '../draw-style.js';

export const PITCHFAN = 'pitchfan';
export const PITCHFORK_TOOLS = Object.freeze(PITCHFORK_DECL.map((t) => t.name));

/**
 * A pitchfork on a pane: { lines: [[a, b]], bands: [[a, b, c, d]], handle }
 * in pixels. `kind` — the tool, `c` — its points (two while the third is
 * being placed: then just the handle P1–P2), width / height — the pane.
 */
export function pitchforkFigures(kind, c, width, height, levels = PITCHFORK_SHOWN) {
  const out = { lines: [], bands: [], handle: [] };
  if (!Array.isArray(c) || c.length < 2) return out;
  if (c.length < 3) {
    out.handle.push([c[0], c[1]]);
    return out;
  }
  const f = pitchfork(kind, c, levels);
  if (!f) return out;
  // The handle: from the origin to the middle of P2–P3, and P2–P3 itself
  out.handle.push([f.origin, f.mid], [c[1], c[2]]);
  if (f.origin.x !== c[0].x || f.origin.y !== c[0].y) out.handle.push([c[0], f.origin]);
  const far = (a) => toEdge(a, f.dir, width, height);
  out.lines.push([f.mid, far(f.mid)]);
  // Tines from the P2 side to the P3 side, with the median in its place between them
  const rows = [...f.tines, { k: 0, a: f.mid }].sort((p, q) => p.k - q.k);
  for (const t of f.tines) out.lines.push([t.a, far(t.a)]);
  for (let i = 0; i + 1 < rows.length; i++) out.bands.push([rows[i].a, far(rows[i].a), far(rows[i + 1].a), rows[i + 1].a]);
  return out;
}

/** The pitchfan on a pane: rays from P1 to the edge and the segment P2–P3, pixels: { rays: [[a, b]], bands, handle }. */
export function pitchfanFigures(c, width, height, levels = PITCHFORK_SHOWN) {
  const out = { rays: [], bands: [], handle: [] };
  if (!Array.isArray(c) || c.length < 2) return out;
  if (c.length < 3) {
    out.handle.push([c[0], c[1]]);
    return out;
  }
  const f = pitchfan(c, levels);
  if (!f) return out;
  out.handle.push([c[1], c[2]]);
  const ends = f.rays.map((r) => toEdge(f.origin, { x: r.through.x - f.origin.x, y: r.through.y - f.origin.y }, width, height));
  for (const e of ends) out.rays.push([f.origin, e]);
  for (let i = 0; i + 1 < ends.length; i++) out.bands.push([f.origin, ends[i], ends[i + 1]]);
  return out;
}

/** The default opacity of the bands (the settings window shows the same 12 % for a tool with levels). */
export const PITCHFORK_FILL_ALPHA = 0.12;
/** Are the bands of a pitchfork filled: its `bg` (0 / 1), else on — the tools' `bgDefault: 1`. */
export const bandsShown = (s) => (s?.bg ?? 1) === 1;

/** The group of the left toolbar the tools go to. */
export const PITCHFORK_GROUP = 'pitchforks';

/**
 * The tines a drawing shows: its levels (`look.levels`, [{ v, color, on }]),
 * shown and positive, as { k, color } sorted by value; nothing shown — the
 * median alone.
 */
export function shownLevels(levels) {
  const out = (Array.isArray(levels) ? levels : []).filter((x) => x?.on && Number.isFinite(x.v) && x.v > 0).map((x) => ({ k: x.v, color: x.color || '' }));
  return out.sort((a, b) => a.k - b.k);
}

export default {
  name: decl.name,
  order: decl.order,
  strings,
  tools: [...PITCHFORK_TOOLS],
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    // A color with an opacity: '#rrggbb' here, any other notation (a theme color) — by the theme
    const mix = (color, a) => (/^#[0-9a-f]{6}$/i.test(String(color)) ? rgbaOf(color, a) : theme.alpha(color, a));
    const base = { totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };
    // Bands: the drawing's fill (s.f, s.a) or its line color faintly, every other band lighter; bg: 0 — none.
    // On by default: the tools declare `bgDefault: 1`, and the window's "Background" shows it (draw-ui.js,
    // backgroundOn); the opacity by default is the window's for a tool with levels, 12 %
    const bandsOf = (bands, look) => {
      if (!bandsShown(look.s)) return [];
      const col = look.s?.f || look.color;
      const a = look.s?.a !== undefined ? look.s.a / 100 : PITCHFORK_FILL_ALPHA;
      return bands.map((coordinates, i) => ({ type: 'polygon', attrs: { coordinates }, styles: { style: 'fill', color: mix(col, i % 2 ? a / 2 : a) } }));
    };
    const lineFig = (coordinates, color) => ({ type: 'line', attrs: { coordinates }, ...(color ? { styles: { color } } : {}) });
    for (const kind of PITCHFORKS) {
      K.registerOverlay({
        name: kind,
        ...base,
        createPointFigures: ({ chart, coordinates, overlay, bounding }) => {
          const look = ctx.tools.look(chart, overlay);
          const lv = shownLevels(look.levels);
          const g = pitchforkFigures(kind, coordinates, bounding?.width ?? 0, bounding?.height ?? 0, lv.map((x) => x.k));
          const colorOf = new Map(lv.map((x) => [x.k, x.color]));
          const out = bandsOf(g.bands, look);
          // The median first, then the tines in the order of pitchfork(): -k and +k for every level
          g.lines.forEach((l, i) => out.push(lineFig(l, i ? colorOf.get(lv[Math.floor((i - 1) / 2)]?.k) : '')));
          if (g.handle.length) out.push({ type: 'line', attrs: g.handle.map((l) => ({ coordinates: l })) });
          return out;
        },
      });
    }
    K.registerOverlay({
      name: PITCHFAN,
      ...base,
      createPointFigures: ({ chart, coordinates, overlay, bounding }) => {
        const look = ctx.tools.look(chart, overlay);
        const g = pitchfanFigures(coordinates, bounding?.width ?? 0, bounding?.height ?? 0, shownLevels(look.levels).map((x) => x.k));
        const out = bandsOf(g.bands, look);
        if (g.rays.length) out.push({ type: 'line', attrs: g.rays.map((l) => ({ coordinates: l })) });
        if (g.handle.length) out.push({ type: 'line', attrs: g.handle.map((l) => ({ coordinates: l })) });
        return out;
      },
    });
    const titles = { pitchfork: T('Pitchfork'), schiffPitchfork: T('Schiff pitchfork'), modSchiffPitchfork: T('Modified Schiff pitchfork'), insidePitchfork: T('Inside pitchfork'), pitchfan: T('Pitchfan') };
    for (const { group, name, title, ...more } of PITCHFORK_DECL) ctx.tools.add(group, { name, title: titles[name] || title, icon: ui.icon(PITCHFORK_ICONS[name]), ...more });
  },
};
