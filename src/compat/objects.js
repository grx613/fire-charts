// Fire Charts — Pine Script compatible mode: the drawing objects of a run.
// label.new(), line.new() and the other constructors of the families in lib/
// (draw-lines.js: label, line, linefill, polyline) make a handle (PRef of
// values.js) with the state of the object in the values of the language, and
// put it into the pool of the run — createObjectPool() of script-output.js,
// which keeps the caps of the language: 50 objects of a kind by default, the
// max_*_count of indicator() / strategy() up to 500 (polylines up to 100), the
// oldest object of a kind goes first. After the last bar every live object
// becomes an entry of `objects` of the shared output format (docs/API.md,
// "Drawing objects") through the converter its family registered here.
// docs/COMPAT.md, "Drawing objects".
import { createObjectPool, indexOfTime } from '../script-output.js';
import { PRef } from './values.js';
import { langTimes } from './lib/time.js';

/** The kind of the output format (and of the pool) for a namespace of the language. */
export const KIND = Object.freeze({ label: 'labels', line: 'lines', box: 'boxes', polyline: 'polylines', linefill: 'linefills', table: 'tables' });
// The parameter of indicator() / strategy() for each kind, and the most the language lets a script keep
const CAP_PARAM = { labels: 'max_labels_count', lines: 'max_lines_count', boxes: 'max_boxes_count', polylines: 'max_polylines_count', linefills: 'max_lines_count' };
const CAP_MOST = { labels: 500, lines: 500, boxes: 500, polylines: 100, linefills: 500, tables: 20 };

// namespace → (state, ctx) → an entry of the output format, or null when it cannot be drawn
const CONVERTERS = new Map();
/** A family says how its objects are drawn: `toOutput(s, ctx)` gets the state of a live object and { x, ref } (see objectsOf). */
export function registerKind(space, toOutput) {
  CONVERTERS.set(space, toOutput);
}

/** Caps of the pool for the declaration's max_*_count (cc.meta.caps), each within the language's range. */
export function capsOf(caps) {
  const out = {};
  for (const [kind, param] of Object.entries(CAP_PARAM)) {
    const v = caps && caps[param];
    if (typeof v === 'number' && v === v) out[kind] = Math.max(1, Math.min(CAP_MOST[kind], Math.trunc(v)));
  }
  return out;
}
/** The pool of the run, made on the first object. */
export const poolOf = (rt) => rt.pool || (rt.pool = createObjectPool(capsOf(rt.caps)));

/** A new object: its handle, put into the pool (the oldest of its kind may go). */
export function addObject(rt, space, s, extra) {
  const pool = poolOf(rt);
  const ref = new PRef(space, 0, s);
  ref.id = pool.add(KIND[space], extra ? { ref, ...extra } : { ref });
  return ref;
}
/** Whether a handle is a live object of `space` (not deleted, not pushed out by the cap). */
export const alive = (rt, ref, space) => ref instanceof PRef && (!space || ref.space === space) && Boolean(rt.pool && rt.pool.kindOf(ref.id));
/** Deletes an object; a deleted one, or na, is left as it is. */
export function removeObject(rt, ref) {
  if (ref instanceof PRef && rt.pool) rt.pool.remove(ref.id);
}
/** The live objects of a namespace, oldest first (label.all, line.all…). */
export function liveOf(rt, space) {
  if (!rt.pool) return [];
  return rt.pool.items(KIND[space]).map((o) => o.ref);
}

/**
 * `objects` of the run's output. Positions in the values of the language become
 * bar indexes: `ctx.x(value, xloc)` — xloc.bar_index as it is, xloc.bar_time —
 * the bar of that time (fractional between bars, beyond the data by the last step).
 */
export function objectsOf(rt) {
  const out = { labels: [], lines: [], boxes: [], polylines: [], linefills: [], tables: [] };
  if (!rt.pool) return out;
  let times = null;
  const ctx = {
    rt,
    x(v, xloc) {
      if (typeof v !== 'number' || v !== v) return null;
      if (xloc !== 'bar_time') return v;
      // The times of the bars as the language sees them (a daily bar — the open of its session, lib/time.js), not their stamps
      if (!times) times = Array.from(langTimes(rt).t);
      return indexOfTime(times, v);
    },
  };
  for (const [space, kind] of Object.entries(KIND)) {
    const conv = CONVERTERS.get(space);
    if (!conv) continue;
    for (const o of rt.pool.items(kind)) {
      const entry = conv(o.ref.s, ctx, o.ref);
      if (entry) out[kind].push({ ...entry, id: o.ref.id });
    }
  }
  return out;
}
