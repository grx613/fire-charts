// Fire Charts feature: price levels from the host — horizontal lines with a
// label at the price axis: support and resistance, targets, option walls,
// anything the host knows about the symbol.
//
// The host gives a provider:
//   createFireChart(el, { providers: { levels: async (symbol, { ref, tf }) => [
//     { price: 105.5, label: 'Resistance', kind: 'sr', color: 'down', weight: 80 },
//   ] } })
// `symbol` is what datafeed.resolveSymbol() returned, `tf` — the interval of
// the chart. A level is { price, label?, kind?, color?, weight? }:
//   kind   — a short id of the group ('sr', 'targets'); groups are switched on
//            and off one by one in the menu of the "Levels" button;
//   color  — '#rrggbb', 'rgb(…)' or a theme color: 'up', 'down', 'accent',
//            'muted', 'text' (the accent color by default);
//   weight — 0…100, importance: when labels meet, the heavier one keeps its
//            place and names a merged label.
// The provider may also return { levels: [...], kinds: { sr: 'Support and resistance' } }
// to give the groups their menu titles. No provider, or an empty answer for
// the symbol — nothing is shown, the button included.
//
// Labels of levels that are close do not cover each other: levels on the same
// pixel row share one label, the rest are moved apart through ctx.labels — the
// board all modules use for labels at the price axis.
//
// Whether levels are shown, and which groups are hidden, is saved with the
// state (state.x.levels). Host options: features: { levels: { on: true,
// max: 60, ttl: 300000 } } — shown by default, how many levels to take and
// for how long an answer is fresh (ms).
// Host API: chart.levels.refresh(), chart.levels.show(true | false).
import strings from './levels.i18n.js';

export const NAME = 'LEVELS';
const KIND_OK = /^[a-z][a-z0-9_-]{0,23}$/;
const COLOR_OK = /^(#[0-9a-f]{3,8}|[a-z]{2,20}|rgba?\([0-9.,%\s]{5,40}\))$/i;
const THEME_COLORS = { up: ['--fc-up', '#2ebd85'], down: ['--fc-down', '#f6465d'], accent: ['--fc-accent', '#6c8cff'], muted: ['--fc-muted', '#8b949e'], text: ['--fc-text', '#e6edf3'] };
const CHIP = 16;

/**
 * What the provider returned → { levels, kinds }: an array of levels or
 * { levels, kinds }. A level without a finite price is dropped, text is cut,
 * a wrong kind becomes 'level', a wrong color — the default one.
 */
export function normLevels(raw, max = 60) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.levels) ? raw.levels : [];
  const levels = [];
  for (const l of list) {
    const price = typeof l?.price === 'number' ? l.price : Number.NaN;
    if (!Number.isFinite(price) || levels.length >= max) continue;
    const weight = Number(l.weight);
    levels.push({
      price,
      label: typeof l.label === 'string' ? l.label.replace(/\s+/g, ' ').trim().slice(0, 48) : '',
      kind: typeof l.kind === 'string' && KIND_OK.test(l.kind) ? l.kind : 'level',
      color: typeof l.color === 'string' && COLOR_OK.test(l.color.trim()) ? l.color.trim() : '',
      weight: Number.isFinite(weight) ? Math.min(100, Math.max(0, weight)) : 0,
    });
  }
  const kinds = {};
  const titles = raw && !Array.isArray(raw) && raw.kinds && typeof raw.kinds === 'object' ? raw.kinds : {};
  for (const k of Object.keys(titles).slice(0, 32)) if (KIND_OK.test(k) && typeof titles[k] === 'string' && titles[k].trim()) kinds[k] = titles[k].trim().slice(0, 40);
  return { levels, kinds };
}

/** Saved choice: { on?: boolean, hide?: [kinds] }; nothing chosen — undefined. */
export function normChoice(raw) {
  const out = {};
  if (raw?.on === true || raw?.on === false) out.on = raw.on;
  const hide = [...new Set((Array.isArray(raw?.hide) ? raw.hide : []).filter((k) => typeof k === 'string' && KIND_OK.test(k)))].slice(0, 32);
  if (hide.length) out.hide = hide;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Levels → rows to draw, top to bottom: levels outside [0, height] are
 * dropped, levels closer than `near` pixels become one row that carries the
 * labels of all of them and the price and color of the heaviest.
 *   [{ y, price, color, weight, labels }]
 */
export function levelRows(levels, toPixel, height, near = 1.5) {
  const seen = [];
  for (const l of levels || []) {
    const y = toPixel(l.price);
    if (Number.isFinite(y) && y >= 0 && y <= height) seen.push({ y, l });
  }
  seen.sort((a, b) => a.y - b.y || b.l.weight - a.l.weight);
  const rows = [];
  for (const { y, l } of seen) {
    const last = rows[rows.length - 1];
    if (last && y - last.y0 < near) {
      if (l.label && !last.labels.includes(l.label)) last.labels.push(l.label);
      if (l.weight > last.weight) Object.assign(last, { y, price: l.price, color: l.color, weight: l.weight, labels: [l.label, ...last.labels.filter((x) => x !== l.label)].filter(Boolean) });
    } else rows.push({ y, y0: y, price: l.price, color: l.color, weight: l.weight, labels: l.label ? [l.label] : [] });
  }
  return rows.map(({ y0, ...row }) => row);
}

/**
 * How the levels of a price pane are labelled, by its size and the number of
 * rows on it: 'full' — a chip with the name and the price, 'price' — the price
 * only, 'tick' — a short mark at the price axis and no text. Chips that would
 * take about half of the pane's height (a small chart of a many-chart layout,
 * a low pane with a dozen levels) would cover the candles — there the lines
 * stay and the chips go.
 */
export function labelMode(width, height, rows) {
  if (!(width >= 300) || !(height >= 90) || rows * (CHIP + 2) > height * 0.45) return 'tick';
  return width < 460 ? 'price' : 'full';
}

/** Black or white — whichever reads better on this '#rrggbb' or 'rgb(…)' background. */
export function textOn(color) {
  const hex = /^#([0-9a-f]{6})/i.exec(color);
  const rgb = hex ? [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) : (/rgba?\(([^)]+)\)/.exec(color)?.[1] || '').split(',').map((x) => Number.parseFloat(x));
  if (rgb.length < 3 || rgb.slice(0, 3).some((x) => !Number.isFinite(x))) return '#ffffff';
  return (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 > 0.58 ? '#10141a' : '#ffffff';
}

// chart (engine instance) → its cell
const cellOf = new WeakMap();

export default {
  name: 'levels',
  order: 310,
  strings,
  state: { norm: normChoice },
  css: `
.fc-levels-btn[hidden] { display: none; }
.fc-levels-btn.on { color: var(--fc-accent); }
.fc-levels-menu .fc-mi { justify-content: flex-start; }
.fc-levels-menu .fc-mi::before { content: ''; flex: none; width: 12px; height: 12px; border: 1px solid var(--fc-muted); border-radius: 3px; }
.fc-levels-menu .fc-mi.on::before { border-color: var(--fc-accent); background: var(--fc-accent); box-shadow: inset 0 0 0 2px var(--fc-bg); }
.fc-levels-dot { flex: none; width: 14px; height: 0; border-top: 2px dashed var(--fc-accent); }
.fc-levels-none { padding: 6px 8px; color: var(--fc-muted); }
`,
  setup(ctx) {
    const provider = ctx.provider('levels');
    if (typeof provider !== 'function') return;
    const { T, ui, theme } = ctx;
    const conf = ctx.config;
    const max = Math.min(200, Math.max(1, Math.floor(Number(conf.max)) || 60));
    const ttl = Math.max(5000, Number(conf.ttl) || 300_000);
    const choice = () => ctx.store.get() || {};
    const isOn = () => choice().on ?? conf.on !== false;
    const hidden = () => choice().hide || [];

    // What is known about a chart: { key, at, levels, kinds, busy }
    const data = new WeakMap();
    // chart → the indicator that draws the levels is on it
    const drawn = new WeakSet();
    // Answers are shared between the charts of the terminal: two charts of one symbol ask once
    const answers = new Map();
    const keyOf = (cell) => `${cell.st.ref}|${cell.st.tf}`;
    const ask = (cell) => {
      const key = keyOf(cell);
      const hit = answers.get(key);
      if (hit && Date.now() - hit.at < ttl) return hit.promise;
      const promise = Promise.resolve()
        .then(() => provider(cell.info, { ref: cell.st.ref, tf: cell.st.tf }))
        .then((got) => normLevels(got, max));
      promise.catch(() => answers.get(key)?.promise === promise && answers.delete(key));
      answers.delete(key);
      answers.set(key, { at: Date.now(), promise });
      if (answers.size > 64) answers.delete(answers.keys().next().value);
      return promise;
    };
    const visible = (cell) => {
      const d = data.get(cell);
      if (!isOn() || !d?.levels.length || d.key !== keyOf(cell)) return [];
      // The levels are today's: a chart held at a past moment (a bar replay) must not show them
      if (ctx.pipe('replay:until', null, cell) !== null) return [];
      const hide = hidden();
      return hide.length ? d.levels.filter((l) => !hide.includes(l.kind)) : d.levels;
    };

    // ------------------------------------------------------------ drawing
    let colors = new Map();
    const forget = () => (colors = new Map());
    ctx.on('theme', forget);
    ctx.on('cell:look', forget);
    // A level color → what the canvas needs: the line, the label background and its text
    const tone = (c, color) => {
      let t = colors.get(color);
      if (t) return t;
      const named = THEME_COLORS[color] || (color ? null : THEME_COLORS.accent);
      const fallback = theme.color(...THEME_COLORS.accent);
      // The canvas keeps the previous fill when the string is not a color
      c.fillStyle = fallback;
      c.fillStyle = named ? theme.color(...named) : color;
      const fill = String(c.fillStyle);
      t = { fill, text: textOn(fill) };
      colors.set(color, t);
      return t;
    };
    // The price as the axis prints it, without the zeros a round level does not need
    const priceText = (chart, v) => {
      const digits = chart.getSymbol()?.pricePrecision ?? 2;
      let s = Number(v).toFixed(digits);
      if (s.includes('.')) s = s.replace(/\.?0+$/, '');
      return chart.getThousandsSeparator?.()?.format?.(s) ?? s;
    };
    const chipPath = (c, x, y, w, h, r) => {
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    };
    function draw({ ctx: c, chart, bounding, yAxis }) {
      const cell = cellOf.get(chart);
      const list = cell ? visible(cell) : [];
      const w = bounding.width;
      const h = bounding.height;
      const toPixel = (v) => yAxis.convertToPixel(v);
      const rows = levelRows(list, toPixel, h);
      if (!rows.length) {
        if (cell) ctx.labels.clear(cell);
        return true;
      }
      const mode = labelMode(w, h, rows.length);
      c.lineWidth = 1;
      c.setLineDash([4, 3]);
      c.globalAlpha = mode === 'tick' ? 0.6 : 0.85;
      for (const r of rows) {
        const y = Math.round(r.y) + 0.5;
        c.strokeStyle = tone(c, r.color).fill;
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
      c.setLineDash([]);
      c.globalAlpha = 1;
      if (mode === 'tick') {
        // A small pane: thin lines and a short mark at the axis — chips would cover the candles
        ctx.labels.clear(cell);
        for (const r of rows) {
          c.fillStyle = tone(c, r.color).fill;
          chipPath(c, w - 5, Math.round(r.y) - 4, 4, 9, 2);
          c.fill();
        }
        return true;
      }
      const spots = ctx.labels.place(cell, rows.map((r) => ({ value: r.price, size: CHIP, weight: r.weight })), { toPixel, min: 0, max: h, gap: 2 });
      c.font = `600 11px ${theme.font}`;
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      // A narrow chart keeps the price and cuts the name
      const room = Math.max(40, Math.min(260, w * 0.46));
      rows.forEach((r, i) => {
        const spot = spots[i];
        if (spot === null || spot === undefined) return;
        const price = priceText(chart, r.price);
        const priceW = c.measureText(price).width;
        let name = mode === 'price' ? '' : r.labels.join(' · ');
        if (name && c.measureText(`${name} `).width + priceW > room) {
          while (name.length > 1 && c.measureText(`${name}… `).width + priceW > room) name = name.slice(0, -1);
          name = name.length > 1 ? `${name.trimEnd()}…` : '';
        }
        const text = name ? `${name} ${price}` : price;
        const tw = c.measureText(text).width;
        const x = w - 3 - tw - 10;
        const t = tone(c, r.color);
        c.fillStyle = t.fill;
        chipPath(c, x, spot - CHIP / 2, tw + 10, CHIP, 3);
        c.fill();
        c.fillStyle = t.text;
        c.fillText(text, x + 5, spot + 0.5);
      });
      return true;
    }
    ctx.indicators.register({
      name: NAME,
      title: T('Price levels'),
      main: true,
      hidden: true,
      template: { figures: [], calc: () => [], draw, createTooltipDataSource: () => ({ name: '', calcParamsText: '', legends: [], features: [] }) },
    });
    let seq = 0;
    // Put the levels of the chart on screen, or take them off
    function paint(cell) {
      const want = visible(cell).length > 0;
      if (want && !drawn.has(cell.chart)) {
        cell.chart.createIndicator({ name: NAME, paneId: 'candle_pane' }, true);
        drawn.add(cell.chart);
      } else if (!want && drawn.has(cell.chart)) {
        cell.chart.removeIndicator({ paneId: 'candle_pane', name: NAME });
        drawn.delete(cell.chart);
        ctx.labels.clear(cell);
      }
      // New parameters make the engine draw the pane again
      if (want) cell.chart.overrideIndicator({ name: NAME, paneId: 'candle_pane', calcParams: [++seq] });
    }

    // ------------------------------------------------------------ loading
    async function load(cell, force = false) {
      if (!cell.info || !isOn()) return;
      const key = keyOf(cell);
      const cur = data.get(cell);
      if (cur?.key === key && (cur.busy || (!force && Date.now() - cur.at < ttl))) return;
      if (force) answers.delete(key);
      const next = { key, at: Date.now(), levels: cur?.key === key ? cur.levels : [], kinds: cur?.key === key ? cur.kinds : {}, busy: true, known: cur?.key === key && cur.known };
      data.set(cell, next);
      let got = null;
      try {
        got = await ask(cell);
      } catch {
        got = null;
      }
      // The chart may show another symbol by now
      if (data.get(cell) !== next) return;
      next.busy = false;
      if (got) Object.assign(next, got, { known: true });
      paint(cell);
      syncButton();
      if (got) ctx.emit('levels:load', { ref: cell.st.ref, tf: cell.st.tf, levels: next.levels });
    }
    ctx.on('cell:create', (cell) => cellOf.set(cell.chart, cell));
    ctx.on('cell:load', (cell) => {
      data.delete(cell);
      syncButton();
    });
    // The core takes every indicator off before it puts the user's ones back
    ctx.on('cell:indicators', (cell) => {
      drawn.delete(cell.chart);
      paint(cell);
    });
    ctx.on('cell:ready', (cell) => load(cell));
    ctx.on('cell:data', (cell, { phase }) => {
      if (phase === 'tick') load(cell);
    });

    // ------------------------------------------------------------ the button and its menu
    const button = ui.topButton({
      icon: ui.icon('<path d="M3 5.500h14M3 10h9M3 14.500h14" stroke-dasharray="3 2"/><path d="M14 8.500h3v3h-3z"/>'),
      label: T('Levels'),
      title: T('Price levels'),
      priority: 58,
      onClick: () => openMenu(),
    });
    button.classList.add('fc-levels-btn');
    button.hidden = true;
    // Nothing to offer when the answer for the active chart is known and empty
    function syncButton() {
      const cell = ctx.active();
      const d = cell && data.get(cell);
      const empty = Boolean(d?.known) && !d.levels.length;
      button.hidden = !cell || empty || (isOn() && !d?.levels.length);
      button.classList.toggle('on', isOn() && !button.hidden);
    }
    for (const event of ['cell:active', 'tab:change', 'sync', 'state:load']) ctx.on(event, syncButton);
    function setChoice(next) {
      ctx.store.set(normChoice(next));
      for (const cell of ctx.cells()) {
        paint(cell);
        load(cell);
      }
      syncButton();
      ctx.emit('levels:change', { on: isOn(), hide: hidden().slice() });
    }
    function openMenu() {
      const fill = (box) => {
        box.textContent = '';
        const item = (on, label, color, click) => {
          const b = ui.btn(`fc-mi${on ? ' on' : ''}`, '');
          b.setAttribute('role', 'menuitemcheckbox');
          b.setAttribute('aria-checked', on ? 'true' : 'false');
          if (color !== null) {
            const dot = ui.el('i', 'fc-levels-dot');
            dot.style.borderTopColor = color;
            b.appendChild(dot);
          }
          b.appendChild(ui.el('span', '', ui.esc(label)));
          b.addEventListener('click', () => {
            click();
            fill(box);
          });
          box.appendChild(b);
        };
        item(isOn(), T('Show levels'), null, () => setChoice({ ...choice(), on: !isOn() }));
        const cell = ctx.active();
        const d = cell && data.get(cell);
        if (!isOn() || !d?.levels.length) return;
        const kinds = [...new Set(d.levels.map((l) => l.kind))];
        if (kinds.length < 2) return;
        box.appendChild(ui.el('div', 'fc-hint', ui.esc(T('Groups'))));
        for (const kind of kinds) {
          const first = d.levels.find((l) => l.kind === kind);
          const css = THEME_COLORS[first.color] ? `var(${THEME_COLORS[first.color][0]})` : first.color || 'var(--fc-accent)';
          item(!hidden().includes(kind), d.kinds[kind] || kind, css, () => {
            const hide = new Set(hidden());
            if (!hide.delete(kind)) hide.add(kind);
            setChoice({ ...choice(), hide: [...hide] });
          });
        }
      };
      ui.openPop(button, 'fc-menu fc-levels-menu', fill);
    }
    ctx.expose({
      levels: {
        /** Ask the provider again for every chart on screen. */
        refresh: () => ctx.cells().forEach((cell) => load(cell, true)),
        /** Show or hide the levels. */
        show: (on = true) => setChoice({ ...choice(), on: Boolean(on) }),
      },
    });
  },
};
