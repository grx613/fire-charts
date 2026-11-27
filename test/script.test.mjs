// Formula language (src/script.js): the example from the docs, functions against
// hand calculations and against the indicators in calc.js, errors with positions,
// safety limits. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, LIMITS, ERRORS, FUNCTIONS } from '../src/script.js';
import { series, EXTRA_INDICATORS } from '../src/calc.js';

const near = (a, b) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const bar = (i, o, h, l, c, v = 100) => ({ timestamp: Date.UTC(2026, 0, 1 + i), open: o, high: h, low: l, close: c, volume: v });
// Closes: 11, 12, 14, 10, 12, 15
const BARS = [bar(0, 10, 12, 9, 11, 100), bar(1, 11, 13, 10, 12, 200), bar(2, 12, 15, 11, 14, 300), bar(3, 14, 14, 10, 10, 400), bar(4, 10, 13, 9, 12, 500), bar(5, 12, 16, 12, 15, 600)];
const calc = (expr, bars = BARS) => {
  const script = compile(`plot(${expr})`);
  assert.ok(script.ok, `${expr}: ${JSON.stringify(script.errors)}`);
  const out = script.run(bars);
  assert.ok(out.ok, `${expr}: ${JSON.stringify(out.errors)}`);
  return out.plots[0].values;
};
const same = (got, want) => {
  assert.equal(got.length, want.length);
  want.forEach((w, i) => (w === null ? assert.equal(got[i], null) : near(got[i], w)));
};
const first = (src) => {
  const e = compile(src).errors[0];
  return [e.line, e.col, e.code];
};
function randomBars(n) {
  let s = 7;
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
    const o = p;
    p = Math.max(1, p + (rnd() - 0.5) * 2);
    out.push({ timestamp: Date.UTC(2020, 0, 1) + i * 86400_000, open: o, high: Math.max(o, p) + rnd(), low: Math.min(o, p) - rnd(), close: p, volume: Math.round(rnd() * 1000) });
  }
  return out;
}
const MACD = `// MACD
len = input(14, "Length")
fast = ema(close, 12)
slow = ema(close, 26)
macd = fast - slow
signal = ema(macd, 9)
plot(macd, "MACD", color = "#3b9eff")
plot(signal, "Signal", color = "#f5a524")
hist(macd - signal, "Hist")
hline(0)
`;

test('MACD script: inputs, outputs and values', () => {
  const script = compile(MACD);
  assert.equal(script.ok, true);
  assert.deepEqual(script.inputs, [{ id: 'len', title: 'Length', default: 14, min: null, max: null, step: 1, integer: true }]);
  assert.deepEqual(script.outputs.plots.map((p) => [p.type, p.title, p.color]), [['line', 'MACD', '#3b9eff'], ['line', 'Signal', '#f5a524'], ['hist', 'Hist', null]]);
  const bars = randomBars(300);
  const out = script.run(bars);
  const c = bars.map((b) => b.close);
  const fast = series.ema(c, 12);
  const slow = series.ema(c, 26);
  const macd = c.map((_, i) => (slow[i] === null ? null : fast[i] - slow[i]));
  same(out.plots[0].values, macd);
  same(out.plots[1].values, series.ema(macd, 9));
  assert.deepEqual(out.hlines.map((h) => h.value), [0]);
});

test('ema, rsi and atr match the indicators in calc.js', () => {
  const bars = randomBars(400);
  const c = bars.map((b) => b.close);
  same(calc('ema(close, 26)', bars), series.ema(c, 26));
  same(calc('sma(close, 20)', bars), series.sma(c, 20));
  same(calc('wma(close, 20)', bars), series.wma(c, 20));
  for (const [fn, key] of [['hma', 'hma'], ['dema', 'dema'], ['tema', 'tema']]) same(calc(`${fn}(close, 20)`, bars), EXTRA_INDICATORS.find((x) => x.name === fn.toUpperCase()).calc(bars, [20]).map((r) => r[key] ?? null));
  // the least squares line through 1, 2, 3, 4, 5 ends on the last point
  same(calc('linreg(close, 5)', [1, 2, 3, 4, 5].map((p, i) => ({ timestamp: i * 86400000, open: p, high: p, low: p, close: p, volume: 1 }))), [null, null, null, null, 5]);
  same(calc('stdev(close, 20)', bars), series.stdev(c, 20));
  same(calc('rsi(close, 14)', bars), series.rsi(c, 14));
  same(calc('atr(14)', bars), EXTRA_INDICATORS.find((x) => x.name === 'ATR').calc(bars, [14]).map((r) => r.atr ?? null));
});

test('functions against hand calculations', () => {
  same(calc('sma(close, 3)'), [null, null, 37 / 3, 12, 12, 37 / 3]);
  same(calc('ema(close, 3)'), [null, null, 37 / 3, 67 / 6, 139 / 12, 319 / 24]);
  same(calc('rma(close, 3)'), [null, null, 37 / 3, 104 / 9, 316 / 27, 1037 / 81]);
  same(calc('highest(high, 3) - lowest(low, 3)'), [null, null, 6, 5, 6, 7]);
  same(calc('sum(volume, 2)'), [null, 300, 500, 700, 900, 1100]);
  same(calc('rsi(close, 2)'), [null, null, 100, 100 - 100 / 1.375, 100 - 100 / 2.375, 100 - 100 / 5.375]);
  same(calc('atr(2)'), [null, 3, 3.5, 3.75, 3.875, 3.9375]);
  same(calc('close - close[1]'), [null, 1, 2, -4, 2, 3]);
  same(calc('close > open ? high : low'), [12, 13, 15, 10, 13, 16]);
  same(calc('crossover(close, 12)'), [0, 0, 1, 0, 0, 1]);
  same(calc('barssince(close > 13)'), [null, null, 0, 1, 2, 0]);
  same(calc('valuewhen(close > 13, volume)'), [null, null, 300, 300, 300, 600]);
  same(calc('close / (close - 12)'), [-11, null, 7, -5, null, 5]);
  same(calc('2 + 3 * 4 - 2 ^ 3'), new Array(6).fill(6));
});

test('output: colors per bar, levels and markers', () => {
  const out = compile('overlay(true)\nhist(close - open, color = close > open ? "green" : "red")\nhline(input(70, "Top"))\nmarker(crossunder(close, 12), "down", "Sell")').run(BARS, [80]);
  assert.deepEqual(out.plots[0].colors, ['#26a69a', '#26a69a', '#26a69a', '#ef5350', '#26a69a', '#26a69a']);
  assert.equal(out.hlines[0].value, 80);
  assert.deepEqual(out.markers, [{ shape: 'down', position: 'above', title: 'Sell', color: null, at: [3] }]);
});

test('errors carry a position and a stable code', () => {
  assert.deepEqual(first('a = sma(close, 5)\nb = a +* 2\nplot(b)'), [2, 8, 'E_UNEXPECTED']);
  assert.deepEqual(first('plot(close'), [1, 11, 'E_CLOSE']);
  assert.deepEqual(first('\n\nplot(zzz)'), [3, 6, 'E_UNKNOWN_NAME']);
  assert.deepEqual(first('plot(foo(1))'), [1, 6, 'E_UNKNOWN_FUNCTION']);
  assert.deepEqual(first('plot(ema(close, open))'), [1, 17, 'E_ARG_SCALAR']);
  assert.deepEqual(first('close + 1'), [1, 1, 'E_NO_EFFECT']);
  assert.equal(compile('plot(foo(1))').errors[0].message, 'Unknown function "foo"');
  for (const code of Object.keys(ERRORS)) assert.match(code, /^E_[A-Z_]+$/);
  assert.ok(FUNCTIONS.length >= 40);
});

test('safety: no way out of the language, limits instead of hangs', () => {
  for (const name of ['constructor', '__proto__', 'prototype', 'globalThis', 'window', 'eval', 'Function']) {
    assert.deepEqual(first(`plot(${name})`), [1, 6, 'E_UNKNOWN_NAME']);
    assert.deepEqual(first(`x = ${name}("1")`), [1, 5, 'E_UNKNOWN_FUNCTION']);
    same(compile(`${name} = close * 2\nplot(${name})`).run(BARS).plots[0].values, [22, 24, 28, 20, 24, 30]);
  }
  for (const src of ['x = close.constructor', 'x = close["constructor"]', 'x = {}', 'x = 1; y = 2']) assert.equal(compile(src).ok, false, src);
  assert.equal(first(`plot(close)\n//${'x'.repeat(LIMITS.source)}`)[2], 'E_TOO_LONG');
  assert.equal(first(`x = ${'('.repeat(LIMITS.depth + 5)}1`)[2], 'E_DEPTH');
  assert.equal(first('a=1\n'.repeat(LIMITS.nodes + 100))[2], 'E_NODES');
  assert.equal(first(Array.from({ length: LIMITS.plots + 1 }, () => 'plot(close)').join('\n'))[2], 'E_PLOTS');
  // 190 weighted averages with a 5000-candle window: stopped by the budget at once
  const heavy = compile(`${Array.from({ length: 190 }, (_, i) => `v${i} = wma(close, 5000)`).join('\n')}\nplot(v1)`);
  const out = heavy.run(randomBars(5000));
  assert.deepEqual([out.ok, out.errors[0].code, out.plots], [false, 'E_BUDGET', []]);
  assert.equal(compile('plot(ema(close, input(5)))').run(BARS, [0]).errors[0].code, 'E_LENGTH');
  assert.equal(compile('x = ').run(BARS).errors[0].code, 'E_NOT_COMPILED');
});
