// Fire Charts — alerts on a user's script: the bridge between a script engine
// and the rules of alert-rules.js. Pure functions, no DOM and no chart engine:
// the alerts window uses them to show "now" and "what it would have done on
// the bars of the chart", and a host's server runs the very same functions to
// check the alert while the page is closed (docs/API.md, "Alerts by a rule").
//
// An alert on a script keeps a copy of the script — its text, its language and
// the values of its inputs at the moment the alert was set — and counts:
//   - a line of the script (plot k → p<k>, hline k → h<k>) against a number,
//     the price, another line: rules { t: 'ind' } with operands { k: 'fcs' };
//   - a signal of the script: its alert() calls (another engine may give its
//     own signals in the same shape), rules { t: 'sig', i }.
//
// The engine is not imported here: the caller compiles the copy with the
// engine of its language and passes the result of compile(). Any engine with
// the interface of script.js fits — compile(source) → { ok, errors, inputs,
// meta, outputs: { plots, hlines, markers, alerts }, run(bars, values,
// { budget, symbol, interval, data… }), requests? } — if it honours `budget`
// (a run over it fails with E_BUDGET). Both engines of the library do: the
// formula language (script.js) and the Pine Script compatible mode
// (compat/index.js; its signals — compat/alerts.js). A script runs with a
// budget far below the editor's: a server counts scripts of many people
// (SCRIPT_ALERT_LIMITS). A script that reads other symbols and intervals
// (requests(), script-data.js) needs their bars in the run options (`data`) —
// the caller loads them the way its chart does and passes `options`.
import { RULE_LIMITS, scripted } from './alert-rules.js';

/**
 * Limits of an alert on a script.
 *   bars    — candles a script is counted on: as many as a freshly opened chart has
 *   budget  — elementary operations of one run of the formula language (the
 *             editor allows 20,000,000): a typical script takes 20–50 per
 *             candle, 15,000–35,000 on 700 candles, so this is fifty times
 *             more than it needs; the heaviest script the budget lets through
 *             runs for 5–8 ms on a server
 *   budgets — the same per language: the units of the compatible mode are
 *             smaller (a typical Pine Script indicator with alerts takes
 *             0.8 million on 700 candles, nine in ten take less than 5 million;
 *             its editor allows 30 million)
 *   source  — characters of the copy, per language (the engines' own limits)
 *   bytes   — bytes of the copy in UTF-8 (the editor's limit of a text)
 *   params  — values of input()
 *   name    — characters of the script's title
 */
export const SCRIPT_ALERT_LIMITS = Object.freeze({ bars: RULE_LIMITS.bars, budget: 1_000_000, budgets: Object.freeze({ fcs: 1_000_000, compat: 5_000_000 }), source: 20000, sources: Object.freeze({ fcs: 20000, compat: 262144 }), bytes: 256 * 1024, params: 16, name: 40 });
/** The budget of one run of a script of this language. */
export const budgetOf = (lang) => SCRIPT_ALERT_LIMITS.budgets[lang] || SCRIPT_ALERT_LIMITS.budget;
const bytesOf = (text) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length * 3);
/** Languages a script may be written in: the formula language, and the compatible mode. */
export const SCRIPT_LANGS = Object.freeze(['fcs', 'compat']);
/** How often a signal may fire when the script itself says so: once per bar, at the bar's close, on every check. */
export const SIGNAL_FREQS = Object.freeze(['bar', 'close', 'all']);
/** Kinds of signals of the compatible mode (compat/alerts.js): alertcondition(), any alert() call, fills of a strategy. */
export const SIGNAL_KINDS = Object.freeze(['condition', 'calls', 'fills']);

const ID_OK = /^[A-Z0-9]{4,12}$/;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '');
/** Script text as the editor stores it: \n line ends, no control characters except tab and line feed. */
const cleanSource = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : '');

/**
 * A short fingerprint of a script text: tells "the script was edited after
 * the alert was set" from "it is the same". Two 32-bit FNV-1a passes with
 * different seeds, 16 hex digits. Not a security hash — a host that keys
 * stored texts by it should use a cryptographic one of its own.
 */
export function fingerprint(src) {
  const text = typeof src === 'string' ? src : '';
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * The copy of a script an alert keeps, from whatever a form or the network
 * gave — or null: { lang, id, name, src, p }. `id` — the script's id in the
 * user's "My indicators" (to tell later whether it was edited), `p` — the
 * values of its inputs, in order.
 */
export function cleanScriptCopy(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const lang = SCRIPT_LANGS.includes(raw.lang) ? raw.lang : raw.lang === undefined ? 'fcs' : null;
  const id = typeof raw.id === 'string' && ID_OK.test(raw.id) ? raw.id : null;
  const src = cleanSource(raw.src);
  if (!lang || !id || !src.trim() || src.length > SCRIPT_ALERT_LIMITS.sources[lang] || (src.length * 3 > SCRIPT_ALERT_LIMITS.bytes && bytesOf(src) > SCRIPT_ALERT_LIMITS.bytes)) return null;
  const p = (Array.isArray(raw.p) ? raw.p : []).slice(0, SCRIPT_ALERT_LIMITS.params).map((v) => num(typeof v === 'string' && v.trim() !== '' ? Number(v) : v));
  if (p.some((v) => v === null || Math.abs(v) > 1e15)) return null;
  return { lang, id, name: oneLine(raw.name, SCRIPT_ALERT_LIMITS.name), src, p };
}

/**
 * What the result of compile() may have: anything else is a feature an alert
 * does not know how to count. `requires` / `requests` — the script reads other
 * symbols and intervals (script-data.js): the caller of runForAlert() gives
 * their bars in `options.data`; `language` / `version` — the compatible mode
 * says what it is.
 */
export const COMPILED_KEYS = Object.freeze(['ok', 'errors', 'inputs', 'meta', 'outputs', 'strategy', 'run', 'requires', 'requests', 'language', 'version']);
// Outputs: the ones a check reads, and the ones that only draw (a check may ignore them)
const READ_OUTPUTS = ['plots', 'hlines', 'alerts'];
const empty = (v) => v === undefined || v === null || v === false || (Array.isArray(v) ? v.length === 0 : typeof v === 'object' ? Object.keys(v).length === 0 : false);

/**
 * What an alert can be set on in a compiled script:
 *   { ok: true, lines: [[key, title]], signals: [{ i, title, text, freq, kind? }], strategy, data }
 *   (kind — of a Pine Script signal: 'condition' — alertcondition(), 'calls' —
 *   any alert() call, 'fills' — the fills of a strategy; data — the script
 *   reads other symbols or intervals)
 *   { ok: false, why: 'errors', error }    — the script does not compile
 *   { ok: false, why: 'feature', feature } — it uses something a check cannot
 *       give it yet (another series, say): compile() answered with a field
 *       this file does not know, not empty
 *   { ok: false, why: 'nothing' }          — no lines and no signals
 */
export function scriptFacts(script) {
  if (!script || typeof script !== 'object' || typeof script.run !== 'function') return { ok: false, why: 'errors', error: null };
  if (!script.ok) return { ok: false, why: 'errors', error: script.errors?.[0] || null };
  for (const key of Object.keys(script)) if (!COMPILED_KEYS.includes(key) && !empty(script[key])) return { ok: false, why: 'feature', feature: key };
  const out = script.outputs || {};
  const lines = [
    ...(out.plots || []).map((p, k) => [`p${k}`, oneLine(p?.title, RULE_LIMITS.title)]),
    ...(out.hlines || []).map((h, k) => [`h${k}`, oneLine(h?.title, RULE_LIMITS.title)]),
  ].filter(([key]) => /^[ph]\d{1,2}$/.test(key));
  const signals = (out.alerts || []).slice(0, RULE_LIMITS.signals).map((a, i) => ({ i, title: oneLine(a?.title, RULE_LIMITS.title), text: oneLine(a?.text, RULE_LIMITS.text), freq: SIGNAL_FREQS.includes(a?.freq) ? a.freq : null, ...(SIGNAL_KINDS.includes(a?.kind) ? { kind: a.kind } : {}) }));
  if (!lines.length && !signals.length) return { ok: false, why: 'nothing' };
  return { ok: true, lines, signals, strategy: Boolean(script.strategy), data: typeof script.requests === 'function' || (Array.isArray(script.requires) && script.requires.length > 0) };
}

/** Whether a rule fits the script it comes with: its lines and its signal exist there. */
export function ruleFits(rule, facts) {
  if (!rule || !facts?.ok) return false;
  if (!scripted(rule)) return false;
  if (rule.t === 'sig') return rule.i < facts.signals.length;
  const keys = new Set(facts.lines.map(([k]) => k));
  return [rule.a, rule.b].every((o) => !o || o.k !== 'fcs' || keys.has(o.l));
}

/**
 * How a signal sets the modes of its alert when the script fixes them
 * (`freq`): { every, intra, repeat }; null — the user chooses.
 *   bar   — once per bar, as soon as it comes true within the bar
 *   close — once per bar, at its close
 *   all   — on every check while it is true (a host checks once a minute)
 * A script's signal is a recurring thing, so all three fire every time.
 */
export function signalModes(freq) {
  if (freq === 'bar') return { every: true, intra: true, repeat: false };
  if (freq === 'close') return { every: true, intra: false, repeat: false };
  if (freq === 'all') return { every: true, intra: true, repeat: true };
  return null;
}

/** The rows a rule reads, from a result of run(): p<k> and h<k> — the keys the chart's indicator uses too. */
export function rowsOf(out, count) {
  const rows = Array.from({ length: count }, () => ({}));
  (out.plots || []).forEach((p, k) => {
    const key = `p${k}`;
    for (let i = 0; i < count; i++) {
      const v = p.values?.[i];
      if (typeof v === 'number' && Number.isFinite(v)) rows[i][key] = v;
    }
  });
  (out.hlines || []).forEach((h, k) => {
    if (typeof h.value !== 'number' || !Number.isFinite(h.value)) return;
    for (let i = 0; i < count; i++) rows[i][`h${k}`] = h.value;
  });
  return rows;
}

/**
 * One run of a script for an alert: { ok, rows, signals, ops, ms, error, state? }
 * (state — of a strategy, strategyState below).
 * The rows are one per bar given. More than SCRIPT_ALERT_LIMITS.bars bars
 * (the caller cuts them — ruleBars) and a run that fails (over the budget,
 * never above the budget of its language; a length the bars cannot give; the
 * data of another symbol it has not got) are { ok: false, error }.
 * `options` — the rest of the run options of the engine: the chart
 * ({ symbol, interval, session }), the bars of other symbols (`data`), `live`,
 * `now`; a function — options for these bars.
 */
export function runForAlert(script, values, bars, { budget, options = null } = {}) {
  const list = Array.isArray(bars) ? bars : [];
  if (list.length > SCRIPT_ALERT_LIMITS.bars) return { ok: false, rows: null, signals: null, ops: 0, ms: 0, error: { code: 'E_BARS', message: `Too many candles: the limit is ${SCRIPT_ALERT_LIMITS.bars}`, args: { max: SCRIPT_ALERT_LIMITS.bars }, line: 1, col: 1 } };
  const most = budgetOf(script?.language === 'compat' ? 'compat' : 'fcs');
  const cap = Math.min(most, Number(budget) > 0 ? Number(budget) : most);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let out;
  try {
    const extra = typeof options === 'function' ? options(list) : options;
    out = script.run(list, values, { ...(extra && typeof extra === 'object' ? extra : {}), budget: cap });
  } catch {
    out = { ok: false, errors: [{ code: 'E_INTERNAL', message: 'Internal error', args: {}, line: 1, col: 1 }] };
  }
  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  if (!out?.ok) return { ok: false, rows: null, signals: null, ops: out?.ops || 0, ms, error: out?.errors?.[0] || { code: 'E_INTERNAL', message: 'Internal error', args: {} } };
  const state = strategyState(out.strategy);
  return { ok: true, rows: rowsOf(out, list.length), signals: (out.alerts || []).map(signalOfRun), ops: out.ops || 0, ms, error: null, ...(state ? { state } : {}) };
}
/** How many of the latest closed trades the state of a strategy run keeps. */
export const STATE_TRADES = 8;
/**
 * The position of a strategy after a run, short enough to send between threads and compare:
 * { open: [side, entryTime, entries] | null, trades: [[side, entryTime, exitTime], …] } — the
 * latest STATE_TRADES closed trades, oldest first; null for a script that is not a strategy.
 * Sizes are left out on purpose: a size in percent of equity depends on where the run began.
 * A host that counts an alert on a window of bars that moves compares two such states to
 * move the first bar of its window without changing what the strategy holds (docs/SCRIPT.md,
 * "Where it is checked").
 */
export function strategyState(st) {
  if (!st || typeof st !== 'object') return null;
  const o = st.open;
  const trades = Array.isArray(st.trades) ? st.trades.slice(-STATE_TRADES).map((t) => [t.side, t.entryTime, t.exitTime]) : [];
  return { open: o ? [o.side, o.entryTime, Array.isArray(o.trades) ? o.trades.length : 1] : null, trades };
}
// A signal of a run, as the check reads it: the bars, the values, the texts per hit; a signal of the
// compatible mode may add the frequency of every hit and the text it has before its bar closes
const signalOfRun = (a) => ({
  at: a.at || [],
  values: a.values || [],
  ...(Array.isArray(a.texts) ? { texts: a.texts } : {}),
  ...(Array.isArray(a.freqs) ? { freqs: a.freqs } : {}),
  ...(Array.isArray(a.early) ? { early: a.early } : {}),
});

/**
 * The `script` argument of evaluate() / occurrences() / watched() of
 * alert-rules.js: bars → { rows, signals } of this script with these values,
 * or null when it cannot be counted on them. The answer is kept in `memo`
 * (a Map shared by the alerts of one series) under `key` and the bars it was
 * counted on, so the same script with the same values is counted once for
 * everyone — and once for the plain and the Heikin Ashi bars. `onRun(result)`
 * hears every real run (a host counts the time and the failures).
 */
export function scriptSource(script, values, { key = '', memo = null, budget, onRun = null, options = null } = {}) {
  const own = memo || new Map();
  // fn.last — the answer of the latest call, failed or not: the caller tells "the script did not
  // count" (over the budget) from "the rule has nothing to say"
  const fn = (bars) => {
    let byBars = own.get('fcs:runs');
    if (!byBars) own.set('fcs:runs', (byBars = new WeakMap()));
    let runs = byBars.get(bars);
    if (!runs) byBars.set(bars, (runs = new Map()));
    const k = `${key}|${JSON.stringify(values || [])}`;
    let got = runs.get(k);
    if (!got) {
      got = runForAlert(script, values, bars, { budget, options });
      runs.set(k, got);
      if (onRun) onRun(got);
    }
    fn.last = got;
    return got.ok ? got : null;
  };
  fn.last = null;
  return fn;
}

/**
 * The text of a signal for a person: `{value}` is the number the signal gave
 * on that bar (formatted by `fmt`), everything else stays as written.
 */
export function signalText(text, value, fmt = (v) => String(v)) {
  const t = typeof text === 'string' ? text : '';
  return t.replace(/\{value\}/g, () => (num(value) === null ? '—' : fmt(value)));
}

/**
 * The text of a signal as a name, before it fired (the line list of the alert
 * form, the list of alerts): there is no number yet, so a placeholder —
 * `{value}` of our language, `{{close}}` of the compatible mode — becomes "…"
 * instead of showing the raw template ("Breakout up: {value}" → "Breakout up: …").
 */
export function signalLabel(text) {
  const t = typeof text === 'string' ? text : '';
  return t.replace(/\{\{[^{}]{0,80}\}\}|\{value\}/g, '…').replace(/\s+/g, ' ').trim();
}
