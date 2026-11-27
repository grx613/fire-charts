// Fire Charts feature: position and range tools in the "measure" group of the
// left toolbar.
//
//   Long position / Short position — one click puts the entry; the drawing
//     shows the target zone and the stop zone with their price and percent,
//     the reward-to-risk ratio and, when the account size and the risk per
//     trade are set for the drawing, the quantity and the money at risk. The
//     defaults: the stop one ATR(14) away (2% of the price when there are too
//     few bars), the target at two risks. Three handles: the entry (left),
//     the target and the stop (right; they also set the width). Once the bars
//     after the entry reach the target or the stop — whichever comes first —
//     the path to it is filled and the label says so; before that the fill
//     follows the last close.
//   Price range, Date range — a measured span: the change in price and
//     percent, or the number of bars and the time between two points.
//
// The drawings are ordinary drawings of the terminal: saved with the symbol,
// undo and redo, lock, hide, color. The account size and the risk of a
// position live in the text of its drawing ("a=10000;r=1"); the last values
// entered are the defaults of new positions (state.x.positions).
//
// The math is in the pure functions exported by name below.
import strings from './positions.i18n.js';

/** Rules of a new position and of its settings. */
export const POSITION_RULES = { atr: 14, atrMult: 1, pct: 2, reward: 2, spanShare: 8, spanMin: 6, spanMax: 60, maxAccount: 1e12, maxRisk: 100, shortBelow: 480 };
/** Names of the tools this module adds (the terminal and its host count them). */
export const POSITION_TOOLS = ['longPosition', 'shortPosition', 'priceRange', 'dateRange'];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(Math.max(v, Math.min(lo, hi)), Math.max(lo, hi));
const round2 = (v) => Math.round(v * 100) / 100;

/** Average true range of the last `period` bars, or null when there are too few of them or the range is zero. */
export function atrOf(bars, period = POSITION_RULES.atr) {
  if (!Array.isArray(bars) || !(period > 0) || bars.length < period + 1) return null;
  let sum = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const b = bars[i];
    const prev = bars[i - 1].close;
    sum += Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev));
  }
  const atr = sum / period;
  return fin(atr) && atr > 0 ? atr : null;
}

/**
 * Target and stop of a new position: the stop one ATR from the entry (a
 * percent of the price when the bars do not give an ATR or it is not smaller
 * than the price itself), the target at `reward` risks on the other side.
 */
export function defaultLevels(side, entry, bars, rules = POSITION_RULES) {
  if (!fin(entry)) return null;
  const atr = atrOf(bars, rules.atr);
  const byPct = (Math.abs(entry) * rules.pct) / 100 || 1;
  let risk = atr === null ? byPct : atr * rules.atrMult;
  if (entry > 0 && risk >= entry) risk = byPct;
  const dir = side === 'short' ? -1 : 1;
  return { target: entry + dir * risk * rules.reward, stop: entry - dir * risk };
}

/**
 * A position in numbers: reward and risk as price distances, signed percent
 * of the entry for the target and the stop, reward-to-risk ratio. Null when
 * the three prices are not a position of that side (the target must be on the
 * profit side of the entry and the stop on the other one).
 */
export function positionStats(side, entry, target, stop) {
  if (![entry, target, stop].every(fin)) return null;
  const dir = side === 'short' ? -1 : 1;
  const reward = (target - entry) * dir;
  const risk = (entry - stop) * dir;
  if (!(reward > 0) || !(risk > 0)) return null;
  const pct = (v) => (entry ? ((v - entry) / Math.abs(entry)) * 100 : null);
  return { side: dir < 0 ? 'short' : 'long', entry, target, stop, reward, risk, targetPct: pct(target), stopPct: pct(stop), ratio: reward / risk };
}

/**
 * Position size from the account and the share of it put at risk: the money
 * lost at the stop, the quantity that loses exactly that, and what the
 * quantity costs at the entry.
 */
export function positionSize({ account, risk, entry, stop } = {}) {
  if (![account, risk, entry, stop].every(fin) || !(account > 0) || !(risk > 0) || entry === stop) return null;
  const money = (account * risk) / 100;
  const qty = money / Math.abs(entry - stop);
  return { money, qty, value: qty * Math.abs(entry) };
}

// First bar later than the moment `t` (bars are sorted by time)
function firstAfter(bars, t) {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].timestamp <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * What the price did after the entry. Looks at the bars later than `from`
 * (the bar of the entry itself is not counted: what happened inside it came
 * before the entry) and not later than `to`. Returns the first level reached:
 * { hit: 'target' | 'stop', index, timestamp, price, bars }, or, when neither
 * was reached, { hit: null, … } with the last bar looked at and its close
 * (index -1 when there were no bars). A bar that covers both levels counts as
 * the stop: the order inside a bar is unknown, the cautious reading is taken.
 */
export function positionOutcome(side, target, stop, bars, from, to = Infinity) {
  const none = { hit: null, index: -1, timestamp: null, price: null, bars: 0 };
  if (!Array.isArray(bars) || !fin(target) || !fin(stop) || !fin(from)) return none;
  const long = side !== 'short';
  let seen = 0;
  let last = -1;
  for (let i = firstAfter(bars, from); i < bars.length; i++) {
    const b = bars[i];
    if (b.timestamp > to) break;
    if (!fin(b.high) || !fin(b.low)) continue;
    seen++;
    last = i;
    if (long ? b.low <= stop : b.high >= stop) return { hit: 'stop', index: i, timestamp: b.timestamp, price: stop, bars: seen };
    if (long ? b.high >= target : b.low <= target) return { hit: 'target', index: i, timestamp: b.timestamp, price: target, bars: seen };
  }
  if (last < 0) return none;
  return { hit: null, index: last, timestamp: bars[last].timestamp, price: bars[last].close, bars: seen };
}

/**
 * Keeps the three points of a position consistent after one of them moved
 * (`index`: 0 — entry, 1 — target, 2 — stop): the target and the stop share
 * the right edge, the target stays on the profit side of the entry and the
 * stop on the loss side. Changes the points in place; damaged points are left
 * alone (such a drawing is simply not painted).
 */
export function constrainPosition(side, points, index) {
  if (!Array.isArray(points) || points.length < 3) return;
  const [e, t, s] = points;
  if (![e, t, s].every((p) => p && fin(p.value))) return;
  const dir = side === 'short' ? -1 : 1;
  const eps = Math.max(Math.abs(e.value) * 1e-6, 1e-9);
  const lead = index === 1 ? t : index === 2 ? s : null;
  if (lead) {
    const follow = lead === t ? s : t;
    for (const k of ['timestamp', 'dataIndex']) {
      if (fin(lead[k])) follow[k] = lead[k];
      else delete follow[k];
    }
  }
  if (index === 0) {
    // The entry moved: it stays between the stop and the target, they stay where they are
    if ((t.value - s.value) * dir > 2 * eps) e.value = clamp(e.value, s.value + dir * eps, t.value - dir * eps);
    return;
  }
  if ((t.value - e.value) * dir < eps) t.value = e.value + dir * eps;
  if ((e.value - s.value) * dir < eps) s.value = e.value - dir * eps;
}

/**
 * A position drawing as numbers: positionStats() plus the span in time
 * (`from` — the entry edge, `to` — the far edge). Null when the points are
 * not a position: an unknown or damaged state draws nothing.
 */
export function positionModel(side, points) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const [e, t, s] = points;
  if (!e || !t || !s) return null;
  const stats = positionStats(side, e.value, t.value, s.value);
  if (!stats) return null;
  const far = fin(t.timestamp) ? t.timestamp : fin(s.timestamp) ? s.timestamp : null;
  const near = fin(e.timestamp) ? e.timestamp : null;
  const both = near !== null && far !== null;
  return { ...stats, from: both ? Math.min(near, far) : null, to: both ? Math.max(near, far) : null };
}

/** Account size and risk per trade as the terminal keeps them: { account, risk } rounded to cents, or null. */
export function normSettings(raw, rules = POSITION_RULES) {
  const account = round2(Number(raw?.account));
  const risk = round2(Number(raw?.risk));
  if (!raw || typeof raw !== 'object' || !fin(account) || !fin(risk)) return null;
  if (!(account > 0) || account > rules.maxAccount || !(risk > 0) || risk > rules.maxRisk) return null;
  return { account, risk };
}
/** Settings of one position drawing from its text ("a=10000;r=1"); anything else gives null. */
export function parseSettings(text) {
  if (typeof text !== 'string' || text.length > 80) return null;
  const got = {};
  for (const part of text.split(';')) {
    const m = /^([ar])=(\d{1,13}(?:\.\d{1,4})?)$/.exec(part.trim());
    if (m) got[m[1]] = Number(m[2]);
  }
  return normSettings({ account: got.a, risk: got.r });
}
/** The text of a position drawing for the settings, '' when they are not valid. */
export function formatSettings(raw) {
  const s = normSettings(raw);
  return s ? `a=${s.account};r=${s.risk}` : '';
}

/** A span of time as whole days, hours and minutes (rounded to the minute). */
export function durationParts(ms) {
  const total = fin(ms) ? Math.round(Math.abs(ms) / 60000) : 0;
  return { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60), m: total % 60 };
}
/** Change between two prices: the difference and its percent of the first one (null when the first one is zero). */
export function rangeStats(a, b) {
  if (!fin(a) || !fin(b)) return null;
  return { delta: b - a, pct: a ? ((b - a) / Math.abs(a)) * 100 : null };
}
/** How many bars wide a new position is for the number of bars on screen. */
export function defaultSpan(visible, rules = POSITION_RULES) {
  const n = fin(visible) && visible > 0 ? Math.round(visible / rules.spanShare) : rules.spanMin;
  return Math.min(rules.spanMax, Math.max(rules.spanMin, n));
}
/**
 * Left edge of a label `width` wide that wants to be centered on `mid`: inside
 * a pane `pane` wide it is moved to stay whole (2 px from the edges); a label
 * wider than the pane starts at its left edge. Without a pane — just centered.
 */
export function labelLeft(mid, width, pane = null) {
  const left = mid - width / 2;
  return fin(pane) ? Math.max(2, Math.min(left, pane - width - 2)) : left;
}
/** A quantity for a label: whole units from a hundred up, two digits after the point below that, three significant digits below one. */
export function formatQty(q) {
  if (!fin(q) || q <= 0) return '0';
  if (q >= 100) return String(Math.floor(q));
  const digits = q >= 1 ? 2 : Math.min(8, 2 - Math.floor(Math.log10(q)));
  return String(Number(q.toFixed(digits)));
}

// chart (engine instance) → { ctx, cell } of the terminal that owns it
const envs = new WeakMap();

const CSS = `
.fc-positions-pop { width: 264px; padding: 10px; gap: 8px; }
.fc-positions-pop b { font-weight: 700; }
.fc-positions-f { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.fc-positions-f span { color: var(--fc-muted); white-space: nowrap; }
.fc-positions-f input { width: 96px; min-width: 0; padding: 5px 8px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-text) 5%, transparent); color: var(--fc-text); font: inherit; }
.fc-positions-f input.fc-positions-bad { border-color: var(--fc-down); }
.fc-positions-note { color: var(--fc-muted); font-size: 12px; line-height: 1.35; }
.fc-positions-b { display: flex; justify-content: flex-end; gap: 6px; }
.fc-positions-b button { border: 1px solid var(--fc-line); }
.fc-positions-b .fc-positions-ok { border-color: var(--fc-accent); color: var(--fc-accent); }
`;

export default {
  name: 'positions',
  order: 300,
  strings,
  css: CSS,
  tools: POSITION_TOOLS,
  state: { norm: (raw) => normSettings(raw) ?? undefined },
  setup(ctx) {
    const { K, ui, theme } = ctx;

    // Colors of the zones follow the theme: read once, dropped when the look changes
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      const up = theme.color('--fc-up', '#3fb950');
      const down = theme.color('--fc-down', '#f85149');
      const text = theme.color('--fc-text', '#e6edf3');
      paint = { up, down, upZone: theme.alpha(up, 0.16), downZone: theme.alpha(down, 0.16), upPath: theme.alpha(up, 0.36), downPath: theme.alpha(down, 0.36), line: theme.alpha(text, 0.6) };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));
    ctx.on('cell:create', (cell) => envs.set(cell.chart, { ctx, cell, colors }));

    const envOf = (chart) => envs.get(chart) || { ctx, cell: null, colors };
    const priceText = (chart, v) => Number(v).toFixed(chart.getSymbol?.()?.pricePrecision ?? 2);
    const signed = (v, text) => `${v >= 0 ? '+' : '−'}${text}`;
    const pctText = (v) => (fin(v) ? signed(v, `${Math.abs(v).toFixed(2)}%`) : '');
    const inPct = (v) => (fin(v) ? ` (${pctText(v)})` : '');
    const money = (v) => (Math.abs(v) >= 1e6 ? Math.round(v).toString() : v.toFixed(2));
    // Real bars under the chart (with Heikin Ashi the engine holds converted ones)
    const barsOf = (chart) => {
      const list = chart.getDataList?.() || [];
      const raw = envs.get(chart)?.cell?.raw;
      return raw && raw.length === list.length ? raw : list;
    };
    const badge = (color) => ({ color: '#fff', backgroundColor: color, borderColor: color });
    // Width of a label with its padding; the engine measures the text, an estimate serves without it
    const textWidth = (content) => (K.utils?.calcTextWidth?.(content, 12, 'normal', theme.font) ?? content.length * 6.6) + 8;

    // ------------------------------------------------------------ long / short position
    const positionFigures = (side) => ({ chart, overlay, coordinates: c, bounding, xAxis, yAxis }) => {
      const m = positionModel(side, overlay.points);
      if (!m || c.length < 3) return [];
      const { ctx: own, colors: paintOf } = envOf(chart);
      const T = own.T;
      const col = paintOf();
      const dir = side === 'short' ? -1 : 1;
      const x0 = Math.min(c[0].x, c[1].x);
      const x1 = Math.max(c[0].x, c[1].x);
      const w = Math.max(1, x1 - x0);
      const mid = (x0 + x1) / 2;
      const [yE, yT, yS] = [c[0].y, c[1].y, c[2].y];
      const zone = (y, color) => ({ type: 'rect', attrs: { x: x0, y: Math.min(yE, y), width: w, height: Math.max(1, Math.abs(y - yE)) }, styles: { style: 'fill', color } });
      const edge = (y, color) => ({ type: 'line', attrs: { coordinates: [{ x: x0, y }, { x: x1, y }] }, styles: { style: 'solid', color, size: 1 } });
      const out = [zone(yT, col.upZone), zone(yS, col.downZone)];

      // The path of the price after the entry: to the level reached first, or to the last close
      const res = m.from === null ? null : positionOutcome(side, m.target, m.stop, barsOf(chart), m.from, m.to);
      let now = null;
      if (res && res.index >= 0 && xAxis && yAxis) {
        const xo = clamp(xAxis.convertToPixel(res.index), x0, x1);
        const yo = res.hit === 'target' ? yT : res.hit === 'stop' ? yS : clamp(yAxis.convertToPixel(res.price), yT, yS);
        const gain = res.hit ? res.hit === 'target' : (res.price - m.entry) * dir >= 0;
        if (!res.hit && m.entry) now = ((res.price - m.entry) / Math.abs(m.entry)) * 100 * dir;
        out.push({ type: 'rect', attrs: { x: x0, y: Math.min(yE, yo), width: Math.max(1, xo - x0), height: Math.max(1, Math.abs(yo - yE)) }, styles: { style: 'fill', color: gain ? col.upPath : col.downPath } });
        out.push({ type: 'line', ignoreEvent: true, attrs: { coordinates: [{ x: x0, y: yE }, { x: xo, y: yo }] }, styles: { style: 'dashed', color: col.line, size: 1, dashedValue: [4, 3] } });
      }
      out.push(edge(yT, col.up), edge(yS, col.down), edge(yE, col.line));

      // Labels: the target and the stop outside their zones, the entry on its line.
      // They are centered on the drawing and kept inside the pane while the drawing
      // is on screen; a narrow pane (a phone, many charts) gets the short wording.
      const paneWidth = fin(bounding?.width) && x1 >= 0 && x0 <= bounding.width ? bounding.width : null;
      const short = paneWidth !== null && paneWidth < POSITION_RULES.shortBelow;
      const text = (y, baseline, content, styles) => {
        const attrs = { x: labelLeft(mid, textWidth(content), paneWidth), y, text: content, align: 'left', baseline };
        return styles ? { type: 'text', ignoreEvent: true, attrs, styles } : { type: 'text', ignoreEvent: true, attrs };
      };
      // `row` 1, 2 — further lines away from the zone
      const label = (y, content, styles, row = 0) => (y < yE ? text(y - 5 - row * 23, 'bottom', content, styles) : text(y + 5 + row * 23, 'top', content, styles));
      const targetName = res?.hit === 'target' ? T('Target reached') : short ? '' : T('Target');
      const stopName = res?.hit === 'stop' ? T('Stop hit') : short ? '' : T('Stop');
      const level = (name, price, pct) => `${name ? `${name}: ` : ''}${priceText(chart, price)}${inPct(pct)}`;
      out.push(label(yT, level(targetName, m.target, m.targetPct), badge(col.up)));
      out.push(label(yS, level(stopName, m.stop, m.stopPct), badge(col.down)));
      const size = positionSize({ ...(parseSettings(overlay.extendData) || {}), entry: m.entry, stop: m.stop });
      if (size) {
        const lines = [`${T('Qty')}: ${formatQty(size.qty)}`, `${T('Risk')}: ${money(size.money)}`, `${T('Profit')}: ${money(size.qty * m.reward)}`];
        if (short) out.push(label(yS, `${lines[0]} · ${lines[1]}`, null, 1), label(yS, lines[2], null, 2));
        else out.push(label(yS, lines.join(' · '), null, 1));
      }
      const entryText = `${priceText(chart, m.entry)} · ${short ? '' : `${T('Risk/reward')} `}1:${m.ratio.toFixed(2)}${now === null ? '' : ` · ${pctText(now)}`}`;
      out.push(text(yE, 'middle', entryText, null));
      return out;
    };
    // The far edge of a new position: `index` bars as a point the engine can save (with its time)
    const edgePoint = (chart, index) => {
      const out = { dataIndex: index };
      const x = chart.convertToPixel?.({ dataIndex: index }, { paneId: 'candle_pane' })?.x;
      const at = fin(x) ? chart.convertFromPixel?.({ x }, { paneId: 'candle_pane' }) : null;
      if (fin(at?.timestamp)) out.timestamp = at.timestamp;
      else {
        // No period known to the engine: step by the last bar interval
        const list = chart.getDataList?.() || [];
        const last = list.length - 1;
        if (last > 0) out.timestamp = index <= last ? list[Math.max(0, index)].timestamp : list[last].timestamp + (index - last) * (list[last].timestamp - list[last - 1].timestamp);
      }
      return out;
    };
    const position = (side, name) => ({
      name,
      totalStep: 2,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: positionFigures(side),
      performEventPressedMove: ({ points, performPointIndex }) => constrainPosition(side, points, performPointIndex),
      // While the tool is being placed the engine moves the entry point only:
      // the target and the stop are derived from it here, so one click puts the whole drawing
      onDrawing: ({ chart, overlay }) => {
        const entry = overlay.points[0];
        if (!entry || !fin(entry.value)) return;
        const bars = barsOf(chart);
        const at = fin(entry.dataIndex) ? Math.round(entry.dataIndex) : firstAfter(bars, entry.timestamp ?? Infinity) - 1;
        // A click on the price axis gives a price without a time: the entry goes to the last bar
        if (!fin(entry.timestamp) && !fin(entry.dataIndex) && bars[at]) entry.timestamp = bars[at].timestamp;
        const upto = Math.min(bars.length, Math.max(0, at + 1));
        const levels = defaultLevels(side, entry.value, bars.slice(Math.max(0, upto - POSITION_RULES.atr - 1), upto));
        const range = chart.getVisibleRange?.() || {};
        const far = edgePoint(chart, at + defaultSpan(range.to - range.from));
        overlay.points[1] = { ...far, value: levels.target };
        overlay.points[2] = { ...far, value: levels.stop };
        // A new position starts with the account and risk entered last time
        if (typeof overlay.extendData !== 'string') {
          const text = formatSettings(envOf(chart).ctx.store.get());
          if (text) overlay.extendData = text;
        }
      },
    });
    K.registerOverlay(position('long', 'longPosition'));
    K.registerOverlay(position('short', 'shortPosition'));

    // ------------------------------------------------------------ price range, date range
    const arrow = (from, to) => {
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      const head = (d) => ({ x: to.x - 7 * Math.cos(ang + d), y: to.y - 7 * Math.sin(ang + d) });
      return [{ coordinates: [from, to] }, { coordinates: [head(0.5), to, head(-0.5)] }];
    };
    K.registerOverlay({
      name: 'priceRange',
      totalStep: 3,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, overlay, coordinates: c }) => {
        const st = c.length > 1 ? rangeStats(overlay.points[0]?.value, overlay.points[1]?.value) : null;
        if (!st) return [];
        const x0 = Math.min(c[0].x, c[1].x);
        const x1 = Math.max(c[0].x, c[1].x);
        const mid = (x0 + x1) / 2;
        const up = c[1].y <= c[0].y;
        const text = `${signed(st.delta, priceText(chart, Math.abs(st.delta)))}${inPct(st.pct)}`;
        return [
          { type: 'rect', attrs: { x: x0, y: Math.min(c[0].y, c[1].y), width: Math.max(1, x1 - x0), height: Math.max(1, Math.abs(c[1].y - c[0].y)) }, styles: { style: 'fill' } },
          { type: 'line', attrs: [{ coordinates: [{ x: x0, y: c[0].y }, { x: x1, y: c[0].y }] }, { coordinates: [{ x: x0, y: c[1].y }, { x: x1, y: c[1].y }] }, ...arrow({ x: mid, y: c[0].y }, { x: mid, y: c[1].y })] },
          { type: 'text', ignoreEvent: true, attrs: { x: mid, y: c[1].y + (up ? -6 : 6), text, align: 'center', baseline: up ? 'bottom' : 'top' } },
        ];
      },
    });
    K.registerOverlay({
      name: 'dateRange',
      totalStep: 3,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ chart, overlay, coordinates: c, xAxis }) => {
        if (c.length < 2) return [];
        const T = envOf(chart).ctx.T;
        const [a, b] = overlay.points;
        const y0 = Math.min(c[0].y, c[1].y);
        const y1 = Math.max(c[0].y, c[1].y);
        const mid = (y0 + y1) / 2;
        const bars = xAxis ? Math.abs(Math.round(xAxis.convertFromPixel(c[1].x)) - Math.round(xAxis.convertFromPixel(c[0].x))) : 0;
        const parts = [`${bars} ${T('bars')}`];
        if (fin(a?.timestamp) && fin(b?.timestamp)) {
          const { d, h, m } = durationParts(b.timestamp - a.timestamp);
          const span = [d ? `${d}${T('d')}` : '', h ? `${h}${T('h')}` : '', m && !d ? `${m}${T('min')}` : ''].filter(Boolean).join(' ');
          if (span) parts.push(span);
        }
        return [
          { type: 'rect', attrs: { x: Math.min(c[0].x, c[1].x), y: y0, width: Math.max(1, Math.abs(c[1].x - c[0].x)), height: Math.max(1, y1 - y0) }, styles: { style: 'fill' } },
          { type: 'line', attrs: [{ coordinates: [{ x: c[0].x, y: y0 }, { x: c[0].x, y: y1 }] }, { coordinates: [{ x: c[1].x, y: y0 }, { x: c[1].x, y: y1 }] }, ...arrow({ x: c[0].x, y: mid }, { x: c[1].x, y: mid })] },
          { type: 'text', ignoreEvent: true, attrs: { x: (c[0].x + c[1].x) / 2, y: y0 - 6, text: parts.join(' · '), align: 'center', baseline: 'bottom' } },
        ];
      },
    });

    // ------------------------------------------------------------ toolbar and settings
    // The window of one position: account size and risk per trade → quantity and money on the drawing
    const openSettings = ({ overlay, button, setText }) => {
      const T = ctx.T;
      ui.openPop(button, 'fc-positions-pop', (box) => {
        const cur = parseSettings(overlay.extendData) || normSettings(ctx.store.get()) || { account: '', risk: '' };
        box.appendChild(ui.el('b', '', ui.esc(T('Position size'))));
        const field = (title, value, max) => {
          const row = ui.el('label', 'fc-positions-f');
          row.appendChild(ui.el('span', '', ui.esc(title)));
          const input = ui.el('input');
          input.type = 'number';
          input.min = '0';
          input.max = String(max);
          input.step = 'any';
          input.inputMode = 'decimal';
          input.value = value;
          row.appendChild(input);
          box.appendChild(row);
          return input;
        };
        const account = field(T('Account size'), cur.account, POSITION_RULES.maxAccount);
        const risk = field(T('Risk per trade, %'), cur.risk, POSITION_RULES.maxRisk);
        box.appendChild(ui.el('div', 'fc-positions-note', ui.esc(T('The drawing will show the quantity, the money at risk and the profit at the target.'))));
        const row = ui.el('div', 'fc-positions-b');
        const clear = ui.btn('fc-tb', ui.esc(T('Clear')));
        const apply = ui.btn('fc-tb fc-positions-ok', ui.esc(T('Apply')));
        clear.addEventListener('click', () => {
          ctx.store.set(undefined);
          setText('');
          ui.closePop();
        });
        const submit = () => {
          const next = normSettings({ account: Number(account.value), risk: Number(risk.value) });
          account.classList.toggle('fc-positions-bad', !next);
          risk.classList.toggle('fc-positions-bad', !next);
          if (!next) return;
          ctx.store.set(next);
          setText(formatSettings(next));
          ui.closePop();
        };
        apply.addEventListener('click', submit);
        for (const input of [account, risk]) {
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submit();
          });
        }
        row.append(clear, apply);
        box.appendChild(row);
      });
    };
    const T = ctx.T;
    const gear = ui.icon('<path d="M4 6h12M4 14h12"/><circle cx="8" cy="6" r="2" fill="var(--fc-bg)"/><circle cx="12" cy="14" r="2" fill="var(--fc-bg)"/>');
    const actions = [{ title: T('Position size'), icon: gear, onClick: openSettings }];
    ctx.tools.add('measure', { name: 'longPosition', title: T('Long position'), icon: ui.icon('<path d="M3 11h14"/><path d="M5 11V4h10v7" fill="currentColor" fill-opacity=".25"/><path d="M5 11v5h10v-5" stroke-dasharray="2 2"/>'), actions });
    ctx.tools.add('measure', { name: 'shortPosition', title: T('Short position'), icon: ui.icon('<path d="M3 9h14"/><path d="M5 9v7h10V9" fill="currentColor" fill-opacity=".25"/><path d="M5 9V4h10v5" stroke-dasharray="2 2"/>'), actions });
    ctx.tools.add('measure', { name: 'priceRange', title: T('Price range'), icon: ui.icon('<path d="M4 4h12M4 16h12M10 6.5v7M8 8.5l2-2 2 2M8 11.5l2 2 2-2"/>') });
    ctx.tools.add('measure', { name: 'dateRange', title: T('Date range'), icon: ui.icon('<path d="M4 4v12M16 4v12M6.5 10h7M8.5 8l-2 2 2 2M11.5 8l2 2-2 2"/>') });
  },
};
