# FiRe Charts formula language

Write your own indicator as a few formulas and the chart draws it. A script is a list
of lines like `name = formula` and calls like `plot(...)`:

```fcs
// MACD
fast = ema(close, 12)
slow = ema(close, 26)
macd = fast - slow
signal = ema(macd, 9)
plot(macd, "MACD", color = "#3b9eff")
plot(signal, "Signal", color = "#f5a524")
hist(macd - signal, "Hist")
hline(0)
```

**Where to write it.** In the terminal press "My indicators" (the `fx` button in the top
bar, or the group of the same name in the Indicators dialog): the editor checks the
script as you type and shows errors with their line and column, "Apply to chart" draws
it, `input()` values become the fields under the script, and the text is saved with
your layouts. The examples below are in the editor's "Examples" list. The engine —
parser and calculator, `src/script.js` — can also be used from your own code without
the terminal (see [Using the engine](#using-the-engine)).

**Strategies.** The same language describes a trading strategy: add `strategy()` and
the orders `long()`, `short()`, `exit()`, and the script is tested on past candles —
trades, the equity curve and a report, right under the chart. See
[Strategies](#strategies).

**Other symbols and intervals.** `other(close, "SPY")` is the close of another symbol on
the candles of this chart, `other(sma(close, 20), interval = "1d")` — the 20-day average
on an hourly chart: relative strength, correlation, a filter by the market, levels of a
longer interval. See [Other symbols and intervals](#other-symbols-and-intervals).

The language is deliberately small: formulas over candle series, no loops, no
user-defined functions, no objects. Every script finishes, and a script cannot reach
anything except the candles it was given — those of its chart and those of the other
symbols the host loaded for it.

## Syntax

- One statement per line: `name = formula` gives a name to a value, `plot(close)` calls
  a function. A line that only computes something (`close + 1`) is an error.
- `// comment` runs to the end of the line.
- A formula continues on the next line inside brackets, after an operator at the end of
  a line, or before an operator at the start of the next one:

  ```
  basis = (high +
           low) / 2
  trend = close > basis
      ? 1
      : -1
  ```
- Numbers: `14`, `0.5`, `.5`, `1e-3`. Texts: `"Signal"` or `'Signal'` (up to 80
  characters, no line breaks, no escapes — use the other kind of quotes to put a quote
  inside).
- Names are made of Latin letters, digits and `_`, start with a letter or `_`, and are
  up to 40 characters long. A name can be reused: `x = close` and later `x = x * 2`.
  A name may coincide with a function (`rsi = rsi(close, 14)`), but not with a built-in
  series, a series of the [position state](#the-state-of-the-position) or a reserved
  word (`and`, `or`, `not`, `true`, `false`, `na`).

## Values

| Kind | What it is |
|---|---|
| Series | One number per candle: `close`, `ema(close, 20)`, `high - low` |
| Number | A single number: `14`, `input(14, "Length")`, `2 * 3` |
| `na` | “No value”: the first candles of a moving average, a division by zero |
| Text | A title or a color: `"Signal"`, `"#3b9eff"`, `"red"` |

Arithmetic and comparisons work candle by candle; a number mixed with a series is
applied to every candle. `true` is `1`, `false` is `0`; any number except `0` and `na`
counts as true.

`na` spreads through arithmetic (`na + 1` is `na`), a comparison with `na` is false
(also `!=`), and `not`, `and`, `or`, `? :` treat `na` as false. Use `na(x)` to test for
it and `nz(x)` to replace it. A result that is not a finite number (division by zero,
logarithm of a negative number, overflow) is `na`.

## Operators

From the lowest priority to the highest:

| Operators | Meaning |
|---|---|
| `c ? a : b` | `a` where `c` is true, `b` elsewhere; chains to the right: `c1 ? a : c2 ? b : d` |
| `or` | 1 if either side is true |
| `and` | 1 if both sides are true |
| `not` | 1 if the value is false; applies to the whole comparison: `not a > b` is `not (a > b)` |
| `==` `!=` `<` `<=` `>` `>=` | 1 or 0; cannot be chained — write `a < b and b < c` |
| `+` `-` | |
| `*` `/` `%` | `%` is the remainder with the sign of the left side; division by zero gives `na` |
| `-x` `+x` | |
| `^` | Power; `2 ^ 3 ^ 2` is `2 ^ 9`, `-2 ^ 2` is `-4` |
| `x[n]` | The value `n` candles back; `n` is a single number from 0 (fractions are rounded down). The first `n` candles are `na` |

Parentheses group as usual. There is no `&&`, `||`, `!` — use the words.

## Built-in series

| Name | |
|---|---|
| `open`, `high`, `low`, `close` | Candle prices |
| `volume` | Volume (`na` where the data has none) |
| `hl2` | `(high + low) / 2` |
| `hlc3` | `(high + low + close) / 3` |
| `ohlc4` | `(open + high + low + close) / 4` |
| `tr` | True range: the largest of `high - low`, `abs(high - close[1])`, `abs(low - close[1])`; `high - low` on the first candle |
| `time` | Candle time, milliseconds since 1970 (UTC) |
| `index` | Candle number, from 0 |

## Functions

`x`, `a`, `b` are series or numbers; `length` is a single number of candles, from 1
(fractions are rounded down). Arguments may be given by name: `ema(close, length = 20)`.

### Averages

| Function | |
|---|---|
| `sma(x, length)` | Simple average of the last `length` values |
| `ema(x, length)` | Exponential average, factor `2 / (length + 1)`, starts from the simple average of the first `length` values |
| `rma(x, length)` | Wilder's smoothing, factor `1 / length`, same start |
| `wma(x, length)` | Linearly weighted average, the latest value has the largest weight |
| `hma(x, length)` | Hull average: `wma(2 × wma(x, length / 2) − wma(x, length), √length)` — less lag, still smooth |
| `dema(x, length)` | Double exponential average: `2 × ema − ema(ema)` |
| `tema(x, length)` | Triple exponential average: `3 × ema − 3 × ema(ema) + ema(ema(ema))` |
| `linreg(x, length)` | The end point of the least squares line through the last `length` values (the linear regression curve) |

### Windows and history

| Function | |
|---|---|
| `highest(x, length)` | Largest of the last `length` values |
| `lowest(x, length)` | Smallest of the last `length` values |
| `sum(x, length)` | Sum of the last `length` values |
| `stdev(x, length)` | Standard deviation of the last `length` values (population: divided by `length`) |
| `change(x, length?)` | `x - x[length]`; `length` is 1 by default |
| `roc(x, length?)` | Rate of change in percent: `(x - x[length]) / x[length] * 100` |
| `cum(x)` | Running total from the first candle; `na` values are skipped |

`sma`, `wma`, `sum`, `stdev`, `highest`, `lowest` give `na` until the window holds
`length` values in a row without a gap. `ema` and `rma` skip gaps and keep their state.

### Indicators

| Function | |
|---|---|
| `rsi(x, length)` | Relative Strength Index on Wilder's smoothing, 0–100 |
| `tr()` | Same as the series `tr` |
| `atr(length)` | Average true range: `rma(tr, length)` |

MACD is two `ema` and a subtraction, Bollinger Bands are `sma` and `stdev` — see the
[examples](#examples).

### Conditions

| Function | |
|---|---|
| `crossover(a, b)` | 1 on the candle where `a` rises above `b`: `a > b` now and `a <= b` one candle back |
| `crossunder(a, b)` | 1 on the candle where `a` falls below `b` |
| `cross(a, b)` | 1 on either of the two |
| `barssince(condition)` | Candles since `condition` was last true (0 on that candle); `na` before the first time |
| `valuewhen(condition, x, nth?)` | `x` on the candle where `condition` was true most recently (`nth` = 0), the time before (1), and so on |
| `na(x)` | 1 where `x` is `na` |
| `nz(x, replacement?)` | `x`, with `na` replaced by `replacement` (0 by default) |

### Math

| Function | |
|---|---|
| `abs(x)`, `sign(x)` | Absolute value; sign as -1, 0, 1 |
| `min(a, b, …)`, `max(a, b, …)`, `avg(a, b, …)` | Smallest, largest and average of 2–10 values, candle by candle |
| `round(x, digits?)`, `floor(x)`, `ceil(x)` | Rounding; `round` goes half away from zero, `digits` (0–10) is the number of decimals |
| `sqrt(x)`, `pow(x, power)`, `exp(x)`, `log(x)`, `log10(x)` | Root, power, exponent, natural and decimal logarithm; outside the domain — `na` |

A math function of single numbers gives a single number: `sqrt(input(20))` can be used
as a length.

## Output

| Function | |
|---|---|
| `plot(series, title?, color?, width?, style?, join?)` | A line. `width` is 1–8, `style` is `"solid"`, `"dashed"` or `"dotted"`. A line breaks where the series has no value; `join = true` carries it on over those candles |
| `hist(series, title?, color?)` | Columns from zero |
| `hline(value, title?, color?, width?, style?)` | A horizontal level; `value` is a single number, the default style is `"dashed"` |
| `marker(condition, shape?, title?, color?, position?)` | A mark on every candle where `condition` is true. `shape`: `"up"` (default) — an arrow under the candle, `"down"` — above it; `"circle"`, `"square"`, `"diamond"`, `"cross"`, `"xcross"`, `"flag"` — above it. `position` (`"above"` or `"below"`) puts any shape on the other side |
| `label(when, text, value?, y?, position?, shape?, color?, textcolor?, size?, digits?)` | A text on every candle where `when` is true, see [Labels](#labels) |
| `fill(a, b, color?, opacity?, when?)` | The area between two lines (or a line and a level), see [Areas and candle colors](#areas-and-candle-colors) |
| `background(when, color?, opacity?)` | The column of every candle where `when` is true, through the whole pane |
| `barcolor(color, when?)` | Paints the candles themselves (a script over the price only) |
| `table(x, title?, color?, digits?)` | A row "title — value of the last candle" in a small table in the top right corner of the pane, see [The table](#the-table) |
| `alert(when, text?, value?)` | A signal for alerts: true on every candle where `when` is true. Draws nothing; an alert set on the script tells you, with `text`, where `{value}` becomes `value` on that candle (the close by default). See [Alerts](#alerts) |

- A plot without a title is named after the variable: `plot(signal)` is titled `signal`.
- A color is `"#rgb"`, `"#rrggbb"`, `"#rrggbbaa"` or one of the names: `red`, `green`,
  `blue`, `orange`, `yellow`, `purple`, `pink`, `teal`, `aqua`, `lime`, `gray`, `white`,
  `black`. Without a color the chart picks one from its palette.
- The color of `plot` and `hist` may change from candle to candle:
  `hist(delta, color = delta > 0 ? "green" : "red")`.
- Titles, widths, styles and shapes are written in place (they are known before the
  calculation); a title or a color may also come from a name: `up = "#26a69a"`.

### Labels

```
label(crossover(r, 70), "RSI {}", r, digits = 0)
label(move >= 3, "{+}%", move, color = "green", shape = "box")
label(cond, close > open ? "Up" : "Down", position = "below")
```

- **Where.** Above the candle (`position = "above"`, the default) or under it
  (`"below"`); with `y` — at that value instead of the candle: `label(cond, "Top", y = high)`.
  In a pane of its own (no candles there) a label without `y` stands at the top or the
  bottom edge. Several labels and marks of one candle stack away from it.
- **The value.** `"{}"` in the text (or `"{value}"`, as in `alert()`) is replaced by `value`, `"{+}"` — by the value with
  its sign (`+3.4%`, `−1.2%`); a value with no place in the text goes after it
  (`label(cond, "RSI", r)` → `RSI 72.4`). `digits` (0–10) is the number of decimals; by
  default as many as the size of the value needs, without trailing zeros, and a value of
  a million and more is shortened (`1.2M`). Numbers are written the way the chart's
  language writes them (`72,4` in Russian, French and Spanish). A text that asks for a
  value without a `value` is an error (`E_LABEL_VALUE`).
- **The text** is up to 40 characters, written in place or taken from a name; it may
  differ from candle to candle: `close > open ? "Up" : "Down"`. It is drawn on the
  chart's canvas as plain text: `"<b>"` is shown as those three characters.
- **The look.** `shape`: `"callout"` — a plate with a pointer to the candle (default),
  `"box"` — a plate, `"text"` — the bare text. `color` is the color of the plate (it may
  depend on the candle; by default red-ish above a candle and green-ish under it, from
  the chart's theme), `textcolor` — of the text (by default white or dark, whichever
  reads better on the plate), `size` — `"small"`, `"normal"` (default) or `"large"`.
- **How many are drawn.** A label is computed for every candle where the condition is
  true, but the chart draws the newest ones first: at most 200 labels with a text on the
  screen per indicator; a label that would cover one already drawn, and every one past
  the 200, becomes a small dot of its color (up to 2,000) — zoom in to read them.

### Areas and candle colors

```
fill(fast, slow)                                       // up-colored where fast is above slow, down-colored below
fill(fast, slow, color = fast > slow ? "green" : "red", opacity = 20)
fill(r, 70, color = "red", when = r > 70)              // only where RSI is above 70
background(close > sma(close, 50), "green", 8)
barcolor(close > open ? "teal" : "orange", volume > 2 * sma(volume, 20))
```

- `fill(a, b)` colors the area between two series (or a series and a number). Without
  a color it takes the theme's up color where `a` is above `b` and the down color where
  it is below, and the edge between the two is the crossing of the lines. `color` may
  depend on the candle; `when` limits the area to the candles where it is true.
- `background(when)` colors the column of the candle through the whole pane; neighbouring
  columns of one color merge. Without a color it takes the theme's accent.
- `opacity` is a percent, 1–100, written in place; by default 20 for `fill()` and 12 for
  `background()`. A color with its own transparency (`"#26a69a40"`) keeps it unless
  `opacity` is given — then the two multiply.
- Areas are drawn behind the candles and the lines.
- `barcolor(color, when?)` paints the candles of the chart on the candles where `when`
  is true (every candle without `when`). The candles are on the price chart, so a script
  with `barcolor()` must say `overlay(true)` (`E_LABEL_OVERLAY` otherwise); a later
  `barcolor()` paints over an earlier one. Chart kinds without candles (line, area and
  the like) are not painted.

### The table

```
table(rsi(close, 14), "RSI", digits = 1)
table(roc(close, 1), "Day, %", color = close > close[1] ? "green" : "red", digits = 2)
```

Every `table()` adds a row to a small table in the top right corner of the script's
pane: the title (by default the name of the series) and the value of the last candle —
during [bar replay](API.md#bar-replay), of the last candle shown. `color` is the color of
the value (of the last candle, if it depends on the candle), `digits` — as in `label()`.
Tables of several scripts in one corner stack one under another.

### Small charts and phones

What a script draws gets smaller with the chart. On the small charts of big layouts
(a price pane narrower than 420 px or lower than 150 px on a computer) and on any chart
narrower than 240 px or lower than 100 px, labels become dots, marks and levels lose
their titles, tables are not drawn and areas are a third paler: the candles stay
readable. On a phone (a screen up to 640 px wide) the texts stay, a size smaller.

## Alerts

A script can tell when something worth an alert happens — `alert(when, text, value)`:

```fcs
overlay(true)
title("MA cross alerts")
fast = ema(close, input(9, "Fast", 1, 500))
slow = ema(close, input(21, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red", 2)
alert(crossover(fast, slow), "Fast EMA crossed above the slow one at {value}")
alert(crossunder(fast, slow), "Fast EMA crossed below the slow one at {value}")
```

- `when` is a condition: the signal is there on **every** candle where it is true. For
  a single moment write the moment itself — `crossover(a, b)`, `close > upper and
  close[1] <= upper[1]` — not a state like `close > upper`.
- `text` is a text in quotes (up to 80 characters); `{value}` in it becomes the number
  `value` gave on that candle — the close when `value` is left out:
  `alert(rsi(close, 14) > 70, "RSI is {value}", value = rsi(close, 14))`.
- `alert()` draws nothing and needs nothing else to be drawn: a script of alerts only is
  a valid script.
- The signals are set as alerts from the chart: the bell in the legend of the
  indicator, or the alerts window → "Alert on an indicator" → the script → "Signal: …".
  Once or every time, at the close of the candle or within it — as for any other alert.
  A line of the script (`plot`, `hline`) can be watched too: crossing a number, the
  price, another line of the same script, entering or leaving a range.
- **Where it is checked.** An alert on a script is checked by the host of the terminal
  (on the site — its server, while the page is closed) on the same candles a freshly
  opened chart gets. The alert keeps a copy of the script — its text and the values of
  its inputs at the moment it was set: editing the script later does not change the
  alert, and the alerts window offers to update it. The host counts the copy with a
  work budget twenty times smaller than the editor's (`SCRIPT_ALERT_LIMITS` in
  `src/script-alerts.js`): a script that does not fit is refused, and one that keeps
  failing is paused with the reason.
- **A strategy is counted from a fixed candle.** The position of a strategy depends on
  the candle its count starts from (the size of an order taken from the equity,
  counters, `var`). So the host does not count it on the latest candles of the series,
  which move with every check: it keeps the time of the first candle of the count (an
  anchor) and starts from it every time, as a chart that was opened once and left open
  would. When the anchor comes close to the start of the series, the host counts a
  fresh, later window too and moves to it only when both counts hold the same position
  (`state` of `runForAlert` — `strategyState`: side, entry time and entries of the open
  position, the latest trades) and give the same signal now. A fill already sent is
  never sent again; after a move, the size of later orders comes from the equity of
  the fresh window. An alert without an anchor yet is first counted on the whole series,
  as before. A series that is markedly shorter than usual for one check (the host could
  not load the full history in time) does not move the anchor.
- In a strategy `alert()` works the same way, and `when` may follow the state of the
  position: `alert(position_size > 0 and position_size[1] == 0, "Entered at {value}")`.

## Settings

| Function | |
|---|---|
| `input(default, title?, min?, max?, step?)` | A parameter the user can change without editing the script; returns a single number |
| `overlay(on)` | `overlay(true)` draws over the price; by default the script gets its own pane |
| `title(text)` | The name of the indicator |

`input` arguments are numbers written in place. A default without a fraction (`14`)
makes a whole-number parameter, a default with one (`2.0`) or a fractional `step` — a
fractional one. Values outside `min`…`max` are moved to the nearest bound.

```
len  = input(20, "Length", 2, 500)
mult = input(2.0, "Deviation", min = 0.5, max = 10, step = 0.5)
```

## Other symbols and intervals

| Function | |
|---|---|
| `other(x, symbol?, interval?)` | The formula `x` calculated over the candles of another symbol and/or another interval, and put on the candles of this chart |

```
spy = other(close, "SPY")                          // another symbol, the chart's interval
day = other(sma(close, 20), interval = "1d")       // this symbol, daily candles
week_high = other(high, "SPY", "1w")               // both
```

- `symbol` is written the way the datafeed of the terminal names it (`"SPY"`,
  `"NASDAQ:AAPL"`, `"BTCUSDT"` — whatever the symbol search of the chart gives); `""` or
  no `symbol` — the chart's own. `interval` is an interval id — `1min`, `5min`, `15min`,
  `30min`, `1h`, `4h`, `1d`, `1w`, `1mo` or a custom one like `45min`, `3h`, `2d`, `3mo`;
  `""` or no `interval` — the chart's. At least one of the two must be given.
- Both are texts in quotes, or names given a text in quotes: they must be known before
  the calculation, because the terminal loads those candles first. One script reads at
  most 8 different pairs of a symbol and an interval.
- `x` is any formula: built-in series, functions, `input()`, names. A name stands for its
  formula there — with `fast = ema(close, 12)`, `other(fast, "SPY")` is the EMA of SPY,
  not the chart's EMA moved to SPY's candles. `x` cannot contain another `other()` and,
  in a strategy, the [state of the position](#the-state-of-the-position).
- While the candles are on the way, the indicator waits — its legend says "loading
  data…" — and draws nothing rather than a line without them. A symbol the datafeed
  does not know, an interval it has no candles of, a failed request — an error in the
  legend and in the editor (`E_DATA_MISSING`, `E_DATA_NO_INTERVAL`, `E_DATA_FAILED`).

### Which candle goes where: nothing from the future

On every candle of the chart `other()` gives the value of the **latest candle of the
other series that is complete by the end of this candle**:

- **A longer interval** — the last finished one. On an hourly chart
  `other(close, interval = "1d")` is yesterday's close all day long, and today's close
  appears on the first candle after the day is over: the daily candle is finished only
  then. The value does not change after the fact, and a strategy cannot trade today on
  today's daily close. There is no mode that shows the candle being built.
- **The same interval** — the candle of the same period: a daily chart of one market
  with the daily candles of another one match by date.
- **A shorter interval** is not allowed (`E_DATA_LOWER`): many of its candles fall into
  one candle of the chart, and the history of short intervals is usually days long.
- **Another schedule.** A market that is closed keeps its last value: on a holiday of
  one exchange, on the weekend of a cryptocurrency chart, in a gap in the data. Before
  the first candle of the other series — `na`.
- **Times.** A candle's end is the end of its period: an hour after an hourly candle
  opens, midnight UTC after a daily one, Monday after a weekly one; a custom N-day
  candle ends when the next one opens. Daily candles of all markets are dated by their
  day in UTC, so the daily candles of two exchanges of the same date are matched even
  when one of them closes a few hours later.
- **Bar replay.** The chart and every other series end at the replay moment: only
  candles complete by then are given to the script.

```
title("Correlation with SPY")
len = input(50, "Candles", 5, 500)
a = roc(close, 1)
b = roc(other(close, "SPY"), 1)
cov = sma(a * b, len) - sma(a, len) * sma(b, len)
plot(cov / (stdev(a, len) * stdev(b, len)), "Correlation", "teal")
hline(0)
```

## Examples

The editor opens an example with its title, the names of its inputs and lines and the texts
of its alerts in the language of the terminal (`exampleSource(key, T)` of the `scripts`
module: a text in quotes changes, the code does not). Below — the English texts.

### Bollinger Bands

```fcs
overlay(true)
title("Bollinger Bands")
len = input(20, "Length", 2, 500)
mult = input(2.0, "Deviation", 0.5, 10)
basis = sma(close, len)
dev = mult * stdev(close, len)
plot(basis, "Basis", "orange")
plot(basis + dev, "Upper", "blue")
plot(basis - dev, "Lower", "blue")
```

### Moving average cross with markers

```fcs
overlay(true)
title("MA cross")
fast = ema(close, input(9, "Fast", 1, 500))
slow = ema(close, input(21, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red", 2)
marker(crossover(fast, slow), "up", "Buy", "green")
marker(crossunder(fast, slow), "down", "Sell", "red")
```

### RSI with levels

```fcs
title("RSI")
len = input(14, "Length", 2, 200)
top = input(70, "Overbought", 50, 100)
bottom = input(30, "Oversold", 0, 50)
r = rsi(close, len)
plot(r, "RSI", color = r > top ? "red" : r < bottom ? "green" : "purple")
hline(top, "Overbought", "gray")
hline(bottom, "Oversold", "gray")
hline(50, style = "dotted")
```

### MACD with a colored histogram

```fcs
title("MACD")
macd = ema(close, input(12, "Fast")) - ema(close, input(26, "Slow"))
signal = ema(macd, input(9, "Signal"))
delta = macd - signal
plot(macd, "MACD", "blue")
plot(signal, "Signal", "orange")
hist(delta, "Histogram", color = delta >= 0 ? (delta > delta[1] ? "green" : "lime") : (delta < delta[1] ? "red" : "pink"))
hline(0)
```

### Volume spikes on a price channel

```fcs
overlay(true)
len = input(20, "Channel", 2, 500)
upper = highest(high, len)[1]
lower = lowest(low, len)[1]
busy = volume > 2 * sma(volume, len)
plot(upper, "Upper", "teal")
plot(lower, "Lower", "teal")
marker(close > upper and busy, "up", "Breakout")
marker(close < lower and busy, "down", "Breakdown")
```

### Labels on RSI extremes

```fcs
overlay(true)
title("RSI labels")
len = input(14, "Length", 2, 200)
top = input(70, "Overbought", 50, 100)
bottom = input(30, "Oversold", 0, 50)
r = rsi(close, len)
label(crossover(r, top), "RSI {}", r, color = "red", digits = 0)
label(crossunder(r, bottom), "RSI {}", r, position = "below", color = "green", digits = 0)
table(r, "RSI", color = r > top ? "red" : r < bottom ? "green" : "gray", digits = 1)
```

### A cloud between moving averages

```fcs
overlay(true)
title("MA cloud")
fast = ema(close, input(20, "Fast", 1, 500))
slow = ema(close, input(50, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red")
fill(fast, slow, color = fast > slow ? "green" : "red", opacity = 20)
```

### Trend background and big moves

```fcs
overlay(true)
title("Trend background")
trend = sma(close, input(50, "Trend", 2, 500))
big = input(3.0, "Big move, %", 0.5, 50)
move = roc(close, 1)
plot(trend, "Trend", "gray")
background(close > trend, "green", 8)
background(close < trend, "red", 8)
label(move >= big, "{+}%", move, color = "green", digits = 1, shape = "box")
label(move <= -big, "{+}%", move, position = "below", color = "red", digits = 1, shape = "box")
```

### Relative strength to an index

How much the symbol is ahead of the index over the last N candles, in percent. In the
editor the index is the one the terminal suggests; change `"SPY"` to any other symbol.

```fcs
title("Relative strength")
len = input(20, "Candles", 1, 500)
market = other(close, "SPY")
mine = roc(close, len)
theirs = roc(market, len)
hist(mine - theirs, "Ahead of the index, %", color = mine > theirs ? "green" : "red")
hline(0)
```

### Daily levels on an intraday chart

The 20-day average and the high and the low of the last finished day, on any interval
shorter than a day.

```fcs
overlay(true)
title("Daily levels")
len = input(20, "Days", 1, 500)
plot(other(sma(close, len), interval = "1d"), "Daily average", "orange", 2)
plot(other(high, interval = "1d"), "High of the last day", "green", style = "dashed")
plot(other(low, interval = "1d"), "Low of the last day", "red", style = "dashed")
```

## Strategies

A strategy is a script that places orders. The tester walks through the candles of the
chart's history, fills the orders by the rules below and shows what would have
happened: every trade, the equity curve with its drawdown, and a summary — net profit,
share of winning trades, profit factor, the deepest drawdown, the average trade and a
comparison with simply buying and holding.

```fcs
strategy(capital = 10000, size = 100, commission = 0.1)
title("MA cross strategy")
fast = ema(close, input(9, "Fast", 1, 500))
slow = ema(close, input(21, "Slow", 1, 500))
plot(fast, "Fast", "green")
plot(slow, "Slow", "red", 2)
long(crossover(fast, slow))
exit(crossunder(fast, slow))
exit(loss = input(5.0, "Stop, %", 0.5, 50))
```

A script becomes a strategy when it calls `strategy()` (once, anywhere in the text) and
has at least one order. Everything else — formulas, `input()`, `plot()` — works as in an
indicator; a strategy does not have to draw anything. Its lines go over the price
unless the script says `overlay(false)`.

**A test of the past is not a forecast.** Real orders are filled at other prices and
at other moments, and a strategy that was profitable on history may lose money
tomorrow. The rules below are chosen so that the tester does not flatter a strategy,
but it remains a model.

### Settings

| Function | |
|---|---|
| `strategy(capital?, size?, sizing?, commission?, slippage?, lot?)` | Makes the script a strategy and sets the terms of the test |

| Argument | Default | |
|---|---|---|
| `capital` | 10000 | Starting capital, from 1 to 1,000,000,000 |
| `size` | all the equity | Size of one order; what the number means is set by `sizing` |
| `sizing` | `"percent"` | `"percent"` — percent of the current equity (0.01–100), `"cash"` — an amount of money, `"units"` — a number of shares, contracts or coins |
| `commission` | 0 | Percent of the value of every fill, entry and exit alike, 0–50 |
| `slippage` | 0 | Percent of the price lost by every market and stop fill, 0–50 |
| `lot` | 0 | Step of the quantity: an order is rounded down to a whole number of lots; 0 — no rounding |

All arguments except `sizing` are single numbers, so they may come from `input()` and
be changed without editing the script:
`strategy(capital = input(10000, "Capital"), commission = input(0.1, "Commission, %"))`.

There is no leverage: an order is cut down to what the current equity can buy. One
position at a time: an order in the direction of the open position adds nothing to it.

### Orders

| Function | |
|---|---|
| `long(when, size?, limit?, stop?)` | Buy: open a long position, or turn a short one into a long one |
| `short(when, size?, limit?, stop?)` | Sell short: open a short position, or turn a long one into a short one |
| `exit(when?, stop?, target?, loss?, profit?, trail?)` | Close the position |

An order is placed on every candle where `when` is true (any number except 0 and `na`)
and **lives for one candle — the next one**. If the condition holds on the next candle
too, the order is simply placed again, with the prices of that candle. So
`long(true, stop = highest(high, 20))` keeps a buy order at the top of a channel on
every candle, and `long(crossover(fast, slow))` buys once, after the candle of the
crossing.

`long()` and `short()`:

- without a price — a market order: filled at the open of the next candle;
- `limit = price` — a limit order: a buy is filled when the price falls to `price` or
  lower, a sell — when it rises to `price` or higher;
- `stop = price` — a stop order: a buy is filled when the price rises to `price` or
  higher, a sell — when it falls to `price` or lower. `limit` and `stop` cannot be
  given together;
- `size` — the size of this order instead of the strategy's (in the same `sizing`);
  `na` means "as in `strategy()`", zero or less places no order.

An order against the open position reverses it: the position is closed and the opposite
one is opened at the same price.

`exit()`:

- `exit(when)` — closes the position at the open of the next candle;
- `stop = price` — a stop: a long position is closed when the price falls to `price`, a
  short one — when it rises to it;
- `target = price` — a target: a long position is closed when the price rises to
  `price`, a short one — when it falls to it;
- `loss = percent`, `profit = percent` — the same as a stop and a target, counted from
  the entry price of the position, so they suit both directions and work from the very
  candle of the entry;
- `trail = percent` — a trailing stop: it follows the best price since the entry (the
  highest high of a long position, the lowest low of a short one) at this distance. The
  level moves once a candle, at its close;
- with any of the prices, `when` only says on which candles the stop and the target
  are placed (by default — on every candle); an `exit()` that should close at the market
  is a separate call.

Several `exit()` calls work together: of several stops the one nearest to the price is
used, of several targets — the nearest one. A price that is `na`, zero or negative
places no order.

### The state of the position

| Name | At the close of the candle |
|---|---|
| `position_size` | Units held: above zero — a long position, below zero — a short one, 0 — none |
| `position_price` | The entry price of the position, with slippage; `na` without a position |
| `position_bars` | Candles since the entry, 0 on the candle of the entry; `na` without a position |
| `open_profit` | Profit of the open position, before the exit commission; 0 without a position |
| `equity` | Capital plus the profit of the closed trades plus `open_profit` |

They are series like `close`, but they exist only in a strategy and are known only as
the test goes, candle by candle. In an order they can be used directly, in arithmetic,
comparisons, `? :`, math functions and with `[n]`:

```
long(crossover(fast, slow) and position_size == 0)
exit(stop = position_size > 0 ? position_price * 0.95 : position_price * 1.05)
exit(position_bars >= 10)
exit(open_profit < -200)
just_opened = position_size != 0 and position_size[1] == 0
```

A function that needs history — `sma()`, `highest()`, `crossover()`, `barssince()` and
the like — cannot be applied to the state inside an order (`E_ORDER_STATE`): for that
the whole test would have to be known in advance. For drawing there is no such limit:
`plot(sma(equity, 20))` and `plot(close, color = position_size > 0 ? "green" : "gray")`
are calculated after the test.

A stop written through `position_price` starts working on the candle after the entry
(on the candle of the signal there is no position yet, so the price is `na`); `loss`,
`profit` and `trail` protect the position from the entry candle on.

### How orders are filled

1. **No looking ahead.** A script sees a candle only after it has closed. An order
   placed on a candle is filled on the next one at the earliest; the order placed on
   the last candle is never filled.
2. **Market orders** are filled at the open of the next candle.
3. **Stops and limits** are filled inside the candle when their price is within its
   range — at that price. If the candle opens beyond the price (a gap), the order is
   filled at the open: a stop gets a worse price than asked, a limit a better one. A
   limit order is considered filled as soon as the price touches it.
4. **Inside a candle** the price is taken to go from the open to one extreme, then to
   the other, then to the close. With a position open, the extreme that is worse for
   it comes first — so **when both the stop and the target are within one candle, the
   stop is filled**. Without a position, the extreme nearer to the open comes first.
5. **On the candle of the entry** a stop or a target that is already on the wrong side
   of the entry price is skipped: it was set before the entry was known. On the next
   candle it works as usual.
6. **Slippage** is charged on every market and stop fill: a buy is filled higher, a
   sell lower by the given percent. Limit fills have none.
   **Commission** is charged on the value of every fill.
7. **The same candle.** An order in the direction of the position that was open when
   the order was placed is ignored, so a position closed on a candle is not reopened on
   the same candle by the same signal. Of two opposite market orders of one candle the
   one written later in the script is filled.
8. **The position still open after the last candle** is not a trade yet: it is shown
   separately and valued at the last close.
9. **An empty account.** If a short position loses the whole equity, it is closed at
   the close of that candle and the test places no more orders.
10. A candle without prices (a hole in the data) fills nothing.

Lines that a strategy draws on the chart are calculated on the candles the chart has
loaded, while the tester takes as much history as it can get, so a line that depends on
the position (`plot(equity)`, a stop drawn from `position_price`) may differ from the
report at the left edge of the chart.

### Strategy examples

The moving average cross at the top of this section and the two below are in the
editor's "Examples" list.

#### Channel breakout

```fcs
strategy(capital = 10000, size = 100, commission = 0.1)
title("Channel breakout")
entry = input(20, "Entry channel", 2, 500)
out = input(10, "Exit channel", 2, 500)
upper = highest(high, entry)
lower = lowest(low, out)
plot(upper, "Upper", "teal")
plot(lower, "Lower", "orange")
long(true, stop = upper)
exit(stop = lower)
```

#### RSI reversal

```fcs
overlay(false)
strategy(capital = 10000, size = 100, commission = 0.1)
title("RSI reversal")
len = input(14, "Length", 2, 200)
bottom = input(30, "Buy above", 1, 50)
top = input(70, "Sell below", 50, 99)
r = rsi(close, len)
plot(r, "RSI", "purple")
hline(bottom, "Buy", "green")
hline(top, "Sell", "red")
long(crossover(r, bottom))
exit(crossunder(r, top))
exit(loss = input(8.0, "Stop, %", 0.5, 50))
```

## Using the engine

```js
import { compile } from './src/script.js';

const script = compile(source);
if (!script.ok) {
  // [{ line, col, code, message, args }] — positions are 1-based
  console.log(script.errors);
} else {
  script.inputs;   // [{ id, title, default, min, max, step, integer }]
  script.meta;     // { overlay: boolean, title: string }
  script.outputs;  // what the script draws, known before the first run (see below)
  script.strategy; // true when the script is a strategy

  const out = script.run(bars, [20, 2]);
  // {
  //   ok: true, errors: [], inputs: [20, 2], ops: 165000,
  //   plots:   [{ type: 'line' | 'hist', title, color, dynamicColor, width, style,
  //               values: [null, …, 101.5, …],          // one per bar, null = no value
  //               colors: ['#26a69a', …] }],            // only when the color changes per bar
  //   hlines:  [{ value, title, color, width, style }],
  //   markers: [{ shape: 'up' | 'down' | …, position: 'below' | 'above', title, color, at: [17, 42] }],  // bar indexes
  //   alerts:  [{ title, text, freq, at: [17, 42], values: [101.5, 99.2] }],  // signals of alert(): bars and values there
  //   // only when the script has them:
  //   labels:      [{ text, texts?, values?, y?, position, shape, size, color, colors?, textColor, digits, at }],
  //   fills:       [{ a: [...], b: [...], color, colors?, opacity, when? }],
  //   backgrounds: [{ at, color, colors?, opacity }],
  //   barColors:   ['#26a69a', null, …],                  // one per bar
  //   objects:     { tables: [{ position: 'top-right', cells: [...] }] },   // the rows of table()
  // }
}
```

- `bars` are the library's bar objects: `{ timestamp, open, high, low, close, volume? }`,
  oldest first (`calc.toBars(rows)` makes them from API rows). A missing or non-numeric
  field is `na` on that candle.
- `inputValues` is an array in the order of `script.inputs`, or an object by input `id`
  (the `id` is the name the input was assigned to, otherwise `input1`, `input2`, …).
  Missing and non-numeric values fall back to defaults; `out.inputs` are the values
  actually used.
- `script.outputs` is `{ plots, hlines, markers, alerts }` with the same entries as in
  the result, in the same order, without `values`, `value` and `at` — enough to create
  the indicator before any data arrives. `color` is `'#hex'` or `null` (pick your own);
  `dynamicColor: true` means the result will carry `colors`. A script with labels,
  areas, candle colors or a table also has `labels`, `fills`, `backgrounds`, `bars` and
  `table` there.
- An entry of `alerts` is `{ title, text, freq }` — `title` and `text` as written,
  `freq` — how often the signal may fire when the script itself says so: `null` (the
  user chooses; always so for `alert()`), `'bar'` (once per candle, as soon as it comes
  true), `'close'` (once per candle, at its close), `'all'` (on every check). In the
  result it adds `at` (the candles) and `values` (the value there, `null` for none); an
  engine whose text differs from candle to candle adds `texts` — one per entry of `at`.
  `src/script-alerts.js` turns this into alert rules; another engine with the same
  `compile()` interface, `alerts` in this shape and `options.budget` honoured (a run
  over it fails with `E_BUDGET`) is checked the same way.
- The parts of the result after `alerts` are the output format any engine of the chart
  produces — the fields, the drawing objects (labels, lines, boxes, tables made on one
  candle and changed or deleted on later ones) and the helpers to make and draw them:
  [API.md, "Script output"](API.md#script-output).
- `compile` and `run` never throw. A failed run is
  `{ ok: false, errors: [...], plots: [], hlines: [], markers: [] }`.
- `run(bars, values, { budget })` lowers the work limit of one run (it cannot raise it).
- Titles are user text: put them on the page as text (`textContent`), never as HTML.

### Other symbols and intervals

A script with `other()` needs more candles than the chart's. The engine says which before
the run, you load them and pass them in (a script without `other()` has neither `requires`
nor `requests` — check `typeof script.requests === 'function'`):

```js
script.requires;   // as written: [{ symbol: 'SPY', interval: null }, { symbol: null, interval: '1d' }] — null is "the chart's"
const chart = { symbol: 'AAPL', interval: '1h' };
const asks = script.requests(values, chart);
// [{ key: 'SPY@1h', symbol: 'SPY', interval: '1h' }, { key: 'AAPL@1d', symbol: 'AAPL', interval: '1d' }]
const data = {};
for (const a of asks) data[a.key] = await loadBars(a.symbol, a.interval);   // bars, oldest first
const out = script.run(bars, values, { ...chart, data });
```

- `requests(values, chart)` gives concrete pairs, each once; an interval shorter than the
  chart's is left out (the run answers `E_DATA_LOWER`), and the chart's own symbol on its
  own interval may be left out of `data` — the run takes `bars`. Here the list depends
  only on the chart; `values` is there for engines whose symbols may come from parameters.
- `data[key]` is the bars, oldest first; `null` (or no key) — not loaded yet: the run
  fails with `E_DATA_WAIT` and you run it again when they arrive. You may also say why
  there are none: `{ error: 'missing' }` (no such symbol), `{ error: 'interval' }` (no
  candles on that interval), `{ error: 'limit', max }` (over your own cap of series),
  `{ error: 'failed' }` (the request failed) — the run reports `E_DATA_MISSING`,
  `E_DATA_NO_INTERVAL`, `E_DATA_TOO_MANY`, `E_DATA_FAILED` at the `other()` call.
- `symbol` and `interval` of the chart are required for such a script (`E_DATA_CHART`
  without them): the end of a chart's candle is known by its interval.
- Give only the candles that are complete by the moment you show (a bar replay): the
  engine never sees more than it was given.
- The alignment is a pure function you can use yourself:
  `alignIndex(chartTimes, chartTf, otherTimes, otherTf)` in `src/script-data.js` — for
  every chart candle the index of the other bar, `-1` before the first one
  ([the rules](#which-candle-goes-where-nothing-from-the-future)). With
  `{ lookahead: true }` it takes the bar that was open when the chart's candle opened,
  with its final values (that sees the future on history — only for a language that
  asks for it explicitly), with `{ gaps: true }` — only on the first candle after a bar
  became known. The same file holds the contract for any other engine with this
  interface: `concreteRequests`, `requestKey`, `DATA_LIMITS`, `DATA_ERRORS`. The loader
  the terminal uses — one store for all its charts, history back to the chart's first
  candle, refresh with the chart — is `src/script-feeds.js` (`createFeedStore`).

Also exported: `LIMITS`, `ERRORS` (code → English text with `{placeholders}`),
`FUNCTIONS` (`[{ name, args, group }]` for hints), `SERIES`, `STATE` (the series of the
position state), `SIZINGS`, `KEYWORDS`, `COLORS`, `colorOf(text)` and `SCRIPT_VERSION`.

### Testing a strategy

```js
import { backtest } from './src/backtest.js';

const test = backtest(source, bars, [9, 21, 5]);   // the text or the result of compile()
if (test.ok) {
  test.config;   // { capital, sizing, size, commission, slippage, lot } — as the test used them
  test.range;    // { from, to, bars }: the first and the last candle (ms) and their number
  test.trades;   // closed trades, oldest first:
  //   { side: 'long' | 'short', qty, entryIndex, entryTime, entryPrice, exitIndex, exitTime, exitPrice,
  //     reason: 'signal' | 'stop' | 'target' | 'trail' | 'reverse' | 'liquidation',
  //     profit, percent, fees, bars, equity }      // profit is net of both commissions; equity — after the trade
  test.open;     // the position still open after the last candle, or null:
  //   { side, qty, entryIndex, entryTime, entryPrice, profit, percent, bars }
  test.equity;   // equity at the close of every candle (one number per bar)
  test.stats;    // { capital, equity, profit, percent, openProfit, trades, wins, losses, winRate,
  //     grossProfit, grossLoss, profitFactor, average, averagePercent, averageWin, averageLoss, best, worst,
  //     maxDrawdown, maxDrawdownPercent, fees, averageBars, longs, shorts, longProfit, shortProfit }
  test.hold;     // "bought and held" on the same candles with the same costs: { qty, equity, profit, percent }
  test.skipped;  // orders that bought nothing (not enough equity for one lot)
  test.halted;   // true when the account was emptied and the test stopped trading
  test.output;   // the whole result of run(): the plots of the script
} else {
  test.why;      // 'errors' (see test.errors), 'not-strategy' or 'empty' (no candles)
}
```

- `profit` and `percent` of the report count closed trades only; the open position is
  `openProfit`. A figure that cannot be told is `null`: `winRate` and `average` without
  trades, `profitFactor` without losing trades.
- `maxDrawdown` is the deepest fall of the equity from its running peak, in money;
  `maxDrawdownPercent` — in percent of that peak (the two may come at different moments).
- `backtest()` never throws. The same numbers come from `compile(source).run(bars)` as
  `out.strategy` — `{ config, trades, open, equity, skipped, halted }` — and
  `measure(out.strategy)`; `drawdown(equity, capital)` and `buyAndHold(bars, config)`
  are exported too.
- A test of 20,000 candles takes 10–15 ms on a desktop and up to 90 ms on a slow phone
  (100,000 candles — 55–70 ms and up to 0.45 s), so it can run on the page itself, with
  no worker.

## Limits

A script that goes over a limit gets an error — it never hangs the page.

| Limit | Value |
|---|---|
| Script length | 20,000 characters |
| Size of the parsed script | 4,000 nodes (roughly: operators, names, numbers and calls) |
| Nesting of brackets and operators, length of one chain like `a + b + c + …` | 100 |
| Names | 200 |
| `input` calls | 16 |
| `plot` and `hist` calls together | 32 |
| `hline` calls | 32 |
| `marker` calls | 16 |
| `label` calls | 16 |
| Characters in the text of a `label` or the title of a `table` row | 40 |
| `fill`, `background` and `barcolor` calls together | 16 |
| `table` calls (rows) | 12 |
| Labels with a text on the screen, per indicator (the rest are dots, up to 2,000) | 200 |
| `alert` calls | 16 |
| `long`, `short` and `exit` calls together | 16 |
| Different pairs of a symbol and an interval in `other()` calls | 8 |
| Closed trades in one run of a strategy | 20,000 |
| Arguments of `min`, `max`, `avg` | 10 |
| Window length and history offset | 100,000 |
| Candles in one run | 100,000 |
| Work in one run | 20,000,000 elementary operations |

One pass over the candles costs one operation per candle; `wma` and `stdev` cost
`length` operations per candle; powers, exponents, logarithms and `rsi` count as 8. A
typical script on 5,000 candles takes 100,000–350,000 operations and about a
millisecond; the heaviest script the budget lets through runs for about 0.1 s. A
strategy adds 12 operations per candle for filling the orders and one for every value
that follows the state of the position. `other()` costs one operation per candle of the
other series and of the chart for the alignment, plus its formula over the other series;
the other series take part in the same work limit, and more than 100,000 of their
candles is `E_BARS`.

The terminal adds a cap of its own: all the scripts of one chart together read at most
12 other series (`features: { scripts: { series } }`, up to 40) — each of them is a
request on every refresh of the chart. A series over the cap is `E_DATA_TOO_MANY`.

## Errors

Every error has a stable `code`, a position (`line`, `col`), an English `message` and
`args` — the values substituted into the message, so an interface can translate the
text by code. The texts are in `ERRORS`.

| Code | Text |
|---|---|
| `E_TOO_LONG` | The script is longer than {max} characters |
| `E_CHAR` | Unexpected character "{text}" |
| `E_OPERATOR_WORD` | Use the words "and", "or", "not" instead of "{text}" |
| `E_STRING_OPEN` | The text in quotes is not closed |
| `E_STRING_LONG` | A text in quotes is longer than {max} characters |
| `E_NUMBER` | Bad number "{text}" |
| `E_NAME_LONG` | A name is longer than {max} characters |
| `E_UNEXPECTED` | Unexpected "{text}" |
| `E_UNEXPECTED_END` | The line ends too early |
| `E_CLOSE` | Missing "{text}" |
| `E_ASSIGN_COMPARE` | Use "==" to compare: "=" only gives a name to a value |
| `E_CHAIN_COMPARE` | Comparisons cannot be chained: join them with "and" |
| `E_RESERVED` | "{name}" is a reserved word and cannot be used as a name |
| `E_ASSIGN_BUILTIN` | "{name}" is a built-in series and cannot be reassigned |
| `E_UNKNOWN_NAME` | Unknown name "{name}" |
| `E_FUNCTION_VALUE` | "{name}" is a function: call it with parentheses |
| `E_UNKNOWN_FUNCTION` | Unknown function "{name}" |
| `E_NOT_FUNCTION` | "{name}" is a value, not a function |
| `E_ARG_COUNT` | {name}() takes at most {max} arguments |
| `E_ARG_MISSING` | {name}() needs the argument "{arg}" |
| `E_ARG_UNKNOWN` | {name}() has no argument "{arg}" |
| `E_ARG_TWICE` | {name}(): the argument "{arg}" is given twice |
| `E_ARG_ORDER` | Arguments without a name must come before the named ones |
| `E_ARG_NUMBER` | {name}(): "{arg}" must be a number or a series |
| `E_ARG_SCALAR` | {name}(): "{arg}" must be a single number, not a series |
| `E_ARG_LITERAL` | {name}(): "{arg}" must be a number written in place |
| `E_ARG_BOOL` | {name}(): "{arg}" must be true or false |
| `E_ARG_TEXT` | {name}(): "{arg}" must be a text in quotes |
| `E_ARG_COLOR` | {name}(): "{arg}" must be a color |
| `E_ARG_OPTION` | {name}(): "{arg}" must be one of: {list} |
| `E_ARG_RANGE` | {name}(): "{arg}" must be from {min} to {max} |
| `E_COLOR` | Bad color "{text}": use "#rrggbb" or a color name |
| `E_NEED_NUMBER` | A number or a series is expected here, not a text |
| `E_TERNARY_MIX` | Both results of "? :" must be numbers, or both must be texts |
| `E_NO_VALUE` | {name}() does not return a value |
| `E_NO_EFFECT` | This line does nothing: give the result a name or plot it |
| `E_LENGTH` | {name}(): the length must be from 1 to {max} |
| `E_OFFSET` | The offset in [] must be a single number from 0 to {max} |
| `E_INPUT_RANGE` | input(): the default value must be between min and max |
| `E_INPUT_STEP` | input(): the step must be greater than zero |
| `E_ONCE` | {name}() can be used only once |
| `E_NO_OUTPUT` | The script draws nothing: add plot(), hist(), hline() or marker() |
| `E_NODES` | The script is too large |
| `E_DEPTH` | The formula is too deep or too long: split it into several lines |
| `E_VARS` | Too many names: the limit is {max} |
| `E_INPUTS` | Too many inputs: the limit is {max} |
| `E_PLOTS` | Too many plots: the limit is {max} |
| `E_HLINES` | Too many horizontal lines: the limit is {max} |
| `E_MARKERS` | Too many marker sets: the limit is {max} |
| `E_BARS` | Too many candles: the limit is {max} |
| `E_BUDGET` | The script is too heavy for this number of candles |
| `E_NOT_COMPILED` | The script has errors and cannot run |
| `E_STRATEGY_ONLY` | "{name}" works only in a strategy: add strategy() to the script |
| `E_NO_ORDERS` | The strategy places no orders: add long(), short() or exit() |
| `E_ORDERS` | Too many order commands: the limit is {max} |
| `E_ORDER_PRICE` | {name}(): give "limit" or "stop", not both |
| `E_ORDER_STATE` | {name}(): "{arg}" cannot take a history function of the position state — only the state itself, arithmetic and [n] |
| `E_TRADES` | The strategy makes more than {max} trades: test fewer candles |
| `E_LABEL_CALLS` | Too many {name}() calls: the limit is {max} |
| `E_LABEL_TEXT` | {name}(): the text is longer than {max} characters |
| `E_LABEL_VALUE` | {name}(): the text asks for a value, but no value is given |
| `E_LABEL_OVERLAY` | {name}() colors the candles: add overlay(true) |
| `E_DATA_LIMIT` | A script may use at most {max} other symbols and intervals |
| `E_DATA_SYMBOL` | {name}(): "{text}" is not a symbol |
| `E_DATA_INTERVAL` | {name}(): "{text}" is not an interval: write 1min, 5min, 1h, 4h, 1d, 1w, 1mo or one of your own like 45min, 3h, 2d |
| `E_DATA_SAME` | {name}(): give another symbol or another interval |
| `E_DATA_NESTED` | {name}() cannot be used inside the formula of another {name}() |
| `E_DATA_STATE` | {name}(): the formula cannot use the state of the position |
| `E_DATA_LOWER` | {name}(): the interval {text} is shorter than the interval of the chart — use the same one or a longer one |
| `E_DATA_CHART` | {name}(): the symbol and the interval of the chart are not known |
| `E_DATA_WAIT` | Waiting for the data of {text} |
| `E_DATA_MISSING` | There is no symbol {text} |
| `E_DATA_NO_INTERVAL` | There are no bars of {text} |
| `E_DATA_FAILED` | Could not load the data of {text} |
| `E_DATA_TOO_MANY` | Too many other symbols and intervals on this chart: the limit is {max} |
| `E_ALERT_MANY` | Too many alert() calls: the limit is {max} |
| `E_INTERNAL` | Internal error |

`E_LENGTH`, `E_OFFSET`, `E_ARG_RANGE`, `E_BARS`, `E_BUDGET` and `E_TRADES` can also
come from `run()` — when a length or a setting of `strategy()` depends on an input, or
the script is too heavy for the number of candles; `E_NOT_COMPILED` is the answer of `run()` on a script that did not compile.
`E_DATA_LOWER`, `E_DATA_CHART`, `E_DATA_WAIT`, `E_DATA_MISSING`, `E_DATA_NO_INTERVAL`,
`E_DATA_FAILED` and `E_DATA_TOO_MANY` come only from `run()`: they depend on the chart and
on what the host loaded.
A run with an error returns no partial output.

## Safety

Scripts are text written by users, so the engine treats them as untrusted input:

- The source is never executed as JavaScript. It is split into tokens, parsed into a
  tree by a hand-written recursive-descent parser, and the tree is walked.
- The language has no member access and no values other than numbers, number series
  and short texts. Names are looked up only in `Map`s, so `constructor`, `__proto__`
  and the like are ordinary unknown names.
- The only texts that leave the engine are titles and label texts (with control
  characters removed, up to 80 and 40 characters) and colors, and colors are checked
  against the list above and returned as `#hex`. The chart draws texts on its canvas
  as plain text — a script cannot put markup on the page.
- Every size — source, tree, nesting, outputs, candles, work per run — is capped.
- A script names other symbols only as texts known before the run and never loads
  anything itself: the host decides what to load and gives the candles. The engine and
  `script-data.js` have no network, no timers and no DOM.
