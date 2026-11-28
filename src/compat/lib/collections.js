// Fire Charts — Pine Script compatible mode: array.* and map.*. An array is
// a PArray, a map — a PMap (values.js); each is capped by LIMITS.items and
// every pass over the elements is paid from the work budget.
// docs/COMPAT.md, "Built-ins".
import { def } from '../registry.js';
import { fail } from '../errors.js';
import { PArray, PMap, num, int, isNa, truthy, checkSize, spend, textOf } from '../values.js';

const arr = (id, node) => {
  if (id instanceof PArray) return id.a;
  throw fail('E_NA_OBJECT', node);
};
// Negative positions count from the end (version 6)
const place = (a, i, node, extra = 0) => {
  let k = int(i);
  if (k < 0) k += a.length;
  if (!(k >= 0 && k < a.length + extra)) throw fail('E_INDEX', node, { index: int(i), size: a.length });
  return k;
};
const blankOf = (type) => (type === 'bool' ? false : NaN);
const make = (type) => (rt, st, [size, initial], node) => {
  const n = size === undefined || int(size) !== int(size) ? 0 : int(size);
  if (!(n >= 0)) throw fail('E_INDEX', node, { index: n, size: 0 });
  checkSize(n, node);
  spend(rt, n, node);
  return new PArray(type, new Array(n).fill(initial === undefined ? blankOf(type) : initial));
};
def('array.new', 'size?, initial_value?', (rt, st, a, node) => make(node.generic?.[0]?.name || 'float')(rt, st, a, node));
for (const t of ['float', 'int', 'bool', 'string', 'color', 'line', 'label', 'box', 'table', 'linefill']) def(`array.new_${t}`, 'size?, initial_value?', make(t));
// The kind of the elements — of the first one; numbers are int when every argument is a whole number by its
// form (array.from(1, 2, 3), array.from(bar_index, n)): such an array prints without a fraction
def('array.from', '...values', (rt, st, list, node) => {
  const items = list.filter((x) => x !== undefined);
  checkSize(items.length, node);
  return new PArray(typeof items[0] === 'string' ? 'string' : typeof items[0] === 'boolean' ? 'bool' : node.ints ? 'int' : 'float', items);
}, {
  hook: (cc, node, args, sc) => {
    node.ints = args.length > 0 && args.every((a) => a && cc.intOf(a, sc));
  },
});
def('array.copy', 'id', (rt, st, [id], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  return new PArray(id.type, a.slice());
});
def('array.size', 'id', (rt, st, [id], node) => arr(id, node).length);
// An index na gives na, as in the language (a color from a palette by a percentile that is na on the first bars)
def('array.get', 'id, index', (rt, st, [id, i], node) => {
  const a = arr(id, node);
  if (isNa(i)) return NaN;
  return a[place(a, i, node)];
});
def('array.set', 'id, index, value', (rt, st, [id, i, v], node) => {
  const a = arr(id, node);
  a[place(a, i, node)] = v;
});
def('array.first', 'id', (rt, st, [id], node) => {
  const a = arr(id, node);
  if (!a.length) throw fail('E_INDEX', node, { index: 0, size: 0 });
  return a[0];
});
def('array.last', 'id', (rt, st, [id], node) => {
  const a = arr(id, node);
  if (!a.length) throw fail('E_INDEX', node, { index: -1, size: 0 });
  return a[a.length - 1];
});
def('array.push', 'id, value', (rt, st, [id, v], node) => {
  const a = arr(id, node);
  checkSize(a.length + 1, node);
  a.push(v);
});
def('array.unshift', 'id, value', (rt, st, [id, v], node) => {
  const a = arr(id, node);
  checkSize(a.length + 1, node);
  spend(rt, a.length, node);
  a.unshift(v);
});
def('array.insert', 'id, index, value', (rt, st, [id, i, v], node) => {
  const a = arr(id, node);
  checkSize(a.length + 1, node);
  spend(rt, a.length, node);
  a.splice(place(a, i, node, 1), 0, v);
});
def('array.pop', 'id', (rt, st, [id], node) => {
  const a = arr(id, node);
  if (!a.length) throw fail('E_INDEX', node, { index: -1, size: 0 });
  return a.pop();
});
def('array.shift', 'id', (rt, st, [id], node) => {
  const a = arr(id, node);
  if (!a.length) throw fail('E_INDEX', node, { index: 0, size: 0 });
  spend(rt, a.length, node);
  return a.shift();
});
def('array.remove', 'id, index', (rt, st, [id, i], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  return a.splice(place(a, i, node), 1)[0];
});
def('array.clear', 'id', (rt, st, [id], node) => {
  arr(id, node).length = 0;
});
def('array.reverse', 'id', (rt, st, [id], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  a.reverse();
});
def('array.fill', 'id, value, index_from?, index_to?', (rt, st, [id, v, from, to], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  a.fill(v, from === undefined ? 0 : Math.max(0, int(from)), to === undefined ? a.length : Math.min(a.length, int(to)));
});
def('array.slice', 'id, index_from, index_to', (rt, st, [id, from, to], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  return new PArray(id.type, a.slice(Math.max(0, int(from)), Math.min(a.length, int(to))));
});
def('array.concat', 'id1, id2', (rt, st, [x, y], node) => {
  const a = arr(x, node);
  const b = arr(y, node);
  checkSize(a.length + b.length, node);
  spend(rt, b.length, node);
  for (const v of b) a.push(v);
  return x;
});
def('array.join', 'id, separator?', (rt, st, [id, sep], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  return a.map((v) => textOf(v)).join(sep === undefined ? ',' : String(sep));
});
const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && a !== a && b !== b);
def('array.indexof', 'id, value', (rt, st, [id, v], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  const k = a.findIndex((x) => same(x, v));
  return k;
});
def('array.lastindexof', 'id, value', (rt, st, [id, v], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  for (let k = a.length - 1; k >= 0; k--) if (same(a[k], v)) return k;
  return -1;
});
def('array.includes', 'id, value', (rt, st, [id, v], node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  return a.some((x) => same(x, v));
});
def('array.every', 'id', (rt, st, [id], node) => arr(id, node).every(truthy));
def('array.some', 'id', (rt, st, [id], node) => arr(id, node).some(truthy));
// Numbers of an array, na skipped
const nums = (rt, id, node) => {
  const a = arr(id, node);
  spend(rt, a.length, node);
  const out = [];
  for (const v of a) {
    const x = num(v);
    if (x === x) out.push(x);
  }
  return out;
};
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const variance = (xs, biased) => {
  if (!xs.length) return NaN;
  const m = sum(xs) / xs.length;
  const s = xs.reduce((t, x) => t + (x - m) * (x - m), 0);
  return biased ? s / xs.length : xs.length > 1 ? s / (xs.length - 1) : NaN;
};
def('array.sum', 'id', (rt, st, [id], node) => {
  const xs = nums(rt, id, node);
  return xs.length ? sum(xs) : NaN;
});
def('array.avg', 'id', (rt, st, [id], node) => {
  const xs = nums(rt, id, node);
  return xs.length ? sum(xs) / xs.length : NaN;
});
// Numbers in order: a typed array sorts natively, without a call of a comparison per pair
const sorted = (xs) => Float64Array.from(xs).sort();
// The greatest (the least) — one pass; the nth one — in order
const nth = (up) => (rt, st, [id, n], node) => {
  const xs = nums(rt, id, node);
  const k = n === undefined ? 0 : int(n);
  if (!(k >= 0 && k < xs.length)) return NaN;
  if (k === 0) {
    let best = xs[0];
    for (let i = 1; i < xs.length; i++) if (up ? xs[i] > best : xs[i] < best) best = xs[i];
    return best;
  }
  const s = sorted(xs);
  return up ? s[s.length - 1 - k] : s[k];
};
def('array.max', 'id, nth?', nth(true));
def('array.min', 'id, nth?', nth(false));
def('array.range', 'id', (rt, st, [id], node) => {
  const xs = nums(rt, id, node);
  return xs.length ? Math.max(...xs) - Math.min(...xs) : NaN;
});
def('array.median', 'id', (rt, st, [id], node) => {
  const xs = sorted(nums(rt, id, node));
  const n = xs.length;
  return n ? (n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2) : NaN;
});
def('array.mode', 'id', (rt, st, [id], node) => {
  const xs = sorted(nums(rt, id, node));
  let best = NaN;
  let most = 0;
  for (let i = 0; i < xs.length; ) {
    let j = i;
    while (j < xs.length && xs[j] === xs[i]) j++;
    if (j - i > most) [best, most] = [xs[i], j - i];
    i = j;
  }
  return best;
});
def('array.stdev', 'id, biased?', (rt, st, [id, b], node) => Math.sqrt(variance(nums(rt, id, node), b === undefined || truthy(b))));
def('array.variance', 'id, biased?', (rt, st, [id, b], node) => variance(nums(rt, id, node), b === undefined || truthy(b)));
def('array.covariance', 'id1, id2, biased?', (rt, st, [x, y, b], node) => {
  const a = arr(x, node).map(num);
  const c = arr(y, node).map(num);
  const n = Math.min(a.length, c.length);
  if (!n) return NaN;
  const ma = sum(a.slice(0, n)) / n;
  const mc = sum(c.slice(0, n)) / n;
  let s = 0;
  for (let k = 0; k < n; k++) s += (a[k] - ma) * (c[k] - mc);
  return b === undefined || truthy(b) ? s / n : n > 1 ? s / (n - 1) : NaN;
});
def('array.abs', 'id', (rt, st, [id], node) => new PArray(id?.type, arr(id, node).map((v) => Math.abs(num(v)))));
def('array.standardize', 'id', (rt, st, [id], node) => {
  const xs = arr(id, node).map(num);
  const m = sum(xs) / xs.length;
  const sd = Math.sqrt(variance(xs, true));
  return new PArray('float', xs.map((x) => (sd ? (x - m) / sd : 0)));
});
def('array.percentrank', 'id, index', (rt, st, [id, i], node) => {
  const a = arr(id, node);
  const v = num(a[place(a, i, node)]);
  const xs = nums(rt, id, node);
  return xs.length > 1 ? ((xs.filter((x) => x <= v).length - 1) / (xs.length - 1)) * 100 : NaN;
});
def('array.percentile_nearest_rank', 'id, percentage', (rt, st, [id, p], node) => {
  const xs = sorted(nums(rt, id, node));
  if (!xs.length) return NaN;
  const r = Math.ceil((num(p) / 100) * xs.length);
  return xs[Math.max(0, Math.min(xs.length - 1, r - 1))];
});
def('array.percentile_linear_interpolation', 'id, percentage', (rt, st, [id, p], node) => {
  const xs = sorted(nums(rt, id, node));
  if (!xs.length) return NaN;
  const pos = (num(p) / 100) * (xs.length - 1);
  const lo = Math.max(0, Math.floor(pos));
  const hi = Math.min(xs.length - 1, lo + 1);
  return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
});
const compare = (a, b) => (typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b)) : num(a) - num(b));
def('array.sort', 'id, order?', (rt, st, [id, order], node) => {
  const a = arr(id, node);
  spend(rt, a.length * 8, node);
  const down = order === 'descending';
  a.sort((x, y) => (down ? compare(y, x) : compare(x, y)));
});
def('array.sort_indices', 'id, order?', (rt, st, [id, order], node) => {
  const a = arr(id, node);
  spend(rt, a.length * 8, node);
  const down = order === 'descending';
  const idx = a.map((_, k) => k);
  idx.sort((x, y) => (down ? compare(a[y], a[x]) : compare(a[x], a[y])));
  return new PArray('int', idx);
});
const search = (kind) => (rt, st, [id, v], node) => {
  const a = arr(id, node);
  const x = num(v);
  let lo = 0;
  let hi = a.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const m = num(a[mid]);
    if (m === x) {
      found = mid;
      if (kind === 'left') hi = mid - 1;
      else if (kind === 'right') lo = mid + 1;
      else return mid;
    } else if (m < x) lo = mid + 1;
    else hi = mid - 1;
  }
  if (found >= 0) return found;
  return kind === 'left' ? lo : kind === 'right' ? hi : -1;
};
def('array.binary_search', 'id, val', search('exact'));
def('array.binary_search_leftmost', 'id, val', search('left'));
def('array.binary_search_rightmost', 'id, val', search('right'));

// ---------------------------------------------------------------- maps
const dict = (id, node) => {
  if (id instanceof PMap) return id.m;
  throw fail('E_NA_OBJECT', node);
};
def('map.new', '', (rt, st, a, node) => new PMap(node.generic?.[0]?.name || 'string', node.generic?.[1]?.name || 'float'));
def('map.put', 'id, key, value', (rt, st, [id, k, v], node) => {
  const m = dict(id, node);
  if (isNa(k)) throw fail('E_RUNTIME', node, { text: 'A key of a map cannot be na' });
  const prev = m.has(k) ? m.get(k) : NaN;
  if (!m.has(k)) checkSize(m.size + 1, node);
  m.set(k, v);
  return prev;
});
def('map.get', 'id, key', (rt, st, [id, k], node) => {
  const m = dict(id, node);
  return m.has(k) ? m.get(k) : NaN;
});
def('map.contains', 'id, key', (rt, st, [id, k], node) => dict(id, node).has(k));
def('map.remove', 'id, key', (rt, st, [id, k], node) => {
  const m = dict(id, node);
  const prev = m.has(k) ? m.get(k) : NaN;
  m.delete(k);
  return prev;
});
def('map.size', 'id', (rt, st, [id], node) => dict(id, node).size);
def('map.clear', 'id', (rt, st, [id], node) => dict(id, node).clear());
def('map.keys', 'id', (rt, st, [id], node) => {
  const m = dict(id, node);
  spend(rt, m.size, node);
  return new PArray(id.kt, [...m.keys()]);
});
def('map.values', 'id', (rt, st, [id], node) => {
  const m = dict(id, node);
  spend(rt, m.size, node);
  return new PArray(id.vt, [...m.values()]);
});
def('map.copy', 'id', (rt, st, [id], node) => {
  const m = dict(id, node);
  spend(rt, m.size, node);
  const out = new PMap(id.kt, id.vt);
  for (const [k, v] of m) out.m.set(k, v);
  return out;
});
def('map.put_all', 'id, id2', (rt, st, [x, y], node) => {
  const m = dict(x, node);
  const other = dict(y, node);
  spend(rt, other.size, node);
  for (const [k, v] of other) {
    if (!m.has(k)) checkSize(m.size + 1, node);
    m.set(k, v);
  }
});
