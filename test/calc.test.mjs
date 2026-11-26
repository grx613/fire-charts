// Pure calculations: candle parsing, Heikin Ashi, indicators against hand
// calculations, state normalization, CSV. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { toBars, beforeOf, periodOf, heikinAshi, series, EXTRA_INDICATORS, normState, okRef, toCsv, rangeStart } from '../src/calc.js';
import { LOCALES } from '../src/i18n.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const ind = (name) => EXTRA_INDICATORS.find((x) => x.name === name);
const bar = (i, o, h, l, c, v = 100) => ({ timestamp: Date.UTC(2026, 0, 1 + i), open: o, high: h, low: l, close: c, volume: v });

test('toBars: dates and unix seconds, junk and repeated times dropped', () => {
  const bars = toBars([['2026-11-24', 290.43, 290.43, 284.8, 285.3, 21410109], ['2026-11-25', 285.07, 288.2, 283.51, 287.42], ['2026-11-25', 1, 2, 0, 1], ['2026-11-26', 'x', 2, 0, 1], null]);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].timestamp, Date.UTC(2026, 10, 24));
  assert.equal(toBars([[1795716000, 1, 2, 0.5, 1.5, 10]])[0].timestamp, 1795716000000);
  assert.equal(beforeOf(Date.UTC(2026, 10, 24), true), '2026-11-24');
  assert.deepEqual(periodOf('4h'), { type: 'hour', span: 4 });
});

test('Heikin Ashi', () => {
  const ha = heikinAshi([bar(0, 10, 12, 9, 11), bar(1, 11, 14, 10, 13)]);
  near(ha[0].close, 10.5);
  near(ha[1].open, 10.5);
  near(ha[1].close, 12);
});

test('series helpers', () => {
  assert.deepEqual(series.sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  near(series.ema([2, 4, 6, 20], 3)[3], 12);
  near(series.wma([1, 2, 3], 3)[2], 14 / 6);
});

test('indicators against hand calculations', () => {
  const bars = [bar(0, 10, 12, 9, 11, 100), bar(1, 11, 13, 10, 12, 200), bar(2, 12, 15, 11, 14, 300), bar(3, 14, 14, 10, 10, 400)];
  const atr = ind('ATR').calc(bars, [2]);
  near(atr[1].atr, 3);
  near(atr[3].atr, 3.75);
  assert.deepEqual(ind('DC').calc(bars, [2])[2], { up: 15, dn: 10, mid: 12.5 });
  near(ind('VWMA').calc(bars, [2])[3].vwma, 8200 / 700);
  near(ind('STOCH').calc(bars, [2, 1, 1])[2].k, 80);
});

test('every extra indicator returns finite values on the last bar', () => {
  const bars = Array.from({ length: 80 }, (_, i) => bar(i, 100 + Math.sin(i / 5) * 8, 103 + Math.sin(i / 5) * 8, 97 + Math.sin(i / 5) * 8, 101 + Math.sin(i / 4) * 8, 1000 + i * 10));
  for (const x of EXTRA_INDICATORS) {
    const out = x.calc(bars, x.params);
    assert.equal(out.length, bars.length, x.name);
    for (const [key] of x.lines) assert.ok(Number.isFinite(out[out.length - 1][key]), `${x.name}.${key}`);
  }
});

test('state: defaults for a first visit, junk dropped', () => {
  const fresh = normState(null, ['BTCUSDT', 'bad ref', 'NASDAQ:AAPL']);
  assert.deepEqual(fresh.tabs.map((t) => t.cells[0].ref), ['BTCUSDT', 'NASDAQ:AAPL']);
  const st = normState({ at: 5, tabs: [{ id: 'a', layout: '4', cells: [{ ref: 'ETHUSDT', tf: '1h', inds: [{ n: 'EMA', p: [6, 'x', 12], main: 1 }, { n: '<script>' }] }] }], draw: { ETHUSDT: [{ n: 'segment', p: [[1, 2], [3, 4]] }, { n: 'bad name!', p: [[1, 2]] }] } });
  assert.equal(st.tabs[0].cells.length, 4);
  assert.deepEqual(st.tabs[0].cells[0].inds, [{ n: 'EMA', p: [6, 12], main: true }]);
  assert.equal(st.draw.ETHUSDT.length, 1);
  assert.equal(okRef('a b'), false);
});

test('CSV and ranges', () => {
  const bars = Array.from({ length: 400 }, (_, i) => ({ timestamp: Date.UTC(2026, 10, 25) - (399 - i) * 86400_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }));
  assert.equal(toCsv(bars.slice(-1), true).split('\n')[1], '2026-11-25,1,2,0.5,1.5,10');
  assert.equal(rangeStart(bars, 'all'), 0);
  assert.equal(bars.length - rangeStart(bars, '1m'), 32);
});

test('locales: every language has the same sets of labels', () => {
  for (const lang of ['ru', 'es', 'fr']) {
    for (const k of ['ind', 'tf', 'tfShort', 'range', 'loc']) assert.deepEqual(Object.keys(LOCALES[lang][k]).sort(), Object.keys(LOCALES.en[k]).sort(), `${lang}.${k}`);
    assert.ok(Object.keys(LOCALES[lang].strings).length > 50);
  }
  assert.equal(Object.keys(LOCALES.en.ind).length, 45);
});
