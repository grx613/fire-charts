// Alerts by a rule (src/alert-rules.js): the indicators built into the engine
// counted without the engine, a drawing as a function of the bar number, the
// check itself. Run: npm test
//
// fixtures/engine-indicators.json is what the chart engine itself returned in
// a browser for 170 daily bars: the rows of each of its indicators and the
// bar a moment of time falls on. The formulas of this library must give the
// same numbers bar by bar — an alert checked on a server and the line on the
// chart are then one calculation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENGINE, barIndex, cleanRule, closedCount, evaluate, figureAt, indicatorLines, indicatorRows, operandLabel } from '../src/alert-rules.js';
import { EXTRA_INDICATORS, avpCalc } from '../src/calc.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/engine-indicators.json', import.meta.url), 'utf8'));
const HOUR = 3600_000;
const T0 = Date.UTC(2026, 10, 2, 7);
const hourly = (closes, t0 = T0) => closes.map((c, i) => ({ timestamp: t0 + i * HOUR, open: closes[i - 1] ?? c, high: Math.max(c, closes[i - 1] ?? c) + 1, low: Math.min(c, closes[i - 1] ?? c) - 1, close: c, volume: 100 }));
const level = (v, op = 'up') => ({ t: 'draw', op, fig: { n: 'horizontalStraightLine', p: [[null, v]] } });

test('engine indicators: the same numbers as the engine, bar by bar', () => {
  assert.deepEqual([...new Set(FX.inds.map((x) => x.n))].sort(), Object.keys(ENGINE).filter((n) => n !== 'VOL').sort());
  for (const ind of FX.inds) {
    const rows = indicatorRows(ind.n, ind.p, FX.bars);
    assert.deepEqual(indicatorLines(ind.n, ind.p), ind.lines, ind.n);
    // The terminal counts the average traded price itself: the engine's needs turnover and gives zero without it
    if (ind.n === 'AVP') {
      assert.deepEqual(rows, avpCalc(FX.bars));
      continue;
    }
    for (const [key] of ind.lines) {
      ind.cols[key].forEach((want, i) => {
        const got = rows[i][key];
        if (want === null) assert.ok(got === undefined || got === null, `${ind.n} ${key}[${i}]`);
        else assert.ok(Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want)), `${ind.n} ${JSON.stringify(ind.p)} ${key}[${i}]: engine ${want}, library ${got}`);
      });
    }
  }
  // The library's own indicators are counted by calc.js itself
  for (const ind of EXTRA_INDICATORS) assert.deepEqual(indicatorRows(ind.name, [], FX.bars), ind.calc(FX.bars, ind.params), ind.name);
});

test('a point of a drawing falls on the same bar as in the engine', () => {
  for (const [ts, i] of FX.index) assert.equal(barIndex(FX.bars, ts, FX.tf), i);
});

test('a trend line is straight in bar numbers: a weekend does not bend it; it goes on to the right', () => {
  // Friday 07–09 and Monday 07–09: six bars in a row, three days between the third and the fourth
  const bars = [...hourly([100, 101, 102]), ...hourly([103, 104, 105], T0 + 3 * 24 * HOUR)];
  const line = figureAt({ n: 'segment', p: [[T0, 100], [T0 + 2 * HOUR, 104]] }, bars, '1h');
  assert.deepEqual([0, 1, 2, 3, 5].map((i) => line.at(i)), [100, 102, 104, 106, 110]);
  // A logarithmic scale: from 10 to 1000 in two bars passes 100, not 505
  const log = figureAt({ n: 'segment', p: [[T0, 10], [T0 + 2 * HOUR, 1000]] }, bars, '1h', true);
  assert.ok(Math.abs(log.at(1) - 100) < 1e-9);
  // A rectangle exists between its bars only
  const rect = figureAt({ n: 'rect', p: [[T0 + HOUR, 12], [T0 + 2 * HOUR, 20]] }, bars, '1h');
  assert.deepEqual([rect.at(0), rect.at(1), rect.at(3)], [null, [12, 20], null]);
});

test('the check: a new alert only marks its start; a bar closed after it fires; within the bar — once per bar', () => {
  const bars = hourly([10, 11, 12, 13]);
  const rule = level(12.5);
  assert.deepEqual(evaluate({ rule }, bars, { tf: '1h', closed: 4 }), { ok: true, seen: bars[3].timestamp, lastAt: null, fire: null, ended: false });
  assert.deepEqual(evaluate({ rule, seen: bars[2].timestamp }, bars, { tf: '1h', closed: 4 }).fire, { at: bars[3].timestamp, what: 'up', x: 13, y: 12.5, intra: false });
  // The fourth bar is still open: only an alert that counts within the bar fires
  assert.equal(evaluate({ rule, seen: bars[2].timestamp }, bars, { tf: '1h', closed: 3 }).fire, null);
  const now = evaluate({ rule, intra: true, seen: bars[2].timestamp }, bars, { tf: '1h', closed: 3 });
  assert.equal(now.fire.intra, true);
  assert.equal(evaluate({ rule, intra: true, seen: now.seen, lastAt: now.lastAt }, bars, { tf: '1h', closed: 4 }).fire, null);
  assert.equal(closedCount(bars, '1h', T0 + 3 * HOUR + 1), 3);
  // An indicator against a number: the average of three closes crosses 11.5 on the last bar
  const ma = { t: 'ind', op: 'up', a: { k: 'ind', n: 'MA', p: [3], l: 'ma1' }, b: { k: 'num', v: 11.5 } };
  assert.equal(evaluate({ rule: cleanRule(ma), seen: bars[2].timestamp }, bars, { tf: '1h', closed: 4 }).fire.x, 12);
  assert.equal(operandLabel(ma.a), 'MA 3');
  assert.equal(cleanRule({ ...ma, a: { ...ma.a, n: 'NOPE' } }), null);
});
