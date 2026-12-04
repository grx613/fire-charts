// Fire Charts feature: more line and channel drawing tools.
//
// Lines:
//   infoLine        — a trend line with its numbers next to the end: the change
//                     in price and in percent, bars and time, the angle on screen;
//   trendAngle      — a trend line with its angle to the horizontal, an arc and degrees;
//   crossLine       — a horizontal and a vertical line through one point, with
//                     the price and the date on the axes;
//   arrowMarker     — a broad filled arrow from the first point to the second.
// Channels:
//   regressionTrend — the least squares line of the closes between two bars and
//                     a band of two standard deviations around it, Pearson's R
//                     under it — the same numbers as the "Linear regression
//                     channel" indicator over the same bars;
//   flatChannel     — flat top / bottom: a slanted line and a horizontal one at
//                     the price of the third click;
//   disjointChannel — a line and a second one from the third click with the
//                     opposite slope: a broadening or a narrowing channel.
//
// A pack loaded on demand (draw-packs.js, declaration — trendtools.tools.js):
// the code comes when the user picks one of the tools, opens their group, or a
// chart has such a drawing. All of them are ordinary drawings of the terminal
// with the common settings of a drawing (docs/FEATURES.md, "Settings of a
// drawing"): width and kind of line, fill, the sides it goes on to (`s.l`,
// `s.r`; the info line, the trend angle and the regression trend end at their
// points by default, the two channels go on to the right, as the channels of
// features/channels.js), a text on the line. The geometry is in linegeo.js
// (pure, shared with alert-rules.js); the numbers of a line — infoText /
// angleText below.
//
// Host options: createFireChart(el, { features: { trendtools: false } }) — no
// such tools (saved drawings stay in the state and are not drawn).
import strings from './trendtools.i18n.js';
import decl, { TREND_DECL, TREND_ICONS } from './trendtools.tools.js';
import { disjointChannel, extendSegment, flatChannel, regression, screenAngle, spanParts } from '../linegeo.js';
import { extendLine, rgbaOf } from '../draw-style.js';

export const TREND_TOOLS = Object.freeze(TREND_DECL.map((t) => t.name));
/** Deviations of the regression band, as the indicator's default. */
export const REGRESSION_DEV = 2;
/**
 * Texts on a small pane: narrower than `shortBelow` — the short wording (a
 * phone: one chart at 390 px has a price pane of ~255 px); narrower than
 * `noneBelow.width` or lower than `noneBelow.height` — the small charts of
 * layouts of 9–16 charts (~300 × 120 px) and of a phone's many-chart layouts —
 * no texts at all, they would cover the candles.
 */
export const TREND_RULES = Object.freeze({ shortBelow: 480, noneBelow: Object.freeze({ width: 200, height: 150 }) });

/** How texts are shown on a pane of this size: 'full', 'short' or 'none'. */
export function textMode(width, height, rules = TREND_RULES) {
  if (!(width >= rules.noneBelow.width) || !(height >= rules.noneBelow.height)) return 'none';
  return width < rules.shortBelow ? 'short' : 'full';
}

const fin = Number.isFinite;
const signed = (v, text) => `${v >= 0 ? '+' : '−'}${text}`;

/**
 * The text of an info line. `a`, `b` — its points { value, timestamp,
 * dataIndex }, `angle` — degrees on screen, `T` — translator, `price(v)` —
 * a price as the chart writes it. Full: "+12.50 (+4.17%) · 25 bars, 3d 2h ·
 * 31.0°"; short: "+4.17% · 25 bars".
 */
export function infoText(a, b, angle, T, price = (v) => v.toFixed(2), mode = 'full') {
  if (!fin(a?.value) || !fin(b?.value)) return '';
  const d = b.value - a.value;
  const pct = a.value ? (d / Math.abs(a.value)) * 100 : null;
  const pctText = pct === null ? '' : signed(pct, `${Math.abs(pct).toFixed(2)}%`);
  const bars = fin(a.dataIndex) && fin(b.dataIndex) ? Math.abs(b.dataIndex - a.dataIndex) : null;
  const barsText = bars === null ? '' : `${bars} ${T('bars')}`;
  if (mode === 'short') return [pctText || signed(d, price(Math.abs(d))), barsText].filter(Boolean).join(' · ');
  const s = spanParts((b.timestamp ?? 0) - (a.timestamp ?? 0));
  const span = [s.d ? `${s.d}${T('d')}` : '', s.h ? `${s.h}${T('h')}` : '', !s.d && s.m ? `${s.m}${T('min')}` : ''].filter(Boolean).join(' ');
  const move = signed(d, price(Math.abs(d))) + (pctText ? ` (${pctText})` : '');
  const time = [barsText, span].filter(Boolean).join(', ');
  return [move, time, fin(angle) ? angleText(angle) : ''].filter(Boolean).join(' · ');
}

/** Degrees with one decimal and the sign of the direction: "31.0°", "−12.5°". */
export const angleText = (deg) => `${deg < 0 ? '−' : ''}${Math.abs(deg).toFixed(1)}°`;

/**
 * The bars between two points of a drawing: [from, to] indexes into `bars`
 * (inclusive, ordered), from the points' bar numbers or, without them, their
 * times; a point past the last bar stands at the last bar — in replay the
 * chart has no later bars, so the drawing never counts the future. null —
 * fewer than two bars between them.
 */
export function barSpan(points, bars) {
  const n = Array.isArray(bars) ? bars.length : 0;
  if (n < 2 || !Array.isArray(points) || points.length < 2) return null;
  const at = (p) => barIndexAt(bars, p);
  const i = at(points[0]);
  const j = at(points[1]);
  if (i === null || j === null) return null;
  const from = Math.max(0, Math.min(i, j));
  const to = Math.min(n - 1, Math.max(i, j));
  return to - from >= 1 ? [from, to] : null;
}

/**
 * The bar number of a point of a drawing: its own `dataIndex` when the
 * engine gave it, else the bar that opens at or before its time; past the
 * last bar — counted on with the step of the last two bars (a line drawn into
 * the empty space on the right). null — no bars or no time.
 */
export function barIndexAt(bars, p) {
  if (fin(p?.dataIndex)) return Math.round(p.dataIndex);
  const n = Array.isArray(bars) ? bars.length : 0;
  if (!n || !fin(p?.timestamp)) return null;
  const last = bars[n - 1].timestamp;
  if (p.timestamp > last) {
    const step = n > 1 ? last - bars[n - 2].timestamp : 0;
    return step > 0 ? n - 1 + Math.round((p.timestamp - last) / step) : n - 1;
  }
  let lo = 0;
  let hi = n - 1;
  if (p.timestamp < bars[0].timestamp) return 0;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (bars[m].timestamp <= p.timestamp) lo = m;
    else hi = m - 1;
  }
  return lo;
}

/**
 * The regression trend over bars[from..to]: { from, to, mid: [y0, y1],
 * up: [..], dn: [..], r, sd } — the values of the three lines at the first
 * and the last bar of the span (closes; `dev` standard deviations).
 */
export function regressionTrend(bars, span, dev = REGRESSION_DEV) {
  if (!span) return null;
  const [from, to] = span;
  const ys = bars.slice(from, to + 1).map((b) => b.close);
  const fit = regression(ys);
  if (!fit) return null;
  const y0 = fit.base;
  const y1 = fit.base + fit.slope * (to - from);
  return { from, to, mid: [y0, y1], up: [y0 + dev * fit.sd, y1 + dev * fit.sd], dn: [y0 - dev * fit.sd, y1 - dev * fit.sd], r: fit.r, sd: fit.sd };
}


/** The sides a drawing goes on to: its settings `s.l` / `s.r` (1 / 0), else the tool's default `[left, right]`. */
export const endsOf = (s, def = [0, 0]) => ({ left: (s?.l ?? def[0]) === 1, right: (s?.r ?? def[1]) === 1 });

/**
 * The fill of a drawing: null with `bg: 0`, else its own color `s.f` (or the
 * line color) at its opacity `s.a` percent (or the tool's `alpha`, 0…1);
 * `mix(color, alpha)` — how a color gets its opacity (a theme color may be
 * written other than '#rrggbb').
 */
export function fillOf(s, color, alpha, mix = rgbaOf) {
  // Its `bg` (0 / 1), else on — the tools' `bgDefault: 1` (draw-ui.js, backgroundOn)
  if ((s?.bg ?? 1) !== 1) return null;
  return mix(s?.f || color, s?.a !== undefined ? s.a / 100 : alpha);
}

export default {
  name: decl.name,
  order: decl.order,
  strings,
  tools: [...TREND_TOOLS],
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    // Per-chart translator and colors: an overlay template is one for every terminal of the page
    const envs = new WeakMap();
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      const text = theme.color('--fc-text', '#e6edf3');
      paint = { text, bg: theme.bg(), edge: theme.alpha(text, 0.25) };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));
    ctx.on('cell:create', (cell) => envs.set(cell.chart, { ctx, cell, colors }));
    const envOf = (chart) => envs.get(chart) || { ctx, cell: null, colors };
    // A color with an opacity: '#rrggbb' here, any other notation (a theme color) — by the theme
    const mix = (color, a) => (/^#[0-9a-f]{6}$/i.test(String(color)) ? rgbaOf(color, a) : theme.alpha(color, a));
    const DEF = Object.fromEntries(TREND_DECL.map((t) => [t.name, t]));
    // What the drawing is drawn with: color, settings, the sides it goes on to
    const lookOf = (chart, overlay) => {
      const look = ctx.tools.look(chart, overlay);
      return { ...look, ends: endsOf(look.s, DEF[overlay?.name]?.ends) };
    };
    const priceOf = (chart) => {
      const d = chart?.getSymbol?.()?.pricePrecision ?? 2;
      const lang = envOf(chart).ctx.lang || 'en';
      return (v) => {
        try {
          return Number(v).toLocaleString(lang, { minimumFractionDigits: d, maximumFractionDigits: d });
        } catch {
          return Number(v).toFixed(d);
        }
      };
    };
    // Real bars under the chart (with Heikin Ashi the engine holds converted ones)
    const barsOf = (chart) => {
      const list = chart?.getDataList?.() || [];
      const raw = envs.get(chart)?.cell?.raw;
      return raw && raw.length === list.length ? raw : list;
    };
    const label = (x, y, text, color, align = 'left', baseline = 'bottom') => ({
      type: 'text',
      attrs: { x, y, text, align, baseline },
      styles: { color, size: 11, backgroundColor: 'transparent', borderColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
    });
    const box = (x, y, text, col, align, baseline) => ({
      type: 'text',
      attrs: { x, y, text, align, baseline },
      styles: { color: col.text, size: 11, backgroundColor: col.bg, borderColor: col.edge, borderSize: 1, borderRadius: 3, paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3 },
    });
    const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };
    // A segment carried on to the edges the drawing goes on to (s.l, s.r)
    const lineOf = (a, b, bounding, ends) => extendLine(a, b, bounding?.width ?? 0, bounding?.height ?? 0, ends.left, ends.right) || [a, b];

    // ------------------------------------------------------------ info line
    K.registerOverlay({
      name: 'infoLine',
      totalStep: 3,
      ...base,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (c.length < 2) return [];
        const out = [{ type: 'line', attrs: { coordinates: lineOf(c[0], c[1], bounding, lookOf(chart, overlay).ends) } }];
        const mode = textMode(bounding?.width, bounding?.height);
        if (mode === 'none') return out;
        const { ctx: own, colors: pal } = envOf(chart);
        // Bar numbers of the points: a restored drawing has only times and prices
        const bars = barsOf(chart);
        const [a, b] = overlay.points.map((p) => ({ ...p, dataIndex: barIndexAt(bars, p) }));
        const text = infoText(a, b, screenAngle(c[0], c[1]), own.T, priceOf(chart), mode);
        if (!text) return out;
        // Next to the end of the line, on the side it goes to; kept inside the pane
        const right = c[1].x >= c[0].x;
        const up = c[1].y <= c[0].y;
        const x = Math.max(4, Math.min((bounding?.width ?? 0) - 4, c[1].x + (right ? 8 : -8)));
        out.push(box(x, c[1].y + (up ? -6 : 6), text, pal(), right ? 'left' : 'right', up ? 'bottom' : 'top'));
        return out;
      },
    });

    // ------------------------------------------------------------ trend angle
    K.registerOverlay({
      name: 'trendAngle',
      totalStep: 3,
      ...base,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
        if (c.length < 2) return [];
        const look = lookOf(chart, overlay);
        const deg = screenAngle(c[0], c[1]);
        const len = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
        const r = Math.max(14, Math.min(48, len * 0.4));
        const dir = c[1].x >= c[0].x ? 1 : -1;
        const out = [
          { type: 'line', attrs: { coordinates: lineOf(c[0], c[1], bounding, look.ends) } },
          { type: 'line', attrs: { coordinates: [c[0], { x: c[0].x + dir * r * 1.6, y: c[0].y }] }, styles: { style: 'dashed', dashedValue: [3, 3], size: 1 } },
        ];
        // The arc between the horizontal (to the side the line goes) and the line, canvas angles (y down)
        const a0 = dir > 0 ? 0 : Math.PI;
        const a1 = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
        let d = a1 - a0;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        if (Math.abs(d) > 0.005) out.push({ type: 'arc', attrs: { x: c[0].x, y: c[0].y, r, startAngle: Math.min(a0, a0 + d), endAngle: Math.max(a0, a0 + d) }, styles: { style: 'solid', size: 1 } });
        if (textMode(bounding?.width, bounding?.height) !== 'none') {
          const mid = a0 + d / 2;
          out.push(label(c[0].x + Math.cos(mid) * (r + 6), c[0].y + Math.sin(mid) * (r + 6), angleText(deg), look.color, dir > 0 ? 'left' : 'right', 'middle'));
        }
        return out;
      },
    });

    // ------------------------------------------------------------ cross line
    K.registerOverlay({
      name: 'crossLine',
      totalStep: 2,
      ...base,
      createPointFigures: ({ coordinates: c, bounding }) => {
        if (!c.length) return [];
        const w = bounding?.width ?? 0;
        const h = bounding?.height ?? 0;
        return [{ type: 'line', attrs: [{ coordinates: [{ x: 0, y: c[0].y }, { x: w, y: c[0].y }] }, { coordinates: [{ x: c[0].x, y: 0 }, { x: c[0].x, y: h }] }] }];
      },
    });

    // ------------------------------------------------------------ arrow marker
    K.registerOverlay({
      name: 'arrowMarker',
      totalStep: 3,
      ...base,
      createPointFigures: ({ chart, coordinates: c, overlay }) => {
        const poly = arrowMarkerShape(c[0], c[1]);
        if (!poly) return [];
        const look = lookOf(chart, overlay);
        const fill = fillOf(look.s, look.color, 0.85, mix);
        return [{ type: 'polygon', attrs: { coordinates: poly }, styles: { style: fill ? 'stroke_fill' : 'stroke', color: fill || 'rgba(0,0,0,0)', borderColor: look.color, borderSize: look.width } }];
      },
    });

    // ------------------------------------------------------------ regression trend
    K.registerOverlay({
      name: 'regressionTrend',
      totalStep: 3,
      ...base,
      createPointFigures: ({ chart, coordinates: c, overlay, bounding, xAxis, yAxis }) => {
        if (c.length < 2) return [];
        const bars = barsOf(chart);
        const fit = xAxis && yAxis ? regressionTrend(bars, barSpan(overlay.points, bars)) : null;
        // No bars under the points yet (the second click is being placed off the data): a plain line
        if (!fit) return [{ type: 'line', attrs: { coordinates: [c[0], c[1]] }, styles: { style: 'dashed' } }];
        const look = lookOf(chart, overlay);
        const x0 = xAxis.convertToPixel(fit.from);
        const x1 = xAxis.convertToPixel(fit.to);
        const at = (pair) => lineOf({ x: x0, y: yAxis.convertToPixel(pair[0]) }, { x: x1, y: yAxis.convertToPixel(pair[1]) }, bounding, look.ends);
        const [m, u, d] = [at(fit.mid), at(fit.up), at(fit.dn)];
        const fill = fillOf(look.s, look.color, 0.08, mix);
        const out = [];
        if (fill) out.push({ type: 'polygon', attrs: { coordinates: [u[0], u[1], d[1], d[0]] }, styles: { style: 'fill', color: fill } });
        out.push({ type: 'line', attrs: [{ coordinates: u }, { coordinates: d }] }, { type: 'line', attrs: { coordinates: m }, styles: { style: 'dashed', dashedValue: [4, 4] } });
        if (textMode(bounding?.width, bounding?.height) === 'full') {
          const lo = d[0].y >= u[0].y ? d : u;
          out.push(label((lo[0].x + lo[1].x) / 2, (lo[0].y + lo[1].y) / 2 + 6, `R = ${fit.r.toFixed(3)}`, look.color, 'center', 'top'));
        }
        return out;
      },
    });

    // ------------------------------------------------------------ flat top / bottom and disjoint channel
    const twoLines = (shape) => ({ chart, coordinates: c, overlay, bounding }) => {
      const segs = shape(c);
      if (!segs) return [];
      const look = lookOf(chart, overlay);
      const drawn = segs.map((s) => extendSegment(s, bounding?.width ?? 0, look.ends));
      const out = [];
      const fill = drawn.length === 2 ? fillOf(look.s, look.color, 0.08, mix) : null;
      if (fill) out.push({ type: 'polygon', attrs: { coordinates: [drawn[0].a, drawn[0].b, drawn[1].b, drawn[1].a] }, styles: { style: 'fill', color: fill } });
      out.push({ type: 'line', attrs: drawn.map((s) => ({ coordinates: [s.a, s.b] })) });
      return out;
    };
    K.registerOverlay({ name: 'flatChannel', totalStep: 4, ...base, createPointFigures: twoLines(flatChannel) });
    K.registerOverlay({ name: 'disjointChannel', totalStep: 4, ...base, createPointFigures: twoLines(disjointChannel) });

    const titles = { infoLine: T('Info line'), trendAngle: T('Trend angle'), crossLine: T('Cross line'), arrowMarker: T('Arrow marker'), regressionTrend: T('Regression trend'), flatChannel: T('Flat top/bottom'), disjointChannel: T('Disjoint channel') };
    for (const { group, name, title, ...more } of TREND_DECL) ctx.tools.add(group, { name, title: titles[name] || title, icon: ui.icon(TREND_ICONS[name]), ...more });
  },
};

/**
 * The broad arrow of the arrow marker from `a` to `b`, pixels: a polygon of
 * seven points (the shaft, the head). The head is 45% of the length, at most
 * 24 px, half as wide as long on each side; the shaft — 40% of the head's
 * width. null — fewer than two points or both at one place.
 */
export function arrowMarkerShape(a, b) {
  if (!a || !b || !fin(a.x) || !fin(a.y) || !fin(b.x) || !fin(b.y)) return null;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1) return null;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = { x: -u.y, y: u.x };
  const h = Math.min(len * 0.45, 24);
  const hw = h / 2;
  const sw = hw * 0.4;
  const neck = { x: b.x - u.x * h, y: b.y - u.y * h };
  const p = (o, s) => ({ x: o.x + n.x * s, y: o.y + n.y * s });
  return [p(a, sw), p(neck, sw), p(neck, hw), { x: b.x, y: b.y }, p(neck, -hw), p(neck, -sw), p(a, -sw)];
}
