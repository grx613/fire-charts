// Fire Charts — a click on a line of an indicator picks the indicator. The line gets
// small marks along it and a little menu stands next to the pointer: "Settings",
// "Hide", "Remove"; a double click on a line opens its settings window at once
// (ctx.indicators.settings — the same window as the gear of its legend). Works with
// a mouse and a finger, over the price and in a pane of the indicator's own, and
// when the legends are folded: the line itself is what is clicked.
//
// The click belongs to others first: a drawing tool in work, a drawing under the
// pointer (the engine selects it on the press — the drawing wins), a button of a
// legend, a horizontal line of a module (an alert, an order), the axes. The double
// click of a line is ours, not the unfolding of the pane (features/maximize.js asks
// the filter 'maximize:skip').
//
// Which line is under the pointer is plain geometry (pickLine): the points of every
// line of the pane at the candles around the pointer, in pixels of the engine
// (convertToPixel), and the distance from the pointer to the segments between them —
// a column of a histogram is hit inside it, a dot near it. Nothing is kept in the
// state: a selection is a view of the moment.
import strings from './pick.i18n.js';

export const PICK_RULES = Object.freeze({
  mouse: 6, // px from a line a mouse picks it
  touch: 14, // … a finger
  move: 8, // px a press may move and still be a click
  hold: 450, // ms: a longer touch is the crosshair of a long press, not a tap
  gap: 350, // ms between the two clicks of a double click
  quiet: 700, // ms after a button of a legend, during which a click is not ours
  marks: 44, // px between the marks along a picked line
  near: 6, // px from a horizontal line of a module (an alert) — its click
});

/** Distance from the point (px, py) to the segment a–b ({ x, y } each). */
export function segDist(px, py, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const k = len ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len)) : 0;
  return Math.hypot(px - (a.x + k * dx), py - (a.y + k * dy));
}

/**
 * The line nearest to the point (x, y) within `tol` px. `lines` — [{ id, kind, pts, base?, half? }]:
 * `kind` 'line' (`pts` — its points at the candles around the pointer, in order; a gap — a point
 * that is null), 'bar' (a column from `base` px to each point, `half` px to each side) or
 * 'circle' (dots at `pts`). Returns { id, d } or null.
 */
export function pickLine(lines, x, y, tol) {
  let best = null;
  for (const l of Array.isArray(lines) ? lines : []) {
    const pts = Array.isArray(l?.pts) ? l.pts : [];
    let d = Infinity;
    if (l.kind === 'bar') {
      const half = Math.max(2, Number(l.half) || 3);
      for (const p of pts) {
        if (!p || !Number.isFinite(l.base) || Math.abs(x - p.x) > half + tol / 2) continue;
        const lo = Math.min(l.base, p.y) - tol / 2;
        const hi = Math.max(l.base, p.y) + tol / 2;
        // A column of a few pixels is hard to hit: its top counts as a point too
        if (y >= lo && y <= hi) d = Math.min(d, Math.abs(x - p.x) > half ? Math.abs(x - p.x) - half : 0);
      }
    } else if (l.kind === 'circle') {
      for (const p of pts) if (p) d = Math.min(d, Math.hypot(x - p.x, y - p.y));
    } else {
      for (let k = 1; k < pts.length; k++) if (pts[k - 1] && pts[k]) d = Math.min(d, segDist(x, y, pts[k - 1], pts[k]));
      // A line of one point (the first candle of its series): the point itself
      if (!Number.isFinite(d)) for (const p of pts) if (p) d = Math.min(d, Math.hypot(x - p.x, y - p.y));
    }
    if (d <= tol && (!best || d < best.d)) best = { id: l.id, d };
  }
  return best;
}

/** The pane under `y` px from the top of the chart: [{ id, top, height }] → its id or null. */
export function paneUnder(panes, y) {
  for (const p of Array.isArray(panes) ? panes : []) if (p && y >= p.top && y < p.top + p.height) return p.id;
  return null;
}

const KINDS = new Set(['line', 'bar', 'circle']);

export default {
  name: 'pick',
  order: 535,
  strings,
  css: `
.fc-pick-layer { position: absolute; z-index: 3; pointer-events: none; overflow: hidden; }
.fc-pick-layer svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.fc-pick-layer circle { fill: var(--fc-bg); stroke: var(--fc-accent); stroke-width: 1.5; }
.fc-pick { position: absolute; z-index: 30; display: flex; align-items: center; gap: 2px; max-width: calc(100% - 8px); padding: 2px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: var(--fc-bg); box-shadow: 0 6px 18px rgba(0, 0, 0, .3); font-size: 12px; white-space: nowrap; }
.fc-pick > b { min-width: 0; max-width: 140px; overflow: hidden; padding: 0 6px; text-overflow: ellipsis; font-weight: 600; }
.fc-pick > button { display: inline-flex; align-items: center; gap: 4px; min-height: 30px; padding: 2px 8px; border: 0; border-radius: var(--fc-radius); background: none; }
.fc-pick > button:hover { background: color-mix(in srgb, var(--fc-text) 8%, transparent); }
.fc-pick > button svg { width: 16px; height: 16px; flex: none; }
.fc-pick > .fc-pick-del:hover { color: var(--fc-down); }
@media (pointer: coarse) { .fc-pick > button { min-height: 38px; padding: 2px 10px; } }
@media (max-width: 480px) { .fc-pick > button > span { display: none; } }
`,
  setup(ctx) {
    const { ui, T } = ctx;
    // What is picked now: { cell, x (its item in cell.st.inds), layer, menu }
    let sel = null;
    const feature = new WeakMap(); // cell → when a button of a legend was pressed last
    const lastClick = new WeakMap(); // cell → { t, x } of the last click on a line
    const paneOf = (x) => (x.main ? 'candle_pane' : `sub_${x.n}`);
    const panesOf = (cell) => {
      const out = [];
      for (const id of ['candle_pane', ...cell.st.inds.filter((x) => !x.main).map(paneOf)]) {
        const s = cell.chart.getSize?.(id);
        if (s && Number.isFinite(s.top) && s.height > 0) out.push({ id, top: s.top, height: s.height });
      }
      return out;
    };
    const indOf = (cell, x) => [].concat(cell.chart.getIndicators?.({ paneId: paneOf(x), name: x.n }) || [])[0] || null;
    const figuresOf = (ind) => (Array.isArray(ind?.figures) ? ind.figures : []).filter((f) => f && typeof f.key === 'string' && KINDS.has(f.type));
    const px = (cell, paneId, points) => {
      try {
        return [].concat(cell.chart.convertToPixel?.(points, { paneId, absolute: true }) || []);
      } catch {
        return [];
      }
    };
    // The lines of every shown indicator of a pane at the candles around `x`
    function linesAt(cell, paneId, x, y) {
      let at = null;
      try {
        at = [].concat(cell.chart.convertFromPixel?.([{ x, y }], { paneId, absolute: true }) || [])[0];
      } catch {
        at = null;
      }
      const i = Math.round(Number(at?.dataIndex));
      if (!Number.isFinite(i)) return [];
      const space = cell.chart.getBarSpace?.();
      const half = Math.max(2, ((typeof space === 'object' ? space?.bar : space) || 6) / 2);
      const out = [];
      for (const item of cell.st.inds) {
        if (item.h === 1 || paneOf(item) !== paneId) continue;
        const ind = indOf(cell, item);
        const result = Array.isArray(ind?.result) ? ind.result : [];
        if (ind?.visible === false || !result.length) continue;
        for (const f of figuresOf(ind)) {
          const idx = [i - 1, i, i + 1].filter((k) => k >= 0 && k < result.length);
          const vals = idx.map((k) => result[k]?.[f.key]);
          const want = idx.map((k, n) => (Number.isFinite(vals[n]) ? { dataIndex: k, value: vals[n] } : null));
          const got = px(cell, paneId, want.filter(Boolean));
          let g = 0;
          const pts = want.map((w) => (w ? got[g++] || null : null)).map((p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null));
          const line = { id: item, kind: f.type, pts };
          if (f.type === 'bar') {
            line.base = px(cell, paneId, [{ dataIndex: i, value: Number.isFinite(f.baseValue) ? f.baseValue : 0 }])[0]?.y;
            line.half = half;
          }
          out.push(line);
        }
      }
      return out;
    }
    // A horizontal line of a module (an alert, an order) right under the pointer: its click
    const nearModuleLine = (cell, y) => {
      for (const o of [].concat(cell.chart.getOverlays?.() || [])) {
        if (o?.groupId === 'draw' || o?.groupId === 'fc-values' || o?.name === 'fcIndValues' || !Array.isArray(o?.points) || o.points.length !== 1) continue;
        const p = o.points[0];
        if (!Number.isFinite(p?.value) || Number.isFinite(p?.timestamp)) continue;
        const at = px(cell, o.paneId || 'candle_pane', [{ value: p.value }])[0];
        if (Number.isFinite(at?.y) && Math.abs(at.y - y) <= PICK_RULES.near) return true;
      }
      return false;
    };
    /** The item of cell.st.inds whose line is at (x, y) px of the chart, or null. */
    function hit(cell, x, y, tol) {
      const main = cell.chart.getSize?.('candle_pane', 'main');
      if (main && Number.isFinite(main.width) && x > (main.left || 0) + main.width) return null;
      const paneId = paneUnder(panesOf(cell), y);
      if (!paneId) return null;
      return pickLine(linesAt(cell, paneId, x, y), x, y, tol)?.id || null;
    }

    // ---------------------------------------------------------------- the picked line
    const holderOffset = (cell) => {
      const a = cell.holder.getBoundingClientRect?.();
      const b = cell.box.getBoundingClientRect?.();
      return a && b ? { left: a.left - b.left, top: a.top - b.top, width: a.width, height: a.height } : { left: 0, top: 0, width: 0, height: 0 };
    };
    function marks() {
      if (!sel) return;
      const { cell, x, layer } = sel;
      const ind = indOf(cell, x);
      const result = Array.isArray(ind?.result) ? ind.result : [];
      const off = holderOffset(cell);
      Object.assign(layer.style, { left: `${off.left}px`, top: `${off.top}px`, width: `${off.width}px`, height: `${off.height}px` });
      const range = cell.chart.getVisibleRange?.() || { from: 0, to: result.length };
      const from = Math.max(0, Math.floor(range.from ?? 0));
      const to = Math.min(result.length, Math.ceil(range.to ?? result.length));
      const room = cell.chart.getSize?.('candle_pane', 'main')?.width || off.width || 600;
      const step = Math.max(1, Math.round(((to - from) * PICK_RULES.marks) / Math.max(1, room)));
      const pane = paneOf(x);
      const want = [];
      for (const f of figuresOf(ind)) for (let k = from; k < to; k += step) if (Number.isFinite(result[k]?.[f.key])) want.push({ dataIndex: k, value: result[k][f.key] });
      const dots = px(cell, pane, want.slice(0, 600))
        .filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
        .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.500"/>`)
        .join('');
      layer.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${dots}</svg>`;
    }
    let frame = 0;
    const redraw = () => {
      if (!sel || frame) return;
      const raf = globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
      frame = raf(() => {
        frame = 0;
        marks();
      });
    };
    function drop() {
      if (!sel) return;
      sel.layer.remove();
      sel.menu.remove();
      sel = null;
    }
    const icon = {
      gear: ui.icons.gear || ui.icon('<circle cx="10" cy="10" r="2.500"/>'),
      hide: ui.icons.hide,
      trash: ui.icons.trash,
    };
    function pick(cell, x, at) {
      drop();
      const layer = ui.el('div', 'fc-pick-layer');
      const menu = ui.el('div', 'fc-pick');
      menu.setAttribute('role', 'toolbar');
      const name = ui.el('b');
      const title = ctx.indicators.label?.(x.n) || x.n;
      name.textContent = title;
      name.title = ctx.indicators.title?.(x.n) || title;
      const act = (cls, svg, label, fn) => {
        const b = ui.btn(cls, `${svg}<span>${ui.esc(label)}</span>`, label);
        b.addEventListener('click', (e) => {
          e.stopPropagation?.();
          const it = sel?.x;
          const c = sel?.cell;
          drop();
          if (!c) return;
          // The next click on the line is a new one, not the second of a double click
          lastClick.delete(c);
          if (it && c.st.inds.includes(it)) fn(c, it);
        });
        return b;
      };
      menu.setAttribute('aria-label', `${T('Indicator')}: ${title}`);
      // Other modules add actions on this indicator: the filter 'pick:actions' (value [], the chart, the
      // item of cell.st.inds) → [{ icon, title, on?, onClick(cell, item) }], up to two (the signals module)
      const more = [].concat(ctx.pipe('pick:actions', [], cell, x) || [])
        .filter((a) => a && typeof a.title === 'string' && typeof a.onClick === 'function')
        .slice(0, 2)
        .map((a) => {
          const b = act(`fc-pick-x${a.on ? ' on' : ''}`, typeof a.icon === 'string' ? a.icon : '', a.title, a.onClick);
          if (a.on !== undefined) b.setAttribute('aria-pressed', String(Boolean(a.on)));
          return b;
        });
      menu.append(
        name,
        act('fc-pick-set', icon.gear, T('Settings'), (c, it) => ctx.indicators.settings(c, it)),
        ...more,
        act('fc-pick-hide', icon.hide, T('Hide'), (c, it) => ctx.indicators.hide(c, it, true)),
        act('fc-pick-del', icon.trash, T('Remove'), (c, it) => ctx.indicators.remove(c, it))
      );
      // A press on the menu is not a press on the chart
      menu.addEventListener('pointerdown', (e) => e.stopPropagation?.());
      cell.box.append(layer, menu);
      sel = { cell, x, layer, menu };
      // Next to the pointer, above it (so that the second click of a double click lands on the chart), inside the chart
      const off = holderOffset(cell);
      const mw = menu.offsetWidth || 240;
      const mh = menu.offsetHeight || 36;
      const bw = cell.box.clientWidth || off.width;
      let left = off.left + at.x + 12;
      if (left + mw > bw - 4) left = Math.max(4, off.left + at.x - 12 - mw);
      let top = off.top + at.y - mh - 14;
      if (top < off.top + 4) top = off.top + at.y + 18;
      Object.assign(menu.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
      marks();
    }

    // ---------------------------------------------------------------- clicks
    const attach = (cell) => {
      for (const action of ['onIndicatorTooltipFeatureClick', 'onCandleTooltipFeatureClick']) cell.chart.subscribeAction?.(action, () => feature.set(cell, Date.now()));
      for (const action of ['onVisibleRangeChange', 'onScroll', 'onZoom']) cell.chart.subscribeAction?.(action, () => sel?.cell === cell && redraw());
      let down = null;
      const place = (e) => {
        const r = cell.holder.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      cell.holder.addEventListener('pointerdown', (e) => {
        if (e.button || e.isPrimary === false) {
          down = null;
          return;
        }
        down = { ...place(e), t: Date.now(), touch: e.pointerType === 'touch', busy: Boolean(cell.tool) };
      });
      cell.holder.addEventListener('pointerup', (e) => {
        const d = down;
        down = null;
        if (!d || e.button) return;
        const at = place(e);
        if (d.busy || Math.hypot(at.x - d.x, at.y - d.y) > PICK_RULES.move || (d.touch && Date.now() - d.t > PICK_RULES.hold)) return;
        // After the engine: it selects a drawing under the pointer on its own press and release
        setTimeout(() => {
          if (!ctx.cells().includes(cell)) return;
          if (cell.tool || cell.selected || Date.now() - (feature.get(cell) || 0) < PICK_RULES.quiet || nearModuleLine(cell, at.y)) {
            if (sel?.cell === cell) drop();
            return;
          }
          const x = hit(cell, at.x, at.y, d.touch ? PICK_RULES.touch : PICK_RULES.mouse);
          if (!x) {
            if (sel?.cell === cell) drop();
            lastClick.delete(cell);
            return;
          }
          const prev = lastClick.get(cell);
          const now = { t: Date.now(), x };
          if (prev && prev.x === x && now.t - prev.t <= PICK_RULES.gap) {
            lastClick.delete(cell);
            drop();
            ctx.indicators.settings(cell, x);
            return;
          }
          lastClick.set(cell, now);
          pick(cell, x, at);
        }, 0);
      });
    };
    ctx.on('cell:create', attach);
    // Set up late (lazy.js, after the first chart has its candles): the charts there are now
    ctx.cells().forEach(attach);
    // A double click on a line is ours: the pane does not unfold (features/maximize.js)
    ctx.filter('maximize:skip', (skip, cell, at) => (skip || !cell || !at ? skip : Boolean(hit(cell, at.x, at.y, at.touch ? PICK_RULES.touch : PICK_RULES.mouse))));
    // The picked indicator is gone, hidden or made anew; another tab — the selection ends
    ctx.on('cell:indicators', (cell) => {
      if (sel?.cell !== cell) return;
      if (!cell.st.inds.includes(sel.x) || sel.x.h === 1) drop();
      else redraw();
    });
    ctx.on('cell:data', (cell) => sel?.cell === cell && redraw());
    ctx.on('resize', redraw);
    ctx.on('tab:change', drop);
    ctx.on('cell:dispose', (cell) => sel?.cell === cell && drop());
    ctx.on('cell:active', (cell) => sel && sel.cell !== cell && drop());
    // Esc lets it go, Delete takes the indicator off (a selected drawing keeps its own Delete)
    ctx.on('key', (e, cell) => {
      if (!sel || sel.cell !== cell) return;
      lastClick.delete(cell);
      if (e.key === 'Escape') {
        e.preventDefault();
        drop();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !cell.selected) {
        e.preventDefault();
        const it = sel.x;
        drop();
        ctx.indicators.remove(cell, it);
      }
    });
    ctx.on('destroy', drop);
    ctx.expose({
      pick: {
        /** What is picked: { ref, name } or null. */
        state: () => (sel ? { ref: sel.cell.st.ref, name: sel.x.n } : null),
        /** The item of cell.st.inds whose line is at (x, y) px of chart `i` of the tab, or null. */
        at: (i, x, y, touch = false) => {
          const cell = ctx.cells()[i];
          return cell ? hit(cell, x, y, touch ? PICK_RULES.touch : PICK_RULES.mouse) : null;
        },
        /** Let the selection go. */
        clear: drop,
      },
    });
  },
};
