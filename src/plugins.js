// Fire Charts — the machinery behind feature modules (docs/FEATURES.md): which
// modules are on, their translations and state normalizers, and the event bus
// they talk through. No DOM and no chart engine here, so the same file runs in
// Node tests.
//
// A feature is a plain object, the default export of features/<name>.js:
//   { name, order?, strings?, css?, state?: { norm?, cell?, max? }, layouts?, tools?, datafeed?, setup(ctx) }
// Built-in ones are listed in features/index.js; a host page passes its own
// through options.plugins and switches built-in ones off with
// options.features = { <name>: false }.

/** Feature name: lower-case latin letters, digits and dashes; it is also the key of the feature's state. */
export const FEATURE_OK = /^[a-z][a-z0-9-]{1,23}$/;
const LAYOUT_OK = /^[a-z0-9]{1,6}$/;
const TOOL_OK = /^[a-zA-Z][a-zA-Z0-9]{1,30}$/;
/** The most charts one layout may hold (features add layouts through `layouts`). */
export const MAX_CELLS = 16;
/** Default place of a feature among the others (lower runs first, its buttons come first). */
export const DEFAULT_ORDER = 500;

/** Why this object cannot be a feature, or null when it can. */
export function checkFeature(f) {
  if (!f || typeof f !== 'object') return 'a feature is an object';
  if (!FEATURE_OK.test(String(f.name || ''))) return 'name: lower-case letters, digits and dashes, 2–24 characters';
  if (f.setup !== undefined && typeof f.setup !== 'function') return 'setup must be a function';
  if (f.order !== undefined && !Number.isFinite(f.order)) return 'order must be a number';
  if (f.css !== undefined && typeof f.css !== 'string') return 'css must be a string';
  if (f.datafeed !== undefined && typeof f.datafeed !== 'function') return 'datafeed must be a function (datafeed, env) → datafeed';
  if (f.strings !== undefined && (!f.strings || typeof f.strings !== 'object')) return 'strings must be { <language>: { <English phrase>: <translation> } }';
  if (f.state !== undefined) {
    if (!f.state || typeof f.state !== 'object') return 'state must be { norm?, cell?, max? }';
    for (const k of ['norm', 'cell']) if (f.state[k] !== undefined && typeof f.state[k] !== 'function') return `state.${k} must be a function`;
    if (f.state.max !== undefined && !(Number.isInteger(f.state.max) && f.state.max > 0)) return 'state.max must be a size in characters';
  }
  if (f.layouts !== undefined) {
    if (!f.layouts || typeof f.layouts !== 'object') return 'layouts must be { <key>: <number of charts> }';
    for (const [k, n] of Object.entries(f.layouts)) if (!LAYOUT_OK.test(k) || !Number.isInteger(n) || n < 1 || n > MAX_CELLS) return `layouts.${k}: a short key and 1–${MAX_CELLS} charts`;
  }
  if (f.tools !== undefined && (!Array.isArray(f.tools) || f.tools.some((n) => typeof n !== 'string' || !TOOL_OK.test(n)) || new Set(f.tools).size !== f.tools.length)) return 'tools must be a list of the names of the drawing tools the feature adds';
  return null;
}

/**
 * Names of the drawing tools the features add to the left toolbar — what they
 * declare in `tools`. Lets a host or a docs page count the tools without a
 * browser: the tools of the core plus these.
 */
export const toolsOf = (features) => [...new Set((features || []).flatMap((f) => (checkFeature(f) ? [] : f.tools || [])))];

/**
 * Features of one terminal, in setup order: built-in ones that are not
 * switched off (options.features = { name: false }), then options.plugins —
 * a plugin with the name of a built-in feature replaces it. Sorted by
 * `order`, then by name. A broken or repeated one is skipped and reported
 * through onSkip.
 */
export function resolveFeatures(builtin, opts = {}, onSkip = () => {}) {
  const off = opts.features && typeof opts.features === 'object' ? opts.features : {};
  const byName = new Map();
  const take = (list, own) => {
    const seen = new Set();
    for (const f of list || []) {
      const why = checkFeature(f) || (seen.has(f.name) ? 'this name is already taken' : null);
      if (why) {
        onSkip(f, why);
        continue;
      }
      seen.add(f.name);
      if (own || off[f.name] !== false) byName.set(f.name, f);
    }
  };
  take(builtin, false);
  take(Array.isArray(opts.plugins) ? opts.plugins : [], true);
  return [...byName.values()].sort((a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * What calc.normState() needs to know about the features: normalizers of
 * their state, the bigger size caps some of them asked for (`state.max`,
 * limited by calc.LIMITS.extStateMax) and extra layouts.
 */
export function stateExt(features) {
  const ext = { state: {}, cell: {}, max: {}, layouts: {} };
  for (const f of features || []) {
    if (checkFeature(f)) continue;
    if (f.state?.norm) ext.state[f.name] = f.state.norm;
    if (f.state?.norm && f.state.max) ext.max[f.name] = f.state.max;
    if (f.state?.cell) ext.cell[f.name] = f.state.cell;
    Object.assign(ext.layouts, f.layouts || {});
  }
  return ext;
}

/**
 * Translator of one feature: the host's overrides first, then the feature's
 * own table for the language, then the core table, then the phrase itself.
 */
export function translator(lang, core = {}, over = {}, feature = null) {
  const own = feature?.strings?.[lang] || {};
  return (s) => over[s] ?? own[s] ?? core[s] ?? s;
}

/**
 * Events and filters. A handler that throws is reported and skipped: one
 * module must not take the others down.
 *   on(name, fn) → off()          emit(name, ...args)
 *   filter(name, fn) → off()      pipe(name, value, ...args) → value
 * A filter returns the new value; returning undefined keeps the current one.
 */
export function createBus(onError = () => {}) {
  const maps = { on: new Map(), filter: new Map() };
  const add = (kind) => (name, fn) => {
    if (typeof fn !== 'function') return () => {};
    const map = maps[kind];
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(fn);
    return () => {
      const list = map.get(name) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  };
  return {
    on: add('on'),
    filter: add('filter'),
    emit(name, ...args) {
      for (const fn of [...(maps.on.get(name) || [])]) {
        try {
          fn(...args);
        } catch (e) {
          onError(e, `event ${name}`);
        }
      }
    },
    pipe(name, value, ...args) {
      for (const fn of [...(maps.filter.get(name) || [])]) {
        try {
          const next = fn(value, ...args);
          if (next !== undefined) value = next;
        } catch (e) {
          onError(e, `filter ${name}`);
        }
      }
      return value;
    },
    clear() {
      maps.on.clear();
      maps.filter.clear();
    },
  };
}

/**
 * Spread labels along one axis so that they do not overlap. An item is
 * { pos, size?, weight? }: the wanted center in pixels, the label size along
 * the axis (16 by default) and its importance (0 and up). Labels keep their
 * order and are moved apart as little as possible; a heavier label moves
 * less than a lighter neighbour. When a label would end up farther than
 * `reach` of its sizes from where it belongs (or there is no room at all),
 * the lightest label of the crowd gives way and gets no place.
 * Returns the centers in the order of `items`; null — the label is outside
 * [min, max] or there is no room for it.
 */
export function spreadLabels(items, { min = -Infinity, max = Infinity, gap = 2, reach = 4 } = {}) {
  const list = Array.isArray(items) ? items : [];
  const out = new Array(list.length).fill(null);
  let live = [];
  list.forEach((it, i) => {
    const pos = Number(it?.pos);
    if (!Number.isFinite(pos) || pos < min || pos > max) return;
    live.push({ i, pos, size: Number(it.size) > 0 ? Number(it.size) : 16, w: 1 + Math.max(0, Number(it.weight) || 0) });
  });
  live.sort((a, b) => a.pos - b.pos || b.w - a.w || a.i - b.i);
  const lightest = (set) => set.reduce((a, b) => (b.w < a.w || (b.w === a.w && Math.abs(b.at - b.pos) > Math.abs(a.at - a.pos)) ? b : a));
  while (live.length) {
    // off — where a label sits when all of them stand shoulder to shoulder
    let off = 0;
    live.forEach((it, k) => {
      if (k) off += live[k - 1].size / 2 + gap + it.size / 2;
      it.off = off;
      it.at = it.pos;
    });
    const lo = min + live[0].size / 2;
    const hi = max - live[live.length - 1].size / 2 - off;
    if (hi < lo) {
      const gone = lightest(live);
      live = live.filter((it) => it !== gone);
      continue;
    }
    // Neighbours that overlap are pooled into a block that moves as one;
    // its place is the weighted mean of where its labels want to be
    const blocks = [];
    for (const it of live) {
      let block = { sum: it.w * (it.pos - it.off), w: it.w, n: 1 };
      while (blocks.length && blocks[blocks.length - 1].sum / blocks[blocks.length - 1].w > block.sum / block.w) {
        const prev = blocks.pop();
        block = { sum: prev.sum + block.sum, w: prev.w + block.w, n: prev.n + block.n };
      }
      blocks.push(block);
    }
    let k = 0;
    let worst = null;
    blocks.forEach((block, id) => {
      const base = Math.min(hi, Math.max(lo, block.sum / block.w));
      for (let j = 0; j < block.n; j++, k++) {
        const it = live[k];
        it.at = base + it.off;
        it.block = id;
        const far = Math.abs(it.at - it.pos) - reach * it.size;
        if (far > 0 && (!worst || far > worst.far)) worst = { far, id };
      }
    });
    if (!worst) break;
    const gone = lightest(live.filter((it) => it.block === worst.id));
    live = live.filter((it) => it !== gone);
  }
  for (const it of live) out[it.i] = it.at;
  return out;
}

/**
 * A shared board for the labels feature modules pin to the price axis of a
 * chart (levels, alerts, marks): every module tells what it wants to show,
 * and all of them are laid out together, so labels of different modules do
 * not cover each other (ctx.labels, docs/FEATURES.md).
 *   place(key, owner, items, { toPixel, min, max, gap, reach }) → centers
 * `key` is the chart (a cell), `owner` — the module, an item is
 * { value, size?, weight? } where `value` is a price: positions are computed
 * with the caller's toPixel() for every owner, so the answer does not depend
 * on who asked first. An empty list takes the owner off the board.
 */
export function createLabelBoard() {
  const boards = new WeakMap();
  return {
    place(key, owner, items, { toPixel, ...opts } = {}) {
      let board = boards.get(key);
      if (!board) boards.set(key, (board = new Map()));
      const own = (Array.isArray(items) ? items : []).map((it) => ({ value: Number(it?.value), size: it?.size, weight: it?.weight }));
      if (own.length) board.set(owner, own);
      else board.delete(owner);
      if (!own.length || typeof toPixel !== 'function') return [];
      const all = [];
      let start = 0;
      for (const [who, list] of board) {
        if (who === owner) start = all.length;
        for (const it of list) all.push({ pos: toPixel(it.value), size: it.size, weight: it.weight });
      }
      return spreadLabels(all, opts).slice(start, start + own.length);
    },
    clear(key, owner) {
      boards.get(key)?.delete(owner);
    },
  };
}

/** Importance of a top bar button when a feature names none (ctx.ui.topButton({ priority })). */
export const DEFAULT_PRIORITY = 50;

/**
 * Which form every item of a toolbar takes in the width there is, so that the
 * bar never scrolls: 'full', 'compact' (no text label, or a drop-down instead
 * of a row of buttons) or 'more' (moved to the "More" menu).
 *   items — in bar order: { full, compact?, keep?, pin?, late?, sep?, space? }
 *     full, compact — widths of the two forms, gaps included; no `compact` (or
 *              one that is not narrower) — the item has a single form;
 *     keep   — importance (DEFAULT_PRIORITY when absent): the lowest gives way first;
 *     pin    — never goes to the menu;
 *     late   — the compact form is another control, not a dropped label (the row
 *              of intervals → a drop-down). It is taken in the item's turn among
 *              the items that leave, and whatever left before comes back while
 *              there is room;
 *     sep    — a separator: shown only between two shown items;
 *     space  — the flexible spacer: no separator is shown next to it.
 *   width — the room for the items; options.more — the width of the "More"
 *   button, which is there as soon as one item is in the menu.
 * Items give way in this order: 1) text labels, the least important first;
 * 2) items move to the menu, the least important first; of two equal ones the
 * right one goes first.
 * Returns { forms, more, used }: forms[i] is 'full' | 'compact' | 'more' for an
 * item and 'full' | 'off' for a separator; `used` — the width taken.
 */
export function fitToolbar(items, width, { more = 0 } = {}) {
  const size = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const list = (Array.isArray(items) ? items : []).map((it, i) => {
    const full = size(it?.full);
    const compact = Number.isFinite(it?.compact) && it.compact < full ? size(it.compact) : null;
    return { i, full, compact, keep: Number.isFinite(it?.keep) ? it.keep : DEFAULT_PRIORITY, pin: Boolean(it?.pin), late: Boolean(it?.late), sep: Boolean(it?.sep), space: Boolean(it?.space), form: 'full' };
  });
  const room = size(width);
  const moreWidth = size(more);
  const used = () => {
    let sum = 0;
    let any = false; // a shown item since the last spacer
    let pending = null; // a separator waiting for a shown item after it
    let menu = false;
    for (const it of list) {
      if (it.sep) {
        it.form = 'off';
        if (any) pending = it;
      } else if (it.space) {
        sum += it.full;
        pending = null;
        any = false;
      } else if (it.form === 'more') menu = true;
      else {
        if (pending) {
          pending.form = 'full';
          sum += pending.full;
          pending = null;
        }
        sum += it.form === 'compact' ? it.compact : it.full;
        any = true;
      }
    }
    return sum + (menu ? moreWidth : 0);
  };
  const result = () => {
    const total = used();
    return { forms: list.map((it) => it.form), more: list.some((it) => it.form === 'more'), used: total };
  };
  const fits = () => used() <= room;
  if (fits()) return result();
  const order = list.filter((it) => !it.sep && !it.space).sort((a, b) => a.keep - b.keep || b.i - a.i);
  for (const it of order) {
    if (it.compact === null || it.late) continue;
    it.form = 'compact';
    if (fits()) return result();
  }
  for (const it of order) {
    if (it.late && it.compact !== null) {
      it.form = 'compact';
      // Room has appeared: what left before comes back, the most important first
      for (const back of order.filter((x) => x.form === 'more').reverse()) {
        back.form = back.compact === null ? 'full' : 'compact';
        if (!fits()) {
          back.form = 'more';
          break;
        }
      }
    } else if (!it.pin) it.form = 'more';
    if (fits()) return result();
  }
  return result();
}

/**
 * Where the bar of a selected drawing goes so that it does not lie on the
 * drawing's handles: over the top of the chart, or over its bottom when a
 * point of the drawing is under the top place.
 *   ys     — y of the drawing's points inside the chart area, px;
 *   height — the height of the chart area;
 *   options: bar — the height of the bar (40), pad — its distance from the edge
 *   (6), foot — the height of the time axis under the chart (30), near — how
 *   close to the bar a handle is still hard to take with a finger (14).
 * Returns { at: 'top' | 'bottom', y } — y is the top of the bar inside the area.
 * With points at both places the bar goes where the nearest point is farther.
 */
export function selectionBarPlace(ys, height, { bar = 40, pad = 6, foot = 30, near = 14 } = {}) {
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  const top = pad;
  const bottom = Math.max(top, h - foot - pad - bar);
  const points = (Array.isArray(ys) ? ys : []).filter((y) => Number.isFinite(y));
  // How far the nearest point is from the bar at `y` (0 — under the bar or right next to it)
  const free = (y) => points.reduce((min, p) => Math.min(min, Math.max(0, y - near - p, p - (y + bar + near))), Infinity);
  const atTop = free(top);
  if (atTop > 0 || bottom === top) return { at: 'top', y: top };
  return free(bottom) > atTop ? { at: 'bottom', y: bottom } : { at: 'top', y: top };
}

/**
 * A feature whose code is loaded on demand (lazy.js, docs/FEATURES.md, "A
 * module that loads on demand"): the terminal starts with this light stand-in
 * — the button, the state slice, the public methods — and the module itself
 * arrives by import() when the user asks for it or when the state already has
 * its data.
 *   def: { name, order, strings, load, max?, keep?, cell?, eager?, accept?, button?, wake?, methods?, needs? }
 *     load()       — () => import('./features/<name>.js'): the real feature is its default export;
 *     keep(raw)    — what stays of the stored slice until the real normalizer is there (a bounded shape
 *                    check: the core still caps its size); max — the bigger size cap of the slice;
 *     cell(raw)    — the normalizer of the module's slice of a chart (cell.x[name]) while the module is
 *                    not loaded (a small pure function from a light file); the real one takes over after;
 *     eager(slice) — true when the stored slice means the module is needed at once;
 *     accept(slice, extra) — a shared chart is being added to the user's layout and brings this module's
 *                    extras (payload.x[name]) while the module is not set up: the new slice with them taken
 *                    in, or undefined for "nothing to take". The module then loads (`eager`) and its real
 *                    normalizer cleans the slice; once set up, the module answers 'share:accept' itself;
 *     button       — { title, icon, priority, side }: the top bar button the real module would add; its
 *                    first ui.topButton() call gets this button instead of a new one;
 *     wake         — events that load the module: { '<event>': (args) => what to do once it is loaded };
 *     methods      — names of the public methods (chart.<name>.<method>): until the module is loaded
 *                    each of them loads it and returns a promise of the real result;
 *     needs        — the name of a provider (ctx.provider) the module cannot work without: when the host
 *                    gives none, the stand-in sets up nothing — no button, no methods, no loading.
 * The result is an ordinary feature object with `lazy: true`; `feature.loaded()` tells whether the
 * real module is in memory.
 */
export function lazyFeature(def) {
  let real = null;
  let loading = null;
  const load = () => loading || (loading = Promise.resolve().then(def.load).then((m) => (real = m?.default || m)));
  const keep = typeof def.keep === 'function' ? def.keep : () => undefined;
  const feature = {
    name: def.name,
    order: def.order,
    lazy: true,
    loaded: () => Boolean(real),
    strings: def.strings || {},
    // The real normalizer as soon as it is in memory; the shape check until then
    state: {
      norm: (raw, h) => (real?.state?.norm ? real.state.norm(raw, h) : real ? undefined : keep(raw)),
      ...(def.max ? { max: def.max } : {}),
      ...(typeof def.cell === 'function' ? { cell: (raw, h) => (real?.state?.cell ? real.state.cell(raw, h) : def.cell(raw, h)) } : {}),
    },
    setup(ctx) {
      if (def.needs && !ctx.provider(def.needs)) return;
      const { ui } = ctx;
      let started = null;
      let gone = false;
      ctx.on('destroy', () => (gone = true));
      const clicks = [];
      const face = {};
      // The module's own setup has run: from now on it answers for itself
      let ready = false;
      const start = () =>
        started ||
        (started = load().then(async (mod) => {
          // The terminal was removed while the module was on its way
          if (gone) return face;
          // Translations go into the tables the translator of this terminal already reads
          for (const [lang, table] of Object.entries(mod.strings || {})) if (feature.strings[lang]) Object.assign(feature.strings[lang], table);
          if (mod.css && typeof document !== 'undefined' && !document.getElementById(`fc-css-${mod.name}`)) {
            const st = document.createElement('style');
            st.id = `fc-css-${mod.name}`;
            if (ctx.opts?.nonce) st.nonce = ctx.opts.nonce;
            st.textContent = mod.css;
            document.head.appendChild(st);
          }
          // What was kept by the shape check now goes through the real normalizer
          const slice = ctx.store.get();
          if (slice !== undefined && mod.state?.norm) {
            let clean;
            try {
              clean = mod.state.norm(slice, { okRef: ctx.C.okRef, num: (v) => (Number.isFinite(v) ? v : null), newId: ctx.C.newId, LIMITS: ctx.C.LIMITS, INTERVALS: ctx.C.INTERVALS });
            } catch {
              clean = undefined;
            }
            if (JSON.stringify(clean) !== JSON.stringify(slice)) ctx.store.set(clean);
          }
          // Indicators the charts already ask for but nobody has registered yet
          const waiting = ctx.cells().map((cell) => [cell, cell.st.inds.filter((x) => !ctx.indicators.has(x.n)).map((x) => x.n)]);
          const inner = Object.create(ctx, {
            ui: { value: Object.create(ui, { topButton: { value: (o = {}) => (button && !clicks.length && typeof o.onClick === 'function' ? (clicks.push(o.onClick), button) : ui.topButton(o)) } }) },
            expose: { value: (methods) => (methods && methods[def.name] && typeof methods[def.name] === 'object' ? void Object.assign(face, methods[def.name]) : ctx.expose(methods)) },
          });
          await mod.setup?.(inner);
          ready = true;
          for (const [cell, names] of waiting) if (ctx.cells().includes(cell) && names.some((n) => ctx.indicators.has(n))) ctx.applyIndicators(cell);
          return face;
        }));
      const button = def.button
        ? ui.topButton({ icon: ui.icon(def.button.icon || ''), title: ctx.T(def.button.title), priority: def.button.priority, side: def.button.side, onClick: (b, cell) => start().then(() => clicks.forEach((fn) => fn(b, cell)), () => (started = loading = null)) })
        : null;

      for (const name of def.methods || []) face[name] = (...args) => start().then(() => face[name](...args));
      face.load = () => start();
      ctx.expose({ [def.name]: face });
      for (const [event, then] of Object.entries(def.wake || {})) ctx.on(event, (...args) => (started ? undefined : void start().then(() => then?.(args), () => {})));
      const check = () => {
        if (!started && typeof def.eager === 'function' && def.eager(ctx.store.get())) start().catch(() => (started = loading = null));
      };
      // A shared chart (features/share.js) and a module that is not there yet. Being saved to the user's
      // layout, the chart brings the module's extras: the stand-in takes them into the slice (`accept`) —
      // otherwise a user who never opened the module would get the chart without them. And a link is not
      // made while the module is on its way: its 'share:payload' filter must be in place first.
      if (typeof def.accept === 'function') {
        ctx.filter('share:accept', (payload) => {
          const extra = payload?.x?.[def.name];
          if (ready || extra === undefined || extra === null) return undefined;
          const next = def.accept(ctx.store.get(), extra);
          if (next === undefined) return undefined;
          ctx.store.set(next);
          check();
          return undefined;
        });
      }
      ctx.filter('share:wait', (list) => (started && !ready ? [...(Array.isArray(list) ? list : []), started.then(() => {}, () => {})] : undefined));
      ctx.on('state:load', check);
      check();
      // Drawing tools of a pack (`tools`, drawPack below): on the left toolbar from the start; the
      // module comes when one is picked, when its group is opened or when a chart has such a drawing
      const fetchPack = () =>
        start().catch((e) => {
          started = loading = null;
          throw e;
        });
      for (const t of Array.isArray(def.tools) ? def.tools : []) ctx.tools.declare?.(t.group, { ...t, title: ctx.T(t.title), ...(t.sub ? { sub: ctx.T(t.sub) } : {}) }, fetchPack);
      // Tools that exist already whose template the module draws (`takes`, drawPack): they wait for it too
      for (const name of Array.isArray(def.takes) ? def.takes : []) ctx.tools.take?.(name, fetchPack);
      // Indicators the module registers (`indicators`): a chart that already has one of them — a saved
      // layout, a shared chart, a template — wakes the module, and the chart gets it as soon as it is set up
      const names = Array.isArray(def.indicators) ? def.indicators : [];
      if (names.length) {
        const want = (cell) => {
          if (!started && cell?.st?.inds?.some((x) => names.includes(x.n))) start().catch(() => (started = loading = null));
        };
        for (const event of ['cell:create', 'cell:indicators']) ctx.on(event, want);
        ctx.on('tab:change', () => ctx.cells().forEach(want));
      }
    },
  };
  if (Array.isArray(def.tools)) feature.tools = def.tools.map((t) => t.name);
  return feature;
}

/**
 * A pack of drawing tools loaded on demand (draw-packs.js; docs/FEATURES.md,
 * "A pack of drawing tools"). `def` is the pack's declaration — `name`,
 * `order`, `tools` ([{ group, sub?, name, title, icon, settings?, levels?,
 * anchor? }], `icon` — the inner markup of a 20×20 stroke icon, `title` — the
 * English phrase), `takes` (names of tools the terminal has already whose
 * template the module replaces), `strings` (translations of the titles and sections) — and
 * `load`, the import() of the module that registers the overlays and calls
 * ctx.tools.add for the same names. Returns a feature for the terminal's list.
 */
export function drawPack(def) {
  const tools = (Array.isArray(def?.tools) ? def.tools : []).filter((t) => t && typeof t.name === 'string' && typeof t.group === 'string');
  const icon = (inner) => `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${inner || ''}</svg>`;
  const feature = lazyFeature({
    name: def.name,
    order: def.order ?? 600,
    strings: { ru: {}, es: {}, fr: {}, ...(def.strings || {}) },
    load: def.load,
    tools: tools.map((t) => ({ ...t, icon: String(t.icon || '').startsWith('<svg') ? t.icon : icon(t.icon) })),
    takes: (Array.isArray(def?.takes) ? def.takes : []).filter((n) => typeof n === 'string'),
  });
  feature.pack = true;
  return feature;
}
