// Fire Charts feature: bar replay. Pick a moment in the past — every chart of
// the tab forgets what came after it, and the candles come back one by one:
// step, play and pause at a chosen speed, step back, jump to the start, exit
// to real time.
//
// Nothing from the "future" reaches the chart: the first chunk is requested
// up to the replay moment (filter 'request'), bars that are not complete at
// that moment are cut off (filter 'bars'), the live refresh is held (filters
// 'poll' and 'tick'), and the hidden bars are fed with ctx.pushBar(). So the
// indicators, the price scale and the legend see the shown bars only.
//
// The replay clock is one moment for the whole tab (`until`, ms, exclusive):
// a bar is shown once it is complete by that moment. The active chart drives:
// one step is one of its bars. A chart with a longer interval shows its open
// bar rebuilt from complete bars of a shorter interval of the same symbol, so
// a week that is half over looks the way it looked on that day. Bars of days
// and longer carry the exchange date, so on such a chart the moment is read on
// the exchange's clock (wallOf): Sydney's day opens at 23:00 UTC of the day
// before and is over at Sydney's midnight.
//
// The user's drawings follow the same rule: a drawing that was there before
// the replay and stands entirely on later candles is kept out of sight until
// the replay reaches its first point (filter 'drawing:show' of the core);
// what is drawn during the replay is always shown.
//
// For other modules (docs/FEATURES.md, "Bar replay: do not show the future"):
//   ctx.pipe('replay:until', null, cell) → the replay moment, or null in real time
//   ctx.pipe('replay:bars', bars, cell)  → the bars that are complete by that moment
//   ctx.on('replay:change', ({ on, until, start, playing, speed }) => …)
// For the host: chart.replay.{ start, pick, stop, play, pause, step, back,
// toStart, setSpeed, state } (docs/API.md). The mode is not saved: after a
// page reload the chart is live again, and nothing stored is touched.
import strings from './replay.i18n.js';
import { parseTf, tfBarEnd, tfDaily, tfMs, zoneOffset } from '../intervals.js';

// ---------------------------------------------------------------- pure helpers
const MINUTE = 60_000;
const DAY = 86_400_000;
const SPAN = { '1min': MINUTE, '5min': 5 * MINUTE, '10min': 10 * MINUTE, '15min': 15 * MINUTE, '30min': 30 * MINUTE, '1h': 60 * MINUTE, '4h': 240 * MINUTE, '1d': DAY, '1w': 7 * DAY, '1mo': 31 * DAY };

/** Speeds of the play button, candles per second. */
export const SPEEDS = [0.5, 1, 2, 5, 10];
/** Pause between two candles at a speed, ms. An unknown speed counts as 1. */
export const delayOf = (speed) => Math.round(1000 / (SPEEDS.includes(speed) ? speed : 1));

/** Nominal length of a bar of the interval, ms. A month counts as 31 days — the longest one. */
export const spanOf = (tf) => {
  if (SPAN[tf]) return SPAN[tf];
  const p = parseTf(tf);
  // N trading days: the longest such a bar may last (weekends and holidays inside it)
  return p ? (p.unit === 'd' && p.n > 1 ? tfBarEnd(0, tf) : tfMs(tf)) : DAY;
};
// A custom interval ("45min", "3h", "2d", "3mo" — intervals.js): of days, weeks or months — a calendar one
const custom = (tf) => !SPAN[tf] && parseTf(tf) !== null;
const calendar = (tf) => tf === '1mo' || (custom(tf) && tfDaily(tf));

/**
 * The moment the bar that opened at `timestamp` is complete: the start of the
 * next period. A bar's timestamp is the time it opens — the minute, the UTC
 * day, the first day of the week or of the month.
 */
export function barEnd(timestamp, tf) {
  // The end of a custom bar comes from its own grid; for N trading days it is the latest
  // possible one — such a bar counts as complete once the next one has opened (doneAt)
  if (custom(tf)) return tfBarEnd(timestamp, tf);
  if (tf !== '1mo') return timestamp + spanOf(tf);
  const d = new Date(timestamp);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/**
 * The replay moment on the time line of a chart. Intraday bars are stamped
 * with the real moment they open, bars of days, weeks and months with the
 * exchange date (midnight UTC of that date). On such a chart the moment is
 * compared on the wall clock of the exchange (`tz` of the symbol's session):
 * the trading day of an exchange that opens before midnight UTC (Sydney:
 * 23:00 UTC of the day before) starts with its first hour, and it is over at
 * the exchange's midnight. Without a zone (crypto, instruments) — UTC.
 */
export const wallOf = (until, tf, tz) => (tz && tfDaily(tf) && Number.isFinite(until) ? until + zoneOffset(tz, until) : until);
/** The real moment of a time on the time line of a chart: the inverse of wallOf. */
export function realOf(t, tf, tz) {
  if (!tz || !tfDaily(tf) || !Number.isFinite(t)) return t;
  return t - zoneOffset(tz, t - zoneOffset(tz, t));
}

// A bar is complete at `until` when its period is over, or when the next bar
// of the list has already opened (covers sessions with a shorter first bar)
const doneAt = (bars, i, tf, until) => barEnd(bars[i].timestamp, tf) <= until || (i + 1 < bars.length && bars[i + 1].timestamp <= until);
/** Index of the first bar that is not complete at `until` (bars are sorted, oldest first). */
export function firstOpen(bars, tf, until) {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (doneAt(bars, mid, tf, until)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * What a chart may show at the replay moment `until`: `shown` — the bars that
 * are complete by it, `open` — the bar that has opened but is not complete
 * (it must not be shown as it is: its high, low and close are from the
 * future), `hidden` — everything that is not shown, the open bar first.
 */
export function cut(bars, tf, until) {
  const i = firstOpen(bars, tf, until);
  return { shown: bars.slice(0, i), open: i < bars.length && bars[i].timestamp < until ? bars[i] : null, hidden: bars.slice(i) };
}

/**
 * The replay moment after `steps` steps forward: each step completes one more
 * bar of the driving chart. With no bars left the moment stays where it was.
 */
export function stepUntil(bars, tf, until, steps = 1) {
  let i = firstOpen(bars, tf, until);
  let at = until;
  for (let k = 0; k < steps && i < bars.length; k++, i++) at = Math.min(barEnd(bars[i].timestamp, tf), i + 1 < bars.length ? bars[i + 1].timestamp : Infinity);
  return at;
}

/** Several bars as one that opened at `timestamp`: first open, last close, the extremes, the volume sum. */
export function merge(bars, timestamp) {
  if (!bars.length) return null;
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  let hasVolume = false;
  for (const b of bars) {
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
    if (Number.isFinite(b.volume)) {
      volume += b.volume;
      hasVolume = true;
    }
  }
  const bar = { timestamp, open: bars[0].open, high, low, close: bars[bars.length - 1].close };
  if (hasVolume) bar.volume = volume;
  return bar;
}

/**
 * The open bar of a longer interval as it looked at the replay moment: bars
 * of the shorter interval `fineTf` that opened at or after `from` and are
 * complete by `until`, merged into one. null while none is complete.
 */
export function openBar(fine, fineTf, from, until) {
  const i = fine.findIndex((b) => b.timestamp >= from);
  return i < 0 ? null : merge(cut(fine.slice(i), fineTf, until).shown, from);
}

// A shorter interval whose bars add up to exactly one bar of `tf`: any
// intraday one that divides it; a month is made of days, not of weeks
const nests = (fine, tf) => spanOf(fine) < spanOf(tf) && (calendar(tf) ? spanOf(fine) <= DAY : spanOf(tf) % spanOf(fine) === 0);
/**
 * The interval to rebuild the open bar of `tf` from. `available` — intervals
 * the symbol has, `stepTf` — the interval of the driving chart: the longest
 * one that still keeps up with its steps is taken, or the shortest that fits
 * one request of `max` bars. null when the symbol has nothing shorter.
 */
export function splitTf(tf, available, stepTf, max = 1000) {
  const list = (available?.length ? available : Object.keys(SPAN)).filter((x) => SPAN[x] && nests(x, tf) && spanOf(tf) / spanOf(x) <= max).sort((a, b) => spanOf(b) - spanOf(a));
  if (!list.length) return null;
  return list.find((x) => spanOf(x) <= spanOf(stepTf)) || list[list.length - 1];
}

/**
 * Where the buffer of hidden bars of a chart starts: one bar length before
 * the replay moment (the open bar belongs to the buffer), on a UTC day
 * boundary for daily and longer intervals — a datafeed may cut `before` to a date.
 */
export function bufferStart(until, tf) {
  const from = until - spanOf(tf);
  return spanOf(tf) >= DAY ? Math.floor(from / DAY) * DAY : from;
}
/**
 * The end of the time window that one request of `limit` bars covers in full:
 * bars of an interval are never closer to each other than its shortest length.
 */
export const windowEnd = (from, tf, limit) => from + limit * (tf === '1mo' ? 28 * DAY : custom(tf) ? (parseTf(tf).unit === 'mo' ? parseTf(tf).n * 28 * DAY : tfMs(tf)) : spanOf(tf));

// Tools whose figure does not depend on the time of their point: a level across the whole chart
const TIMELESS = new Set(['horizontalStraightLine', 'simpleTag']);
/**
 * True when a saved drawing ({ n, p: [[timestamp, price]] }) stands entirely
 * after the replay moment: every point has a time and none is earlier than
 * `until`. A drawing with a point in the shown part stays, and so does a
 * level that has no place in time.
 */
export function drawingAhead(d, until) {
  if (!d || !Array.isArray(d.p) || !d.p.length || TIMELESS.has(d.n) || !Number.isFinite(until)) return false;
  return d.p.every((pt) => Number.isFinite(pt?.[0]) && pt[0] >= until);
}
/** What tells one saved drawing from another: the tool, the points and the text. */
export const drawingKey = (d) => `${d?.n}|${JSON.stringify(d?.p)}|${d?.t || ''}`;

const pad = (n) => String(n).padStart(2, '0');
/** Time of a bar for the status line: the UTC date for daily and longer bars, local date and time otherwise. */
export function stamp(timestamp, daily, offsetMinutes = daily ? 0 : new Date(timestamp).getTimezoneOffset()) {
  const d = new Date(timestamp - (daily ? 0 : offsetMinutes * MINUTE));
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return daily ? day : `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** 'YYYY-MM-DD' of a date field → midnight UTC of that day in ms, or null. */
export function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const ts = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ts).toISOString().slice(0, 10) === m[0] ? ts : null;
}

/**
 * The play timer: calls `step` again and again, `speed` candles per second.
 * The next call is scheduled after the previous one has finished (a step may
 * wait for data), and the time it took is taken off the pause, so the pace
 * holds. `step` resolving to false stops the play. `timers` ({ setTimeout,
 * clearTimeout }) and `now` are replaceable for tests.
 */
export function createPlayer(step, { speed = 1, timers = globalThis, now = () => Date.now(), onState = () => {} } = {}) {
  let cur = SPEEDS.includes(speed) ? speed : 1;
  let playing = false;
  let timer = null;
  let run = 0;
  const pause = () => {
    if (!playing) return;
    playing = false;
    run++;
    timers.clearTimeout(timer);
    timer = null;
    onState(false);
  };
  const tick = async (my) => {
    timer = null;
    const t0 = now();
    let ok = false;
    try {
      ok = (await step()) !== false;
    } catch {
      ok = false;
    }
    if (my !== run) return;
    if (!ok) return pause();
    timer = timers.setTimeout(() => tick(my), Math.max(0, delayOf(cur) - (now() - t0)));
  };
  return {
    get playing() {
      return playing;
    },
    get speed() {
      return cur;
    },
    play() {
      if (playing) return;
      playing = true;
      const my = ++run;
      onState(true);
      tick(my);
    },
    pause,
    setSpeed(next) {
      if (!SPEEDS.includes(next) || next === cur) return;
      cur = next;
      // A pause that is already counting restarts at the new pace; a step in flight schedules it by itself
      if (!playing || timer === null) return;
      const my = run;
      timers.clearTimeout(timer);
      timer = timers.setTimeout(() => tick(my), delayOf(cur));
    },
  };
}

// ---------------------------------------------------------------- the module
const LIMIT = 1000; // bars in one request of the buffer of hidden bars
const LOW = 30; // fewer hidden bars than this ahead: ask for more in the background
const BULK = 40; // more bars than this to reveal at once: load the chart anew instead of feeding one by one
const EMPTY_MAX = 6; // empty time windows in a row one refill may pass (weekends, holidays)
const BULK_PAUSE = 1500; // while playing, a chart is loaded anew at most this often, ms

const CSS = `
.fc-replay { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; flex: none; min-height: 40px; padding: 4px 8px; border-top: 1px solid var(--fc-line); }
.fc-replay[hidden], .fc-replay [hidden], .fc-replay-veil[hidden] { display: none; }
.fc-replay-hint, .fc-replay-note { padding: 0 4px; color: var(--fc-muted); }
.fc-replay-note { color: var(--fc-accent); }
.fc-replay-at { padding: 0 6px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fc-replay-date, .fc-replay-speed { flex: none; min-height: 30px; padding: 3px 6px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: var(--fc-bg); color: var(--fc-text); font: inherit; }
.fc-replay-go { border-color: var(--fc-line); }
.fc-replay .fc-replay-play, .fc-top .fc-replay-top.on { color: var(--fc-accent); background: color-mix(in srgb, var(--fc-accent) 16%, transparent); }
.fc-replay-veil { position: absolute; z-index: 5; top: 0; right: 0; bottom: 0; border-left: 1px dashed var(--fc-accent); background: color-mix(in srgb, var(--fc-bg) 55%, transparent); pointer-events: none; }
.fc-replay-picking .fc-chart { cursor: crosshair; }
@media (max-width: 640px) {
  .fc-replay { gap: 2px; padding: 4px 6px; }
  .fc-replay-hint { flex: 1 1 100%; }
}
`;

export default {
  name: 'replay',
  order: 300,
  strings,
  css: CSS,
  setup(ctx) {
    const { T, ui, C } = ctx;
    let mode = 'off'; // 'off' — real time, 'pick' — choosing the start, 'on' — replay
    let ses = null; // { tab, until, start, byDate } — one replay at a time, it belongs to a tab
    let note = '';
    let lagTimer = 0;
    let stepping = null;
    let sent = '';
    // cell → buffers of the chart in replay: { key, req, at, ready, future, cursor, done, loading, seed, fine, open, openN }
    const states = new WeakMap();
    // cell → bars known before a reload ({ key, bars, cursor, done }), so that the reload needs no extra requests
    const seeds = new WeakMap();
    // cell → what is loaded on a live chart; cell → the veil of the pick mode; cell → time of the last bulk reload
    const loaded = new WeakMap();
    const veils = new WeakMap();
    const reloaded = new WeakMap();
    const keyOf = (cell) => `${cell.st.ref}|${cell.st.tf}`;
    // The replay moment is real; bars of days and longer are compared on the exchange's clock (wallOf)
    const tzOf = (cell) => (typeof cell?.info?.session?.tz === 'string' && cell.info.session.tz) || null;
    const W = (cell, t, tf = cell?.st.tf) => wallOf(t, tf, tzOf(cell));
    const real = (cell, t, tf = cell?.st.tf) => realOf(t, tf, tzOf(cell));
    const on = () => mode === 'on' && ses.tab === ctx.tab()?.id;
    const stale = (cell, R) => states.get(cell) !== R || !on();

    // ------------------------------------------------ what the charts load
    ctx.filter('request', (req, cell, phase) => {
      if (!on() || phase !== 'init') return undefined;
      const R = states.get(cell);
      if (R) R.req = ses.until;
      return { ...req, before: W(cell, ses.until) };
    });
    ctx.filter('bars', (bars, cell, phase) => {
      if (!on()) return undefined;
      const R = states.get(cell);
      const until = R?.req ?? ses.until;
      if (R && phase === 'init') R.at = until;
      return cut(bars, cell.st.tf, W(cell, until)).shown;
    });
    ctx.filter('poll', () => (on() ? false : undefined));
    ctx.filter('tick', () => (on() ? null : undefined));
    // The questions other modules ask: where does the shown time end on this
    // chart, and which of these bars (of any symbol) may be shown?
    ctx.filter('replay:until', (value) => (on() ? ses.until : value));
    ctx.filter('replay:bars', (bars, cell, tf) => (on() && Array.isArray(bars) ? cut(bars, tf || cell?.st.tf, W(cell, ses.until, tf || cell?.st.tf)).shown : undefined));

    // ------------------------------------------------ drawings from the future
    // ref → keys of the drawings the symbol had when the replay reached it: only
    // those may be hidden, a drawing made during the replay is the user's work at that moment
    const olds = new Map();
    const remember = (ref) => {
      if (!olds.has(ref)) olds.set(ref, new Set((ctx.state.draw[ref] || []).map(drawingKey)));
      return olds.get(ref);
    };
    // Drawings the last pass kept out of sight: with none, a step forward has nothing to reveal
    let hid = 0;
    ctx.filter('drawing:show', (show, cell, d) => {
      if (!on() || !remember(cell.st.ref).has(drawingKey(d)) || !drawingAhead(d, W(cell, ses.until))) return undefined;
      hid++;
      return false;
    });
    function reveal() {
      if (!hid) return;
      hid = 0;
      ctx.refreshDrawings();
    }

    ctx.on('cell:load', (cell) => {
      loaded.delete(cell);
      const seed = seeds.get(cell);
      seeds.delete(cell);
      if (!on()) return void states.delete(cell);
      remember(cell.st.ref);
      states.set(cell, { key: keyOf(cell), req: null, at: null, ready: false, future: [], cursor: null, done: false, loading: null, seed: seed?.key === keyOf(cell) ? seed : null, fine: null, open: null, openN: 0 });
    });
    ctx.on('cell:data', (cell, data) => {
      // A date before the first candle of the interval: nothing to replay from — back to choosing
      if (!on() || data.phase !== 'init' || !ses.byDate || cell !== ctx.active()) return;
      ses.byDate = false;
      if (!data.bars.length) {
        Promise.resolve().then(() => {
          stop();
          pick(T('No candles before this date on this interval: choose a later date'));
        });
      }
    });
    ctx.on('cell:ready', (cell) => {
      loaded.set(cell, keyOf(cell));
      const R = states.get(cell);
      if (!R || !on()) return;
      R.ready = true;
      prime(cell, R);
    });
    ctx.on('cell:dispose', (cell) => {
      states.delete(cell);
      loaded.delete(cell);
    });

    // ------------------------------------------------ hidden bars of one chart
    // Fills R.future — source bars that are not complete at the chart's moment —
    // from the bars known before the reload, or from the datafeed in time
    // windows going forward. Resolves to the number of bars added.
    function fill(cell, R, force = false) {
      if (R.loading) return R.loading;
      const tf = cell.st.tf;
      const run = async () => {
        let added = 0;
        if (R.cursor === null) {
          if (R.seed) {
            R.future = cut(R.seed.bars, tf, W(cell, R.at)).hidden;
            R.cursor = R.seed.cursor;
            R.done = R.seed.done;
            added = R.future.length;
          } else R.cursor = bufferStart(W(cell, R.at), tf);
          R.seed = null;
        }
        let empty = 0;
        while (!R.done && R.future.length < LOW && empty < EMPTY_MAX && (force || R.cursor < windowEnd(W(cell, ses.until), tf, LIMIT))) {
          const from = R.cursor;
          const to = windowEnd(from, tf, LIMIT);
          const got = await ctx.fetchBars(cell.st.ref, tf, { before: to, limit: LIMIT });
          if (stale(cell, R)) return added;
          const last = R.future.length ? R.future[R.future.length - 1].timestamp : -Infinity;
          const fresh = got.bars.filter((b) => b.timestamp >= from && b.timestamp > last);
          const before = R.future.length;
          R.future = cut(R.future.concat(fresh), tf, W(cell, R.at)).hidden;
          added += Math.max(0, R.future.length - before);
          R.cursor = to;
          // The window reached the present: there is nothing after it
          if (to > W(cell, Date.now())) R.done = true;
          empty = fresh.length ? 0 : empty + 1;
        }
        return added;
      };
      R.loading = run()
        .catch(() => 0)
        .then((added) => {
          R.loading = null;
          return added;
        });
      return R.loading;
    }
    const canFill = (cell, R) => !R.done && !R.loading && R.future.length < LOW && R.cursor < windowEnd(W(cell, ses.until), cell.st.tf, LIMIT);

    function feed(cell, bar) {
      if (!ctx.pushBar(cell, bar)) return false;
      // The first bar on a chart that had none before the replay moment: the "no data" message goes
      if (!cell.msg.hidden) {
        cell.msg.textContent = '';
        cell.msg.hidden = true;
      }
      return true;
    }
    // Other modules follow the bars through 'cell:data'; replay feeds them like a refresh of the last candles
    const told = (cell, bars) => bars.length && ctx.emit('cell:data', cell, { phase: 'tick', bars });

    // Brings one chart from its moment to the replay moment: reveals the bars
    // that became complete and redraws the open one
    async function advance(cell, R) {
      if (!R.ready || R.at === null || R.cursor === null) return;
      const until = ses.until;
      if (until < R.at) return; // moving back always goes through a reload
      const part = cut(R.future, cell.st.tf, W(cell, until));
      if (part.shown.length > BULK) return void bulk(cell, R, part.hidden);
      R.future = part.hidden;
      R.at = until;
      const fed = [];
      for (const bar of part.shown) {
        if (!feed(cell, bar)) continue;
        fed.push(bar);
        if (bar.timestamp === R.open) R.open = null;
      }
      told(cell, fed);
      if (canFill(cell, R)) {
        fill(cell, R).then((added) => {
          if (added && !stale(cell, R)) advance(cell, R).then(refresh);
        });
      }
      await paintOpen(cell, R);
    }
    // A jump of many bars (a one-minute chart next to a daily one): one reload instead of hundreds of pushes
    function bulk(cell, R, hidden) {
      const now = Date.now();
      if (player.playing && now - (reloaded.get(cell) || 0) < BULK_PAUSE) {
        if (!lagTimer) {
          lagTimer = setTimeout(() => {
            lagTimer = 0;
            if (on()) syncAll();
          }, BULK_PAUSE);
        }
        return;
      }
      reloaded.set(cell, now);
      seeds.set(cell, { key: R.key, bars: hidden, cursor: R.cursor, done: R.done });
      ctx.reload(cell);
    }
    // The bar that has opened but is not complete: on a chart with a longer
    // interval it is merged from complete bars of a shorter one
    async function paintOpen(cell, R) {
      const src = R.future[0];
      if (!src || src.timestamp >= W(cell, ses.until)) return;
      const tf = cell.st.tf;
      const from = src.timestamp;
      if (R.fine?.from !== from) {
        const fineTf = splitTf(tf, cell.info?.tfs, ctx.active()?.st.tf || tf);
        const fine = (R.fine = { from, tf: fineTf, bars: fineTf ? null : [], wait: null });
        R.openN = 0;
        if (fineTf) {
          const end = Math.min(barEnd(from, tf), R.future.length > 1 ? R.future[1].timestamp : Infinity);
          // Intraday bars of the period: from the exchange's midnight of its first date, real time
          const lo = tfDaily(fineTf) ? from : real(cell, from, tf);
          const hi = tfDaily(fineTf) ? end : real(cell, end, tf);
          fine.wait = ctx.fetchBars(cell.st.ref, fineTf, { before: hi, limit: Math.min(LIMIT, Math.ceil((hi - lo) / spanOf(fineTf)) + 2) }).then(
            (got) => {
              fine.bars = got.bars.filter((b) => b.timestamp >= lo && b.timestamp < hi);
            },
            () => {
              fine.bars = [];
            }
          );
        }
      }
      const fine = R.fine;
      if (fine.bars === null) await fine.wait;
      if (stale(cell, R) || R.fine !== fine || !fine.tf || R.future[0]?.timestamp !== from) return;
      const complete = cut(fine.bars, fine.tf, W(cell, ses.until, fine.tf)).shown;
      if (!complete.length || (R.open === from && R.openN === complete.length)) return;
      const bar = merge(complete, from);
      if (!feed(cell, bar)) return;
      R.open = from;
      R.openN = complete.length;
      told(cell, [bar]);
    }
    async function prime(cell, R) {
      await fill(cell, R);
      if (stale(cell, R)) return;
      await advance(cell, R);
      refresh();
    }
    function syncAll() {
      for (const cell of ctx.cells()) {
        const R = states.get(cell);
        if (R) advance(cell, R).then(refresh, () => {});
      }
      refresh();
    }

    // ------------------------------------------------ the replay clock
    // Source bars a chart knows right now, cut at the new moment: a reload to that moment starts from them
    function seedOf(cell, until) {
      const R = states.get(cell);
      let bars;
      let cursor = Infinity;
      let done = true;
      if (R) {
        if (!R.ready || R.cursor === null) return null;
        bars = cell.raw.filter((b) => b.timestamp !== R.open).concat(R.future);
        cursor = R.cursor;
        done = R.done;
      } else {
        // A live chart is loaded up to the present
        if (loaded.get(cell) !== keyOf(cell)) return null;
        bars = cell.raw || [];
      }
      // The new moment is before everything known: the bars after it are not all here
      if (!bars.length || firstOpen(bars, cell.st.tf, W(cell, until)) === 0) return null;
      return { key: keyOf(cell), bars: cut(bars, cell.st.tf, W(cell, until)).hidden, cursor, done };
    }
    // Any move that is not "a few bars forward": every chart of the tab is loaded anew at the moment
    function jump(until, session = ses) {
      const cells = ctx.cells();
      const known = cells.map((cell) => seedOf(cell, until));
      player.pause();
      // A new replay: what is drawn by now is "old" for it
      if (session !== ses) olds.clear();
      mode = 'on';
      ses = session;
      ses.until = until;
      note = '';
      hid = 0;
      for (const cell of cells) remember(cell.st.ref);
      cells.forEach((cell, i) => {
        if (known[i]) seeds.set(cell, known[i]);
        else seeds.delete(cell);
        ctx.reload(cell);
      });
      announce();
      refresh();
    }
    /** Start the replay at a moment (ms): bars complete by it stay, the rest is hidden. */
    function start(until, { byDate = false } = {}) {
      const tab = ctx.tab();
      if (!tab || !Number.isFinite(until)) return false;
      leavePick();
      jump(until, { tab: tab.id, until, start: until, byDate });
      return true;
    }
    /** Leave the replay (or the choice of its start): the charts go back to real time. */
    function stop() {
      leavePick();
      if (mode !== 'on') return refresh();
      const here = on();
      player.pause();
      mode = 'off';
      ses = null;
      note = '';
      olds.clear();
      hid = 0;
      if (here) {
        for (const cell of ctx.cells()) {
          states.delete(cell);
          ctx.reload(cell);
        }
      }
      announce();
      refresh();
    }
    function moveTo(until) {
      ses.until = until;
      note = '';
      syncAll();
      reveal();
      announce();
    }
    async function stepOnce() {
      if (!on()) return false;
      const cell = ctx.active();
      const R = cell && states.get(cell);
      // The driving chart is still loading: not a reason to stop the play
      if (!R?.ready || R.cursor === null) return true;
      // An interval whose history starts later than the replay moment: its first
      // candle may be months ahead — stepping to it would throw the moment away
      if (!cell.raw.length) {
        say(T('This interval has no candles at this date'));
        return false;
      }
      for (let tries = 0; !R.future.length && !R.done && tries < 4; tries++) {
        await fill(cell, R, true);
        if (stale(cell, R)) return false;
      }
      if (!R.future.length) {
        say(T('No more candles: the replay reached the latest one'));
        return false;
      }
      moveTo(real(cell, stepUntil(R.future, cell.st.tf, W(cell, ses.until))));
      return true;
    }
    /** One candle of the active chart forward. Resolves to false when there is nothing to show. */
    function step() {
      if (!stepping) {
        stepping = stepOnce().finally(() => {
          stepping = null;
        });
      }
      return stepping;
    }
    /** One candle of the active chart back. */
    function back() {
      const cell = ctx.active();
      const R = cell && states.get(cell);
      if (!on() || !R?.ready || cell.raw.length < 2) return false;
      jump(real(cell, cell.raw[cell.raw.length - 1].timestamp));
      return true;
    }
    /** Back to the moment the replay started from. */
    function toStart() {
      if (!on() || ses.until === ses.start) return false;
      jump(ses.start);
      return true;
    }
    const player = createPlayer(() => (document.hidden ? true : step()), {
      onState: (playing) => {
        // Charts that were skipped while playing catch up on pause
        if (!playing && on()) syncAll();
        announce();
        refresh();
      },
    });
    const info = () => ({ on: on(), until: on() ? ses.until : null, start: on() ? ses.start : null, playing: player.playing, speed: player.speed });
    function announce() {
      const now = info();
      const sig = JSON.stringify(now);
      if (sig === sent) return;
      sent = sig;
      ctx.emit('replay:change', now);
    }

    // ------------------------------------------------ choosing the start
    /** Ask the user where to start: a click on a candle or a date. */
    function pick(message = '') {
      if (on()) return;
      if (mode === 'on') stop(); // a replay left on another tab ends: there is one at a time
      mode = 'pick';
      note = message;
      ctx.setTool(null);
      ctx.root.classList.add('fc-replay-picking');
      const raw = ctx.active()?.raw || [];
      if (raw.length) {
        if (!parseDay(dateIn.value)) dateIn.value = stamp(raw[Math.max(0, raw.length - 101)].timestamp, true);
        dateIn.max = stamp(raw[raw.length - 1].timestamp, true);
      }
      refresh();
    }
    function leavePick() {
      if (mode !== 'pick') return;
      mode = 'off';
      note = '';
      ctx.root.classList.remove('fc-replay-picking');
      for (const cell of ctx.cells()) {
        const veil = veils.get(cell);
        if (veil) veil.hidden = true;
      }
    }
    function pickAt(cell, x) {
      const got = cell.chart.convertFromPixel([{ x, y: 0 }], { paneId: 'candle_pane' });
      const index = (Array.isArray(got) ? got[0] : got)?.dataIndex;
      const list = cell.chart.getDataList();
      // The clicked candle stays the last one on screen; there must be something after it
      if (!Number.isInteger(index) || index < 0 || index >= list.length - 1) return say(T('Click a candle that has later candles to its right'));
      start(real(cell, Math.min(barEnd(list[index].timestamp, cell.st.tf), list[index + 1].timestamp)));
    }
    function pickDate() {
      const day = parseDay(dateIn.value);
      if (day === null || day >= Date.now()) return say(T('Choose a date in the past'));
      // The exchange's midnight of that date: the first candle that appears is of that trading day
      start(realOf(day, '1d', tzOf(ctx.active())), { byDate: true });
    }
    ctx.on('cell:create', (cell) => {
      const veil = ui.el('div', 'fc-replay-veil');
      veil.hidden = true;
      cell.box.appendChild(veil);
      veils.set(cell, veil);
      let down = null;
      const xOf = (e) => e.clientX - cell.holder.getBoundingClientRect().left;
      cell.holder.addEventListener('pointermove', (e) => {
        if (mode !== 'pick' || e.pointerType === 'touch') return;
        // Everything to the right of the pointer is what the replay will hide
        veil.style.left = `${Math.max(0, xOf(e))}px`;
        veil.style.top = `${cell.holder.offsetTop || 0}px`;
        veil.hidden = false;
      });
      cell.holder.addEventListener('pointerleave', () => {
        veil.hidden = true;
      });
      cell.holder.addEventListener('pointerdown', (e) => {
        down = mode === 'pick' ? { x: e.clientX, y: e.clientY } : null;
      });
      cell.holder.addEventListener('pointerup', (e) => {
        const from = down;
        down = null;
        // A drag scrolls the chart to the place; only a click (a tap) picks the candle
        if (mode !== 'pick' || !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
        pickAt(cell, xOf(e));
      });
    });

    // ------------------------------------------------ interface
    const icon = {
      replay: ui.icon('<path d="M4 10a6 6 0 1 0 2-4"/><path d="M4 3v3h3"/><path d="M9 8l4 2-4 2z" fill="currentColor"/>'),
      first: ui.icon('<path d="M5 5v10"/><path d="M15 5l-7 5 7 5z"/>'),
      back: ui.icon('<path d="M12 5l-7 5 7 5z"/><path d="M15 5v10"/>'),
      play: ui.icon('<path d="M7 4l9 6-9 6z" fill="currentColor"/>'),
      pause: ui.icon('<path d="M7 5v10M13 5v10"/>'),
      next: ui.icon('<path d="M8 5l7 5-7 5z"/><path d="M5 5v10"/>'),
      exit: ui.icon('<path d="M5 5l10 10M15 5L5 15"/>'),
    };
    const top = ui.topButton({
      icon: icon.replay,
      label: T('Replay'),
      title: T('Bar replay'),
      priority: 55,
      onClick: () => {
        if (on()) stop();
        else if (mode === 'pick') {
          leavePick();
          refresh();
        } else pick();
      },
    });
    top.classList.add('fc-replay-top');

    // The control strip is a row of its own above the bottom bar: it takes
    // its height from the charts and never covers the last candle
    const bar = ui.el('div', 'fc-replay');
    bar.hidden = true;
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', T('Bar replay'));
    const hint = ui.el('span', 'fc-replay-hint');
    const dateIn = ui.el('input', 'fc-replay-date');
    dateIn.type = 'date';
    dateIn.title = T('Start date');
    dateIn.setAttribute('aria-label', T('Start date'));
    const goBtn = ui.btn('fc-tb fc-replay-go', ui.esc(T('Start')), T('Start the replay from this date'));
    const cancelBtn = ui.btn('fc-ib', icon.exit, T('Close'));
    const firstBtn = ui.btn('fc-ib', icon.first, T('Back to the start'));
    const backBtn = ui.btn('fc-ib', icon.back, T('Step back'));
    const playBtn = ui.btn('fc-ib fc-replay-play', icon.play, T('Play'));
    const nextBtn = ui.btn('fc-ib', icon.next, T('Step forward'));
    const speedSel = ui.el('select', 'fc-replay-speed');
    speedSel.title = T('Speed, candles per second');
    speedSel.setAttribute('aria-label', T('Speed, candles per second'));
    // "0.5" or "0,5" — the way the language writes it; an unknown locale code falls back to the plain number
    const speedText = (s) => {
      try {
        return s.toLocaleString(ctx.lang);
      } catch {
        return String(s);
      }
    };
    for (const s of SPEEDS) {
      const o = ui.el('option');
      o.value = String(s);
      o.textContent = `${speedText(s)}×`;
      speedSel.appendChild(o);
    }
    const at = ui.el('span', 'fc-replay-at');
    const noteEl = ui.el('span', 'fc-replay-note');
    const exitBtn = ui.btn('fc-tb fc-replay-exit', `${icon.exit}<span>${ui.esc(T('Exit replay'))}</span>`, T('Exit replay: back to real time'));
    const pickNodes = [hint, dateIn, goBtn, cancelBtn];
    const runNodes = [firstBtn, backBtn, playBtn, nextBtn, speedSel, at, exitBtn];
    bar.append(hint, dateIn, goBtn, firstBtn, backBtn, playBtn, nextBtn, speedSel, at, noteEl, ui.el('span', 'fc-grow'), cancelBtn, exitBtn);
    const bottom = ctx.root.querySelector('.fc-bottom');
    if (bottom && bottom.parentNode === ctx.root) ctx.root.insertBefore(bar, bottom);
    else ctx.root.appendChild(bar);

    // The date field and the speed list are native controls: tell the browser whether the theme is dark
    function scheme() {
      const m = /(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)/.exec(ctx.theme.bg());
      if (m) bar.style.colorScheme = 0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3] < 128 ? 'dark' : 'light';
    }
    function refresh() {
      const here = on();
      const picking = mode === 'pick';
      top.classList.toggle('on', here || picking);
      if (bar.hidden && (here || picking)) scheme();
      bar.hidden = !here && !picking;
      for (const n of pickNodes) n.hidden = !picking;
      for (const n of runNodes) n.hidden = !here;
      noteEl.textContent = note;
      noteEl.hidden = !note;
      if (picking) hint.textContent = T('Click the candle to start the replay from, or choose a date');
      if (!here) return;
      const cell = ctx.active();
      const last = states.get(cell)?.ready ? cell.raw[cell.raw.length - 1] : null;
      at.textContent = last ? stamp(last.timestamp, C.isDaily(cell.st.tf)) : '';
      const title = player.playing ? T('Pause') : T('Play');
      playBtn.innerHTML = player.playing ? icon.pause : icon.play;
      playBtn.title = title;
      playBtn.setAttribute('aria-label', title);
      speedSel.value = String(player.speed);
      firstBtn.disabled = ses.until === ses.start;
    }
    function say(message) {
      note = message;
      refresh();
    }
    const toggle = () => (player.playing ? player.pause() : player.play());
    const manual = () => {
      player.pause();
      return step();
    };
    const setSpeed = (speed) => {
      player.setSpeed(Number(speed));
      announce();
      refresh();
    };
    goBtn.addEventListener('click', pickDate);
    dateIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') pickDate();
    });
    cancelBtn.addEventListener('click', stop);
    firstBtn.addEventListener('click', toStart);
    backBtn.addEventListener('click', back);
    playBtn.addEventListener('click', toggle);
    nextBtn.addEventListener('click', manual);
    exitBtn.addEventListener('click', stop);
    speedSel.addEventListener('change', () => {
      setSpeed(speedSel.value);
      // Keys go back to the replay, not to the list
      speedSel.blur?.();
    });

    // Space — play / pause, right arrow — one candle forward, left arrow — one back.
    // Only plain keys: Shift+arrows scroll the chart in the engine
    ctx.on('key', (e) => {
      if (e.key === 'Escape' && mode === 'pick') {
        leavePick();
        return refresh();
      }
      if (!on() || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === ' ' || e.code === 'Space') toggle();
      else if (e.key === 'ArrowRight') manual();
      else if (e.key === 'ArrowLeft') back();
      else return;
      e.preventDefault();
    });
    // A focused button also "clicks" when Space is released: the key is already taken above
    const onKeyUp = (e) => {
      if (on() && (e.key === ' ' || e.code === 'Space') && !e.target.closest?.('input, textarea, select, [contenteditable]')) e.preventDefault();
    };
    ctx.root.addEventListener('keyup', onKeyUp);

    ctx.on('tab:change', () => {
      // The charts were rebuilt: the choice of the start is dropped, a replay stays with its tab
      leavePick();
      if (mode === 'on') {
        if (!ctx.state.tabs.some((t) => t.id === ses.tab)) {
          mode = 'off';
          ses = null;
          olds.clear();
        }
        player.pause();
      }
      announce();
      refresh();
    });
    ctx.on('cell:active', () => {
      if (on()) {
        // Another chart drives now: where its steps are shorter than the bars an
        // open bar is rebuilt from, that bar is rebuilt from shorter ones
        const step = spanOf(ctx.active()?.st.tf);
        for (const cell of ctx.cells()) {
          const R = states.get(cell);
          if (R?.fine?.tf && step < spanOf(R.fine.tf)) R.fine = null;
        }
        syncAll();
      }
      note = '';
      refresh();
    });
    ctx.on('sync', refresh);
    ctx.on('theme', scheme);
    ctx.on('destroy', () => {
      player.pause();
      clearTimeout(lagTimer);
      ctx.root.removeEventListener('keyup', onKeyUp);
    });

    ctx.expose({
      replay: {
        start: (timestamp) => start(Number(timestamp)),
        pick: () => pick(),
        stop,
        play: () => {
          if (on()) player.play();
        },
        pause: () => player.pause(),
        step: manual,
        back,
        toStart,
        setSpeed,
        state: info,
      },
    });
  },
};
