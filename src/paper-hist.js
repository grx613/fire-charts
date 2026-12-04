// Fire Charts — the paper account on history in the state (features/paper.js,
// paper-sim.js): its limits and its normalizer. A small file of its own: the
// stand-in of the lazy paper module (lazy.js) checks the slice with it before
// the module and its engine are loaded.

export const SIM_RULES = Object.freeze({ orders: 50, positions: 50, events: 20000, results: 20, steps: 200, qtyMax: 1e9, startMin: 1000, startMax: 1e9, feeMax: 1 });

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const pos0 = (v) => fin(v) && v > 0;
const CCY_RE = /^[A-Z]{3,4}$/;

/**
 * One stored result of a session: { a, b, f, t, n, w, c, y? } — start and end
 * moment, money from and to, trades, wins, commission and the currency of the
 * account then (`y`; results of every currency stay in one list).
 */
function normResult(r) {
  if (!r || typeof r !== 'object') return null;
  const out = { a: r.a, b: r.b, f: r.f, t: r.t, n: r.n, w: r.w, c: r.c };
  if (!fin(out.a) || !fin(out.b) || !pos0(out.f) || !fin(out.t) || out.t < 0) return null;
  if (!Number.isInteger(out.n) || out.n < 0 || !Number.isInteger(out.w) || out.w < 0 || out.w > out.n || !fin(out.c) || out.c < 0) return null;
  if (typeof r.y === 'string' && CCY_RE.test(r.y)) out.y = r.y;
  return out;
}

/**
 * The history account in the module's slice: { ccy, start, fee, cash, res } —
 * the currency, the starting amount, the commission in percent, the money it
 * has now (the end of the last session) and up to 20 results of sessions of
 * any currency, newest first. Anything else — undefined.
 */
export function normHist(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const { ccy, start, fee, cash } = raw;
  if (typeof ccy !== 'string' || !CCY_RE.test(ccy)) return undefined;
  if (!(fin(start) && start >= SIM_RULES.startMin && start <= SIM_RULES.startMax)) return undefined;
  if (!(fin(fee) && fee >= 0 && fee <= SIM_RULES.feeMax)) return undefined;
  if (!(fin(cash) && cash >= 0 && cash <= SIM_RULES.startMax * 1000)) return undefined;
  const res = (Array.isArray(raw.res) ? raw.res : []).map(normResult).filter(Boolean).slice(0, SIM_RULES.results);
  return { ccy, start, fee, cash, res };
}
