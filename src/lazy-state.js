// Fire Charts — the state of a chart (cell.x[name]) of the modules that load on
// demand (lazy.js), as small pure functions: the stand-in of a module keeps a
// saved chart's slice with them until the module itself is there, and the
// module uses the same ones afterwards. Nothing else here: this file is in the
// start weight of the terminal, the modules are not.

/** Averages with signals: the price against the line, or the first line against the second (features/signals.js). */
export const AVERAGES = ['MA', 'EMA', 'SMA', 'WMA', 'HMA', 'VWMA', 'DEMA', 'TEMA'];
/** Indicators that have signals (features/signals.js). */
export const SIGNAL_NAMES = ['MACD', 'KDJ', 'RSI', 'STOCH', 'CCI', 'BOLL', ...AVERAGES];
const SIGNAL_AFTER = [3, 5, 10, 20];
const SIGNAL_MAX = 6;

/** Normalizer of cell.x.signals: { on: [names of indicators], k?: bars later }. */
export function normSignals(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const on = [...new Set((Array.isArray(raw.on) ? raw.on : []).filter((n) => SIGNAL_NAMES.includes(n)))].slice(0, SIGNAL_MAX);
  if (!on.length) return undefined;
  return SIGNAL_AFTER.includes(raw.k) && raw.k !== 5 ? { on, k: raw.k } : { on };
}

/** Normalizer of cell.x.keys (features/keys.js): { inv: 1 } — the price scale is inverted, or nothing. */
export const normKeysCell = (raw) => (raw && typeof raw === 'object' && raw.inv === 1 ? { inv: 1 } : undefined);
