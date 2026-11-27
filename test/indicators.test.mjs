// The indicator pack (src/indicators.js): formulas against hand calculations on a
// short series, parameters brought into their ranges, descriptions in four
// languages. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { EXTRA_INDICATORS, ENGINE_INDICATORS, INDICATOR_GROUPS } from '../src/calc.js';
import { PACK_INDICATORS, INDICATOR_INPUTS, fitInput, fitParams, pivotLevels, swings, sessionsAt } from '../src/indicators.js';
import en from '../src/indicators.en.i18n.js';
import ru from '../src/indicators.ru.i18n.js';
import es from '../src/indicators.es.i18n.js';
import fr from '../src/indicators.fr.i18n.js';
import { LOCALES } from '../src/i18n.js';

const DICT = { en, ru, es, fr };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const ind = (name) => PACK_INDICATORS.find((x) => x.name === name);
const DAY = 86400_000;
const bar = (i, o, h, l, c, v = 100) => ({ timestamp: Date.UTC(2026, 0, 1) + i * DAY, open: o, high: h, low: l, close: c, volume: v });
// closes 11 12 14 10 12 15 14 12; highs 12 13 15 14 13 16 17 15; lows 9 10 11 10 9 12 13 11
const B = [[10, 12, 9, 11, 100], [11, 13, 10, 12, 200], [12, 15, 11, 14, 300], [14, 14, 10, 10, 400], [10, 13, 9, 12, 500], [12, 16, 12, 15, 600], [15, 17, 13, 14, 300], [14, 15, 11, 12, 200]].map((x, i) => bar(i, ...x));
const flat = (prices) => prices.map((p, i) => bar(i, p, p, p, p));

test('a hundred built-in indicators: every one in one section, with a title, a description and settings', () => {
  const all = Object.values(INDICATOR_GROUPS).flat();
  assert.equal(all.length, 100);
  assert.equal(new Set(all).size, 100);
  assert.deepEqual([...Object.keys(ENGINE_INDICATORS), ...EXTRA_INDICATORS.map((x) => x.name), ...PACK_INDICATORS.map((x) => x.name)].sort(), [...all].sort());
  assert.deepEqual(Object.keys(INDICATOR_INPUTS).sort(), [...all].sort());
  for (const lang of ['en', 'ru', 'es', 'fr']) {
    assert.deepEqual(Object.keys(LOCALES[lang].ind).sort(), [...all].sort(), lang);
    assert.deepEqual(Object.keys(DICT[lang].desc).sort(), [...all].sort(), lang);
  }
  for (const x of [...EXTRA_INDICATORS, ...PACK_INDICATORS]) assert.equal(INDICATOR_INPUTS[x.name].length, x.params.length, x.name);
});

test('moving averages by hand', () => {
  // SMMA(2): (11 + 12) / 2 = 11.5 -> (11.5 + 14) / 2 = 12.75
  near(ind('SMMA').calc(B, [2])[2].smma, 12.75);
  // KAMA(2, fast 1, slow 3): efficiency 1 -> the price itself; then 1/3 -> constant (2/3)^2
  near(ind('KAMA').calc(B, [2, 1, 3])[2].kama, 14);
  near(ind('KAMA').calc(B, [2, 1, 3])[3].kama, 110 / 9);
  // T3(3, 0.7) on the line 10 + 2i lags it by 3 * (1 - 0.7) = 0.9 bars
  near(ind('T3').calc(flat(Array.from({ length: 14 }, (_, i) => 10 + 2 * i)), [3, 0.7])[13].t3, 36 - 1.8);
  // Least squares through 11, 12, 14: slope 1.5, mean 37/3
  near(ind('LINREG').calc(B, [3])[2].lr, 37 / 3 + 1.5);
});

test('oscillators and volume by hand', () => {
  // Aroon(2): the high of the window is on the bar itself, the low two bars back
  assert.deepEqual(ind('AROON').calc(B, [2])[2], { up: 100, dn: 0 });
  // Vortex(2): |high - previous low| 4, 5; |low - previous high| 2, 2; true ranges 3, 4
  near(ind('VORTEX').calc(B, [2])[2].plus, 9 / 7);
  near(ind('VORTEX').calc(B, [2])[2].minus, 4 / 7);
  // Chande(2): rises 2, falls 4
  near(ind('CMO').calc(B, [2])[3].cmo, -100 / 3);
  // Schaff(1, 2, cycle 2): 0 then 50
  near(ind('STC').calc(B, [1, 2, 2])[3].stc, 0);
  near(ind('STC').calc(B, [1, 2, 2])[4].stc, 50);
  // A/D: 1/3 * 100 + 1/3 * 200 + 1/2 * 300 - 400
  near(ind('ADL').calc(B, [])[3].adl, -150);
  // Klinger(1, 2, 1): volume force 0, 6000, 0 -> 6000 - 3000, 0 - 1000
  near(ind('KVO').calc(B, [1, 2, 1])[2].kvo, 3000);
  near(ind('KVO').calc(B, [1, 2, 1])[3].kvo, -1000);
  // %B(2, 2): closes 14 and 10 -> bands 8 .. 16
  near(ind('PCTB').calc(B, [2, 2])[3].b, 0.25);
  // Mass(2, 2): ratios 1.1 and 1.05
  near(ind('MASS').calc(B, [2, 2])[3].mass, 2.15);
});

test('levels by hand: pivots, swings, sessions', () => {
  const p = 34 / 3;
  near(pivotLevels(1, 13, 9, 12, 12.5).r1, 2 * p - 9);
  near(pivotLevels(2, 13, 9, 12, 12.5).r2, p + 0.618 * 4);
  near(pivotLevels(3, 13, 9, 12, 12.5).r4, 12 + 2.2);
  near(pivotLevels(4, 13, 9, 12, 12.5).p, 11.75);
  const path = flat([100, 105, 112, 108, 100, 104, 110]);
  assert.deepEqual(swings(path, 5).map((s) => [s.i, s.v]), [[0, 100], [2, 112], [4, 100], [6, 110]]);
  assert.deepEqual(ind('ZIGZAG').calc(path, [5]).map((r) => r.zz), [100, 106, 112, 106, 100, 105, 110]);
  near(ind('AUTOFIB').calc(path, [5])[6].f618, 110 - 6.18);
  const at = (iso) => ({ timestamp: Date.parse(iso), open: 1, high: 1, low: 1, close: 1 });
  // New York opens at 09:30 local time: 14:30 UTC in winter, 13:30 UTC in summer
  assert.deepEqual(sessionsAt([at('2026-01-15T14:30:00Z'), at('2026-07-15T13:30:00Z'), at('2026-07-15T13:00:00Z'), at('2026-01-15T00:30:00Z'), at('2026-01-17T14:30:00Z')]), [{ europe: 1, america: 1 }, { europe: 1, america: 1 }, { europe: 1 }, { asia: 1 }, {}]);
});

test('parameters are brought into their ranges, any numbers give a result of the right length', () => {
  assert.equal(fitInput(['Length', 1, 1000], 1e9, 14), 1000);
  assert.equal(fitInput(['Length', 1, 1000], 'x', 14), 14);
  assert.deepEqual(fitParams('KAMA', [5.4, -1], [10, 2, 30]), [5, 1, 30]);
  for (const x of PACK_INDICATORS) {
    const out = x.calc(B, [1e12, -5, NaN, 0.3, 'x']);
    assert.equal(out.length, B.length, x.name);
    for (const row of out) for (const v of Object.values(row)) assert.ok(Number.isFinite(v), x.name);
  }
});
