// Feature modules (docs/FEATURES.md): the list, the contract of every module,
// state extensions and the event bus. A new module is checked without
// touching this file. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as INDEX from '../src/features/index.js';
import * as LAZY from '../src/lazy.js';
import * as DRAW_PACKS from '../src/draw-packs.js';
import { checkFeature, resolveFeatures, stateExt, translator, createBus } from '../src/plugins.js';
import { normState, LIMITS } from '../src/calc.js';
import { LOCALES } from '../src/i18n.js';
import { FEATURES } from '../src/fire-charts.js';

const DIR = new URL('../src/features/', import.meta.url);
// modules only: not dictionaries, not the declarations of packs of drawing tools (<pack>.tools.js, draw-packs.js)
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.js') && !f.endsWith('.i18n.js') && !f.endsWith('.tools.js') && f !== 'index.js');
const JUNK = [undefined, null, 0, 'text', [], { open: 'yes', list: 'no', on: [] }, { a: { b: { c: 1 } } }];

test('every features/<name>.js is listed in index.js or in lazy.js and is a valid module named after its file', () => {
  const list = Object.values(INDEX);
  // a module that loads on demand stands in the terminal as a light stand-in (lazy.js, test/shell.test.mjs)
  // packs of drawing tools load on demand too (draw-packs.js): the toolbar has their declarations
  const lazy = [...Object.values(LAZY), ...Object.values(DRAW_PACKS)];
  assert.deepEqual(FEATURES, [...list, ...lazy]);
  for (const f of FEATURES) assert.equal(checkFeature(f), null, `${f?.name}: ${checkFeature(f)}`);
  for (const f of lazy) assert.equal(f.lazy, true, f.name);
  assert.deepEqual(FEATURES.map((f) => f.name).sort(), files.map((f) => f.slice(0, -3)).sort());
});

test('phrases of every module are translated to ru, es, fr; code files carry English only', async () => {
  for (const file of files) {
    const name = file.slice(0, -3);
    const src = fs.readFileSync(new URL(file, DIR), 'utf8');
    assert.doesNotMatch(src, /[^\x00-\x7f‘’“”…—–·×→←−≠≤≥°€£¥]/, `${file}: translations belong to ${name}.i18n.js`);
    const used = new Set([...src.matchAll(/\bT\(\s*'((?:[^'\\]|\\.)+)'\s*\)/g)].map((m) => m[1].replace(/\\'/g, "'")));
    const listed = FEATURES.find((f) => f.name === name);
    // a pack takes the titles and sections of its tools from its declaration: T(t.title)
    if (listed.pack) for (const t of (await import(new URL(`${name}.tools.js`, DIR))).default.tools) for (const x of [t.title, t.sub]) if (x) used.add(x);
    // the dictionary of a module that loads on demand comes with the module, not with its stand-in
    const own = (listed.lazy ? (await import(new URL(file, DIR))).default : listed).strings || {};
    for (const lang of ['ru', 'es', 'fr']) {
      for (const s of used) assert.ok(own[lang]?.[s] || LOCALES[lang].strings[s], `${name}, ${lang}: no translation of "${s}"`);
      for (const k of Object.keys(own[lang] || {})) assert.ok(used.has(k), `${name}, ${lang}: unused translation "${k}"`);
    }
  }
});

test('state normalizers of the modules survive junk and stay within the size caps', () => {
  for (const f of FEATURES) {
    // a module that stores texts may ask for a bigger cap of its state.x slice (state.max)
    for (const [kind, cap] of [['norm', Math.max(LIMITS.extState, Math.min(f.state?.max || 0, LIMITS.extStateMax))], ['cell', LIMITS.extCell]]) {
      if (!f.state?.[kind]) continue;
      for (const raw of JUNK) {
        const st = normState({ x: { [f.name]: raw }, tabs: [{ id: 'a', cells: [{ ref: 'AAA', x: { [f.name]: raw } }] }] }, [], stateExt([f]));
        const got = kind === 'norm' ? st.x?.[f.name] : st.tabs[0].cells[0].x?.[f.name];
        if (got !== undefined) assert.ok(JSON.stringify(got).length <= cap);
        // what the normalizer returns it must accept unchanged
        const again = normState(st, [], stateExt([f]));
        assert.deepEqual(kind === 'norm' ? again.x?.[f.name] : again.tabs[0].cells[0].x?.[f.name], got, `${f.name}.state.${kind} is not stable`);
      }
    }
  }
});

test('state extensions: own key through own normalizer, the rest untouched', () => {
  const notes = { name: 'notes', layouts: { 6: 6 }, state: { norm: (raw, h) => ({ refs: (Array.isArray(raw?.refs) ? raw.refs : []).filter(h.okRef).slice(0, 2) }), cell: (raw) => (raw?.on ? { on: true } : undefined) } };
  const broken = { name: 'broken', state: { norm: () => { throw new Error('boom'); } } };
  const ext = stateExt([notes, broken]);
  const st = normState({ x: { notes: { refs: ['AAA', 'bad ref', 'BBB', 'CCC'] }, broken: 1, ghost: 1 }, tabs: [{ id: 'a', layout: '6', cells: [{ ref: 'AAA', x: { notes: { on: 1 }, ghost: 1 } }] }] }, [], ext);
  assert.deepEqual(st.x, { notes: { refs: ['AAA', 'BBB'] } });
  assert.equal(st.tabs[0].cells.length, 6);
  assert.deepEqual(st.tabs[0].cells[5].x, { notes: { on: true } });
  assert.notEqual(st.tabs[0].cells[5].x, st.tabs[0].cells[0].x);
  // without the module its data and layout are dropped, the tab opens as one chart
  const plain = normState(st, []);
  assert.equal('x' in plain, false);
  assert.equal(plain.tabs[0].layout, '1');
  // a state saved before feature modules existed reads the same with and without them
  const old = { v: 1, at: 5, cur: 'a', tabs: [{ id: 'a', layout: '2h', on: 1, cells: [{ ref: 'AAA', tf: '1h', type: 'candle', scale: 'normal', inds: [{ n: 'VOL', p: [], main: false }] }, { ref: 'BBB', tf: '1d', type: 'line', scale: 'log', inds: [] }] }], draw: { AAA: [{ n: 'segment', p: [[1, 2], [3, 4]] }] }, opts: { magnet: 1, keep: false, hide: false, lock: true } };
  assert.deepEqual(normState(old, [], stateExt(FEATURES)), old);
});

test('which modules run: order, switching off, a host plugin replaces a built-in one', () => {
  const a = { name: 'aa', order: 900 };
  const b = { name: 'bb', order: 10 };
  const c = { name: 'cc' };
  assert.deepEqual(resolveFeatures([a, b, c], {}).map((f) => f.name), ['bb', 'cc', 'aa']);
  assert.deepEqual(resolveFeatures([a, b, c], { features: { bb: false } }).map((f) => f.name), ['cc', 'aa']);
  const mine = { name: 'bb', order: 999 };
  const skipped = [];
  const got = resolveFeatures([a, b, c], { plugins: [mine, { name: 'Not Valid' }] }, (f, why) => skipped.push(why));
  assert.equal(got.at(-1), mine);
  assert.equal(skipped.length, 1);
  assert.ok(checkFeature({ name: 'x' }));
  assert.equal(checkFeature({ name: 'ok', setup() {} }), null);
});

test('event bus and translator', () => {
  const errors = [];
  const bus = createBus((e, where) => errors.push(where));
  const seen = [];
  const off = bus.on('ping', (n) => seen.push(n));
  bus.on('ping', () => { throw new Error('one handler fails'); });
  bus.on('ping', (n) => seen.push(n * 10));
  bus.emit('ping', 1);
  off();
  bus.emit('ping', 2);
  assert.deepEqual(seen, [1, 10, 20]);
  assert.deepEqual(errors, ['event ping', 'event ping']);
  bus.filter('bars', (bars) => bars.slice(1));
  bus.filter('bars', () => undefined);
  assert.deepEqual(bus.pipe('bars', [1, 2, 3]), [2, 3]);
  const T = translator('ru', { Close: 'core' }, { Delete: 'host' }, { name: 'ff', strings: { ru: { Close: 'own', Delete: 'own' } } });
  assert.deepEqual(['Close', 'Delete', 'Other'].map(T), ['own', 'host', 'Other']);
});
