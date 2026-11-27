// Strategies and the backtest (src/script.js — orders and fills, src/backtest.js —
// the report): hand-calculated scenarios on six candles, the rules of order
// filling from docs/SCRIPT.md, and a check that nothing from the future gets into
// the past. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compile, LIMITS, STATE } from '../src/script.js';
import { backtest, drawdown, buyAndHold } from '../src/backtest.js';

const near = (a, b) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const DAY = 86400_000;
const T0 = Date.UTC(2026, 0, 1);
const bar = (i, o, h, l, c) => ({ timestamp: T0 + i * DAY, open: o, high: h, low: l, close: c, volume: 100 });
// open, high, low, close
//   0: 10 12  9 11
//   1: 11 13 10 12
//   2: 12 15 11 14
//   3: 14 14 10 10
//   4: 10 13  9 12
//   5: 12 16 12 15
const BARS = [bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12), bar(2, 12, 15, 11, 14), bar(3, 14, 14, 10, 10), bar(4, 10, 13, 9, 12), bar(5, 12, 16, 12, 15)];
const HEAD = 'strategy(capital = 1000, size = 10, sizing = "units")';
const run = (src, bars = BARS, inputs) => {
  const r = backtest(src, bars, inputs);
  assert.ok(r.ok, `${src}: ${r.why} ${JSON.stringify(r.errors)}`);
  return r;
};
// [side, entry candle, entry price, exit candle, exit price, reason]
const brief = (r) => r.trades.map((t) => [t.side, t.entryIndex, t.entryPrice, t.exitIndex, t.exitPrice, t.reason]);
function randomBars(n, seed = 11) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = rnd() < 0.1 ? p * (1 + (rnd() - 0.5) * 0.06) : p;
    p = Math.max(1, o + (rnd() - 0.5) * 4);
    out.push({ timestamp: T0 + i * DAY, open: o, high: Math.max(o, p) + rnd(), low: Math.min(o, p) - rnd(), close: p, volume: Math.round(rnd() * 1000) });
  }
  return out;
}

test('a market order: the signal of a closed candle is filled at the open of the next one', () => {
  const r = run(`${HEAD}\nlong(index == 0)\nexit(index == 2)`);
  assert.deepEqual(brief(r), [['long', 1, 11, 3, 14, 'signal']]);
  assert.deepEqual([r.trades[0].qty, r.trades[0].profit, r.trades[0].bars], [10, 30, 2]);
  // 1000; +10 * (12 - 11); +10 * (14 - 11); closed
  assert.deepEqual(r.equity, [1000, 1010, 1030, 1030, 1030, 1030]);
  // The order of the last candle is never filled
  assert.deepEqual([run(`${HEAD}\nlong(index == 5)`).trades.length, run(`${HEAD}\nlong(index == 5)`).open], [0, null]);
  // A position left open is valued at the last close
  assert.deepEqual([run(`${HEAD}\nlong(index == 3)`).open.entryPrice, run(`${HEAD}\nlong(index == 3)`).open.profit], [10, 50]);
});

test('the stop and the target within one candle: the stop is filled; a gap is filled at the open', () => {
  // Long from 11 on candle 1 (11 13 10 12): the stop 10.5 and the target 12.5 are both inside
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(stop = 10.5, target = 12.5)`)), [['long', 1, 11, 1, 10.5, 'stop']]);
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(stop = 9.5, target = 12.5)`)), [['long', 1, 11, 1, 12.5, 'target']]);
  assert.deepEqual(brief(run(`${HEAD}\nshort(index == 0)\nexit(stop = 12.5, target = 10.5)`)), [['short', 1, 11, 1, 12.5, 'stop']]);
  // Candle 3 opens at 14, below the stop 14.5: filled at the open, worse than asked
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(index == 2, stop = 14.5)`)), [['long', 1, 11, 3, 14, 'stop']]);
  // A stop in percent of the entry price: 11 * 0.9 = 9.9, reached on candle 4
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(loss = 10)`)), [['long', 1, 11, 4, 9.9, 'stop']]);
  // A trailing stop of 20%: 8.8, then 10.4 (the high 13), then 12 (the high 15) — hit on candle 3
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(trail = 20)`)), [['long', 1, 11, 3, 12, 'trail']]);
});

test('a reversal closes the position and opens the opposite one at the same price', () => {
  const r = run(`${HEAD}\nlong(index == 0)\nshort(index == 2)`);
  assert.deepEqual(brief(r), [['long', 1, 11, 3, 14, 'reverse']]);
  // Short from 14: closes 10, 12, 15 → +40, +20, -10 on top of the closed 30
  assert.deepEqual(r.equity, [1000, 1010, 1030, 1070, 1050, 1020]);
  assert.deepEqual([r.open.side, r.open.entryPrice, r.open.profit], ['short', 14, -10]);
});

test('commission, slippage and the size of a position', () => {
  // 1% of the value of both fills: 1.1 + 1.4
  near(run('strategy(capital = 1000, size = 10, sizing = "units", commission = 1)\nlong(index == 0)\nexit(index == 2)').trades[0].profit, 27.5);
  // 10% slippage: bought at 12.1, sold at 12.6
  const slip = run('strategy(capital = 1000, size = 10, sizing = "units", slippage = 10)\nlong(index == 0)\nexit(index == 2)').trades[0];
  near(slip.entryPrice, 12.1);
  near(slip.exitPrice, 12.6);
  // Half of the equity at 11, then half of the new equity at 10
  const pct = run('strategy(capital = 1000, size = 50, sizing = "percent")\nlong(index == 0 or index == 3)\nexit(index == 2)');
  near(pct.trades[0].qty, 500 / 11);
  near(pct.open.qty, (1000 + (500 / 11) * 3) / 2 / 10);
  assert.equal(run('strategy(capital = 1000, size = 220, sizing = "cash")\nlong(index == 0)').open.qty, 20);
  // No leverage; whole lots
  near(run('strategy(capital = 1000, size = 1000, sizing = "units")\nlong(index == 0)').open.qty, 1000 / 11);
  assert.equal(run('strategy(capital = 1000, size = 1000, sizing = "units", lot = 1)\nlong(index == 0)').open.qty, 90);
});

test('limit and stop entries, the state of the position in orders', () => {
  const entry = (order) => run(`${HEAD}\n${order}`).open;
  assert.equal(entry('long(index == 0, limit = 10.5)').entryPrice, 10.5);
  assert.equal(entry('long(index == 0, limit = 11.5)').entryPrice, 11);
  assert.equal(entry('long(index == 0, limit = 9.5)'), null);
  assert.equal(entry('long(index == 0, stop = 12.5)').entryPrice, 12.5);
  assert.equal(entry('short(index == 0, stop = 10.5)').entryPrice, 10.5);
  // A stop from the entry price works from the candle after the entry: 11 * 0.95 = 10.45, hit on candle 3
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(stop = position_price * 0.95)`)), [['long', 1, 11, 3, 10.45, 'stop']]);
  assert.deepEqual(brief(run(`${HEAD}\nlong(index == 0)\nexit(position_bars >= 1)`)), [['long', 1, 11, 3, 14, 'signal']]);
  const state = run(`${HEAD}\nlong(index == 0)\nexit(index == 2)\nplot(position_size)\nplot(open_profit)`).output.plots.map((p) => p.values);
  assert.deepEqual(state, [[0, 10, 10, 0, 0, 0], [0, 10, 30, 0, 0, 0]]);
  // History functions over the state are for drawing only
  assert.equal(compile('strategy()\nlong(sma(position_size, 3) > 0)').errors[0].code, 'E_ORDER_STATE');
  assert.equal(compile('strategy()\nlong(true)\nplot(sma(equity, 3))').ok, true);
  for (const name of STATE) assert.equal(compile(`plot(${name})`).errors[0].code, 'E_STRATEGY_ONLY');
});

test('no looking ahead: the past does not depend on candles that have not come yet', () => {
  const bars = randomBars(400);
  const sources = [
    'strategy(size = 50, commission = 0.1, slippage = 0.05)\nfast = ema(close, 5)\nslow = ema(close, 13)\nlong(crossover(fast, slow))\nshort(crossunder(fast, slow))\nexit(loss = 3, profit = 6)',
    'strategy(commission = 0.1)\nlong(true, stop = highest(high, 10))\nexit(stop = lowest(low, 10))\nexit(trail = 4)',
    'strategy(capital = 5000, size = 200, sizing = "cash")\nlong(crossover(rsi(close, 7), 35) and position_size == 0, limit = close * 0.995)\nexit(stop = position_price * 0.97, target = position_price * 1.04)\nexit(position_bars >= 8)',
  ];
  for (const src of sources) {
    const full = run(src, bars);
    assert.ok(full.trades.length >= 5, `${full.trades.length} trades`);
    for (const k of [50, 137, 263, 399]) {
      const cut = run(src, bars.slice(0, k));
      assert.deepEqual(cut.equity, full.equity.slice(0, k));
      assert.deepEqual(cut.trades, full.trades.filter((t) => t.exitIndex < k));
      const other = run(src, bars.map((b, i) => (i < k ? b : { ...b, open: b.open * 3, high: b.high * 3, low: b.low / 3, close: b.close / 2 })));
      assert.deepEqual(other.equity.slice(0, k), full.equity.slice(0, k));
    }
    // The books balance: starting capital + closed trades + the open position - its entry commission
    const closed = full.trades.reduce((s, t) => s + t.profit, 0);
    const fee = full.open ? full.open.qty * full.open.entryPrice * (full.config.commission / 100) : 0;
    assert.ok(Math.abs(full.equity.at(-1) - (full.config.capital + closed + (full.open ? full.open.profit : 0) - fee)) < 1e-6);
  }
});

test('the report: profit, win rate, profit factor, drawdown, buy and hold', () => {
  const bars = [bar(0, 10, 10, 10, 10), bar(1, 10, 12, 10, 12), bar(2, 12, 13, 12, 13), bar(3, 13, 13, 9, 9), bar(4, 9, 9, 8, 8), bar(5, 8, 11, 8, 11), bar(6, 11, 12, 11, 12), bar(7, 12, 15, 12, 15), bar(8, 15, 15, 15, 15)];
  // 10 → 13 (+30), 9 → 8 (-10), 11 → 15 (+40), ten units each
  const r = run(`${HEAD}\nlong(index == 0 or index == 3 or index == 5)\nexit(index == 2 or index == 4 or index == 7)`, bars);
  assert.deepEqual(r.trades.map((t) => t.profit), [30, -10, 40]);
  assert.deepEqual(r.equity, [1000, 1020, 1030, 1030, 1020, 1020, 1030, 1060, 1060]);
  const s = r.stats;
  assert.deepEqual([s.profit, s.percent, s.trades, s.wins, s.losses, s.grossProfit, s.grossLoss, s.profitFactor, s.average, s.best, s.worst, s.maxDrawdown], [60, 6, 3, 2, 1, 70, 10, 7, 20, 40, -10, 10]);
  near(s.winRate, 200 / 3);
  near(s.maxDrawdownPercent, (10 / 1030) * 100);
  assert.deepEqual(r.hold, { qty: 100, equity: 1500, profit: 500, percent: 50 });
  assert.deepEqual(drawdown([990, 980, 1010, 1000], 1000), { money: 20, percent: 2, at: 1 });
  near(buyAndHold(bars, { capital: 1000, commission: 1, slippage: 10 }).qty, 1000 / 11.11);
  // Nothing to tell — null, not zero
  const idle = run(`${HEAD}\nlong(index == 99)`, bars).stats;
  assert.deepEqual([idle.trades, idle.winRate, idle.profitFactor, idle.average], [0, null, null, null]);
});

test('backtest() answers instead of throwing; limits; the examples of the docs trade', () => {
  assert.deepEqual(backtest('plot(close)', BARS), { ok: false, why: 'not-strategy', errors: [] });
  assert.equal(backtest(`${HEAD}\nlong(true)`, []).why, 'empty');
  assert.equal(backtest('strategy()\nlong(foo)', BARS).errors[0].code, 'E_UNKNOWN_NAME');
  for (const junk of [null, undefined, 5, {}]) assert.equal(backtest(junk, BARS).ok, false);
  const flat = Array.from({ length: LIMITS.trades * 2 + 10 }, (_, i) => bar(i, 10, 10, 10, 10));
  assert.equal(compile('strategy(sizing = "units", size = 1)\nlong(index % 2 == 0)\nexit(index % 2 == 1)').run(flat).errors[0].code, 'E_TRADES');
  const doc = fs.readFileSync(new URL('../docs/SCRIPT.md', import.meta.url), 'utf8');
  const examples = [...doc.matchAll(/```fcs\n([\s\S]*?)```/g)].map((m) => m[1]).filter((src) => src.includes('strategy('));
  assert.equal(examples.length, 3);
  const bars = randomBars(600, 4);
  for (const src of examples) assert.ok(run(src, bars).trades.length > 0, src);
});
