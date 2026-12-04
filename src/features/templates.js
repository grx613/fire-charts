// Fire Charts feature: indicator templates. A template is a named set of
// indicators — names, settings and where each one is drawn (over the price or
// in its own pane). The "Templates" button of the top bar (and the entry at
// the top of the Indicators dialog) saves the set of the active chart, applies
// a template to the active chart or to every chart of the tab, renames and
// deletes. A few built-in templates cannot be deleted but can be copied. One
// template may be marked as the default for new charts: a new tab and the
// charts a bigger layout adds start with its set instead of a copy of the
// chart they were made from.
//
// A template stores what the chart state stores for an indicator: { n, p, main }.
// Indicators of other modules (a formula of the user) are ordinary indicators
// here; one that is not registered when the template is applied is skipped.
// Everything is saved with the rest of the state (state.x.templates):
//   { list?: [{ id, name, inds: [{ n, p, main }] }], def?: '<id>' | 'b:<built-in id>' }
//
// Options (features: { templates: { … } }):
//   builtin — false hides the built-in templates
//   presets — the host's own built-in templates: [{ id, title, inds: [{ n, p, main }] }]
// Events: 'templates:apply' ({ id, name, charts }), 'templates:change' (list).
// Control object: chart.templates.list() / apply(id, { all }) / save(name) /
// rename(id, name) / remove(id) / setDefault(id | null) / getDefault().
import strings from './templates.i18n.js';
import { normIndLook, IND_LOOK } from '../calc.js';

/**
 * Caps of the saved slice: templates, name length, indicators per template,
 * settings per indicator (as many as a chart keeps — a formula may have 16
 * inputs), JSON size of the list.
 */
export const TEMPLATE_LIMITS = { list: 30, name: 40, inds: 40, params: 16, chars: 16000 };

/** Built-in templates — only indicators the library itself has. `title` is an English phrase, translated when shown. */
export const BUILTIN = [
  { id: 'trend', title: 'Trend', inds: [{ n: 'EMA', p: [20, 50, 200], main: true }] },
  { id: 'momentum', title: 'Momentum', inds: [{ n: 'RSI', p: [14], main: false }, { n: 'MACD', p: [12, 26, 9], main: false }] },
  { id: 'volatility', title: 'Volatility', inds: [{ n: 'BOLL', p: [20, 2], main: true }, { n: 'ATR', p: [14], main: false }] },
  { id: 'volume', title: 'Volume', inds: [{ n: 'VOL', p: [5, 10, 20], main: false }, { n: 'VWAP', p: [], main: true }] },
];
const BUILTIN_PREFIX = 'b:';

const IND_OK = /^[A-Z][A-Z0-9_]{0,15}$/;
const ID_OK = /^[a-z0-9]{1,24}$/;
// A name as one line: control characters and runs of white space become a single space
const cleanText = (v, max) => (typeof v === 'string' ? v.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).trim() : '');

/**
 * Indicators of a template: { n, p, main } with a well-formed name and finite
 * numbers as settings, and the look of its lines (`s`, as on a chart) when the
 * user changed it. Whether it was hidden is not kept: a template puts its
 * indicators on a chart to be seen. A second indicator with the same name in
 * the same place is dropped — a chart cannot hold two.
 */
export function normInds(raw, max = TEMPLATE_LIMITS.inds) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(raw) ? raw : []) {
    if (out.length >= max) break;
    if (!x || typeof x !== 'object' || !IND_OK.test(String(x.n || ''))) continue;
    const main = Boolean(x.main);
    const key = `${x.n}|${main}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const item = { n: x.n, p: (Array.isArray(x.p) ? x.p : []).filter((v) => typeof v === 'number' && Number.isFinite(v)).slice(0, TEMPLATE_LIMITS.params), main };
    const look = normIndLook(x.s);
    if (look && JSON.stringify(look).length <= IND_LOOK.chars) item.s = look;
    out.push(item);
  }
  return out;
}

// The default points at a saved template by its id or at a built-in one as 'b:<id>'. Which
// built-in templates there are is known to the terminal only (the host may add presets and
// hide the library's own), so here the form is checked and the terminal checks the rest
const okDefault = (def, ids) => typeof def === 'string' && (def.startsWith(BUILTIN_PREFIX) ? ID_OK.test(def.slice(BUILTIN_PREFIX.length)) : ids.has(def));

/**
 * Normalizer of state.x.templates. Nothing to keep → undefined. Broken
 * entries, repeated names and everything beyond the caps are dropped; the list
 * always fits the cap of a module slice, so a long list loses its tail, not
 * everything.
 */
export function normTemplates(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const list = [];
  const ids = new Set();
  const names = new Set();
  let left = TEMPLATE_LIMITS.chars;
  for (const t of Array.isArray(raw.list) ? raw.list : []) {
    if (list.length >= TEMPLATE_LIMITS.list) break;
    if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
    const name = cleanText(t.name, TEMPLATE_LIMITS.name);
    if (!name || names.has(name.toLowerCase())) continue;
    // a missing or repeated id gets a spare one that does not depend on the clock: the result stays the same on every read
    let id = typeof t.id === 'string' && ID_OK.test(t.id) && !ids.has(t.id) ? t.id : '';
    for (let k = list.length; !id || ids.has(id); k++) id = `t${k}`;
    const item = { id, name, inds: normInds(t.inds) };
    const cost = JSON.stringify(item).length + 1;
    if (cost > left) break;
    left -= cost;
    ids.add(id);
    names.add(name.toLowerCase());
    list.push(item);
  }
  const out = {};
  if (list.length) out.list = list;
  if (okDefault(raw.def, ids)) out.def = raw.def;
  return Object.keys(out).length ? out : undefined;
}

/** The indicators of a template a chart can take now: the registered ones, up to `max`, as fresh objects. */
export function fitInds(inds, has = () => true, max = TEMPLATE_LIMITS.inds) {
  return normInds(inds, Infinity).filter((x) => has(x.n)).slice(0, max);
}
/** One line about a template: 'EMA 20, 50, 200 · VOL'. `label(name)` — what to call an indicator (its name by default). */
export const summaryOf = (inds, label = (n) => n) => inds.map((x) => (x.p.length ? `${label(x.n)} ${x.p.join(', ')}` : label(x.n))).join(' · ');

/**
 * The slice with the set saved under `name`: a template with this name (any
 * letter case) is replaced, a new one is appended. Returns { slice, id } or
 * { why } — 'name' (empty), 'full' (the cap of the list or of its size).
 */
export function withTemplate(slice, name, inds, newId = () => `t${Date.now().toString(36)}`) {
  const clean = cleanText(name, TEMPLATE_LIMITS.name);
  if (!clean) return { why: 'name' };
  const list = (slice?.list || []).map((t) => ({ ...t }));
  const hit = list.find((t) => t.name.toLowerCase() === clean.toLowerCase());
  let id = hit?.id;
  if (hit) {
    hit.name = clean;
    hit.inds = normInds(inds);
  } else {
    if (list.length >= TEMPLATE_LIMITS.list) return { why: 'full' };
    id = String(newId());
    if (!ID_OK.test(id) || list.some((t) => t.id === id)) id = `t${list.length}x${Date.now().toString(36)}`;
    list.push({ id, name: clean, inds: normInds(inds) });
  }
  const next = normTemplates({ ...slice, list });
  // the size cap cut the tail: the new template did not fit
  if (!next?.list?.some((t) => t.id === id)) return { why: 'full' };
  return { slice: next, id };
}
/** The slice with a template renamed; { why: 'name' | 'taken' | 'none' } when it cannot be. */
export function withName(slice, id, name) {
  const clean = cleanText(name, TEMPLATE_LIMITS.name);
  if (!clean) return { why: 'name' };
  const list = (slice?.list || []).map((t) => ({ ...t }));
  const item = list.find((t) => t.id === id);
  if (!item) return { why: 'none' };
  if (list.some((t) => t !== item && t.name.toLowerCase() === clean.toLowerCase())) return { why: 'taken' };
  item.name = clean;
  return { slice: normTemplates({ ...slice, list }) };
}
/** The slice without a template (and without the default mark if it pointed at it). */
export function withoutTemplate(slice, id) {
  return normTemplates({ ...slice, list: (slice?.list || []).filter((t) => t.id !== id) });
}

const css = `.fc-pop.fc-templates { width: 360px; }
.fc-templates-list { min-height: 0; overflow-y: auto; }
.fc-templates-row { display: flex; align-items: center; gap: 1px; border-radius: var(--fc-radius); }
.fc-templates-row:hover { background: color-mix(in srgb, var(--fc-text) 6%, transparent); }
.fc-templates-name { display: flex; flex-direction: column; gap: 1px; flex: 1 1 auto; min-width: 0; padding: 6px 8px; border: 0; border-radius: var(--fc-radius); background: none; text-align: left; }
.fc-templates-name b, .fc-templates-name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fc-templates-name b { font-weight: 600; }
.fc-templates-name span { color: var(--fc-muted); font-size: 11px; }
.fc-templates-row .fc-ib { width: 28px; min-height: 28px; color: var(--fc-muted); }
.fc-templates-row .fc-ib:hover { color: var(--fc-text); }
.fc-templates-row .fc-templates-star.on { color: var(--fc-accent); }
.fc-templates-star.on svg { fill: currentColor; }
.fc-templates-empty { padding: 4px 8px 6px; color: var(--fc-muted); }
.fc-templates-entry { flex: none; }
@media (max-width: 640px) { .fc-pop.fc-templates { width: calc(100% - 12px); } }`;

export default {
  name: 'templates',
  order: 320,
  strings,
  css,
  state: { norm: (raw) => normTemplates(raw) },
  setup(ctx) {
    const { T, ui, C } = ctx;
    const cfg = ctx.config || {};
    const TITLES = { trend: T('Trend'), momentum: T('Momentum'), volatility: T('Volatility'), volume: T('Volume') };
    // Built-in templates of this terminal: the library's own and the host's presets
    const builtin = [];
    if (cfg.builtin !== false) for (const b of BUILTIN) builtin.push({ id: b.id, name: TITLES[b.id] || b.title, inds: normInds(b.inds) });
    for (const p of Array.isArray(cfg.presets) ? cfg.presets : []) {
      const name = cleanText(p?.title, TEMPLATE_LIMITS.name);
      if (p && ID_OK.test(String(p.id || '')) && name && !builtin.some((b) => b.id === p.id)) builtin.push({ id: p.id, name, inds: normInds(p.inds) });
    }
    const has = (name) => (typeof ctx.indicators.has === 'function' ? ctx.indicators.has(name) : true);
    // The library's own indicators are known by their short names (EMA, RSI); an indicator
    // of another module (a formula saved under the user's title) has a title to show instead
    const label = (name) => ((ctx.L.ind || {})[name] ? name : ctx.indicators.title(name) || name);
    const maxInds = C.LIMITS?.inds || TEMPLATE_LIMITS.inds;

    const slice = () => normTemplates(ctx.store.get()) || {};
    const own = () => slice().list || [];
    const write = (next) => {
      ctx.store.set(next && normTemplates(next));
      ctx.emit('templates:change', list());
    };
    const list = () => [...own().map((t) => ({ id: t.id, name: t.name, builtin: false, inds: t.inds })), ...builtin.map((b) => ({ id: `${BUILTIN_PREFIX}${b.id}`, name: b.name, builtin: true, inds: b.inds }))];
    const find = (id) => list().find((t) => t.id === id) || null;
    const getDefault = () => {
      const def = slice().def;
      return def && find(def) ? def : null;
    };

    function apply(id, { all = false } = {}) {
      const tpl = find(id);
      const cells = all ? ctx.cells() : [ctx.active()].filter(Boolean);
      if (!tpl || !cells.length) return false;
      for (const cell of cells) cell.st.inds = fitInds(tpl.inds, has, maxInds);
      ctx.save();
      for (const cell of cells) ctx.applyIndicators(cell);
      ctx.emit('templates:apply', { id: tpl.id, name: tpl.name, charts: cells.length });
      return true;
    }
    function saveAs(name, inds = ctx.active()?.st.inds || []) {
      const got = withTemplate(slice(), name, inds, C.newId);
      if (got.slice) write(got.slice);
      return got.id || null;
    }
    function rename(id, name) {
      const got = withName(slice(), id, name);
      if (got.slice) write(got.slice);
      return Boolean(got.slice);
    }
    function remove(id) {
      if (!own().some((t) => t.id === id)) return false;
      write(withoutTemplate(slice(), id));
      return true;
    }
    function setDefault(id) {
      const next = { ...slice() };
      if (id && find(id)) next.def = id;
      else delete next.def;
      write(next);
    }

    // ------------------------------------------------------------ the default for new charts
    // Chart states that were there before: a chart whose state object is not
    // among them was just made (a new tab, a bigger layout, a symbol opened in a tab)
    const known = new WeakSet();
    const markAll = () => {
      for (const t of ctx.state.tabs) for (const st of t.cells) known.add(st);
    };
    markAll();
    ctx.on('state:load', markAll);
    let saving = false;
    ctx.on('cell:create', (cell) => {
      if (known.has(cell.st)) return;
      known.add(cell.st);
      const tpl = find(getDefault());
      if (!tpl) return;
      cell.st.inds = fitInds(tpl.inds, has, maxInds);
      // several new charts at once (a bigger layout) are one save
      if (saving) return;
      saving = true;
      Promise.resolve().then(() => {
        saving = false;
        ctx.save();
      });
    });

    // ------------------------------------------------------------ the window
    const ICON = {
      main: ui.icon('<path d="M5 3h10v14l-5-3.500-5 3.500z"/>'),
      all: ui.icon('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12M3 10h14"/>'),
      star: ui.icon('<path d="M10 3l2.200 4.500 4.800.700-3.500 3.400.800 4.900-4.300-2.300-4.300 2.300.800-4.900L3 8.200l4.800-.700z"/>'),
      edit: ui.icon('<path d="M4 16l1-4 8-8 3 3-8 8z"/>'),
      copy: ui.icon('<rect x="7" y="7" width="9" height="9" rx="1.500"/><path d="M13 7V5a1 1 0 00-1-1H5a1 1 0 00-1 1v7a1 1 0 001 1h2"/>'),
    };
    const ask = (label, value) => (typeof prompt === 'function' ? prompt(label, value) : null);
    const sure = (label) => (typeof confirm === 'function' ? confirm(label) : true);
    const freeName = (base) => {
      const taken = new Set(own().map((t) => t.name.toLowerCase()));
      for (let k = 2; k < 100; k++) if (!taken.has(`${base} ${k}`.toLowerCase())) return `${base} ${k}`;
      return base;
    };
    let button = null;
    function open(anchor = button) {
      // The list is built inside the fill: the core measures the popup after it, to place it and cap its height
      let pop = null;
      const render = () => {
        pop.textContent = '';
        const cell = ctx.active();
        const full = own().length >= TEMPLATE_LIMITS.list;
        const save = ui.btn('fc-mi', `${ui.icons.plus}<span>${ui.esc(T('Save the indicators of this chart'))}</span>`, full ? T('The template list is full') : '');
        save.disabled = !cell;
        save.addEventListener('click', () => {
          const name = ask(T('Template name'), '');
          if (name === null) return;
          const clean = cleanText(name, TEMPLATE_LIMITS.name);
          if (!clean) return;
          const same = own().find((t) => t.name.toLowerCase() === clean.toLowerCase());
          if (same ? !sure(T('Replace the template with this name?')) : full) return;
          saveAs(clean, ctx.active()?.st.inds || []);
          render();
        });
        pop.appendChild(save);
        const box = ui.el('div', 'fc-templates-list');
        pop.appendChild(box);
        const def = getDefault();
        const rowOf = (t) => {
          const row = ui.el('div', 'fc-templates-row');
          const fit = fitInds(t.inds, has, maxInds);
          const name = ui.btn('fc-templates-name', '', T('Apply to this chart'));
          const title = ui.el('b');
          title.textContent = t.name;
          const sum = ui.el('span');
          sum.textContent = fit.length ? summaryOf(fit, label) : T('No indicators');
          name.append(title, sum);
          name.addEventListener('click', () => {
            ui.closePop();
            apply(t.id);
          });
          row.appendChild(name);
          const act = (cls, icon, hint, fn) => {
            const b = ui.btn(`fc-ib ${cls}`.trim(), icon, hint);
            b.addEventListener('click', fn);
            row.appendChild(b);
            return b;
          };
          if (ctx.cells().length > 1) {
            act('', ICON.all, T('Apply to all charts of the tab'), () => {
              ui.closePop();
              apply(t.id, { all: true });
            });
          }
          const star = act(`fc-templates-star${def === t.id ? ' on' : ''}`, ICON.star, T('Use for new charts'), () => {
            setDefault(def === t.id ? null : t.id);
            render();
          });
          star.setAttribute('aria-pressed', def === t.id ? 'true' : 'false');
          if (t.builtin) {
            act('', ICON.copy, T('Copy to my templates'), () => {
              const copy = ask(T('Template name'), freeName(t.name));
              if (copy === null || !cleanText(copy, TEMPLATE_LIMITS.name)) return;
              if (own().some((x) => x.name.toLowerCase() === cleanText(copy, TEMPLATE_LIMITS.name).toLowerCase()) && !sure(T('Replace the template with this name?'))) return;
              saveAs(copy, t.inds);
              render();
            }).disabled = full;
          } else {
            act('', ICON.edit, T('Rename'), () => {
              const next = ask(T('Template name'), t.name);
              if (next === null) return;
              rename(t.id, next);
              render();
            });
            act('', ui.icons.trash, T('Delete'), () => {
              if (!sure(T('Delete this template?'))) return;
              remove(t.id);
              render();
            });
          }
          return row;
        };
        const mine = list().filter((t) => !t.builtin);
        const ready = list().filter((t) => t.builtin);
        box.appendChild(ui.el('div', 'fc-hint', ui.esc(T('My templates'))));
        if (mine.length) for (const t of mine) box.appendChild(rowOf(t));
        else box.appendChild(ui.el('div', 'fc-templates-empty', ui.esc(T('Nothing saved yet'))));
        if (ready.length) {
          box.appendChild(ui.el('div', 'fc-hint', ui.esc(T('Built-in'))));
          for (const t of ready) box.appendChild(rowOf(t));
        }
      };
      ui.openPop(anchor, 'fc-templates', (box) => {
        pop = box;
        render();
      });
    }
    button = ui.topButton({ icon: ICON.main, label: T('Templates'), title: T('Indicator templates'), priority: 50, onClick: (b) => open(b) });
    // The same window from the Indicators dialog: an entry right under its search field
    ctx.on('popup', (name, box) => {
      if (name !== 'indicators') return;
      const entry = ui.btn('fc-mi fc-templates-entry', `${ICON.main}<span>${ui.esc(T('Indicator templates'))}</span>`);
      entry.addEventListener('click', () => {
        ui.closePop();
        open(button);
      });
      box.insertBefore(entry, box.children[1] || null);
    });

    ctx.expose({ templates: { list, apply, save: (name) => saveAs(name), rename, remove, setDefault, getDefault } });
  },
};
