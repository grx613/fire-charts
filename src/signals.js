// Fire Charts — the signals of a built-in indicator: the part of the signals
// module (features/signals.js) that loads on demand, when a chart has signals
// switched on or the user asks for an alert or a test on them.
//
// A signal is a crossing the trader reads off the indicator — MACD and its
// signal line, %K and %D of KDJ, RSI through 30 and 70, the stochastic through
// 20 and 80, CCI through ±100, the price through an average or a fast average
// through a slow one, the price out of the Bollinger Bands. Every signal set is
// written as rules of alert-rules.js: the arrows on the chart are the very
// moments an alert on the same rule would fire (occurrences() — complete bars
// only, a crossing is seen on the bar it happens and never later), so "Create an
// alert on the signal" gives exactly what the arrows show.
//
// Under the chart: "N signals in view · K bars later in profit: M of T" — a
// buy signal is in profit when the close K bars after it is higher than at the
// signal, a sell signal — when it is lower; a signal fewer than K complete bars
// ago is not counted yet. Nothing here looks at bars the chart does not show:
// in bar replay the chart has only the bars before the moment, and a bar is
// complete when it is complete by the replay moment, not by the clock (closedOf).
//
// "Check on history" writes the same signals as a strategy in the formula
// language (a buy — long, a sell — short or exit) and hands it to "My
// indicators" (event 'scripts:add'); the strategy tester opens its report.
import * as R from './alert-rules.js';
import { SIGNAL_NAMES, AVERAGES } from './lazy-state.js';
import strings from './signals.i18n.js';

/**
 * How many bars of the chart are complete. In real time — by the clock; in bar
 * replay — by the replay moment ('replay:bars'): the clock is far ahead of it,
 * and a bar still open at that moment (the rebuilt open bar of a longer
 * interval) would count as complete and draw a signal before it is over.
 */
export function closedOf(ctx, cell, bars) {
  if (ctx.pipe('replay:until', null, cell) === null) return R.closedCount(bars, cell.st.tf);
  const shown = ctx.pipe('replay:bars', bars, cell, cell.st.tf);
  return Array.isArray(shown) ? Math.min(shown.length, bars.length) : R.closedCount(bars, cell.st.tf);
}

/** "K bars later": the choices and the default; how many indicators of one chart show signals. */
export const SIGNAL_RULES = { after: [3, 5, 10, 20], k: 5, max: 6 };

/**
 * The signals of an indicator as rules: { kind, rules: [{ rule, dir }], alert }.
 * dir 1 — a buy, −1 — a sell, 0 — by the side of the crossing (up — a buy).
 * `alert` — one rule for the form of an alert (both sides where one rule can say it).
 * null — an indicator without signals.
 */
export function signalSet(name, params) {
  if (!SIGNAL_NAMES.includes(name) || !R.indicatorKnown(name)) return null;
  const p = R.indicatorParams(name, params);
  const lines = R.indicatorLines(name, p).map(([k]) => k);
  const op = (l) => ({ k: 'ind', n: name, p, l });
  const price = { k: 'price' };
  const cross = (a, b, kind) => ({ kind, rules: [{ rule: { t: 'ind', op: 'any', a, b }, dir: 0 }], alert: { t: 'ind', op: 'any', a, b } });
  const levels = (l, lo, hi) => ({
    kind: 'levels',
    lo,
    hi,
    rules: [{ rule: { t: 'ind', op: 'up', a: op(l), b: { k: 'num', v: lo } }, dir: 1 }, { rule: { t: 'ind', op: 'down', a: op(l), b: { k: 'num', v: hi } }, dir: -1 }],
    // Back inside the range from either side — the same two moments in one alert
    alert: { t: 'ind', op: 'enter', a: op(l), lo, hi },
  });
  if (name === 'MACD') return cross(op('dif'), op('dea'), 'cross');
  if (name === 'KDJ') return cross(op('k'), op('d'), 'cross');
  if (name === 'RSI') return levels(lines[0], 30, 70);
  if (name === 'STOCH') return levels('k', 20, 80);
  if (name === 'CCI') return levels('cci', -100, 100);
  if (name === 'BOLL') {
    const up = { t: 'ind', op: 'up', a: price, b: op('up') };
    return { kind: 'band', rules: [{ rule: up, dir: 1 }, { rule: { t: 'ind', op: 'down', a: price, b: op('dn') }, dir: -1 }], alert: up };
  }
  if (AVERAGES.includes(name) && lines.length) return lines.length >= 2 ? cross(op(lines[0]), op(lines[1]), 'two') : cross(price, op(lines[0]), 'price');
  return null;
}

/**
 * Where the signals of a set came true on complete bars: [{ i, at, dir }] by
 * bar number. `ha` — count on Heikin Ashi bars, `closed` — complete bars.
 */
export function computeSignals(set, bars, tf, { ha = false, closed = R.closedCount(bars, tf), memo = new Map() } = {}) {
  if (!set || !bars.length) return [];
  const index = new Map(bars.map((b, i) => [b.timestamp, i]));
  const out = [];
  for (const { rule, dir } of set.rules) {
    for (const o of R.occurrences(ha ? { ...rule, ha: 1 } : rule, bars, tf, closed, memo)) {
      const i = index.get(o.at);
      if (i !== undefined) out.push({ i, at: o.at, dir: dir || (o.what === 'up' ? 1 : -1) });
    }
  }
  return out.sort((a, b) => a.i - b.i || b.dir - a.dir);
}

/**
 * The counter: signals with bar numbers from..to (inclusive) — how many, how
 * many have K complete bars after them, and how many of those are in profit.
 */
export function signalStats(signals, bars, { from = 0, to = bars.length - 1, k = SIGNAL_RULES.k, closed = bars.length } = {}) {
  let n = 0;
  let done = 0;
  let plus = 0;
  for (const s of signals) {
    if (s.i < from || s.i > to) continue;
    n++;
    const j = s.i + k;
    if (j >= Math.min(closed, bars.length)) continue;
    done++;
    if (s.dir * (bars[j].close - bars[s.i].close) > 0) plus++;
  }
  return { n, done, plus };
}

// The language of the strategy: each average as its function; null — no such function in the language
const LANG_AVG = { MA: 'sma', EMA: 'ema', WMA: 'wma', HMA: 'hma', DEMA: 'dema', TEMA: 'tema' };
const q = (text) => `"${String(text).replace(/"/g, "'").slice(0, 78)}"`;
/**
 * A strategy in the formula language that trades the signals: a buy — long,
 * a sell — short (or only exit, with the input set to 0). null — the
 * indicator is not written in the language yet (KDJ, CCI, the smoothed SMA,
 * VWMA).
 */
export function strategySource(name, params, T = (s) => s) {
  const p = R.indicatorParams(name, params);
  const inp = (v, title, lo, hi) => `input(${v}, ${q(T(title))}, ${lo}, ${hi})`;
  let defs = [];
  let buy = '';
  let sell = '';
  if (name === 'MACD') {
    defs = [`fast = ${inp(p[0], 'Fast', 1, 500)}`, `slow = ${inp(p[1], 'Slow', 1, 500)}`, `sig = ${inp(p[2], 'Signal', 1, 500)}`, 'dif = ema(close, fast) - ema(close, slow)', 'dea = ema(dif, sig)'];
    [buy, sell] = ['crossover(dif, dea)', 'crossunder(dif, dea)'];
  } else if (name === 'RSI') {
    defs = [`len = ${inp(p[0], 'Length', 2, 500)}`, `lo = ${inp(30, 'Buy above', 1, 50)}`, `hi = ${inp(70, 'Sell below', 50, 99)}`, 'r = rsi(close, len)'];
    [buy, sell] = ['crossover(r, lo)', 'crossunder(r, hi)'];
  } else if (name === 'STOCH') {
    defs = [`len = ${inp(p[0], 'Length', 1, 500)}`, `sk = ${inp(p[1], '%K smooth', 1, 100)}`, `lo = ${inp(20, 'Buy above', 1, 50)}`, `hi = ${inp(80, 'Sell below', 50, 99)}`, 'hh = highest(high, len)', 'll = lowest(low, len)', 'k = sma(hh == ll ? 50 : (close - ll) / (hh - ll) * 100, sk)'];
    [buy, sell] = ['crossover(k, lo)', 'crossunder(k, hi)'];
  } else if (name === 'BOLL') {
    defs = [`len = ${inp(p[0], 'Length', 2, 500)}`, `mult = ${inp(p[1], 'Deviations', 0.1, 10)}`, 'mid = sma(close, len)', 'up = mid + mult * stdev(close, len)', 'dn = mid - mult * stdev(close, len)'];
    [buy, sell] = ['crossover(close, up)', 'crossunder(close, dn)'];
  } else if (LANG_AVG[name]) {
    const f = LANG_AVG[name];
    if (p.length >= 2) {
      defs = [`a = ${f}(close, ${inp(p[0], 'Fast', 1, 1000)})`, `b = ${f}(close, ${inp(p[1], 'Slow', 1, 1000)})`];
      [buy, sell] = ['crossover(a, b)', 'crossunder(a, b)'];
    } else {
      defs = [`a = ${f}(close, ${inp(p[0], 'Length', 1, 1000)})`];
      [buy, sell] = ['crossover(close, a)', 'crossunder(close, a)'];
    }
  } else return null;
  return [
    'strategy(capital = 10000, commission = 0.1)',
    `title(${q(`${T('Signals')} ${name}${p.length ? ` (${p.join(', ')})` : ''}`)})`,
    `shorts = ${inp(1, 'Short on sell signals: 1 yes, 0 no', 0, 1)}`,
    ...defs,
    `buy = ${buy}`,
    `sell = ${sell}`,
    'long(buy)',
    'short(sell and shorts == 1)',
    'exit(sell and shorts == 0)',
    '',
  ].join('\n');
}

const CSS = `
.fc-signals-chips { position: absolute; left: 6px; z-index: 4; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; pointer-events: none; }
.fc-signals-chip { pointer-events: auto; display: inline-flex; align-items: center; gap: 5px; max-width: 100%; padding: 1px 7px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius, 6px); background: color-mix(in srgb, var(--fc-bg) 88%, transparent); color: var(--fc-text); font-size: 11px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.fc-signals-chip b { font-weight: 600; }
.fc-signals-chip i { font-style: normal; color: var(--fc-muted); }
.fc-signals-chip .up { color: var(--fc-up); }
.fc-signals-chip .dn { color: var(--fc-down); }
.fc-signals-menu { min-width: 230px; }
.fc-signals-k { display: flex; gap: 4px; padding: 2px 10px 8px; }
.fc-signals-k button { min-width: 34px; }
.fc-signals-note { padding: 4px 10px 8px; font-size: 12px; color: var(--fc-muted); max-width: 280px; }
`;

export function startSignals(ctx, kit) {
  const { ui } = ctx;
  const { keysOf, setKeys, afterOf, setAfter } = kit;
  if (typeof document !== 'undefined' && !document.getElementById('fc-css-signals-core')) {
    const st = document.createElement('style');
    st.id = 'fc-css-signals-core';
    if (ctx.opts?.nonce) st.nonce = ctx.opts.nonce;
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const over = ctx.opts?.strings || {};
  const T = (s) => over[s] ?? strings[ctx.lang]?.[s] ?? ctx.T(s);
  const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const LAYER = 'FCSIGNALS';
  // chart → what its layer draws: [{ i, dir }] on the bars of the engine
  const layers = new WeakMap();
  const recs = new WeakMap();

  ctx.indicators.register({
    name: LAYER,
    title: T('Signals'),
    main: true,
    hidden: true,
    template: {
      figures: [],
      calc: () => [],
      draw: ({ ctx: g, chart, bounding, xAxis, yAxis }) => {
        const layer = layers.get(chart);
        if (!layer) return true;
        // The height of the price pane — where the counters stand (the engine knows it only here)
        if (layer.h !== bounding.height) {
          layer.h = bounding.height;
          setTimeout(() => layer.resized?.(), 0);
        }
        if (!layer.list.length) return true;
        const data = chart.getDataList();
        const range = chart.getVisibleRange();
        const small = bounding.width < 420 || bounding.height < 150;
        const s = small ? 3.5 : 5;
        const gap = small ? 4 : 7;
        for (const sig of layer.list) {
          if (sig.i < range.from - 1 || sig.i > range.to + 1) continue;
          const bar = data[sig.i];
          if (!bar) continue;
          const x = xAxis.convertToPixel(sig.i);
          const yHigh = yAxis.convertToPixel(bar.high);
          const yLow = yAxis.convertToPixel(bar.low);
          // A buy stands at the low, a sell at the high, on the outer side of the candle (the scale may be inverted)
          const at = sig.dir > 0 ? yLow : yHigh;
          const away = Math.sign(at - (sig.dir > 0 ? yHigh : yLow)) || (sig.dir > 0 ? 1 : -1);
          const base = at + away * (gap + 2 * s);
          const tip = at + away * gap;
          g.beginPath();
          g.moveTo(x, tip);
          g.lineTo(x - s, base);
          g.lineTo(x + s, base);
          g.closePath();
          g.fillStyle = sig.dir > 0 ? layer.up : layer.down;
          g.fill();
        }
        return true;
      },
      createTooltipDataSource: () => ({ name: '', calcParamsText: '', legends: [], features: [] }),
    },
  });
  // Charts the layer was put on (an engine that cannot list its indicators is trusted with this)
  const placed = new WeakSet();
  const onChart = (cell) => (cell.chart.getIndicators ? Boolean(cell.chart.getIndicators({ name: LAYER, paneId: 'candle_pane' })?.length) : placed.has(cell.chart));
  let seq = 0;

  // ------------------------------------------------------------ counting
  function setsOf(cell) {
    const keys = keysOf(cell);
    if (!keys.length) return [];
    const out = [];
    for (const name of keys) {
      const entry = cell.st.inds.find((x) => x.n === name && x.h !== 1);
      const set = entry ? signalSet(name, entry.p) : null;
      if (set) out.push({ name, params: R.indicatorParams(name, entry.p), set });
    }
    return out;
  }
  function compute(cell) {
    const bars = cell.raw || [];
    const sets = (ctx.C.TIMELESS_TYPES || []).includes(cell.st.type) ? [] : setsOf(cell);
    if (!sets.length || bars.length < 3) {
      recs.delete(cell);
      return paint(cell);
    }
    const closed = closedOf(ctx, cell, bars);
    const memo = new Map();
    const ha = cell.st.type === 'heikin';
    const list = sets.map((x) => ({ ...x, signals: computeSignals(x.set, bars, cell.st.tf, { ha, closed, memo }) }));
    recs.set(cell, { list, closed, bars });
    paint(cell);
  }
  function paint(cell) {
    const rec = recs.get(cell);
    const all = rec ? rec.list.flatMap((x) => x.signals) : [];
    if (!all.length && !rec) {
      if (layers.has(cell.chart)) {
        layers.delete(cell.chart);
        if (onChart(cell)) cell.chart.removeIndicator({ paneId: 'candle_pane', name: LAYER });
        placed.delete(cell.chart);
      }
    } else {
      const was = layers.get(cell.chart);
      layers.set(cell.chart, { list: all, up: ctx.theme.color('--fc-up', '#2ebd85'), down: ctx.theme.color('--fc-down', '#f6465d'), h: was?.h, resized: () => recs.has(cell) && chips(cell) });
      if (!onChart(cell)) {
        cell.chart.createIndicator({ name: LAYER, paneId: 'candle_pane' }, true);
        placed.add(cell.chart);
      }
      cell.chart.overrideIndicator({ name: LAYER, paneId: 'candle_pane', calcParams: [++seq] });
    }
    chips(cell);
  }
  // The counters of the visible part, at the bottom left of the price pane
  const boxes = new WeakMap();
  function chips(cell) {
    const rec = recs.get(cell);
    let box = boxes.get(cell);
    if (!rec?.list.length) {
      if (box) box.hidden = true;
      return;
    }
    if (!box) {
      box = ui.el('div', 'fc-signals-chips');
      cell.box.appendChild(box);
      boxes.set(cell, box);
    }
    box.hidden = false;
    let range = null;
    try {
      range = cell.chart.getVisibleRange();
    } catch {
      range = null;
    }
    // The price pane as its layer last saw it: the width of the chart, the height of the pane
    const h = layers.get(cell.chart)?.h;
    const pane = h > 0 ? { width: cell.holder?.clientWidth || 0, height: h } : null;
    const from = Math.max(0, range?.from ?? 0);
    const to = Math.min(rec.bars.length - 1, (range?.to ?? rec.bars.length) - 1);
    const k = afterOf(cell);
    const small = Boolean(pane) && (pane.width < 420 || pane.height < 150);
    box.textContent = '';
    for (const x of rec.list) {
      const s = signalStats(x.signals, rec.bars, { from, to, k, closed: rec.closed });
      const chip = ui.btn('fc-signals-chip', '');
      const pct = s.done ? Math.round((100 * s.plus) / s.done) : null;
      chip.appendChild(ui.el('b', '', ui.esc(x.name)));
      chip.appendChild(ui.el('span', '', '<span class="up">▲</span><span class="dn">▼</span>'));
      chip.appendChild(ui.el('span', '', ui.esc(small ? `${s.n}${pct !== null ? ` · ${pct}%` : ''}` : fill(T('{n} in view'), { n: s.n }))));
      if (!small) chip.appendChild(ui.el('i', '', ui.esc(s.done ? fill(T('{k} bars later in profit: {plus} of {done} ({pct}%)'), { k, plus: s.plus, done: s.done, pct }) : fill(T('{k} bars later: too early to tell'), { k }))));
      chip.title = `${x.name}: ${fill(T('{n} signals in view; {k} bars later in profit: {plus} of {done}'), { n: s.n, k, plus: s.plus, done: s.done })}. ${T('A buy is in profit when the close is higher, a sell — when it is lower. It is not a forecast.')}`;
      chip.addEventListener('click', () => menu(chip, cell, x.name));
      box.appendChild(chip);
    }
    const top = (cell.holder?.offsetTop || 0) + (pane ? pane.height : (cell.holder?.clientHeight || 200) * 0.6);
    box.style.top = `${Math.max(0, Math.round(top - box.children.length * 21 - 6))}px`;
  }

  // ------------------------------------------------------------ the menu of a counter
  function menu(anchor, cell, name) {
    ui.openPop(anchor, 'fc-menu', (box) => {
      box.classList.add('fc-signals-menu');
      box.appendChild(ui.el('div', 'fc-hint', ui.esc(`${T('Signals')} ${name}`)));
      box.appendChild(ui.el('div', 'fc-hint', ui.esc(T('Profit counted after'))));
      const row = ui.el('div', 'fc-signals-k');
      for (const k of SIGNAL_RULES.after) {
        const b = ui.btn(`fc-tf${afterOf(cell) === k ? ' on' : ''}`, ui.esc(fill(T('{k} bars'), { k })));
        b.addEventListener('click', () => {
          setAfter(cell, k);
          ui.closePop();
          chips(cell);
        });
        row.appendChild(b);
      }
      box.appendChild(row);
      for (const item of actions(cell, name)) {
        const b = ui.btn('fc-mi', `<span>${ui.esc(item.title)}</span>`);
        b.addEventListener('click', () => {
          ui.closePop();
          item.run();
        });
        box.appendChild(b);
      }
      box.appendChild(ui.el('div', 'fc-signals-note', ui.esc(T('Arrows mark crossings on complete bars only. A count on history is not a promise of the same in the future and is not investment advice.'))));
    });
  }
  function actions(cell, name) {
    const entry = cell.st.inds.find((x) => x.n === name);
    const out = [];
    if (entry && ctx.pipe('alerts:ruleable', false)) out.push({ title: T('Create an alert on the signal'), run: () => alertOn(cell, name) });
    if (entry && strategySource(name, entry.p)) out.push({ title: T('Check on history'), run: () => backtest(cell, name) });
    out.push({ title: T('Hide signals'), run: () => setKeys(cell, keysOf(cell).filter((x) => x !== name)) });
    return out;
  }
  function alertOn(cell, name) {
    const entry = cell.st.inds.find((x) => x.n === name);
    const set = entry ? signalSet(name, entry.p) : null;
    if (!set) return;
    const params = R.indicatorParams(name, entry.p);
    ctx.emit('alerts:rule', { cell, name, params, rule: cell.st.type === 'heikin' ? { ...set.alert, ha: 1 } : set.alert });
  }
  function backtest(cell, name) {
    const entry = cell.st.inds.find((x) => x.n === name);
    const source = entry ? strategySource(name, entry.p, T) : null;
    if (!source) return;
    const params = R.indicatorParams(name, entry.p);
    const target = { name: `${T('Signals')} ${name}${params.length ? ` (${params.join(', ')})` : ''}`.slice(0, 40), source, cell };
    const show = () => ctx.emit('tester:show', { retry: () => ctx.emit('tester:show') });
    ctx.emit('scripts:add', { ...target, done: show, retry: () => ctx.emit('scripts:add', { ...target, done: show }) });
  }

  // ------------------------------------------------------------ keeping it fresh
  const timers = new WeakMap();
  const soon = (cell, ms = 300) => {
    if (timers.has(cell)) return;
    timers.set(cell, setTimeout(() => {
      timers.delete(cell);
      if (ctx.cells().includes(cell)) compute(cell);
    }, ms));
  };
  const views = new WeakMap();
  const watch = (cell) => {
    if (views.has(cell)) return;
    views.set(cell, true);
    for (const action of ['onVisibleRangeChange', 'onZoom']) {
      try {
        cell.chart.subscribeAction(action, () => recs.has(cell) && chips(cell));
      } catch {
        // no such action: the counter follows the data only
      }
    }
  };
  const offs = [
    ctx.on('cell:ready', (cell) => {
      watch(cell);
      compute(cell);
    }),
    ctx.on('cell:data', (cell, { phase }) => (phase === 'tick' ? soon(cell, 1000) : soon(cell, 0))),
    // The core removes every indicator it did not put there: the layer goes back
    ctx.on('cell:indicators', (cell) => soon(cell, 0)),
    ctx.on('cell:look', (cell) => soon(cell, 0)),
    ctx.on('resize', () => ctx.cells().forEach((cell) => recs.has(cell) && chips(cell))),
    ctx.on('replay:change', () => ctx.cells().forEach((cell) => soon(cell, 100))),
    ctx.on('cell:dispose', (cell) => {
      clearTimeout(timers.get(cell));
      timers.delete(cell);
    }),
  ];
  ctx.cells().forEach((cell) => {
    watch(cell);
    compute(cell);
  });
  return {
    refresh: (cell) => (cell ? compute(cell) : ctx.cells().forEach(compute)),
    alertOn,
    backtest,
    canTest: (name, params) => Boolean(strategySource(name, params)),
    canAlert: () => Boolean(ctx.pipe('alerts:ruleable', false)),
    stop: () => offs.forEach((off) => off?.()),
  };
}
