// Fire Charts — the cheat sheet of keyboard shortcuts. It belongs to the keys
// module (features/keys.js), which loads this file on demand — on "?" or the
// keyboard button — so the texts of the list are not part of the start of the
// page. Other modules add their rows with the filter 'keys:list' (value
// [{ group, rows: [[keys, title]] }]).
import strings from './keys-help.i18n.js';

const CSS = `
.fc-keys-help { max-width: min(560px, 94vw); }
.fc-keys-help h3 { margin: 10px 0 4px; font-size: 12px; color: var(--fc-muted); font-weight: 600; text-transform: uppercase; letter-spacing: .03em; }
.fc-keys-row { display: flex; gap: 10px; align-items: baseline; padding: 3px 0; border-bottom: 1px solid var(--fc-line); font-size: 13px; }
.fc-keys-row:last-child { border-bottom: 0; }
.fc-keys-k { flex: 0 0 38%; display: flex; flex-wrap: wrap; gap: 3px; }
.fc-keys-k kbd { font: 11px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; padding: 0 5px; border: 1px solid var(--fc-line); border-bottom-width: 2px; border-radius: 4px; color: var(--fc-text); background: var(--fc-bg); white-space: nowrap; }
`;

/** Ctrl and Alt as a Mac keyboard names them. */
export const macKeys = (k, mac) => (mac ? k.replace(/Ctrl/g, '⌘').replace(/Alt/g, '⌥') : k);

/** The groups of the list: [{ group, rows: [[keys, title]] }], titles through T. */
export function helpRows(T, mac = false) {
  const m = (k) => macKeys(k, mac);
  return [
    { group: T('Symbol and interval'), rows: [
      [T('Any letter'), T('Symbol search with that letter')],
      ['1 5 15 … Enter', T('Interval in minutes: 15 — 15 minutes, 60 — one hour')],
      ['4h · 1d · 1w · 1M', T('Hours, days, weeks, months: digits and a letter (h, d, w, M; s — seconds)')],
    ] },
    { group: T('Chart'), rows: [
      [m('Alt+I'), T('Invert the price scale')],
      [m('Alt+1 … Alt+9'), T('Layout with that many charts')],
      [m('Alt+0'), T('One symbol on four intervals')],
      ['?', T('This list')],
    ] },
    { group: T('Drawing'), rows: [
      [m('Alt+H'), T('Horizontal line at the cursor')],
      [m('Alt+V'), T('Vertical line at the cursor')],
      [m('Alt+L'), T('Trend line')],
      [m('Alt+R'), T('Fibonacci retracement')],
      ['Delete', T('Delete the selected drawing')],
      [m('Ctrl+C · Ctrl+V'), T('Copy and paste the selected drawing')],
      [m('Ctrl+Z · Ctrl+Y'), T('Undo and redo')],
      ['Esc', T('Drop the tool, close a window')],
    ] },
    { group: T('Bar replay'), rows: [
      [T('Space'), T('Play and pause')],
      ['→ · ←', T('One candle forward and back')],
    ] },
  ];
}

export function openHelp(ctx) {
  const { ui } = ctx;
  if (typeof document !== 'undefined' && !document.getElementById('fc-css-keys-help')) {
    const st = document.createElement('style');
    st.id = 'fc-css-keys-help';
    if (ctx.opts?.nonce) st.nonce = ctx.opts.nonce;
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const over = ctx.opts?.strings || {};
  const T = (s) => over[s] ?? strings[ctx.lang]?.[s] ?? ctx.T(s);
  const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform || '');
  const more = ctx.pipe('keys:list', []);
  const groups = [...helpRows(T, mac), ...(Array.isArray(more) ? more : [])];
  return ui.openDialog('fc-keys-help', (box) => {
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', T('Keyboard shortcuts'));
    box.appendChild(ui.el('div', 'fc-hint', `<b>${ui.esc(T('Keyboard shortcuts'))}</b>`));
    for (const g of groups) {
      if (!g || !Array.isArray(g.rows)) continue;
      box.appendChild(ui.el('h3', '', ui.esc(String(g.group || ''))));
      for (const [keys, title] of g.rows) {
        const row = ui.el('div', 'fc-keys-row');
        const k = ui.el('span', 'fc-keys-k');
        for (const part of String(keys).split(' · ')) k.appendChild(ui.el('kbd', '', ui.esc(part)));
        row.append(k, ui.el('span', '', ui.esc(String(title))));
        box.appendChild(row);
      }
    }
  });
}
