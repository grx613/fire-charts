# Fire Charts API

```js
import { createFireChart, calc, LOCALES, VERSION } from './src/fire-charts.js';
const chart = await createFireChart(container, options);
```

`container` is any element with a height. The library adds the class `fc-app` to it
and builds the terminal inside. Load `src/fire-charts.css` and the KLineChart engine
(`vendor/klinecharts.min.js`, the npm package `klinecharts`, or a CDN) before calling.

## Options

| Option | Type | Default | What it does |
|---|---|---|---|
| `datafeed` | object | — (required) | Where symbols and candles come from, see below |
| `defaults` | string[] | `[]` | Symbols for the first visit: up to three tabs are opened |
| `locale` | string | `'en'` | `'en'`, `'ru'`, `'es'`, `'fr'` or your own (with `locales`) |
| `locales` | object | — | Extra or replacement locale tables: `{ de: { strings, ind, tf, tfShort, range, loc } }` (same shape as `LOCALES.en`) |
| `strings` | object | — | Override single phrases: `{ 'Indicators': 'Studies' }` |
| `theme` | `'light'` | dark | Light default palette; colors themselves are CSS variables |
| `storageKey` | string | `'fire-charts-state'` | `localStorage` key for tabs and drawings |
| `storage` | `{ load(), save(state) }` \| `null` | localStorage | Your own local persistence; `null` disables it |
| `sync` | `{ load(), save(state) }` | — | Remote persistence, see below |
| `loginUrl` | string \| function | — | Shows a “Sign in” link next to “Saved in this browser” |
| `urlParam` | string | — | Query parameter that opens a symbol and follows the active chart, e.g. `'symbol'` → `?symbol=BTCUSDT` |
| `poll` | `{ intraday, daily }` ms | `20000`, `60000` | How often the last candles are refreshed (only while the page is visible) |
| `chunk`, `historyChunk` | number | `700`, `1000` | Candles in the first request and in each history request |
| `klinecharts` | object | `window.klinecharts` | The engine namespace, if you import it as a module |

## Datafeed

```ts
interface Datafeed {
  resolveSymbol(ref: string): Promise<SymbolInfo | null>;
  getBars(req: { symbol: SymbolInfo; tf: Interval; before: number | null; limit: number }): Promise<{ bars: Bar[]; more?: boolean; pending?: boolean }>;
  searchSymbols?(query: string): Promise<Array<{ ref: string; name?: string; sym?: string; tag?: string }>>;
}
```

**`ref`** is your identifier of an instrument — any string of letters, digits and
`. : - _ ^ = /` up to 60 characters: `BTCUSDT`, `NASDAQ:AAPL`, `ES=F`.

**`SymbolInfo`**

| Field | | |
|---|---|---|
| `ref` | string | The same identifier |
| `sym` | string | Short ticker shown in bold (`AAPL`) |
| `name` | string | Full name (`Apple`) |
| `label` | string, optional | Legend title; defaults to `ref` |
| `tfs` | Interval[] | Intervals this symbol supports, in toolbar order |
| `tf` | Interval | Default interval |
| `href` | string, optional | Link “Symbol page” in the toolbar |
| `tag` | string, optional | Small note in search results (exchange, asset class) |

Anything else you put there comes back to you in `getBars` as `symbol`.

**`Interval`** — one of `1min`, `5min`, `10min`, `15min`, `30min`, `1h`, `4h`, `1d`, `1w`, `1mo`.

**`Bar`** — `{ timestamp, open, high, low, close, volume? }`, `timestamp` in
milliseconds, bars sorted oldest first, no duplicate timestamps. For daily and longer
intervals use midnight UTC of the bar's date.

**`getBars`**

- `before === null` — the latest `limit` bars.
- `before` is a timestamp — bars strictly older than it (the user scrolled left).
- `more` — whether older history exists; `false` stops further requests.
- `pending: true` with no bars — “data is being prepared”: the library retries once in 4 s.
- The same call with `limit: 20` is used to refresh the last candles.

If your API returns rows like `[time, open, high, low, close, volume]` with `time` as
`YYYY-MM-DD` or unix seconds, `calc.toBars(rows)` converts them.

## Remote saving (`sync`)

```js
sync: {
  // Called once at start. signedIn: false → the state stays in the browser only.
  load: async () => ({ signedIn: true, at: 1767225600000, state: {...} }),
  // Called at most once per 3 s after changes, with the whole state object.
  save: async (state) => fetch('/api/chart-state', { method: 'POST', body: JSON.stringify(state) }),
}
```

`state.at` is the time of the last change; the fresher of local and remote wins, so
store the object as is and refuse writes older than what you have. The state is plain
JSON (tabs, indicators, drawings as `[timestamp, price]` points) and typically takes a
few kilobytes. Everything read back goes through `calc.normState`, so a damaged or
hostile state cannot break the page.

## Control object

| Method | |
|---|---|
| `chart.setSymbol(ref)` | Open a symbol in the active chart |
| `chart.setInterval(tf)` | Switch the interval of the active chart |
| `chart.openSymbol(ref)` | Open a symbol in its own tab, or focus the tab that has it |
| `chart.state()` | Current state object |
| `chart.cells()` | Live charts of the current tab; `cell.chart` is the KLineChart instance — the whole engine API is available |
| `chart.refreshTheme()` | Re-read CSS variables and repaint (after you change them from script) |
| `chart.destroy()` | Remove charts and listeners |
| `chart.version` | Library version |

The container gets `data-ready="1"` when the terminal is built.

## Theming

Set variables on the container (or any parent):

```css
#chart {
  --fc-bg: #0f1115;      /* panels and chart background */
  --fc-text: #e8eaed;    /* text */
  --fc-muted: #9aa0a6;   /* secondary text, axes */
  --fc-line: rgba(255, 255, 255, .12); /* borders */
  --fc-accent: #7aa2ff;  /* active buttons, drawings */
  --fc-up: #26a69a;      /* rising candles */
  --fc-down: #ef5350;    /* falling candles */
  --fc-radius: 8px;
}
```

The chart repaints by itself when `class`, `data-theme` or `style` changes on `<html>`;
call `chart.refreshTheme()` in other cases.

## Indicators

Over the price: `MA`, `EMA`, `SMA`, `BBI`, `BOLL`, `SAR`, `WMA`, `HMA`, `VWMA`, `DEMA`,
`TEMA`, `VWAP`, `DC` (Donchian), `KC` (Keltner), `ENV` (Envelopes), `ICHIMOKU`, `SUPERTREND`.

In panes below: `VOL`, `MACD`, `RSI`, `KDJ`, `CCI`, `DMI`, `WR`, `OBV`, `MTM`, `ROC`,
`TRIX`, `AO`, `BIAS`, `BRAR`, `CR`, `PSY`, `DMA`, `VR`, `EMV`, `PVT`, `AVP`, `ATR`,
`STOCH`, `STOCHRSI`, `MFI`, `CMF`, `STDDEV`, `HV`.

Add your own: append to `calc.EXTRA_INDICATORS` before calling `createFireChart`:

```js
calc.EXTRA_INDICATORS.push({
  name: 'MID',                 // id, A–Z and digits
  main: true,                  // over the price (false → its own pane)
  params: [20],                // defaults, editable in the dialog
  lines: [['mid', 'MID']],     // [key, legend title]
  calc: (bars, [n]) => bars.map((b, i) => (i < n - 1 ? {} : { mid: (Math.max(...bars.slice(i - n + 1, i + 1).map((x) => x.high)) + Math.min(...bars.slice(i - n + 1, i + 1).map((x) => x.low))) / 2 })),
});
```

## Keyboard

`Esc` — close a popup or drop the current tool · `Delete` — remove the selected drawing ·
`Ctrl+Z` / `Ctrl+Y` — undo / redo.

## Browser support

Current Chrome, Edge, Firefox and Safari (ES modules, `color-mix()`).
