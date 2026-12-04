// Fire Charts — drawings read from a screenshot, turned into drawings of the
// terminal. A reader (a vision model behind the host) gives the geometry in
// pixels of the picture: labels of both axes with their pixels and the points
// of every drawing. This file maps pixels to prices and times — by the price
// labels (linear or logarithmic scale) and by the time labels laid onto bars,
// so that gaps without trading (nights, weekends) are counted the way the
// screenshot's terminal counts them: by candles, not by hours, label to label.
// The bars are the chart's own, or the grid of the screenshot's exchange when
// the chart trades other hours (markup-sessions.js, shotGrid below). Pure
// functions, no DOM: the module (features/markup.js) and tests use them alike.

import { normSession, sessionTimes, sameGrid } from './markup-sessions.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

// Least squares y = a·x + b over pairs; null when x does not vary
function line(pairs) {
  const n = pairs.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pairs) {
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of pairs) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
  }
  if (!(sxx > 1e-9)) return null;
  const a = sxy / sxx;
  const b = my - a * mx;
  const res = pairs.map(([x, y]) => Math.abs(a * x + b - y));
  return { a, b, res, rms: Math.sqrt(res.reduce((s, r) => s + r * r, 0) / n) };
}

// A fit that drops one label read wrong: with four labels or more, the label
// without which the others lie on a line far better (four times smaller error)
// is left out
function robust(pairs) {
  const fit = line(pairs);
  if (!fit || pairs.length < 4) return fit;
  let best = null;
  for (let k = 0; k < pairs.length; k++) {
    const f = line(pairs.filter((_, i) => i !== k));
    if (f && (!best || f.rms < best.rms)) best = { ...f, drop: k };
  }
  return best && best.rms * 4 < fit.rms ? best : fit;
}

/**
 * Price by the y pixel from the labels of the price axis: `ticks` —
 * `[{ y, price }]`, `scale` — 'linear', 'log' or 'unknown' (then the better of
 * the two fits wins: log only when it is clearly better). The scale named is
 * overruled by four labels or more that fit the other one four times better. Null with fewer than
 * two usable labels or labels that go the wrong way (price up as y grows).
 */
export function fitPrice(ticks, scale = 'unknown') {
  const ok = (Array.isArray(ticks) ? ticks : []).filter((t) => fin(t?.y) && fin(t?.price));
  const uniq = [...new Map(ok.map((t) => [t.price, t])).values()];
  if (uniq.length < 2) return null;
  const lin = robust(uniq.map((t) => [t.y, t.price]));
  const positive = uniq.every((t) => t.price > 0);
  const lg = positive ? robust(uniq.map((t) => [t.y, Math.log(t.price)])) : null;
  if (!lin) return null;
  // Relative error of each fit, to compare the two
  const span = Math.max(...uniq.map((t) => t.price)) - Math.min(...uniq.map((t) => t.price)) || 1;
  const linErr = lin.rms / span;
  const logErr = lg ? lg.res.reduce((s, r, i) => s + (uniq[i].price * Math.abs(Math.expm1(r))) ** 2, 0) : Infinity;
  const logRel = lg ? Math.sqrt(logErr / uniq.length) / span : Infinity;
  // The reader's word on the scale is a hint: with four labels or more the
  // labels themselves decide when one fit is clearly (4×) better — a log
  // chart read as "linear" put a Fibonacci channel 2% off (owner's screenshot,
  // 01.12.2026)
  const clear = uniq.length >= 4 && lg ? (logRel * 4 < linErr ? 'log' : linErr * 4 < logRel ? 'linear' : null) : null;
  const hint = clear || scale;
  const useLog = lg && (hint === 'log' || (hint !== 'linear' && uniq.length >= 3 && logRel < linErr * 0.5));
  const f = useLog ? lg : lin;
  // Prices grow upwards on every chart: a negative slope in y
  if (!(f.a < 0)) return null;
  // `sure` — the scale is known: the labels decided it, or the reader named it (the panel offers to switch the chart's scale only then)
  return { log: Boolean(useLog), sure: Boolean(clear) || scale === 'log' || scale === 'linear', at: (y) => (useLog ? Math.exp(f.a * y + f.b) : f.a * y + f.b), err: useLog ? logRel : linErr };
}

const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
/**
 * A label of the time axis (ISO "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM") → ms.
 * A date alone is the UTC day (daily bars are compared by day); a time of day
 * is read in `tzOffsetMin` (minutes east of UTC, the offset of the viewer —
 * the screenshot is most likely of a terminal on the same computer).
 */
export function tickTime(text, tzOffsetMin = 0) {
  const m = TIME_RE.exec(String(text || ''));
  if (!m) return null;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map((x) => (x === undefined ? null : Number(x)));
  const day = Date.UTC(y, mo - 1, d);
  if (h === null) return { t: day, dateOnly: true };
  return { t: day + (h * 60 + mi - tzOffsetMin) * 60_000, dateOnly: false };
}

const dayKey = (t) => Math.floor(t / 86_400_000);

/**
 * Index of a moment among bar times (ascending, ms), fractional between two
 * bars; before the first and after the last — counted in bars of `stepMs`.
 * A date alone takes the first bar of that day or later, as a date label does.
 */
export function barIndex(t, times, stepMs, dateOnly = false, dayShift = 0) {
  const n = times.length;
  if (!n || !fin(t)) return null;
  const step = stepMs > 0 ? stepMs : 86_400_000;
  if (dateOnly) {
    // `dayShift` (ms): the day of a bar is the day of the zone the labels are in
    // (a date label of an intraday chart marks the first bar of the viewer's day)
    const k = dayKey(t);
    const key = (x) => dayKey(x + dayShift);
    if (k < key(times[0])) return Math.min(-1, Math.round((t - dayShift - times[0]) / step));
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (key(times[mid]) < k) lo = mid + 1;
      else hi = mid;
    }
    if (lo < n) return lo;
    return n - 1 + Math.max(1, Math.round((t - dayShift - times[n - 1]) / step));
  }
  if (t <= times[0]) return (t - times[0]) / step;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / step;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - times[lo]) / (times[hi] - times[lo] || 1);
}

// A label without a year ("11-13") is completed by the reader, and a wrong
// guess is a whole year off: of the same day a year before, as read and a
// year after, the one nearest to the bars of the chart is taken
const YEAR = 365.25 * 86_400_000;
export function nearYear(t, first, last) {
  const away = (x) => (x < first ? first - x : x > last ? x - last : 0);
  let best = t;
  for (const k of [-1, 1]) {
    const d = new Date(t);
    d.setUTCFullYear(d.getUTCFullYear() + k);
    if (away(d.getTime()) + YEAR / 4 < away(best)) best = d.getTime();
  }
  return best;
}

const addYears = (t, k) => {
  const d = new Date(t);
  d.setUTCFullYear(d.getUTCFullYear() + k);
  return d.getTime();
};
/**
 * Labels of the time axis → `[{ x, t, dateOnly }]` from left to right, in
 * order: a label earlier than the one left of it is a year read wrong (the
 * year is often written at one label only, "2027" on the right) — it goes a
 * year on, as many times as needed. `shift` — years added to every label
 * (null — none).
 */
export function axisTimes(ticks, tzOffsetMin = 0, shift = null) {
  const out = [];
  for (const tk of Array.isArray(ticks) ? ticks : []) {
    const tt = tickTime(tk?.time, tzOffsetMin);
    if (tt && fin(tk?.x)) out.push({ x: tk.x, t: shift ? addYears(tt.t, shift) : tt.t, dateOnly: tt.dateOnly });
  }
  out.sort((p, q) => p.x - q.x);
  for (let i = 1; i < out.length; i++) for (let k = 0; k < 3 && out[i].t < out[i - 1].t - 86_400_000; k++) out[i].t = addYears(out[i].t, 1);
  return out;
}

/**
 * Which year the time axis is in, checked against the bars instead of taken
 * on trust (the reader wrote 2025 for a chart of 2026, review 01.12.2026).
 * Candidates: the year as read, a year before and a year after. A candidate
 * whose rightmost candle (`lastCandleX`) falls after today (`now`, a few bars
 * of slack) is impossible — only projections may stand right of it. The
 * others are scored by the bars of the chart (`bars`: `{ timestamp, high, low }`):
 * the share of the drawings' points (those within the bars) whose price lies
 * within the bars around their time, with a margin, plus how well the bars of
 * the time span of the picture overlap the prices of its axis. The best one
 * wins; two within `YEAR_RULES.tie` of each other are equally likely — the one
 * nearest to today is taken and `doubt` is set (the panel asks to check the dates).
 * Returns `{ shift, doubt }`; no bars or no labels — `{ shift: null }` (the old
 * label-by-label rule, nearYear).
 */
export const YEAR_RULES = { tie: 0.25, around: 10, margin: 0.25, slackBars: 3 };
export function pickYear(res, { bars = [], stepMs = 86_400_000, tzOffsetMin = 0, now = Date.now(), price = null } = {}) {
  const list = (Array.isArray(bars) ? bars : []).filter((b) => fin(b?.timestamp) && fin(b?.high) && fin(b?.low));
  if (!list.length || !axisTimes(res?.timeTicks, tzOffsetMin).length) return { shift: null, doubt: false };
  const times = list.map((b) => b.timestamp);
  const h = fin(res?.height) ? res.height : 1000;
  const w = fin(res?.width) ? res.width : 1000;
  const lastX = fin(res?.lastCandleX) && res.lastCandleX > 0 ? res.lastCandleX : 0;
  const shotLo = price ? Math.min(price.at(0), price.at(h)) : null;
  const shotHi = price ? Math.max(price.at(0), price.at(h)) : null;
  // Bars around a moment: lowest low and highest high within `around` bars
  const range = (from, to) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of list) if (b.timestamp >= from && b.timestamp <= to) {
      lo = Math.min(lo, b.low);
      hi = Math.max(hi, b.high);
    }
    return lo <= hi ? { lo, hi } : null;
  };
  const cands = [];
  for (const shift of [0, -1, 1]) {
    const time = fitTime(res?.timeTicks, times, stepMs, tzOffsetMin, fin(res?.candleStep) ? res.candleStep : 0, lastX, { shift });
    if (!time) continue;
    if (lastX && time.at(lastX) > now + YEAR_RULES.slackBars * stepMs) continue;
    let score = 0;
    // The prices of the picture against the bars of its time span
    const span = range(time.at(0), time.at(lastX || w));
    if (span && price) score += Math.max(0, Math.min(span.hi, shotHi) - Math.max(span.lo, shotLo)) / (Math.max(span.hi, shotHi) - Math.min(span.lo, shotLo) || 1);
    // The points of the drawings against the bars around them
    if (price) {
      let n = 0;
      let ok = 0;
      for (const d of Array.isArray(res?.drawings) ? res.drawings : []) for (const p of d?.points || []) {
        if (!fin(p?.x) || !fin(p?.y)) continue;
        const t = time.at(p.x);
        if (t < times[0] || t > times[times.length - 1]) continue;
        const r = range(t - YEAR_RULES.around * stepMs, t + YEAR_RULES.around * stepMs);
        if (!r) continue;
        n++;
        const m = (r.hi - r.lo) * YEAR_RULES.margin;
        const v = price.at(p.y);
        if (v >= r.lo - m && v <= r.hi + m) ok++;
      }
      if (n) score += ok / n;
    }
    cands.push({ shift, score, far: Math.abs(now - time.at(lastX || w)) });
  }
  if (!cands.length) return { shift: null, doubt: false };
  cands.sort((p, q) => q.score - p.score);
  const near = cands.filter((c) => cands[0].score - c.score < YEAR_RULES.tie).sort((p, q) => p.far - q.far);
  return { shift: near[0].shift, doubt: near.length > 1 && near.some((c) => c.shift !== near[0].shift) };
}

// Bounds of a time axis read from a picture: labels closer than minLabelSpan
// pixels are one point, not a scale; more than barsPerPx bars on one pixel is
// no chart a person reads; a drawing stands at most `ahead` bars (or as many
// as the chart has) past the last bar
export const TIME_LIMITS = { minLabelSpan: 24, barsPerPx: 20, ahead: 500 };

/**
 * Time by the x pixel: the labels of the time axis go onto bar indexes, a line
 * through them gives the index of any x, the index gives the time of its bar
 * (beyond the bars — counted on in `stepMs`). With one label only (a narrow
 * phone screenshot) the slope is one bar per `candleStep` pixels; with none,
 * the rightmost candle (`lastCandleX`) is taken for the latest bar (`guess`).
 * Null when neither is there.
 */
export function fitTime(ticks, times, stepMs, tzOffsetMin = 0, candleStep = 0, lastCandleX = 0, { shift = null, localDays = false, local = true } = {}) {
  if (!Array.isArray(times) || !times.length) return null;
  const pairs = [];
  const n0 = times[0];
  const n1 = times[times.length - 1];
  // `shift` (years, set by pickYear): the whole axis moved by that many years
  // and put in order; without it every label is moved to the year nearest the bars
  for (const tt of axisTimes(ticks, tzOffsetMin, shift)) {
    if (shift === null) tt.t = nearYear(tt.t, n0, n1);
    const i = barIndex(tt.t, times, stepMs, tt.dateOnly, localDays ? tzOffsetMin * 60_000 : 0);
    if (fin(i)) pairs.push([tt.x, i]);
  }
  // Labels read almost at one point give a slope of thousands of bars per
  // pixel and times far outside any calendar: such an axis is not read at all
  const xs = pairs.map(([x]) => x);
  if (pairs.length >= 2 && Math.max(...xs) - Math.min(...xs) < TIME_LIMITS.minLabelSpan) return null;
  let f = robust(pairs);
  // One label: the distance between candles gives the slope
  if (!f && pairs.length === 1 && candleStep > 0) f = { a: 1 / candleStep, b: pairs[0][1] - pairs[0][0] / candleStep, rms: 0 };
  // No label at all: the rightmost candle is taken for the latest bar — a
  // guess the result marks (`guess`), the user sees it in the preview
  let guess = false;
  if (!f && !pairs.length && candleStep > 0 && lastCandleX > 0) {
    f = { a: 1 / candleStep, b: times.length - 1 - lastCandleX / candleStep, rms: 0 };
    guess = true;
  }
  if (!f || !(f.a > 0) || f.a > TIME_LIMITS.barsPerPx) return null;
  const pw = local ? piecewise(pairs, f) : null;
  const idx = pw || ((x) => f.a * x + f.b);
  const n = times.length;
  const timeOf = (k) => {
    const i = Math.round(k);
    if (i >= 0 && i < n) return times[i];
    return i < 0 ? times[0] + i * stepMs : times[n - 1] + (i - n + 1) * stepMs;
  };
  // The window a drawing may stand in: as many bars before the first one as
  // there are bars, and after the last one — the same or ahead (projections
  // of rays and Fibonacci levels), at least TIME_LIMITS.ahead bars
  const lo = -n;
  const hi = n - 1 + Math.max(n, TIME_LIMITS.ahead);
  const inside = (x) => {
    const i = idx(x);
    return Number.isFinite(i) && i >= lo && i <= hi;
  };
  return { at: (x) => timeOf(idx(x)), index: idx, inside, barsPerPx: f.a, err: f.rms, labels: pairs.length, guess };
}

/**
 * Bar index of an x between the labels, label to label, instead of one line
 * through all of them. A terminal puts a date label at the bar where the date
 * begins, and between two labels it shows the bars it has there: a thin
 * weekend without trades, a holiday, a break of the exchange squeeze one gap
 * between labels and not the others — one line spreads that over the whole
 * axis (the owner's CME screenshot, 01.12.2026: a point a bar off and the end
 * of a channel four bars off). Left of the first label and right of the last
 * one — the median pitch of the gaps (a gap with bars missing is not the pitch
 * of the bars beyond). Null — the line is kept: fewer than three labels, a
 * label the line left out stays out; a gap twice steeper or flatter than the
 * line or going back means a label read wrong.
 */
function piecewise(pairs, f) {
  const pts = pairs.filter((_, i) => i !== f.drop).sort((p, q) => p[0] - q[0]);
  if (pts.length < 3) return null;
  const slopes = [];
  for (let k = 1; k < pts.length; k++) {
    const dx = pts[k][0] - pts[k - 1][0];
    const s = dx > 0 ? (pts[k][1] - pts[k - 1][1]) / dx : NaN;
    if (!(s > f.a / 2 && s < f.a * 2)) return null;
    slopes.push(s);
  }
  const sorted = [...slopes].sort((p, q) => p - q);
  const med = sorted[sorted.length >> 1];
  const last = pts.length - 1;
  return (x) => {
    if (!fin(x)) return NaN;
    if (x <= pts[0][0]) return pts[0][1] + (x - pts[0][0]) * med;
    if (x >= pts[last][0]) return pts[last][1] + (x - pts[last][0]) * med;
    let k = 1;
    while (pts[k][0] < x) k++;
    return pts[k - 1][1] + (x - pts[k - 1][0]) * slopes[k - 1];
  };
}

/** An interval as written on a chart ("1D", "4H", "15", "W", "1 hour") → id of the terminal, or ''. */
// Cyrillic letters of intervals (D, H, W, M written in Cyrillic, as a
// Russian terminal labels "1D") — as Latin ones: a capital M is a month, a
// small one — minutes
const CYR = { '\u0414': 'D', '\u0434': 'd', '\u0427': 'H', '\u0447': 'h', '\u041d': 'W', '\u043d': 'w', '\u041c': 'M', '\u043c': 'm' };
export function tfFromText(raw) {
  const text = String(raw || '')
    .replace(/\u043c\u0438\u043d/gi, 'min')
    .replace(/[\u0414\u0434\u0427\u0447\u041d\u043d\u041c\u043c]/g, (c) => CYR[c]);
  const s = String(text || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  const words = { d: '1d', '1d': '1d', day: '1d', '1day': '1d', daily: '1d', w: '1w', '1w': '1w', week: '1w', weekly: '1w', m1: '1min', mo: '1mo', '1mo': '1mo', '1mon': '1mo', month: '1mo', monthly: '1mo', h: '1h', '1h': '1h' };
  if (Object.hasOwn(words, s)) return words[s];
  if (String(text).trim() === 'M' || String(text).trim() === '1M') return '1mo';
  let m = /^(\d{1,3})(?:m|min|mins|minute|minutes)?$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    return n % 60 === 0 && n >= 60 ? `${n / 60}h` : `${n}min`;
  }
  m = /^(\d{1,2})(?:h|hr|hour|hours)$/.exec(s) || /^h(\d{1,2})$/.exec(s);
  if (m) return `${Number(m[1])}h`;
  m = /^(\d{1,2})(?:d|day|days)$/.exec(s);
  if (m) return `${Number(m[1])}d`;
  m = /^(\d{1,2})(?:w|week|weeks)$/.exec(s);
  if (m) return `${Number(m[1])}w`;
  return '';
}

/**
 * Points of a Fibonacci drawing put the right way round by its level labels
 * (`levels`: `[{ ratio, x, y }]` — the ratio written at a level line and the
 * left end of that line). The reader names the points in an order of its own
 * (a retracement with 100% at the top came back upside down, review
 * 01.12.2026): the labels say where 0 and 1 are. fib — `[on level 1, on
 * level 0]`, as the tool keeps them (the heights are swapped, the points stay
 * left and right); fibchannel — `[left of 0, right of 0,
 * left of 1]`. Fewer than two labels with different ratios — the points as
 * read.
 */
export function orientFib(kind, points, levels) {
  if ((kind !== 'fib' && kind !== 'fibchannel') || !Array.isArray(points)) return points;
  const lv = (Array.isArray(levels) ? levels : []).filter((l) => fin(l?.ratio) && fin(l?.x) && fin(l?.y));
  const fy = line(lv.map((l) => [l.ratio, l.y]));
  if (!fy) return points;
  const fx = line(lv.map((l) => [l.ratio, l.x]));
  const at = (f, k) => f.a * k + f.b;
  if (kind === 'fib' && points.length >= 2) {
    const [p, q] = points;
    const y0 = at(fy, 0);
    const y1 = at(fy, 1);
    // The levels go across the whole chart: only which height is 1 and which is 0 matters; the
    // points keep their order left to right (the reader keeps it, and the handles stay where drawn)
    return Math.abs(p.y - y0) + Math.abs(q.y - y1) < Math.abs(p.y - y1) + Math.abs(q.y - y0) ? [{ ...p, y: q.y }, { ...q, y: p.y }, ...points.slice(2)] : points;
  }
  if (kind === 'fibchannel' && points.length >= 3 && fx) {
    const [a, b, c] = points;
    const s0 = { x: at(fx, 0), y: at(fy, 0) };
    const s1 = { x: at(fx, 1), y: at(fy, 1) };
    const d = (u, v) => Math.hypot(u.x - v.x, u.y - v.y);
    // The base line was read on level 1 and the third point on level 0: level 0 is the copy through the third point
    if (d(a, s1) + d(c, s0) < d(a, s0) + d(c, s1)) return [c, { x: b.x + c.x - a.x, y: b.y + c.y - a.y }, a];
  }
  return points;
}

// How much better the labels must lie on another grid of bars than on the
// chart's own for the time to be counted on it: `ratio` of the error and at
// least `bars` less; `approx` — an error (bars) past which the panel says the
// time is approximate
export const GRID_RULES = { ratio: 0.7, bars: 0.3, approx: 1, approxKnown: 2 };

/**
 * The bars the time labels of a screenshot are laid on. The chart's own bars
 * by default; the grid of the screenshot's exchange (`session`, see
 * markup-sessions.js) when its bars differ from the chart's — a futures
 * contract with a weekend break over a coin trading round the clock, a thin
 * series with holes — and the labels lie on it clearly better (GRID_RULES);
 * with fewer than three labels nothing says which is better, and the
 * exchange's grid is taken. Round the clock is always tried too: an exchange
 * may trade a contract on weekends that it once did not (the owner's "Bitcoin
 * CME Futures" of 01.12.2026 has bars on Saturdays). Returns `{ time, kind,
 * approx }`: kind — '' for the chart's bars, else the kind of the grid;
 * approx — the sessions are not known and the labels do not confirm the
 * chart's bars, or no grid fits them.
 */
function shotGrid(res, chartTime, { times, stepMs, tzOffsetMin, shift, session }) {
  const nL = chartTime ? chartTime.labels : 0;
  const errOf = (t) => (t ? t.err : Infinity);
  if (!session || !(stepMs <= 86_400_000) || !times.length) {
    return { time: chartTime, kind: '', approx: !session && Boolean(chartTime) && (nL < 3 || errOf(chartTime) > GRID_RULES.approx) };
  }
  const n = times.length;
  const labelTimes = axisTimes(res?.timeTicks, tzOffsetMin, shift).map((t) => (shift === null ? nearYear(t.t, times[0], times[n - 1]) : t.t));
  const lead = Math.max(n, TIME_LIMITS.ahead) * stepMs;
  const from = Math.min(times[0], ...labelTimes) - lead;
  const to = Math.max(times[n - 1], ...labelTimes) + 3 * lead;
  // The window of the chart: a time farther than it is not of this chart (fitTime, TIME_LIMITS)
  const tLo = times[0] - n * stepMs;
  const tHi = times[n - 1] + Math.max(n, TIME_LIMITS.ahead) * stepMs;
  const cands = [];
  for (const ses of session.kind === '24x7' ? [session] : [session, normSession('24x7')]) {
    const g = sessionTimes(ses, stepMs, from, to);
    if (!g || g.length < 2 || sameGrid(times, g)) continue;
    const t = fitTime(res?.timeTicks, g, stepMs, tzOffsetMin, fin(res?.candleStep) ? res.candleStep : 0, 0, { shift, localDays: stepMs < 86_400_000 });
    if (t && !t.guess) {
      const inside = (x) => {
        if (!t.inside(x)) return false;
        const at = t.at(x);
        return at >= tLo && at <= tHi;
      };
      cands.push({ time: { ...t, inside }, kind: ses.kind || session.kind });
    }
  }
  const better = (a, b) => errOf(a) < errOf(b) * GRID_RULES.ratio && errOf(a) < errOf(b) - GRID_RULES.bars;
  let pick = { time: chartTime, kind: '' };
  if (cands.length) {
    if (!chartTime || nL < 3) pick = cands[0];
    else {
      // The exchange's grid, unless round the clock is clearly better; then against the chart's bars
      const best = cands.length > 1 && better(cands[1].time, cands[0].time) ? cands[1] : cands[0];
      if (better(best.time, chartTime)) pick = best;
    }
  }
  return { ...pick, approx: Boolean(pick.time) && pick.time.labels >= 3 && errOf(pick.time) > GRID_RULES.approxKnown };
}

// Kind of a read drawing → tool of the terminal
export const KIND_TOOL = { hline: 'horizontalStraightLine', hray: 'horizontalRayLine', trend: 'segment', ray: 'rayLine', extended: 'straightLine', vline: 'verticalStraightLine', channel: 'parallelStraightLine', rect: 'rect', fib: 'fibonacciLine', fibchannel: 'fibChannel', text: 'note' };
const NEEDS_TIME = new Set(['hray', 'trend', 'ray', 'extended', 'vline', 'channel', 'rect', 'fib', 'fibchannel', 'text']);

/**
 * The read result → `{ items, scales }`: drawings of the terminal in the saved
 * form, one per read drawing, in the same order — `{ kind, d: { n, p, t?, c? } | null, why? }`;
 * `scales` — which scales were found (`price`, `time`, `timeGuess`, `yearGuess`, `log`,
 * `logSure` — the scale of prices is known, not guessed; `session` — the kind of the grid of
 * bars the time is counted on, '' — the chart's own (shotGrid); `timeApprox` — the time is
 * approximate). `session` (option) — the trading hours of the screenshot's symbol (markup-sessions.js).
 * `bars` (`{ timestamp, high, low }`, instead of `times`) — the year of the axis is checked
 * against them (pickYear); `now` — today.
 * `why` — 'price' (no price scale), 'time' (no time scale), 'far' (far off the
 * prices of the screenshot). `times` — bar times of the symbol (ascending),
 * `stepMs` — one bar.
 */
export function toDrawings(res, { times = [], bars = null, stepMs = 86_400_000, tzOffsetMin = 0, now = Date.now(), session = null } = {}) {
  const price = fitPrice(res?.priceTicks, res?.scale);
  // With the bars of the chart the year of the axis is checked against them (pickYear)
  if (Array.isArray(bars) && bars.length) times = bars.map((b) => b.timestamp);
  const year = Array.isArray(bars) && bars.length ? pickYear(res, { bars, stepMs, tzOffsetMin, now, price }) : { shift: null, doubt: false };
  const chartTime = fitTime(res?.timeTicks, times, stepMs, tzOffsetMin, fin(res?.candleStep) ? res.candleStep : 0, fin(res?.lastCandleX) ? res.lastCandleX : 0, { shift: year.shift });
  const grid = shotGrid(res, chartTime, { times, stepMs, tzOffsetMin, shift: year.shift, session: normSession(session) });
  const time = grid.time;
  const h = fin(res?.height) ? res.height : 1000;
  // Prices on the screenshot: from the top edge to the bottom edge
  const top = price?.at(0);
  const bottom = price?.at(h);
  const span = price ? Math.abs(top - bottom) : 0;
  const lo = price ? Math.min(top, bottom) - span : 0;
  const hi = price ? Math.max(top, bottom) + span : 0;
  const out = [];
  for (const r of Array.isArray(res?.drawings) ? res.drawings : []) {
    const kind = r?.kind;
    const n = KIND_TOOL[kind];
    if (!n) continue;
    if (!price) {
      out.push({ kind, d: null, why: 'price' });
      continue;
    }
    if (NEEDS_TIME.has(kind) && !time) {
      out.push({ kind, d: null, why: 'time' });
      continue;
    }
    // A point outside the window of the bars: the time scale is wrong there
    const src = orientFib(kind, r.points || [], r.levels);
    if (NEEDS_TIME.has(kind) && src.some((p) => !time.inside(p.x))) {
      out.push({ kind, d: null, why: 'time' });
      continue;
    }
    const pts = src.map((p) => [time && time.inside(p.x) ? time.at(p.x) : null, price.at(p.y)]);
    // A horizontal level with its price written next to it: the written price,
    // when it is near the one the pixels give (a label of another line is not)
    if ((kind === 'hline' || kind === 'hray') && fin(r.price) && span > 0 && Math.abs(r.price - pts[0][1]) < span * 0.04) pts[0][1] = r.price;
    if (kind === 'hray') pts.push([pts[0][0] === null ? null : pts[0][0] + stepMs * 10, pts[0][1]]);
    if (kind === 'vline') pts[0][1] = price.at(h / 2);
    if (pts.some(([, v]) => !fin(v) || v < lo || v > hi)) {
      out.push({ kind, d: null, why: 'far' });
      continue;
    }
    const d = { n, p: pts.map(([t, v]) => [t, Number(v.toPrecision(8))]) };
    if (kind === 'text' && r.text) d.t = String(r.text).slice(0, 200);
    // A Fibonacci channel ends on the screenshot where it was drawn: as it is, not extended to the right
    if (kind === 'fibchannel') d.t = 'r=0';
    // A Fibonacci channel is painted level by level in the colors of the theme: the color read is of one of its lines
    if (typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) && kind !== 'fibchannel') d.c = r.color;
    out.push({ kind, d });
  }
  return { items: out, scales: { price: Boolean(price), time: Boolean(time), timeGuess: Boolean(time?.guess), yearGuess: Boolean(time && year.doubt), log: Boolean(price?.log), logSure: Boolean(price?.sure), session: grid.kind, timeApprox: Boolean(time && !time.guess && grid.approx) } };
}
