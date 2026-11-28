// Custom intervals (intervals.js, tf-merge.js) and chart kinds with an axis
// of their own (series.js): pure functions on hand-made examples. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTf, canonTf, okTf, planOf, tfBarEnd } from '../src/intervals.js';
import { aggregateBars } from '../src/tf-merge.js';
import { renko, lineBreak, kagi, pointFigure, rangeBars, buildKind, TIMELESS } from '../src/series.js';
import { normCell, CHART_TYPES, kindParams } from '../src/calc.js';

const MIN = 60_000;
const DAY = 86_400_000;
const run = (iso, n, step) => Array.from({ length: n }, (_, i) => ({ timestamp: Date.parse(iso) + i * step, open: i, high: i + 1, low: i - 1, close: i + 0.5, volume: 10 }));
const at = (b) => new Date(b.timestamp).toISOString().slice(0, 16);
const byClose = (closes) => closes.map((c, i) => ({ timestamp: i * DAY, open: i ? closes[i - 1] : c, high: Math.max(c, i ? closes[i - 1] : c), low: Math.min(c, i ? closes[i - 1] : c), close: c, volume: 1 }));
const oc = (b) => [b.open, b.close];

test('interval ids: number and unit, whole hours become hours, limits', () => {
  assert.deepEqual(parseTf('45min'), { id: '45min', n: 45, unit: 'min', ms: 45 * MIN });
  assert.equal(canonTf('120min'), '2h');
  for (const bad of ['0min', '24h', '60s', '366d', '13mo', '7x', '', null]) assert.equal(okTf(bad), false, String(bad));
  for (const ok of ['1s', '2min', '23h', '2d', '2w', '3mo', '12mo', '1h', '1d']) assert.equal(okTf(ok), true, ok);
});

test('a custom interval is built from the longest ready-made one that divides it; seconds need one-second bars', () => {
  const tfs = ['1min', '5min', '15min', '30min', '1h', '4h', '1d', '1w', '1mo'];
  assert.equal(planOf('1h', tfs).native, true);
  assert.equal(planOf('45min', tfs).base, '15min');
  assert.equal(planOf('8h', tfs).base, '4h');
  assert.equal(planOf('2d', tfs).base, '1d');
  assert.equal(planOf('3mo', tfs).base, '1mo');
  assert.equal(planOf('30s', tfs), null);
  assert.equal(planOf('30s', ['1s', ...tfs]).base, '1s');
  assert.equal(planOf('1w', ['1d']).base, '1d');
});

test('45 minutes of a market that opens at 9:30 New York time: the grid starts at the open, summer and winter', () => {
  const session = { tz: 'America/New_York', open: '09:30' };
  const summer = aggregateBars(run('2026-10-30T13:30:00Z', 26, 15 * MIN), '45min', { session }).bars;
  const winter = aggregateBars(run('2026-11-02T14:30:00Z', 26, 15 * MIN), '45min', { session }).bars;
  assert.deepEqual([at(summer[0]), at(summer[1]), summer.length], ['2026-10-30T13:30', '2026-10-30T14:15', 9]);
  assert.deepEqual([at(winter[0]), at(winter[1]), winter.length], ['2026-11-02T14:30', '2026-11-02T15:15', 9]);
  // the first bar: open of the first base bar, close of the third, the extremes, the volume sum; the last bar of the day is shorter
  assert.deepEqual(winter[0], { timestamp: Date.parse('2026-11-02T14:30:00Z'), open: 0, high: 3, low: -1, close: 2.5, volume: 30 });
  assert.equal(winter[8].volume, 20);
  // without a session the grid starts at midnight UTC
  assert.equal(at(aggregateBars(run('2026-11-02T14:30:00Z', 6, 15 * MIN), '45min').bars[0]), '2026-11-02T14:15');
});

test('days are counted from the first trading day of the year; months make quarters; a chunk with history behind it drops its first bar', () => {
  const day = (d, v) => ({ timestamp: Date.parse(`${d}T00:00:00Z`), open: v, high: v, low: v, close: v });
  const days = ['2025-12-30', '2025-12-31', '2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07'].map((d, i) => day(d, i + 1));
  assert.deepEqual(aggregateBars(days, '2d', { partial: true }).bars.map((b) => [at(b).slice(0, 10), b.open, b.close]), [['2026-01-02', 3, 4], ['2026-01-06', 5, 6]]);
  const months = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'].map((d, i) => day(d, i + 1));
  assert.deepEqual(aggregateBars(months, '3mo').bars.map((b) => [at(b).slice(0, 10), b.close]), [['2026-01-01', 3], ['2026-04-01', 4]]);
  assert.equal(new Date(tfBarEnd(Date.parse('2026-02-01T00:00:00Z'), '3mo')).toISOString().slice(0, 10), '2026-04-01');
  const cut = aggregateBars(run('2026-11-02T14:45:00Z', 8, 15 * MIN), '45min', { session: { tz: 'America/New_York', open: '09:30' }, partial: true });
  assert.deepEqual([cut.from, at(cut.bars[0])], [2, '2026-11-02T15:15']);
});

test('Renko, line break, Kagi, point and figure, range bars — by hand', () => {
  // Renko, box 10: 111 → 100–110; 125 → 110–120; 99 → 110–100 (two boxes back); 131 → 110–120, 120–130
  assert.deepEqual(renko(byClose([100, 104, 111, 125, 119, 108, 99, 131]), { box: 10, live: false }).map(oc), [[100, 110], [110, 120], [110, 100], [110, 120], [120, 130]]);
  // Three-line break: 9 breaks the low of the last three lines (10) — a line from the previous open (12)
  assert.deepEqual(lineBreak(byClose([10, 11, 12, 13, 12.5, 11.5, 9, 9.5, 14]), { lines: 3, live: false }).map(oc), [[10, 11], [11, 12], [12, 13], [12, 9], [12, 14]]);
  // Kagi, reversal 5: thin below the previous waist (100), thick again above the previous shoulder (112)
  const k = kagi(byClose([100, 103, 106, 102, 100, 104, 112, 108, 95, 101, 120]), { box: 5, live: false });
  assert.deepEqual(k.map(oc), [[100, 106], [106, 100], [100, 112], [112, 95], [95, 120]]);
  assert.deepEqual(k.slice(3).map((b) => [b.thick, b.flip]), [[true, 100], [false, 112]]);
  // Point and figure, box 1, three boxes to reverse
  assert.deepEqual(pointFigure(byClose([10.5, 11.2, 13.7, 12.9, 10.4, 11.5, 13.1]), { box: 1, reversal: 3, live: false }).map((b) => [b.open, b.close, b.boxes]), [[10, 14, 4], [13, 10, 3], [11, 14, 3]]);
  // Range bars, range 2: the price walks open → low → high → close
  const r = rangeBars([{ timestamp: 0, open: 10, high: 11, low: 9.5, close: 10.5 }, { timestamp: DAY, open: 10.5, high: 14.2, low: 10.2, close: 14 }], { box: 2, live: false });
  assert.deepEqual(r.map((b) => [b.open, b.high, b.low, b.close]), [[10, 11.5, 9.5, 11.5], [11.5, 13.5, 11.5, 13.5], [13.5, 14.2, 13.5, 14]]);
});

test('a new candle changes the last bar only and adds bars after it — every kind', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const bars = [];
  let price = 100;
  for (let i = 0; i < 160; i++) {
    const open = price;
    price = Math.max(5, price + (rnd() - 0.5) * 6);
    bars.push({ timestamp: i * DAY, open, high: Math.max(open, price) + rnd(), low: Math.min(open, price) - rnd(), close: price });
  }
  for (const kind of TIMELESS) {
    let prev = null;
    for (let n = 20; n <= bars.length; n++) {
      const out = buildKind(kind, bars.slice(0, n), { box: 3 }).bars;
      if (prev) {
        for (let i = 0; i < prev.length - 1; i++) assert.deepEqual(oc(out[i]), oc(prev[i]), `${kind}: bar ${i} at candle ${n}`);
        assert.equal(out[prev.length - 1].timestamp, prev[prev.length - 1].timestamp, `${kind}: candle ${n}`);
      }
      prev = out;
    }
  }
});

test('state: a custom interval, a chart kind and its settings survive normalization', () => {
  assert.equal(CHART_TYPES.length, 16);
  const cell = normCell({ ref: 'AAA', tf: '180min', type: 'pnf', tp: { pnf: { mode: 1, size: 2.5, rev: 99 }, junk: { a: 1 } } });
  assert.deepEqual([cell.tf, cell.type, cell.tp], ['3h', 'pnf', { pnf: { mode: 1, size: 2.5 } }]);
  assert.deepEqual(kindParams(cell, 'pnf'), { mode: 1, size: 2.5, len: 14, rev: 3 });
  assert.equal(normCell({ ref: 'AAA', tf: '7x', type: 'zzz' }).tf, '1d');
});
