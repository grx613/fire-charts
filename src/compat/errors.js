// Fire Charts — Pine Script compatible mode: limits and error codes.
// Codes shared with the formula language (script.js) keep its texts word for
// word, so an interface that translates one translates the other; the codes
// of this mode alone are below them. docs/COMPAT.md, "Limits" and "Errors".

export const LIMITS = Object.freeze({
  source: 262144, // characters in a script: 256 K (the editor field takes and keeps as much — script-texts.js)
  nodes: 200000, // nodes of the syntax tree
  depth: 100, // nesting of brackets and operators in one expression
  blocks: 40, // nesting of blocks (if, for, while, switch, functions)
  name: 80, // characters in a name
  string: 4096, // characters in a quoted text
  errors: 20, // errors reported by one compile()
  inputs: 500, // input() calls
  plots: 64, // plot-like outputs (plot, plotshape, plotchar, plotarrow, plotcandle, plotbar)
  hlines: 64, // hline() calls
  fills: 64, // fill() calls
  functions: 500, // functions and methods of the script
  calls: 64, // functions calling functions, one inside another
  bars: 100000, // candles in one run()
  history: 5000, // how far back a variable of the script remembers its values
  length: 5000, // window length of the ta.* functions
  loop: 100000, // iterations of one loop
  items: 100000, // elements of one array, pairs of one map
  ops: 30000000, // work units in one run()
  logs: 1000, // entries of log.*() kept by one run (the newest)
  logText: 1000, // characters of one entry of the log and of a runtime.error() text
});

export const ERRORS = Object.freeze({
  // The same codes and texts as in script.js
  E_TOO_LONG: 'The script is longer than {max} characters',
  E_CHAR: 'Unexpected character "{text}"',
  E_OPERATOR_WORD: 'Use the words "and", "or", "not" instead of "{text}"',
  E_STRING_OPEN: 'The text in quotes is not closed',
  E_STRING_LONG: 'A text in quotes is longer than {max} characters',
  E_NUMBER: 'Bad number "{text}"',
  E_NAME_LONG: 'A name is longer than {max} characters',
  E_UNEXPECTED: 'Unexpected "{text}"',
  E_UNEXPECTED_END: 'The line ends too early',
  E_CLOSE: 'Missing "{text}"',
  E_UNKNOWN_NAME: 'Unknown name "{name}"',
  E_UNKNOWN_FUNCTION: 'Unknown function "{name}"',
  E_NOT_FUNCTION: '"{name}" is a value, not a function',
  E_ARG_COUNT: '{name}() takes at most {max} arguments',
  E_ARG_MISSING: '{name}() needs the argument "{arg}"',
  E_ARG_UNKNOWN: '{name}() has no argument "{arg}"',
  E_ARG_TWICE: '{name}(): the argument "{arg}" is given twice',
  E_ARG_ORDER: 'Arguments without a name must come before the named ones',
  E_COLOR: 'Bad color "{text}": use "#rrggbb" or a color name',
  E_OFFSET: 'The offset in [] must be a single number from 0 to {max}',
  E_ONCE: '{name}() can be used only once',
  E_NODES: 'The script is too large',
  E_DEPTH: 'The formula is too deep or too long: split it into several lines',
  E_INPUTS: 'Too many inputs: the limit is {max}',
  E_PLOTS: 'Too many plots: the limit is {max}',
  E_HLINES: 'Too many horizontal lines: the limit is {max}',
  E_BARS: 'Too many candles: the limit is {max}',
  E_BUDGET: 'The script is too heavy for this number of candles',
  E_NOT_COMPILED: 'The script has errors and cannot run',
  E_STRATEGY_ONLY: '"{name}" works only in a strategy: add strategy() to the script',
  E_ORDERS: 'Too many order commands: the limit is {max}',
  E_TRADES: 'The strategy makes more than {max} trades: test fewer candles',
  E_INTERNAL: 'Internal error',
  // Other symbols and time frames (lib/request.js): the same codes as the other() of the formula language
  E_DATA_LIMIT: 'A script may use at most {max} other symbols and intervals',
  E_DATA_SYMBOL: '{name}(): "{text}" is not a symbol',
  E_DATA_CHART: '{name}(): the symbol and the interval of the chart are not known',
  E_DATA_WAIT: 'Waiting for the data of {text}',
  E_DATA_MISSING: 'There is no symbol {text}',
  E_DATA_NO_INTERVAL: 'There are no bars of {text}',
  E_DATA_FAILED: 'Could not load the data of {text}',
  E_DATA_TOO_MANY: 'Too many other symbols and intervals on this chart: the limit is {max}',
  // Pine Script compatible mode
  E_VERSION: 'Pine Script version {version} is not supported: use version 5 or 6',
  E_INDENT: 'Wrong indentation: a block is indented by 4 spaces or a tab more than its first line',
  E_BLOCK: 'An indented block is expected here',
  E_UNSUPPORTED: '{name} is not supported yet',
  E_NO_DRAW: 'The script draws nothing: add plot(), plotshape(), hline(), bgcolor() or another output',
  E_UNDECLARED: 'The variable "{name}" is not declared: declare it with "=" before changing it with ":="',
  E_REDECLARED: '"{name}" is already declared in this block',
  E_GLOBAL_ASSIGN: 'A function cannot change the global variable "{name}"',
  E_RECURSION: '{name}() calls itself: recursion is not allowed',
  E_CALL_DEPTH: 'Functions call one another too deep: the limit is {max}',
  E_LOCAL_OUTPUT: '{name}() can be used only at the top level of the script, not inside a block or a function',
  E_BREAK: '"{text}" can be used only inside a loop',
  E_TUPLE: 'The value has {count} parts, {want} names are given',
  E_NOT_TUPLE: 'The value has only one part: use one name instead of [ ]',
  E_UNKNOWN_TYPE: 'Unknown type "{name}"',
  E_FIELD: '"{name}" has no field "{field}"',
  E_METHOD: 'Unknown method "{name}"',
  E_ARG_TYPE: '{name}(): "{arg}" has a wrong type',
  E_CONST: '{name}(): "{arg}" must be a constant written in place',
  E_LOOP_COUNT: 'A loop runs more than {max} times',
  E_INDEX: 'Index {index} is out of bounds: the size is {size}',
  E_ITEMS: 'An array or a map cannot hold more than {max} elements',
  E_NA_OBJECT: 'The object is na: it has no fields and no methods',
  E_HISTORY: 'The value {back} bars back is not kept: the limit is {max}',
  E_RUNTIME: '{text}',
  // request.security() and request.security_lower_tf() (lib/request.js)
  E_REQ_INTERVAL: '{name}(): "{text}" is not a time frame: write "1", "5", "15", "60", "240", "1D", "1W", "1M" or another one of the language',
  E_REQ_HIGHER: '{name}(): the time frame {text} is longer than the time frame of the chart and has no bars inside a candle',
  E_REQ_SPREAD: '{name}(): a spread of symbols ("{text}") is not supported: request each symbol on its own',
  E_REQ_CALLS: 'A request is called more than {max} times on one bar',
  E_SESSION: 'Bad session "{text}": write "HHMM-HHMM", several joined by commas, with ":days" after them if needed (1 — Sunday … 7 — Saturday)',
  E_DATE: 'Bad date "{text}": write "2024-01-31", "2024-01-31T09:30+03:00" or "31 Jan 2024 09:30 +0300"',
  E_MATRIX_SIZE: '{name}(): the sizes do not fit — {a} and {b}',
  E_MATRIX_SQUARE: '{name}() needs a square matrix, this one is {a}',
  E_EXIT_PRICE: '{name}() needs a price to exit at: limit, stop, profit, loss or a trailing stop (trail_offset with trail_price or trail_points)',
});

export class ScriptError extends Error {
  constructor(code, at, args, fatal) {
    super(code);
    this.code = code;
    this.line = at && at.line > 0 ? at.line : 1;
    this.col = at && at.col > 0 ? at.col : 1;
    this.args = args || {};
    this.fatal = Boolean(fatal);
  }
}
export const fail = (code, at, args) => new ScriptError(code, at, args);
export const fatal = (code, at, args) => new ScriptError(code, at, args, true);
const fill = (code, args) => (ERRORS[code] || ERRORS.E_INTERNAL).replace(/\{([a-z]+)\}/g, (m, k) => (Object.hasOwn(args, k) ? String(args[k]) : m));
export const report = (e) => ({ line: e.line, col: e.col, code: e.code, message: fill(e.code, e.args), args: { ...e.args } });
