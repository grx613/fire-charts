// Fire Charts — levels and zones of oscillators, the way traders read them: RSI
// (70 / 50 / 30), Stochastic (80 / 50 / 20), Williams %R (−20 / −50 / −80), CCI
// (+100 / 0 / −100) and MFI (80 / 50 / 20). On the pane of such an indicator:
// dashed lines at its levels, a light band between the upper and the lower one,
// a fill between the main line and the level where the line is beyond it —
// overbought above (the "up" color), oversold below (the "down" color) — and,
// for RSI, a moving average of the line (off by default). The scale of a bounded
// oscillator (0–100, −100–0) follows the visible values of its line, as the price
// pane follows the candles, but always holds its levels (70 / 30): the engine reads
// minValue / maxValue as values the range must include, so they are the levels, and
// the scale reaches 0 or 100 only when the line does. On the small charts of big
// layouts the scale stays the whole 0–100 (osc axis, oscRange). Every pane indicator
// with a fixed scale of its own (minValue and maxValue: Aroon, Ultimate, DeMarker…
// of the pack) keeps it. Instead of the engine's 20% of air above and 10% below the
// axis hugs the range: by LABEL_GAP pixels beyond half a label on an oscillator, so
// that a level at the edge keeps its label, by SCALE_GAP (1 px) otherwise; the labels
// of an oscillator axis are its levels (levelTicks), not the engine's round steps.
//
// Nothing changes in the item of the indicator but the optional field `s.z` (its
// normalizer is calc.normIndZones, the server runs the same one): only what the
// user changed in the settings window (the gear of the legend). The name and the
// parameters stay — saved charts, templates, alerts and shared links work as before.
// On the small charts of big layouts (the price pane narrower than 240 or lower
// than 100 px) and on a very low pane there are no fills, only the level lines.
// The painting is a `draw` of the engine indicator (it runs before the lines, so
// the lines stay on top); the zone shapes are a pure function, zonePolygons.
import strings from './osc-levels.i18n.js';

// line — the main line: the first line figure of the indicator (RSI1 when RSI has three lengths)
export const OSC_LEVELS = Object.freeze({
  RSI: Object.freeze({ u: 70, m: 50, d: 30, scale: [0, 100], ma: 14 }),
  STOCH: Object.freeze({ u: 80, m: 50, d: 20, scale: [0, 100] }),
  WR: Object.freeze({ u: -20, m: -50, d: -80, scale: [-100, 0] }),
  CCI: Object.freeze({ u: 100, m: 0, d: -100 }),
  MFI: Object.freeze({ u: 80, m: 50, d: 20, scale: [0, 100] }),
});
// fill / band — opacity of the zones beyond the levels and of the band between them;
// tinyW / tinyH — the price pane of a small chart; pane — the lowest pane that gets fills
export const ZONE_RULES = Object.freeze({ fill: 0.3, band: 0.07, tinyW: 240, tinyH: 100, pane: 48, maMax: 500 });
// The room above and below a fixed scale and the whole scale of an oscillator on a small chart,
// in pixels (the engine reads a gap of 1 or more as pixels): a line of 1–2 px at the edge value
// stays whole
export const SCALE_GAP = Object.freeze({ top: 1, bottom: 1 });
// The room above and below the floating scale of an oscillator, in pixels beyond half the label
// text: a level at the very edge of the scale (the line stays between the levels) keeps its label
// whole (levelTicks) — 9 px for a 12 px text, a pixel to spare for the rounding of the pane
// height in the layout of the engine. Only that much: no empty band of 75–100 / 0–25
export const LABEL_GAP = 3;
// The default color of the moving average: the first color of the line palette is the RSI itself
export const MA_COLOR = '#a16ee8';

/** The levels and zones of an indicator: its own, with what the user changed (`s.z`) over them. */
export function zoneOf(name, z) {
  const spec = OSC_LEVELS[name];
  if (!spec) return null;
  const o = z && typeof z === 'object' ? z : {};
  const num = (v, fb) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  const u = num(o.u, spec.u);
  const d = num(o.d, spec.d);
  return {
    hi: Math.max(u, d),
    lo: Math.min(u, d),
    u,
    d,
    m: o.m === null ? null : num(o.m, spec.m),
    cu: o.cu || '',
    cd: o.cd || '',
    cb: o.cb || '',
    ac: o.ac || '',
    fill: o.f !== 0,
    band: o.b !== 0,
    ma: spec.ma ? (Number.isInteger(o.a) ? o.a : 0) : 0,
    scale: spec.scale || null,
  };
}

/**
 * What to keep in `s.z` after a change: `next` — the whole wish (fields of normIndZones),
 * only what differs from the indicator's own is kept; undefined — nothing differs.
 */
export function zoneDiff(name, next) {
  const spec = OSC_LEVELS[name];
  if (!spec || !next) return undefined;
  const out = {};
  for (const k of ['u', 'd']) if (typeof next[k] === 'number' && Number.isFinite(next[k]) && next[k] !== spec[k]) out[k] = next[k];
  if (next.m === null) out.m = null;
  else if (typeof next.m === 'number' && Number.isFinite(next.m) && next.m !== spec.m) out.m = next.m;
  for (const k of ['cu', 'cd', 'cb', 'ac']) if (typeof next[k] === 'string' && next[k]) out[k] = next[k];
  if (next.f === 0) out.f = 0;
  if (next.b === 0) out.b = 0;
  if (spec.ma && Number.isInteger(next.a) && next.a > 0) out.a = Math.min(ZONE_RULES.maMax, next.a);
  return Object.keys(out).length ? out : undefined;
}

/**
 * The shapes of the zone beyond a level: `points` — [x, value] per bar in order (null — no
 * value: the line breaks), `side` — 'above' or 'below'. Every shape starts and ends on the
 * level, where the line crosses it (linear between two bars), so the fill is only where the
 * value is beyond the level. Returns [[x, value], …] per shape, in the units given.
 */
export function zonePolygons(points, level, side = 'above') {
  const out = [];
  const beyond = (v) => (side === 'below' ? v < level : v > level);
  const cross = (p, q) => p[0] + ((level - p[1]) / (q[1] - p[1])) * (q[0] - p[0]);
  let cur = null;
  let prev = null;
  for (const p of points) {
    if (!p || !Number.isFinite(p[1])) {
      if (cur) {
        cur.push([prev[0], level]);
        out.push(cur);
        cur = null;
      }
      prev = null;
      continue;
    }
    if (beyond(p[1])) {
      if (!cur) cur = [[prev && !beyond(prev[1]) && prev[1] !== p[1] ? cross(prev, p) : p[0], level]];
      cur.push([p[0], p[1]]);
    } else if (cur) {
      cur.push([cross(prev, p), level]);
      out.push(cur);
      cur = null;
    }
    prev = p;
  }
  if (cur) {
    cur.push([prev[0], level]);
    out.push(cur);
  }
  return out;
}

/** A simple moving average of `values` (null — no value): null until n values in a row. */
export function movingAverage(values, n) {
  const out = new Array(values.length).fill(null);
  if (!(n >= 1)) return out;
  let sum = 0;
  let run = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      sum = 0;
      run = 0;
      continue;
    }
    sum += v;
    run++;
    if (run > n) sum -= values[i - n];
    if (run >= n) out[i] = sum / n;
  }
  return out;
}

/** The fixed scale [min, max] of an engine indicator (finite minValue < maxValue), or null. */
export function fixedScale(ind) {
  const lo = ind?.minValue;
  const hi = ind?.maxValue;
  return typeof lo === 'number' && typeof hi === 'number' && Number.isFinite(lo) && Number.isFinite(hi) && lo < hi ? [lo, hi] : null;
}

/**
 * The range of an oscillator axis. `range` — what the engine made of the visible values and
 * of minValue / maxValue (the levels); `scale` — [min, max] of the oscillator; `small` — the
 * small chart of a big layout: the whole scale, as before; `height` — of the pane, `pad` —
 * the room above and below in pixels ({ top, bottom }): the axis of an oscillator has no gap of
 * the engine (it would add a share of the height to the range, not pixels), the room is here.
 * Otherwise the range as it is (the values of the oscillator do not leave its scale, the levels
 * set by hand may). No height, or a pane too low for the room — no room.
 */
export function oscRange(range, scale, small, height, pad) {
  if (!range) return range;
  let from = range.from;
  let to = range.to;
  if (small && scale) {
    from = Math.min(from, scale[0]);
    to = Math.max(to, scale[1]);
  }
  const top = pad?.top > 0 ? pad.top : 0;
  const bottom = pad?.bottom > 0 ? pad.bottom : 0;
  if (height > top + bottom + 8 && to > from && top + bottom > 0) {
    // The value range of the whole pane, so that `to` lies `top` pixels below its edge and `from` `bottom` above
    const whole = ((to - from) * height) / (height - top - bottom);
    from -= (whole * bottom) / height;
    to += (whole * top) / height;
  }
  if (from === range.from && to === range.to) return range;
  return { ...range, from, to, range: to - from, realFrom: from, realTo: to, realRange: to - from, displayFrom: from, displayTo: to, displayRange: to - from };
}

/**
 * The labels of an oscillator axis: its levels (and the edges of the scale) inside the range.
 * A label is centered on its value (the grid line and the tick mark are drawn there too), so
 * it is kept only when its text is whole: half the text `size` and a pixel from an edge, a
 * text and 2 px from another label (the upper level first). A level at the very edge of the
 * scale (the line stays between the levels) has the room of oscRange (LABEL_GAP) for its label.
 * `range` — the axis range after the gaps, `height` — of the pane, `fmt` — value → text.
 * Null when no level fits (the engine's own labels then).
 */
export function levelTicks(range, height, values, size, fmt) {
  if (!range || !(range.range > 0) || !(height > 0)) return null;
  const out = [];
  const seen = new Set();
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v) || seen.has(v)) continue;
    seen.add(v);
    const coord = (1 - (v - range.from) / range.range) * height;
    if (!(coord >= size / 2 + 1 && coord <= height - size / 2 - 1)) continue;
    if (out.some((t) => Math.abs(t.coord - coord) < size + 2)) continue;
    out.push({ text: fmt(v), coord, value: v });
  }
  return out.length ? out : null;
}

/** Whether a chart is too small for fills: its price pane, and the pane of the indicator. */
export const noFills = (price, pane) => !price || price.width < ZONE_RULES.tinyW || price.height < ZONE_RULES.tinyH || !(pane?.height >= ZONE_RULES.pane);

const OWN = Symbol('osc-levels');

export default {
  name: 'osc-levels',
  order: 515,
  strings,
  setup(ctx) {
    const { T } = ctx;
    let tones = null;
    const tone = () =>
      tones ||
      (tones = { up: ctx.theme.color('--fc-up', '#3fb950'), down: ctx.theme.color('--fc-down', '#f85149'), muted: ctx.theme.color('--fc-muted', '#8b949e'), accent: ctx.theme.color('--fc-accent', '#2f81f7') });
    ctx.on('theme', () => (tones = null));
    const paneOf = (x) => `sub_${x.n}`;
    const engineOf = (cell, x) => [].concat(cell.chart.getIndicators?.({ paneId: paneOf(x), name: x.n }) || [])[0] || null;

    function painter(cell, x, before) {
      const draw = (args) => {
        const { ctx: g, chart, indicator, bounding, xAxis, yAxis } = args;
        if (typeof before === 'function') before(args);
        const z = zoneOf(x.n, x.s?.z);
        const res = indicator?.result || [];
        if (!z || !res.length) return false;
        const key = (indicator.figures || []).find((f) => f.type === 'line')?.key;
        const range = chart.getVisibleRange?.() || { from: 0, to: res.length };
        const from = Math.max(0, range.from - 1);
        const to = Math.min(res.length, range.to + 1);
        const X = (i) => xAxis.convertToPixel(i);
        const Y = (v) => yAxis.convertToPixel(v);
        const t = tone();
        const alpha = ctx.theme.alpha;
        const small = noFills(chart.getSize?.('candle_pane', 'main'), bounding);
        const yHi = Y(z.hi);
        const yLo = Y(z.lo);
        // The band between the levels
        if (!small && z.band) {
          g.fillStyle = alpha(z.cb || t.accent, ZONE_RULES.band);
          g.fillRect(0, Math.min(yHi, yLo), bounding.width, Math.abs(yLo - yHi));
        }
        // Overbought and oversold: between the main line and the level, only where the line is beyond it
        if (!small && z.fill && key) {
          const points = [];
          for (let i = from; i < to; i++) {
            const v = res[i]?.[key];
            points.push(typeof v === 'number' && Number.isFinite(v) ? [X(i), v] : null);
          }
          for (const [level, side, c] of [[z.hi, 'above', z.cu || t.up], [z.lo, 'below', z.cd || t.down]]) {
            const shapes = zonePolygons(points, level, side);
            if (!shapes.length) continue;
            g.beginPath();
            for (const shape of shapes) {
              shape.forEach(([px, v], k) => (k ? g.lineTo(px, Y(v)) : g.moveTo(px, Y(v))));
              g.closePath();
            }
            g.fillStyle = alpha(c, ZONE_RULES.fill);
            g.fill();
          }
        }
        // The levels
        g.strokeStyle = alpha(t.muted, 0.7);
        g.lineWidth = 1;
        g.setLineDash([4, 4]);
        g.beginPath();
        for (const v of [z.hi, z.m, z.lo]) {
          if (v === null) continue;
          const y = Math.round(Y(v)) + 0.5;
          if (!(y >= 0 && y <= bounding.height)) continue;
          g.moveTo(0, y);
          g.lineTo(bounding.width, y);
        }
        g.stroke();
        g.setLineDash([]);
        // The moving average of the main line (RSI)
        if (z.ma > 0 && key) {
          const start = Math.max(0, from - z.ma + 1);
          const avg = movingAverage(res.slice(start, to).map((r) => r?.[key]), z.ma);
          g.beginPath();
          let open = false;
          for (let i = from; i < to; i++) {
            const v = avg[i - start];
            if (v === null) {
              open = false;
              continue;
            }
            if (open) g.lineTo(X(i), Y(v));
            else g.moveTo(X(i), Y(v));
            open = true;
          }
          g.strokeStyle = z.ac || MA_COLOR;
          g.lineWidth = 1;
          g.stroke();
        }
        return false;
      };
      draw[OWN] = true;
      return draw;
    }

    // The axis of a pane with a fixed scale: SCALE_GAP instead of the engine's default gap
    // (a pane is made anew with each rebuild of the indicators, so it is set every time)
    const hug = (cell, x) => cell.chart.overrideYAxis?.({ paneId: paneOf(x), gap: { ...SCALE_GAP } });
    // The axis of an oscillator: no gap of the engine — the room is in pixels in createRange (the
    // whole scale and SCALE_GAP on a small chart, room for a level label otherwise; asked at each
    // range, so a resize of the layout or of the pane counts) — and the levels for labels
    const labelSize = (cell) => cell.chart.getStyles?.()?.yAxis?.tickText?.size || 12;
    const oscAxis = (cell, x) =>
      cell.chart.overrideYAxis?.({
        paneId: paneOf(x),
        gap: { top: 0, bottom: 0 },
        createRange: ({ chart, paneId, defaultRange }) => {
          const price = chart?.getSize?.('candle_pane', 'main');
          const small = !price || price.width < ZONE_RULES.tinyW || price.height < ZONE_RULES.tinyH;
          const room = Math.ceil(labelSize(cell) / 2) + LABEL_GAP;
          const height = chart?.getSize?.(paneId || paneOf(x), 'main')?.height;
          return oscRange(defaultRange, OSC_LEVELS[x.n]?.scale, small, height, small ? SCALE_GAP : { top: room, bottom: room });
        },
        createTicks: ({ range, bounding, defaultTicks }) => {
          const z = zoneOf(x.n, x.s?.z);
          const ticks = z && levelTicks(range, bounding?.height, [z.hi, z.lo, z.m, ...(z.scale || [])], labelSize(cell), (v) => v.toFixed(2));
          return ticks || defaultTicks;
        },
      });

    // The engine indicators of a chart get the scale and the painter: at once after they are made.
    // `axes` — set the gaps too (a change of the levels does not: a scale dragged by hand stays)
    function apply(cell, axes = true) {
      if (!cell?.chart?.overrideIndicator) return;
      for (const x of cell.st.inds) {
        if (x.main || x.h === 1) continue;
        if (!OSC_LEVELS[x.n]) {
          // Any other pane indicator with a fixed scale of its own (the pack's `scale`)
          if (axes && fixedScale(engineOf(cell, x))) hug(cell, x);
          continue;
        }
        const z = zoneOf(x.n, x.s?.z);
        const had = engineOf(cell, x)?.draw;
        cell.chart.overrideIndicator({
          name: x.n,
          paneId: paneOf(x),
          // The levels the scale always holds (the engine widens its range to minValue / maxValue)
          ...(z.scale ? { minValue: z.lo, maxValue: z.hi } : {}),
          // Two decimals on the scale and in the legend, as an oscillator is read ("100.0000" was the engine's own)
          precision: 2,
          draw: painter(cell, x, typeof had === 'function' && !had[OWN] ? had : null),
        });
        if (axes && z.scale) oscAxis(cell, x);
      }
    }
    ctx.on('cell:indicators', (cell) => apply(cell));
    for (const cell of ctx.cells()) apply(cell);

    // A change from the settings window: kept in `s.z` (only the difference), drawn at once
    const put = (cell, x, patch) => {
      const now = zoneOf(x.n, x.s?.z);
      const wish = { u: now.u, d: now.d, m: now.m, cu: now.cu, cd: now.cd, cb: now.cb, ac: now.ac, f: now.fill ? 1 : 0, b: now.band ? 1 : 0, a: now.ma, ...patch };
      const z = zoneDiff(x.n, wish);
      const s = ctx.C.normIndLook({ ...(x.s || {}), z });
      if (s) x.s = s;
      else delete x.s;
      ctx.save();
      apply(cell, false);
      cell.chart.resize?.();
    };

    // The settings window of an indicator (event 'popup', name 'indicator'): the levels and the zones
    ctx.on('popup', (name, box, cell, x) => {
      if (name !== 'indicator' || !box || !cell || !x || x.main || !OSC_LEVELS[x.n]) return;
      const { el, btn, esc } = ctx.ui;
      const part = el('div', 'fc-osc');
      box.appendChild(part);
      const fill = () => {
        part.textContent = '';
        const z = zoneOf(x.n, x.s?.z);
        const t = tone();
        const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : rgbHex(c) || '#888888');
        part.appendChild(el('div', 'fc-hint', esc(T('Levels'))));
        const row = (label, ...nodes) => {
          const r = el('div', 'fc-iset-row');
          const l = el('span', 'fc-iset-l');
          l.textContent = label;
          r.append(l, ...nodes);
          part.appendChild(r);
          return r;
        };
        const number = (value, label, onSet, { blank = false, min, max, step = 'any' } = {}) => {
          const n = el('input', 'fc-ip');
          n.type = 'number';
          n.step = String(step);
          if (min !== undefined) n.min = String(min);
          if (max !== undefined) n.max = String(max);
          n.value = value === null ? '' : String(value);
          if (blank) n.placeholder = '—';
          n.setAttribute('aria-label', label);
          n.addEventListener('change', () => {
            const raw = String(n.value).trim();
            const v = Number(raw);
            if (raw === '' && blank) onSet(null);
            else if (raw !== '' && Number.isFinite(v)) onSet(v);
            else n.value = value === null ? '' : String(value);
          });
          return n;
        };
        const color = (value, label, key) => {
          const c = el('input', 'fc-draw-color');
          c.type = 'color';
          c.value = hex(value);
          c.setAttribute('aria-label', label);
          c.addEventListener('change', () => put(cell, x, { [key]: c.value.toLowerCase() }));
          return c;
        };
        const check = (label, on, onSet, ...nodes) => {
          const r = el('label', 'fc-iset-check');
          const b = el('input');
          b.type = 'checkbox';
          b.checked = on;
          b.addEventListener('change', () => {
            onSet(b.checked);
            fill();
          });
          const s = el('span');
          s.textContent = label;
          r.append(b, s, ...nodes);
          part.appendChild(r);
          return r;
        };
        row(T('Upper level'), number(z.u, T('Upper level'), (v) => put(cell, x, { u: v })), color(z.cu || t.up, T('Color of the zone above'), 'cu'));
        row(T('Middle level'), number(z.m, T('Middle level'), (v) => put(cell, x, { m: v }), { blank: true }), el('span', 'fc-osc-gap'));
        row(T('Lower level'), number(z.d, T('Lower level'), (v) => put(cell, x, { d: v })), color(z.cd || t.down, T('Color of the zone below'), 'cd'));
        check(T('Fill beyond the levels'), z.fill, (on) => put(cell, x, { f: on ? 1 : 0 }));
        check(T('Background between the levels'), z.band, (on) => put(cell, x, { b: on ? 1 : 0 }), color(z.cb || t.accent, T('Background color'), 'cb'));
        if (OSC_LEVELS[x.n].ma) {
          const len = OSC_LEVELS[x.n].ma;
          check(
            T('Moving average'),
            z.ma > 0,
            (on) => put(cell, x, { a: on ? len : 0 }),
            number(z.ma || len, T('Length'), (v) => put(cell, x, { a: Math.max(1, Math.min(ZONE_RULES.maMax, Math.round(v))) }), { min: 1, max: ZONE_RULES.maMax, step: 1 }),
            color(z.ac || MA_COLOR, `${T('Moving average')}: ${T('Color')}`, 'ac')
          );
        }
        if (x.s?.z) {
          const reset = btn('fc-tf fc-osc-reset', esc(T('Default levels')));
          reset.addEventListener('click', () => {
            put(cell, x, { u: undefined, d: undefined, m: undefined, cu: '', cd: '', cb: '', ac: '', f: 1, b: 1, a: 0 });
            fill();
          });
          part.appendChild(reset);
        }
      };
      fill();
    });
  },
  css: '.fc-osc .fc-iset-row .fc-ip { width: 76px; } .fc-osc-gap { width: 26px; } .fc-osc .fc-iset-check .fc-ip { width: 60px; margin-left: auto; } .fc-osc-reset { margin: 8px 0 6px; padding: 4px 10px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); }',
};

// 'rgb(r, g, b)' → '#rrggbb' for a color field
function rgbHex(c) {
  const m = /^rgba?\(([^)]+)\)$/i.exec(String(c || '').trim());
  if (!m) return '';
  const rgb = m[1].split(',').slice(0, 3).map((v) => Math.round(Number.parseFloat(v)));
  if (rgb.length < 3 || rgb.some((v) => !Number.isFinite(v) || v < 0 || v > 255)) return '';
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
