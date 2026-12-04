// Fire Charts feature: forecast and measuring tools in the "measure" group of
// the left toolbar.
//
//   Anchored VWAP — one click on a bar: the volume-weighted average of the
//     typical price (high + low + close) / 3 from that bar to the last one, the
//     same formula as the indicators VWAP and AVWAP.
//   Anchored volume profile — one click on a bar: the volume profile of the
//     bars from it to the last one (the formula of features/profile.js).
//   Forecast — a start and a target: the change, the percent, the bars and the
//     date of the target; once the bars pass the target's time it says
//     whether the price reached the target on the way (success) or not.
//   Bars pattern — two clicks pick a span of bars; their copy can be dragged
//     anywhere, shown as candles or as a line of closes, mirrored, flipped.
//   Ghost feed — four clicks draw a path into the future; candles are made
//     along it, their size taken from the bars before the start.
//   Sector — an origin, a time ahead and a price: a sector of a circle that
//     shows where the price may go, with the change to the third point.
//   Date and price range — a span measured both ways: the change in price and
//     percent, the bars and the time, and the volume traded in it.
//
// Everything is counted from the bars the chart has: no request goes out. In
// bar replay the chart has only the bars up to the replay moment, so nothing
// here reads the future (the anchored lines end at the shown bar, the forecast
// waits, the pattern copies only what was shown).
//
// A pack loaded on demand (draw-packs.js; declaration — forecast.tools.js).
import strings from './forecast.i18n.js';
import { volumeProfile, hasVolume } from './profile.js';
import decl, { FORECAST_DECL, FORECAST_ICONS } from './forecast.tools.js';
import { rgbaOf, grabbable } from '../draw-style.js';

/** Names of the tools this module adds (the terminal and its host count them). */
export const FORECAST_TOOLS = Object.freeze(FORECAST_DECL.map((t) => t.name));
/** Rules of the tools. */
export const FORECAST_RULES = { profileRows: 24, profileArea: 70, ghostBase: 20, ghostPct: 1, ghostNoise: 0.25, ghostMax: 400, sectorSteps: 32, legend: 44, tinyW: 300, tinyH: 140, patternMax: 400 };

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** Index of the bar with this time, or of the nearest earlier one (-1 — before the first bar). */
export function barIndex(bars, ts) {
  let lo = 0;
  let hi = (bars?.length ?? 0) - 1;
  let hit = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].timestamp <= ts) {
      hit = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return hit;
}

/**
 * VWAP from the bar `from` on: for every bar i ≥ from — sum(typical × volume) /
 * sum(volume) over bars from…i (typical = (high + low + close) / 3); null until
 * some volume has traded. Returns an array as long as `bars` (null before `from`).
 */
export function anchoredVwap(bars, from) {
  const out = new Array(bars?.length ?? 0).fill(null);
  if (!Array.isArray(bars) || !(from >= 0) || from >= bars.length) return out;
  let pv = 0;
  let vol = 0;
  for (let i = from; i < bars.length; i++) {
    const b = bars[i];
    const v = Number(b.volume) || 0;
    pv += ((b.high + b.low + b.close) / 3) * v;
    vol += v;
    if (vol) out[i] = pv / vol;
  }
  return out;
}

/** Volume profile of the bars from `from` to the last one (volumeProfile of features/profile.js), or null. */
export function anchoredProfile(bars, from, rules = FORECAST_RULES) {
  if (!Array.isArray(bars) || !(from >= 0) || from >= bars.length) return null;
  return volumeProfile(bars.slice(from), { rows: rules.profileRows, area: rules.profileArea / 100 });
}

/**
 * Outcome of a forecast from (t0, v0) to (t1, v1): 'success' when a bar later
 * than t0 and not later than t1 reached the target (high ≥ target for a rise,
 * low ≤ target for a fall), 'failure' when the bars passed t1 without it,
 * 'pending' while they have not. The bar that opens at t1 decides only once it
 * is complete: while it still trades (`lastClosed` false — the last bar of a live
 * chart) the forecast waits. { state, index } — the bar that decided.
 */
export function forecastOutcome(bars, t0, v0, t1, v1, { lastClosed = false } = {}) {
  if (!Array.isArray(bars) || ![t0, v0, t1, v1].every(fin) || t1 <= t0 || v1 === v0) return { state: 'pending', index: -1 };
  const up = v1 > v0;
  for (let i = barIndex(bars, t0) + 1; i < bars.length; i++) {
    const b = bars[i];
    if (b.timestamp > t1) return { state: 'failure', index: i - 1 };
    if (up ? b.high >= v1 : b.low <= v1) return { state: 'success', index: i };
  }
  const last = bars[bars.length - 1];
  return last && last.timestamp >= t1 && lastClosed ? { state: 'failure', index: bars.length - 1 } : { state: 'pending', index: -1 };
}

/** Settings of a bars pattern from the text of its drawing: { a, b } — the source span, { mode: 0 candles | 1 closes, mirror, flip }. */
export function parsePattern(text) {
  const out = { a: null, b: null, mode: 0, mirror: false, flip: false };
  for (const part of String(text || '').split(';')) {
    const m = /^([abmrf])=(-?\d{1,15})$/.exec(part.trim());
    if (!m) continue;
    const v = Number(m[2]);
    if (m[1] === 'a' || m[1] === 'b') out[m[1]] = v;
    if (m[1] === 'm') out.mode = v === 1 ? 1 : 0;
    if (m[1] === 'r') out.mirror = v === 1;
    if (m[1] === 'f') out.flip = v === 1;
  }
  if (out.a !== null && out.b !== null && out.a > out.b) [out.a, out.b] = [out.b, out.a];
  return out;
}
export const formatPattern = (p) => `a=${p.a};b=${p.b};m=${p.mode ? 1 : 0};r=${p.mirror ? 1 : 0};f=${p.flip ? 1 : 0}`;

/**
 * The copy of a span of bars moved so that its first open is at `anchor`:
 * `mirror` turns it upside down around the anchor, `flip` reverses its time
 * order (the open and the close of every bar swap). Bars: { o, h, l, c }.
 */
export function patternBars(src, anchor, { mirror = false, flip = false } = {}) {
  if (!Array.isArray(src) || !src.length || !fin(anchor)) return [];
  const list = flip ? [...src].reverse().map((b) => ({ open: b.close, high: b.high, low: b.low, close: b.open })) : src;
  const shift = anchor - list[0].open;
  const at = (v) => (mirror ? 2 * anchor - (v + shift) : v + shift);
  return list.map((b) => {
    const o = at(b.open);
    const c = at(b.close);
    const h = at(b.high);
    const l = at(b.low);
    return { o, c, h: Math.max(h, l), l: Math.min(h, l) };
  });
}

/** The bars of a span [a, b] by time (at most FORECAST_RULES.patternMax). */
export function patternSource(bars, a, b, rules = FORECAST_RULES) {
  if (!Array.isArray(bars) || !fin(a) || !fin(b)) return [];
  let from = barIndex(bars, a);
  if (from < 0 || bars[from].timestamp < a) from++;
  const to = barIndex(bars, b);
  return to >= from ? bars.slice(from, Math.min(to + 1, from + rules.patternMax)) : [];
}

/** Average high − low of the `n` bars before index `before` (exclusive), or null. */
export function averageRange(bars, before, n = FORECAST_RULES.ghostBase) {
  if (!Array.isArray(bars)) return null;
  const end = Math.min(bars.length, Math.max(0, before));
  let sum = 0;
  let k = 0;
  for (let i = Math.max(0, end - n); i < end; i++) {
    const r = bars[i].high - bars[i].low;
    if (fin(r) && r >= 0) {
      sum += r;
      k++;
    }
  }
  return k && sum > 0 ? sum / k : null;
}

// A small repeatable random generator: the same drawing gives the same candles
function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A seed from the points of a drawing. */
export const seedOf = (points) => (points || []).reduce((h, p) => (Math.imul(h ^ Math.round((p?.value ?? 0) * 1000), 16777619) ^ Math.round((p?.timestamp ?? 0) / 1000)) >>> 0, 2166136261);

/**
 * Candles along a path. `legs` — the clicked points as { x, v } (pixels across,
 * price), `space` — the width of one bar. Each leg gets round(|dx| / space)
 * bars (at least one); a bar opens at the close before it and closes on the
 * path, a little off it except at the clicked points; wicks stick out by a
 * share of `range` (the average high − low of real bars). → [{ x, o, h, l, c }]
 */
export function ghostBars(legs, space, range, seed = 1, rules = FORECAST_RULES) {
  if (!Array.isArray(legs) || legs.length < 2 || !(space > 0) || !(range > 0)) return [];
  const rnd = rng(seed);
  const out = [];
  let prev = legs[0].v;
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = legs[i];
    const b = legs[i + 1];
    if (![a.x, a.v, b.x, b.v].every(fin)) return out;
    const dx = b.x - a.x;
    const n = Math.max(1, Math.round(Math.abs(dx) / space));
    for (let k = 1; k <= n; k++) {
      if (out.length >= rules.ghostMax) return out;
      const share = k / n;
      const onPath = a.v + (b.v - a.v) * share;
      const c = k === n ? b.v : onPath + (rnd() - 0.5) * range * rules.ghostNoise * 2;
      const o = prev;
      const h = Math.max(o, c) + range * rules.ghostNoise * rnd();
      const l = Math.min(o, c) - range * rules.ghostNoise * rnd();
      out.push({ x: a.x + dx * share, o, h, l, c });
      prev = c;
    }
  }
  return out;
}

/** A sector: center `c0`, radius to `c1`, from the angle of `c1` to the angle of `c2` the short way. → polygon points */
export function sectorPolygon(c0, c1, c2, steps = FORECAST_RULES.sectorSteps) {
  if (![c0, c1, c2].every((p) => p && fin(p.x) && fin(p.y))) return [];
  const r = Math.hypot(c1.x - c0.x, c1.y - c0.y);
  if (!(r > 0)) return [];
  const a1 = Math.atan2(c1.y - c0.y, c1.x - c0.x);
  let d = Math.atan2(c2.y - c0.y, c2.x - c0.x) - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const out = [{ x: c0.x, y: c0.y }];
  for (let i = 0; i <= steps; i++) {
    const a = a1 + (d * i) / steps;
    out.push({ x: c0.x + r * Math.cos(a), y: c0.y + r * Math.sin(a) });
  }
  return out;
}

/** A measured span: price change and percent, bars, time, volume of the bars inside [t0, t1]. */
export function rangeSummary(bars, p0, p1) {
  if (!p0 || !p1 || !fin(p0.value) || !fin(p1.value)) return null;
  const delta = p1.value - p0.value;
  const out = { delta, pct: p0.value ? (delta / Math.abs(p0.value)) * 100 : null, bars: 0, ms: null, volume: null };
  if (fin(p0.timestamp) && fin(p1.timestamp)) {
    const t0 = Math.min(p0.timestamp, p1.timestamp);
    const t1 = Math.max(p0.timestamp, p1.timestamp);
    out.ms = t1 - t0;
    if (Array.isArray(bars) && bars.length) {
      const a = barIndex(bars, t0);
      const b = barIndex(bars, t1);
      out.bars = Math.max(0, b - a);
      let vol = 0;
      let any = false;
      for (let i = Math.max(0, a); i <= b; i++) {
        if (bars[i].timestamp < t0) continue;
        const v = Number(bars[i].volume);
        if (v > 0) {
          vol += v;
          any = true;
        }
      }
      out.volume = any ? vol : null;
    }
  }
  return out;
}

/**
 * Where a stack of `n` labels 20 px high goes: 'above' a top edge `top` (below the
 * legend at the top of the pane) or
 * 'below' a bottom edge `bottom`, as `want` says when it fits into a pane
 * `height` high, else the other side when that fits, else as wanted.
 */
export function stackSide(want, top, bottom, n, height, row = 20, legend = FORECAST_RULES.legend) {
  const need = n * row + 8;
  // The top of the pane holds the legend of the candle: labels do not go under it
  const fitsAbove = top - need >= legend;
  const fitsBelow = !(height > 0) || bottom + need <= height;
  if (want === 'above') return fitsAbove || !fitsBelow ? 'above' : 'below';
  return fitsBelow || !fitsAbove ? 'below' : 'above';
}

/** 1234 → "1.23K", 5600000 → "5.6M". */
export function compactNumber(v) {
  if (!fin(v)) return '';
  const a = Math.abs(v);
  for (const [k, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= k) return `${Number((v / k).toFixed(2))}${s}`;
  return String(Number(v.toFixed(2)));
}

/** A span of time as whole days, hours and minutes. */
export function spanParts(ms) {
  const total = fin(ms) ? Math.round(Math.abs(ms) / 60000) : 0;
  return { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60), m: total % 60 };
}

// chart (engine instance) → { ctx, cell } of the terminal that owns it
const envs = new WeakMap();

const CSS = `
.fc-forecast-pop { width: 240px; padding: 10px; gap: 6px; }
.fc-forecast-pop .fc-mi { justify-content: flex-start; }
`;

export default {
  name: decl.name,
  order: decl.order,
  strings,
  css: CSS,
  tools: [...FORECAST_TOOLS],
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    const R = FORECAST_RULES;
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      paint = { accent: theme.color('--fc-accent', '#2f81f7'), text: theme.color('--fc-text', '#e6edf3'), up: theme.color('--fc-up', '#3fb950'), down: theme.color('--fc-down', '#f85149'), muted: theme.color('--fc-muted', '#8b949e') };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));
    ctx.on('cell:create', (cell) => envs.set(cell.chart, { ctx, cell }));
    // The translator of the terminal that owns a chart (a page may have several terminals)
    const Tc = (chart) => envs.get(chart)?.ctx || ctx;

    // Color and width of the drawing — the common settings (ctx.tools.look)
    const colorOf = (chart, overlay) => ctx.tools.look?.(chart, overlay)?.color || colors().accent;
    // The fill of a sector or a range: the user's color and opacity, none, or a light tint of the line color
    const fillOf = (chart, overlay, color) => {
      const st = ctx.tools.look?.(chart, overlay)?.s || {};
      if (st.bg === 0) return 'rgba(0,0,0,0)';
      const c = st.f || color;
      const a = st.a !== undefined ? st.a / 100 : 0.14;
      return /^#[0-9a-f]{6}$/i.test(String(c)) ? rgbaOf(c, a) : theme.alpha(c, a);
    };
    const widthOf = (chart, overlay, min = 1) => Math.max(min, ctx.tools.look?.(chart, overlay)?.width || 1);
    const fmt = (chart, v) => {
      const d = chart?.getSymbol?.()?.pricePrecision ?? 2;
      try {
        return Number(v).toLocaleString(ctx.lang || 'en', { minimumFractionDigits: d, maximumFractionDigits: d });
      } catch {
        return Number(v).toFixed(d);
      }
    };
    const signed = (v, text) => `${v >= 0 ? '+' : '−'}${text}`;
    const pct = (v) => (fin(v) ? signed(v, `${Math.abs(v).toFixed(2)}%`) : '');
    const label = (x, y, text, { align = 'left', baseline = 'bottom', color = null, bg = null } = {}) => ({
      type: 'text',
      attrs: { x, y, text, align, baseline },
      styles: bg
        ? { color: '#fff', size: 12, backgroundColor: bg, borderColor: bg, borderSize: 0, borderRadius: 3, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 }
        : { color: color || colors().text, size: 12, backgroundColor: 'transparent', borderColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
    });
    // Real bars under the chart (with Heikin Ashi the engine holds converted ones)
    const barsOf = (chart) => {
      const list = chart?.getDataList?.() || [];
      const raw = envs.get(chart)?.cell?.raw;
      return raw && raw.length === list.length ? raw : list;
    };
    // Is the last bar of the chart complete: a chart held in the past (replay) shows complete bars
    // only; a live one — once the bar's interval is over
    const lastClosed = (chart, bars) => {
      const cell = envs.get(chart)?.cell;
      const last = bars[bars.length - 1];
      if (!cell || !last) return false;
      if (ctx.pipe('poll', true, cell) === false) return true;
      const end = ctx.intervals?.tfBarEnd?.(last.timestamp, cell.st.tf);
      return Number.isFinite(end) && Date.now() >= end;
    };
    const tiny = (b) => (b?.width ?? 0) < R.tinyW || (b?.height ?? 0) < R.tinyH;
    const spaceOf = (chart) => chart?.getBarSpace?.()?.bar || 6;
    const spanText = (chart, ms, bars) => {
      const { d, h, m } = spanParts(ms);
      const time = [d ? `${d}${Tc(chart).T('d')}` : '', h ? `${h}${Tc(chart).T('h')}` : '', m && !d ? `${m}${Tc(chart).T('min')}` : ''].filter(Boolean).join(' ');
      return [`${bars} ${Tc(chart).T('bars')}`, time].filter(Boolean).join(', ');
    };
    const dateText = (ts) => {
      const d = new Date(ts);
      const day = d.getUTCHours() || d.getUTCMinutes() ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' };
      try {
        return d.toLocaleString(ctx.lang || 'en', day);
      } catch {
        return d.toISOString().slice(0, 16).replace('T', ' ');
      }
    };

    // A dot of a drawing (the forecast's ends, a pattern or a ghost feed not drawn yet) gets room for a finger around it
    const register = (def) => K.registerOverlay({ ...def, createPointFigures: (args) => grabbable(def.createPointFigures(args)) });

    // ------------------------------------------------------------ anchored VWAP
    register({
      name: 'anchoredVwap',
      totalStep: 2,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ chart, overlay, coordinates: c, xAxis, yAxis, bounding }) => {
        const p = overlay.points?.[0];
        if (!c.length || !fin(p?.timestamp) || !xAxis || !yAxis) return [];
        const bars = barsOf(chart);
        const from = barIndex(bars, p.timestamp);
        const color = colorOf(chart, overlay);
        if (from < 0) return [];
        if (!hasVolume(bars.slice(from))) return [label(c[0].x + 6, c[0].y, Tc(chart).T('No volume data'), { color: colors().muted, baseline: 'middle' })];
        const vals = anchoredVwap(bars, from);
        const pts = [];
        for (let i = from; i < bars.length; i++) if (vals[i] !== null) pts.push({ x: xAxis.convertToPixel(i), y: yAxis.convertToPixel(vals[i]) });
        if (!pts.length) return [];
        const out = [{ type: 'line', attrs: { coordinates: pts }, styles: { color, size: widthOf(chart, overlay, 2) } }];
        const last = pts[pts.length - 1];
        if (!tiny(bounding)) out.push(label(last.x + 4, last.y, `VWAP ${fmt(chart, vals[bars.length - 1] ?? vals.filter((v) => v !== null).pop())}`, { bg: color, baseline: 'middle' }));
        return out;
      },
    });

    // ------------------------------------------------------------ anchored volume profile
    register({
      name: 'anchoredProfile',
      totalStep: 2,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ chart, overlay, coordinates: c, xAxis, yAxis, bounding }) => {
        const p = overlay.points?.[0];
        if (!c.length || !fin(p?.timestamp) || !xAxis || !yAxis) return [];
        const bars = barsOf(chart);
        const from = barIndex(bars, p.timestamp);
        if (from < 0) return [];
        const x0 = xAxis.convertToPixel(from);
        const x1 = xAxis.convertToPixel(bars.length - 1);
        const edge = { type: 'line', attrs: { coordinates: [{ x: x0, y: 0 }, { x: x0, y: bounding?.height ?? 0 }] }, styles: { style: 'dashed', color: colorOf(chart, overlay) } };
        const prof = anchoredProfile(bars, from);
        if (!prof) return [edge, label(x0 + 6, (bounding?.height ?? 0) / 2, Tc(chart).T('No volume data'), { color: colors().muted, baseline: 'middle' })];
        const zone = Math.max(20, Math.min((bounding?.width ?? 400) * 0.3, (x1 - x0) * 0.7 || 40));
        const col = colors();
        const rects = { up0: [], up1: [], down0: [], down1: [] };
        for (let i = 0; i < prof.total.length; i++) {
          if (!(prof.total[i] > 0)) continue;
          const ya = yAxis.convertToPixel(prof.lo + (i + 1) * prof.size);
          const yb = yAxis.convertToPixel(prof.lo + i * prof.size);
          const y = Math.min(ya, yb);
          const height = Math.max(1, Math.abs(yb - ya) - 1);
          const bright = i >= prof.from && i <= prof.to ? 1 : 0;
          const wd = (prof.down[i] / prof.max) * zone;
          const wu = (prof.up[i] / prof.max) * zone;
          if (wd > 0) rects[`down${bright}`].push({ x: x0, y, width: wd, height });
          if (wu > 0) rects[`up${bright}`].push({ x: x0 + wd, y, width: wu, height });
        }
        const fill = (list, color, a) => ({ type: 'rect', attrs: list, styles: { style: 'fill', color: theme.alpha(color, a), borderSize: 0 } });
        const yPoc = yAxis.convertToPixel(prof.pocPrice);
        const out = [fill(rects.down0, col.down, 0.22), fill(rects.down1, col.down, 0.48), fill(rects.up0, col.up, 0.22), fill(rects.up1, col.up, 0.48), edge, { type: 'line', attrs: { coordinates: [{ x: x0, y: yPoc }, { x: Math.max(x1, x0 + zone), y: yPoc }] }, styles: { color: colorOf(chart, overlay) } }].filter((f) => f.type !== 'rect' || f.attrs.length);
        if (!tiny(bounding)) out.push(label(x0 + 4, yPoc - 3, `POC ${fmt(chart, prof.pocPrice)}`));
        return out;
      },
    });

    // ------------------------------------------------------------ forecast
    register({
      name: 'forecastLine',
      totalStep: 3,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, overlay, coordinates: c, bounding }) => {
        const [a, b] = overlay.points || [];
        if (c.length < 2 || !fin(a?.value) || !fin(b?.value)) return [];
        const col = colors();
        const color = colorOf(chart, overlay);
        const out = [{ type: 'line', attrs: { coordinates: [c[0], c[1]] }, styles: { color, size: widthOf(chart, overlay, 2) } }, { type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: 4 }, styles: { style: 'fill', color } }, { type: 'circle', attrs: { x: c[1].x, y: c[1].y, r: 4 }, styles: { style: 'fill', color } }];
        if (tiny(bounding)) return out;
        const bars = barsOf(chart);
        const up = b.value >= a.value;
        const st = rangeSummary(bars, a, b);
        out.push(label(c[0].x, c[0].y + (up ? 8 : -8), fmt(chart, a.value), { align: 'center', baseline: up ? 'top' : 'bottom', bg: col.muted }));
        const lines = [`${fmt(chart, b.value)} · ${signed(st.delta, fmt(chart, Math.abs(st.delta)))} (${pct(st.pct)})`];
        if (fin(b.timestamp)) lines.push(`${fin(st.ms) ? spanText(chart, st.ms, st.bars) : ''} · ${dateText(b.timestamp)}`);
        const res = forecastOutcome(bars, a.timestamp, a.value, b.timestamp, b.value, { lastClosed: lastClosed(chart, bars) });
        // Labels stack away from the line (and stay inside the pane): the target, the span, then the verdict
        const rows = lines.map((text) => ({ text, bg: color }));
        if (res.state !== 'pending') rows.push({ text: res.state === 'success' ? Tc(chart).T('Success') : Tc(chart).T('Failure'), bg: res.state === 'success' ? col.up : col.down });
        const side = stackSide(up ? 'above' : 'below', c[1].y, c[1].y, rows.length, bounding?.height);
        rows.forEach((r, i) => out.push(label(c[1].x, side === 'above' ? c[1].y - 8 - i * 20 : c[1].y + 8 + i * 20, r.text, { align: 'center', baseline: side === 'above' ? 'bottom' : 'top', bg: r.bg })));
        return out;
      },
    });

    // ------------------------------------------------------------ bars pattern
    register({
      name: 'barsPattern',
      totalStep: 3,
      // The copy is taken by its body; the source span lives in the text of the drawing
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: false,
      onDrawing: ({ overlay }) => {
        const [a, b] = overlay.points || [];
        if (fin(a?.timestamp) && fin(b?.timestamp)) {
          const was = parsePattern(overlay.extendData);
          overlay.extendData = formatPattern({ ...was, a: Math.min(a.timestamp, b.timestamp), b: Math.max(a.timestamp, b.timestamp) });
        }
      },
      createPointFigures: ({ chart, overlay, coordinates: c, yAxis, bounding }) => {
        const p0 = overlay.points?.[0];
        if (!c.length || !p0 || !yAxis) return [];
        const color = colorOf(chart, overlay);
        const set = parsePattern(overlay.extendData);
        const bars = barsOf(chart);
        // While the span is picked: a frame over it
        if (overlay.isDrawing?.() || set.a === null) {
          if (c.length < 2) return [{ type: 'line', attrs: { coordinates: [{ x: c[0].x, y: 0 }, { x: c[0].x, y: bounding?.height ?? 0 }] }, styles: { color, style: 'dashed' } }];
          return [{ type: 'rect', attrs: { x: Math.min(c[0].x, c[1].x), y: 0, width: Math.abs(c[1].x - c[0].x) || 1, height: bounding?.height ?? 0 }, styles: { style: 'fill', color: theme.alpha(color, 0.1) } }];
        }
        const src = patternSource(bars, set.a, set.b);
        const copy = patternBars(src, p0.value, set);
        if (!copy.length) return [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: 4 }, styles: { style: 'fill', color } }];
        const space = spaceOf(chart);
        const x0 = Math.min(c[0].x, c[1]?.x ?? c[0].x);
        const y = (v) => yAxis.convertToPixel(v);
        const out = [];
        if (set.mode === 1) {
          out.push({ type: 'line', attrs: { coordinates: copy.map((b, i) => ({ x: x0 + i * space, y: y(b.c) })) }, styles: { color, size: 2 } });
        } else {
          const w = Math.max(1, space * 0.6);
          const wick = [];
          const bodies = [];
          copy.forEach((b, i) => {
            const x = x0 + i * space;
            wick.push({ coordinates: [{ x, y: y(b.h) }, { x, y: y(b.l) }] });
            bodies.push({ x: x - w / 2, y: Math.min(y(b.o), y(b.c)), width: w, height: Math.max(1, Math.abs(y(b.o) - y(b.c))) });
          });
          out.push({ type: 'line', attrs: wick, styles: { color: theme.alpha(color, 0.8) } });
          out.push({ type: 'rect', attrs: bodies, styles: { style: 'stroke_fill', color: theme.alpha(color, 0.35), borderColor: color, borderSize: 1 } });
        }
        return out;
      },
    });

    // ------------------------------------------------------------ ghost feed
    register({
      name: 'ghostFeed',
      totalStep: 5,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, overlay, coordinates: c, yAxis }) => {
        const pts = overlay.points || [];
        if (c.length < 2 || !yAxis) return c.length ? [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: 3 }, styles: { style: 'fill', color: colorOf(chart, overlay) } }] : [];
        const color = colorOf(chart, overlay);
        const col = colors();
        const bars = barsOf(chart);
        const before = fin(pts[0]?.timestamp) ? barIndex(bars, pts[0].timestamp) + 1 : bars.length;
        const range = averageRange(bars, before) ?? (Math.abs(pts[0]?.value || 0) * R.ghostPct) / 100;
        const legs = c.map((p, i) => ({ x: p.x, v: pts[i]?.value }));
        const made = ghostBars(legs, spaceOf(chart), range, seedOf(pts));
        const y = (v) => yAxis.convertToPixel(v);
        const w = Math.max(1, spaceOf(chart) * 0.6);
        const out = [{ type: 'line', attrs: { coordinates: c }, styles: { color: theme.alpha(color, 0.35), style: 'dashed' } }];
        const wick = [];
        const ups = [];
        const downs = [];
        for (const b of made) {
          wick.push({ coordinates: [{ x: b.x, y: y(b.h) }, { x: b.x, y: y(b.l) }] });
          (b.c >= b.o ? ups : downs).push({ x: b.x - w / 2, y: Math.min(y(b.o), y(b.c)), width: w, height: Math.max(1, Math.abs(y(b.o) - y(b.c))) });
        }
        if (wick.length) out.push({ type: 'line', attrs: wick, styles: { color: theme.alpha(col.muted, 0.8) } });
        if (ups.length) out.push({ type: 'rect', attrs: ups, styles: { style: 'stroke_fill', color: theme.alpha(col.up, 0.3), borderColor: col.up, borderSize: 1, borderStyle: 'dashed' } });
        if (downs.length) out.push({ type: 'rect', attrs: downs, styles: { style: 'stroke_fill', color: theme.alpha(col.down, 0.3), borderColor: col.down, borderSize: 1, borderStyle: 'dashed' } });
        return out;
      },
    });

    // ------------------------------------------------------------ sector
    register({
      name: 'sectorTool',
      totalStep: 4,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, overlay, coordinates: c, bounding }) => {
        const color = colorOf(chart, overlay);
        if (c.length < 2) return [];
        if (c.length < 3) return [{ type: 'line', attrs: { coordinates: [c[0], c[1]] }, styles: { color } }];
        const poly = sectorPolygon(c[0], c[1], c[2]);
        if (!poly.length) return [];
        const out = [{ type: 'polygon', attrs: { coordinates: poly }, styles: { style: 'stroke_fill', color: fillOf(chart, overlay, color), borderColor: color, borderSize: widthOf(chart, overlay) } }];
        const [a, , b] = overlay.points || [];
        if (!tiny(bounding) && fin(a?.value) && fin(b?.value)) {
          const st = rangeSummary(null, a, b);
          out.push(label(c[2].x + 6, c[2].y, `${fmt(chart, b.value)} (${pct(st.pct)})`, { baseline: 'middle', bg: color }));
        }
        return out;
      },
    });

    // ------------------------------------------------------------ date and price range
    const arrowHead = (from, to) => {
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      const head = (d) => ({ x: to.x - 7 * Math.cos(ang + d), y: to.y - 7 * Math.sin(ang + d) });
      return [{ coordinates: [from, to] }, { coordinates: [head(0.5), to, head(-0.5)] }];
    };
    register({
      name: 'datePriceRange',
      totalStep: 3,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, overlay, coordinates: c, bounding }) => {
        const [a, b] = overlay.points || [];
        if (c.length < 2) return [];
        const st = rangeSummary(barsOf(chart), a, b);
        if (!st) return [];
        const color = colorOf(chart, overlay);
        const x0 = Math.min(c[0].x, c[1].x);
        const x1 = Math.max(c[0].x, c[1].x);
        const y0 = Math.min(c[0].y, c[1].y);
        const y1 = Math.max(c[0].y, c[1].y);
        const out = [
          { type: 'rect', attrs: { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }, styles: { style: 'fill', color: fillOf(chart, overlay, color) } },
          { type: 'line', attrs: [...arrowHead({ x: (x0 + x1) / 2, y: c[0].y }, { x: (x0 + x1) / 2, y: c[1].y }), ...arrowHead({ x: c[0].x, y: (y0 + y1) / 2 }, { x: c[1].x, y: (y0 + y1) / 2 })], styles: { color } },
        ];
        const rows = [`${signed(st.delta, fmt(chart, Math.abs(st.delta)))} (${pct(st.pct)})`];
        if (!tiny(bounding)) {
          if (fin(st.ms)) rows.push(spanText(chart, st.ms, st.bars));
          if (st.volume !== null) rows.push(`${Tc(chart).T('Vol')} ${compactNumber(st.volume)}`);
        }
        const below = stackSide(c[1].y >= c[0].y ? 'below' : 'above', y0, y1, rows.length, bounding?.height) === 'below';
        const ordered = rows;
        ordered.forEach((text, i) => out.push(label((x0 + x1) / 2, below ? y1 + 6 + i * 20 : y0 - 6 - i * 20, text, { align: 'center', baseline: below ? 'top' : 'bottom', bg: color })));
        return out;
      },
    });

    // ------------------------------------------------------------ toolbar and settings
    const I = (inner) => ui.icon(inner);
    // Bars pattern: how the copy looks — a menu of switches, kept in the text of the drawing
    const patternMenu = ({ overlay, button, setText }) => {
      const cur = parsePattern(overlay.extendData);
      if (cur.a === null) return;
      ui.openPop(button, 'fc-menu fc-forecast-pop', (box) => {
        const item = (title, on, next) => {
          const b = ui.btn(`fc-mi${on ? ' on' : ''}`, `<span>${ui.esc(title)}</span>`);
          b.addEventListener('click', () => {
            setText(formatPattern({ ...cur, ...next }));
            ui.closePop();
          });
          box.appendChild(b);
        };
        item(T('Candles'), cur.mode === 0, { mode: 0 });
        item(T('Line of closes'), cur.mode === 1, { mode: 1 });
        item(T('Mirrored'), cur.mirror, { mirror: !cur.mirror });
        item(T('Flipped'), cur.flip, { flip: !cur.flip });
      });
    };
    const titles = { anchoredVwap: T('Anchored VWAP'), anchoredProfile: T('Anchored volume profile'), forecastLine: T('Forecast'), barsPattern: T('Bars pattern'), ghostFeed: T('Ghost feed'), sectorTool: T('Sector'), datePriceRange: T('Date and price range') };
    const ACTIONS = { barsPattern: [{ title: T('Pattern view'), icon: I('<path d="M4 6h12M4 14h12"/><circle cx="8" cy="6" r="2" fill="var(--fc-bg)"/><circle cx="12" cy="14" r="2" fill="var(--fc-bg)"/>'), onClick: patternMenu }] };
    // Sections of the group menu — phrases of this module
    const SUBS = { Volume: T('Volume'), Forecasting: T('Forecasting'), Measurers: T('Measurers') };
    for (const { group, name, title, sub, ...more } of FORECAST_DECL) ctx.tools.add(group, { name, title: titles[name] || title, icon: I(FORECAST_ICONS[name]), sub: SUBS[sub] || sub, ...more, ...(ACTIONS[name] ? { actions: ACTIONS[name] } : {}) });
  },
};
