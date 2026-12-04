// Fire Charts — alerts on indicators and drawings: the interface. It belongs
// to the alerts module (features/alerts.js), which loads this file on demand —
// when the user opens such an alert or already has one — so a visitor who
// only looks at the chart never downloads it. Here: the two forms (an
// indicator, a drawing), the rows of the alerts window, the marks on the
// chart, and keeping an alert with the drawing it was set on.
//
// The condition itself — its shape, its check, the calculations — is
// alert-rules.js: pure functions the host's server runs too. Where the alerts
// are kept and who checks them while the page is closed is the host's
// business (docs/API.md, "Alerts by a rule"): this file only builds a rule
// and hands it to the provider.
//
// A rule alert as this file keeps it:
//   { id, ref, tf, rule, every, intra, note, on, fired, ended, script?, why?, repeat? }
// tf — the interval it is counted on (the interval of the chart it was set
// on); every — fires every time, not once; intra — counts the bar still in
// progress; repeat — with both, the bar in progress fires again about once a
// minute while the rule holds, until the bar closes; fired / ended — time in ms once it triggered or was taken off.
// An alert on the user's own script (a line of it or one of its alert()
// signals) has `script` — { lang, id, name, f, p }: the copy the host keeps
// (f — fingerprint of its text, p — the input values) — and `why` when the
// host paused it (the script got too heavy, say). The scripts module answers
// what a chart's scripts are (ctx.pipe('scripts:alertable')), script-alerts.js
// counts them the way the host does.
import * as R from './alert-rules.js';
import * as S from './script-alerts.js';
import { INTERVALS } from './calc.js';
import { sameFigure } from './features/alerts.js';
import { channelEnds } from './features/channels.js';
import { bandOf } from './linegeo.js';
import { levelsOf } from './draw-style.js';
import { PITCHFORK_DEFAULT_LEVELS } from './features/pitchforks.tools.js';
import strings from './alert-rules.i18n.js';
import { cleanSound } from './sounds.js';

export { strings };
/** Chart types an indicator is counted on the way the chart draws it. */
export const RULE_CHART_TYPES = ['candle', 'hollow', 'bars', 'line', 'area', 'heikin'];
const NOTE_MAX = 120;
const PATH = 'fcAlertPath';
const MARK = 'fcAlertMark';
const cleanNote = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
const stamp = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

/** Why a host paused an alert on a script (the reasons of lib/alerts.js on the site; any other — 'run'). */
export const SCRIPT_WHY = ['heavy', 'bars', 'run', 'errors', 'engine', 'feature', 'lost', 'data'];
/** The copy of a script an alert says it has: { lang, id, name, f, p } — or null. */
export function cleanScriptMeta(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^[A-Z0-9]{4,12}$/.test(raw.id)) return null;
  const name = typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, S.SCRIPT_ALERT_LIMITS.name) : '';
  return { lang: S.SCRIPT_LANGS.includes(raw.lang) ? raw.lang : 'fcs', id: raw.id, name, f: typeof raw.f === 'string' ? raw.f.slice(0, 32) : '', p: (Array.isArray(raw.p) ? raw.p : []).filter((v) => typeof v === 'number' && Number.isFinite(v)).slice(0, S.SCRIPT_ALERT_LIMITS.params) };
}
/** A rule alert from whatever the provider gave — or null for junk. */
export function cleanRuleAlert(raw, ref = '') {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).slice(0, 64) : '';
  const rule = R.cleanRule(raw.rule);
  if (!id || !rule || !INTERVALS.includes(raw.tf)) return null;
  // A rule on a script needs its copy, and only such a rule has one
  const script = R.scripted(rule) ? cleanScriptMeta(raw.script) : null;
  if (R.scripted(rule) && !script) return null;
  const out = { id, ref: typeof raw.ref === 'string' && raw.ref ? raw.ref : ref, tf: raw.tf, rule, every: Boolean(raw.every), intra: Boolean(raw.intra), note: cleanNote(raw.note), on: raw.on !== false, fired: stamp(raw.fired), ended: stamp(raw.ended) };
  if (script) out.script = script;
  if (typeof raw.why === 'string' && raw.why) out.why = SCRIPT_WHY.includes(raw.why) ? raw.why : 'run';
  if (raw.repeat) out.repeat = true;
  if (cleanSound(raw.snd)) out.snd = cleanSound(raw.snd);
  // "Delete after it triggers": only an alert that fires once can have it
  if (raw.autoDelete === true && !out.every && !out.repeat) out.autoDelete = true;
  return out;
}

/**
 * A drawing as a rule sees it: the name and as many points as the tool has;
 * a channel — also the sides it goes on to, from its settings (s.l, s.r) or
 * the text of the drawing (features/channels.js): l = 1 — on to the left,
 * r = 0 — not on to the right.
 */
export function figureOf(drawing) {
  const def = Object.hasOwn(R.FIGURES, drawing?.n) ? R.FIGURES[drawing.n] : null;
  const p = Array.isArray(drawing?.p) ? drawing.p.slice(0, def?.points || 0).map((pt) => [pt?.[0] ?? null, pt?.[1] ?? null]) : [];
  if (!def || p.length !== def.points) return null;
  const fig = { n: drawing.n, p };
  if (def.ends) {
    // The sides: the common settings of a drawing (s.l, s.r — the channels of features/trendtools.js,
    // the rectangle), else the text of a channel of features/channels.js ('l=1;r=0'); by default —
    // the tool's own (R.endsDefault: a channel on to the right, a rectangle — neither)
    const [l0, r0] = R.endsDefault(def);
    const ends = Array.isArray(def.ends) ? { left: l0 === 1, right: r0 === 1 } : channelEnds(drawing.t);
    const left = drawing.s?.l === 1 || (drawing.s?.l === undefined && ends.left);
    const right = drawing.s?.r === 1 || (drawing.s?.r === undefined && ends.right);
    if (left !== (l0 === 1)) fig.l = left ? 1 : 0;
    if (right !== (r0 === 1)) fig.r = right ? 1 : 0;
  }
  // A pitchfork: the band is between the tines of the outermost level it shows (its window
  // "Levels", or the defaults); no level shown — only the median, nothing for an alert
  if (def.levels) {
    const k = outerLevel(drawing.s);
    if (k === null) return null;
    if (k !== 1) fig.k = k;
  }
  return fig;
}
/** The outermost level a pitchfork shows: its levels (s.lv, s.rv) or the defaults; null — none shown. */
export function outerLevel(s) {
  const shown = levelsOf(s, PITCHFORK_DEFAULT_LEVELS).filter((x) => x.on && Number.isFinite(x.v) && x.v > 0).map((x) => x.v);
  return shown.length ? Math.round(Math.max(...shown) * 1e6) / 1e6 : null;
}
/** The sides of a channel the alert watches and the drawing shows are the same (other drawings: always). */
// Which indicator the form opens with when none is picked (the bell of the toolbar, not that of a
// legend): the user's own script if one stands on the chart — the last one, with signals first —
// since that is what an alert is most often for; otherwise the first indicator
export function defaultPick(inds) {
  const at = (ok) => inds.findLastIndex((x) => x?.script && ok(x));
  const sig = at((x) => x.signals?.length);
  return sig >= 0 ? sig : Math.max(0, at(() => true));
}
export const sameEnds = (fig, drawing) => !R.FIGURES[fig?.n]?.ends || R.reachOf(fig) === R.reachOf(figureOf(drawing) || {});
/** The level of a pitchfork's band the alert watches is the one the drawing shows (other drawings: always). */
export const sameLevel = (fig, drawing) => !R.FIGURES[fig?.n]?.levels || (figureOf(drawing) !== null && (fig.k ?? 1) === (figureOf(drawing)?.k ?? 1));
/**
 * What happened to the drawings an alert may stand on, between two saved lists
 * of a symbol: [{ from, to }] — `from` is a drawing that is no longer there,
 * `to` — the drawing it became (it was moved), or null (it was removed). A
 * drawing is "moved" when exactly one drawing of the same tool disappeared and
 * exactly one appeared.
 */
export function drawingChanges(prev, next) {
  const key = (d) => JSON.stringify([d?.n, d?.p]);
  const after = new Set((next || []).map(key));
  const before = new Set((prev || []).map(key));
  const gone = (prev || []).filter((d) => !after.has(key(d)));
  const come = (next || []).filter((d) => !before.has(key(d)));
  return gone.map((from) => {
    const same = come.filter((d) => d.n === from.n);
    const lost = gone.filter((d) => d.n === from.n);
    return { from, to: same.length === 1 && lost.length === 1 ? same[0] : null };
  });
}

/** The bars a host checks a rule on: the last ones, as many as a fresh chart loads. */
export const ruleBars = (bars) => (bars.length > R.RULE_LIMITS.bars ? bars.slice(-R.RULE_LIMITS.bars) : bars);

/** A value of an indicator as a short number. */
export function shortNumber(v) {
  const a = Math.abs(Number(v));
  if (!Number.isFinite(a)) return '—';
  return String(Number(Number(v).toFixed(a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6)));
}

/**
 * Where the mark of an alert on a drawing goes, in pixels of the pane: the
 * lines to draw and the place of the bell. `c` — the points of the figure on
 * screen, `def` — its entry in FIGURES and its `name` (with the `reach` of this very drawing
 * for a channel: R.reachOf), width / height — the pane. A linked
 * drawing is on the chart itself, so only what it does not show is drawn: the
 * continuation of a segment. An alert whose drawing is gone is drawn whole.
 */
export function pathFigures(def, c, width, height, linked = false) {
  const lines = [];
  let bell = null;
  const clampX = (x) => Math.max(0, Math.min(width, x));
  // The right edge of a wide pane belongs to the labels of price levels (other modules pin them
  // there): the bell stands to the left of that column
  const edge = width - (width >= 460 ? 150 : 24);
  if (def.box) {
    if (c.length < 2) return { lines, bell };
    // A rectangle extended to the left or to the right (its `reach`, R.reachOf) goes on to that edge
    const lo = Math.min(c[0].x, c[1].x);
    const hi = Math.max(c[0].x, c[1].x);
    const x0 = def.reach === 'all' || def.reach === 'left' ? Math.min(0, lo) : lo;
    const x1 = def.reach === 'all' || def.reach === 'right' ? Math.max(width, hi) : hi;
    const [y0, y1] = [Math.min(c[0].y, c[1].y), Math.max(c[0].y, c[1].y)];
    if (!linked) lines.push([{ x: x0, y: y0 }, { x: x1, y: y0 }], [{ x: x1, y: y0 }, { x: x1, y: y1 }], [{ x: x1, y: y1 }, { x: x0, y: y1 }], [{ x: x0, y: y1 }, { x: x0, y: y0 }]);
    bell = { x: Math.min(edge, x1 - 11), y: y0 };
  } else if (def.pair) {
    // Two borders of linegeo.js: a pitchfork's outer tines, the lines of a flat or a disjoint channel
    const segs = c.length >= def.points ? bandOf(def.name, c, def.k ?? 1) : null;
    if (!segs || segs.some((s) => s.a.x === s.b.x)) return { lines, bell };
    const lo = Math.min(...segs.map((s) => Math.min(s.a.x, s.b.x)));
    const hi = Math.max(...segs.map((s) => Math.max(s.a.x, s.b.x)));
    const from = def.reach === 'right' || def.reach === 'span' ? lo : 0;
    const to = def.reach === 'left' || def.reach === 'span' ? hi : width;
    const at = (s, x) => s.a.y + ((s.b.y - s.a.y) / (s.b.x - s.a.x)) * (x - s.a.x);
    if (!linked) for (const s of segs) lines.push([{ x: clampX(from), y: at(s, clampX(from)) }, { x: clampX(to), y: at(s, clampX(to)) }]);
    const bx = Math.min(edge, clampX(to) - 11);
    bell = { x: bx, y: Math.min(...segs.map((s) => at(s, bx))) };
  } else if (def.flat) {
    const y = c[0].y;
    let from = 0;
    let to = width;
    if (def.reach === 'right') from = Math.min(...c.map((p) => p.x));
    else if (def.reach === 'ray') {
      if (c.length > 1 && c[0].x < c[1].x) from = c[0].x;
      else to = c[0].x;
    }
    if (!linked) lines.push([{ x: clampX(from), y }, { x: clampX(to), y }]);
    // A horizontal segment is watched to the right of its end as well
    else if (def.reach === 'right' && c.length > 1) lines.push([{ x: clampX(Math.max(c[0].x, c[1].x)), y }, { x: width, y }]);
    bell = { x: Math.min(edge, clampX(to) - 11), y };
  } else {
    if (c.length < 2 || c[0].x === c[1].x) return { lines, bell };
    const k = (c[1].y - c[0].y) / (c[1].x - c[0].x);
    const at = (x, shift = 0) => c[0].y + k * (x - c[0].x) + shift;
    let from = 0;
    let to = width;
    if (def.reach === 'right') from = Math.min(c[0].x, c[1].x);
    else if (def.reach === 'left') to = Math.max(c[0].x, c[1].x);
    else if (def.reach === 'span') {
      from = Math.min(c[0].x, c[1].x);
      to = Math.max(c[0].x, c[1].x);
    } else if (def.reach === 'ray') {
      if (c[1].x > c[0].x) from = c[0].x;
      else to = c[0].x;
    }
    if (def.kind === 'line') {
      if (!linked) lines.push([{ x: clampX(from), y: at(clampX(from)) }, { x: clampX(to), y: at(clampX(to)) }]);
      else if (def.reach === 'right') lines.push([{ x: clampX(Math.max(c[0].x, c[1].x)), y: at(clampX(Math.max(c[0].x, c[1].x))) }, { x: width, y: at(width) }]);
      const bx = Math.min(edge, clampX(to) - 11);
      bell = { x: bx, y: at(bx) };
    } else {
      if (c.length < 3) return { lines, bell };
      const d = c[2].y - at(c[2].x);
      const shifts = def.mirror ? [-Math.abs(d), Math.abs(d)] : [Math.min(0, d), Math.max(0, d)];
      // A channel is watched as far as it is drawn (its sides: features/channels.js)
      if (!linked) for (const s of shifts) lines.push([{ x: clampX(from), y: at(clampX(from), s) }, { x: clampX(to), y: at(clampX(to), s) }]);
      const bx = Math.min(edge, clampX(to) - 11);
      bell = { x: bx, y: at(bx, shifts[0]) };
    }
  }
  if (bell && !(bell.y >= 9 && bell.y <= height - 9 && bell.x >= 9)) bell = null;
  return { lines, bell };
}

/** Styles of the forms and rows of this file: injected once per page when it is first used. */
export const css = `
.fc-alerts-rule-row span { white-space: normal; }
.fc-pop.fc-dialog.fc-alerts-rule { width: min(420px, calc(100% - 24px)); gap: 8px; padding: 12px; overflow-y: auto; }
.fc-alerts-form { display: flex; flex-direction: column; gap: 6px; }
.fc-alerts-form .fc-in { margin: 0; min-width: 0; }
.fc-alerts-f { display: grid; grid-template-columns: 110px 1fr; align-items: center; gap: 8px; }
.fc-alerts-f[hidden], .fc-alerts-range[hidden], .fc-alerts-auto[hidden] { display: none; }
.fc-alerts-f > span { color: var(--fc-muted); }
.fc-alerts-range { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.fc-alerts-range .fc-alerts-f { grid-template-columns: auto 1fr; }
.fc-alerts-info { font-size: 12px; line-height: 1.4; }
.fc-alerts-form .fc-alerts-add { align-self: stretch; }
@media (max-width: 640px) {
  .fc-alerts-f { grid-template-columns: 96px 1fr; }
}`;

// Engines that already have the overlay templates of this file
const registered = new WeakSet();
/** A pane of a small chart (a layout of many charts): marks are drawn without their bells there. */
export const smallPane = (bounding) => bounding.width < 300;
// The button "update to the new version of the script": two arrows in a circle (paths of ui.icon)
const REFRESH = '<path d="M15.5 8A6 6 0 0 0 4.7 6.3M4.5 12a6 6 0 0 0 10.8 1.7"/><path d="M4.5 3v3.5H8M15.5 17v-3.5H12"/>';

export function setupRules(ctx, base) {
  const { ui, K } = ctx;
  if (typeof document !== 'undefined' && !document.getElementById('fc-css-alert-rules')) {
    const st = document.createElement('style');
    st.id = 'fc-css-alert-rules';
    if (ctx.opts?.nonce) st.nonce = ctx.opts.nonce;
    st.textContent = css;
    document.head.appendChild(st);
  }
  const over = ctx.opts?.strings || {};
  const T = (s) => over[s] ?? strings[ctx.lang]?.[s] ?? ctx.T(s);
  const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const { entryOf, toast, failText } = base;
  const tfName = (tf) => ctx.L?.tfShort?.[tf] || ctx.L?.tf?.[tf] || tf;
  const toolTitle = (name) => ctx.tools.list().find((x) => x.name === name)?.title || name;

  // ---------------------------------------------------------------- data
  // ref → clean rule alerts, rebuilt from what the base module read from the provider
  const cache = new Map();
  function listOf(ref) {
    const raw = entryOf(ref).rules;
    const hit = cache.get(ref);
    if (hit && hit.raw === raw) return hit.list;
    const list = raw.map((x) => cleanRuleAlert(x, ref)).filter(Boolean);
    cache.set(ref, { raw, list });
    return list;
  }
  const put = (ref, list) => {
    entryOf(ref).rules = list;
    cache.delete(ref);
    base.drawRef(ref);
  };
  // cell → alert id → the overlays that mark it on that chart
  const marks = new WeakMap();
  const pointsOf = (fig) => fig.p.map(([timestamp, value]) => ({ ...(timestamp !== null ? { timestamp } : {}), value }));
  // A drawing with an alert was moved: its mark moves in place. Redrawing the whole group of
  // overlays would take the selection off the drawing the user still holds
  function moveMarks(a) {
    let moved = true;
    for (const cell of ctx.cells()) {
      if (cell.st.ref !== a.ref || cell.st.tf !== a.tf) continue;
      const ids = marks.get(cell)?.get(a.id);
      if (!ids?.length) moved = false;
      else for (const id of ids) cell.chart.overrideOverlay({ id, points: pointsOf(a.rule.fig) });
    }
    return moved;
  }
  const isLog = (cell) => ctx.pipe('scale', cell.st.scale, cell) === 'log';
  const barsOf = (cell) => ruleBars(cell.raw || []);
  const drawingsOf = (ref) => ctx.state.draw?.[ref] || [];
  const live = (a) => !a.fired && !a.ended;

  // May an alert by a rule be set on this chart right now; says why not
  function allowed(cell) {
    const e = entryOf(cell.st.ref);
    if (!e.can.ok) return base.deny(e.can), false;
    if (base.heldAt(cell) !== null) return toast(T('Alerts cannot be set during a replay'), { err: true }), false;
    if (!e.caps.ok || !e.caps.intervals.includes(cell.st.tf)) return toast(T('Alerts on indicators and drawings are not available on this interval'), { err: true }), false;
    if (!RULE_CHART_TYPES.includes(cell.st.type)) return toast(T('Alerts on indicators and drawings work on candles, bars, line, area and Heikin Ashi charts'), { err: true }), false;
    return true;
  }

  async function create(cell, spec) {
    const ref = cell.st.ref;
    try {
      // A new alert gets the sound this browser chose for new ones (features/alerts.js)
      const snd = base.newAlertSound?.();
      const made = cleanRuleAlert(await base.api.create({ ref, ...spec, ...(snd ? { snd } : {}) }), ref);
      if (!made) throw new Error('alert');
      put(ref, [...entryOf(ref).rules.filter((x) => String(x?.id) !== made.id), made]);
      toast(`${T('Alert added')}: ${base.symOf(cell)} · ${tfName(made.tf)} · ${describe(made.rule)}`);
      ctx.emit('alerts:create', { ...made });
      return made;
    } catch (err) {
      toast(failText(err, T('Could not save the alert')), { err: true });
      return null;
    }
  }
  // onFail(err) — the caller decides what a refusal means (a channel switched past the price); otherwise a message
  async function change(a, patch, { onFail = null } = {}) {
    try {
      const got = cleanRuleAlert(await base.api.update(a.id, patch, { ...a }), a.ref);
      if (!got) throw new Error('alert');
      const next = entryOf(a.ref).rules.map((x) => (String(x?.id) === a.id ? got : x));
      // Only the place of the drawing changed: the mark follows without a redraw of the chart's alerts
      // (a channel whose sides changed is drawn anew: its mark knows how far it goes)
      if (Object.keys(patch).length === 1 && patch.rule && got.rule.t === 'draw' && Boolean(got.rule.log) === Boolean(a.rule.log) && R.reachOf(got.rule.fig) === R.reachOf(a.rule.fig) && moveMarks(got)) {
        entryOf(a.ref).rules = next;
        cache.delete(a.ref);
        base.sync();
      } else put(a.ref, next);
      ctx.emit('alerts:update', { ...got });
      return got;
    } catch (err) {
      if (onFail) return onFail(err);
      toast(failText(err, T('Could not save the alert')), { err: true });
      return null;
    }
  }
  async function drop(a, quiet = false) {
    const before = entryOf(a.ref).rules;
    put(a.ref, before.filter((x) => String(x?.id) !== a.id));
    try {
      await base.api.remove(a.id, { ...a });
      ctx.emit('alerts:remove', { ...a });
      return true;
    } catch (err) {
      put(a.ref, before);
      if (!quiet) toast(failText(err, T('Could not save the alert')), { err: true });
      return false;
    }
  }

  // ---------------------------------------------------------------- words
  const sideName = (o) => (o.k === 'price' ? T('Price') : R.operandLabel(o));
  // The condition in words: "Trend line: price crosses the line upward", "RSI 14 crosses above 70"
  // A signal of a script by its text, or by its number when it has none
  // A signal is named by its text without the raw placeholder: no number before it fires (S.signalLabel)
  const signalName = (text, i) => (text === 'alert()' ? T('any alert() call') : text === 'strategy' ? T('order fills of the strategy') : S.signalLabel(text) ? fill(T('signal “{text}”'), { text: S.signalLabel(text) }) : fill(T('signal {n}'), { n: i + 1 }));
  // A signal in the list of the form: a Pine Script one by its kind — alertcondition() by its title, all the alert()
  // calls together, the fills of a strategy (compat/alerts.js)
  const signalTitle = (sg) => (sg.kind === 'calls' ? T('Any alert() call') : sg.kind === 'fills' ? T('Order fills of the strategy') : S.signalLabel(sg.title) || S.signalLabel(sg.text) || fill(T('signal {n}'), { n: sg.i + 1 }));
  function describe(rule) {
    if (rule.t === 'draw') {
      const phrase = { up: T('price crosses the line upward'), down: T('price crosses the line downward'), any: T('price crosses the line'), enter: T('price moves inside'), exit: T('price moves outside'), exitUp: T('price breaks out upward'), exitDown: T('price breaks out downward') }[rule.op];
      return `${toolTitle(rule.fig.n)}: ${phrase || rule.op}`;
    }
    // The user's own script: its title first — "MA cross: Fast crosses above Slow"
    const head = R.scripted(rule) && rule.s ? `${rule.s}: ` : '';
    if (rule.t === 'sig') return head + signalName(rule.m, rule.i);
    const a = sideName(rule.a);
    if (rule.op === 'enter') return head + fill(T('{a} enters the range {lo} – {hi}'), { a, lo: shortNumber(rule.lo), hi: shortNumber(rule.hi) });
    if (rule.op === 'exit') return head + fill(T('{a} leaves the range {lo} – {hi}'), { a, lo: shortNumber(rule.lo), hi: shortNumber(rule.hi) });
    if (rule.b.k === 'price') return head + fill(rule.op === 'up' ? T('{a} crosses above the price') : rule.op === 'down' ? T('{a} crosses below the price') : T('{a} crosses the price'), { a });
    const b = rule.b.k === 'num' ? shortNumber(rule.b.v) : R.operandLabel(rule.b);
    return head + fill(rule.op === 'up' ? T('{a} crosses above {b}') : rule.op === 'down' ? T('{a} crosses below {b}') : T('{a} crosses {b}'), { a, b });
  }
  // Why the host paused an alert on a script
  const whyText = (why) =>
    ({
      heavy: T('the script is too heavy to be checked on the server'),
      bars: T('the script cannot be counted on the bars of this interval'),
      errors: T('the script has errors'),
      engine: T('scripts of this kind are not checked on the server yet'),
      feature: T('the script uses data the check on the server does not have yet'),
      lost: T('the copy of the script is lost'),
      data: T('the script reads a symbol or an interval we do not have'),
    })[why] || T('the script stopped counting');
  const modes = (a) => [a.repeat ? T('every minute') : a.every ? T('every time') : '', a.intra ? T('within the bar') : ''].filter(Boolean);

  // ---------------------------------------------------------------- forms
  const field = (label, control) => {
    const row = ui.el('label', 'fc-alerts-f');
    row.appendChild(ui.el('span', '', ui.esc(label)));
    row.appendChild(control);
    return row;
  };
  const select = (options, value) => {
    const s = ui.el('select', 'fc-in');
    for (const [v, text] of options) {
      const o = ui.el('option');
      o.value = v;
      o.textContent = text;
      s.appendChild(o);
    }
    if (value !== undefined) s.value = value;
    return s;
  };
  const number = (value = '') => {
    const i = ui.el('input', 'fc-in');
    i.type = 'text';
    i.inputMode = 'decimal';
    i.autocomplete = 'off';
    i.value = value;
    return i;
  };
  const parse = (input) => {
    const v = Number(String(input.value).replace(/\s+/g, '').replace(',', '.'));
    return String(input.value).trim() !== '' && Number.isFinite(v) ? v : null;
  };
  const when = (ts, tf) => {
    const d = new Date(ts);
    const date = `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
    if (['1d', '1w', '1mo'].includes(tf)) return date;
    const local = new Date(ts);
    return `${String(local.getDate()).padStart(2, '0')}.${String(local.getMonth() + 1).padStart(2, '0')} ${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
  };
  // What every form ends with: how often, on which bar, a note, what the rule would have done, the button
  // "Every minute" (2) is "every time" and "within the bar" at once: the bar in progress rings again
  // about once a minute while the rule holds, until it closes — for those who may miss one sound
  function tail(box, cell, getRule, { every = false, intra = false, note = '', submit = T('Add alert') } = {}) {
    const everySel = select([['0', T('Once')], ['1', T('Every time (at most once per bar)')], ['2', T('Every minute while it holds, until the bar closes')]], every ? '1' : '0');
    const intraSel = select([['0', T('When the bar closes')], ['1', T('Within the bar')]], intra ? '1' : '0');
    const everyRow = field(T('Trigger'), everySel);
    const intraRow = field(T('Count it'), intraSel);
    // A signal of a script that says itself how often it fires: the two choices are its
    let fixed = null;
    const noteIn = ui.el('input', 'fc-in');
    noteIn.type = 'text';
    noteIn.maxLength = NOTE_MAX;
    noteIn.value = note;
    noteIn.placeholder = T('Note (optional)');
    noteIn.setAttribute('aria-label', T('Note (optional)'));
    // "Delete after it triggers" — only for "Once"; the choice of this browser, shared with the price alerts (features/alerts.js)
    const autoRow = ui.el('label', 'fc-alerts-auto');
    const autoBox = ui.el('input');
    autoBox.type = 'checkbox';
    autoBox.checked = base.autoDeletePref ? base.autoDeletePref() : true;
    autoBox.addEventListener('change', () => base.setAutoDeletePref?.(autoBox.checked));
    autoRow.append(autoBox, ui.el('span', '', ui.esc(T('Delete after it triggers'))));
    autoRow.title = T('The alert fires once, sends the notification and leaves the chart');
    const info = ui.el('p', 'fc-alerts-msg fc-alerts-info');
    const go = ui.btn('fc-tb fc-alerts-add', ui.esc(submit));
    go.type = 'submit';
    box.append(everyRow, intraRow, autoRow, noteIn, info, go);
    // With "every minute" the bar in progress is counted anyway: the second choice has nothing to choose
    const onceOnly = () => !fixed && everySel.value === '0';
    const syncRows = () => {
      everyRow.hidden = Boolean(fixed);
      intraRow.hidden = Boolean(fixed) || everySel.value === '2';
      autoRow.hidden = !onceOnly();
    };
    everySel.addEventListener('change', syncRows);
    autoRow.hidden = !onceOnly();
    // "Now" and "what it would have done on the bars of the chart" — by the very functions a server checks with
    const refresh = () => {
      const { rule, error, source = null, explain = null } = getRule();
      const lines = [`${T('It is counted on the interval of this chart')}: ${tfName(cell.st.tf)}`];
      let blocked = false;
      if (rule) {
        try {
          const bars = barsOf(cell);
          const now = R.watched(rule, bars, cell.st.tf, null, source);
          // A script is counted with the budget of the host: one that does not fit it cannot be set
          if (source?.last && !source.last.ok) {
            blocked = true;
            lines.push(`${T('The server cannot count this script')}: ${explain ? explain(source.last.error) : source.last.error?.message || ''}`);
          } else {
            if (now && rule.t === 'ind') lines.push(`${T('Now')}: ${sideName(rule.a)} = ${rule.a.k === 'price' ? base.fmt(now.x, cell) : shortNumber(now.x)}`);
            const hits = R.occurrences(rule, bars, cell.st.tf, R.closedCount(bars, cell.st.tf), null, source);
            lines.push(hits.length ? fill(T('Triggers on the bars of the chart: {n}, the last one {when}'), { n: hits.length, when: when(hits[hits.length - 1].at, cell.st.tf) }) : T('On the bars of the chart it would not have triggered once'));
          }
        } catch {
          // an indicator with odd parameters may fail on these bars: the form still works, the host has the last word
        }
        if (rule.t === 'draw' && rule.fig.n === 'segment') lines.push(T('A trend line is watched along its continuation to the right too'));
        // A channel is watched as far as it is drawn: its sides are switched on the bar of the drawing
        else if (rule.t === 'draw' && R.FIGURES[rule.fig.n]?.ends && !R.FIGURES[rule.fig.n]?.box) lines.push(['all', 'right'].includes(R.reachOf(rule.fig)) ? T('The channel is watched along its continuation to the right') : T('The channel is watched up to its right end: “Extend right” on the bar of the drawing watches its continuation'));
        if (fixed) lines.push(fixed.text);
      } else if (error) lines.push(error);
      info.textContent = lines.join(' · ');
      go.disabled = blocked;
    };
    // modes — { every, intra, repeat } a script's signal fixes, or null (the user chooses); text — what to say about it
    const setFixed = (modes, text = '') => {
      fixed = modes ? { ...modes, text } : null;
      syncRows();
    };
    const setModes = ({ every: e, intra: i } = {}) => {
      if (typeof e === 'boolean') everySel.value = e ? '1' : '0';
      if (typeof i === 'boolean') intraSel.value = i ? '1' : '0';
      syncRows();
    };
    // A script's signal with its own frequency: the host takes the modes from the script
    const spec = () => {
      const note = cleanNote(noteIn.value);
      if (fixed) return { every: fixed.every, intra: fixed.intra, note };
      const repeat = everySel.value === '2';
      return { every: everySel.value !== '0', intra: repeat || intraSel.value === '1', ...(repeat ? { repeat: true } : {}), ...(onceOnly() && autoBox.checked ? { autoDelete: true } : {}), note };
    };
    return { refresh, setFixed, setModes, spec, go };
  }

  // Indicators of the chart an alert can be set on: the engine's, the library's own and the
  // user's scripts (the scripts module answers what stands on the chart). `skipped` — the
  // scripts that cannot have one, with the reason, for the bell in their legend
  function alertable(cell) {
    const seen = new Set();
    const out = [];
    const skipped = new Map();
    for (const ind of cell.chart.getIndicators?.() || []) {
      if (!R.indicatorKnown(ind?.name)) continue;
      const p = R.indicatorParams(ind.name, ind.calcParams);
      const key = `${ind.name}|${p.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ n: ind.name, p, lines: R.indicatorLines(ind.name, p), pane: ind.paneId || '' });
    }
    const langs = entryOf(cell.st.ref).caps.scripts?.langs || [];
    for (const e of ctx.pipe('scripts:alertable', [], cell) || []) {
      if (!e || typeof e.name !== 'string' || !e.script) continue;
      const facts = S.scriptFacts(e.script);
      if (!langs.includes(e.lang || 'fcs')) skipped.set(e.name, 'engine');
      else if (!facts.ok) skipped.set(e.name, facts.why);
      if (skipped.has(e.name) || seen.has(e.name)) continue;
      seen.add(e.name);
      const values = Array.isArray(e.values) ? e.values.slice() : [];
      const ind = (cell.chart.getIndicators?.() || []).find((x) => x?.name === e.name);
      // The script counted the way the host counts it: the same budget and bars
      const source = S.scriptSource(e.script, values, { key: S.fingerprint(e.src), budget: S.budgetOf(e.lang || 'fcs'), options: typeof e.options === 'function' ? e.options : null });
      out.push({ n: e.name, p: values, lines: facts.lines.map(([k, title]) => [k, title || `#${Number(k.slice(1)) + 1}`]), signals: facts.signals, pane: ind?.paneId || '', script: e, source });
    }
    return { list: out, skipped };
  }
  const scriptDenied = (why) =>
    ({
      engine: T('Alerts on scripts of this kind are not checked yet'),
      feature: T('The server cannot check this script yet: it uses data the check does not have'),
      nothing: T('The script has no lines or signals to set an alert on'),
    })[why] || T('Fix the errors in the script first');

  // `preset` — a rule to fill the form with (the signals of an indicator, features/signals.js): the
  // indicator, its line, the condition and what it is compared with; the user still presses "Create"
  function openIndicator(cell, picked = null, preset = null) {
    if (!cell || !allowed(cell)) return;
    const { list: inds, skipped } = alertable(cell);
    if (picked && skipped.has(picked.name)) return toast(scriptDenied(skipped.get(picked.name)), { err: true });
    if (picked && !inds.some((x) => x.n === picked.name)) return toast(T('There is no alert for this indicator yet'), { err: true });
    if (!inds.length) return toast(T('Add an indicator to the chart first'), { err: true });
    const ha = cell.st.type === 'heikin';
    ui.openDialog('fc-alerts-rule', (box) => {
      box.appendChild(ui.el('div', 'fc-alerts-h', `<b>${ui.esc(T('Alert on an indicator'))}</b><span>${ui.esc(`${base.symOf(cell)} · ${tfName(cell.st.tf)}`)}</span>`));
      const form = ui.el('form', 'fc-alerts-form');
      const start = picked ? inds.findIndex((x) => x.n === picked.name && (x.script || x.p.join(',') === R.indicatorParams(picked.name, picked.calcParams).join(','))) : defaultPick(inds);
      // A script goes by its title (user text: set as text, not markup)
      const label = (x) => `${x.script ? x.script.title : x.n}${x.p.length ? ` (${x.p.join(', ')})` : ''}`;
      const indSel = select(inds.map((x, i) => [String(i), label(x)]), String(Math.max(0, start)));
      const lineSel = select([]);
      const opSel = select([['up', T('crosses above')], ['down', T('crosses below')], ['any', T('crosses (either way)')], ['enter', T('enters the range')], ['exit', T('leaves the range')]], 'up');
      const withSel = select([]);
      const valueIn = number();
      const loIn = number();
      const hiIn = number();
      const opRow = field(T('Condition'), opSel);
      const withRow = field(T('Compare with'), withSel);
      const valueRow = field(T('Value'), valueIn);
      const rangeRow = ui.el('div', 'fc-alerts-range');
      rangeRow.append(field(T('From'), loIn), field(T('To'), hiIn));
      const lineTitle = (x, l) => x.lines.find(([k]) => k === l)?.[1] || l;
      const operand = (i, l) => (inds[i].script ? { k: 'fcs', l, t: lineTitle(inds[i], l) } : { k: 'ind', n: inds[i].n, p: inds[i].p, l });
      const cur = () => inds[Number(indSel.value)];
      const isSignal = () => lineSel.value.startsWith('sig:');
      // Everything the left side may be compared with: a number, the price, any other line on the
      // chart — of the scripts, only the one in the form (an alert carries one script)
      const others = () => {
        const left = lineSel.value;
        const out = left === 'price' ? [] : [['num', T('a value')], ['price', T('the price')]];
        inds.forEach((x, i) => {
          if (x.script && x !== cur()) return;
          x.lines.forEach(([l]) => {
            if (!(left !== 'price' && String(i) === indSel.value && l === left)) out.push([`${i}:${l}`, R.operandLabel(operand(i, l))]);
          });
        });
        return out;
      };
      const fillSelect = (sel, options, keep) => {
        sel.textContent = '';
        for (const [v, text] of options) {
          const o = ui.el('option');
          o.value = v;
          o.textContent = text;
          sel.appendChild(o);
        }
        sel.value = options.some(([v]) => v === keep) ? keep : options[0]?.[0] ?? '';
      };
      const current = (o) => {
        const now = R.watched({ t: 'ind', op: 'up', a: o, b: { k: 'num', v: 0 }, ...(ha ? { ha: 1 } : {}) }, barsOf(cell), cell.st.tf, null, cur().source || null);
        return now ? now.x : null;
      };
      const syncLines = () => {
        const x = cur();
        // A script's own signals (its alert() calls) come first: the condition is written in the script
        const signals = (x.signals || []).map((sg) => [`sig:${sg.i}`, `${T('Signal')}: ${signalTitle(sg)}`]);
        fillSelect(lineSel, [...signals, ...x.lines.map(([l]) => [l, R.operandLabel(operand(Number(indSel.value), l))]), ['price', T('Price')]], lineSel.value);
      };
      let wasSignal = null;
      const syncRows = (prefill = false) => {
        const signal = isSignal();
        const price = lineSel.value === 'price';
        // The price against a range is a matter of two price alerts
        for (const o of opSel.children) if (o.value === 'enter' || o.value === 'exit') o.disabled = price;
        if (price && (opSel.value === 'enter' || opSel.value === 'exit')) opSel.value = 'up';
        const range = opSel.value === 'enter' || opSel.value === 'exit';
        fillSelect(withSel, others(), withSel.value);
        opRow.hidden = signal;
        withRow.hidden = range || signal;
        valueRow.hidden = range || signal || withSel.value !== 'num';
        rangeRow.hidden = !range || signal;
        // A signal is a recurring thing: "every time" by default; the script may fix how often itself —
        // per signal (a Pine Script: alertcondition() leaves it to the person, its alert() calls and the
        // fills of a strategy say it), so the modes are set again on every other signal picked
        const key = signal ? lineSel.value : '';
        if (end && key !== wasSignal) {
          const sg = signal ? cur().signals.find((x) => `sig:${x.i}` === lineSel.value) : null;
          const modes = sg ? S.signalModes(sg.freq) : null;
          end.setFixed(modes, modes ? fill(T('How often is set by the script: {how}'), { how: { bar: T('once per bar'), close: T('once per bar, at its close'), all: T('on every check') }[sg.freq] }) : '');
          if (wasSignal === null || Boolean(key) !== Boolean(wasSignal)) end.setModes(signal ? { every: true } : { every: false });
          wasSignal = key;
        }
        if (prefill && !price && !signal) {
          const v = current(operand(Number(indSel.value), lineSel.value));
          if (v !== null) valueIn.value = shortNumber(v);
        }
      };
      const getRule = () => {
        const i = Number(indSel.value);
        const x = inds[i];
        const own = x.script ? { source: x.source, explain: x.script.explain || null } : {};
        let raw;
        if (isSignal()) {
          const sg = x.signals.find((y) => `sig:${y.i}` === lineSel.value);
          raw = { t: 'sig', i: sg.i, m: sg.text || sg.title, s: x.script.title };
        } else {
          const a = lineSel.value === 'price' ? { k: 'price' } : operand(i, lineSel.value);
          if (opSel.value === 'enter' || opSel.value === 'exit') {
            const lo = parse(loIn);
            const hi = parse(hiIn);
            if (lo === null || hi === null) return { rule: null, error: T('Enter a number') };
            if (!(lo < hi)) return { rule: null, error: T('The lower bound must be below the upper one') };
            raw = { t: 'ind', op: opSel.value, a, lo, hi };
          } else {
            let b;
            if (withSel.value === 'num') {
              const v = parse(valueIn);
              if (v === null) return { rule: null, error: T('Enter a number') };
              b = { k: 'num', v };
            } else if (withSel.value === 'price') b = { k: 'price' };
            else {
              const [j, l] = withSel.value.split(':');
              b = operand(Number(j), l);
            }
            raw = { t: 'ind', op: opSel.value, a, b };
          }
          if (x.script) raw.s = x.script.title;
        }
        if (ha) raw.ha = 1;
        const rule = R.cleanRule(raw);
        if (!rule) return { rule: null, error: T('Enter a number') };
        // Only a rule that reads the script takes it along (the price against a built-in line does not)
        return R.scripted(rule) ? { rule, ...own } : { rule };
      };
      form.append(field(T('Indicator'), indSel), field(T('Line'), lineSel), opRow, withRow, valueRow, rangeRow);
      // By default an indicator is judged by the bars that are complete
      let end = null;
      end = tail(form, cell, getRule);
      syncLines();
      syncRows(true);
      if (preset) usePreset(R.cleanRule(preset));
      end.refresh();
      function usePreset(rule) {
        if (rule?.t !== 'ind') return;
        const i = Number(indSel.value);
        const pick = (sel, v) => {
          if ([...sel.children].some((o) => o.value === v)) sel.value = v;
        };
        pick(lineSel, rule.a.k === 'price' ? 'price' : rule.a.l);
        pick(opSel, rule.op);
        syncRows();
        if (rule.op === 'enter' || rule.op === 'exit') {
          loIn.value = String(rule.lo);
          hiIn.value = String(rule.hi);
          return;
        }
        pick(withSel, rule.b.k === 'num' ? 'num' : rule.b.k === 'price' ? 'price' : `${i}:${rule.b.l}`);
        syncRows();
        if (rule.b.k === 'num') valueIn.value = String(rule.b.v);
      }
      indSel.addEventListener('change', () => {
        syncLines();
        syncRows(true);
        end.refresh();
      });
      lineSel.addEventListener('change', () => {
        syncRows(true);
        end.refresh();
      });
      for (const node of [opSel, withSel]) node.addEventListener('change', () => {
        syncRows();
        end.refresh();
      });
      for (const node of [valueIn, loIn, hiIn]) node.addEventListener('input', end.refresh);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const { rule, error } = getRule();
        if (!rule) return toast(error || T('Enter a number'), { err: true });
        const x = cur();
        // The copy of the script the host keeps: its language, id, title, text and the values on this chart
        const script = R.scripted(rule) && x.script ? { lang: x.script.lang || 'fcs', id: x.script.id, name: x.script.title, src: x.script.src, p: x.p.slice() } : null;
        end.go.disabled = true;
        const made = await create(cell, { tf: cell.st.tf, rule, ...end.spec(), ...(script ? { script } : {}) });
        end.go.disabled = false;
        if (made) ui.closePop();
      });
      box.appendChild(form);
    });
  }

  function openDrawing(cell, drawing) {
    if (!cell || !allowed(cell)) return;
    const fig = figureOf(drawing);
    const log = isLog(cell);
    const geo = fig ? R.figureAt(fig, barsOf(cell), cell.st.tf, log) : null;
    if (!geo) return toast(T('An alert cannot follow this drawing'), { err: true });
    if (geo.to !== null && barsOf(cell).length - 1 > geo.to) return toast(T('The drawing is entirely in the past: the price can no longer cross it'), { err: true });
    const mine = listOf(cell.st.ref).filter((a) => live(a) && a.tf === cell.st.tf && a.rule.t === 'draw' && sameFigure(a.rule.fig, drawing));
    ui.openDialog('fc-alerts-rule', (box) => {
      box.appendChild(ui.el('div', 'fc-alerts-h', `<b>${ui.esc(T('Alert on a drawing'))}</b><span>${ui.esc(`${base.symOf(cell)} · ${tfName(cell.st.tf)} · ${toolTitle(fig.n)}`)}</span>`));
      // The alerts this drawing already has on this interval
      const have = box.appendChild(ui.el('div', 'fc-alerts-list'));
      for (const a of mine) have.appendChild(rowOf(a, cell, () => ui.closePop()));
      const form = ui.el('form', 'fc-alerts-form');
      const opSel = select(
        geo.kind === 'line'
          ? [['any', T('price crosses the line')], ['up', T('price crosses the line upward')], ['down', T('price crosses the line downward')]]
          : [['exit', T('price moves outside')], ['exitUp', T('price breaks out upward')], ['exitDown', T('price breaks out downward')], ['enter', T('price moves inside')]]
      );
      const getRule = () => {
        const rule = R.cleanRule({ t: 'draw', op: opSel.value, fig, ...(log ? { log: 1 } : {}) });
        return rule ? { rule } : { rule: null, error: T('An alert cannot follow this drawing') };
      };
      form.appendChild(field(T('Condition'), opSel));
      // The price against a line is watched as it moves: within the bar
      const end = tail(form, cell, getRule, { intra: true });
      end.refresh();
      opSel.addEventListener('change', end.refresh);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const { rule, error } = getRule();
        if (!rule) return toast(error, { err: true });
        end.go.disabled = true;
        const made = await create(cell, { tf: cell.st.tf, rule, ...end.spec() });
        end.go.disabled = false;
        if (made) ui.closePop();
      });
      box.appendChild(form);
    });
  }

  // ---------------------------------------------------------------- rows of the alerts window
  function rowOf(a, cell, after = () => {}) {
    const kind = a.fired ? 'fired' : a.ended ? 'ended' : a.on ? 'on' : 'off';
    const row = ui.el('div', `fc-alerts-row fc-alerts-rule-row${kind === 'on' ? '' : ' fc-alerts-idle'}`);
    row.dataset.id = a.id;
    const state = kind === 'fired' ? T('Triggered') : kind === 'ended' ? T('Ended') : kind === 'off' ? (a.why ? `${T('Paused')}: ${whyText(a.why)}` : T('Paused')) : '';
    // An alert on a script counts the copy it was set with. The script was edited since —
    // offer the new version; it is gone from "My indicators" — say the copy still works
    const now = a.script && (kind === 'on' || kind === 'off') ? ctx.pipe('scripts:item', null, a.script.id) : null;
    const edited = Boolean(now?.src && S.fingerprint(now.src) !== a.script.f);
    const text = [tfName(a.tf), describe(a.rule), ...modes(a), state, edited ? T('the script was edited') : '', a.note].filter(Boolean).join(' · ');
    row.innerHTML = `${kind === 'fired' || kind === 'ended' ? base.ICON.done : kind === 'off' ? base.ICON.off : base.ICON.bell}<span title="${ui.esc(text)}">${ui.esc(text)}</span>`;
    if (a.script && (kind === 'on' || kind === 'off')) {
      if (edited) {
        const up = ui.btn('fc-ib fc-alerts-upd', ui.icon(REFRESH), `${T('Update')}: ${T('The script was edited after the alert was set: count the new version')}`);
        up.addEventListener('click', async () => {
          up.disabled = true;
          const got = await change(a, { script: { lang: now.lang || a.script.lang, id: a.script.id, name: now.title || a.script.name, src: now.src, p: a.script.p } });
          if (got) toast(T('The alert counts the new version of the script'));
          else up.disabled = false;
        });
        row.appendChild(up);
      } else if (!now) row.title = T('The script is no longer in My indicators: the alert counts its own copy');
    }
    if (kind === 'on' || kind === 'off') {
      const caps = entryOf(a.ref).caps;
      // A manual check exists only where the host checks nothing by itself (a test server)
      if (caps.test && typeof base.host?.test === 'function' && kind === 'on') {
        const probe = ui.btn('fc-ib', base.ICON.play, T('Check on the last 50 bars (test servers only)'));
        probe.addEventListener('click', async () => {
          probe.disabled = true;
          try {
            // The host says whether the check fired the alert: an "every time" alert stays active after it
            const got = await base.host.test(a.id, 50, { ...a });
            toast(got?.fired ? T('Checked: it has triggered') : T('Checked: nothing to trigger on the last bars'));
            await base.load(a.ref, true);
          } catch (err) {
            toast(failText(err, T('Could not save the alert')), { err: true });
          }
          probe.disabled = false;
        });
        row.appendChild(probe);
      }
      const edit = ui.btn('fc-ib', base.ICON.note, T('Edit note'));
      edit.addEventListener('click', async () => {
        const v = prompt(T('Note'), a.note || '');
        if (v !== null && cleanNote(v) !== a.note) await change(a, { note: cleanNote(v) });
      });
      const sw = ui.btn('fc-ib', a.on ? base.ICON.pause : base.ICON.play, a.on ? T('Pause') : T('Resume'));
      sw.addEventListener('click', () => change(a, { on: !a.on }));
      // The sound of the alert — the list of the alerts module
      const snd = base.pickSound ? ui.btn('fc-ib', base.silent(a) ? base.ICON.mute : base.ICON.sound, `${ctx.T('Sound')}: ${base.soundName(a.snd)}`) : null;
      snd?.addEventListener('click', () => base.pickSound(snd, a, (k) => change(a, { snd: k })));
      row.append(...[edit, snd, sw].filter(Boolean));
    }
    const del = ui.btn('fc-ib', ui.icons.trash, T('Delete'));
    del.addEventListener('click', async () => {
      await drop(a);
      after();
    });
    row.appendChild(del);
    return row;
  }
  // Rule alerts of the symbol for the window of the bell button: the ones of this interval first
  const rows = (cell) => listOf(cell.st.ref).slice().sort((x, y) => Number(!live(x)) - Number(!live(y)) || Number(x.tf !== cell.st.tf) - Number(y.tf !== cell.st.tf)).map((a) => rowOf(a, cell));

  // ---------------------------------------------------------------- marks on the chart
  // The templates are registered once per page and serve every terminal on it: all they
  // need comes with the overlay (extendData)
  if (!registered.has(K)) {
    registered.add(K);
    const badge = (figures, d, at) => {
      const size = base.BELL_SIZE;
      const half = size / 2;
      figures.push({ type: 'rect', ignoreEvent: true, attrs: { x: at.x - half, y: at.y - half, width: size, height: size }, styles: { style: 'fill', color: d.bg, borderRadius: 4 } });
      figures.push({ type: 'path', ignoreEvent: true, attrs: { path: d.kind === 'done' ? base.CHECK : base.BELL, x: at.x - half + 1, y: at.y - half + 1, width: 16, height: 16 }, styles: { style: 'stroke', color: d.color, lineWidth: 1.4 } });
      if (d.kind === 'off') figures.push({ type: 'path', ignoreEvent: true, attrs: { path: base.SLASH, x: at.x - half + 1, y: at.y - half + 1, width: 16, height: 16 }, styles: { style: 'stroke', color: d.color, lineWidth: 1.4 } });
    };
    K.registerOverlay({
      name: PATH,
      totalStep: 4,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ overlay, coordinates, bounding }) => {
        const d = overlay.extendData || {};
        const def = R.FIGURES[d.fig];
        if (!def || !coordinates.length) return [];
        const { lines, bell } = pathFigures({ ...def, name: d.fig, ...(d.k ? { k: d.k } : {}), ...(d.reach ? { reach: d.reach } : {}) }, coordinates, bounding.width, bounding.height, Boolean(d.linked));
        const figures = lines.map((coords) => ({ type: 'line', ignoreEvent: true, attrs: { coordinates: coords }, styles: { style: 'dashed', color: d.color, size: 1, dashedValue: d.kind === 'done' ? [2, 4] : [6, 4] } }));
        // A small chart of a many-chart layout keeps the lines and drops the bells: they would cover the candles
        if (bell && !smallPane(bounding)) badge(figures, d, bell);
        return figures;
      },
    });
    K.registerOverlay({
      name: MARK,
      totalStep: 2,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ overlay, coordinates, bounding }) => {
        if (!coordinates.length) return [];
        const d = overlay.extendData || {};
        const y = coordinates[0].y;
        const figures = [{ type: 'line', ignoreEvent: true, attrs: { coordinates: [{ x: 0, y }, { x: bounding.width, y }] }, styles: { style: 'dashed', color: d.color, size: 1, dashedValue: d.kind === 'done' ? [2, 4] : [6, 4] } }];
        if (y >= 9 && y <= bounding.height - 9 && !smallPane(bounding)) badge(figures, d, { x: bounding.width - 13, y });
        return figures;
      },
    });
  }

  // Called by the base module after it has (re)drawn the price lines of a chart: its group of overlays is empty of ours
  function draw(cell) {
    const until = base.heldAt(cell);
    const list = listOf(cell.st.ref).filter((a) => a.tf === cell.st.tf && !((a.fired || a.ended) && until !== null && (a.fired || a.ended) >= until));
    marks.delete(cell);
    if (!list.length) return;
    const accent = ctx.theme.color('--fc-accent', '#6c8cff');
    const muted = ctx.theme.color('--fc-muted', '#8b949e');
    const bg = ctx.theme.alpha(ctx.theme.bg(), 1);
    const onChart = cell.chart.getIndicators?.() || [];
    const made = new Map();
    marks.set(cell, made);
    const keep = (a, id) => typeof id === 'string' && made.set(a.id, [...(made.get(a.id) || []), id]);
    for (const a of list) {
      const kind = a.fired || a.ended ? 'done' : a.on ? 'on' : 'off';
      const data = { id: a.id, kind, color: kind === 'on' ? accent : muted, bg };
      if (a.rule.t === 'draw') {
        // A drawing the core keeps out of sight for now (a bar replay hides what was drawn on later candles)
        // must not show through its alert: the same question the core asks about the drawing itself
        if (ctx.pipe('drawing:show', true, cell, { n: a.rule.fig.n, p: a.rule.fig.p }) === false) continue;
        // An alert whose drawing is still on the chart shows only what the drawing does not: the bell and
        // the continuation of a segment. Without its drawing the alert is drawn whole — it must not hang unseen
        const linked = drawingsOf(a.ref).some((d) => d.n === a.rule.fig.n);
        keep(a, cell.chart.createOverlay({ name: PATH, groupId: base.GROUP, lock: true, points: pointsOf(a.rule.fig), extendData: { ...data, fig: a.rule.fig.n, k: a.rule.fig.k, reach: R.reachOf(a.rule.fig), linked: linked && drawingsOf(a.ref).some((d) => sameFigure(a.rule.fig, d)) }, onRightClick: (e) => e.preventDefault?.() }));
      } else if (a.rule.a?.k === 'ind' || a.rule.a?.k === 'fcs') {
        // A level in the pane of the indicator: the number it is compared with, or the borders of the range.
        // A line of a script — in the pane of that script with the same values
        const own = a.rule.a.k === 'fcs' ? ctx.pipe('scripts:item', null, a.script?.id)?.name : null;
        const ind = own
          ? onChart.find((x) => x?.name === own && (x.calcParams || []).join(',') === (a.script.p || []).join(','))
          : onChart.find((x) => x?.name === a.rule.a.n && R.indicatorParams(x.name, x.calcParams).join(',') === a.rule.a.p.join(','));
        const levels = a.rule.op === 'enter' || a.rule.op === 'exit' ? [a.rule.lo, a.rule.hi] : a.rule.b.k === 'num' ? [a.rule.b.v] : [];
        if (!ind?.paneId) continue;
        for (const value of levels) cell.chart.createOverlay({ name: MARK, groupId: base.GROUP, paneId: ind.paneId, lock: true, points: [{ value }], extendData: data, onRightClick: (e) => e.preventDefault?.() });
      }
    }
  }

  // ---------------------------------------------------------------- an alert stays with its drawing
  // A drawing was moved — its alerts move with it; it was removed — they are removed too
  async function onDrawings(ref, diff) {
    const mine = listOf(ref).filter((a) => live(a) && a.rule.t === 'draw');
    if (!mine.length || !diff) return;
    let removed = 0;
    for (const { from, to } of drawingChanges(diff.prev, diff.next)) {
      for (const a of mine.filter((x) => sameFigure(x.rule.fig, from))) {
        // A copy of the drawing that still stands at the old place keeps the alert where it is
        if ((diff.next || []).some((d) => sameFigure(a.rule.fig, d))) continue;
        const fig = to ? figureOf(to) : null;
        if (fig) await change(a, { rule: { ...a.rule, fig } });
        else if (await drop(a, true)) removed++;
      }
    }
    // The sides of a channel were switched (features/channels.js), or the levels of a pitchfork, its
    // points are the same: its alerts watch what is drawn now. A channel that no longer reaches the price
    // (no continuation to the right, its end in the past) takes its alerts off — the host refuses such a
    // rule and would end it anyway; a pitchfork that shows no level any more — too
    let past = 0;
    let pastBox = 0;
    for (const a of listOf(ref).filter((x) => live(x) && x.rule.t === 'draw' && (R.FIGURES[x.rule.fig?.n]?.ends || R.FIGURES[x.rule.fig?.n]?.levels))) {
      const same = (diff.next || []).filter((d) => sameFigure(a.rule.fig, d));
      if (!same.length || same.some((d) => sameEnds(a.rule.fig, d) && sameLevel(a.rule.fig, d))) continue;
      const fig = figureOf(same[0]);
      if (!fig) {
        if (await drop(a, true)) removed++;
        continue;
      }
      await change(a, { rule: { ...a.rule, fig } }, {
        onFail: async (err) => {
          if (err?.code === 'ended' && (await drop(a, true))) {
            // A rectangle is not a channel: the toast names what was drawn
            if (R.FIGURES[a.rule.fig?.n]?.box) pastBox++;
            else past++;
          }
          else toast(failText(err, T('Could not save the alert')), { err: true });
          return null;
        },
      });
    }
    if (removed) toast(T('The alert was removed with its drawing'));
    if (past) toast(T('The alert was removed: without its continuation to the right the channel is entirely in the past'));
    if (pastBox) toast(T('The alert was removed: without its continuation to the right the rectangle is entirely in the past'));
  }

  // The scale of the chart changed: a line on a logarithmic scale is another line. The alerts of the
  // drawings of this chart's interval follow what is on screen
  function onLook(cell) {
    if (cell !== ctx.active() || base.heldAt(cell) !== null) return;
    const log = isLog(cell);
    for (const a of listOf(cell.st.ref)) {
      if (!live(a) || a.rule.t !== 'draw' || a.tf !== cell.st.tf || Boolean(a.rule.log) === log || R.FIGURES[a.rule.fig.n]?.flat || R.FIGURES[a.rule.fig.n]?.box) continue;
      if (!drawingsOf(a.ref).some((d) => sameFigure(a.rule.fig, d))) continue;
      const { log: _was, ...rest } = a.rule;
      change(a, { rule: log ? { ...rest, log: 1 } : rest });
    }
  }

  return { listOf, rows, draw, describe, openIndicator, openDrawing, onDrawings, onLook, create, change, drop };
}
