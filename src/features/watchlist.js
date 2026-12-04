// Fire Charts feature: the watchlist — a panel to the right of the charts with
// symbols, their last price and change for the day. A click (or the arrow
// keys) opens a symbol in the active chart. Several named lists, sections
// inside a list, drag to reorder; everything is saved with the rest of the
// state (state.x.watchlist), so it follows the user to another device.
//
// Prices come from the host through the provider `quotes`:
//   providers: { quotes: async (refs) => ({ [ref]: { price, changePct, change?, time?, delayed? } }) }
// It is asked for the whole list at once, every `poll` ms, only while the
// panel is open and the page is visible. A symbol the provider does not know
// (or every symbol, when there is no provider) gets its price and change from
// the last two daily bars of the datafeed.
//
// Options (features: { watchlist: { … } }):
//   defaults — the list of a first-time user: symbols and { h: 'Section' } headers
//   open     — open the panel on the first visit when the terminal is wide enough
//   poll     — ms between quote requests (20000; not below 5000)
//   width    — panel width in px (272)
//   sources  — [{ title, load: async () => refs }] entries of the list menu that add symbols in bulk
//   logo     — (ref) => image URL or '': a small logo at the start of a row. Without
//              the option there is no logo column; a symbol without a logo (or an
//              image of 1×1 px, or a failed one) gets a badge with its first letter
// Favorites: a star on every row; starred symbols stay at the top of the list
// and have their own tab. They are one ordered set for all lists (state.x.watchlist.fav).
// Change column: in percent or in the units of the price ("%" / plus-minus sign next to the
// tabs); the choice is one for all lists and tabs (state.x.watchlist.units: 'abs').
// Events: 'watchlist:open' (ref), 'watchlist:toggle' (open), 'watchlist:change' (lists),
// 'watchlist:fav' (favorites).
// Control object: chart.watchlist.show() / hide() / toggle() / shown() / lists() /
// refs() / add(ref) / remove(ref) / quotes() / refresh() / favorites() / favorite(ref, on?) /
// units(u?) — the change column: 'pct' or 'abs'.
import strings from './watchlist.i18n.js';
import { isExprRef } from '../expr.js';

/** Caps of the saved slice: lists, symbols and sections per list, favorites, title length, JSON size of all items. */
export const WATCHLIST_LIMITS = { lists: 10, items: 100, sections: 20, fav: 100, name: 40, chars: 24000 };

// A title as one line: control characters and runs of white space become a single space
const cleanText = (v, max) => (typeof v === 'string' ? v.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).trim() : '');
const looseRef = (ref) => typeof ref === 'string' && ref.length > 0 && ref.length <= 60;

export const isSection = (item) => Boolean(item) && typeof item === 'object';
/** Symbols of a list, without the section headers. */
export const refsOf = (items) => (Array.isArray(items) ? items.filter((x) => typeof x === 'string') : []);

/**
 * Items of one list in display order: a symbol is a string, a section header
 * is { h: title }. Unknown shapes, repeated symbols and everything beyond the
 * caps are dropped. `budget.left` is the JSON size the items may still take.
 */
export function normItems(raw, okRef = looseRef, budget = { left: WATCHLIST_LIMITS.chars }) {
  const items = [];
  const seen = new Set();
  let sections = 0;
  for (const it of Array.isArray(raw) ? raw : []) {
    let item = null;
    if (typeof it === 'string') {
      if (!okRef(it) || seen.has(it) || seen.size >= WATCHLIST_LIMITS.items) continue;
      item = it;
    } else if (isSection(it) && !Array.isArray(it)) {
      const h = cleanText(it.h, WATCHLIST_LIMITS.name);
      if (!h || sections >= WATCHLIST_LIMITS.sections) continue;
      item = { h };
    } else continue;
    const cost = JSON.stringify(item).length + 1;
    if (cost > budget.left) break;
    budget.left -= cost;
    if (typeof item === 'string') seen.add(item);
    else sections++;
    items.push(item);
  }
  return items;
}

/** Favorites: symbols only, in their order, no repeats, within the cap and the JSON budget. */
export function normFav(raw, okRef = looseRef, budget = { left: WATCHLIST_LIMITS.chars }) {
  return normItems(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [], okRef, budget).slice(0, WATCHLIST_LIMITS.fav);
}

/**
 * Normalizer of state.x.watchlist: { open?, cur?, lists?: [{ name, items }], fav?: [ref], view?: 'fav', units?: 'abs' }.
 * `units: 'abs'` — the change column shows the change in the units of the price; percent is the default and is not stored.
 * Nothing stored → undefined (the host's default list stays in effect); `lists`
 * appears once the user changes a list — a star alone does not turn the default
 * list into a saved one. The result always fits the cap of a module slice, so a
 * long list is trimmed, not lost; the favorites take their share of the budget first.
 */
export function normWatchlist(raw, h) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const okRef = typeof h?.okRef === 'function' ? h.okRef : looseRef;
  const out = {};
  if (typeof raw.open === 'boolean') out.open = raw.open;
  if (raw.view === 'fav') out.view = 'fav';
  if (raw.units === 'abs') out.units = 'abs';
  const budget = { left: WATCHLIST_LIMITS.chars };
  const fav = normFav(raw.fav, okRef, budget);
  if (fav.length) out.fav = fav;
  if (Array.isArray(raw.lists)) {
    const lists = [];
    for (const l of raw.lists) {
      if (lists.length >= WATCHLIST_LIMITS.lists) break;
      if (!l || typeof l !== 'object' || Array.isArray(l)) continue;
      const name = cleanText(l.name, WATCHLIST_LIMITS.name);
      budget.left -= JSON.stringify(name).length + 22;
      lists.push({ name, items: normItems(l.items, okRef, budget) });
    }
    if (lists.length) {
      const cur = Number(raw.cur);
      out.cur = Number.isInteger(cur) && cur >= 0 && cur < lists.length ? cur : 0;
      out.lists = lists;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** Items with `ref` appended, or why not: 'dup' (already there), 'full' (the cap), 'bad' (not a symbol). */
export function withRef(items, ref, okRef = looseRef) {
  if (!okRef(ref)) return { items, why: 'bad' };
  if (items.includes(ref)) return { items, why: 'dup' };
  if (refsOf(items).length >= WATCHLIST_LIMITS.items) return { items, why: 'full' };
  return { items: [...items, ref], why: '' };
}

/** A copy of `items` with the item at `from` moved to position `to` (clamped). */
export function moveItem(items, from, to) {
  const out = items.slice();
  if (!(from >= 0 && from < out.length)) return out;
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
  return out;
}

/**
 * Rows of the panel in display order: [{ item, li, fi, block }] — `li` is the index
 * in the list items (-1: not in this list), `fi` in the favorites (-1: not starred),
 * `block` is 'fav' or 'list'. View 'all': the starred symbols of the list first, in
 * the order of the favorites, then the rest of the list with its sections. View
 * 'fav': all favorites. A row moves only inside its block.
 */
export function viewEntries(items, fav, view) {
  const list = Array.isArray(items) ? items : [];
  const stars = Array.isArray(fav) ? fav : [];
  if (view === 'fav') return stars.map((item, fi) => ({ item, li: list.indexOf(item), fi, block: 'fav' }));
  const at = new Map(stars.map((r, k) => [r, k]));
  const top = [];
  const rest = [];
  list.forEach((item, li) => {
    if (typeof item === 'string' && at.has(item)) top.push({ item, li, fi: at.get(item), block: 'fav' });
    else rest.push({ item, li, fi: -1, block: 'list' });
  });
  return [...top.sort((a, b) => a.fi - b.fi), ...rest];
}

/** Index of the next symbol from `from` in direction `dir` (section headers are skipped), or -1. */
export function stepIndex(items, from, dir) {
  for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (typeof items[i] === 'string') return i;
  return -1;
}

// An expression ('=RU:SBER/VIZ:IMOEX', '=2*RU:GAZP-RU:LKOH' — features/ratio.js) gets a
// percent change only while it reads like a price: both closes above zero and the
// day's move within EXPR_PCT_MAX of the previous close. A spread that sits near zero
// (SBER−SBERP: 1 → 2 is "+100%") or below it shows the change in its own units, with a sign
export const EXPR_PCT_MAX = 0.2;

/**
 * Last price and change for the day from the last two daily bars; null when there is
 * nothing to show. { expr: true } — the bars of an expression (the rule above):
 * `change` always, `changePct` only when it means something.
 */
export function quoteOfBars(bars, { expr = false } = {}) {
  const list = Array.isArray(bars) ? bars : [];
  const last = list[list.length - 1];
  const prev = list[list.length - 2];
  if (!last || !Number.isFinite(last.close)) return null;
  const q = { price: last.close };
  if (Number.isFinite(last.timestamp)) q.time = last.timestamp;
  if (!prev || !Number.isFinite(prev.close)) return q;
  const change = last.close - prev.close;
  if (!expr) {
    if (prev.close > 0) {
      q.change = change;
      q.changePct = (change / prev.close) * 100;
    }
    return q;
  }
  q.change = change;
  if (prev.close > 0 && last.close > 0 && Math.abs(change) <= EXPR_PCT_MAX * prev.close) q.changePct = (change / prev.close) * 100;
  return q;
}

/**
 * A change in the units of the price, with a sign: +12.40, −0.0350, 0.00. With
 * `price` the decimals are those of the price (SBER 283.54: −1.22, not −1.2193);
 * without it they follow the size of the change itself (a spread near zero).
 */
export function fmtChange(change, lang = 'en', price = NaN) {
  if (!Number.isFinite(change)) return '';
  const digits = Number.isFinite(price) && price !== 0 ? digitsOf(price) : null;
  const text = digits ? fmtNum(Math.abs(change), lang, digits) : change === 0 ? fmtPrice(1, lang).replace(/1/, '0') : fmtPrice(Math.abs(change), lang);
  const zero = Number(text.replace(/[^0-9]/g, '')) === 0;
  return `${zero ? '' : change > 0 ? '+' : '−'}${text}`;
}

/**
 * The change for the day in the units of the price: the quote's own `change`, or
 * from the percent and the price (price − price / (1 + pct/100)); NaN when neither.
 */
export function changeOf(q) {
  if (!q) return NaN;
  if (Number.isFinite(q.change)) return q.change;
  const k = 1 + q.changePct / 100;
  return Number.isFinite(q.price) && Number.isFinite(q.changePct) && k > 0 ? q.price - q.price / k : NaN;
}

/** The change column: 'pct' (default) or 'abs' (units of the price). */
export const unitsOf = (s) => (s?.units === 'abs' ? 'abs' : 'pct');

/**
 * Text and color of the change cell of a row: { text, dir }. `units` — 'pct' or
 * 'abs'. An expression without a meaningful percent shows its change in its own
 * units in either mode (quoteOfBars); without the change in units a row falls
 * back to the percent. The color follows the sign of what is shown.
 */
export function changeCell(q, { units = 'pct', expr = false, lang = 'en' } = {}) {
  if (!q) return { text: '', dir: '' };
  const signDir = (change, text) => (Number(text.replace(/[^0-9]/g, '')) === 0 ? '' : change > 0 ? 'up' : 'down');
  if (expr && !Number.isFinite(q.changePct) && Number.isFinite(q.change)) {
    const text = fmtChange(q.change, lang);
    return { text, dir: signDir(q.change, text) };
  }
  if (units === 'abs') {
    const change = changeOf(q);
    if (Number.isFinite(change)) {
      const text = fmtChange(change, lang, q.price);
      return { text, dir: signDir(change, text) };
    }
  }
  return { text: fmtPct(q.changePct, lang), dir: dirOf(q.changePct) };
}

/** A quote of the host provider reduced to what the panel uses; null when it has no price. */
export function cleanQuote(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const price = Number(raw.price);
  if (raw.price === null || raw.price === '' || !Number.isFinite(price)) return null;
  const q = { price };
  for (const k of ['changePct', 'change', 'time']) if (raw[k] !== null && raw[k] !== undefined && raw[k] !== '' && Number.isFinite(Number(raw[k]))) q[k] = Number(raw[k]);
  if (raw.delayed) q.delayed = true;
  return q;
}

// Decimals of a price: [minimum, maximum] by its size, so 87.18, 1.0983 and 0.00001234 all read well
const digitsOf = (price) => {
  const a = Math.abs(price);
  return a >= 100000 ? [0, 0] : a >= 100 ? [2, 2] : a >= 10 ? [2, 3] : a >= 1 ? [2, 4] : a >= 0.01 ? [4, 5] : [6, 8];
};
function fmtNum(v, lang, [min, max]) {
  try {
    return v.toLocaleString(lang, { minimumFractionDigits: min, maximumFractionDigits: max });
  } catch {
    return String(Number(v.toFixed(max)));
  }
}
/** Price as text: the number of decimals follows the size of the price. */
export function fmtPrice(price, lang = 'en') {
  if (!Number.isFinite(price)) return '';
  return fmtNum(price, lang, digitsOf(price));
}
/** Change in percent as text with a sign: +1.25%, −0.40%, 0.00%. */
export function fmtPct(pct, lang = 'en') {
  if (!Number.isFinite(pct)) return '';
  const a = Math.abs(pct);
  const d = a >= 100 ? 0 : 2;
  let text;
  try {
    text = a.toLocaleString(lang, { minimumFractionDigits: d, maximumFractionDigits: d });
  } catch {
    text = a.toFixed(d);
  }
  const zero = Number(a.toFixed(d)) === 0;
  return `${zero ? '' : pct > 0 ? '+' : '−'}${text}%`;
}
/** 'up', 'down' or '' — the color class of a change. */
export const dirOf = (pct) => (!Number.isFinite(pct) || Number(Math.abs(pct).toFixed(2)) === 0 ? '' : pct > 0 ? 'up' : 'down');

const shortRef = (ref) => (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref);
const BARS_TTL = 5 * 60_000;
const BARS_PER_TICK = 20;
// The default "open" applies to a terminal at least this wide; below it the charts need the room
const OPEN_MIN_WIDTH = 900;

const CSS = `
.fc-watchlist .fc-panel-b { display: flex; flex-direction: column; overflow: hidden; }
.fc-watchlist-list { flex: 1 1 auto; min-height: 0; padding: 2px 0; overflow-y: auto; outline: none; }
.fc-watchlist-row, .fc-watchlist-sec { user-select: none; -webkit-user-select: none; }
.fc-watchlist-tabs { flex: none; display: flex; gap: 4px; padding: 4px 6px; border-bottom: 1px solid var(--fc-line); }
.fc-watchlist-tab { display: inline-flex; flex: 1 1 auto; align-items: center; justify-content: center; gap: 5px; min-width: 0; min-height: 28px; padding: 0 8px; border: 0; border-radius: var(--fc-radius); background: none; color: var(--fc-muted); font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.fc-watchlist-tab:hover { color: var(--fc-text); background: color-mix(in srgb, var(--fc-text) 7%, transparent); }
.fc-watchlist-tab.on { color: var(--fc-text); background: color-mix(in srgb, var(--fc-accent) 14%, transparent); }
.fc-watchlist-tab svg { flex: none; width: 14px; height: 14px; }
.fc-watchlist-tab.on svg { color: var(--fc-accent); fill: currentColor; }
.fc-watchlist-tab span { overflow: hidden; text-overflow: ellipsis; }
.fc-watchlist-tab em { font-style: normal; font-weight: 400; color: var(--fc-muted); font-variant-numeric: tabular-nums; }
.fc-watchlist-units { flex: none; display: inline-flex; align-self: center; gap: 1px; padding: 2px; border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-text) 7%, transparent); }
.fc-watchlist-unit { min-width: 22px; min-height: 24px; padding: 0 4px; border: 0; border-radius: var(--fc-radius); background: none; color: var(--fc-muted); font: inherit; font-size: 12px; font-weight: 700; line-height: 1; cursor: pointer; }
.fc-watchlist-unit:hover { color: var(--fc-text); }
.fc-watchlist-unit.on { color: var(--fc-text); background: color-mix(in srgb, var(--fc-accent) 22%, transparent); }
.fc-watchlist-unit:focus-visible { outline: 2px solid var(--fc-accent); outline-offset: -2px; }
.fc-watchlist-row { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto 24px; column-gap: 6px; row-gap: 1px; align-items: baseline; padding: 5px 2px 5px 0; border-left: 2px solid transparent; cursor: pointer; }
.fc-watchlist-logos .fc-watchlist-row { grid-template-columns: 24px 20px minmax(0, 1fr) auto 24px; }
.fc-watchlist-row:hover { background: color-mix(in srgb, var(--fc-text) 6%, transparent); }
.fc-watchlist-row.on { border-left-color: var(--fc-accent); background: color-mix(in srgb, var(--fc-accent) 13%, transparent); }
.fc-watchlist-row:focus-visible, .fc-watchlist-sec:focus-visible { outline: 2px solid var(--fc-accent); outline-offset: -2px; }
.fc-watchlist-row.fc-watchlist-favend { margin-bottom: 3px; border-bottom: 1px solid var(--fc-line); }
.fc-watchlist-row b { grid-column: 2; grid-row: 1; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-watchlist-name { grid-column: 2; grid-row: 2; color: var(--fc-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-watchlist-px, .fc-watchlist-pct { grid-column: 3; font-style: normal; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.fc-watchlist-logos .fc-watchlist-row b, .fc-watchlist-logos .fc-watchlist-name { grid-column: 3; }
.fc-watchlist-logos .fc-watchlist-px, .fc-watchlist-logos .fc-watchlist-pct { grid-column: 4; }
.fc-watchlist-px { grid-row: 1; position: relative; min-height: 1.3em; font-weight: 600; }
.fc-watchlist-px.fc-watchlist-late::after { content: '*'; position: absolute; top: 0; left: 100%; color: var(--fc-muted); font-weight: 400; }
.fc-watchlist-pct { grid-row: 2; min-width: 52px; min-height: 1.3em; color: var(--fc-muted); font-size: 12px; }
.fc-watchlist-star { display: inline-flex; grid-column: 1; grid-row: 1 / span 2; align-self: center; align-items: center; justify-content: center; width: 24px; height: 26px; padding: 0; border: 0; border-radius: var(--fc-radius); background: none; color: var(--fc-muted); opacity: .55; cursor: pointer; }
.fc-watchlist-star svg { width: 15px; height: 15px; }
.fc-watchlist-star:hover, .fc-watchlist-star:focus-visible { opacity: 1; color: var(--fc-text); }
.fc-watchlist-star.on { opacity: 1; color: var(--fc-accent); }
.fc-watchlist-star.on svg { fill: currentColor; }
.fc-watchlist-logo { position: relative; display: inline-flex; grid-column: 2; grid-row: 1 / span 2; align-self: center; align-items: center; justify-content: center; width: 20px; height: 20px; overflow: hidden; border-radius: 50%; background: color-mix(in srgb, var(--fc-text) 12%, transparent); color: var(--fc-muted); font-size: 10px; font-weight: 700; line-height: 1; }
.fc-watchlist-logo img { position: absolute; inset: 0; width: 100%; height: 100%; padding: 2px; box-sizing: border-box; object-fit: contain; opacity: 0; }
.fc-watchlist-logo.fc-watchlist-img img { opacity: 1; background: var(--fc-logo-bg, #fff); border-radius: 50%; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fc-text) 14%, transparent); }
.fc-watchlist-pct.fc-watchlist-up { color: var(--fc-up); }
.fc-watchlist-pct.fc-watchlist-down { color: var(--fc-down); }
.fc-watchlist-sec { display: flex; align-items: center; gap: 6px; min-height: 28px; padding: 6px 2px 0 10px; color: var(--fc-muted); font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.fc-watchlist-sec span { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fc-watchlist-more { display: inline-flex; grid-column: -2; grid-row: 1 / span 2; align-self: center; align-items: center; justify-content: center; flex: none; width: 24px; height: 26px; padding: 0; border: 0; border-radius: var(--fc-radius); background: none; color: var(--fc-muted); visibility: hidden; }
.fc-watchlist-more:hover { background: color-mix(in srgb, var(--fc-text) 10%, transparent); color: var(--fc-text); }
.fc-watchlist-row:hover .fc-watchlist-more, .fc-watchlist-sec:hover .fc-watchlist-more, .fc-watchlist-row:focus-visible .fc-watchlist-more, .fc-watchlist-sec:focus-visible .fc-watchlist-more, .fc-watchlist-more:focus-visible { visibility: visible; }
.fc-watchlist-drag .fc-watchlist-more { visibility: hidden; }
.fc-watchlist-moving { opacity: .45; }
.fc-watchlist-drop { box-shadow: inset 0 2px 0 var(--fc-accent); }
.fc-watchlist-drop-end { box-shadow: inset 0 -2px 0 var(--fc-accent); }
.fc-watchlist-empty, .fc-watchlist-note { padding: 8px 10px; color: var(--fc-muted); font-size: 12px; }
.fc-watchlist-now { color: var(--fc-accent); }
.fc-watchlist-foot { flex: none; border-top: 1px solid var(--fc-line); }
.fc-watchlist-foot:empty { display: none; }
.fc-watchlist-add { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 36px; padding: 6px 10px; border: 0; background: none; color: var(--fc-accent); text-align: left; }
.fc-watchlist-add:hover { background: color-mix(in srgb, var(--fc-accent) 10%, transparent); }
.fc-watchlist-add:disabled { opacity: .45; cursor: default; }
.fc-watchlist-add span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fc-watchlist-msep { height: 1px; margin: 4px 0; background: var(--fc-line); }
@media (hover: none) {
  .fc-watchlist-more { visibility: visible; }
}
@media (max-width: 640px) {
  .fc-watchlist-row { padding-top: 8px; padding-bottom: 8px; }
  .fc-watchlist-tab { min-height: 34px; }
  .fc-watchlist-unit { min-width: 30px; min-height: 30px; }
  .fc-watchlist-row { grid-template-columns: 30px minmax(0, 1fr) auto 24px; }
  .fc-watchlist-logos .fc-watchlist-row { grid-template-columns: 30px 20px minmax(0, 1fr) auto 24px; }
  .fc-watchlist-star { width: 30px; height: 34px; }
}
`;

export default {
  name: 'watchlist',
  order: 790,
  strings,
  css: CSS,
  state: { norm: normWatchlist },
  setup(ctx) {
    const { C, T, ui } = ctx;
    const cfg = ctx.config || {};
    const provider = ctx.provider('quotes');
    const pollMs = Math.max(5000, Number(cfg.poll) || 20000);
    const browseMs = Number.isFinite(cfg.browseDelay) ? cfg.browseDelay : 150;
    const sources = (Array.isArray(cfg.sources) ? cfg.sources : []).filter((s) => s && s.title && typeof s.load === 'function');
    const logoOf = typeof cfg.logo === 'function' ? cfg.logo : null;
    const narrow = () => Boolean(globalThis.matchMedia?.('(max-width: 640px)').matches);
    const ICON = {
      list: ui.icon(`<path d="M3 5h8M3 10h8M3 15h8"/>${ui.dot(15.500, 5)}${ui.dot(15.500, 10)}${ui.dot(15.500, 15)}`),
      down: ui.icon('<path d="M6 8l4 4 4-4"/>'),
      more: ui.icon(`${ui.dot(5, 10)}${ui.dot(10, 10)}${ui.dot(15, 10)}`),
    };

    // ---------------------------------------------------------------- lists
    // Until the user changes something the slice has no `lists`: the list is
    // the host's `defaults`. Every change copies the lists, edits the copy
    // and stores it through the normalizer.
    const slice = () => ctx.store.get() || {};
    const defaults = normItems(cfg.defaults, C.okRef);
    const lists = () => (slice().lists?.length ? slice().lists : [{ name: '', items: defaults }]);
    const curIndex = () => Math.min(lists().length - 1, Math.max(0, slice().cur || 0));
    const cur = () => lists()[curIndex()];
    const listTitle = (l, k) => l.name || (k === 0 ? T('Watchlist') : `${T('List')} ${k + 1}`);
    // Favorites — one ordered set for all lists; the tab of the panel: 'all' (the list) or 'fav'
    const favs = () => slice().fav || [];
    const view = () => (slice().view === 'fav' ? 'fav' : 'all');
    // A list operation (switch, new list, import, new section) brings the user back to the list
    function update(fn) {
      const s = slice();
      const next = { cur: curIndex(), lists: lists().map((l) => ({ name: l.name, items: l.items.slice() })) };
      if (typeof s.open === 'boolean') next.open = s.open;
      if (s.fav) next.fav = s.fav.slice();
      if (s.view) next.view = s.view;
      if (s.units) next.units = s.units;
      fn(next, next.lists[next.cur]);
      ctx.store.set(normWatchlist(next, { okRef: C.okRef }));
      render();
      ctx.emit('watchlist:change', JSON.parse(JSON.stringify(lists())));
    }
    // Favorites and the tab only: the default list stays the default (no `lists` in the state)
    function patch(fn) {
      const next = { ...slice(), fav: favs().slice() };
      fn(next);
      ctx.store.set(normWatchlist(next, { okRef: C.okRef }));
      render();
    }
    /** Star (on = true), unstar (false) or toggle (undefined); true when the favorites changed. */
    function setFav(ref, on) {
      const has = favs().includes(ref);
      const want = on === undefined ? !has : Boolean(on);
      if (want === has) return false;
      if (want && !C.okRef(ref)) return false;
      if (want && favs().length >= WATCHLIST_LIMITS.fav) {
        say(`${T('Favorites are full')}: ${WATCHLIST_LIMITS.fav}`);
        return false;
      }
      patch((next) => (next.fav = want ? [...next.fav, ref] : next.fav.filter((r) => r !== ref)));
      ctx.emit('watchlist:fav', favs().slice());
      if (want && panel?.shown && !quotes.has(ref)) tick();
      return true;
    }
    function setView(v) {
      if (view() === v) return;
      focusI = -1;
      patch((next) => {
        if (v === 'fav') next.view = 'fav';
        else delete next.view;
      });
      if (listEl) listEl.scrollTop = 0;
      tick();
    }
    // The change column: percent or units of the price. Only a repaint of the rows
    // from the quotes already at hand — no request, no new rows
    const units = () => unitsOf(slice());
    function setUnits(u) {
      if (units() === u) return;
      const next = { ...slice() };
      if (u === 'abs') next.units = 'abs';
      else delete next.units;
      ctx.store.set(normWatchlist(next, { okRef: C.okRef }));
      paintUnits();
      for (const ref of rows.keys()) paintQuote(ref);
    }

    // ---------------------------------------------------------------- panel
    let panel = null;
    let titleEl = null;
    let listEl = null;
    let footEl = null;
    let tabAll = null;
    let tabFav = null;
    let unitBtns = null;
    let shown = []; // viewEntries() of the rows on screen, index = row index
    let rowEls = [];
    let focusI = -1;
    let destroyed = false;
    let notice = '';
    let noticeTimer = 0;
    let footKey = null;
    const rows = new Map(); // ref → { row, sym, name, px, pct }
    const infos = new Map(); // ref → SymbolInfo | null
    const quotes = new Map(); // ref → { price, changePct?, change?, time?, delayed?, src: 'host' | 'bars' }
    // The ticker of a symbol: from its resolved info, from the chart that shows it, or the tail of the reference
    const symOf = (ref) => infos.get(ref)?.sym || ctx.cells().find((c) => c.info?.ref === ref)?.info.sym || shortRef(ref);
    const nameOf = (ref) => {
      const info = infos.get(ref);
      // The datafeed does not know the symbol (it was asked and said so): the row says it instead of a name
      if (info === null && ctx.symbolMissing?.(ref)) return T('No data');
      return info && info.name && info.name !== info.sym ? info.name : '';
    };
    // The charts of the tab are held at a past moment (a bar replay): the prices of the list are still today's
    const replaying = () => {
      const cell = ctx.active();
      return Boolean(cell) && ctx.pipe('replay:until', null, cell) !== null;
    };

    const button = ui.topButton({ side: 'right', icon: ICON.list, title: T('Watchlist'), priority: 80, onClick: () => show(!panel?.shown) });

    function build() {
      panel = ui.sidePanel({ title: T('Watchlist'), width: cfg.width || 272, cls: 'fc-watchlist' });
      const head = panel.head;
      titleEl = head.children[0];
      const close = head.children[head.children.length - 1];
      const menuBtn = ui.btn('fc-ib', ICON.down, T('Lists and sections'));
      const addBtn = ui.btn('fc-ib', ui.icons.plus, T('Add symbol'));
      head.insertBefore(menuBtn, close);
      head.insertBefore(addBtn, close);
      menuBtn.addEventListener('click', () => listMenu(menuBtn));
      // The same search box that changes the symbol of a chart: here the pick goes to the list (or to the favorites on their tab)
      addBtn.addEventListener('click', () => ui.searchSymbol(addBtn, (ref) => (view() === 'fav' ? setFav(ref, true) : addRef(ref))));
      // The tabs are always there (fixed height): switching does not move the list
      const tabs = ui.el('div', 'fc-watchlist-tabs');
      tabs.setAttribute('role', 'tablist');
      const tab = (v) => {
        const b = ui.btn('fc-watchlist-tab', '');
        b.setAttribute('role', 'tab');
        b.addEventListener('click', () => setView(v));
        tabs.appendChild(b);
        return b;
      };
      tabAll = tab('all');
      tabFav = tab('fav');
      // "%" / plus-minus sign: the change column of every list and tab
      const unitBox = ui.el('div', 'fc-watchlist-units');
      unitBox.setAttribute('role', 'group');
      unitBox.setAttribute('aria-label', T('Change for the day'));
      unitBtns = { pct: ui.btn('fc-watchlist-unit', '%', T('Change in percent')), abs: ui.btn('fc-watchlist-unit', '\u00b1', T('Change in price units')) };
      for (const [u, b] of Object.entries(unitBtns)) {
        b.addEventListener('click', () => setUnits(u));
        unitBox.appendChild(b);
      }
      tabs.appendChild(unitBox);
      listEl = ui.el('div', `fc-watchlist-list${logoOf ? ' fc-watchlist-logos' : ''}`);
      listEl.setAttribute('role', 'listbox');
      listEl.setAttribute('aria-label', T('Watchlist'));
      footEl = ui.el('div', 'fc-watchlist-foot');
      panel.box.append(tabs, listEl, footEl);
      listEl.addEventListener('keydown', onKeys);
      listEl.addEventListener('pointerdown', dragStart);
      listEl.addEventListener('pointermove', dragMove);
      listEl.addEventListener('pointerup', dragEnd);
      listEl.addEventListener('pointercancel', dragEnd);
      panel.onToggle = (open) => {
        button.classList.toggle('on', open);
        if (open) {
          render();
          start();
        } else stop();
        if (remember && !narrow()) saveOpen(open);
        ctx.emit('watchlist:toggle', open);
      };
    }
    // `remember: false` — the panel follows the saved state, the state is not written
    let remember = true;
    function show(yes, opts = {}) {
      if (yes && !panel) build();
      if (!panel || panel.shown === Boolean(yes)) return;
      remember = opts.remember !== false;
      panel.show(Boolean(yes));
      remember = true;
    }
    function saveOpen(open) {
      const s = slice();
      if (s.open === open) return;
      ctx.store.set(normWatchlist({ ...s, open }, { okRef: C.okRef }));
    }
    // A phone never opens the panel by itself: there it covers the charts
    const wantOpen = () => {
      if (narrow()) return false;
      const s = slice();
      if (typeof s.open === 'boolean') return s.open;
      return Boolean(cfg.open) && (ctx.root.clientWidth || 0) >= OPEN_MIN_WIDTH;
    };

    // ---------------------------------------------------------------- rows
    function render() {
      if (!panel) return;
      const list = cur();
      const top = listEl.scrollTop;
      titleEl.textContent = listTitle(list, curIndex());
      listEl.textContent = '';
      rows.clear();
      rowEls = [];
      const activeRef = ctx.active()?.st.ref;
      const v = view();
      const fav = favs();
      paintTabs(v, fav.length);
      paintUnits();
      shown = viewEntries(list.items, fav, v);
      const starred = new Set(fav);
      if (!(focusI < shown.length)) focusI = -1;
      const tabAt = focusI >= 0 ? focusI : Math.max(0, shown.findIndex((e) => e.item === activeRef));
      shown.forEach((e, i) => {
        const row = typeof e.item === 'string' ? symbolRow(e.item, i, activeRef, starred.has(e.item)) : sectionRow(e.item, i);
        // the line under the starred symbols at the top of the list
        if (v === 'all' && e.block === 'fav' && shown[i + 1] && shown[i + 1].block !== 'fav') row.classList.add('fc-watchlist-favend');
        row.tabIndex = i === tabAt ? 0 : -1;
        row.addEventListener('focus', () => (focusI = i));
        rowEls.push(row);
        listEl.appendChild(row);
      });
      if (!shown.length) listEl.appendChild(ui.el('div', 'fc-watchlist-empty', ui.esc(v === 'fav' ? T('No favorites yet: tap the star next to a symbol') : T('The list is empty'))));
      listEl.scrollTop = top;
      footKey = null;
      renderFoot();
      for (const ref of rows.keys()) paintQuote(ref);
      resolveNames();
    }
    function moreButton(i) {
      const more = ui.btn('fc-watchlist-more', ICON.more, T('Actions'));
      more.addEventListener('click', () => itemMenu(more, i));
      return more;
    }
    function paintTabs(v, n) {
      tabAll.innerHTML = `<span>${ui.esc(T('All'))}</span>`;
      tabFav.innerHTML = `${ui.icons.star}<span>${ui.esc(T('Favorites'))}</span>${n ? `<em>${n}</em>` : ''}`;
      for (const [b, k] of [[tabAll, 'all'], [tabFav, 'fav']]) {
        b.classList.toggle('on', v === k);
        b.setAttribute('aria-selected', v === k ? 'true' : 'false');
      }
    }
    function paintUnits() {
      if (!unitBtns) return;
      const u = units();
      for (const [k, b] of Object.entries(unitBtns)) {
        b.classList.toggle('on', u === k);
        b.setAttribute('aria-pressed', u === k ? 'true' : 'false');
      }
    }
    // Row cells, in this order: ticker, price, name, change, star, [logo], menu.
    // The grid puts the star (and the logo) at the start of the row.
    function symbolRow(ref, i, activeRef, starred) {
      const on = ref === activeRef;
      const row = ui.el('div', `fc-watchlist-row${on ? ' on' : ''}`);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      const sym = ui.el('b', '', ui.esc(symOf(ref)));
      const name = ui.el('span', 'fc-watchlist-name', ui.esc(nameOf(ref)));
      const px = ui.el('i', 'fc-watchlist-px');
      px.title = T('Last price');
      const pct = ui.el('em', 'fc-watchlist-pct');
      pct.title = units() === 'abs' ? T('Change for the day in price units') : T('Change for the day');
      const star = ui.btn(`fc-watchlist-star${starred ? ' on' : ''}`, ui.icons.star, starred ? T('Remove from favorites') : T('Add to favorites'));
      star.setAttribute('aria-pressed', starred ? 'true' : 'false');
      star.addEventListener('click', () => setFav(ref, !starred));
      const more = moreButton(i);
      row.append(sym, px, name, pct, star);
      if (logoOf) row.append(logoEl(ref));
      row.append(more);
      row.addEventListener('click', (e) => {
        if (more.contains(e.target) || star.contains(e.target) || dragged) return;
        focusI = i;
        pick(ref);
      });
      rows.set(ref, { row, sym, name, px, pct });
      return row;
    }
    // The logo of a row: a badge with the first letter at once, the image over it
    // once it has loaded. The host's "no logo" answer (a 1×1 picture) and a failed
    // image leave the badge and are not asked again; the image (loaded or still
    // loading) is reused by the next render, so a change of the list neither blinks
    // nor asks again.
    const logoImgs = new Map(); // ref → <img>
    const logoOk = new Set(); // refs whose image has loaded
    const noLogo = new Set();
    function logoEl(ref) {
      const box = ui.el('span', 'fc-watchlist-logo');
      box.setAttribute('aria-hidden', 'true');
      box.textContent = isExprRef(ref) ? '=' : (String(symOf(ref)).match(/[\p{L}\p{N}]/u)?.[0] || '\u2022').toUpperCase();
      const known = logoImgs.get(ref);
      if (known) {
        box.classList.toggle('fc-watchlist-img', logoOk.has(ref));
        box.appendChild(known);
        return box;
      }
      if (noLogo.has(ref)) return box;
      let url = '';
      try {
        url = String(logoOf(ref) || '');
      } catch {
        url = '';
      }
      if (!url) {
        noLogo.add(ref);
        return box;
      }
      const img = document.createElement('img');
      img.alt = '';
      img.width = 20;
      img.height = 20;
      img.loading = 'lazy';
      img.decoding = 'async';
      // the image may sit in the box of a later render by now: its parent, not `box`
      const drop = () => {
        noLogo.add(ref);
        logoImgs.delete(ref);
        img.parentNode?.classList.remove('fc-watchlist-img');
        img.remove();
      };
      img.addEventListener('load', () => {
        if (!(img.naturalWidth > 1)) return drop();
        logoOk.add(ref);
        img.parentNode?.classList.add('fc-watchlist-img');
      });
      img.addEventListener('error', drop);
      logoImgs.set(ref, img);
      img.src = url;
      box.appendChild(img);
      return box;
    }
    function sectionRow(item, i) {
      const row = ui.el('div', 'fc-watchlist-sec');
      const title = ui.el('span');
      // a section title is the user's text: never markup
      title.textContent = item.h;
      row.append(title, moreButton(i));
      return row;
    }
    function markActive() {
      if (!panel?.shown) return;
      const ref = ctx.active()?.st.ref;
      for (const [r, x] of rows) {
        x.row.classList.toggle('on', r === ref);
        x.row.setAttribute('aria-selected', r === ref ? 'true' : 'false');
      }
      renderFoot();
    }
    function renderFoot() {
      if (!panel) return;
      // On the favorites tab the offer and the cap are those of the favorites
      const fv = view() === 'fav';
      const refs = fv ? favs() : refsOf(cur().items);
      const cap = fv ? WATCHLIST_LIMITS.fav : WATCHLIST_LIMITS.items;
      const ref = ctx.active()?.st.ref || '';
      const full = refs.length >= cap;
      const late = refs.some((r) => quotes.get(r)?.delayed);
      const offer = ref && !refs.includes(ref) ? ref : '';
      const past = replaying();
      const key = JSON.stringify([fv, offer, offer && symOf(offer), full, late, notice, past]);
      if (key === footKey) return;
      footKey = key;
      footEl.textContent = '';
      if (past) footEl.appendChild(ui.el('div', 'fc-watchlist-note fc-watchlist-now', ui.esc(T('Replay is on: the prices in the list are current'))));
      if (offer) {
        const label = fv ? T('Add to favorites') : T('Add to the list');
        const add = ui.btn('fc-watchlist-add', `${fv ? ui.icons.star : ui.icons.plus}<span>${ui.esc(label)}: <b>${ui.esc(symOf(offer))}</b></span>`, label);
        add.disabled = full;
        add.addEventListener('click', () => (fv ? setFav(offer, true) : addRef(offer)));
        footEl.appendChild(add);
      }
      if (notice) footEl.appendChild(ui.el('div', 'fc-watchlist-note', ui.esc(notice)));
      else if (full) footEl.appendChild(ui.el('div', 'fc-watchlist-note', `${ui.esc(fv ? T('Favorites are full') : T('The list is full'))}: ${cap}`));
      if (late) footEl.appendChild(ui.el('div', 'fc-watchlist-note', `* ${ui.esc(T('Delayed quote'))}`));
    }
    function say(text) {
      notice = text;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        notice = '';
        renderFoot();
      }, 3000);
      renderFoot();
    }
    function focusRow(i) {
      focusI = i;
      rowEls.forEach((r, k) => (r.tabIndex = k === i ? 0 : -1));
      rowEls[i]?.focus();
      rowEls[i]?.scrollIntoView({ block: 'nearest' });
    }

    // ---------------------------------------------------------------- actions
    // The same path as a pick in the symbol search: the active chart opens the symbol
    function pick(ref, { keep = false } = {}) {
      const cell = ctx.active();
      if (!cell) return;
      ctx.setSymbol(cell, ref);
      ctx.emit('watchlist:open', ref);
      markActive();
      // On a phone the panel covers the charts: a tap on a row gives the screen back
      if (!keep && narrow()) show(false);
    }
    let browseTimer = 0;
    function browse(ref) {
      clearTimeout(browseTimer);
      if (browseMs > 0) browseTimer = setTimeout(() => pick(ref, { keep: true }), browseMs);
      else pick(ref, { keep: true });
    }
    function addRef(ref) {
      const got = withRef(cur().items, ref, C.okRef);
      if (got.why === 'full') say(`${T('The list is full')}: ${WATCHLIST_LIMITS.items}`);
      // already in the list: show where
      else if (got.why === 'dup' && panel?.shown && shown.some((e) => e.item === ref)) focusRow(shown.findIndex((e) => e.item === ref));
      if (got.why) return false;
      update((next, list) => (list.items = got.items));
      if (panel?.shown) {
        rowEls[rowEls.length - 1]?.scrollIntoView({ block: 'nearest' });
        tick();
      }
      return true;
    }
    // `li` — index in the items of the current list
    function removeAt(li) {
      if (!(li >= 0 && li < cur().items.length)) return;
      const at = shown.findIndex((e) => e.li === li);
      update((next, list) => list.items.splice(li, 1));
      if (rowEls.length && at >= 0) focusRow(Math.min(at, rowEls.length - 1));
    }
    // A row on screen: on the favorites tab "remove" takes the star off, on the list it removes the item
    function removeRow(i) {
      const e = shown[i];
      if (!e) return;
      if (view() === 'fav') {
        setFav(e.item, false);
        if (rowEls.length) focusRow(Math.min(i, rowEls.length - 1));
      } else removeAt(e.li);
    }
    // Row `i` takes the place of row `j` (both on screen, in the same block): the
    // starred block reorders the favorites, the rest reorders the list
    function moveTo(i, j) {
      const a = shown[i];
      const b = shown[j];
      if (!a || !b || i === j || a.block !== b.block) return;
      if (a.block === 'fav') {
        patch((next) => (next.fav = moveItem(next.fav, a.fi, b.fi)));
        ctx.emit('watchlist:fav', favs().slice());
      } else update((next, list) => (list.items = moveItem(list.items, a.li, b.li)));
      focusRow(j);
    }
    // First and last row index of the block of row `i`
    function blockOf(i) {
      let lo = i;
      let hi = i;
      while (shown[lo - 1] && shown[lo - 1].block === shown[i].block) lo--;
      while (shown[hi + 1] && shown[hi + 1].block === shown[i].block) hi++;
      return [lo, hi];
    }
    function listMenu(anchor) {
      ui.openPop(anchor, 'fc-menu', (p) => {
        const item = (label, fn, on = false) => {
          const b = ui.btn(`fc-mi${on ? ' on' : ''}`, '');
          // list names and source titles are not this module's markup
          b.textContent = label;
          b.addEventListener('click', () => {
            ui.closePop();
            fn();
          });
          p.appendChild(b);
          return b;
        };
        const all = lists();
        if (all.length > 1) {
          all.forEach((l, k) => item(listTitle(l, k), () => switchTo(k), k === curIndex()));
          p.appendChild(ui.el('div', 'fc-watchlist-msep'));
        }
        item(T('New list'), newList).disabled = all.length >= WATCHLIST_LIMITS.lists;
        item(T('Rename list'), renameList);
        if (all.length > 1) item(T('Delete list'), deleteList);
        item(T('Add section'), addSection);
        for (const src of sources) item(String(src.title), () => importFrom(src));
      });
    }
    function itemMenu(anchor, i) {
      ui.openPop(anchor, 'fc-menu', (p) => {
        const e = shown[i];
        if (!e) return;
        const near = (k) => Boolean(shown[k]) && shown[k].block === e.block;
        const item = (label, fn, off = false) => {
          const b = ui.btn('fc-mi', ui.esc(label));
          b.disabled = off;
          b.addEventListener('click', () => {
            ui.closePop();
            fn();
          });
          p.appendChild(b);
        };
        if (isSection(e.item)) item(T('Rename'), () => renameSection(e.li));
        item(T('Move up'), () => moveTo(i, i - 1), !near(i - 1));
        item(T('Move down'), () => moveTo(i, i + 1), !near(i + 1));
        item(view() === 'fav' ? T('Remove from favorites') : T('Remove'), () => removeRow(i));
      });
    }
    function switchTo(k) {
      if (k === curIndex() && view() === 'all') return;
      focusI = -1;
      update((next) => {
        next.cur = k;
        delete next.view;
      });
      if (listEl) listEl.scrollTop = 0;
      tick();
    }
    function newList() {
      if (lists().length >= WATCHLIST_LIMITS.lists) return;
      const name = prompt(T('List name'), `${T('List')} ${lists().length + 1}`);
      if (name === null) return;
      focusI = -1;
      update((next) => {
        next.lists.push({ name, items: [] });
        next.cur = next.lists.length - 1;
        delete next.view;
      });
    }
    function renameList() {
      const name = prompt(T('List name'), listTitle(cur(), curIndex()));
      if (name === null) return;
      update((next, list) => (list.name = name));
    }
    function deleteList() {
      if (lists().length < 2 || !confirm(T('Delete this list?'))) return;
      focusI = -1;
      update((next) => {
        next.lists.splice(next.cur, 1);
        next.cur = Math.max(0, next.cur - 1);
      });
      tick();
    }
    function addSection() {
      const h = prompt(T('Section name'), '');
      if (!h || !h.trim()) return;
      update((next, list) => {
        list.items.push({ h });
        delete next.view;
      });
      rowEls[rowEls.length - 1]?.scrollIntoView({ block: 'nearest' });
    }
    function renameSection(i) {
      const h = prompt(T('Section name'), cur().items[i]?.h || '');
      if (!h || !h.trim()) return;
      update((next, list) => (list.items[i] = { h }));
    }
    async function importFrom(src) {
      let refs = null;
      try {
        refs = await src.load();
      } catch {
        refs = null;
      }
      if (destroyed) return;
      if (!Array.isArray(refs)) {
        say(T('Could not load'));
        return;
      }
      let items = cur().items;
      let full = false;
      for (const ref of refs) {
        const got = withRef(items, ref, C.okRef);
        items = got.items;
        full = full || got.why === 'full';
      }
      if (items !== cur().items || view() === 'fav') {
        update((next, list) => {
          list.items = items;
          delete next.view;
        });
      }
      if (full) say(`${T('The list is full')}: ${WATCHLIST_LIMITS.items}`);
      tick();
    }

    // ---------------------------------------------------------------- keyboard
    // With the focus in the list: arrows walk the symbols and open each one
    // (a quick look through the list), Alt+arrows move the item, Enter opens,
    // Delete removes. The keys are taken here, so the shortcuts of the
    // terminal (Delete for a drawing, undo) do not fire as well.
    function onKeys(e) {
      if (e.ctrlKey || e.metaKey) return;
      const items = shown.map((x) => x.item);
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        take();
        if (e.altKey) {
          moveTo(focusI, focusI + dir);
          return;
        }
        // nothing focused yet: start from the symbol on the active chart
        const at = focusI >= 0 ? focusI : items.indexOf(ctx.active()?.st.ref);
        const to = stepIndex(items, at >= 0 ? at : dir > 0 ? -1 : items.length, dir);
        if (to < 0) return;
        focusRow(to);
        browse(items[to]);
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (e.target?.closest?.('button') || typeof items[focusI] !== 'string') return;
        take();
        clearTimeout(browseTimer);
        pick(items[focusI]);
      } else if (e.key === 'Delete' && focusI >= 0) {
        take();
        removeRow(focusI);
      }
    }

    // ---------------------------------------------------------------- drag to reorder
    // Mouse and pen drag a row; on a touch screen the list scrolls instead and
    // the row menu (Move up / Move down) or Alt+arrows do the same job.
    let drag = null;
    let dragged = false;
    const dropMark = (to) => {
      rowEls.forEach((r, k) => {
        r.classList.toggle('fc-watchlist-drop', k === to);
        r.classList.toggle('fc-watchlist-drop-end', to >= rowEls.length && k === rowEls.length - 1);
      });
    };
    function dragStart(e) {
      if (e.pointerType === 'touch' || e.button > 0 || e.target?.closest?.('button')) return;
      const i = rowEls.findIndex((r) => r.contains(e.target));
      if (i >= 0) drag = { i, y: e.clientY, on: false, to: -1 };
    }
    function dragMove(e) {
      if (!drag) return;
      if (!drag.on) {
        if (Math.abs(e.clientY - drag.y) < 5) return;
        drag.on = true;
        listEl.classList.add('fc-watchlist-drag');
        rowEls[drag.i]?.classList.add('fc-watchlist-moving');
        listEl.setPointerCapture?.(e.pointerId);
      }
      let to = rowEls.length;
      for (let k = 0; k < rowEls.length; k++) {
        const r = rowEls[k].getBoundingClientRect();
        if (e.clientY < r.top + r.height / 2) {
          to = k;
          break;
        }
      }
      // a row stays in its block: the starred ones among the starred, the rest below them
      const [lo, hi] = blockOf(drag.i);
      to = Math.max(lo, Math.min(hi + 1, to));
      drag.to = to;
      dropMark(to);
    }
    function dragEnd() {
      const d = drag;
      drag = null;
      if (!d?.on) return;
      listEl.classList.remove('fc-watchlist-drag');
      rowEls[d.i]?.classList.remove('fc-watchlist-moving');
      dropMark(-1);
      // the click that ends the drag must not open the symbol
      dragged = true;
      setTimeout(() => (dragged = false), 0);
      const to = d.to > d.i ? d.to - 1 : d.to;
      if (d.to >= 0) moveTo(d.i, to);
    }

    // ---------------------------------------------------------------- names and quotes
    const asked = new Set();
    const nameQueue = [];
    let workers = 0;
    function paintName(ref) {
      const x = rows.get(ref);
      if (!x) return;
      x.sym.textContent = symOf(ref);
      x.name.textContent = nameOf(ref);
      x.row.title = nameOf(ref) || symOf(ref);
      renderFoot();
    }
    // Names come from the datafeed, a few at a time: a long list must not fire a hundred requests at once
    function resolveNames() {
      for (const ref of rows.keys()) {
        if (asked.has(ref)) continue;
        asked.add(ref);
        nameQueue.push(ref);
      }
      const work = async () => {
        while (nameQueue.length && !destroyed) {
          const ref = nameQueue.shift();
          infos.set(ref, await ctx.symbolInfo(ref).catch(() => null));
          paintName(ref);
        }
        workers--;
      };
      while (workers < 4 && workers < nameQueue.length) {
        workers++;
        work();
      }
    }
    function paintQuote(ref) {
      const x = rows.get(ref);
      if (!x) return;
      const q = quotes.get(ref);
      // Percent or units of the price (changeCell); an expression without a meaningful percent — its own units
      const u = units();
      const { text, dir } = changeCell(q, { units: u, expr: isExprRef(ref), lang: ctx.lang });
      x.px.textContent = q ? fmtPrice(q.price, ctx.lang) : '';
      x.px.classList.toggle('fc-watchlist-late', Boolean(q?.delayed));
      x.px.title = q?.delayed ? T('Delayed quote') : T('Last price');
      x.pct.textContent = text;
      x.pct.title = u === 'abs' ? T('Change for the day in price units') : T('Change for the day');
      x.pct.classList.toggle('fc-watchlist-up', dir === 'up');
      x.pct.classList.toggle('fc-watchlist-down', dir === 'down');
    }
    let seq = 0;
    let timer = 0;
    let lastTick = 0;
    let barsBusy = false;
    const barsAt = new Map(); // ref → when its daily bars were last asked
    async function tick() {
      if (!panel?.shown || document.hidden || destroyed) return;
      lastTick = Date.now();
      const my = ++seq;
      // the symbols of the tab on screen: the list or the favorites
      const refs = view() === 'fav' ? favs().slice() : refsOf(cur().items);
      if (!refs.length) return;
      let got = null;
      if (provider) {
        try {
          got = await provider(refs);
        } catch {
          got = null;
        }
      }
      if (my !== seq || destroyed) return;
      const missing = [];
      for (const ref of refs) {
        const q = cleanQuote(got?.[ref]);
        if (q) {
          quotes.set(ref, { ...q, src: 'host' });
          paintQuote(ref);
        } else if (quotes.get(ref)?.src !== 'host') missing.push(ref);
      }
      renderFoot();
      fromBars(missing);
    }
    // No quote from the host: the last two daily bars of the datafeed give the
    // price and the change. One symbol at a time, each not more often than BARS_TTL.
    async function fromBars(refs) {
      if (barsBusy) return;
      barsBusy = true;
      try {
        let n = 0;
        for (const ref of refs) {
          if (n >= BARS_PER_TICK || destroyed || !panel?.shown) break;
          if (Date.now() - (barsAt.get(ref) || 0) < BARS_TTL) continue;
          barsAt.set(ref, Date.now());
          n++;
          try {
            const info = await ctx.symbolInfo(ref);
            if (!info || (info.tfs?.length && !info.tfs.includes('1d'))) continue;
            const { bars } = await ctx.fetchBars(ref, '1d', { limit: 2 });
            setFromBars(ref, bars);
          } catch {
            // this symbol stays without a price until the next round
          }
        }
      } finally {
        barsBusy = false;
      }
    }
    function setFromBars(ref, bars) {
      if (destroyed || quotes.get(ref)?.src === 'host') return;
      const q = quoteOfBars(bars, { expr: isExprRef(ref) });
      if (!q) return;
      quotes.set(ref, { ...q, src: 'bars' });
      paintQuote(ref);
    }
    function start() {
      stop();
      timer = setInterval(tick, pollMs);
      tick();
    }
    function stop() {
      clearInterval(timer);
      timer = 0;
      seq++;
    }
    const onVisible = () => {
      if (!document.hidden && panel?.shown && Date.now() - lastTick > pollMs / 2) tick();
    };
    document.addEventListener('visibilitychange', onVisible);

    // ---------------------------------------------------------------- hooks
    for (const event of ['cell:active', 'tab:change', 'cell:load', 'sync']) ctx.on(event, markActive);
    // A daily chart that is on screen already has the bars: no request needed for its symbol
    ctx.on('cell:data', (cell) => {
      // …unless the chart is held at a past moment: its last bars are not today's price
      if (cell.st.tf === '1d' && rows.has(cell.st.ref) && ctx.pipe('replay:until', null, cell) === null) setFromBars(cell.st.ref, cell.raw.slice(-2));
    });
    // A replay started or ended (an event of the replay module, when there is one): the note under the list
    let wasPast = false;
    ctx.on('replay:change', (now) => {
      if (Boolean(now?.on) === wasPast) return;
      wasPast = Boolean(now?.on);
      renderFoot();
    });
    // The account copy replaced the state: other lists, maybe another "open"
    ctx.on('state:load', () => {
      focusI = -1;
      const want = wantOpen();
      if (want !== Boolean(panel?.shown)) show(want, { remember: false });
      else if (panel?.shown) {
        render();
        tick();
      }
    });
    ctx.on('destroy', () => {
      destroyed = true;
      stop();
      clearTimeout(browseTimer);
      clearTimeout(noticeTimer);
      document.removeEventListener('visibilitychange', onVisible);
    });
    ctx.expose({
      watchlist: {
        show: () => show(true),
        hide: () => show(false),
        toggle: () => show(!panel?.shown),
        shown: () => Boolean(panel?.shown),
        lists: () => JSON.parse(JSON.stringify(lists())),
        refs: () => refsOf(cur().items),
        add: (ref) => addRef(ref),
        remove: (ref) => removeAt(cur().items.indexOf(ref)),
        quotes: () => Object.fromEntries([...quotes].map(([ref, q]) => [ref, { ...q }])),
        refresh: () => tick(),
        favorites: () => favs().slice(),
        favorite: (ref, on) => setFav(ref, on),
        units: (u) => {
          if (u === 'pct' || u === 'abs') setUnits(u);
          return units();
        },
      },
    });
    if (wantOpen()) show(true, { remember: false });
  },
};
