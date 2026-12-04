// Fire Charts feature: annotation tools — notes, callouts, marks, icons and a
// table — in the "text" group of the left toolbar.
//
//   Note — a card with the text next to a marker at one point.
//   Anchored note, Anchored text, Anchored table — the same held at a place of
//     the pane, not at a price and a time: it stays put while the chart
//     scrolls. The point is tied to the screen (`anchor: 'screen'`, shares of
//     the pane width and height — the core keeps it there), so a resized window,
//     another layout or another person's screen put it at the same spot; the
//     card is moved to stay whole inside the pane.
//   Callout — a text box with a line to the point it speaks about (2 points).
//   Comment — a speech bubble whose tail points at one point.
//   Price tag — a bubble with the price of its point.
//   Price note — a label with the price of the anchor and an optional text,
//     joined to the anchor by a line (2 points).
//   Signpost — a plate with the text on a pole that stands on the high (or
//     hangs from the low) of the bar under the point.
//   Pin — a pin marker; its text shows while the drawing is selected.
//   Flag mark, Arrow marks (up, down, left, right) — marks at one point, the
//     arrows with an optional text at their tail.
//   Icon, Emoji — one sign from the built-in set (no files are loaded).
//   Table — up to 8 rows and 5 columns of short cells at a point of the chart.
//
// Everything is drawn on the chart canvas: the text of a drawing never becomes
// markup. A drawing keeps its text in the text of the drawing (`t`, up to 200
// characters); the icon, the emoji and the table cells are packed there too
// (see the pure helpers below). Color, width, fill and the size, boldness and
// frame of the text are the common settings of a drawing (ctx.tools.look).
//
// A pack loaded on demand (draw-packs.js; declaration — notes.tools.js).
import strings from './notes.i18n.js';
import decl, { NOTE_DECL, NOTE_ICONS } from './notes.tools.js';
import { rgbaOf, GRAB, hitBox as DS_hitBox, grabbable as DS_grabbable } from '../draw-style.js';

/** Rules of the annotation drawings. */
export const NOTE_RULES = { font: 12, line: 16, pad: 6, maxW: 240, lines: 6, tinyW: 300, tinyH: 140, narrowW: 480, rows: 8, cols: 5, cell: 40, mark: 18, grab: GRAB };
/** Names of the tools this module adds (the terminal and its host count them). */
export const NOTE_TOOLS = Object.freeze(NOTE_DECL.map((t) => t.name));
/** Tools whose text is asked for before the first click. */
export const ASK_TEXT = Object.freeze(NOTE_DECL.filter((t) => t.text).map((t) => t.name));
/** Tools held at a place of the pane (their points are shares of the pane, the core keeps them there). */
export const SCREEN_TOOLS = Object.freeze(NOTE_DECL.filter((t) => t.anchor === 'screen').map((t) => t.name));

/**
 * Built-in icons: 20×20 paths of absolute M, L, Q, Z commands; `f` — filled.
 * The set is fixed in code: a drawing stores only the key.
 */
export const ICONS = {
  star: [{ d: 'M10 2L12.4 7.2L18 7.8L13.8 11.6L15 17.2L10 14.3L5 17.2L6.2 11.6L2 7.8L7.6 7.2Z', f: 1 }],
  heart: [{ d: 'M10 17L3.2 10.2Q1 7.6 2.8 4.8Q5.4 2.2 8.2 4.4L10 6L11.8 4.4Q14.6 2.2 17.2 4.8Q19 7.6 16.8 10.2Z', f: 1 }],
  check: [{ d: 'M3 10.5L8 15.5L17 4.5', f: 0 }],
  cross: [{ d: 'M4 4L16 16M16 4L4 16', f: 0 }],
  bolt: [{ d: 'M11 1L4 11L9.5 11L8 19L16 8L10.5 8Z', f: 1 }],
  warning: [{ d: 'M10 2L19 18L1 18Z', f: 1 }, { d: 'M10 7.5L10 12.5M10 14.5L10 15.8', f: 0, ink: 1 }],
  circle: [{ d: 'M10 2Q18 2 18 10Q18 18 10 18Q2 18 2 10Q2 2 10 2Z', f: 1 }],
  fire: [{ d: 'M10 1Q15 6 14 10Q17 9 16 6Q19 10 17 14Q15 19 10 19Q4 19 3 13Q3 9 7 6Q7 10 9 10Q6 5 10 1Z', f: 1 }],
  flag: [{ d: 'M4 19L4 2', f: 0 }, { d: 'M4 2L16 5.5L4 9Z', f: 1 }],
  pin: [{ d: 'M10 19L10 11', f: 0 }, { d: 'M10 1Q15 1 15 6Q15 11 10 11Q5 11 5 6Q5 1 10 1Z', f: 1 }],
  bell: [{ d: 'M4 15L16 15Q14 13 14 9Q14 4 10 4Q6 4 6 9Q6 13 4 15Z', f: 1 }, { d: 'M8.5 17L11.5 17', f: 0 }],
  up: [{ d: 'M10 2L18 11L13 11L13 18L7 18L7 11L2 11Z', f: 1 }],
  down: [{ d: 'M10 18L18 9L13 9L13 2L7 2L7 9L2 9Z', f: 1 }],
  eye: [{ d: 'M1 10Q10 1 19 10Q10 19 1 10Z', f: 0 }, { d: 'M10 7Q13 7 13 10Q13 13 10 13Q7 13 7 10Q7 7 10 7Z', f: 1 }],
};
export const ICON_KEYS = Object.keys(ICONS);
/** Built-in emoji, stored by their number in this list. */
// Escaped: the code files of the library carry ASCII only (rocket, fire, money bag, charts up and down,
// warning, check, cross, star, gem, ox, bear, thumbs up and down, target, alarm, bulb, question,
// exclamation, chequered flag, pushpin, bell, grinning and screaming faces)
export const EMOJI = ['\u{1f680}', '\u{1f525}', '\u{1f4b0}', '\u{1f4c8}', '\u{1f4c9}', '\u{26a0}\u{fe0f}', '\u{2705}', '\u{274c}', '\u{2b50}', '\u{1f48e}', '\u{1f402}', '\u{1f43b}', '\u{1f44d}', '\u{1f44e}', '\u{1f3af}', '\u{23f0}', '\u{1f4a1}', '\u{2753}', '\u{2757}', '\u{1f3c1}', '\u{1f4cc}', '\u{1f514}', '\u{1f600}', '\u{1f631}'];
/** Sizes of an icon or an emoji, px. */
export const SIGN_SIZES = [16, 24, 36, 52];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * Text cut into lines not wider than `maxWidth` (by `measure(text)`): words
 * wrap, a word longer than a line is cut, a line break in the text starts a
 * new line. At most `maxLines`; the last one ends with "…" when text is left.
 */
export function wrapText(text, maxWidth, measure, maxLines = NOTE_RULES.lines) {
  const src = String(text ?? '').replace(/\r/g, '');
  if (!src.trim() || !(maxLines > 0)) return [];
  const m = typeof measure === 'function' ? measure : (s) => s.length * 7;
  const out = [];
  let cut = false;
  const push = (line) => {
    if (out.length >= maxLines) cut = true;
    else out.push(line);
  };
  for (const para of src.split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (m(next) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) push(line);
      line = '';
      // A word wider than the line: cut it into pieces that fit
      while (m(word) > maxWidth && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && m(word.slice(0, n)) > maxWidth) n--;
        push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    push(line);
    if (cut) break;
  }
  while (out.length && !out[out.length - 1]) out.pop();
  if (cut && out.length) {
    let last = out[out.length - 1];
    while (last.length > 1 && m(`${last}…`) > maxWidth) last = last.slice(0, -1);
    out[out.length - 1] = `${last}…`;
  }
  return out;
}

/** A box `w`×`h` moved to stay inside a pane (2 px from the edges); a box bigger than the pane starts at its corner. */
export function keepInside(box, pane) {
  if (!pane || !fin(pane.width) || !fin(pane.height)) return box;
  const x = Math.max(2, Math.min(box.x, pane.width - box.w - 2));
  const y = Math.max(2, Math.min(box.y, pane.height - box.h - 2));
  return { ...box, x, y };
}

// ---------------------------------------------------------------- packed settings
/** Icon or emoji settings from the text of a drawing: { key, size } (`key` — an icon name or an emoji number). */
export function parseSign(text, kind) {
  const out = { key: kind === 'emoji' ? 0 : ICON_KEYS[0], size: 1 };
  for (const part of String(text || '').split(';')) {
    const m = /^([ies])=([a-z0-9]{1,12})$/.exec(part.trim());
    if (!m) continue;
    if (m[1] === 'i' && kind !== 'emoji' && Object.hasOwn(ICONS, m[2])) out.key = m[2];
    if (m[1] === 'e' && kind === 'emoji' && /^\d+$/.test(m[2]) && Number(m[2]) < EMOJI.length) out.key = Number(m[2]);
    if (m[1] === 's' && /^\d$/.test(m[2]) && Number(m[2]) < SIGN_SIZES.length) out.size = Number(m[2]);
  }
  return out;
}
export const formatSign = (kind, { key, size }) => `${kind === 'emoji' ? 'e' : 'i'}=${key};s=${size}`;

/**
 * Cells of a table from the text of a drawing: rows by line breaks, cells by
 * "|", at most NOTE_RULES.rows × NOTE_RULES.cols, short rows padded.
 */
export function parseTable(text, rules = NOTE_RULES) {
  const rows = String(text || '')
    .split('\n')
    .slice(0, rules.rows)
    .map((r) => r.split('|').slice(0, rules.cols).map((c) => c.trim()));
  const cols = Math.max(0, ...rows.map((r) => r.length));
  if (!cols || rows.every((r) => r.every((c) => !c))) return [];
  return rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] || ''));
}
/** The text of a table; "|" and line breaks inside a cell become "/" and a space. Null when it does not fit `max` characters. */
export function formatTable(rows, max = 200) {
  const text = (Array.isArray(rows) ? rows : []).map((r) => r.map((c) => String(c ?? '').replace(/\|/g, '/').replace(/[\r\n]+/g, ' ').trim()).join('|')).join('\n');
  return text.length <= max ? text : null;
}

/** Scales an absolute M/L/Q/Z path of a 20×20 icon to `size` px and moves it to (x, y). */
export function placePath(d, size, x = 0, y = 0) {
  const k = size / 20;
  let axis = 0;
  return String(d).replace(/[MLQZ]|-?\d*\.?\d+/g, (tok) => {
    if (/[MLQZ]/.test(tok)) {
      axis = 0;
      return tok;
    }
    const v = Number(tok) * k + (axis++ % 2 ? y : x);
    return String(Math.round(v * 100) / 100);
  });
}

/** Fat arrow at a point `tip` pointing `dir` ('up', 'down', 'left', 'right'): the polygon and the place of its tail. */
export function arrowMarkShape(tip, dir, size = NOTE_RULES.mark) {
  const s = size;
  const h = s * 0.5;
  const shaft = s * 0.22;
  // Built pointing up (the tip at 0,0, the tail at y = 1.6 s), then turned
  const base = [[0, 0], [h, h], [shaft, h], [shaft, 1.6 * s], [-shaft, 1.6 * s], [-shaft, h], [-h, h]];
  const turn = { up: ([x, y]) => [x, y], down: ([x, y]) => [-x, -y], left: ([x, y]) => [y, -x], right: ([x, y]) => [-y, x] }[dir] || (([x, y]) => [x, y]);
  const pts = base.map((p) => turn(p)).map(([x, y]) => ({ x: tip.x + x, y: tip.y + y }));
  const [tx, ty] = turn([0, 1.6 * s + 4]);
  return { coordinates: pts, tail: { x: tip.x + tx, y: tip.y + ty } };
}

// chart (engine instance) → { ctx, cell } of the terminal that owns it
const envs = new WeakMap();

const CSS = `
.fc-notes-pop { width: 280px; padding: 10px; gap: 8px; }
.fc-notes-pop textarea, .fc-notes-pop input { width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-text) 5%, transparent); color: var(--fc-text); font: inherit; }
.fc-notes-pop textarea { min-height: 72px; resize: vertical; }
.fc-notes-note { color: var(--fc-muted); font-size: 12px; }
.fc-notes-b { display: flex; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
.fc-notes-b button { border: 1px solid var(--fc-line); }
.fc-notes-b .fc-notes-ok { border-color: var(--fc-accent); color: var(--fc-accent); }
.fc-notes-grid { display: grid; gap: 4px; }
.fc-notes-grid button { min-width: 34px; height: 34px; padding: 0; font-size: 20px; line-height: 1; }
.fc-notes-grid button.on { outline: 2px solid var(--fc-accent); }
.fc-notes-grid svg { width: 20px; height: 20px; }
.fc-notes-tbl { display: grid; gap: 3px; }
.fc-notes-tbl input { padding: 3px 5px; font-size: 12px; }
.fc-notes-bad { color: var(--fc-down); font-size: 12px; }
.fc-notes-bad[hidden] { display: none; }
`;

export default {
  name: decl.name,
  order: decl.order,
  strings,
  css: CSS,
  tools: [...NOTE_TOOLS],
  setup(ctx) {
    const { K, T, ui, theme } = ctx;
    let paint = null;
    const colors = () => {
      if (paint) return paint;
      paint = { accent: theme.color('--fc-accent', '#2f81f7'), text: theme.color('--fc-text', '#e6edf3'), bg: theme.bg?.() || theme.color('--fc-bg', '#0d1117'), up: theme.color('--fc-up', '#3fb950'), down: theme.color('--fc-down', '#f85149') };
      return paint;
    };
    ctx.on('cell:look', () => (paint = null));
    ctx.on('theme', () => (paint = null));
    ctx.on('cell:create', (cell) => envs.set(cell.chart, { ctx, cell }));
    const envOf = (chart) => envs.get(chart) || { ctx, cell: null };
    // The translator of the terminal that owns a chart (a page may have several terminals)
    const Tc = (chart) => envs.get(chart)?.ctx || ctx;

    const R = NOTE_RULES;
    const measure = (s, size = F.size, weight = F.weight) => K.utils?.calcTextWidth?.(s, size, weight, theme.font) ?? s.length * size * 0.6;
    // The look of the drawing being drawn (ctx.tools.look: color, width, settings `s`) and its text:
    // size, boldness, fill of the card. Set by `drawn` around every template call — synchronous
    const PLAIN = { color: null, width: 1, size: R.font, weight: 'normal', line: R.line, fill: undefined };
    let F = PLAIN;
    const lookOf = (chart, overlay) => {
      const l = ctx.tools.look?.(chart, overlay) || {};
      const st = l.s || {};
      const size = Math.min(28, Math.max(10, st.ts || R.font));
      const mix = (c, a) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? rgbaOf(c, a) : theme.alpha(c, a));
      return { color: l.color || colors().accent, width: l.width || 1, size, weight: st.bo ? 'bold' : 'normal', line: Math.round(size * 1.34), fill: st.bg === 0 ? 'rgba(0,0,0,0)' : st.f ? mix(st.f, st.a !== undefined ? st.a / 100 : 0.2) : undefined };
    };
    const drawn = (figures) => (args) => {
      F = lookOf(args.chart, args.overlay);
      try {
        return grabbable(figures(args));
      } finally {
        F = PLAIN;
      }
    };
    const colorOf = () => F.color || colors().accent;
    const priceText = (chart, v) => {
      const d = chart?.getSymbol?.()?.pricePrecision ?? 2;
      try {
        return Number(v).toLocaleString(ctx.lang || 'en', { minimumFractionDigits: d, maximumFractionDigits: d });
      } catch {
        return Number(v).toFixed(d);
      }
    };
    const paneOf = (bounding) => ({ width: bounding?.width ?? 0, height: bounding?.height ?? 0 });
    const tiny = (pane) => pane.width < R.tinyW || pane.height < R.tinyH;
    const maxWidth = (pane) => (pane.width && pane.width < R.narrowW ? Math.max(80, Math.min(R.maxW, pane.width * 0.55)) : R.maxW);
    const plainText = () => ({ color: colors().text, size: F.size, weight: F.weight, backgroundColor: 'transparent', borderColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 });

    // A card: a rounded box with the lines of text; `box` — { x, y } of its corner
    const cardSize = (lines) => ({ w: Math.ceil(Math.max(0, ...lines.map((l) => measure(l)))) + 2 * R.pad, h: lines.length * F.line + 2 * R.pad - 4 });
    const card = (lines, box, color, { fill = 0.16, frame = true } = {}) => {
      const out = [{ type: 'rect', attrs: { x: box.x, y: box.y, width: box.w, height: box.h }, styles: { style: frame ? 'stroke_fill' : 'fill', color: F.fill ?? theme.alpha(color, fill), borderColor: color, borderSize: F.width, borderRadius: 4 } }];
      lines.forEach((l, i) => out.push({ type: 'text', attrs: { x: box.x + R.pad, y: box.y + R.pad - 2 + i * F.line, text: l, align: 'left', baseline: 'top' }, styles: plainText() }));
      return out;
    };
    const linesOf = (text, pane, max = R.lines) => wrapText(text, maxWidth(pane) - 2 * R.pad, (s) => measure(s), pane.height < 220 ? Math.min(2, max) : max);
    const dot = (p, color, r = 3.5) => ({ type: 'circle', attrs: { x: p.x, y: p.y, r }, styles: { style: 'fill', color } });
    // Taking a drawing by a click (or a finger): a mark drawn with paths gets a see-through box under it, a small
    // mark or dot — a see-through area of at least R.grab around it; no figure here is marked `ignoreEvent` (draw-style.js, GRAB)
    const hitBox = (x, y, w, h) => DS_hitBox(x, y, w, h, R.grab);
    const grabbable = (out) => DS_grabbable(out, R.grab);
    const iconFigures = (key, size, x, y, color) => (ICONS[key] || []).map((part) => ({ type: 'path', attrs: { x: 0, y: 0, path: placePath(part.d, size, x, y) }, styles: part.f ? { style: 'fill', color: part.ink ? colors().bg : color } : { style: 'stroke', color: part.ink ? colors().bg : color, lineWidth: Math.max(1.5, size / 10) } }));

    // ------------------------------------------------------------ one-point text drawings
    // Note: a marker at the point and a card above-right of it
    const noteFigures = ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const pane = paneOf(bounding);
      const color = colorOf();
      const out = [dot(c[0], color, 4)];
      if (tiny(pane)) return out;
      const lines = linesOf(overlay.extendData, pane);
      if (!lines.length) return out;
      const size = cardSize(lines);
      const box = keepInside({ x: c[0].x + 8, y: c[0].y - size.h - 8, ...size }, pane);
      out.push({ type: 'line', attrs: { coordinates: [c[0], { x: clamp(c[0].x, box.x, box.x + box.w), y: clamp(c[0].y, box.y, box.y + box.h) }] }, styles: { color, style: 'dashed', dashedValue: [2, 2] } }, ...card(lines, box, color));
      return out;
    };

    // Screen drawings: the core turns their shares of the pane into the point — the card stands at it, kept whole inside
    const screenFigures = (bare) => ({ overlay, coordinates: c, bounding }) => {
      const pane = paneOf(bounding);
      if (!c.length || !pane.width) return [];
      const color = colorOf();
      const lines = linesOf(overlay.extendData, pane, tiny(pane) ? 1 : R.lines);
      if (!lines.length) return [dot(c[0], color)];
      const size = cardSize(lines);
      const box = keepInside({ x: c[0].x, y: c[0].y, ...size }, pane);
      if (!bare) return card(lines, box, color);
      // Bare text: a transparent box keeps it easy to take
      return [
        { type: 'rect', attrs: { x: box.x, y: box.y, width: box.w, height: box.h }, styles: { style: 'fill', color: F.fill ?? 'rgba(0,0,0,0.001)' } },
        ...lines.map((l, i) => ({ type: 'text', attrs: { x: box.x + R.pad, y: box.y + R.pad - 2 + i * F.line, text: l, align: 'left', baseline: 'top' }, styles: { ...plainText(), color } })),
      ];
    };

    // Comment: a bubble above the point with its tail at the point
    const bubble = (tip, lines, pane, color, weight) => {
      const size = cardSize(lines);
      const box = keepInside({ x: tip.x - 14, y: tip.y - size.h - 10, ...size }, pane);
      const tx = clamp(tip.x, box.x + 6, box.x + box.w - 6);
      const by = box.y + box.h;
      const out = card(lines, box, color, { fill: weight ? 0.9 : 0.16 });
      if (weight) for (const f of out) if (f.type === 'text') f.styles = { ...f.styles, color: '#fff', weight: 'bold' };
      out.push({ type: 'polygon', attrs: { coordinates: [{ x: tx - 5, y: by }, { x: tx + 5, y: by }, tip] }, styles: { style: 'fill', color: weight ? color : theme.alpha(color, 0.5) } });
      return out;
    };
    const commentFigures = ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const pane = paneOf(bounding);
      const color = colorOf();
      if (tiny(pane)) return [dot(c[0], color)];
      const lines = linesOf(overlay.extendData, pane);
      return lines.length ? bubble(c[0], lines, pane, color, false) : [dot(c[0], color)];
    };
    const priceTagFigures = ({ chart, overlay, coordinates: c, bounding }) => {
      const p = overlay.points?.[0];
      if (!c.length || !fin(p?.value)) return [];
      const pane = paneOf(bounding);
      return tiny(pane) ? [dot(c[0], colorOf())] : bubble(c[0], [priceText(chart, p.value)], pane, colorOf(), true);
    };

    // Pin: a marker; the text shows while the pin is selected
    const markSize = (bounding, size) => (tiny(paneOf(bounding)) ? Math.min(size, 12) : size);
    const pinFigures = ({ chart, overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const color = colorOf();
      const s = markSize(bounding, R.mark + 4);
      const out = [hitBox(c[0].x - s / 2, c[0].y - s, s, s), ...iconFigures('pin', s, c[0].x - s / 2, c[0].y - s, color)];
      const { cell } = envOf(chart);
      const pane = paneOf(bounding);
      if (cell?.selected === overlay.id && !tiny(pane)) {
        const lines = linesOf(overlay.extendData, pane);
        if (lines.length) {
          const size = cardSize(lines);
          out.push(...card(lines, keepInside({ x: c[0].x + 10, y: c[0].y - s - size.h, ...size }, pane), color));
        }
      }
      return out;
    };
    const flagFigures = ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const s = markSize(bounding, R.mark + 6);
      return [hitBox(c[0].x - s * 0.2, c[0].y - s, s, s), ...iconFigures('flag', s, c[0].x - s * 0.2, c[0].y - s, colorOf())];
    };

    // Arrow marks: the tip at the point, an optional text past the tail
    const arrowFigures = (dir) => ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const color = colorOf();
      const pane = paneOf(bounding);
      const shape = arrowMarkShape(c[0], dir, tiny(pane) ? 9 : R.mark);
      const xs = shape.coordinates.map((p) => p.x);
      const ys = shape.coordinates.map((p) => p.y);
      const out = [hitBox(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), { type: 'polygon', attrs: { coordinates: shape.coordinates }, styles: { style: 'fill', color } }];
      const lines = tiny(pane) ? [] : linesOf(overlay.extendData, pane, 2);
      if (lines.length) {
        const align = dir === 'left' ? 'left' : dir === 'right' ? 'right' : 'center';
        const baseline = dir === 'up' ? 'top' : dir === 'down' ? 'bottom' : 'middle';
        lines.forEach((l, i) => {
          const dy = baseline === 'top' ? i * F.line : baseline === 'bottom' ? -(lines.length - 1 - i) * F.line : (i - (lines.length - 1) / 2) * F.line;
          out.push({ type: 'text', attrs: { x: shape.tail.x, y: shape.tail.y + dy, text: l, align, baseline }, styles: { ...plainText(), color } });
        });
      }
      return out;
    };

    // Icon and emoji at the point (centered on it)
    const iconFigs = ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const { key, size } = parseSign(overlay.extendData, 'icon');
      const s = markSize(bounding, SIGN_SIZES[size]);
      return [hitBox(c[0].x - s / 2, c[0].y - s / 2, s, s), ...iconFigures(key, s, c[0].x - s / 2, c[0].y - s / 2, colorOf())];
    };
    const emojiFigs = ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const { key, size } = parseSign(overlay.extendData, 'emoji');
      const s = markSize(bounding, SIGN_SIZES[size]);
      return [hitBox(c[0].x - s / 2, c[0].y - s / 2, s, s), { type: 'text', attrs: { x: c[0].x, y: c[0].y, text: EMOJI[key], align: 'center', baseline: 'middle' }, styles: { ...plainText(), size: s } }];
    };

    // ------------------------------------------------------------ two-point text drawings
    // Callout: point 1 — what is spoken about, point 2 — the box
    const calloutFigures = ({ overlay, coordinates: c, bounding }) => {
      if (!c.length) return [];
      const pane = paneOf(bounding);
      const color = colorOf();
      if (c.length < 2) return [dot(c[0], color)];
      const lines = tiny(pane) ? [] : linesOf(overlay.extendData, pane);
      if (!lines.length) return [{ type: 'line', attrs: { coordinates: [c[0], c[1]] }, styles: { color } }, dot(c[0], color)];
      const size = cardSize(lines);
      const box = keepInside({ x: c[1].x - size.w / 2, y: c[1].y - size.h / 2, ...size }, pane);
      const edge = { x: clamp(c[0].x, box.x, box.x + box.w), y: clamp(c[0].y, box.y, box.y + box.h) };
      return [{ type: 'line', attrs: { coordinates: [c[0], edge] }, styles: { color } }, dot(c[0], color, 3), ...card(lines, box, color)];
    };
    // Price note: point 1 — the anchor (its price is shown), point 2 — the label
    const priceNoteFigures = ({ chart, overlay, coordinates: c, bounding }) => {
      const p = overlay.points?.[0];
      if (!c.length || !fin(p?.value)) return [];
      const color = colorOf();
      if (c.length < 2) return [dot(c[0], color)];
      const pane = paneOf(bounding);
      if (tiny(pane)) return [{ type: 'line', attrs: { coordinates: [c[0], c[1]] }, styles: { color } }, dot(c[0], color, 3)];
      const price = priceText(chart, p.value);
      const extra = tiny(pane) ? [] : linesOf(overlay.extendData, pane, 3);
      const lines = [price, ...extra];
      const size = cardSize(lines);
      const box = keepInside({ x: c[1].x, y: c[1].y - size.h / 2, ...size }, pane);
      const out = [{ type: 'line', attrs: { coordinates: [c[0], { x: box.x, y: clamp(c[1].y, box.y, box.y + box.h) }] }, styles: { color } }, dot(c[0], color, 3), ...card(lines, box, color)];
      const first = out.find((f) => f.type === 'text');
      if (first) first.styles = { ...first.styles, weight: 'bold' };
      return out;
    };

    // Signpost: a plate at the point on a pole from the high (or the low) of its bar
    const barsOf = (chart) => {
      const list = chart?.getDataList?.() || [];
      const raw = envs.get(chart)?.cell?.raw;
      return raw && raw.length === list.length ? raw : list;
    };
    const barAt = (bars, ts) => {
      let lo = 0;
      let hi = bars.length - 1;
      let hit = -1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (bars[m].timestamp <= ts) {
          hit = m;
          lo = m + 1;
        } else hi = m - 1;
      }
      return hit >= 0 ? bars[hit] : null;
    };
    const signpostFigures = ({ chart, overlay, coordinates: c, bounding, yAxis }) => {
      const p = overlay.points?.[0];
      if (!c.length || !p) return [];
      const pane = paneOf(bounding);
      const color = colorOf();
      const bar = fin(p.timestamp) ? barAt(barsOf(chart), p.timestamp) : null;
      const above = !bar || !fin(p.value) || p.value >= (bar.high + bar.low) / 2;
      const footY = bar && yAxis ? yAxis.convertToPixel(above ? bar.high : bar.low) : c[0].y;
      const lines = tiny(pane) ? [] : linesOf(overlay.extendData, pane, 3);
      const out = [{ type: 'line', attrs: { coordinates: [{ x: c[0].x, y: footY }, c[0]] }, styles: { color, size: 2 } }, dot({ x: c[0].x, y: footY }, color, 2.5)];
      if (!lines.length) return [...out, dot(c[0], color, 4)];
      const size = cardSize(lines);
      const box = keepInside({ x: c[0].x - size.w / 2, y: above ? c[0].y - size.h : c[0].y, ...size }, pane);
      out.push(...card(lines, box, color, { fill: 0.9 }));
      for (const f of out) if (f.type === 'text') f.styles = { ...f.styles, color: '#fff' };
      return out;
    };

    // ------------------------------------------------------------ table
    const tableFigures = ({ chart, overlay, coordinates: c, bounding }) => {
      const pane = paneOf(bounding);
      if (!c.length) return [];
      const color = colorOf();
      const rows = parseTable(overlay.extendData);
      if (!rows.length) return [dot(c[0], color)];
      if (tiny(pane)) {
        // A small chart: a mark of the table, its cells would cover the candles
        const at = keepInside({ x: c[0].x, y: c[0].y, w: 12, h: 10 }, pane);
        return [hitBox(at.x, at.y, 12, 10), { type: 'rect', attrs: { x: at.x, y: at.y, width: 12, height: 10 }, styles: { style: 'stroke_fill', color: theme.alpha(color, 0.25), borderColor: color, borderSize: 1 } }, { type: 'line', attrs: [{ coordinates: [{ x: at.x, y: at.y + 5 }, { x: at.x + 12, y: at.y + 5 }] }, { coordinates: [{ x: at.x + 6, y: at.y }, { x: at.x + 6, y: at.y + 10 }] }], styles: { color } }];
      }
      const shown = rows;
      const limit = R.maxW / 2;
      const cut = (s) => wrapText(s, limit, (x) => measure(x), 1)[0] || '';
      const cells = shown.map((r) => r.map(cut));
      const widths = cells[0].map((_, j) => Math.ceil(Math.max(R.cell, ...cells.map((r) => measure(r[j] || '') + 2 * R.pad))));
      const w = widths.reduce((a, b) => a + b, 0);
      const h = cells.length * (F.line + 6);
      const box = keepInside({ x: c[0].x, y: c[0].y, w, h }, pane);
      const out = [{ type: 'rect', attrs: { x: box.x, y: box.y, width: w, height: h }, styles: { style: 'stroke_fill', color: F.fill ?? theme.alpha(colors().bg, 0.88), borderColor: color, borderSize: F.width, borderRadius: 2 } }];
      // The first row is the head: a tint of the drawing color
      out.push({ type: 'rect', attrs: { x: box.x, y: box.y, width: w, height: F.line + 6 }, styles: { style: 'fill', color: theme.alpha(color, 0.22) } });
      const grid = [];
      let x = box.x;
      for (let j = 0; j < widths.length - 1; j++) {
        x += widths[j];
        grid.push({ coordinates: [{ x, y: box.y }, { x, y: box.y + h }] });
      }
      for (let i = 1; i < cells.length; i++) grid.push({ coordinates: [{ x: box.x, y: box.y + i * (F.line + 6) }, { x: box.x + w, y: box.y + i * (F.line + 6) }] });
      if (grid.length) out.push({ type: 'line', attrs: grid, styles: { color: theme.alpha(color, 0.5), size: 1 } });
      cells.forEach((r, i) => {
        let cx = box.x;
        r.forEach((t, j) => {
          if (t) out.push({ type: 'text', attrs: { x: cx + R.pad, y: box.y + i * (F.line + 6) + 3, text: t, align: 'left', baseline: 'top' }, styles: { ...plainText(), weight: i === 0 ? 'bold' : F.weight } });
          cx += widths[j];
        });
      });
      return out;
    };

    // ------------------------------------------------------------ templates
    const one = (name, figures, { axis = false, point = true, extra = {} } = {}) => K.registerOverlay({ name, totalStep: 2, needDefaultPointFigure: point, needDefaultXAxisFigure: axis, needDefaultYAxisFigure: axis, createPointFigures: drawn(figures), ...extra });
    const two = (name, figures) => K.registerOverlay({ name, totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false, createPointFigures: drawn(figures) });
    one('noteCard', noteFigures);
    one('anchoredNote', screenFigures(false));
    one('anchoredText', screenFigures(true));
    one('commentBubble', commentFigures);
    one('priceTag', priceTagFigures, { axis: true });
    one('signpost', signpostFigures, { axis: true });
    one('pinMark', pinFigures);
    one('flagMark', flagFigures);
    for (const dir of ['Up', 'Down', 'Left', 'Right']) one(`arrowMark${dir}`, arrowFigures(dir.toLowerCase()));
    one('iconMark', iconFigs);
    one('emojiMark', emojiFigs);
    // A new table starts with two columns and two rows to fill
    const newTable = {
      extra: {
        onDrawing: ({ chart, overlay }) => {
          if (typeof overlay.extendData !== 'string' || !overlay.extendData) overlay.extendData = formatTable([[`${Tc(chart).T('Column')} 1`, `${Tc(chart).T('Column')} 2`], ['…', '…']]);
        },
      },
    };
    one('tableNote', tableFigures, newTable);
    one('anchoredTable', tableFigures, newTable);
    two('callout', calloutFigures);
    two('priceNote', priceNoteFigures);

    // ------------------------------------------------------------ settings windows
    const field = (box, tag, value, max) => {
      const input = ui.el(tag);
      if (tag === 'input') input.type = 'text';
      input.maxLength = max;
      input.value = value;
      box.appendChild(input);
      return input;
    };
    const buttons = (box, pairs) => {
      const row = ui.el('div', 'fc-notes-b');
      for (const [title, fn, ok] of pairs) {
        const b = ui.btn(`fc-tb${ok ? ' fc-notes-ok' : ''}`, ui.esc(title));
        b.addEventListener('click', fn);
        row.appendChild(b);
      }
      box.appendChild(row);
    };
    // The text of a tool whose text is optional (a pin, an arrow, a price note): the core's
    // "Edit text" is for the tools that ask for a text before the first click
    const editText = ({ overlay, button, setText }) => {
      ui.openPop(button, 'fc-notes-pop', (box) => {
        box.appendChild(ui.el('b', '', ui.esc(T('Text'))));
        const area = field(box, 'textarea', typeof overlay.extendData === 'string' ? overlay.extendData : '', 200);
        const submit = () => {
          setText(area.value.replace(/\r/g, '').slice(0, 200));
          ui.closePop();
        };
        buttons(box, [[T('Apply'), submit, true]]);
        area.focus?.();
      });
    };
    const iconTitle = { star: T('Star'), heart: T('Heart'), check: T('Check mark'), cross: T('Cross'), bolt: T('Lightning'), warning: T('Warning'), circle: T('Circle'), fire: T('Fire'), flag: T('Flag'), pin: T('Pin'), bell: T('Bell'), up: T('Up'), down: T('Down'), eye: T('Eye') };
    const chooseSign = (kind) => ({ overlay, button, setText }) => {
      const cur = parseSign(overlay.extendData, kind);
      ui.openPop(button, 'fc-notes-pop', (box) => {
        box.appendChild(ui.el('b', '', ui.esc(kind === 'emoji' ? T('Emoji') : T('Icon'))));
        const grid = ui.el('div', 'fc-notes-grid');
        grid.style.gridTemplateColumns = 'repeat(6, 1fr)';
        const keys = kind === 'emoji' ? EMOJI.map((_, i) => i) : ICON_KEYS;
        for (const key of keys) {
          const b = ui.btn(`fc-ib${key === cur.key ? ' on' : ''}`, '', kind === 'emoji' ? EMOJI[key] : iconTitle[key] || key);
          if (kind === 'emoji') b.textContent = EMOJI[key];
          else b.innerHTML = ui.icon(ICONS[key].map((p) => `<path d="${p.d}"${p.f ? ' fill="currentColor"' : ''}/>`).join(''));
          b.addEventListener('click', () => {
            setText(formatSign(kind, { ...cur, key }));
            ui.closePop();
          });
          grid.appendChild(b);
        }
        box.appendChild(grid);
        const sizes = ui.el('div', 'fc-notes-b');
        SIGN_SIZES.forEach((s, i) => {
          const b = ui.btn(`fc-tf${i === cur.size ? ' on' : ''}`, ui.esc(String(s)), T('Size'));
          b.addEventListener('click', () => {
            setText(formatSign(kind, { ...cur, size: i }));
            ui.closePop();
          });
          sizes.appendChild(b);
        });
        box.appendChild(sizes);
      });
    };
    const editTable = ({ overlay, button, setText }) => {
      let rows = parseTable(overlay.extendData);
      if (!rows.length) rows = [['', ''], ['', '']];
      ui.openPop(button, 'fc-notes-pop', (box) => {
        const draw = () => {
          box.textContent = '';
          box.appendChild(ui.el('b', '', ui.esc(T('Table'))));
          const grid = ui.el('div', 'fc-notes-tbl');
          grid.style.gridTemplateColumns = `repeat(${rows[0].length}, 1fr)`;
          rows.forEach((r, i) => r.forEach((v, j) => {
            const input = field(grid, 'input', v, 40);
            input.addEventListener('input', () => (rows[i][j] = input.value));
          }));
          box.appendChild(grid);
          const bad = ui.el('div', 'fc-notes-bad', ui.esc(T('The table is too long: shorten the cells')));
          bad.hidden = true;
          box.appendChild(bad);
          buttons(box, [
            [T('+ row'), () => rows.length < R.rows && (rows.push(rows[0].map(() => '')), draw())],
            [T('+ column'), () => rows[0].length < R.cols && (rows.forEach((r) => r.push('')), draw())],
            [T('− row'), () => rows.length > 1 && (rows.pop(), draw())],
            [T('− column'), () => rows[0].length > 1 && (rows.forEach((r) => r.pop()), draw())],
            [T('Apply'), () => {
              const text = formatTable(rows, 200);
              bad.hidden = text !== null;
              if (text === null) return;
              setText(text);
              ui.closePop();
            }, true],
          ]);
        };
        draw();
      });
    };
    // ------------------------------------------------------------ toolbar
    const I = (inner) => ui.icon(inner);
    const pen = I('<path d="M4 16l1-4 8-8 3 3-8 8z"/><path d="M11 6l3 3"/>');
    const textAction = { title: T('Edit text'), icon: pen, onClick: editText };
    const tableAction = { title: T('Edit table'), icon: pen, onClick: editTable };
    // Own buttons on the bar of a drawing: the optional text, the icon or emoji, the cells
    const ACTIONS = {
      priceNote: [textAction], pinMark: [textAction], arrowMarkUp: [textAction], arrowMarkDown: [textAction], arrowMarkLeft: [textAction], arrowMarkRight: [textAction],
      iconMark: [{ title: T('Choose icon'), icon: I('<rect x="3" y="3" width="6" height="6"/><rect x="11" y="3" width="6" height="6"/><rect x="3" y="11" width="6" height="6"/><rect x="11" y="11" width="6" height="6"/>'), onClick: chooseSign('icon') }],
      emojiMark: [{ title: T('Choose emoji'), icon: I('<circle cx="10" cy="10" r="7"/><path d="M7 12q3 3 6 0"/>'), onClick: chooseSign('emoji') }],
      tableNote: [tableAction], anchoredTable: [tableAction],
    };
    const titles = {
      noteCard: T('Note'), anchoredNote: T('Anchored note'), anchoredText: T('Anchored text'), callout: T('Callout'), commentBubble: T('Comment'), priceTag: T('Price tag'), priceNote: T('Price note'),
      signpost: T('Signpost'), pinMark: T('Pin'), tableNote: T('Table'), anchoredTable: T('Anchored table'), flagMark: T('Flag mark'), arrowMarkUp: T('Arrow mark up'), arrowMarkDown: T('Arrow mark down'),
      arrowMarkLeft: T('Arrow mark left'), arrowMarkRight: T('Arrow mark right'), iconMark: T('Icon'), emojiMark: T('Emoji'),
    };
    // Sections of the group menu — phrases of this module
    const SUBS = { Notes: T('Notes'), Marks: T('Marks') };
    for (const { group, name, title, sub, ...more } of NOTE_DECL) ctx.tools.add(group, { name, title: titles[name] || title, icon: I(NOTE_ICONS[name]), sub: SUBS[sub] || sub, ...more, ...(ACTIONS[name] ? { actions: ACTIONS[name] } : {}) });
  },
};
