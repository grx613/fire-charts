# Pine Script compatible mode

The editor of "My indicators" understands two languages: the library's own
[formula language](SCRIPT.md) and **Pine Script** (compatible with TradingView),
versions 5 and 6. A Pine Script indicator pasted into the editor as it is — with
its `//@version=…` line, `indicator(…)`, inputs and plots — compiles and draws on
the chart. The engine is our own code: a parser and a calculator written from
scratch in `src/compat/` (no code generation, no `eval`), following the names and
the behavior of the language.

```js
import { compile, detectLanguage } from './src/compat/index.js';

detectLanguage(source);            // 'compat' — Pine Script, 'formula' — the formula language
const script = compile(source);    // the same interface as src/script.js
if (script.ok) {
  const out = script.run(bars, [14], { symbol: { ticker: 'AAPL', mintick: 0.01 }, interval: '1D' });
  out.plots[0].values;             // one number (or null) per bar
}
```

The mode is built in stages; this page says what works now. A name that the mode
knows but cannot run yet is a clear error — `E_UNSUPPORTED` with the name — never
a silent wrong picture.

| Stage | What | State |
|---|---|---|
| 1. Core | All the syntax of versions 5 and 6, `indicator()`, inputs, the plot family, `fill`, `bgcolor`, `barcolor`, built-in variables, the main `ta.*`, `math.*`, `str.*`, `array.*`, `map.*`, `color.*` | works |
| 2. Full `ta.*`, `math.*`, `str.*`, `color.*` (every name of the version 6 reference, see "ta.*" and "Texts") | | works |
| 2. `matrix.*`, time and sessions | Time zones and sessions, `time()`, `time_close()`, `timestamp()`, the calendar, `session.*`, `str.format_time`; `matrix.*`; `log.*`, `runtime.error` | time, matrices and the log work ([Time and sessions](#time-and-sessions), [Matrices](#matrices), [The log](#the-log-and-runtimeerror)) |
| 3. Data and drawings: `request.security`, `label.*`, `line.*`, `box.*`, `table.*`, `alert` | Other symbols and time frames: `request.security`, `request.security_lower_tf`, `ticker.*`, `timeframe.*` (see [Other symbols and time frames](#other-symbols-and-time-frames)); drawing objects: `label.*`, `line.*`, `linefill.*`, `polyline.*`, `chart.point.*` (see "Drawing objects"), `box.*` and `table.*` (see "Boxes and tables"); `alertcondition()`, `alert()` and the alerts of order fills (see [Alerts](#alerts)) | works, except spreads of symbols and `ticker.linebreak`/`kagi`/`pointfigure` |
| 4. Strategies: `strategy()` and `strategy.*` | Orders, exits with targets, stops and trailing stops, pyramiding, partial exits, OCA groups, risk rules, the state of the position and the trades — see [Strategies](#strategies) | works |

Not planned at all: `import` of libraries published elsewhere (their code is not
here), `request.financial`, `request.economic` and other requests for data the
library does not have.

## Language detection

A text is Pine Script when it has a `//@version=N` line, when its first statement
is `indicator(`, `library(` or `strategy("title"…`, or when it uses dotted
built-in names (`ta.sma`, `input.int`) or `:=` — the formula language has none of
these. Everything else is the formula language. `detectLanguage` lives in its own
small file (`src/compat/detect.js`), so an editor can tell the language without
loading either engine.

## Syntax

All of it, in our own parser (`src/compat/lexer.js`, `src/compat/parser.js`):

- blocks by indentation — 4 spaces or a tab per level; a long line goes on on the
  next one inside brackets, after an operator or a comma, or indented by a number
  of spaces that is not a multiple of 4; a text in quotes may go on on the next
  (indented) line — whatever follows the spaces and tabs of the indent, a no-break
  space too; several statements on one line after commas (`a = 1, b = 2`);
- declarations `x = …`, `var`/`varip`, types and qualifiers (`float x`,
  `series int n`, `const string T`, `array<float>`, `map<string, int>`, `float[]`),
  tuples `[a, b] = f()` (a value with more parts than names gives the first ones,
  `na` — an `if` with a tuple that did not run — gives `na` to every name), changes
  `:=`, `+=`, `-=`, `*=`, `/=`, `%=`; `_` may be declared again and again (a name
  to throw a value away: `_ = '…'` banners between the parts of a script);
- `if`/`else if`/`else`, `switch` with and without a value, `for … to … by`,
  `for x in array`, `for [i, x] in array`, `for [k, v] in map`, `while`, `break`,
  `continue` — each also as an expression (`x = if …`);
- functions on one line (`f(x) => x * 2`) and in a block, with defaults and typed
  parameters; methods (`method m(Type self, …) =>`, called as `x.m()`); types
  (`type Point` with fields and defaults, `Point.new()`, `p.copy()`, `p.x := 1`);
  enums (`enum Mode`, `Mode.fast`); `export` in libraries;
- expressions: `?:`, `and`, `or`, `not`, comparisons, arithmetic, history `x[n]` of
  any expression, named arguments, generic calls `array.new<float>()`, color
  literals `#rrggbb` and `#rrggbbaa`.

Version 5 and 6 differ where the language does: in version 6 `and` and `or`
evaluate their right side only when needed, in version 5 always.

## How a script runs

The calculator goes candle by candle: the whole script runs once per candle, top
to bottom (`src/compat/compiler.js` turns the tree into plain closures once, at
compile time).

- **Variables.** A variable declared with `=` gets its value anew on every candle;
  with `var` it is set on the first candle and keeps its value afterwards. A
  declaration may read its own past: `float s = nz(s[1]) + close`. A field of a type
  may default to a formula (`float o = open`), worked out when an object is made.
- **Loops.** `for i = a to b` counts down when `a > b`; the step of `by` is taken
  without its sign. Version 6 works the end out again before every iteration, so
  a loop over an array that shrinks inside does not run past it; version 5 — once.
- **Methods** of the script are chosen by the kind of the value they are called
  on (a type of the script, `array`, `map`, `float`, `bool`, `string`, `color`);
  with one method of that name it is always that one. Calls through methods are
  checked for recursion while running (`E_CALL_DEPTH`). The choice is made once
  per kind of value at each place of a call, not on every call.
- **A variable named like a namespace** (`var matrix = matrix.new<string>()`,
  `label = label.new(…)`, a parameter `color` or `str`): `ns.f(…)` is the built-in
  function when its arguments fit it as they are written — `matrix.add_row(matrix,
  0, row)`, `color.new(color, 50)`, `line.delete(line[1])` — and a method of the
  variable when they do not: `array.push(close)` (the built-in needs two
  arguments), `label.set_text("y")`, `array.join("-")` (a literal cannot be the
  object a built-in works on). `matrix.new<…>()` and every other built-in of that
  namespace keep working next to such a variable.
- **History.** `x[n]` of a candle series (`close[1]`) reads the candle `n` back.
  Of a variable — its value `n` executions back: a variable used with `[]` keeps a
  ring of its last values (as many as the largest offset written in place, up to
  5,000 for an offset that is computed). Of any other expression — a ring of that
  expression's values. An offset that is `na` gives `na`.
- **Calls keep their own memory.** `ta.sma(close, 14)` written in two places are
  two averages with their own windows; a user function has a frame of its own for
  each place it is called from, so `var` and `ta.*` inside it are counted
  separately per call place — as the language requires. A `ta.*` call that runs
  only on some candles sees only the values of those calls.
- **`na`** is `NaN` for numbers; arithmetic with it gives `na`, comparisons with it
  are false, `na(x)` and `nz(x)` test and replace it.
- **Outputs** (`plot`, `plotshape`, `hline`, `fill`, `bgcolor`…) are allowed only at
  the top level of the script, as in the language; their titles, styles and widths
  are read at compile time from the arguments written in place.
- **Inputs.** Numbers (`input.int`, `input.float`, `input.price`, `input(14)`),
  switches (`input.bool`, 0 or 1) and lists — a text with `options`, a source
  (`input.source`), a number with `options` — are the indicator's settings in the
  editor. A list is kept as the number of the choice (`choices` of the input lists
  them), so the settings stay numbers. A color (`input.color` with a color written
  in place) is a color field, kept as the number `0xRRGGBBAA` (`kind: 'color'`;
  the field picks `#rrggbb`, the transparency stays as it was). Symbols, times and
  texts without options keep the value written in the script for now.
- **Arrays.** `array.get(a, na)` is `na` (a color picked from a palette by a
  percent that is `na` on the first bars), an index outside the array —
  `E_INDEX`.
- **Whole numbers.** Arrays know when their elements are `int`: `array.from()` of
  whole numbers by their form (an integer literal, a variable declared `int` or
  with a whole value, `bar_index`, `time`, `int()`, `math.round(x)`, `array.size()`,
  `+ - * %` of those) and a declaration `array<int> a = …` / `int[] a = …` — so
  `str.format("{0}", array.from(1, 2))` prints `[1, 2]`, not `[1.0, 2.0]`.
- **The chart.** `run(bars, inputs, { symbol, interval, session })` tells the script
  where it runs: `syminfo.ticker`, `syminfo.prefix`, `timeframe.period`,
  `timeframe.isintraday`… and — from `session` — the time zone and the trading
  hours of the exchange (see [Time and sessions](#time-and-sessions)). The editor
  passes the symbol, the interval and the `session` of the datafeed's symbol info
  of the chart the script stands on.

## Time and sessions

`src/compat/lib/time.js`: everything the language says about time, in our code.

- **Time zones** — IANA names (`"America/New_York"`, `"Europe/Moscow"`,
  `"Etc/GMT+5"`), `"UTC"`, and offsets `"GMT+3"`, `"UTC-05:30"`, `"GMT+0530"`
  (east of Greenwich is `+`). The offsets come from `Intl` — no tables of our own —
  so daylight saving time is right in every year the browser knows: on 10 March
  2024 New York jumps from 01:59 to 03:00, on 3 November 01:30 comes twice. A wall
  time the clock skips is moved later by the gap, a time it shows twice is the
  first of the two. An unknown name means the zone of the exchange.
- **The zone of the exchange** (`syminfo.timezone`) is what `hour`, `dayofweek`,
  `timestamp(2024, 1, 2, 9, 30)`, `str.format_time()` use when no zone is given. It
  comes from the `session.tz` run option (the datafeed's symbol info), or
  `symbol.timezone`; without either it is `Etc/UTC`.
- **Sessions** are strings of the language: `"0930-1600"`, `"0930-1200,1300-1600"`
  (a lunch break), `"0930-1600:23456"` (days: 1 — Sunday … 7 — Saturday; without
  days — every day), `"1700-1600:23456"` (a range whose end is not after its start
  goes over midnight and belongs to the next trading day: Monday's session opens on
  Sunday at 17:00), groups with their own days joined by `|`, `"24x7"`. A bad
  string is `E_SESSION` — at compile time when it is written in place. The
  exchange's own hours come with the `session` run option: `hours` (regular) and
  `extended`, in the same notation; `session.regular` / `session.extended` stand
  for them. Holidays are not in a session string.
- **Holidays and short days** come with the exchange's hours, as a datafeed gives
  the holidays and the corrections of a session: `session.off` — the dates the
  exchange does not trade (`["2026-11-26", …]`, by its own calendar), and
  `session.early` — a date → the close of the regular session that day
  (`{ "2026-11-27": "1300" }`). The exchange's own sessions (regular, extended and
  the chart's, `session.regular` / `session.extended`) then know them: a weekly bar
  of a week with a Friday holiday closes on Thursday, a daily bar of a short day
  and its last intraday bar close at 13:00 (`time_close`, `time_close("D")`,
  `session.islastbar`), a moment after the early close is outside the session, a
  bar ahead (`bars_back < 0`) skips the holiday. A session string the script
  writes itself knows none of them (as in the language), and a bar the datafeed
  has on a holiday is still inside its session. Without these fields everything
  goes by the session string alone.
- **The time of a bar.** Hosts stamp daily, weekly and monthly bars with 00:00 UTC
  of the trading day. The language sees the moment the trading day opens on the
  exchange, so `time` of such a bar is that moment: 09:30 New York (14:30 UTC in
  winter, 13:30 in summer) for a NYSE stock, 17:00 of the day before for a market
  whose session opens in the evening, midnight of the exchange's zone when its
  hours are not known. `time_close` is the close of the last trading day of the
  bar; an intraday `time_close` is not later than the end of its session (the last
  hourly bar of a day that closes at 16:00 closes at 16:00). So `dayofweek`,
  `str.format_time(time, "yyyy-MM-dd")` and `time >= timestamp(2024, 1, 2)` give
  what the language gives. `time_tradingday` is 00:00 UTC of the trading day.
- **`time(timeframe, session, timezone, bars_back, timeframe_bars_back)`** and
  **`time_close(…)`**: the open (the close) of the bar of `timeframe` the current
  bar belongs to — intraday bars count from the open of the session range
  (`time("240")` of a NYSE stock: 9:30 and 13:30), days, weeks and months go from
  the open of their first trading day to the close of the last one; an interval not
  longer than the chart's gives the bar's own time. With a `session` the result is
  `na` outside it (`not na(time(timeframe.period, "0930-1600"))` — "in session"),
  and `timezone` is the zone of that session string. `bars_back` (version 6): a
  positive one goes back by the bars of the chart (or by bars of
  `timeframe_bars_back`), a negative one — up to 500 bars ahead over the hours and
  days the exchange trades.
- **`timestamp()`** in every form: `timestamp("2024-01-31")`,
  `"2024-01-31T09:30+03:00"`, `"31 Jan 2024 09:30 +0300"`, `"Feb 01 2020 22:10:05"`,
  `"04 Dec 1995 00:12:00 GMT+5"`, `"2024/01/31"`, and the month first as a browser
  reads it — `"01-31-2024"`, `"1/31/2024 09:30"` (a date string without a zone is
  UTC, as in the language; a bad one is `E_DATE`), `timestamp(year, month, day, hour?, minute?,
  second?)` in the zone of the exchange, `timestamp(timezone, year, …)`; parts out
  of range roll over (`timestamp(2024, 13, 1)` is 1 January 2025).
- **The calendar**: `year`, `month`, `weekofyear` (ISO 8601), `dayofmonth`,
  `dayofweek` (`dayofweek.sunday` = 1 … `dayofweek.saturday` = 7), `hour`, `minute`,
  `second` — as variables of the bar's time in the exchange's zone and as functions
  `hour(time, timezone)`.
- **`session.*`**: `ismarket` (inside the regular hours), `ispremarket` /
  `ispostmarket` (before the open / after the close of a trading day, inside the
  extended hours), `isfirstbar` / `islastbar` (the first and the last bar of the
  chart's session — regular or extended by `syminfo.session`; the last one is known
  by its close time, never by looking ahead), `isfirstbar_regular` /
  `islastbar_regular`. On daily and longer bars every bar is a whole session.
- **`str.format_time(time, format, timezone)`** — the letters of the language's
  patterns: `y`, `Y`, `M`, `w`, `W`, `D`, `d`, `F`, `E`, `u`, `a`, `H`, `k`, `K`,
  `h`, `m`, `s`, `S`, `z`, `Z`, `X`, `G`; text in `'…'` is kept, `''` is a quote,
  English names; the default pattern is `yyyy-MM-dd'T'HH:mm:ssZ`.
  `str.format("{0,date,yyyy-MM-dd}", time)` and `{0,time,short}` use the same
  letters in the zone of the exchange.
- **`timenow`** is the `now` run option when the host gives it. Without it — the
  time of the last bar, so the same bars always give the same result (a chart of
  history does not change from one minute to the next). `last_bar_time` — the time
  of the last bar.

## Matrices

`src/compat/lib/matrix.js`: `matrix.new<type>(rows, columns, initial_value)` and
all the functions of the language, also as methods (`m.get(0, 1)`), and
`for row in m` / `for [i, row] in m` (rows as arrays):

- elements: `get`, `set`, `rows`, `columns`, `elements_count`, `row`, `col`,
  `copy`, `submatrix`;
- the shape: `add_row`, `add_col` (at the end or at a place, from an array or with
  `na`; an empty matrix takes the size of the first array), `remove_row`,
  `remove_col` (return the removed elements), `swap_rows`, `swap_columns`, `fill`,
  `reverse`, `reshape`, `concat`, `sort` (rows by a column, `order.ascending` /
  `order.descending`, `na` last);
- arithmetic: `sum`, `diff` (with a matrix of the same size or a number), `mult`
  (a matrix — columns of the first = rows of the second, an array — a vector, a
  number), `transpose`, `kron`, `pow` (by squaring);
- statistics: `avg`, `min`, `max`, `median`, `mode` (the most frequent; of equals —
  the smallest), `trace` (`na` is skipped);
- linear algebra: `det` (LU decomposition with pivoting), `inv` (a singular matrix
  has none — a matrix of `na`), `pinv` (Moore–Penrose), `rank`, `eigenvalues` and
  `eigenvectors` — a symmetric matrix by Jacobi rotations, any other one by the
  Hessenberg form and the shifted QR algorithm; eigenvalues go from the largest,
  a complex one is given by its real part (its eigenvector is `na`), eigenvectors
  are columns of unit length with the largest component positive;
- properties: `is_square`, `is_zero`, `is_binary`, `is_identity`, `is_diagonal`,
  `is_antidiagonal`, `is_symmetric`, `is_antisymmetric`, `is_triangular`,
  `is_stochastic` (no negative element, every row adds up to 1).

A matrix holds up to 100,000 elements; sizes that do not fit are
`E_MATRIX_SIZE` with both sizes, a function of a square matrix on another one is
`E_MATRIX_SQUARE`. The cubic work (`mult`, `inv`, `det`, `eigenvalues`…) pays from
the budget before it starts: an inverse of 60×60 on every one of 2,000 bars stops
with `E_BUDGET` in a few dozen milliseconds. `str.tostring(m)` prints the rows one
under another: `[1, 2]` and `[3, 4]` on two lines.

## The log and runtime.error()

`src/compat/lib/log.js`. `log.info()`, `log.warning()`, `log.error()` take a text,
or a pattern and its values (`log.info("close = {0}", close)` — the text
`str.format()` makes). Each call is an entry of `logs` of the run —
`{ level, bar, time, text }`: the bar's index and its time. A run keeps the newest
1,000 entries; a text is cut at 1,000 characters, control characters other than a
line break become spaces. The editor shows the entries under the code, as text.

`runtime.error(message)` stops the run: the result has `E_RUNTIME` with the
script's own text (cut and cleaned the same way) at the place of the call, and the
log written before it. The text is the script's: it goes to the page as text,
never as markup.

## ta.*

All 59 functions and 10 series of `ta.*` of the version 6 reference are there
(`src/compat/lib/ta.js`, with `math.sum`). The formulas, the order of the
operations and the handling of `na` follow the language:

- **Sums and averages** — `math.sum`, `sma`, `stdev`, `variance`, `correlation`,
  `cog`, `median`, `mode` — work on the last `length` values that are not `na`: an
  `na` is skipped, the warm-up lasts until there are `length` of them, and on a bar
  with `na` the result is the one of the window as it stands. The sum is a rolling
  sum with an error compensation (the low bits do not drift over a long chart).
- **`ema` and `rma`** start from the simple average of their first `length` values;
  a step is `prev + alpha * (x - prev)` for `ema` and `(prev * (length - 1) + x) / length`
  for `rma` (Wilder's smoothing in `rsi`, `atr`, `dmi`, `supertrend`). A bar with `na`
  gives `na` and leaves the state as it was. A length of 1 returns the source.
- **Counted by bars** (an `na` in the window gives `na`): `wma` (a bar with `na`
  carries the previous value on and gives `na` itself), `linreg`, `alma`, `swma`,
  `change`, `mom`, `roc`, `percentrank`, `percentile_*`.
- **`highest`, `lowest`, `highestbars`, `lowestbars`, `range`, pivots** keep a window
  addressed by the bar of the chart: a call that does not run on every bar sees, in
  the slots of the bars it skipped, the values of a whole window earlier (a slot
  never written holds 0). An `na` starts the window over; the warm-up is
  `length - 1` bars of the chart. Of equal values `*bars` takes the oldest; a pivot
  is the newest extreme of `leftbars + rightbars + 1` bars standing `rightbars` back
  (equal values are allowed on the left, not on the right).
- **The tolerance of the language's comparisons (1e-10)** is applied where the
  language applies it: `rising` and `falling` (`length` steps up or down in a row),
  `cmo`, `mfi`, `dmi`, `sar`, the ranks of `percentile_*` and `percentrank`.
- **Crossings:** `crossover` and `crossunder` compare with the last bar where both
  sides were defined (a bar with `na` does not break them); `cross` fires only after
  the two series were apart (not from an equality that holds from the start).
- **Other details of the language:** `supertrend` is `[0, 1]` on the first bar of the
  chart; `sar` is the language's own procedure with its start on bar 1; `bbw` is in
  percent; `vwap` without an anchor starts on the first bar of the exchange's trading
  day by its sessions (`session` of the symbol info, see "Time and sessions": a stock —
  at the open of its session, a session that opens the evening before — that evening,
  without sessions — midnight of `syminfo.timezone`; on daily and longer bars every
  bar is a session of its own) and gives `na` until the first anchor; `change` of a `bool` is `false` in
  version 6 and `na` in version 5 until there are `length` bars;
  `pivot_point_levels(type, anchor, developing)` gives the 11 levels
  `[P, R1, S1, R2, S2, R3, S3, R4, S4, R5, S5]` of the period before the anchor
  (Traditional, Fibonacci, Woodie, Classic, DM, Camarilla; a level the type does not
  have is `na`); `rci` is Spearman's rank correlation with time, -100…100.

Names that the language does not have (`ta.sum`, `ta.adx`, `math.mod`…) are unknown
functions here as well.

## Texts

Numbers become text the way the language prints them (`src/compat/numfmt.js`):

- **`str.tostring(x)`** — up to ten decimals, no grouping; outside (1e-21, 1e21) —
  `1.2345E-25`; `na` — `NaN`.
- **Digit masks** — `#` (an optional digit), `0` (a required one), `,` (the group
  size is the number of places after the last comma), `.`, a pattern for negative
  numbers after `;`, text in `'…'`, `%` (multiplies by 100). `str.tostring` rounds a
  half up on the shortest digits of the number and prints a value that rounds to zero
  without a sign; `str.format` rounds as message patterns do: a tie of the shortest
  digits is decided by the exact binary value (2.675 is 2.67499…, so it goes down),
  an exact tie goes to the even digit.
- **`format.*`** — `mintick`: to whole ticks, with all the decimals of the tick
  (`1.10` for a tick of 0.01); `percent`: two decimals and `%`, not multiplied;
  `volume`: `K`, `M`, `B`, `T` with up to three decimals.
- **`str.format`** reads a message pattern: `'{'` is a brace, `''` a quote, `{n}`
  without an argument is printed as it is, `na` is `NaN`, a number without a style is
  `#,##0.###`, the styles are `integer`, `percent` (×100, whole), `currency`, or a
  mask of your own; the elements of an array print as the array prints them (`1.0`
  for a fractional array, `1` for an integer one).
- **`str.match(source, regex)`** returns the first part of the text that the pattern
  matches. The pattern runs on our own linear matcher (`src/compat/regex.js`): a set
  of threads over the text instead of backtracking, so a pattern like `(a+)+b`
  cannot hang the page or a server, and the work is paid from the budget of the
  run. Supported: literals, `.`, classes with ranges and negation, `\d \w \s \D \W \S`,
  escapes, `\Q…\E`, groups, `|`, `* + ? {n} {n,} {n,m}` (lazy and possessive forms
  too), `^ $ \A \z \Z \b \B`, `(?i)` at the start. Lookaround and back references are
  an error that says so.
- The other `str.*` follow the language for the empty and `na` cases: `na` is the
  empty text, `split` with an empty separator gives the characters, `replace` with an
  empty target inserts at a position, occurrences of `replace` may overlap,
  `substring` with an `na` begin starts at 0 and with an `na` end goes to the end.

**Colors.** The palette of version 6; in version 5 `color.red`, `color.teal` and
`color.yellow` keep their old values (`#ff5252`, `#00897b`, `#ffeb3b`). A
transparency `t` is the alpha `floor((1 - t / 100) * 255 + 0.5)`, clipped to 0–100;
`color.rgb` clips the channels to 0–255 and treats an `na` channel as 0 and an `na`
transparency as fully transparent; the parts of an `na` color are 0 (and 100 for
`color.t`); `color.from_gradient` mixes the colors with their alpha premultiplied and
is never `na`.

## What run() returns

The shared output format of the library ([API.md, "Script output"](API.md#script-output)),
the same the formula engine produces, so one painter draws both languages:

| Part | From |
|---|---|
| `plots` | `plot()`: `type` by the style of the language — `line` (`style_line`, `style_linebr`), `step` (`style_stepline`…), `hist` (`style_histogram`, `style_columns`), `area`, `circles` (`style_circles`, `style_cross`); a style without "br" carries the line over `na` (`join: true`); `histbase` is `base`; a color that changes from bar to bar is `colors`, a bar whose color is `na` has no value. `display = display.none` plots are left out |
| `hlines` | `hline()` |
| `markers` | `plotshape()` (the shape of the language: `triangleup` → `up`, `circle`, `square`, `diamond`, `cross`, `xcross`, `flag`; `location.absolute` → `position: 'price'` with `y`; `text` is the `title`) and `plotarrow()` (an up arrow below the bar for a positive value, a down arrow above it for a negative one) |
| `labels` | `plotchar()`: its character as a text above or below the bar |
| `fills` | `fill()`: `a` and `b` — the values of both sides (a plot — per bar, a level — a number), so a fill between hidden plots is drawn; a gradient fill takes the color of its top edge |
| `backgrounds` | `bgcolor()` |
| `barColors` | `barcolor()` — the last call that colors a bar wins |
| `objects` | the drawing objects alive after the last bar: `labels`, `lines`, `linefills`, `polylines` (see "Drawing objects"), `boxes` and `tables` (see "Boxes and tables") |
| `candles` | `plotcandle()`, `plotbar()`: `{ kind, title, color, colors?, wick, wicks?, border, borders?, none?, open, high, low, close }` — drawn by the painter in the pane of the script (on the price pane over the chart's candles); without a color — the up and down colors of the theme, a color per bar that is `na` — no candle there, `none` — the color is `na` everywhere; `display = display.none` — left out |
| `alerts` | signals for alerts (see [Alerts](#alerts)): every `alertcondition()`, then all the `alert()` calls together, then the fills of a strategy — `{ title, text, kind, freq, at, values, texts?, freqs?, early? }` |
| `logs` | `log.info()`, `log.warning()`, `log.error()`: `{ level, bar, time, text }` — the newest 1,000; a failed run keeps the log written before the error |
| `strategy` | only for a strategy: the simulated trades, the open position and the equity — see [Strategies](#strategies) |

`compile()` describes in `outputs` what the runs will draw: `plots`, `hlines`,
`markers` and `fills` (one entry per fill), in the order of the run's — and the
signals a person can set an alert on (`alerts`: `{ title, text, kind, freq }`).

Colors are `'#rrggbb'` or `'#rrggbbaa'`; a fully transparent color is `null`.
`run(bars, inputs, { budget, symbol, interval, session, timezone, live, now, data })`:
`symbol` fills `syminfo.*` (`ticker`, `tickerid`, `prefix`, `mintick` — or
`pricescale` with `minmove`, `mincontract`, `pointvalue`, `currency`, `type`,
`timezone`, `session`…; the datafeed's `"MARKET:TICKER"` as a text is taken too),
`interval` — `timeframe.*` (`'15'`, `'60'`, `'1D'`, `'W'`, or the library's own
`'15min'`, `'1h'`, `'1d'`; guessed from the bars when left out), `session` — the
exchange's zone and hours (`{ tz, hours, extended }`, the `session` of the
datafeed's symbol info), `timezone` — a zone when there is no `session`,
`live: true` — the last bar is the real-time one, `now` — the moment of `timenow`
(without it — the time of the last bar), `data` — the bars of other symbols and
time frames (see [Other symbols and time frames](#other-symbols-and-time-frames)).
Without a step of the price `syminfo.mintick` is guessed from the decimals of the
last prices, without a smallest quantity `syminfo.mincontract` is 1,
`syminfo.pointvalue` — 1.

## Alerts

The signals of a script in the shared format of `src/script-alerts.js` (docs/API.md,
"Alerts by a rule") — what a person can set an alert on, and what a check counts, in the
page or on a server (`src/compat/alerts.js`):

| Signal | `kind` | How often | Text |
|---|---|---|---|
| every `alertcondition(condition, title, message)` | `condition` | the person picks (`freq: null`): once or every time, at the close of the bar or within it | `message` with its placeholders filled for the bar |
| all the `alert(message, freq)` calls of the script together — "any alert() call", as in the language: one alert hears all of them | `calls` | per call: `alert.freq_once_per_bar` (the default) — once on the bar, as soon as a call runs; `alert.freq_once_per_bar_close` — at the close of the bar; `alert.freq_all` — on every check while a call runs | the messages the calls built on the bar, joined with ` \| `; placeholders are not filled there, as in the language |
| a strategy: the fills of its orders | `fills` | once on the bar, as soon as an order fills | `alert_message` of `strategy.entry` / `order` / `close` / `close_all` (`alert_profit`, `alert_loss`, `alert_trailing` of `strategy.exit` for its target, stop and trailing stop) with its placeholders filled for the fill; without one — `buy 2 @ 182.5 · Long`; `disable_alert = true` leaves a fill out |

The signal of all calls carries per hit the frequency of its most eager call on the
bar (`freqs`) and the text of the calls that do not wait for the close (`early`): on
a bar in progress a hit that waits for the close does not fire yet, and says only what
the eager calls said; `freq` of the signal is the most eager of the calls (a call whose
frequency is an input may be any — `'all'`). `values` — the close of the bar (of a fill —
its price): `{value}` of the alert text, the number of a message without its own text.
Texts are one line, up to 500 characters a bar.

Placeholders, filled with the values of the bar the signal came true on:
`{{open}}`, `{{high}}`, `{{low}}`, `{{close}}`, `{{volume}}`; `{{time}}` — the open of the
bar, `{{timenow}}` — the moment of the run (`now` of the run options; without it — the
time of the last bar), both as `2026-11-27T14:00:00Z`; `{{ticker}}`, `{{exchange}}` (the
prefix of the symbol), `{{interval}}` (`timeframe.period`), `{{syminfo.currency}}`,
`{{syminfo.basecurrency}}`; `{{plot_0}}` … — a `plot()` by its number in the order of the
`plot()` calls, the hidden ones (`display.none`) too; `{{plot("RSI")}}` — by its title. In a
message of a fill also `{{strategy.order.action}}` (`buy` / `sell`),
`{{strategy.order.contracts}}`, `{{strategy.order.price}}`, `{{strategy.order.id}}`,
`{{strategy.order.comment}}`, `{{strategy.order.alert_message}}`,
`{{strategy.position_size}}` (signed), `{{strategy.market_position}}`
(`long` / `short` / `flat`), `{{strategy.market_position_size}}`,
`{{strategy.prev_market_position}}`, `{{strategy.prev_market_position_size}}`. Numbers are
written as `str.tostring()` writes them; a placeholder the mode does not know stays as
written. A run with `live: true` sees its last bar as the real-time one
(`barstate.isconfirmed` is false there): a host passes it while the last bar is in
progress, so a script that waits for a confirmed bar does not fire within it.

## Other symbols and time frames

`request.security(symbol, timeframe, expression, gaps, lookahead,
ignore_invalid_symbol, currency, calc_bars_count)` works its expression out in the
context of the requested symbol and time frame, as the language does: with
`ma = ta.sma(close, 20)`, `request.security("SPY", "D", ma)` is the 20-day average
of SPY. Inside the request `close`, `ta.*`, `syminfo.*` and `timeframe.*` are those
of the context; `syminfo.main_tickerid` and `timeframe.main_period` stay the chart's.
The expression may be anything: a tuple (`[o, c] = request.security(…, [open,
close])`), a function of the script (one that returns a tuple too), a variable the
script computes with `var` and `:=`, a request of its own (a daily value inside a
weekly request). Calls may sit in functions (a function called with `"D"` and
with `"W"` asks for two contexts), in conditions and in loops (a loop over a list
of symbols asks for a context per symbol).

How it runs (`src/compat/lib/request.js`). A short find run over the first and the
last bar finds the places of the calls and the pairs they ask for (the symbol and
the time frame are "simple" values: known on the first bar). The script then runs
once more over the bars of every pair — not all of it: only the statements its
expressions depend on (a declaration or a change of a name they read, a change of
an array, a map or an object through it, and what the functions they call read
and change). On every bar of the context the expression of each place that asked
for it is worked out once — also on a bar where the script does not reach the
call (a request inside `if barstate.islast`). A statement that is there only
because it holds a call — the loop of a scanner over a list of 40 symbols with a
request inside, the table it fills — is left out of the context when the
expression can be worked out without it: it reads no name local to the place (a
parameter of the function, the variable of the loop, a name declared in a block),
changes no name of the script, asks for no other data inside, every name it reads
is set by statements before that one, and the functions on the way to the place
are not methods. The context of such a scanner runs the indicator once per bar,
not the loop forty times (a scanner of the open corpus: 459 → 66 million units of
work on 1259 daily bars; the values are the same). The values are put on the candles
of the chart by the rules of `alignIndex()` of `src/script-data.js`, on the opens
and closes of the bars as the language sees them (see [Time and
sessions](#time-and-sessions): a day of a NYSE stock opens at 9:30 and closes at
16:00 New York; a context of another symbol is taken with the hours of the
chart's exchange, the only ones the host gives):

- by default (`barmerge.lookahead_off`) a candle gets the value of the last bar of
  the context that is complete by the end of the candle: on an hourly chart the
  daily value is yesterday's until the day is over; a closed market keeps its
  last value; nothing comes from the future. On the bar being built (`live: true`)
  the bar of the context being built too, as on a real-time bar of the language;
- `barmerge.lookahead_on` — the bar of the context that was open when the candle
  opened, with its final values: on history that is the future, exactly as in the
  language — together with `expression[1]` it is the usual way not to repaint;
- `barmerge.gaps_on` — the value only on the first candle after the bar of the
  context became known, `na` on the others;
- a shorter time frame than the chart's gives the value of its last bar inside the
  candle.

A place found late (a call under a condition that the first and the last bar do
not meet) makes the calculator run its context and the chart once more; the next
`requests()` names its pair. A call whose symbol and time frame are the chart's is
the expression itself, with no data. Differences from the original: `currency`
does not convert the values; `calc_bars_count` does not cut the history; spreads of symbols
(`"AAPL/MSFT"`) are not supported (`E_REQ_SPREAD`).

`request.security_lower_tf(symbol, timeframe, expression, ignore_invalid_symbol,
currency, ignore_invalid_timeframe, calc_bars_count)` gives an array: the values of
the expression on every bar of the shorter time frame inside the candle (a tuple
gives a tuple of arrays; no bars inside — an empty array). A time frame longer than
the chart's is `E_REQ_HIGHER` (`na` with `ignore_invalid_timeframe = true`); the
datafeed without bars of that time frame — `E_DATA_NO_INTERVAL`. A context of a
time frame shorter than the chart's runs over its latest 5,000 bars (at least as
many as the chart has): older candles get `na`, as with a datafeed that keeps a
short history of minutes.

**The host.** Before a run the host asks `script.requests(inputValues, { symbol,
interval })` → `[{ key, symbol, interval }]` (`requires` is `null`: the pairs are
known only with the values of the inputs and the chart), loads the bars and runs
the script with `data: { [key]: bars }` — the same contract as `other()` of the
formula language (`src/script-data.js`; a pair not loaded yet — `E_DATA_WAIT`,
`{ error }` — `E_DATA_MISSING`, `E_DATA_NO_INTERVAL`, `E_DATA_TOO_MANY`,
`E_DATA_FAILED`). The symbol is passed as the script writes it (`"NASDAQ:AAPL"`,
`"BINANCE:BTCUSDT"`, `"CME_MINI:ES1!"`): the datafeed's `resolveSymbol()` turns it
into its own one or answers that there is none. Exchange futures contracts too:
`"MOEX:SiH2027"` (product, month letter, four-digit year), `"MOEX:SIH27"`,
`"MOEX:SIH7"` (the exchange's own code, one digit of the year) and continuous
`"MOEX:SI1!"` reach `resolveSymbol()` as written; the datafeed maps the full and
the short code to the same contract and answers `null` for a contract it does not
have (a year of another decade included), so the script stops with
`E_DATA_MISSING` ("There is no symbol MOEX:SiH2017") instead of reading another
contract. `ignore_invalid_symbol = true` gives `na` instead of the error. A script may read up to 40 pairs (as the
language allows; `E_DATA_LIMIT`), the host may have a cap of its own on a chart.

**Symbols.** `syminfo.tickerid` is the chart's symbol as the datafeed names it
(`"US:AAPL"`); `ticker.new(prefix, ticker)`, `ticker.modify()`, `ticker.inherit()`,
`ticker.standard()` make symbol texts (one session and one adjustment per
symbol: those arguments are taken and change nothing), `ticker.heikinashi()`
requests Heikin Ashi bars, built from the bars of the symbol. `syminfo.ticker(s)`
and `syminfo.prefix(s)` are the parts of a symbol text (`"NASDAQ:AAPL"` → `"AAPL"`,
`"NASDAQ"`; without a prefix — the text and `""`). `ticker.renko`,
`ticker.linebreak`, `ticker.kagi`, `ticker.pointfigure` are `E_UNSUPPORTED`, as is
`request.footprint()` (the volume by price inside a candle: the datafeed has no
trades of a candle; the types `footprint` and `volume_row` are known, so such a
script stops at that call, not at an unknown type).

**Time frames.** In the notation of the language: `"1"`…`"1440"` minutes, `"1S"`…,
`"D"`, `"1D"`…`"365D"` (`"45D"` — bars of 45 trading days, built by the host from
daily bars like any custom interval), `"W"`…`"52W"`, `"M"`, `"3M"`, `"12M"` (`"4H"`
is taken too); the library's own ids (`"1h"`, `"15min"`) as well. `timeframe.period` has the number in version
6 (`"1D"`) and not in version 5 (`"D"`). `timeframe.in_seconds()` (a month is
2,628,003 seconds), `timeframe.from_seconds()` (the next longer time frame when
there is no exact one: 3 seconds — `"5S"`, 604,799 — `"7D"`), `timeframe.change()`
(the bars of [Time and sessions](#time-and-sessions): a week of a NYSE stock opens
on Monday at 9:30 New York, of a coin — on Monday at 00:00 UTC; months by the
calendar; without an argument — the chart's time frame), `timeframe.multiplier`,
`timeframe.isintraday` and the other `timeframe.is*`.

## Drawing objects

`label.*`, `line.*`, `linefill.*`, `polyline.*` and `chart.point.*` work as in the
language (`src/compat/lib/draw-lines.js`): every function, every `set_*` and
`get_*`, `copy`, `delete`, the variables `label.all`, `line.all`, `linefill.all`,
`polyline.all` (an array of the live objects, oldest first), the forms with chart
points (`label.new(point, …)`, `line.new(first_point, second_point, …)`,
`set_point`, `set_first_point`, `set_second_point`), the styles `label.style_*`
(all 21) and `line.style_*` (with arrows), `text.format_*`.

- **Life.** An object is made on some bar and lives until the script deletes it or
  the cap of its kind pushes it out: 50 by default, `max_labels_count`,
  `max_lines_count`, `max_polylines_count` of `indicator()` / `strategy()` up to
  500 (polylines up to 100; linefills have the cap of lines); the oldest object of
  a kind goes first. The chart draws the objects alive after the last bar. A
  linefill goes with either of its lines, and a new linefill between the same two
  lines replaces the old one. A polyline copies its points when it is made.
- **The usual ways work and are cheap:** `var line l = line.new(…)` with
  `l.set_xy2(bar_index, close)` on every bar, a new label on every bar with
  `label.delete(l[1])`, delete-and-make-again under `barstate.islast`, loops over
  `line.all` (a new label and a new line on each of 20,000 bars with the previous
  one deleted — 75 ms).
- **An object that is na** (not made yet): its methods and functions do nothing and
  give `na` — `l.get_y1()`, `l.set_xy2(…)`, `l.delete()`, `label.delete(na)`.
- **Methods.** `l.set_x(…)` is `label.set_x(l, …)`; a method of the script itself
  is taken for a drawing object only when it is written for its kind.
- **Positions.** `xloc.bar_index` — `x` is a bar index (beyond the last bar is
  fine); `xloc.bar_time` — a time, drawn at the bar of that time (fractional
  between bars, beyond the data by the last step); `get_x` gives it back as
  written. `yloc.abovebar` / `yloc.belowbar` — above the high / below the low of
  the bar; `extend.right` and the like — the line goes on to the edge of the chart.
  A chart point gives its `index` or its `time` by the `xloc` of the object.
  `line.get_price(id, x)` — the price on the line at bar `x`, as if it went on both
  ways.
- **Look.** The default color is the language's `color.blue`; a text color that is
  not given is dark or white by the plate (a bare text — the theme's text color);
  `na` or a fully transparent color draws nothing. `size.auto` is small, a size in
  points (version 6) — the nearest of the five. `textalign`, `tooltip` (shown
  under the pointer), `text_font_family = font.family_monospace` and
  `text_formatting` (bold, italic) are kept. The text is drawn as it is: numbers
  in it are already formatted by the script (`str.tostring(x, format.mintick)`).
  `force_overlay` is accepted; the object is drawn in the indicator's pane (not on
  the price pane, as in the language: an indicator of its own pane draws in it).
  `label.style_text_outline` — the text alone, outlined with the `color` of the
  label (`outline: true` in the output); the letters are `textcolor`, or dark or
  white by the outline when it is not given.

| Style | Drawn as |
|---|---|
| `label.style_label_down` (default), `_up`, `_left`, `_right` | a plate above, below, to the right, to the left of the point, its pointer at the point |
| `label.style_label_lower_left`, `_lower_right`, `_upper_left`, `_upper_right` | a plate with that corner at the point |
| `label.style_label_center` | a plate centered on the point |
| `label.style_none` | the text alone, centered on the point |
| `label.style_text_outline` | the text alone, centered on the point, outlined with the color of the label |
| `label.style_triangleup`, `_triangledown`, `_arrowup`, `_arrowdown`, `_circle`, `_square`, `_diamond`, `_cross`, `_xcross`, `_flag` | the mark at the point and the text beside it |
| `line.style_solid`, `_dotted`, `_dashed` | the dash of the line |
| `line.style_arrow_left`, `_arrow_right`, `_arrow_both` | a solid line with an arrow at its start, its end, both |

**Another kind of object** (a family file of its own) uses `src/compat/objects.js`:

```js
import { addObject, alive, removeObject, liveOf, registerKind } from '../objects.js';

// The constructor: the state in the values of the language, a handle back (a PRef)
def('box.new', 'left, top, right, bottom', (rt, st, [l, t, r, b]) => addObject(rt, 'box', { left: l, top: t, right: r, bottom: b }), { draws: true });
def('box.delete', 'id', (rt, st, [id]) => (removeObject(rt, id), NaN));
// After the last bar: the state of each live object → its entry of the output format (null — not drawn);
// ctx.x(value, xloc) turns a position of the language into a bar index
registerKind('box', (s, ctx) => ({ left: ctx.x(s.left, 'bar_index'), right: ctx.x(s.right, 'bar_index'), top: s.top, bottom: s.bottom }));
```

The caps come from `max_*_count` of the declaration (`capsOf`); `x.method()` of a
handle calls `<its namespace>.method(x)`; names added to `NA_METHODS`
(`registry.js`) do nothing for an object that is `na`.

## Boxes and tables

All of `box.*` and `table.*` (`src/compat/lib/draw-boxes.js`). Life, caps and `na`
are those of every drawing object: `max_boxes_count` — 50 by default, up to 500,
the oldest box goes first; `box.all`, `table.all` — the live ones, oldest first;
the functions and methods do nothing on an `na` box or table (`get_*` give `na`),
a deleted one keeps its last state for `get_*`; a script that only makes boxes or
tables draws.

**A box** is a rectangle from bar `left` to bar `right` and from price `top` to
price `bottom` — `box.new(left, top, right, bottom, …)` or
`box.new(top_left, bottom_right, …)` with two points. The defaults of the
language: a blue border of 1 px (`border_color`, `border_width`, `border_style` —
`line.style_solid`, `_dotted`, `_dashed`), a blue fill (`bgcolor`), `extend.none`
(`extend.left`, `.right`, `.both` — to the edge of the pane), `xloc.bar_index`
(`xloc.bar_time` — `left` and `right` are times). The text inside (`text`,
`text_color` — black by default, `text_halign`, `text_valign`, `text_size`,
`text_wrap`, `text_font_family`, `text_formatting`): `size.auto` — the largest
font from 7 to 16 px that fits the box (none fits — no text); `text.wrap_auto` —
lines go on at the right edge of the box, what is below it is cut off;
`font.family_monospace`, `text.format_bold + text.format_italic`. A size may also
be a number of points (version 6). Functions: `box.copy`, `box.delete`, `get_left`,
`get_right`, `get_top`, `get_bottom`, and a `set_*` for every argument
(`set_lefttop`, `set_rightbottom`, `set_top_left_point`, `set_bottom_right_point`,
`set_xloc`, `set_text_formatting`…).

**A table** is a grid fixed in one of nine places of the pane
(`position.top_left` … `position.bottom_right`): `table.new(position, columns,
rows, bgcolor, frame_color, frame_width, border_color, border_width)` — by
default without a background, a frame or lines between cells. One place holds
one table: a new table (or one moved there with `set_position`) takes the place
of the one that stood there, so a table made on every candle without `var`
shows its last state.

- `table.cell(table, column, row, text, width, height, text_color, text_halign,
  text_valign, text_size, bgcolor, tooltip, text_font_family, text_formatting)`
  sets the whole cell anew (left out — the default: black text in the middle,
  `size.normal`, no background). `width` and `height` — percent of the pane, 0 —
  by the text; a text of several lines (`"a\nb"`) — one line under another.
  `tooltip` — a hint shown when the pointer is over the cell (a tap shows it
  too), as at a label: `tooltip` of the cell in the output, its place goes to
  `env.tips` of the painter.
- `cell_set_text`, `_bgcolor`, `_text_color`, `_text_halign`, `_text_valign`,
  `_text_size`, `_width`, `_height`, `_tooltip`, `_text_font_family`,
  `_text_formatting` change one property; a cell not set yet is made with the
  defaults.
- `merge_cells(table, start_column, start_row, end_column, end_row)` — one cell
  over the range with the content of its top left cell; the same range again
  changes nothing, a range over an older one replaces it. `clear(table,
  start_column, start_row, end_column?, end_row?)` — the cells of the range are
  gone (and the merges that start there). `delete`, `set_position`,
  `set_bgcolor`, `set_frame_color`, `set_frame_width`, `set_border_color`,
  `set_border_width`.
- Cells that were never set take no room. A column or a row outside the size
  given to `table.new` is an error (`E_INDEX`). The output keeps 50 columns,
  100 rows and 500 cells of a table, row by row.

The usual "dashboard" — `var t = table.new(…)` filled on `barstate.islast` — costs
next to nothing over the calculation; a table of 30 cells refilled on every one of
5,000 candles adds 10–17 ms.

How much is drawn depends on the size of the chart, as for the formula language
(API.md, "Drawing it yourself"): a small chart of a big layout shows boxes without
their texts and no tables; on a phone the texts are a size smaller and a table from
the top of the price pane goes to its bottom left corner.

## Strategies

A script declared with `strategy(…)` is a trading strategy. `compile()` says
`strategy: true`, and `run()` returns, besides the plots, `strategy` — the trades the
orders of the script made on these candles. Its shape is the one of a strategy of the
formula language, so the same strategy tester shows it: `backtest(compiled, bars)`
(`src/backtest.js`; pass the compiled script — a text is read as the formula language)
gives the report, and the `tester` module draws the trades on the chart, the summary,
the equity curve and the list of trades ([API.md, "Strategy tester"](API.md#strategy-tester)).

```js
import { compile } from './src/compat/index.js';
import { backtest } from './src/backtest.js';

const script = compile(`//@version=6
strategy("MA cross", initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 50)
fast = ta.ema(close, 9)
slow = ta.ema(close, 21)
if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)
strategy.exit("Exit", "Long", stop = strategy.position_avg_price * 0.95, limit = strategy.position_avg_price * 1.1)
if ta.crossunder(fast, slow)
    strategy.close("Long")`);
const test = backtest(script, bars);
test.stats.profit;   // net profit of the closed trades
test.trades[0];      // { side, qty, entryId, entryPrice, exitId, exitPrice, reason, profit, … }
```

A strategy needs no `plot()`; without `overlay = true` its plots go below the chart, as
in the language.

### Settings of strategy()

The arguments of `strategy()` are constants of the script (written in place, or a
`const` declared above it); one that is not keeps its default.

| Argument | Default | What it does here |
|---|---|---|
| `initial_capital` | 1,000,000 | the money the test starts with |
| `default_qty_type`, `default_qty_value` | `strategy.fixed`, 1 | the size of an order without `qty`: contracts (`strategy.fixed`), money (`strategy.cash`) or a share of the equity (`strategy.percent_of_equity`) |
| `pyramiding` | 0 | how many entries one position may have; 0 and 1 both mean one |
| `commission_type`, `commission_value` | `strategy.commission.percent`, 0 | a percent of the value of a fill, money per contract (`cash_per_contract`) or money per order (`cash_per_order`) |
| `slippage` | 0 | ticks (`syminfo.mintick`) that make market and stop fills worse |
| `process_orders_on_close` | false | orders placed on a candle are filled at its close |
| `close_entries_rule` | `"FIFO"` | which trades an exit closes: the oldest first (`"FIFO"`) or the ones it names (`"ANY"`) |
| `margin_long`, `margin_short` | 100 in version 6, 0 in version 5 | the percent of the value of a position that must stay covered; 0 — no margin calls |
| `backtest_fill_limits_assumption` | 0 | ticks the price must go beyond a limit before it is filled |
| `currency` | `currency.NONE` | kept as `strategy.account_currency`; nothing is converted — the prices are the account currency |
| `calc_on_order_fills`, `calc_on_every_tick`, `use_bar_magnifier`, `fill_orders_on_standard_ohlc`, `risk_free_rate`, `max_bars_back` | | accepted and not used: a strategy is calculated once per candle, at its close, on the candles of the chart |

### Orders

| Function | What it does |
|---|---|
| `strategy.entry(id, direction, qty, limit, stop, oca_name, oca_type, comment)` | enters a position: market without prices, a limit, a stop or a stop-limit (both). An entry against the position reverses it (the order is the position plus `qty`); an entry the way of the position adds to it while `pyramiding` allows, otherwise the call is not executed |
| `strategy.order(id, direction, qty, limit, stop, oca_name, oca_type, comment)` | buys or sells `qty` as it is: against the position it closes first (the oldest trades) and the rest opens the other way; `pyramiding` does not limit it |
| `strategy.exit(id, from_entry, qty, qty_percent, profit, limit, loss, stop, trail_price, trail_points, trail_offset, oca_name, comment, comment_profit, comment_loss, comment_trailing)` | a target, a stop and a trailing stop for the trades of an entry (see below) |
| `strategy.close(id, comment, qty, qty_percent, immediately)` | closes the trades of the entry `id` by a market order |
| `strategy.close_all(comment, immediately)` | closes the whole position by a market order |
| `strategy.cancel(id)`, `strategy.cancel_all()` | cancels waiting entries, orders and exits (by id or all) |
| `strategy.risk.allow_entry_in(dir)`, `max_position_size(n)`, `max_drawdown(value, type)`, `max_intraday_loss(value, type)`, `max_intraday_filled_orders(n)`, `max_cons_loss_days(n)` | risk rules (see below) |
| `strategy.default_entry_qty(price)`, `strategy.convert_to_account(v)`, `strategy.convert_to_symbol(v)` | the default order size at a price; the conversions give the value as it is (one currency) |

Version 5 also takes `when = …` in the orders: the call is made only when it is true.
Constants: `strategy.long`, `strategy.short`, `strategy.direction.long/short/all`,
`strategy.fixed`, `strategy.cash`, `strategy.percent_of_equity`,
`strategy.commission.percent/cash_per_contract/cash_per_order`, `strategy.oca.cancel/reduce/none`.

### How orders are filled

The broker emulator of the library (`src/compat/lib/strategy.js`) follows the rules
of the language; the history has only the four prices of each candle, so the way of
the price inside a candle is an assumption, the same the language makes.

1. **Once per candle, at its close.** The script runs when a candle has closed and
   sees the state after the fills of that candle (`strategy.position_size`,
   `strategy.equity`…), valued at its close. Nothing reads a later candle: an order
   placed on a candle can be filled on the next one at the earliest — or at the close
   of the same candle, see 3.
2. **A market order** is filled at the open of the next candle, the orders in the order
   they were placed.
3. **`process_orders_on_close = true`**: the orders placed on a candle are filled at
   its close — market ones at the close price, the others if the close is already past
   their price. `strategy.close(…, immediately = true)` and `close_all(…, immediately =
   true)` are filled at the close always.
4. **Inside a candle the price goes open → the extreme nearer to the open → the other
   extreme → close**; when the open is as far from the high as from the low, the high
   comes first (the language does not say; this is our choice). On the way the price
   has no gaps: a limit or a stop is filled at its own price when the way reaches it.
   If the price is already past it at a tick — a gap at the open, or an order that is
   past the price when it is placed — it is filled at the price of that tick: a stop
   gets a worse price, a limit a better one. A limit is filled when the price touches
   it, or goes `backtest_fill_limits_assumption` ticks beyond it, at the limit price.
   A stop-limit becomes a limit order when its stop is reached.
5. **Costs.** Slippage (ticks) makes market fills, stops, trailing stops, margin calls
   and the closes of the risk rules worse; a limit is never filled worse than its
   price. Commission is paid on every fill; an order that closes several trades pays
   once, shared by their quantities.
6. **Orders live until they are filled or cancelled.** A limit entry placed once waits
   on the next candles too; a call with the same `id` changes the waiting order. A
   market entry that cannot be filled (the pyramiding is full by then) is dropped.
7. **Sizes.** A size in money or in percent of the equity is worked out when the order
   is placed: with the close of that candle and the equity at that close (so an order
   of 100% of the equity filled at a higher open costs more than the equity — see 10).
   It is rounded down to `syminfo.mincontract` when the host gives it
   (`run(…, { symbol: { mincontract: 1 } })`), and is not rounded otherwise; a `qty`
   written in the script is used as it is.
8. **Exits.** `strategy.exit` puts one exit — a target, a stop and a trailing stop
   that cancel one another — on every trade it covers:
   - with `from_entry` — the open trades of that entry and the entry orders with that
     id that are waiting (an exit placed with its entry protects the trade from the
     candle it is filled on); without it — every trade of the open position, the ones
     added later too, until the position is closed. With nothing to cover the call
     places nothing;
   - `profit`, `loss` and `trail_points` are ticks from the entry price of each trade,
     `limit`, `stop` and `trail_price` are prices; when both of a pair are given,
     version 6 takes the one the price reaches first, version 5 — the price;
   - the quantity is `qty`, or `qty_percent` of the trade (rounded down like sizes), or
     the whole trade; exits placed earlier keep what they took, so the later ones get
     the rest (two targets of 50% and 100% close half and half);
   - one exit closes a trade once: called again on every candle it keeps its orders,
     and after it has filled it does not take that trade again;
   - a trailing stop starts when the price reaches the activation level and then stays
     `trail_offset` ticks behind the best price; inside a candle it moves with the price
     (on the way up it cannot be hit, on the way down it stands still);
   - exits with one `oca_name` reduce one another by what was filled.
9. **Which trades a close closes.** By default (`"FIFO"`) every close, exit and
   reduction takes the oldest trades of the position first, whatever entry it names;
   with `close_entries_rule = "ANY"` it takes the trades of the entry it names.
   `strategy.entry` with OCA: `strategy.oca.cancel` — the first fill cancels the
   others of the group, `strategy.oca.reduce` — they shrink by the filled quantity.
10. **Margin.** At every tick (open, high, low, close) the funds left — equity minus
    `margin` percent of the value of the position — must not be below zero; when they
    are, a part of the position is closed at that tick (a "Margin call" trade): four
    times the quantity that covers the shortfall, rounded down to the contract step.
    With a margin of 100% a long position cannot be called by the price, only by
    costs it could not pay; a short one can.
11. **Risk rules.** `allow_entry_in` — an entry the other way only closes the position;
    `max_position_size` — entries are cut so the position stays within it;
    `max_drawdown` (money or percent of the peak equity) and `max_cons_loss_days` —
    all orders are cancelled, the position is closed and the strategy trades no more;
    `max_intraday_loss` and `max_intraday_filled_orders` — the same until the next day.
    A day is the UTC date of the candle; the rules are checked at every tick.
12. **The numbers.** `strategy.openprofit` is the profit of the open trades at the
    close less the commission paid on their entries, so `strategy.equity` =
    `strategy.initial_capital` + `strategy.netprofit` + `strategy.openprofit`. The
    profit of a trade is after both commissions. `strategy.max_drawdown` and
    `max_runup` follow the equity at every tick; the drawdown of the tester's report
    follows the closes of the candles.

### State and trades

Series by candle (`x[1]` is the value on the previous candle): `strategy.position_size`
(below zero — short), `position_avg_price` (`na` without a position),
`position_entry_name`, `equity`, `netprofit`, `openprofit`, `grossprofit`, `grossloss`
(a positive number), their `_percent` forms, `closedtrades`, `opentrades`,
`wintrades`, `losstrades`, `eventrades`, `max_drawdown`, `max_runup` (and `_percent`),
`max_contracts_held_all/long/short`, `avg_trade`, `avg_winning_trade`,
`avg_losing_trade` (and `_percent`), `margin_liquidation_price`; also
`initial_capital`, `account_currency`, `closedtrades.first_index` (0: no trade is
dropped) and `opentrades.capital_held`.

Trades by number (0 — the oldest; a number outside the list gives `na`):
`strategy.closedtrades.*(n)` — `entry_price`, `entry_bar_index`, `entry_time`,
`entry_id`, `entry_comment`, `exit_price`, `exit_bar_index`, `exit_time`, `exit_id`,
`exit_comment`, `size` (below zero — short), `profit`, `profit_percent`, `commission`,
`max_runup`, `max_runup_percent`, `max_drawdown`, `max_drawdown_percent`; the same
for `strategy.opentrades.*(n)` without the exit ones (the profit — at the close).

### What run().strategy holds

| Field | |
|---|---|
| `config` | `{ capital, sizing, size, commission, lot, rules: 'pine', pine }` — `pine` is every setting above |
| `trades` | closed trades in the order of their exits: `{ side, qty, entryId, entryComment, entryIndex, entryTime, entryPrice, exitId, exitComment, exitIndex, exitTime, exitPrice, reason, profit, percent, fees, bars, equity, maxRunup, maxRunupPercent, maxDrawdown, maxDrawdownPercent }`; `reason` — `signal` (a close or an order), `reverse`, `target`, `stop`, `trail`, `margin`, `risk`. A trade closed in parts is several trades |
| `open` | the open position as one (`side`, `qty`, the average `entryPrice`, `profit` before the exit commission) with its trades in `trades`; `null` when flat |
| `equity` | the equity at the close of every candle |
| `hold` | "bought and held" with the same costs: everything at the first open, valued at the last close |
| `skipped`, `stopped` | orders that bought nothing (the size rounded to 0); the risk rule that stopped the trading, or `''` |

Caps of one run: 20,000 closed trades (`E_TRADES`), 5,000 waiting entries and orders
and as many exits (`E_ORDERS`); the work of the emulator is paid from the same budget
as the script.

### Not supported

- One calculation per candle: `calc_on_order_fills` (an extra run after a fill) and
  `calc_on_every_tick` are not repeated inside a candle; there are no lower-interval
  candles for `use_bar_magnifier`.
- Alerts of order fills come from the fills of the simulation (see [Alerts](#alerts));
  `calc_on_order_fills` does not add fills inside a candle.
- Currency conversion: one currency, the prices'.
- Ratios of the report of the language that need more than trades and equity (Sharpe,
  Sortino) — the tester shows its own report.

## Limits

| Limit | Value |
|---|---|
| Script length | 262,144 characters (256 K) |
| Size of the parsed script | 200,000 nodes |
| Nesting of brackets and operators | 100 |
| Nesting of blocks | 40 |
| Inputs | 500 |
| Plot-like outputs, `hline`, `fill` | 64 each |
| Functions calling functions, one inside another | 64 (recursion is an error) |
| How far back a variable remembers | 5,000 values |
| Window of a `ta.*` function | 5,000 |
| Iterations of one loop | 100,000 |
| Elements of one array or matrix, pairs of one map | 100,000 |
| Candles in one run | 100,000 |
| Work in one run | 30,000,000 units |
| Entries of the log one run keeps | 1,000 (the newest) |
| Characters of a log entry or a `runtime.error()` text | 1,000 |

Every statement pays for its size, every loop iteration and every call pays one
unit more, a pass over a collection or a window pays for its length; a search or a
replacement in a text (`str.replace`, `str.replace_all`) pays a unit per 16
characters of a text up to 4,096 characters (the native search is fast) and a unit
per character of a longer one. `array.max()` and `array.min()` are one pass (the
`nth` one — a native sort of numbers); a method call picks its function once per
kind of value; the text of a symbol is parsed once. On a desktop
a unit takes 15–25 ns: a MACD script on 5,000 candles runs in 8 ms, a script with
bands, RSI, supertrend, a loop function and a fill — 25 ms (20,000 candles —
80 ms, 100,000 — 0.4 s); the heaviest run the budget lets through takes about half
a second, then the run stops with `E_BUDGET` at the statement where the budget
ran out. A `while true` without `break` stops the same way.

## Errors

The same shape as in the formula engine: `{ line, col, code, message, args }`.
Codes shared with it (`E_UNEXPECTED`, `E_UNKNOWN_NAME`, `E_ARG_MISSING`,
`E_BUDGET`…) have the same texts; the codes of this mode:

| Code | Text |
|---|---|
| `E_VERSION` | Pine Script version {version} is not supported: use version 5 or 6 |
| `E_INDENT` | Wrong indentation: a block is indented by 4 spaces or a tab more than its first line |
| `E_BLOCK` | An indented block is expected here |
| `E_UNSUPPORTED` | {name} is not supported yet |
| `E_NO_DRAW` | The script draws nothing: add plot(), plotshape(), hline(), bgcolor() or another output |
| `E_UNDECLARED` | The variable "{name}" is not declared: declare it with "=" before changing it with ":=" |
| `E_REDECLARED` | "{name}" is already declared in this block |
| `E_GLOBAL_ASSIGN` | A function cannot change the global variable "{name}" |
| `E_RECURSION` | {name}() calls itself: recursion is not allowed |
| `E_CALL_DEPTH` | Functions call one another too deep: the limit is {max} |
| `E_LOCAL_OUTPUT` | {name}() can be used only at the top level of the script, not inside a block or a function |
| `E_BREAK` | "{text}" can be used only inside a loop |
| `E_TUPLE` | The value has {count} parts, {want} names are given |
| `E_NOT_TUPLE` | The value has only one part: use one name instead of [ ] |
| `E_UNKNOWN_TYPE` | Unknown type "{name}" |
| `E_FIELD` | "{name}" has no field "{field}" |
| `E_METHOD` | Unknown method "{name}" |
| `E_ARG_TYPE` | {name}(): "{arg}" has a wrong type |
| `E_CONST` | {name}(): "{arg}" must be a constant written in place |
| `E_LOOP_COUNT` | A loop runs more than {max} times |
| `E_INDEX` | Index {index} is out of bounds: the size is {size} |
| `E_ITEMS` | An array or a map cannot hold more than {max} elements |
| `E_NA_OBJECT` | The object is na: it has no fields and no methods |
| `E_HISTORY` | The value {back} bars back is not kept: the limit is {max} |
| `E_RUNTIME` | {text} — `runtime.error()` of the script, or a wrong argument found while running |
| `E_SESSION` | Bad session "{text}": write "HHMM-HHMM", several joined by commas, with ":days" after them if needed (1 — Sunday … 7 — Saturday) |
| `E_DATE` | Bad date "{text}": write "2024-01-31", "2024-01-31T09:30+03:00" or "31 Jan 2024 09:30 +0300" |
| `E_MATRIX_SIZE` | {name}(): the sizes do not fit — {a} and {b} |
| `E_MATRIX_SQUARE` | {name}() needs a square matrix, this one is {a} |
| `E_EXIT_PRICE` | {name}() needs a price to exit at: limit, stop, profit, loss or a trailing stop (trail_offset with trail_price or trail_points) |
| `E_REQ_INTERVAL` | {name}(): "{text}" is not a time frame: write "1", "5", "15", "60", "240", "1D", "1W", "1M" or another one of the language |
| `E_REQ_HIGHER` | {name}(): the time frame {text} is longer than the time frame of the chart and has no bars inside a candle |
| `E_REQ_SPREAD` | {name}(): a spread of symbols ("{text}") is not supported: request each symbol on its own |
| `E_REQ_CALLS` | A request is called more than {max} times on one bar |

Codes of other symbols and time frames shared with `other()` of the formula
language, with the same texts: `E_DATA_WAIT`, `E_DATA_MISSING`, `E_DATA_NO_INTERVAL`,
`E_DATA_FAILED`, `E_DATA_TOO_MANY`, `E_DATA_LIMIT`, `E_DATA_SYMBOL`, `E_DATA_CHART`.

Codes of strategies shared with the formula language: `E_STRATEGY_ONLY` (`strategy.*`
in an indicator), `E_ORDERS` (too many waiting orders), `E_TRADES` (more than 20,000
trades in one run).

## Adding a built-in function

Built-ins are rows of one table (`src/compat/registry.js`), filled by the files of
`src/compat/lib/` — one file per family: `core.js` (candles, the bar state,
the symbol and the interval, colors, `na`, casts, `indicator()`, inputs, outputs),
`ta.js`, `math.js` (`math.*` and `str.*`; numbers as text — `../numfmt.js`, patterns of
`str.match` — `../regex.js`), `collections.js` (`array.*`, `map.*`),
`draw-lines.js` (labels, lines, linefills, polylines, chart points), `draw-boxes.js`
(boxes and tables), `strategy.js` (`strategy()`, `strategy.*` and the broker emulator),
`time.js` (time zones, sessions, `time()`, `timestamp()`, the calendar, `session.*`,
`str.format_time`), `matrix.js` (`matrix.*`), `log.js` (`log.*`, `runtime.error`),
`request.js` (`request.security*`, `ticker.*`, `timeframe.*`; its arguments `lazy` —
the expression comes as a closure the function works out itself).
A new family is a new file imported once at the top of `compiler.js`.

```js
import { def, defVar, defBar, defConst, later } from '../registry.js';
import { num, int, spend, Window } from '../values.js';

// A function: name, parameters, what it does on one candle.
// "source, length, offset?, ...more": a name per parameter in the order of the
// language; "?" — may be left out (gets undefined), "...name" — any number of
// arguments at the end (all of them in the list). Named arguments are matched by
// these names, so they must be the language's own.
def('math.hypot', 'a, b', (rt, state, [a, b]) => Math.hypot(num(a), num(b)));

// A function with memory per place of the call: { state: true } gives it its own
// object, kept from candle to candle (a window, the previous value…)
def('ta.sum2', 'source, length', (rt, st, [x, n], node) => {
  const k = int(n);
  const w = st.w || (st.w = new Window());   // a numeric history that grows on demand
  w.ensure(k);
  w.push(num(x));
  if (w.n < k) return NaN;
  spend(rt, k, node);                         // a pass over k values pays k units
  let s = 0;
  for (let i = 0; i < k; i++) s += w.get(i);
  return s;
}, { state: true });

defVar('syminfo.ticker', (rt) => rt.sym.ticker);       // a variable: read on every use
defBar('hl2', (rt, j) => (rt.h[j] + rt.l[j]) / 2);     // a series by candle: hl2[3] reads candle j - 3
defConst('shape.circle', 'circle');                     // a constant
defConst('color.red', '#f23645ff', '#ff5252ff');         // a constant with another value in version 5
later('label.new');                                     // known, not yet: E_UNSUPPORTED
```

What a function gets:

- `rt` — the run: `rt.i` (the candle), `rt.n` (how many), columns `rt.o`, `rt.h`,
  `rt.l`, `rt.c`, `rt.v`, `rt.t` (`Float64Array`), `rt.sym` (`syminfo`), `rt.tf`
  (the interval: `{ period, unit, multiplier, ms }`), `rt.tz` (the exchange's
  zone), `rt.cache` (a `Map` for values computed once per run), `rt.ops` /
  `rt.budget`. Never keep `rt` between runs. `rt.t` holds the bars' own stamps;
  the time a script sees (`time`, `xloc.bar_time`) is `langTimes(rt).t` of
  `lib/time.js` — the two differ for daily bars, so a time of the script goes
  back to a bar with `barAtTime(rt, time)`, never by comparing it with `rt.t`.
- `state` — its own object when `{ state: true }`, otherwise `null`.
- the arguments in the order of the parameters: numbers (`na` — `NaN`), `true` /
  `false`, strings, colors `'#rrggbbaa'`, `PArray`, `PMap`, `PObj` (values.js),
  tuples as JS arrays. Convert with `num()` and `int()`: a value may be of
  another kind than expected.
- `node` — the place of the call: pass it to `fail(code, node, args)` for an error
  and to `spend()`; `node.generic` holds `<…>` of a generic call.

Rules:

- **Pay for the work.** Anything that is not a few operations — a pass over a
  window, an array, a string — calls `spend(rt, units, node)` first. Collections
  check their size with `checkSize`. The run must never hang.
- **Return a value, never throw anything but `fail()`**: a plain exception becomes
  `E_INTERNAL`.
- **Return tuples as JS arrays** (`return [macd, signal, hist]`) — `[a, b, c] = …`
  takes them apart.
- **A function that draws** (`label.new`, `line.new`, `box.new`, `table.new`…) is
  marked `{ draws: true }`: a script whose only outputs are such objects is not
  "draws nothing" (`E_NO_DRAW`). Objects with a life of their own go through
  `src/compat/objects.js` (see "Drawing objects": `addObject`, `registerKind`) and
  come out as `objects`.
- **A name you define leaves `later`** by itself: `def`, `defVar` and `defConst`
  take it out of the list of names not run yet, whatever the order of the files.
- **Outputs and inputs** are described at compile time: `hook(cc, node, args)`
  receives the argument *nodes*; `cc.constOf(node)` gives the value of one written
  in place (`undefined` when it is not), `cc.inputs` / `cc.outputs` take the
  description, `node.slot` links the call to it, and `rt.out` holds the columns
  at run time. `{ top: true }` — only at the top level of the script.
- **Compile-time constants**: a function whose result depends only on its
  arguments may be added to `PURE` in `compiler.js` — calls with arguments written
  in place are then worked out once (`color.new(color.red, 50)`).

A test is a hand calculation on a few candles, not a comparison with the
function itself (`test/unit/compat-core.test.mjs`):

```js
const BARS = [bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12), bar(2, 12, 15, 11, 14)];
const r = compile('//@version=6\nindicator("t")\nplot(ta.sum2(close, 2))').run(BARS);
assert.deepEqual(r.plots[0].values, [null, 23, 26]);  // 11 + 12, 12 + 14
```

## Safety

Scripts are text written by users. The source is never executed as code; names
are looked up only in `Map`s, so `constructor` or `__proto__` are just unknown
names; objects of the script are instances of a few classes that hold only its
own values; every size and the amount of work are capped (see "Limits").
Titles and texts go to the page as text, never as HTML.
