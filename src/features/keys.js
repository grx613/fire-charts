// Fire Charts feature: keyboard shortcuts, their cheat sheet and the inverted
// price scale.
//
// Keys (only outside input fields — the core does not pass keys typed into a
// field; see the `key` event in docs/FEATURES.md):
//   ? (Shift+/)        the cheat sheet
//   a letter           the symbol search opens with that letter typed
//   digits [+ unit]    the interval: "15" — 15 minutes, "4h", "1d", "2w", "1M"
//                      (s, m, h, d, w, M); applied on Enter or after a pause
//   Alt+I              invert the price scale of the active chart
//   Alt+H / Alt+V      a horizontal / vertical line at the crosshair
//   Alt+L / Alt+R      start a trend line / a Fibonacci retracement (Line,
//                      Retracement; not Alt+T / Alt+F: on Windows those open
//                      the menu of the browser, and the page cannot keep them)
//   Alt+1 … Alt+9      the layout with that many charts (2 — side by side)
//   Alt+0              "one symbol on four intervals" (the windows module answers)
// Esc, Delete, Ctrl+Z / Ctrl+Y and Ctrl+C / Ctrl+V are the core's; the replay
// module takes Space and the arrows while a replay is on. Other modules add
// their own rows to the cheat sheet with the filter 'keys:list' — value
// [{ group, rows: [[keys, title]] }].
//
// The inverted scale (the highest price at the bottom — for a pair read the
// other way round, USD/RUB as RUB/USD, or for a short position) is kept with
// the chart: cell.x.keys = { inv: 1 }. It goes with a shared chart and comes
// back after a reload. The engine flag is `reverse` of the y axis.
import strings from './keys.i18n.js';
import { normKeysCell } from '../lazy-state.js';

/** How long the digits of an interval wait for more before they are applied, ms. */
export const KEY_RULES = { pause: 1400 };
const UNITS = { s: 's', m: 'min', h: 'h', d: 'd', w: 'w', M: 'mo' };
const SCALE_NAME = { normal: 'normal', log: 'logarithm', percent: 'percentage' };

/**
 * The interval typed on the keyboard: "15" → "15min", "60" → "1h", "4h",
 * "1d", "2w", "1M" → "1mo", "30s". null — not an interval.
 */
export function typedInterval(text, parseTf) {
  const m = /^(\d{1,3})([smhdwM]?)$/.exec(String(text || ''));
  if (!m) return null;
  return parseTf(`${Number(m[1])}${UNITS[m[2] || 'm']}`)?.id || null;
}

/** The layout key of Alt+<digit>: the layout with that many charts, if the terminal has one. */
export function layoutForDigit(digit, size) {
  const want = Number(digit);
  if (!(want >= 1 && want <= 9)) return null;
  const keys = want === 2 ? ['2h', '2v'] : [String(want), `${want}s`];
  return keys.find((k) => size(k) === want) || null;
}

/** Is this key a letter that starts a symbol search (no modifiers, a single printable letter). */
export const isSearchKey = (e) => !e.ctrlKey && !e.metaKey && !e.altKey && typeof e.key === 'string' && e.key.length === 1 && /\p{L}/u.test(e.key);

/** The slice of a chart: { inv: 1 } or nothing (../lazy-state.js — the stand-in of lazy.js keeps it too). */
export const normCellSlice = normKeysCell;

const ICON_KEYS = '<rect x="2.500" y="5" width="15" height="10" rx="1.500"/><path d="M5.500 8h1M9.500 8h1M13.500 8h1M6 12h8"/>';
const ICON_INV = '<path d="M6 4v12M3.500 13.500L6 16l2.500-2.500M14 16V4M11.500 6.500L14 4l2.500 2.500"/>';

const CSS = `
.fc-keys-hint { position: absolute; left: 50%; top: 34px; transform: translateX(-50%); z-index: 6; padding: 4px 10px; border-radius: var(--fc-radius, 6px); background: var(--fc-bg); color: var(--fc-text); border: 1px solid var(--fc-accent); font-size: 13px; pointer-events: none; box-shadow: 0 2px 10px rgba(0,0,0,.18); white-space: nowrap; }
.fc-keys-hint[hidden] { display: none; }
.fc-keys-hint b { font-variant-numeric: tabular-nums; margin-right: 6px; }
.fc-keys-inv { position: absolute; top: 4px; z-index: 4; width: 20px; height: 20px; padding: 0; display: grid; place-items: center; border: 1px solid var(--fc-accent); border-radius: 4px; background: var(--fc-bg); color: var(--fc-accent); cursor: pointer; }
.fc-keys-inv[hidden] { display: none; }
.fc-keys-inv svg { width: 14px; height: 14px; }
`;

export default {
  name: 'keys',
  order: 540,
  strings,
  css: CSS,
  state: { cell: normCellSlice },
  setup(ctx) {
    const { T, ui } = ctx;
    const doc = typeof document !== 'undefined' ? document : null;

    // ------------------------------------------------------------ the inverted scale
    const inverted = (cell) => ctx.store.cell(cell)?.inv === 1;
    const badges = new WeakMap();
    // Charts whose axis was turned over by this module: only they need the flag taken off again
    const turned = new WeakSet();
    function applyInv(cell) {
      if (!cell?.chart) return;
      const on = inverted(cell);
      // The axis is set with its current scale: an override without a name would make it a plain one
      const name = SCALE_NAME[ctx.pipe('scale', cell.st.scale, cell)] || 'normal';
      try {
        if (on || turned.has(cell)) cell.chart.overrideYAxis({ paneId: 'candle_pane', name, reverse: on });
      } catch {
        // an engine without the flag: the scale stays as it is
      }
      if (on) turned.add(cell);
      else turned.delete(cell);
      let b = badges.get(cell);
      if (on && !b && cell.box) {
        b = ui.btn('fc-keys-inv', ui.icon(ICON_INV), T('The price scale is inverted — press to turn it back (Alt+I)'));
        b.addEventListener('click', () => setInverted(cell, false));
        cell.box.appendChild(b);
        badges.set(cell, b);
      }
      if (b) {
        b.hidden = !on;
        if (on) placeBadge(cell, b);
      }
    }
    function placeBadge(cell, b) {
      let axis = 56;
      try {
        axis = cell.chart.getSize('candle_pane', 'yAxis')?.width || axis;
      } catch {
        // the default width of the axis
      }
      b.style.right = `${Math.round(axis + 6)}px`;
      b.style.top = `${Math.round((cell.holder?.offsetTop || 0) + 4)}px`;
    }
    function setInverted(cell, on) {
      if (!cell) return;
      ctx.store.setCell(cell, on ? { inv: 1 } : undefined);
      applyInv(cell);
      markInv();
      say(cell, on ? T('Price scale inverted') : T('Price scale back to normal'));
    }
    ctx.on('cell:look', applyInv);
    ctx.on('cell:ready', applyInv);
    ctx.on('resize', () => ctx.cells().forEach((c) => badges.get(c) && !badges.get(c).hidden && placeBadge(c, badges.get(c))));
    // A switch next to the scales of the bottom bar: an icon with a title, on for an inverted chart
    const invBtn = ui.add('bottom-right', ui.btn('fc-ib fc-keys-invbtn', ui.icon(ICON_INV), `${T('Invert the price scale')} (Alt+I)`));
    invBtn.setAttribute('aria-pressed', 'false');
    invBtn.addEventListener('click', () => {
      const cell = ctx.active();
      if (cell) setInverted(cell, !inverted(cell));
    });
    const markInv = () => {
      const on = Boolean(ctx.active() && inverted(ctx.active()));
      invBtn.classList.toggle('on', on);
      invBtn.setAttribute('aria-pressed', String(on));
    };
    for (const ev of ['cell:active', 'tab:change', 'sync', 'state:load']) ctx.on(ev, markInv);

    // ------------------------------------------------------------ a short message over the chart
    const hints = new WeakMap();
    let hintTimer = 0;
    function say(cell, text, sub = '') {
      if (!cell?.box) return;
      let h = hints.get(cell);
      if (!h) {
        h = ui.el('div', 'fc-keys-hint');
        h.setAttribute('role', 'status');
        cell.box.appendChild(h);
        hints.set(cell, h);
      }
      h.textContent = '';
      if (text) h.appendChild(ui.el('b', '', ui.esc(text)));
      if (sub) h.appendChild(doc.createTextNode(sub));
      h.hidden = false;
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => (h.hidden = true), 1600);
    }

    // ------------------------------------------------------------ the crosshair, for lines "at the cursor"
    const cross = new WeakMap();
    ctx.on('cell:create', (cell) => {
      try {
        cell.chart.subscribeAction('onCrosshairChange', (data) => cross.set(cell, data && Number.isFinite(data.x) ? data : null));
      } catch {
        // no crosshair events: lines go to the last candle
      }
    });
    // [timestamp, price] under the crosshair of the price pane; the last close when there is none
    function pointAt(cell) {
      const c = cross.get(cell);
      if (c && c.paneId === 'candle_pane' && Number.isFinite(c.y)) {
        try {
          const p = cell.chart.convertFromPixel({ x: c.x, y: c.y }, { paneId: 'candle_pane' });
          if (Number.isFinite(p?.timestamp) && Number.isFinite(p?.value)) return [p.timestamp, p.value];
        } catch {
          // fall back to the last candle
        }
      }
      const last = cell.raw?.[cell.raw.length - 1];
      return last ? [last.timestamp, last.close] : null;
    }

    // ------------------------------------------------------------ the interval typed with digits
    let typed = '';
    let typedTimer = 0;
    function applyTyped(cell) {
      clearTimeout(typedTimer);
      const text = typed;
      typed = '';
      if (!text || !cell) return;
      const id = typedInterval(text, ctx.intervals.parseTf);
      if (!id) return say(cell, text, ` — ${T('no such interval')}`);
      if (cell.info && ctx.intervals.planOf(id, cell.info.tfs) === null) return say(cell, ctx.intervals.title(id), ` — ${T('this symbol has no such interval')}`);
      ctx.setInterval(cell, id);
      say(cell, ctx.intervals.title(id));
    }
    function typeDigit(cell, ch) {
      typed = (typed + ch).slice(0, 4);
      const id = typedInterval(typed, ctx.intervals.parseTf);
      say(cell, typed, id ? ` → ${ctx.intervals.title(id)}` : '');
      clearTimeout(typedTimer);
      typedTimer = setTimeout(() => applyTyped(cell), KEY_RULES.pause);
    }

    // ------------------------------------------------------------ the symbol search with the first letter
    function searchWith(ch) {
      const anchor = ctx.root.querySelector('.fc-sym');
      if (!anchor || anchor.offsetParent === null) return false;
      const pop = ui.searchSymbol(anchor);
      const input = pop?.querySelector?.('input');
      if (!input) return false;
      input.value = ch;
      input.focus();
      input.dispatchEvent?.(new Event('input', { bubbles: true }));
      return true;
    }

    // ------------------------------------------------------------ the cheat sheet: its texts and window load on demand
    let helpMod = null;
    const openHelp = () =>
      (helpMod ||= import('../keys-help.js')).then((m) => m.openHelp(ctx), (e) => {
        helpMod = null;
        ctx.opts?.onError?.(e, 'keys');
      });
    const helpBtn = ui.topButton({ icon: ui.icon(ICON_KEYS), title: `${T('Keyboard shortcuts')} (?)`, priority: 12, onClick: () => openHelp() });
    // A phone or a tablet without a keyboard: nothing to show
    try {
      if (helpBtn && globalThis.matchMedia?.('(hover: none) and (pointer: coarse)').matches) helpBtn.hidden = true;
    } catch {
      // keep the button
    }

    // ------------------------------------------------------------ the keys
    const onCharts = (t) => !t || t === doc || t === doc?.body || t === doc?.documentElement || t === ctx.root || ctx.cells().some((c) => c.box?.contains?.(t));
    ctx.on('key', (e, cell) => {
      if (e.defaultPrevented || e.repeat) return;
      // A typed interval: Enter applies, Esc drops, Backspace takes a character back
      if (typed) {
        if (e.key === 'Enter') {
          e.preventDefault();
          return applyTyped(cell);
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          typed = '';
          clearTimeout(typedTimer);
          return say(cell, '');
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          typed = typed.slice(0, -1);
          if (!typed) return clearTimeout(typedTimer);
          return typeDigit(cell, '');
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey && Object.hasOwn(UNITS, e.key) && /\d$/.test(typed)) {
          e.preventDefault();
          typed += e.key;
          return applyTyped(cell);
        }
      }
      // A letter that is not a unit ends a typed interval: the search takes it
      if (typed && isSearchKey(e)) {
        typed = '';
        clearTimeout(typedTimer);
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const code = e.code || '';
        let done = true;
        if (code === 'KeyI') setInverted(cell, !inverted(cell));
        else if (code === 'KeyH' || code === 'KeyV') {
          const at = pointAt(cell);
          if (at) ctx.addDrawings(cell.st.ref, [code === 'KeyH' ? { n: 'horizontalStraightLine', p: [at] } : { n: 'verticalStraightLine', p: [at] }]);
        } else if (code === 'KeyL') ctx.setTool('segment');
        else if (code === 'KeyR') ctx.setTool('fibonacciLine');
        else if (/^Digit\d$/.test(code)) {
          const d = code.slice(5);
          if (d === '0') ctx.emit('windows:station', { cell });
          else {
            const key = layoutForDigit(d, ctx.layouts.size);
            if (key) ctx.setLayout(key);
            else done = false;
          }
        } else done = false;
        if (done) e.preventDefault();
        return;
      }
      // A chart inside a host page (embedded) shares the keyboard with the page: only Alt shortcuts there.
      // Plain keys are the terminal's while the focus is on the charts or nowhere; a focused panel, list or
      // window of a module (the watchlist, a dialog) keeps its keys
      if (e.ctrlKey || e.metaKey || e.altKey || ctx.opts?.embed || !onCharts(e.target)) return;
      if (e.key === '?') {
        e.preventDefault();
        return openHelp();
      }
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        return typeDigit(cell, e.key);
      }
      if (isSearchKey(e) && searchWith(e.key)) e.preventDefault();
    });

    ctx.on('destroy', () => {
      clearTimeout(typedTimer);
      clearTimeout(hintTimer);
    });
    ctx.expose({
      keys: {
        /** Open the cheat sheet. */
        help: () => openHelp(),
        /** Whether the price scale of the active chart is inverted; with an argument — set it. */
        inverted: (on) => {
          const cell = ctx.active();
          if (typeof on === 'boolean') setInverted(cell, on);
          return cell ? inverted(cell) : false;
        },
      },
    });
  },
};
