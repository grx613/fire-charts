// Fire Charts feature: volume on the price chart — the bars of traded volume
// along the bottom of the price pane, as most terminals show them by default.
//
// The built-in VOL indicator takes a pane of its own; on a small chart (an
// embedded one, a cell of a 16-chart layout) that pane costs the candles too
// much height. This indicator ("VOLP", Indicators → On the price chart) draws
// the same bars inside the price pane: the tallest bar of the candles on
// screen takes `height` percent of the pane, the price scale is not touched.
// Its only setting is that height — the parameter of the indicator, saved
// with the chart like any other. A candle without volume has no bar; a symbol
// without volume shows nothing at all.
//
// The built-in VOL draws moving averages of the volume over its columns; the
// settings window of VOL (the gear of its legend) has a switch "Moving averages":
// off, the item of cell.st.inds gets `s.ma: 0` and the engine gets no lengths
// (C.engineParams) — the columns only. Its lengths `p` stay in the item, so the
// averages come back as they were; an item without the field (every chart saved
// before) is drawn with the averages, as always.
//
// Host options: createFireChart(el, { features: { volume: { height: 20 } } })
// set the default height; `volume: false` switches the module off.
import strings from './volume.i18n.js';

export const NAME = 'VOLP';
export const DEFAULTS = { height: 20 };
const HEIGHT = [5, 60];

/** The height setting (percent of the pane) from indicator parameters or host options. */
export const volumeHeight = (params, fallback = DEFAULTS.height) => {
  const v = Number(Array.isArray(params) ? params[0] : params);
  return Number.isFinite(v) && v >= HEIGHT[0] && v <= HEIGHT[1] ? v : fallback;
};

/**
 * Bars of the candles [from, to) of `bars` for a zone `zone` pixels high:
 * { max, list: [{ i, h, up }] } — `h` is the height of the bar in pixels (the
 * largest volume of the span takes the whole zone, a tiny one is still half a
 * pixel), `up` — the candle closed not lower than it opened. Candles without
 * volume are left out; null when the span has no volume at all.
 */
export function volumeBars(bars, from, to, zone) {
  const a = Math.max(0, Math.floor(from) || 0);
  const b = Math.min(Array.isArray(bars) ? bars.length : 0, Math.ceil(to) || 0);
  let max = 0;
  for (let i = a; i < b; i++) max = Math.max(max, Number(bars[i]?.volume) || 0);
  if (!(max > 0) || !(zone > 0)) return null;
  const list = [];
  for (let i = a; i < b; i++) {
    const v = Number(bars[i]?.volume);
    if (!(v > 0)) continue;
    list.push({ i, h: Math.max(0.5, (v / max) * zone), up: Number(bars[i].close) >= Number(bars[i].open) });
  }
  return { max, list };
}

/** A volume as a short text: 1.2M, 345K, 5.93. */
export function volumeText(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return '';
  const unit = (x, s) => `${x < 100 ? Math.round(x * 10) / 10 : Math.round(x)}${s}`;
  if (n >= 1e12) return unit(n / 1e12, 'T');
  if (n >= 1e9) return unit(n / 1e9, 'B');
  if (n >= 1e6) return unit(n / 1e6, 'M');
  if (n >= 1e4) return unit(n / 1e3, 'K');
  return String(n < 10 ? Math.round(n * 100) / 100 : n < 100 ? Math.round(n * 10) / 10 : Math.round(n));
}

/** The look of a VOL item with its moving averages on or off: `ma: 0` added or taken away, the rest kept. */
export function withAverages(look, on) {
  const s = { ...(look && typeof look === 'object' ? look : {}) };
  if (on) delete s.ma;
  else s.ma = 0;
  return Object.keys(s).length ? s : undefined;
}

const CSS = '.fc-volume-ma { display: flex; align-items: center; gap: 8px; padding: 4px 2px; cursor: pointer; } .fc-volume-ma input { margin: 0; }';

export default {
  name: 'volume',
  order: 205,
  strings,
  css: CSS,
  setup(ctx) {
    const { T, theme } = ctx;
    const fallback = volumeHeight(ctx.config.height);
    let pal = null;
    const palette = () => pal || (pal = { up: theme.alpha(theme.color('--fc-up', '#2ebd85'), 0.42), down: theme.alpha(theme.color('--fc-down', '#f6465d'), 0.42) });
    const forget = () => (pal = null);
    ctx.on('theme', forget);
    ctx.on('cell:look', forget);

    function draw({ ctx: c, chart, indicator, bounding, xAxis }) {
      const bars = chart.getDataList();
      const range = chart.getVisibleRange?.() || {};
      const zone = (bounding.height * volumeHeight(indicator.calcParams, fallback)) / 100;
      const view = volumeBars(bars, range.from ?? 0, range.to ?? bars.length, zone);
      if (!view) return true;
      const space = chart.getBarSpace?.() || {};
      const w = Math.max(1, Number(space.gapBar) || Number(space.bar) * 0.7 || 1);
      const colors = palette();
      for (const side of [true, false]) {
        c.fillStyle = side ? colors.up : colors.down;
        for (const b of view.list) {
          if (b.up !== side) continue;
          const x = xAxis.convertToPixel(b.i);
          c.fillRect(x - w / 2, bounding.height - b.h, w, b.h);
        }
      }
      return true;
    }
    // The legend line: the volume of the candle under the crosshair (of the last one without it)
    function legend({ chart, crosshair }) {
      const bars = chart.getDataList();
      const bar = crosshair?.kLineData || bars[bars.length - 1];
      const text = Number(bar?.volume) > 0 ? volumeText(bar.volume) : '—';
      return { name: T('Vol'), calcParamsText: '', legends: [{ title: '', value: text }] };
    }
    // The settings window of the built-in VOL: its moving averages on or off
    ctx.on('popup', (name, box, cell, entry) => {
      if (name !== 'indicator' || !box || !cell || entry?.n !== 'VOL') return;
      const row = ctx.ui.el('label', 'fc-volume-ma');
      const c = ctx.ui.el('input');
      c.type = 'checkbox';
      c.checked = entry.s?.ma !== 0;
      c.addEventListener('change', () => {
        const s = withAverages(entry.s, c.checked);
        if (s) entry.s = s;
        else delete entry.s;
        ctx.save();
        ctx.applyIndicators(cell);
        // the window is built again: its rows of lines follow the averages
        if (cell.st.inds.includes(entry)) ctx.indicators.settings(cell, entry);
      });
      const t = ctx.ui.el('span');
      t.textContent = T('Moving averages');
      row.append(c, t);
      box.appendChild(row);
    });
    ctx.indicators.register({
      name: NAME,
      title: T('Volume on the price chart'),
      main: true,
      params: [fallback],
      // Under the candles (zLevel -1); no figures of its own, so the price scale does not see it
      template: { zLevel: -1, figures: [], calc: () => [], draw, createTooltipDataSource: legend },
    });
  },
};
