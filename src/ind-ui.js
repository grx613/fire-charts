// Fire Charts — the settings window of an indicator on a chart: its parameters, the
// color, width, kind and dash of every line, whether it is shown, and the rows other
// modules add (event 'popup', name 'indicator' — the labels of its values on the price
// scale). Not a feature module: the core (fire-charts.js) fetches this file with
// import() the first time somebody opens the window (the gear in the legend of an
// indicator, "Style and settings" in the Indicators dialog) and passes a kit — its own
// helpers. The look is kept in the item of the indicator (`s.l`, docs/API.md,
// "Indicators on a chart"): the name and the parameters do not change, so saved charts,
// templates and shared links keep working. Changes are seen at once; the window does not
// cover the chart's work — it is a window (ui.openWindow), moved by its header.
import strings from './ind-ui.i18n.js';

const translator = (kit) => (phrase) => strings[kit.lang]?.[phrase] || kit.T(phrase);
// Kinds of a line: none — as the indicator draws it, 1 — dots, 2 — columns from zero (not over the price)
const KINDS = [[0, 'Line'], [1, 'Dots'], [2, 'Columns']];
const DASHES = [[0, 'Solid'], [1, 'Dashed'], [2, 'Dotted']];

/** A CSS color of the engine ('#abc', '#aabbcc', 'rgb(…)', 'rgba(…)') as '#rrggbb' for a color field; '' when it is not one. */
export function hexOf(color) {
  const c = String(color || '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) return `#${(hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1]).toLowerCase()}`;
  const m = /^rgba?\(([^)]+)\)$/i.exec(c);
  if (!m) return '';
  const rgb = m[1].split(',').slice(0, 3).map((x) => Math.round(Number.parseFloat(x)));
  if (rgb.length < 3 || rgb.some((x) => !Number.isFinite(x) || x < 0 || x > 255)) return '';
  return `#${rgb.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The look of one line changed: `lines` — `s.l` of the item, `key` — the line, `patch` —
 * fields to set (undefined removes one). Returns the new `s.l` (or undefined when empty);
 * the caller runs it through the normalizer of the core.
 */
export function withLine(lines, key, patch) {
  const all = { ...(lines || {}) };
  const line = { ...(all[key] || {}), ...patch };
  for (const k of Object.keys(line)) if (line[k] === undefined || line[k] === 0) delete line[k];
  if (Object.keys(line).length) all[key] = line;
  else delete all[key];
  return Object.keys(all).length ? all : undefined;
}

export function openSettings(kit, cell, x) {
  const t = translator(kit);
  const { el, btn, esc } = kit;
  const KEY = 'indicator';
  const own = kit.own(x.n);
  const lookOf = () => x.s || {};
  const put = (s, keep = true) => {
    if (!kit.alive(cell, x)) return void kit.closeWindow(KEY);
    kit.setLook(cell, x, s, keep);
  };
  const setLine = (key, patch, keep = true) => put({ ...lookOf(), l: withLine(lookOf().l, key, patch) }, keep);
  let body = null;
  let foot = null;
  const hint = (text) => body.appendChild(el('div', 'fc-hint', esc(text)));
  const row = (label, ...nodes) => {
    const r = el('div', 'fc-iset-row');
    const l = el('span', 'fc-iset-l');
    l.textContent = label;
    r.append(l, ...nodes);
    body.appendChild(r);
    return r;
  };
  const select = (options, now, onPick, label) => {
    const s = el('select', 'fc-ip fc-ip-wide');
    for (const [v, text] of options) {
      const o = el('option');
      o.value = String(v);
      o.textContent = t(text);
      s.appendChild(o);
    }
    s.value = String(now);
    s.setAttribute('aria-label', label);
    s.addEventListener('change', () => onPick(Number(s.value)));
    return s;
  };

  function fill() {
    body.textContent = '';
    foot.textContent = '';
    // ---------------------------------------------------------------- parameters
    hint(t('Parameters'));
    const params = el('div', 'fc-ia fc-iset-params');
    kit.paramFields(cell, x, params, fill);
    if (!params.children.length) params.appendChild(el('span', 'fc-iset-none', esc(t('No parameters'))));
    body.appendChild(params);
    // ---------------------------------------------------------------- lines
    hint(t('Lines'));
    const figures = kit.figures(cell, x);
    if (!figures.length) body.appendChild(el('div', 'fc-hint fc-hint-text', esc(t('The lines show once the indicator is on the chart'))));
    const lines = lookOf().l || {};
    for (const f of figures) {
      const mine = lines[f.key] || {};
      const kindNow = mine.k || 0;
      // A line and a column: columns from zero only in a pane of its own; a column may become dots
      const kinds = f.type === 'bar' ? [[0, 'Columns'], [1, 'Dots']] : KINDS.filter(([k]) => k !== 2 || !x.main);
      const drawnAs = f.type === 'bar' ? (kindNow === 1 ? 'circle' : 'bar') : kindNow === 1 ? 'circle' : kindNow === 2 ? 'bar' : 'line';
      const color = el('input', 'fc-draw-color');
      color.type = 'color';
      color.value = hexOf(mine.c) || hexOf(f.style.color) || '#888888';
      color.setAttribute('aria-label', `${f.title || f.key}: ${t('Color')}`);
      // Dragging across the picker shows the color; letting go stores it
      color.addEventListener('input', () => setLine(f.key, { c: color.value.toLowerCase() }, false));
      color.addEventListener('change', () => setLine(f.key, { c: color.value.toLowerCase() }));
      const nodes = [color];
      if (kinds.length > 1) nodes.push(select(kinds, kindNow, (k) => {
        setLine(f.key, { k: k || undefined });
        fill();
      }, `${f.title || f.key}: ${t('Kind')}`));
      if (drawnAs === 'line') {
        nodes.push(select([1, 2, 3, 4].map((w) => [w, `${w} px`]), mine.w || 1, (w) => setLine(f.key, { w: w === 1 ? undefined : w }), `${f.title || f.key}: ${t('Width')}`));
        nodes.push(select(DASHES, mine.d || 0, (d) => setLine(f.key, { d: d || undefined }), `${f.title || f.key}: ${t('Line')}`));
      }
      row(f.title || f.key, ...nodes).classList.add('fc-iset-line');
    }
    // ---------------------------------------------------------------- shown, and what modules add
    const shown = el('label', 'fc-iset-check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = x.h !== 1;
    box.addEventListener('change', () => {
      if (!kit.alive(cell, x)) return void kit.closeWindow(KEY);
      kit.setHidden(cell, x, !box.checked);
    });
    const label = el('span');
    label.textContent = t('Show on the chart');
    shown.append(box, label);
    body.appendChild(shown);
    kit.emit('popup', 'indicator', body, cell, x);
    // ---------------------------------------------------------------- the foot
    if (own) {
      // An indicator of a module with its own window (a script of "My indicators" — "Code", its editor)
      const more = btn('fc-tf fc-iset-own', esc(kit.ownTitle?.(x.n) || t('More settings…')));
      more.addEventListener('click', () => {
        kit.closeWindow(KEY);
        own(cell, x);
      });
      foot.appendChild(more);
    }
    if (lookOf().l) {
      const reset = btn('fc-tf', esc(t('Reset the look')));
      reset.addEventListener('click', () => {
        put({ ...lookOf(), l: undefined });
        fill();
      });
      foot.appendChild(reset);
    }
    const ok = btn('fc-tf fc-iset-ok', esc(kit.T('Close')));
    ok.addEventListener('click', () => kit.closeWindow(KEY));
    foot.appendChild(ok);
  }
  // Helpers and the content above, then the window: it is placed by the size of what it shows
  const win = kit.openWindow(KEY, 'fc-iset', (box) => {
    box.setAttribute('role', 'dialog');
    const head = el('div', 'fc-iset-h');
    const name = el('b');
    name.textContent = kit.label(x.n);
    const title = kit.title(x.n);
    const sub = el('span');
    sub.textContent = title && title !== x.n && title !== kit.label(x.n) ? title : '';
    const close = btn('fc-ib', kit.svg('<path d="M5 5l10 10M15 5L5 15"/>'), kit.T('Close'));
    close.addEventListener('click', () => kit.closeWindow(KEY));
    head.append(name, sub, close);
    box.setAttribute('aria-label', `${t('Settings')}: ${kit.label(x.n)}`);
    body = el('div', 'fc-iset-b');
    foot = el('div', 'fc-iset-f');
    box.append(head, body, foot);
    // Filled before the window is placed: its first size is the size of what it shows
    fill();
  }, { handle: '.fc-iset-h' });
  return win;
}
