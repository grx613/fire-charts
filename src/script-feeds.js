// Fire Charts — the loader of the bars that formula scripts read with other()
// (script-data.js has the contract): one store for all the charts of a
// terminal, so two scripts or two charts that need the same symbol and
// interval share one series and one set of requests. It knows nothing of the
// chart engine and of the page: the datafeed calls are given to it
// (features/scripts.js passes ctx.fetchBars and ctx.symbolInfo), so the same
// file runs in Node tests.
import { requestKey } from './script-data.js';
import { canonTf, tfBarEnd, tfMs } from './intervals.js';

const MINUTE = 60_000;
const HOUR = 3_600_000;
/** How the loader fetches a series: first chunk, history chunk, tail on a refresh, history requests in a row, bars kept, pause after a failure, series kept. */
export const DATA_LOAD = Object.freeze({ first: 700, history: 1000, tail: 20, back: 8, bars: 30000, retry: MINUTE, feeds: 60 });

const slim = (bars) => {
  const out = [];
  for (const b of Array.isArray(bars) ? bars : []) {
    if (!b || !(b.timestamp - b.timestamp === 0)) continue;
    if (out.length && b.timestamp <= out[out.length - 1].timestamp) continue;
    out.push({ timestamp: b.timestamp, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
  }
  return out;
};
// Two lists as one, oldest first; a bar of `fresh` replaces the stored one with the same time
function merge(have, fresh) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < have.length || j < fresh.length) {
    const a = have[i];
    const b = fresh[j];
    if (b === undefined || (a !== undefined && a.timestamp < b.timestamp)) {
      out.push(a);
      i++;
    } else {
      out.push(b);
      j++;
      if (a !== undefined && a.timestamp === b.timestamp) i++;
    }
  }
  return out;
}
const sameBar = (a, b) => a && b && a.timestamp === b.timestamp && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume;

/**
 * The loader of other series for a terminal: one store for all its charts,
 * so two scripts (or two charts) that ask for the same symbol and interval
 * share one series and one set of requests.
 *   fetchBars(symbol, tf, { before, limit }) → { bars, more, pending } — the terminal's ctx.fetchBars
 *   symbolInfo(symbol) → SymbolInfo | null, symbolMissing(symbol) → boolean
 *   planOf(tf, tfs) — whether the symbol can show the interval (intervals.js)
 *   onChange(feed) — the bars or the state of a series changed: { key, symbol, interval, users }
 * get(symbol, tf, { from, user }) → Bar[] | null | { error } — what to put
 * into run({ data }); it starts the first load, and history back to `from`
 * (ms) when the series does not reach that far. `user` — whoever needs the
 * series (a chart): tick(user, { interval, live }) refreshes the series of
 * that user — those on the chart's interval every time (their last bar is
 * the one being built, like the chart's), those on a longer one only when a
 * bar of theirs may have closed; release(user) forgets the user.
 */
export function createFeedStore({ fetchBars, symbolInfo, symbolMissing = () => false, planOf = () => true, onChange = () => {}, onError = () => {}, now = () => Date.now(), sleep = (ms) => new Promise((res) => setTimeout(res, ms)), load = DATA_LOAD } = {}) {
  const feeds = new Map();
  let requests = 0;
  const fetch = async (f, ask) => {
    requests++;
    return (await fetchBars(f.symbol, f.interval, ask)) || {};
  };
  const notify = (f) => {
    f.ver++;
    try {
      onChange({ key: f.key, symbol: f.symbol, interval: f.interval, users: [...f.users] });
    } catch (e) {
      onError(e);
    }
  };
  const queue = (f, work) => {
    f.job = f.job.then(work).catch((e) => {
      onError(e);
    });
    return f.job;
  };
  // The next moment a bar of a longer interval may have closed: the end of the
  // last bar when it is still open, otherwise a while later (the market is closed)
  const schedule = (f) => {
    const last = f.bars[f.bars.length - 1];
    const end = last ? tfBarEnd(last.timestamp, f.interval) : 0;
    const t = now();
    f.nextAt = end > t ? end + MINUTE : t + Math.min(tfMs(f.interval), 6 * HOUR);
  };
  async function first(f) {
    try {
      await firstLoad(f);
    } catch {
      // The datafeed did not answer: the series is "failed", the next get() after a pause tries again
      f.state = 'failed';
      f.failedAt = now();
      notify(f);
    }
  }
  async function firstLoad(f) {
    f.state = 'loading';
    const info = await symbolInfo(f.symbol);
    if (!info) {
      f.state = symbolMissing(f.symbol) ? 'missing' : 'failed';
      f.failedAt = now();
      return notify(f);
    }
    // A datafeed answers another interval when the symbol does not have this one: it is not asked at all
    if (Array.isArray(info.tfs) && info.tfs.length && !planOf(f.interval, info.tfs)) {
      f.state = 'interval';
      return notify(f);
    }
    let got = await fetch(f, { limit: load.first });
    if (!(got.bars?.length) && got.pending) {
      await sleep(4000);
      got = await fetch(f, { limit: load.first });
    }
    f.bars = slim(got.bars);
    f.more = Boolean(got.more) && f.bars.length > 0;
    f.state = f.bars.length ? 'ok' : 'interval';
    f.tailAt = now();
    schedule(f);
    notify(f);
    if (f.state === 'ok') await back(f);
  }
  async function back(f) {
    let changed = false;
    try {
      for (let step = 0; step < load.back && f.state === 'ok' && f.more && f.bars.length < load.bars && f.bars[0].timestamp > f.want; step++) {
        const before = f.bars[0].timestamp;
        const got = await fetch(f, { before, limit: load.history });
        const older = slim(got.bars).filter((b) => b.timestamp < before);
        f.more = Boolean(got.more) && older.length > 0;
        if (!older.length) break;
        f.bars = older.concat(f.bars).slice(-load.bars);
        changed = true;
      }
    } catch {
      // no more history than there is: the series stays as it was
      f.more = false;
    }
    if (changed) notify(f);
  }
  async function tail(f) {
    let got = null;
    try {
      got = await fetch(f, { limit: load.tail });
    } catch {
      // the next refresh tries again
      f.tailAt = now();
      return;
    }
    f.tailAt = now();
    const end = f.bars[f.bars.length - 1];
    const fresh = slim(got.bars).filter((b) => !end || b.timestamp >= end.timestamp);
    schedule(f);
    if (!fresh.length || (fresh.length === 1 && sameBar(fresh[0], end))) return;
    f.bars = merge(f.bars, fresh).slice(-load.bars);
    notify(f);
  }
  // Too many series kept: the ones nobody uses go first, the oldest of them
  function trim() {
    if (feeds.size <= load.feeds) return;
    for (const [key, f] of feeds) {
      if (feeds.size <= load.feeds) break;
      if (!f.users.size) feeds.delete(key);
    }
  }
  const stateOf = (f) => (f.state === 'ok' ? f.bars : f.state === 'new' || f.state === 'loading' ? null : f.state === 'failed' ? { error: 'failed' } : { error: f.state });

  return {
    get(symbol, interval, { from = Infinity, user = null } = {}) {
      const key = requestKey(symbol, interval);
      let f = feeds.get(key);
      if (!f) {
        f = { key, symbol, interval, bars: [], more: false, state: 'new', ver: 0, users: new Set(), job: Promise.resolve(), want: Infinity, tailAt: 0, nextAt: 0, failedAt: 0 };
        feeds.set(key, f);
        trim();
      }
      if (user) f.users.add(user);
      if (f.state === 'new' || (f.state === 'failed' && now() - f.failedAt >= load.retry)) {
        f.state = 'loading';
        queue(f, () => first(f));
      }
      if (from - from === 0 && from < f.want) {
        f.want = from;
        // A series still on its first load goes back to `want` right after it (first())
        if (f.state === 'ok') queue(f, () => back(f));
      }
      return stateOf(f);
    },
    tick(user, { interval = null, live = true } = {}) {
      if (!live) return;
      const t = now();
      for (const f of feeds.values()) {
        if (!f.users.has(user) || f.state !== 'ok' || f.busy) continue;
        // The chart's own interval: the last bar is being built, like the chart's — a refresh with the chart
        // (several charts on one beat share it); a longer one: only when one of its bars may have closed
        const due = f.interval === canonTf(interval) ? t - f.tailAt >= 2000 : t >= f.nextAt;
        if (!due) continue;
        f.busy = true;
        queue(f, () => tail(f)).finally(() => {
          f.busy = false;
        });
      }
    },
    release(user) {
      for (const f of feeds.values()) f.users.delete(user);
    },
    /** What is loaded: [{ key, symbol, interval, state, bars, users }] — for tests and diagnostics. */
    list: () => [...feeds.values()].map((f) => ({ key: f.key, symbol: f.symbol, interval: f.interval, state: f.state, bars: f.bars.length, users: f.users.size })),
    /** How many requests went to the datafeed. */
    requests: () => requests,
    /** Resolves when every load in progress is over (tests). */
    idle: () => Promise.all([...feeds.values()].map((f) => f.job)),
  };
}
