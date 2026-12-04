// Drawing tools of the feature modules: the math of long/short positions
// (features/positions.js), of waves and patterns (features/patterns.js) and of
// the ends of a channel (features/channels.js), and the `tools` field every
// module lists its tools in. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFeature, toolsOf } from '../src/plugins.js';
import { FEATURES } from '../src/fire-charts.js';
import positions, { atrOf, defaultLevels, positionStats, positionSize, positionOutcome, constrainPosition, positionModel, parseSettings, formatSettings, durationParts, labelLeft, POSITION_RULES } from '../src/features/positions.js';
import patterns, { legRatios, harmonicName, labelSides, apexOf } from '../src/features/patterns.js';
import { channelEnds, channelText, channelLines } from '../src/features/channels.js';
import { figureAt, cleanRule } from '../src/alert-rules.js';

const DAY = 86400_000;
const bar = (i, high, low, close) => ({ timestamp: i * DAY, open: close, high, low, close });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('the `tools` field: names of the drawing tools a module adds, counted without a browser', () => {
  assert.equal(checkFeature({ name: 'zigzag', tools: ['zigzag', 'wave2'] }), null);
  for (const bad of ['zigzag', [1], ['no spaces'], ['x'], ['twice', 'twice'], {}]) assert.match(checkFeature({ name: 'zigzag', tools: bad }), /tools/);
  assert.deepEqual(toolsOf([{ name: 'aa', tools: ['one', 'two'] }, { name: 'bb' }, { name: 'cc', tools: ['two', 'three'] }, { name: 'Not Valid', tools: ['four'] }, null]), ['one', 'two', 'three']);
  assert.deepEqual(toolsOf(null), []);
  // the built-in modules
  assert.deepEqual(positions.tools, ['longPosition', 'shortPosition', 'priceRange', 'dateRange']);
  assert.equal(patterns.tools.length, 8);
  for (const name of [...positions.tools, ...patterns.tools]) assert.ok(toolsOf(FEATURES).includes(name), name);
});

test('a new position: the stop one ATR away, the target at two risks; 2% of the price without an ATR', () => {
  // true ranges of the last three bars after a close of 100: 5, 6, 7 → ATR(3) = 6
  const bars = [bar(0, 101, 99, 100), bar(1, 104, 99, 103), bar(2, 108, 102, 107), bar(3, 107, 100, 101)];
  assert.equal(atrOf(bars, 3), 6);
  assert.equal(atrOf(bars), null);
  assert.deepEqual(defaultLevels('long', 101, bars, { ...POSITION_RULES, atr: 3 }), { target: 113, stop: 95 });
  assert.deepEqual(defaultLevels('short', 101, bars, { ...POSITION_RULES, atr: 3 }), { target: 89, stop: 107 });
  assert.deepEqual(defaultLevels('long', 200, bars), { target: 208, stop: 196 });
});

test('position numbers: percent, reward to risk, size from the account and the risk', () => {
  assert.deepEqual(positionStats('long', 100, 110, 95), { side: 'long', entry: 100, target: 110, stop: 95, reward: 10, risk: 5, targetPct: 10, stopPct: -5, ratio: 2 });
  assert.equal(positionStats('short', 100, 90, 104).ratio, 2.5);
  assert.equal(positionStats('long', 100, 90, 95), null);
  assert.deepEqual(positionSize({ account: 10000, risk: 1, entry: 100, stop: 95 }), { money: 100, qty: 20, value: 2000 });
  assert.equal(positionSize({ account: 10000, risk: 1, entry: 100, stop: 100 }), null);
  assert.deepEqual(parseSettings(formatSettings({ account: 2500.75, risk: 0.5 })), { account: 2500.75, risk: 0.5 });
  assert.equal(parseSettings('a=1e9;r=<b>'), null);
  assert.deepEqual(durationParts(3 * DAY + 4 * 3600_000), { d: 3, h: 4, m: 0 });
  assert.equal(labelLeft(390, 60, 400), 338);
});

test('what the price reached first after the entry; both levels in one bar count as the stop', () => {
  const bars = [bar(0, 120, 90, 100), bar(1, 104, 99, 103), bar(2, 109, 101, 108), bar(3, 111, 105, 110), bar(4, 112, 94, 95)];
  // the bar of the entry (day 0) covered both levels before the entry and is not counted
  assert.deepEqual(positionOutcome('long', 110, 95, bars, 0), { hit: 'target', index: 3, timestamp: 3 * DAY, price: 110, bars: 3 });
  assert.equal(positionOutcome('long', 110, 99.5, bars, 0).hit, 'stop');
  assert.equal(positionOutcome('long', 111.5, 94.5, bars, 0).hit, 'stop');
  assert.deepEqual(positionOutcome('long', 130, 80, bars, 0), { hit: null, index: 4, timestamp: 4 * DAY, price: 95, bars: 4 });
  assert.equal(positionOutcome('long', 110, 95, bars, 0, 2 * DAY).hit, null);
  assert.equal(positionOutcome('short', 94, 120.5, bars, 0).hit, 'target');
});

test('the three points of a position stay a position; damaged points draw nothing', () => {
  const points = [{ timestamp: 10, value: 100 }, { timestamp: 50, value: 110 }, { timestamp: 50, value: 95 }];
  Object.assign(points[1], { timestamp: 70, value: 90 });
  constrainPosition('long', points, 1);
  assert.equal(points[2].timestamp, 70);
  assert.ok(points[1].value > 100 && points[1].value < 100.01);
  assert.ok(positionModel('long', points));
  for (const junk of [null, [], [{ value: 1 }], [{ value: 100 }, { value: 90 }, { value: 95 }]]) assert.equal(positionModel('long', junk), null);
});

test('patterns: leg ratios, harmonic names, label sides, the apex of a triangle', () => {
  assert.deepEqual(legRatios([0, 100, 50, 150, 100]), [0.5, 2, 0.5]);
  near(legRatios([100, 200, 138.2])[0], 0.618);
  // X 100, A 200, B at 0.618, C at half of AB, D at 0.786 of XA
  assert.equal(harmonicName(100, 200, 138.2, 169.1, 121.4), 'Gartley');
  assert.equal(harmonicName(100, 200, 155, 182, 111.4), 'Bat');
  assert.equal(harmonicName(100, 200, 121.4, 160.7, 73), 'Butterfly');
  assert.equal(harmonicName(100, 200, 150, 194.3, 38.2), 'Crab');
  assert.equal(harmonicName(100, 200, 134, 169.1, 121.4), '');
  assert.deepEqual(labelSides([500, 300, 400, 100]), [1, -1, 1, -1]);
  assert.deepEqual(apexOf({ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 20 }, { x: 10, y: 15 }), { x: 20, y: 10 });
});

test('a channel runs from its first point to the second, extended to the right by default; an alert watches what is drawn', () => {
  // No text (a channel saved earlier) — extended to the right only
  assert.deepEqual(channelEnds(''), { left: false, right: true });
  assert.deepEqual(channelEnds('l=1;r=0'), { left: true, right: false });
  assert.equal(channelText({ left: false, right: true }), '');
  assert.equal(channelText({ left: true, right: false }), 'l=1;r=0');
  // A pane 800 wide; points (100, 300) and (300, 200), the third one 40 px below the line
  const c = [{ x: 100, y: 300 }, { x: 300, y: 200 }, { x: 200, y: 290 }];
  const xs = (lines) => lines.map((l) => l.coordinates.map((p) => p.x));
  assert.deepEqual(xs(channelLines(c, 800, 400)), [[100, 800], [100, 800]]);
  assert.deepEqual(xs(channelLines(c, 800, 400, 0, { left: true, right: true })), [[0, 800], [0, 800]]);
  assert.deepEqual(xs(channelLines(c, 800, 400, 1, { left: false, right: false })), [[100, 300], [100, 300], [100, 300]]);
  // The rule: the sides are fig.l / fig.r; a channel not extended to the right ends at its second point
  const bars = Array.from({ length: 6 }, (_, i) => ({ timestamp: i * 3600_000, open: 10, high: 11, low: 9, close: 10 }));
  const fig = { n: 'parallelStraightLine', p: [[3600_000, 10], [3 * 3600_000, 14], [2 * 3600_000, 9]] };
  assert.deepEqual([figureAt(fig, bars, '1h').from, figureAt(fig, bars, '1h').to], [1, null]);
  assert.deepEqual([figureAt({ ...fig, r: 0 }, bars, '1h').from, figureAt({ ...fig, r: 0 }, bars, '1h').to], [1, 3]);
  assert.deepEqual(figureAt({ ...fig, l: 1 }, bars, '1h').at(0), [5, 8]);
  assert.deepEqual(cleanRule({ t: 'draw', op: 'exit', fig: { ...fig, l: true, r: false } }).fig, { ...fig, l: 1, r: 0 });
});
