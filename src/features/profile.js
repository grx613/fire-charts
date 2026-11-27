// Fire Charts feature: volume profile — how much was traded at each price.
//
// 1. The indicator "VP" (Indicators → On the price chart): a horizontal
//    histogram along the edge of the main pane for the bars that are on screen
//    now; it follows scrolling and zooming. The thickest row is the point of
//    control (POC, a dashed line across the chart), the rows around it that
//    hold 70% of the volume are the value area (brighter; its borders are VAH
//    and VAL in the legend). Settings (the gear in the legend or in the
//    Indicators dialog): rows, value area %, width, side, value area and POC
//    on/off. They are the parameters of the indicator, so they are saved with
//    the chart like any other indicator.
// 2. The drawing tool "Volume profile of a range": two clicks pick a span of
//    bars, the profile of that span is drawn inside it.
//
// The numbers come from the bars the chart already has (the volume of a bar
// is spread evenly over its low–high range), so no host data is needed. A
// symbol without volume gets a short "No volume data" note instead of an
// empty histogram.
//
// Host options: createFireChart(el, { features: { profile: { rows: 28, area: 70, width: 26, left: false, va: true, poc: true } } })
// set the defaults of a newly added profile; `profile: false` switches the module off.
import strings from './profile.i18n.js';

export const NAME = 'VP';
export const TOOL = 'rangeProfile';
export const DEFAULTS = { rows: 28, area: 70, width: 26, left: false, va: true, poc: true };
const BOUNDS = { rows: [4, 200], area: [10, 100], width: [5, 80] };

/** True when at least one bar has traded volume. */
export const hasVolume = (bars) => Array.isArray(bars) && bars.some((b) => Number(b?.volume) > 0);

/**
 * Volume by price. `bars` are { open, high, low, close, volume }; the price
 * range [lo, hi] (by default — from the lowest low to the highest high of the
 * bars with volume) is cut into `rows` equal rows. The volume of a bar is
 * shared between the rows its low–high range covers, in proportion to the
 * overlap; a bar that closed not lower than it opened goes to `up`, the
 * other — to `down`. POC is the first row with the largest total. The value
 * area grows from the POC one row at a time, taking the thicker neighbour
 * (the upper one on a tie), until it holds `area` (0…1) of all volume.
 * Returns null when there is no volume or no price range.
 *   { lo, hi, size, up, down, total, max, sum, poc, from, to, pocPrice, vah, val }
 * `poc`, `from` and `to` are row numbers (0 — the lowest row); `pocPrice` is
 * the middle of the POC row, `val` and `vah` — the lower and upper border of
 * the value area.
 */
export function volumeProfile(bars, { rows = DEFAULTS.rows, area = DEFAULTS.area / 100, lo, hi } = {}) {
  if (!hasVolume(bars)) return null;
  const n = Math.max(1, Math.min(1000, Math.floor(Number(rows)) || DEFAULTS.rows));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = Infinity;
    hi = -Infinity;
    for (const b of bars) {
      if (!(Number(b?.volume) > 0)) continue;
      if (Number(b.low) < lo) lo = Number(b.low);
      if (Number(b.high) > hi) hi = Number(b.high);
    }
  }
  if (!(hi > lo)) return null;
  const size = (hi - lo) / n;
  const up = new Array(n).fill(0);
  const down = new Array(n).fill(0);
  const row = (p) => Math.min(n - 1, Math.max(0, Math.floor((p - lo) / size)));
  for (const b of bars) {
    const v = Number(b?.volume);
    if (!(v > 0)) continue;
    const side = Number(b.close) >= Number(b.open) ? up : down;
    const l = Number(b.low);
    const h = Number(b.high);
    if (!(h > l)) {
      side[row(l)] += v;
      continue;
    }
    for (let i = row(l); i <= row(h); i++) {
      const part = Math.min(h, lo + (i + 1) * size) - Math.max(l, lo + i * size);
      if (part > 0) side[i] += (v * part) / (h - l);
    }
  }
  const total = up.map((u, i) => u + down[i]);
  let max = 0;
  let sum = 0;
  for (const t of total) {
    if (t > max) max = t;
    sum += t;
  }
  if (!(max > 0)) return null;
  const poc = total.indexOf(max);
  const share = Math.min(1, Math.max(0, Number(area)));
  let from = poc;
  let to = poc;
  let got = max;
  while (got < sum * share && (from > 0 || to < n - 1)) {
    const below = from > 0 ? total[from - 1] : -1;
    const above = to < n - 1 ? total[to + 1] : -1;
    if (above >= below) got += total[++to];
    else got += total[--from];
  }
  return { lo, hi, size, up, down, total, max, sum, poc, from, to, pocPrice: lo + (poc + 0.5) * size, vah: lo + (to + 1) * size, val: lo + from * size };
}

const clamp = (v, [a, b], fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(b, Math.max(a, Math.round(Number(v)))) : fallback);

/**
 * Indicator parameters → settings. The parameters are numbers, as every
 * indicator keeps them: [rows, value area %, width %, side (0 — right,
 * 1 — left), value area (1/0), POC line (1/0)]. Anything missing or broken
 * falls back to `defaults`.
 */
export function profileSettings(params, defaults = DEFAULTS) {
  const p = Array.isArray(params) ? params : [];
  const d = { ...DEFAULTS, ...defaults };
  const flag = (v, fallback) => (v === 0 || v === 1 ? v === 1 : Boolean(fallback));
  return {
    rows: clamp(p[0], BOUNDS.rows, clamp(d.rows, BOUNDS.rows, DEFAULTS.rows)),
    area: clamp(p[1], BOUNDS.area, clamp(d.area, BOUNDS.area, DEFAULTS.area)),
    width: clamp(p[2], BOUNDS.width, clamp(d.width, BOUNDS.width, DEFAULTS.width)),
    left: flag(p[3], d.left),
    va: flag(p[4], d.va),
    poc: flag(p[5], d.poc),
  };
}
/** Settings → indicator parameters. */
export const profileParams = (s) => [s.rows, s.area, s.width, s.left ? 1 : 0, s.va ? 1 : 0, s.poc ? 1 : 0];

/** Index of the bar with this timestamp, or of the nearest earlier one (-1 — before the first bar). */
export function barIndex(bars, timestamp) {
  let a = 0;
  let b = bars.length - 1;
  let hit = -1;
  while (a <= b) {
    const m = (a + b) >> 1;
    if (bars[m].timestamp <= timestamp) {
      hit = m;
      a = m + 1;
    } else b = m - 1;
  }
  return hit;
}

// chart (engine instance) → its cell, and → what the last frame showed
const cellOf = new WeakMap();
const shown = new WeakMap();

export default {
  name: 'profile',
  order: 300,
  strings,
  tools: [TOOL],
  css: `
.fc-pop.fc-dialog.fc-profile-set { gap: 8px; padding: 12px; width: min(320px, calc(100% - 24px)); }
.fc-profile-set > b { font-size: 14px; }
.fc-profile-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; }
.fc-profile-row > span { flex: 1 1 auto; }
.fc-profile-row .fc-ip { width: 72px; }
.fc-profile-row input[type='checkbox'] { flex: none; width: 16px; height: 16px; margin: 0; accent-color: var(--fc-accent); }
.fc-profile-side { display: flex; gap: 2px; flex: none; }
.fc-profile-foot { display: flex; justify-content: flex-end; }
.fc-profile-foot .fc-tb { border-color: var(--fc-line); }
`,
  setup(ctx) {
    const { T, ui, K, theme } = ctx;
    const defaults = profileSettings(profileParams({ ...DEFAULTS, ...ctx.config }));
    let pal = null;
    const palette = () =>
      pal ||
      (pal = {
        up: theme.color('--fc-up', '#2ebd85'),
        down: theme.color('--fc-down', '#f6465d'),
        accent: theme.color('--fc-accent', '#6c8cff'),
        muted: theme.color('--fc-muted', '#8b949e'),
      });
    const forget = () => (pal = null);
    ctx.on('theme', forget);
    ctx.on('cell:look', forget);
    ctx.on('cell:create', (cell) => cellOf.set(cell.chart, cell));
    // The price as the axis prints it
    const priceText = (chart, v) => {
      const s = Number(v).toFixed(chart.getSymbol()?.pricePrecision ?? 2);
      return chart.getThousandsSeparator?.()?.format?.(s) ?? s;
    };
    // Heikin Ashi changes the highs and lows on screen; the profile is about real trades
    const barsOf = (chart) => {
      const list = chart.getDataList();
      const raw = cellOf.get(chart)?.raw;
      return raw && raw.length === list.length ? raw : list;
    };

    // ------------------------------------------------------------ the indicator: profile of the visible range
    // One profile per chart and frame: the same window is not counted twice
    function visibleProfile(chart, s) {
      const bars = barsOf(chart);
      // { from, to } are the bars on screen (`to` is exclusive)
      const range = chart.getVisibleRange?.() || {};
      const a = Math.max(0, Math.floor(range.from ?? 0));
      const b = Math.min(bars.length, Math.ceil(range.to ?? bars.length));
      const last = bars[b - 1];
      const key = `${a}:${b}:${bars.length}:${last?.timestamp}:${last?.close}:${last?.volume}:${s.rows}:${s.area}`;
      const was = shown.get(chart);
      if (was?.key === key) return was;
      const part = b > a ? bars.slice(a, b) : [];
      const view = { key, profile: volumeProfile(part, { rows: s.rows, area: s.area / 100 }), noVolume: part.length > 0 && !hasVolume(part) };
      shown.set(chart, view);
      return view;
    }
    function draw({ ctx: c, chart, indicator, bounding, yAxis }) {
      const s = profileSettings(indicator.calcParams, defaults);
      const { profile: p, noVolume } = visibleProfile(chart, s);
      const colors = palette();
      const w = bounding.width;
      if (!p) {
        if (noVolume) {
          c.globalCompositeOperation = 'source-over';
          c.font = `12px ${theme.font}`;
          c.fillStyle = colors.muted;
          c.textAlign = s.left ? 'left' : 'right';
          c.textBaseline = 'middle';
          c.fillText(T('No volume data'), s.left ? 10 : w - 10, bounding.height / 2);
        }
        return true;
      }
      // The pane is painted under the candles (zLevel -1): what is drawn first stays on top
      if (s.poc) {
        const y = Math.round(yAxis.convertToPixel(p.pocPrice)) + 0.5;
        c.strokeStyle = theme.alpha(colors.accent, 0.8);
        c.lineWidth = 1;
        c.setLineDash([5, 4]);
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
        c.setLineDash([]);
      }
      const zone = (w * s.width) / 100;
      const fills = { up: [theme.alpha(colors.up, 0.2), theme.alpha(colors.up, 0.45)], down: [theme.alpha(colors.down, 0.2), theme.alpha(colors.down, 0.45)] };
      for (let i = 0; i < p.total.length; i++) {
        if (!(p.total[i] > 0)) continue;
        const y1 = yAxis.convertToPixel(p.lo + (i + 1) * p.size);
        const y2 = yAxis.convertToPixel(p.lo + i * p.size);
        const top = Math.min(y1, y2);
        const h = Math.max(1, Math.abs(y2 - y1) - 1);
        const bright = !s.va || (i >= p.from && i <= p.to) ? 1 : 0;
        const wd = (p.down[i] / p.max) * zone;
        const wu = (p.up[i] / p.max) * zone;
        // Falling volume sits at the edge, rising volume next to it
        if (wd > 0) {
          c.fillStyle = fills.down[bright];
          c.fillRect(s.left ? 0 : w - wd, top, wd, h);
        }
        if (wu > 0) {
          c.fillStyle = fills.up[bright];
          c.fillRect(s.left ? wd : w - wd - wu, top, wu, h);
        }
      }
      return true;
    }
    function legend({ chart, indicator }) {
      const view = visibleProfile(chart, profileSettings(indicator.calcParams, defaults));
      const p = view.profile;
      const legends = p
        ? [{ title: 'POC ', value: priceText(chart, p.pocPrice) }, { title: 'VAH ', value: priceText(chart, p.vah) }, { title: 'VAL ', value: priceText(chart, p.val) }]
        : view.noVolume
          ? [{ title: T('No volume data'), value: '' }]
          : [];
      return { name: NAME, calcParamsText: '', legends };
    }
    function openSettings(cell, entry) {
      if (!cell || !entry) return;
      ui.openDialog('fc-profile-set', (box) => {
        const s = profileSettings(entry.p, defaults);
        const apply = () => {
          if (!ctx.cells().includes(cell)) return;
          entry.p = profileParams(s);
          ctx.save();
          cell.chart.overrideIndicator({ name: NAME, paneId: 'candle_pane', calcParams: entry.p });
        };
        box.appendChild(ui.el('b', '', ui.esc(T('Volume profile'))));
        const row = (label, control) => {
          const r = ui.el('label', 'fc-profile-row');
          r.append(ui.el('span', '', ui.esc(label)), control);
          box.appendChild(r);
          return control;
        };
        for (const [key, label] of [['rows', T('Rows')], ['area', T('Value area, %')], ['width', T('Width, % of the chart')]]) {
          const inp = ui.el('input', 'fc-ip');
          inp.type = 'number';
          [inp.min, inp.max] = BOUNDS[key];
          inp.step = '1';
          inp.value = s[key];
          inp.addEventListener('change', () => {
            s[key] = clamp(inp.value === '' ? null : Number(inp.value), BOUNDS[key], s[key]);
            inp.value = s[key];
            apply();
          });
          row(label, inp);
        }
        const side = ui.el('div', 'fc-profile-side');
        const sides = [[false, T('Right')], [true, T('Left')]].map(([left, label]) => {
          const b = ui.btn(`fc-tf${s.left === left ? ' on' : ''}`, ui.esc(label));
          b.addEventListener('click', () => {
            s.left = left;
            sides.forEach((x, i) => x.classList.toggle('on', (i === 1) === s.left));
            apply();
          });
          side.appendChild(b);
          return b;
        });
        const sideRow = ui.el('div', 'fc-profile-row');
        sideRow.append(ui.el('span', '', ui.esc(T('Side'))), side);
        box.appendChild(sideRow);
        for (const [key, label] of [['va', T('Highlight the value area')], ['poc', T('Point of control line')]]) {
          const inp = ui.el('input');
          inp.type = 'checkbox';
          inp.checked = s[key];
          inp.addEventListener('change', () => {
            s[key] = Boolean(inp.checked);
            apply();
          });
          row(label, inp);
        }
        const foot = ui.el('div', 'fc-profile-foot');
        const close = ui.btn('fc-tb', ui.esc(T('Close')));
        close.addEventListener('click', () => ui.closePop());
        foot.appendChild(close);
        box.appendChild(foot);
      });
    }
    ctx.indicators.register({
      name: NAME,
      title: T('Volume profile (visible range)'),
      main: true,
      group: 'volume',
      params: profileParams(defaults),
      settings: openSettings,
      template: { zLevel: -1, figures: [], calc: () => [], draw, createTooltipDataSource: legend },
    });

    // ------------------------------------------------------------ the drawing tool: profile of a picked span
    const spans = new WeakMap();
    function spanProfile(chart, overlay) {
      const bars = barsOf(chart);
      const idx = overlay.points.slice(0, 2).map((pt) => (Number.isFinite(pt?.timestamp) ? barIndex(bars, pt.timestamp) : Number.isFinite(pt?.dataIndex) ? pt.dataIndex : -1));
      const a = Math.max(0, Math.min(idx[0], idx[1]));
      const b = Math.min(bars.length - 1, Math.max(idx[0], idx[1]));
      const last = bars[b];
      const key = `${a}:${b}:${bars.length}:${last?.close}:${last?.volume}`;
      const was = spans.get(overlay);
      if (was?.key === key) return was;
      const part = b >= a ? bars.slice(a, b + 1) : [];
      const view = { key, profile: volumeProfile(part, { rows: defaults.rows, area: defaults.area / 100 }), noVolume: part.length > 0 && !hasVolume(part) };
      spans.set(overlay, view);
      return view;
    }
    K.registerOverlay({
      name: TOOL,
      totalStep: 3,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ chart, overlay, coordinates: c, bounding, yAxis }) => {
        if (c.length < 2) return [];
        const x0 = Math.min(c[0].x, c[1].x);
        const x1 = Math.max(c[0].x, c[1].x);
        const edges = { type: 'line', attrs: [{ coordinates: [{ x: x0, y: 0 }, { x: x0, y: bounding.height }] }, { coordinates: [{ x: x1, y: 0 }, { x: x1, y: bounding.height }] }], styles: { style: 'dashed' } };
        const { profile: p, noVolume } = spanProfile(chart, overlay);
        if (!p) return noVolume ? [edges, { type: 'text', ignoreEvent: true, attrs: { x: (x0 + x1) / 2, y: bounding.height / 2, text: T('No volume data'), align: 'center', baseline: 'middle' } }] : [edges];
        const colors = palette();
        const zone = Math.max(8, x1 - x0);
        const rects = { up0: [], up1: [], down0: [], down1: [] };
        for (let i = 0; i < p.total.length; i++) {
          if (!(p.total[i] > 0)) continue;
          const y1 = yAxis.convertToPixel(p.lo + (i + 1) * p.size);
          const y2 = yAxis.convertToPixel(p.lo + i * p.size);
          const y = Math.min(y1, y2);
          const height = Math.max(1, Math.abs(y2 - y1) - 1);
          const bright = i >= p.from && i <= p.to ? 1 : 0;
          const wd = (p.down[i] / p.max) * zone;
          const wu = (p.up[i] / p.max) * zone;
          if (wd > 0) rects[`down${bright}`].push({ x: x0, y, width: wd, height });
          if (wu > 0) rects[`up${bright}`].push({ x: x0 + wd, y, width: wu, height });
        }
        const yPoc = yAxis.convertToPixel(p.pocPrice);
        const fill = (list, color, a) => ({ type: 'rect', ignoreEvent: true, attrs: list, styles: { style: 'fill', color: theme.alpha(color, a), borderSize: 0 } });
        return [
          fill(rects.down0, colors.down, 0.22),
          fill(rects.down1, colors.down, 0.48),
          fill(rects.up0, colors.up, 0.22),
          fill(rects.up1, colors.up, 0.48),
          edges,
          { type: 'line', attrs: { coordinates: [{ x: x0, y: yPoc }, { x: x1, y: yPoc }] } },
          { type: 'text', ignoreEvent: true, attrs: { x: x0 + 4, y: yPoc - 3, text: `POC ${priceText(chart, p.pocPrice)}`, baseline: 'bottom' } },
        ].filter((f) => f.type !== 'rect' || f.attrs.length);
      },
    });
    ctx.tools.add('measure', {
      name: TOOL,
      title: T('Volume profile of a range'),
      icon: ui.icon('<path d="M4 3v14M16 3v14" stroke-dasharray="2 2"/><path d="M4 6h5M4 9h9M4 12h7M4 15h3"/>'),
    });
  },
};
