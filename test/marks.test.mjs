// Event marks (src/features/marks.js, docs/API.md "Event marks"): the pure
// parts — reading the provider's answer, the candle of an event, folding into
// badges and the request windows — on hand-made examples. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { safeHref, normMark, normMarks, barEnd, eventTime, barIndex, placeMarks, thinned, groupMarks, requestWindows, normSettings } from '../src/features/marks.js';

const d = (s) => Date.parse(`${s}T00:00:00Z`);
const t = (s) => Date.parse(`${s}Z`);
const bars = (...days) => days.map((s) => ({ timestamp: s.length > 10 ? t(s) : d(s) }));
const iso = (ms) => (ms === null ? '' : new Date(ms).toISOString().slice(0, 10));

test('a mark of the provider: seconds, a date, junk dropped, a link only to http(s) or the own site', () => {
  assert.deepEqual(normMark({ t: 1795615367, day: '2026-11-25', kind: 'news', title: ' Chip maker   halts shipments ', href: '/news/1', value: 4, extra: 1 }), { id: 'news|1795615367|Chip maker halts shipments', ts: 1795615367000, kind: 'news', title: 'Chip maker halts shipments', day: '2026-11-25', href: '/news/1', value: 4 });
  assert.deepEqual(normMark({ t: '2026-12-02', kind: 'dividend', title: 'Dividend $0.25', status: 'planned' }), { id: 'dividend|2026-12-02|Dividend $0.25', ts: d('2026-12-02'), kind: 'dividend', title: 'Dividend $0.25', dated: true, status: 'planned' });
  for (const bad of [null, {}, { t: 1 }, { title: 'x' }, { t: 'soon', title: 'x' }, { t: 1, title: ' ' }]) assert.equal(normMark(bad), null);
  assert.equal(normMark({ t: 1, title: 'x', kind: 'Bad Kind' }).kind, 'event');
  for (const ok of ['/a#b', 'https://example.com/a', 'a/b', '?p=1']) assert.equal(safeHref(ok), ok);
  for (const bad of ['javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', 'https://', '/a b']) assert.equal(safeHref(bad), '');
  assert.deepEqual(normMarks([{ t: 20, title: 'b' }, { t: 10, title: 'a' }, { t: 20, title: 'b' }, 5]).map((m) => m.title), ['a', 'b']);
});

test('the candle of an event: its own, or the next one after a weekend, a holiday or a closed session', () => {
  // Mon 16 … Fri 20 Nov 2026, then Mon 23
  const days = bars('2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23');
  assert.deepEqual(['2026-11-15', '2026-11-16', '2026-11-19', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'].map((s) => barIndex(days, d(s), '1d')), [-1, 0, 3, 5, 5, 5, 6]);
  // Weekly candles carry the Monday, monthly ones the first day
  assert.deepEqual(['2026-11-15', '2026-11-21', '2026-11-30'].map((s) => barIndex(bars('2026-11-09', '2026-11-16', '2026-11-23'), d(s), '1w')), [0, 1, 3]);
  assert.deepEqual(['2026-10-31', '2026-11-30', '2026-12-01'].map((s) => barIndex(bars('2026-09-01', '2026-10-01', '2026-11-01'), d(s), '1mo')), [1, 2, 3]);
  assert.equal(barEnd(d('2026-02-01'), '1mo'), d('2026-03-01'));
  // Hourly candles of a session 14:30–21:30 UTC and the first one of the next day
  const hours = bars('2026-11-24T14:30:00', '2026-11-24T15:30:00', '2026-11-24T20:30:00', '2026-11-25T14:30:00');
  assert.deepEqual(['2026-11-24T15:10:00', '2026-11-24T21:29:00', '2026-11-24T22:00:00', '2026-11-25T15:30:00'].map((s) => barIndex(hours, t(s), '1h')), [0, 2, 3, 4]);
  // A story late in the evening belongs to the exchange day it was published on
  const story = normMark({ t: t('2026-11-25T02:42:00') / 1000, day: '2026-11-24', title: 'x' });
  assert.equal(eventTime(story, '1d'), d('2026-11-24'));
  assert.equal(eventTime(story, '1h'), t('2026-11-25T02:42:00'));
});

test('ahead of the last candle: by the candles, not by the clock; nothing while the chart is held in the past', () => {
  // 10 candles in 11 days: the average step is 11/9 of a day
  const list = bars('2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20');
  const marks = normMarks([{ t: '2026-11-12', title: 'on a candle' }, { t: '2026-11-21', title: 'weekend story' }, { t: '2026-11-27', title: 'planned', status: 'planned' }]);
  // 27 Nov is 7 days after the last candle: 7 / (11/9) = 5.7 → 6 candles to the right
  assert.deepEqual(placeMarks(marks, list, '1d').map((p) => [p.mark.title, p.i, p.ahead]), [['on a candle', 3, false], ['weekend story', 10, true], ['planned', 15, true]]);
  assert.deepEqual(placeMarks(marks, list, '1d', { live: false }).map((p) => p.mark.title), ['on a candle']);
});

test('badges: on the candle of the newest mark, neighbours closer than 18 px fold in', () => {
  const m = (title, kind, ts) => ({ id: title, title, kind, ts });
  const rank = (x) => ['earnings', 'news'].indexOf(x.kind);
  const placed = [{ i: 3, mark: m('a', 'news', 1) }, { i: 6, mark: m('b', 'news', 2) }, { i: 7, mark: m('c', 'news', 3) }, { i: 9, mark: m('d', 'earnings', 4) }, { i: 10, mark: m('e', 'news', 5) }, { i: 11, mark: m('f', 'news', 6), ahead: true }];
  const view = (groups) => groups.map((g) => `${g.at}${g.ahead ? '+' : ''}:${g.marks.map((x) => x.title).join('')}:${g.top.title}`);
  // 10 px candles: badges at least 1.8 candles apart, counted back from the last candle (10)
  assert.deepEqual(view(groupMarks(placed, 10, 10, rank)), ['3:a:a', '7:bc:c', '10:de:d', '12+:f:f']);
  assert.deepEqual(view(groupMarks(placed, 30, 10, rank)), ['3:a:a', '6:b:b', '7:c:c', '9:d:d', '10:e:e', '11+:f:f']);
  assert.deepEqual(view(groupMarks(placed, 2, 10, rank)), ['10:abcde:d', '19+:f:f']);
  assert.equal(thinned({ value: 2 }, 5, [{ bar: 6, value: 3 }]), true);
  assert.equal(thinned({ value: 3 }, 5, [{ bar: 6, value: 3 }]), false);
  assert.equal(thinned({ value: 2 }, 6, [{ bar: 6, value: 3 }]), false);
});

test('request windows: whole calendar blocks, the one of the last candle is open-ended', () => {
  const wins = (from, to, last, tf) => requestWindows({ from: d(from), to: d(to), last: d(last), tf }).map((w) => `${iso(w.from)}…${iso(w.to)}`);
  assert.deepEqual(wins('2024-02-13', '2026-11-25', '2026-11-25', '1d'), ['2024-01-01…2024-12-31', '2025-01-01…2025-12-31', '2026-01-01…']);
  assert.deepEqual(wins('2026-07-08', '2026-11-25', '2026-11-25', '1h'), ['2026-07-01…2026-09-30', '2026-10-01…']);
  assert.deepEqual(wins('2016-11-21', '2026-11-23', '2026-11-23', '1w'), ['2015-01-01…2019-12-31', '2020-01-01…2024-12-31', '2025-01-01…']);
  assert.deepEqual(wins('2011-01-01', '2026-11-01', '2026-11-01', '1mo'), ['2010-01-01…2019-12-31', '2020-01-01…']);
  assert.deepEqual(wins('2024-02-13', '2024-11-25', '2026-11-25', '1d'), ['2024-01-01…2024-12-31']);
});

test('saved settings: nothing while everything is shown', () => {
  for (const junk of [undefined, null, 'x', [], {}, { off: 'yes' }, { hide: ['Bad Kind', 5] }]) assert.equal(normSettings(junk), undefined);
  assert.deepEqual(normSettings({ off: true, hide: ['news', 'news'], junk: 1 }), { off: true, hide: ['news'] });
});
