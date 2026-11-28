// The Pine Script compatible engine (src/compat/): a few hand-calculated checks
// on six candles, errors with their place, the work budget. The full test is
// in the site's repository; this one travels with the library. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, detectLanguage } from '../src/compat/index.js';

const bar = (i, o, h, l, c, v = 100) => ({ timestamp: Date.UTC(2026, 0, 1 + i), open: o, high: h, low: l, close: c, volume: v });
// Closes 11, 12, 14, 10, 12, 15
const BARS = [bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12), bar(2, 12, 15, 11, 14), bar(3, 14, 14, 10, 10), bar(4, 10, 13, 9, 12), bar(5, 12, 16, 12, 15)];
const H = '//@version=6\nindicator("t")\n';
const values = (body) => {
  const s = compile(H + body);
  assert.ok(s.ok, JSON.stringify(s.errors));
  const r = s.run(BARS);
  assert.ok(r.ok, JSON.stringify(r.errors));
  return r.plots.map((p) => p.values.map((v) => (v === null ? null : Math.round(v * 1e4) / 1e4)));
};

test('the language of a text is told without either engine', () => {
  assert.equal(detectLanguage('//@version=6\nindicator("x")\nplot(close)'), 'compat');
  assert.equal(detectLanguage('plot(ema(close, 9))'), 'formula');
});

test('var, history, the memory of a call per place, a function with a loop', () => {
  assert.deepEqual(values('var c = 0\nc += 1\nplot(c)\nplot(close[1])'), [[1, 2, 3, 4, 5, 6], [null, 11, 12, 14, 10, 12]]);
  assert.deepEqual(values('f(src) => ta.sma(src, 2)\nplot(f(close))\nplot(f(open))'), [[null, 11.5, 13, 12, 11, 13.5], [null, 10.5, 11.5, 13, 12, 11]]);
  assert.deepEqual(values('s3(x) =>\n    t = 0.0\n    for i = 0 to 2\n        t += x[i]\n    t\nplot(s3(close))'), [[null, null, 37, 36, 36, 37]]);
  assert.deepEqual(values('plot(ta.rsi(close, 2))'), [[null, null, 100, 27.2727, 57.8947, 81.3953]]);
});

test('errors have a place and a code; an endless loop stops', () => {
  const e = compile(H + 'plot(ta.smaa(close))').errors[0];
  assert.deepEqual([e.line, e.col, e.code], [3, 9, 'E_UNKNOWN_FUNCTION']);
  const r = compile(H + 'x = 0\nwhile true\n    x += 1\nplot(x)').run(BARS);
  assert.equal(r.errors[0].code, 'E_LOOP_COUNT');
});

test('boxes and tables: drawing objects alive after the last bar, in the shared output format', () => {
  const s = compile(`${H}var b = box.new(bar_index, high, bar_index, low, bgcolor = color.new(color.blue, 80))
b.set_right(bar_index)
b.set_top(math.max(b.get_top(), high))
var t = table.new(position.top_right, 2, 2, border_color = color.gray, border_width = 1)
if barstate.islast
    t.cell(0, 0, "Close")
    t.cell(1, 0, str.tostring(close), text_color = color.green)
    t.merge_cells(0, 1, 1, 1)
    t.cell(0, 1, "merged")
plot(close)`);
  assert.ok(s.ok, JSON.stringify(s.errors));
  const { objects } = s.run(BARS);
  assert.deepEqual([objects.boxes[0].left, objects.boxes[0].right, objects.boxes[0].top, objects.boxes[0].bottom], [0, 5, 16, 9]);
  assert.equal(objects.tables[0].position, 'top-right');
  assert.deepEqual(objects.tables[0].cells.map((c) => [c.text, c.cols || 1]), [['Close', 1], ['15', 1], ['merged', 2]]);
});

test('a strategy: a market entry at the next open, a target and a stop by the way of the price, the state the script sees', () => {
  const s = compile('//@version=6\nstrategy("S", initial_capital = 1000)\nif bar_index == 0\n    strategy.entry("L", strategy.long, qty = 2)\nstrategy.exit("X", "L", limit = 14.5, stop = 9.5)\nplot(strategy.position_size)');
  assert.ok(s.ok && s.strategy, JSON.stringify(s.errors));
  const r = s.run(BARS);
  // In at the open of candle 1 (11); candle 2 goes 12 → 11 → 15: the target 14.5
  const t = r.strategy.trades[0];
  assert.deepEqual([t.entryIndex, t.entryPrice, t.exitIndex, t.exitPrice, t.reason, t.profit], [1, 11, 2, 14.5, 'target', 7]);
  assert.deepEqual(r.plots[0].values, [0, 2, 0, 0, 0, 0]);
  assert.deepEqual(r.strategy.equity, [1000, 1002, 1007, 1007, 1007, 1007]);
});
