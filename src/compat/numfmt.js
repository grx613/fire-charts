// Fire Charts — Pine Script compatible mode: numbers as text, the way the
// language prints them. Two formatters, as in the language:
//   - str.tostring() and the default text of a number — the chart formatter:
//     a digit mask rounds half up on the shortest digits of the number;
//   - str.format() — the formatter of message patterns (DecimalFormat rules):
//     a tie on the shortest digits is decided on the exact binary value
//     (2.675 is really 2.67499…, so it goes down), an exact tie goes to even.
// The digits always start from the shortest decimal that reads back as the
// same number (0.1 prints as 0.1, not as 0.1000000000000000055).
// No imports: values.js and the libraries use it. docs/COMPAT.md, "Texts".

// ---------------------------------------------------------------- digits
// A positive finite number → { d: digits without leading zeros, p: digits before the point }
// 123.45 → { d: '12345', p: 3 }, 0.00123 → { d: '123', p: -2 }, 1e21 → { d: '1', p: 22 }
function digitsOf(x) {
  const s = String(x);
  const e = s.indexOf('e');
  const mant = e < 0 ? s : s.slice(0, e);
  const exp = e < 0 ? 0 : Number(s.slice(e + 1));
  const dot = mant.indexOf('.');
  let d = dot < 0 ? mant : mant.slice(0, dot) + mant.slice(dot + 1);
  let p = (dot < 0 ? mant.length : dot) + exp;
  const lead = d.length - d.replace(/^0+/, '').length;
  d = d.slice(lead);
  p -= lead;
  d = d.replace(/0+$/, '');
  if (!d) return { d: '0', p: 1 };
  return { d, p };
}

// Exact comparison of a double with a decimal digits × 10^k: -1, 0 or 1
function compareExact(x, digits, k) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const be = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (be === 0) e = -1074;
  else {
    m |= 1n << 52n;
    e = be - 1075;
  }
  // x = m × 2^e, the decimal = D × 10^k
  let left = m;
  let right = BigInt(digits);
  if (e >= 0) left <<= BigInt(e);
  else right <<= BigInt(-e);
  if (k >= 0) right *= 10n ** BigInt(k);
  else left *= 10n ** BigInt(-k);
  return left > right ? 1 : left < right ? -1 : 0;
}

// Rounds a positive finite x to `places` decimals. mode: 'up' — half up on the
// shortest digits (the chart formatter); 'df' — the message formatter.
// Returns { int: '123', frac: '45…' } with exactly `places` fraction digits.
function roundDigits(x, places, mode) {
  const { d, p } = digitsOf(x);
  const keep = p + places; // digits of d that stay
  let kept;
  let up = false;
  if (keep >= d.length) kept = d + '0'.repeat(keep - d.length);
  else if (keep < 0) kept = '';
  else {
    kept = d.slice(0, keep);
    const tail = d.slice(keep);
    if (mode === 'up') up = tail[0] >= '5';
    else if (tail[0] > '5' || (tail[0] === '5' && tail.length > 1)) up = true;
    else if (tail[0] < '5') up = false;
    else if (x < 1e-3 && !/[1-9]/.test(kept)) up = false;
    else {
      // A tie on the shortest digits: the exact value decides, an exact tie goes to even
      const c = compareExact(x, d, p - d.length);
      up = c > 0 ? true : c < 0 ? false : Number(kept[kept.length - 1] || '0') % 2 === 1;
    }
  }
  // kept holds the digits from the position p of the first digit; make it start at the units
  let whole = kept;
  let shift = p; // digits before the point in `whole`
  if (up) {
    // add one at the last kept place
    const arr = (whole || '0').split('');
    if (!whole) {
      whole = '1';
      shift = p + 1;
    } else {
      let i = arr.length - 1;
      while (i >= 0) {
        if (arr[i] === '9') {
          arr[i] = '0';
          i--;
        } else {
          arr[i] = String(Number(arr[i]) + 1);
          break;
        }
      }
      if (i < 0) {
        arr.unshift('1');
        shift++;
      }
      whole = arr.join('');
    }
  }
  if (!whole) return { int: '0', frac: '0'.repeat(places) };
  // whole = digits from 10^(shift-1) down to 10^-places
  let int;
  let frac;
  if (shift <= 0) {
    int = '0';
    frac = '0'.repeat(-shift) + whole;
  } else if (shift >= whole.length) {
    int = whole + '0'.repeat(shift - whole.length);
    frac = '';
  } else {
    int = whole.slice(0, shift);
    frac = whole.slice(shift);
  }
  frac = (frac + '0'.repeat(places)).slice(0, places);
  int = int.replace(/^0+(?=\d)/, '');
  return { int, frac };
}

// ---------------------------------------------------------------- the default text of a number
/**
 * str.tostring(x) without a format, and a number put into a text: up to ten
 * decimals, no grouping; outside (1e-21, 1e21) — "1.2345678901E-25". na and
 * infinities — "NaN"; a result without a non-zero digit has no sign.
 */
export function defaultText(x) {
  if (typeof x !== 'number' || x !== x || x - x !== 0) return 'NaN';
  if (x === 0) return '0';
  const a = Math.abs(x);
  const sign = x < 0 ? '-' : '';
  if (a > 1e-21 && a < 1e21) {
    const { int, frac } = roundDigits(a, 10, 'df');
    const f = frac.replace(/0+$/, '');
    const s = f ? `${int}.${f}` : int;
    return /[1-9]/.test(s) ? sign + s : '0';
  }
  const { d, p } = digitsOf(a);
  // eleven significant digits, the message formatter's rounding
  const exp = p - 1;
  const r = roundDigits(Number(`${d.slice(0, 1)}.${d.slice(1) || '0'}`), 10, 'df');
  let int = r.int;
  let e = exp;
  if (int.length > 1) {
    // 9.99999999999 → 10.0000000000: one more place
    e++;
    int = int.slice(0, 1);
  }
  const f = r.frac.replace(/0+$/, '');
  return `${sign}${int}${f ? `.${f}` : ''}E${e}`;
}

/** Java's Double.toString: how str.format prints a float element of an array (1.0, 1.0E21, 5.0E-4). */
export function javaDouble(x) {
  if (x !== x) return 'NaN';
  if (x === Infinity) return 'Infinity';
  if (x === -Infinity) return '-Infinity';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const a = Math.abs(x);
  const sign = x < 0 ? '-' : '';
  if (a >= 1e-3 && a < 1e7) {
    const s = String(a);
    return sign + (s.includes('.') ? s : `${s}.0`);
  }
  const { d, p } = digitsOf(a);
  return `${sign}${d[0]}.${d.slice(1) || '0'}E${p - 1}`;
}

// ---------------------------------------------------------------- digit masks: "#.##", "0.00", "#,##0.0", "+#.#;-#.#", "'#'0"
const cache = new Map();
// One subpattern → [prefix, digits, suffix], quotes resolved: only an unquoted # 0 . , is a digit place
function splitPattern(pattern) {
  const chars = [];
  const digit = [];
  let quoted = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "'") {
      if (pattern[i + 1] === "'") {
        chars.push("'");
        digit.push(false);
        i++;
      } else quoted = !quoted;
      continue;
    }
    chars.push(ch);
    digit.push(!quoted && '#0.,'.includes(ch));
  }
  const lo = digit.indexOf(true);
  if (lo < 0) return [chars.join(''), '', ''];
  const hi = digit.lastIndexOf(true);
  return [chars.slice(0, lo).join(''), chars.slice(lo, hi + 1).join(''), chars.slice(hi + 1).join('')];
}
function sideOf(sub, negPrefix) {
  const [pre, digits, post] = splitPattern(sub);
  const dot = digits.indexOf('.');
  const before = dot < 0 ? digits : digits.slice(0, dot);
  const after = dot < 0 ? '' : digits.slice(dot + 1);
  const comma = before.lastIndexOf(',');
  // An unquoted % in a prefix or suffix multiplies by 100, as in the message formatter
  const percent = /%/.test(pre.replace(/'[^']*'/g, '')) || /%/.test(post.replace(/'[^']*'/g, ''));
  return {
    pre: negPrefix + pre,
    post,
    reqInt: (before.match(/0/g) || []).length,
    reqFrac: (after.match(/0/g) || []).length,
    maxFrac: after.replace(/,/g, '').length,
    group: comma < 0 ? 0 : before.length - comma - 1,
    bad: after.includes('.'),
    percent,
  };
}
function parsePattern(pattern) {
  let p = cache.get(pattern);
  if (p) return p;
  const subs = pattern.split(';');
  p = [sideOf(subs[0], ''), subs.length > 1 ? sideOf(subs[1], '') : sideOf(subs[0], '-')];
  if (cache.size > 64) cache.clear();
  cache.set(pattern, p);
  return p;
}
const groupDigits = (int, size) => {
  if (!(size > 0) || int.length <= size) return int;
  const head = int.length % size || size;
  const out = [int.slice(0, head)];
  for (let i = head; i < int.length; i += size) out.push(int.slice(i, i + size));
  return out.join(',');
};

/**
 * A number by a digit mask. df: false — str.tostring (half up; a value that
 * rounds to zero has no sign), true — str.format (DecimalFormat rounding; keeps "-0").
 */
export function maskText(x, pattern, df = false) {
  if (typeof x !== 'number' || x !== x) return 'NaN';
  const sides = parsePattern(String(pattern));
  const neg = x < 0 || (df && Object.is(x, -0));
  const side = neg ? sides[1] : sides[0];
  if (x - x !== 0) return df ? `${side.pre}∞${side.post}` : 'NaN';
  let a = Math.abs(x);
  if (side.percent) a *= 100;
  const r = roundDigits(a, side.maxFrac, df ? 'df' : 'up');
  let frac = r.frac;
  if (side.maxFrac > 0) {
    if (side.reqFrac === 0) frac = frac.replace(/0+$/, '');
    else if (frac.length > side.reqFrac) {
      // optional places after the required ones keep only what is not zero
      const opt = frac.slice(side.reqFrac).replace(/0+$/, '');
      frac = frac.slice(0, side.reqFrac) + opt;
    }
  }
  let int = r.int;
  if (neg && !df && !/[1-9]/.test(int + frac)) return maskText(0, pattern, false);
  if (side.reqInt > 0) int = int.padStart(side.reqInt, '0');
  else if (side.reqFrac > 0 && int === '0' && frac) int = '';
  int = groupDigits(int, side.group);
  return side.pre + int + (frac ? `.${frac}` : '') + side.post;
}

// ---------------------------------------------------------------- ticks and volumes
/** Decimals of a tick size: 0.01 → 2, 0.00001 → 5, 1 → 0. */
export function tickDecimals(tick) {
  if (!(tick > 0)) return 2;
  const { d, p } = digitsOf(tick);
  return Math.max(0, d.length - p);
}
/** A number rounded to whole ticks, half away from zero (the count of ticks is a long: it saturates). */
export function toTicks(x, tick) {
  if (!(tick > 0) || x !== x) return x;
  const t = x / tick;
  let m = Math.abs(t);
  if (m >= 9.223372036854775807e18) m = 9.223372036854775807e18;
  else {
    const whole = Math.floor(m);
    m = m - whole >= 0.5 ? whole + 1 : whole;
  }
  return (t < 0 ? -m : m) * tick + 0;
}
/** str.tostring(x, format.volume): K, M, B, T with up to three decimals; below a thousand — a whole number. */
export function volumeText(x) {
  if (x !== x) return 'NaN';
  if (x - x !== 0) return 'NaNT';
  const a = Math.abs(x);
  for (const [div, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= div) return maskText(x / div, '#.###') + unit;
  return maskText(x, '#');
}
