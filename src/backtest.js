// Fire Charts — backtest: a strategy script over candles → trades, the equity
// curve and the figures of the report. A pure function, no interface and no
// chart engine: the same file runs in Node tests. The language of strategies
// and the rules of order filling — docs/SCRIPT.md, "Strategies"; the
// simulator itself is a part of the formula engine (script.js).
//
//   import { backtest } from './backtest.js';
//   const test = backtest(source, bars, { fast: 9, slow: 21 });
//   if (test.ok) {
//     test.stats.profit;        // closed profit, money
//     test.trades;              // [{ side, qty, entryTime, entryPrice, exitTime, exitPrice, reason, profit, percent, … }]
//     test.equity;              // equity at the close of every candle
//   }
//
// The result of a test on past candles says nothing certain about the future:
// an interface that shows it should say so next to the numbers.
import { compile } from './script.js';

/** Why a position was closed: the values of `trade.reason`. */
// (a Pine Script strategy adds 'margin' — a margin call — and 'risk' — a strategy.risk.* rule stopped the trading)
export const EXIT_REASONS = Object.freeze(['signal', 'stop', 'target', 'trail', 'reverse', 'liquidation', 'margin', 'risk']);

const num = (v) => (typeof v === 'number' && v - v === 0 ? v : null);

/**
 * The deepest fall of the equity from its running peak (the peak starts at
 * `capital`): { money, percent, at } — the largest fall in money, the largest
 * in percent of the peak (the two may come at different times) and the index
 * of the candle where the fall in money was the deepest (-1 — no fall).
 */
export function drawdown(equity, capital) {
  let peak = num(capital) ?? num(equity?.[0]) ?? 0;
  let money = 0;
  let percent = 0;
  let at = -1;
  for (let i = 0; i < (equity?.length || 0); i++) {
    const v = num(equity[i]);
    if (v === null) continue;
    if (v > peak) peak = v;
    const fall = peak - v;
    if (fall > money) {
      money = fall;
      at = i;
    }
    if (peak > 0 && (fall / peak) * 100 > percent) percent = (fall / peak) * 100;
  }
  return { money, percent, at };
}

/**
 * "Bought and held" on the same candles with the same costs: everything is
 * bought at the open of the first candle (slippage and commission paid) and
 * valued at the close of the last one. { qty, equity, profit, percent } or
 * null when the candles have no prices.
 */
export function buyAndHold(bars, config) {
  const list = Array.isArray(bars) ? bars : [];
  const first = list.find((b) => num(b?.open) > 0);
  let last = null;
  for (let i = list.length - 1; i >= 0 && last === null; i--) if (num(list[i]?.close) > 0) last = list[i];
  const capital = num(config?.capital);
  if (!first || !last || !(capital > 0)) return null;
  const qty = capital / (first.open * (1 + (num(config.slippage) || 0) / 100) * (1 + (num(config.commission) || 0) / 100));
  const equity = qty * last.close;
  return { qty, equity, profit: equity - capital, percent: (equity / capital - 1) * 100 };
}

/**
 * The figures of the report from what the simulator returned
 * (`run().strategy`). Money is in the currency of the prices; percents of
 * profit are of the starting capital, a trade's own percent — of its entry
 * value. A figure that cannot be told (no trades, no losing trades) is null.
 */
export function measure(strategy) {
  const trades = Array.isArray(strategy?.trades) ? strategy.trades : [];
  const equity = Array.isArray(strategy?.equity) ? strategy.equity : [];
  const capital = num(strategy?.config?.capital) || 0;
  const n = trades.length;
  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let closed = 0;
  let percents = 0;
  let fees = 0;
  let bars = 0;
  let best = null;
  let worst = null;
  let longs = 0;
  let longProfit = 0;
  let shortProfit = 0;
  for (const t of trades) {
    closed += t.profit;
    percents += t.percent;
    fees += t.fees;
    bars += t.bars;
    if (t.profit > 0) {
      wins++;
      grossProfit += t.profit;
    } else if (t.profit < 0) {
      losses++;
      grossLoss -= t.profit;
    }
    if (best === null || t.profit > best) best = t.profit;
    if (worst === null || t.profit < worst) worst = t.profit;
    if (t.side === 'long') {
      longs++;
      longProfit += t.profit;
    } else shortProfit += t.profit;
  }
  const open = num(strategy?.open?.profit) || 0;
  const final = equity.length ? equity[equity.length - 1] : capital;
  const fall = drawdown(equity, capital);
  return {
    capital,
    equity: final,
    // Closed trades only; the position still open at the end is `openProfit`
    profit: closed,
    percent: capital > 0 ? (closed / capital) * 100 : null,
    openProfit: open,
    trades: n,
    wins,
    losses,
    winRate: n ? (wins / n) * 100 : null,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    average: n ? closed / n : null,
    averagePercent: n ? percents / n : null,
    averageWin: wins ? grossProfit / wins : null,
    averageLoss: losses ? -grossLoss / losses : null,
    best,
    worst,
    maxDrawdown: fall.money,
    maxDrawdownPercent: fall.percent,
    fees: fees + (strategy?.open ? Math.max(0, capital + closed + open - final) : 0),
    averageBars: n ? bars / n : null,
    longs,
    shorts: n - longs,
    longProfit,
    shortProfit,
  };
}

/**
 * Runs a strategy over candles.
 *   script      — the text of the script or the result of compile();
 *   bars        — [{ timestamp, open, high, low, close, volume? }], oldest first;
 *   inputValues — values of the script's input(): an array in their order or an object by id;
 *   options     — { budget }: lowers the work limit of the run.
 * Returns { ok: true, inputs, config, range: { from, to, bars }, trades, open,
 * equity, skipped, halted, stats, hold, output } — `output` is the whole
 * result of run() (the plots of the script) — or { ok: false, why, errors }:
 * why is 'errors' (the script does not compile or failed on these candles,
 * see errors), 'not-strategy' (it has no strategy()) or 'empty' (no candles).
 * Never throws.
 */
export function backtest(script, bars, inputValues, options) {
  const failed = (why, errors = []) => ({ ok: false, why, errors });
  let compiled;
  try {
    compiled = typeof script === 'string' ? compile(script) : script;
  } catch {
    compiled = null;
  }
  if (!compiled || typeof compiled.run !== 'function') return failed('errors');
  if (!compiled.ok) return failed('errors', compiled.errors || []);
  if (!compiled.strategy) return failed('not-strategy');
  const list = Array.isArray(bars) ? bars : [];
  if (!list.length) return failed('empty');
  const out = compiled.run(list, inputValues, options);
  if (!out.ok || !out.strategy) return failed('errors', out.errors || []);
  const s = out.strategy;
  return {
    ok: true,
    errors: [],
    inputs: out.inputs,
    config: s.config,
    range: { from: num(list[0]?.timestamp), to: num(list[list.length - 1]?.timestamp), bars: list.length },
    trades: s.trades,
    open: s.open,
    equity: s.equity,
    skipped: s.skipped,
    halted: s.halted,
    stats: measure(s),
    // A strategy that counts its own costs (Pine Script: slippage in ticks, commission per contract or per order) says what holding gives
    hold: s.hold !== undefined ? s.hold : buyAndHold(list, s.config),
    output: out,
  };
}
