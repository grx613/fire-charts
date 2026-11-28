// Fire Charts — Pine Script compatible mode: matrix.* (and the same names as
// methods: m.get(0, 1)). A matrix is a PMatrix (values.js): rows × columns of
// one type, row by row in one array, capped by LIMITS.items elements. Every
// pass over the elements pays from the work budget, and the cubic ones (mult,
// inv, det, eigenvalues…) pay before they start, so a large matrix stops the
// run with E_BUDGET instead of freezing the page. Names and behavior follow
// the language; the code is ours. docs/COMPAT.md, "Matrices".
import { def } from '../registry.js';
import { fail, LIMITS } from '../errors.js';
import { PArray, PMatrix, num, int, isNa, checkSize, spend } from '../values.js';

const mat = (id, node) => {
  if (id instanceof PMatrix) return id;
  throw fail('E_NA_OBJECT', node);
};
const sizeText = (m) => `${m.r}×${m.c}`;
const square = (m, name, node) => {
  if (m.r !== m.c) throw fail('E_MATRIX_SQUARE', node, { name, a: sizeText(m) });
  return m.r;
};
const fits = (ok, name, a, b, node) => {
  if (!ok) throw fail('E_MATRIX_SIZE', node, { name, a, b });
};
const blankOf = (type) => (type === 'bool' ? false : NaN);
// A position: 0 … size - 1 (extra — one more for an insertion)
const place = (i, size, node, extra = 0) => {
  const k = int(i);
  if (!(k >= 0 && k < size + extra)) throw fail('E_INDEX', node, { index: k, size });
  return k;
};
function make(rt, type, rows, cols, init, node) {
  const r = rows === undefined || isNa(rows) ? 0 : int(rows);
  const c = cols === undefined || isNa(cols) ? 0 : int(cols);
  if (!(r >= 0)) throw fail('E_INDEX', node, { index: r, size: 0 });
  if (!(c >= 0)) throw fail('E_INDEX', node, { index: c, size: 0 });
  if (r > LIMITS.items || c > LIMITS.items) throw fail('E_ITEMS', node, { max: LIMITS.items });
  checkSize(r * c, node);
  spend(rt, r * c, node);
  return new PMatrix(type, r, c, new Array(r * c).fill(init === undefined ? blankOf(type) : init));
}
const nums = (m) => m.a.map(num);
const out = (rt, rows, cols, values, node, type = 'float') => {
  checkSize(rows * cols, node);
  return new PMatrix(type, rows, cols, values);
};
const pay = (rt, units, node) => spend(rt, Math.ceil(units), node);

// ---------------------------------------------------------------- creating and reading
def('matrix.new', 'rows?, columns?, initial_value?', (rt, st, [r, c, v], node) => make(rt, node.generic?.[0]?.name || 'float', r, c, v, node));
def('matrix.get', 'id, row, column', (rt, st, [id, i, j], node) => {
  const m = mat(id, node);
  return m.a[place(i, m.r, node) * m.c + place(j, m.c, node)];
});
def('matrix.set', 'id, row, column, value', (rt, st, [id, i, j, v], node) => {
  const m = mat(id, node);
  m.a[place(i, m.r, node) * m.c + place(j, m.c, node)] = v;
});
def('matrix.rows', 'id', (rt, st, [id], node) => mat(id, node).r);
def('matrix.columns', 'id', (rt, st, [id], node) => mat(id, node).c);
def('matrix.elements_count', 'id', (rt, st, [id], node) => mat(id, node).a.length);
def('matrix.row', 'id, row', (rt, st, [id, i], node) => {
  const m = mat(id, node);
  const k = place(i, m.r, node);
  spend(rt, m.c, node);
  return new PArray(m.type, m.a.slice(k * m.c, (k + 1) * m.c));
});
def('matrix.col', 'id, column', (rt, st, [id, j], node) => {
  const m = mat(id, node);
  const k = place(j, m.c, node);
  spend(rt, m.r, node);
  const col = new Array(m.r);
  for (let i = 0; i < m.r; i++) col[i] = m.a[i * m.c + k];
  return new PArray(m.type, col);
});
def('matrix.copy', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length, node);
  return new PMatrix(m.type, m.r, m.c, m.a.slice());
});
def('matrix.submatrix', 'id, from_row?, to_row?, from_column?, to_column?', (rt, st, [id, r0, r1, c0, c1], node) => {
  const m = mat(id, node);
  const a = r0 === undefined ? 0 : place(r0, m.r, node, 1);
  const b = r1 === undefined ? m.r : place(r1, m.r, node, 1);
  const c = c0 === undefined ? 0 : place(c0, m.c, node, 1);
  const d = c1 === undefined ? m.c : place(c1, m.c, node, 1);
  fits(a <= b && c <= d, 'matrix.submatrix', `${a}…${b}`, `${c}…${d}`, node);
  spend(rt, (b - a) * (d - c), node);
  const v = [];
  for (let i = a; i < b; i++) for (let j = c; j < d; j++) v.push(m.a[i * m.c + j]);
  return new PMatrix(m.type, b - a, d - c, v);
});

// ---------------------------------------------------------------- changing the shape
def('matrix.add_row', 'id, row?, array_id?', (rt, st, [id, i, arr], node) => {
  const m = mat(id, node);
  const k = i === undefined || isNa(i) ? m.r : place(i, m.r, node, 1);
  let row;
  if (arr instanceof PArray) {
    // An empty matrix takes the size of the first row
    if (!m.a.length) m.c = arr.a.length;
    fits(arr.a.length === m.c, 'matrix.add_row', sizeText(m), `1×${arr.a.length}`, node);
    row = arr.a.slice();
  } else row = new Array(m.c).fill(blankOf(m.type));
  checkSize(m.a.length + row.length, node);
  spend(rt, m.a.length + row.length, node);
  m.a.splice(k * m.c, 0, ...row);
  m.r++;
});
def('matrix.add_col', 'id, column?, array_id?', (rt, st, [id, j, arr], node) => {
  const m = mat(id, node);
  const k = j === undefined || isNa(j) ? m.c : place(j, m.c, node, 1);
  let col;
  if (arr instanceof PArray) {
    if (!m.a.length) m.r = arr.a.length;
    fits(arr.a.length === m.r, 'matrix.add_col', sizeText(m), `${arr.a.length}×1`, node);
    col = arr.a;
  } else col = new Array(m.r).fill(blankOf(m.type));
  checkSize(m.a.length + col.length, node);
  spend(rt, m.a.length + col.length, node);
  const next = [];
  for (let i = 0; i < m.r; i++) {
    for (let x = 0; x < m.c; x++) {
      if (x === k) next.push(col[i]);
      next.push(m.a[i * m.c + x]);
    }
    if (k === m.c) next.push(col[i]);
  }
  m.a = next;
  m.c++;
});
def('matrix.remove_row', 'id, row?', (rt, st, [id, i], node) => {
  const m = mat(id, node);
  const k = i === undefined || isNa(i) ? m.r - 1 : int(i);
  place(k, m.r, node);
  spend(rt, m.a.length, node);
  const row = m.a.splice(k * m.c, m.c);
  m.r--;
  if (!m.r) m.c = 0;
  return new PArray(m.type, row);
});
def('matrix.remove_col', 'id, column?', (rt, st, [id, j], node) => {
  const m = mat(id, node);
  const k = j === undefined || isNa(j) ? m.c - 1 : int(j);
  place(k, m.c, node);
  spend(rt, m.a.length, node);
  const col = [];
  const next = [];
  for (let i = 0; i < m.r; i++) {
    for (let x = 0; x < m.c; x++) {
      if (x === k) col.push(m.a[i * m.c + x]);
      else next.push(m.a[i * m.c + x]);
    }
  }
  m.a = next;
  m.c--;
  if (!m.c) m.r = 0;
  return new PArray(m.type, col);
});
def('matrix.swap_rows', 'id, row1, row2', (rt, st, [id, i1, i2], node) => {
  const m = mat(id, node);
  const a = place(i1, m.r, node);
  const b = place(i2, m.r, node);
  spend(rt, m.c, node);
  for (let x = 0; x < m.c; x++) [m.a[a * m.c + x], m.a[b * m.c + x]] = [m.a[b * m.c + x], m.a[a * m.c + x]];
});
def('matrix.swap_columns', 'id, column1, column2', (rt, st, [id, j1, j2], node) => {
  const m = mat(id, node);
  const a = place(j1, m.c, node);
  const b = place(j2, m.c, node);
  spend(rt, m.r, node);
  for (let i = 0; i < m.r; i++) [m.a[i * m.c + a], m.a[i * m.c + b]] = [m.a[i * m.c + b], m.a[i * m.c + a]];
});
def('matrix.fill', 'id, value, from_row?, to_row?, from_column?, to_column?', (rt, st, [id, v, r0, r1, c0, c1], node) => {
  const m = mat(id, node);
  const a = r0 === undefined ? 0 : place(r0, m.r, node, 1);
  const b = r1 === undefined ? m.r : place(r1, m.r, node, 1);
  const c = c0 === undefined ? 0 : place(c0, m.c, node, 1);
  const d = c1 === undefined ? m.c : place(c1, m.c, node, 1);
  spend(rt, Math.max(0, b - a) * Math.max(0, d - c), node);
  for (let i = a; i < b; i++) for (let j = c; j < d; j++) m.a[i * m.c + j] = v;
});
// The first row and column become the last: the order of the elements turned around
def('matrix.reverse', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length, node);
  m.a.reverse();
});
def('matrix.reshape', 'id, rows, columns', (rt, st, [id, r, c], node) => {
  const m = mat(id, node);
  const rows = int(r);
  const cols = int(c);
  fits(rows >= 0 && cols >= 0 && rows * cols === m.a.length, 'matrix.reshape', sizeText(m), `${rows}×${cols}`, node);
  m.r = rows;
  m.c = cols;
});
// The rows of the second matrix are added below the first one
def('matrix.concat', 'id1, id2', (rt, st, [x, y], node) => {
  const a = mat(x, node);
  const b = mat(y, node);
  if (!a.a.length) a.c = b.c;
  fits(a.c === b.c, 'matrix.concat', sizeText(a), sizeText(b), node);
  checkSize(a.a.length + b.a.length, node);
  spend(rt, b.a.length, node);
  for (const v of b.a) a.a.push(v);
  a.r += b.r;
  return a;
});
// Rows in the order of the values of one column (na — at the end)
def('matrix.sort', 'id, column?, order?', (rt, st, [id, j, ord], node) => {
  const m = mat(id, node);
  if (!m.r) return;
  const k = j === undefined || isNa(j) ? 0 : place(j, m.c, node);
  spend(rt, m.a.length + m.r * Math.ceil(Math.log2(m.r + 1)), node);
  const down = ord === 'descending';
  const rows = [];
  for (let i = 0; i < m.r; i++) rows.push(m.a.slice(i * m.c, (i + 1) * m.c));
  const key = (row) => row[k];
  rows.sort((p, q) => {
    const a = key(p);
    const b = key(q);
    if (isNa(a) || isNa(b)) return isNa(a) ? (isNa(b) ? 0 : 1) : -1;
    const d = typeof a === 'string' && typeof b === 'string' ? (a < b ? -1 : a > b ? 1 : 0) : num(a) - num(b);
    return down ? -d : d;
  });
  m.a = rows.flat();
});

// ---------------------------------------------------------------- statistics
const finite = (m) => m.a.map(num).filter((v) => v === v);
def('matrix.avg', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length, node);
  const v = finite(m);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN;
});
def('matrix.min', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length, node);
  const v = finite(m);
  return v.length ? v.reduce((s, x) => (x < s ? x : s), Infinity) : NaN;
});
def('matrix.max', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length, node);
  const v = finite(m);
  return v.length ? v.reduce((s, x) => (x > s ? x : s), -Infinity) : NaN;
});
def('matrix.median', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length * 2, node);
  const v = finite(m).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const h = v.length >> 1;
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
});
// The most frequent value; of equally frequent ones — the smallest
def('matrix.mode', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length * 2, node);
  const seen = new Map();
  for (const x of finite(m)) seen.set(x, (seen.get(x) || 0) + 1);
  let best = NaN;
  let most = 0;
  for (const [x, k] of seen) if (k > most || (k === most && x < best)) [best, most] = [x, k];
  return best;
});
def('matrix.trace', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  const n = square(m, 'matrix.trace', node);
  let s = 0;
  for (let i = 0; i < n; i++) s += num(m.a[i * n + i]);
  return s;
});

// ---------------------------------------------------------------- arithmetic
const elementwise = (name, op) => (rt, st, [x, y], node) => {
  const a = mat(x, node);
  spend(rt, a.a.length, node);
  if (y instanceof PMatrix) {
    fits(a.r === y.r && a.c === y.c, name, sizeText(a), sizeText(y), node);
    return out(rt, a.r, a.c, a.a.map((v, k) => op(num(v), num(y.a[k]))), node);
  }
  const s = num(y);
  return out(rt, a.r, a.c, a.a.map((v) => op(num(v), s)), node);
};
def('matrix.sum', 'id1, id2', elementwise('matrix.sum', (p, q) => p + q));
def('matrix.diff', 'id1, id2', elementwise('matrix.diff', (p, q) => p - q));
// A product of rows and columns: x — a matrix (columns of id1 = rows of id2), an array (a vector of id1's columns) or a number
function product(rt, a, b, node) {
  fits(a.c === b.r, 'matrix.mult', sizeText(a), sizeText(b), node);
  pay(rt, a.r * a.c * b.c, node);
  checkSize(a.r * b.c, node);
  const A = nums(a);
  const B = nums(b);
  const v = new Array(a.r * b.c).fill(0);
  for (let i = 0; i < a.r; i++) {
    for (let k = 0; k < a.c; k++) {
      const x = A[i * a.c + k];
      for (let j = 0; j < b.c; j++) v[i * b.c + j] += x * B[k * b.c + j];
    }
  }
  return new PMatrix('float', a.r, b.c, v);
}
def('matrix.mult', 'id1, id2', (rt, st, [x, y], node) => {
  const a = mat(x, node);
  if (y instanceof PMatrix) return product(rt, a, y, node);
  if (y instanceof PArray) {
    fits(y.a.length === a.c, 'matrix.mult', sizeText(a), `${y.a.length}×1`, node);
    pay(rt, a.a.length, node);
    const v = new Array(a.r).fill(0);
    for (let i = 0; i < a.r; i++) for (let k = 0; k < a.c; k++) v[i] += num(a.a[i * a.c + k]) * num(y.a[k]);
    return new PArray('float', v);
  }
  const s = num(y);
  spend(rt, a.a.length, node);
  return out(rt, a.r, a.c, a.a.map((v) => num(v) * s), node);
});
def('matrix.transpose', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  spend(rt, m.a.length, node);
  const v = new Array(m.a.length);
  for (let i = 0; i < m.r; i++) for (let j = 0; j < m.c; j++) v[j * m.r + i] = m.a[i * m.c + j];
  return new PMatrix(m.type, m.c, m.r, v);
});
// Kronecker product: every element of the first matrix times the whole second one
def('matrix.kron', 'id1, id2', (rt, st, [x, y], node) => {
  const a = mat(x, node);
  const b = mat(y, node);
  const rows = a.r * b.r;
  const cols = a.c * b.c;
  checkSize(rows * cols, node);
  pay(rt, rows * cols, node);
  const v = new Array(rows * cols);
  for (let i = 0; i < a.r; i++) for (let j = 0; j < a.c; j++) {
    const s = num(a.a[i * a.c + j]);
    for (let p = 0; p < b.r; p++) for (let q = 0; q < b.c; q++) v[(i * b.r + p) * cols + j * b.c + q] = s * num(b.a[p * b.c + q]);
  }
  return new PMatrix('float', rows, cols, v);
});
const identity = (n) => {
  const v = new Array(n * n).fill(0);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  return new PMatrix('float', n, n, v);
};
// The matrix times itself `power` times (0 — the identity), by squaring
def('matrix.pow', 'id, power', (rt, st, [id, p], node) => {
  const m = mat(id, node);
  const n = square(m, 'matrix.pow', node);
  let k = int(p);
  if (!(k >= 0)) throw fail('E_ARG_TYPE', node, { name: 'matrix.pow', arg: 'power' });
  let result = identity(n);
  let base = new PMatrix('float', n, n, nums(m));
  while (k > 0) {
    if (k & 1) result = product(rt, result, base, node);
    k >>= 1;
    if (k) base = product(rt, base, base, node);
  }
  return result;
});

// ---------------------------------------------------------------- linear algebra
// LU decomposition with partial pivoting of an n×n matrix (rows of numbers): { lu, perm, sign } or null when singular
function lu(A, n, rt, node) {
  pay(rt, n * n * n, node);
  const a = A.slice();
  const perm = Array.from({ length: n }, (_, i) => i);
  let sign = 1;
  let scale = 0;
  for (const v of a) scale = Math.max(scale, Math.abs(v));
  const tiny = scale * n * 1e-14;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(a[i * n + k]) > Math.abs(a[p * n + k])) p = i;
    if (!(Math.abs(a[p * n + k]) > tiny)) return { lu: a, perm, sign, singular: true };
    if (p !== k) {
      for (let j = 0; j < n; j++) [a[k * n + j], a[p * n + j]] = [a[p * n + j], a[k * n + j]];
      [perm[k], perm[p]] = [perm[p], perm[k]];
      sign = -sign;
    }
    const d = a[k * n + k];
    for (let i = k + 1; i < n; i++) {
      const f = (a[i * n + k] /= d);
      if (f) for (let j = k + 1; j < n; j++) a[i * n + j] -= f * a[k * n + j];
    }
  }
  return { lu: a, perm, sign, singular: false };
}
// Solves LU x = b (b by the original order of the rows)
function solve(f, n, b) {
  const x = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[f.perm[i]];
    for (let j = 0; j < i; j++) s -= f.lu[i * n + j] * x[j];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= f.lu[i * n + j] * x[j];
    x[i] = s / f.lu[i * n + i];
  }
  return x;
}
def('matrix.det', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  const n = square(m, 'matrix.det', node);
  if (!n) return 1;
  const A = nums(m);
  if (A.some((v) => v !== v)) return NaN;
  const f = lu(A, n, rt, node);
  if (f.singular) return 0;
  let d = f.sign;
  for (let i = 0; i < n; i++) d *= f.lu[i * n + i];
  return d;
});
function inverse(rt, A, n, node) {
  if (A.some((v) => v !== v)) return null;
  const f = lu(A, n, rt, node);
  if (f.singular) return null;
  pay(rt, n * n * n, node);
  const v = new Array(n * n);
  const e = new Array(n).fill(0);
  for (let j = 0; j < n; j++) {
    e.fill(0);
    e[j] = 1;
    const x = solve(f, n, e);
    for (let i = 0; i < n; i++) v[i * n + j] = x[i];
  }
  return v;
}
// The inverse of a square matrix; a singular one has none — a matrix of na
def('matrix.inv', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  const n = square(m, 'matrix.inv', node);
  const v = inverse(rt, nums(m), n, node);
  return new PMatrix('float', n, n, v || new Array(n * n).fill(NaN));
});
// Eigen decomposition of a symmetric n×n matrix by Jacobi rotations: { values, vectors (columns) }
function jacobi(rt, A, n, node) {
  const a = A.slice();
  const V = identity(n).a;
  let norm = 0;
  for (const x of a) norm += x * x;
  for (let sweep = 0; sweep < 60; sweep++) {
    pay(rt, 4 * n * n * n + n * n, node);
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q] * a[p * n + q];
    if (!(off > norm * 1e-30)) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (apq === 0) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k * n + p];
          const vkq = V[k * n + q];
          V[k * n + p] = c * vkp - s * vkq;
          V[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => a[i * n + i]), vectors: V };
}
// Eigenvalues of any real n×n matrix: Hessenberg form and the shifted QR algorithm
// (real and imaginary parts; the classic hqr scheme, written anew). null — no convergence
function hqr(rt, A, n, node) {
  pay(rt, 10 * n * n * n, node);
  // a[1..n][1..n]
  const a = Array.from({ length: n + 1 }, (_, i) => (i ? [0, ...A.slice((i - 1) * n, i * n)] : new Array(n + 1).fill(0)));
  // Reduction to the upper Hessenberg form by eliminations with pivoting
  for (let m = 2; m < n; m++) {
    let x = 0;
    let i = m;
    for (let j = m; j <= n; j++) {
      if (Math.abs(a[j][m - 1]) > Math.abs(x)) {
        x = a[j][m - 1];
        i = j;
      }
    }
    if (i !== m) {
      for (let j = m - 1; j <= n; j++) [a[i][j], a[m][j]] = [a[m][j], a[i][j]];
      for (let j = 1; j <= n; j++) [a[j][i], a[j][m]] = [a[j][m], a[j][i]];
    }
    if (x) {
      for (i = m + 1; i <= n; i++) {
        let y = a[i][m - 1];
        if (y) {
          y /= x;
          a[i][m - 1] = 0;
          for (let j = m; j <= n; j++) a[i][j] -= y * a[m][j];
          for (let j = 1; j <= n; j++) a[j][m] += y * a[j][i];
        }
      }
    }
  }
  const wr = new Array(n + 1).fill(NaN);
  const wi = new Array(n + 1).fill(0);
  let anorm = 0;
  for (let i = 1; i <= n; i++) for (let j = Math.max(i - 1, 1); j <= n; j++) anorm += Math.abs(a[i][j]);
  let nn = n;
  let t = 0;
  let p = 0;
  let q = 0;
  let r = 0;
  let s = 0;
  let w = 0;
  let x = 0;
  let y = 0;
  let z = 0;
  while (nn >= 1) {
    let its = 0;
    let l;
    do {
      for (l = nn; l >= 2; l--) {
        s = Math.abs(a[l - 1][l - 1]) + Math.abs(a[l][l]);
        if (s === 0) s = anorm;
        if (Math.abs(a[l][l - 1]) + s === s) {
          a[l][l - 1] = 0;
          break;
        }
      }
      x = a[nn][nn];
      if (l === nn) {
        wr[nn] = x + t;
        wi[nn--] = 0;
      } else {
        y = a[nn - 1][nn - 1];
        w = a[nn][nn - 1] * a[nn - 1][nn];
        if (l === nn - 1) {
          p = 0.5 * (y - x);
          q = p * p + w;
          z = Math.sqrt(Math.abs(q));
          x += t;
          if (q >= 0) {
            z = p + (p >= 0 ? Math.abs(z) : -Math.abs(z));
            wr[nn - 1] = wr[nn] = x + z;
            if (z) wr[nn] = x - w / z;
            wi[nn - 1] = wi[nn] = 0;
          } else {
            wr[nn - 1] = wr[nn] = x + p;
            wi[nn - 1] = -(wi[nn] = z);
          }
          nn -= 2;
        } else {
          if (its === 60) return null;
          if (its === 10 || its === 20) {
            t += x;
            for (let i = 1; i <= nn; i++) a[i][i] -= x;
            s = Math.abs(a[nn][nn - 1]) + Math.abs(a[nn - 1][nn - 2]);
            y = x = 0.75 * s;
            w = -0.4375 * s * s;
          }
          ++its;
          let m;
          for (m = nn - 2; m >= l; m--) {
            z = a[m][m];
            r = x - z;
            s = y - z;
            p = (r * s - w) / a[m + 1][m] + a[m][m + 1];
            q = a[m + 1][m + 1] - z - r - s;
            r = a[m + 2][m + 1];
            s = Math.abs(p) + Math.abs(q) + Math.abs(r);
            p /= s;
            q /= s;
            r /= s;
            if (m === l) break;
            const u = Math.abs(a[m][m - 1]) * (Math.abs(q) + Math.abs(r));
            const v = Math.abs(p) * (Math.abs(a[m - 1][m - 1]) + Math.abs(z) + Math.abs(a[m + 1][m + 1]));
            if (u + v === v) break;
          }
          for (let i = m + 2; i <= nn; i++) {
            a[i][i - 2] = 0;
            if (i !== m + 2) a[i][i - 3] = 0;
          }
          for (let k = m; k <= nn - 1; k++) {
            if (k !== m) {
              p = a[k][k - 1];
              q = a[k + 1][k - 1];
              r = 0;
              if (k !== nn - 1) r = a[k + 2][k - 1];
              if ((x = Math.abs(p) + Math.abs(q) + Math.abs(r)) !== 0) {
                p /= x;
                q /= x;
                r /= x;
              }
            }
            const len = Math.sqrt(p * p + q * q + r * r);
            if ((s = p >= 0 ? len : -len) !== 0) {
              if (k === m) {
                if (l !== m) a[k][k - 1] = -a[k][k - 1];
              } else a[k][k - 1] = -s * x;
              p += s;
              x = p / s;
              y = q / s;
              z = r / s;
              q /= p;
              r /= p;
              for (let j = k; j <= nn; j++) {
                p = a[k][j] + q * a[k + 1][j];
                if (k !== nn - 1) {
                  p += r * a[k + 2][j];
                  a[k + 2][j] -= p * z;
                }
                a[k + 1][j] -= p * y;
                a[k][j] -= p * x;
              }
              const mmin = nn < k + 3 ? nn : k + 3;
              for (let i = l; i <= mmin; i++) {
                p = x * a[i][k] + y * a[i][k + 1];
                if (k !== nn - 1) {
                  p += z * a[i][k + 2];
                  a[i][k + 2] -= p * r;
                }
                a[i][k + 1] -= p * q;
                a[i][k] -= p;
              }
            }
          }
        }
      }
    } while (l < nn - 1);
  }
  return { re: wr.slice(1), im: wi.slice(1) };
}
const symmetric = (A, n) => {
  let scale = 0;
  for (const v of A) scale = Math.max(scale, Math.abs(v));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(A[i * n + j] - A[j * n + i]) > scale * 1e-12) return false;
  return true;
};
// Eigenvalues, largest first: { values, vectors | null, im }; complex ones are given by their real part
function eigen(rt, m, name, node, wantVectors) {
  const n = square(m, name, node);
  const A = nums(m);
  if (!n) return { values: [], vectors: [] };
  if (A.some((v) => v !== v)) return { values: new Array(n).fill(NaN), vectors: new Array(n * n).fill(NaN) };
  if (symmetric(A, n)) {
    const { values, vectors } = jacobi(rt, A, n, node);
    const order = values.map((v, i) => i).sort((i, j) => values[j] - values[i]);
    const V = new Array(n * n);
    order.forEach((src, col) => {
      // Each vector of unit length, its largest component positive
      let big = 0;
      for (let k = 0; k < n; k++) if (Math.abs(vectors[k * n + src]) > Math.abs(big)) big = vectors[k * n + src];
      const sign = big < 0 ? -1 : 1;
      for (let k = 0; k < n; k++) V[k * n + col] = sign * vectors[k * n + src];
    });
    return { values: order.map((i) => values[i]), vectors: V };
  }
  const e = hqr(rt, A, n, node);
  if (!e) return { values: new Array(n).fill(NaN), vectors: new Array(n * n).fill(NaN) };
  const order = e.re.map((v, i) => i).sort((i, j) => e.re[j] - e.re[i] || e.im[j] - e.im[i]);
  const values = order.map((i) => e.re[i]);
  if (!wantVectors) return { values };
  // A vector of each real eigenvalue by inverse iteration; a complex one has no real vector — na
  const V = new Array(n * n).fill(NaN);
  let scale = 0;
  for (const v of A) scale = Math.max(scale, Math.abs(v));
  order.forEach((src, col) => {
    if (e.im[src] !== 0) return;
    const lam = e.re[src] + scale * 1e-10 + 1e-300;
    const B = A.slice();
    for (let k = 0; k < n; k++) B[k * n + k] -= lam;
    const f = lu(B, n, rt, node);
    let x = new Array(n).fill(1);
    for (let it = 0; it < 3 && !f.singular; it++) {
      x = solve(f, n, x);
      const len = Math.hypot(...x) || 1;
      x = x.map((v) => v / len);
    }
    let big = 0;
    for (const v of x) if (Math.abs(v) > Math.abs(big)) big = v;
    const sign = big < 0 ? -1 : 1;
    for (let k = 0; k < n; k++) V[k * n + col] = sign * x[k];
  });
  return { values, vectors: V };
}
def('matrix.eigenvalues', 'id', (rt, st, [id], node) => new PArray('float', eigen(rt, mat(id, node), 'matrix.eigenvalues', node, false).values));
def('matrix.eigenvectors', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  const { vectors } = eigen(rt, m, 'matrix.eigenvectors', node, true);
  return new PMatrix('float', m.r, m.r, vectors);
});
// The rank: the number of independent rows, by elimination with a tolerance
def('matrix.rank', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  pay(rt, m.r * m.c * Math.min(m.r, m.c), node);
  const a = nums(m);
  if (a.some((v) => v !== v)) return NaN;
  let scale = 0;
  for (const v of a) scale = Math.max(scale, Math.abs(v));
  const tiny = scale * Math.max(m.r, m.c) * 1e-12;
  let rank = 0;
  for (let c = 0, row = 0; c < m.c && row < m.r; c++) {
    let p = row;
    for (let i = row + 1; i < m.r; i++) if (Math.abs(a[i * m.c + c]) > Math.abs(a[p * m.c + c])) p = i;
    if (!(Math.abs(a[p * m.c + c]) > tiny)) continue;
    for (let j = 0; j < m.c; j++) [a[row * m.c + j], a[p * m.c + j]] = [a[p * m.c + j], a[row * m.c + j]];
    for (let i = row + 1; i < m.r; i++) {
      const f = a[i * m.c + c] / a[row * m.c + c];
      for (let j = c; j < m.c; j++) a[i * m.c + j] -= f * a[row * m.c + j];
    }
    row++;
    rank++;
  }
  return rank;
});
// The pseudo-inverse (Moore–Penrose): the inverse of an invertible square matrix, otherwise V Σ⁺ Uᵀ through AᵀA
def('matrix.pinv', 'id', (rt, st, [id], node) => {
  const m = mat(id, node);
  const A = nums(m);
  if (A.some((v) => v !== v)) return new PMatrix('float', m.c, m.r, new Array(m.a.length).fill(NaN));
  if (m.r === m.c) {
    const v = inverse(rt, A, m.r, node);
    if (v) return new PMatrix('float', m.r, m.r, v);
  }
  const n = m.c;
  pay(rt, m.r * n * n, node);
  const AtA = new Array(n * n).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = 0; k < m.r; k++) s += A[k * n + i] * A[k * n + j];
    AtA[i * n + j] = s;
  }
  const { values, vectors } = jacobi(rt, AtA, n, node);
  const top = Math.max(0, ...values.map(Math.abs));
  const tol = top * Math.max(m.r, n) * 1e-12;
  // (AᵀA)⁺ = V diag(1/λ) Vᵀ for λ above the tolerance; pinv = (AᵀA)⁺ Aᵀ
  const P = new Array(n * n).fill(0);
  for (let k = 0; k < n; k++) {
    if (!(values[k] > tol)) continue;
    const inv = 1 / values[k];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) P[i * n + j] += vectors[i * n + k] * inv * vectors[j * n + k];
  }
  pay(rt, n * n * m.r, node);
  const v = new Array(n * m.r).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < m.r; j++) {
    let s = 0;
    for (let k = 0; k < n; k++) s += P[i * n + k] * A[j * n + k];
    v[i * m.r + j] = s;
  }
  return new PMatrix('float', n, m.r, v);
});

// ---------------------------------------------------------------- properties
const test = (name, fn, needSquare) =>
  def(`matrix.${name}`, 'id', (rt, st, [id], node) => {
    const m = mat(id, node);
    if (needSquare && m.r !== m.c) return false;
    spend(rt, m.a.length, node);
    return fn(m, nums(m), m.r, m.c);
  });
const all = (A, n, c, ok) => {
  for (let i = 0; i < n; i++) for (let j = 0; j < c; j++) if (!ok(A[i * c + j], i, j)) return false;
  return true;
};
test('is_square', (m) => m.r === m.c);
test('is_zero', (m, A, r, c) => all(A, r, c, (v) => v === 0));
test('is_binary', (m, A, r, c) => all(A, r, c, (v) => v === 0 || v === 1));
test('is_identity', (m, A, n) => all(A, n, n, (v, i, j) => v === (i === j ? 1 : 0)), true);
test('is_diagonal', (m, A, n) => all(A, n, n, (v, i, j) => i === j || v === 0), true);
test('is_antidiagonal', (m, A, n) => all(A, n, n, (v, i, j) => i + j === n - 1 || v === 0), true);
test('is_symmetric', (m, A, n) => all(A, n, n, (v, i, j) => v === A[j * n + i]), true);
test('is_antisymmetric', (m, A, n) => all(A, n, n, (v, i, j) => v === -A[j * n + i]), true);
test('is_triangular', (m, A, n) => all(A, n, n, (v, i, j) => j >= i || v === 0) || all(A, n, n, (v, i, j) => j <= i || v === 0), true);
// Every element not negative and every row adds up to 1
test('is_stochastic', (m, A, r, c) => {
  if (!r || !all(A, r, c, (v) => v >= 0)) return false;
  for (let i = 0; i < r; i++) {
    let s = 0;
    for (let j = 0; j < c; j++) s += A[i * c + j];
    if (Math.abs(s - 1) > 1e-9) return false;
  }
  return true;
});
