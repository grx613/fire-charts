// The embedded mode (src/embed.js) and volume on the price chart
// (src/features/volume.js): the pure rules. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as EM from '../src/embed.js';
import { volumeBars, volumeHeight, volumeText } from '../src/features/volume.js';
import { normState, normCell, okRef, INTERVALS } from '../src/calc.js';

test('options: nothing — a regular terminal; unknown and wrong values are dropped', () => {
  assert.equal(EM.embedOptions(undefined, okRef, INTERVALS), null);
  const plain = EM.embedOptions(true, okRef, INTERVALS);
  assert.deepEqual([plain.bar, plain.search, plain.intervals, plain.fullscreen, plain.legend, plain.bars, plain.pageScroll], ['top', false, true, true, true, 0, true]);
  const o = EM.embedOptions({ symbol: 'AAPL', interval: '1h', bar: 'over', legend: false, bars: 90, gap: 24 }, okRef, INTERVALS);
  assert.deepEqual([o.symbol, o.interval, o.bar, o.legend, o.bars, o.gap], ['AAPL', '1h', 'over', false, 90, 24]);
  const bad = EM.embedOptions({ symbol: 'no <ref>', interval: '7min', bars: 3 }, okRef, INTERVALS);
  assert.deepEqual([bad.symbol, bad.interval, bad.bars], [null, null, 0]);
});

test('state: one tab with one chart of the given symbol, drawings untouched', () => {
  const full = normState({ tabs: [{ id: 'a', layout: '2h', on: 1, cells: [{ ref: 'AAA' }, { ref: 'BBB', type: 'line' }] }, { id: 'b', layout: '1', cells: [{ ref: 'CCC' }] }], cur: 'a', draw: { AAA: [{ n: 'segment', p: [[1, 2], [3, 4]] }] } }, ['AAA']);
  const st = EM.embedState(full, EM.embedOptions({ symbol: 'ZZZ', interval: '1d' }, okRef, INTERVALS), normCell);
  assert.equal(st.tabs.length, 1);
  assert.deepEqual([st.tabs[0].layout, st.tabs[0].cells.length, st.tabs[0].cells[0].ref, st.tabs[0].cells[0].tf, st.tabs[0].cells[0].type], ['1', 1, 'ZZZ', '1d', 'line']);
  assert.equal(st.draw.AAA.length, 1);
});

test('the wheel: plain — the page, Ctrl — zoom, horizontal and Shift — the history', () => {
  assert.equal(EM.wheelOwner({ deltaY: 120 }), 'page');
  assert.equal(EM.wheelOwner({ deltaY: 120, ctrlKey: true }), 'zoom');
  assert.equal(EM.wheelOwner({ deltaX: 80, deltaY: 10 }), 'scroll');
  assert.equal(EM.wheelOwner({ deltaY: 120, shiftKey: true }), 'scroll');
});

test('the page scrolls through the chart unless the chart is busy', () => {
  const options = { treatVertDragAsPageScroll: () => false };
  const ev = { _options: options, _longTapActive: false };
  const box = { style: { touchAction: 'none', overscrollBehavior: 'none' } };
  const holder = { firstElementChild: box, addEventListener() {}, removeEventListener() {} };
  let busy = false;
  const ps = EM.pageScroll({ _chartEvent: { _event: ev } }, holder, () => busy);
  assert.equal(ps.touch, true);
  assert.equal(box.style.touchAction, 'pan-y');
  assert.equal(options.treatVertDragAsPageScroll(), true);
  ev._longTapActive = true;
  assert.equal(options.treatVertDragAsPageScroll(), false, 'a finger that holds the crosshair moves it');
  ev._longTapActive = false;
  busy = true;
  ps.sync();
  assert.equal(box.style.touchAction, 'none');
  ps.off();
  assert.equal(options.treatVertDragAsPageScroll(), false);
  // An engine build without the switch: the host is told
  assert.equal(EM.pageScroll({}, holder).touch, false);
});

test('keys, the first frame, legends and the place of a menu', () => {
  assert.deepEqual(EM.keyAction({ key: 'ArrowLeft' }, { width: 600, bar: 5 }), { scroll: 60 });
  assert.deepEqual(EM.keyAction({ key: '+' }, {}), { zoom: 1.25 });
  assert.deepEqual(EM.keyAction({ key: 'Home' }, {}), { to: 'oldest' });
  assert.equal(EM.keyAction({ key: 'ArrowLeft', ctrlKey: true }, {}), null);
  assert.deepEqual(EM.fitSpace(620, 120, 20), { bar: 5, right: 20 });
  assert.equal(EM.fitSpace(0, 120), null);
  assert.deepEqual([EM.legendRule(400), EM.legendRule(210), EM.legendRule(150)], ['always', 'follow_cross', 'none']);
  const view = { width: 1000, height: 700 };
  assert.deepEqual(EM.popPlace({ left: 100, right: 130, top: 200, bottom: 230 }, { width: 200, height: 300 }, view), { left: 100, top: 236 });
  assert.deepEqual(EM.popPlace({ left: 100, right: 130, top: 600, bottom: 630 }, { width: 200, height: 300 }, view), { left: 100, top: 294 });
});

test('volume on the price chart: bar heights by hand', () => {
  const bars = [{ open: 10, close: 11, volume: 100 }, { open: 11, close: 10, volume: 400 }, { open: 10, close: 10, volume: 0 }, { open: 10, close: 12, volume: 200 }];
  // A zone of 40 px, the largest volume on screen is 400: 100 → 10 px, 400 → 40, 200 → 20
  assert.deepEqual(volumeBars(bars, 0, 4, 40), { max: 400, list: [{ i: 0, h: 10, up: true }, { i: 1, h: 40, up: false }, { i: 3, h: 20, up: true }] });
  assert.equal(volumeBars(bars, 2, 3, 40), null);
  assert.equal(volumeHeight([35]), 35);
  assert.equal(volumeHeight([500]), 20);
  assert.deepEqual([volumeText(1234567), volumeText(345000), volumeText(5.934)], ['1.2M', '345K', '5.93']);
});
