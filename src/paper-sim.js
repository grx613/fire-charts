// Fire Charts — paper trading on history: the account of a bar replay
// (features/paper.js). The browser fills the orders itself, on the bars the
// replay has shown, by the rules of the strategy tester:
//
//   - an order placed at the replay moment U is filled only by a bar that opens
//     at U or later (a signal of a closed bar is filled no earlier than the next
//     one); a bar is used once it is complete — the replay shows nothing else;
//   - a market order — at the open of that bar; a limit and a stop — at their
//     price inside the bar, and at the open when the bar opens beyond it (a gap:
//     a limit gets a better price, a stop a worse one);
//   - inside a bar the price goes open → one extreme → the other → close; with
//     a position the extreme that is worse for it comes first, so a stop loss
//     and a take profit in one bar — the stop; without a position — the extreme
//     nearer to the open;
//   - no leverage: everything in positions (shorts too) is not more than the
//     equity; no partial fills — an order that does not fit is refused whole.
//
// A session is a log of events — the user's actions at the replay moment and
// the bars that changed something — and the state is a fold of that log. A
// step back to the moment U drops every event after U, so the trades made "in
// the future" are gone and the state is the one the user had at U.
//
// Nothing here knows the page, the clock or the chart: bars come with their
// real start and end (`s`, `t`, ms) and the time of the chart (`ts`).

// The account's normalizer lives apart (paper-hist.js): the lazy stand-in uses it without the engine
import { SIM_RULES, normHist } from './paper-hist.js';

export { SIM_RULES, normHist };

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const pos0 = (v) => fin(v) && v > 0;
const round = (v, d = 10) => Number(v.toFixed(d));

/** A new session of the account: money `cash`, commission `fee` (%). */
export const newSession = ({ ccy, cash, fee }, from = null) => ({ ccy, cash0: cash, fee, from, events: [], seq: 0 });

/** The empty state a session starts from. */
export const startState = (ses) => ({ cash: ses.cash0, fee: ses.fee, pos: new Map(), orders: [], fills: [], refused: [], peak: ses.cash0, dd: 0 });

// ------------------------------------------------------------------ one fill
const equityOf = (st) => {
  let e = st.cash;
  for (const p of st.pos.values()) e += p.qty * p.mark;
  return e;
};
// Brackets of a position on the right side of the price: a long has its stop below and its target above
const goodSl = (qty, sl, price) => pos0(sl) && (qty > 0 ? sl < price : sl > price);
const goodTp = (qty, tp, price) => pos0(tp) && (qty > 0 ? tp > price : tp < price);

/**
 * Fill `qty` of `side` at `price` for symbol `ref` in bar `bar`. `src` is the
 * order (or { why: 'sl' | 'tp' } for a bracket). Returns false when refused.
 */
function fill(st, ref, side, qty, price, bar, src) {
  const p = st.pos.get(ref);
  const q0 = p ? p.qty : 0;
  const meta = src.meta || p?.meta || {};
  const dq = side === 'buy' ? qty : -qty;
  // A closing order and a bracket only reduce the position
  if (src.reduce) {
    if (!q0 || Math.sign(dq) === Math.sign(q0)) return 'drop';
    qty = Math.min(qty, Math.abs(q0));
  }
  const d = side === 'buy' ? qty : -qty;
  const q1 = round(q0 + d);
  const reducing = q0 !== 0 && Math.sign(d) !== Math.sign(q0) && Math.abs(q1) <= Math.abs(q0) && (q1 === 0 || Math.sign(q1) === Math.sign(q0));
  if (q1 < 0 && !meta.short && !reducing) return 'short';
  const fee = (qty * price * st.fee) / 100;
  const cash1 = side === 'buy' ? st.cash - qty * price - fee : st.cash + qty * price - fee;
  if (!reducing) {
    // No leverage: everything in positions, shorts too, is not more than the equity after the fill
    let exposure = Math.abs(q1) * price;
    let equity = cash1 + q1 * price;
    for (const [r, x] of st.pos) {
      if (r === ref) continue;
      exposure += Math.abs(x.qty) * x.mark;
      equity += x.qty * x.mark;
    }
    if (exposure > equity * (1 + 1e-9)) return 'funds';
  }
  let pnl = null;
  if (q0 !== 0 && Math.sign(d) !== Math.sign(q0)) {
    const closed = Math.min(Math.abs(d), Math.abs(q0));
    pnl = round((price - p.avg) * closed * Math.sign(q0) - fee, 8);
  }
  st.cash = round(cash1, 8);
  if (q1 === 0) st.pos.delete(ref);
  else {
    const flip = q0 === 0 || Math.sign(q1) !== Math.sign(q0);
    const avg = flip ? price : reducing ? p.avg : (p.avg * Math.abs(q0) + price * qty) / Math.abs(q1);
    const next = flip ? { ref, qty: q1, avg, sl: null, tp: null, bAt: bar.s, meta, mark: price } : { ...p, qty: q1, avg, mark: price };
    // An order's own stop loss and take profit go to the position it opens or adds to;
    // on the side that is wrong for the fill price (a gap) they are skipped, as in the tester
    if (!reducing && (src.sl || src.tp)) {
      if (goodSl(q1, src.sl, price)) next.sl = src.sl;
      if (goodTp(q1, src.tp, price)) next.tp = src.tp;
      next.bAt = Math.min(next.bAt ?? bar.s, bar.s);
    }
    st.pos.set(ref, next);
  }
  st.fills.push({ id: st.fills.length + 1, oid: src.id ?? null, ref, label: meta.label || ref, side, qty, price, fee: round(fee, 8), pnl, why: src.why, at: bar.ts, t: bar.t });
  const eq = equityOf(st);
  if (eq > st.peak) st.peak = eq;
  if (st.peak > 0) st.dd = Math.max(st.dd, ((st.peak - eq) / st.peak) * 100);
  return true;
}

// ------------------------------------------------------------------ one bar
// What waits for a price on this bar: { level, up, prio, kind, order? } —
// `up`: fires when the price rises to the level (a buy stop, a sell limit, the
// target of a long, the stop of a short), otherwise when it falls to it
function triggers(st, ref, bar) {
  const out = [];
  const p = st.pos.get(ref);
  if (p && p.bAt <= bar.s) {
    if (pos0(p.sl)) out.push({ level: p.sl, up: p.qty < 0, prio: 0, kind: 'sl' });
    if (pos0(p.tp)) out.push({ level: p.tp, up: p.qty > 0, prio: 1, kind: 'tp' });
  }
  for (const o of st.orders) {
    if (o.ref !== ref || o.at > bar.s) continue;
    if (o.type === 'market') out.push({ level: null, up: null, prio: 2, kind: 'order', order: o });
    else out.push({ level: o.price, up: o.type === 'limit' ? o.side === 'sell' : o.side === 'buy', prio: 2, kind: 'order', order: o });
  }
  return out;
}
const byPrio = (a, b) => a.prio - b.prio || (a.order && b.order ? a.order.n - b.order.n : 0);

function fire(st, ref, tr, price, bar) {
  if (tr.kind === 'order') {
    const o = tr.order;
    st.orders = st.orders.filter((x) => x !== o);
    const r = fill(st, ref, o.side, o.qty, price, bar, o);
    if (r !== true && r !== 'drop') st.refused.push({ id: o.id, ref, why: r, at: bar.ts, t: bar.t });
    return;
  }
  const p = st.pos.get(ref);
  if (!p) return;
  fill(st, ref, p.qty > 0 ? 'sell' : 'buy', Math.abs(p.qty), price, bar, { why: tr.kind, reduce: true, meta: p.meta });
}

/**
 * Apply one complete bar of symbol `ref` to the state: { s, t, ts, open, high,
 * low, close } (`s` and `t` — real start and end, ms). Returns the number of
 * changes it made (fills and refusals); 0 — the bar changed nothing.
 */
export function applyBar(st, ref, bar) {
  const before = st.fills.length + st.refused.length;
  const { open: o, high: h, low: l, close: c } = bar;
  if (![o, h, l, c].every(pos0)) return 0;
  // The open: market orders, and everything the price has already passed (a gap) — at the open
  for (let k = 0; k < SIM_RULES.steps; k++) {
    const hit = triggers(st, ref, bar)
      .filter((x) => x.level === null || (x.up ? o >= x.level : o <= x.level))
      .sort(byPrio)[0];
    if (!hit) break;
    fire(st, ref, hit, o, bar);
  }
  const p = st.pos.get(ref);
  const highFirst = p ? p.qty < 0 : Math.abs(h - o) <= Math.abs(o - l);
  const path = highFirst ? [o, h, l, c] : [o, l, h, c];
  for (let i = 1; i < path.length; i++) {
    const to = path[i];
    let cur = path[i - 1];
    if (to === cur) continue;
    const up = to > cur;
    let incl = false;
    for (let k = 0; k < SIM_RULES.steps; k++) {
      const hits = triggers(st, ref, bar).filter((x) => x.level !== null && x.up === up && (up ? (incl ? x.level >= cur : x.level > cur) && x.level <= to : (incl ? x.level <= cur : x.level < cur) && x.level >= to));
      if (!hits.length) break;
      hits.sort((a, b) => (up ? a.level - b.level : b.level - a.level) || byPrio(a, b));
      const hit = hits[0];
      fire(st, ref, hit, hit.level, bar);
      cur = hit.level;
      incl = true;
    }
  }
  return st.fills.length + st.refused.length - before;
}

// ------------------------------------------------------------------ the log
function applyEvent(st, e) {
  if (e.k === 'bar') return applyBar(st, e.ref, e);
  if (e.k === 'place') {
    st.orders.push({ ...e.order, at: e.t, n: e.n });
    return 1;
  }
  if (e.k === 'cancel') {
    st.orders = st.orders.filter((o) => o.id !== e.id);
    return 1;
  }
  if (e.k === 'update') {
    st.orders = st.orders.map((o) => (o.id === e.id ? { ...o, ...e.patch, at: e.t } : o));
    return 1;
  }
  if (e.k === 'brackets') {
    const p = st.pos.get(e.ref);
    if (p) st.pos.set(e.ref, { ...p, sl: e.sl, tp: e.tp, bAt: e.t });
    return 1;
  }
  if (e.k === 'fee') {
    st.fee = e.fee;
    return 1;
  }
  return 0;
}

/** The state of a session at the moment `until` (inclusive): its events up to it, folded. */
export function fold(ses, until = Infinity) {
  const st = startState(ses);
  for (const e of ses.events) if (e.t <= until) applyEvent(st, e);
  return st;
}

/** Add an event to the session and apply it to `st` (the state of the same session). */
export function record(ses, st, e) {
  if (ses.events.length >= SIM_RULES.events) return false;
  const ev = { ...e, n: ++ses.seq };
  ses.events.push(ev);
  applyEvent(st, ev);
  return true;
}

/**
 * Apply a bar and keep it in the log only when it changed something: a bar
 * that fills nothing changes nothing, so the fold does not need it.
 */
export function recordBar(ses, st, ref, bar) {
  if (ses.events.length >= SIM_RULES.events) return 0;
  const ev = { k: 'bar', ref, s: bar.s, t: bar.t, ts: bar.ts, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
  const changed = applyBar(st, ref, ev);
  if (changed) {
    ev.n = ++ses.seq;
    ses.events.push(ev);
  }
  return changed;
}

/** A step back to `until`: everything after it is forgotten. Returns the new state. */
export function rewind(ses, until) {
  ses.events = ses.events.filter((e) => e.t <= until);
  return fold(ses);
}

/** The moment from which bars of `ref` must be read again after a rewind: the end of its last kept bar, else its earliest kept order. */
export function resumeAt(ses, ref) {
  let bar = -Infinity;
  let order = Infinity;
  for (const e of ses.events) {
    if (e.k === 'bar' && e.ref === ref) bar = Math.max(bar, e.t);
    else if (e.k === 'place' && e.order.ref === ref) order = Math.min(order, e.t);
  }
  return bar > -Infinity ? bar : order < Infinity ? order : null;
}

// ------------------------------------------------------------------ checks at placement
/**
 * Check an order before it goes into the log: { ok, error? }. `sym` — what the
 * host knows of the symbol ({ supported, short, frac, ccy }), `last` — the last
 * shown close. Errors: 'unsupported', 'ccy', 'qty', 'price', 'marketable', 'sl',
 * 'tp', 'short', 'open', 'last'.
 */
export function checkOrder(st, ccy, sym, order, last) {
  if (!sym || sym.supported === false) return { ok: false, error: 'unsupported' };
  if (sym.ccy && sym.ccy !== ccy) return { ok: false, error: 'ccy' };
  const { side, type, qty } = order;
  if (side !== 'buy' && side !== 'sell') return { ok: false, error: 'side' };
  if (!['market', 'limit', 'stop'].includes(type)) return { ok: false, error: 'type' };
  if (!pos0(qty) || qty > SIM_RULES.qtyMax || (!sym.frac && !Number.isInteger(qty))) return { ok: false, error: 'qty' };
  if (!pos0(last)) return { ok: false, error: 'last' };
  if (type !== 'market' && !pos0(order.price)) return { ok: false, error: 'price' };
  if (type === 'stop' && (side === 'buy' ? order.price <= last : order.price >= last)) return { ok: false, error: 'marketable' };
  const ref = type === 'market' ? last : order.price;
  const dir = side === 'buy' ? 1 : -1;
  if (order.sl !== undefined && order.sl !== null && !goodSl(dir, order.sl, ref)) return { ok: false, error: 'sl' };
  if (order.tp !== undefined && order.tp !== null && !goodTp(dir, order.tp, ref)) return { ok: false, error: 'tp' };
  if (!sym.short && side === 'sell' && !order.reduce) {
    const held = st.pos.get(order.ref)?.qty || 0;
    const selling = st.orders.filter((o) => o.ref === order.ref && o.side === 'sell' && !o.reduce).reduce((s, o) => s + o.qty, 0);
    if (qty + selling > held + 1e-9) return { ok: false, error: 'short' };
  }
  if (st.orders.length >= SIM_RULES.orders) return { ok: false, error: 'open' };
  return { ok: true };
}

/** Brackets of a position: { ok, error? } — the stop and the target on the right side of the last price. */
export function checkBrackets(st, ref, { sl, tp }, last) {
  const p = st.pos.get(ref);
  if (!p) return { ok: false, error: 'position' };
  const at = pos0(last) ? last : p.mark;
  if (sl !== null && sl !== undefined && !goodSl(p.qty, sl, at)) return { ok: false, error: 'sl' };
  if (tp !== null && tp !== undefined && !goodTp(p.qty, tp, at)) return { ok: false, error: 'tp' };
  return { ok: true };
}

// ------------------------------------------------------------------ what the panel shows
/** Figures of the closed trades: { trades, winRate, profitFactor, maxDrawdownPercent, best, worst, fees }. */
export function simStats(st) {
  let n = 0;
  let wins = 0;
  let gp = 0;
  let gl = 0;
  let best = null;
  let worst = null;
  let fees = 0;
  for (const f of st.fills) {
    fees += f.fee;
    if (f.pnl === null) continue;
    n++;
    if (f.pnl > 0) {
      wins++;
      gp += f.pnl;
    } else gl -= f.pnl;
    if (best === null || f.pnl > best) best = f.pnl;
    if (worst === null || f.pnl < worst) worst = f.pnl;
  }
  return { trades: n, wins, winRate: n ? (wins / n) * 100 : null, profitFactor: gl > 0 ? gp / gl : null, maxDrawdownPercent: round(st.dd, 6), best, worst, fees: round(fees, 8) };
}

/**
 * The account as the paper panel draws it (the shape of the host's answer):
 * { account, positions, orders, fills, stats }. `prices` — ref → the last shown
 * close (a symbol that is not on any chart is valued at its last fill).
 */
export function simView(st, ses, prices = new Map()) {
  let value = 0;
  let invested = 0;
  const positions = [...st.pos.values()].map((p) => {
    const last = pos0(prices.get(p.ref)) ? prices.get(p.ref) : p.mark;
    const pnl = (last - p.avg) * p.qty;
    value += p.qty * last;
    invested += Math.abs(p.qty) * last;
    return { ref: p.ref, label: p.meta?.label || p.ref, qty: p.qty, avg: p.avg, last, pnl, percent: ((last / p.avg - 1) * 100 * Math.sign(p.qty)), sl: p.sl, tp: p.tp, digits: p.meta?.digits ?? null, ccy: ses.ccy, delay: 0 };
  });
  const equity = st.cash + value;
  const profit = equity - ses.cash0;
  return {
    account: { ccy: ses.ccy, start: ses.cash0, cash: st.cash, equity, invested, profit, percent: ses.cash0 > 0 ? (profit / ses.cash0) * 100 : 0, fee: st.fee },
    positions,
    orders: st.orders.map((o) => ({ id: o.id, ref: o.ref, label: o.meta?.label || o.ref, side: o.side, type: o.type, qty: o.qty, price: o.price ?? null, sl: o.sl ?? null, tp: o.tp ?? null, created: o.at, digits: o.meta?.digits ?? null, reduce: Boolean(o.reduce) })),
    fills: st.fills.slice().reverse(),
    stats: simStats(st),
  };
}

/** The result of a finished session for the slice, or null when nothing was traded. */
export function sessionResult(st, ses, prices, { a, b }) {
  if (!st.fills.length) return null;
  const v = simView(st, ses, prices);
  const s = v.stats;
  return { a, b, f: ses.cash0, t: round(Math.max(0, v.account.equity), 6), n: s.trades, w: s.wins, c: s.fees, y: ses.ccy };
}
