// Fire Charts — Pine Script compatible mode: values of a running script.
// Numbers are JS numbers (na — NaN), booleans — true/false, texts — strings,
// colors — strings '#rrggbbaa', arrays, maps and objects of the script's own
// types — the classes below. Nothing from the outside world is reachable
// through them: a script sees only what these classes hold.
import { LIMITS, fail } from './errors.js';
import { defaultText, maskText } from './numfmt.js';

export const isNa = (v) => v === undefined || v === null || v !== v;
// A condition: true, or a number other than 0 and na (version 5 lets a number stand for a condition)
export const truthy = (v) => v === true || (typeof v === 'number' && v !== 0 && v === v);
export const num = (v) => (typeof v === 'number' ? v : v === true ? 1 : v === false ? 0 : NaN);
export const finite = (v) => (typeof v === 'number' && v - v === 0 ? v : NaN);
export const int = (v) => {
  const x = num(v);
  return x === x ? Math.trunc(x) : NaN;
};

// History of one value: the last `cap` values, newest last. get(0) — the current one
export class Ring {
  constructor(cap) {
    this.cap = Math.max(2, cap | 0);
    this.b = new Array(Math.min(this.cap, 16));
    this.n = 0;
  }
  push(v) {
    if (this.b.length < this.cap && this.n >= this.b.length) this.grow();
    this.b[this.n % this.b.length] = v;
    this.n++;
  }
  // Grows the buffer, keeping the order of the values
  grow() {
    const size = Math.min(this.cap, this.b.length * 2);
    const next = new Array(size);
    const len = this.b.length;
    const have = Math.min(this.n, len);
    for (let k = 0; k < have; k++) next[(this.n - 1 - k) % size] = this.b[(this.n - 1 - k) % len];
    this.b = next;
  }
  set(v) {
    if (this.n) this.b[(this.n - 1) % this.b.length] = v;
    else this.push(v);
  }
  get(k) {
    if (!(k >= 0) || k >= this.n || k >= this.b.length) return NaN;
    return this.b[(this.n - 1 - k) % this.b.length];
  }
}
// A numeric history that keeps at least `need` last values (grows on demand, up to the window limit).
// valid — how many of the last values are really stored (growing keeps the old ones in order)
export class Window {
  constructor() {
    this.b = new Float64Array(16);
    this.n = 0;
    this.valid = 0;
  }
  ensure(need) {
    if (need <= this.b.length) return;
    let size = this.b.length;
    while (size < need) size *= 2;
    const next = new Float64Array(size);
    for (let k = 0; k < this.valid; k++) next[(this.n - 1 - k) % size] = this.b[(this.n - 1 - k) % this.b.length];
    this.b = next;
  }
  push(v) {
    this.b[this.n % this.b.length] = v;
    this.n++;
    if (this.valid < this.b.length) this.valid++;
  }
  // k values back: 0 — the newest
  get(k) {
    return k >= 0 && k < this.valid ? this.b[(this.n - 1 - k) % this.b.length] : NaN;
  }
}

// ---------------------------------------------------------------- collections and objects
export class PArray {
  constructor(type, items) {
    this.type = type || 'float';
    this.a = items;
  }
}
// A matrix: rows × columns of one type, row by row in one array (lib/matrix.js)
export class PMatrix {
  constructor(type, rows, cols, items) {
    this.type = type || 'float';
    this.r = rows;
    this.c = cols;
    this.a = items;
  }
}
export class PMap {
  constructor(kt, vt) {
    this.kt = kt;
    this.vt = vt;
    this.m = new Map();
  }
}
// An object of a type declared with `type`: def — { name, fields, index }, v — values by field
export class PObj {
  constructor(def, v) {
    this.def = def;
    this.v = v;
  }
}
export class PEnum {
  constructor(type, name, title) {
    this.type = type;
    this.name = name;
    this.title = title;
  }
}
// A drawing object of the script (label, line, linefill, polyline, box, table): the
// namespace of its functions, its id in the run's pool (objects.js) and its own
// state — the values of the language, what get_*() return.
export class PRef {
  constructor(space, id, s) {
    this.space = space;
    this.id = id;
    this.s = s;
  }
}
export const checkSize = (n, node) => {
  if (n > LIMITS.items) throw fail('E_ITEMS', node, { max: LIMITS.items });
};

// ---------------------------------------------------------------- work
export function spend(rt, k, node) {
  rt.ops += k;
  if (rt.ops > rt.budget) throw fail('E_BUDGET', node);
}

// ---------------------------------------------------------------- colors
const hex2 = (x) => {
  const v = Math.max(0, Math.min(255, Math.round(x)));
  return (v < 16 ? '0' : '') + v.toString(16);
};
// '#rgb', '#rrggbb', '#rrggbbaa' → '#rrggbbaa'
export function normColor(s) {
  if (typeof s !== 'string') return NaN;
  const h = s.toLowerCase();
  if (/^#[0-9a-f]{8}$/.test(h)) return h;
  if (/^#[0-9a-f]{6}$/.test(h)) return `${h}ff`;
  return NaN;
}
export const rgba = (r, g, b, a = 255) => `#${hex2(r)}${hex2(g)}${hex2(b)}${hex2(a)}`;
export function parts(c) {
  if (typeof c !== 'string' || c.length !== 9) return null;
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16), parseInt(c.slice(7, 9), 16)];
}
// Transparency 0–100 of the language → alpha 0–255: clipped, rounded half up (30 → 179, 90 → 25)
export const alphaOf = (transp) => (transp <= 0 ? 255 : transp >= 100 ? 0 : Math.floor((1 - transp / 100) * 255 + 0.5));
// What a renderer gets: '#rrggbb' or '#rrggbbaa'; null for na or a fully transparent color
export function outColor(c) {
  if (typeof c !== 'string' || c.length !== 9) return null;
  if (c.endsWith('00')) return null;
  return c.endsWith('ff') ? c.slice(0, 7) : c;
}
// Named colors of the language (its palette, version 6; PALETTE_V5 — what version 5 has otherwise)
export const PALETTE = Object.freeze({
  aqua: '#00bcd4ff', black: '#363a45ff', blue: '#2962ffff', fuchsia: '#e040fbff', gray: '#787b86ff', green: '#4caf50ff',
  lime: '#00e676ff', maroon: '#880e4fff', navy: '#311b92ff', olive: '#808000ff', orange: '#ff9800ff', purple: '#9c27b0ff',
  red: '#f23645ff', silver: '#b2b5beff', teal: '#089981ff', white: '#ffffffff', yellow: '#fdd835ff',
});
export const PALETTE_V5 = Object.freeze({ red: '#ff5252ff', teal: '#00897bff', yellow: '#ffeb3bff' });

// ---------------------------------------------------------------- texts
// A number as the language prints it by default: up to ten decimals, no grouping (numfmt.js)
export function numText(v) {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v !== 'number') return isNa(v) ? 'NaN' : String(v);
  return defaultText(v);
}
// A number by a digit mask of "#" and "0": "#.##", "0.00", "#,##0.0" (str.tostring rules, numfmt.js)
export const patternText = (v, pattern) => maskText(v, pattern, false);
export function textOf(v) {
  if (typeof v === 'string') return v;
  if (v instanceof PEnum) return v.title;
  if (v instanceof PArray) return `[${v.a.map(textOf).join(', ')}]`;
  // A matrix — its rows one under another
  if (v instanceof PMatrix) return Array.from({ length: v.r }, (_, i) => `[${v.a.slice(i * v.c, (i + 1) * v.c).map(textOf).join(', ')}]`).join('\n');
  return numText(v);
}
