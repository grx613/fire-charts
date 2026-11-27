// Levels from the host (src/features/levels.js) and the shared layout of
// labels at the price axis (src/plugins.js). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { normLevels, normChoice, levelRows, textOn } from '../src/features/levels.js';
import { spreadLabels, createLabelBoard } from '../src/plugins.js';

test('what the provider returns is cleaned: an array or { levels, kinds }', () => {
  assert.deepEqual(normLevels(null), { levels: [], kinds: {} });
  const got = normLevels({
    levels: [{ price: 105.5, label: ' Resistance ', kind: 'sr', color: 'down', weight: 80 }, { price: 'x' }, { price: 90, kind: 'Bad Kind', color: 'url(x)', weight: 1e9 }],
    kinds: { sr: 'Support and resistance', 'Bad!': 'x' },
  });
  assert.deepEqual(got.levels, [
    { price: 105.5, label: 'Resistance', kind: 'sr', color: 'down', weight: 80 },
    { price: 90, label: '', kind: 'level', color: '', weight: 100 },
  ]);
  assert.deepEqual(got.kinds, { sr: 'Support and resistance' });
  assert.equal(normLevels(Array.from({ length: 100 }, (_, i) => ({ price: i + 1 })), 5).levels.length, 5);
  assert.deepEqual(normChoice({ on: false, hide: ['sr', 'sr', 5] }), { on: false, hide: ['sr'] });
  assert.equal(normChoice({ on: 'yes' }), undefined);
});

test('levels on one pixel row share a label named by the heaviest', () => {
  const rows = levelRows([{ price: 300.4, label: 'Magnet', color: '#00f', weight: 20 }, { price: 300, label: 'Wall', color: '#0f0', weight: 100 }, { price: 900, label: 'off screen', weight: 1 }], (v) => 400 - v, 400);
  assert.deepEqual(rows, [{ y: 100, price: 300, color: '#0f0', weight: 100, labels: ['Wall', 'Magnet'] }]);
  assert.equal(textOn('#fbbf24'), '#10141a');
  assert.equal(textOn('rgb(30, 58, 138)'), '#ffffff');
});

test('labels are moved apart in order; the heavier one moves less; no room — the lightest gives way', () => {
  assert.deepEqual(spreadLabels([{ pos: 651, weight: 80 }, { pos: 666, weight: 60 }, { pos: 681, weight: 80 }], { min: 0, max: 800 }), [648, 666, 684]);
  assert.deepEqual(spreadLabels([{ pos: 2 }, { pos: 398 }, { pos: 500 }], { min: 0, max: 400 }), [8, 392, null]);
  assert.deepEqual(spreadLabels([{ pos: 10, weight: 1 }, { pos: 11 }, { pos: 12, weight: 5 }, { pos: 13, weight: 9 }], { min: 0, max: 40 }), [null, null, 8, 26]);
  // two modules on one board: the alert of the user (heavy) stays, the level moves away
  const board = createLabelBoard();
  const cell = {};
  const toPixel = (v) => 1000 - v;
  board.place(cell, 'alerts', [{ value: 500, weight: 1000 }], { toPixel, min: 0, max: 1000 });
  const [level] = board.place(cell, 'levels', [{ value: 496, weight: 10 }], { toPixel, min: 0, max: 1000 });
  const [alert] = board.place(cell, 'alerts', [{ value: 500, weight: 1000 }], { toPixel, min: 0, max: 1000 });
  assert.ok(Math.abs(alert - 500) < 0.2 && Math.abs(level - alert - 18) < 1e-9);
});
