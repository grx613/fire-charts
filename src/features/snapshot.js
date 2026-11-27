// Fire Charts feature: the "Snapshot" button — the chart as a PNG file.
//
// With no options it is the bare picture of the active chart, exactly as the
// engine draws it. A host that wants its name on every picture passes
//   createFireChart(el, { brand: { text: 'My Terminal', url: 'example.com', logo: '/logo.svg' } })
// and the snapshot becomes a composed picture: a header (symbol, interval,
// date), all the charts on screen, a strip with the logo, the name and the
// address at the bottom and a pale mark under the candles (so a cropped
// picture still says where it is from). Nothing is drawn over the candles.
//
// Module options (features: { snapshot: { … } }):
//   header: true | false   the header strip; on by default when there is a brand
//   all: true | false      every chart of the tab (default with a brand) or the active one only
//
// Other modules reuse the picture through the named exports below
// (features/share.js does) and may paint onto it: the event 'snapshot:draw'
// gets { cell, g, width, height, ratio } with the 2D context moved to the
// top-left corner of the chart, in CSS pixels. Canvases a module put into
// cell.box are copied by themselves.
//
// Host API: chart.snapshot.blob({ all?, header? }) → Promise<Blob>, chart.snapshot.save().
import { parseTf } from '../intervals.js';
import strings from './snapshot.i18n.js';

/** Sizes of the composed picture, CSS pixels. */
export const SNAPSHOT = { header: 40, footer: 42, pad: 12, maxRatio: 3, maxSide: 8192, markMax: 76, markMin: 14 };

// One line of text: control characters and runs of white space become a single space
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).trim() : '');

/**
 * The host's brand as the pictures use it: { text, url, logo } or null.
 * `url` is what is printed (no protocol), `logo` — an image address or
 * anything a canvas can draw (an <img>, a <canvas>, an ImageBitmap).
 */
export function brandOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = clean(raw.text, 40);
  const url = clean(raw.url, 80).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const logo = typeof raw.logo === 'string' ? raw.logo.trim().slice(0, 100_000) : raw.logo && typeof raw.logo === 'object' ? raw.logo : null;
  if (!text && !url && !logo) return null;
  return { text, url, logo: logo || null };
}

/**
 * Geometry of the picture: the chart area of `width` × `height` CSS pixels
 * between an optional header and an optional brand strip, and a pixel ratio
 * that keeps the canvas within what browsers can encode.
 */
export function snapshotLayout({ width, height, header = false, brand = false, ratio = 1 } = {}) {
  const w = Math.max(1, Math.round(Number(width) || 0));
  const h = Math.max(1, Math.round(Number(height) || 0));
  const top = header ? SNAPSHOT.header : 0;
  const bottom = brand ? SNAPSHOT.footer : 0;
  const total = top + h + bottom;
  const want = Math.min(SNAPSHOT.maxRatio, Math.max(1, Number(ratio) || 1));
  return { width: w, height: total, top, bottom, ratio: Math.min(want, SNAPSHOT.maxSide / w, SNAPSHOT.maxSide / total), area: { x: 0, y: top, width: w, height: h } };
}

/** Font size of the pale mark in the middle of a chart `width` × `height` CSS pixels. */
export const markSize = (width, height) => Math.round(Math.max(SNAPSHOT.markMin, Math.min(SNAPSHOT.markMax, width * 0.085, height * 0.2)));

/** `value` cut to fit `max` (with an ellipsis); `measure(text)` gives a width. */
export function fitText(value, max, measure) {
  const s = String(value ?? '');
  if (!s || measure(s) <= max) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(`${s.slice(0, mid)}…`) <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${s.slice(0, lo).trimEnd()}…` : '';
}

/** What a picture says about a chart: { sym, name, tf } — ticker, full name, interval title. */
export function captionOf(cell, L = {}) {
  const ref = String(cell?.st?.ref || '');
  const sym = String(cell?.info?.sym || (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref));
  const name = String(cell?.info?.name || '');
  const tf = String(cell?.st?.tf || '');
  return { sym, name: name === sym ? '' : name, tf: String((L.tf || {})[tf] || customTf(tf, L.loc)) };
}
// A custom interval ("45min", "3h", "2d") as its button shows it: the number and the unit letter of the locale
const UNIT_WORD = { s: 'second', min: 'minute', h: 'hour', d: 'day', w: 'week', mo: 'month' };
function customTf(tf, loc = {}) {
  const p = parseTf(tf);
  if (!p) return tf;
  return p.unit === 'mo' && p.n === 12 ? `1${loc.year || 'Y'}` : `${p.n}${loc[UNIT_WORD[p.unit]] || p.unit}`;
}

/** Date and time of the picture in the language of the terminal. */
export function stampOf(lang, date = new Date()) {
  const opts = { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat(lang, opts).format(date);
  } catch {
    return new Intl.DateTimeFormat('en', opts).format(date);
  }
}

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    if (!/^data:/i.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('snapshot: image'));
    img.src = src;
  });

/**
 * The composed picture as a canvas. `cells` — the charts to show (one, or
 * all the charts of the tab as they stand in the grid), `brand` — brandOf(),
 * `header` — the strip with the symbol, the interval and the date.
 */
export async function snapshotCanvas(ctx, { cells = [ctx.active()], brand = brandOf(ctx.opts.brand), header = Boolean(brand) } = {}) {
  const list = cells.filter(Boolean);
  if (!list.length) throw new Error('snapshot: no chart');
  const many = list.length > 1;
  // One chart is its plot only (the header names it); several keep their places in the grid
  const frame = (many ? list[0].box.parentNode : list[0].holder).getBoundingClientRect();
  const lay = snapshotLayout({ width: frame.width, height: frame.height, header, brand: Boolean(brand), ratio: globalThis.devicePixelRatio || 1 });
  const { theme, L } = ctx;
  const colors = { bg: theme.bg(), text: theme.color('--fc-text', '#e6edf3'), muted: theme.color('--fc-muted', '#8b949e'), accent: theme.color('--fc-accent', '#2f81f7'), line: theme.color('--fc-line', 'rgba(128,128,128,.3)') };
  const font = (weight, size) => `${weight} ${size}px ${theme.font}`;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(lay.width * lay.ratio);
  canvas.height = Math.round(lay.height * lay.ratio);
  const g = canvas.getContext('2d');
  g.scale(lay.ratio, lay.ratio);
  g.fillStyle = colors.bg;
  g.fillRect(0, 0, lay.width, lay.height);
  g.textBaseline = 'middle';
  const pad = SNAPSHOT.pad;
  const width = (s) => g.measureText(s).width;
  // Pieces of one line, left to right: [text, font, color]
  const row = (parts, x, y, max) => {
    for (const [s, f, c] of parts) {
      if (!s || x >= max) continue;
      g.font = f;
      g.fillStyle = c;
      const shown = fitText(s, max - x, width);
      g.fillText(shown, x, y);
      x += width(shown) + 8;
    }
  };
  const hline = (y) => {
    g.fillStyle = colors.line;
    g.fillRect(0, y, lay.width, 1);
  };

  // Pictures of the charts first (they load asynchronously), with a clear
  // background: the mark goes under the candles, not over them
  const shots = await Promise.all(list.map((c) => loadImage(c.chart.getConvertPictureUrl(true, 'png', 'rgba(0,0,0,0)'))));

  if (header) {
    const y = lay.top / 2;
    const stamp = stampOf(ctx.lang);
    g.font = font(500, 13);
    const stampW = Math.min(width(stamp), lay.width * 0.45);
    g.fillStyle = colors.muted;
    g.textAlign = 'right';
    g.fillText(fitText(stamp, stampW, width), lay.width - pad, y);
    g.textAlign = 'left';
    const max = lay.width - pad - stampW - 12;
    if (many) row([[[...new Set(list.map((c) => captionOf(c, L).sym))].join(' · '), font(700, 15), colors.text]], pad, y, max);
    else {
      const cap = captionOf(list[0], L);
      row([[cap.sym, font(700, 16), colors.text], [cap.tf, font(600, 13), colors.accent], [cap.name, font(500, 13), colors.muted]], pad, y, max);
    }
    hline(lay.top - 1);
  }

  if (many) {
    // The gaps of the grid are lines between the charts
    g.fillStyle = colors.line;
    g.fillRect(0, lay.top, lay.width, lay.area.height);
  }
  list.forEach((cell, i) => {
    const box = (many ? cell.box : cell.holder).getBoundingClientRect();
    const plot = cell.holder.getBoundingClientRect();
    const bx = box.left - frame.left;
    const by = box.top - frame.top + lay.top;
    const px = plot.left - frame.left;
    const py = plot.top - frame.top + lay.top;
    g.fillStyle = colors.bg;
    g.fillRect(bx, by, box.width, box.height);
    if (many && plot.top - box.top > 8) {
      // The header of a chart in the grid: ticker, interval, name
      const cap = captionOf(cell, L);
      row([[cap.sym, font(700, 13), colors.text], [cap.tf, font(600, 12), colors.accent], [cap.name, font(500, 12), colors.muted]], bx + 8, by + (plot.top - box.top) / 2, bx + box.width - 8);
      g.fillStyle = colors.line;
      g.fillRect(bx, py - 1, box.width, 1);
    }
    if (brand && (brand.text || brand.url)) {
      const size = markSize(plot.width, plot.height);
      g.fillStyle = theme.alpha(colors.text, 0.07);
      g.textAlign = 'center';
      const cx = px + plot.width / 2;
      const cy = py + plot.height / 2;
      if (brand.text) {
        g.font = font(800, size);
        g.fillText(fitText(brand.text, plot.width - 24, width), cx, brand.url ? cy - size * 0.2 : cy);
      }
      if (brand.url) {
        g.font = font(700, Math.max(11, Math.round(size * 0.4)));
        g.fillText(fitText(brand.url, plot.width - 24, width), cx, brand.text ? cy + size * 0.62 : cy);
      }
      g.textAlign = 'left';
    }
    g.drawImage(shots[i], px, py, plot.width, plot.height);
    // Layers other modules keep over the chart as their own canvases
    for (const layer of cell.box.querySelectorAll('canvas')) {
      if (cell.holder.contains(layer) || !layer.width || !layer.height) continue;
      const r = layer.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) g.drawImage(layer, r.left - frame.left, r.top - frame.top + lay.top, r.width, r.height);
    }
    g.save();
    g.translate(px, py);
    ctx.emit('snapshot:draw', { cell, g, width: plot.width, height: plot.height, ratio: lay.ratio });
    g.restore();
    g.textBaseline = 'middle';
    g.textAlign = 'left';
  });

  if (brand) {
    const top = lay.height - lay.bottom;
    hline(top);
    const y = top + lay.bottom / 2 + 0.5;
    let x = pad;
    const size = 22;
    let logo = null;
    try {
      logo = typeof brand.logo === 'string' ? await loadImage(brand.logo) : brand.logo;
      if (logo) g.drawImage(logo, x, y - size / 2, size, size);
    } catch {
      logo = null; // a picture without the logo is better than no picture
    }
    if (logo) x += size + 8;
    g.font = font(600, 13);
    const urlW = brand.url ? Math.min(width(brand.url), lay.width * 0.5) : 0;
    if (brand.url) {
      g.fillStyle = theme.alpha(colors.text, 0.86);
      g.textAlign = 'right';
      g.fillText(fitText(brand.url, urlW, width), lay.width - pad, y);
      g.textAlign = 'left';
    }
    row([[brand.text, font(800, 15), colors.text]], x, y, lay.width - pad - urlW - (urlW ? 12 : 0));
  }
  return canvas;
}

/** The composed picture as a PNG blob (the options of snapshotCanvas). */
export async function snapshotBlob(ctx, opts) {
  const canvas = await snapshotCanvas(ctx, opts);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('snapshot: encode'))), 'image/png'));
}

export default {
  name: 'snapshot',
  order: 800,
  strings,
  setup(ctx) {
    const { T, ui } = ctx;
    const cfg = ctx.config;
    const brand = brandOf(ctx.opts.brand);
    const header = cfg.header ?? Boolean(brand);
    const composed = Boolean(brand) || cfg.header === true || cfg.all === true;
    const bare = (cell) => ui.download(cell.chart.getConvertPictureUrl(true, 'png', ctx.theme.bg()), `${ui.fileBase(cell)}.png`);
    const blob = ({ all = cfg.all !== false, header: head = header, cell = ctx.active() } = {}) => snapshotBlob(ctx, { cells: all ? ctx.cells() : [cell], brand, header: head });
    const save = async (cell = ctx.active()) => {
      if (!cell) return;
      try {
        const url = URL.createObjectURL(await blob({ cell }));
        ui.download(url, `${ui.fileBase(cell)}.png`);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch {
        bare(cell); // the composed picture failed (a foreign logo, a huge canvas): the plain one still works
      }
    };
    ui.topButton({
      side: 'right',
      icon: ui.icon('<rect x="3" y="6" width="14" height="10" rx="2"/><circle cx="10" cy="11" r="2.500"/><path d="M7 6l1-2h4l1 2"/>'),
      title: T('Snapshot'),
      priority: 25,
      onClick: (button, cell) => {
        if (!cell) return;
        if (composed) save(cell);
        else bare(cell);
      },
    });
    ctx.expose({ snapshot: { blob, save } });
  },
};
