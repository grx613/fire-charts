// Fire Charts — windows of one user linked across monitors: the part of the
// windows module (features/windows.js) that loads on demand — when the menu
// of its button is opened, or at once in a window and in a terminal that is in
// a link group. Here: opening a window, the menu (the windows, the color
// groups, the permission to place windows on monitors) and the channel.
//
// A window gets its first state from the window it came from through the
// browser storage (`<storageKey>-win-<id>`, at most WIN_RULES.keep of them,
// forgotten ones are removed after WIN_RULES.ttl). Windows talk through
// BroadcastChannel('fc-windows'):
//   { t: 'sym', g, ref, tf? } — a symbol (and the interval) opened in group g;
//   { t: 'cfg', g, tf }       — the interval link of the group switched;
//   { t: 'draw', ref, list }  — the drawings of a symbol changed (ctx.setDrawings
//                               on the other side: a window takes only the
//                               symbols it shows, the main terminal — all);
//   { t: 'hello' } / { t: 'here', g } — who is there and in which group.
// Only a change made by the user in this window is passed on; what came from
// another window is not sent back.
import { WIN_RULES, GROUPS, winKey, normWindows } from './features/windows.js';
import strings from './windows-link.i18n.js';

const CSS = `
.fc-windows-menu { min-width: 250px; }
.fc-windows-groups { display: flex; gap: 6px; padding: 4px 10px 8px; align-items: center; flex-wrap: wrap; }
.fc-windows-dot { width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; padding: 0; cursor: pointer; background: var(--fc-bg); box-shadow: inset 0 0 0 1px var(--fc-line); }
.fc-windows-dot.on { border-color: var(--fc-text); }
.fc-windows-dot.fc-windows-none { display: grid; place-items: center; color: var(--fc-muted); font-size: 14px; line-height: 1; }
.fc-windows-note { padding: 2px 10px 8px; font-size: 12px; color: var(--fc-muted); max-width: 300px; }
`;

/** A new window id: letters and digits. */
export const newWinId = (rnd = Math.random) => Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rnd() * 36)]).join('');

/** The next free color group: one no other window uses, else the first. */
export const freeGroup = (taken) => Number(Object.keys(GROUPS).find((g) => !taken.has(Number(g)))) || 1;

/**
 * The first state of a new window: the whole state of the terminal it came
 * from (favourites, templates, the texts of formulas…) with one tab — the
 * given tab, or only its chart number `only` — and the drawings of its symbols.
 */
export function windowSeed(state, tab, only = null, group = null, now = Date.now()) {
  if (!state || !tab || !Array.isArray(tab.cells) || !tab.cells.length) return null;
  const one = Number.isInteger(only) && tab.cells[only];
  const cells = JSON.parse(JSON.stringify(one ? [tab.cells[only]] : tab.cells));
  const fresh = { id: 'w1', layout: one ? '1' : tab.layout, cells, on: one ? 0 : Math.min(tab.on || 0, cells.length - 1) };
  const draw = {};
  for (const c of cells) if (state.draw?.[c.ref]) draw[c.ref] = state.draw[c.ref];
  const x = { ...(state.x || {}) };
  if (group) x.windows = group;
  else delete x.windows;
  return { ...JSON.parse(JSON.stringify({ ...state, tabs: undefined, draw: undefined, x: undefined })), at: now, tabs: [fresh], cur: 'w1', draw: JSON.parse(JSON.stringify(draw)), x };
}

/** Window records to drop: older than the life, and all but the newest `keep`. */
export function staleWindows(records, keep = WIN_RULES.keep, ttl = WIN_RULES.ttl, now = Date.now()) {
  const live = records.filter((r) => Number.isFinite(r.t) && now - r.t <= ttl).sort((a, b) => b.t - a.t);
  const kept = new Set(live.slice(0, keep).map((r) => r.key));
  return records.filter((r) => !kept.has(r.key)).map((r) => r.key);
}

export function startLink(ctx, kit) {
  const { ui, C } = ctx;
  const { child, canOpen, say, station, slice, groupOf, setGroup, names, ICON_WIN, ICON_FOUR } = kit;
  if (typeof document !== 'undefined' && !document.getElementById('fc-css-windows-link')) {
    const st = document.createElement('style');
    st.id = 'fc-css-windows-link';
    if (ctx.opts?.nonce) st.nonce = ctx.opts.nonce;
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const over = ctx.opts?.strings || {};
  const T = (s) => over[s] ?? strings[ctx.lang]?.[s] ?? ctx.T(s);
  const base = ctx.storageKey || '';
  const opener = ctx.provider('window');
  const me = newWinId();
  // The groups other windows use, heard on the channel
  const heard = new Map();

  // ------------------------------------------------------------ the channel
  let channel = null;
  try {
    if (typeof BroadcastChannel === 'function') channel = new BroadcastChannel(WIN_RULES.channel);
  } catch {
    channel = null;
  }
  const post = (msg) => {
    try {
      channel?.postMessage({ ...msg, from: me });
    } catch {
      // the other windows are gone
    }
  };
  // What the charts last showed: a change by the user is passed on, one that came from another window is not
  const seen = new WeakMap();
  const remember = () => ctx.cells().forEach((c) => seen.set(c, { ref: c.st.ref, tf: c.st.tf }));
  remember();
  let applying = false;
  const offs = [];
  offs.push(ctx.on('cell:load', (cell) => {
    const was = seen.get(cell);
    seen.set(cell, { ref: cell.st.ref, tf: cell.st.tf });
    const g = groupOf();
    if (applying || !was || !g || cell !== ctx.active()) return;
    if (was.ref === cell.st.ref && was.tf === cell.st.tf) return;
    post({ t: 'sym', g, ref: cell.st.ref, ...(slice()?.tf === 1 ? { tf: cell.st.tf } : {}) });
  }));
  let drawingRemote = false;
  offs.push(ctx.on('drawings', (ref, { next }) => {
    if (!drawingRemote) post({ t: 'draw', ref, list: next });
  }));
  function onMessage(ev) {
    const m = ev?.data;
    if (!m || typeof m !== 'object' || m.from === me) return;
    if (Object.hasOwn(GROUPS, m.g)) heard.set(m.from, m.g);
    if (m.t === 'sym' && m.g === groupOf() && C.okRef(m.ref)) {
      const cell = ctx.active();
      if (!cell) return;
      applying = true;
      try {
        if (cell.st.ref !== m.ref) ctx.setSymbol(cell, m.ref);
        if (typeof m.tf === 'string' && slice()?.tf === 1 && cell.st.tf !== m.tf && ctx.intervals.okTf(m.tf)) ctx.setInterval(cell, m.tf);
      } finally {
        applying = false;
      }
      // The charts now show what came: their next load by the user is a change again
      remember();
    } else if (m.t === 'cfg' && m.g === groupOf()) {
      setGroup(m.g, m.tf === 1);
    } else if (m.t === 'draw' && C.okRef(m.ref) && Array.isArray(m.list) && m.list.length <= C.LIMITS.drawPer) {
      // A window keeps only the symbols it shows; the main terminal keeps every symbol the user drew on
      const mine = ctx.state.draw?.[m.ref] || ctx.state.tabs.some((t) => t.cells.some((c) => c.ref === m.ref));
      if (child && !mine) return;
      drawingRemote = true;
      try {
        ctx.setDrawings?.(m.ref, m.list);
      } finally {
        drawingRemote = false;
      }
    } else if (m.t === 'hello' && groupOf()) post({ t: 'here', g: groupOf() });
  }
  channel?.addEventListener('message', onMessage);
  post({ t: 'hello', ...(groupOf() ? { g: groupOf() } : {}) });
  offs.push(ctx.on('destroy', () => {
    try {
      channel?.close();
    } catch {
      // already closed
    }
    channel = null;
  }));

  // ------------------------------------------------------------ opening a window
  // Monitors: with the permission of the browser a window opens on the next monitor and fills it
  let screens = null;
  const screensAsk = async () => {
    try {
      screens = await globalThis.getScreenDetails();
    } catch {
      screens = null;
      say(T('The browser did not allow placing windows on monitors'));
    }
  };
  let opened = 0;
  function featuresFor() {
    const list = screens?.screens || [];
    if (list.length > 1) {
      const others = list.filter((s) => s !== screens.currentScreen);
      const s = others[opened % others.length] || list[0];
      return `popup,left=${s.availLeft},top=${s.availTop},width=${s.availWidth},height=${s.availHeight}`;
    }
    const w = Math.round(Math.max(640, (globalThis.innerWidth || 1200) * 0.8));
    const h = Math.round(Math.max(420, (globalThis.innerHeight || 800) * 0.8));
    return `popup,width=${w},height=${h}`;
  }
  function pruneStore(store) {
    try {
      const records = [];
      for (let i = 0; i < (store.length || 0); i++) {
        const key = store.key(i);
        if (!key || !key.startsWith(`${base}-win-`)) continue;
        let t = 0;
        try {
          t = Number(JSON.parse(store.getItem(key) || 'null')?.t) || 0;
        } catch {
          t = 0;
        }
        records.push({ key, t });
      }
      for (const key of staleWindows(records, WIN_RULES.keep - 1)) store.removeItem(key);
    } catch {
      // nothing to clean
    }
  }
  function open({ whole = false } = {}) {
    if (!canOpen) return null;
    const tab = ctx.tab();
    const cell = ctx.active();
    if (!tab || !cell) return null;
    // A new window joins the group of this one; a window without a group gets the first free color
    if (!groupOf()) setGroup(freeGroup(new Set(heard.values())));
    const id = newWinId();
    const seed = windowSeed(ctx.state, tab, whole ? null : Number.isInteger(cell.i) ? cell.i : 0, slice());
    if (!seed) return null;
    const store = globalThis.localStorage;
    try {
      pruneStore(store);
      store.setItem(winKey(base, id), JSON.stringify({ t: Date.now(), s: seed }));
    } catch {
      say(T('The browser storage is full: the window could not be opened'));
      return null;
    }
    let url = '';
    try {
      url = String(opener(id) || '');
    } catch {
      url = '';
    }
    if (!url) return null;
    const w = globalThis.open(url, `fc-win-${id}`, featuresFor());
    if (!w) {
      say(T('The browser blocked the new window: allow pop-ups for this site'));
      return null;
    }
    opened++;
    return id;
  }

  // ------------------------------------------------------------ the menu
  function fill(box) {
    box.classList.add('fc-windows-menu');
    const item = (icon, text, fn) => {
      const b = ui.btn('fc-mi', `${ui.icon(icon)}<span>${ui.esc(text)}</span>`);
      b.addEventListener('click', () => {
        ui.closePop();
        fn();
      });
      box.appendChild(b);
    };
    if (canOpen) {
      item(ICON_WIN, T('This chart in a new window'), () => open({ whole: false }));
      if (ctx.cells().length > 1) item(ICON_WIN, T('The whole tab in a new window'), () => open({ whole: true }));
      item(ICON_FOUR, ctx.T('One symbol on four intervals'), () => station());
      if (typeof globalThis.getScreenDetails === 'function' && globalThis.screen?.isExtended && !screens) item('<rect x="2" y="4" width="9" height="7" rx="1"/><rect x="11" y="7" width="7" height="6" rx="1"/><path d="M6.500 11v3M4.500 14h4"/>', T('Place new windows on other monitors'), screensAsk);
    }
    box.appendChild(ui.el('div', 'fc-hint', ui.esc(ctx.T('Link with other windows'))));
    const dots = ui.el('div', 'fc-windows-groups');
    const g = groupOf();
    const none = ui.btn(`fc-windows-dot fc-windows-none${g ? '' : ' on'}`, '×', T('Not linked'));
    none.addEventListener('click', () => {
      setGroup(0);
      refill(box);
    });
    dots.appendChild(none);
    for (const [k, color] of Object.entries(GROUPS)) {
      const d = ui.btn(`fc-windows-dot${Number(k) === g ? ' on' : ''}`, '', `${ctx.T('Link')}: ${names[k]}`);
      d.style.background = color;
      d.addEventListener('click', () => {
        setGroup(Number(k));
        refill(box);
      });
      dots.appendChild(d);
    }
    box.appendChild(dots);
    if (g) {
      const on = slice()?.tf === 1;
      const tf = ui.btn(`fc-mi${on ? ' on' : ''}`, `<i class="fc-layouts-box"></i><span>${ui.esc(T('And the interval'))}</span>`);
      tf.setAttribute('role', 'menuitemcheckbox');
      tf.setAttribute('aria-checked', String(on));
      tf.addEventListener('click', () => {
        group(g, !on);
        refill(box);
      });
      box.appendChild(tf);
    }
    box.appendChild(ui.el('div', 'fc-windows-note', ui.esc(T('Windows of one color show the same symbol: open a symbol in one — the others follow. Drawings are the same in all windows.'))));
  }
  const refill = (box) => {
    box.textContent = '';
    fill(box);
  };
  function group(g, interval) {
    if (g !== undefined) {
      setGroup(Number(g), interval === undefined ? slice()?.tf === 1 : Boolean(interval));
      if (interval !== undefined && groupOf()) post({ t: 'cfg', g: groupOf(), tf: interval ? 1 : 0 });
    }
    return normWindows(ctx.store.get())?.g || 0;
  }

  return {
    open,
    group,
    menu: (anchor) => ui.openPop(anchor, 'fc-menu', fill),
    stop: () => offs.forEach((off) => off?.()),
  };
}
