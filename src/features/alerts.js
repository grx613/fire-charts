// Fire Charts feature: price alerts set right on the chart.
//
// The user puts a level on the chart — the bell button, the chart menu (right
// click or a long press) or the "+" at the price axis — and gets a dashed line
// with a bell and the price at the axis. The line can be dragged (the price
// changes), paused and removed; the alerts of the symbol are listed in the
// window of the bell button.
//
// Where alerts are kept and who delivers them is the host's business:
//
//   createFireChart(el, { providers: { alerts: {
//     list(ref)                               → Promise<Alert[]>  alerts of the symbol; triggered ones too, for as long as the host returns them
//     create({ ref, price, direction, note, autoDelete? }) → Promise<Alert>
//     update(id, patch)                       → Promise<Alert>    patch: { price?, direction?, note?, on?, autoDelete? }
//     remove(id)                              → Promise
//     canCreate(ref)                          → true | { ok: false, reason: 'signin' | 'unsupported', text?, href? }   optional, may return a promise
//   } } })
//   Alert: { id, price, direction: 'up' | 'down', note?, on? (false — paused), fired? (time in ms, once triggered), autoDelete? }
//
// `autoDelete: true` — "delete after it triggers": the host removes the alert
// the moment it fires (the notification still goes out), so the next `list`
// no longer has it and its line leaves the chart. Only for alerts that fire
// once; an alert without the field stays as a grey line, as before. New
// alerts get the choice of this browser (localStorage, AUTO_DELETE_KEY; on
// when nothing was chosen) — the checkbox in the window of the bell button.
//
// `direction` is the side the price comes from: 'up' — the level is above the
// price and the alert waits for a rise to it, 'down' — the opposite. A
// rejected call may carry `error.text`: a phrase for the user, shown as is.
// The module never checks prices for the host: it draws what `list` returns.
//
// Without the provider the module works on its own: alerts live in the state
// of the terminal (state.x.alerts), are compared with the loaded bars while
// the page is open, and a triggered one shows a message in the chart and — if
// the user allowed it — a browser notification.
//
// Alerts by a rule — "the price crossed this drawing", "RSI went above 70",
// "the fast average crossed the slow one" — need a host that checks them
// while the page is closed, so they exist only with a provider that has
//     rules(ref) → { intervals: ['1h', '1d', …], max?, used?, test?, scripts? } | null    optional, may return a promise
// Such an alert is { id, tf, rule, every?, intra?, repeat?, note?, on?, fired?, ended?, script?, why?, autoDelete? }
// (no `price`); `list` returns them next to the price alerts, `create` gets
// { ref, tf, rule, every, intra, repeat?, note, script?, autoDelete? } (repeat — every minute
// while the rule holds, until the bar closes), `update(id, patch, alert)` and
// `remove(id, alert)` get the alert as the third / second argument to tell the
// two kinds apart. An alert on a line or a signal of the user's own script
// (features/scripts.js) carries a copy of it — `script: { lang, id, name, src, p }`
// to `create`, `{ lang, id, name, f, p }` back from `list` (f — fingerprint of
// the text) — and `rules().scripts: { langs, max, used }` says which languages
// the host counts. The forms, the marks on the chart and the calculations
// (alert-rules-ui.js, alert-rules.js) load on demand; the rule and its check
// are pure functions a server can run too — docs/API.md, "Alerts by a rule".
//
// Options (features: { alerts: { … } }): manageUrl — a link "All alerts" in
// the window; refresh — ms between re-reads of the provider's list (0 — only
// on demand); poll — ms between checks of local alerts (default 30 000).
// Sounds (../sounds.js): an alert may carry the key of its sound (`snd`, given to `create`, patch
// { snd } to `update`); one without it is silent (alerts made before the sounds stay quiet). A local
// alert plays it when it fires, a host plays the sounds of the alerts it fires itself. The window of
// the bell button has the sound of new alerts and the volume of this browser (both — localStorage).
// Events: alerts:create, alerts:update, alerts:remove, alerts:fire (local
// alerts only). Methods: chart.alerts.list(ref?), create({ ref?, price, note? }),
// remove(id), refresh(), open().
import strings from './alerts.i18n.js';
import { isExprRef } from '../expr.js';
import { SOUND_KEYS, cleanSound, newAlertSound, playSound, soundPref, setSoundPref } from '../sounds.js';

/** Bounds of the alerts kept in the state of the terminal (no provider). */
export const ALERT_LIMITS = { total: 100, perRef: 30, note: 120, firedKeepMs: 24 * 3600_000 };
const GROUP = 'alerts';
const OVERLAY = 'fcAlertLine';
const BELL = 'M4.5 11V7.5A3.5 3.5 0 0 1 11.5 7.5V11L12.8 12.3H3.2ZM6.8 13.8A1.3 1.3 0 0 0 9.2 13.8M8 2.6V4';
const CHECK = 'M3.5 8.5L6.5 11.5L12.5 4.5';
const SLASH = 'M3 3L13 13';
const BELL_SIZE = 18;
// The bell in the legend of an indicator: a 12×12 path
const LEGEND_BELL = 'M3 8.5V5.5A3 3 0 0 1 9 5.5V8.5L10 9.6H2ZM5 10.9A1 1 0 0 0 7 10.9M6 1.4V2.4';
/** Drawing tools an alert can be set on (the keys of FIGURES in alert-rules.js). */
export const RULE_TOOLS = ['segment', 'rayLine', 'straightLine', 'horizontalStraightLine', 'priceLine', 'horizontalRayLine', 'horizontalSegment', 'parallelStraightLine', 'priceChannelLine', 'rect',
  // features/trendtools.js and features/pitchforks.js
  'infoLine', 'trendAngle', 'crossLine', 'flatChannel', 'disjointChannel', 'pitchfork', 'schiffPitchfork', 'modSchiffPitchfork', 'insidePitchfork'];
/** Drawing tools with the bell shown dimmed: an alert cannot follow them yet (the Fibonacci channel of features/fibchannel.js and the tools listed below). */
export const NO_RULE_TOOLS = ['fibChannel',
  // features/trendtools.js and features/pitchforks.js: a filled arrow, a band that moves with the bars, rays
  'arrowMarker', 'regressionTrend', 'pitchfan',
  // shapes, freehand and cycles of features/draw-shapes.js and features/draw-patterns.js
  'ellipse', 'rotatedRect', 'arcLine', 'curveLine', 'doubleCurve', 'polyline', 'pathLine', 'highlighter', 'cypherPattern', 'elliottDoubleCombo', 'elliottTripleCombo', 'cyclicLines', 'timeCycles', 'sineLine',
  // Fibonacci and Gann tools of features/fibtools.js and features/gann.js: many lines, arcs and fans — no one line to cross
  'fibTimeZone', 'fibTrendTime', 'fibSpeedFan', 'fibSpeedArcs', 'fibCircles', 'fibSpiral', 'fibWedge', 'gannBox', 'gannSquareFixed', 'gannSquare', 'gannFan',
  // Notes and marks (features/notes.js) and forecast tools (features/forecast.js): not a line to cross; listed
  // by name so that the bell does not pull those packs in
  'noteCard', 'anchoredNote', 'anchoredText', 'callout', 'commentBubble', 'priceTag', 'priceNote', 'signpost', 'pinMark', 'flagMark', 'arrowMarkUp', 'arrowMarkDown', 'arrowMarkLeft', 'arrowMarkRight', 'iconMark', 'emojiMark', 'tableNote', 'anchoredTable',
  'anchoredVwap', 'anchoredProfile', 'forecastLine', 'barsPattern', 'ghostFeed', 'sectorTool', 'datePriceRange'];
/** Is the figure of a rule this very drawing: the same tool at the same points. */
export const sameFigure = (fig, drawing) => Boolean(fig && drawing && fig.n === drawing.n && Array.isArray(fig.p) && Array.isArray(drawing.p) && fig.p.length <= drawing.p.length && fig.p.every((pt, i) => Array.isArray(pt) && pt[0] === (drawing.p[i]?.[0] ?? null) && pt[1] === (drawing.p[i]?.[1] ?? null)));
/** What the host said about alerts by a rule for a symbol: { ok, intervals, max, used, test }. */
export function cleanCaps(v) {
  if (!v || typeof v !== 'object' || v.supported === false || !Array.isArray(v.intervals)) return { ok: false, intervals: [], max: 0, used: 0, test: false, scripts: { langs: [], max: 0, used: 0 } };
  // scripts — alerts on the user's own scripts: the languages the host can count, how many there may be
  const sc = v.scripts && typeof v.scripts === 'object' ? v.scripts : {};
  const scripts = { langs: (Array.isArray(sc.langs) ? sc.langs : []).filter((x) => typeof x === 'string').slice(0, 8), max: Number(sc.max) || 0, used: Number(sc.used) || 0 };
  return { ok: true, intervals: v.intervals.filter((x) => typeof x === 'string').slice(0, 40), max: Number(v.max) || 0, used: Number(v.used) || 0, test: Boolean(v.test), scripts };
}

/** Where this browser keeps the choice "delete new alerts after they trigger". */
export const AUTO_DELETE_KEY = 'fc-alert-autodelete';

/** Whether new alerts are deleted after they trigger: the choice of this browser, on when nothing was chosen. */
export function autoDeletePref(store = globalThis.localStorage) {
  try {
    return store?.getItem(AUTO_DELETE_KEY) !== '0';
  } catch {
    return true;
  }
}
export function setAutoDeletePref(on, store = globalThis.localStorage) {
  try {
    store?.setItem(AUTO_DELETE_KEY, on ? '1' : '0');
  } catch {
    // a closed storage: the choice lives until the page is closed
  }
}

/** A note is one short line of plain text. */
export const cleanNote = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, ALERT_LIMITS.note);

/**
 * An alert as the module keeps it, from whatever the provider or the storage
 * gave: { id, ref, price, direction, note, on, fired } — or null for junk.
 */
export function cleanAlert(raw, ref = '') {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).slice(0, 64) : '';
  const price = Number(raw.price);
  if (!id || !Number.isFinite(price) || !(price > 0)) return null;
  const fired = Number(raw.fired);
  return {
    id,
    ref: typeof raw.ref === 'string' && raw.ref ? raw.ref : ref,
    price,
    direction: raw.direction === 'down' ? 'down' : 'up',
    note: cleanNote(raw.note),
    on: raw.on !== false,
    fired: Number.isFinite(fired) && fired > 0 ? fired : null,
    ...(cleanSound(raw.snd) ? { snd: cleanSound(raw.snd) } : {}),
    ...(raw.autoDelete === true ? { autoDelete: true } : {}),
  };
}

/** Normalizer of state.x.alerts: local alerts, bounded; long-triggered ones are dropped. */
export function normStore(raw, h, now = Date.now()) {
  const list = [];
  const perRef = new Map();
  const ids = new Set();
  for (const x of Array.isArray(raw?.list) ? raw.list : []) {
    const a = cleanAlert(x);
    if (!a || !h.okRef(a.ref) || ids.has(a.id) || !/^[a-z0-9]{1,24}$/i.test(a.id)) continue;
    if (a.fired && now - a.fired > ALERT_LIMITS.firedKeepMs) continue;
    const n = perRef.get(a.ref) || 0;
    if (n >= ALERT_LIMITS.perRef || list.length >= ALERT_LIMITS.total) continue;
    perRef.set(a.ref, n + 1);
    ids.add(a.id);
    const out = { id: a.id, ref: a.ref, price: a.price, direction: a.direction };
    if (a.note) out.note = a.note;
    if (!a.on) out.on = false;
    if (a.fired) out.fired = a.fired;
    if (a.snd) out.snd = a.snd;
    if (a.autoDelete) out.autoDelete = true;
    list.push(out);
  }
  return list.length ? { list } : undefined;
}

/** The side the price comes from: the level above the last price waits for a rise. */
export const directionOf = (price, last) => (Number(price) >= Number(last) ? 'up' : 'down');

/** Whether the price has reached the level of an active alert. */
export const crossed = (a, price) => Boolean(a && a.on && !a.fired && Number.isFinite(price) && (a.direction === 'up' ? price >= a.price : price <= a.price));

/** A price as the axis shows it. */
export const roundPrice = (value, precision = 2) => Number(Number(value).toFixed(Math.max(0, Math.min(10, precision))));

/** The alert whose line is within `tol` pixels of `y`; yOf(price) gives the pixel of a price (or null). */
export function nearestAlert(list, y, yOf, tol = 8) {
  let best = null;
  let dist = tol;
  for (const a of list || []) {
    const py = yOf(a.price);
    if (typeof py !== 'number' || !Number.isFinite(py)) continue;
    const d = Math.abs(py - y);
    if (d <= dist) {
      best = a;
      dist = d;
    }
  }
  return best;
}

/**
 * What the alerts of a chart tell the common board of labels: the price, the
 * size of the bell and the weight. By the convention of the board lines the
 * user set by hand weigh 1000 and stay put, data labels (0–100) step aside;
 * a triggered alert is history — 100. Alert number `i` may stand at `value`
 * instead of its stored price (the line is being dragged).
 */
export const boardItems = (list, i = -1, value = null) => (list || []).map((a, k) => ({ value: k === i && Number.isFinite(value) ? value : a.price, size: BELL_SIZE, weight: a.fired ? 100 : 1000 }));

/**
 * Where the bell of an alert goes along the price axis. The bells stand in
 * the column other modules use for their labels (price levels and the like);
 * when the core has a common board for such labels (ctx.labels), all of them
 * are laid out together and do not cover each other. `list` — the alerts of
 * the chart, `id` and `value` — the alert being drawn and its price right now
 * (it differs from the stored one while the line is dragged), `y` — the pixel
 * of the line. Returns the center of the bell, or null when there is no room.
 * Without a board, or if it answers something unexpected, the bell stays on
 * its line.
 */
/** The side of the "add alert" button by the price scale, px. */
export const PLUS_SIZE = 14;

/**
 * Where the "add alert" button stands in the price pane at the pointer's `y`
 * (pane pixels; `width` — of the pane): an outline square right by the price
 * scale, inside the pane, so the scale's price label stays uncovered; when a
 * bell of an alert (`bells` — their y) is within reach it steps left of the
 * bells column, so the bell can still be grabbed.
 */
export function plusSpot(width, y, bells = []) {
  const near = (bells || []).some((b) => Number.isFinite(b) && Math.abs(b - y) < BELL_SIZE);
  return { x: width - PLUS_SIZE - (near ? BELL_SIZE + 8 : 2), y: y - PLUS_SIZE / 2 };
}

export function bellSpot(board, cell, list, id, value, toPixel, height, y) {
  if (!cell || typeof board?.place !== 'function' || typeof toPixel !== 'function') return y;
  try {
    const i = (list || []).findIndex((a) => a.id === id);
    if (i < 0) return y;
    const items = boardItems(list, i, value);
    const spots = board.place(cell, items, { toPixel, min: 0, max: height, gap: 2 });
    if (!Array.isArray(spots) || spots.length !== items.length) return y;
    return spots[i] === null ? null : Number.isFinite(spots[i]) ? spots[i] : y;
  } catch {
    return y;
  }
}

/**
 * The provider used when the host gave none: alerts in the state of the
 * terminal. `read()` returns the stored list, `write(list)` stores it.
 */
export function localAlerts({ read, write, newId, now = () => Date.now() }) {
  const all = () => (read() || []).map((x) => cleanAlert(x)).filter(Boolean);
  const fail = (code) => Object.assign(new Error(code), { code });
  const put = (list) =>
    write(
      list.map((a) => {
        const out = { id: a.id, ref: a.ref, price: a.price, direction: a.direction };
        if (a.note) out.note = a.note;
        if (!a.on) out.on = false;
        if (a.fired) out.fired = a.fired;
        if (a.snd) out.snd = a.snd;
        if (a.autoDelete) out.autoDelete = true;
        return out;
      })
    );
  return {
    all,
    list: async (ref) => all().filter((a) => a.ref === ref && !(a.fired && now() - a.fired > ALERT_LIMITS.firedKeepMs)),
    async create({ ref, price, direction, note, snd, autoDelete }) {
      const list = all();
      if (list.length >= ALERT_LIMITS.total || list.filter((a) => a.ref === ref).length >= ALERT_LIMITS.perRef) throw fail('limit');
      const a = cleanAlert({ id: newId(), ref, price, direction, note, snd, autoDelete });
      if (!a) throw fail('price');
      put([...list, a]);
      return a;
    },
    async update(id, patch = {}) {
      const list = all();
      const a = list.find((x) => x.id === String(id));
      if (!a) throw fail('gone');
      if (patch.price !== undefined && Number(patch.price) > 0) a.price = Number(patch.price);
      if (patch.direction === 'up' || patch.direction === 'down') a.direction = patch.direction;
      if (patch.note !== undefined) a.note = cleanNote(patch.note);
      if (patch.on !== undefined) a.on = Boolean(patch.on);
      if (patch.fired !== undefined) a.fired = patch.fired || null;
      if (patch.snd !== undefined) {
        if (cleanSound(patch.snd)) a.snd = cleanSound(patch.snd);
        else delete a.snd;
      }
      if (patch.autoDelete === true) a.autoDelete = true;
      else if (patch.autoDelete === false) delete a.autoDelete;
      put(list);
      return a;
    },
    async remove(id) {
      put(all().filter((a) => a.id !== String(id)));
    },
  };
}

export default {
  name: 'alerts',
  order: 420,
  strings,
  state: { norm: (raw, h) => normStore(raw, h) },
  css: `
.fc-alerts-b { position: relative; }
.fc-alerts-b[aria-disabled="true"] { opacity: .4; }
.fc-alerts-n { position: absolute; top: 1px; right: 0; min-width: 14px; padding: 0 3px; border-radius: 7px; background: var(--fc-accent); color: var(--fc-bg); font-size: 10px; font-style: normal; font-weight: 700; line-height: 14px; text-align: center; }
.fc-alerts-n[hidden] { display: none; }
.fc-pop.fc-alerts-pop { width: 340px; gap: 6px; padding: 10px; }
.fc-alerts-h { display: flex; align-items: baseline; gap: 6px; }
.fc-alerts-h b { font-weight: 700; }
.fc-alerts-h span { color: var(--fc-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fc-alerts-new { display: grid; grid-template-columns: 110px 1fr; gap: 6px; }
.fc-alerts-new .fc-in { margin: 0; min-width: 0; }
.fc-alerts-auto { grid-column: 1 / -1; display: flex; align-items: center; gap: 6px; color: var(--fc-muted); cursor: pointer; }
.fc-alerts-auto input { margin: 0; accent-color: var(--fc-accent); }
.fc-alerts-add { grid-column: 1 / -1; justify-content: center; border-color: var(--fc-accent); background: var(--fc-accent); color: var(--fc-bg); font-weight: 600; }
.fc-alerts-add:hover { background: var(--fc-accent); filter: brightness(1.1); }
.fc-alerts-msg { margin: 0; color: var(--fc-muted); }
.fc-alerts-link { color: var(--fc-accent); text-decoration: none; font-weight: 600; }
.fc-alerts-link:hover { text-decoration: underline; }
.fc-app .fc-alerts-ask { padding: 0; border: 0; background: none; color: var(--fc-accent); }
.fc-alerts-list { display: flex; flex-direction: column; min-height: 0; overflow-y: auto; }
.fc-alerts-row { display: flex; align-items: center; gap: 6px; padding: 3px 0 3px 2px; border-top: 1px solid var(--fc-line); }
.fc-alerts-row > svg { flex: none; color: var(--fc-accent); }
.fc-alerts-row.fc-alerts-idle > svg, .fc-alerts-row.fc-alerts-idle b { color: var(--fc-muted); }
.fc-alerts-row i { flex: none; color: var(--fc-muted); font-style: normal; }
.fc-alerts-row b { flex: none; font-weight: 700; font-variant-numeric: tabular-nums; }
.fc-alerts-row span { flex: 1 1 auto; min-width: 0; color: var(--fc-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fc-alerts-row .fc-ib { width: 28px; min-height: 28px; }
.fc-alerts-more { grid-column: 1 / -1; justify-content: center; }
.fc-alerts-tip { margin: 0; color: var(--fc-muted); font-size: 12px; }
.fc-alerts-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; color: var(--fc-muted); }
.fc-alerts-foot[hidden] { display: none; }
.fc-alerts-snd { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; width: 100%; }
.fc-alerts-snd > span:first-child { flex: 0 0 100%; }
.fc-alerts-snd .fc-in { margin: 0; width: auto; min-width: 0; flex: 1 1 auto; }
.fc-alerts-vol { flex: 0 1 90px; min-width: 50px; accent-color: var(--fc-accent); }
.fc-alerts-plus { position: absolute; z-index: 5; display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 14px; height: 14px; padding: 0; border: 1px solid var(--fc-accent); border-radius: 3px; background: var(--fc-bg); color: var(--fc-accent); }
.fc-alerts-plus[hidden] { display: none; }
.fc-alerts-plus svg { width: 10px; height: 10px; stroke-width: 2; }
.fc-alerts-toast { position: absolute; z-index: 45; left: 50%; bottom: 52px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; max-width: min(420px, calc(100% - 24px)); padding: 8px 12px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: var(--fc-bg); color: var(--fc-text); box-shadow: 0 8px 24px rgba(0, 0, 0, .35); }
.fc-alerts-toast[hidden] { display: none; }
.fc-alerts-toast svg { flex: none; color: var(--fc-accent); }
.fc-alerts-toast.fc-alerts-err svg { color: var(--fc-down); }
@media (max-width: 640px) {
  .fc-pop.fc-alerts-pop { width: calc(100% - 12px); }
  .fc-alerts-new { grid-template-columns: 96px 1fr; }
}`,
  setup(ctx) {
    const { T, ui, K } = ctx;
    const cfg = ctx.config || {};
    const host = ctx.provider('alerts');
    const hosted = Boolean(host && typeof host.list === 'function');
    const local = localAlerts({
      read: () => ctx.store.get()?.list || [],
      write: (list) => ctx.store.set(list.length ? { list } : undefined),
      newId: () => ctx.C.newId(),
    });
    const api = hosted ? host : local;

    const ICON = {
      bell: ui.icon('<path d="M6 13.5V9a4 4 0 018 0v4.5l1.5 1.5h-11z"/><path d="M8.5 17a1.5 1.5 0 003 0"/><path d="M10 3.5V5"/>'),
      off: ui.icon('<path d="M6 13.5V9a4 4 0 018 0v4.5l1.5 1.5h-11z"/><path d="M8.5 17a1.5 1.5 0 003 0"/><path d="M4 4l12 12"/>'),
      done: ui.icon('<path d="M4.5 10.5l3.5 3.5 7.5-8"/>'),
      note: ui.icon('<path d="M4 16l3-1 8-8-2-2-8 8z"/><path d="M12 6l2 2"/>'),
      pause: ui.icon('<path d="M7.5 5v10M12.5 5v10"/>'),
      play: ui.icon('<path d="M7 5l8 5-8 5z"/>'),
      sound: ui.icon('<path d="M4 8h3l4-3.5v11L7 12H4z"/><path d="M14 7.500a3.500 3.500 0 010 5"/>'),
      mute: ui.icon('<path d="M4 8h3l4-3.5v11L7 12H4z"/><path d="M14 8l4 4M18 8l-4 4"/>'),
    };
    // The sounds by key, in the words of the user; an alert without a sound is silent
    const SOUND_NAMES = { bell: T('Bell'), chime: T('Chime'), beep: T('Short beep'), ding: T('Ding'), alarm: T('Alarm'), drop: T('Drop'), none: T('No sound') };
    const soundName = (k) => SOUND_NAMES[cleanSound(k) || 'none'];
    const silent = (a) => !a.snd || a.snd === 'none';
    // The sound of one alert: a list to pick from, each choice is heard at once; `set(key)` keeps it
    function pickSound(anchor, a, set = (snd) => change(a, { snd })) {
      ui.openPop(anchor, 'fc-menu', (box) => {
        box.appendChild(ui.el('div', 'fc-hint', ui.esc(T('Sound of this alert'))));
        const cur = cleanSound(a.snd) || 'none';
        for (const k of SOUND_KEYS) {
          const b = ui.btn(`fc-mi${cur === k ? ' on' : ''}`, `<span>${ui.esc(SOUND_NAMES[k])}</span>`);
          b.addEventListener('click', () => {
            ui.closePop();
            playSound(k);
            if (cur !== k) set(k);
          });
          box.appendChild(b);
        }
      });
    }

    // ref → { list, can, at, loading }: what is known about the alerts of a symbol
    const known = new Map();
    const entryOf = (ref) => {
      if (!known.has(ref)) known.set(ref, { list: [], rules: [], can: { ok: true }, caps: cleanCaps(null), at: 0, loading: null });
      return known.get(ref);
    };
    const listOf = (ref) => known.get(ref)?.list || [];
    const findAlert = (id) => {
      for (const e of known.values()) {
        const a = e.list.find((x) => x.id === id);
        if (a) return a;
      }
      return null;
    };
    // cell → { plus, price, drag }: what the module keeps per live chart
    const live = new WeakMap();
    const slot = (cell) => {
      if (!live.has(cell)) live.set(cell, { plus: null, price: null, drag: 0 });
      return live.get(cell);
    };

    const lastPrice = (cell) => {
      const bar = cell?.raw?.[cell.raw.length - 1];
      return bar && Number.isFinite(bar.close) ? bar.close : null;
    };
    // The moment a chart is held at by a bar replay (ms), or null when it is live: its last candle
    // is then a past price, and what triggered after that moment is the future (docs/FEATURES.md)
    const heldAt = (cell) => (cell ? ctx.pipe('replay:until', null, cell) : null);
    let held = false;
    const precisionOf = (cell) => {
      const p = cell?.chart.getSymbol?.()?.pricePrecision;
      return Number.isInteger(p) ? p : ctx.C.precisionOf(lastPrice(cell));
    };
    const fmt = (price, cell) => Number(price).toFixed(precisionOf(cell));
    const symOf = (cell) => cell?.info?.sym || cell?.st.ref || '';

    // ---------------------------------------------------------------- messages
    const toastBox = ui.el('div', 'fc-alerts-toast');
    toastBox.hidden = true;
    toastBox.setAttribute('role', 'status');
    ctx.root.appendChild(toastBox);
    let toastTimer = 0;
    function toast(text, { err = false, ms = 4000 } = {}) {
      clearTimeout(toastTimer);
      toastBox.className = `fc-alerts-toast${err ? ' fc-alerts-err' : ''}`;
      toastBox.innerHTML = `${ICON.bell}<span>${ui.esc(text)}</span>`;
      toastBox.hidden = false;
      toastTimer = setTimeout(() => (toastBox.hidden = true), ms);
      toastTimer?.unref?.();
    }
    const failText = (e, fallback) => (typeof e?.text === 'string' && e.text ? e.text.slice(0, 200) : e?.code === 'limit' ? T('Too many alerts') : fallback);

    // ---------------------------------------------------------------- lines on the chart
    // chart → cell: the engine's drawing callbacks know only the chart
    const cellOf = new WeakMap();
    const spotOf = (chart, overlay, yAxis, height, y) => {
      const cell = cellOf.get(chart);
      return bellSpot(ctx.labels, cell, cell ? listOf(cell.st.ref) : [], overlay.extendData?.id, overlay.points[0]?.value, typeof yAxis?.convertToPixel === 'function' ? (v) => yAxis.convertToPixel(v) : null, height, y);
    };
    // Labels of other modules are placed when their own layer is painted — the
    // engine does not repaint it when only overlays change. So the board is
    // told where the bells are as soon as the lines are (re)built, and the
    // chart is repainted once: the neighbours step aside right away, not on
    // the next candle.
    const repainting = new WeakSet();
    const later = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0)?.unref?.();
    const repaint = (cell) => {
      if (repainting.has(cell)) return;
      repainting.add(cell);
      later(() => {
        repainting.delete(cell);
        if (ctx.cells().includes(cell)) cell.chart.resize?.();
      });
    };
    const onBoard = (cell, list) => {
      const board = ctx.labels;
      if (typeof board?.place !== 'function') return;
      try {
        const pane = cell.chart.getSize?.('candle_pane', 'main');
        const toPixel = (v) => [].concat(cell.chart.convertToPixel?.([{ value: v }], { paneId: 'candle_pane' }) || [])[0]?.y;
        if (list.length && pane) board.place(cell, boardItems(list), { toPixel, min: 0, max: pane.height, gap: 2 });
        else board.clear?.(cell);
        repaint(cell);
      } catch {
        // the board is a convenience: the lines do not depend on it
      }
    };
    K.registerOverlay({
      name: OVERLAY,
      totalStep: 2,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
        if (!coordinates.length) return [];
        const d = overlay.extendData || {};
        const y = coordinates[0].y;
        const right = bounding.width;
        const figures = [{ type: 'line', attrs: { coordinates: [{ x: 0, y }, { x: right, y }] } }];
        const at = spotOf(chart, overlay, yAxis, bounding.height, y);
        if (at === null) return figures;
        const half = BELL_SIZE / 2;
        figures.push({ type: 'rect', attrs: { x: right - BELL_SIZE - 4, y: at - half, width: BELL_SIZE, height: BELL_SIZE }, styles: { style: 'fill', color: d.bg, borderRadius: 4 } });
        figures.push({ type: 'path', attrs: { path: d.kind === 'fired' ? CHECK : BELL, x: right - BELL_SIZE - 3, y: at - half + 1, width: 16, height: 16 }, styles: { style: 'stroke', color: d.color, lineWidth: 1.4 } });
        if (d.kind === 'off') figures.push({ type: 'path', attrs: { path: SLASH, x: right - BELL_SIZE - 3, y: at - half + 1, width: 16, height: 16 }, styles: { style: 'stroke', color: d.color, lineWidth: 1.4 } });
        // The note stands on the row of the bell, over the line (its background hides the dashes)
        if (d.note) figures.push({ type: 'text', ignoreEvent: true, attrs: { x: right - BELL_SIZE - 6, y: at, text: d.note.length > 40 ? `${d.note.slice(0, 39)}…` : d.note, align: 'right', baseline: 'middle' }, styles: { color: d.color, size: 11, backgroundColor: d.bg, borderSize: 0, borderRadius: 3, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 } });
        return figures;
      },
      createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
        if (!coordinates.length) return [];
        const value = overlay.points[0]?.value;
        if (typeof value !== 'number') return [];
        const at = spotOf(chart, overlay, yAxis, bounding.height, coordinates[0].y);
        if (at === null) return [];
        const left = Boolean(yAxis?.isFromZero?.());
        return [{ type: 'text', attrs: { x: left ? 0 : bounding.width, y: at, text: value.toFixed(chart.getSymbol?.()?.pricePrecision ?? 2), align: left ? 'left' : 'right', baseline: 'middle' } }];
      },
    });

    const yOf = (cell) => (price) => {
      const p = [].concat(cell.chart.convertToPixel?.([{ value: price }], { paneId: 'candle_pane', absolute: true }) || [])[0];
      return typeof p?.y === 'number' ? p.y : null;
    };

    function draw(cell) {
      const s = slot(cell);
      // A line is being dragged: a redraw would drop it from under the pointer
      // (the stamp expires by itself if the engine never reports the end)
      if (s.drag && Date.now() - s.drag < 10_000) return;
      cell.chart.removeOverlay({ groupId: GROUP });
      const until = heldAt(cell);
      const list = until === null ? listOf(cell.st.ref) : listOf(cell.st.ref).filter((a) => !(a.fired && a.fired >= until));
      onBoard(cell, list);
      // The marks of the alerts by a rule (alert-rules-ui.js) live in the same group of overlays
      if (rules) guardRules(() => rules.draw(cell));
      if (!list.length) return;
      const accent = ctx.theme.color('--fc-accent', '#6c8cff');
      const muted = ctx.theme.color('--fc-muted', '#8b949e');
      // The background may be translucent on the host page: behind the bell and as the text of the price tag it must be solid
      const bg = ctx.theme.alpha(ctx.theme.bg(), 1);
      const font = ctx.theme.font;
      for (const a of list) {
        const kind = a.fired ? 'fired' : a.on ? 'on' : 'off';
        const color = kind === 'on' ? accent : muted;
        cell.chart.createOverlay({
          name: OVERLAY,
          groupId: GROUP,
          points: [{ value: a.price }],
          lock: kind === 'fired',
          extendData: { id: a.id, kind, note: a.note, color, bg },
          styles: {
            line: { color, size: 1, style: 'dashed', dashedValue: kind === 'fired' ? [2, 4] : [6, 4] },
            text: { family: font, size: 12, color: bg, backgroundColor: color, borderColor: color, borderSize: 0, borderRadius: 3, paddingLeft: 4, paddingRight: 4, paddingTop: 3, paddingBottom: 3 },
          },
          onPressedMoveStart: () => {
            s.drag = Date.now();
          },
          onPressedMoveEnd: (e) => {
            s.drag = 0;
            moved(cell, a.id, e.overlay?.points?.[0]?.value);
          },
          // Without this the engine removes the overlay on a right click; the chart menu shows the entries of the line
          onRightClick: (e) => e.preventDefault?.(),
          onDoubleClick: () => openPanel(true),
        });
      }
    }
    const drawRef = (ref) => {
      for (const cell of ctx.cells()) if (cell.st.ref === ref) draw(cell);
      syncButton();
      renderPanel();
    };

    // ---------------------------------------------------------------- data
    const cleanCan = (v) => {
      if (v === true || v === undefined || v === null || v?.ok === true) return { ok: true };
      const reason = v?.reason === 'signin' ? 'signin' : 'unsupported';
      return { ok: false, reason, text: typeof v?.text === 'string' ? v.text.slice(0, 200) : '', href: typeof v?.href === 'string' && /^(https?:\/\/|\/)/.test(v.href) ? v.href : '' };
    };
    // Re-read the alerts of a symbol (and whether one may be created) and redraw its charts
    function load(ref, force = false) {
      const e = entryOf(ref);
      if (e.loading) return e.loading;
      // A chart of an expression ('SBER/IMOEX', features/ratio.js): unless the provider says it checks
      // a value of an expression (`expressions: true`), an honest refusal, and no request
      if (isExprRef(ref) && !(hosted && host.expressions === true)) {
        e.list = [];
        e.rules = [];
        e.can = { ok: false, reason: 'unsupported', text: T('Alerts are not set on a chart of an expression yet: set them on each symbol'), href: '' };
        e.at = Date.now();
        drawRef(ref);
        return Promise.resolve(e);
      }
      if (!force && e.at && Date.now() - e.at < 5000) return Promise.resolve(e);
      e.loading = Promise.all([Promise.resolve().then(() => api.list(ref)), Promise.resolve().then(() => (hosted && typeof host.canCreate === 'function' ? host.canCreate(ref) : true)), Promise.resolve().then(() => (ruleHost ? host.rules(ref) : null)).catch(() => null)])
        .then(([rows, can, caps]) => {
          const all = Array.isArray(rows) ? rows : [];
          e.list = all.map((x) => cleanAlert(x, ref)).filter(Boolean).slice(0, 200);
          for (const a of e.list) a.ref = ref;
          // Alerts by a rule have no price: they are kept as given and cleaned by the part that knows rules
          e.rules = ruleHost ? all.filter((x) => x && typeof x === 'object' && x.rule && typeof x.rule === 'object').slice(0, 60) : [];
          e.caps = cleanCaps(caps);
          e.can = cleanCan(can);
          e.at = Date.now();
          if (e.rules.length && !rules) loadRules().then(() => drawRef(ref), () => {});
        })
        .catch(() => {
          // the provider is unreachable: keep what is drawn and try again on the next occasion
        })
        .then(() => {
          e.loading = null;
          drawRef(ref);
          return e;
        });
      return e.loading;
    }
    const refsOnScreen = () => [...new Set(ctx.cells().map((c) => c.st.ref))];
    const refreshAll = (force = true) => Promise.all(refsOnScreen().map((ref) => load(ref, force)));

    // The reason an alert cannot be created here: a message or the window with the sign-in link
    function deny(can) {
      if (can.reason === 'signin') return openPanel(true);
      toast(can.text || T('Alerts are not available for this symbol'), { err: true });
    }

    async function add(cell, rawPrice, note = '', autoDelete = autoDeletePref()) {
      if (!cell) return null;
      const ref = cell.st.ref;
      const e = await load(ref);
      if (!e.can.ok) return deny(e.can), null;
      const precision = precisionOf(cell);
      const price = roundPrice(rawPrice, precision);
      if (!Number.isFinite(price) || !(price > 0)) return toast(T('Enter a price'), { err: true }), null;
      const last = lastPrice(cell);
      if (last !== null && roundPrice(last, precision) === price) return toast(T('The price is already at this level'), { err: true }), null;
      try {
        // A new alert gets the sound this browser chose for new ones (the bell when nothing was chosen)
        // …and is deleted after it triggers if this browser chose so (on when nothing was chosen)
        const made = cleanAlert(await api.create({ ref, price, direction: directionOf(price, last ?? price), note: cleanNote(note), snd: newAlertSound(), ...(autoDelete === true ? { autoDelete: true } : {}) }), ref);
        if (!made) throw new Error('alert');
        made.ref = ref;
        e.list = [...e.list.filter((a) => a.id !== made.id), made];
        drawRef(ref);
        toast(`${T('Alert added')}: ${symOf(cell)} ${fmt(made.price, cell)}`);
        ctx.emit('alerts:create', { ...made });
        return made;
      } catch (err) {
        toast(failText(err, T('Could not save the alert')), { err: true });
        return null;
      }
    }
    async function change(a, patch, cell = null) {
      const before = { ...a };
      Object.assign(a, patch);
      drawRef(a.ref);
      try {
        const got = cleanAlert(await api.update(a.id, patch), a.ref);
        if (got) Object.assign(a, got, { ref: a.ref });
        drawRef(a.ref);
        ctx.emit('alerts:update', { ...a });
        return true;
      } catch (err) {
        Object.assign(a, before);
        if (cell) slot(cell).drag = 0;
        drawRef(a.ref);
        toast(failText(err, T('Could not save the alert')), { err: true });
        return false;
      }
    }
    async function drop(a) {
      const e = entryOf(a.ref);
      const before = e.list;
      e.list = e.list.filter((x) => x.id !== a.id);
      drawRef(a.ref);
      try {
        await api.remove(a.id);
        ctx.emit('alerts:remove', { ...a });
        return true;
      } catch (err) {
        e.list = before;
        drawRef(a.ref);
        toast(failText(err, T('Could not save the alert')), { err: true });
        return false;
      }
    }
    // The line was dragged: the new price, and the side it is now on
    function moved(cell, id, value) {
      const a = findAlert(id);
      if (!a || a.fired) return draw(cell);
      const price = roundPrice(value, precisionOf(cell));
      if (!Number.isFinite(price) || !(price > 0) || price === a.price) return draw(cell);
      // Dropped outside the price pane: over an indicator pane the engine reads
      // the value from that pane's scale (volume instead of price) — no change
      const pane = cell.chart.getSize?.('candle_pane', 'main');
      const y = yOf(cell)(price);
      if (pane && Number.isFinite(pane.height) && y !== null && !(y >= (pane.top || 0) && y <= (pane.top || 0) + pane.height)) return draw(cell);
      const last = lastPrice(cell);
      change(a, { price, direction: directionOf(price, last ?? a.price) }, cell);
    }
    const editNote = (a) => {
      const v = prompt(T('Note'), a.note || '');
      if (v !== null && cleanNote(v) !== a.note) change(a, { note: cleanNote(v) });
    };

    // ---------------------------------------------------------------- the bell button and its window
    const bell = ui.topButton({
      icon: ICON.bell,
      title: T('Alerts'),
      priority: 70,
      onClick: () => {
        const cell = ctx.active();
        const can = cell ? entryOf(cell.st.ref).can : { ok: true };
        if (!can.ok && can.reason === 'unsupported') return toast(can.text || T('Alerts are not available for this symbol'), { err: true });
        openPanel();
      },
    });
    bell.classList.add('fc-alerts-b');
    // Not a <span>: on a narrow screen the core hides the text labels (spans) of toolbar buttons
    const badge = ui.el('i', 'fc-alerts-n');
    badge.hidden = true;
    bell.appendChild(badge);
    function syncButton() {
      const cell = ctx.active();
      if (!cell) return;
      const e = entryOf(cell.st.ref);
      const n = e.list.filter((a) => !a.fired).length + e.rules.filter((a) => !a.fired && !a.ended).length;
      badge.textContent = n ? String(n) : '';
      badge.hidden = !n;
      const off = !e.can.ok && e.can.reason === 'unsupported';
      bell.setAttribute('aria-disabled', off ? 'true' : 'false');
      const title = off ? e.can.text || T('Alerts are not available for this symbol') : T('Alerts');
      bell.title = title;
      bell.setAttribute('aria-label', title);
    }

    // The window: the form is built once per symbol (a refresh of the list must
    // not take the focus from the price field), the list is filled in place
    let panel = null;
    function openPanel(keep = false) {
      if (panel && keep) return renderPanel();
      const box = ui.openPop(bell, 'fc-alerts-pop', () => {}, () => (panel = null));
      panel = box ? { box, key: '', list: null, foot: null } : null;
      renderPanel();
    }
    function renderPanel() {
      if (!panel) return;
      const cell = ctx.active();
      if (!cell) return;
      const ref = cell.st.ref;
      const e = entryOf(ref);
      const key = `${ref}|${e.can.ok ? 'ok' : `${e.can.reason}|${e.can.text}|${e.can.href}`}`;
      if (panel.key !== key) {
        panel.key = key;
        const box = panel.box;
        box.textContent = '';
        box.appendChild(ui.el('div', 'fc-alerts-h', `<b>${ui.esc(T('Alerts'))}</b><span>${ui.esc(symOf(cell))}</span>`));
        if (e.can.ok) {
          const form = ui.el('form', 'fc-alerts-new');
          const price = ui.el('input', 'fc-in');
          price.type = 'text';
          price.inputMode = 'decimal';
          price.autocomplete = 'off';
          price.placeholder = T('Price');
          price.setAttribute('aria-label', T('Price'));
          const last = lastPrice(cell);
          price.value = last !== null ? fmt(last, cell) : '';
          const note = ui.el('input', 'fc-in');
          note.type = 'text';
          note.maxLength = ALERT_LIMITS.note;
          note.placeholder = T('Note (optional)');
          note.setAttribute('aria-label', T('Note (optional)'));
          // "Delete after it triggers": the choice of this browser for every new alert — here, from the chart menu and the "+"
          const auto = ui.el('label', 'fc-alerts-auto');
          const box2 = ui.el('input');
          box2.type = 'checkbox';
          box2.checked = autoDeletePref();
          box2.addEventListener('change', () => setAutoDeletePref(box2.checked));
          auto.append(box2, ui.el('span', '', ui.esc(T('Delete after it triggers'))));
          auto.title = T('The alert fires once, sends the notification and leaves the chart');
          const submit = ui.btn('fc-tb fc-alerts-add', ui.esc(T('Add alert')));
          submit.type = 'submit';
          form.append(price, note, auto, submit);
          form.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            if (await add(cell, Number(String(price.value).replace(/\s+/g, '').replace(',', '.')), note.value)) note.value = '';
          });
          box.appendChild(form);
          // With a mouse the price is ready to be typed over; on a touch screen that would raise the keyboard over the list
          if (typeof matchMedia !== 'function' || matchMedia('(pointer: fine)').matches) price.select?.();
          if (ruleHost && e.caps.ok) {
            // Plain text, not a <span>: on a narrow screen the core hides the span labels of toolbar buttons
            const more = ui.btn('fc-tb fc-alerts-more', ui.esc(T('Alert on an indicator…')));
            more.addEventListener('click', () => openRule(cell, (r) => r.openIndicator(cell)));
            form.appendChild(more);
            box.appendChild(ui.el('p', 'fc-alerts-tip', ui.esc(T('On a drawing: select it on the chart and press the bell on its bar'))));
          }
        } else {
          box.appendChild(ui.el('p', 'fc-alerts-msg', ui.esc(e.can.text || (e.can.reason === 'signin' ? T('Sign in to set alerts and get notified') : T('Alerts are not available for this symbol')))));
          if (e.can.reason === 'signin' && e.can.href) {
            const a = ui.el('a', 'fc-alerts-link', ui.esc(T('Sign in')));
            a.href = e.can.href;
            box.appendChild(a);
          }
        }
        panel.list = box.appendChild(ui.el('div', 'fc-alerts-list'));
        panel.foot = box.appendChild(ui.el('div', 'fc-alerts-foot'));
      }
      const { list, foot } = panel;
      list.textContent = '';
      const rows = e.list.slice().sort((x, y) => Number(Boolean(x.fired)) - Number(Boolean(y.fired)) || y.price - x.price);
      for (const a of rows) {
        const kind = a.fired ? 'fired' : a.on ? 'on' : 'off';
        const row = ui.el('div', `fc-alerts-row${kind === 'on' ? '' : ' fc-alerts-idle'}`);
        const side = a.direction === 'up' ? T('above') : T('below');
        const what = kind === 'fired' ? T('Triggered') : kind === 'off' ? T('Paused') : a.direction === 'up' ? T('Price rises to the level') : T('Price falls to the level');
        const more = ui.esc([kind === 'on' ? '' : what, a.note].filter(Boolean).join(' · '));
        row.innerHTML = `${kind === 'fired' ? ICON.done : kind === 'off' ? ICON.off : ICON.bell}<i title="${ui.esc(what)}">${ui.esc(side)}</i><b>${ui.esc(fmt(a.price, cell))}</b><span title="${more}">${more}</span>`;
        if (kind !== 'fired') {
          const edit = ui.btn('fc-ib', ICON.note, T('Edit note'));
          edit.addEventListener('click', () => editNote(a));
          const sw = ui.btn('fc-ib', a.on ? ICON.pause : ICON.play, a.on ? T('Pause') : T('Resume'));
          sw.addEventListener('click', () => change(a, { on: !a.on }));
          const snd = ui.btn('fc-ib', silent(a) ? ICON.mute : ICON.sound, `${T('Sound')}: ${soundName(a.snd)}`);
          snd.addEventListener('click', () => pickSound(snd, a));
          row.append(edit, snd, sw);
        }
        const del = ui.btn('fc-ib', ui.icons.trash, T('Delete'));
        del.addEventListener('click', () => drop(a));
        row.appendChild(del);
        list.appendChild(row);
      }
      // Alerts by a rule of this symbol: their rows are built by the part that knows rules
      if (e.rules.length) {
        if (rules) guardRules(() => rules.rows(cell).forEach((row) => list.appendChild(row)));
        else loadRules().then(() => renderPanel(), () => {});
      }
      if (!rows.length && !e.rules.length && e.can.ok) list.appendChild(ui.el('p', 'fc-alerts-msg', ui.esc(T('No alerts yet. Add one here or from the chart: right click or long press.'))));
      foot.textContent = '';
      if (!hosted) {
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
          const ask = ui.btn('fc-alerts-link fc-alerts-ask', ui.esc(T('Allow browser notifications')));
          ask.addEventListener('click', () => Promise.resolve().then(() => Notification.requestPermission()).catch(() => {}).then(() => renderPanel()));
          foot.appendChild(ask);
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') foot.appendChild(ui.el('span', '', ui.esc(T('Browser notifications are on'))));
        foot.appendChild(ui.el('span', '', ui.esc(T('Alerts work while this page is open'))));
      }
      if (e.can.ok && typeof cfg.manageUrl === 'string' && /^(https?:\/\/|\/)/.test(cfg.manageUrl)) {
        const all = ui.el('a', 'fc-alerts-link', ui.esc(T('All alerts')));
        all.href = cfg.manageUrl;
        foot.appendChild(all);
      }
      // The sound of new alerts and the volume of this browser — under everything else
      if (e.can.ok || !hosted) foot.appendChild(soundRow());
      foot.hidden = !foot.children.length;
    }

    // The sound of new alerts and the volume of this browser: a list, a slider and a button to hear it
    function soundRow() {
      const row = ui.el('div', 'fc-alerts-snd');
      const pref = soundPref();
      row.appendChild(ui.el('span', '', ui.esc(T('Sound of new alerts'))));
      const sel = ui.el('select', 'fc-in');
      sel.setAttribute('aria-label', T('Sound of new alerts'));
      for (const k of SOUND_KEYS) {
        const o = ui.el('option');
        o.value = k;
        o.textContent = SOUND_NAMES[k];
        sel.appendChild(o);
      }
      sel.value = pref.k;
      const vol = ui.el('input', 'fc-alerts-vol');
      vol.type = 'range';
      vol.min = '0';
      vol.max = '100';
      vol.step = '5';
      vol.value = String(Math.round(pref.v * 100));
      vol.setAttribute('aria-label', T('Volume'));
      vol.title = T('Volume');
      const hear = ui.btn('fc-ib', ICON.play, T('Listen'));
      const keep = () => setSoundPref({ k: sel.value, v: Number(vol.value) / 100 });
      sel.addEventListener('change', () => {
        keep();
        playSound(sel.value);
        renderPanel();
      });
      vol.addEventListener('change', () => {
        keep();
        playSound(sel.value);
      });
      hear.addEventListener('click', () => playSound(sel.value, Number(vol.value) / 100));
      row.append(sel, vol, hear);
      return row;
    }

    // ---------------------------------------------------------------- alerts by a rule: an indicator, a drawing
    // The forms, the marks on the chart and the calculations load on demand
    // (alert-rules-ui.js): on the first such alert the user opens or already has
    const ruleHost = hosted && typeof host.rules === 'function';
    let rules = null;
    let rulesLoading = null;
    const guardRules = (fn) => {
      try {
        return fn();
      } catch {
        // the marks and rows of rule alerts are an addition: the price alerts must stay
        return undefined;
      }
    };
    const loadRules = () =>
      rulesLoading ||
      (rulesLoading = import('../alert-rules-ui.js').then(
        (m) => (rules = m.setupRules(ctx, { api, host, entryOf, load, toast, failText, deny, drawRef, sync, heldAt, symOf, fmt, ICON, GROUP, BELL, CHECK, SLASH, BELL_SIZE, pickSound, soundName, silent, newAlertSound, autoDeletePref, setAutoDeletePref })),
        (e) => {
          rulesLoading = null;
          throw e;
        }
      ));
    // Open a form of the rules part for a chart: what the host says about the symbol first (a guest gets the sign-in window)
    const openRule = (cell, fn) =>
      load(cell.st.ref)
        .then((e) => (e.can.ok ? loadRules().then(fn) : deny(e.can)))
        .catch(() => toast(T('Could not save the alert'), { err: true }));
    if (ruleHost) {
      // Another module asks for the form of an alert on an indicator filled with its rule (the signals of
      // an indicator: "Create an alert on the signal", features/signals.js); `ruleable` says the form exists
      ctx.filter('alerts:ruleable', () => true);
      ctx.on('alerts:rule', ({ cell, name, params, rule } = {}) => {
        if (cell && ctx.cells().includes(cell)) openRule(cell, (r) => r.openIndicator(cell, { name, calcParams: params || [] }, rule));
      });
      ctx.tools.action(RULE_TOOLS, {
        title: T('Alert on this drawing'),
        icon: ICON.bell,
        on: ({ cell, drawing }) => entryOf(cell.st.ref).rules.some((a) => a.tf === cell.st.tf && !a.fired && !a.ended && sameFigure(a.rule?.fig, drawing)),
        onClick: ({ cell, drawing }) => openRule(cell, (r) => r.openDrawing(cell, drawing)),
      });
      // Tools an alert cannot follow yet: the bell is there, dimmed, and says so instead of an error
      ctx.tools.action(NO_RULE_TOOLS, {
        title: T('No alerts on this drawing yet'),
        icon: ICON.bell,
        off: true,
        onClick: () => toast(T('No alerts on this drawing yet')),
      });
      ctx.indicators.legendButton({ id: 'alert', path: LEGEND_BELL, onClick: (cell, entry, indicator) => openRule(cell, (r) => r.openIndicator(cell, indicator)) });
      // A drawing with an alert was moved or removed: the alert follows it or goes with it
      ctx.on('drawings', (ref, change) => {
        if (known.get(ref)?.rules.some((a) => a.rule?.t === 'draw')) loadRules().then((r) => r.onDrawings(ref, change), () => {});
      });
      ctx.on('cell:indicators', (cell) => {
        if (rules && listOfRules(cell.st.ref).length) draw(cell);
      });
      ctx.on('cell:look', (cell) => {
        if (rules) guardRules(() => rules.onLook(cell));
      });
    }
    const listOfRules = (ref) => known.get(ref)?.rules || [];
    // The button and the window after the list changed without a redraw of the lines
    const sync = () => {
      syncButton();
      renderPanel();
    };

    // ---------------------------------------------------------------- the chart menu and the "+" at the axis
    ctx.filter('menu', (items, cell, point) => {
      const e = entryOf(cell.st.ref);
      const hit = nearestAlert(e.list, point.y, yOf(cell));
      if (hit) {
        const own = [];
        if (!hit.fired) {
          own.push({ title: T('Edit note'), icon: ICON.note, onClick: () => editNote(hit) });
          own.push({ title: hit.on ? T('Pause') : T('Resume'), icon: hit.on ? ICON.pause : ICON.play, onClick: () => change(hit, { on: !hit.on }) });
        }
        own.push({ title: T('Delete alert'), icon: ui.icons.trash, onClick: () => drop(hit) });
        return [...own, ...items];
      }
      if (point.price === null || !(point.price > 0) || (!e.can.ok && e.can.reason === 'unsupported')) return items;
      return [...items, { title: `${T('Alert at')} ${fmt(roundPrice(point.price, precisionOf(cell)), cell)}`, icon: ICON.bell, onClick: () => add(cell, point.price) }];
    });

    function hover(cell, ev) {
      const s = slot(cell);
      const hide = () => s.plus && (s.plus.hidden = true);
      const e = entryOf(cell.st.ref);
      if (ev.pointerType !== 'mouse' || ev.buttons || cell.tool || (!e.can.ok && e.can.reason === 'unsupported')) return hide();
      const pane = cell.chart.getSize?.('candle_pane', 'main');
      const r = cell.holder.getBoundingClientRect();
      // Whole pixels, as the engine's mouse events have them: the price then equals the crosshair label
      const x = Math.floor(ev.clientX) - r.left;
      const y = Math.floor(ev.clientY) - r.top;
      if (!pane || !(x >= pane.left && x <= pane.left + pane.width && y >= pane.top + PLUS_SIZE / 2 && y <= pane.top + pane.height - PLUS_SIZE / 2)) return hide();
      const at = [].concat(cell.chart.convertFromPixel?.([{ x: x - pane.left, y }], { paneId: 'candle_pane', absolute: true }) || [])[0];
      if (typeof at?.value !== 'number' || !(at.value > 0)) return hide();
      if (!s.plus) {
        s.plus = ui.btn('fc-alerts-plus', ui.icons.plus, T('Add alert'));
        s.plus.addEventListener('click', () => {
          s.plus.hidden = true;
          add(cell, s.price);
        });
        cell.box.appendChild(s.plus);
      }
      s.price = at.value;
      const bells = listOf(cell.st.ref).map((a) => [].concat(cell.chart.convertToPixel?.([{ value: a.price }], { paneId: 'candle_pane' }) || [])[0]?.y);
      const spot = plusSpot(pane.width, y - pane.top, bells);
      s.plus.style.left = `${Math.round(cell.holder.offsetLeft + pane.left + spot.x)}px`;
      s.plus.style.top = `${Math.round(cell.holder.offsetTop + pane.top + spot.y)}px`;
      s.plus.hidden = false;
    }

    // ---------------------------------------------------------------- local alerts: the check
    function fire(a, price, cell) {
      a.fired = Date.now();
      if (a.autoDelete) {
        // "Delete after it triggers": the message below still goes out, the line leaves the chart
        const e = entryOf(a.ref);
        e.list = e.list.filter((x) => x.id !== a.id);
        local.remove(a.id).catch(() => {});
      } else local.update(a.id, { fired: a.fired }).catch(() => {});
      drawRef(a.ref);
      const shown = cell || ctx.cells().find((c) => c.st.ref === a.ref) || null;
      const sym = shown ? symOf(shown) : a.ref;
      const level = shown ? fmt(a.price, shown) : String(a.price);
      const text = `${sym}: ${a.direction === 'up' ? T('the price rose to') : T('the price fell to')} ${level}${a.note ? ` · ${a.note}` : ''}`;
      toast(text, { ms: 15000 });
      playSound(a.snd).catch(() => {});
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(T('Price alert'), { body: text, tag: `fc-alert-${a.id}` });
      } catch {
        // some browsers allow notifications only from a service worker: the message in the chart stays
      }
      ctx.emit('alerts:fire', { ...a }, price);
    }
    function checkLocal(ref, price, cell = null) {
      // A replayed candle is not the market: it must not trigger anything
      if (hosted || !Number.isFinite(price) || heldAt(cell) !== null) return;
      for (const a of listOf(ref)) if (crossed(a, price)) fire(a, price, cell);
    }
    // Symbols that have active local alerts but no chart on screen (or the page
    // is in the background and the charts are not refreshed): ask the datafeed
    let busy = false;
    async function pollLocal() {
      if (hosted || busy) return;
      busy = true;
      try {
        const refs = [...new Set(local.all().filter((a) => a.on && !a.fired).map((a) => a.ref))].slice(0, 12);
        for (const ref of refs) {
          const shown = ctx.cells().find((c) => c.st.ref === ref);
          // A chart held at a past moment does not follow the market: the symbol is checked as if it had no chart
          const cell = shown && heldAt(shown) === null ? shown : null;
          if (cell && typeof document !== 'undefined' && !document.hidden) continue;
          const e = entryOf(ref);
          if (!e.at) await load(ref, true);
          const info = cell?.info || (await ctx.symbolInfo(ref));
          if (!info) continue;
          const tf = cell?.st.tf || info.tf || info.tfs?.[0] || '1d';
          const got = await ctx.fetchBars(ref, tf, { limit: 2 }).catch(() => null);
          const bar = got?.bars?.[got.bars.length - 1];
          if (bar) checkLocal(ref, bar.close, cell || null);
        }
      } finally {
        busy = false;
      }
    }

    // ---------------------------------------------------------------- wiring
    ctx.on('cell:create', (cell) => {
      cellOf.set(cell.chart, cell);
      const onMove = (ev) => hover(cell, ev);
      const onLeave = () => {
        const s = slot(cell);
        if (s.plus) s.plus.hidden = true;
      };
      cell.holder.addEventListener('pointermove', onMove);
      cell.box.addEventListener('pointerleave', onLeave);
    });
    // Another symbol is loading: the lines of the previous one must not stay over it
    ctx.on('cell:load', (cell) => {
      slot(cell).drag = 0;
      onBoard(cell, []);
      cell.chart.removeOverlay({ groupId: GROUP });
      if (slot(cell).plus) slot(cell).plus.hidden = true;
    });
    ctx.on('cell:ready', (cell) => {
      draw(cell);
      load(cell.st.ref).then(() => checkLocal(cell.st.ref, lastPrice(cell), cell));
    });
    ctx.on('cell:data', (cell, { phase }) => {
      if (phase === 'tick') checkLocal(cell.st.ref, lastPrice(cell), cell);
    });
    ctx.on('sync', () => {
      syncButton();
      renderPanel();
    });
    ctx.on('theme', () => ctx.cells().forEach(draw));
    // A replay started or ended (the event of the replay module, when there is one): the lines that may show changed
    ctx.on('replay:change', (now) => {
      if (now?.on !== held) ctx.cells().forEach(draw);
      held = Boolean(now?.on);
    });
    ctx.on('state:load', () => {
      if (hosted) return;
      for (const e of known.values()) e.at = 0;
      refreshAll(true);
    });
    const onVisible = () => {
      if (typeof document !== 'undefined' && !document.hidden && hosted) for (const ref of refsOnScreen()) if (Date.now() - entryOf(ref).at > 20_000) load(ref, true);
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    const timers = [];
    if (!hosted) timers.push(setInterval(() => pollLocal().catch(() => {}), Math.max(5000, Number(cfg.poll) || 30_000)));
    else if (Number(cfg.refresh) > 0) timers.push(setInterval(() => (typeof document !== 'undefined' && document.hidden ? null : refreshAll(true)), Math.max(10_000, Number(cfg.refresh))));
    for (const t of timers) t.unref?.();
    ctx.on('destroy', () => {
      timers.forEach(clearInterval);
      clearTimeout(toastTimer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    });

    ctx.expose({
      alerts: {
        /** Alerts of a symbol the module knows (the active chart by default). */
        list: (ref = ctx.active()?.st.ref) => listOf(ref).map((a) => ({ ...a })),
        /** Create an alert on the active chart, or on the chart of `ref` if it is on screen. */
        // autoDelete: true / false; left out — the choice of this browser, as in the window
        create: ({ ref, price, note, autoDelete } = {}) => add((ref && ctx.cells().find((c) => c.st.ref === ref)) || ctx.active(), price, note, typeof autoDelete === 'boolean' ? autoDelete : autoDeletePref()),
        remove: (id) => {
          const a = findAlert(String(id));
          return a ? drop(a) : Promise.resolve(false);
        },
        /** Re-read the alerts of the charts on screen from the provider. */
        refresh: () => refreshAll(true),
        open: () => openPanel(true),
        /** Alerts by a rule of a symbol, as the provider gave them (the active chart by default). */
        rules: (ref = ctx.active()?.st.ref) => listOfRules(ref).map((a) => ({ ...a })),
        /** The form of an alert on an indicator of the active chart; resolves once it is open. */
        openRule: () => (ctx.active() ? openRule(ctx.active(), (r) => r.openIndicator(ctx.active())) : Promise.resolve()),
      },
    });
  },
};
