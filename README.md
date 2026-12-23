# FiRe Charts

**English** · [Русский](README.ru.md) · [Español](README.es.md) · [Français](README.fr.md)

A free trading chart terminal for the browser. Drop it into a page, give it your
data, and you get tabs, multi-chart layouts, 99 drawing tools and 107 indicators —
the things charting platforms usually keep behind a subscription.

![FiRe Charts: four charts with indicators, a watchlist and the drawing toolbar](docs/img/trading.png)

**[Live demo](https://fire.bothub.chat/en/trading)** — the library running in your browser,
nothing to install.

- **Free, MIT-0.** Use it in commercial products, modify it, ship it. No attribution,
  no link, no logo, no approval process.
- **Bring your own data.** A datafeed is two small functions: `resolveSymbol` and `getBars`.
- **No build step, no dependencies** besides the chart engine. Plain ES modules.
- **Runs Pine Script.** Paste an indicator or a strategy written in Pine Script (compatible
  with TradingView, versions 5 and 6) as it is — 86% of the open-source scripts we tried run
  unchanged. The library's own simple formula language is there too.
- **In production** on [BotHub FiRe](https://fire.bothub.chat/en/trading), where it runs
  the Trading section for stocks, currencies, commodities and crypto.

## What you get

| | |
|---|---|
| Tabs | Up to 40 tabs, each with its own layout; rename with a double click, drag a tab to change the order (on a touch screen — press and hold it first) |
| Layouts | From 1 to 16 charts on screen: grids of 1, 2, 3, 4, 6, 8, 9, 12 and 16 and “one large and several small”, each chart with its own symbol and interval. The charts of a tab can share the symbol, the interval, the crosshair and the time position. Sixteen charts stay light: queued loading, one request for equal charts, thinned-out refreshes, a compact look for small charts — [docs/API.md](docs/API.md#layouts-and-links) |
| Intervals | 1 min … 1 month — whatever your datafeed offers — and custom ones: 45 minutes, 3 hours, 2 days, a quarter, a year or any other, built by the library from your ready-made intervals on the grid of the trading day; second-based ones if your datafeed has one-second bars; a star puts any interval on the toolbar as a button or takes it off; history loads as you scroll left |
| Chart types | 16: candles, hollow candles, bars, Heikin Ashi, high-low, columns, line, line with markers, step line, area, baseline, and with an axis of their own — Renko, line break, Kagi, point and figure, range bars (block by ATR or a fixed size) |
| Scales | Regular, logarithmic, percent; the price scale can be inverted (Alt+I) |
| Windows and monitors | A chart or the whole tab in a browser window of its own (`providers.window`), placed on the next monitor with the browser's Window Management permission; color link groups — a symbol (and, if you like, the interval) opened in one window opens in the others of its group, drawings are the same in all windows (`BroadcastChannel`). “One symbol on four intervals” — week, day, 4 hours and the current one in a new tab, one button or Alt+0 |
| Keyboard | Type a letter — the symbol search opens; digits set the interval (`15`, `4h`, `1d`, `1M`), Alt+I inverts the price scale, Alt+H / Alt+V put lines at the crosshair, Alt+L / Alt+R start a trend line / a Fibonacci retracement, Alt+1…9 pick a layout; the cheat sheet on `?` |
| Comparison | Up to 5 other symbols as lines on the same chart; the scale turns to percent of the first visible candle and is rebased as you scroll and zoom. Different trading hours and holidays are aligned to the candles of the main symbol |
| Expressions | Type `SBER/IMOEX`, `SBER-SBERP`, `2*GAZP-LKOH` or `BTC/ETH` into the symbol search: a candlestick chart of the ratio or the spread of up to three symbols, built from their own candles of your datafeed — indicators, drawings and intervals work on it as on any symbol ([docs/API.md](docs/API.md#expressions)) |
| Indicators | 107, up to 40 on one chart, in five sections. Trend: MA, EMA, WMA, HMA, VWMA, DEMA, TEMA, SMMA, KAMA, ALMA, ZLEMA, T3, McGinley, linear regression curve and channel, MA ribbon, MA cross, Ichimoku cloud, SuperTrend, Parabolic SAR, Chandelier Exit, Alligator, VWAP (with bands by session, week or month, and anchored to a date), ADX/DMI, Aroon, Vortex, CHOP (trend or range). Oscillators: RSI, MACD, Stochastic, Stochastic RSI, KDJ, CCI, Williams %R, Momentum, ROC, TRIX, Awesome and Accelerator, Gator, OsMA, DeMarker, Heikin Ashi RSI (HARSI), PPO, TSI, Ultimate, Chande, Connors RSI, Schaff Trend Cycle, Fisher, Relative Vigor, KST, Coppock, DPO, Elder Ray, Balance of Power, volatility squeeze. Volume: OBV, MFI, CMF, A/D, Chaikin, Force Index, Market Facilitation Index (BW MFI), Klinger, volume oscillator, relative volume, NVI, PVI. Volatility: Bollinger Bands, %B and bandwidth, Keltner and Donchian channels, Envelopes, Nadaraya-Watson envelope (no repainting), ATR and ATR bands, historical volatility, Mass Index, Ulcer Index. Levels: pivot points (classic, Fibonacci, Camarilla, Woodie), previous day / week / month levels, ATR range probability levels, 52-week high and low, auto Fibonacci, ZigZag, fractals, trading sessions. A dialog with search, favourites and a description of every indicator; labelled settings with ranges. The rarer half loads on demand — [docs/API.md](docs/API.md#indicators) |
| Drawing tools | 99: trend line, ray, extended line, info line, trend angle, cross line, arrow, arrow marker, horizontal and vertical lines/rays/segments, price line, parallel and price channels (from point to point, extended to the right and to the left as you choose), regression trend, flat top/bottom, disjoint channel, pitchforks (Andrews, Schiff, modified Schiff, inside) and pitchfan, Fibonacci retracement, extension, channel, time zones, trend-based time, speed resistance fan and arcs, circles, spiral and wedge, Gann box, square, fixed square and fan, rectangle, circle, triangle, ellipse, rotated rectangle, polyline, path, arc, curve, double curve, brush, highlighter, text, labels, measure, long and short position, price range, date range, volume profile of a range, Elliott waves (with the double and triple combinations), chart patterns (with the Cypher), cyclic lines, time cycles, sine line; notes, callouts, comments, price tags and price notes, signposts, pins, flags, arrow marks, icons, emoji and tables (notes, texts and tables can be pinned to the screen); anchored VWAP and anchored volume profile, forecast, bars pattern, ghost feed, sector, date and price range — [docs/API.md](docs/API.md#drawing-tools) |
| Positions | Long and short position: target and stop zones with price and percent, reward-to-risk ratio, position size from the account size and the risk per trade; the drawing marks which of the two the price reached first |
| Waves and patterns | Elliott impulse, correction and triangle; ABCD and XABCD with leg ratios and the names of the classic harmonic patterns; head and shoulders with the neckline; triangle; three drives |
| Shapes, freehand and cycles | Packs that load when first used: ellipse, rotated rectangle, polyline and path (any number of points, a double click or Esc ends them; a polyline ended on its first point is filled), arc, curve and double curve through the points you click, highlighter; the Cypher pattern with leg ratios, Elliott double and triple combinations, cyclic lines, time cycles and a sine line. A brush or highlighter stroke keeps at most 200 points and all freehand strokes together at most 5000, so the saved state stays small and the chart scrolls smoothly — [docs/API.md](docs/API.md#built-in-feature-modules) |
| On the chart | An indicator can be hidden without removing it (the eye in its legend), one or all at once (two eyes on the first legend); the legends over the price fold into one row; the last value of every line stands on the price scale in its color; a settings window — color, width, line / dots / columns and dash of every line, also over the lines of a script — that stays open and can be moved; a double click unfolds a pane over the chart and a chart over the layout. Oscillators as traders read them: RSI, Stochastic, Williams %R, CCI and MFI with dashed levels (70 / 50 / 30 and their own), a band between them, a fill where the line is beyond a level and a scale that follows the line with the levels inside; a moving average of RSI. A click or a tap on a line of an indicator picks it: marks along the line and a little menu “Settings · Hide · Remove”, a double click opens the settings window at once (a drawing under the pointer wins); the settings window of a script has its `input()` fields and a “Code” button — [docs/API.md](docs/API.md#indicators-on-a-chart) |
| Window and touch | Besides full screen, “Fill the browser window” — the terminal over the whole page, the browser tabs stay, Esc leaves it; “Hide drawings and indicators” in one press and back as it was; the editor of your indicators can be expanded or opened in a separate browser window (the code on a second monitor). On a touch screen a finger takes the border between panes from a 28 px strip, and windows have a corner for a finger — [docs/API.md](docs/API.md#indicators-on-a-chart) |
| Indicator templates | Save the set of indicators of a chart under a name and put it on another chart or on every chart of the tab in one click; four built-in sets (trend, momentum, volatility, volume), a default set for new charts — [docs/API.md](docs/API.md#indicator-templates) |
| Volume profile | Volume by price for the bars on screen: histogram along the edge of the chart, point of control (POC), value area (VAH/VAL), settings for rows, side and width. A drawing tool gives the profile of any span you pick |
| Price levels from your data | Give a `levels` provider and get horizontal lines with labels at the price axis — support and resistance, targets, option walls. Labels never overlap, groups of levels are switched on and off in a menu — [docs/API.md](docs/API.md#price-levels-providerslevels) |
| Open interest from your data | Give an `openInterest` provider and get a pane under the chart with open interest — the total or long and short positions of a group of traders, daily, weekly or hourly; a candle never shows a number published after it — [docs/API.md](docs/API.md#open-interest-providersopeninterest) |
| Mentions and tone | Give a `mood` provider and get a pane under a daily chart: how often people wrote about the symbol each day and the tone of those posts, 0–100; `examples/mood.html` with a small local server is a ready source on the [AssetFeed API](https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=fire-charts) (needs your own key) — [docs/API.md](docs/API.md#mentions-and-tone-providersmood) |
| Order book from your data | Give an `orderbook` provider and get a panel at the right of the charts: up to 50 levels of bids and asks with bars of the amounts, the price and the spread in the middle, large orders picked out. It is asked only while the panel is open and the page is seen, and is hidden during a bar replay — [docs/API.md](docs/API.md#order-book-providersorderbook) |
| Live last candle from your stream | Give a `live` provider: the keys of the charts on screen go to it, prices with their time come back — the last candle moves at once instead of at the next refresh of the bars, and a new one opens by the time of the price, not by the clock of the browser — [docs/API.md](docs/API.md#live-last-candle-providerslive) |
| Your own indicators | Write an indicator as a few formulas — `plot(ema(close, 12) - ema(close, 26))` — in the built-in editor: line numbers, errors by line and column in the user's language, a cheat sheet, ready-made examples (MACD, Bollinger Bands, a moving average cross with marks, RSI with levels, RSI labels, a cloud between averages). A script draws lines, columns, levels and marks, labels with numbers at the candles (`RSI 72`, `+3.4%`), areas between lines and backgrounds, candle colors and a table of last values, over the price or in its own pane — on the small charts of big layouts labels become dots; the editor window moves, resizes and pins to the right of the charts (they narrow and stay in use); its `input()` values are the indicator's settings, and the texts are saved with the rest of the state. A formula can read the candles of another symbol and another interval — `other(close, "SPY")`, `other(sma(close, 20), interval = "1d")`: relative strength, correlation, daily levels on an hourly chart; every candle gets the last finished candle of that series, nothing from the future. The engine (`src/script.js`: parser and calculator, no `eval`, hard limits) also works on its own, and its output format (`src/script-output.js`, painted by `src/script-draw.js`) is open to other engines — [docs/SCRIPT.md](docs/SCRIPT.md), [docs/API.md](docs/API.md#my-indicators), [Script output](docs/API.md#script-output) |
| Pine Script | The editor also takes indicators written in Pine Script (compatible with TradingView, versions 5 and 6) as they are: all the syntax, `indicator()`, inputs, `plot`, `plotshape`, `hline`, `fill`, `bgcolor`, every `ta.*`, `math.*`, `str.*` and `color.*` function of the language (the same formulas, `na` handling and number formats), `array.*`, `map.*`. Our own parser and calculator (`src/compat/`, no `eval`, hard limits), candle by candle with the memory of every call kept per place of the call; turned on with `features: { scripts: { compat: true } }`. Also data of other symbols and time frames (`request.security`), drawing objects (`label`, `line`, `box`, `table`, `polyline`), time and sessions, `matrix.*`, strategies (`strategy.*`, run by the strategy tester) and alerts (`alertcondition`, `alert`). Of 966 open-source scripts from GitHub (November 2026), 834 run unchanged — [docs/COMPAT.md](docs/COMPAT.md) |
| Strategies and backtesting | The same formula language describes a trading strategy: `strategy()`, market, limit and stop orders (`long`, `short`, `exit`), a stop, a target and a trailing stop, commission and slippage, the state of the position in formulas. The strategy tester runs it over the history of the chart: entries and exits on the chart, a report (net profit, winning trades, profit factor, drawdown, the average trade, the comparison with buy and hold), the equity curve and the list of trades — a click takes the chart to a trade. Honest fills: a signal is filled on the next candle, a stop and a target within one candle count as the stop, gaps fill at the open. The test itself is a pure function (`src/backtest.js`) you can call without the terminal — [docs/SCRIPT.md](docs/SCRIPT.md#strategies), [docs/API.md](docs/API.md#strategy-tester) |
| Paper trading | A practice account with no real money: orders at market, limit and stop orders, a stop loss and a take profit, “Buy” and “Sell” on the chart, order lines that can be dragged, arrows of the fills and a panel with the positions, the orders, the history and the figures. In a bar replay — a separate account on history, filled in the browser on the replayed candles by the rules of the strategy tester. The account and the filling of the orders live on your server (`providers.paper`); the module is loaded on demand — [docs/API.md](docs/API.md#paper-trading) |
| Drawing helpers | Magnet (weak/strong), stay in drawing mode, lock, hide, per-drawing color, undo/redo (Ctrl+Z / Ctrl+Y), Delete. A menu on a right click or a long press on a drawing: color, width 1–4 px, solid, dashed or dotted, lock of one drawing, duplicate, the buttons of its module (alert), delete; a rectangle and channels extend to the edge of the chart — [docs/API.md](docs/API.md#drawing-settings) |
| Bar replay | Pick a candle or a date: the charts forget what came after, and the candles come back one by one — step, play / pause at five speeds, step back. Indicators see the shown candles only; all charts of a tab stay in sync, and everything else follows the same clock: comparison lines, event marks, alert lines, and the user's own drawings made on later candles stay out of sight until the replay reaches them |
| Drawings from a screenshot | Experimental: a picture of a chart from any terminal → its levels, lines, channels, zones, Fibonacci retracements and notes on your chart. The picture is read by your provider (a vision model, say); the library maps the pixels onto the bars, shows a preview and adds the ticked drawings — [docs/API.md](docs/API.md#drawings-from-a-screenshot) |
| Event marks | News, earnings, dividends, splits or your own events from your source: badges on the candles that fold into counters when zoomed out, a card on hover and tap, planned events to the right of the last candle — [docs/API.md](docs/API.md#event-marks) |
| Watchlist | A panel next to the charts with the last price and the change for the day (in percent or in price units): several named lists, sections, drag to reorder, arrow keys to browse, favorites with a star at the top, logos from your `logo` option; quotes come from your `quotes` provider or, without one, from the daily bars of the datafeed — [docs/API.md](docs/API.md#watchlist) |
| Export | PNG snapshot, CSV of the loaded candles (with the closes of the compared symbols) |
| Sharing | A “Share” button: a link to the chart — or to the whole tab with its layout — with its drawings and indicators, the formulas of the user's own indicators that stand on it included (your backend issues the address), the picture to the clipboard or as a file, the system share sheet on phones. Optionally your logo, name and address on every picture — off by default — [docs/API.md](docs/API.md#snapshot-brand-and-sharing) |
| Alerts on indicators and drawings | With a backend of yours: “the price crossed this trend line”, “RSI above 70”, “the fast average crossed the slow one”, a value entering or leaving a range — once, every time or every minute until the bar closes, on a closed bar or within it. Your own indicators from the formula editor too: a line of the script, or its own signal — `alert(when, "text with {value}")`; the alert keeps a copy of the script, and your server counts it with a small work budget (`src/script-alerts.js`). A bell in the legend of an indicator and on the bar of a selected drawing; the alert follows its drawing when it is moved. The condition is a pure function your server runs on the same bars (`src/alert-rules.js`: the engine's indicators are counted without the engine) — [docs/API.md](docs/API.md#alerts-by-a-rule) |
| Indicator signals | “Signals” of MACD, KDJ, RSI, the stochastic, CCI, averages and the Bollinger Bands in one click (the menu of a picked line or the settings window): arrows of buys and sells on complete bars, a counter “in view · in profit K bars later”, and from it an alert on the signal (with a backend of yours) and a ready strategy in the tester |
| Alert sounds | Six short sounds made by the browser (Web Audio, no files) and “no sound”: per alert (new alerts get the sound the browser chose; an alert without one stays silent), volume and preview |
| Price alerts | A level set right on the chart — the bell button, the chart menu (right click or long press) or the “+” at the price axis; the line can be dragged, paused, given a note and removed. Your backend stores and delivers them through a small provider; without one they work while the page is open, with a message in the chart and a browser notification — [docs/API.md](docs/API.md#price-alerts) |
| Saving | Tabs, indicators, drawings and the data of every feature are kept in `localStorage`; plug in `sync` to store them on your backend per user — the status line tells the user when the backend did not take a save |
| Languages | English, Russian, Spanish, French; add your own |
| Theming | CSS variables: follows your site's colors, dark and light out of the box |
| Mobile | Works on phones: touch pan and zoom, a long press shows the crosshair and the finger then moves it, compact toolbars |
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
# ASSETFEED_API_KEY=... node examples/mood-server.mjs, then
# http://localhost:8080/examples/mood.html     — daily mentions and tone under the candles
```

Full reference: [docs/API.md](docs/API.md). Formula language for custom indicators:
[docs/SCRIPT.md](docs/SCRIPT.md). Writing a feature module or a plugin of your own:
[docs/FEATURES.md](docs/FEATURES.md).

## How it compares

| | Typical free plan of a charting platform | FiRe Charts |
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
(Apache-2.0). FiRe Charts is the terminal on top of it: the app shell with tabs and
toolbars, 80 of the 107 indicators, extra shapes, persistence, undo, themes and locales.
A copy of the engine build is in `vendor/` with its license — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Roadmap and what is not here

Planned: alerts by a rule without a backend (today they need your server; price alerts
work without one).

Not in the library: order routing through brokers (the strategy tester and the paper
account simulate trades, they do not send orders), tick charts (the library works with bars;
second-based intervals need a datafeed with one-second bars).

## Contributing

Issues and pull requests are welcome. A new capability is a feature module — one file
in `src/features/` and one line in `src/features/index.js`, see
[docs/FEATURES.md](docs/FEATURES.md). `npm test` runs the calculation, formula
language and feature module tests (`node --test`, no dependencies).

## License

[MIT-0](LICENSE) — do whatever you want, no attribution required.
The bundled KLineChart build is Apache-2.0 ([notice](THIRD-PARTY-NOTICES.md)).
