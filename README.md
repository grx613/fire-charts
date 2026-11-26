# Fire Charts

A free trading chart terminal for the browser. Drop it into a page, give it your
data, and you get tabs, multi-chart layouts, drawing tools and 45 indicators —
the things charting platforms usually keep behind a subscription.

- **Free, MIT-0.** Use it in commercial products, modify it, ship it. No attribution,
  no link, no logo, no approval process.
- **Bring your own data.** A datafeed is two small functions: `resolveSymbol` and `getBars`.
- **No build step, no dependencies** besides the chart engine. Plain ES modules.
- **In production** on [BotHub FiRe](https://fire.bothub.chat/en/trading), where it runs
  the Trading section for stocks, currencies, commodities and crypto.

Русское описание — [README.ru.md](README.ru.md).

## What you get

| | |
|---|---|
| Tabs | Unlimited tabs, each with its own layout; rename with a double click |
| Layouts | 1, 2 (side by side or stacked) or 4 charts on screen, each with its own symbol and interval |
| Intervals | 1 min … 1 month — whatever your datafeed offers; history loads as you scroll left |
| Chart types | Candles, hollow candles, bars, line, area, Heikin Ashi |
| Scales | Regular, logarithmic, percent |
| Indicators | 45, no limit per chart, adjustable settings: MA, EMA, SMA, WMA, HMA, VWMA, DEMA, TEMA, Bollinger Bands, Keltner and Donchian channels, Envelopes, Ichimoku, SuperTrend, Parabolic SAR, VWAP, Volume, MACD, RSI, Stochastic, Stochastic RSI, KDJ, CCI, ADX/DMI, ATR, MFI, CMF, OBV, Williams %R, Momentum, ROC, TRIX, Awesome Oscillator, historical volatility and more |
| Drawing tools | 23: trend line, ray, extended line, arrow, horizontal and vertical lines/rays/segments, price line, parallel and price channels, Fibonacci retracement and extension, rectangle, circle, triangle, brush, text, labels, measure |
| Drawing helpers | Magnet (weak/strong), stay in drawing mode, lock, hide, per-drawing color, undo/redo (Ctrl+Z / Ctrl+Y), Delete |
| Export | PNG snapshot, CSV of the loaded candles |
| Saving | Tabs, indicators and drawings are kept in `localStorage`; plug in `sync` to store them on your backend per user |
| Languages | English, Russian, Spanish, French; add your own |
| Theming | CSS variables: follows your site's colors, dark and light out of the box |
| Mobile | Works on phones: touch pan and zoom, compact toolbars |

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
```

Full reference: [docs/API.md](docs/API.md).

## How it compares

| | Typical free plan of a charting platform | Fire Charts |
|---|---|---|
| Price | Free, with paid tiers for the rest | Free, everything included |
| Charts per tab | 1 | 1, 2 or 4 |
| Indicators per chart | 2 | No limit |
| Intraday intervals | Paid | Included (depends on your data) |
| Saved layouts | 1 | Unlimited tabs |
| Drawings per chart | Limited | Unlimited |
| Data export | Paid | CSV included |
| Embedding on your site | Attribution or approval required | No conditions |
| Data | Theirs | Yours |

## What it is built on

The candles, axes, crosshair, built-in indicators and basic line tools are drawn by
[KLineChart](https://github.com/klinecharts/KLineChart), an open-source engine
(Apache-2.0). Fire Charts is the terminal on top of it: the app shell with tabs and
toolbars, 18 extra indicators, extra shapes, persistence, undo, themes and locales.
A copy of the engine build is in `vendor/` with its license — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Roadmap

Alerts from the chart, symbol comparison, bar replay, volume profile, event marks
(news, earnings, dividends), a watchlist panel, long/short position tools, patterns,
indicator templates, 8–16 chart layouts.

## Contributing

Issues and pull requests are welcome. `npm test` runs the calculation tests
(`node --test`, no dependencies).

## License

[MIT-0](LICENSE) — do whatever you want, no attribution required.
The bundled KLineChart build is Apache-2.0 ([notice](THIRD-PARTY-NOTICES.md)).
