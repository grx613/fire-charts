// Fire Charts feature: a workspace across browser windows and monitors, and
// "one symbol on four intervals".
//
// "Open in a new window" (a top bar button) puts the active chart or the whole
// tab into a window of its own, which the user drags to another monitor (with
// the Window Management permission of the browser — on the next monitor at
// once). Windows of one user are linked by color groups: a window follows the
// symbol (and, if the group says so, the interval) opened in another window
// of its group; the drawings of a symbol are the same in all windows. How —
// ../windows-link.js, which this module loads on demand: when the menu is
// opened, or at once in a window and in a terminal that is in a group.
//
// The host gives:
//   providers: { window: (id) → address of the page that shows window `id` };
//   in that window — features: { windows: { child: id } }, `storage:
//   windowStorage(storageKey, id)` and a `sync` that does not save: a window
//   keeps its own state and never writes the state of the main terminal.
// A terminal without its own browser storage (a shared chart) and an embedded
// one do not take part.
//
// "One symbol on four intervals" (the layout menu, Alt+0 — event
// 'windows:station'): a new tab of four charts of the active symbol — week,
// day, 4 hours and the current interval (an hour when the current one is one
// of the three), linked by symbol through the layouts module.
//
// State: state.x.windows = { g: 1…5 (the color group), tf: 1 (the group links
// the interval too) }. Methods: chart.windows.open({ whole }), group(g,
// interval?), station(); open and group answer with a promise.
import strings from './windows.i18n.js';

/** Bounds: windows kept in the browser storage, the life of a forgotten one. */
export const WIN_RULES = { keep: 8, ttl: 30 * 86400_000, channel: 'fc-windows' };
/** Colors of the link groups, by number 1…5. */
export const GROUPS = { 1: '#e5484d', 2: '#30a46c', 3: '#3e63dd', 4: '#f76b15', 5: '#8e4ec6' };
export const WIN_ID_RE = /^[a-z0-9]{6,16}$/;
/** The intervals of the station besides the current one: week, day, 4 hours. */
export const STATION_TFS = ['1w', '1d', '4h'];

/** Normalizer of state.x.windows. */
export function normWindows(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const g = Number(raw.g);
  if (!Object.hasOwn(GROUPS, g)) return undefined;
  return raw.tf === 1 ? { g, tf: 1 } : { g };
}

/** The browser storage key of window `id`. */
export const winKey = (base, id) => `${base}-win-${id}`;

/**
 * The storage of window `id` for the host (`createFireChart({ storage })`):
 * its own record in the browser, never the state of the main window.
 */
export function windowStorage(base, id, store = globalThis.localStorage, now = () => Date.now()) {
  const key = winKey(base, id);
  return {
    load: () => {
      try {
        const rec = JSON.parse(store.getItem(key) || 'null');
        return rec && typeof rec === 'object' && rec.s && typeof rec.s === 'object' ? rec.s : null;
      } catch {
        return null;
      }
    },
    save: (state) => {
      try {
        store.setItem(key, JSON.stringify({ t: now(), s: state }));
      } catch {
        // the storage is full or closed: the window lives in memory until it is closed
      }
    },
  };
}

/** The four intervals of the station for the current one. */
export const stationTfs = (current) => [...STATION_TFS, STATION_TFS.includes(current) ? '1h' : current];

const ICON_WIN = '<rect x="2.500" y="5.500" width="11" height="10" rx="1.500"/><path d="M6.500 5.500V4a1.500 1.500 0 0 1 1.500-1.500h8A1.500 1.500 0 0 1 17.500 4v7a1.500 1.500 0 0 1-1.500 1.500h-2.500"/><path d="M11 9h-4.500M11 9v4.500"/>';
export const ICON_FOUR = '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/><path d="M5 7l1.500-2 1 1.200M13 7.500l1.500-2.500 1.500 2.500"/>';

const CSS = `
.fc-windows-badge { position: absolute; right: 3px; bottom: 3px; width: 7px; height: 7px; border-radius: 50%; pointer-events: none; }
.fc-windows-badge[hidden] { display: none; }
.fc-windows-station { width: 100%; }
.fc-windows-toast { position: absolute; left: 50%; bottom: 44px; transform: translateX(-50%); z-index: 30; max-width: min(420px, 92%); padding: 8px 12px; border-radius: var(--fc-radius, 6px); background: var(--fc-bg); color: var(--fc-text); border: 1px solid var(--fc-line); box-shadow: 0 4px 16px rgba(0,0,0,.2); font-size: 13px; }
.fc-windows-toast[hidden] { display: none; }
`;

export default {
  name: 'windows',
  order: 545,
  strings,
  css: CSS,
  state: { norm: (raw) => normWindows(raw) },
  setup(ctx) {
    const { T, ui, C } = ctx;
    const names = { 1: T('Red'), 2: T('Green'), 3: T('Blue'), 4: T('Orange'), 5: T('Purple') };
    const cfg = ctx.config || {};
    const child = typeof cfg.child === 'string' && WIN_ID_RE.test(cfg.child) ? cfg.child : '';
    const member = !ctx.opts?.embed && Boolean(ctx.storageKey || child);
    const canOpen = Boolean(ctx.provider('window') && ctx.storageKey && typeof globalThis.open === 'function');

    // A short message over the terminal: a blocked pop-up, no room for a tab
    let toast = null;
    let toastTimer = 0;
    const say = (text) => {
      if (!toast) {
        toast = ui.el('div', 'fc-windows-toast');
        toast.setAttribute('role', 'status');
        ctx.root.appendChild(toast);
      }
      toast.textContent = text;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toast.hidden = true), 6000);
    };
    ctx.on('destroy', () => clearTimeout(toastTimer));

    // ------------------------------------------------------------ "one symbol on four intervals"
    function station(cell = ctx.active()) {
      if (!cell) return false;
      const state = ctx.state;
      const charts = state.tabs.reduce((n, t) => n + t.cells.length, 0);
      if (state.tabs.length >= C.LIMITS.tabs || charts + 4 > C.LIMITS.charts || ctx.layouts.size('4') !== 4) {
        say(T('No room for another tab: close one'));
        return false;
      }
      // An interval the symbol cannot show gives way to the current one
      const tfs = stationTfs(cell.st.tf).map((tf) => (cell.info && ctx.intervals.planOf(tf, cell.info.tfs) === null ? cell.st.tf : tf));
      const src = JSON.parse(JSON.stringify(cell.st));
      const x = { ...(src.x || {}), layouts: { ...(src.x?.layouts || {}), sym: 1 } };
      delete x.layouts.tf;
      const cells = tfs.map((tf) => ctx.normCell({ ...src, tf, x })).filter(Boolean);
      if (cells.length !== 4) return false;
      const fresh = { id: C.newId(), layout: '4', cells, on: 3 };
      state.tabs.push(fresh);
      state.cur = fresh.id;
      ctx.save();
      ctx.rebuild();
      ctx.emit('windows:station', { done: true, ref: src.ref });
      return true;
    }
    ctx.on('windows:station', (ask) => {
      if (!ask?.done) station(ask?.cell || ctx.active());
    });
    ctx.on('popup', (name, box) => {
      if (name !== 'layout') return;
      const b = ui.btn('fc-mi fc-windows-station', `${ui.icon(ICON_FOUR)}<span>${ui.esc(T('One symbol on four intervals'))}</span>`, `${T('Week, day, 4 hours and the current interval, linked by symbol')} (Alt+0)`);
      b.addEventListener('click', () => {
        ui.closePop();
        station();
      });
      box.appendChild(b);
    });

    if (!member) {
      ctx.expose({ windows: { open: async () => null, group: async () => 0, station: () => station() } });
      return;
    }

    // ------------------------------------------------------------ the group and the button
    const slice = () => normWindows(ctx.store.get()) || null;
    const groupOf = () => slice()?.g || 0;
    const title = () => canOpen ? T('Open in a new window') : T('Link with other windows');
    let button = null;
    let badge = null;
    function markButton() {
      if (!button) return;
      const g = groupOf();
      if (!badge) {
        badge = ui.el('i', 'fc-windows-badge');
        button.style.position = 'relative';
        button.appendChild(badge);
      }
      badge.hidden = !g;
      if (g) badge.style.background = GROUPS[g];
      button.title = `${title()}${g ? ` — ${T('Link')}: ${names[g]}` : ''}`;
    }
    function setGroup(g, tf = slice()?.tf === 1) {
      ctx.store.set(Object.hasOwn(GROUPS, g) ? { g: Number(g), ...(tf ? { tf: 1 } : {}) } : undefined);
      markButton();
    }
    // The channel, the windows and the menu come on demand
    let link = null;
    const linked = () =>
      (link ||= import('../windows-link.js').then(
        (m) => m.startLink(ctx, { child, canOpen, say, station, slice, groupOf, setGroup, names, GROUPS, ICON_WIN, ICON_FOUR }),
        (e) => {
          link = null;
          throw e;
        },
      ));
    const report = (e) => ctx.opts?.onError?.(e, 'windows');
    button = ui.topButton({ icon: ui.icon(ICON_WIN), title: title(), priority: 32, onClick: (b) => linked().then((l) => l.menu(b), report) });
    markButton();
    ctx.on('state:load', () => {
      markButton();
      if (groupOf()) linked().catch(report);
    });
    // A window, and a terminal that has windows (it is in a group), listen to the others from the start
    if (child || groupOf()) linked().catch(report);

    ctx.expose({
      windows: {
        /** Open the active chart (or the whole tab) in a new window; resolves to its id, or null. */
        open: ({ whole = false } = {}) => linked().then((l) => l.open({ whole })),
        /** The color group of this window, 0 — none; with an argument — set it (`interval` — the group links the interval too). */
        group: (g, interval) => linked().then((l) => l.group(g, interval)),
        station: () => station(),
      },
    });
  },
};
