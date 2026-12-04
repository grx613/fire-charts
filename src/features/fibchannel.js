// Fire Charts feature: the Fibonacci channel — a drawing tool of the
// Fibonacci group. Three clicks: the first two put the base line (level 0),
// the third — the start of level 1, which sets the width of the channel. The
// levels 0, 0.236, 0.382, 0.5, 0.618, 0.786 and 1 are copies of the base line
// moved towards the third point in that share of the way, every one signed
// "level (price)" at its left end, the bands between them filled faintly in
// the colors of the theme. A user color paints all of it in that color.
//
// Like the channels of features/channels.js the levels end where the base line
// ends and go on to the edge of the chart only on the sides switched on — to
// the right by default; the same two buttons "Extend left" / "Extend right"
// (extendActions) sit on the bar of a selected drawing, the choice is kept in
// the text of the drawing ('l=1', 'r=0'). Everything else is an ordinary
// drawing of the terminal: points dragged, color, lock, undo, saved with the
// symbol, a shared chart.
//
// The geometry is the pure function fibChannelLines; the figures of the
// engine are built from it in setup. Host options:
// createFireChart(el, { features: { fibchannel: false } }) — no such tool
// (a saved Fibonacci channel is then kept in the state and not drawn).
import strings from './fibchannel.i18n.js';
import { channelEnds, extendActions } from './channels.js';

/** The name of the tool (as drawings are saved). */
export const FIB_CHANNEL = 'fibChannel';
/** Levels of a Fibonacci channel: 0 — the base line, 1 — the line through the third point. */
export const FIB_CHANNEL_LEVELS = Object.freeze([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
/**
 * Labels on a small pane: narrower than `shortBelow` pixels — the level only,
 * without the price; narrower than `noneBelow.width` or lower than
 * `noneBelow.height` (layouts of 6–16 charts) — no labels, lines and bands
 * only: the labels would cover the candles. Labels closer than `lineGap`
 * pixels (a narrow channel) give way — thinLabels.
 */
export const FIB_CHANNEL_RULES = Object.freeze({ shortBelow: 480, noneBelow: Object.freeze({ width: 260, height: 150 }), gap: 6, room: 64, lineGap: 13 });

const ok = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);

/**
 * The channel on screen. `c` — its points in pixels (two while the third
 * click is being placed, three when it is done), `width` / `height` — the
 * pane, `ends` — { left, right } as channelEnds reads them. Returns
 * `{ levels: [{ k, from, to, start }], bands: [{ k, coordinates }] }`: every
 * level runs from `from` to `to` (left to right), `start` — its own left end
 * before any extension, where the label stands; a band is the area between a
 * level and the next one, `k` — the upper level of the two (the band takes
 * its color). Level k is the base line moved by k × (third − first). An
 * extended side reaches the edge of the pane; a vertical base line has no
 * sides — the levels take the whole height. Garbage — nothing.
 */
export function fibChannelLines(c, width, height, ends = { left: false, right: true }, levels = FIB_CHANNEL_LEVELS) {
  const out = { levels: [], bands: [] };
  if (!Array.isArray(c) || c.length < 2 || !ok(c[0]) || !ok(c[1])) return out;
  const [a, b] = c;
  const third = c.length > 2 && ok(c[2]) ? c[2] : null;
  const ks = third ? levels : [0];
  const v = third ? { x: third.x - a.x, y: third.y - a.y } : { x: 0, y: 0 };
  const vertical = a.x === b.x;
  const k0 = vertical ? 0 : (b.y - a.y) / (b.x - a.x);
  const [l, r] = a.x <= b.x ? [a, b] : [b, a];
  for (const k of ks) {
    const s = { x: l.x + k * v.x, y: l.y + k * v.y };
    const e = { x: r.x + k * v.x, y: r.y + k * v.y };
    if (vertical) {
      out.levels.push({ k, from: { x: s.x, y: 0 }, to: { x: s.x, y: height }, start: { x: s.x, y: Math.min(s.y, e.y) } });
      continue;
    }
    const at = (x) => ({ x, y: s.y + k0 * (x - s.x) });
    const x0 = ends?.left ? Math.min(0, s.x) : s.x;
    const x1 = ends?.right === false ? e.x : Math.max(width, e.x);
    out.levels.push({ k, from: at(x0), to: at(x1), start: s });
  }
  for (let i = 0; i + 1 < out.levels.length; i++) {
    const p = out.levels[i];
    const q = out.levels[i + 1];
    out.bands.push({ k: p.k, coordinates: [p.from, p.to, q.to, q.from] });
  }
  return out;
}

/** How a level is signed on a pane of this size: 'full' — "0.5 (71,855)", 'short' — "0.5", 'none'. */
export function fibChannelLabels(width, height, rules = FIB_CHANNEL_RULES) {
  if (!(width >= rules.noneBelow.width) || !(height >= rules.noneBelow.height)) return 'none';
  return width < rules.shortBelow ? 'short' : 'full';
}

/**
 * Labels that fit: placed labels `{ k, y }` closer than `minGap` pixels to a
 * label already kept give way. 0 and 1 are kept first, then the middle levels
 * from 0.5 outwards — a narrow channel shows its edges and its middle, not a
 * heap of text. Returned in the order of the levels.
 */
export function thinLabels(labels, minGap = FIB_CHANNEL_RULES.lineGap) {
  const rank = (k) => (k === 0 || k === 1 ? -1 : Math.abs(k - 0.5));
  const kept = [];
  for (const lb of [...labels].sort((p, q) => rank(p.k) - rank(q.k))) if (kept.every((o) => Math.abs(o.y - lb.y) >= minGap)) kept.push(lb);
  return kept.sort((p, q) => p.k - q.k);
}

/** The text of a level: "0.618" — no trailing zeros, as levels are written. */
export const levelText = (k) => String(Number(k.toFixed(3)));

const ICON = '<path d="M2 7l11-4M4 12l11-4M6 17l11-4"/><path d="M2 7l4 10" stroke-dasharray="1.6 1.6"/>';

export default {
  name: 'fibchannel',
  // Its sides stand before the bell of the alerts module, as at the channels
  order: 306,
  strings,
  tools: [FIB_CHANNEL],
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    // Colors of the levels from the theme, read once per theme
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      const muted = theme.color('--fc-muted', '#8b949e');
      const pal = {
        0: muted,
        0.236: theme.color('--fc-down', '#f85149'),
        0.382: '#f5a524',
        0.5: theme.color('--fc-up', '#3fb950'),
        0.618: '#19c3c0',
        0.786: theme.color('--fc-accent', '#2f81f7'),
        1: muted,
      };
      paint = { pal, accent: theme.color('--fc-accent', '#2f81f7'), text: theme.color('--fc-text', '#e6edf3') };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));

    K.registerOverlay({
      name: FIB_CHANNEL,
      totalStep: 4,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }) => {
        const width = bounding?.width ?? 0;
        const height = bounding?.height ?? 0;
        const geo = fibChannelLines(coordinates, width, height, channelEnds(overlay?.extendData));
        if (!geo.levels.length) return [];
        const col = colors();
        // A color the user chose (the bar of the drawing) paints everything; the theme color — the levels in their own colors
        const mine = overlay?.styles?.line?.color;
        const one = typeof mine === 'string' && mine && mine !== col.accent ? mine : null;
        const colorOf = (k) => one || col.pal[k] || col.accent;
        const out = [];
        geo.bands.forEach((band, i) => {
          const fill = one ? theme.alpha(one, i % 2 ? 0.1 : 0.05) : theme.alpha(colorOf(band.k), 0.12);
          out.push({ type: 'polygon', attrs: { coordinates: band.coordinates }, styles: { style: 'fill', color: fill } });
        });
        for (const lv of geo.levels) out.push({ type: 'line', attrs: { coordinates: [lv.from, lv.to] }, styles: { color: colorOf(lv.k) } });
        const mode = coordinates.length > 2 ? fibChannelLabels(width, height) : 'none';
        if (mode !== 'none') {
          const prec = chart?.getSymbol?.()?.pricePrecision ?? 2;
          // The price with the separators of the page language: 62 259,04 on a Russian page, 62,259.04 on an English one
          const priceText = (v, d) => {
            try {
              return Number(v).toLocaleString(ctx.lang || 'en', { minimumFractionDigits: d, maximumFractionDigits: d });
            } catch {
              return Number(v).toFixed(d);
            }
          };
          // The price at the label: the one of the axis there (a log scale too), else along the points
          const pts = overlay?.points || [];
          const priceAt = (lv) => {
            try {
              const v = yAxis?.convertFromPixel?.(lv.start.y);
              if (Number.isFinite(v)) return v;
            } catch {
              // the points below
            }
            const [p0, , p2] = pts;
            return Number.isFinite(p0?.value) && Number.isFinite(p2?.value) ? p0.value + lv.k * (p2.value - p0.value) : null;
          };
          const { gap, room } = FIB_CHANNEL_RULES;
          const extLeft = channelEnds(overlay?.extendData).left;
          const placed = [];
          for (const lv of geo.levels) {
            const k0 = lv.to.x === lv.from.x ? 0 : (lv.to.y - lv.from.y) / (lv.to.x - lv.from.x);
            const onLine = (x) => ({ x, y: lv.start.y + k0 * (x - lv.start.x) - 2, align: 'left', baseline: 'bottom' });
            let at;
            if (extLeft) {
              // Extended to the left: the line runs through the start — the label stands where the line comes into sight
              at = onLine(Math.max(lv.from.x, 0) + gap);
            } else {
              // The start of the level is off the pane to the left: no label (it would sit on the legend at the edge)
              if (lv.start.x < 0) continue;
              // Left of the start of its level; no room there — on the line, inside the pane
              at = lv.start.x - gap >= room ? { x: lv.start.x - gap, y: lv.start.y, align: 'right', baseline: 'middle' } : onLine(Math.max(lv.start.x, 0) + gap);
            }
            placed.push({ k: lv.k, start: lv.start, ...at });
          }
          // A narrow channel: labels closer than a line of text give way — 0 and 1 stay first
          for (const lb of thinLabels(placed)) {
            const price = mode === 'full' ? priceAt(lb) : null;
            const text = price === null ? levelText(lb.k) : `${levelText(lb.k)} (${priceText(price, prec)})`;
            out.push({
              type: 'text',
              attrs: { x: lb.x, y: lb.y, text, align: lb.align, baseline: lb.baseline },
              styles: { color: colorOf(lb.k), size: 11, backgroundColor: 'transparent', borderColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
            });
          }
        }
        return out;
      },
    });
    ctx.tools.add('fib', { name: FIB_CHANNEL, title: T('Fibonacci channel'), icon: ui.icon(ICON), actions: extendActions(ui, { left: T('Extend left'), right: T('Extend right') }) });
  },
};
