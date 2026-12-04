// Fire Charts feature: the live last candle. The bars of a chart are refreshed
// from the datafeed on a beat (every 20 s inside the day, every minute for
// days and longer); between the refreshes the host's live prices move the last
// candle at once — its close, high and low — and open the next candle when the
// time of a price crosses the end of the interval. The time is the one that
// comes with the price (the exchange's or the host's clock), never the clock
// of the browser.
//
// Host: providers.live — (keys, onQuotes) => unsubscribe. `keys` are the live
// keys of the charts on screen (at most `maxRefs`, the active chart first); a
// new call replaces the previous subscription. onQuotes gets
// { [key]: { price, time, settled?, closed? } }: `time` — when the price was,
// ms; `settled` — a settlement price of a closed session (moves a daily candle
// only); `closed` — the official close outside the session (moves the last
// candle, never opens one). The symbol info tells which key a symbol has:
// `live: { key, tz }` (`tz` — the time zone of the exchange's trading day, for
// daily candles). A symbol without `live` lives on the refreshes alone.
//
// Where a price goes (liveStep):
//   - inside [last bar, its end) — the last candle;
//   - in the very next interval, and the last two bars are adjacent (the grid
//     of the bars is known) — a new candle opened at the end of the last one;
//   - before a new candle is opened, and for anything later (a gap in the
//     grid, a new trading day, a tab back from the background), the last bars
//     are asked from the datafeed once (realign), as a refresh does: after a
//     newer bar is on the chart an older one cannot change, so the candle that
//     just closed gets its final values (its volume too) first;
//   - days, weeks and months: the last candle only, a new one comes with a
//     refresh or a realign;
//   - second-based intervals: not touched (bars of the exchange, refreshed
//     every 2 s);
//   - bar replay: no live prices at all — the future is not shown ('tick'
//     filter, replay:until).
// The volume of a candle is not touched: a live price carries no traded
// volume of the bar; a candle opened live has no volume until the refresh.
// A bar goes to the chart the same way a refreshed one does (ctx.pushBar):
// Heikin Ashi, the kinds with an axis of their own (Renko, Kagi…) and custom
// intervals change their last bar only.
// While live prices move a chart's candle, its refresh is skipped until
// `alignMs` have passed since the chart's bars last came from the datafeed (a
// refresh, a realign or a load) — a time per chart, not a share of the beats,
// so a layout that already spreads the refreshes of its charts over the beats
// (layouts.js) is never thinned further: every chart is still refreshed at
// least once per max(alignMs, the layout's own turn). A chart whose prices do
// not land (a thin symbol with missing minutes, prices far ahead) is not
// "live" and is refreshed on every beat. Each moved candle is announced:
// event 'live:bar' (cell, bar).
//
// Options: createFireChart(el, { features: { live: { maxRefs: 16, alignMs: 60000 } } });
// alignMs: 0 — refreshes are never skipped.
// `live: false` switches the module off.
import * as IV from '../intervals.js';

const DAY = 86_400_000;
export const DEFAULTS = { maxRefs: 16, alignMs: 60_000 };
// A beat a little early still counts (timers drift): a refresh is allowed once 90% of alignMs have passed
const ALIGN_SLACK = 0.9;
// The realign asks as many bars as a refresh does: equal requests on the same beat are one call (sharedBars)
const REALIGN_BARS = 20;
// A chart whose last live price is older than this is not "live": its refreshes go on every beat
const FRESH_MS = 45_000;
// Realigns of one chart are at least this far apart
const REALIGN_GAP_MS = 5000;
// A daily candle labelled ahead of the clock (a futures session that opens the evening before)
const DAY_AHEAD = 3 * DAY;

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : fallback;
};

/** The start (UTC midnight) of the date that `time` has in the zone `tz`: the label of a daily candle. */
export function dayOf(time, tz = 'UTC') {
  const local = time + IV.zoneOffset(tz, time);
  return local - (((local % DAY) + DAY) % DAY);
}

/**
 * Where a live price goes on a chart of `tf` whose loaded bars are `raw`:
 *   { kind: 'update', bar } — the last candle with the price in it;
 *   { kind: 'open', bar } — a new candle at the end of the last one;
 *   { kind: 'realign' } — the price is past what the chart can place by
 *     itself: ask the datafeed for the last bars first;
 *   null — nothing to do (an older price, a settlement inside the day, the
 *     price is already there, a second-based interval).
 * `q` — { price, time, settled?, closed? }; `tz` — the zone of the trading day.
 */
export function liveStep(raw, q, tf, tz = 'UTC') {
  const price = Number(q?.price);
  const time = Number(q?.time);
  if (!(price > 0) || !Number.isFinite(time) || !Array.isArray(raw) || !raw.length) return null;
  if (!IV.okTf(tf) || IV.tfSeconds(tf)) return null;
  const last = raw[raw.length - 1];
  const L = Number(last?.timestamp);
  if (!Number.isFinite(L)) return null;
  const end = IV.tfBarEnd(L, tf);
  const move = () =>
    price === last.close && price <= last.high && price >= last.low
      ? null
      : { kind: 'update', bar: { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) } };
  if (IV.tfDaily(tf)) {
    // The date of the price in the exchange's zone, not the UTC one
    const day = dayOf(time, tz);
    if (day < L - DAY_AHEAD) return null;
    return day < end ? move() : { kind: 'realign' };
  }
  // A settlement price of a closed session is not a trade: an intraday candle stays as it is
  if (q.settled || time < L) return null;
  if (time < end) return move();
  // The official close outside the session belongs to the session's last candle: it opens none
  if (q.closed) return null;
  const ms = IV.tfMs(tf);
  const prev = raw[raw.length - 2];
  if (time < end + ms && prev && L - prev.timestamp === ms) return { kind: 'open', bar: { timestamp: end, open: price, high: price, low: price, close: price } };
  return { kind: 'realign' };
}

export default {
  name: 'live',
  setup(ctx) {
    const provider = ctx.provider('live');
    if (typeof provider !== 'function') return;
    const maxRefs = clampInt(ctx.config.maxRefs, 1, 64, DEFAULTS.maxRefs);
    const alignMs = clampInt(ctx.config.alignMs, 0, 600_000, DEFAULTS.alignMs);
    const seen = new WeakMap(); // cell → when a live price last moved its candle
    const synced = new WeakMap(); // cell → when its bars last came from the datafeed
    const busy = new WeakMap(); // cell → { pending } while its realign is on the way
    const done = new WeakMap(); // cell → { end, at } of its last realign
    let off = null;
    let sig = '';
    let soon = 0;

    const keyOf = (cell) => {
      const key = cell?.info?.live?.key;
      return typeof key === 'string' && key && !IV.tfSeconds(cell.st.tf) ? key : null;
    };
    const past = (cell) => ctx.pipe('replay:until', null, cell) !== null;

    function resubscribe() {
      soon = 0;
      const act = ctx.active();
      const keys = [];
      for (const cell of [act, ...ctx.cells().filter((c) => c !== act)]) {
        const k = keyOf(cell);
        if (k && !keys.includes(k) && keys.length < maxRefs) keys.push(k);
      }
      const next = keys.join(',');
      if (next === sig) return;
      sig = next;
      // A new call replaces the subscription; the unsubscribe is for "nothing to watch" only
      try {
        if (keys.length) off = provider(keys, onQuotes);
        else {
          off?.();
          off = null;
        }
      } catch {
        // the host's provider failed: no live prices now, the next change of the charts tries again
        off = null;
        sig = '';
      }
    }
    const later = () => {
      if (!soon) soon = setTimeout(resubscribe, 50);
    };

    function feed(cell, bar) {
      const x = ctx.pipe('tick', bar, cell);
      if (!x || !ctx.pushBar(cell, x)) return;
      // Only a price that moved the candle makes the chart "live" (and its refreshes rarer)
      seen.set(cell, Date.now());
      ctx.emit('live:bar', cell, x);
    }

    function onQuotes(map) {
      if (globalThis.document?.hidden || !map || typeof map !== 'object') return;
      for (const cell of ctx.cells()) {
        const k = keyOf(cell);
        const q = k && map[k];
        if (q) apply(cell, q);
      }
    }

    function apply(cell, q) {
      if (!cell.feed || !cell.raw?.length || past(cell)) return;
      const b = busy.get(cell);
      if (b) {
        b.pending = q;
        return;
      }
      const step = liveStep(cell.raw, q, cell.st.tf, cell.info?.live?.tz);
      if (!step) return;
      if (step.kind === 'update') return feed(cell, step.bar);
      const end = IV.tfBarEnd(cell.raw[cell.raw.length - 1].timestamp, cell.st.tf);
      const was = done.get(cell);
      // This boundary is realigned already and the datafeed had no newer bar: the candle opens live
      if (was?.end === end) {
        if (step.kind === 'open') feed(cell, step.bar);
        return;
      }
      // A price far ahead asks the datafeed at most once in REALIGN_GAP_MS (a new candle — once per boundary)
      if (step.kind === 'realign' && was && Date.now() - was.at < REALIGN_GAP_MS) return;
      realign(cell, q, end);
    }

    // The last bars from the datafeed, fed as a refresh feeds them; then the waiting price
    async function realign(cell, q, end) {
      const gen = cell.gen;
      const b = { pending: q };
      busy.set(cell, b);
      done.set(cell, { end, at: Date.now() });
      let fresh = true;
      try {
        const got = await ctx.fetchBars(cell.st.ref, cell.st.tf, { limit: REALIGN_BARS });
        if (gen !== cell.gen || !cell.feed || !cell.raw?.length || past(cell)) fresh = false;
        else {
          const bars = got.bars || [];
          const last = cell.raw[cell.raw.length - 1].timestamp;
          // Candles are missing between the chart and the answer: the chart is loaded anew, not continued
          // over a hole — the same chart, so a price range set by hand stays
          if (bars.length > 1 && bars[0].timestamp > last) {
            fresh = false;
            ctx.reload(cell, { keepScale: true });
          } else {
            const fed = [];
            for (const x of bars) {
              if (x.timestamp < last) continue;
              const bar = ctx.pipe('tick', x, cell);
              if (bar && ctx.pushBar(cell, bar)) fed.push(bar);
            }
            if (fed.length) ctx.emit('cell:data', cell, { phase: 'tick', bars: fed });
          }
        }
      } catch {
        // no answer: the price still goes where it can, the next refresh tries again
      } finally {
        if (busy.get(cell) === b) busy.delete(cell);
      }
      if (!fresh || gen !== cell.gen || !cell.raw?.length) return;
      const step = liveStep(cell.raw, b.pending, cell.st.tf, cell.info?.live?.tz);
      if (step?.kind === 'update' || step?.kind === 'open') feed(cell, step.bar);
    }

    // Refreshes of a chart whose candle live prices move: skipped while its bars
    // are younger than alignMs. A call without a beat (other modules asking "is it
    // refreshed at all?") is not ours; a beat another filter refused is not counted
    ctx.filter('poll', (ok, cell, beat) => {
      if (ok === false || !Number.isFinite(beat) || !alignMs) return undefined;
      const at = seen.get(cell);
      if (!at || Date.now() - at > FRESH_MS) return undefined;
      const got = synced.get(cell);
      return got && Date.now() - got < alignMs * ALIGN_SLACK ? false : undefined;
    });

    // Bars from the datafeed: a load, a refresh or a realign
    ctx.on('cell:data', (cell, { phase } = {}) => {
      if (phase === 'init' || phase === 'tick') synced.set(cell, Date.now());
      if (phase === 'init') later();
    });
    for (const ev of ['cell:load', 'cell:dispose', 'cell:active', 'tab:change']) ctx.on(ev, later);
    ctx.on('destroy', () => {
      clearTimeout(soon);
      soon = 0;
      sig = '';
      try {
        off?.();
      } catch {
        // gone with the page
      }
      off = null;
    });
    ctx.expose({ live: { keys: () => (sig ? sig.split(',') : []) } });
  },
};
