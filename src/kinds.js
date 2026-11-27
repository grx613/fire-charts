// Fire Charts — the chart kinds the engine does not draw by itself. The core
// loads this file on demand: when a chart of such a kind is on screen or the
// user picks one in the "Chart type" menu (fire-charts.js, needKinds).
//
// Two groups (their keys are in calc.js, CHART_TYPES):
//   - other drawings of the same candles: high-low bars, columns, a line with
//     markers, a step line, a baseline (the area above and below a level);
//   - kinds with an axis of their own, built by series.js: Renko, line break,
//     Kagi, point and figure, range bars. Renko, line break and range bars
//     are drawn by the engine as candles; Kagi and point and figure — here.
// What is drawn here goes through one hidden indicator of the price pane
// (its draw callback); the engine's own candles are made transparent for
// these kinds (themeStyles in the core), so the axes, the crosshair, the
// legend and the last-price mark stay the engine's.
import { buildKind, TIMELESS } from './series.js';
import strings from './kinds.i18n.js';

export { strings, TIMELESS };
/** Kinds drawn by this file instead of the engine's candles. */
export const DRAWN = ['hl', 'columns', 'markers', 'step', 'baseline', 'kagi', 'pnf'];
const IND = 'FCKIND';
const IND_ID = 'fc_kind';

/**
 * env: { K, C, T, theme, ui, cellOf(chart), save(), reload(cell), look(cell) }
 * Returns { transform(cell, bars, fresh), attach(cell), settings(cell), box(cell) }.
 */
export function createKinds(env) {
  const { K, C, T, theme, ui } = env;

  // ---------------------------------------------------------------- bars of the kinds with their own axis
  // The block of a chart is found once per load and kept while the chart is
  // refreshed: a block that follows every new candle would rebuild the whole chart
  function transform(cell, bars, fresh) {
    const kind = cell.st.type;
    if (!TIMELESS.includes(kind)) return bars;
    const p = C.kindParams(cell.st, kind) || {};
    const kept = !fresh && cell.kind?.type === kind && cell.kind.box > 0 ? cell.kind.box : 0;
    const got = buildKind(kind, bars, { box: kept || (p.mode === 1 && p.size > 0 ? p.size : 0), mode: 'atr', len: p.len, lines: p.lines, reversal: p.rev });
    cell.kind = { type: kind, box: got.box };
    return got.bars;
  }

  // ---------------------------------------------------------------- drawing
  const colors = () => ({ up: theme.color('--fc-up', '#3fb950'), down: theme.color('--fc-down', '#f85149'), accent: theme.color('--fc-accent', '#2f81f7'), bg: theme.bg() });
  function draw({ ctx: g, chart, bounding, xAxis, yAxis }) {
    const cell = env.cellOf(chart);
    const kind = cell?.st.type;
    if (!cell || !DRAWN.includes(kind)) return true;
    const bars = chart.getDataList();
    const range = chart.getVisibleRange?.() || {};
    const from = Math.max(0, Math.floor(range.from ?? 0) - 1);
    const to = Math.min(bars.length, Math.ceil(range.to ?? bars.length) + 1);
    if (to <= from) return true;
    const c = colors();
    const x = (i) => xAxis.convertToPixel(i);
    const y = (v) => yAxis.convertToPixel(v);
    const space = Math.max(1, chart.getBarSpace?.()?.gapBar ?? chart.getBarSpace?.()?.bar ?? 6);
    g.save();
    g.setLineDash([]);
    g.lineJoin = 'round';
    g.lineCap = 'butt';
    if (kind === 'hl' || kind === 'columns') {
      const w = Math.max(1, Math.floor(space * 0.8));
      const floor = bounding.height;
      for (let i = from; i < to; i++) {
        const b = bars[i];
        const rising = kind === 'hl' ? b.close >= b.open : i === 0 || b.close >= bars[i - 1].close;
        g.fillStyle = theme.alpha(rising ? c.up : c.down, kind === 'hl' ? 0.85 : 0.6);
        const top = kind === 'hl' ? y(b.high) : y(b.close);
        const bottom = kind === 'hl' ? y(b.low) : floor;
        g.fillRect(Math.round(x(i) - w / 2), Math.round(top), w, Math.max(1, Math.round(bottom - top)));
      }
    } else if (kind === 'markers' || kind === 'step' || kind === 'baseline') {
      const path = () => {
        g.beginPath();
        for (let i = from; i < to; i++) {
          const yy = y(bars[i].close);
          if (i === from) g.moveTo(x(i), yy);
          else if (kind === 'step') {
            g.lineTo(x(i), y(bars[i - 1].close));
            g.lineTo(x(i), yy);
          } else g.lineTo(x(i), yy);
        }
      };
      if (kind === 'baseline') {
        // The level stands at a share of the height of the closes on screen
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = Math.max(0, Math.floor(range.from ?? 0)); i < Math.min(bars.length, Math.ceil(range.to ?? bars.length)); i++) {
          lo = Math.min(lo, bars[i].close);
          hi = Math.max(hi, bars[i].close);
        }
        const pct = (C.kindParams(cell.st, 'baseline')?.pct ?? 50) / 100;
        const base = y(lo + (hi - lo) * pct);
        const half = (above) => {
          g.save();
          g.beginPath();
          g.rect(0, above ? 0 : base, bounding.width, above ? base : Math.max(0, bounding.height - base));
          g.clip();
          const col = above ? c.up : c.down;
          path();
          g.lineTo(x(to - 1), base);
          g.lineTo(x(from), base);
          g.closePath();
          g.fillStyle = theme.alpha(col, 0.18);
          g.fill();
          path();
          g.strokeStyle = col;
          g.lineWidth = 2;
          g.stroke();
          g.restore();
        };
        half(true);
        half(false);
        g.strokeStyle = theme.alpha(theme.color('--fc-text', '#e6edf3'), 0.45);
        g.lineWidth = 1;
        g.setLineDash([4, 4]);
        g.beginPath();
        g.moveTo(0, Math.round(base) + 0.5);
        g.lineTo(bounding.width, Math.round(base) + 0.5);
        g.stroke();
      } else {
        path();
        g.strokeStyle = c.accent;
        g.lineWidth = 2;
        g.stroke();
        if (kind === 'markers' && space >= 5) {
          const r = Math.min(3.5, Math.max(2, space / 3));
          for (let i = from; i < to; i++) {
            g.beginPath();
            g.arc(x(i), y(bars[i].close), r, 0, Math.PI * 2);
            g.fillStyle = c.bg;
            g.fill();
            g.strokeStyle = c.accent;
            g.lineWidth = 1.5;
            g.stroke();
          }
        }
      }
    } else if (kind === 'kagi') {
      // A thick rising line (above the previous high) and a thin falling one
      const pen = (thick) => {
        g.strokeStyle = thick ? c.up : c.down;
        g.lineWidth = thick ? 3 : 1.2;
      };
      const seg = (x1, y1, x2, y2, thick) => {
        pen(thick);
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
        g.stroke();
      };
      for (let i = from; i < to; i++) {
        const b = bars[i];
        const xi = Math.round(x(i)) + 0.5;
        const thick = Boolean(b.thick);
        if (i > 0) seg(Math.round(x(i - 1)) + 0.5, y(b.open), xi, y(b.open), thick);
        if (typeof b.flip === 'number') {
          seg(xi, y(b.open), xi, y(b.flip), thick);
          seg(xi, y(b.flip), xi, y(b.close), !thick);
        } else seg(xi, y(b.open), xi, y(b.close), thick);
      }
    } else if (kind === 'pnf') {
      for (let i = from; i < to; i++) {
        const b = bars[i];
        const box = Number(b.box) > 0 ? b.box : cell.kind?.box;
        if (!(box > 0)) continue;
        const rising = b.close >= b.open;
        const lo = Math.min(b.open, b.close);
        const n = Math.max(1, Math.round(Math.abs(b.close - b.open) / box));
        const h = Math.abs(y(lo) - y(lo + box));
        const r = Math.max(1, Math.min(space, h) / 2 - 1);
        g.strokeStyle = rising ? c.up : c.down;
        g.lineWidth = r < 3 ? 1 : 1.5;
        // Glyphs too small to read become one solid column
        if (r < 2) {
          g.fillStyle = g.strokeStyle;
          const w = Math.max(2, Math.round(Math.min(space * 0.6, 6)));
          g.fillRect(Math.round(x(i) - w / 2), y(lo + n * box), w, Math.max(1, y(lo) - y(lo + n * box)));
          continue;
        }
        g.beginPath();
        for (let k = 0; k < n; k++) {
          const cy = y(lo + (k + 0.5) * box);
          if (cy < -h || cy > bounding.height + h) continue;
          const cx = x(i);
          if (rising) {
            g.moveTo(cx - r, cy - r);
            g.lineTo(cx + r, cy + r);
            g.moveTo(cx + r, cy - r);
            g.lineTo(cx - r, cy + r);
          } else {
            g.moveTo(cx + r, cy);
            g.arc(cx, cy, r, 0, Math.PI * 2);
          }
        }
        g.stroke();
      }
    }
    g.restore();
    return true;
  }
  K.registerIndicator({ name: IND, shortName: '', series: 'price', precision: 2, figures: [], calc: (bars) => bars.map(() => ({})), draw, createTooltipDataSource: () => ({ name: '', calcParamsText: '', legends: [], features: [] }) });

  // The drawing indicator stands on the price pane only while the chart is of a drawn kind
  function attach(cell) {
    const want = DRAWN.includes(cell.st.type);
    const has = Boolean(cell.kindOn);
    if (want && !has) cell.chart.createIndicator({ name: IND, id: IND_ID, paneId: 'candle_pane' }, true);
    else if (!want && has) cell.chart.removeIndicator({ paneId: 'candle_pane', name: IND });
    cell.kindOn = want;
  }

  // ---------------------------------------------------------------- settings
  const FIELDS = {
    mode: { title: 'Block size', options: [[0, 'By volatility (ATR)'], [1, 'Fixed']] },
    size: { title: 'Size, in price units', step: 'any', min: 0 },
    len: { title: 'ATR length, candles', step: 1 },
    rev: { title: 'Boxes to reverse', step: 1 },
    lines: { title: 'Lines to break', step: 1 },
    pct: { title: 'Level, % of the height', step: 1 },
  };
  const HINT = {
    renko: 'A brick appears when the closing price moves by one block.',
    linebreak: 'A line against the trend needs a close beyond the last lines.',
    kagi: 'The line turns when the closing price comes back by one block.',
    pnf: 'X — the price rose by a box, O — it fell; closing prices only.',
    range: 'Every complete bar is exactly one block high.',
    baseline: 'The area above the level is painted as growth, below it — as a fall.',
  };
  /** The settings window of the chart's kind; `kind` — another kind to edit. */
  function settings(cell, kind = cell.st.type) {
    const spec = C.KIND_PARAMS[kind];
    if (!spec) return;
    const now = C.kindParams(cell.st, kind);
    ui.openDialog('fc-kind-dialog', (p) => {
      const head = ui.el('div', 'fc-dialog-h');
      const close = ui.btn('fc-ib', ui.icon('<path d="M5 5l10 10M15 5L5 15"/>'), T('Close'));
      close.addEventListener('click', () => ui.closePop());
      head.append(ui.el('b', '', ui.esc(T('Chart type settings'))), close);
      const form = ui.el('form', 'fc-kind-form');
      const inputs = {};
      for (const [k, min, max] of spec) {
        const f = FIELDS[k];
        const row = ui.el('label', 'fc-kind-row');
        row.appendChild(ui.el('span', '', ui.esc(T(f.title))));
        let input;
        if (f.options) {
          input = ui.el('select');
          for (const [v, label] of f.options) {
            const o = ui.el('option', '', ui.esc(T(label)));
            o.value = String(v);
            input.appendChild(o);
          }
          input.value = String(now[k]);
        } else {
          input = ui.el('input');
          input.type = 'number';
          input.inputMode = 'decimal';
          input.step = String(f.step);
          input.min = String(min);
          input.max = String(max);
          input.value = k === 'size' && !(now.size > 0) ? String(cell.kind?.type === kind ? cell.kind.box : '') : String(now[k]);
        }
        inputs[k] = input;
        row.appendChild(input);
        form.appendChild(row);
      }
      const sync = () => {
        if (!inputs.mode) return;
        const fixed = inputs.mode.value === '1';
        if (inputs.size) inputs.size.closest('label').hidden = !fixed;
        if (inputs.len) inputs.len.closest('label').hidden = fixed;
      };
      inputs.mode?.addEventListener('change', sync);
      sync();
      const note = ui.el('p', 'fc-hint', ui.esc(`${T(HINT[kind])}${cell.kind?.type === kind && cell.kind.box > 0 ? ` ${T('Block now')}: ${cell.kind.box}.` : ''}`));
      const foot = ui.el('div', 'fc-kind-foot');
      const ok = ui.btn('fc-tb on', ui.esc(T('Apply')));
      ok.type = 'submit';
      const reset = ui.btn('fc-tb', ui.esc(T('Defaults')));
      foot.append(reset, ok);
      form.append(note, foot);
      const apply = (values) => {
        const tp = { ...(cell.st.tp || {}) };
        if (values) tp[kind] = values;
        else delete tp[kind];
        // Through the normalizer of the state: limits and defaults are its business
        const clean = C.normCell({ ...cell.st, tp }, cell.st.ref)?.tp;
        if (clean) cell.st.tp = clean;
        else delete cell.st.tp;
        env.save();
        ui.closePop();
        if (cell.st.type !== kind) return;
        if (TIMELESS.includes(kind)) env.reload(cell);
        else env.look(cell);
      };
      reset.addEventListener('click', () => apply(null));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const values = {};
        for (const [k] of spec) values[k] = Number(inputs[k].value);
        if (values.mode === 1 && !(values.size > 0)) return inputs.size.focus();
        apply(values);
      });
      p.append(head, form);
    });
  }

  return { transform, attach, settings, box: (cell) => (cell.kind?.type === cell.st.type ? cell.kind.box : 0) };
}
