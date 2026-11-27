// Volume profile (src/features/profile.js): the numbers on a hand-made
// example and the indicator parameters. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { volumeProfile, hasVolume, profileSettings, profileParams, barIndex, DEFAULTS } from '../src/features/profile.js';

const bar = (open, high, low, close, volume) => ({ open, high, low, close, volume });

test('volume by price: three bars by hand', () => {
  // The range 10–14 in four rows of 1: [10,11) [11,12) [12,13) [13,14]
  const bars = [
    bar(10, 12, 10, 12, 100), // up, 10–12: 50 to row 0 and 50 to row 1
    bar(12, 14, 11, 11, 300), // down, 11–14: 100 to rows 1, 2 and 3
    bar(13, 13, 13, 13, 50), // no range: all 50 to the row of 13
    bar(20, 30, 5, 25, 0), // no volume: counts neither for the volume nor for the range
  ];
  const p = volumeProfile(bars, { rows: 4, area: 0.7 });
  assert.deepEqual([p.lo, p.hi, p.size], [10, 14, 1]);
  assert.deepEqual(p.up, [50, 50, 0, 50]);
  assert.deepEqual(p.down, [0, 100, 100, 100]);
  assert.deepEqual(p.total, [50, 150, 100, 150]);
  // POC is the first of the thickest rows; the value area (70% = 315 of 450) grows to the thicker neighbour
  assert.deepEqual([p.poc, p.pocPrice], [1, 11.5]);
  assert.deepEqual([p.from, p.to, p.val, p.vah], [1, 3, 11, 14]);
  // explicit borders of the price range: two rows, [0,12) and [12,24]
  const wide = volumeProfile(bars, { rows: 2, lo: 0, hi: 24 });
  assert.deepEqual(wide.total, [200, 250]);
});

test('no volume or no price range: null, not an empty histogram', () => {
  assert.equal(volumeProfile([]), null);
  assert.equal(volumeProfile([bar(1, 2, 1, 2, 0), { open: 1, high: 2, low: 1, close: 2 }]), null);
  assert.equal(hasVolume([bar(1, 2, 1, 2, 0)]), false);
  assert.equal(volumeProfile([bar(5, 5, 5, 5, 10)]), null);
});

test('indicator parameters are numbers; junk falls back to the defaults and the bounds', () => {
  assert.deepEqual(profileSettings([]), DEFAULTS);
  assert.deepEqual(profileParams(DEFAULTS), [28, 70, 26, 0, 1, 1]);
  assert.deepEqual(profileSettings([60, 50, 40, 1, 0, 0]), { rows: 60, area: 50, width: 40, left: true, va: false, poc: false });
  assert.deepEqual(profileSettings([9999, 1, 999, 7, -1, 2]), { rows: 200, area: 10, width: 80, left: false, va: true, poc: true });
  assert.equal(barIndex([{ timestamp: 10 }, { timestamp: 20 }], 15), 0);
});
