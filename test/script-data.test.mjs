// Other symbols and intervals in formula scripts (src/script-data.js,
// src/script-feeds.js; docs/SCRIPT.md, "Other symbols and intervals"): the
// alignment in time without looking ahead, the contract of the engine and the
// host, and the loader on a fake datafeed. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { alignIndex, concreteRequests, DATA_LIMITS } from '../src/script-data.js';
import { createFeedStore } from '../src/script-feeds.js';
import { compile, LIMITS } from '../src/script.js';

const H = 3600000;
const D = 86400000;
const at = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);

test('a longer interval: the last finished bar only — the daily close of today appears after the day is over', () => {
  const hours = [];
  for (const d of [2, 3]) for (let h = 0; h < 7; h++) hours.push(at(2026, 11, d, 14, 30) + h * H);
  const days = [at(2026, 11, 2), at(2026, 11, 3)];
  assert.deepEqual(Array.from(alignIndex(hours, '1h', days, '1d')), [-1, -1, -1, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0]);
  // explicit look-ahead (for a language that asks for it): the bar the chart's candle opened in
  assert.deepEqual(Array.from(alignIndex(hours, '1h', days, '1d', { lookahead: true })), [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1]);
});

test('the same interval, other schedules: a holiday and a weekend keep the last value', () => {
  const moex = [at(2026, 11, 25), at(2026, 11, 26), at(2026, 11, 27), at(2026, 11, 30)];
  const us = [at(2026, 11, 24), at(2026, 11, 25), at(2026, 11, 27), at(2026, 11, 30)];
  assert.deepEqual(Array.from(alignIndex(moex, '1d', us, '1d')), [1, 1, 2, 3]);
  const btc = [at(2026, 11, 28), at(2026, 11, 29)];
  assert.deepEqual(Array.from(alignIndex(btc, '1d', us, '1d')), [2, 2]);
});

test('the engine says what it needs, the host passes it in', () => {
  const script = compile('spy = other(close, "SPY")\nday = other(sma(close, 3), interval = "1w")\nplot(close / spy + day)');
  assert.equal(script.ok, true);
  assert.deepEqual(script.requires, [{ symbol: 'SPY', interval: null }, { symbol: null, interval: '1w' }]);
  const chart = { symbol: 'AAA', interval: '1d' };
  const asks = script.requests([], chart);
  assert.deepEqual(asks.map((a) => a.key), ['SPY@1d', 'AAA@1w']);
  assert.deepEqual(concreteRequests(script.requires, chart), asks);
  const bars = Array.from({ length: 30 }, (_, i) => ({ timestamp: at(2026, 1, 5) + i * D, open: 1, high: 2, low: 0, close: 10 + i, volume: 1 }));
  const weeks = Array.from({ length: 6 }, (_, i) => ({ timestamp: at(2026, 1, 5) + i * 7 * D, open: 1, high: 2, low: 0, close: i, volume: 1 }));
  const waiting = script.run(bars, [], { ...chart, data: {} });
  assert.equal(waiting.errors[0].code, 'E_DATA_WAIT');
  const out = script.run(bars, [], { ...chart, data: { 'SPY@1d': bars, 'AAA@1w': weeks } });
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  // the weekly average of three weeks appears on the Sunday that ends the third week (25.01): by the end of
  // that day the week is complete; the day before it is not there yet
  assert.equal(out.plots[0].values[19], null);
  assert.equal(out.plots[0].values[20], 1 + 1);
  assert.equal(LIMITS.data, DATA_LIMITS.perScript);
});

test('the loader: one request for two users, history back to the chart, a refresh only when due', async () => {
  const calls = [];
  const all = Array.from({ length: 2000 }, (_, i) => ({ timestamp: at(2020, 1, 1) + i * D, open: 1, high: 2, low: 0, close: i, volume: 1 }));
  let now = at(2030, 1, 1);
  const store = createFeedStore({
    fetchBars: async (ref, tf, { before = null, limit }) => {
      calls.push({ ref, tf, before, limit });
      const rows = (before === null ? all : all.filter((b) => b.timestamp < before)).slice(-limit);
      return { bars: rows, more: rows.length > 0 && rows[0].timestamp > all[0].timestamp };
    },
    symbolInfo: async (ref) => ({ ref, tfs: ['1d'] }),
    now: () => now,
  });
  assert.equal(store.get('SPY', '1d', { user: 'a', from: all[500].timestamp }), null);
  assert.equal(store.get('SPY', '1d', { user: 'b' }), null);
  await store.idle();
  assert.deepEqual(calls.map((c) => c.limit), [700, 1000]);
  assert.equal(store.get('SPY', '1d').length, 1700);
  // a daily series on an hourly chart: no refresh until a daily bar may have closed
  store.tick('a', { interval: '1h' });
  await store.idle();
  assert.equal(calls.length, 2);
  now += 7 * H;
  store.tick('a', { interval: '1h' });
  await store.idle();
  assert.equal(calls.length, 3);
});
