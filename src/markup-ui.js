// Fire Charts — the panel of "Drawings from a screenshot" (features/markup.js
// loads this file on the first click). The picture is made smaller in the
// browser (the reader sees at most MAX_SIDE pixels anyway, and a canvas copy
// carries no metadata), sent through the host's provider, and the answer —
// pixels of the axis labels and of the drawings — is mapped onto the chart by
// markup-geo.js. The preview is drawn with overlays of the module's own group
// (not the user's drawings); "Add to chart" turns the ticked ones into real
// drawings with ctx.addDrawings. Everything the reader returned goes to the
// page as textContent.
import { toDrawings, tfFromText } from './markup-geo.js';
import { shotSession } from './markup-sessions.js';
import strings from './markup-ui.i18n.js';

export const MAX_SIDE = 1568;
export const MAX_PIXELS = 1_150_000;
const MAX_BYTES = 3_500_000;
const GROUP = 'markup';

/** Size of the picture to send: the same proportions, within MAX_SIDE and MAX_PIXELS. */
export function fitSize(w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const { w, h } = fitSize(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = (type, q) => new Promise((ok) => canvas.toBlob(ok, type, q));
  const png = await blob('image/png');
  return png && png.size <= MAX_BYTES ? png : blob('image/jpeg', 0.9);
}

const KIND_TITLE = { hline: 'Horizontal line', hray: 'Horizontal ray', trend: 'Trend line', ray: 'Ray', extended: 'Extended line', vline: 'Vertical line', channel: 'Parallel channel', rect: 'Rectangle', fib: 'Fibonacci retracement', fibchannel: 'Fibonacci channel', text: 'Text' };
const WHY = { price: 'prices on the axis not read', time: 'dates on the axis not read', far: 'far from the prices of the chart' };
const ERRORS = {
  login: 'Sign in to import drawings.',
  'user-day': 'The imports for today are used up — try tomorrow.',
  'ip-day': 'The imports for today are used up — try tomorrow.',
  day: 'Import is paused for today — try tomorrow.',
  rate: 'Too often — wait a minute.',
  type: 'This picture does not fit: PNG, JPEG or WebP, up to 4 MB.',
  size: 'This picture does not fit: PNG, JPEG or WebP, up to 4 MB.',
  dims: 'This picture does not fit: PNG, JPEG or WebP, up to 4 MB.',
  off: 'Import from a screenshot is switched off.',
  // Refusals before the reader is asked have their own words: "try later"
  // only when the reader itself did not answer (code `model`)
  origin: 'The site refused the request: reload the page and try again.',
  fail: 'No answer from the site — check the connection and try again.',
  model: 'Could not recognize the picture — try again later.',
};
/** The phrase of a refusal code (English, the key of the dictionary); an unknown code — "not accepted", never "try later". */
export const errorText = (code) => (Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'The picture was not accepted — reload the page and try again.');

/**
 * The scale to offer for the chart (`'log'`, `'normal'`) or null: the screenshot's price
 * scale is known (`scales.logSure`) and differs from the one on screen (`shown`); not when
 * the one on screen is not the chart's own (`own` — a module holds it, e.g. percent of a comparison).
 */
export function scaleSwitch(scales, shown, own) {
  if (!scales?.price || !scales.logSure || shown !== own) return null;
  if (scales.log && shown !== 'log') return 'log';
  if (!scales.log && shown === 'log') return 'normal';
  return null;
}

export function createMarkupPanel(ctx, send) {
  const { ui } = ctx;
  // Own dictionary first, then the module's and the core's (tool names)
  const over = ctx.opts?.strings || {};
  const T = (s) => over[s] ?? strings[ctx.lang]?.[s] ?? ctx.T(s);
  const panel = ui.sidePanel({ title: T('Drawings from a screenshot'), width: 300, cls: 'fc-markup' });
  const box = panel.box;
  const st = { cell: null, res: null, items: [], pick: new Set(), busy: false, seq: 0 };
  const el = (tag, cls, text) => {
    const n = ui.el(tag, cls || '');
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const button = (text, onClick, cls = 'fc-tb') => {
    const b = ui.btn(cls, '', text);
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  };

  // ------------------------------------------------------------ preview
  function clearPreview() {
    for (const c of ctx.cells()) {
      try {
        c.chart.removeOverlay({ groupId: GROUP });
      } catch {
        // a chart being removed
      }
    }
  }
  function drawPreview() {
    clearPreview();
    const cell = st.cell;
    if (!cell || !ctx.cells().includes(cell)) return;
    const color = ctx.theme.color('--fc-accent', '#4c7dff');
    const faint = ctx.theme.alpha(color, 0.75);
    const styles = { line: { color: faint, style: 'dashed', dashedValue: [5, 4] }, polygon: { borderColor: faint, color: ctx.theme.alpha(color, 0.1) }, rect: { borderColor: faint, color: ctx.theme.alpha(color, 0.1) }, text: { color: faint, backgroundColor: 'transparent', borderColor: 'transparent' } };
    for (const [i, it] of st.items.entries()) {
      if (!it.d || !st.pick.has(i)) continue;
      cell.chart.createOverlay({
        name: it.d.n,
        groupId: GROUP,
        lock: true,
        points: it.d.p.map(([timestamp, value]) => ({ ...(timestamp !== null ? { timestamp } : {}), value })),
        extendData: it.d.t || undefined,
        styles,
        onRightClick: (e) => e?.preventDefault?.(),
      });
    }
  }

  // ------------------------------------------------------------ screens
  function intro(note = '', isError = false) {
    clearPreview();
    st.res = null;
    st.items = [];
    box.textContent = '';
    box.append(el('span', 'fc-markup-exp', T('Experimental')));
    box.append(el('p', '', T('Upload a screenshot of a chart from any terminal: the levels, lines and zones on it are recognized and put on this chart.')));
    box.append(el('p', 'fc-markup-warn', T('Accuracy depends on the screenshot — check the lines before you add them.')));
    if (note) box.append(el('p', isError ? 'fc-markup-err' : '', note));
    if (!ctx.signedIn()) {
      box.append(el('p', '', T('Sign in to import drawings.')));
      const url = typeof ctx.opts.loginUrl === 'function' ? ctx.opts.loginUrl() : ctx.opts.loginUrl;
      if (url) {
        const a = el('a', 'fc-tb', T('Sign in'));
        a.href = url;
        box.append(a);
      }
      return;
    }
    const drop = el('div', 'fc-markup-drop');
    const input = el('input', 'fc-markup-file');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.addEventListener('change', () => input.files?.[0] && take(input.files[0]));
    drop.append(button(T('Choose a picture'), () => input.click()), el('span', '', T('or paste a picture (Ctrl+V) or drop it here')), input);
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('on');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('on'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('on');
      const f = [...(e.dataTransfer?.files || [])].find((x) => /^image\//.test(x.type));
      if (f) take(f);
    });
    box.append(drop);
  }

  async function take(file) {
    if (st.busy || !/^image\/(png|jpeg|webp)$/.test(file?.type || '')) {
      if (!st.busy) intro(T(ERRORS.type), true);
      return;
    }
    st.busy = true;
    const seq = ++st.seq;
    box.textContent = '';
    box.append(el('span', 'fc-markup-exp', T('Experimental')), el('p', '', T('Recognizing the picture… it takes up to a minute.')));
    let res;
    try {
      res = await send(await shrink(file));
    } catch {
      res = { ok: false, error: 'fail' };
    } finally {
      st.busy = false;
    }
    if (seq !== st.seq || !panel.shown) return;
    if (!res || res.ok !== true) return intro(T(errorText(res?.error)), true);
    if (!res.chart) return intro(T('No chart found on the picture.'), true);
    if (!res.drawings?.length) return intro(T('No drawings found on the picture.'), true);
    st.res = res;
    st.cell = ctx.active();
    st.pick = null;
    await place();
  }

  // Bars to lay the time labels on and to check the year of the axis against:
  // the chart's own bars when the interval is the same, else the bars of the
  // screenshot's interval (time, high, low — nothing else is needed)
  const slim = (list) => list.map((b) => ({ timestamp: b.timestamp, high: b.high, low: b.low }));
  async function barList(cell, tf) {
    if (tf === cell.st.tf && cell.raw.length) return slim(cell.raw);
    try {
      const got = await ctx.fetchBars(cell.st.ref, tf, { limit: 1500 });
      if (got?.bars?.length) return slim(got.bars);
    } catch {
      // the chart's own bars below
    }
    return slim(cell.raw);
  }

  async function place() {
    const res = st.res;
    const cell = st.cell;
    if (!res || !cell) return;
    const seq = ++st.seq;
    const shotTf = tfFromText(res.interval);
    const tf = shotTf && ctx.intervals.okTf(shotTf) ? ctx.intervals.canonTf?.(shotTf) || shotTf : cell.st.tf;
    const bars = await barList(cell, tf);
    if (seq !== st.seq) return;
    // Time by the trading hours of the screenshot's exchange: the one its words name, or of the symbol the host found
    const session = shotSession([res.symbol], res.found?.session);
    const { items, scales } = toDrawings(res, { bars, stepMs: ctx.intervals.tfMs(tf), tzOffsetMin: -new Date().getTimezoneOffset(), session });
    st.items = items;
    if (!st.pick) st.pick = new Set(items.map((it, i) => (it.d ? i : -1)).filter((i) => i >= 0));
    render(scales, shotTf, session);
    drawPreview();
  }

  function render(scales, shotTf, session) {
    const res = st.res;
    const cell = st.cell;
    box.textContent = '';
    box.append(el('span', 'fc-markup-exp', T('Experimental')));
    const what = [res.symbol, res.interval].filter(Boolean).join(' · ');
    if (what) box.append(el('p', '', `${T('On the screenshot')}: ${what}`));
    const row = el('div', 'fc-markup-row');
    // Another record of the same ticker (the coin and its chart instrument, both BTC) is not "another symbol"
    const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a !== '' && a.toUpperCase() === b.toUpperCase();
    const other = res.found && res.found.ref !== cell.st.ref && !same(res.found.sym, cell.info?.sym);
    if (other) row.append(button(`${T('Open')} ${res.found.name || res.found.ref}`, () => ctx.setSymbol(cell, res.found.ref)));
    if (shotTf && ctx.intervals.okTf(shotTf) && shotTf !== cell.st.tf) row.append(button(`${T('Interval')} ${ctx.intervals.short(shotTf)}`, () => ctx.setInterval(cell, shotTf)));
    if (row.children.length) box.append(row);
    if (other) box.append(el('p', 'fc-markup-warn', T('The screenshot seems to be of another symbol: open it, or the lines will be put on this chart.')));
    if (!scales.price) box.append(el('p', 'fc-markup-err', T('Prices on the axis not read — nothing to put on the chart.')));
    else if (scales.timeGuess) box.append(el('p', 'fc-markup-warn', T('No dates on the time axis: the last candle of the screenshot is taken for the latest one.')));
    if (scales.price && scales.yearGuess) box.append(el('p', 'fc-markup-warn', T('The year on the screenshot is not read — check the dates.')));
    if (scales.price && scales.timeApprox) box.append(el('p', 'fc-markup-warn', T(session ? 'Time is approximate — check the dates of the lines.' : 'Time is approximate: the trading hours of the symbol on the screenshot are not known — check the dates.')));
    // The price scale of the screenshot and of the chart differ: one button switches the chart's
    // (not when a module holds the scale for now — a comparison keeps percent)
    const want = scaleSwitch(scales, ctx.pipe('scale', cell.st.scale, cell), cell.st.scale);
    if (want) {
      box.append(el('p', 'fc-markup-warn', T(want === 'log' ? 'The screenshot has a logarithmic price scale, this chart a regular one.' : 'The screenshot has a regular price scale, this chart a logarithmic one.')));
      const sw = el('div', 'fc-markup-row');
      sw.append(
        button(T(want === 'log' ? 'Switch to log scale' : 'Switch to regular scale'), () => {
          cell.st.scale = want;
          ctx.save();
          ctx.applyLook(cell);
          render(scales, shotTf, session);
          drawPreview();
        })
      );
      box.append(sw);
    }
    box.append(el('p', 'fc-markup-warn', T('Accuracy depends on the screenshot — check the lines before you add them.')));
    const list = el('div', 'fc-markup-list');
    const prec = cell.chart.getSymbol?.()?.pricePrecision ?? 2;
    for (const [i, it] of st.items.entries()) {
      const label = el('label', it.d ? '' : 'off');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.disabled = !it.d;
      cb.checked = Boolean(it.d) && st.pick.has(i);
      cb.addEventListener('change', () => {
        if (cb.checked) st.pick.add(i);
        else st.pick.delete(i);
        addBtn.disabled = !st.pick.size;
        drawPreview();
      });
      let text = T(KIND_TITLE[it.kind] || it.kind);
      if (it.d && ['hline', 'hray'].includes(it.kind)) text += ` · ${Number(it.d.p[0][1]).toFixed(prec)}`;
      if (it.kind === 'text' && it.d?.t) text += ` · ${it.d.t}`;
      if (!it.d) text += ` — ${T(WHY[it.why] || 'not placed')}`;
      label.append(cb, el('span', '', text));
      list.append(label);
    }
    box.append(list);
    const actions = el('div', 'fc-markup-row');
    const addBtn = button(T('Add to chart'), () => {
      const n = ctx.addDrawings(cell.st.ref, st.items.filter((it, i) => it.d && st.pick.has(i)).map((it) => it.d));
      intro(n ? `${T('Added to the chart')}: ${n}` : T('Nothing was added: the chart has too many drawings.'), !n);
    });
    addBtn.classList.add('on');
    addBtn.disabled = !st.pick.size;
    actions.append(addBtn, button(T('Another picture'), () => intro()));
    box.append(actions);
  }

  // ------------------------------------------------------------ life
  const onPaste = (e) => {
    if (!panel.shown || !ctx.signedIn() || st.busy) return;
    const f = [...(e.clipboardData?.files || [])].find((x) => /^image\//.test(x.type));
    if (f) {
      e.preventDefault();
      take(f);
    }
  };
  document.addEventListener('paste', onPaste);
  ctx.on('destroy', () => document.removeEventListener('paste', onPaste));
  // While the panel is open it is alone in the dock (the watchlist steps
  // aside instead of squeezing it), and on a phone the dock is a sheet at the
  // bottom — the dashed preview above it stays in sight (CSS in features/markup.js)
  const dock = () => box.parentElement?.parentElement;
  panel.onToggle = (open) => {
    dock()?.classList?.toggle('fc-markup-solo', Boolean(open));
    if (!open) {
      st.seq++;
      clearPreview();
    } else if (st.res) drawPreview();
  };
  // The chart of the result got another symbol or interval (the buttons above): lay it out again
  ctx.on('cell:ready', (cell) => {
    if (cell === st.cell && st.res && panel.shown) place();
  });
  ctx.on('tab:change', () => {
    if (st.res && !ctx.cells().includes(st.cell)) {
      st.cell = ctx.active();
      if (panel.shown) place();
    }
  });

  return {
    open(cell) {
      if (panel.shown && !st.busy && !st.res) return panel.show(false);
      if (cell && cell !== st.cell && st.res) {
        st.cell = cell;
        place();
      }
      if (!st.res && !st.busy) intro();
      panel.show(true);
    },
  };
}
