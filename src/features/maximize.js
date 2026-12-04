// Fire Charts — a double click (or a double tap) on a pane unfolds it, the same again
// folds it back. A pane of an indicator takes the whole height of its chart, the price
// pane — the whole chart (the panes of indicators fold away). In a layout of several
// charts the chart takes the place of the whole layout: a double click on its price pane
// brings it large with its indicators, on a pane of an indicator — that pane over all. It is a view of the moment,
// not kept in the state: a reload, another tab or layout, a new indicator bring the
// usual view back.
//
// The double click belongs to others first: a drawing tool in work (a polyline ends with
// a double click), a drawing under the pointer (its settings), a line of a module (an
// alert: its panel), a button of a legend pressed twice, the axes (the engine resets the
// price scale on a double click there), a line of an indicator (its settings — the filter
// 'maximize:skip', answered by features/pick.js). Any of these and the panes stay as they are.
//
// A finger has the same in the legend of a pane (a coarse pointer or a narrow window): an icon that unfolds
// the pane, and on the unfolded pane one that folds it back (ctx.indicators.legendButton with `when`).
import strings from './maximize.i18n.js';

export const MAX_RULES = Object.freeze({
  gap: 350, // ms between the two presses
  move: 10, // px a press may move and still be a click
  near: 6, // px from a horizontal line of a module (an alert)
  quiet: 700, // ms after a button of a legend, during which a double press is not ours
  narrow: 480, // px: in a window narrower than this (a phone) the legends of the panes get the button
});

/** The pane under `y` (px from the top of the chart): its id, or null (the time axis). `panes` — [{ id, top, height }]. */
export function paneAt(panes, y) {
  for (const p of Array.isArray(panes) ? panes : []) if (p && y >= p.top && y < p.top + p.height) return p.id;
  return null;
}

/**
 * Whether two presses make a double click: `a`, `b` — { t, x, y, busy } (time, place,
 * and whether the chart was busy with something of its own at that press).
 */
export function isDouble(a, b, rules = MAX_RULES) {
  return Boolean(a && b) && !a.busy && !b.busy && b.t - a.t <= rules.gap && b.t >= a.t && Math.hypot(b.x - a.x, b.y - a.y) <= rules.move * 2;
}

// The icons of the legend button (a finger has no double click it knows of): unfold, fold back — 12×12 stroke paths
export const MAX_PATHS = Object.freeze({
  open: 'M1 4.5V1H4.5M7.5 1H11V4.5M11 7.5V11H7.5M4.5 11H1V7.5',
  back: 'M4.5 1V4.5H1M7.5 1V4.5H11M11 7.5H7.5V11M1 7.5H4.5V11',
});

/** The set of indicators of a chart as it matters for its panes: names, which pane, hidden or not. */
export const paneSig = (inds) => (Array.isArray(inds) ? inds : []).map((x) => `${x?.main ? 'm' : 's'}:${x?.n}:${x?.h === 1 ? 1 : 0}`).join('|');

export default {
  name: 'maximize',
  order: 530,
  strings,
  css: `
.fc-grid.fc-max-on { grid-template-columns: 1fr !important; grid-template-rows: 1fr !important; grid-auto-rows: 1fr !important; overflow: hidden !important; }
.fc-grid.fc-max-on > :not(.fc-max-cell) { display: none !important; }
.fc-grid.fc-max-on > .fc-max-cell { grid-area: auto !important; }
`,
  setup(ctx) {
    // What is unfolded now: { cell, pane } — pane: the id of the pane set to 'maximize', or null; grid: the chart took the layout
    let max = null;
    const gridEl = () => ctx.root.querySelector?.('.fc-grid');
    const panesOf = (cell) => {
      const ids = ['candle_pane', ...cell.st.inds.filter((x) => !x.main).map((x) => `sub_${x.n}`)];
      const out = [];
      for (const id of ids) {
        const s = cell.chart.getSize?.(id);
        if (s && Number.isFinite(s.top) && s.height > 0) out.push({ id, top: s.top, height: s.height });
      }
      return out;
    };
    const setPane = (cell, id, state) => {
      try {
        cell.chart.setPaneOptions?.({ id, state });
      } catch {
        // the pane is gone (the indicator was removed): nothing to fold back
      }
    };
    function restore() {
      if (!max) return;
      const { cell, pane, grid } = max;
      max = null;
      if (pane) setPane(cell, pane, 'normal');
      if (grid) {
        gridEl()?.classList.remove('fc-max-on');
        cell.box?.classList.remove('fc-max-cell');
      }
      ctx.emit('maximize:change', null);
    }
    function unfold(cell, pane) {
      const multi = ctx.cells().length > 1;
      const panes = panesOf(cell);
      // A pane unfolds when there is another one to fold (the price pane of a chart without indicator
      // panes stays). In a layout the price pane unfolds the chart only: it comes large, with its indicators
      const own = (pane !== 'candle_pane' || !multi) && panes.length > 1 && panes.some((p) => p.id === pane) ? pane : null;
      if (!multi && !own) return;
      max = { cell, pane: own, grid: multi, sig: paneSig(cell.st.inds) };
      if (own) setPane(cell, own, 'maximize');
      if (multi) {
        gridEl()?.classList.add('fc-max-on');
        cell.box?.classList.add('fc-max-cell');
        ctx.activate(cell.i);
      }
      ctx.emit('maximize:change', { cell, pane: own });
    }

    const feature = new WeakMap(); // cell → when a button of a legend was pressed last
    // A horizontal line of a module (an alert, an order) right under the pointer
    const nearLine = (cell, y) => {
      for (const o of [].concat(cell.chart.getOverlays?.() || [])) {
        // The user's drawings are handled by the selection; the labels of the values module (one point at
        // zero, on the axis only) are not a line — with them a double click near zero of MACD did nothing
        if (o?.groupId === 'draw' || o?.groupId === 'fc-values' || o?.name === 'fcIndValues' || !Array.isArray(o?.points) || o.points.length !== 1) continue;
        const p = o.points[0];
        if (!Number.isFinite(p?.value) || Number.isFinite(p?.timestamp)) continue;
        const at = [].concat(cell.chart.convertToPixel?.([{ value: p.value }], { paneId: o.paneId || 'candle_pane', absolute: true }) || [])[0];
        if (Number.isFinite(at?.y) && Math.abs(at.y - y) <= MAX_RULES.near) return true;
      }
      return false;
    };
    const attach = (cell) => {
      for (const action of ['onIndicatorTooltipFeatureClick', 'onCandleTooltipFeatureClick']) cell.chart.subscribeAction?.(action, () => feature.set(cell, Date.now()));
      let down = null;
      let last = null;
      const place = (e) => {
        const r = cell.holder.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      // The chart is busy with something of its own at this press
      const busy = () => Boolean(cell.tool || cell.selected) || Date.now() - (feature.get(cell) || 0) < MAX_RULES.quiet;
      cell.holder.addEventListener('pointerdown', (e) => {
        if (e.button || e.isPrimary === false) {
          down = null;
          return;
        }
        down = { ...place(e), busy: busy() };
      });
      cell.holder.addEventListener('pointerup', (e) => {
        if (!down || e.button) return;
        const at = place(e);
        const press = { t: Date.now(), x: at.x, y: at.y, busy: down.busy || busy() || Math.hypot(at.x - down.x, at.y - down.y) > MAX_RULES.move };
        down = null;
        const prev = last;
        last = press;
        if (!isDouble(prev, press)) return;
        last = null;
        // The axes are the engine's: a double click on the price axis resets its scale
        const main = cell.chart.getSize?.('candle_pane', 'main');
        if (main && Number.isFinite(main.width) && at.x > (main.left || 0) + main.width) return;
        const pane = paneAt(panesOf(cell), at.y);
        // Another module takes the double click here: a line of an indicator opens its settings (features/pick.js)
        if (!pane || nearLine(cell, at.y) || ctx.pipe('maximize:skip', false, cell, { ...at, touch: e.pointerType === 'touch' }) === true) return;
        if (max) restore();
        else unfold(cell, pane);
      });
    };
    ctx.on('cell:create', attach);
    // Set up late (lazy.js, after the first chart has its candles): the charts there are now
    ctx.cells().forEach(attach);
    // The view of the moment ends with the charts it was made on
    ctx.on('tab:change', () => {
      max = null;
    });
    ctx.on('cell:dispose', (cell) => {
      if (max?.cell === cell) max = null;
    });
    // The panes of indicators were made anew. An indicator added, removed, hidden: the usual view. The same
    // indicators (a chart of a layout unfolded to a large one gets its panes rebuilt for the large look,
    // features/layouts.js): the pane unfolds again — before, an indicator pane of a layout chart came back normal
    ctx.on('cell:indicators', (cell) => {
      if (max?.cell !== cell || !max.pane) return;
      const { pane, grid, sig } = max;
      if (sig === paneSig(cell.st.inds) && panesOf(cell).some((p) => p.id === pane)) {
        setPane(cell, pane, 'maximize');
        return;
      }
      setPane(cell, 'candle_pane', 'normal');
      max = grid ? { cell, pane: null, grid, sig: paneSig(cell.st.inds) } : null;
      ctx.emit('maximize:change', max ? { cell, pane: null } : null);
    });
    // A finger: the same in the legend of a pane — unfold it, and on the unfolded one fold it back. On a coarse
    // pointer or in a narrow window only (a mouse has the double click), on the first legend of the price pane
    // and on the legend of each indicator pane; a hidden indicator (a pane of its legend row) has none
    const coarse = globalThis.matchMedia?.('(any-pointer: coarse)');
    // The width of the window, not of the chart: the charts of a layout on a laptop are narrow too, and a mouse has its double click there
    const fingers = () => Boolean(coarse?.matches) || (globalThis.innerWidth > 0 && globalThis.innerWidth < MAX_RULES.narrow);
    const paneOfEntry = (x) => (x.main ? 'candle_pane' : `sub_${x.n}`);
    // Unfolded now: this pane, or the chart of a layout unfolded by its price pane
    const isOpen = (cell, pane) => Boolean(max && max.cell === cell && (max.pane === pane || (pane === 'candle_pane' && !max.pane)));
    ctx.indicators.legendButton({
      id: 'maximize',
      path: MAX_PATHS.open,
      when: (cell, x) => {
        if (!x || x.h === 1 || !fingers()) return false;
        const pane = paneOfEntry(x);
        if (isOpen(cell, pane)) return MAX_PATHS.back;
        if (x.main) return cell.st.inds.find((y) => y.main && y.h !== 1 && (!cell.made || cell.made.has(y))) === x && (ctx.cells().length > 1 || cell.st.inds.some((y) => !y.main));
        return true;
      },
      onClick: (cell, x) => {
        const pane = paneOfEntry(x);
        const back = isOpen(cell, pane);
        restore();
        if (!back) unfold(cell, pane);
      },
    });
    // While something is unfolded the chart menu (a right click, a long press) has the way back too —
    // for a user who does not know about the second double click; otherwise the menu is left alone
    ctx.filter('menu', (items, cell) => (max && max.cell === cell ? [...items, { title: ctx.T('Restore the view'), icon: ctx.ui.icon('<path d="M8 4v4H4M12 4v4h4M8 16v-4H4M12 16v-4h4"/>'), onClick: restore }] : items));
    ctx.expose({
      maximize: {
        /** What is unfolded: { ref, pane, layout } or null. */
        state: () => (max ? { ref: max.cell.st.ref, pane: max.pane, layout: max.grid } : null),
        /** Unfold a pane of a chart (cell index of the tab, pane id), as a double click on it does. */
        open: (i = ctx.tab().on, pane = 'candle_pane') => {
          const cell = ctx.cells()[i];
          if (!cell) return;
          restore();
          unfold(cell, pane);
        },
        /** The usual view again. */
        close: restore,
      },
    });
  },
};
