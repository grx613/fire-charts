// Bar replay (src/features/replay.js): which bars a chart may show at the
// replay moment, how the open bar of a longer interval is rebuilt from shorter
// ones, where a step moves the clock, and the play timer. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { SPEEDS, delayOf, barEnd, cut, stepUntil, merge, openBar, splitTf, bufferStart, windowEnd, parseDay, createPlayer } from '../src/features/replay.js';

const D = (m, d, h = 0) => Date.UTC(2026, m - 1, d, h);
const bar = (timestamp, open, high, low, close, volume = 10) => ({ timestamp, open, high, low, close, volume });

test('a bar is complete at the start of the next period', () => {
  assert.equal(barEnd(D(3, 11, 14), '1h'), D(3, 11, 15));
  assert.equal(barEnd(D(3, 11), '1d'), D(3, 12));
  assert.equal(barEnd(D(3, 9), '1w'), D(3, 16));
  assert.equal(barEnd(D(2, 1), '1mo'), D(3, 1));
  assert.equal(barEnd(D(12, 1), '1mo'), Date.UTC(2027, 0, 1));
});

test('cut: complete bars are shown, the open one is told apart, the rest is hidden', () => {
  const days = [9, 10, 11, 12, 13].map((d) => bar(D(3, d), d, d + 1, d - 1, d));
  const atMidnight = cut(days, '1d', D(3, 11));
  assert.deepEqual(atMidnight.shown.map((b) => b.close), [9, 10]);
  assert.equal(atMidnight.open, null);
  assert.equal(atMidnight.hidden.length, 3);
  // noon: the bar of the 11th has opened, its high, low and close are still the future
  const atNoon = cut(days, '1d', D(3, 11, 12));
  assert.equal(atNoon.shown.length, 2);
  assert.equal(atNoon.open.timestamp, D(3, 11));
  assert.deepEqual(cut([], '1d', D(3, 11)), { shown: [], open: null, hidden: [] });
});

test('stepUntil: one step completes one bar of the driving chart, a weekend is one step', () => {
  const days = [9, 10, 11, 12, 13, 16].map((d) => bar(D(3, d), d, d, d, d));
  assert.equal(stepUntil(days, '1d', D(3, 11), 1), D(3, 12));
  assert.equal(stepUntil(days, '1d', D(3, 11), 3), D(3, 14));
  assert.equal(stepUntil(days, '1d', D(3, 11), 4), D(3, 17));
  assert.equal(stepUntil(days, '1d', D(3, 11), 99), D(3, 17));
  for (let n = 0; n <= 4; n++) assert.equal(cut(days, '1d', stepUntil(days, '1d', D(3, 11), n)).shown.length, 2 + n);
  // from the middle of a week a step on the weekly chart completes that week
  const weeks = [2, 9, 16].map((d) => bar(D(3, d), 1, 2, 0, 1));
  assert.equal(stepUntil(weeks, '1w', D(3, 11), 1), D(3, 16));
});

test('the open week is rebuilt from the complete days', () => {
  const days = [bar(D(3, 6), 50, 51, 49, 50, 5), bar(D(3, 9), 100, 104, 98, 103, 10), bar(D(3, 10), 103, 109, 101, 102, 20), bar(D(3, 11), 102, 150, 60, 140, 40)];
  assert.deepEqual(merge(days.slice(1, 3), D(3, 9)), bar(D(3, 9), 100, 109, 98, 102, 30));
  assert.deepEqual(openBar(days, '1d', D(3, 9), D(3, 11)), bar(D(3, 9), 100, 109, 98, 102, 30));
  // Wednesday noon: Wednesday's own bar is not complete and stays out
  assert.deepEqual(openBar(days, '1d', D(3, 9), D(3, 11, 12)), bar(D(3, 9), 100, 109, 98, 102, 30));
  assert.equal(openBar(days, '1d', D(3, 9), D(3, 9)), null);
});

test('splitTf: the interval the open bar is rebuilt from', () => {
  const all = ['1min', '5min', '10min', '15min', '30min', '1h', '4h', '1d', '1w', '1mo'];
  assert.equal(splitTf('1w', all, '1d'), '1d');
  assert.equal(splitTf('1mo', all, '1w'), '1d');
  assert.equal(splitTf('1mo', all, '1min'), '1h');
  assert.equal(splitTf('1d', all, '1min'), '5min');
  assert.equal(splitTf('15min', ['10min', '15min'], '10min'), null);
  assert.equal(splitTf('1min', all, '1min'), null);
});

test('the buffer of hidden bars: where it starts and what one request covers', () => {
  assert.equal(bufferStart(D(3, 11, 14), '1h'), D(3, 11, 13));
  assert.equal(bufferStart(D(3, 11, 12), '1d'), D(3, 10));
  assert.equal(windowEnd(D(3, 11), '1h', 1000), D(3, 11) + 1000 * 3600_000);
  assert.equal(parseDay('2026-03-11'), D(3, 11));
  assert.equal(parseDay('2026-02-30'), null);
});

test('the play timer keeps the pace and stops by itself', async () => {
  assert.deepEqual(SPEEDS.map(delayOf), [2000, 1000, 500, 200, 100]);
  const queue = [];
  let clock = 0;
  const timers = { setTimeout: (fn, ms) => queue.push({ fn, ms }), clearTimeout: () => queue.splice(0) };
  let answer = true;
  const player = createPlayer(async () => { clock += 30; return answer; }, { timers, now: () => clock });
  player.play();
  await new Promise((res) => setImmediate(res));
  // the step took 30 ms of the second
  assert.deepEqual(queue.map((q) => q.ms), [970]);
  player.setSpeed(10);
  assert.deepEqual(queue.map((q) => q.ms), [100]);
  answer = false;
  queue.shift().fn();
  await new Promise((res) => setImmediate(res));
  assert.equal(player.playing, false);
  assert.equal(queue.length, 0);
});
