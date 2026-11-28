# Fire Charts

A free trading chart terminal for the browser. Drop it into a page, give it your
data, and you get tabs, multi-chart layouts, drawing tools and 100 indicators —
the things charting platforms usually keep behind a subscription.

- **Free, MIT-0.** Use it in commercial products, modify it, ship it. No attribution,
  no link, no logo, no approval process.
- **Bring your own data.** A datafeed is two small functions: `resolveSymbol` and `getBars`.
- **No build step, no dependencies** besides the chart engine. Plain ES modules.
- **Runs Pine Script.** Paste an indicator or a strategy written in Pine Script (compatible
  with TradingView, versions 5 and 6) as it is — 86% of the open-source scripts we tried run
  unchanged. The library's own simple formula language is there too.
- **In production** on [BotHub FiRe](https://fire.bothub.chat/en/trading), where it runs
  the Trading section for stocks, currencies, commodities and crypto.

Русское описание — [README.ru.md](README.ru.md).

## What you get

| | |
|---|---|
| Tabs | Up to 40 tabs, each with its own layout; rename with a double click |
| Layouts | From 1 to 16 charts on screen: grids of 1, 2, 3, 4, 6, 8, 9, 12 and 16 and “one large and several small”, each chart with its own symbol and interval. The charts of a tab can share the symbol, the interval, the crosshair and the time position. Sixteen charts stay light: queued loading, one request for equal charts, thinned-out refreshes, a compact look for small charts — [docs/API.md](docs/API.md#layouts-and-links) |
| Intervals | 1 min … 1 month — whatever your datafeed offers — and custom ones: 45 minutes, 3 hours, 2 days, a quarter, a year or any other, built by the library from your ready-made intervals on the grid of the trading day; second-based ones if your datafeed has one-second bars; history loads as you scroll left |
| Chart types | 16: candles, hollow candles, bars, Heikin Ashi, high-low, columns, line, line with markers, step line, area, baseline, and with an axis of their own — Renko, line break, Kagi, point and figure, range bars (block by ATR or a fixed size) |
| Scales | Regular, logarithmic, percent |
| Comparison | Up to 5 other symbols as lines on the same chart; the scale turns to percent of the first visible candle and is rebased as you scroll and zoom. Different trading hours and holidays are aligned to the candles of the main symbol |
| Indicators | 100, up to 40 on one chart, in five sections. Trend: MA, EMA, WMA, HMA, VWMA, DEMA, TEMA, SMMA, KAMA, ALMA, ZLEMA, T3, McGinley, linear regression curve and channel, MA ribbon, MA cross, Ichimoku cloud, SuperTrend, Parabolic SAR, Chandelier Exit, Alligator, VWAP (with bands by session, week or month, and anchored to a date), ADX/DMI, Aroon, Vortex, CHOP (trend or range). Oscillators: RSI, MACD, Stochastic, Stochastic RSI, KDJ, CCI, Williams %R, Momentum, ROC, TRIX, Awesome and Accelerator, PPO, TSI, Ultimate, Chande, Connors RSI, Schaff Trend Cycle, Fisher, Relative Vigor, KST, Coppock, DPO, Elder Ray, Balance of Power, volatility squeeze. Volume: OBV, MFI, CMF, A/D, Chaikin, Force Index, Klinger, volume oscillator, relative volume, NVI, PVI. Volatility: Bollinger Bands, %B and bandwidth, Keltner and Donchian channels, Envelopes, ATR and ATR bands, historical volatility, Mass Index, Ulcer Index. Levels: pivot points (classic, Fibonacci, Camarilla, Woodie), previous day / week / month levels, 52-week high and low, auto Fibonacci, ZigZag, fractals, trading sessions. A dialog with search, favourites and a description of every indicator; labelled settings with ranges. The rarer half loads on demand — [docs/API.md](docs/API.md#indicators) |
| Drawing tools | 36: trend line, ray, extended line, arrow, horizontal and vertical lines/rays/segments, price line, parallel and price channels, Fibonacci retracement and extension, rectangle, circle, triangle, brush, text, labels, measure, long and short position, price range, date range, volume profile of a range, Elliott waves, chart patterns — [docs/API.md](docs/API.md#drawing-tools) |
| Positions | Long and short position: target and stop zones with price and percent, reward-to-risk ratio, position size from the account size and the risk per trade; the drawing marks which of the two the price reached first |
| Waves and patterns | Elliott impulse, correction and triangle; ABCD and XABCD with leg ratios and the names of the classic harmonic patterns; head and shoulders with the neckline; triangle; three drives |
| Indicator templates | Save the set of indicators of a chart under a name and put it on another chart or on every chart of the tab in one click; four built-in sets (trend, momentum, volatility, volume), a default set for new charts — [docs/API.md](docs/API.md#indicator-templates) |
| Volume profile | Volume by price for the bars on screen: histogram along the edge of the chart, point of control (POC), value area (VAH/VAL), settings for rows, side and width. A drawing tool gives the profile of any span you pick |
| Price levels from your data | Give a `levels` provider and get horizontal lines with labels at the price axis — support and resistance, targets, option walls. Labels never overlap, groups of levels are switched on and off in a menu — [docs/API.md](docs/API.md#price-levels-providerslevels) |
| Your own indicators | Write an indicator as a few formulas — `plot(ema(close, 12) - ema(close, 26))` — in the built-in editor: line numbers, errors by line and column in the user's language, a cheat sheet, ready-made examples (MACD, Bollinger Bands, a moving average cross with marks, RSI with levels, RSI labels, a cloud between averages). A script draws lines, columns, levels and marks, labels with numbers at the candles (`RSI 72`, `+3.4%`), areas between lines and backgrounds, candle colors and a table of last values, over the price or in its own pane — on the small charts of big layouts labels become dots; its `input()` values are the indicator's settings, and the texts are saved with the rest of the state. A formula can read the candles of another symbol and another interval — `other(close, "SPY")`, `other(sma(close, 20), interval = "1d")`: relative strength, correlation, daily levels on an hourly chart; every candle gets the last finished candle of that series, nothing from the future. The engine (`src/script.js`: parser and calculator, no `eval`, hard limits) also works on its own, and its output format (`src/script-output.js`, painted by `src/script-draw.js`) is open to other engines — [docs/SCRIPT.md](docs/SCRIPT.md), [docs/API.md](docs/API.md#my-indicators), [Script output](docs/API.md#script-output) |
| Pine Script | The editor also takes indicators written in Pine Script (compatible with TradingView, versions 5 and 6) as they are: all the syntax, `indicator()`, inputs, `plot`, `plotshape`, `hline`, `fill`, `bgcolor`, every `ta.*`, `math.*`, `str.*` and `color.*` function of the language (the same formulas, `na` handling and number formats), `array.*`, `map.*`. Our own parser and calculator (`src/compat/`, no `eval`, hard limits), candle by candle with the memory of every call kept per place of the call; turned on with `features: { scripts: { compat: true } }`. Also data of other symbols and time frames (`request.security`), drawing objects (`label`, `line`, `box`, `table`, `polyline`), time and sessions, `matrix.*`, strategies (`strategy.*`, run by the strategy tester) and alerts (`alertcondition`, `alert`). Of 966 open-source scripts from GitHub (November 2026), 826 run unchanged — [docs/COMPAT.md](docs/COMPAT.md) |
| Strategies and backtesting | The same formula language describes a trading strategy: `strategy()`, market, limit and stop orders (`long`, `short`, `exit`), a stop, a target and a trailing stop, commission and slippage, the state of the position in formulas. The strategy tester runs it over the history of the chart: entries and exits on the chart, a report (net profit, winning trades, profit factor, drawdown, the average trade, the comparison with buy and hold), the equity curve and the list of trades — a click takes the chart to a trade. Honest fills: a signal is filled on the next candle, a stop and a target within one candle count as the stop, gaps fill at the open. The test itself is a pure function (`src/backtest.js`) you can call without the terminal — [docs/SCRIPT.md](docs/SCRIPT.md#strategies), [docs/API.md](docs/API.md#strategy-tester) |
| Drawing helpers | Magnet (weak/strong), stay in drawing mode, lock, hide, per-drawing color, undo/redo (Ctrl+Z / Ctrl+Y), Delete |
| Bar replay | Pick a candle or a date: the charts forget what came after, and the candles come back one by one — step, play / pause at five speeds, step back. Indicators see the shown candles only; all charts of a tab stay in sync, and everything else follows the same clock: comparison lines, event marks, alert lines, and the user's own drawings made on later candles stay out of sight until the replay reaches them |
| Event marks | News, earnings, dividends, splits or your own events from your source: badges on the candles that fold into counters when zoomed out, a card on hover and tap, planned events to the right of the last candle — [docs/API.md](docs/API.md#event-marks) |
| Watchlist | A panel next to the charts with the last price and the change for the day: several named lists, sections, drag to reorder, arrow keys to browse; quotes come from your `quotes` provider or, without one, from the daily bars of the datafeed — [docs/API.md](docs/API.md#watchlist) |
| Export | PNG snapshot, CSV of the loaded candles (with the closes of the compared symbols) |
| Sharing | A “Share” button: a link to the chart with its drawings and indicators — the formulas of the user's own indicators that stand on it included (your backend issues the address), the picture to the clipboard or as a file, the system share sheet on phones. Optionally your logo, name and address on every picture — off by default — [docs/API.md](docs/API.md#snapshot-brand-and-sharing) |
| Alerts on indicators and drawings | With a backend of yours: “the price crossed this trend line”, “RSI above 70”, “the fast average crossed the slow one”, a value entering or leaving a range — once or every time, on a closed bar or within it. Your own indicators from the formula editor too: a line of the script, or its own signal — `alert(when, "text with {value}")`; the alert keeps a copy of the script, and your server counts it with a small work budget (`src/script-alerts.js`). A bell in the legend of an indicator and on the bar of a selected drawing; the alert follows its drawing when it is moved. The condition is a pure function your server runs on the same bars (`src/alert-rules.js`: the engine's indicators are counted without the engine) — [docs/API.md](docs/API.md#alerts-by-a-rule) |
| Price alerts | A level set right on the chart — the bell button, the chart menu (right click or long press) or the “+” at the price axis; the line can be dragged, paused, given a note and removed. Your backend stores and delivers them through a small provider; without one they work while the page is open, with a message in the chart and a browser notification — [docs/API.md](docs/API.md#price-alerts) |
| Saving | Tabs, indicators, drawings and the data of every feature are kept in `localStorage`; plug in `sync` to store them on your backend per user — the status line tells the user when the backend did not take a save |
| Languages | English, Russian, Spanish, French; add your own |
| Theming | CSS variables: follows your site's colors, dark and light out of the box |
| Mobile | Works on phones: touch pan and zoom, compact toolbars |
| Embedding | One chart inside a page of yours (`embed`): a compact bar, a container of any size, menus that are not cut by it — and the page keeps scrolling through the chart with the wheel and with a finger. Volume can be drawn inside the price pane, so a small chart does not lose height to it ([docs/API.md](docs/API.md#embedded-chart)) |
| Extending | Feature modules: a button, a panel, a drawing tool, an indicator or a data overlay is one file with events, data filters, toolbar slots and saved state — yours go in through `plugins` |

## Quick start

```html
<link rel="stylesheet" href="src/fire-charts.css">
<div id="chart" style="height: 600px"></div>

<script src="vendor/klinecharts.min.js"></script>
<script type="module">
  import { createFireChart } from './src/fire-charts.js';

  const chart = await createFireChart(document.getElementById('chart'), {
    defaults: ['BTCUSDT'],
    datafeed: {
      // What is this symbol? Return null if you do not know it.
      resolveSymbol: async (ref) => ({ ref, sym: 'BTC', name: 'Bitcoin', tfs: ['1h', '4h', '1d', '1w'], tf: '1d' }),
      // Candles, oldest first. `before` (ms) asks for history older than that time.
      getBars: async ({ symbol, tf, before, limit }) => {
        const rows = await fetch(`/my-api/candles?s=${symbol.ref}&tf=${tf}&limit=${limit}${before ? `&before=${before}` : ''}`).then((r) => r.json());
        return { bars: rows, more: rows.length === limit }; // [{ timestamp, open, high, low, close, volume }]
      },
      // Optional: symbol search box
      searchSymbols: async (query) => [{ ref: 'ETHUSDT', name: 'Ethereum', tag: 'Crypto' }],
    },
  });
</script>
```

Try the examples (ES modules need a web server, not `file://`):

```sh
git clone https://github.com/grx613/fire-charts.git
cd fire-charts
python3 -m http.server 8080
# http://localhost:8080/examples/demo.html     — generated data, works offline
# http://localhost:8080/examples/binance.html  — live crypto from a public API
# http://localhost:8080/examples/plugin.html   — a plugin of your own: panel, saved state, overlay
# http://localhost:8080/examples/embed.html    — one chart embedded in a long page
```

Full reference: [docs/API.md](docs/API.md). Formula language for custom indicators:
[docs/SCRIPT.md](docs/SCRIPT.md). Writing a feature module or a plugin of your own:
[docs/FEATURES.md](docs/FEATURES.md).

## How it compares

| | Typical free plan of a charting platform | Fire Charts |
|---|---|---|
| Price | Free, with paid tiers for the rest | Free, everything included |
| Charts per tab | 1 | 1 to 16 |
| Indicators per chart | 2 | Up to 40 |
| Saved layouts | 1 | Up to 40 tabs |
| Drawings per chart | Limited | Up to 400 per symbol |
| Data export | Paid | CSV included |
| Embedding on your site | Usually branded widgets or a license to request | No conditions |
| Data | Theirs | Yours |

## What it is built on

The candles, axes, crosshair, built-in indicators and basic line tools are drawn by
[KLineChart](https://github.com/klinecharts/KLineChart), an open-source engine
(Apache-2.0). Fire Charts is the terminal on top of it: the app shell with tabs and
toolbars, 73 of the 100 indicators, extra shapes, persistence, undo, themes and locales.
A copy of the engine build is in `vendor/` with its license — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Roadmap and what is not here

Planned: alerts by a rule without a backend (today they need your server; price alerts
work without one).

Not in the library: order routing through brokers (the strategy tester simulates
trades, it does not send orders), tick charts (the library works with bars;
second-based intervals need a datafeed with one-second bars).

## Contributing

Issues and pull requests are welcome. A new capability is a feature module — one file
in `src/features/` and one line in `src/features/index.js`, see
[docs/FEATURES.md](docs/FEATURES.md). `npm test` runs the calculation, formula
language and feature module tests (`node --test`, no dependencies).

## License

[MIT-0](LICENSE) — do whatever you want, no attribution required.
The bundled KLineChart build is Apache-2.0 ([notice](THIRD-PARTY-NOTICES.md)).
