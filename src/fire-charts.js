// Fire Charts — a ready-made trading chart terminal for the browser:
// tabs, up to four charts on screen, drawing tools, 45 indicators, chart
// types and scales, snapshot and CSV export, state saved locally and
// (optionally) to your backend. You bring the data through a small datafeed
// object; the library does the rest.
//
// Built on the open-source KLineChart engine (Apache-2.0), which draws the
// candles, axes, crosshair, built-in indicators and basic lines. Everything
// on top — the app shell, extra indicators and shapes, persistence, themes —
// is this library. License: MIT-0 (free, no attribution required).
//
// Files: fire-charts.js (this module), calc.js (pure math and state),
// i18n.js (en, ru, es, fr), fire-charts.css. Docs: docs/API.md.

import * as C from './calc.js';
import { LOCALES } from './i18n.js';

export const VERSION = '0.1.0';
export { C as calc, LOCALES };

const DEFAULT_POLL = { intraday: 20_000, daily: 60_000 };

/**
 * Create a chart terminal inside `root` (give the element a height).
 * See docs/API.md for every option. Returns a small control object.
 */
export async function createFireChart(root, opts = {}) {
  const K = opts.klinecharts || globalThis.klinecharts;
  if (!root) throw new Error('fire-charts: container element is required');
  if (!K) throw new Error('fire-charts: KLineChart engine not found (load vendor/klinecharts.min.js or pass options.klinecharts)');
  const feed = opts.datafeed;
  if (!feed || typeof feed.resolveSymbol !== 'function' || typeof feed.getBars !== 'function') throw new Error('fire-charts: options.datafeed with resolveSymbol() and getBars() is required');
  const lang = opts.locale || 'en';
  const L = { ...LOCALES.en, ...(LOCALES[lang] || {}), ...((opts.locales || {})[lang] || {}) };
  const STR = { ...(L.strings || {}), ...(opts.strings || {}) };
  const T = (s) => STR[s] ?? s;
  const defaults = Array.isArray(opts.defaults) ? opts.defaults : [];
  const poll = { ...DEFAULT_POLL, ...(opts.poll || {}) };
  const CHUNK = opts.chunk || 700;
  const HISTORY_CHUNK = opts.historyChunk || 1000;
  root.classList.add('fc-app');
  if (opts.theme === 'light') root.classList.add('fc-light');
  const el = (tag, cls, html) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const svg = (d, extra = '') => `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}${extra}</svg>`;
  const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.6" fill="currentColor" stroke="none"/>`;

  // ---------------------------------------------------------------- state
  // One object: tabs with cells, drawings per symbol, drawing options.
  // `storage` keeps it locally (localStorage by default), `sync` — remotely.
  const storageKey = opts.storageKey || C.STATE_KEY;
  const storage =
    opts.storage === null
      ? { load: () => null, save: () => {} }
      : opts.storage || {
          load: () => {
            try {
              return JSON.parse(localStorage.getItem(storageKey) || 'null');
            } catch {
              return null;
            }
          },
          save: (st) => {
            try {
              localStorage.setItem(storageKey, JSON.stringify(st));
            } catch {
              // storage is closed or full: keep working until the tab is closed
            }
          },
        };
  const sync = opts.sync || null;
  let me = false;
  let state = C.normState(storage.load(), defaults);
  let postTimer = 0;
  const post = () => {
    clearTimeout(postTimer);
    if (!me || !sync?.save) return;
    postTimer = setTimeout(() => Promise.resolve(sync.save(state)).catch(() => {}), opts.syncDelay ?? 3000);
  };
  const save = () => {
    state.at = Date.now();
    storage.save(state);
    post();
  };
  const tab = () => state.tabs.find((t) => t.id === state.cur) || state.tabs[0];
  const cellState = () => tab().cells[tab().on] || tab().cells[0];

  // ---------------------------------------------------------------- symbols
  const infoCache = new Map();
  const symbolInfo = (ref) => {
    if (!infoCache.has(ref)) {
      infoCache.set(
        ref,
        Promise.resolve()
          .then(() => feed.resolveSymbol(ref))
          .catch(() => null)
          .then((j) => {
            if (!j) infoCache.delete(ref);
            return j ? { ref, sym: ref, name: '', ...j } : null;
          })
      );
    }
    return infoCache.get(ref);
  };
  const shortRef = (ref) => (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref);

  // ---------------------------------------------------------------- theme
  // Chart colors are read from CSS variables on the container (--fc-bg,
  // --fc-text, --fc-muted, --fc-accent, --fc-up, --fc-down), so the terminal
  // follows the host page theme.
  const cssVar = (name, fb) => getComputedStyle(root).getPropertyValue(name).trim() || fb;
  const rgba = (hex, a) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const probe = el('span');
  probe.style.display = 'none';
  root.appendChild(probe);
  const color = (name, fb) => {
    probe.style.color = '';
    probe.style.color = cssVar(name, fb);
    return getComputedStyle(probe).color || fb;
  };
  const alpha = (c, a) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return rgba(c, a);
    const [r, g, b] = m[1].split(',').map((x) => Number.parseFloat(x));
    return `rgba(${r},${g},${b},${a})`;
  };
  const LINE_COLORS = ['#f5a524', '#a16ee8', '#3b9eff', '#e5488d', '#19c3c0', '#8bc34a', '#ff7043', '#9e9e9e'];
  const DRAW_COLORS = ['', '#f5a524', '#3fb950', '#f85149', '#a16ee8', '#e5488d', '#9e9e9e'];
  const FONT = 'Inter, system-ui, sans-serif';
  const X_PATH = 'M3 3 L9 9 M9 3 L3 9';
  const GEAR_PATH = 'M6 3.2 A2.8 2.8 0 1 0 6 8.8 A2.8 2.8 0 1 0 6 3.2 M6 0.5 V2 M6 10 V11.5 M0.5 6 H2 M10 6 H11.5';
  function themeStyles(type, multi = false) {
    const up = color('--fc-up', '#3fb950');
    const down = color('--fc-down', '#f85149');
    const text = color('--fc-muted', '#8b949e');
    const strong = color('--fc-text', '#e6edf3');
    const accent = color('--fc-accent', '#2f81f7');
    const grid = alpha(strong, 0.07);
    const axis = alpha(strong, 0.16);
    const bg = color('--fc-bg', '#161b22');
    const kind = { candle: 'candle_solid', hollow: 'candle_up_stroke', bars: 'ohlc', line: 'area', area: 'area', heikin: 'candle_solid' }[type] || 'candle_solid';
    const feature = (id, path) => ({ id, position: 'right', marginLeft: 6, marginTop: 3, marginRight: 0, marginBottom: 0, paddingLeft: 1, paddingTop: 1, paddingRight: 1, paddingBottom: 1, size: 12, color: text, activeColor: strong, backgroundColor: 'transparent', activeBackgroundColor: alpha(strong, 0.12), borderRadius: 3, type: 'path', content: { style: 'stroke', path, lineWidth: 1.2 } });
    const tipText = { size: 12, family: FONT, weight: 'normal', color: text, marginLeft: 8, marginTop: 4, marginRight: 4, marginBottom: 2 };
    const crossText = { color: bg, family: FONT, borderColor: strong, backgroundColor: strong };
    return {
      grid: { horizontal: { color: grid, style: 'solid' }, vertical: { color: grid, style: 'solid' } },
      candle: {
        type: kind,
        bar: { upColor: up, downColor: down, noChangeColor: text, upBorderColor: up, downBorderColor: down, noChangeBorderColor: text, upWickColor: up, downWickColor: down, noChangeWickColor: text },
        area: { lineSize: 2, lineColor: accent, backgroundColor: type === 'line' ? [{ offset: 0, color: 'rgba(0,0,0,0)' }, { offset: 1, color: 'rgba(0,0,0,0)' }] : [{ offset: 0, color: alpha(accent, 0.02) }, { offset: 1, color: alpha(accent, 0.28) }], point: { color: accent, rippleColor: alpha(accent, 0.3) } },
        priceMark: {
          high: { color: text, textFamily: FONT },
          low: { color: text, textFamily: FONT },
          last: { upColor: up, downColor: down, noChangeColor: text, text: { family: FONT, color: '#fff' } },
        },
        tooltip: {
          showRule: multi ? 'follow_cross' : 'always',
          title: { ...tipText, size: 13, color: strong, show: !multi },
          legend: { ...tipText, template: [
            { title: `${L.loc.open} `, value: '{open}' }, { title: `${L.loc.high} `, value: '{high}' }, { title: `${L.loc.low} `, value: '{low}' }, { title: `${L.loc.close} `, value: '{close}' }, { title: `${L.loc.change} `, value: '{change}' }, { title: `${L.loc.volume} `, value: '{volume}' },
          ] },
        },
      },
      indicator: {
        ohlc: { upColor: alpha(up, 0.7), downColor: alpha(down, 0.7), noChangeColor: text },
        bars: [{ style: 'fill', borderStyle: 'solid', borderSize: 1, borderDashedValue: [2, 2], upColor: alpha(up, 0.55), downColor: alpha(down, 0.55), noChangeColor: text }],
        lines: LINE_COLORS.map((c) => ({ style: 'solid', smooth: false, size: 1, dashedValue: [2, 2], color: c })),
        tooltip: { title: tipText, legend: tipText, features: [feature('gear', GEAR_PATH), feature('close', X_PATH)] },
      },
      xAxis: { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text, family: FONT } },
      yAxis: { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text, family: FONT } },
      separator: { color: axis, activeBackgroundColor: alpha(accent, 0.12) },
      crosshair: {
        horizontal: { line: { color: alpha(strong, 0.45) }, text: crossText },
        vertical: { line: { color: alpha(strong, 0.45) }, text: crossText },
      },
      overlay: {
        point: { color: accent, borderColor: alpha(accent, 0.35), activeColor: accent, activeBorderColor: alpha(accent, 0.35) },
        line: { color: accent, size: 1.5 },
        rect: { style: 'stroke_fill', color: alpha(accent, 0.14), borderColor: accent },
        polygon: { style: 'stroke_fill', color: alpha(accent, 0.14), borderColor: accent },
        circle: { style: 'stroke_fill', color: alpha(accent, 0.14), borderColor: accent },
        arc: { color: accent },
        text: { family: FONT, color: '#fff', borderColor: accent, backgroundColor: accent },
      },
    };
  }
  const bgColor = () => color('--fc-bg', '#161b22');

  // ---------------------------------------------------------------- engine: locale, indicators, shapes
  const LOCALE = `fire-${lang}`;
  K.registerLocale(LOCALE, L.loc);
  for (const ind of C.EXTRA_INDICATORS) {
    K.registerIndicator({
      name: ind.name,
      shortName: ind.name,
      series: ind.main ? 'price' : 'normal',
      calcParams: ind.params,
      precision: 2,
      shouldOhlc: Boolean(ind.main),
      figures: ind.lines.map(([key, title]) => ({ key, title: `${title}: `, type: 'line' })),
      calc: (dataList, indicator) => ind.calc(dataList, indicator.calcParams.length ? indicator.calcParams : ind.params),
    });
  }
  const MAIN_INDICATORS = ['MA', 'EMA', 'SMA', 'BBI', 'BOLL', 'SAR', ...C.EXTRA_INDICATORS.filter((x) => x.main).map((x) => x.name)];
  const SUB_INDICATORS = ['VOL', 'MACD', 'RSI', 'KDJ', 'CCI', 'DMI', 'WR', 'OBV', 'MTM', 'ROC', 'TRIX', 'AO', 'BIAS', 'BRAR', 'CR', 'PSY', 'DMA', 'VR', 'EMV', 'PVT', 'AVP', ...C.EXTRA_INDICATORS.filter((x) => !x.main).map((x) => x.name)];
  const indTitle = (n) => (L.ind || {})[n] || n;

  const priceText = (chart, v) => Number(v).toFixed(chart.getSymbol()?.pricePrecision ?? 2);
  const rectOf = (a, b) => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
  K.registerOverlay({
    name: 'rect', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => (c.length > 1 ? [{ type: 'polygon', attrs: { coordinates: rectOf(c[0], c[1]) }, styles: { style: 'stroke_fill' } }] : []),
  });
  K.registerOverlay({
    name: 'circle', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => (c.length > 1 ? [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) }, styles: { style: 'stroke_fill' } }] : []),
  });
  K.registerOverlay({
    name: 'triangle', totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => (c.length > 2 ? [{ type: 'polygon', attrs: { coordinates: c }, styles: { style: 'stroke_fill' } }] : c.length > 1 ? [{ type: 'line', attrs: { coordinates: c } }] : []),
  });
  K.registerOverlay({
    name: 'arrow', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c }) => {
      if (c.length < 2) return [];
      const ang = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
      const head = (d) => ({ x: c[1].x - 11 * Math.cos(ang + d), y: c[1].y - 11 * Math.sin(ang + d) });
      return [{ type: 'line', attrs: [{ coordinates: c }, { coordinates: [head(0.45), c[1], head(-0.45)] }] }];
    },
  });
  K.registerOverlay({
    name: 'fibExt', totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, overlay, bounding }) => {
      const p = overlay.points;
      if (c.length < 3) return c.length > 1 ? [{ type: 'line', attrs: { coordinates: c } }] : [];
      const dy = c[1].y - c[0].y;
      const dv = p[1].value - p[0].value;
      const lines = [];
      const texts = [];
      for (const k of [0, 0.618, 1, 1.272, 1.618, 2, 2.618]) {
        const y = c[2].y + dy * k;
        lines.push({ coordinates: [{ x: c[2].x, y }, { x: bounding.width, y }] });
        texts.push({ x: c[2].x, y, text: `${priceText(chart, p[2].value + dv * k)} (${(k * 100).toFixed(1)}%)`, baseline: 'bottom' });
      }
      return [{ type: 'line', attrs: [{ coordinates: [c[0], c[1], c[2]] }], styles: { style: 'dashed' } }, { type: 'line', attrs: lines }, { type: 'text', isCheckEvent: false, attrs: texts }];
    },
  });
  K.registerOverlay({
    name: 'measure', totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates: c, overlay }) => {
      const p = overlay.points;
      if (c.length < 2) return [];
      const d = p[1].value - p[0].value;
      const pct = p[0].value ? (d / p[0].value) * 100 : 0;
      const bars = Math.abs((p[1].dataIndex ?? 0) - (p[0].dataIndex ?? 0));
      const sign = d >= 0 ? '+' : '−';
      const text = `${sign}${priceText(chart, Math.abs(d))} (${sign}${Math.abs(pct).toFixed(2)}%) · ${bars} ${T('bars')}`;
      return [
        { type: 'polygon', attrs: { coordinates: rectOf(c[0], c[1]) }, styles: { style: 'stroke_fill' } },
        { type: 'text', isCheckEvent: false, attrs: { x: (c[0].x + c[1].x) / 2, y: Math.min(c[0].y, c[1].y) - 6, text, align: 'center', baseline: 'bottom' } },
      ];
    },
  });
  K.registerOverlay({
    name: 'note', totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates: c, overlay }) => (c.length ? [{ type: 'text', attrs: { x: c[0].x + 8, y: c[0].y, text: String(overlay.extendData || ''), baseline: 'middle' } }] : []),
  });

  const P = {
    cursor: svg('<path d="M5 3l9 8-4.2.6L12 16l-1.8.8-2.1-4.3L5 15z"/>'),
    segment: svg(`<path d="M4 15L16 5"/>${dot(4, 15)}${dot(16, 5)}`),
    rayLine: svg(`<path d="M4 15L18 3.5"/>${dot(4, 15)}${dot(10, 10)}`),
    straightLine: svg(`<path d="M2 16.5L18 3.5"/>${dot(7, 12.5)}${dot(13, 7.5)}`),
    hline: svg(`<path d="M2 10h16"/>${dot(10, 10)}`),
    hray: svg(`<path d="M5 10h13"/>${dot(5, 10)}`),
    hseg: svg(`<path d="M4 10h12"/>${dot(4, 10)}${dot(16, 10)}`),
    vline: svg(`<path d="M10 2v16"/>${dot(10, 10)}`),
    vray: svg(`<path d="M10 15V2"/>${dot(10, 15)}`),
    vseg: svg(`<path d="M10 4v12"/>${dot(10, 4)}${dot(10, 16)}`),
    priceLine: svg('<path d="M2 10h10"/><path d="M12 7h6v6h-6z"/>'),
    arrow: svg('<path d="M4 15L15 5"/><path d="M10 5h5v5"/>'),
    channel: svg(`<path d="M3 13L15 4M5 17L17 8"/>${dot(3, 13)}${dot(15, 4)}`),
    priceChannel: svg('<path d="M3 12L17 5M3 16L17 9M3 8L17 1" />'),
    fib: svg('<path d="M3 4h14M3 8h14M3 12h14M3 16h14"/><path d="M5 16L15 4" stroke-dasharray="2 2"/>'),
    fibExt: svg('<path d="M3 15l5-8 4 5"/><path d="M12 12h6M12 8h6M12 4h6"/>'),
    rect: svg('<rect x="3.5" y="5" width="13" height="10" rx="1"/>'),
    circle: svg('<circle cx="10" cy="10" r="6.5"/>'),
    triangle: svg('<path d="M10 4l7 12H3z"/>'),
    brush: svg('<path d="M3 15c3-1 3-5 6-5s2 4 5 3 3-6 3-8"/>'),
    note: svg('<path d="M5 5h10M10 5v11"/>'),
    annotation: svg('<path d="M10 16V9"/><path d="M4 3h12v6H4z"/>'),
    tag: svg('<path d="M3 7h9l4 3-4 3H3z"/>'),
    measure: svg('<path d="M3 13L13 3l4 4L7 17z"/><path d="M6.5 12.5l1.5 1.5M9 10l1.5 1.5M11.5 7.500l1.5 1.5"/>'),
    magnet: svg('<path d="M5 4v6a5 5 0 0010 0V4h-3v6a2 2 0 01-4 0V4z"/>'),
    keep: svg('<path d="M4 16l3-1 8-8-2-2-8 8z"/><path d="M12 6l2 2"/><path d="M3 4h4M5 2v4"/>'),
    lock: svg('<rect x="5" y="9" width="10" height="7" rx="1.5"/><path d="M7 9V7a3 3 0 016 0v2"/>'),
    hide: svg('<path d="M2.500 10s3-5 7.500-5 7.500 5 7.500 5-3 5-7.500 5-7.500-5-7.500-5z"/><circle cx="10" cy="10" r="2"/><path d="M4 16L16 4"/>'),
    trash: svg('<path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.600L14 6"/>'),
    undo: svg('<path d="M7 5L3 9l4 4"/><path d="M3 9h8a5 5 0 010 10H9" transform="translate(0 -3)"/>'),
    redo: svg('<path d="M13 5l4 4-4 4"/><path d="M17 9H9a5 5 0 000 10h2" transform="translate(0 -3)"/>'),
    plus: svg('<path d="M10 4v12M4 10h12"/>'),
    search: svg('<circle cx="9" cy="9" r="5"/><path d="M13 13l4 4"/>'),
    ind: svg('<path d="M3 15l4-6 3 3 3-7 4 6"/><path d="M3 18h14"/>'),
    cam: svg('<rect x="3" y="6" width="14" height="10" rx="2"/><circle cx="10" cy="11" r="2.500"/><path d="M7 6l1-2h4l1 2"/>'),
    csv: svg('<path d="M10 3v9M6.500 8.500L10 12l3.500-3.500"/><path d="M4 15h12"/>'),
    full: svg('<path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/>'),
    l1: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/>'),
    l2h: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12"/>'),
    l2v: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M3 10h14"/>'),
    l4: svg('<rect x="3" y="4" width="14" height="12" rx="1.500"/><path d="M10 4v12M3 10h14"/>'),
    candle: svg('<path d="M6 3v14M14 3v14"/><rect x="4" y="6" width="4" height="7" fill="currentColor"/><rect x="12" y="8" width="4" height="5"/>'),
  };
  // Left toolbar: group → tools as [engine overlay name, title, icon]
  const TOOL_GROUPS = [
    { key: 'lines', tools: [
      ['segment', 'Trend line', P.segment], ['rayLine', 'Ray', P.rayLine], ['straightLine', 'Extended line', P.straightLine], ['arrow', 'Arrow', P.arrow],
      ['horizontalStraightLine', 'Horizontal line', P.hline], ['horizontalRayLine', 'Horizontal ray', P.hray], ['horizontalSegment', 'Horizontal segment', P.hseg],
      ['verticalStraightLine', 'Vertical line', P.vline], ['verticalRayLine', 'Vertical ray', P.vray], ['verticalSegment', 'Vertical segment', P.vseg],
      ['priceLine', 'Price line', P.priceLine],
    ] },
    { key: 'channels', tools: [['parallelStraightLine', 'Parallel channel', P.channel], ['priceChannelLine', 'Price channel', P.priceChannel]] },
    { key: 'fib', tools: [['fibonacciLine', 'Fibonacci retracement', P.fib], ['fibExt', 'Fibonacci extension', P.fibExt]] },
    { key: 'shapes', tools: [['rect', 'Rectangle', P.rect], ['circle', 'Circle', P.circle], ['triangle', 'Triangle', P.triangle], ['brush', 'Brush', P.brush]] },
    { key: 'text', tools: [['note', 'Text', P.note], ['simpleAnnotation', 'Label', P.annotation], ['simpleTag', 'Price label', P.tag]] },
    { key: 'measure', tools: [['measure', 'Measure', P.measure]] },
  ];
  const TEXT_TOOLS = new Set(['note', 'simpleAnnotation', 'simpleTag']);
  const lastTool = {};

  root.textContent = '';
  root.appendChild(probe);
  // ---------------------------------------------------------------- shell
  const tabsBar = el('div', 'fc-tabs');
  const topBar = el('div', 'fc-top');
  const body = el('div', 'fc-body');
  const tools = el('div', 'fc-tools');
  const grid = el('div', 'fc-grid');
  const bottom = el('div', 'fc-bottom');
  body.append(tools, grid);
  root.append(tabsBar, topBar, body, bottom);
  const btn = (cls, html, title) => {
    const b = el('button', cls, html);
    b.type = 'button';
    if (title) {
      b.title = title;
      b.setAttribute('aria-label', title);
    }
    return b;
  };

  let pop = null;
  const closePop = () => {
    pop?.remove();
    pop = null;
  };
  function openPop(anchor, cls, fill) {
    const same = pop && pop._anchor === anchor;
    closePop();
    if (same) return null;
    pop = el('div', `fc-pop ${cls || ''}`);
    pop._anchor = anchor;
    fill(pop);
    root.appendChild(pop);
    const a = anchor.getBoundingClientRect();
    const r = root.getBoundingClientRect();
    const side = cls?.includes('fc-pop-side');
    let left = side ? a.right - r.left + 6 : a.left - r.left;
    let top = side ? a.top - r.top : a.bottom - r.top + 6;
    left = Math.max(6, Math.min(left, r.width - pop.offsetWidth - 6));
    top = Math.max(6, Math.min(top, r.height - pop.offsetHeight - 6));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    return pop;
  }
  const onDocPointer = (e) => {
    if (pop && !pop.contains(e.target) && !pop._anchor.contains(e.target)) closePop();
  };
  document.addEventListener('pointerdown', onDocPointer);

  // info, gen, timer }
  // ---------------------------------------------------------------- charts of the current tab
  // cells: live charts { st (cell state), box, chart (KLineChart instance), info, gen, timer }
  let cells = [];
  const active = () => cells[tab().on] || cells[0];

  async function loadBars(cell, { before = null, n = CHUNK } = {}) {
    const info = cell.info || (cell.info = await symbolInfo(cell.st.ref));
    if (!info) throw new Error('symbol');
    const got = (await feed.getBars({ symbol: info, tf: cell.st.tf, before, limit: n })) || {};
    return { bars: Array.isArray(got.bars) ? got.bars : [], more: Boolean(got.more), pending: Boolean(got.pending) };
  }
  const shown = (cell, bars) => (cell.st.type === 'heikin' ? C.heikinAshi(bars) : bars);
  const note = (cell, text) => {
    cell.msg.textContent = text || '';
    cell.msg.hidden = !text;
  };

  // Data loader for the engine. In KLineChart 10 setSymbol(), setPeriod() and
  // setDataLoader() each restart loading, so the first chunk is fetched in
  // loadCell() before them, and every loader remembers its load number `my`:
  // a stale loader stays silent. Never call setSymbol() from inside getBars —
  // the chart would reload forever and wipe the drawings.
  function loaderOf(cell, my, first) {
    return {
      getBars: async ({ type, timestamp, callback }) => {
        if (my !== cell.gen) return;
        if (type === 'backward') return callback([], { backward: false });
        try {
          const init = type === 'init';
          const got = init && first ? first : await loadBars(cell, init || !timestamp ? {} : { before: timestamp, n: HISTORY_CHUNK });
          first = null;
          if (my !== cell.gen) return;
          if (init) {
            cell.raw = got.bars;
            note(cell, got.bars.length ? '' : T('No data for this interval'));
          } else cell.raw = got.bars.concat(cell.raw || []);
          callback(shown(cell, got.bars), { forward: got.more, backward: false });
          if (init) afterInit(cell);
        } catch {
          if (my !== cell.gen) return;
          if (type === 'init') note(cell, T('Could not load'));
          callback([], { forward: false, backward: false });
        }
      },
      subscribeBar: ({ callback }) => {
        clearInterval(cell.timer);
        if (my !== cell.gen) return;
        cell.timer = setInterval(async () => {
          if (document.hidden || my !== cell.gen || !cell.raw?.length) return;
          try {
            const { bars } = await loadBars(cell, { n: 20 });
            if (my !== cell.gen) return;
            const last = cell.raw[cell.raw.length - 1].timestamp;
            for (const b of bars) {
              if (b.timestamp < last) continue;
              if (b.timestamp === cell.raw[cell.raw.length - 1].timestamp) cell.raw[cell.raw.length - 1] = b;
              else cell.raw.push(b);
              callback(cell.st.type === 'heikin' ? C.heikinAshi(cell.raw.slice(-60)).pop() : b);
            }
          } catch {
          }
        }, C.isDaily(cell.st.tf) ? poll.daily : poll.intraday);
      },
      unsubscribeBar: () => {
        if (my === cell.gen) clearInterval(cell.timer);
      },
    };
  }

  function applyIndicators(cell) {
    cell.chart.removeIndicator();
    for (const x of cell.st.inds) {
      const create = { name: x.n };
      if (x.p?.length) create.calcParams = x.p;
      if (x.main) cell.chart.createIndicator({ ...create, paneId: 'candle_pane' }, true);
      else {
        const paneId = subPane(x.n);
        cell.chart.createIndicator({ ...create, paneId }, false);
        cell.chart.setPaneOptions({ id: paneId, height: x.n === 'VOL' ? 72 : 96, minHeight: 40 });
      }
    }
  }
  const subPane = (name) => `sub_${name}`;
  const paneOf = (x) => (x.main ? 'candle_pane' : subPane(x.n));
  const scaleName = (s) => ({ normal: 'normal', log: 'logarithm', percent: 'percentage' })[s] || 'normal';
  function applyLook(cell) {
    cell.chart.setStyles(themeStyles(cell.st.type, tab().cells.length > 1));
    cell.chart.overrideYAxis({ paneId: 'candle_pane', name: scaleName(cell.st.scale) });
  }

  // Drawings ↔ state. A point is [timestamp, price]; drawings belong to the
  // symbol and show on every chart and interval of that symbol.
  const DRAW_GROUP = 'draw';
  const overlayMode = () => ['normal', 'weak_magnet', 'strong_magnet'][state.opts.magnet] || 'normal';
  const stylesOf = (c) => (c ? { line: { color: c }, rect: { borderColor: c, color: rgba(c, 0.14) }, polygon: { borderColor: c, color: rgba(c, 0.14) }, circle: { borderColor: c, color: rgba(c, 0.14) }, point: { color: c, borderColor: rgba(c, 0.35), activeColor: c, activeBorderColor: rgba(c, 0.35) }, text: { backgroundColor: c, borderColor: c } } : null);
  const overlayEvents = (cell) => ({
    onDrawEnd: () => {
      commitDrawings(cell);
      if (state.opts.keep && cell.tool) startTool(cell, cell.tool);
      else setTool(null);
    },
    onPressedMoveEnd: () => commitDrawings(cell),
    onRemoved: () => {
      if (!cell.silent) commitDrawings(cell);
      if (cell.selected) selectOverlay(cell, null);
    },
    onSelected: (e) => selectOverlay(cell, e.overlay),
    onDeselected: () => selectOverlay(cell, null),
  });
  function serialize(cell) {
    const out = [];
    for (const o of cell.chart.getOverlays({ groupId: DRAW_GROUP })) {
      if (o.isDrawing?.()) continue;
      const d = C.normDrawing({ n: o.name, p: o.points.map((p) => [p.timestamp ?? null, p.value ?? null]), t: typeof o.extendData === 'string' ? o.extendData : '', c: o.extendData?.c || cell.colors.get(o.id) || '', lock: o.lock && !state.opts.lock });
      if (d) out.push(d);
    }
    return out;
  }
  function drawFromState(cell) {
    cell.silent = true;
    cell.chart.removeOverlay({ groupId: DRAW_GROUP });
    cell.silent = false;
    cell.colors = new Map();
    for (const d of state.draw[cell.st.ref] || []) {
      const id = cell.chart.createOverlay({
        name: d.n,
        groupId: DRAW_GROUP,
        points: d.p.map(([timestamp, value]) => ({ ...(timestamp !== null ? { timestamp } : {}), ...(value !== null ? { value } : {}) })),
        extendData: d.t || undefined,
        styles: stylesOf(d.c),
        lock: Boolean(d.lock) || state.opts.lock,
        visible: !state.opts.hide,
        mode: overlayMode(),
        ...overlayEvents(cell),
      });
      if (id && d.c) cell.colors.set(id, d.c);
    }
  }
  // Undo / redo history of drawings, per symbol
  const hist = new Map();
  const histOf = (ref) => {
    if (!hist.has(ref)) hist.set(ref, { undo: [], redo: [] });
    return hist.get(ref);
  };
  function commitDrawings(cell, { keepRedo = false } = {}) {
    const ref = cell.st.ref;
    const next = serialize(cell);
    const prev = state.draw[ref] || [];
    if (JSON.stringify(next) === JSON.stringify(prev)) return;
    const h = histOf(ref);
    h.undo.push(prev);
    if (h.undo.length > 60) h.undo.shift();
    if (!keepRedo) h.redo = [];
    if (next.length) state.draw[ref] = next;
    else delete state.draw[ref];
    save();
    for (const other of cells) if (other !== cell && other.st.ref === ref) drawFromState(other);
    syncButtons();
  }
  function stepHistory(dir) {
    const cell = active();
    if (!cell) return;
    const ref = cell.st.ref;
    const h = histOf(ref);
    const from = dir < 0 ? h.undo : h.redo;
    const to = dir < 0 ? h.redo : h.undo;
    if (!from.length) return;
    to.push(state.draw[ref] || []);
    const next = from.pop();
    if (next.length) state.draw[ref] = next;
    else delete state.draw[ref];
    save();
    for (const c of cells) if (c.st.ref === ref) drawFromState(c);
    syncButtons();
  }

  const selBar = el('div', 'fc-sel');
  selBar.hidden = true;
  root.appendChild(selBar);
  function selectOverlay(cell, overlay) {
    cell.selected = overlay ? overlay.id : null;
    if (!overlay) {
      selBar.hidden = true;
      return;
    }
    selBar.textContent = '';
    for (const c of DRAW_COLORS) {
      const b = btn(`fc-sw${(cell.colors.get(overlay.id) || '') === c ? ' on' : ''}`, '', c ? c : T('Theme color'));
      b.style.setProperty('--sw', c || 'var(--fc-accent)');
      b.addEventListener('click', () => {
        if (c) cell.colors.set(overlay.id, c);
        else cell.colors.delete(overlay.id);
        cell.chart.overrideOverlay({ id: overlay.id, styles: stylesOf(c) || themeStyles(cell.st.type).overlay });
        commitDrawings(cell);
        selectOverlay(cell, overlay);
      });
      selBar.appendChild(b);
    }
    const del = btn('fc-ib', P.trash, T('Delete'));
    del.addEventListener('click', () => cell.chart.removeOverlay({ id: overlay.id }));
    selBar.appendChild(del);
    selBar.hidden = false;
  }

  function afterInit(cell) {
    drawFromState(cell);
    if (cell.wantRange) {
      const key = cell.wantRange;
      cell.wantRange = null;
      fitRange(cell, key);
    }
  }

  function makeCell(st, i) {
    const box = el('div', 'fc-cell');
    const head = el('button', 'fc-cell-h');
    head.type = 'button';
    const holder = el('div', 'fc-chart');
    const msg = el('div', 'fc-msg');
    msg.hidden = true;
    box.append(head, holder, msg);
    grid.appendChild(box);
    const chart = K.init(holder, {
      locale: LOCALE,
      styles: themeStyles(st.type),
      timezone: C.isDaily(st.tf) ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      formatter: { formatDate: ({ dateTimeFormat, timestamp, template }) => K.utils.formatDate(dateTimeFormat, timestamp, C.isDaily(st.tf) ? template.replace(/\s*HH:mm(:ss)?/, '') || 'YYYY-MM-DD' : template) },
    });
    const cell = { st, box, head, holder, msg, chart, info: null, gen: 0, timer: 0, raw: [], colors: new Map(), selected: null, tool: null, silent: false, wantRange: null };
    box.addEventListener('pointerdown', () => activate(i), true);
    head.addEventListener('click', () => {
      activate(i);
      openSearch(head);
    });
    chart.subscribeAction('onIndicatorTooltipFeatureClick', (d) => {
      const name = d?.indicator?.name;
      if (!name) return;
      const idx = cell.st.inds.findIndex((x) => x.n === name && Boolean(x.main) === (d.paneId === 'candle_pane'));
      if (idx < 0) return;
      if (d.feature?.id === 'close') {
        cell.st.inds.splice(idx, 1);
        chart.removeIndicator({ paneId: d.paneId, name });
        save();
      } else if (d.feature?.id === 'gear') openIndicators(indBtn, name);
    });
    return cell;
  }
  async function loadCell(cell) {
    const my = ++cell.gen;
    clearInterval(cell.timer);
    note(cell, T('Loading…'));
    const info = (cell.info = await symbolInfo(cell.st.ref));
    if (my !== cell.gen) return;
    cell.head.innerHTML = info ? `<b>${esc(info.sym)}</b><span>${esc(info.name === info.sym ? '' : info.name)}</span><i>${esc(tfShort(cell.st.tf))}</i>` : `<b>${esc(cell.st.ref)}</b>`;
    if (!info) {
      note(cell, T('Could not load'));
      return;
    }
    if (info.tfs?.length && !info.tfs.includes(cell.st.tf)) cell.st.tf = info.tfs.includes(info.tf) ? info.tf : info.tfs[info.tfs.length - 1];
    cell.head.querySelector('i').textContent = tfShort(cell.st.tf);
    if (cell === active()) syncTop();
    let first = null;
    try {
      first = await loadBars(cell);
      if (!first.bars.length && first.pending) {
        await new Promise((res) => setTimeout(res, 4000));
        if (my !== cell.gen) return;
        first = await loadBars(cell);
      }
    } catch {
      first = null;
    }
    if (my !== cell.gen) return;
    if (!first) {
      note(cell, T('Could not load'));
      return;
    }
    cell.chart.setTimezone(C.isDaily(cell.st.tf) ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    applyLook(cell);
    cell.chart.setSymbol({ ticker: info.label || cell.st.ref, pricePrecision: C.precisionOf(first.bars[first.bars.length - 1]?.close), volumePrecision: 0 });
    cell.chart.setPeriod(C.periodOf(cell.st.tf));
    applyIndicators(cell);
    cell.chart.setDataLoader(loaderOf(cell, my, first));
  }
  const tfShort = (tf) => (L.tfShort || {})[tf] || tf;

  function buildGrid() {
    for (const c of cells) {
      clearInterval(c.timer);
      c.gen++;
      K.dispose(c.holder);
    }
    cells = [];
    grid.textContent = '';
    const t = tab();
    grid.className = `fc-grid fc-l-${t.layout}`;
    t.cells.forEach((st, i) => cells.push(makeCell(st, i)));
    cells.forEach((c) => loadCell(c));
    markActive();
    syncAll();
  }
  function markActive() {
    cells.forEach((c, i) => c.box.classList.toggle('on', i === tab().on && cells.length > 1));
  }
  function activate(i) {
    if (tab().on === i) return;
    setTool(null);
    tab().on = i;
    markActive();
    syncAll();
    save();
  }
  const resizeWatch = new ResizeObserver(() => cells.forEach((c) => c.chart.resize()));
  resizeWatch.observe(grid);

  // ---------------------------------------------------------------- tabs
  const tabLabel = (t) => t.name || [...new Set(t.cells.map((c) => shortRef(c.ref)))].join(' · ');
  function renderTabs() {
    tabsBar.textContent = '';
    const list = el('div', 'fc-tablist');
    list.setAttribute('role', 'tablist');
    for (const t of state.tabs) {
      const b = el('div', `fc-tab${t.id === state.cur ? ' on' : ''}`);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', t.id === state.cur ? 'true' : 'false');
      const name = btn('fc-tab-n', esc(tabLabel(t)));
      name.addEventListener('click', () => {
        if (state.cur === t.id) return;
        state.cur = t.id;
        save();
        setTool(null);
        renderTabs();
        buildGrid();
      });
      name.addEventListener('dblclick', () => {
        const v = prompt(T('Tab name'), t.name || tabLabel(t));
        if (v === null) return;
        if (v.trim()) t.name = v.trim().slice(0, C.LIMITS.name);
        else delete t.name;
        save();
        renderTabs();
      });
      b.appendChild(name);
      if (state.tabs.length > 1) {
        const x = btn('fc-tab-x', '×', T('Close tab'));
        x.addEventListener('click', () => {
          const i = state.tabs.indexOf(t);
          state.tabs.splice(i, 1);
          if (state.cur === t.id) {
            state.cur = state.tabs[Math.max(0, i - 1)].id;
            buildGrid();
          }
          save();
          renderTabs();
        });
        b.appendChild(x);
      }
      list.appendChild(b);
    }
    const add = btn('fc-tab-add', P.plus, T('New tab'));
    add.addEventListener('click', () => {
      if (state.tabs.length >= C.LIMITS.tabs) return;
      const src = cellState();
      const t = { id: C.newId(), layout: '1', cells: [C.normCell({ ...src, inds: src.inds })], on: 0 };
      state.tabs.push(t);
      state.cur = t.id;
      save();
      renderTabs();
      buildGrid();
      openSearch(symBtn);
    });
    list.appendChild(add);
    const status = el('div', 'fc-status');
    status.innerHTML = me
      ? `<span>${esc(T('Saved to your account'))}</span>`
      : `<span>${esc(T('Saved in this browser'))}</span>${opts.loginUrl ? ` <a href="${esc(typeof opts.loginUrl === 'function' ? opts.loginUrl() : opts.loginUrl)}">${esc(T('Sign in'))}</a>` : ''}`;
    tabsBar.append(list, status);
    list.querySelector('.fc-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------------------------------------------------------------- top bar
  const symBtn = btn('fc-sym', '', T('Symbol search'));
  const tfBox = el('div', 'fc-tfs');
  const typeBtn = btn('fc-ib fc-tb', P.candle, T('Chart type'));
  const indBtn = btn('fc-tb', `${P.ind}<span>${esc(T('Indicators'))}</span>`, T('Indicators'));
  const layBtn = btn('fc-ib fc-tb', P.l1, T('Layout'));
  const undoBtn = btn('fc-ib fc-tb', P.undo, T('Undo'));
  const redoBtn = btn('fc-ib fc-tb', P.redo, T('Back'));
  const camBtn = btn('fc-ib fc-tb', P.cam, T('Snapshot'));
  const csvBtn = btn('fc-ib fc-tb', P.csv, T('Download data (CSV)'));
  const fullBtn = btn('fc-ib fc-tb', P.full, T('Full screen'));
  const pageLink = el('a', 'fc-tb fc-page');
  const sep = () => el('span', 'fc-sep');
  topBar.append(symBtn, sep(), tfBox, sep(), typeBtn, indBtn, layBtn, sep(), undoBtn, redoBtn, el('span', 'fc-grow'), pageLink, camBtn, csvBtn, fullBtn);

  function syncTop() {
    const cell = active();
    if (!cell) return;
    const info = cell.info;
    symBtn.innerHTML = `${P.search}<b>${esc(info?.sym || shortRef(cell.st.ref))}</b><span>${esc(info && info.name !== info.sym ? info.name : '')}</span>`;
    tfBox.textContent = '';
    for (const tf of info?.tfs || [cell.st.tf]) {
      const b = btn(`fc-tf${tf === cell.st.tf ? ' on' : ''}`, esc(tfShort(tf)), (L.tf || {})[tf] || tf);
      b.addEventListener('click', () => setTf(cell, tf));
      tfBox.appendChild(b);
    }
    tfBox.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    pageLink.hidden = !info?.href;
    if (info?.href) {
      pageLink.href = info.href;
      pageLink.textContent = T('Symbol page');
    }
    layBtn.innerHTML = P[`l${tab().layout}`] || P.l1;
    scaleBox.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === cell.st.scale));
  }
  function syncButtons() {
    const cell = active();
    const h = cell ? histOf(cell.st.ref) : { undo: [], redo: [] };
    undoBtn.disabled = !h.undo.length;
    redoBtn.disabled = !h.redo.length;
  }
  function syncAll() {
    syncTop();
    syncButtons();
    syncTools();
    syncUrl();
  }
  // Keep the page address in sync with the active chart (options.urlParam)
  function syncUrl() {
    const cell = active();
    if (!cell || !opts.urlParam) return;
    try {
      const u = new URL(location.href);
      u.searchParams.set(opts.urlParam, cell.st.ref);
      history.replaceState(history.state, '', u.pathname + u.search.replace(/%3A/gi, ':') + u.hash);
    } catch {
      // the address is a convenience, not a requirement
    }
  }
  function setTf(cell, tf) {
    if (cell.st.tf === tf) return;
    cell.st.tf = tf;
    save();
    loadCell(cell);
  }
  function setRef(cell, ref) {
    if (cell.st.ref === ref) return;
    setTool(null);
    cell.st.ref = ref;
    save();
    loadCell(cell).then(() => {
      renderTabs();
      syncAll();
    });
  }

  typeBtn.addEventListener('click', () =>
    openPop(typeBtn, 'fc-menu', (p) => {
      for (const [k, label] of [['candle', 'Candles'], ['hollow', 'Hollow candles'], ['bars', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['heikin', 'Heikin Ashi']]) {
        const b = btn(`fc-mi${active().st.type === k ? ' on' : ''}`, esc(T(label)));
        b.addEventListener('click', () => {
          const cell = active();
          const reload = (cell.st.type === 'heikin') !== (k === 'heikin');
          cell.st.type = k;
          save();
          closePop();
          if (reload) loadCell(cell);
          else applyLook(cell);
        });
        p.appendChild(b);
      }
    })
  );
  layBtn.addEventListener('click', () =>
    openPop(layBtn, 'fc-menu', (p) => {
      for (const [k, label] of [['1', 'One chart'], ['2h', 'Two side by side'], ['2v', 'Two stacked'], ['4', 'Four charts']]) {
        const b = btn(`fc-mi${tab().layout === k ? ' on' : ''}`, `${P[`l${k}`]}<span>${esc(T(label))}</span>`);
        b.addEventListener('click', () => {
          const t = tab();
          const n = C.LAYOUTS[k];
          t.layout = k;
          while (t.cells.length < n) t.cells.push(C.normCell(JSON.parse(JSON.stringify(t.cells[t.cells.length - 1]))));
          t.cells.length = n;
          t.on = Math.min(t.on, n - 1);
          save();
          closePop();
          renderTabs();
          buildGrid();
        });
        p.appendChild(b);
      }
    })
  );
  undoBtn.addEventListener('click', () => stepHistory(-1));
  redoBtn.addEventListener('click', () => stepHistory(1));
  const download = (href, name) => {
    const a = el('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const fileBase = (cell) => `${cell.st.ref.replace(':', '-')}-${cell.st.tf}`;
  camBtn.addEventListener('click', () => {
    const cell = active();
    if (cell) download(cell.chart.getConvertPictureUrl(true, 'png', bgColor()), `${fileBase(cell)}.png`);
  });
  csvBtn.addEventListener('click', () => {
    const cell = active();
    if (!cell?.raw?.length) return;
    const url = URL.createObjectURL(new Blob([C.toCsv(cell.raw, C.isDaily(cell.st.tf))], { type: 'text/csv' }));
    download(url, `${fileBase(cell)}.csv`);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (root.requestFullscreen) root.requestFullscreen().catch(() => root.classList.toggle('fc-full'));
    else root.classList.toggle('fc-full');
  });

  // ---------------------------------------------------------------- symbol search
  let searchSeq = 0;
  function openSearch(anchor) {
    const p = openPop(anchor, 'fc-search', (box) => {
      box.innerHTML = `<input type="search" class="fc-in" placeholder="${esc(T('Name or ticker'))}" aria-label="${esc(T('Symbol search'))}" autocomplete="off" spellcheck="false"><div class="fc-res" role="listbox"></div>`;
    });
    if (!p) return;
    const input = p.querySelector('input');
    const res = p.querySelector('.fc-res');
    const pick = (ref) => {
      closePop();
      setRef(active(), ref);
    };
    const show = (items, hint) => {
      res.textContent = '';
      if (hint) res.appendChild(el('div', 'fc-hint', esc(hint)));
      for (const it of items) {
        const b = btn('fc-ri', `<b>${esc(it.sym || shortRef(it.ref))}</b><span>${esc(it.name || '')}</span><i>${esc(it.tag || '')}</i>`);
        b.setAttribute('role', 'option');
        b.addEventListener('click', () => pick(it.ref));
        res.appendChild(b);
      }
      if (!items.length && !hint) res.appendChild(el('div', 'fc-hint', esc(T('Nothing found'))));
    };
    const quick = async () => {
      const refs = [...new Set([...state.tabs.flatMap((t) => t.cells.map((c) => c.ref)), ...defaults])].slice(0, 12);
      const infos = await Promise.all(refs.map(symbolInfo));
      if (!input.value.trim()) show(infos.filter(Boolean).map((i) => ({ ref: i.ref, name: i.name, tag: i.tag || '' })), T('Recent'));
    };
    quick();
    let timer = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) return quick();
      const my = ++searchSeq;
      timer = setTimeout(async () => {
        try {
          const items = feed.searchSymbols ? await feed.searchSymbols(q) : [];
          if (my === searchSeq) show((items || []).slice(0, 30));
        } catch {
          if (my === searchSeq) show([]);
        }
      }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') res.querySelector('.fc-ri')?.click();
      if (e.key === 'Escape') closePop();
    });
    input.focus();
  }
  symBtn.addEventListener('click', () => openSearch(symBtn));

  // ---------------------------------------------------------------- indicators dialog
  function openIndicators(anchor, focusName = '') {
    const cell = active();
    const p = openPop(anchor, 'fc-inds', () => {});
    if (!p) return;
    const render = () => {
      p.textContent = '';
      const input = el('input', 'fc-in');
      input.type = 'search';
      input.placeholder = T('Find an indicator');
      input.setAttribute('aria-label', T('Find an indicator'));
      p.appendChild(input);
      if (cell.st.inds.length) {
        p.appendChild(el('div', 'fc-hint', esc(T('On this chart'))));
        cell.st.inds.forEach((x, i) => {
          const row = el('div', `fc-ia${x.n === focusName ? ' focus' : ''}`);
          row.appendChild(el('b', '', esc(x.n)));
          const def = defaultParams(x.n);
          const cur = x.p?.length ? x.p : def;
          cur.forEach((v, k) => {
            const inp = el('input', 'fc-ip');
            inp.type = 'number';
            inp.step = 'any';
            inp.value = v;
            inp.setAttribute('aria-label', `${x.n} ${k + 1}`);
            inp.addEventListener('change', () => {
              const n = Number(inp.value);
              if (!Number.isFinite(n) || n <= 0) return;
              const next = cur.slice();
              next[k] = n;
              x.p = next;
              cur[k] = n;
              save();
              cell.chart.overrideIndicator({ name: x.n, paneId: paneOf(x), calcParams: next });
            });
            row.appendChild(inp);
          });
          const del = btn('fc-ib', P.trash, T('Remove'));
          del.addEventListener('click', () => {
            cell.st.inds.splice(i, 1);
            save();
            applyIndicators(cell);
            render();
          });
          row.appendChild(del);
          p.appendChild(row);
        });
      }
      const list = el('div', 'fc-ilist');
      p.appendChild(list);
      const fill = () => {
        const q = input.value.trim().toLowerCase();
        list.textContent = '';
        for (const [title, names, main] of [[T('On the price chart'), MAIN_INDICATORS, true], [T('Below the chart'), SUB_INDICATORS, false]]) {
          const hit = names.filter((n) => !q || n.toLowerCase().includes(q) || indTitle(n).toLowerCase().includes(q));
          if (!hit.length) continue;
          list.appendChild(el('div', 'fc-hint', esc(title)));
          for (const n of hit) {
            const b = btn('fc-ri', `<b>${esc(n)}</b><span>${esc(indTitle(n) === n ? '' : indTitle(n))}</span>`);
            b.addEventListener('click', () => {
              if (cell.st.inds.length >= C.LIMITS.inds || cell.st.inds.some((x) => x.n === n && x.main === main)) return;
              cell.st.inds.push({ n, p: [], main });
              save();
              applyIndicators(cell);
              render();
            });
            list.appendChild(b);
          }
        }
      };
      input.addEventListener('input', fill);
      fill();
      if (!focusName) input.focus();
    };
    render();
  }
  const defaultParams = (name) => {
    const extra = C.EXTRA_INDICATORS.find((x) => x.name === name);
    if (extra) return extra.params.slice();
    return { MA: [5, 10, 30, 60], EMA: [6, 12, 20], SMA: [12, 2], BBI: [3, 6, 12, 24], BOLL: [20, 2], SAR: [2, 2, 20], VOL: [5, 10, 20], MACD: [12, 26, 9], RSI: [6, 12, 24], KDJ: [9, 3, 3], CCI: [20], DMI: [14, 6], WR: [6, 10, 14], OBV: [30], MTM: [12, 6], ROC: [12, 6], TRIX: [12, 9], AO: [5, 34], BIAS: [6, 12, 24], BRAR: [26], CR: [26, 10, 20, 40, 60], PSY: [12, 6], DMA: [10, 50, 10], VR: [26, 6], EMV: [14, 9], PVT: [], AVP: [] }[name] || [];
  };
  indBtn.addEventListener('click', () => openIndicators(indBtn));

  // ---------------------------------------------------------------- drawing tools
  const toolBtns = new Map();
  let curTool = null;
  function startTool(cell, name) {
    let extendData;
    if (TEXT_TOOLS.has(name)) {
      const v = prompt(T('Enter text'), '');
      if (!v || !v.trim()) return setTool(null);
      extendData = v.trim().slice(0, C.LIMITS.text);
    }
    cell.tool = name;
    cell.chart.createOverlay({ name, groupId: DRAW_GROUP, mode: overlayMode(), extendData, visible: true, lock: false, ...overlayEvents(cell) });
  }
  function cancelDrawing(cell) {
    for (const o of cell.chart.getOverlays({ groupId: DRAW_GROUP })) {
      if (o.isDrawing?.()) {
        cell.silent = true;
        cell.chart.removeOverlay({ id: o.id });
        cell.silent = false;
      }
    }
  }
  function setTool(name) {
    const cell = active();
    curTool = name;
    if (cell) {
      cancelDrawing(cell);
      cell.tool = null;
      if (name) startTool(cell, name);
    }
    syncTools();
  }
  function syncTools() {
    for (const [key, b] of toolBtns) b.classList.toggle('on', key === 'cursor' ? !curTool : TOOL_GROUPS.find((g) => g.key === key)?.tools.some((t) => t[0] === curTool));
    magnetBtn.classList.toggle('on', state.opts.magnet > 0);
    magnetBtn.classList.toggle('strong', state.opts.magnet === 2);
    keepBtn.classList.toggle('on', state.opts.keep);
    lockBtn.classList.toggle('on', state.opts.lock);
    hideBtn.classList.toggle('on', state.opts.hide);
  }
  const cursorBtn = btn('fc-ib', P.cursor, T('Cursor'));
  cursorBtn.addEventListener('click', () => setTool(null));
  toolBtns.set('cursor', cursorBtn);
  tools.appendChild(cursorBtn);
  for (const g of TOOL_GROUPS) {
    const first = g.tools[0];
    const b = btn('fc-ib', first[2], T(first[1]));
    if (g.tools.length > 1) b.classList.add('fc-more');
    toolBtns.set(g.key, b);
    const choose = (t) => {
      lastTool[g.key] = t;
      b.innerHTML = t[2];
      b.title = T(t[1]);
      b.setAttribute('aria-label', T(t[1]));
      setTool(t[0]);
    };
    b.addEventListener('click', () => {
      if (g.tools.length === 1) return choose(first);
      openPop(b, 'fc-menu fc-pop-side', (p) => {
        for (const t of g.tools) {
          const item = btn(`fc-mi${curTool === t[0] ? ' on' : ''}`, `${t[2]}<span>${esc(T(t[1]))}</span>`);
          item.addEventListener('click', () => {
            closePop();
            choose(t);
          });
          p.appendChild(item);
        }
      });
    });
    tools.appendChild(b);
  }
  tools.appendChild(el('span', 'fc-tsep'));
  const magnetBtn = btn('fc-ib', P.magnet, T('Magnet: weak or strong'));
  const keepBtn = btn('fc-ib', P.keep, T('Stay in drawing mode'));
  const lockBtn = btn('fc-ib', P.lock, T('Lock drawings'));
  const hideBtn = btn('fc-ib', P.hide, T('Hide drawings'));
  const clearBtn = btn('fc-ib', P.trash, T('Remove all drawings'));
  tools.append(magnetBtn, keepBtn, lockBtn, hideBtn, clearBtn);
  const forDrawings = (fn) => cells.forEach((c) => fn(c));
  magnetBtn.addEventListener('click', () => {
    state.opts.magnet = (state.opts.magnet + 1) % 3;
    save();
    forDrawings((c) => c.chart.overrideOverlay({ groupId: DRAW_GROUP, mode: overlayMode() }));
    syncTools();
  });
  keepBtn.addEventListener('click', () => {
    state.opts.keep = !state.opts.keep;
    save();
    syncTools();
  });
  lockBtn.addEventListener('click', () => {
    state.opts.lock = !state.opts.lock;
    save();
    forDrawings(drawFromState);
    syncTools();
  });
  hideBtn.addEventListener('click', () => {
    state.opts.hide = !state.opts.hide;
    save();
    forDrawings((c) => c.chart.overrideOverlay({ groupId: DRAW_GROUP, visible: !state.opts.hide }));
    syncTools();
  });
  clearBtn.addEventListener('click', () => {
    const cell = active();
    if (!cell || !(state.draw[cell.st.ref] || []).length) return;
    if (!confirm(T('Remove all drawings on this chart?'))) return;
    cell.silent = true;
    cell.chart.removeOverlay({ groupId: DRAW_GROUP });
    cell.silent = false;
    commitDrawings(cell);
  });

  // ---------------------------------------------------------------- bottom bar
  const rangeBox = el('div', 'fc-ranges');
  const scaleBox = el('div', 'fc-scales');
  const liveBtn = btn('fc-tb', esc(T('Go to latest')), T('Go to latest'));
  bottom.append(rangeBox, el('span', 'fc-grow'), liveBtn, scaleBox);
  function fitRange(cell, key) {
    const bars = cell.chart.getDataList();
    if (!bars.length) return;
    const from = C.rangeStart(bars, key);
    const count = Math.max(10, bars.length - from);
    const w = cell.chart.getSize('candle_pane', 'main')?.width || cell.holder.clientWidth - 60;
    cell.chart.setBarSpace(Math.max(1, Math.min(50, (w - 20) / count)));
    cell.chart.scrollToRealTime();
  }
  for (const r of C.RANGES) {
    const b = btn('fc-tf', esc((L.range || {})[r.key] || r.key));
    b.addEventListener('click', () => {
      const cell = active();
      if (!cell) return;
      const tfs = cell.info?.tfs || [];
      const order = ['1min', '5min', '10min', '15min', '30min', '1h', '4h', '1d', '1w', '1mo'];
      let tf = r.tf;
      if (tfs.length && !tfs.includes(tf)) tf = tfs.slice().sort((a, b2) => Math.abs(order.indexOf(a) - order.indexOf(r.tf)) - Math.abs(order.indexOf(b2) - order.indexOf(r.tf)))[0];
      if (tf !== cell.st.tf) {
        cell.wantRange = r.key;
        setTf(cell, tf);
      } else fitRange(cell, r.key);
    });
    rangeBox.appendChild(b);
  }
  for (const [k, label, title] of [['normal', 'Auto', 'Regular scale'], ['log', 'Log', 'Logarithmic scale'], ['percent', '%', 'Percent scale']]) {
    const b = btn('fc-tf', esc(T(label)), T(title));
    b.dataset.s = k;
    b.addEventListener('click', () => {
      const cell = active();
      if (!cell) return;
      cell.st.scale = k;
      save();
      applyLook(cell);
      syncTop();
    });
    scaleBox.appendChild(b);
  }
  liveBtn.addEventListener('click', () => active()?.chart.scrollToRealTime(200));

  // ---------------------------------------------------------------- keyboard
  // Esc — close a popup or drop the tool, Delete — remove the selected drawing,
  // Ctrl+Z / Ctrl+Y — undo and redo
  const onKey = (e) => {
    if (e.key === 'Escape' && pop) return closePop();
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const cell = active();
    if (!cell) return;
    if (e.key === 'Escape') setTool(null);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && cell.selected) {
      e.preventDefault();
      cell.chart.removeOverlay({ id: cell.selected });
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      stepHistory(e.shiftKey ? 1 : -1);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      stepHistory(1);
    }
  };
  document.addEventListener('keydown', onKey);
  // Theme: colors come from --fc-* CSS variables; repaint when the page theme
  // changes (class, data-theme or style on <html> or on the container)
  const themeWatch = new MutationObserver(() => cells.forEach(applyLook));
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  const onFull = () => root.classList.toggle('fc-full', document.fullscreenElement === root);
  document.addEventListener('fullscreenchange', onFull);

  // ---------------------------------------------------------------- start
  // ?<urlParam>=REF opens that symbol: the tab that has it, or a new one
  const asked = opts.urlParam ? new URLSearchParams(location.search).get(opts.urlParam) : null;
  const askedRef = asked && C.okRef(asked) ? (opts.upperCaseRefs === false ? asked : asked.toUpperCase()) : null;
  const openRef = (ref) => {
    if (!ref) return;
    const hit = state.tabs.find((t) => t.cells.some((c) => c.ref === ref));
    if (hit) {
      state.cur = hit.id;
      hit.on = hit.cells.findIndex((c) => c.ref === ref);
    } else if (state.tabs.length < C.LIMITS.tabs) {
      const t = { id: C.newId(), layout: '1', cells: [C.normCell({ ...cellState(), ref })], on: 0 };
      state.tabs.push(t);
      state.cur = t.id;
    }
  };
  openRef(askedRef);
  renderTabs();
  buildGrid();

  // Remote state (options.sync): the fresher of the two wins — local or remote
  if (sync?.load) {
    try {
      const j = await sync.load();
      me = Boolean(j?.signedIn);
      if (me && j.state && Number(j.at) > state.at) {
        state = C.normState(j.state, defaults);
        openRef(askedRef);
        storage.save(state);
        buildGrid();
      } else if (me && state.at > Number(j?.at || 0)) post();
      renderTabs();
    } catch {
      // no network to the account: keep working from local storage
    }
  }
  root.dataset.ready = '1';
  return {
    version: VERSION,
    /** Current state object (tabs, drawings, options). */
    state: () => state,
    /** Live cells of the current tab: { st, chart, info, ... } — chart is the KLineChart instance. */
    cells: () => cells,
    /** Open a symbol in the active chart. */
    setSymbol: (ref) => active() && setRef(active(), ref),
    /** Switch the interval of the active chart ('1min' … '1mo'). */
    setInterval: (tf) => active() && setTf(active(), tf),
    /** Open a symbol in its own tab (or focus the tab that already has it). */
    openSymbol: (ref) => {
      openRef(ref);
      save();
      renderTabs();
      buildGrid();
    },
    /** Re-read --fc-* CSS variables and repaint. */
    refreshTheme: () => cells.forEach(applyLook),
    /** Remove charts and listeners. */
    destroy: () => {
      themeWatch.disconnect();
      resizeWatch.disconnect();
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
      for (const c of cells) {
        clearInterval(c.timer);
        c.gen++;
        K.dispose(c.holder);
      }
      cells = [];
      root.textContent = '';
    },
  };
}
