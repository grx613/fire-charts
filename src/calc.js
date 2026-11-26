// Fire Charts — pure calculations: candle parsing, extra indicators on top of
// the engine's built-in ones, Heikin Ashi, the state object (tabs, drawings),
// CSV export and bottom-bar ranges. No DOM and no chart engine here, so the
// same file runs in Node tests.

// ---------------------------------------------------------------- candles
// toBars() accepts rows [time, open, high, low, close, volume?] where time is
// 'YYYY-MM-DD' (daily and longer) or unix seconds (intraday) and returns the
// bar objects the library works with: { timestamp (ms), open, high, low, close, volume? }
// (test/unit/trading-calc.test.mjs).

export const tsOf = (t) => (typeof t === 'number' ? t * 1000 : Date.parse(`${String(t).slice(0, 10)}T00:00:00Z`));
export function toBars(candles) {
  const out = [];
  for (const c of candles || []) {
    if (!Array.isArray(c) || c.length < 5) continue;
    const timestamp = tsOf(c[0]);
    const [open, high, low, close] = [Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4])];
    if (!Number.isFinite(timestamp) || ![open, high, low, close].every(Number.isFinite)) continue;
    const bar = { timestamp, open, high, low, close };
    const v = Number(c[5]);
    if (Number.isFinite(v)) bar.volume = v;
    if (out.length && timestamp <= out[out.length - 1].timestamp) continue;
    out.push(bar);
  }
  return out;
}
// What to pass as `before` to get candles older than this one, in the same time format
export const beforeOf = (timestamp, daily) => (daily ? new Date(timestamp).toISOString().slice(0, 10) : String(Math.round(timestamp / 1000)));

const PERIODS = {
  '1min': ['minute', 1], '5min': ['minute', 5], '10min': ['minute', 10], '15min': ['minute', 15], '30min': ['minute', 30],
  '1h': ['hour', 1], '4h': ['hour', 4], '1d': ['day', 1], '1w': ['week', 1], '1mo': ['month', 1],
};
export const periodOf = (tf) => {
  const p = PERIODS[tf] || PERIODS['1d'];
  return { type: p[0], span: p[1] };
};
export const isDaily = (tf) => tf === '1d' || tf === '1w' || tf === '1mo';
export const INTERVALS = Object.keys(PERIODS);

// Price decimals by the last price
export function precisionOf(price) {
  const a = Math.abs(Number(price));
  if (!Number.isFinite(a) || a === 0) return 2;
  return a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : a >= 0.0001 ? 6 : 8;
}

// Heikin Ashi: close is the average of the four prices, open is the middle of the previous HA body
export function heikinAshi(bars) {
  const out = [];
  let pOpen = null;
  let pClose = null;
  for (const b of bars) {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = pOpen === null ? (b.open + b.close) / 2 : (pOpen + pClose) / 2;
    out.push({ ...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close) });
    pOpen = open;
    pClose = close;
  }
  return out;
}

// ---------------------------------------------------------------- series helpers
const sma = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) {
      sum = 0;
      cnt = 0;
      continue;
    }
    sum += v;
    cnt++;
    if (cnt > n) {
      sum -= vals[i - n];
      cnt = n;
    }
    if (cnt === n) out[i] = sum / n;
  }
  return out;
};
const ema = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) continue;
    if (prev === null) {
      sum += v;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
};
const rma = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  let prev = null;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) continue;
    if (prev === null) {
      sum += v;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = (prev * (n - 1) + v) / n;
      out[i] = prev;
    }
  }
  return out;
};
const wma = (vals, n) => {
  const out = new Array(vals.length).fill(null);
  const den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < vals.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = vals[i - j];
      if (v === null || v === undefined) {
        ok = false;
        break;
      }
      s += v * (n - j);
    }
    if (ok) out[i] = s / den;
  }
  return out;
};
const highest = (vals, n) => vals.map((_, i) => (i < n - 1 ? null : Math.max(...vals.slice(i - n + 1, i + 1))));
const lowest = (vals, n) => vals.map((_, i) => (i < n - 1 ? null : Math.min(...vals.slice(i - n + 1, i + 1))));
const stdev = (vals, n) => {
  const m = sma(vals, n);
  return vals.map((_, i) => {
    if (m[i] === null) return null;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (vals[j] - m[i]) ** 2;
    return Math.sqrt(s / n);
  });
};
const trueRange = (bars) => bars.map((b, i) => (i ? Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)) : b.high - b.low));
const closes = (bars) => bars.map((b) => b.close);
const typical = (bars) => bars.map((b) => (b.high + b.low + b.close) / 3);
const rsiOf = (vals, n) => {
  const up = [null];
  const dn = [null];
  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  }
  const au = rma(up, n);
  const ad = rma(dn, n);
  return vals.map((_, i) => (au[i] === null || ad[i] === null ? null : ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i])));
};
export const series = { sma, ema, rma, wma, highest, lowest, stdev, trueRange, rsi: rsiOf };

// BIAS, BRAR, CCI, DMI, CR, PSY, DMA, TRIX, OBV, VR, WR, MTM, EMV, ROC, PVT,
// ---------------------------------------------------------------- extra indicators
// Each entry: name (engine id), main (drawn over price), params (defaults),
// lines ([key, legend title]), calc(bars, params) → array of { key: value }
// per bar (a missing key means “no value yet”). Formulas are the common
// textbook ones and are checked against hand calculations in the tests.
const rows = (len, cols) => Array.from({ length: len }, (_, i) => {
  const o = {};
  for (const [k, arr] of Object.entries(cols)) if (arr[i] !== null && arr[i] !== undefined && Number.isFinite(arr[i])) o[k] = arr[i];
  return o;
});
export const EXTRA_INDICATORS = [
  {
    name: 'WMA', main: true, params: [20], lines: [['wma', 'WMA']],
    calc: (bars, [n]) => rows(bars.length, { wma: wma(closes(bars), n) }),
  },
  {
    name: 'HMA', main: true, params: [20], lines: [['hma', 'HMA']],
    calc: (bars, [n]) => {
      const c = closes(bars);
      const half = wma(c, Math.max(1, Math.floor(n / 2)));
      const full = wma(c, n);
      const diff = c.map((_, i) => (half[i] === null || full[i] === null ? null : 2 * half[i] - full[i]));
      return rows(bars.length, { hma: wma(diff, Math.max(1, Math.round(Math.sqrt(n)))) });
    },
  },
  {
    name: 'VWMA', main: true, params: [20], lines: [['vwma', 'VWMA']],
    calc: (bars, [n]) => {
      const pv = sma(bars.map((b) => b.close * (b.volume || 0)), n);
      const v = sma(bars.map((b) => b.volume || 0), n);
      return rows(bars.length, { vwma: pv.map((x, i) => (x === null || !v[i] ? null : x / v[i])) });
    },
  },
  {
    name: 'DEMA', main: true, params: [20], lines: [['dema', 'DEMA']],
    calc: (bars, [n]) => {
      const e1 = ema(closes(bars), n);
      const e2 = ema(e1, n);
      return rows(bars.length, { dema: e1.map((x, i) => (x === null || e2[i] === null ? null : 2 * x - e2[i])) });
    },
  },
  {
    name: 'TEMA', main: true, params: [20], lines: [['tema', 'TEMA']],
    calc: (bars, [n]) => {
      const e1 = ema(closes(bars), n);
      const e2 = ema(e1, n);
      const e3 = ema(e2, n);
      return rows(bars.length, { tema: e1.map((x, i) => (x === null || e2[i] === null || e3[i] === null ? null : 3 * x - 3 * e2[i] + e3[i])) });
    },
  },
  {
    name: 'VWAP', main: true, params: [], lines: [['vwap', 'VWAP']],
    calc: (bars) => {
      const out = [];
      let day = null;
      let pv = 0;
      let vol = 0;
      const intraday = bars.length > 1 && bars[1].timestamp - bars[0].timestamp < 20 * 3600_000;
      for (const b of bars) {
        const d = intraday ? Math.floor(b.timestamp / 86400_000) : 0;
        if (d !== day) {
          day = d;
          pv = 0;
          vol = 0;
        }
        const v = b.volume || 0;
        pv += ((b.high + b.low + b.close) / 3) * v;
        vol += v;
        out.push(vol ? pv / vol : null);
      }
      return rows(bars.length, { vwap: out });
    },
  },
  {
    name: 'DC', main: true, params: [20], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    calc: (bars, [n]) => {
      const up = highest(bars.map((b) => b.high), n);
      const dn = lowest(bars.map((b) => b.low), n);
      return rows(bars.length, { up, dn, mid: up.map((x, i) => (x === null ? null : (x + dn[i]) / 2)) });
    },
  },
  {
    name: 'KC', main: true, params: [20, 2], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    calc: (bars, [n, k]) => {
      const mid = ema(closes(bars), n);
      const atr = rma(trueRange(bars), n);
      return rows(bars.length, { mid, up: mid.map((x, i) => (x === null || atr[i] === null ? null : x + k * atr[i])), dn: mid.map((x, i) => (x === null || atr[i] === null ? null : x - k * atr[i])) });
    },
  },
  {
    name: 'ENV', main: true, params: [20, 2.5], lines: [['up', 'UP'], ['mid', 'MID'], ['dn', 'DN']],
    calc: (bars, [n, p]) => {
      const mid = sma(closes(bars), n);
      return rows(bars.length, { mid, up: mid.map((x) => (x === null ? null : x * (1 + p / 100))), dn: mid.map((x) => (x === null ? null : x * (1 - p / 100))) });
    },
  },
  {
    name: 'ICHIMOKU', main: true, params: [9, 26, 52], lines: [['tenkan', 'Tenkan'], ['kijun', 'Kijun'], ['spanA', 'Span A'], ['spanB', 'Span B']],
    calc: (bars, [a, b, c]) => {
      const hi = bars.map((x) => x.high);
      const lo = bars.map((x) => x.low);
      const mid = (n) => {
        const h = highest(hi, n);
        const l = lowest(lo, n);
        return h.map((x, i) => (x === null ? null : (x + l[i]) / 2));
      };
      const tenkan = mid(a);
      const kijun = mid(b);
      return rows(bars.length, { tenkan, kijun, spanA: tenkan.map((x, i) => (x === null || kijun[i] === null ? null : (x + kijun[i]) / 2)), spanB: mid(c) });
    },
  },
  {
    name: 'SUPERTREND', main: true, params: [10, 3], lines: [['st', 'ST']],
    calc: (bars, [n, k]) => {
      const atr = rma(trueRange(bars), n);
      const st = new Array(bars.length).fill(null);
      let up = null;
      let dn = null;
      let dir = 1;
      for (let i = 0; i < bars.length; i++) {
        if (atr[i] === null) continue;
        const mid = (bars[i].high + bars[i].low) / 2;
        const bu = mid + k * atr[i];
        const bd = mid - k * atr[i];
        const pc = i ? bars[i - 1].close : bars[i].close;
        up = up === null || bu < up || pc > up ? bu : up;
        dn = dn === null || bd > dn || pc < dn ? bd : dn;
        if (bars[i].close > up) dir = 1;
        else if (bars[i].close < dn) dir = -1;
        st[i] = dir > 0 ? dn : up;
      }
      return rows(bars.length, { st });
    },
  },
  {
    name: 'ATR', main: false, params: [14], lines: [['atr', 'ATR']],
    calc: (bars, [n]) => rows(bars.length, { atr: rma(trueRange(bars), n) }),
  },
  {
    name: 'STOCH', main: false, params: [14, 3, 3], lines: [['k', '%K'], ['d', '%D']],
    calc: (bars, [n, sk, sd]) => {
      const hi = highest(bars.map((b) => b.high), n);
      const lo = lowest(bars.map((b) => b.low), n);
      const raw = bars.map((b, i) => (hi[i] === null ? null : hi[i] === lo[i] ? 50 : ((b.close - lo[i]) / (hi[i] - lo[i])) * 100));
      const k = sma(raw, sk);
      return rows(bars.length, { k, d: sma(k, sd) });
    },
  },
  {
    name: 'STOCHRSI', main: false, params: [14, 14, 3, 3], lines: [['k', '%K'], ['d', '%D']],
    calc: (bars, [rn, n, sk, sd]) => {
      const r = rsiOf(closes(bars), rn);
      const raw = r.map((x, i) => {
        if (x === null || i < n - 1) return null;
        const win = r.slice(i - n + 1, i + 1);
        if (win.some((y) => y === null)) return null;
        const hi = Math.max(...win);
        const lo = Math.min(...win);
        return hi === lo ? 50 : ((x - lo) / (hi - lo)) * 100;
      });
      const k = sma(raw, sk);
      return rows(bars.length, { k, d: sma(k, sd) });
    },
  },
  {
    name: 'MFI', main: false, params: [14], lines: [['mfi', 'MFI']],
    calc: (bars, [n]) => {
      const tp = typical(bars);
      const mfi = bars.map((_, i) => {
        if (i < n) return null;
        let pos = 0;
        let neg = 0;
        for (let j = i - n + 1; j <= i; j++) {
          const flow = tp[j] * (bars[j].volume || 0);
          if (tp[j] > tp[j - 1]) pos += flow;
          else if (tp[j] < tp[j - 1]) neg += flow;
        }
        return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
      });
      return rows(bars.length, { mfi });
    },
  },
  {
    name: 'CMF', main: false, params: [20], lines: [['cmf', 'CMF']],
    calc: (bars, [n]) => {
      const mfv = bars.map((b) => (b.high === b.low ? 0 : (((b.close - b.low) - (b.high - b.close)) / (b.high - b.low)) * (b.volume || 0)));
      const a = sma(mfv, n);
      const v = sma(bars.map((b) => b.volume || 0), n);
      return rows(bars.length, { cmf: a.map((x, i) => (x === null || !v[i] ? null : x / v[i])) });
    },
  },
  {
    name: 'STDDEV', main: false, params: [20], lines: [['sd', 'SD']],
    calc: (bars, [n]) => rows(bars.length, { sd: stdev(closes(bars), n) }),
  },
  {
    name: 'HV', main: false, params: [20, 252], lines: [['hv', 'HV']],
    calc: (bars, [n, year]) => {
      const r = bars.map((b, i) => (i && bars[i - 1].close > 0 && b.close > 0 ? Math.log(b.close / bars[i - 1].close) : null));
      const sd = r.map((_, i) => {
        if (i < n) return null;
        const win = r.slice(i - n + 1, i + 1);
        if (win.some((x) => x === null)) return null;
        const m = win.reduce((a, x) => a + x, 0) / n;
        return Math.sqrt(win.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1));
      });
      return rows(bars.length, { hv: sd.map((x) => (x === null ? null : x * Math.sqrt(year) * 100)) });
    },
  },
];

// ---------------------------------------------------------------- state
// Tabs, charts, drawings and drawing options live in one object. Everything
// read from storage or from the network goes through normState(): unknown
// and malformed parts are dropped, sizes are capped by LIMITS.
export const STATE_KEY = 'fire-charts-state';
export const LIMITS = { tabs: 40, cells: 4, inds: 40, drawRefs: 300, drawPer: 400, text: 200, name: 40 };
export const LAYOUTS = { 1: 1, '2h': 2, '2v': 2, 4: 4 };
export const CHART_TYPES = ['candle', 'hollow', 'bars', 'line', 'area', 'heikin'];
export const SCALES = ['normal', 'log', 'percent'];
// A symbol reference is an opaque id of the datafeed: 'BTCUSDT', 'NASDAQ:AAPL', 'RU:SBER'
const REF_OK = /^[A-Za-z0-9^][A-Za-z0-9.:\-_^=/]{0,59}$/;
export const okRef = (ref) => typeof ref === 'string' && REF_OK.test(ref);
const TF_OK = Object.keys(PERIODS);
const IND_OK = /^[A-Z][A-Z0-9_]{0,15}$/;
const DRAW_OK = /^[a-zA-Z][a-zA-Z0-9]{1,30}$/;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
let seq = 0;
export const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export function normCell(raw, fallbackRef) {
  const ref = REF_OK.test(String(raw?.ref || '')) ? raw.ref : fallbackRef;
  if (!ref) return null;
  const inds = [];
  for (const x of Array.isArray(raw?.inds) ? raw.inds : []) {
    if (!x || !IND_OK.test(String(x.n || '')) || inds.length >= LIMITS.inds) continue;
    const p = Array.isArray(x.p) ? x.p.map(num).filter((v) => v !== null).slice(0, 8) : [];
    inds.push({ n: x.n, p, main: Boolean(x.main) });
  }
  return {
    ref,
    tf: TF_OK.includes(raw?.tf) ? raw.tf : '1d',
    type: CHART_TYPES.includes(raw?.type) ? raw.type : 'candle',
    scale: SCALES.includes(raw?.scale) ? raw.scale : 'normal',
    inds,
  };
}
export function normDrawing(raw) {
  if (!raw || !DRAW_OK.test(String(raw.n || ''))) return null;
  const p = [];
  for (const pt of Array.isArray(raw.p) ? raw.p.slice(0, 600) : []) {
    const ts = num(pt?.[0]);
    const v = num(pt?.[1]);
    if (ts === null && v === null) continue;
    p.push([ts, v]);
  }
  if (!p.length) return null;
  const d = { n: raw.n, p };
  if (typeof raw.t === 'string' && raw.t) d.t = raw.t.slice(0, LIMITS.text);
  if (typeof raw.c === 'string' && /^#[0-9a-f]{6}$/i.test(raw.c)) d.c = raw.c;
  if (raw.lock) d.lock = 1;
  return d;
}
export function normState(raw, defaults = ['US:AAPL']) {
  const st = { v: 1, at: num(raw?.at) || 0, tabs: [], cur: '', draw: {}, opts: { magnet: 0, keep: false, hide: false, lock: false } };
  const ids = new Set();
  for (const t of Array.isArray(raw?.tabs) ? raw.tabs : []) {
    if (st.tabs.length >= LIMITS.tabs) break;
    const layout = Object.hasOwn(LAYOUTS, String(t?.layout)) ? String(t.layout) : '1';
    const cells = (Array.isArray(t?.cells) ? t.cells : []).map((c) => normCell(c)).filter(Boolean).slice(0, LAYOUTS[layout]);
    if (!cells.length) continue;
    while (cells.length < LAYOUTS[layout]) cells.push({ ...cells[cells.length - 1], inds: cells[cells.length - 1].inds.map((x) => ({ ...x, p: x.p.slice() })) });
    let id = typeof t.id === 'string' && /^[a-z0-9]{1,24}$/.test(t.id) && !ids.has(t.id) ? t.id : newId();
    while (ids.has(id)) id = newId();
    ids.add(id);
    const tab = { id, layout, cells, on: Math.min(cells.length - 1, Math.max(0, Math.floor(num(t.on) || 0))) };
    if (typeof t.name === 'string' && t.name.trim()) tab.name = t.name.trim().slice(0, LIMITS.name);
    st.tabs.push(tab);
  }
  if (!st.tabs.length) {
    for (const ref of defaults.filter((r) => REF_OK.test(r)).slice(0, 3)) st.tabs.push({ id: newId(), layout: '1', cells: [normCell({ ref, inds: [{ n: 'VOL', p: [], main: false }] })], on: 0 });
  }
  st.cur = st.tabs.some((t) => t.id === raw?.cur) ? raw.cur : st.tabs[0]?.id || '';
  let refs = 0;
  for (const [ref, list] of Object.entries(raw?.draw && typeof raw.draw === 'object' ? raw.draw : {})) {
    if (!REF_OK.test(ref) || !Array.isArray(list) || refs >= LIMITS.drawRefs) continue;
    const ok = list.map(normDrawing).filter(Boolean).slice(0, LIMITS.drawPer);
    if (ok.length) {
      st.draw[ref] = ok;
      refs++;
    }
  }
  const o = raw?.opts || {};
  st.opts = { magnet: [0, 1, 2].includes(o.magnet) ? o.magnet : 0, keep: Boolean(o.keep), hide: Boolean(o.hide), lock: Boolean(o.lock) };
  return st;
}

// ---------------------------------------------------------------- export and ranges
export function toCsv(bars, daily) {
  const head = 'time,open,high,low,close,volume';
  const line = (b) => `${daily ? new Date(b.timestamp).toISOString().slice(0, 10) : new Date(b.timestamp).toISOString()},${b.open},${b.high},${b.low},${b.close},${b.volume ?? ''}`;
  return [head, ...bars.map(line)].join('\n');
}

export const RANGES = [
  { key: '1d', ms: 86400_000, tf: '5min' },
  { key: '5d', ms: 5 * 86400_000, tf: '15min' },
  { key: '1m', ms: 31 * 86400_000, tf: '1h' },
  { key: '3m', ms: 92 * 86400_000, tf: '1d' },
  { key: '6m', ms: 183 * 86400_000, tf: '1d' },
  { key: 'ytd', ms: 0, tf: '1d' },
  { key: '1y', ms: 366 * 86400_000, tf: '1d' },
  { key: '5y', ms: 5 * 366 * 86400_000, tf: '1w' },
  { key: 'all', ms: -1, tf: '1mo' },
];
export function rangeStart(bars, key, now = Date.now()) {
  const r = RANGES.find((x) => x.key === key);
  if (!r || !bars.length || r.ms < 0) return 0;
  const last = bars[bars.length - 1].timestamp;
  const from = r.key === 'ytd' ? Date.UTC(new Date(now).getUTCFullYear(), 0, 1) : last - r.ms;
  let i = bars.findIndex((b) => b.timestamp >= from);
  if (i < 0) i = bars.length - 1;
  return i;
}
