// Fire Charts — the order of the tabs by dragging their labels.
// A mouse (or a pen) drags a tab once it has moved a few pixels with the button
// held: a click still switches the tab and a double click still renames it.
// A finger has to hold the tab first (TAB_DRAG.hold): a quick swipe keeps
// scrolling the strip of tabs. While a tab is dragged, a line on the side of
// the neighbouring tab shows where it will go, the strip scrolls by itself near
// its edges, Esc puts everything back. The order is the order of `state.tabs`:
// it is kept by the state normalizer as it is, nothing else is stored.
// The tab bar is drawn by the core again on many occasions — the listeners sit
// on the bar itself (it stays), not on the tabs.

import strings from './tab-drag.i18n.js';

export const TAB_DRAG = {
  move: 6, // px a mouse moves before the drag starts (less — a click)
  hold: 400, // ms a finger holds a tab before it can be dragged
  slop: 8, // px a finger may wander while holding; more — it scrolls the strip
  edge: 32, // px from an edge of the strip where it scrolls by itself
  step: 10, // px of that scroll per frame
};

/**
 * The place a dragged item goes to: an index between items, 0…n.
 * `mids` — the middles of the items along the strip, in their order.
 */
export function insertSlot(mids, x) {
  if (!Number.isFinite(x)) return null;
  const i = mids.findIndex((m) => x < m);
  return i < 0 ? mids.length : i;
}

/**
 * The array with item `from` moved to the place `slot` (an index between items
 * of the array as it is now, 0…n). A new array; the same one when nothing moves.
 */
export function moveToSlot(list, from, slot) {
  const n = Array.isArray(list) ? list.length : 0;
  if (!Number.isInteger(from) || !Number.isInteger(slot) || from < 0 || from >= n || slot < 0 || slot > n) return list;
  const to = slot > from ? slot - 1 : slot;
  if (to === from) return list;
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

const has = (node, cls) => Boolean(node?.classList?.contains(cls));
// The tab element the event started in (closest() by hand: the bar is plain markup of the core)
const tabOf = (node, bar) => {
  for (let x = node; x && x !== bar; x = x.parentNode) {
    if (has(x, 'fc-tab-x')) return null;
    if (has(x, 'fc-tab')) return x;
  }
  return null;
};

const CSS = `
.fc-tablist .fc-tab { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.fc-tablist.fc-tab-dragging, .fc-tablist.fc-tab-dragging * { cursor: grabbing; }
.fc-tab.fc-tab-held { background: color-mix(in srgb, var(--fc-accent) 16%, transparent); }
.fc-tab.fc-tab-drag { opacity: .45; }
.fc-tab.fc-tab-before { box-shadow: inset 3px 0 0 var(--fc-accent); }
.fc-tab.fc-tab-after { box-shadow: inset -3px 0 0 var(--fc-accent); }
`;

export default {
  name: 'tab-drag',
  order: 560,
  strings,
  css: CSS,
  setup(ctx) {
    const bar = ctx.root?.querySelector?.('.fc-tabs');
    if (!bar || ctx.opts?.embed) return;
    const doc = typeof document !== 'undefined' ? document : null;
    const frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    const hint = ctx.T('Drag to change the order of the tabs');

    // A press on a tab: { tab, list, from, x0, y0, x, touch, on (dragging), timer, slot }
    let press = null;
    // A click right after a drop is the end of the drag, not a click on the tab
    let swallowUntil = 0;

    const tabsOf = (list) => [...list.children].filter((c) => has(c, 'fc-tab'));
    const marks = (list) => tabsOf(list).forEach((t) => t.classList.remove('fc-tab-before', 'fc-tab-after'));

    function slotNow() {
      const tabs = tabsOf(press.list);
      const mids = tabs.map((t) => {
        const r = t.getBoundingClientRect();
        return r.left + r.width / 2;
      });
      return insertSlot(mids, press.x);
    }
    // The line where the tab goes: on the left of the tab after the place, on the right of the last one
    function showSlot() {
      const tabs = tabsOf(press.list);
      marks(press.list);
      const slot = slotNow();
      press.slot = slot;
      if (slot === null || slot === press.from || slot === press.from + 1) return;
      if (slot < tabs.length) tabs[slot].classList.add('fc-tab-before');
      else tabs[tabs.length - 1]?.classList.add('fc-tab-after');
    }
    function scrollEdge() {
      if (!press?.on) return;
      const r = press.list.getBoundingClientRect();
      const dir = press.x < r.left + TAB_DRAG.edge ? -1 : press.x > r.right - TAB_DRAG.edge ? 1 : 0;
      if (dir && press.list.scrollWidth > press.list.clientWidth) {
        press.list.scrollLeft = (press.list.scrollLeft || 0) + dir * TAB_DRAG.step;
        showSlot();
      }
      frame(scrollEdge);
    }
    function start() {
      if (!press || press.on) return;
      clearTimeout(press.timer);
      // The strip was drawn again while the finger waited (a name resolved): that tab is gone
      if (press.tab.parentNode !== press.list || press.list.parentNode !== bar) return stop();
      press.on = true;
      press.tab.classList.remove('fc-tab-held');
      press.tab.classList.add('fc-tab-drag');
      press.list.classList.add('fc-tab-dragging');
      showSlot();
      frame(scrollEdge);
    }
    function stop(drop = false) {
      const p = press;
      press = null;
      if (!p) return;
      clearTimeout(p.timer);
      doc?.removeEventListener('pointermove', onMove);
      doc?.removeEventListener('pointerup', onUp);
      doc?.removeEventListener('pointercancel', onCancel);
      doc?.removeEventListener('keydown', onKey, true);
      p.tab.classList.remove('fc-tab-held', 'fc-tab-drag');
      p.list.classList.remove('fc-tab-dragging');
      marks(p.list);
      if (!p.on) return;
      swallowUntil = Date.now() + 500;
      if (!drop) return;
      const tabs = tabsOf(p.list);
      const state = ctx.state;
      // The strip is the tabs of the state in their order; anything else — a strip drawn anew meanwhile
      if (p.list.parentNode !== bar || tabs.length !== state.tabs.length || tabs[p.from] !== p.tab) return;
      const next = moveToSlot(state.tabs, p.from, p.slot);
      if (next === state.tabs) return;
      // The elements move with the tabs: their handlers know their tab, not its place —
      // no need to build the strip and the charts again
      state.tabs.splice(0, state.tabs.length, ...next);
      const order = moveToSlot(tabs, p.from, p.slot);
      const after = tabs[tabs.length - 1].nextSibling ?? null;
      for (const t of order) p.list.insertBefore(t, after);
      ctx.save();
      ctx.emit('tab-drag:move', { tab: next[order.indexOf(p.tab)], index: order.indexOf(p.tab) });
    }
    function onMove(e) {
      if (!press || e.pointerId !== press.id) return;
      press.x = e.clientX;
      if (press.on) {
        showSlot();
        return;
      }
      const dx = e.clientX - press.x0;
      const dy = e.clientY - press.y0;
      const far = Math.hypot(dx, dy);
      if (press.touch) {
        if (far > TAB_DRAG.slop) stop();
      } else if (far >= TAB_DRAG.move) start();
    }
    const onUp = (e) => {
      if (press && e.pointerId === press.id) stop(true);
    };
    const onCancel = (e) => {
      if (press && e.pointerId === press.id) stop();
    };
    const onKey = (e) => {
      if (e.key !== 'Escape' || !press) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      stop();
    };

    bar.addEventListener('pointerdown', (e) => {
      // A drop over another tab sends no click, so the window would eat the next real one: a new press closes it
      swallowUntil = 0;
      if (press || (e.button !== undefined && e.button !== 0) || e.isPrimary === false) return;
      const tab = tabOf(e.target, bar);
      const list = tab?.parentNode;
      if (!tab || !list) return;
      const from = tabsOf(list).indexOf(tab);
      if (from < 0 || tabsOf(list).length < 2) return;
      const touch = e.pointerType === 'touch';
      press = { tab, list, from, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, touch, on: false, slot: null, timer: 0 };
      if (touch) {
        press.timer = setTimeout(start, TAB_DRAG.hold);
        tab.classList.add('fc-tab-held');
      }
      doc?.addEventListener('pointermove', onMove);
      doc?.addEventListener('pointerup', onUp);
      doc?.addEventListener('pointercancel', onCancel);
      doc?.addEventListener('keydown', onKey, true);
    });
    // A finger that holds a tab moves it, not the strip: the browser scrolls unless the move is cancelled
    bar.addEventListener('touchmove', (e) => {
      if (press?.on) e.preventDefault();
    }, { passive: false });
    // A long press on a phone opens the menu of the browser (copy, select) — not on a tab
    bar.addEventListener('contextmenu', (e) => {
      if (press?.touch || (!press && Date.now() < swallowUntil)) e.preventDefault();
    });
    bar.addEventListener('click', (e) => {
      if (Date.now() >= swallowUntil || !tabOf(e.target, bar)) return;
      swallowUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    // The hint on the name of a tab: set when the pointer comes over it (the strip is drawn anew often)
    bar.addEventListener('pointerover', (e) => {
      const tab = tabOf(e.target, bar);
      const name = tab?.children?.[0];
      if (name && has(name, 'fc-tab-n') && !name.title) name.title = hint;
    });
    ctx.on('destroy', () => stop());
  },
};
