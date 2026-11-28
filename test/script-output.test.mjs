// The output of a script run (src/script-output.js) and its painter
// (src/script-draw.js): the format any engine may produce, drawing objects
// with a life and a cap, numbers in label texts, and the painter on a fake
// canvas — texts reach the canvas only as text. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/script.js';
import { normOutput, createObjectPool, formatValue, fillValue, indexOfTime } from '../src/script-output.js';
import { drawOutput, drawMode } from '../src/script-draw.js';

const bars = Array.from({ length: 60 }, (_, i) => ({ timestamp: i * 86400000, open: 100 + i, high: 103 + i, low: 98 + i, close: 101 + i + (i % 5), volume: 1000 }));
function fakeCanvas() {
  const calls = [];
  return new Proxy({}, {
    get: (t, k) => (k === 'calls' ? calls : k === 'measureText' ? (s) => ({ width: s.length * 6 }) : k in t ? t[k] : (...a) => calls.push([k, ...a])),
    set: (t, k, v) => {
      t[k] = v;
      return true;
    },
  });
}
const env = (out) => ({ out, overlay: true, bars, range: { from: 0, to: 60 }, bounding: { width: 800, height: 400 }, xAxis: { convertToPixel: (i) => i * 12 }, yAxis: { convertToPixel: (v) => 400 - (v - 90) * 4 }, palette: { up: '#26a69a', down: '#ef5350', muted: '#888888', text: '#eeeeee', accent: '#2f81f7', bg: '#111111', line: '#333333' }, font: 'sans-serif', lang: 'en' });

test('labels, areas, candle colors and a table of the formula language become one output format', () => {
  const script = compile('overlay(true)\nr = rsi(close, 3)\nlabel(r > 60, "RSI {}", r, digits = 0)\nfill(close, open)\nbackground(close > open, "green")\nbarcolor("teal", close > open)\ntable(r, "RSI")');
  assert.ok(script.ok, JSON.stringify(script.errors));
  const out = normOutput(script.run(bars), bars.length);
  assert.ok(out.labels[0].at.length > 0);
  assert.equal(out.fills.length, 1);
  assert.equal(out.backgrounds[0].at.length, out.barColors.filter(Boolean).length);
  assert.deepEqual(out.objects.tables[0].cells.map((c) => c.text), ['RSI', '']);
  const g = fakeCanvas();
  drawOutput(g, env(out));
  const texts = g.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.ok(texts.some((t) => /^RSI \d+$/.test(t)), JSON.stringify(texts));
  assert.ok(texts.includes('RSI'));
});

test('drawing objects live until deleted; a full kind loses its oldest object first', () => {
  const pool = createObjectPool({ labels: 2 });
  const a = pool.add('labels', { x: 1, y: 100, text: 'a' });
  pool.add('labels', { x: 2, y: 100, text: 'b' });
  pool.add('labels', { x: 3, y: 100, text: 'c' });
  assert.equal(pool.get(a), null);
  const line = pool.add('lines', { x1: 0, y1: 100, x2: 10, y2: 110, extend: 'right' });
  assert.equal(pool.set(line, { y2: 120 }), true);
  const out = normOutput({ objects: pool.list() }, bars.length);
  assert.deepEqual(out.objects.labels.map((l) => l.text), ['b', 'c']);
  assert.equal(out.objects.lines[0].y2, 120);
  const evil = '<img src=x onerror=alert(1)>';
  const g = fakeCanvas();
  drawOutput(g, env(normOutput({ objects: { labels: [{ x: 5, y: 100, text: evil }] } }, bars.length)));
  assert.deepEqual(g.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]), [evil]);
});

test('numbers in texts, times as bar indexes, what a small chart shows', () => {
  assert.equal(fillValue('{+}%', 3.44, 1, 'en'), '+3.4%');
  assert.equal(fillValue('RSI', 70.2, 0, 'en'), 'RSI 70');
  assert.equal(formatValue(1234567, null, 'en'), '1.23M');
  assert.equal(indexOfTime([0, 10, 20], 25), 2.5);
  assert.deepEqual([drawMode({ width: 1000, height: 500 }), drawMode({ width: 300, height: 300 }), drawMode({ width: 300, height: 300 }, true)], ['full', 'dots', 'compact']);
});
