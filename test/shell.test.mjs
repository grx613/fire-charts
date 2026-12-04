// The shell around the charts: the top bar that never scrolls (fitToolbar),
// the place of the bar of a selected drawing (selectionBarPlace), the volume
// indicator on candles without volume (volumeCalc) and the stand-in of a
// module that loads on demand (lazyFeature, lazy.js). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fitToolbar, selectionBarPlace, lazyFeature, checkFeature, DEFAULT_PRIORITY } from '../src/plugins.js';
import { volumeCalc } from '../src/calc.js';
import * as LAZY from '../src/lazy.js';

const forms = (items, width, more = 20) => fitToolbar(items, width, { more }).forms;

test('top bar: everything fits — nothing changes; labels go first, the least important first', () => {
  const bar = [{ full: 100, pin: true }, { full: 80, compact: 30, keep: 60 }, { full: 90, compact: 30, keep: 20 }, { full: 30, keep: 10 }];
  assert.deepEqual(fitToolbar(bar, 300), { forms: ['full', 'full', 'full', 'full'], more: false, used: 300 });
  assert.deepEqual(forms(bar, 299), ['full', 'full', 'compact', 'full']);
  assert.deepEqual(forms(bar, 239), ['full', 'compact', 'compact', 'full']);
});

test('top bar: then buttons move to the "More" menu, the least important first; a pinned item never does', () => {
  const bar = [{ full: 100, pin: true }, { full: 30, keep: 60 }, { full: 30, keep: 20 }, { full: 30, keep: 10 }];
  // one button out and the "More" button in would take the same room: two go
  assert.deepEqual(forms(bar, 180, 30), ['full', 'full', 'more', 'more']);
  assert.deepEqual(forms(bar, 100, 30), ['full', 'more', 'more', 'more']);
  assert.equal(fitToolbar(bar, 100, { more: 30 }).more, true);
  // of two equal ones the right one goes first; the default importance
  assert.deepEqual(forms([{ full: 40 }, { full: 40 }, { full: 40 }], 100, 10), ['full', 'full', 'more']);
  assert.equal(DEFAULT_PRIORITY, 50);
});

test('top bar: a `late` item (the row of intervals) becomes a drop-down in its turn, and what left comes back', () => {
  const bar = [{ full: 60, pin: true }, { full: 200, compact: 40, pin: true, late: true, keep: 42 }, { full: 30, keep: 60 }, { full: 30, keep: 45 }, { full: 30, keep: 30 }, { full: 30, keep: 10 }];
  // 380 needed. 350: the two least important leave, the row stays
  assert.deepEqual(forms(bar, 350, 30), ['full', 'full', 'full', 'full', 'more', 'more']);
  // 300: the next to leave is more important than the row — the row folds, and everything is back
  assert.deepEqual(forms(bar, 300, 30), ['full', 'compact', 'full', 'full', 'full', 'full']);
  // 180: the drop-down and the most important buttons
  assert.deepEqual(forms(bar, 180, 30), ['full', 'compact', 'full', 'more', 'more', 'more']);
});

test('top bar: a separator shows only between two shown items, never next to the spacer; junk is survived', () => {
  const bar = [{ full: 30, keep: 90 }, { sep: true, full: 10 }, { full: 30, keep: 10 }, { sep: true, full: 10 }, { full: 30, keep: 5 }, { full: 0, space: true }, { full: 30, keep: 99 }];
  assert.deepEqual(forms(bar, 139), ['full', 'full', 'full', 'off', 'more', 'full', 'full']);
  assert.deepEqual(forms(bar, 90), ['full', 'off', 'more', 'off', 'more', 'full', 'full']);
  assert.deepEqual(fitToolbar(null, 100), { forms: [], more: false, used: 0 });
  assert.deepEqual(forms([{ full: NaN }, null], NaN), ['full', 'full']);
});

test('bar of a selected drawing: at the top of the chart, at the bottom when a handle is under the top place', () => {
  assert.deepEqual(selectionBarPlace([200, 320], 500), { at: 'top', y: 6 });
  assert.deepEqual(selectionBarPlace([26, 300], 500), { at: 'bottom', y: 424 });
  assert.equal(selectionBarPlace([61, 300], 500).at, 'top');
  // handles at both places: where the nearest one is farther
  assert.equal(selectionBarPlace([20, 400], 500).at, 'bottom');
  assert.equal(selectionBarPlace([50, 440], 500).at, 'top');
  assert.deepEqual(selectionBarPlace(null, NaN), { at: 'top', y: 6 });
});

test('volume: a candle without volume is "no data", not a zero bar', () => {
  const bars = [10, 20, 30].map((volume, i) => ({ timestamp: i, open: 1, close: 2, volume }));
  assert.deepEqual(volumeCalc(bars, [2]), [{ open: 1, close: 2, volume: 10 }, { open: 1, close: 2, volume: 20, ma1: 15 }, { open: 1, close: 2, volume: 30, ma1: 25 }]);
  assert.deepEqual(volumeCalc([...bars, { timestamp: 3, open: 3, close: 4 }], [2])[3], { open: 3, close: 4 });
  assert.deepEqual(volumeCalc([{ open: 1, close: 1, volume: 4 }, { open: 1, close: 1, volume: 0 }], [2])[1], { open: 1, close: 1, volume: 0, ma1: 2 });
});

test('a module that loads on demand: the stand-in is a valid feature, keeps the slice by shape, and is not imported statically', () => {
  for (const f of Object.values(LAZY)) {
    assert.equal(checkFeature(f), null, f.name);
    assert.equal(f.lazy, true);
    // A module with phrases has its stand-in dictionary in every language; one that shows nothing of its own
    // (atr-daily — a second series for an indicator) has none, and its file asks for no translation
    if (['ru', 'es', 'fr'].some((lang) => Object.keys(f.strings[lang] || {}).length)) for (const lang of ['ru', 'es', 'fr']) assert.ok(Object.keys(f.strings[lang] || {}).length, `${f.name}: a dictionary of its own for ${lang}`);
    else assert.doesNotMatch(fs.readFileSync(new URL(`../src/features/${f.name}.js`, import.meta.url), 'utf8'), /\bT\(/, `${f.name}: phrases without a dictionary`);
  }
  const src = fs.readFileSync(new URL('../src/lazy.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^\s*import[^(\n]*features\//m);
  const stub = lazyFeature({ name: 'notes', load: async () => ({ default: { name: 'notes', state: { norm: (raw) => (Array.isArray(raw?.list) ? { list: raw.list.filter((s) => typeof s === 'string') } : undefined) } } }), keep: (raw) => (Array.isArray(raw?.list) ? { list: raw.list.slice(0, 5) } : undefined) });
  assert.equal(stub.loaded(), false);
  assert.deepEqual(stub.state.norm({ list: ['a', 1] }), { list: ['a', 1] });
  assert.equal(stub.state.norm('junk'), undefined);
});
