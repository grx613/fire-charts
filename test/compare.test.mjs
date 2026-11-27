// Symbol comparison (src/features/compare.js): matching the candles of another
// symbol to the candles of the chart, percent of the first visible candle, the
// saved list. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SERIES, bucketOf, alignSeries, baseIndex, percentAt, percentSpan, priceOf, percentOf, formatPercent, visibleWindow, mergeBars, normCompare, csvColumns } from '../src/features/compare.js';
import { okRef, toCsv } from '../src/calc.js';

const HOUR = 3600_000;
const day = (d) => Date.UTC(2026, 10, d); // November 2026: the 16th and the 23rd are Mondays
const bars = (rows) => rows.map(([timestamp, close]) => ({ timestamp, close }));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('different sessions: weekend candles of a 24/7 market are skipped, nothing is shifted', () => {
  const stock = [16, 17, 18, 19, 20, 23].map(day);
  const coin = bars([[day(16), 100], [day(17), 101], [day(18), 102], [day(19), 103], [day(20), 104], [day(21), 105], [day(22), 106], [day(23), 107]]);
  assert.deepEqual(alignSeries(stock, coin, '1d'), [100, 101, 102, 103, 104, 107]);
});

test('gaps: a closed market keeps its last value; a later start is empty before the first candle', () => {
  const coin = [16, 17, 18, 19, 20, 21, 22, 23].map(day);
  assert.deepEqual(alignSeries(coin, bars([[day(16), 50], [day(17), 51], [day(18), 52], [day(20), 54], [day(23), 55]]), '1d'), [50, 51, 52, 52, 54, 54, 54, 55]);
  assert.deepEqual(alignSeries(coin.slice(0, 5), bars([[day(18), 7], [day(19), 8], [day(20), 9]]), '1d'), [null, null, 7, 8, 9]);
});

test('intraday: the candle that started no later is taken, nothing from the future', () => {
  const t0 = day(18) + 10 * HOUR;
  const other = bars([[t0 - HOUR / 2, 1], [t0 + HOUR / 2, 2], [t0 + 1.5 * HOUR, 3], [t0 + 2.5 * HOUR, 4]]);
  assert.deepEqual(alignSeries([t0, t0 + HOUR, t0 + 2 * HOUR], other, '1h'), [1, 2, 3]);
});

test('weeks and months are matched by calendar, not by the first trading day', () => {
  assert.equal(bucketOf(day(20), '1w'), day(16));
  assert.equal(bucketOf(day(27), '1mo'), day(1));
  // a holiday Monday: one market labels the week with Tuesday
  assert.deepEqual(alignSeries([day(9), day(16), day(23)], bars([[day(9), 10], [day(17), 11], [day(23), 12]]), '1w'), [10, 11, 12]);
  assert.deepEqual(alignSeries([day(10), day(17)], bars([[day(9), 10], [day(16), 11], [day(23), 12]]), '1w'), [10, 11]);
});

test('percent of the first visible candle is recalculated when the window moves', () => {
  const v = [null, 200, 210, 190, 220];
  assert.equal(baseIndex(v, 0, 5), 1);
  near(percentAt(v, 1, 4), 10);
  assert.deepEqual(percentSpan(v, 0, 5), { base: 1, min: -5, max: 10 });
  assert.equal(baseIndex(v, 2, 5), 2);
  near(percentAt(v, 2, 3), (-20 / 210) * 100);
  assert.equal(percentAt(v, 1, 0), null);
  // on the scale of the main symbol whose zero is 110: -10% is 99
  assert.equal(priceOf(110, -10), 99);
  near(percentOf(110, 99), -10);
  assert.deepEqual([3.254, -0.4, 0.004, null].map(formatPercent), ['+3.25%', '−0.40%', '0.00%', '—']);
  // the engine's from/to slides off the screen when there is free space on the right
  assert.deepEqual(visibleWindow({ from: 271, to: 367, realFrom: 279, realTo: 376 }, 367), { from: 279, to: 367 });
});

test('chunks are merged by time; closes go to the CSV as extra columns', () => {
  assert.deepEqual(mergeBars(bars([[1, 10], [2, 20], [3, 30]]), bars([[3, 31], [4, 40]])), bars([[1, 10], [2, 20], [3, 31], [4, 40]]));
  const main = [16, 17].map((d) => ({ timestamp: day(d), open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }));
  const columns = csvColumns(main, '1d', [{ name: 'BTC', bars: bars([[day(17), 90000]]) }]);
  assert.equal(toCsv(main, true, columns), 'time,open,high,low,close,volume,BTC\n2026-11-16,1,2,0.5,1.5,10,\n2026-11-17,1,2,0.5,1.5,10,90000');
});

test('the saved list: valid symbols only, no repeats, a color slot each, at most MAX_SERIES', () => {
  assert.equal(normCompare({ list: [{ ref: 'bad ref!' }, null, 5] }, okRef), undefined);
  assert.deepEqual(normCompare({ list: [{ ref: 'AAPL', c: 3, off: true }, { ref: 'AAPL' }, { ref: 'BTCUSDT', c: 3 }, { ref: 'MSFT', c: 99 }] }, okRef), { list: [{ ref: 'AAPL', c: 3, off: 1 }, { ref: 'BTCUSDT', c: 0 }, { ref: 'MSFT', c: 1 }] });
  const many = normCompare({ list: Array.from({ length: 12 }, (_, i) => ({ ref: `S${i}` })) }, okRef);
  assert.equal(many.list.length, MAX_SERIES);
  assert.deepEqual(normCompare(many, okRef), many);
});
