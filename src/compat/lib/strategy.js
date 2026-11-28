// Fire Charts — Pine Script compatible mode: strategies. strategy() with its
// settings, the orders (strategy.entry, strategy.order, strategy.exit,
// strategy.close, strategy.close_all, strategy.cancel, strategy.cancel_all),
// the risk rules (strategy.risk.*), the state of the position and of the trades
// (strategy.position_size, strategy.equity, strategy.closedtrades.*…) and the
// broker emulator that fills the orders over the candles by the rules of the
// language. Names and behavior follow the language; the code is ours.
// docs/COMPAT.md, "Strategies".
//
// How a run goes (index.js calls the broker around each candle):
//   broker.fill(i)   — the orders waiting from the earlier candles are filled on
//                     candle i: market ones at its open, the others where the
//                     price inside the candle reaches them; then the position is
//                     valued at the close — this is what the script sees on i;
//   the script runs on candle i and places, changes or cancels orders;
//   broker.settle(i) — with process_orders_on_close (or close(immediately))
//                     the orders of candle i are filled at its close.
// Nothing here reads a candle later than the one being filled.
import { def, defVar, defBar, defConst } from '../registry.js';
import { fail } from '../errors.js';
import { num, int, truthy, isNa, textOf, spend } from '../values.js';
import { declare } from './core.js';
import { langTimes } from './time.js';

/** Caps of one run of a strategy: closed trades, waiting orders (entries and orders; exits — as many again). */
export const STRATEGY_LIMITS = Object.freeze({ trades: 20000, orders: 5000, fills: 2000 });

// ---------------------------------------------------------------- constants
defConst('strategy.long', 'long');
defConst('strategy.short', 'short');
defConst('strategy.direction.long', 'long');
defConst('strategy.direction.short', 'short');
defConst('strategy.direction.all', 'all');
defConst('strategy.fixed', 'fixed');
defConst('strategy.cash', 'cash');
defConst('strategy.percent_of_equity', 'percent_of_equity');
defConst('strategy.commission.percent', 'percent');
defConst('strategy.commission.cash_per_contract', 'cash_per_contract');
defConst('strategy.commission.cash_per_order', 'cash_per_order');
defConst('strategy.oca.cancel', 'cancel');
defConst('strategy.oca.reduce', 'reduce');
defConst('strategy.oca.none', 'none');

// ---------------------------------------------------------------- the declaration and its settings
const STRATEGY_PARAMS = 'title, shorttitle?, overlay?, format?, precision?, scale?, pyramiding?, calc_on_order_fills?, calc_on_every_tick?, max_bars_back?, backtest_fill_limits_assumption?, default_qty_type?, default_qty_value?, initial_capital?, currency?, slippage?, commission_type?, commission_value?, process_orders_on_close?, close_entries_rule?, margin_long?, margin_short?, explicit_plot_zorder?, max_lines_count?, max_labels_count?, max_boxes_count?, calc_bars_count?, risk_free_rate?, use_bar_magnifier?, fill_orders_on_standard_ohlc?, max_polylines_count?, dynamic_requests?, behind_chart?';
const PARAM_INDEX = new Map(STRATEGY_PARAMS.split(',').map((s, k) => [s.trim().replace(/\?$/, ''), k]));
const QTY_TYPES = new Set(['fixed', 'cash', 'percent_of_equity']);
const COMMISSION_TYPES = new Set(['percent', 'cash_per_contract', 'cash_per_order']);
/**
 * The settings of strategy() as a run uses them: what is written in place,
 * the defaults of the language for the rest (margins: 100% in version 6, none
 * in version 5). A setting that is not a constant keeps its default.
 */
export function strategySettings(read, version) {
  const number = (name, dflt, ok) => {
    const v = read(name);
    return typeof v === 'number' && v - v === 0 && ok(v) ? v : dflt;
  };
  const text = (name, dflt, set) => {
    const v = read(name);
    return typeof v === 'string' && set.has(v) ? v : dflt;
  };
  const margin = version === 5 ? 0 : 100;
  const close = read('process_orders_on_close');
  const rule = read('close_entries_rule');
  const cur = read('currency');
  return {
    capital: number('initial_capital', 1000000, (v) => v > 0),
    qtyType: text('default_qty_type', 'fixed', QTY_TYPES),
    qtyValue: number('default_qty_value', 1, (v) => v > 0),
    pyramiding: Math.trunc(number('pyramiding', 0, (v) => v >= 0)),
    commissionType: text('commission_type', 'percent', COMMISSION_TYPES),
    commissionValue: number('commission_value', 0, (v) => v >= 0),
    slippage: Math.trunc(number('slippage', 0, (v) => v >= 0)),
    onClose: close === true,
    closeRule: typeof rule === 'string' && rule.toUpperCase() === 'ANY' ? 'ANY' : 'FIFO',
    marginLong: number('margin_long', margin, (v) => v >= 0),
    marginShort: number('margin_short', margin, (v) => v >= 0),
    currency: typeof cur === 'string' && cur ? cur : 'NONE',
    fillLimits: Math.trunc(number('backtest_fill_limits_assumption', 0, (v) => v >= 0)),
    version: version === 5 ? 5 : 6,
  };
}
const declared = declare('strategy');
def('strategy', STRATEGY_PARAMS, () => undefined, {
  top: true,
  hook: (cc, node, args) => {
    declared(cc, node, args);
    cc.meta.overlayGiven = args[2] !== null && args[2] !== undefined;
    cc.meta.strategy = strategySettings((name) => cc.constOf(args[PARAM_INDEX.get(name)]), cc.version);
  },
});
// strategy.* is for strategies only (the language does not compile it in an indicator)
const strategyOnly = (cc, node) => {
  if (cc.meta.kind !== 'strategy') throw fail('E_STRATEGY_ONLY', node, { name: nameOf(node) });
};
const nameOf = (node) => {
  const parts = [];
  for (let c = node.callee; c; c = c.obj) {
    if (c.t === 'id') {
      parts.unshift(c.name);
      break;
    }
    if (c.t !== 'member') break;
    parts.unshift(c.name);
  }
  return parts.join('.');
};
const brokerOf = (rt) => rt.strat;
const when = (v) => v === undefined || truthy(v);
const price = (v) => {
  const x = num(v);
  return x - x === 0 ? x : NaN;
};
const textArg = (v) => (v === undefined || isNa(v) ? '' : textOf(v).slice(0, 200));
const dirOf = (v, node) => {
  if (v === 'long' || v === true) return 1;
  if (v === 'short' || v === false) return -1;
  throw fail('E_ARG_TYPE', node, { name: nameOf(node), arg: 'direction' });
};
const flag = (v) => v === true || (typeof v === 'number' && v !== 0 && v === v);

// ---------------------------------------------------------------- orders
const ORDER = 'id, direction, qty?, limit?, stop?, oca_name?, oca_type?, comment?, alert_message?, disable_alert?, when?';
// alert_message and disable_alert of an order: the message of the alert on its fill (compat/alerts.js, fillTexts)
const alertOf = (msg, off) => ({ alert: textArg(msg), mute: flag(off) });
def('strategy.entry', ORDER, (rt, st, a, node) => {
  if (when(a[10])) brokerOf(rt).entry('entry', textArg(a[0]), dirOf(a[1], node), price(a[2]), price(a[3]), price(a[4]), textArg(a[5]), a[6], textArg(a[7]), node, alertOf(a[8], a[9]));
}, { hook: strategyOnly });
def('strategy.order', ORDER, (rt, st, a, node) => {
  if (when(a[10])) brokerOf(rt).entry('order', textArg(a[0]), dirOf(a[1], node), price(a[2]), price(a[3]), price(a[4]), textArg(a[5]), a[6], textArg(a[7]), node, alertOf(a[8], a[9]));
}, { hook: strategyOnly });
// The price arguments of strategy.exit, in the order of its parameters
const EXIT = 'id, from_entry?, qty?, qty_percent?, profit?, limit?, loss?, stop?, trail_price?, trail_points?, trail_offset?, oca_name?, comment?, comment_profit?, comment_loss?, comment_trailing?, alert_message?, alert_profit?, alert_loss?, alert_trailing?, disable_alert?, when?';
def('strategy.exit', EXIT, (rt, st, a, node) => {
  if (!when(a[21])) return;
  brokerOf(rt).exit({
    id: textArg(a[0]),
    from: textArg(a[1]),
    qty: price(a[2]),
    pct: price(a[3]),
    profit: price(a[4]),
    limit: price(a[5]),
    loss: price(a[6]),
    stop: price(a[7]),
    trailPrice: price(a[8]),
    trailPoints: price(a[9]),
    trailOffset: price(a[10]),
    oca: textArg(a[11]),
    comment: textArg(a[12]),
    commentProfit: textArg(a[13]),
    commentLoss: textArg(a[14]),
    commentTrail: textArg(a[15]),
    alert: textArg(a[16]),
    alertProfit: textArg(a[17]),
    alertLoss: textArg(a[18]),
    alertTrail: textArg(a[19]),
    mute: flag(a[20]),
  }, node);
}, {
  hook: (cc, node, args) => {
    strategyOnly(cc, node);
    // A price to exit at must be given: a target, a stop or a trailing stop (a market exit is strategy.close)
    const has = (k) => args[k] !== null && args[k] !== undefined;
    if (!(has(4) || has(5) || has(6) || has(7) || (has(10) && (has(8) || has(9))))) throw fail('E_EXIT_PRICE', node, { name: 'strategy.exit' });
  },
});
def('strategy.close', 'id, comment?, qty?, qty_percent?, alert_message?, immediately?, disable_alert?, when?', (rt, st, a) => {
  if (when(a[7])) brokerOf(rt).close(textArg(a[0]), price(a[2]), price(a[3]), textArg(a[1]), flag(a[5]), alertOf(a[4], a[6]));
}, { hook: strategyOnly });
def('strategy.close_all', 'comment?, alert_message?, immediately?, disable_alert?, when?', (rt, st, a) => {
  if (when(a[4])) brokerOf(rt).close(null, NaN, NaN, textArg(a[0]), flag(a[2]), alertOf(a[1], a[3]));
}, { hook: strategyOnly });
def('strategy.cancel', 'id, when?', (rt, st, a) => {
  if (when(a[1])) brokerOf(rt).cancel(textArg(a[0]));
}, { hook: strategyOnly });
def('strategy.cancel_all', 'when?', (rt, st, a) => {
  if (when(a[0])) brokerOf(rt).cancel(null);
}, { hook: strategyOnly });

// ---------------------------------------------------------------- risk rules
const riskType = (v) => (v === 'percent_of_equity' ? 'percent' : 'cash');
def('strategy.risk.allow_entry_in', 'value', (rt, st, a) => {
  brokerOf(rt).risk.allow = a[0] === 'long' || a[0] === 'short' ? a[0] : 'all';
}, { hook: strategyOnly });
def('strategy.risk.max_position_size', 'contracts', (rt, st, a) => {
  const v = num(a[0]);
  if (v > 0) brokerOf(rt).risk.maxSize = v;
}, { hook: strategyOnly });
def('strategy.risk.max_drawdown', 'value, type, alert_message?', (rt, st, a) => {
  const v = num(a[0]);
  if (v >= 0) brokerOf(rt).risk.maxDrawdown = { value: v, type: riskType(a[1]) };
}, { hook: strategyOnly });
def('strategy.risk.max_intraday_loss', 'value, type, alert_message?', (rt, st, a) => {
  const v = num(a[0]);
  if (v >= 0) brokerOf(rt).risk.maxDayLoss = { value: v, type: riskType(a[1]) };
}, { hook: strategyOnly });
def('strategy.risk.max_intraday_filled_orders', 'count, alert_message?', (rt, st, a) => {
  const v = int(a[0]);
  if (v > 0) brokerOf(rt).risk.maxDayFills = v;
}, { hook: strategyOnly });
def('strategy.risk.max_cons_loss_days', 'count, alert_message?', (rt, st, a) => {
  const v = int(a[0]);
  if (v > 0) brokerOf(rt).risk.maxLossDays = v;
}, { hook: strategyOnly });

// ---------------------------------------------------------------- helpers of the language
// One currency: the prices are in the account currency, there is nothing to convert
def('strategy.convert_to_account', 'value', (rt, st, a) => num(a[0]), { hook: strategyOnly });
def('strategy.convert_to_symbol', 'value', (rt, st, a) => num(a[0]), { hook: strategyOnly });
def('strategy.default_entry_qty', 'fill_price', (rt, st, a) => brokerOf(rt).defaultQty(num(a[0])), { hook: strategyOnly });

// ---------------------------------------------------------------- the state: series by candle
// What the script sees on candle j: the state after the fills of j, valued at its close
const S = (fn) => (rt, j) => (rt.strat && j >= 0 && j <= rt.i ? fn(rt.strat, j) : NaN);
defBar('strategy.position_size', S((b, j) => b.col.size[j]));
defBar('strategy.position_avg_price', S((b, j) => b.col.avg[j]));
defBar('strategy.openprofit', S((b, j) => b.col.op[j]));
defBar('strategy.openprofit_percent', S((b, j) => {
  const base = b.cfg.capital + b.sum(j, 'net');
  return base ? (b.col.op[j] / base) * 100 : NaN;
}));
defBar('strategy.netprofit', S((b, j) => b.sum(j, 'net')));
defBar('strategy.netprofit_percent', S((b, j) => (b.sum(j, 'net') / b.cfg.capital) * 100));
defBar('strategy.grossprofit', S((b, j) => b.sum(j, 'gp')));
defBar('strategy.grossprofit_percent', S((b, j) => (b.sum(j, 'gp') / b.cfg.capital) * 100));
defBar('strategy.grossloss', S((b, j) => b.sum(j, 'gl')));
defBar('strategy.grossloss_percent', S((b, j) => (b.sum(j, 'gl') / b.cfg.capital) * 100));
defBar('strategy.equity', S((b, j) => b.cfg.capital + b.sum(j, 'net') + b.col.op[j]));
defBar('strategy.closedtrades', S((b, j) => b.col.closed[j]));
defBar('strategy.opentrades', S((b, j) => b.col.opened[j]));
defBar('strategy.wintrades', S((b, j) => b.sum(j, 'win')));
defBar('strategy.losstrades', S((b, j) => b.sum(j, 'loss')));
defBar('strategy.eventrades', S((b, j) => b.sum(j, 'even')));
defBar('strategy.max_drawdown', S((b, j) => b.col.dd[j]));
defBar('strategy.max_drawdown_percent', S((b, j) => b.col.ddp[j]));
defBar('strategy.max_runup', S((b, j) => b.col.ru[j]));
defBar('strategy.max_runup_percent', S((b, j) => b.col.rup[j]));
defBar('strategy.max_contracts_held_all', S((b, j) => b.col.held[j]));
defBar('strategy.max_contracts_held_long', S((b, j) => b.col.heldLong[j]));
defBar('strategy.max_contracts_held_short', S((b, j) => b.col.heldShort[j]));
defBar('strategy.margin_liquidation_price', S((b, j) => b.col.liq[j]));
const avg = (b, j, total, count) => {
  const k = b.sum(j, count);
  return k ? b.sum(j, total) / k : NaN;
};
defBar('strategy.avg_trade', S((b, j) => avg(b, j, 'net', 'count')));
defBar('strategy.avg_trade_percent', S((b, j) => avg(b, j, 'pct', 'count')));
defBar('strategy.avg_winning_trade', S((b, j) => avg(b, j, 'gp', 'win')));
defBar('strategy.avg_winning_trade_percent', S((b, j) => avg(b, j, 'winPct', 'win')));
defBar('strategy.avg_losing_trade', S((b, j) => avg(b, j, 'gl', 'loss')));
defBar('strategy.avg_losing_trade_percent', S((b, j) => avg(b, j, 'lossPct', 'loss')));
defBar('strategy.position_entry_name', (rt, j) => (rt.strat && j >= 0 && j <= rt.i ? rt.strat.col.name[j] || '' : ''));
defVar('strategy.initial_capital', (rt) => (rt.strat ? rt.strat.cfg.capital : NaN));
defVar('strategy.account_currency', (rt) => (rt.strat && rt.strat.cfg.currency !== 'NONE' ? rt.strat.cfg.currency : rt.sym.currency));
defVar('strategy.closedtrades.first_index', () => 0);
defVar('strategy.opentrades.capital_held', (rt) => (rt.strat ? rt.strat.capitalHeld() : NaN));

// ---------------------------------------------------------------- trades: strategy.closedtrades.*(n), strategy.opentrades.*(n)
// n counts from 0, the oldest trade; a number out of the list gives na
const TRADE_FIELDS = {
  entry_price: (t) => t.entryPrice,
  entry_bar_index: (t) => t.entryIndex,
  // A time the script compares with `time`: of the bar as the language sees it (lib/time.js), not its stamp
  entry_time: (t, rt) => langTimes(rt).t[t.entryIndex] ?? NaN,
  entry_id: (t) => t.entryId,
  entry_comment: (t) => t.entryComment,
  size: (t) => (t.side === 'long' ? t.qty : -t.qty),
  profit: (t) => t.profit,
  profit_percent: (t) => t.percent,
  commission: (t) => t.fees,
  max_runup: (t) => t.maxRunup,
  max_runup_percent: (t) => t.maxRunupPercent,
  max_drawdown: (t) => t.maxDrawdown,
  max_drawdown_percent: (t) => t.maxDrawdownPercent,
};
const EXIT_FIELDS = {
  exit_price: (t) => t.exitPrice,
  exit_bar_index: (t) => t.exitIndex,
  exit_time: (t, rt) => langTimes(rt).t[t.exitIndex] ?? NaN,
  exit_id: (t) => t.exitId,
  exit_comment: (t) => t.exitComment,
};
const TEXT_FIELDS = new Set(['entry_id', 'entry_comment', 'exit_id', 'exit_comment']);
for (const [field, get] of Object.entries({ ...TRADE_FIELDS, ...EXIT_FIELDS })) {
  def(`strategy.closedtrades.${field}`, 'trade_num', (rt, st, a) => {
    const t = rt.strat.closedTrade(int(a[0]));
    return t ? get(t, rt) : TEXT_FIELDS.has(field) ? '' : NaN;
  }, { hook: strategyOnly });
}
for (const [field, get] of Object.entries(TRADE_FIELDS)) {
  def(`strategy.opentrades.${field}`, 'trade_num', (rt, st, a) => {
    const t = rt.strat.openTrade(int(a[0]));
    return t ? get(t, rt) : TEXT_FIELDS.has(field) ? '' : NaN;
  }, { hook: strategyOnly });
}

// ---------------------------------------------------------------- the broker emulator
// The rules (docs/COMPAT.md, "How orders are filled"):
// - A market order is filled at the next tick after the script that placed it:
//   on history, at the open of the next candle; with process_orders_on_close
//   (or strategy.close(immediately = true)) — at the close of the same candle.
// - Inside a candle the price goes open → the extreme nearer to the open → the
//   other extreme → close (a tie — the high first), without gaps: a limit or a
//   stop is filled at its own price when the way reaches it, and at the price of
//   the tick when that tick is already past it (a gap at the open: a stop gets a
//   worse price, a limit a better one).
// - Slippage (ticks) makes market and stop fills worse; limits fill at their
//   price or better. Commission is paid on every fill.
// - Orders live until they are filled or cancelled; a call with the same id
//   changes the waiting order.
const EPS = 1e-9;

/** A broker for one run of a strategy. cfg — strategySettings(); rt — the run (index.js). */
export function startBroker(cfg, rt) {
  const n = rt.n;
  const { o: O, h: H, l: L, c: C, t: T } = rt;
  const step = rt.sym.mintick > 0 ? rt.sym.mintick : 0.01; // a tick of the price
  const lot = rt.sym.mincontract > 0 ? rt.sym.mincontract : 0;
  const slip = cfg.slippage * step;
  const fillGap = cfg.fillLimits * step;
  const maxEntries = Math.max(1, cfg.pyramiding);
  const relative = cfg.version >= 6; // v6: of an absolute and a relative level the one reached first; v5: the absolute one
  const col = {
    size: new Float64Array(n),
    avg: new Float64Array(n).fill(NaN),
    op: new Float64Array(n),
    closed: new Int32Array(n),
    opened: new Int32Array(n),
    dd: new Float64Array(n),
    ddp: new Float64Array(n),
    ru: new Float64Array(n),
    rup: new Float64Array(n),
    held: new Float64Array(n),
    heldLong: new Float64Array(n),
    heldShort: new Float64Array(n),
    liq: new Float64Array(n).fill(NaN),
    name: new Array(n),
  };
  const report = new Float64Array(n); // equity after everything of a candle, at its close
  const closed = []; // closed trades, in the order of their exits
  const sums = { net: [], gp: [], gl: [], win: [], loss: [], even: [], count: [], pct: [], winPct: [], lossPct: [] };
  const total = { net: 0, gp: 0, gl: 0, win: 0, loss: 0, even: 0, count: 0, pct: 0, winPct: 0, lossPct: 0 };
  const open = []; // open trades, the oldest first
  const orders = []; // waiting entry / order / close orders, in the order they were placed
  const exits = new Map(); // id → a waiting exit order (insertion order — the order of placing)
  const risk = { allow: 'all', maxSize: NaN, maxDrawdown: null, maxDayLoss: null, maxDayFills: NaN, maxLossDays: NaN };
  let seq = 0;
  let net = 0; // closed profit
  let skipped = 0;
  let stopped = ''; // a risk rule stopped the trading: its name
  let paused = false; // an intraday risk rule stopped the trading until the next day
  let peak = cfg.capital;
  let trough = cfg.capital;
  let maxDD = 0;
  let maxDDp = 0;
  let maxRU = 0;
  let maxRUp = 0;
  let heldAll = 0;
  let heldLong = 0;
  let heldShort = 0;
  let day = NaN;
  let dayStart = cfg.capital;
  let dayFills = 0;
  let lossDays = 0;
  let lastClose = NaN;
  let blocked = new Set(); // entries that cannot be filled now (pyramiding): skipped until something fills
  const fills = []; // fills of orders, for the alerts of the strategy (noteFill)

  const stamp = (i) => (T[i] - T[i] === 0 ? T[i] : null);
  const lotDown = (q) => (lot > 0 ? Math.floor(q / lot + EPS) * lot : q);
  const size = () => {
    let s = 0;
    for (const t of open) s += t.dir * t.qty;
    return Math.abs(s) < EPS ? 0 : s;
  };
  const openValue = (p) => {
    let v = 0;
    for (const t of open) v += (p - t.price) * t.qty * t.dir - t.fee;
    return v;
  };
  const equityAt = (p) => cfg.capital + net + (open.length && p - p === 0 ? openValue(p) : 0);
  const fee = (qty, p) => (cfg.commissionType === 'cash_per_order' ? cfg.commissionValue : cfg.commissionType === 'cash_per_contract' ? qty * cfg.commissionValue : (qty * p * cfg.commissionValue) / 100);
  const marginOf = (dir) => (dir > 0 ? cfg.marginLong : cfg.marginShort) / 100;
  const defaultQty = (p) => {
    if (cfg.qtyType === 'fixed') return cfg.qtyValue;
    if (!(p > 0)) return NaN;
    if (cfg.qtyType === 'cash') return lotDown(cfg.qtyValue / p);
    return lotDown((equityAt(lastClose) * cfg.qtyValue) / 100 / p);
  };
  const working = () => !stopped && !paused;

  // ------------------------------------------------------------ fills
  // One fill of an order at `p`: `legs` — [trade, qty] closed by it, `add` — the quantity of a new trade
  function execute(legs, add, dir, p, i, info) {
    let all = add;
    for (const [, q] of legs) all += q;
    if (!(all > EPS)) return false;
    if (closed.length + legs.length > STRATEGY_LIMITS.trades) throw fail('E_TRADES', info.node || { line: 1, col: 1 }, { max: STRATEGY_LIMITS.trades });
    const cost = fee(all, p);
    const before = size();
    for (const [t, q] of legs) closeLeg(t, q, p, i, (cost * q) / all, info);
    if (add > EPS) openTrade(dir, add, p, i, (cost * add) / all, info);
    noteFill(before, all, p, i, info);
    dayFills++;
    blocked = new Set();
    return true;
  }
  // A fill for the alerts of the strategy (compat/alerts.js, fillTexts): what the placeholders
  // {{strategy.order.*}} and {{strategy.market_position*}} of its message say; the newest
  // STRATEGY_LIMITS.fills are kept (a check reads the latest bars)
  function noteFill(before, qty, p, i, info) {
    const after = size();
    const o = info.order;
    fills.push({
      i, qty, price: p, before, after,
      action: after > before ? 'buy' : 'sell',
      id: o ? o.id : info.exitId,
      comment: (o ? o.comment : info.exitComment) || '',
      alert: info.alert || '',
      mute: Boolean(info.mute),
    });
    if (fills.length > STRATEGY_LIMITS.fills * 2) fills.splice(0, fills.length - STRATEGY_LIMITS.fills);
  }
  function closeLeg(t, q, p, i, exitFee, info) {
    const part = Math.min(1, q / t.qty);
    const entryFee = t.fee * part;
    t.fee -= entryFee;
    // The best and the worst of the trade include its exit price
    mark(t, p);
    const gross = (p - t.price) * q * t.dir;
    const profit = gross - entryFee - exitFee;
    net += profit;
    const value = q * t.price;
    const percent = value ? (profit / value) * 100 : 0;
    const rec = {
      side: t.dir > 0 ? 'long' : 'short', qty: q,
      entryId: t.id, entryComment: t.comment, entryIndex: t.index, entryTime: stamp(t.index), entryPrice: t.price,
      exitId: info.exitId, exitComment: info.exitComment, exitIndex: i, exitTime: stamp(i), exitPrice: p,
      reason: info.reason, profit, percent, fees: entryFee + exitFee, bars: i - t.index, equity: cfg.capital + net,
      maxRunup: t.up * q, maxRunupPercent: t.price ? (t.up / t.price) * 100 : 0,
      maxDrawdown: t.down * q, maxDrawdownPercent: t.price ? (t.down / t.price) * 100 : 0,
    };
    closed.push(rec);
    total.net += profit;
    total.count++;
    total.pct += percent;
    if (profit > 0) {
      total.gp += profit;
      total.win++;
      total.winPct += percent;
    } else if (profit < 0) {
      total.gl -= profit;
      total.loss++;
      total.lossPct -= percent;
    } else total.even++;
    for (const k of Object.keys(sums)) sums[k].push(total[k]);
    t.qty -= q;
    if (t.qty <= EPS * Math.max(1, q)) {
      t.qty = 0;
      open.splice(open.indexOf(t), 1);
      for (const x of exits.values()) x.brackets.delete(t);
    } else fitReserves(t);
    tidyExits();
  }
  function openTrade(dir, q, p, i, entryFee, info) {
    const t = { id: info.entryId, comment: info.entryComment, dir, qty: q, price: p, index: i, fee: entryFee, up: 0, down: 0, reserved: 0, done: new Set() };
    open.push(t);
    const s = Math.abs(size());
    if (s > heldAll) heldAll = s;
    if (dir > 0 && s > heldLong) heldLong = s;
    if (dir < 0 && s > heldShort) heldShort = s;
    // Exits waiting for this entry order, and exits of the whole position, take the new trade
    for (const x of exits.values()) {
      if (x.waits.has(info.order)) x.waits.delete(info.order);
      else if (!(x.from === '' && open.length > 1)) continue;
      reserve(x, t);
    }
  }
  // The best and the worst of an open trade per unit, at the price p
  const mark = (t, p) => {
    const gain = (p - t.price) * t.dir;
    if (gain > t.up) t.up = gain;
    if (-gain > t.down) t.down = -gain;
  };

  // Quantity to close: [trade, qty] from the trades of `pick`. FIFO — the oldest trades of the position
  // first, whatever trade the order names (the default rule); ANY — the trades it names
  function legsOf(qty, pick) {
    const legs = [];
    let left = qty;
    const from = cfg.closeRule === 'FIFO' ? open : open.filter(pick);
    for (const t of from) {
      if (left <= EPS) break;
      const q = Math.min(t.qty, left);
      legs.push([t, q]);
      left -= q;
    }
    return legs;
  }
  const qtyOf = (trades) => trades.reduce((s, t) => s + t.qty, 0);

  // An entry (strategy.entry) or an order (strategy.order) is filled at p; false — it cannot be now
  function fillOrder(o, p, i) {
    const pos = size();
    const info = { order: o, entryId: o.id, entryComment: o.comment, exitId: o.id, exitComment: o.comment, reason: 'reverse', node: o.node, alert: o.alert, mute: o.mute };
    let legs = [];
    let add = o.qty;
    if (o.kind === 'entry') {
      if (pos * o.dir < 0) legs = open.map((t) => [t, t.qty]);
      else if (pos * o.dir > 0 && open.length >= maxEntries) return false;
      if (o.closeOnly) add = 0;
    } else if (pos * o.dir < 0) {
      // strategy.order nets with the position: it closes first, the rest opens the other way
      const shut = Math.min(o.qty, Math.abs(pos));
      legs = legsOf(shut, () => true);
      add = o.qty - shut;
      info.reason = 'signal';
    }
    if (add > 0 && risk.maxSize > 0) add = Math.max(0, Math.min(add, risk.maxSize - (pos * o.dir > 0 ? Math.abs(pos) : 0)));
    if (!legs.length && !(add > EPS)) return false;
    execute(legs, add, o.dir, p, i, info);
    drop(o);
    oca(o, o.qty);
    return true;
  }
  // A close (strategy.close / close_all) at p
  function fillClose(o, p, i) {
    drop(o);
    const mine = o.id === null ? open : open.filter((t) => t.id === o.id);
    const have = qtyOf(mine);
    if (!(have > EPS)) return;
    let q = have;
    if (o.qty > 0) q = Math.min(o.qty, have);
    else if (o.pct >= 0) q = Math.min(have, lotDown((have * o.pct) / 100));
    const legs = legsOf(q, (t) => o.id === null || t.id === o.id);
    execute(legs, 0, 0, p, i, { exitId: o.id === null ? 'Close all' : o.id, exitComment: o.comment, reason: 'signal', node: o.node, alert: o.alert, mute: o.mute });
  }
  // One side of an exit bracket at p: closes its reserved quantity of the trade
  function fillBracket(x, t, b, p, i, kind) {
    x.brackets.delete(t);
    t.done.add(x.id);
    t.reserved -= b.qty;
    const legs = legsOf(b.qty, (y) => y === t);
    const comment = kind === 'target' ? x.commentProfit || x.comment : kind === 'stop' ? x.commentLoss || x.comment : x.commentTrail || x.comment;
    const message = kind === 'target' ? x.alertProfit || x.alert : kind === 'stop' ? x.alertLoss || x.alert : x.alertTrail || x.alert;
    execute(legs, 0, 0, p, i, { exitId: x.id, exitComment: comment, reason: kind, node: x.node, alert: message, mute: x.mute });
    // Exits with one oca_name reduce one another by what was filled
    if (x.oca) {
      for (const y of exits.values()) {
        if (y === x || y.oca !== x.oca) continue;
        const other = y.brackets.get(t);
        if (!other) continue;
        const cut = Math.min(other.qty, b.qty);
        other.qty -= cut;
        t.reserved -= cut;
        if (other.qty <= EPS) y.brackets.delete(t);
      }
    }
    tidyExits();
  }
  const drop = (o) => {
    const k = orders.indexOf(o);
    if (k >= 0) orders.splice(k, 1);
    for (const x of exits.values()) x.waits.delete(o);
  };
  // OCA groups of entries and orders: "cancel" — the first fill cancels the others, "reduce" — they shrink by the fill
  function oca(o, filled) {
    if (!o.oca || o.ocaType === 'none') return;
    for (const other of orders.slice()) {
      if (other === o || other.oca !== o.oca || other.ocaType !== o.ocaType || (other.kind !== 'entry' && other.kind !== 'order')) continue;
      if (o.ocaType === 'cancel') drop(other);
      else {
        other.qty -= filled;
        if (other.qty <= EPS) drop(other);
      }
    }
    tidyExits();
  }

  // ------------------------------------------------------------ exits
  // The reserved quantities of a trade never exceed it: the exits placed later give way
  function fitReserves(t) {
    let left = t.qty;
    for (const x of exits.values()) {
      const b = x.brackets.get(t);
      if (!b) continue;
      b.qty = Math.min(b.qty, left);
      left -= b.qty;
      if (b.qty <= EPS) x.brackets.delete(t);
    }
    t.reserved = t.qty - left;
  }
  function reserve(x, t) {
    if (x.brackets.has(t) || t.done.has(x.id)) return;
    // Every level is na on this candle: no order, nothing is reserved
    const [tp, sl, act] = levels(x, t);
    if (tp !== tp && sl !== sl && act !== act) return;
    let want = t.qty;
    if (x.qty > 0) {
      want = x.qty;
      // Without from_entry an exit of a quantity covers that much of the whole position, the oldest trades first
      if (x.from === '') for (const b of x.brackets.values()) want -= b.qty;
    } else if (x.pct >= 0) want = lotDown((t.qty * x.pct) / 100);
    const q = Math.min(want, t.qty - t.reserved);
    if (!(q > EPS)) return;
    t.reserved += q;
    x.brackets.set(t, { qty: q, active: false, best: NaN });
  }
  // An exit with nothing to exit is gone: its trades are closed, no entry it waits for is pending
  function tidyExits() {
    const flat = !open.length;
    for (const [id, x] of exits) {
      if (x.brackets.size || x.waits.size) continue;
      if (x.from !== '' || flat) exits.delete(id);
    }
  }
  // The levels of an exit for one trade: [target, stop, trailing activation, trailing offset]
  function levels(x, t) {
    const d = t.dir;
    const e = t.price;
    const first = (a, b, up) => (a !== a ? b : b !== b ? a : relative ? (up ? Math.min(a, b) : Math.max(a, b)) : a);
    // A target is reached going up for a long, a stop — going down: "first" is the nearer one
    const tp = first(x.limit, x.profit === x.profit ? e + d * x.profit * step : NaN, d > 0);
    const sl = first(x.stop, x.loss === x.loss ? e - d * x.loss * step : NaN, d < 0);
    const act = x.trailOffset === x.trailOffset ? first(x.trailPrice, x.trailPoints === x.trailPoints ? e + d * x.trailPoints * step : NaN, d > 0) : NaN;
    return [tp, sl, act, x.trailOffset * step];
  }

  // ------------------------------------------------------------ the way of the price inside a candle
  // How far along the way from `cur` to `to` the price meets `level`: 0 — it is past it already, -1 — not on this way
  const reach = (cur, to, level, up) => {
    if (level !== level) return -1;
    if (up ? cur >= level : cur <= level) return 0;
    return (up ? to >= level : to <= level) ? Math.abs(level - cur) : -1;
  };
  // The first thing that happens between `cur` and `to`; only(o) — which orders may fill (the close tick)
  function nextEvent(cur, to, only) {
    let best = null;
    const offer = (d, rank, ev) => {
      if (d < 0) return;
      if (!best || d < best.d - EPS || (Math.abs(d - best.d) <= EPS && rank < best.rank)) best = { d, rank, ...ev };
    };
    for (const o of orders) {
      if (o.market || blocked.has(o) || (only && !only(o))) continue;
      const buy = o.dir > 0;
      if (o.stop === o.stop && !o.armed) {
        // A stop (or the stop of a stop-limit) works when the price goes the order's way: a buy stop — up
        const d = reach(cur, to, o.stop, buy);
        offer(d, o.seq * 4, { o, arm: o.limit === o.limit, at: d === 0 ? cur : o.stop, slip: true });
      } else if (o.limit === o.limit) {
        // A limit works against it: a buy limit — down, beyond the level by the ticks of backtest_fill_limits_assumption
        const d = reach(cur, to, buy ? o.limit - fillGap : o.limit + fillGap, !buy);
        offer(d, o.seq * 4 + 1, { o, at: d === 0 ? (buy ? Math.min(cur, o.limit) : Math.max(cur, o.limit)) : o.limit, slip: false });
      }
    }
    for (const x of exits.values()) {
      if (only && !only(x)) continue;
      for (const [t, b] of x.brackets) {
        const up = t.dir > 0; // a long exits by selling: its target is above, its stop below
        const [tp, sl, act, off] = levels(x, t);
        const dt = reach(cur, to, up ? tp + fillGap : tp - fillGap, up);
        offer(dt, x.seq * 4 + 1, { x, t, b, kind: 'target', at: dt === 0 ? (up ? Math.max(cur, tp) : Math.min(cur, tp)) : tp, slip: false });
        const ds = reach(cur, to, sl, !up);
        offer(ds, x.seq * 4, { x, t, b, kind: 'stop', at: ds === 0 ? cur : sl, slip: true });
        if (act === act) {
          if (!b.active) {
            const da = reach(cur, to, act, up);
            offer(da, x.seq * 4 + 2, { x, t, b, kind: 'activate', at: da === 0 ? cur : act });
          } else {
            const level = b.best - (up ? off : -off);
            const dl = reach(cur, to, level, !up);
            offer(dl, x.seq * 4, { x, t, b, kind: 'trail', at: dl === 0 ? cur : level, slip: true });
          }
        }
      }
    }
    return best;
  }
  const slipped = (p, buy) => (buy ? p + slip : p - slip);
  // Everything that happens on the way from `cur` to `to`; returns where the price is
  function drain(cur, to, i, only) {
    let turns = 0;
    const cap = 8 * (orders.length + open.length + exits.size) + 32;
    for (;;) {
      if (++turns > cap) break;
      const ev = nextEvent(cur, to, only);
      if (!ev) break;
      spend(rt, 1 + orders.length + exits.size);
      cur = ev.at;
      if (ev.o) {
        if (ev.arm) {
          // A stop-limit: the stop is reached — from now on it is a limit order
          ev.o.armed = true;
          continue;
        }
        const p = ev.slip ? slipped(ev.at, ev.o.dir > 0) : ev.at;
        if (!fillOrder(ev.o, p, i)) blocked.add(ev.o);
      } else if (ev.kind === 'activate') {
        ev.b.active = true;
        ev.b.best = ev.at;
      } else {
        const p = ev.slip ? slipped(ev.at, ev.t.dir < 0) : ev.at;
        fillBracket(ev.x, ev.t, ev.b, p, i, ev.kind);
      }
    }
    return cur;
  }
  // The price has come to a tick: trailing stops follow it, trades note their best and worst,
  // the margin and the risk rules are checked
  function tick(p, i) {
    for (const x of exits.values()) {
      for (const [t, b] of x.brackets) {
        if (!b.active) continue;
        if (t.dir > 0 ? p > b.best : p < b.best) b.best = p;
      }
    }
    for (const t of open) mark(t, p);
    const eq = equityAt(p);
    if (eq > peak) peak = eq;
    if (peak - eq > maxDD) maxDD = peak - eq;
    if (peak > 0 && ((peak - eq) / peak) * 100 > maxDDp) maxDDp = ((peak - eq) / peak) * 100;
    if (eq < trough) trough = eq;
    if (eq - trough > maxRU) maxRU = eq - trough;
    if (trough > 0 && ((eq - trough) / trough) * 100 > maxRUp) maxRUp = ((eq - trough) / trough) * 100;
    marginCall(p, i, eq);
    checkRisk(p, i, equityAt(p));
  }
  // A margin call: the funds left are below the margin of the position — a part of it is closed at the
  // price of the tick, four times what covers the shortfall (the rule of the language)
  function marginCall(p, i, eq) {
    const pos = size();
    if (!pos) return;
    const ratio = marginOf(pos);
    if (!(ratio > 0)) return;
    const value = Math.abs(pos) * p;
    const free = eq - value * ratio;
    if (!(free < 0)) return;
    const step = lot > 0 ? lot : 1e-8;
    const cover = Math.floor(-free / ratio / p / step + EPS) * step;
    const q = Math.min(Math.abs(pos), cover * 4);
    if (!(q > EPS)) return;
    execute(legsOf(q, () => true), 0, 0, slipped(p, pos < 0), i, { exitId: 'Margin call', exitComment: 'Margin call', reason: 'margin' });
  }
  // strategy.risk.*: past a limit the orders are cancelled, the position is closed and the trading stops
  function halt(p, i, why, forDay) {
    orders.length = 0;
    exits.clear();
    if (open.length) execute(legsOf(qtyOf(open), () => true), 0, 0, slipped(p, size() < 0), i, { exitId: 'Risk', exitComment: why, reason: 'risk' });
    if (forDay) paused = true;
    else stopped = why;
  }
  function checkRisk(p, i, eq) {
    if (stopped) return;
    const r = risk;
    if (r.maxDrawdown) {
      const fall = peak - eq;
      if (r.maxDrawdown.type === 'percent' ? peak > 0 && (fall / peak) * 100 >= r.maxDrawdown.value : fall >= r.maxDrawdown.value) {
        if (fall > 0) halt(p, i, 'max_drawdown', false);
        return;
      }
    }
    if (paused) return;
    if (r.maxDayLoss) {
      const fall = dayStart - eq;
      if (fall > 0 && (r.maxDayLoss.type === 'percent' ? dayStart > 0 && (fall / dayStart) * 100 >= r.maxDayLoss.value : fall >= r.maxDayLoss.value)) halt(p, i, 'max_intraday_loss', true);
    }
    if (!paused && r.maxDayFills > 0 && dayFills >= r.maxDayFills) halt(p, i, 'max_intraday_filled_orders', true);
  }
  // A new trading day (by the date of the candle, UTC): the intraday rules start again, losing days are counted
  function newDay(i) {
    const d = Math.floor(T[i] / 86400000);
    if (d === day || d !== d) return;
    if (day === day) {
      const end = equityAt(lastClose);
      lossDays = end < dayStart - EPS ? lossDays + 1 : 0;
      dayStart = end;
      if (risk.maxLossDays > 0 && lossDays >= risk.maxLossDays && !stopped) halt(O[i], i, 'max_cons_loss_days', false);
    }
    day = d;
    dayFills = 0;
    paused = false;
  }

  // ------------------------------------------------------------ the state the script sees
  function write(i) {
    const s = size();
    col.size[i] = s;
    let q = 0;
    let v = 0;
    for (const t of open) {
      q += t.qty;
      v += t.qty * t.price;
    }
    col.avg[i] = q > 0 ? v / q : NaN;
    col.op[i] = open.length ? openValue(lastClose) : 0;
    col.closed[i] = closed.length;
    col.opened[i] = open.length;
    col.dd[i] = maxDD;
    col.ddp[i] = maxDDp;
    col.ru[i] = maxRU;
    col.rup[i] = maxRUp;
    col.held[i] = heldAll;
    col.heldLong[i] = heldLong;
    col.heldShort[i] = heldShort;
    col.name[i] = open.length ? open[0].id : '';
    // The price where the margin of the position would be called: the funds left are zero there
    const ratio = s ? marginOf(s) : 0;
    if (ratio > 0) {
      let cost = 0;
      let fees = 0;
      for (const t of open) {
        cost += t.dir * t.qty * t.price;
        fees += t.fee;
      }
      const k = cfg.capital + net - fees - cost;
      const slope = s - Math.abs(s) * ratio;
      const at = slope ? -k / slope : NaN;
      col.liq[i] = at > 0 ? at : NaN;
    }
  }

  return {
    cfg,
    col,
    risk,
    sum(j, key) {
      const k = col.closed[j];
      return k > 0 ? sums[key][k - 1] : 0;
    },
    closedTrade: (k) => (k >= 0 && k < closed.length ? closed[k] : null),
    openTrade(k) {
      const t = k >= 0 && k < open.length ? open[k] : null;
      if (!t) return null;
      const p = lastClose;
      const gross = (p - t.price) * t.qty * t.dir;
      const profit = gross - t.fee;
      return {
        side: t.dir > 0 ? 'long' : 'short', qty: t.qty, entryId: t.id, entryComment: t.comment, entryIndex: t.index, entryTime: stamp(t.index), entryPrice: t.price,
        profit, percent: t.price ? (profit / (t.qty * t.price)) * 100 : 0, fees: t.fee,
        maxRunup: t.up * t.qty, maxRunupPercent: t.price ? (t.up / t.price) * 100 : 0, maxDrawdown: t.down * t.qty, maxDrawdownPercent: t.price ? (t.down / t.price) * 100 : 0,
      };
    },
    capitalHeld() {
      let v = 0;
      for (const t of open) v += t.qty * lastClose * marginOf(t.dir);
      return v;
    },
    defaultQty: (p) => defaultQty(p),

    // ---------------------------------------------------------- candle i: the fills, then the state at its close
    fill(i) {
      const o = O[i];
      const h = H[i];
      const l = L[i];
      const c = C[i];
      // A candle with a hole in its prices fills nothing
      if (o === o && h === h && l === l && c === c) {
        spend(rt, 4 + orders.length + open.length + exits.size);
        newDay(i);
        blocked = new Set();
        // Market orders of the earlier candles: at the open, in the order they were placed
        for (const x of orders.slice()) {
          if (!x.market || orders.indexOf(x) < 0) continue;
          const p = slipped(o, x.dir > 0 || (x.kind === 'close' && size() < 0));
          if (x.kind === 'close') fillClose(x, p, i);
          else if (!fillOrder(x, p, i)) drop(x);
        }
        // The open is a tick of its own: a gap moves the trailing stops and may be past the levels
        tick(o, i);
        let cur = drain(o, o, i, null);
        const highFirst = h - o <= o - l;
        for (const to of highFirst ? [h, l, c] : [l, h, c]) {
          cur = drain(cur, to, i, null);
          cur = to;
          tick(to, i);
          cur = drain(cur, cur, i, null);
        }
        lastClose = c;
      }
      write(i);
    },
    // ---------------------------------------------------------- after the script of candle i: the closing tick
    settle(i) {
      const c = C[i];
      if (c === c && O[i] === O[i] && H[i] === H[i] && L[i] === L[i]) {
        const mine = (x) => x.bar === i;
        // Market orders of this candle: with process_orders_on_close, and close(immediately = true) always
        for (const x of orders.slice()) {
          if (!x.market || x.bar !== i || orders.indexOf(x) < 0 || !(cfg.onClose || x.immediately)) continue;
          const p = slipped(c, x.dir > 0 || (x.kind === 'close' && size() < 0));
          if (x.kind === 'close') fillClose(x, p, i);
          else if (!fillOrder(x, p, i)) drop(x);
        }
        // Price orders placed or changed on this candle that the close already satisfies
        if (cfg.onClose) {
          blocked = new Set();
          drain(c, c, i, mine);
          tick(c, i);
        }
      }
      report[i] = equityAt(lastClose);
    },

    // ---------------------------------------------------------- orders placed by the script (on candle rt.i)
    entry(kind, id, dir, qty, limit, stop, ocaName, ocaType, comment, node, said = {}) {
      if (!working()) return;
      const i = rt.i;
      let closeOnly = false;
      const pos = size();
      if (kind === 'entry') {
        // allow_entry_in: an entry the other way only closes the position
        if (risk.allow !== 'all' && risk.allow !== (dir > 0 ? 'long' : 'short')) {
          if (!(pos * dir < 0)) return;
          closeOnly = true;
        } else if (pos * dir > 0 && open.length >= maxEntries) return; // pyramiding: no more entries this way
      }
      let q = qty > 0 ? qty : defaultQty(C[i]);
      if (!(q > EPS) && !closeOnly) {
        skipped++;
        return;
      }
      if (closeOnly) q = 0;
      let o = orders.find((x) => x.kind !== 'close' && x.id === id);
      if (!o) {
        if (orders.length >= STRATEGY_LIMITS.orders) throw fail('E_ORDERS', node, { max: STRATEGY_LIMITS.orders });
        o = { seq: ++seq, id };
        orders.push(o);
      }
      Object.assign(o, { kind, dir, qty: q, limit, stop, market: limit !== limit && stop !== stop, armed: o.armed && o.stop === stop ? o.armed : false, oca: ocaName, ocaType: ocaType === 'cancel' || ocaType === 'reduce' ? ocaType : 'none', comment, closeOnly, bar: i, node, alert: said.alert || '', mute: Boolean(said.mute) });
    },
    exit(spec, node) {
      if (!working()) return;
      const i = rt.i;
      let x = exits.get(spec.id);
      const matched = open.filter((t) => spec.from === '' || t.id === spec.from);
      const pending = spec.from === '' ? [] : orders.filter((o) => o.kind !== 'close' && o.id === spec.from);
      // Nothing to exit and nothing to wait for: no order (an exit that has trades keeps them)
      if (!matched.length && !pending.length && !(x && (x.brackets.size || x.waits.size))) {
        if (x) exits.delete(spec.id);
        return;
      }
      if (!x) {
        if (exits.size >= STRATEGY_LIMITS.orders) throw fail('E_ORDERS', node, { max: STRATEGY_LIMITS.orders });
        x = { seq: ++seq, id: spec.id, brackets: new Map(), waits: new Set() };
        exits.set(spec.id, x);
      }
      // Another from_entry or another quantity: the exit takes its trades anew
      if (x.from !== spec.from || !Object.is(x.qty, spec.qty) || !Object.is(x.pct, spec.pct)) {
        for (const [t, b] of x.brackets) t.reserved -= b.qty;
        x.brackets.clear();
        x.waits.clear();
      }
      Object.assign(x, spec, { bar: i, node });
      for (const o of pending) x.waits.add(o);
      for (const t of matched) reserve(x, t);
      if (!x.brackets.size && !x.waits.size) exits.delete(spec.id);
    },
    close(id, qty, pct, comment, immediately, said = {}) {
      if (!working()) return;
      if (!open.some((t) => id === null || t.id === id)) return;
      let o = orders.find((x) => x.kind === 'close' && x.id === id);
      if (!o) {
        o = { seq: ++seq, kind: 'close', id, dir: 0 };
        orders.push(o);
      }
      Object.assign(o, { qty, pct, comment, immediately, market: true, bar: rt.i, alert: said.alert || '', mute: Boolean(said.mute) });
    },
    cancel(id) {
      for (const o of orders.slice()) if (id === null || (o.kind !== 'close' && o.id === id)) drop(o);
      for (const [key, x] of exits) {
        if (id !== null && key !== id) continue;
        for (const [t, b] of x.brackets) t.reserved -= b.qty;
        exits.delete(key);
      }
      tidyExits();
    },

    // Fills for the alerts of the strategy (compat/alerts.js), oldest first: { i, qty, price, before, after, action, id, comment, alert, mute }
    fills: () => fills.slice(-STRATEGY_LIMITS.fills),

    // ---------------------------------------------------------- the result, in the shape of the formula engine's
    result() {
      const last = n - 1;
      const s = size();
      let held = null;
      if (open.length && last >= 0) {
        let q = 0;
        let v = 0;
        let gross = 0;
        for (const t of open) {
          q += t.qty;
          v += t.qty * t.price;
          gross += (lastClose - t.price) * t.qty * t.dir;
        }
        const first = open[0];
        // The open position as one: the side of the net size, the average price; its profit before the exit fee
        held = { side: s > 0 ? 'long' : 'short', qty: Math.abs(s), entryIndex: first.index, entryTime: stamp(first.index), entryPrice: q ? v / q : NaN, profit: gross, percent: v ? (gross / v) * 100 : 0, bars: last - first.index, trades: open.map((t, k) => this.openTrade(k)) };
      }
      return {
        config: {
          capital: cfg.capital,
          sizing: cfg.qtyType === 'fixed' ? 'units' : cfg.qtyType === 'cash' ? 'cash' : 'percent',
          size: cfg.qtyValue,
          commission: cfg.commissionType === 'percent' ? cfg.commissionValue : 0,
          slippage: 0,
          lot,
          rules: 'pine',
          pine: { ...cfg, slippageTicks: cfg.slippage, tick: step },
        },
        trades: closed,
        open: held,
        equity: Array.from(report),
        skipped,
        halted: false,
        stopped,
        hold: holdOf(),
      };
    },
  };

  // "Bought and held" with the costs of this strategy: everything at the first open, valued at the last close
  function holdOf() {
    let first = -1;
    for (let i = 0; i < n && first < 0; i++) if (O[i] > 0) first = i;
    let lastC = NaN;
    for (let i = n - 1; i >= 0 && lastC !== lastC; i--) if (C[i] > 0) lastC = C[i];
    if (first < 0 || !(lastC > 0)) return null;
    const p = O[first] + slip;
    const capital = cfg.capital;
    const qty = cfg.commissionType === 'cash_per_order' ? (capital - cfg.commissionValue) / p : cfg.commissionType === 'cash_per_contract' ? capital / (p + cfg.commissionValue) : capital / (p * (1 + cfg.commissionValue / 100));
    if (!(qty > 0)) return null;
    const equity = qty * lastC;
    return { qty, equity, profit: equity - capital, percent: (equity / capital - 1) * 100 };
  }
}
