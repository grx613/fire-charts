// Alerts on a user's script (src/script-alerts.js over src/alert-rules.js): a
// line of the script against a number, a signal of its alert() calls, the copy
// of the script an alert keeps, the budget of a run and a script the check
// cannot count. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, LIMITS } from '../src/script.js';
import { cleanRule, evaluate, occurrences, scripted, watched } from '../src/alert-rules.js';
import { SCRIPT_ALERT_LIMITS, cleanScriptCopy, fingerprint, ruleFits, runForAlert, scriptFacts, scriptSource, signalModes, signalText } from '../src/script-alerts.js';

const HOUR = 3600_000;
const T0 = Date.UTC(2026, 10, 2, 7);
const hourly = (closes) => closes.map((c, i) => ({ timestamp: T0 + i * HOUR, open: closes[i - 1] ?? c, high: Math.max(c, closes[i - 1] ?? c) + 1, low: Math.min(c, closes[i - 1] ?? c) - 1, close: c, volume: 100 }));
// Down for 20 bars, then up: the fast average crosses above the slow one once, a few bars after the turn
const closes = [...Array.from({ length: 20 }, (_, i) => 100 - i), ...Array.from({ length: 20 }, (_, i) => 81 + 2 * i)];
const CROSS = `overlay(true)
fast = ema(close, input(3, "Fast"))
slow = ema(close, input(8, "Slow"))
plot(fast, "Fast")
plot(slow, "Slow")
hline(90, "Line")
alert(crossover(fast, slow), "Up at {value}")
alert(close > 1000, "Never")`;

test('alert(): the bars its condition is true on and the value there; draws nothing, counts as output', () => {
  const s = compile(CROSS);
  assert.equal(s.ok, true);
  assert.deepEqual(s.outputs.alerts, [{ title: '', text: 'Up at {value}', freq: null }, { title: '', text: 'Never', freq: null }]);
  const out = s.run(hourly(closes));
  assert.equal(out.alerts[0].at.length, 1);
  assert.equal(out.alerts[0].values[0], closes[out.alerts[0].at[0]]);
  assert.deepEqual(out.alerts[1].at, []);
  // A script of alerts only is a script; value defaults to the close, may be any series
  const only = compile('alert(close > 99, "Above", value = high)');
  assert.equal(only.ok, true);
  assert.deepEqual(only.run(hourly([98, 100, 101])).alerts[0], { title: '', text: 'Above', freq: null, at: [1, 2], values: [101, 102] });
  assert.equal(compile(Array.from({ length: LIMITS.alerts + 1 }, () => 'alert(close > 1)').join('\n')).errors[0].code, 'E_ALERT_MANY');
  assert.equal(compile('alert(close > 1, close)').errors[0].code, 'E_ARG_TEXT');
});

test('the rule of a script: lines and signals, the copy it keeps, a rule that fits its script', () => {
  const line = cleanRule({ t: 'ind', op: 'up', a: { k: 'fcs', l: 'p0', t: ' Fast\n' }, b: { k: 'num', v: 90 }, s: 'MA' });
  assert.deepEqual(line, { t: 'ind', op: 'up', a: { k: 'fcs', l: 'p0', t: 'Fast' }, b: { k: 'num', v: 90 }, s: 'MA' });
  assert.deepEqual(cleanRule({ t: 'sig', i: 1, m: 'Never', s: 'MA', ha: 1 }), { t: 'sig', i: 1, m: 'Never', s: 'MA', ha: 1 });
  for (const bad of [{ t: 'sig', i: -1 }, { t: 'sig', i: 1.5 }, { t: 'sig', i: 16 }, { t: 'ind', op: 'up', a: { k: 'fcs', l: 'x0' }, b: { k: 'num', v: 1 } }, { t: 'ind', op: 'up', a: { k: 'fcs', l: 'p0' }, b: { k: 'fcs', l: 'p0' } }]) assert.equal(cleanRule(bad), null, JSON.stringify(bad));
  assert.equal(scripted(line), true);
  assert.equal(scripted({ t: 'ind', op: 'up', a: { k: 'price' }, b: { k: 'fcs', l: 'h0' } }), true);
  assert.equal(scripted({ t: 'ind', op: 'up', a: { k: 'ind', n: 'RSI', p: [14], l: 'rsi1' }, b: { k: 'num', v: 1 } }), false);
  const facts = scriptFacts(compile(CROSS));
  assert.deepEqual(facts.lines, [['p0', 'Fast'], ['p1', 'Slow'], ['h0', 'Line']]);
  assert.deepEqual(facts.signals.map((x) => [x.i, x.text, x.freq]), [[0, 'Up at {value}', null], [1, 'Never', null]]);
  assert.equal(ruleFits(line, facts), true);
  assert.equal(ruleFits(cleanRule({ t: 'sig', i: 2, m: '' }), facts), false);
  assert.equal(ruleFits(cleanRule({ t: 'ind', op: 'up', a: { k: 'fcs', l: 'p5' }, b: { k: 'num', v: 1 } }), facts), false);
  // The copy: language, id of the saved script, title, text, values of the inputs
  assert.deepEqual(cleanScriptCopy({ id: 'AB12CD34', name: ' MA\tcross ', src: 'plot(close)\r\n', p: [3, '8'] }), { lang: 'fcs', id: 'AB12CD34', name: 'MA cross', src: 'plot(close)\n', p: [3, 8] });
  for (const bad of [null, {}, { id: 'x', src: 'plot(close)' }, { id: 'AB12CD34', src: '  ' }, { id: 'AB12CD34', src: 'x'.repeat(SCRIPT_ALERT_LIMITS.source + 1) }, { id: 'AB12CD34', src: 'plot(close)', lang: 'other' }, { id: 'AB12CD34', src: 'plot(close)', p: ['a'] }]) assert.equal(cleanScriptCopy(bad), null, JSON.stringify(bad));
  assert.equal(cleanScriptCopy({ id: 'AB12CD34', src: 'plot(close)', lang: 'compat' }).lang, 'compat');
  // The fingerprint tells an edited text from the same one
  assert.equal(fingerprint(CROSS), fingerprint(`${CROSS}`));
  assert.notEqual(fingerprint(CROSS), fingerprint(`${CROSS} `));
  assert.match(fingerprint(''), /^[0-9a-f]{16}$/);
});

test('a line of a script against a number and a signal: fired on the bars after the start, the same as on the chart', () => {
  const s = compile(CROSS);
  const all = hourly(closes);
  const at = s.run(all).alerts[0].at[0];
  const source = scriptSource(s, [3, 8], { key: 'x' });
  const sig = cleanRule({ t: 'sig', i: 0, m: 'Up at {value}', s: 'MA' });
  // The history: the signal on the bar of the cross, once
  assert.deepEqual(occurrences(sig, all, '1h', all.length, null, source).map((x) => x.at), [all[at].timestamp]);
  // An alert set before the cross: the first check marks the start, the cross fires later — with its value
  const start = evaluate({ rule: sig, seen: null }, all.slice(0, at - 2), { tf: '1h', closed: at - 2, script: source });
  assert.deepEqual([start.ok, start.fire], [true, null]);
  const r = evaluate({ rule: sig, seen: start.seen }, all, { tf: '1h', closed: all.length, script: source });
  assert.deepEqual([r.fire.what, r.fire.at, r.fire.x], ['sig', all[at].timestamp, closes[at]]);
  assert.equal(signalText('Up at {value}', r.fire.x, (v) => v.toFixed(1)), `Up at ${closes[at].toFixed(1)}`);
  assert.equal(signalText('{value} and {value}', null), '— and —');
  // The fast line against the level of the script: a cross upward on the way up
  const line = cleanRule({ t: 'ind', op: 'up', a: { k: 'fcs', l: 'p0', t: 'Fast' }, b: { k: 'fcs', l: 'h0', t: 'Line' }, s: 'MA' });
  const hits = occurrences(line, all, '1h', all.length, null, source);
  assert.equal(hits.length, 1);
  assert.ok(watched(line, all, '1h', null, source).x > 90);
  // Within the bar: the bar in progress fires once; "every check" (repeat) fires again on the same bar
  const live = { rule: sig, intra: true, seen: all[at - 2].timestamp, lastAt: null };
  const once = evaluate(live, all.slice(0, at + 1), { tf: '1h', closed: at, script: source });
  assert.deepEqual([once.fire.at, once.fire.intra], [all[at].timestamp, true]);
  const again = evaluate({ ...live, lastAt: once.lastAt }, all.slice(0, at + 1), { tf: '1h', closed: at, script: source });
  assert.equal(again.fire, null);
  const repeat = evaluate({ ...live, repeat: true, lastAt: once.lastAt }, all.slice(0, at + 1), { tf: '1h', closed: at, script: source });
  assert.equal(repeat.fire.at, all[at].timestamp);
});

test('the budget: a script too heavy for the check fails, is told apart from "nothing to say", and runs once per memo', () => {
  const heavy = compile(Array.from({ length: 12 }, (_, k) => `a${k} = wma(close, ${200 + k})`).join('\n') + '\nplot(a0)');
  const bars = hourly(Array.from({ length: 700 }, (_, i) => 100 + Math.sin(i / 9)));
  // In the editor it runs (20 000 000 operations), on the server — over the budget
  assert.equal(heavy.run(bars).ok, true);
  const run = runForAlert(heavy, [], bars);
  assert.deepEqual([run.ok, run.error.code], [false, 'E_BUDGET']);
  // The budget of a run cannot be raised above the limit of an alert
  assert.equal(runForAlert(heavy, [], bars, { budget: 1e9 }).ok, false);
  // More bars than a fresh chart has — refused, not cut (the rows must match the bars)
  assert.equal(runForAlert(compile('plot(close)'), [], hourly(Array.from({ length: 701 }, () => 1))).error.code, 'E_BARS');
  let runs = 0;
  const memo = new Map();
  const src = scriptSource(heavy, [], { key: 'h', memo, onRun: () => runs++ });
  assert.equal(src(bars), null);
  assert.equal(src.last.ok, false);
  const r = evaluate({ rule: cleanRule({ t: 'ind', op: 'up', a: { k: 'fcs', l: 'p0' }, b: { k: 'num', v: 1 } }), seen: 0 }, bars, { tf: '1h', closed: 700, memo, script: src });
  assert.equal(r.ok, false);
  // Another alert of the same series with the same script and values: no second run
  scriptSource(heavy, [], { key: 'h', memo, onRun: () => runs++ })(bars);
  assert.equal(runs, 1);
});

test('another engine with the same interface: its signals with their own frequency and text per bar', () => {
  // What the compatible mode's compile() may give: the same outputs, a signal that fixes how often it fires
  const other = {
    ok: true, errors: [], inputs: [], meta: { overlay: false, title: 'Other' }, strategy: false,
    outputs: { plots: [{ type: 'line', title: 'X' }], hlines: [], markers: [], alerts: [{ title: 'Breakout', text: '', freq: 'bar' }] },
    run: (bars) => ({ ok: true, errors: [], plots: [{ values: bars.map((b) => b.close) }], hlines: [], markers: [], alerts: [{ at: [bars.length - 1], values: [7], texts: ['close is 7'] }], ops: 1 }),
  };
  const facts = scriptFacts(other);
  assert.deepEqual(facts.signals, [{ i: 0, title: 'Breakout', text: '', freq: 'bar' }]);
  assert.deepEqual(signalModes('bar'), { every: true, intra: true, repeat: false });
  assert.deepEqual(signalModes('close'), { every: true, intra: false, repeat: false });
  assert.deepEqual(signalModes('all'), { every: true, intra: true, repeat: true });
  assert.equal(signalModes(null), null);
  const bars = hourly([5, 6, 7]);
  const r = evaluate({ rule: cleanRule({ t: 'sig', i: 0 }), intra: true, seen: bars[0].timestamp }, bars, { tf: '1h', closed: 2, script: scriptSource(other, [], { key: 'o' }) });
  assert.deepEqual([r.fire.what, r.fire.x, r.fire.text, r.fire.intra], ['sig', 7, 'close is 7', true]);
  // A field of compile() this file does not know — the check refuses honestly; the data of other symbols
  // (requires / requests) it knows: the caller gives their bars in the run options, and the facts say `data`
  assert.deepEqual(scriptFacts({ ...other, footprint: [{ ref: 'X' }] }), { ok: false, why: 'feature', feature: 'footprint' });
  assert.equal(scriptFacts({ ...other, requests: [] }).ok, true);
  assert.equal(scriptFacts({ ...other, requests: () => [] }).data, true);
  assert.equal(scriptFacts(compile('x = ')).why, 'errors');
  assert.deepEqual(scriptFacts({ ...other, outputs: { plots: [], hlines: [], markers: [{}], alerts: [] } }), { ok: false, why: 'nothing' });
});
