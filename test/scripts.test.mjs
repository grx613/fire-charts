// "My indicators" (src/features/scripts.js): the store of script texts, the
// conversion of a run into rows of an engine indicator and the translated
// error texts. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import scripts, { SCRIPT_LIMITS, EXAMPLES, STARTER, normScripts, withScript, pruneInds, paramsOf, remapParams, toRows, figuresOf, runScript, dataKey, errorTemplates, errorText, indicatorName, scriptIdOf } from '../src/features/scripts.js';
import { compile, ERRORS, LIMITS } from '../src/script.js';
import { ERRORS as COMPAT_ERRORS } from '../src/compat/errors.js';
import { normState, LIMITS as CORE } from '../src/calc.js';
import { stateExt, translator } from '../src/plugins.js';
import { LOCALES } from '../src/i18n.js';

const bars = Array.from({ length: 80 }, (_, i) => ({ timestamp: Date.UTC(2026, 0, 1) + i * 86400000, open: 100 + i, high: 103 + i, low: 98 + i, close: 101 + i + (i % 5), volume: 1000 + i }));

test('the store keeps valid scripts only and never grows over its caps', () => {
  for (const junk of [undefined, null, 5, 'text', [], {}, { list: 'no' }, { list: [null, { id: 'bad id', src: 'plot(close)' }, { id: 'AB12', src: '  ' }] }]) assert.equal(normScripts(junk), undefined);
  const got = normScripts({ list: [{ id: 'AB12', name: '  My\u0000  MACD ', src: 'plot(close)\r\n// tail\u0007', at: 12.5 }, { id: 'AB12', src: 'plot(open)' }] });
  assert.deepEqual(got, { list: [{ id: 'AB12', name: 'My MACD', src: 'plot(close)\n// tail', at: 12 }] });
  assert.deepEqual(normScripts(got), got);
  assert.equal(SCRIPT_LIMITS.source, LIMITS.source);
  assert.equal(normScripts({ list: [{ id: 'LONG', src: 'x'.repeat(LIMITS.source * 2) }] }).list[0].src.length, LIMITS.source);
  const many = normScripts({ list: Array.from({ length: 70 }, (_, i) => ({ id: `S${String(i).padStart(3, '0')}`, src: 'plot(close)' })) });
  assert.equal(many.list.length, SCRIPT_LIMITS.scripts);
  // texts over the byte budget: the scripts that fit are kept, the slice passes the core as a whole
  const fat = normScripts({ list: Array.from({ length: 50 }, (_, i) => ({ id: `F${String(i).padStart(3, '0')}`, src: `// ${'x'.repeat(LIMITS.source - 20)}\nplot(close)` })) });
  assert.equal(fat.list.length, 5);
  assert.ok(JSON.stringify(fat).length > CORE.extState && JSON.stringify(fat).length <= scripts.state.max && scripts.state.max <= CORE.extStateMax);
  assert.deepEqual(normState({ x: { scripts: fat } }, ['AAA'], stateExt([scripts])).x.scripts, fat);
});

test('saving, parameters after an edit, charts without dangling script indicators', () => {
  const a = withScript([], { name: 'One', source: 'plot(close)' }, 1000);
  assert.deepEqual(a.list, [{ id: a.id, name: 'One', src: 'plot(close)', at: 1000 }]);
  assert.equal(withScript(a.list, { id: a.id, name: 'One', source: 'plot(open)' }, 2000).list[0].src, 'plot(open)');
  assert.deepEqual(withScript([], { source: ' ' }), { why: 'empty' });
  assert.deepEqual(withScript([], { source: 'x'.repeat(LIMITS.source + 1) }), { why: 'long' });
  assert.equal(scriptIdOf(indicatorName(a.id)), a.id);
  assert.equal(scriptIdOf('MACD'), null);
  assert.deepEqual(pruneInds([{ n: 'VOL' }, { n: 'FCS_GONE' }, { n: 'FCS_LIVE' }], (id) => id === 'LIVE').map((x) => x.n), ['VOL', 'FCS_LIVE']);
  const before = [{ id: 'fast', default: 12, min: 1, max: 50 }, { id: 'slow', default: 26 }];
  const after = [{ id: 'slow', default: 26, min: 1, max: 30 }, { id: 'signal', default: 9 }];
  assert.deepEqual(paramsOf(before, [5]), [5, 26]);
  assert.deepEqual(remapParams(before, [5, 40], after), [30, 9]);
  assert.deepEqual(remapParams(before, [], after), []);
});

test('a run becomes rows and figures of an engine indicator', () => {
  const script = compile(EXAMPLES.macd);
  const run = runScript(script, bars, [3, 6, 2]);
  assert.equal(run.error, null);
  assert.equal(run.rows.length, bars.length);
  assert.deepEqual(Object.keys(run.rows.at(-1)).sort(), ['c2', 'h0', 'p0', 'p1', 'p2']);
  assert.deepEqual(figuresOf(script.outputs).map((f) => [f.key, f.type]), [['p0', 'line'], ['p1', 'line'], ['p2', 'bar'], ['h0', undefined]]);
  assert.deepEqual(toRows({ plots: [{ values: [null, 2], colors: [null, '#ff0000'] }], hlines: [{ value: 5 }], markers: [] }, 2), [{ h0: 5 }, { p0: 2, c0: '#ff0000', h0: 5 }]);
  // the same bars and parameters — the same key, a changed last candle — another one
  assert.equal(dataKey(bars, [1]), dataKey(bars.map((b) => ({ ...b })), [1]));
  assert.notEqual(dataKey(bars, [1]), dataKey(bars.map((b, i) => (i === bars.length - 1 ? { ...b, close: 1 } : b)), [1]));
  // a script that cannot run gives no rows and the error to show
  const failed = runScript(compile('plot(close +)'), bars, []);
  assert.deepEqual([failed.rows, failed.error.line, failed.error.code], [[], 1, 'E_UNEXPECTED']);
  // the examples that read another symbol or a daily series get the same bars as theirs
  const chart = { symbol: 'X', interval: '1d' };
  for (const src of [...Object.values(EXAMPLES), STARTER]) {
    const s = compile(src);
    assert.equal(runScript(s, bars, [], { ...chart, data: Object.fromEntries((s.requests?.([], chart) || []).map((r) => [r.key, bars])) }).error, null);
  }
});

test('every error of both engines has a text in ru, es and fr', () => {
  const places = (s) => [...s.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).sort();
  // The Pine Script compatible engine (src/compat/errors.js): codes shared with the formula engine have its texts,
  // E_RUNTIME is the text of the script itself
  const own = Object.fromEntries(Object.entries(COMPAT_ERRORS).filter(([code]) => !Object.hasOwn(ERRORS, code) && code !== 'E_RUNTIME'));
  assert.deepEqual(errorTemplates((s) => s), { ...ERRORS, ...own });
  for (const lang of ['ru', 'es', 'fr']) {
    const T = translator(lang, LOCALES[lang].strings, {}, scripts);
    for (const [code, english] of Object.entries({ ...ERRORS, ...own })) {
      assert.notEqual(errorTemplates(T)[code], english, `${lang}: ${code}`);
      assert.deepEqual(places(errorTemplates(T)[code]), places(english), `${lang}: ${code}`);
    }
  }
  const err = compile('plot(y)').errors[0];
  assert.equal(errorText((s) => s, err), 'Unknown name "y"');
  assert.equal(errorText(translator('es', {}, {}, scripts), err), 'Nombre desconocido «y»');
  assert.equal(errorText((s) => s, { code: 'E_NEW', message: 'Something new' }), 'Something new');
});
