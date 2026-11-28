// Fire Charts — Pine Script compatible mode: candles, the state of the
// bar, the symbol and the interval, colors, na and type casts, the script
// declaration, inputs and outputs. Names and behavior follow the language;
// the code is ours. docs/COMPAT.md, "Built-ins".
import { def, defVar, defBar, defConst, later, FUNCS } from '../registry.js';
import { fail, LIMITS } from '../errors.js';
import { isNa, truthy, num, int, normColor, rgba, parts, alphaOf, PALETTE, PALETTE_V5, PEnum, textOf } from '../values.js';
import { ALERT_FREQ, noteCall } from '../alerts.js';

// ---------------------------------------------------------------- candles
const at = (col) => (rt, j) => (j >= 0 && j < rt.n ? col(rt, j) : NaN);
defBar('open', at((rt, j) => rt.o[j]));
defBar('high', at((rt, j) => rt.h[j]));
defBar('low', at((rt, j) => rt.l[j]));
defBar('close', at((rt, j) => rt.c[j]));
defBar('volume', at((rt, j) => rt.v[j]));
defBar('hl2', at((rt, j) => (rt.h[j] + rt.l[j]) / 2));
defBar('hlc3', at((rt, j) => (rt.h[j] + rt.l[j] + rt.c[j]) / 3));
defBar('ohlc4', at((rt, j) => (rt.o[j] + rt.h[j] + rt.l[j] + rt.c[j]) / 4));
defBar('hlcc4', at((rt, j) => (rt.h[j] + rt.l[j] + 2 * rt.c[j]) / 4));
defBar('bar_index', (rt, j) => (j >= 0 && j < rt.n ? j : NaN));
// time, time_close, the calendar, timestamp(), time() and the sessions — lib/time.js
defVar('last_bar_index', (rt) => rt.n - 1);
defVar('na', () => NaN);

// ---------------------------------------------------------------- the state of the bar
defVar('barstate.isfirst', (rt) => rt.i === 0);
defVar('barstate.islast', (rt) => rt.i === rt.n - 1);
defVar('barstate.ishistory', (rt) => rt.i < rt.n - 1 || !rt.live);
defVar('barstate.isrealtime', (rt) => rt.live && rt.i === rt.n - 1);
defVar('barstate.isnew', () => true);
defVar('barstate.isconfirmed', (rt) => !rt.live || rt.i < rt.n - 1);
defVar('barstate.islastconfirmedhistory', (rt) => (rt.live ? rt.i === rt.n - 2 : rt.i === rt.n - 1));

// ---------------------------------------------------------------- the symbol and the interval
// syminfo.timezone and syminfo.session — lib/time.js
for (const key of ['ticker', 'tickerid', 'root', 'prefix', 'description', 'currency', 'basecurrency', 'type', 'country', 'sector', 'industry']) {
  defVar(`syminfo.${key}`, (rt) => rt.sym[key]);
}
defVar('syminfo.mintick', (rt) => rt.sym.mintick);
defVar('syminfo.pointvalue', (rt) => rt.sym.pointvalue);
defVar('syminfo.volumetype', () => 'base');
// timeframe.period, timeframe.main_period and the functions of time frames — lib/request.js
defVar('timeframe.multiplier', (rt) => rt.tf.multiplier);
defVar('timeframe.isintraday', (rt) => rt.tf.unit === 'S' || rt.tf.unit === '');
defVar('timeframe.isdaily', (rt) => rt.tf.unit === 'D');
defVar('timeframe.isweekly', (rt) => rt.tf.unit === 'W');
defVar('timeframe.ismonthly', (rt) => rt.tf.unit === 'M');
defVar('timeframe.isdwm', (rt) => rt.tf.unit === 'D' || rt.tf.unit === 'W' || rt.tf.unit === 'M');
defVar('timeframe.isminutes', (rt) => rt.tf.unit === '');
defVar('timeframe.isseconds', (rt) => rt.tf.unit === 'S');
defVar('timeframe.isticks', () => false);
defVar('chart.bg_color', () => '#131722ff');
defVar('chart.fg_color', () => '#d1d4dcff');
defVar('chart.is_standard', () => true);
for (const k of ['heikinashi', 'kagi', 'linebreak', 'pnf', 'range', 'renko']) defVar(`chart.is_${k}`, () => false);
// chart.left_visible_bar_time, chart.right_visible_bar_time — lib/time.js (the times of the bars as the language sees them)

/** An interval of the language ("15", "60", "1D", "W", "3M", "30S") → { period, unit, multiplier, ms }. */
export function intervalOf(text) {
  const m = /^(\d*)([SDWM]?)$/i.exec(String(text || '').trim());
  if (!m) return { period: 'D', unit: 'D', multiplier: 1, ms: 86400000 };
  const multiplier = m[1] ? Number(m[1]) : 1;
  const unit = m[2].toUpperCase();
  const base = unit === 'S' ? 1000 : unit === 'D' ? 86400000 : unit === 'W' ? 7 * 86400000 : unit === 'M' ? 30.4375 * 86400000 : 60000;
  const period = unit ? (multiplier === 1 && unit !== 'S' ? unit : `${multiplier}${unit}`) : String(multiplier);
  return { period, unit, multiplier, ms: multiplier * base };
}
function fromSeconds(s) {
  if (!(s > 0)) return 'D';
  if (s < 60) return `${Math.max(1, Math.round(s))}S`;
  if (s < 86400) return String(Math.round(s / 60));
  if (s < 7 * 86400) return `${Math.round(s / 86400)}D`;
  if (s < 28 * 86400) return `${Math.round(s / (7 * 86400))}W`;
  return `${Math.max(1, Math.round(s / (30.4375 * 86400)))}M`;
}
/** The interval of the bars, from the most common distance between them. */
export function guessInterval(t) {
  const n = t.length;
  if (n < 2) return intervalOf('D');
  const seen = new Map();
  for (let i = Math.max(1, n - 200); i < n; i++) {
    const d = t[i] - t[i - 1];
    if (d > 0) seen.set(d, (seen.get(d) || 0) + 1);
  }
  let best = 86400000;
  let most = 0;
  for (const [d, k] of seen) if (k > most || (k === most && d < best)) [best, most] = [d, k];
  return intervalOf(fromSeconds(best / 1000));
}

// ---------------------------------------------------------------- na and casts
def('na', 'x', (rt, st, [x]) => isNa(x));
def('nz', 'source, replacement?', (rt, st, [x, r]) => {
  if (!isNa(x)) return x;
  if (r !== undefined) return r;
  return typeof x === 'string' ? '' : 0;
});
def('fixnan', 'source', (rt, st, [x]) => {
  if (!isNa(x)) st.last = x;
  return st.last === undefined ? NaN : st.last;
}, { state: true });
def('int', 'x', (rt, st, [x]) => (x instanceof PEnum ? NaN : int(x)));
def('float', 'x', (rt, st, [x]) => num(x));
def('bool', 'x', (rt, st, [x]) => truthy(x));
def('string', 'x', (rt, st, [x]) => (isNa(x) ? NaN : textOf(x)));
def('color', 'x', (rt, st, [x]) => (typeof x === 'string' ? normColor(x) : NaN));
for (const t of ['line', 'label', 'box', 'table', 'linefill', 'polyline']) def(t, 'x', (rt, st, [x]) => x);
def('max_bars_back', 'var, num', () => undefined);
// runtime.error() and log.* — lib/log.js

// ---------------------------------------------------------------- colors
// The palette of version 6; red, teal and yellow were other colors in version 5
for (const [k, v] of Object.entries(PALETTE)) defConst(`color.${k}`, v, PALETTE_V5[k]);
// A na color or a na transparency gives na; the transparency is clipped to 0–100
def('color.new', 'color, transp?', (rt, st, [c, t]) => {
  const p = parts(c);
  const tr = t === undefined ? 0 : num(t);
  if (!p || tr !== tr) return NaN;
  return rgba(p[0], p[1], p[2], alphaOf(tr));
});
// Channels: whole numbers clipped to 0–255, na is 0; a na transparency is fully transparent
const channel = (x) => {
  const v = num(x);
  return v !== v || v <= 0 ? 0 : v >= 255 ? 255 : Math.trunc(v);
};
def('color.rgb', 'red, green, blue, transp?', (rt, st, [r, g, b, t]) => {
  const tr = t === undefined ? 0 : num(t);
  return rgba(channel(r), channel(g), channel(b), tr === tr ? alphaOf(tr) : 0);
});
// The parts of a na color: 0 for the channels, 100 for the transparency
def('color.r', 'color', (rt, st, [c]) => parts(c)?.[0] ?? 0);
def('color.g', 'color', (rt, st, [c]) => parts(c)?.[1] ?? 0);
def('color.b', 'color', (rt, st, [c]) => parts(c)?.[2] ?? 0);
def('color.t', 'color', (rt, st, [c]) => {
  const p = parts(c);
  return p ? Math.round((1 - p[3] / 255) * 100) : 100;
});
// A mix of two colors with their alpha premultiplied (a more transparent end gives less of its hue);
// never na: with nothing to mix (a na value or bound, equal bounds) — the transparent color with no hue
const NONE = '#00000000';
def('color.from_gradient', 'value, bottom_value, top_value, bottom_color, top_color', (rt, st, [v, lo, hi, cl, ch]) => {
  const x = num(v);
  const b0 = num(lo);
  const t0 = num(hi);
  if (x !== x || b0 !== b0 || t0 !== t0) return NONE;
  const span = t0 - b0;
  if (span === 0) return NONE;
  const pos = (Math.max(Math.min(x, t0), b0) - b0) / span;
  const rest = 1 - pos;
  const a = parts(cl) || [0, 0, 0, 0];
  const b = parts(ch) || [0, 0, 0, 0];
  const alpha = a[3] * rest + b[3] * pos;
  if (alpha === 0) return NONE;
  const scale = alpha / 255;
  const mix = (k) => Math.trunc((((a[3] / 255) * a[k]) * rest + ((b[3] / 255) * b[k]) * pos) / scale);
  return rgba(mix(0), mix(1), mix(2), Math.trunc(alpha));
});

// ---------------------------------------------------------------- constants of the outputs
['line', 'linebr', 'stepline', 'stepline_diamond', 'steplinebr', 'histogram', 'columns', 'area', 'areabr', 'circles', 'cross'].forEach((s) => defConst(`plot.style_${s}`, s));
['solid', 'dotted', 'dashed'].forEach((s) => defConst(`plot.linestyle_${s}`, s));
['solid', 'dotted', 'dashed'].forEach((s) => defConst(`hline.style_${s}`, s));
['xcross', 'cross', 'triangleup', 'triangledown', 'flag', 'circle', 'arrowup', 'arrowdown', 'labelup', 'labeldown', 'square', 'diamond'].forEach((s) => defConst(`shape.${s}`, s));
['abovebar', 'belowbar', 'top', 'bottom', 'absolute'].forEach((s) => defConst(`location.${s}`, s));
['auto', 'tiny', 'small', 'normal', 'large', 'huge'].forEach((s) => defConst(`size.${s}`, s));
['none', 'all', 'data_window', 'pane', 'price_scale', 'status_line', 'pine_screener'].forEach((s) => defConst(`display.${s}`, s));
['inherit', 'price', 'volume', 'percent', 'mintick'].forEach((s) => defConst(`format.${s}`, s));
['right', 'left', 'none'].forEach((s) => defConst(`scale.${s}`, s));
['top_left', 'top_center', 'top_right', 'middle_left', 'middle_center', 'middle_right', 'bottom_left', 'bottom_center', 'bottom_right'].forEach((s) => defConst(`position.${s}`, s));
['none', 'left', 'right', 'both'].forEach((s) => defConst(`extend.${s}`, s));
['bar_index', 'bar_time'].forEach((s) => defConst(`xloc.${s}`, s));
['price', 'abovebar', 'belowbar'].forEach((s) => defConst(`yloc.${s}`, s));
['left', 'center', 'right', 'top', 'bottom'].forEach((s) => defConst(`text.align_${s}`, s));
['auto', 'none', 'left', 'right'].forEach((s) => defConst(`text.wrap_${s}`, s));
['default', 'monospace'].forEach((s) => defConst(`font.family_${s}`, s));
['gaps_on', 'gaps_off', 'lookahead_on', 'lookahead_off'].forEach((s) => defConst(`barmerge.${s}`, s));
['all', 'once_per_bar', 'once_per_bar_close'].forEach((s) => defConst(`alert.freq_${s}`, s));
['regular', 'extended'].forEach((s) => defConst(`session.${s}`, s));
['ascending', 'descending'].forEach((s) => defConst(`order.${s}`, s));
['none', 'dividends', 'splits'].forEach((s) => defConst(`adjustment.${s}`, s));
for (const c of ['NONE', 'USD', 'EUR', 'RUB', 'GBP', 'JPY', 'CNY', 'CHF', 'CAD', 'AUD', 'HKD', 'INR', 'BRL', 'MXN', 'KRW', 'SEK', 'NOK', 'TRY', 'ZAR', 'BTC', 'ETH', 'USDT']) defConst(`currency.${c}`, c);

// ---------------------------------------------------------------- the declaration
// indicator(), strategy(), library(): read at compile time from the arguments written in place
export const declare = (kind) => (cc, node, args) => {
  if (cc.meta.kind) throw fail('E_ONCE', node, { name: kind });
  cc.meta.kind = kind;
  const title = cc.constOf(args[0]);
  const short = cc.constOf(args[1]);
  const overlay = cc.constOf(args[2]);
  cc.meta.title = typeof title === 'string' ? title : '';
  cc.meta.shorttitle = typeof short === 'string' ? short : '';
  cc.meta.overlay = overlay === true || (kind === 'strategy' && overlay === undefined);
  const precision = cc.constOf(args[4]);
  if (typeof precision === 'number') cc.meta.precision = precision;
  const format = cc.constOf(args[3]);
  if (typeof format === 'string') cc.meta.format = format;
  // max_labels_count, max_lines_count, max_boxes_count, max_polylines_count: caps of the drawing objects (objects.js)
  const params = FUNCS.get(kind)?.params || [];
  params.forEach((p, k) => {
    const v = /^max_\w+_count$/.test(p.name) && p.name !== 'max_bars_back' ? cc.constOf(args[k]) : undefined;
    if (typeof v === 'number' && v === v) (cc.meta.caps || (cc.meta.caps = {}))[p.name] = Math.trunc(v);
  });
};
const noop = () => undefined;
def('indicator', 'title, shorttitle?, overlay?, format?, precision?, scale?, max_bars_back?, timeframe?, timeframe_gaps?, explicit_plot_zorder?, max_lines_count?, max_labels_count?, max_boxes_count?, calc_bars_count?, max_polylines_count?, dynamic_requests?, behind_chart?', noop, { hook: declare('indicator'), top: true });
// strategy() and strategy.* — lib/strategy.js
def('library', 'title, overlay?, dynamic_requests?', noop, { hook: declare('library'), top: true });

// ---------------------------------------------------------------- inputs
// Inputs become fields of the editor: numbers, switches and lists (a text with options, a source —
// the editor keeps the index of the choice); colors, symbols and times keep the value written in the script
/** The sources input.source() offers, in this order. */
export const SOURCE_LIST = Object.freeze(['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'hlcc4']);
const SOURCES = new Set(SOURCE_LIST);
const SOURCE_BARS = {
  open: (rt, j) => rt.o[j],
  high: (rt, j) => rt.h[j],
  low: (rt, j) => rt.l[j],
  close: (rt, j) => rt.c[j],
  volume: (rt, j) => rt.v[j],
  hl2: (rt, j) => (rt.h[j] + rt.l[j]) / 2,
  hlc3: (rt, j) => (rt.h[j] + rt.l[j] + rt.c[j]) / 3,
  ohlc4: (rt, j) => (rt.o[j] + rt.h[j] + rt.l[j] + rt.c[j]) / 4,
  hlcc4: (rt, j) => (rt.h[j] + rt.l[j] + 2 * rt.c[j]) / 4,
};
function inputHook(kind) {
  return (cc, node, args) => {
    if (cc.inputs.length >= LIMITS.inputs) throw fail('E_INPUTS', node, { max: LIMITS.inputs });
    const [dflt, title] = args;
    let k = kind;
    let value = cc.constOf(dflt);
    if (k === 'auto') {
      // input(defval, …): the kind of the default
      if (dflt && dflt.t === 'id' && SOURCES.has(dflt.name)) k = 'source';
      else if (typeof value === 'boolean') k = 'bool';
      else if (typeof value === 'number') k = dflt && dflt.t === 'num' && dflt.int ? 'int' : 'float';
      else if (typeof value === 'string') k = value.startsWith('#') && value.length === 9 && dflt.t !== 'str' ? 'color' : 'string';
      else k = 'other';
    }
    // input.int(14, "Length", [1, 5, 14]): a list in third place is the list of options
    let options = null;
    let lo = null;
    let hi = null;
    let step = null;
    const named = (name) => {
      const at = node.named.find((a) => a.name === name);
      return at ? cc.constOf(at.value) : undefined;
    };
    if (k === 'int' || k === 'float') {
      const third = node.list[2];
      if (third && third.t === 'tuple') options = cc.constOf(third);
      else {
        lo = cc.constOf(args[2]);
        hi = cc.constOf(args[3]);
        step = cc.constOf(args[4]);
      }
      if (named('options') !== undefined) options = named('options');
      if (typeof value !== 'number') value = 0;
    }
    if (k === 'bool' && typeof value !== 'boolean') value = false;
    const hint = cc.hint;
    let id = hint || `input${cc.inputs.length + 1}`;
    for (let n = 2; cc.inputs.some((x) => x.id === id); n++) id = `${hint || 'input'}_${n}`;
    const t = cc.constOf(title);
    const entry = {
      id,
      title: typeof t === 'string' ? t : hint,
      kind: k,
      default: value,
      min: typeof lo === 'number' ? lo : null,
      max: typeof hi === 'number' ? hi : null,
      step: typeof step === 'number' && step > 0 ? step : null,
      integer: k === 'int' || k === 'bool',
      options: Array.isArray(options) ? options : null,
    };
    if (k === 'bool') Object.assign(entry, { default: value ? 1 : 0, min: 0, max: 1, step: 1 });
    // input.string(…, options = [...]): a list of texts, kept as the index of the choice
    if (k === 'string') {
      const opts = named('options') ?? (node.list[2] && node.list[2].t === 'tuple' ? cc.constOf(node.list[2]) : undefined);
      if (Array.isArray(opts) && opts.length && opts.length <= 100 && opts.every((x) => typeof x === 'string')) {
        const at = Math.max(0, opts.indexOf(value));
        Object.assign(entry, { choices: opts.map((x) => x.slice(0, 80)), default: at, min: 0, max: opts.length - 1, step: 1, integer: true });
      }
    }
    // input.source(close): the list of the candle series, kept as the index
    if (k === 'source') {
      const name = dflt && dflt.t === 'id' && SOURCES.has(dflt.name) ? dflt.name : null;
      if (name) Object.assign(entry, { source: name, choices: SOURCE_LIST.slice(), default: SOURCE_LIST.indexOf(name), min: 0, max: SOURCE_LIST.length - 1, step: 1, integer: true });
      else entry.kind = 'other';
    }
    // input.color(#2962ff): a color field in the editor; the value is kept as the number 0xRRGGBBAA (the stored
    // parameters of a chart are numbers), a default that is not a color written in place stays as in the script
    if (k === 'color') {
      if (typeof value === 'string' && /^#[0-9a-f]{8}$/i.test(value)) Object.assign(entry, { default: parseInt(value.slice(1), 16), min: 0, max: 0xffffffff, step: 1, integer: true });
      else entry.kind = 'other';
    }
    if (k === 'int' && entry.step === null) entry.step = 1;
    node.slot = cc.inputs.length;
    cc.inputs.push(entry);
  };
}
/** A color input's number 0xRRGGBBAA → '#rrggbbaa'. */
export const colorOfInput = (v) => `#${(Math.max(0, Math.min(0xffffffff, Math.round(v))) >>> 0).toString(16).padStart(8, '0')}`;
// At run time an input gives the value from the editor (numbers and switches) or its default
const inputValue = (rt, st, a, node) => {
  const entry = rt.inputDefs[node.slot];
  const v = rt.inputVals[node.slot];
  if (entry.kind === 'source') {
    // The source chosen in the editor (an index into SOURCE_LIST); the default — the expression of the script
    const name = SOURCE_LIST[v];
    return name && name !== entry.source ? SOURCE_BARS[name](rt, rt.i) : a[0];
  }
  if (entry.kind === 'other') return a[0];
  if (entry.kind === 'color') return typeof v === 'number' && v - v === 0 ? colorOfInput(v) : a[0];
  if (entry.kind === 'bool') return v !== 0;
  if (entry.kind === 'int' || entry.kind === 'float') return v;
  // A text with a list of options: the editor keeps the index of the choice
  if (entry.choices) return entry.choices[v] ?? entry.choices[0];
  return entry.default === undefined ? a[0] : entry.default;
};
const INPUT_TAIL = 'tooltip?, inline?, group?, confirm?, display?, active?';
def('input', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('auto') });
def('input.int', `defval, title?, minval?, maxval?, step?, ${INPUT_TAIL}, options?`, inputValue, { hook: inputHook('int') });
def('input.float', `defval, title?, minval?, maxval?, step?, ${INPUT_TAIL}, options?`, inputValue, { hook: inputHook('float') });
def('input.bool', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('bool') });
def('input.string', `defval, title?, options?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('string') });
def('input.text_area', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('string') });
def('input.color', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('color') });
def('input.source', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('source') });
def('input.timeframe', `defval, title?, options?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('string') });
def('input.symbol', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('string') });
def('input.session', `defval, title?, options?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('string') });
def('input.price', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('float') });
def('input.time', `defval, title?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('other') });
def('input.enum', `defval, title?, options?, ${INPUT_TAIL}`, inputValue, { hook: inputHook('other') });

// ---------------------------------------------------------------- outputs
// Each output is described at compile time (cc.outputs, node.slot) and filled
// candle by candle at run time (rt.out); index.js turns the columns into the
// result of run()
const LINE_STYLES = new Set(['solid', 'dotted', 'dashed']);
const HIST = new Set(['histogram', 'columns']);
const named = (cc, node, name) => {
  const a = node.named.find((x) => x.name === name);
  return a ? cc.constOf(a.value) : undefined;
};
const staticColor = (cc, arg) => {
  if (!arg) return { color: null, dynamic: false };
  const c = cc.constOf(arg);
  if (typeof c === 'string' && c.length === 9) return { color: c, dynamic: false };
  if (c !== undefined && isNa(c)) return { color: null, dynamic: false };
  return { color: null, dynamic: true };
};
const titleText = (cc, arg) => {
  const t = cc.constOf(arg);
  return typeof t === 'string' ? t.replace(/[\u0000-\u001f\u007f]/g, ' ') : '';
};
const shown = (cc, arg) => cc.constOf(arg) !== 'none';
const offsetOf = (cc, arg) => {
  const v = cc.constOf(arg);
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : 0;
};
const plotSlot = (cc, node) => {
  if (cc.outputs.plots.length + cc.outputs.candles.length >= LIMITS.plots) throw fail('E_PLOTS', node, { max: LIMITS.plots });
};
def('plot', 'series, title?, color?, linewidth?, style?, trackprice?, histbase?, offset?, join?, editable?, show_last?, display?, format?, precision?, force_overlay?, linestyle?', (rt, st, a, node) => {
  const o = rt.out.plots[node.slot];
  const v = a[0];
  o.v[rt.i] = typeof v === 'number' ? v : v === true ? 1 : v === false ? 0 : NaN;
  if (o.dynamic && a[2] !== undefined) o.c[rt.i] = a[2];
  return o.ref;
}, {
  top: true,
  hook: (cc, node, args) => {
    plotSlot(cc, node);
    const style = cc.constOf(args[4]);
    const { color, dynamic } = staticColor(cc, args[2]);
    const width = cc.constOf(args[3]);
    const ls = cc.constOf(args[15]);
    node.slot = cc.outputs.plots.length;
    cc.outputs.plots.push({
      type: HIST.has(style) ? 'hist' : 'line',
      kind: typeof style === 'string' ? style : 'line',
      title: titleText(cc, args[1]),
      color,
      dynamicColor: dynamic,
      width: typeof width === 'number' ? Math.max(1, Math.min(8, Math.round(width))) : 1,
      style: LINE_STYLES.has(ls) ? ls : 'solid',
      offset: offsetOf(cc, args[7]),
      hidden: !shown(cc, args[11]),
      histbase: typeof cc.constOf(args[6]) === 'number' ? cc.constOf(args[6]) : 0,
    });
  },
});
const shapeOf = (style, location) => {
  if (style === 'triangleup' || style === 'arrowup' || style === 'labelup') return 'up';
  if (style === 'triangledown' || style === 'arrowdown' || style === 'labeldown') return 'down';
  return location === 'belowbar' || location === 'bottom' ? 'up' : 'down';
};
const placeOf = (location) => (location === 'belowbar' || location === 'bottom' ? 'below' : 'above');
const markerHook = (char) => (cc, node, args) => {
  if (cc.outputs.markers.length >= LIMITS.plots) throw fail('E_PLOTS', node, { max: LIMITS.plots });
  // plotshape(series, title, style, location, color, offset, text, …); plotchar(series, title, char, location, color, offset, text, …)
  const style = char ? 'char' : cc.constOf(args[2]) ?? 'xcross';
  const location = cc.constOf(args[3]) ?? 'abovebar';
  const { color, dynamic } = staticColor(cc, args[4]);
  const text = cc.constOf(args[6]);
  const glyph = char ? cc.constOf(args[2]) : '';
  node.slot = cc.outputs.markers.length;
  cc.outputs.markers.push({
    shape: shapeOf(style, location),
    position: placeOf(location),
    kind: typeof style === 'string' ? style : 'xcross',
    location: typeof location === 'string' ? location : 'abovebar',
    title: [typeof glyph === 'string' ? glyph : '', typeof text === 'string' ? text : ''].filter(Boolean).join(' ').slice(0, 80),
    name: titleText(cc, args[1]),
    color,
    dynamicColor: dynamic,
    offset: offsetOf(cc, args[5]),
    hidden: !shown(cc, args[11]),
  });
};
const markerRun = (rt, st, a, node) => {
  const m = rt.out.markers[node.slot];
  const v = a[0];
  if (v === true || (typeof v === 'number' && v === v && v !== 0)) {
    const c = m.dynamic ? a[4] : m.color;
    if (!m.dynamic || !isNa(c)) {
      m.at.push(rt.i);
      m.y.push(typeof v === 'number' ? v : NaN);
      if (m.dynamic) m.colors.push(c);
    }
  }
};
def('plotshape', 'series, title?, style?, location?, color?, offset?, text?, textcolor?, editable?, size?, show_last?, display?, format?, precision?, force_overlay?', markerRun, { top: true, hook: markerHook(false) });
def('plotchar', 'series, title?, char?, location?, color?, offset?, text?, textcolor?, editable?, size?, show_last?, display?, format?, precision?, force_overlay?', markerRun, { top: true, hook: markerHook(true) });
def('plotarrow', 'series, title?, colorup?, colordown?, offset?, minheight?, maxheight?, editable?, show_last?, display?, format?, precision?, force_overlay?', (rt, st, a, node) => {
  const v = num(a[0]);
  if (!(v === v) || v === 0) return;
  const m = rt.out.markers[node.slot + (v > 0 ? 0 : 1)];
  m.at.push(rt.i);
  m.y.push(v);
}, {
  top: true,
  hook: (cc, node, args) => {
    if (cc.outputs.markers.length + 2 > LIMITS.plots) throw fail('E_PLOTS', node, { max: LIMITS.plots });
    const up = cc.constOf(args[2]);
    const down = cc.constOf(args[3]);
    node.slot = cc.outputs.markers.length;
    const name = titleText(cc, args[1]);
    const base = { title: '', name, dynamicColor: false, offset: offsetOf(cc, args[4]), hidden: !shown(cc, args[9]) };
    cc.outputs.markers.push({ ...base, shape: 'up', position: 'below', kind: 'arrowup', location: 'belowbar', color: typeof up === 'string' ? up : PALETTE.green });
    cc.outputs.markers.push({ ...base, shape: 'down', position: 'above', kind: 'arrowdown', location: 'abovebar', color: typeof down === 'string' ? down : PALETTE.red });
  },
});
// plotcandle(): the body (color), the wick (wickcolor) and the border (bordercolor) — each a color of its own or
// the body's; plotbar(): one color. A color that depends on the bar is kept per bar (na — the candle is not drawn)
const NO_COLOR = { color: null, dynamic: false };
const candleHook = (kind) => (cc, node, args) => {
  plotSlot(cc, node);
  const body = staticColor(cc, args[5]);
  const wick = kind === 'candle' ? staticColor(cc, args[6]) : NO_COLOR;
  const border = kind === 'candle' ? staticColor(cc, args[9]) : NO_COLOR;
  node.slot = cc.outputs.candles.length;
  cc.outputs.candles.push({
    kind, title: titleText(cc, args[4]), color: body.color, dynamicColor: body.dynamic, given: Boolean(args[5]),
    wick: wick.color, dynamicWick: wick.dynamic, border: border.color, dynamicBorder: border.dynamic,
    hidden: !shown(cc, args[kind === 'candle' ? 10 : 8]),
  });
};
const candleRun = (rt, st, a, node) => {
  const o = rt.out.candles[node.slot];
  const i = rt.i;
  o.o[i] = num(a[0]);
  o.h[i] = num(a[1]);
  o.l[i] = num(a[2]);
  o.c[i] = num(a[3]);
  if (o.k) o.k[i] = a[5];
  if (o.w) o.w[i] = a[6];
  if (o.b) o.b[i] = a[9];
};
def('plotcandle', 'open, high, low, close, title?, color?, wickcolor?, editable?, show_last?, bordercolor?, display?, format?, precision?, force_overlay?', candleRun, { top: true, hook: candleHook('candle') });
def('plotbar', 'open, high, low, close, title?, color?, editable?, show_last?, display?, format?, precision?, force_overlay?', candleRun, { top: true, hook: candleHook('bar') });
def('hline', 'price, title?, color?, linestyle?, linewidth?, editable?, display?', (rt, st, a, node) => {
  const h = rt.out.hlines[node.slot];
  if (h.value === undefined) h.value = num(a[0]);
  return h.ref;
}, {
  top: true,
  hook: (cc, node, args) => {
    if (cc.outputs.hlines.length >= LIMITS.hlines) throw fail('E_HLINES', node, { max: LIMITS.hlines });
    const style = cc.constOf(args[3]);
    const width = cc.constOf(args[4]);
    const c = cc.constOf(args[2]);
    node.slot = cc.outputs.hlines.length;
    cc.outputs.hlines.push({
      title: titleText(cc, args[1]),
      color: typeof c === 'string' ? c : args[2] ? null : '#787b86ff',
      width: typeof width === 'number' ? Math.max(1, Math.min(8, Math.round(width))) : 1,
      style: LINE_STYLES.has(style) ? style : 'dashed',
      hidden: !shown(cc, args[6]),
    });
  },
});
def('fill', 'plot1, plot2, color?, title?, editable?, show_last?, fillgaps?, display?, top_value?, bottom_value?, top_color?, bottom_color?', (rt, st, a, node) => {
  const f = rt.out.fills[node.slot];
  if (!f.a) {
    f.a = a[0];
    f.b = a[1];
  }
  if (f.gradient) {
    f.c[rt.i] = a[10];
    f.c2[rt.i] = a[11];
    f.tv[rt.i] = num(a[8]);
    f.bv[rt.i] = num(a[9]);
  } else if (f.dynamic) f.c[rt.i] = a[2];
}, {
  top: true,
  alias: { hline1: 'plot1', hline2: 'plot2' },
  hook: (cc, node, args) => {
    if (cc.outputs.fills.length >= LIMITS.fills) throw fail('E_PLOTS', node, { max: LIMITS.fills });
    const gradient = Boolean(args[10] || args[11]);
    const { color, dynamic } = staticColor(cc, args[2]);
    node.slot = cc.outputs.fills.length;
    cc.outputs.fills.push({ title: titleText(cc, args[3]), color: gradient ? null : color, dynamicColor: gradient || dynamic, gradient, hidden: !shown(cc, args[7]) });
  },
});
const colorColumn = (kind) => ({
  top: true,
  hook: (cc, node, args) => {
    const list = cc.outputs[kind];
    if (list.length >= LIMITS.plots) throw fail('E_PLOTS', node, { max: LIMITS.plots });
    node.slot = list.length;
    list.push({ title: titleText(cc, args[4]), offset: offsetOf(cc, args[1]), hidden: !shown(cc, args[5]) });
  },
});
def('bgcolor', 'color, offset?, editable?, show_last?, title?, display?, force_overlay?', (rt, st, a, node) => {
  rt.out.backgrounds[node.slot].c[rt.i] = a[0];
}, colorColumn('backgrounds'));
def('barcolor', 'color, offset?, editable?, show_last?, title?, display?', (rt, st, a, node) => {
  rt.out.barcolors[node.slot].c[rt.i] = a[0];
}, colorColumn('barcolors'));
// Alerts (compat/alerts.js; docs/COMPAT.md, "Alerts"). alertcondition(): a condition a person picks in
// the alerts window, with a title and a message of placeholders ({{close}}, {{plot_0}}…) filled per bar
def('alertcondition', 'condition, title?, message?', (rt, st, a, node) => {
  if (truthy(a[0])) rt.out.alerts[node.slot].at.push(rt.i);
}, {
  top: true,
  hook: (cc, node, args) => {
    node.slot = cc.outputs.alerts.length;
    const msg = cc.constOf(args[2]);
    cc.outputs.alerts.push({ title: titleText(cc, args[1]), message: typeof msg === 'string' ? msg : '' });
  },
});
// alert(): every call that runs is a message of the one signal "any alert() call", with the frequency
// of the call — once per bar (as soon as it runs on the bar in progress), at the close of the bar, on
// every check. The bar keeps the texts of its calls (several calls on one bar — one message)
def('alert', 'message, freq?', (rt, st, a) => {
  const text = isNa(a[0]) ? '' : textOf(a[0]);
  noteCall(rt.out.calls, rt.i, text, isNa(a[1]) || a[1] === undefined ? ALERT_FREQ.once_per_bar : ALERT_FREQ[textOf(a[1])] || ALERT_FREQ.once_per_bar);
}, {
  hook: (cc, node, args) => {
    // The frequency the call says in place — or null: an input or an expression, known only on a bar
    const f = args[1] ? cc.constOf(args[1]) : 'once_per_bar';
    cc.outputs.calls.push({ freq: typeof f === 'string' && ALERT_FREQ[f] ? ALERT_FREQ[f] : null });
  },
});

// ---------------------------------------------------------------- what comes in later stages (docs/COMPAT.md)
later('request.financial', 'request.economic', 'request.earnings', 'request.dividends', 'request.splits', 'request.quandl', 'request.seed', 'request.currency_rate');
later('ticker.renko', 'ticker.linebreak', 'ticker.kagi', 'ticker.pointfigure');
// Volume by price inside a candle (footprints): the datafeed has no trades of a candle
later('request.footprint');
