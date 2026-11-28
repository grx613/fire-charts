// Fire Charts — Pine Script compatible mode: alerts. The signals of a script
// in the shared format of script-alerts.js — what a person can set an alert
// on in the alerts window, and what a check (in the page or on a server)
// counts. docs/COMPAT.md, "Alerts".
//
// Three kinds of signals, in this order:
//   - every alertcondition(condition, title, message) — a signal of its own;
//     the person picks how often it fires. The message is a template:
//     {{close}}, {{ticker}}, {{interval}}, {{plot_0}}, {{plot("RSI")}}… are
//     filled with the values of the bar the condition came true on;
//   - the alert() calls together — "any alert() call", as in the language: one
//     alert hears all of them. Every call says how often it fires
//     (alert.freq_once_per_bar — on the bar in progress, once;
//     …_once_per_bar_close — when the bar closes; …_all — on every check), so
//     the frequency is per hit (`freqs`), and the text of a bar in progress is
//     only that of the calls that do not wait for the close (`early`). Its
//     text is what the script built — placeholders are not filled there, as in
//     the language;
//   - a strategy: the fills of its orders — `alert_message` of
//     strategy.entry/order/exit/close (placeholders {{strategy.order.action}},
//     {{strategy.order.contracts}}, {{strategy.position_size}}… filled with the
//     fill), or a text of ours; disable_alert = true leaves a fill out.
// A signal of the result: { title, text, kind, freq, at, values, texts?, freqs?, early? }:
// `at` — the bars, `values` — the close of the bar (a fill — its price).

/** alert.freq_* of the language → the frequencies of script-alerts.js (SIGNAL_FREQS). */
export const ALERT_FREQ = Object.freeze({ all: 'all', once_per_bar: 'bar', once_per_bar_close: 'close' });
/** Characters of the text of one bar (all its messages together) — a message is one line of a notification. */
export const ALERT_TEXT_MAX = 500;
const EAGER = { close: 0, bar: 1, all: 2 };
const SEP = ' | ';
const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
const join = (a, b) => {
  if (!b) return a;
  if (!a) return b.slice(0, ALERT_TEXT_MAX);
  if (a.length >= ALERT_TEXT_MAX || a === b || a.split(SEP).includes(b)) return a;
  return `${a}${SEP}${b}`.slice(0, ALERT_TEXT_MAX);
};

/** The record of alert() calls of one run: one entry per bar a call ran on. */
export const newCalls = () => ({ at: [], texts: [], early: [], freqs: [] });
/** One alert() call on bar i: its text and frequency join those of the bar. */
export function noteCall(calls, i, text, freq) {
  const msg = clean(text);
  let k = calls.at.length - 1;
  if (k < 0 || calls.at[k] !== i) {
    calls.at.push(i);
    calls.texts.push('');
    calls.early.push(null);
    calls.freqs.push(freq);
    k++;
  } else if (EAGER[freq] > EAGER[calls.freqs[k]]) calls.freqs[k] = freq;
  calls.texts[k] = join(calls.texts[k], msg);
  if (freq !== 'close') calls.early[k] = join(calls.early[k] || '', msg);
}

// The frequency of the signal "any alert() call" for the modes of its alert: the most eager of its
// calls — the per-hit frequencies narrow it on the bar in progress. A call whose frequency is not
// written in place (an input) may be any
function callsFreq(calls) {
  let best = 'close';
  for (const c of calls) {
    const f = c.freq || 'all';
    if (EAGER[f] > EAGER[best]) best = f;
  }
  return best;
}

/** The signals compile() names (outputs.alerts): [{ title, text, kind, freq }]. */
export function signalOutputs(plan) {
  const o = plan.outputs;
  const out = o.alerts.map((x) => ({ title: x.title, text: x.message, kind: 'condition', freq: null }));
  if (o.calls.length) out.push({ title: 'alert()', text: '', kind: 'calls', freq: callsFreq(o.calls) });
  if (plan.meta.kind === 'strategy' && plan.meta.strategy) out.push({ title: 'strategy', text: '', kind: 'fills', freq: 'bar' });
  return out;
}

// ---------------------------------------------------------------- placeholders
const PH = /\{\{\s*([^{}]{1,80}?)\s*\}\}/g;
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') : 'NaN');
/**
 * A message with its placeholders filled for bar i: bar values, the symbol and
 * the interval, plots by number (the order of plot() calls, the hidden ones
 * too) and by title; with a fill — the {{strategy.*}} ones. An unknown
 * placeholder stays as written. `num` — how a number is written (numText).
 */
export function fillPlaceholders(template, { rt, i, plots, vars, num, fill = null }) {
  if (typeof template !== 'string' || !template.includes('{{')) return template || '';
  const bar = { open: rt.o, high: rt.h, low: rt.l, close: rt.c, volume: rt.v };
  return template.replace(PH, (all, key) => {
    if (Object.hasOwn(bar, key)) return num(bar[key][i]);
    if (key === 'time') return iso(rt.t[i]);
    if (key === 'timenow') return iso(Number.isFinite(rt.now) ? rt.now : rt.t[rt.n - 1]);
    if (Object.hasOwn(vars, key)) return String(vars[key]);
    let m = /^plot_(\d{1,2})$/.exec(key);
    if (m) return plots[Number(m[1])] ? num(plots[Number(m[1])].v[i]) : all;
    m = /^plot\(\s*(?:"([^"]*)"|'([^']*)')\s*\)$/.exec(key);
    if (m) {
      const title = m[1] ?? m[2];
      const p = plots.find((x) => x.title === title);
      return p ? num(p.v[i]) : all;
    }
    if (fill && key.startsWith('strategy.')) {
      const side = (q) => (q > 0 ? 'long' : q < 0 ? 'short' : 'flat');
      const f = {
        'strategy.order.action': fill.action,
        'strategy.order.contracts': num(fill.qty),
        'strategy.order.price': num(fill.price),
        'strategy.order.id': fill.id || '',
        'strategy.order.comment': fill.comment || '',
        'strategy.order.alert_message': fill.alert || '',
        'strategy.position_size': num(fill.after),
        'strategy.market_position': side(fill.after),
        'strategy.market_position_size': num(Math.abs(fill.after)),
        'strategy.prev_market_position': side(fill.before),
        'strategy.prev_market_position_size': num(Math.abs(fill.before)),
      };
      if (Object.hasOwn(f, key)) return f[key];
    }
    return all;
  });
}

/**
 * The signals of one run (the `alerts` of run()), in the order of
 * signalOutputs(): `vars` — the symbol and the interval of the run
 * ({ ticker, exchange, interval, 'syminfo.currency', … }), `fills` — the
 * fills of a strategy (lib/strategy.js), `rawPlots` — [{ title, v }] of
 * every plot() call.
 */
export function signalsOf(plan, rt, { rawPlots, vars, num, fills = null }) {
  const o = plan.outputs;
  const close = (i) => (rt.c[i] - rt.c[i] === 0 ? rt.c[i] : null);
  const ctx = (i, fill = null) => ({ rt, i, plots: rawPlots, vars, num, fill });
  const out = o.alerts.map((x, k) => {
    const at = rt.out.alerts[k].at.slice();
    const entry = { title: x.title, text: x.message, kind: 'condition', freq: null, at, values: at.map(close) };
    if (x.message && x.message.includes('{{')) entry.texts = at.map((i) => clean(fillPlaceholders(x.message, ctx(i))).slice(0, ALERT_TEXT_MAX));
    return entry;
  });
  if (o.calls.length) {
    const c = rt.out.calls;
    out.push({ title: 'alert()', text: '', kind: 'calls', freq: callsFreq(o.calls), at: c.at.slice(), values: c.at.map(close), texts: c.texts.slice(), freqs: c.freqs.slice(), early: c.early.slice() });
  }
  if (plan.meta.kind === 'strategy' && plan.meta.strategy) {
    const at = [];
    const values = [];
    const texts = [];
    for (const f of fills || []) {
      if (f.mute) continue;
      const text = clean(f.alert ? fillPlaceholders(f.alert, ctx(f.i, f)) : `${f.action} ${num(f.qty)} @ ${num(f.price)}${f.id ? ` · ${f.id}` : ''}`);
      const k = at.length - 1;
      if (k >= 0 && at[k] === f.i) texts[k] = join(texts[k], text);
      else {
        at.push(f.i);
        values.push(f.price - f.price === 0 ? f.price : null);
        texts.push(text.slice(0, ALERT_TEXT_MAX));
      }
    }
    out.push({ title: 'strategy', text: '', kind: 'fills', freq: 'bar', at, values, texts });
  }
  return out;
}
