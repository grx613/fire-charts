// Fire Charts — paper trading: a practice account with no real money. Orders
// at market, limit and stop orders, a stop loss and a take profit on a
// position; "Buy" and "Sell" on the chart, lines of orders and positions that
// can be dragged, arrows of the fills and a panel under the charts with the
// positions, the orders, the history and the figures of the account.
//
// The module keeps nothing but its panel in the state: the account lives with
// the host, which also fills the orders (the module never decides that an
// order is filled). The host gives the provider `paper` (docs/API.md, "Paper
// trading"):
//
//   get(ref, last)          → { me, test, rules, symbol, account, positions, orders, fills, marks, trades, stats, login? }
//   setup({ ccy, start, fee }), fee(percent), place({ ref, side, type, qty, price, tp, sl, last }),
//   update(id, patch), cancel(id), brackets(ref, { tp, sl }), close(ref, last)
//                           → a promise; a refusal is an Error with `text` — a phrase to show as is
//   subscribe(fn)           — optional: the host calls fn() when it learns that an order was filled
//
// `last` is the close of the last candle on the chart: a host without live
// prices (a test server) may use it as the price. The module is loaded on
// demand (lazy.js).
//
// During a bar replay the host's account steps aside and the panel, the
// buttons and the lines work with a separate account "on history": the
// browser fills its orders on the bars the replay shows, by the rules of the
// strategy tester (paper-sim.js), and nothing of it reaches the host — it
// does not mix with the real paper account in money, orders or messages. The
// account (currency, money, commission, results of the sessions) lives in the
// module's slice of the state; a session lives while the replay does, and a
// step back drops the trades made after the new moment.
import strings from './paper.i18n.js';
import { SIM_RULES, checkBrackets, checkOrder, newSession, normHist, recordBar, record, resumeAt, rewind, sessionResult, simView, startState } from '../paper-sim.js';
import { barEnd, realOf } from './replay.js';

export const PAPER_NAME = 'FC_PAPER';
export const PAPER_VIEWS = Object.freeze(['positions', 'orders', 'history', 'stats']);
const GROUP = 'fc-paper';
const OVERLAY = 'fcPaperLine';
const REFRESH_MS = 10_000;
// Pixels from the top of the price pane taken by the candle legend: a line label is not drawn above it
const LABEL_TOP = 46;

/** A dragged price snapped to the price step of the symbol (`tick`), or to `precision` digits without one. */
export function snapPrice(price, tick, precision) {
  if (!(price > 0)) return null;
  if (tick > 0) {
    const digits = Math.max(0, Math.min(10, Math.ceil(-Math.log10(tick) - 1e-9)));
    return Number((Math.round(price / tick) * tick).toFixed(digits));
  }
  return Number(price.toFixed(Number.isInteger(precision) ? Math.max(0, Math.min(10, precision)) : 6));
}

/**
 * The module's slice of the state: { on, open, view, btns?, hist? } — `on` once the
 * user has opened the account panel; `btns: false` — "Buy" and "Sell" are hidden
 * from the charts (the chart menu brings them back; shown when absent); `hist` —
 * the account on history (paper-sim.js, normHist).
 */
export function normPaper(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const on = raw.on === true;
  const open = raw.open === true;
  if (!on && !open) return undefined;
  const out = { on: true, open, view: PAPER_VIEWS.includes(raw.view) ? raw.view : 'positions' };
  if (raw.btns === false) out.btns = false;
  const hist = normHist(raw.hist);
  if (hist) out.hist = hist;
  return out;
}

/**
 * The bars of a chart the history account reads, with their real start and end
 * (`s`, `t`): the complete ones only, none ending after `until`. Bars of days
 * and longer carry the exchange date: their real moments come from its zone
 * (`tz`), as in the replay. A bar is complete when its period is over or the
 * next one has opened; the last one ends no later than `until`.
 */
export function realBars(shown, tf, tz, until) {
  const out = [];
  for (let i = 0; i < shown.length; i++) {
    const b = shown[i];
    const end = Math.min(barEnd(b.timestamp, tf), i + 1 < shown.length ? shown[i + 1].timestamp : Infinity);
    const t = Math.min(realOf(end, tf, tz), until);
    const s = realOf(b.timestamp, tf, tz);
    if (!(t <= until) || s > t) break;
    out.push({ s, t, ts: b.timestamp, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
}

/** The bar a moment belongs to: the last one that opened no later than `at` (-1 — before the first). */
export function barAt(bars, at) {
  let lo = 0;
  let hi = (bars?.length || 0) - 1;
  let out = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].timestamp <= at) {
      out = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return out;
}

/**
 * Lines of one symbol on its chart: open orders (draggable — the price),
 * the position (its average price, fixed) and its stop loss and take profit
 * (draggable). [{ id, kind: 'order' | 'pos' | 'sl' | 'tp', price, side, drag, … }]
 */
export function linesOf(snap, ref) {
  if (!snap || !ref) return [];
  const out = [];
  for (const o of snap.orders || []) {
    if (o.ref !== ref) continue;
    if (o.price > 0) out.push({ id: `o:${o.id}`, kind: 'order', order: o.id, price: o.price, side: o.side, type: o.type, qty: o.qty, drag: true });
    if (o.sl > 0) out.push({ id: `os:${o.id}`, kind: 'osl', order: o.id, price: o.sl, side: o.side, drag: true });
    if (o.tp > 0) out.push({ id: `ot:${o.id}`, kind: 'otp', order: o.id, price: o.tp, side: o.side, drag: true });
  }
  const p = (snap.positions || []).find((x) => x.ref === ref);
  if (p) {
    out.push({ id: 'p', kind: 'pos', price: p.avg, qty: p.qty, pnl: p.pnl, ccy: p.ccy, drag: false });
    if (p.sl > 0) out.push({ id: 'sl', kind: 'sl', price: p.sl, qty: p.qty, drag: true });
    if (p.tp > 0) out.push({ id: 'tp', kind: 'tp', price: p.tp, qty: p.qty, drag: true });
  }
  return out;
}

/** The type of an order put from a price on the chart: below the market a buy is a limit order, above — a stop; a sell the other way round. */
export const typeAt = (side, price, last) => (!(last > 0) ? 'limit' : side === 'buy' ? (price <= last ? 'limit' : 'stop') : price >= last ? 'limit' : 'stop');

/** The arrows of the fills that are shown: before the replay moment (exclusive) when the chart is held, all of them otherwise. */
export const shownMarks = (marks, until) => (Array.isArray(marks) ? (until === null || until === undefined ? marks : marks.filter((m) => m.at < until)) : []);

const fmtNum = (lang, v, digits) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const d = Number.isInteger(digits) ? digits : Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 2 : 6;
  try {
    return new Intl.NumberFormat(lang, { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d }).format(v);
  } catch {
    return v.toFixed(d);
  }
};
const SIGN = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
const CCY = { RUB: '\u20bd', USD: '$', EUR: '€' };

const CSS = `
.fc-paper .fc-panel-h { gap: 4px; padding-left: 10px; }
.fc-paper .fc-panel-h > b { flex: 0 1 auto; min-width: 0; }
.fc-paper .fc-panel-h > [hidden] { display: none; }
.fc-paper-sum { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fc-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.fc-paper-tabs { display: flex; gap: 1px; flex: none; margin-left: 6px; }
.fc-paper-fill { flex: 1 1 auto; }
.fc-paper .fc-panel-b { display: flex; flex-direction: column; overflow: hidden; }
.fc-paper-b { flex: 1 1 auto; min-height: 0; overflow: auto; }
.fc-paper-msg { margin: auto; padding: 14px 16px; max-width: 560px; color: var(--fc-muted); text-align: center; line-height: 1.5; }
.fc-paper-msg b { display: block; margin-bottom: 4px; color: var(--fc-text); font-weight: 600; }
.fc-paper-msg a { color: var(--fc-accent); }
.fc-app .fc-paper-btn { min-height: 28px; padding: 3px 10px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: none; color: var(--fc-text); white-space: nowrap; }
.fc-paper-btn:hover { background: color-mix(in srgb, var(--fc-text) 8%, transparent); }
.fc-app .fc-paper-btn.main { border-color: var(--fc-accent); color: var(--fc-accent); font-weight: 600; }
.fc-app .fc-paper-btn.buy { border-color: var(--fc-up); color: var(--fc-up); font-weight: 600; }
.fc-app .fc-paper-btn.sell { border-color: var(--fc-down); color: var(--fc-down); font-weight: 600; }
.fc-app .fc-paper-btn.buy.on { background: var(--fc-up); color: var(--fc-bg); }
.fc-app .fc-paper-btn.sell.on { background: var(--fc-down); color: var(--fc-bg); }
.fc-paper-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.fc-paper-table th { position: sticky; top: 0; z-index: 1; padding: 6px 8px; background: var(--fc-bg); color: var(--fc-muted); font-size: 11px; font-weight: 600; text-align: right; white-space: nowrap; box-shadow: inset 0 -1px 0 var(--fc-line); }
.fc-paper-table td { padding: 5px 8px; border-bottom: 1px solid color-mix(in srgb, var(--fc-line) 60%, transparent); text-align: right; white-space: nowrap; }
.fc-paper-table th:first-child, .fc-paper-table td:first-child { text-align: left; }
.fc-paper-table td small { display: block; color: var(--fc-muted); font-size: 11px; }
.fc-paper-table td button { margin-left: 4px; }
.fc-paper-sym { color: var(--fc-text); cursor: pointer; text-decoration: underline dotted; text-underline-offset: 3px; background: none; border: 0; padding: 0; font: inherit; }
.fc-paper-up { color: var(--fc-up); }
.fc-paper-down { color: var(--fc-down); }
.fc-paper-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); margin: 8px 12px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); overflow: hidden; }
.fc-paper-cell { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 7px 10px; box-shadow: 1px 0 0 var(--fc-line), 0 1px 0 var(--fc-line); }
.fc-paper-cell span { color: var(--fc-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-paper-cell b { font-size: 15px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.fc-paper-past { margin: 4px 12px 10px; }
.fc-paper-past .fc-hint { margin: 6px 0; }
.fc-paper-foot { flex: none; padding: 5px 12px 6px; border-top: 1px solid var(--fc-line); color: var(--fc-muted); font-size: 11px; line-height: 1.45; }
.fc-paper-form { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; align-items: center; max-width: 420px; margin: 10px auto; padding: 0 12px; }
.fc-paper-form label { color: var(--fc-muted); font-size: 12px; }
.fc-paper-form .fc-ip, .fc-paper-form select { width: 100%; min-width: 0; }
.fc-paper-form .fc-paper-row { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; }
.fc-paper-pop { width: 280px; padding: 8px; }
.fc-paper-pop .fc-paper-form { margin: 4px 0; padding: 0; }
.fc-paper-pop .fc-paper-sides { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.fc-paper-pop .fc-paper-go { grid-column: 1 / -1; width: 100%; min-height: 32px; }
.fc-paper-note { grid-column: 1 / -1; color: var(--fc-muted); font-size: 11px; line-height: 1.4; }
.fc-paper-err { grid-column: 1 / -1; color: var(--fc-down); font-size: 12px; line-height: 1.4; }
.fc-paper-err[hidden], .fc-paper-note[hidden], .fc-paper-form [hidden] { display: none; }
.fc-paper-trade { position: absolute; z-index: 4; top: 6px; right: 72px; display: flex; gap: 4px; pointer-events: auto; }
.fc-paper-trade[hidden] { display: none; }
.fc-app .fc-paper-trade button { min-height: 24px; padding: 2px 9px; border: 0; border-radius: var(--fc-radius); color: #fff; font-size: 12px; font-weight: 600; line-height: 1.2; cursor: pointer; }
.fc-paper-trade .b { background: var(--fc-up); }
.fc-paper-trade .s { background: var(--fc-down); }
.fc-paper-toast { position: absolute; z-index: 30; left: 50%; bottom: 46px; transform: translateX(-50%); max-width: min(92%, 460px); padding: 7px 12px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: var(--fc-bg); color: var(--fc-text); font-size: 13px; line-height: 1.4; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
.fc-paper-toast.err { border-color: var(--fc-down); }
.fc-paper-toast[hidden] { display: none; }
@media (max-width: 640px) {
  .fc-paper .fc-panel-h { flex-wrap: wrap; padding: 2px 4px 0 8px; }
  .fc-paper .fc-panel-h > b, .fc-paper-fill { display: none; }
  .fc-paper-sum { flex: 1 1 0; }
  .fc-paper-tabs { order: 9; flex: 1 0 100%; margin: 0 0 2px -4px; overflow-x: auto; }
  .fc-paper .fc-panel-b { display: block; overflow-y: auto; }
  .fc-paper-b { overflow: visible; }
  .fc-paper-b { overflow-x: auto; }
  .fc-paper-table th, .fc-paper-table td { padding: 5px 6px; }
  .fc-paper-wide { display: none; }
  .fc-paper-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 6px 8px; }
  .fc-paper-trade { right: 58px; }
}`;

export default {
  name: 'paper',
  order: 340,
  strings,
  css: CSS,
  state: { norm: normPaper },
  setup(ctx) {
    const { T, ui, K } = ctx;
    const host = ctx.provider('paper');
    const lang = ctx.lang || 'en';
    const nf = (v, d) => fmtNum(lang, v, d);
    const money = (v, ccy) => `${nf(v, 2)} ${CCY[ccy] || ccy || ''}`.trim();
    const signed = (v, ccy) => `${SIGN(v)}${money(Math.abs(v), ccy)}`;
    const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${SIGN(v)}${nf(Math.abs(v), 2)}%` : '—');
    const tone = (v) => (v > 0 ? 'fc-paper-up' : v < 0 ? 'fc-paper-down' : '');
    const txt = (tag, cls, text) => {
      const n = ui.el(tag, cls);
      n.textContent = String(text ?? '');
      return n;
    };
    const ICON = {
      acct: ui.icon('<rect x="3" y="5" width="14" height="11" rx="1.5"/><path d="M3 9h14M6 13h3"/>'),
      gear: ui.icons.gear || ui.icon('<circle cx="10" cy="10" r="2.5"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2"/>'),
      plus: ui.icons.plus || ui.icon('<path d="M10 4v12M4 10h12"/>'),
    };
    const saved = () => ctx.store.get() || {};
    const remember = (patch) => {
      const next = normPaper({ ...saved(), on: true, ...patch });
      if (JSON.stringify(next) !== JSON.stringify(ctx.store.get())) ctx.store.set(next);
    };
    let view = saved().view || 'positions';
    // snap — what the panel and the lines draw: the host's answer (live) or, in a replay, the account on history
    let snap = null;
    let live = null;
    let loading = null;
    let lastErr = '';
    const marksByRef = new Map();
    // ref → what the host says of a symbol ({ supported, short, frac, ccy }): the history account checks orders by it
    const symByRef = new Map();

    // ---------------------------------------------------------------- messages
    const toastBox = ui.el('div', 'fc-paper-toast');
    toastBox.hidden = true;
    toastBox.setAttribute('role', 'status');
    ctx.root.appendChild(toastBox);
    let toastTimer = 0;
    function toast(text, err = false) {
      clearTimeout(toastTimer);
      toastBox.className = `fc-paper-toast${err ? ' err' : ''}`;
      toastBox.textContent = text;
      toastBox.hidden = false;
      toastTimer = setTimeout(() => (toastBox.hidden = true), 4500);
      toastTimer?.unref?.();
    }
    const failText = (e) => (typeof e?.text === 'string' && e.text ? e.text.slice(0, 240) : T('Could not reach the server — try again'));

    // ---------------------------------------------------------------- data
    const lastClose = (cell) => {
      const b = cell?.raw?.[cell.raw.length - 1];
      return b && Number.isFinite(b.close) ? b.close : null;
    };
    const heldAt = (cell) => (cell ? ctx.pipe('replay:until', null, cell) : null);
    function refresh() {
      if (!host) return Promise.resolve(null);
      if (loading) return loading;
      const cell = ctx.active();
      const ref = cell?.st.ref || '';
      loading = Promise.resolve()
        // In a replay the last candle is from the past: it is not a price for the host
        .then(() => host.get(ref, heldAt(cell) === null ? lastClose(cell) : null))
        .then((j) => {
          live = j && typeof j === 'object' ? j : null;
          lastErr = '';
          if (live && ref) {
            marksByRef.set(ref, Array.isArray(live.marks) ? live.marks : []);
            if (live.symbol) symByRef.set(ref, live.symbol);
          }
          snap = compose();
          redrawAll();
          render();
          syncButton();
          return snap;
        })
        .catch((e) => {
          lastErr = failText(e);
          render();
          return null;
        })
        .finally(() => (loading = null));
      return loading;
    }
    // A symbol other than the active one: its arrows come with its own answer
    const loadRef = (ref, cell) =>
      Promise.resolve()
        .then(() => host.get(ref, heldAt(cell) === null ? lastClose(cell) : null))
        .then((j) => {
          if (Array.isArray(j?.marks)) marksByRef.set(ref, j.marks);
          if (j?.symbol) symByRef.set(ref, j.symbol);
          if (j && cell === ctx.active()) {
            live = j;
            snap = compose();
          }
          drawCell(cell);
        })
        .catch(() => {});
    const busy = (p) =>
      Promise.resolve()
        .then(() => p())
        .then((r) => (histMode() ? (recompose(), r) : refresh().then(() => r)))
        .catch((e) => {
          toast(failText(e), true);
          if (histMode()) recompose();
          else refresh();
          return null;
        });

    // ---------------------------------------------------------------- the account on history
    // H — the session of the replay: { tab, start, from, until, ses, st, scan, px, seen }.
    // scan: ref → { tf, ts, end } — how far the bars of the symbol are read (the timestamp on
    // that interval, the real moment for another one); px: ref → { t, px } — its last shown close
    let H = null;
    const histMode = () => heldAt(ctx.active()) !== null;
    const histAcct = () => saved().hist || null;
    const setHist = (hist) => remember({ hist });
    const prices = () => new Map([...(H?.px || new Map())].map(([ref, x]) => [ref, x.px]));
    function compose() {
      if (!histMode()) return live;
      if (!live) return null;
      const base = { me: live.me, test: false, rules: live.rules, symbol: live.symbol, login: live.login, hist: true };
      if (!live.me || !histAcct() || !H) return { ...base, account: null, positions: [], orders: [], fills: [], marks: [], trades: [], stats: null };
      return { ...base, ...simView(H.st, H.ses, prices()), marks: [], trades: [] };
    }
    const marksOf = (ref) => {
      if (!histMode()) return marksByRef.get(ref);
      return (H?.st.fills || []).filter((f) => f.ref === ref).map((f) => ({ side: f.side, qty: f.qty, price: f.price, at: f.at }));
    };
    let soonHist = 0;
    function recompose() {
      clearTimeout(soonHist);
      soonHist = 0;
      snap = compose();
      redrawAll();
      render();
      syncButton();
    }
    // Many bars a second while playing: the panel and the lines are drawn once per frame or so
    const recomposeSoon = () => {
      if (soonHist) return;
      soonHist = setTimeout(recompose, 60);
      soonHist?.unref?.();
    };
    function beginSession(info) {
      const acct = histAcct();
      H = null;
      if (!acct || !info?.on) return;
      const ses = newSession({ ccy: acct.ccy, cash: acct.cash, fee: acct.fee });
      H = { tab: ctx.tab()?.id ?? null, start: info.start ?? null, from: info.until, until: info.until, ses, st: startState(ses), scan: new Map(), px: new Map(), seen: 0 };
    }
    // The replay is over (or a new one started): the result goes to the account; open
    // positions are valued at their last shown price, orders are gone with the session
    function finishSession() {
      if (!H) return;
      const acct = histAcct();
      const r = sessionResult(H.st, H.ses, prices(), { a: H.from, b: H.until });
      H = null;
      if (acct && r) setHist({ ...acct, cash: r.t, res: [r, ...acct.res].slice(0, SIM_RULES.results) });
    }
    function syncHist(info) {
      const tabId = ctx.tab()?.id ?? null;
      if (info?.on) {
        if (H && H.start === null) H.start = info.start ?? null;
        if (H && (H.start !== (info.start ?? null) || H.tab !== tabId)) finishSession();
        if (!H) beginSession(info);
        if (!H) return;
        if (info.until < H.until) {
          // A step back: what was done after the new moment did not happen
          H.st = rewind(H.ses, info.until);
          for (const ref of [...H.scan.keys()]) {
            const at = resumeAt(H.ses, ref);
            if (at === null) H.scan.delete(ref);
            else H.scan.set(ref, { tf: null, ts: -Infinity, end: at });
          }
          for (const [ref, x] of [...H.px]) if (x.t > info.until) H.px.delete(ref);
          H.seen = H.st.fills.length + H.st.refused.length;
        }
        H.until = info.until;
        pump();
        return;
      }
      if (!H) return;
      // The replay stays with its tab: on another tab it waits paused, the session too
      if (tabId !== H.tab && ctx.state?.tabs?.some((t) => t.id === H.tab)) return;
      finishSession();
    }
    const firstIndex = (list, ok) => {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ok(list[mid])) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    };
    const needs = (ref) => H.st.pos.has(ref) || H.st.orders.some((o) => o.ref === ref);
    // Read the bars the replay has shown since the last pass: the finest interval of each symbol on the charts
    function pump() {
      if (!H) return false;
      // The replay's own moment: bars it feeds may come before it announces the step.
      // A moment behind ours is a step back the module has not heard of yet — it comes with the event
      const now = heldAt(ctx.active());
      if (now === null || now < H.until) return false;
      H.until = now;
      const best = new Map();
      for (const cell of ctx.cells()) {
        if (!cell?.raw?.length) continue;
        const ms = ctx.intervals?.tfMs?.(cell.st.tf) || Infinity;
        const b = best.get(cell.st.ref);
        if (!b || ms < b.ms) best.set(cell.st.ref, { cell, ms });
      }
      for (const [ref, { cell }] of best) {
        const shown = ctx.pipe('replay:bars', cell.raw, cell);
        if (!Array.isArray(shown) || !shown.length) continue;
        const tf = cell.st.tf;
        const tz = (typeof cell.info?.session?.tz === 'string' && cell.info.session.tz) || null;
        const last = realBars(shown.slice(-1), tf, tz, H.until)[0];
        if (!last) continue;
        H.px.set(ref, { t: last.t, px: last.close });
        const sc = H.scan.get(ref);
        if (sc && needs(ref)) {
          const from = sc.tf === tf ? firstIndex(shown, (b) => b.timestamp > sc.ts) : firstIndex(shown, (b) => realOf(b.timestamp, tf, tz) >= sc.end);
          for (const bar of realBars(shown.slice(from), tf, tz, H.until)) recordBar(H.ses, H.st, ref, bar);
        }
        H.scan.set(ref, { tf, ts: last.ts, end: last.t });
      }
      const count = H.st.fills.length + H.st.refused.length;
      if (count > H.seen) {
        const refused = H.st.refused.at(-1);
        const fill = H.st.fills.at(-1);
        if (refused && (!fill || refused.t >= fill.t)) toast(histError(refused.why), true);
        else if (fill) toast(T('Filled at {price}').replace('{price}', nf(fill.price)));
        H.seen = count;
      }
      return true;
    }
    function histError(code) {
      const acct = histAcct();
      switch (code) {
        case 'ccy':
          return T('The history account is in {ccy}: this symbol is priced in another currency. Start the account again in its currency.').replace('{ccy}', acct?.ccy || '');
        case 'funds':
          return T('Not enough money: the account has no leverage');
        case 'short':
          return T('No short selling here: you can sell only what you hold');
        case 'marketable':
          return T('The price has already passed the stop — place a market order');
        case 'sl':
          return T('A stop loss goes on the other side of the price: below for a buy, above for a sell');
        case 'tp':
          return T('A take profit goes on the other side of the price: above for a buy, below for a sell');
        case 'qty':
          return T('Enter the quantity: a whole number, a fraction only where the symbol allows it');
        case 'price':
          return T('Enter the price as a number');
        case 'open':
          return T('No more than {n} open orders').replace('{n}', String(SIM_RULES.orders));
        case 'last':
          return T('There is no price yet: wait for the first candle');
        case 'unsupported':
          return symText || T('This symbol cannot be traded on the paper account');
        case 'start':
          return T('The starting amount — from {min} to {max}').replace('{min}', nf(SIM_RULES.startMin, 0)).replace('{max}', nf(SIM_RULES.startMax, 0));
        case 'fee':
          return T('The commission — from 0 to {max}%').replace('{max}', nf(SIM_RULES.feeMax, 2));
        case 'events':
          return T('Too many actions in this session: start the replay again');
        case 'gone':
          return T('This order is gone');
        default:
          return T('Not possible on history');
      }
    }
    let symText = '';
    const refuse = (code) => {
      throw Object.assign(new Error(`paper-hist: ${code}`), { code, text: histError(code) });
    };
    const cellOf = (ref) => ctx.cells().find((c) => c.st.ref === ref) || null;
    const symbolOf = async (ref) => {
      if (symByRef.has(ref)) return symByRef.get(ref);
      const j = await host.get(ref, null);
      if (j?.symbol) symByRef.set(ref, j.symbol);
      return j?.symbol || null;
    };
    const lastOf = (ref) => H?.px.get(ref)?.px ?? null;
    const ensure = () => {
      if (!H) refuse('last');
    };
    // The same provider as the host's, kept in the browser: an action is an event at the replay moment
    const histApi = {
      setup: async ({ ccy, start, fee }) => {
        if (!(start >= SIM_RULES.startMin && start <= SIM_RULES.startMax)) refuse('start');
        if (!(fee >= 0 && fee <= SIM_RULES.feeMax)) refuse('fee');
        if (typeof ccy !== 'string' || !/^[A-Z]{3,4}$/.test(ccy)) refuse('ccy');
        // A new start (or another currency) resets the money only: past results stay, each with its currency
        setHist({ ccy, start, fee, cash: start, res: histAcct()?.res || [] });
        H = null;
        beginSession({ on: true, until: heldAt(ctx.active()), start: null });
        pump();
        return { ok: true };
      },
      fee: async (fee) => {
        const acct = histAcct();
        if (!(fee >= 0 && fee <= SIM_RULES.feeMax)) refuse('fee');
        if (acct) setHist({ ...acct, fee });
        if (H && !record(H.ses, H.st, { k: 'fee', t: H.until, fee })) refuse('events');
        return { ok: true };
      },
      place: async (order) => {
        ensure();
        const sym = await symbolOf(order.ref);
        symText = sym?.text || '';
        const c = cellOf(order.ref);
        const o = { id: `h${H.ses.seq + 1}`, ref: order.ref, side: order.side, type: order.type, qty: order.qty, price: order.type === 'market' ? null : order.price, sl: order.sl ?? null, tp: order.tp ?? null, reduce: Boolean(order.reduce), why: order.reduce ? 'close' : order.type, meta: { label: c?.info?.sym || order.ref, short: Boolean(sym?.short), frac: Boolean(sym?.frac), digits: c?.chart?.getSymbol?.()?.pricePrecision ?? null } };
        const chk = checkOrder(H.st, H.ses.ccy, sym, o, lastOf(order.ref) ?? order.last);
        if (!chk.ok) refuse(chk.error);
        if (!H.scan.has(o.ref)) H.scan.set(o.ref, { tf: null, ts: -Infinity, end: H.until });
        if (!record(H.ses, H.st, { k: 'place', t: H.until, order: o })) refuse('events');
        pump();
        return { ok: true, hist: true, order: { id: o.id } };
      },
      update: async (id, patch) => {
        ensure();
        const o = H.st.orders.find((x) => x.id === id);
        if (!o) refuse('gone');
        const next = { ...o, ...patch };
        if (next.type !== 'market' && !(next.price > 0)) refuse('price');
        const at = next.type === 'market' ? lastOf(o.ref) : next.price;
        const dir = o.side === 'buy' ? 1 : -1;
        if (next.sl > 0 && (dir > 0 ? next.sl >= at : next.sl <= at)) refuse('sl');
        if (next.tp > 0 && (dir > 0 ? next.tp <= at : next.tp >= at)) refuse('tp');
        if (!record(H.ses, H.st, { k: 'update', t: H.until, id, patch })) refuse('events');
        return { ok: true };
      },
      cancel: async (id) => {
        ensure();
        if (!H.st.orders.some((x) => x.id === id)) refuse('gone');
        if (!record(H.ses, H.st, { k: 'cancel', t: H.until, id })) refuse('events');
        return { ok: true };
      },
      brackets: async (ref, patch) => {
        ensure();
        const p = H.st.pos.get(ref);
        if (!p) refuse('gone');
        const next = { sl: patch.sl === undefined ? p.sl : patch.sl, tp: patch.tp === undefined ? p.tp : patch.tp };
        const chk = checkBrackets(H.st, ref, next, lastOf(ref));
        if (!chk.ok) refuse(chk.error);
        if (!record(H.ses, H.st, { k: 'brackets', t: H.until, ref, sl: next.sl ?? null, tp: next.tp ?? null })) refuse('events');
        return { ok: true };
      },
      // Closing is a market order the other way: it is filled at the open of the next candle
      close: async (ref) => {
        ensure();
        const p = H.st.pos.get(ref);
        if (!p) refuse('gone');
        return histApi.place({ ref, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty), reduce: true });
      },
    };
    const api = () => (histMode() ? histApi : host);

    // ---------------------------------------------------------------- lines on the chart
    K.registerOverlay({
      name: OVERLAY,
      totalStep: 2,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ overlay, coordinates, bounding }) => {
        if (!coordinates.length) return [];
        const d = overlay.extendData || {};
        const y = coordinates[0].y;
        // The label of a line near the top edge goes below the candle legend (two rows), not over it
        const ly = Math.max(y, LABEL_TOP);
        return [
          { type: 'line', attrs: { coordinates: [{ x: 0, y }, { x: bounding.width, y }] } },
          { type: 'text', ignoreEvent: !d.drag, attrs: { x: 8, y: ly, text: d.label || '', align: 'left', baseline: 'middle' }, styles: { color: d.ink, size: 11, backgroundColor: d.color, borderSize: 0, borderRadius: 3, paddingLeft: 5, paddingRight: 5, paddingTop: 2, paddingBottom: 2 } },
        ];
      },
      createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
        const value = overlay.points[0]?.value;
        if (!coordinates.length || typeof value !== 'number') return [];
        const left = Boolean(yAxis?.isFromZero?.());
        return [{ type: 'text', attrs: { x: left ? 0 : bounding.width, y: coordinates[0].y, text: value.toFixed(chart.getSymbol?.()?.pricePrecision ?? 2), align: left ? 'left' : 'right', baseline: 'middle' } }];
      },
    });
    const drag = new WeakMap();
    const lineLabel = (l, ccy) => {
      const qty = nf(Math.abs(l.qty ?? 0), Number.isInteger(l.qty) ? 0 : 4);
      if (l.kind === 'order') return `${l.side === 'buy' ? T('Buy') : T('Sell')} ${l.type === 'stop' ? T('stop') : T('limit')} ${qty}`;
      if (l.kind === 'osl') return T('Stop loss');
      if (l.kind === 'otp') return T('Take profit');
      if (l.kind === 'pos') return `${l.qty > 0 ? T('Long') : T('Short')} ${qty} · ${signed(l.pnl || 0, ccy || l.ccy)}`;
      if (l.kind === 'sl') return `${T('Stop loss')} ${qty}`;
      return `${T('Take profit')} ${qty}`;
    };
    function drawCell(cell) {
      if (!cell?.chart) return;
      if (drag.get(cell) && Date.now() - drag.get(cell) < 10_000) return;
      cell.chart.removeOverlay({ groupId: GROUP });
      paintMarks(cell);
      syncTradeBar(cell);
      // In a replay the chart shows the past: today's orders and position are not drawn on it
      if ((heldAt(cell) !== null && !histMode()) || !snap?.me) return;
      const up = ctx.theme.color('--fc-up', '#2ebd85');
      const down = ctx.theme.color('--fc-down', '#f6465d');
      const accent = ctx.theme.color('--fc-accent', '#6c8cff');
      const ink = ctx.theme.alpha(ctx.theme.bg(), 1);
      for (const l of linesOf(snap, cell.st.ref)) {
        const color = l.kind === 'sl' || l.kind === 'osl' ? down : l.kind === 'tp' || l.kind === 'otp' ? up : l.kind === 'pos' ? accent : l.side === 'buy' ? up : down;
        cell.chart.createOverlay({
          name: OVERLAY,
          groupId: GROUP,
          points: [{ value: l.price }],
          lock: !l.drag,
          extendData: { label: lineLabel(l), color, ink, drag: l.drag },
          styles: { line: { color, size: 1, style: l.kind === 'pos' ? 'solid' : 'dashed', dashedValue: [6, 4] }, text: { family: ctx.theme.font, size: 12, color: ink, backgroundColor: color, borderColor: color, borderSize: 0, borderRadius: 3, paddingLeft: 4, paddingRight: 4, paddingTop: 3, paddingBottom: 3 } },
          onPressedMoveStart: () => {
            drag.set(cell, Date.now());
          },
          onPressedMoveEnd: (e) => {
            drag.delete(cell);
            moved(cell, l, e.overlay?.points?.[0]?.value);
          },
          onRightClick: (e) => e.preventDefault?.(),
        });
      }
    }
    function moved(cell, l, value) {
      const p = snapPrice(Number(value), Number(cell.info?.tick), cell.chart.getSymbol?.()?.pricePrecision);
      if (!(p > 0)) return drawCell(cell);
      if (l.kind === 'order') return busy(() => api().update(l.order, { price: p }));
      if (l.kind === 'osl') return busy(() => api().update(l.order, { sl: p }));
      if (l.kind === 'otp') return busy(() => api().update(l.order, { tp: p }));
      if (l.kind === 'sl') return busy(() => api().brackets(cell.st.ref, { sl: p }));
      if (l.kind === 'tp') return busy(() => api().brackets(cell.st.ref, { tp: p }));
      return drawCell(cell);
    }

    // ---------------------------------------------------------------- arrows of the fills
    const layers = new WeakMap();
    ctx.indicators.register({
      name: PAPER_NAME,
      title: T('Paper trading'),
      main: true,
      hidden: true,
      template: {
        figures: [],
        calc: () => [],
        draw: ({ ctx: g, chart, xAxis, yAxis }) => {
          const layer = layers.get(chart);
          if (!layer?.marks.length) return true;
          const bars = chart.getDataList();
          const range = chart.getVisibleRange();
          const size = 5;
          for (const m of layer.marks) {
            const i = barAt(bars, m.at);
            if (i < 0 || i < range.from - 1 || i > range.to) continue;
            const x = xAxis.convertToPixel(i);
            const buy = m.side === 'buy';
            const y = buy ? yAxis.convertToPixel(bars[i].low) + size + 5 : yAxis.convertToPixel(bars[i].high) - size - 5;
            g.beginPath();
            g.moveTo(x, y + (buy ? -size : size));
            g.lineTo(x - size, y + (buy ? size : -size));
            g.lineTo(x + size, y + (buy ? size : -size));
            g.closePath();
            g.fillStyle = buy ? layer.up : layer.down;
            g.fill();
          }
          return true;
        },
        createTooltipDataSource: () => ({ name: '', calcParamsText: '', legends: [], features: [] }),
      },
    });
    let seq = 0;
    const onChart = (cell) => Boolean(cell.chart.getIndicators?.({ name: PAPER_NAME, paneId: 'candle_pane' })?.length);
    function paintMarks(cell) {
      const marks = shownMarks(marksOf(cell.st.ref), heldAt(cell));
      if (!marks.length || !snap?.me) {
        if (layers.has(cell.chart)) {
          layers.delete(cell.chart);
          if (onChart(cell)) cell.chart.removeIndicator({ paneId: 'candle_pane', name: PAPER_NAME });
        }
        return;
      }
      layers.set(cell.chart, { marks, up: ctx.theme.color('--fc-up', '#2ebd85'), down: ctx.theme.color('--fc-down', '#f6465d') });
      if (!onChart(cell)) cell.chart.createIndicator({ name: PAPER_NAME, paneId: 'candle_pane' }, true);
      cell.chart.overrideIndicator({ name: PAPER_NAME, paneId: 'candle_pane', calcParams: [++seq] });
    }
    const redrawAll = () => ctx.cells().forEach(drawCell);

    // ---------------------------------------------------------------- "Buy" and "Sell" on the chart
    const bars = new WeakMap();
    function syncTradeBar(cell) {
      let bar = bars.get(cell);
      // A chart embedded in a host page keeps its own bar of buttons: the panel is in its "More" menu
      const show = !ctx.opts.embed && saved().on === true && saved().btns !== false && (heldAt(cell) === null || histMode()) && cell.box.clientWidth !== 0 && !(cell.box.clientWidth < 300) && !(cell.box.clientHeight < 160) && snap?.symbol?.supported !== false;
      if (!bar) {
        if (!show) return;
        bar = ui.el('div', 'fc-paper-trade');
        const b = ui.btn('b', '', T('Buy'));
        b.textContent = T('Buy');
        const s = ui.btn('s', '', T('Sell'));
        s.textContent = T('Sell');
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          ticket(b, cell, { side: 'buy' });
        });
        s.addEventListener('click', (e) => {
          e.stopPropagation();
          ticket(s, cell, { side: 'sell' });
        });
        bar.append(b, s);
        cell.box.appendChild(bar);
        bars.set(cell, bar);
      }
      bar.hidden = !show;
    }

    // ---------------------------------------------------------------- the order ticket
    // A label tied to its field (screen readers, a click on the label)
    let fieldSeq = 0;
    const bound = (text, input) => {
      input.id = `fc-paper-f${++fieldSeq}`;
      const l = txt('label', '', text);
      l.htmlFor = input.id;
      l.setAttribute('for', input.id);
      return l;
    };
    function ticket(anchor, cell, { side = 'buy', price = null, type = null } = {}) {
      if (!cell) return;
      const last = lastClose(cell);
      ui.openPop(anchor, 'fc-paper-pop', (box) => {
        const form = ui.el('div', 'fc-paper-form');
        box.appendChild(form);
        const sym = snap?.symbol;
        if (!snap?.me) {
          form.appendChild(signIn());
          return;
        }
        if (!snap.account) {
          form.appendChild(txt('p', 'fc-paper-note', T('Open the paper account first: the panel under the charts')));
          const go = ui.btn('fc-paper-btn main fc-paper-go', '', T('Open the account'));
          go.textContent = T('Open the account');
          go.addEventListener('click', () => {
            ui.closePop();
            openPanel(true);
          });
          form.appendChild(go);
          return;
        }
        if (sym && !sym.supported) {
          form.appendChild(txt('p', 'fc-paper-err', sym.text || T('This symbol cannot be traded on the paper account')));
          return;
        }
        const head = txt('div', 'fc-hint', `${T('Paper order')} · ${cell.info?.sym || cell.st.ref}`);
        head.style.gridColumn = '1 / -1';
        form.appendChild(head);
        let s = side;
        const sides = ui.el('div', 'fc-paper-sides');
        const bBtn = ui.btn('fc-paper-btn buy', '', T('Buy'));
        bBtn.textContent = T('Buy');
        const sBtn = ui.btn('fc-paper-btn sell', '', T('Sell'));
        sBtn.textContent = T('Sell');
        sides.append(bBtn, sBtn);
        form.appendChild(sides);
        const field = (label, input) => {
          const l = bound(label, input);
          form.append(l, input);
          return l;
        };
        const typeSel = ui.el('select', 'fc-ip');
        for (const [k, title] of [['market', T('Market')], ['limit', T('Limit')], ['stop', T('Stop')]]) {
          const o = ui.el('option');
          o.value = k;
          o.textContent = title;
          typeSel.appendChild(o);
        }
        typeSel.value = type || (price ? typeAt(side, price, last) : 'market');
        field(T('Order type'), typeSel);
        const num = (value, step) => {
          const n = ui.el('input', 'fc-ip');
          n.type = 'number';
          n.min = '0';
          n.step = step;
          n.inputMode = 'decimal';
          if (value !== null && value !== undefined) n.value = String(value);
          return n;
        };
        const qty = num(1, sym?.frac ? 'any' : '1');
        field(T('Quantity'), qty);
        const priceIn = num(price ?? last, 'any');
        const priceLabel = field(T('Price'), priceIn);
        const sl = num(null, 'any');
        sl.placeholder = T('optional');
        field(T('Stop loss'), sl);
        const tp = num(null, 'any');
        tp.placeholder = T('optional');
        field(T('Take profit'), tp);
        const err = txt('div', 'fc-paper-err', '');
        err.hidden = true;
        const notes = [];
        const onHist = snap.hist === true;
        if (sym?.delay > 0 && !onHist) notes.push(T('The price of this symbol comes with a delay of {n} min: orders are filled at it').replace('{n}', String(sym.delay)));
        if (sym && !sym.short) notes.push(T('No short selling here: you can sell only what you hold'));
        notes.push(onHist ? `${T('History account')}: ${T('the order can be filled from the next candle.')} ${HIST_NOTE()}` : T('Paper account: the trades are not real. Not investment advice.'));
        const go = ui.btn('fc-paper-btn main fc-paper-go', '', '');
        form.append(err, go, ...notes.map((n) => txt('div', 'fc-paper-note', n)));
        const sync = () => {
          bBtn.classList.toggle('on', s === 'buy');
          sBtn.classList.toggle('on', s === 'sell');
          const market = typeSel.value === 'market';
          priceIn.hidden = market;
          priceLabel.hidden = market;
          go.className = `fc-paper-btn fc-paper-go ${s === 'buy' ? 'buy on' : 'sell on'}`;
          go.textContent = `${s === 'buy' ? T('Buy') : T('Sell')} ${market ? T('at market') : ''}`.trim();
        };
        bBtn.addEventListener('click', () => {
          s = 'buy';
          sync();
        });
        sBtn.addEventListener('click', () => {
          s = 'sell';
          sync();
        });
        typeSel.addEventListener('change', sync);
        sync();
        go.addEventListener('click', () => {
          const order = { ref: cell.st.ref, side: s, type: typeSel.value, qty: Number(qty.value), last: lastClose(cell) };
          if (typeSel.value !== 'market') order.price = Number(priceIn.value);
          if (sl.value !== '') order.sl = Number(sl.value);
          if (tp.value !== '') order.tp = Number(tp.value);
          go.disabled = true;
          Promise.resolve()
            .then(() => api().place(order))
            .then((r) => {
              ui.closePop();
              if (r?.hist) {
                toast(T('Order placed: it can be filled from the next candle'));
                return recompose();
              }
              toast(r?.fill ? T('Filled at {price}').replace('{price}', nf(r.fill.price, cell.chart.getSymbol?.()?.pricePrecision)) : r?.queued ? T('The exchange is closed: the order waits for the first price after the open') : T('Order placed'));
              return refresh();
            })
            .catch((e) => {
              go.disabled = false;
              err.textContent = failText(e);
              err.hidden = false;
            });
        });
      });
    }
    const signIn = () => {
      const p = ui.el('p', 'fc-paper-msg');
      // In a replay the guest is offered the account on history, not the live one
      const onHist = snap?.hist === true;
      p.appendChild(txt('b', '', onHist ? T('History account') : T('Paper trading')));
      p.appendChild(txt('span', '', `${onHist ? T('Trade in the replay without seeing the future: a separate account with its own money, apart from the paper account.') : T('Practise on live prices without risking money.')} `));
      const href = typeof snap?.login === 'string' && /^(https?:\/\/|\/)/.test(snap.login) ? snap.login : '';
      if (href) {
        const a = txt('a', '', T('Sign in to open the account'));
        a.href = href;
        p.appendChild(a);
      } else p.appendChild(txt('span', '', T('Sign in to open the account')));
      return p;
    };

    // ---------------------------------------------------------------- chart menu
    // "Buy" and "Sell" over the charts: hidden and shown again from the chart menu, for every chart
    const setButtons = (on) => {
      remember({ btns: on ? undefined : false });
      ctx.cells().forEach(syncTradeBar);
    };
    ctx.filter('menu', (items, cell, point) => {
      if (saved().on !== true || ctx.opts.embed || (heldAt(cell) !== null && !histMode())) return items;
      const hidden = saved().btns === false;
      const toggle = { title: hidden ? T('Show Buy and Sell buttons') : T('Hide Buy and Sell buttons'), icon: ICON.acct, onClick: () => setButtons(hidden) };
      // A symbol that is not traded (an index without futures): no orders
      if (point?.price === null || point?.price === undefined || !(point.price > 0) || (cell === ctx.active() && snap?.symbol?.supported === false)) return [...items, toggle];
      const last = lastClose(cell);
      const p = Number(point.price.toPrecision(8));
      const label = nf(p, cell.chart.getSymbol?.()?.pricePrecision);
      return [
        ...items,
        { title: `${T('Paper')}: ${T('Buy')} ${typeAt('buy', p, last) === 'limit' ? T('limit') : T('stop')} ${label}`, icon: ICON.acct, onClick: () => ticket(cell.box, cell, { side: 'buy', price: p, type: typeAt('buy', p, last) }) },
        { title: `${T('Paper')}: ${T('Sell')} ${typeAt('sell', p, last) === 'limit' ? T('limit') : T('stop')} ${label}`, icon: ICON.acct, onClick: () => ticket(cell.box, cell, { side: 'sell', price: p, type: typeAt('sell', p, last) }) },
        toggle,
      ];
    });

    // ---------------------------------------------------------------- the panel
    const panel = ui.bottomPanel({ title: T('Paper trading'), height: 260, cls: 'fc-paper' });
    const closeBtn = panel.head.children[panel.head.children.length - 1];
    const sum = ui.el('span', 'fc-paper-sum');
    const tabs = ui.el('div', 'fc-paper-tabs');
    const TITLES = { positions: T('Positions'), orders: T('Orders'), history: T('History'), stats: T('Statistics') };
    const tabBtns = PAPER_VIEWS.map((key) => {
      const b = ui.btn('fc-tf', '', TITLES[key]);
      b.textContent = TITLES[key];
      b.addEventListener('click', () => {
        view = key;
        remember({ view, open: panel.shown });
        render();
      });
      tabs.appendChild(b);
      return b;
    });
    const newBtn = ui.btn('fc-ib', ICON.plus, T('New order'));
    const gearBtn = ui.btn('fc-ib', ICON.gear, T('Account settings'));
    panel.head.insertBefore(sum, closeBtn);
    panel.head.insertBefore(tabs, closeBtn);
    panel.head.insertBefore(ui.el('span', 'fc-paper-fill'), closeBtn);
    panel.head.insertBefore(newBtn, closeBtn);
    panel.head.insertBefore(gearBtn, closeBtn);
    const body = ui.el('div', 'fc-paper-b');
    const FOOT_LIVE = `${T('Paper account: the trades are not real. Not investment advice.')} ${T('Orders are filled by the server at the live price when it reaches them, also with the page closed; after a gap — at the first price after it; a stop loss and a take profit at the same check — the stop; no partial fills; no leverage.')}`;
    const HIST_NOTE = () => T('Trading on history: the result does not promise the same in the future.');
    const FOOT_HIST = () => `${HIST_NOTE()} ${T('Orders are filled on the candles of the replay: at market — at the open of the next candle, a limit and a stop — at their price, after a gap — at the open; a stop loss and a take profit in one candle — the stop; no partial fills; no leverage. A step back cancels what was done later. The session ends when you leave the replay: open positions are valued at the last shown price.')}`;
    const foot = txt('div', 'fc-paper-foot', FOOT_LIVE);
    panel.box.append(body, foot);
    newBtn.addEventListener('click', () => ticket(newBtn, ctx.active(), { side: 'buy' }));
    gearBtn.addEventListener('click', () => {
      if (!snap?.account) return;
      ui.openPop(gearBtn, 'fc-paper-pop', (box) => box.appendChild(setupForm(true)));
    });

    function setupForm(reset) {
      const rules = snap?.rules || {};
      const form = ui.el('div', 'fc-paper-form');
      if (reset) {
        const h = txt('div', 'fc-hint', T('Start the account again'));
        h.style.gridColumn = '1 / -1';
        form.appendChild(h);
      }
      const ccy = ui.el('select', 'fc-ip');
      for (const c of rules.currencies || ['RUB', 'USD']) {
        const o = ui.el('option');
        o.value = c;
        o.textContent = c === 'RUB' ? T('Rubles') : c === 'USD' ? T('Dollars') : c;
        ccy.appendChild(o);
      }
      // On history the account trades symbols of its own currency: the first offer is the currency of the chart
      const symCcy = snap?.hist && (rules.currencies || []).includes(snap?.symbol?.ccy) ? snap.symbol.ccy : null;
      ccy.value = snap?.account?.ccy || symCcy || (lang === 'ru' ? 'RUB' : 'USD');
      const start = ui.el('input', 'fc-ip');
      start.type = 'number';
      start.min = String(rules.startMin || 1000);
      start.max = String(rules.startMax || 1e9);
      start.step = 'any';
      const preset = () => (start.value = String(rules.presets?.[ccy.value] || 100000));
      preset();
      ccy.addEventListener('change', preset);
      const fee = ui.el('input', 'fc-ip');
      fee.type = 'number';
      fee.min = '0';
      fee.max = String(rules.feeMax ?? 1);
      fee.step = '0.01';
      fee.value = String(snap?.account?.fee ?? rules.feeDefault ?? 0.05);
      form.append(bound(T('Currency'), ccy), ccy, bound(T('Starting amount'), start), start, bound(T('Commission, %'), fee), fee);
      const err = txt('div', 'fc-paper-err', '');
      err.hidden = true;
      const go = ui.btn('fc-paper-btn main fc-paper-go', '', '');
      go.textContent = reset ? T('Start again') : T('Open the account');
      form.append(err, go);
      if (reset) form.appendChild(txt('div', 'fc-paper-note', T('Positions, orders and history are erased')));
      if (reset && snap?.account) {
        const only = ui.btn('fc-paper-btn fc-paper-go', '', '');
        only.textContent = T('Change only the commission');
        only.addEventListener('click', () =>
          Promise.resolve()
            .then(() => api().fee(Number(fee.value)))
            .then(() => {
              ui.closePop();
              return refresh();
            })
            .catch((e) => {
              err.textContent = failText(e);
              err.hidden = false;
            }),
        );
        form.appendChild(only);
      }
      go.addEventListener('click', () => {
        go.disabled = true;
        Promise.resolve()
          .then(() => api().setup({ ccy: ccy.value, start: Number(start.value), fee: Number(fee.value) }))
          .then(() => {
            ui.closePop();
            toast(T('The paper account is open'));
            return refresh();
          })
          .catch((e) => {
            go.disabled = false;
            err.textContent = failText(e);
            err.hidden = false;
          });
      });
      return form;
    }

    const th = (row, cells, wide = []) => cells.forEach((c, i) => row.appendChild(txt('th', wide.includes(i) ? 'fc-paper-wide' : '', c)));
    const td = (row, text, cls = '') => row.appendChild(txt('td', cls, text));
    const symBtn = (ref, label) => {
      const b = txt('button', 'fc-paper-sym', label || ref);
      b.type = 'button';
      b.addEventListener('click', () => ctx.openSymbol(ref));
      return b;
    };
    const timeOf = (ms) => {
      try {
        return new Intl.DateTimeFormat(lang, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
      } catch {
        return new Date(ms).toISOString().slice(5, 16);
      }
    };
    const WHY = { market: T('at market'), limit: T('limit'), stop: T('stop'), sl: T('Stop loss'), tp: T('Take profit'), close: T('Close') };
    function table(head, wide = []) {
      const t = ui.el('table', 'fc-paper-table');
      const r = ui.el('tr');
      th(r, head, wide);
      const thead = ui.el('thead');
      thead.appendChild(r);
      const tb = ui.el('tbody');
      t.append(thead, tb);
      return { t, tb };
    }
    function bracketPop(anchor, p) {
      ui.openPop(anchor, 'fc-paper-pop', (box) => {
        const form = ui.el('div', 'fc-paper-form');
        const mk = (v) => {
          const n = ui.el('input', 'fc-ip');
          n.type = 'number';
          n.step = 'any';
          n.placeholder = T('optional');
          if (v > 0) n.value = String(v);
          return n;
        };
        const sl = mk(p.sl);
        const tp = mk(p.tp);
        const err = txt('div', 'fc-paper-err', '');
        err.hidden = true;
        const go = ui.btn('fc-paper-btn main fc-paper-go', '', '');
        go.textContent = T('Save');
        form.append(bound(T('Stop loss'), sl), sl, bound(T('Take profit'), tp), tp, err, go);
        go.addEventListener('click', () =>
          Promise.resolve()
            .then(() => api().brackets(p.ref, { sl: sl.value === '' ? null : Number(sl.value), tp: tp.value === '' ? null : Number(tp.value) }))
            .then(() => {
              ui.closePop();
              return refresh();
            })
            .catch((e) => {
              err.textContent = failText(e);
              err.hidden = false;
            }),
        );
        box.appendChild(form);
      });
    }
    // Results of the finished sessions on history, newest first
    function pastSessions() {
      const box = ui.el('div', 'fc-paper-past');
      const res = histAcct()?.res || [];
      box.appendChild(txt('div', 'fc-hint', res.length ? T('Past sessions') : T('Past sessions: none yet — a session ends when you leave the replay')));
      if (!res.length) return box;
      const day = (ms) => {
        try {
          return new Intl.DateTimeFormat(lang, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(ms));
        } catch {
          return new Date(ms).toISOString().slice(0, 10);
        }
      };
      const ccy = histAcct()?.ccy;
      const { t, tb } = table([T('Period'), T('Money at start'), T('Money at end'), T('Return'), T('Closed trades')]);
      for (const r of res) {
        const row = ui.el('tr');
        td(row, `${day(r.a)} — ${day(r.b)}`);
        td(row, money(r.f, r.y || ccy));
        td(row, money(r.t, r.y || ccy), tone(r.t - r.f));
        td(row, pct(((r.t - r.f) / r.f) * 100), tone(r.t - r.f));
        td(row, `${nf(r.n, 0)} (${nf(r.w, 0)} +)`);
        tb.appendChild(row);
      }
      box.appendChild(t);
      return box;
    }
    function render() {
      const onHist = snap?.hist === true;
      tabBtns.forEach((b, i) => {
        b.classList.toggle('on', PAPER_VIEWS[i] === view);
        const title = PAPER_VIEWS[i] === 'stats' && onHist ? T('Session result') : TITLES[PAPER_VIEWS[i]];
        if (b.textContent !== title) b.textContent = title;
      });
      // A narrow panel (a phone) keeps the caption only: the rules would leave no room for the table
      foot.textContent = onHist ? (panel.box.clientWidth > 0 && panel.box.clientWidth < 600 ? HIST_NOTE() : FOOT_HIST()) : FOOT_LIVE;
      foot.title = onHist ? FOOT_HIST() : '';
      const acc = snap?.account;
      sum.textContent = acc ? `${onHist ? `${T('On history')} · ` : ''}${money(acc.equity, acc.ccy)} · ${pct(acc.percent)}` : onHist ? T('On history') : '';
      sum.className = `fc-paper-sum ${acc ? tone(acc.profit) : ''}`;
      tabs.hidden = !acc;
      newBtn.hidden = !acc;
      gearBtn.hidden = !acc;
      if (!panel.shown) return;
      body.textContent = '';
      if (!host) return body.appendChild(txt('p', 'fc-paper-msg', T('Paper trading is not available here')));
      if (!snap) {
        body.appendChild(txt('p', 'fc-paper-msg', lastErr || T('Loading…')));
        return;
      }
      if (!snap.me) return body.appendChild(signIn());
      if (!acc && onHist) {
        const m = ui.el('div', 'fc-paper-msg');
        m.appendChild(txt('b', '', T('Open a history account')));
        m.appendChild(txt('span', '', T('Trade in the replay without seeing the future: a separate account with its own money, apart from the paper account.')));
        body.append(m, setupForm(false));
        return;
      }
      if (!acc) {
        const m = ui.el('div', 'fc-paper-msg');
        m.appendChild(txt('b', '', T('Open a paper account')));
        m.appendChild(txt('span', '', T('Practise on live prices without risking money. Choose the currency and the starting amount.')));
        body.append(m, setupForm(false));
        return;
      }
      if (view === 'positions') {
        if (!snap.positions.length) return body.appendChild(txt('p', 'fc-paper-msg', T('No positions. Buy or sell with the buttons on the chart.')));
        const { t, tb } = table([T('Symbol'), T('Quantity'), T('Average price'), T('Price'), T('Profit'), T('Stop loss'), T('Take profit'), ''], [5, 6]);
        for (const p of snap.positions) {
          const r = ui.el('tr');
          const c = ui.el('td');
          c.appendChild(symBtn(p.ref, p.label));
          if (p.delay > 0) c.appendChild(txt('small', '', T('delay {n} min').replace('{n}', String(p.delay))));
          r.appendChild(c);
          td(r, `${p.qty > 0 ? '' : '−'}${nf(Math.abs(p.qty), Number.isInteger(p.qty) ? 0 : 6)}`, tone(p.qty));
          td(r, nf(p.avg, p.digits));
          td(r, nf(p.last, p.digits));
          const pr = ui.el('td', tone(p.pnl));
          pr.textContent = signed(p.pnl, snap.account.ccy);
          pr.appendChild(txt('small', '', pct(p.percent)));
          r.appendChild(pr);
          td(r, p.sl ? nf(p.sl, p.digits) : '—', 'fc-paper-wide');
          td(r, p.tp ? nf(p.tp, p.digits) : '—', 'fc-paper-wide');
          const act = ui.el('td');
          const br = ui.btn('fc-paper-btn', '', T('Stop loss and take profit'));
          br.textContent = 'SL/TP';
          br.addEventListener('click', () => bracketPop(br, p));
          const cl = ui.btn('fc-paper-btn', '', T('Close the position at market'));
          cl.textContent = T('Close');
          cl.addEventListener('click', () => {
            const cell = ctx.cells().find((x) => x.st.ref === p.ref);
            busy(() => api().close(p.ref, lastClose(cell))).then((r) => (r?.hist ? toast(T('Order placed: it can be filled from the next candle')) : r?.fill && toast(T('Closed at {price}').replace('{price}', nf(r.fill.price, p.digits)))));
          });
          act.append(br, cl);
          r.appendChild(act);
          tb.appendChild(r);
        }
        body.appendChild(t);
      } else if (view === 'orders') {
        if (!snap.orders.length) return body.appendChild(txt('p', 'fc-paper-msg', T('No open orders')));
        const { t, tb } = table([T('Symbol'), T('Side'), T('Order type'), T('Quantity'), T('Price'), T('Stop loss'), T('Take profit'), T('Placed'), ''], [5, 6, 7]);
        for (const o of snap.orders) {
          const r = ui.el('tr');
          const c = ui.el('td');
          c.appendChild(symBtn(o.ref, o.label));
          r.appendChild(c);
          td(r, o.side === 'buy' ? T('Buy') : T('Sell'), o.side === 'buy' ? 'fc-paper-up' : 'fc-paper-down');
          td(r, o.type === 'market' ? T('Market') : o.type === 'limit' ? T('Limit') : T('Stop'));
          td(r, nf(o.qty, Number.isInteger(o.qty) ? 0 : 6));
          td(r, o.price ? nf(o.price, o.digits) : T('at market'));
          td(r, o.sl ? nf(o.sl, o.digits) : '—', 'fc-paper-wide');
          td(r, o.tp ? nf(o.tp, o.digits) : '—', 'fc-paper-wide');
          td(r, timeOf(o.created), 'fc-paper-wide');
          const act = ui.el('td');
          const x = ui.btn('fc-paper-btn', '', T('Cancel the order'));
          x.textContent = T('Cancel');
          x.addEventListener('click', () => busy(() => api().cancel(o.id)));
          act.appendChild(x);
          r.appendChild(act);
          tb.appendChild(r);
        }
        body.appendChild(t);
      } else if (view === 'history') {
        if (!snap.fills.length) return body.appendChild(txt('p', 'fc-paper-msg', T('No trades yet')));
        const { t, tb } = table([T('Symbol'), T('Time'), T('Side'), T('Quantity'), T('Price'), T('Commission'), T('Result'), T('Why')], [1, 5, 7]);
        for (const f of snap.fills) {
          const r = ui.el('tr');
          const c = ui.el('td');
          c.appendChild(symBtn(f.ref, f.label));
          r.appendChild(c);
          td(r, timeOf(f.at), 'fc-paper-wide');
          td(r, f.side === 'buy' ? T('Buy') : T('Sell'), f.side === 'buy' ? 'fc-paper-up' : 'fc-paper-down');
          td(r, nf(f.qty, Number.isInteger(f.qty) ? 0 : 6));
          td(r, nf(f.price));
          td(r, money(f.fee, snap.account.ccy), 'fc-paper-wide');
          td(r, typeof f.pnl === 'number' ? signed(f.pnl, snap.account.ccy) : '—', tone(f.pnl));
          td(r, WHY[f.why] || '', 'fc-paper-wide');
          tb.appendChild(r);
        }
        body.appendChild(t);
      } else {
        const s = snap.stats || {};
        const grid = ui.el('div', 'fc-paper-grid');
        const cellOfStat = (label, value, cls = '') => {
          const c = ui.el('div', 'fc-paper-cell');
          c.append(txt('span', '', label), txt('b', cls, value));
          grid.appendChild(c);
        };
        cellOfStat(T('Equity'), money(acc.equity, acc.ccy), tone(acc.profit));
        cellOfStat(T('Return'), pct(acc.percent), tone(acc.percent));
        cellOfStat(T('Cash'), money(acc.cash, acc.ccy));
        cellOfStat(T('In positions'), money(acc.invested, acc.ccy));
        cellOfStat(T('Closed trades'), nf(s.trades ?? 0, 0));
        cellOfStat(T('Winning trades'), typeof s.winRate === 'number' ? `${nf(s.winRate, 1)}%` : '—');
        cellOfStat(T('Profit factor'), typeof s.profitFactor === 'number' ? nf(s.profitFactor, 2) : '—');
        cellOfStat(T('Max drawdown'), typeof s.maxDrawdownPercent === 'number' ? `${nf(s.maxDrawdownPercent, 2)}%` : '—', s.maxDrawdownPercent > 0 ? 'fc-paper-down' : '');
        cellOfStat(T('Best trade'), typeof s.best === 'number' ? signed(s.best, acc.ccy) : '—', tone(s.best));
        cellOfStat(T('Worst trade'), typeof s.worst === 'number' ? signed(s.worst, acc.ccy) : '—', tone(s.worst));
        cellOfStat(T('Commission paid'), money(s.fees ?? 0, acc.ccy));
        cellOfStat(T('Commission, %'), `${nf(acc.fee, 2)}%`);
        body.appendChild(grid);
        if (onHist) body.appendChild(pastSessions());
      }
    }

    // ---------------------------------------------------------------- the button and life cycle
    const button = ui.topButton({ icon: ICON.acct, title: T('Paper trading'), priority: 35, onClick: () => panel.toggle() });
    const syncButton = () => button?.classList.toggle('on', panel.shown);
    function openPanel(yes) {
      panel.show(yes);
    }
    panel.onToggle = (open) => {
      syncButton();
      remember({ open, view });
      if (open) {
        render();
        refresh();
      }
      ctx.cells().forEach(syncTradeBar);
    };
    let timer = 0;
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const busyAccount = () => panel.shown || Boolean(snap?.orders?.length || snap?.positions?.length);
    timer = setInterval(() => {
      if (visible() && busyAccount()) refresh();
    }, REFRESH_MS);
    timer?.unref?.();
    let soon = 0;
    const later = () => {
      clearTimeout(soon);
      soon = setTimeout(() => refresh(), 300);
      soon?.unref?.();
    };
    ctx.on('cell:ready', (cell) => {
      if (H) {
        pump();
        recomposeSoon();
      }
      if (cell === ctx.active()) later();
      else if (snap?.me) loadRef(cell.st.ref, cell);
      else drawCell(cell);
    });
    ctx.on('cell:active', () => later());
    ctx.on('tab:change', () => later());
    ctx.on('cell:indicators', (cell) => paintMarks(cell));
    ctx.on('replay:change', (info) => {
      syncHist(info);
      recompose();
    });
    // Bars the replay feeds: the orders on history are filled as they come
    ctx.on('cell:data', (cell, data) => {
      if (!H || data?.phase !== 'tick') return;
      pump();
      recomposeSoon();
    });
    ctx.on('resize', () => ctx.cells().forEach(syncTradeBar));
    ctx.on('theme', () => redrawAll());
    ctx.on('cell:dispose', (cell) => {
      layers.delete(cell.chart);
      bars.get(cell)?.remove();
      bars.delete(cell);
    });
    ctx.on('state:load', () => {
      view = saved().view || view;
      if (saved().open && !panel.shown) panel.show(true);
    });
    ctx.on('destroy', () => {
      clearInterval(timer);
      clearTimeout(soon);
      clearTimeout(toastTimer);
      clearTimeout(soonHist);
    });
    ctx.expose({ paper: { refresh, open: () => panel.show(true), close: () => panel.show(false), snapshot: () => snap } });
    // An order filled while the page is open: the host says so at once (a socket), not on the next poll
    if (typeof host?.subscribe === 'function') host.subscribe(() => refresh());
    // Loaded in the middle of a replay: the account on history starts at this moment
    if (histMode()) syncHist({ on: true, until: heldAt(ctx.active()), start: null });
    if (saved().open) panel.show(true);
    else refresh();
  },
};
