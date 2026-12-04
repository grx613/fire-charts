// Fire Charts feature: the order book of the active chart's symbol in a side
// panel — bids and asks with their amounts, the spread in the middle, bars of
// the amounts and the large orders picked out.
//
// The book comes from the host through the provider `orderbook`:
//
//   providers.orderbook({ ref, depth }) → Promise<answer>
//   answer = {
//     bids: [[price, amount], …],   // best (highest) first
//     asks: [[price, amount], …],   // best (lowest) first
//     at: ms,                       // when the exchange gave the book
//     source: 'code',               // who gave it
//     title?: 'Name',               // how to name the source in the panel
//     unit?: 'coin' | 'lot' | 'contract',
//     depth?: n,                    // levels per side
//     every?: ms,                   // ask again after this long (1–60 s)
//   }
//   | { none: true, reason?: 'none' | 'login' | 'closed' | 'empty' | 'busy' | 'paused' | 'error', every? }
//   | null — the symbol has no order book.
//
// The panel asks only while it is open, the page is seen and the charts are not
// held at a past moment (a bar replay shows no live book: docs/FEATURES.md,
// "Bar replay: do not show the future"). Without the provider the module
// registers nothing. State slice: { open: true } while the panel is open.
import strings from './orderbook.i18n.js';

export const BOOK_LIMITS = { depth: 50, every: 1500, minEvery: 1000, maxEvery: 60_000, retry: 5000, bigK: 3, width: 248, openMin: 1100 };
const REASONS = ['none', 'login', 'closed', 'empty', 'busy', 'paused', 'error'];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const side = (rows, desc) => {
  const out = [];
  for (const r of Array.isArray(rows) ? rows.slice(0, BOOK_LIMITS.depth * 2) : []) {
    if (!Array.isArray(r)) continue;
    const px = Number(r[0]);
    const qty = Number(r[1]);
    if (fin(px) && px > 0 && fin(qty) && qty > 0) out.push([px, qty]);
  }
  out.sort(desc ? (a, b) => b[0] - a[0] : (a, b) => a[0] - b[0]);
  return out.slice(0, BOOK_LIMITS.depth);
};

/** Spread in percent for the middle row: 2 decimals, 4 under 0.01, “<0.0001” below that. */
export const pctText = (p) => (!fin(p) ? '' : p >= 0.01 ? p.toFixed(2) : p >= 0.0001 ? p.toFixed(4) : '<0.0001');

/** A clean answer of the provider: { book } | { none, reason, every } . */
export function normBook(raw) {
  const every = (v) => (fin(v) ? Math.max(BOOK_LIMITS.minEvery, Math.min(BOOK_LIMITS.maxEvery, v)) : BOOK_LIMITS.every);
  if (!raw || typeof raw !== 'object') return { none: true, reason: 'none', every: BOOK_LIMITS.maxEvery };
  if (raw.none) return { none: true, reason: REASONS.includes(raw.reason) ? raw.reason : 'none', every: every(raw.every) };
  const bids = side(raw.bids, true);
  const asks = side(raw.asks, false);
  if (!bids.length && !asks.length) return { none: true, reason: 'empty', every: every(raw.every) };
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return {
    bids,
    asks,
    at: fin(raw.at) ? raw.at : null,
    source: str(raw.source, 24),
    title: str(raw.title, 60) || str(raw.source, 24),
    unit: ['coin', 'lot', 'contract'].includes(raw.unit) ? raw.unit : '',
    every: every(raw.every),
  };
}

// Digits after the point that the prices of a book need (at most 8)
export function priceDigits(rows) {
  let d = 0;
  for (const [px] of rows) {
    const s = px.toFixed(8).replace(/0+$/, '');
    const i = s.indexOf('.');
    if (i >= 0) d = Math.max(d, s.length - i - 1);
  }
  return Math.min(8, d);
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * What the panel draws: the asks from the farthest to the best, the middle,
 * the bids from the best down. `w` — the bar of an amount, 0–1 of the largest
 * amount of the book; `big` — an order of at least bigK medians of the book.
 */
export function bookView(book, { bigK = BOOK_LIMITS.bigK } = {}) {
  const all = [...book.bids, ...book.asks];
  const max = all.reduce((m, r) => Math.max(m, r[1]), 0) || 1;
  const med = median(all.map((r) => r[1]));
  const big = (q) => all.length >= 6 && med > 0 && q >= bigK * med;
  const row = ([px, qty]) => ({ px, qty, w: qty / max, big: big(qty) });
  const bestBid = book.bids[0]?.[0] ?? null;
  const bestAsk = book.asks[0]?.[0] ?? null;
  const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : bestBid ?? bestAsk;
  const spread = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
  return {
    asks: book.asks.map(row).reverse(),
    bids: book.bids.map(row),
    mid,
    spread,
    spreadPct: spread !== null && mid > 0 ? (spread / mid) * 100 : null,
    digits: priceDigits(all),
  };
}

// An amount in a narrow column: 0.01234, 12.5, 1 234, 12.3K, 4.56M
export function qtyText(q) {
  if (!fin(q)) return '';
  const a = Math.abs(q);
  if (a >= 1e9) return `${(q / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(q / 1e6).toFixed(2)}M`;
  if (a >= 1e5) return `${(q / 1e3).toFixed(1)}K`;
  if (a >= 1000) return String(Math.round(q)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
  if (a >= 1) return String(Number(q.toFixed(a >= 100 ? 1 : 3)));
  return String(Number(q.toPrecision(4)));
}

const CSS = `
.fc-book .fc-panel-b { display: flex; flex-direction: column; overflow: hidden; font-variant-numeric: tabular-nums; font-size: 12px; }
.fc-book-cols, .fc-book-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 8px; padding: 0 10px; }
.fc-book-cols { padding-top: 4px; padding-bottom: 4px; color: var(--fc-muted); font-size: 11px; border-bottom: 1px solid var(--fc-line); }
.fc-book-cols span:last-child, .fc-book-row span:last-child { text-align: right; }
.fc-book-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.fc-book-row { position: relative; line-height: 19px; }
.fc-book-row::before { content: ''; position: absolute; top: 1px; bottom: 1px; right: 0; width: calc(var(--w, 0) * 100%); background: var(--fc-bar); opacity: .16; border-radius: 2px 0 0 2px; pointer-events: none; }
.fc-book-row span { position: relative; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-book-ask { --fc-bar: var(--fc-down); }
.fc-book-bid { --fc-bar: var(--fc-up); }
.fc-book-ask span:first-child { color: var(--fc-down); }
.fc-book-bid span:first-child { color: var(--fc-up); }
.fc-book-row.big span { font-weight: 700; }
.fc-book-row.big::before { opacity: .34; }
.fc-book-mid { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 8px; padding: 5px 10px; border-top: 1px solid var(--fc-line); border-bottom: 1px solid var(--fc-line); background: color-mix(in srgb, var(--fc-text) 5%, transparent); }
.fc-book-mid b { font-size: 14px; }
.fc-book-mid span { color: var(--fc-muted); font-size: 11px; }
.fc-book-msg { padding: 18px 12px; color: var(--fc-muted); text-align: center; line-height: 1.45; }
.fc-book-msg[hidden], .fc-book-list[hidden], .fc-book-cols[hidden] { display: none; }
.fc-book-foot { padding: 5px 10px 6px; color: var(--fc-muted); font-size: 11px; border-top: 1px solid var(--fc-line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

const ICON = '<path d="M4 4.5h7M4 7.5h10M4 12.5h12M4 15.5h6"/>';

export default {
  name: 'orderbook',
  order: 345,
  strings,
  css: CSS,
  state: {
    norm: (raw) => (raw && typeof raw === 'object' && raw.open === true ? { open: true } : undefined),
  },
  setup(ctx) {
    const { ui, T } = ctx;
    const provider = ctx.provider('orderbook');
    // No provider — nothing to show (the stand-in of lazy.js does not even come up: `needs`)
    if (!provider) return;
    let panel = null;
    let list = null;
    let cols = null;
    let msg = null;
    let foot = null;
    let timer = 0;
    let seq = 0;
    let destroyed = false;
    let shownRef = null;
    const unitText = (u) => (u === 'lot' ? T('Lots') : u === 'contract' ? T('Contracts') : T('Amount'));
    const noteText = (reason) =>
      ({
        login: T('The order book of this exchange is available after sign-in'),
        closed: T('The exchange is closed now: no order book'),
        empty: T('No orders in the book right now'),
        busy: T('The order book is busy, trying again…'),
        paused: T('The exchange is not giving its order book now, trying again later'),
        error: T('Could not load the order book, trying again…'),
      })[reason] || T('No order book for this symbol');
    const narrow = () => (ctx.root.clientWidth || 0) < BOOK_LIMITS.openMin;

    const button = ui.topButton({ icon: ui.icon(ICON), title: T('Order book'), priority: 38, onClick: () => show(!panel?.shown) });

    function build() {
      panel = ui.sidePanel({ title: T('Order book'), width: BOOK_LIMITS.width, cls: 'fc-book' });
      cols = ui.el('div', 'fc-book-cols');
      list = ui.el('div', 'fc-book-list');
      msg = ui.el('div', 'fc-book-msg');
      foot = ui.el('div', 'fc-book-foot');
      msg.setAttribute('role', 'status');
      panel.box.append(cols, list, msg, foot);
      panel.onToggle = (open) => {
        button.classList.toggle('on', open);
        if (open) {
          shownRef = null;
          note(T('loading…'));
          tick();
        } else stop();
        if (!narrow() || !open) ctx.store.set(open ? { open: true } : undefined);
      };
    }
    function show(yes) {
      if (yes && !panel) build();
      if (!panel || panel.shown === Boolean(yes)) return;
      panel.show(Boolean(yes));
    }
    const stop = () => {
      clearTimeout(timer);
      timer = 0;
      seq++;
    };
    const later = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };
    function note(text, source = '') {
      msg.textContent = text;
      msg.hidden = false;
      list.hidden = true;
      cols.hidden = true;
      foot.textContent = source ? T('Order book data from {source}').replace('{source}', source) : '';
      foot.hidden = !source;
    }

    const replaying = (cell) => Boolean(cell) && ctx.pipe('replay:until', null, cell) !== null;

    async function tick() {
      clearTimeout(timer);
      timer = 0;
      if (destroyed || !panel?.shown || (typeof document !== 'undefined' && document.hidden)) return;
      const cell = ctx.active();
      const ref = cell?.st?.ref;
      if (!ref) return note(T('No order book for this symbol'));
      if (replaying(cell)) return note(T('The order book is live: it is hidden during bar replay'));
      const my = ++seq;
      let got;
      try {
        got = normBook(await provider({ ref, depth: BOOK_LIMITS.depth }));
      } catch {
        got = { none: true, reason: 'error', every: BOOK_LIMITS.retry };
      }
      // The panel was closed, the symbol changed or a newer answer is on its way
      if (my !== seq || destroyed || !panel.shown || ctx.active()?.st?.ref !== ref) return;
      if (got.none) {
        note(noteText(got.reason));
        const login = ctx.opts?.loginUrl;
        if (got.reason === 'login' && login) {
          const a = ui.el('a', '', ui.esc(T('Sign in')));
          a.href = typeof login === 'function' ? login() : String(login);
          msg.append(document.createElement('br'), a);
        }
        shownRef = null;
      } else paint(got, ref);
      // A symbol with no book at all is asked again only when the chart changes
      if (!(got.none && got.reason === 'none')) later(got.every);
    }

    function paint(book, ref) {
      const v = bookView(book);
      const fmt = (px) => px.toFixed(v.digits);
      cols.textContent = '';
      cols.append(ui.el('span', '', ui.esc(T('Price'))), ui.el('span', '', ui.esc(unitText(book.unit))));
      const rows = [];
      const line = (r, cls) => {
        const el = ui.el('div', `fc-book-row ${cls}${r.big ? ' big' : ''}`);
        el.style.setProperty('--w', r.w.toFixed(3));
        el.append(ui.el('span', '', fmt(r.px)), ui.el('span', '', qtyText(r.qty)));
        if (r.big) el.title = T('Large order');
        rows.push(el);
      };
      for (const r of v.asks) line(r, 'fc-book-ask');
      const mid = ui.el('div', 'fc-book-mid');
      mid.append(ui.el('b', '', v.mid !== null ? fmt(v.mid) : '—'));
      if (v.spread !== null) mid.append(ui.el('span', '', ui.esc(T('spread {v} ({p}%)').replace('{v}', fmt(v.spread)).replace('{p}', pctText(v.spreadPct)))));
      rows.push(mid);
      for (const r of v.bids) line(r, 'fc-book-bid');
      const keep = shownRef === ref ? list.scrollTop : null;
      list.textContent = '';
      list.append(...rows);
      msg.hidden = true;
      list.hidden = false;
      cols.hidden = false;
      const time = book.at ? new Date(book.at).toLocaleTimeString(ctx.lang || undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
      foot.textContent = `${T('Order book data from {source}').replace('{source}', book.title || book.source)}${time ? ` · ${time}` : ''}`;
      foot.hidden = false;
      // The first picture of a symbol: the spread in the middle of the panel; then the user's scroll stays
      if (keep === null) list.scrollTop = Math.max(0, (mid.offsetTop || 0) - (list.offsetTop || 0) - ((list.clientHeight || 0) - (mid.offsetHeight || 0)) / 2) || 0;
      else list.scrollTop = keep;
      shownRef = ref;
    }

    const again = () => {
      if (!panel?.shown) return;
      stop();
      shownRef = null;
      note(T('loading…'));
      tick();
    };
    ctx.on('cell:active', again);
    ctx.on('tab:change', again);
    ctx.on('cell:load', (cell) => {
      if (cell === ctx.active() && cell?.st?.ref !== shownRef) again();
    });
    const onVis = () => {
      if (document.hidden) stop();
      else if (panel?.shown) tick();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    ctx.on('destroy', () => {
      destroyed = true;
      stop();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    });
    // Left open before: opens again, except on a narrow screen where it would cover the charts
    const restore = () => {
      if (ctx.store.get()?.open === true && !narrow()) show(true);
    };
    ctx.on('state:load', restore);
    restore();
    ctx.expose({ orderbook: { open: () => show(true), close: () => show(false), shown: () => Boolean(panel?.shown) } });
  },
};
