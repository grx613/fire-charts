// Fire Charts — chart kinds that are built from the candles of the interval
// but have an axis of their own: Renko, line break, Kagi, point and figure,
// range bars. Pure functions, no DOM: the same file runs in Node tests.
//
// Every builder takes the candles of the chart (oldest first) and returns the
// bars the engine draws instead. Rules they share:
//   - prices that decide are closing prices of complete candles (range bars
//     walk the whole candle: open → low → high → close of a rising one,
//     open → high → low → close of a falling one);
//   - the last candle of the input is the one still being built (`live`,
//     true by default). It never creates a block: Renko, line break and range
//     bars end with one unfinished bar from the last block to the current
//     price; a Kagi line and a point-and-figure column only grow with it;
//   - a bar's `timestamp` is the time of the candle it started to form in,
//     plus its number among the bars started in that candle (milliseconds):
//     times stay unique and ascending, and a bar keeps its time once it is
//     complete. So new candles only change the last bar and add bars after
//     it — the chart is fed like a time chart;
//   - volume: the volume of the candles since the previous block, shared
//     equally by the blocks one candle produced.
// Indicators are counted over the returned bars, as on any chart of this kind.

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
// Levels are whole numbers of boxes: prices are rebuilt from them, so they do not drift
const px = (k, box) => Number((k * box).toFixed(10));

/** Wilder's average true range over the candles, or null when there are fewer than `n + 1`. */
export function atrOf(bars, n = 14) {
  if (!Array.isArray(bars) || bars.length <= n) return null;
  let atr = 0;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - bars[i - 1].close), Math.abs(bars[i].low - bars[i - 1].close));
    if (i <= n) atr += tr / n;
    else atr = (atr * (n - 1) + tr) / n;
  }
  return atr;
}
/** A number rounded to two significant digits: 1.2345 → 1.2, 187.4 → 190. */
export function niceStep(v) {
  if (!fin(v) || v <= 0) return 0;
  const unit = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Number((Math.round(v / unit) * unit).toPrecision(2));
}
/**
 * The block size for a chart: `{ mode: 'fixed', size }` — the number itself;
 * `{ mode: 'atr', len }` — the average true range of the complete candles,
 * rounded to two digits (1% of the last price when there are too few candles).
 */
export function boxSize(bars, { mode = 'atr', size = 0, len = 14 } = {}) {
  if (mode === 'fixed' && fin(size) && size > 0) return size;
  const done = (bars || []).slice(0, -1);
  const last = bars?.[bars.length - 1]?.close;
  return niceStep(atrOf(done, len) ?? atrOf(done, Math.max(1, done.length - 1)) ?? 0) || niceStep(Math.abs(last) / 100) || 1;
}

// Times of the bars: the candle a bar started in plus its number among the bars started there
function stamper(bars) {
  let at = -1;
  let n = 0;
  return (i) => {
    if (i !== at) {
      at = i;
      n = 0;
    }
    return bars[i].timestamp + n++;
  };
}
const bar = (timestamp, open, close, volume, extra) => {
  const b = { timestamp, open, close, high: Math.max(open, close), low: Math.min(open, close), ...extra };
  if (fin(volume)) b.volume = volume;
  return b;
};
// Volume of the candles between two blocks: null until a candle with a volume comes
function volumes() {
  let sum = null;
  return {
    add: (b) => {
      if (fin(b?.volume)) sum = (sum ?? 0) + b.volume;
    },
    take: (parts = 1) => {
      const v = sum === null ? null : sum / parts;
      sum = null;
      return v;
    },
    peek: () => sum,
  };
}

/**
 * Renko: a brick for every `box` the closing price moved; a brick against the
 * trend needs two boxes from the end of the last one. Brick levels are
 * multiples of the box, so the grid does not depend on the first candle.
 * Returns null when there would be more than `max` bars (the box is too small).
 */
export function renko(bars, { box, live = true, max = 6000 } = {}) {
  if (!(box > 0) || !bars?.length) return [];
  const out = [];
  const stamp = stamper(bars);
  const vol = volumes();
  const end = live ? bars.length - 1 : bars.length;
  const k0 = Math.floor((end > 0 ? bars[0].close : bars[0].open) / box + 1e-9);
  // Whole boxes at the top and at the bottom of the last brick
  let top = k0;
  let bottom = k0;
  let dir = 0;
  let next = stamp(0);
  for (let i = 0; i < end; i++) {
    vol.add(bars[i]);
    const made = [];
    for (;;) {
      if (bars[i].close >= px(top + 1, box) - 1e-12) {
        made.push([top, top + 1]);
        bottom = top;
        top += 1;
        dir = 1;
      } else if (bars[i].close <= px(bottom - 1, box) + 1e-12) {
        made.push([bottom, bottom - 1]);
        top = bottom;
        bottom -= 1;
        dir = -1;
      } else break;
      if (out.length + made.length > max) return null;
    }
    if (!made.length) continue;
    const v = vol.take(made.length);
    made.forEach(([a, b], m) => out.push(bar(m ? stamp(i) : next, px(a, box), px(b, box), v)));
    next = stamp(i);
  }
  if (live) {
    vol.add(bars[end]);
    out.push(bar(next, px(dir < 0 ? bottom : top, box), bars[end].close, vol.peek()));
  }
  return out;
}

/**
 * Line break: a new line when the close goes beyond the previous line; a line
 * against the trend — only when the close breaks the extreme of the last
 * `lines` lines, and it starts from the open of the previous one.
 */
export function lineBreak(bars, { lines = 3, live = true } = {}) {
  if (!bars?.length) return [];
  const n = Math.max(1, Math.floor(lines) || 3);
  const out = [];
  const stamp = stamper(bars);
  const vol = volumes();
  const end = live ? bars.length - 1 : bars.length;
  let next = stamp(0);
  const first = end > 0 ? bars[0].close : bars[0].open;
  for (let i = 0; i < end; i++) {
    vol.add(bars[i]);
    const p = bars[i].close;
    const last = out[out.length - 1];
    let line = null;
    if (!last) {
      if (p !== first) line = [first, p];
    } else {
      const up = last.close > last.open;
      const back = out.slice(-n);
      if (up ? p > last.close : p < last.close) line = [last.close, p];
      else if (up ? p < Math.min(...back.map((b) => b.low)) : p > Math.max(...back.map((b) => b.high))) line = [last.open, p];
    }
    if (!line) continue;
    out.push(bar(next, line[0], line[1], vol.take()));
    next = stamp(i);
  }
  if (live) {
    vol.add(bars[end]);
    out.push(bar(next, out.length ? out[out.length - 1].close : first, bars[end].close, vol.peek()));
  }
  return out;
}

/**
 * Kagi: a vertical line that follows the closing price and turns when the
 * price comes back by `box` (the reversal amount). A bar is one vertical
 * line: open — where it starts, close — where it ends. `thick` tells whether
 * the line starts thick (above the previous high) and `flip` — the price at
 * which it changes inside this bar (it rose above the previous shoulder or
 * fell below the previous waist), or null.
 */
export function kagi(bars, { box, live = true } = {}) {
  if (!(box > 0) || !bars?.length) return [];
  const segs = [];
  const vol = volumes();
  const end = live ? bars.length - 1 : bars.length;
  const first = end > 0 ? bars[0].close : bars[0].open;
  let cur = { i: 0, open: first, close: first, volume: null };
  let dir = 0;
  const grow = (p, i, final) => {
    if (dir === 0) {
      if (Math.abs(p - cur.open) >= box && final) {
        dir = p > cur.open ? 1 : -1;
        cur.close = p;
      }
      return;
    }
    if (dir > 0 ? p > cur.close : p < cur.close) cur.close = p;
    else if (final && Math.abs(p - cur.close) >= box) {
      cur.volume = vol.take();
      segs.push(cur);
      cur = { i, open: cur.close, close: p, volume: null };
      dir = -dir;
    }
  };
  // The volume of the candle that turns the line belongs to the new one
  for (let i = 0; i < end; i++) {
    grow(bars[i].close, i, true);
    vol.add(bars[i]);
  }
  // The candle that is still open only lengthens the line
  if (live) {
    vol.add(bars[end]);
    grow(bars[end].close, end, false);
  }
  cur.volume = vol.peek();
  segs.push(cur);
  let thick = segs[0].close >= segs[0].open;
  return segs.map((s, k) => {
    const mark = k >= 2 ? segs[k - 2].close : null;
    let flip = null;
    const start = thick;
    if (mark !== null && s.close > s.open && !thick && s.close > mark) {
      flip = mark;
      thick = true;
    } else if (mark !== null && s.close < s.open && thick && s.close < mark) {
      flip = mark;
      thick = false;
    }
    return bar(bars[s.i].timestamp, s.open, s.close, s.volume, { thick: start, flip });
  });
}

/**
 * Point and figure by closing prices: a column of X grows while the price
 * rises box by box, a column of O — while it falls; a column turns when the
 * price comes back by `reversal` boxes. A bar is one column: for X open is
 * its bottom and close its top, for O the other way round; `box` is the box
 * size and `boxes` — how many the column has.
 */
export function pointFigure(bars, { box, reversal = 3, live = true } = {}) {
  if (!(box > 0) || !bars?.length) return [];
  const rev = Math.max(1, Math.floor(reversal) || 3);
  const cols = [];
  const vol = volumes();
  const end = live ? bars.length - 1 : bars.length;
  const boxOf = (p) => Math.floor(p / box + 1e-9);
  const k0 = boxOf(end > 0 ? bars[0].close : bars[0].open);
  let cur = { i: 0, dir: 0, lo: k0, hi: k0, volume: null };
  const grow = (p, i, final) => {
    const k = boxOf(p);
    if (cur.dir === 0) {
      if (k > cur.hi) Object.assign(cur, { dir: 1, hi: k });
      else if (k < cur.lo) Object.assign(cur, { dir: -1, lo: k });
      return;
    }
    if (cur.dir > 0) {
      if (k > cur.hi) cur.hi = k;
      else if (final && k <= cur.hi - rev) {
        cur.volume = vol.take();
        cols.push(cur);
        cur = { i, dir: -1, hi: cur.hi - 1, lo: k, volume: null };
      }
    } else if (k < cur.lo) cur.lo = k;
    else if (final && k >= cur.lo + rev) {
      cur.volume = vol.take();
      cols.push(cur);
      cur = { i, dir: 1, lo: cur.lo + 1, hi: k, volume: null };
    }
  };
  // The volume of the candle that turns the line belongs to the new one
  for (let i = 0; i < end; i++) {
    grow(bars[i].close, i, true);
    vol.add(bars[i]);
  }
  if (live) {
    vol.add(bars[end]);
    grow(bars[end].close, end, false);
  }
  cur.volume = vol.peek();
  cols.push(cur);
  return cols.map((c) => {
    const lo = px(c.lo, box);
    const hi = px(c.hi + 1, box);
    return bar(bars[c.i].timestamp, c.dir < 0 ? hi : lo, c.dir < 0 ? lo : hi, c.volume, { box, boxes: c.hi - c.lo + 1 });
  });
}

/**
 * Range bars: every complete bar is exactly `box` high. The price walks
 * through each complete candle (open, the two extremes, close); when it
 * leaves the range of the bar, the bar is closed at its edge and the next
 * one opens there. Returns null when there would be more than `max` bars.
 */
export function rangeBars(bars, { box, live = true, max = 6000 } = {}) {
  if (!(box > 0) || !bars?.length) return [];
  const out = [];
  const stamp = stamper(bars);
  const vol = volumes();
  const end = live ? bars.length - 1 : bars.length;
  const p0 = bars[0].open;
  let cur = { timestamp: stamp(0), open: p0, high: p0, low: p0, close: p0 };
  const round = (v) => Number(v.toFixed(10));
  for (let i = 0; i < end; i++) {
    vol.add(bars[i]);
    const b = bars[i];
    const made = [];
    for (const p of b.close >= b.open ? [b.open, b.low, b.high, b.close] : [b.open, b.high, b.low, b.close]) {
      for (;;) {
        let edge = null;
        if (p > cur.low + box + 1e-12) edge = round(cur.low + box);
        else if (p < cur.high - box - 1e-12) edge = round(cur.high - box);
        if (edge === null) {
          if (p > cur.high) cur.high = p;
          if (p < cur.low) cur.low = p;
          cur.close = p;
          break;
        }
        if (edge > cur.high) cur.high = edge;
        else cur.low = edge;
        cur.close = edge;
        made.push(cur);
        if (out.length + made.length > max) return null;
        cur = { timestamp: stamp(i), open: edge, high: edge, low: edge, close: edge };
      }
    }
    if (!made.length) continue;
    const v = vol.take(made.length);
    for (const m of made) {
      if (fin(v)) m.volume = v;
      out.push(m);
    }
  }
  if (live) {
    vol.add(bars[end]);
    const p = bars[end].close;
    cur = { ...cur, high: Math.max(cur.high, p), low: Math.min(cur.low, p), close: p };
  }
  const v = vol.peek();
  if (fin(v)) cur.volume = v;
  if (live || cur.high > cur.low || !out.length) out.push(cur);
  return out;
}

const BUILDERS = { renko, linebreak: lineBreak, kagi, pnf: pointFigure, range: rangeBars };
/** Chart kinds with an axis of their own (their keys in the state of a chart). */
export const TIMELESS = Object.keys(BUILDERS);
/**
 * The bars of a chart of `kind` and the block size they were built with. A
 * block that would give too many bars is doubled until the chart fits.
 *   params: { box (a ready size) | mode, size, len; lines; reversal; live }
 */
export function buildKind(kind, bars, params = {}) {
  const build = BUILDERS[kind];
  if (!build || !bars?.length) return { bars: bars || [], box: 0 };
  let box = kind === 'linebreak' ? 0 : params.box > 0 ? params.box : boxSize(bars, params);
  for (let turn = 0; turn < 12; turn++) {
    const out = build(bars, { ...params, box });
    if (out) return { bars: out, box };
    box = niceStep(box * 2) || box * 2;
  }
  return { bars: [], box };
}
