// Fire Charts — Pine Script compatible mode (versions 5 and 6): our own
// parser and calculator for scripts written in that language, so a script
// pasted into the editor as it is draws on the chart. The outside looks like
// the formula engine (script.js): the same compile() → { ok, errors, inputs,
// meta, outputs, run }, the same run() result, plus outputs of this mode
// (fills, backgrounds, bar colors, candles, alert conditions).
// docs/COMPAT.md describes what is supported.
//
//   const script = compile(source);
//   if (script.ok) {
//     const out = script.run(bars, [14]);       // bars: [{ timestamp, open, high, low, close, volume? }]
//     out.plots[0].values;                       // one number (or null) per bar
//   }
//
// Safety: the source is never executed as code — tokens (lexer.js), a tree
// (parser.js), closures over the tree (compiler.js). Names are looked up only
// in Maps. Every loop, call and pass over a collection pays from a work
// budget, collections and history are capped (LIMITS): a script can neither
// hang the page nor reach anything but its candles. compile() and run() never
// throw.
import { lex } from './lexer.js';
import { parse } from './parser.js';
import { compileProgram, newFrame } from './compiler.js';
import { LIMITS, ERRORS, fail, report, ScriptError } from './errors.js';
import { outColor, normColor } from './values.js';
import { guessInterval, intervalOf } from './lib/core.js';
import { sessionDays } from './lib/time.js';
import { runWithRequests, findRequests, symbolInfoOf, pineOf } from './lib/request.js';
import { logsOf } from './lib/log.js';
import { startBroker } from './lib/strategy.js';
import { FUNCS, VARS, LATER } from './registry.js';
import { objectsOf } from './objects.js';
import { newCalls, signalOutputs, signalsOf } from './alerts.js';
import { numText } from './values.js';

export { LIMITS, ERRORS };
export { detectLanguage } from './detect.js';
export const COMPAT_VERSION = 1;
/** Built-in names of the mode: functions, variables and constants, and the names it knows but cannot run yet. */
export const NAMES = Object.freeze({
  functions: Object.freeze([...FUNCS.keys()].sort()),
  variables: Object.freeze([...VARS.keys()].sort()),
  later: Object.freeze([...LATER].sort()),
});

// The styles of the language → the plot types of the shared output format (script-output.js):
// a style without "br" carries the line over na values (join)
const PLOT_TYPE = { line: 'line', linebr: 'line', stepline: 'step', steplinebr: 'step', stepline_diamond: 'step', histogram: 'hist', columns: 'hist', area: 'area', areabr: 'area', circles: 'circles', cross: 'circles' };
const JOINED = new Set(['line', 'stepline', 'stepline_diamond', 'area']);
const plotShape = (p) => {
  const type = PLOT_TYPE[p.kind] || 'line';
  const out = { type, title: p.title, color: outColor(p.color), dynamicColor: p.dynamicColor };
  if (type !== 'hist') Object.assign(out, { width: p.width, style: p.style });
  if (JOINED.has(p.kind)) out.join = true;
  if ((type === 'hist' || type === 'area') && p.histbase) out.base = p.histbase;
  return out;
};
const MARKER_SHAPE = { triangleup: 'up', arrowup: 'up', labelup: 'up', triangledown: 'down', arrowdown: 'down', labeldown: 'down', circle: 'circle', square: 'square', diamond: 'diamond', cross: 'cross', xcross: 'xcross', flag: 'flag' };
const MARKER_PLACE = { abovebar: 'above', belowbar: 'below', top: 'top', bottom: 'bottom', absolute: 'price' };
const EMPTY_OUTPUTS = () => ({ plots: [], hlines: [], markers: [], fills: [], candles: [], alerts: [] });
const emptyRun = (errors, logs) => ({ ok: false, errors, logs: logs || [], inputs: [], ops: 0, plots: [], hlines: [], markers: [], labels: [], fills: [], backgrounds: [], barColors: null, objects: { labels: [], lines: [], boxes: [], polylines: [], linefills: [], tables: [] }, candles: [], alerts: [] });
// Inputs the editor shows as fields: numbers, switches and colors (a color is the number 0xRRGGBBAA, lib/core.js)
const NUMERIC = new Set(['int', 'float', 'bool', 'color']);
const clean = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200);

export function compile(source) {
  const errors = [];
  let plan = null;
  let version = null;
  try {
    const src = typeof source === 'string' ? source : '';
    if (src.length > LIMITS.source) errors.push(fail('E_TOO_LONG', { line: 1, col: 1 }, { max: LIMITS.source }));
    else {
      const lx = lex(src, errors);
      version = lx.version;
      if (version !== null && version !== 5 && version !== 6) {
        const at = src.split(/\r\n|\r|\n/).findIndex((l) => /@version/.test(l));
        errors.unshift(fail('E_VERSION', { line: at + 1, col: 1 }, { version }));
      }
      if (!errors.length) {
        const body = parse(lx.toks, errors);
        if (!errors.length) plan = compileProgram(body, version === 5 ? 5 : 6, errors);
      }
    }
  } catch (e) {
    errors.push(e instanceof ScriptError ? e : fail(e instanceof RangeError ? 'E_DEPTH' : 'E_INTERNAL', { line: 1, col: 1 }));
  }
  // One error per place
  const seen = new Set();
  const list = [];
  for (const e of errors) {
    const key = `${e.line}:${e.col}:${e.code}`;
    if (seen.has(key) || list.length >= LIMITS.errors) continue;
    seen.add(key);
    list.push(report(e));
  }
  if (list.length || !plan) {
    const failed = list.length ? list : [report(fail('E_INTERNAL', { line: 1, col: 1 }))];
    return {
      ok: false,
      language: 'compat',
      version,
      errors: failed,
      inputs: [],
      meta: { overlay: false, title: '', kind: '' },
      outputs: EMPTY_OUTPUTS(),
      strategy: false,
      run: () => emptyRun([report(fail('E_NOT_COMPILED', failed[0]))]),
    };
  }
  // The editor shows numbers and switches as fields; other inputs keep the value written in the script
  const exposed = [];
  plan.inputs.forEach((x, slot) => {
    if (NUMERIC.has(x.kind) || x.choices) exposed.push({ slot, entry: { id: x.id, title: clean(x.title), default: x.default, min: x.min, max: x.max, step: x.step, integer: x.integer, kind: x.kind, ...(x.options ? { options: x.options.filter((v) => typeof v === 'number').slice(0, 100) } : {}), ...(x.choices ? { choices: x.choices.map(clean) } : {}) } });
  });
  const o = plan.outputs;
  const shownPlots = o.plots.map((p, k) => (p.hidden ? -1 : k)).filter((k) => k >= 0);
  // What runs will draw, before any data: plots, levels and fills (one entry per fill) — the chart makes the figures of the indicator from them
  const outputs = {
    plots: shownPlots.map((k) => plotShape(o.plots[k])),
    hlines: o.hlines.filter((h) => !h.hidden).map((h) => ({ title: h.title, color: outColor(h.color), width: h.width, style: h.style })),
    markers: o.markers.filter((m) => !m.hidden && m.kind !== 'char').map((m) => ({ shape: MARKER_SHAPE[m.kind] || m.shape, position: MARKER_PLACE[m.location] || m.position, title: m.title, color: outColor(m.color) })),
    fills: o.fills.filter((x) => !x.hidden).map((x) => ({ title: x.title, color: outColor(x.color) })),
    // plotcandle() / plotbar(): their highs and lows keep the scale of the pane (features/scripts.js, figuresOf)
    candles: o.candles.filter((x) => !x.hidden).map((x) => ({ kind: x.kind, title: x.title, color: outColor(x.color) })),
    // Signals for alerts (alerts.js): alertcondition() calls, "any alert() call", the fills of a strategy
    alerts: signalOutputs(plan),
  };
  const strategy = plan.meta.kind === 'strategy' && Boolean(plan.meta.strategy);
  const meta = {
    kind: plan.meta.kind || 'indicator',
    // A strategy without overlay is drawn below the chart, as in the language — unless it draws nothing there
    overlay: strategy && !plan.meta.overlayGiven ? !(outputs.plots.length || outputs.hlines.length || outputs.fills.length) : Boolean(plan.meta.overlay),
    title: clean(plan.meta.shorttitle || plan.meta.title),
    fullTitle: clean(plan.meta.title),
    ...(typeof plan.meta.precision === 'number' ? { precision: plan.meta.precision } : {}),
  };
  const copy = (x) => JSON.parse(JSON.stringify(x));
  // A script with request.security(): the pairs of data it reads are known only with the values of its
  // inputs and the chart (requires: null), requests() names them (lib/request.js, script-data.js)
  const data = {};
  if (plan.meta.requests) {
    plan.reqMemo = new Map();
    const finds = new Map();
    data.requires = null;
    data.requests = (inputValues, chart) => {
      try {
        const values = JSON.stringify(inputValues ?? null).slice(0, 4000);
        return findRequests((b, o, req) => runPlan(plan, exposed, b, inputValues, o, req), chart, plan.version, { memo: plan.reqMemo, cache: finds, values });
      } catch {
        return [];
      }
    };
  }
  return {
    ok: true,
    language: 'compat',
    version: plan.version,
    errors: [],
    inputs: exposed.map((x) => ({ ...x.entry })),
    meta,
    outputs: copy(outputs),
    // true — the script is a strategy: run() also returns `strategy` with the simulated trades (lib/strategy.js)
    strategy,
    ...data,
    run(bars, inputValues, options) {
      try {
        return runPlan(plan, exposed, bars, inputValues, options);
      } catch (e) {
        return emptyRun([report(e instanceof ScriptError ? e : fail(e instanceof RangeError ? 'E_DEPTH' : 'E_INTERNAL', { line: 1, col: 1 }))], e instanceof ScriptError ? e.logs : undefined);
      }
    },
  };
}

// Values from the interface → numbers the script may rely on
function inputsOf(plan, exposed, given) {
  const vals = plan.inputs.map((x) => x.default);
  exposed.forEach(({ slot, entry }, i) => {
    let raw;
    if (Array.isArray(given)) raw = given[i];
    else if (given !== null && typeof given === 'object' && Object.hasOwn(given, entry.id)) raw = given[entry.id];
    let v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : typeof raw === 'boolean' ? Number(raw) : raw;
    if (typeof v !== 'number' || v - v !== 0) v = entry.default;
    if (entry.integer) v = Math.round(v);
    if (entry.min !== null && v < entry.min) v = entry.min;
    if (entry.max !== null && v > entry.max) v = entry.max;
    vals[slot] = v;
  });
  return vals;
}
const cell = (v) => (typeof v === 'number' && v - v === 0 ? v : NaN);
const decimals = (x) => {
  if (!(x - x === 0)) return 0;
  const s = String(Math.abs(x));
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
};

// inner — a run that is a part of another one (lib/request.js: the find run, a run over the bars of
// another symbol or time frame, the chart's own run with them): it returns its runtime, not the result
function runPlan(plan, exposed, bars, given, options = {}, inner = null) {
  if (!inner && plan.meta.requests) {
    const finish = (rt) => {
      const done = result(plan, rt, exposed);
      if (rt.strat) done.strategy = rt.strat.result();
      return done;
    };
    return runWithRequests(plan, (b, o, req) => runPlan(plan, exposed, b, given, o, req), finish, bars, options);
  }
  const list = Array.isArray(bars) ? bars : [];
  const n = list.length;
  if (n > LIMITS.bars) throw fail('E_BARS', { line: 1, col: 1 }, { max: LIMITS.bars });
  const opt = options && typeof options === 'object' ? options : {};
  const cap = Number(opt.budget);
  const cols = { o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n), v: new Float64Array(n), t: new Float64Array(n) };
  let dec = 0;
  for (let i = 0; i < n; i++) {
    const b = list[i];
    const ok = b !== null && typeof b === 'object';
    cols.t[i] = ok ? cell(b.timestamp) : NaN;
    cols.o[i] = ok ? cell(b.open) : NaN;
    cols.h[i] = ok ? cell(b.high) : NaN;
    cols.l[i] = ok ? cell(b.low) : NaN;
    cols.c[i] = ok ? cell(b.close) : NaN;
    cols.v[i] = ok ? cell(b.volume) : NaN;
    if (i >= n - 50) dec = Math.max(dec, decimals(cols.c[i]));
  }
  const sym = { ticker: 'SYMBOL', tickerid: 'SYMBOL', root: 'SYMBOL', prefix: '', description: '', currency: 'USD', basecurrency: '', type: 'stock', timezone: 'Etc/UTC', session: 'regular', country: '', sector: '', industry: '', mintick: Math.pow(10, -Math.min(8, dec || 2)), pointvalue: 1, mincontract: 0 };
  // The symbol of the chart: { ticker, tickerid, … } or its "MARKET:TICKER" (script-data.js)
  const chartSym = typeof opt.symbol === 'string' ? symbolInfoOf(opt.symbol) : opt.symbol;
  if (chartSym && typeof chartSym === 'object') {
    for (const k of Object.keys(sym)) {
      const v = chartSym[k];
      if (typeof v === typeof sym[k] && (typeof v !== 'number' || v > 0)) sym[k] = typeof v === 'string' ? v.slice(0, 80) : v;
    }
    if (typeof chartSym.ticker === 'string' && typeof chartSym.tickerid !== 'string') sym.tickerid = sym.ticker;
    // The price step as the language gives it too: mintick = minmove / pricescale
    if (chartSym.pricescale > 0 && Number.isFinite(chartSym.pricescale)) sym.mintick = (chartSym.minmove > 0 ? chartSym.minmove : 1) / chartSym.pricescale;
  }
  // The exchange's hours (lib/time.js): the `session` of the datafeed's symbol info — { tz, hours, extended } —
  // gives the zone (unless the symbol names its own) and the sessions in the notation of the language
  const ses = opt.session !== null && typeof opt.session === 'object' ? opt.session : {};
  const own = opt.symbol && typeof opt.symbol === 'object' && typeof opt.symbol.timezone === 'string';
  if (!own && typeof ses.tz === 'string' && ses.tz) sym.timezone = ses.tz.slice(0, 64);
  else if (!own && typeof opt.timezone === 'string' && opt.timezone) sym.timezone = opt.timezone.slice(0, 64);
  const spec = (x) => (typeof x === 'string' && x.length <= 300 ? x : null);
  sym.hours = { regular: spec(ses.hours), extended: spec(ses.extended) };
  // Days the exchange does not trade and its short days (lib/time.js, sessionDays): not in a session string
  sym.days = sessionDays(ses);
  if (sym.session !== 'extended') sym.session = 'regular';
  const o = plan.outputs;
  const out = {
    plots: o.plots.map((p, k) => ({ v: new Float64Array(n).fill(NaN), c: p.dynamicColor ? new Array(n) : null, dynamic: p.dynamicColor, ref: { kind: 'plot', index: k } })),
    hlines: o.hlines.map((h, k) => ({ value: undefined, ref: { kind: 'hline', index: k } })),
    markers: o.markers.map((m) => ({ at: [], colors: [], y: [], dynamic: m.dynamicColor, color: m.color })),
    fills: o.fills.map((x) => ({ a: null, b: null, c: new Array(n), c2: x.gradient ? new Array(n) : null, tv: x.gradient ? new Float64Array(n).fill(NaN) : null, bv: x.gradient ? new Float64Array(n).fill(NaN) : null, gradient: x.gradient, dynamic: x.dynamicColor })),
    backgrounds: o.backgrounds.map(() => ({ c: new Array(n) })),
    barcolors: o.barcolors.map(() => ({ c: new Array(n) })),
    candles: o.candles.map((x) => ({ o: new Float64Array(n).fill(NaN), h: new Float64Array(n).fill(NaN), l: new Float64Array(n).fill(NaN), c: new Float64Array(n).fill(NaN), k: x.dynamicColor ? new Array(n) : null, w: x.dynamicWick ? new Array(n) : null, b: x.dynamicBorder ? new Array(n) : null, dynamic: x.dynamicColor })),
    alerts: o.alerts.map(() => ({ at: [] })),
    calls: newCalls(),
  };
  const rt = {
    n,
    i: 0,
    ...cols,
    ops: n * 6,
    budget: cap > 0 && cap < LIMITS.ops ? cap : LIMITS.ops,
    cache: new Map(),
    sym,
    // interval: '15', '60', '1D', 'W' (the corpus runner says timeframe), or ours: '15min', '1h', '1d'
    tf: pineOf(opt, plan.version) ? intervalOf(pineOf(opt, plan.version)) : guessInterval(cols.t),
    // The zone of hour(), dayofweek, timestamp()… without one of their own: the exchange's
    tz: sym.timezone,
    live: opt.live === true,
    // timenow: the moment the host gives; without it — the time of the last bar (lib/time.js), so a run repeats
    now: typeof opt.now === 'number' && opt.now - opt.now === 0 ? opt.now : NaN,
    inputDefs: plan.inputs,
    inputVals: inputsOf(plan, exposed, given),
    // max_*_count of the declaration: caps of the drawing objects (objects.js); the pool is made on the first object
    caps: plan.meta.caps || null,
    pool: null,
    out,
    jump: 0,
    depth: 0,
    version: plan.version,
    // Other symbols and time frames (lib/request.js): the mode of this run and its context
    req: inner,
  };
  if (inner) rt.ops += inner.ops || 0;
  const root = newFrame(plan.root, rt, null);
  // A run over the bars of another symbol runs only the statements its requests need (lib/request.js, sliceOf)
  const main = inner?.main || plan.main;
  const finding = inner?.mode === 'find';
  // A strategy: the broker fills the orders of the earlier candles before the script sees a candle, and those
  // the script places for the closing tick after it (lib/strategy.js). A run inside another one has its own,
  // so the commands of the strategy work there too; only the chart's own run reports trades
  const broker = plan.meta.kind === 'strategy' && plan.meta.strategy ? (rt.strat = startBroker(plan.meta.strategy, rt)) : null;
  try {
    for (let i = 0; i < n; i++) {
      rt.i = i;
      if (broker) broker.fill(i);
      if (finding) {
        // The find run only looks for the calls: an error on one bar is no reason to stop looking
        try {
          main(root);
        } catch (e) {
          rt.depth = 0;
          if (e?.code === 'E_BUDGET') break;
        }
      } else main(root);
      rt.jump = 0;
      if (broker) broker.settle(i);
    }
  } catch (e) {
    // The log written before an error stays with it (runtime.error() of the script, a wrong argument…)
    if (e instanceof ScriptError) e.logs = logsOf(rt);
    throw e;
  }
  if (inner) return rt;
  const done = result(plan, rt, exposed);
  if (broker) done.strategy = broker.result();
  return done;
}

// Columns of the run → the result of run(), in the shape of script.js
function result(plan, rt, exposed) {
  const n = rt.n;
  const o = plan.outputs;
  const shift = (arr, off) => {
    if (!off) return arr;
    const next = new Array(n).fill(null);
    for (let i = 0; i < n; i++) if (i + off >= 0 && i + off < n) next[i + off] = arr[i];
    return next;
  };
  const colorsOf = (src) => src.map((c) => (typeof c === 'string' ? outColor(normColor(c)) : null));
  const plotValues = o.plots.map((p, k) => {
    const col = rt.out.plots[k];
    const values = new Array(n);
    for (let i = 0; i < n; i++) {
      const x = col.v[i];
      values[i] = x - x === 0 ? x + 0 : null; // -0 is 0
    }
    let colors = null;
    if (col.dynamic) {
      colors = new Array(n);
      for (let i = 0; i < n; i++) {
        const c = col.c[i];
        colors[i] = typeof c === 'string' ? outColor(normColor(c)) : null;
        // A bar whose color is na (or fully transparent) is not drawn
        if (colors[i] === null && col.c[i] !== undefined) values[i] = null;
      }
    }
    return { values: shift(values, p.offset), colors: colors && shift(colors, p.offset) };
  });
  const plots = [];
  o.plots.forEach((p, k) => {
    if (p.hidden) return;
    const { values, colors } = plotValues[k];
    const entry = { ...plotShape(p), values };
    delete entry.dynamicColor;
    if (colors) {
      const first = colors.find((c) => c);
      if (first && colors.every((c) => c === first || c === null)) entry.color = entry.color || first;
      else entry.colors = colors;
    }
    plots.push(entry);
  });
  const hlines = [];
  o.hlines.forEach((h, k) => {
    if (h.hidden) return;
    const v = rt.out.hlines[k].value;
    hlines.push({ title: h.title, color: outColor(h.color), width: h.width, style: h.style, value: typeof v === 'number' && v - v === 0 ? v : null });
  });
  // plotshape / plotarrow → markers; plotchar → labels with its character
  const markers = [];
  const labels = [];
  o.markers.forEach((m, k) => {
    if (m.hidden) return;
    const col = rt.out.markers[k];
    const at = [];
    const colors = [];
    const ys = [];
    col.at.forEach((i, j) => {
      const x = i + m.offset;
      if (x < 0 || x >= n) return;
      at.push(x);
      if (col.dynamic) colors.push(outColor(normColor(col.colors[j])));
      ys.push(col.y[j]);
    });
    let color = outColor(m.color);
    let perHit = null;
    if (col.dynamic) {
      color = colors.find(Boolean) || null;
      if (colors.some((c) => c !== color)) perHit = colors;
    }
    const place = MARKER_PLACE[m.location] || m.position;
    if (m.kind === 'char') {
      const entry = { at, text: m.title, position: place === 'below' || place === 'bottom' ? 'below' : 'above', shape: 'text', size: 'normal', color };
      if (perHit) entry.colors = perHit;
      labels.push(entry);
      return;
    }
    const entry = { shape: MARKER_SHAPE[m.kind] || m.shape, position: place, title: m.title, color, at };
    if (perHit) entry.colors = perHit;
    if (place === 'price') entry.y = ys.map((v) => (typeof v === 'number' && v - v === 0 ? v : null));
    markers.push(entry);
  });
  // A fill carries the values of both of its sides, so it is drawn even between hidden plots
  const sideOf = (ref) => {
    if (ref && ref.kind === 'plot') return plotValues[ref.index].values;
    if (ref && ref.kind === 'hline') {
      const v = rt.out.hlines[ref.index].value;
      return typeof v === 'number' && v - v === 0 ? v : null;
    }
    return null;
  };
  const fills = [];
  o.fills.forEach((x, k) => {
    if (x.hidden) return;
    const col = rt.out.fills[k];
    const entry = { a: sideOf(col.a), b: sideOf(col.b), color: outColor(x.color), opacity: 1 };
    // A gradient fill is drawn in the color of its top edge
    if (x.gradient) entry.colors = colorsOf(col.c);
    else if (col.dynamic) entry.colors = colorsOf(col.c);
    if (entry.colors && !entry.color) entry.color = entry.colors.find(Boolean) || null;
    fills.push(entry);
  });
  const backgrounds = [];
  o.backgrounds.forEach((x, k) => {
    if (x.hidden) return;
    const per = shift(colorsOf(rt.out.backgrounds[k].c), x.offset);
    const at = [];
    const colors = [];
    per.forEach((c, i) => {
      if (c) {
        at.push(i);
        colors.push(c);
      }
    });
    backgrounds.push({ at, color: null, colors, opacity: 1 });
  });
  // barcolor(): the last call that gives a bar a color wins
  let barColors = null;
  o.barcolors.forEach((x, k) => {
    if (x.hidden) return;
    const per = shift(colorsOf(rt.out.barcolors[k].c), x.offset);
    if (!barColors) barColors = new Array(n).fill(null);
    per.forEach((c, i) => {
      if (c) barColors[i] = c;
    });
  });
  // plotcandle() / plotbar(): the body, the wick and the border by bar (script-output.js, normCandles); display.none — not drawn
  const candles = [];
  o.candles.forEach((x, k) => {
    if (x.hidden) return;
    const col = rt.out.candles[k];
    const arr = (a) => Array.from(a, (v) => (v - v === 0 ? v : null));
    const entry = { kind: x.kind, title: x.title, color: outColor(x.color), wick: outColor(x.wick), border: outColor(x.border), open: arr(col.o), high: arr(col.h), low: arr(col.l), close: arr(col.c) };
    if (col.k) entry.colors = colorsOf(col.k);
    if (col.w) entry.wicks = colorsOf(col.w);
    if (col.b) entry.borders = colorsOf(col.b);
    // A color of the bar given but na there — no candle on it; no color given — up and down colors of the theme
    if (x.given && !col.k && !entry.color) entry.none = true;
    candles.push(entry);
  });
  // Signals for alerts (alerts.js): the placeholders of a message are those of the symbol and the interval of the run
  const vars = { ticker: rt.sym.ticker, exchange: rt.sym.prefix, interval: VARS.get('timeframe.period')?.get(rt) ?? '', 'syminfo.currency': rt.sym.currency, 'syminfo.basecurrency': rt.sym.basecurrency };
  const alerts = signalsOf(plan, rt, { rawPlots: o.plots.map((p, k) => ({ title: p.title, v: rt.out.plots[k].v })), vars, num: numText, fills: rt.strat ? rt.strat.fills() : null });
  return {
    ok: true,
    errors: [],
    inputs: exposed.map(({ slot }) => rt.inputVals[slot]),
    ops: rt.ops,
    plots,
    hlines,
    markers,
    labels,
    fills,
    backgrounds,
    barColors,
    objects: objectsOf(rt),
    candles,
    alerts,
    // log.info() / log.warning() / log.error(): { level, bar, time, text }, the newest LIMITS.logs
    logs: logsOf(rt),
  };
}
