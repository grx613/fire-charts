// Fire Charts — charts of an expression of symbols: 'SBER/IMOEX' (a ratio),
// 'SBER-SBERP' (a spread), '2*GAZP-LKOH', 'BTC/ETH' (docs/FEATURES.md,
// "Wrapping the datafeed"; docs/API.md, "Expressions").
//
// The module stands between the terminal and the host's datafeed. A symbol
// whose reference starts with '=' is an expression (expr.js): its info is
// made of the infos of its symbols, its bars — of their bars, asked from the
// same datafeed with the same interval and range (two symbols — two requests,
// nothing new on the host's side). Everything else goes to the datafeed as is.
// So an expression chart is an ordinary chart for the rest of the terminal:
// indicators, drawings, intervals (custom ones too), comparison, replay and
// shared links work on it without knowing.
//
// The search field takes an expression as typed: 'SBER/IMOEX', 'SBER - SBERP',
// '2*GAZP-LKOH'. Every name in it is looked up with the datafeed's own search
// (the first result whose ticker is that name, or the first result); a name
// with a dash in it is written in quotes or with its market ('US:BRK-B').
//
// How a bar of an expression is made (combineBars, the rule is in the docs):
// the times are those of the first symbol; every other symbol gives its bar of
// the same time (the same day, week or month for long intervals) or, if it has
// none, its last close before — a market that is closed holds its last price;
// before the first bar of any symbol there are no bars. Open and close are the
// expression of the opens and of the closes; high and low — the largest and
// the smallest of open, close, the expression of the highs and the expression
// of the lows (as if the symbols reached their extremes at the same moment —
// the true extremes of a ratio inside a bar are not known from the bars).
// A bar whose value is not a number (a division by zero) is left out. Volume — none.
import strings from './ratio.i18n.js';
import { bucketOf } from './compare.js';
import { isExprRef, parseExpr, parseExprRef, exprRef, exprText, exprValue, exprSymbols, mapSymbols, okExprRef, exprInput } from '../expr.js';

const shortRef = (ref) => (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref);
// A symbol inside an expression is written by its ticker: the datafeed's short name when it
// looks like one ('SBER', 'BRK-B'), otherwise the end of its reference ('Moex Russia' → 'IMOEX')
const TICKER_OK = /^[A-Za-z0-9.^_=-]{1,24}$/;
export const tickerOf = (ref, sym) => (typeof sym === 'string' && TICKER_OK.test(sym) ? sym : shortRef(ref));
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toUpperCase() === b.toUpperCase();

// A query that is not an expression but looks like a formula → the kind of a hint, or ''.
// 'divide' — two names joined by a sign that is not an operation ('DOGE|BTC', 'SBER % IMOEX'):
// how to divide; 'expr' — an operation or a bracket that did not make an expression ('SBER/',
// names in another alphabet, '2*(A'): what an expression is made of. A dash alone ('BRK-B',
// a name with a dash), '&' ('S&P 500') and a ':' with no space ('RU:SBER') are names and
// references, not formulas.
export function formulaHint(query) {
  const q = exprInput(String(query || '').trim());
  if (!q) return '';
  if (/[/*+()]/.test(q)) return 'expr';
  if (/^[^\s|%;~#]+\s*[|%;~#]\s*[^\s|%;~#]+$/.test(q)) return 'divide';
  return '';
}

/**
 * Bars of an expression. tree — expr.js tree; symbols — its symbols in order
 * (the first one gives the times); series — their bars in the same order,
 * oldest first; tf — a ready-made interval of the request.
 */
export function combineBars(tree, symbols, series, tf) {
  const main = Array.isArray(series[0]) ? series[0] : [];
  const at = symbols.map(() => 0);
  const last = symbols.map(() => null);
  const out = [];
  for (const m of main) {
    const key = bucketOf(m.timestamp, tf);
    const o = new Map();
    const h = new Map();
    const l = new Map();
    const c = new Map();
    let ok = true;
    for (let s = 0; s < symbols.length && ok; s++) {
      let bar = m;
      if (s > 0) {
        const list = Array.isArray(series[s]) ? series[s] : [];
        while (at[s] < list.length && bucketOf(list[at[s]].timestamp, tf) <= key) {
          if (Number.isFinite(list[at[s]].close)) last[s] = list[at[s]];
          at[s]++;
        }
        const b = last[s];
        if (!b) ok = false;
        else bar = bucketOf(b.timestamp, tf) === key ? b : { open: b.close, high: b.close, low: b.close, close: b.close };
      }
      if (!ok) break;
      o.set(symbols[s], bar.open);
      h.set(symbols[s], bar.high);
      l.set(symbols[s], bar.low);
      c.set(symbols[s], bar.close);
    }
    if (!ok) continue;
    const vo = exprValue(tree, o);
    const vc = exprValue(tree, c);
    const vh = exprValue(tree, h);
    const vl = exprValue(tree, l);
    if (![vo, vc, vh, vl].every(Number.isFinite)) continue;
    out.push({ timestamp: m.timestamp, open: vo, high: Math.max(vo, vc, vh, vl), low: Math.min(vo, vc, vh, vl), close: vc });
  }
  return out;
}

/**
 * The info of an expression made of the infos of its symbols (in the order of
 * `symbols`), or null when the symbols have no interval in common.
 */
export function exprInfo(ref, parsed, parts, T = (s) => s) {
  const own = parts.map((p) => p.tfs).filter(Array.isArray);
  const tfs = own.length ? own[0].filter((tf) => own.every((list) => list.includes(tf))) : undefined;
  if (tfs && !tfs.length) return null;
  const sym = new Map(parsed.symbols.map((r, k) => [r, tickerOf(r, parts[k].sym)]));
  const name = new Map(parsed.symbols.map((r, k) => [r, String(parts[k].name || parts[k].sym || shortRef(r))]));
  const first = parts[0];
  const tf = tfs && !tfs.includes(first.tf) ? (tfs.includes('1d') ? '1d' : tfs[0]) : first.tf;
  const info = {
    ref,
    sym: exprText(parsed.tree, (r) => sym.get(r)),
    name: exprText(parsed.tree, (r) => name.get(r), { spaced: true }),
    tag: T('Expression'),
    kind: 'expr',
    expr: { tree: parsed.tree, symbols: parsed.symbols, parts },
  };
  info.label = info.sym;
  if (tfs) info.tfs = tfs;
  if (tf) info.tf = tf;
  // The times of the bars are those of the first symbol: so is the grid of custom intervals
  if (first.session) info.session = first.session;
  return info;
}

// How a typed name is found (exactResult, pickResult, wrapFeed): first a search result whose
// ticker or reference is that name — letters and digits compared, so 'USDRUB', 'usd-rub' and
// 'USD-RUB' are one name; then a reference the host suggests for it (options.candidates:
// the code of an instrument, 'USDRUB' → 'VIZ:USD-RUB') or the name itself when it is a full
// reference with a market, if the datafeed knows it; only then the first search result
// (a match by the beginning of a word). The plain symbol search is not touched.
const flat = (s) => (typeof s === 'string' ? s.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
export function exactResult(name, items) {
  const list = Array.isArray(items) ? items.filter((it) => it && typeof it.ref === 'string') : [];
  const f = flat(name);
  return list.find((it) => same(it.sym, name) || same(it.ref, name) || same(shortRef(it.ref), name)) || (f ? list.find((it) => flat(it.sym) === f || flat(it.ref) === f || flat(shortRef(it.ref)) === f) : null) || null;
}
export function pickResult(name, items) {
  const list = Array.isArray(items) ? items.filter((it) => it && typeof it.ref === 'string') : [];
  return exactResult(name, list) || list[0] || null;
}

/**
 * The datafeed of a terminal with expressions. feed — the host's datafeed;
 * T — the translator of this module (the tag of a search result); config —
 * the module's options: candidates(name) → references worth trying for a
 * typed name before the first search result.
 */
export function wrapFeed(feed, { T = (s) => s, config = {} } = {}) {
  // Names typed in the search → results of the host's search: a few recent ones
  const found = new Map();
  const search = (name) => {
    const key = name.toUpperCase();
    if (!found.has(key)) {
      found.set(key, Promise.resolve().then(() => feed.searchSymbols(name)).then((x) => (Array.isArray(x) ? x : []), () => {
        found.delete(key);
        return [];
      }));
      if (found.size > 40) found.delete(found.keys().next().value);
    }
    return found.get(key);
  };
  const tried = new Map();
  const candidatesOf = (name) => {
    let list = [];
    try {
      list = typeof config.candidates === 'function' ? config.candidates(name) : [];
    } catch {
      list = [];
    }
    const own = name.includes(':') ? [name.toUpperCase()] : [];
    return [...new Set([...own, ...(Array.isArray(list) ? list : [])])].filter((r) => typeof r === 'string' && r && !isExprRef(r)).slice(0, 4);
  };
  // One typed name → { ref, sym?, name? } or null
  async function pickName(name) {
    if (typeof feed.searchSymbols !== 'function') return { ref: name };
    const results = await search(name);
    const exact = exactResult(name, results);
    if (exact) return exact;
    for (const ref of candidatesOf(name)) {
      // Asked once per page: every keystroke of the search would ask again
      if (!tried.has(ref)) {
        tried.set(ref, Promise.resolve().then(() => feed.resolveSymbol(ref)).catch(() => (tried.delete(ref), null)));
        if (tried.size > 40) tried.delete(tried.keys().next().value);
      }
      const info = await tried.get(ref);
      if (info) return { ref, sym: info.sym, name: info.name };
    }
    return pickResult(name, results);
  }
  // A typed expression → one search result, or null when a name is not found. Under the
  // ticker line the row names the references it took ('CRYPTO:BTC * VIZ:USD-RUB'): a wrong pick is seen before it opens
  async function exprItem(parsed) {
    const picked = new Map();
    await Promise.all(parsed.symbols.map(async (name) => picked.set(name, await pickName(name))));
    if ([...picked.values()].some((p) => !p)) return null;
    const tree = mapSymbols(parsed.tree, (name) => picked.get(name).ref);
    if (exprSymbols(tree).length < 1) return null;
    const ref = exprRef(tree);
    if (!okExprRef(ref)) return null;
    const of = (name) => picked.get(name);
    return {
      ref,
      sym: exprText(parsed.tree, (name) => tickerOf(of(name).ref, of(name).sym)),
      name: exprText(tree, (r) => r, { spaced: true }),
      tag: T('Expression'),
    };
  }
  const wrapped = {
    ...feed,
    async resolveSymbol(ref) {
      if (!isExprRef(ref)) return feed.resolveSymbol(ref);
      const parsed = parseExprRef(ref);
      if (!parsed) return null;
      // A symbol the datafeed does not know makes the whole expression unknown; a failure is a failure
      const infos = await Promise.all(parsed.symbols.map((r) => feed.resolveSymbol(r)));
      if (infos.some((i) => !i)) return null;
      return exprInfo(ref, parsed, infos.map((i, k) => ({ ref: parsed.symbols[k], sym: shortRef(parsed.symbols[k]), name: '', ...i })), T);
    },
    async getBars(req) {
      const ex = req?.symbol?.expr;
      if (!ex || !isExprRef(req.symbol.ref)) return feed.getBars(req);
      const got = await Promise.all(ex.parts.map((part) => feed.getBars({ ...req, symbol: part })));
      const series = got.map((g) => (Array.isArray(g?.bars) ? g.bars : []));
      return {
        bars: combineBars(ex.tree, ex.symbols, series, req.tf),
        // older bars of the expression exist only while every symbol has older bars
        more: got.every((g) => Boolean(g?.more)),
        pending: got.some((g) => Boolean(g?.pending)),
      };
    },
  };
  if (typeof feed.searchSymbols === 'function') {
    // A row with only `hint` is a line of text above the results (the search shows it, it is not a choice)
    const hints = { divide: T('For division use /: SBER/IMOEX'), expr: T('An expression: tickers, + - * / and brackets, up to three symbols: SBER/IMOEX') };
    wrapped.searchSymbols = async (query) => {
      const q = String(query || '').trim();
      const parsed = parseExpr(q, { loose: true });
      if (!parsed) {
        // Looks like a formula, but is not one: a line of help above the results instead of an empty list
        const hint = hints[formulaHint(q)];
        const list = await feed.searchSymbols(query);
        return hint ? [{ hint }, ...(Array.isArray(list) ? list : [])] : list;
      }
      // '/', '*', '+', brackets — surely an expression; a lone dash may be a ticker ('BRK-B')
      const surely = /[/*+()]/.test(exprInput(q));
      const [plain, item] = await Promise.all([surely ? [] : Promise.resolve(feed.searchSymbols(query)).catch(() => []), exprItem(parsed).catch(() => null)]);
      const list = Array.isArray(plain) ? plain : [];
      if (!item) return list;
      const exact = list.some((it) => same(it?.sym, q) || same(it?.ref, q) || same(typeof it?.ref === 'string' ? shortRef(it.ref) : '', q));
      return exact ? [...list, item] : [item, ...list];
    };
  }
  return wrapped;
}

// Volume of an expression: there is none. A chart that becomes an expression drops the volume
// indicators it inherited (a new tab copies the indicators of the chart it came from) — once per
// expression, remembered in cell.x.ratio.seen; volume the user puts back stays, and its pane says
// why it is empty. Other symbols are not touched.
export const VOLUME_INDICATORS = ['VOL', 'VOLP'];
const NOVOL = 'FCNOVOL';

/** The indicators of a chart that has just become the expression `ref`: volume dropped, unless this expression was already seen. */
export function dropVolume(inds, seen, ref) {
  if (!isExprRef(ref) || seen === ref) return null;
  const left = inds.filter((x) => !VOLUME_INDICATORS.includes(x?.n));
  return left.length === inds.length ? inds : left;
}

export default {
  name: 'ratio',
  order: 50,
  strings,
  datafeed: (feed, env) => wrapFeed(feed, env),
  state: { cell: (raw) => (typeof raw?.seen === 'string' && okExprRef(raw.seen) ? { seen: raw.seen } : undefined) },
  setup(ctx) {
    const { K, T } = ctx;
    const text = T('An expression has no volume');
    K.registerIndicator({
      name: NOVOL,
      shortName: '',
      figures: [],
      calc: (bars) => bars.map(() => ({})),
      createTooltipDataSource: () => ({ name: '', calcParamsText: '', values: [], features: [] }),
      draw: ({ ctx: g, bounding }) => {
        g.save();
        g.font = `12px ${ctx.theme.font}`;
        g.fillStyle = ctx.theme.color('--fc-muted', '#888');
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(text, bounding.width / 2, bounding.height / 2);
        g.restore();
        return true;
      },
    });
    ctx.on('cell:load', (cell) => {
      const ref = cell.st.ref;
      const seen = ctx.store.cell(cell)?.seen;
      if (!isExprRef(ref)) {
        if (seen) ctx.store.setCell(cell, undefined);
        return;
      }
      const next = dropVolume(cell.st.inds, seen, ref);
      if (!next) return;
      // The indicators first, then the mark: setCell saves the state, and it must be saved without the volume
      const changed = next !== cell.st.inds;
      if (changed) cell.st.inds.splice(0, cell.st.inds.length, ...next);
      ctx.store.setCell(cell, { seen: ref });
      if (changed) ctx.applyIndicators(cell);
    });
    // Volume put back by the user: an empty pane with the reason
    ctx.on('cell:indicators', (cell) => {
      if (!isExprRef(cell.st.ref) || !cell.st.inds.some((x) => x.n === 'VOL' && !x.main)) return;
      cell.chart.createIndicator({ name: NOVOL, id: 'fc_novol', paneId: 'sub_VOL' }, true);
    });
  },
};
