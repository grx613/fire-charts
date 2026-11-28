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
| `embed` | `true` \| object | — | One chart inside a page of yours instead of the whole terminal, see [Embedded chart](#embedded-chart) |
| `poll` | `{ second, intraday, daily }` ms | `2000`, `20000`, `60000` | How often the last candles are refreshed (only while the page is visible): intervals of seconds, of minutes and hours, of days and longer. Charts with the same period refresh on a common beat; with more than four charts in a tab the built-in `layouts` module refreshes the inactive ones less often ([below](#layouts-and-links)) |
| `parallel` | number | `4` | How many charts load their first chunk at the same time; the rest wait in a queue, the active chart first |
| `chunk`, `historyChunk` | number | `700`, `1000` | Candles in the first request and in each history request |
| `maxBars` | number | `1000` | The most bars your `getBars` gives at once. Custom intervals are merged from the bars of a ready-made one, so a chunk needs several times more of them — the library never asks for more than this at once and makes a few more requests instead ([Intervals](#intervals-ready-made-custom-second-based)) |
| `loadKinds`, `loadIntervals`, `loadMerge` | function | `import()` of the file | How the parts that load on demand are fetched: `kinds.js` (chart kinds the engine does not draw), `tf-menu.js` (the intervals menu), `tf-merge.js` (merging of custom intervals). Give `() => import('…')` of your own if your bundler needs it |
| `klinecharts` | object | `window.klinecharts` | The engine namespace, if you import it as a module |
| `features` | object | — | Options of feature modules by name; `false` switches a built-in one off: `{ csv: false }`. Built-in: `ranges` (range buttons), `replay` ([bar replay](#bar-replay)), `compare` ([symbol comparison](#symbol-comparison)), `snapshot` and `share` ([below](#snapshot-brand-and-sharing)), `csv`, `watchlist` ([below](#watchlist)), `profile` (volume profile), `levels` (price levels from your data) — see [Built-in feature modules](#built-in-feature-modules), `alerts` ([price alerts](#price-alerts)), `scripts` ([my indicators](#my-indicators)), `layouts` ([layouts and links](#layouts-and-links)), `templates` ([indicator templates](#indicator-templates)) |
| `plugins` | object[] | — | Your own feature modules, see [FEATURES.md](FEATURES.md) |
| `providers` | object | — | Data sources feature modules may ask for, by name: `{ quotes: (refs) => … }` (the watchlist's prices), `{ levels: (symbol, { tf }) => … }` ([price levels](#price-levels-providerslevels)), `{ alerts: { list, create, update, remove } }` ([price alerts](#price-alerts)), `{ share: (payload) => url }` ([links to a chart](#snapshot-brand-and-sharing)) |
| `brand` | `{ text?, url?, logo? }` | — | Your name, address and logo on snapshots and shared pictures, see [below](#snapshot-brand-and-sharing). Without it pictures carry no mark at all |
| `on` | object | — | Event handlers set before the first chart is built: `{ 'cell:ready': (cell) => … }` (a function or an array of functions per event) |
| `onError` | `(error, where)` | console | Called when a feature module fails; the terminal keeps working without it |
| `nonce` | string | — | CSP nonce for the `<style>` elements of feature modules |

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
| `tfs` | Interval[] | Ready-made intervals your `getBars` answers for this symbol, in toolbar order. Custom intervals are built from them; list `'1s'` only if you have one-second bars |
| `session` | `{ tz, open, hours?, extended? }`, optional | The trading day of the symbol's exchange for the grid of custom intraday intervals: an IANA time zone and the time the first bar of the day opens (`'09:30'` or minutes). Without it the grid starts at midnight UTC — right for a market that never closes. `hours` and `extended` — the regular and the extended trading hours as session strings of Pine Script (`'0930-1600:23456'`, days 1 — Sunday … 7 — Saturday): Pine Script indicators read the zone and the hours from here (`time()`, `session.*`, the hour and the day of a daily bar — [COMPAT.md, "Time and sessions"](COMPAT.md#time-and-sessions)) |
| `tf` | Interval | Default interval |
| `href` | string, optional | Link “Symbol page” in the toolbar |
| `tag` | string, optional | Small note in search results (exchange, asset class) |
| `tick` | number, optional | The step of the price (`0.01`): `syminfo.mintick` of Pine Script scripts. Without it the step is guessed from the decimals of the last prices |
| `lot` | number, optional | The smallest quantity (a lot of the exchange, `0.000001` of a coin): `syminfo.mincontract` — strategies round their quantity to it. Without it — 1 |
| `pointValue` | number, optional | The value of one point of the price (a futures multiplier): `syminfo.pointvalue`. Without it — 1 |
| `ccy` | string, optional | The currency of the price (`USD`): `syminfo.currency` |

Anything else you put there comes back to you in `getBars` as `symbol`.

A Pine Script script names symbols in its own notation (`"NASDAQ:AAPL"`,
`"BINANCE:BTCUSDT"`, `"CME_MINI:ES1!"` — letters, digits and `. : - _ ^ = ! &`):
`request.security()` asks your `resolveSymbol` with that text as it is. Answer with
the `SymbolInfo` of your instrument (its `ref` may be your own) or `null` when you
have none ([COMPAT.md](COMPAT.md#other-symbols-and-time-frames)).

`resolveSymbol` resolving to `null` means “there is no such symbol”. The library
remembers that for an hour (with the default storage — across page reloads too) and
does not ask again: a saved chart, a comparison line or a watchlist row with a symbol
that is gone shows “No data” instead of a request on every load. When the answer is
“I could not find out” (no network, a server error), **reject** instead — a failed
call is not remembered and the next one tries again.

**`Interval`** — in `tfs` and in `getBars`: one of `1min`, `5min`, `10min`, `15min`, `30min`, `1h`, `4h`,
`1d`, `1w`, `1mo`, and `1s` for a datafeed with one-second bars. Your `getBars` is only
ever asked for the intervals you listed in `tfs`.

### Intervals: ready-made, custom, second-based

The user is not limited to `tfs`. The arrow at the end of the interval row opens a menu
with custom intervals — 2, 3, 20, 45, 90 minutes, 2, 3, 6, 8, 12 hours, 2 and 3 days,
2 weeks, a quarter, half a year, a year — and a field for any other (1–720 minutes,
1–23 hours, 2–365 days, 2–52 weeks, 2–12 months, 1–59 seconds). A custom interval can be
kept in the row (a star; up to 12, saved in `state.opts.tfs`). Its id is
`<number><unit>` with the units `s`, `min`, `h`, `d`, `w`, `mo`: `45min`, `3h`, `2d`,
`2w`, `3mo`, `30s` — `chart.setInterval('45min')` works too.

The library builds a custom bar itself from the bars of a ready-made interval of the
same symbol, so your datafeed needs no changes and makes no new kinds of requests:

| Custom interval | Built from | Grid |
|---|---|---|
| seconds | `1s` | from midnight UTC (or `session`) |
| minutes, hours | the longest interval of `tfs` that divides it: `45min` ← `15min`, `2h` ← `1h`, `8h` ← `4h` | every trading day starts at `session.open` in `session.tz`: with `{ tz: 'America/New_York', open: '09:30' }` the 45-minute bars open at 9:30, 10:15, 11:00… all year round, and the last bar of the day is shorter |
| N days | `1d` | N trading days in a row, counted from the first trading day of the calendar year |
| N weeks | `1w` (or `1d`) | calendar weeks from Monday |
| N months | `1mo` (or `1d`) | calendar months: `3mo` is a quarter, `12mo` a year |

An interval the symbol has nothing to build from (seconds without `1s` in `tfs`) is
not offered, and a saved chart with it opens on the symbol's default interval. History
on scroll, the refresh of the last bar, bar replay, comparison, linked layouts and
shared charts work with a custom interval as with a ready-made one. The pure functions
are importable: `intervals.js` (`parseTf`, `planOf`, `tfMs`, `tfBarEnd`) and
`tf-merge.js` (`aggregateBars(bars, id, { session })`).

### Chart kinds

Sixteen kinds (`calc.CHART_TYPES`, the “Chart type” button): candles, hollow candles,
bars, Heikin Ashi, high-low, columns; line, line with markers, step line, area,
baseline; and five kinds with an axis of their own — Renko, line break, Kagi, point
and figure, range bars. The last five are built from the candles of the chart's
interval (`series.js`; closing prices of complete candles, range bars walk the whole
candle) with a block that is either the average true range (14 candles by default) or
a fixed number; a line break takes the number of lines (3) and point and figure the
number of boxes to reverse (3). The settings are saved with the chart (`cell.tp`).
For these five kinds older history is not loaded on scroll (the chart is built from one
chunk of up to `maxBars` candles), indicators are counted over the bars of the kind,
and drawings keep their place in time. The code of every kind the engine does not draw
(`kinds.js`, `series.js`) is fetched when a chart of such a kind is on screen.

**`Bar`** — `{ timestamp, open, high, low, close, volume? }`, `timestamp` in
milliseconds, bars sorted oldest first, no duplicate timestamps. `timestamp` is the
time the bar opens. For daily and longer intervals use midnight UTC of the bar's date:
the day itself, the first day of the week, the first day of the month (bar replay
tells a complete bar from an open one by it).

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
  save: async (state) => {
    const r = await fetch('/api/chart-state', { method: 'POST', body: JSON.stringify(state) });
    return r.ok ? { ok: true } : { ok: false, reason: r.status === 413 ? 'size' : 'fail' };
  },
}
```

Tell the library how the save went: resolve to `{ ok: false, reason: 'size' }` when
your backend does not take a state this big, to `{ ok: false }` (or reject) when it
could not be reached — a `Response` with `ok: false` counts as the latter. The status
line next to the tabs then says “Not saved to your account…” instead of “Saved to
your account”, and a failed save is tried once more in 30 s; anything else counts as
saved. The state can grow well past a few kilobytes — formula scripts alone may take
120 KB — so mind two limits of your own: the body size your backend accepts, and
`keepalive: true` on `fetch`, which browsers refuse for bodies over 64 KB.

`state.at` is the time of the last change; the fresher of local and remote wins, so
store the object as is and refuse writes older than what you have. The state is plain
JSON (tabs, indicators, drawings as `[timestamp, price]` points, the data of feature
modules) and typically takes a few kilobytes; with every module at its cap and 160
charts it is about 320 KB before drawings. Everything read back goes through
`calc.normState`, so a damaged or hostile state cannot break the page.

## Control object

| Method | |
|---|---|
| `chart.setSymbol(ref)` | Open a symbol in the active chart |
| `chart.setInterval(tf)` | Switch the interval of the active chart: a ready-made one or a custom one (`'45min'`, `'3h'`, `'2d'`) |
| `chart.openSymbol(ref)` | Open a symbol in its own tab, or focus the tab that has it |
| `chart.state()` | Current state object |
| `chart.cells()` | Live charts of the current tab; `cell.chart` is the KLineChart instance — the whole engine API is available |
| `chart.refreshTheme()` | Re-read CSS variables and repaint (after you change them from script) |
| `chart.on(event, fn)` | Listen to an event of the terminal (`cell:ready`, `cell:data`, `tab:change`… — the list is in [FEATURES.md](FEATURES.md#events)) or of a feature module; returns the unsubscribe function |
| `chart.destroy()` | Remove charts and listeners |
| `chart.version` | Library version |

Feature modules add their own methods to this object (for example `chart.<module>.…`).
The container gets `data-ready="1"` when the terminal is built.

## Embedded chart

`embed` turns the terminal into one chart that lives inside a page of yours — an
article, a quote page, a dashboard tile. The container may be any size; give it a
height.

```js
const chart = await createFireChart(el, {
  datafeed,
  embed: { symbol: 'AAPL', interval: '1d' },   // or just `embed: true`
});
```

What the mode changes:

- **One chart.** No tabs, no layouts, no bottom bar. The saved state is one tab with one
  chart; an embedded chart keeps it under its own key (`fire-charts-state-embed` unless
  you set `storageKey`), so it never replaces the tabs of a full terminal. Drawings are
  kept per symbol, as always.
- **One compact bar**: zoom buttons, the switch of the drawing toolbar, chart type,
  indicators, undo and redo, the buttons of the feature modules — whatever does not fit
  goes to “More”, as in the terminal. The drawing toolbar opens over the left edge of the
  chart by its button and folds into columns when the chart is low.
- **Menus and dialogs open in a layer above the page** (an element with the classes of
  your container plus `fc-portal`, appended to `<body>`): a small container does not cut
  them. A menu closes when the page is scrolled away. While the chart itself is full
  screen they stay inside it.
- **The page keeps scrolling through the chart.** A vertical swipe and a plain wheel
  belong to the page; a horizontal drag, a pinch, `Ctrl`/`⌘` + wheel, a horizontal wheel
  and `Shift` + wheel belong to the chart; a long press shows the crosshair, and the
  finger then moves it in any direction. While the user draws (a tool is armed or a
  drawing is selected) and while the chart is full screen, every gesture is the chart's.
- **Keyboard** of a focused chart: `←` / `→` scroll (with `Shift` — by a screen), `+` /
  `−` zoom, `Home` / `End` go to the oldest loaded and to the last candle. `Esc`,
  `Delete`, `Ctrl+Z` / `Ctrl+Y` work only while the focus is inside the chart — the page
  keeps its own shortcuts. The chart is an ordinary stop in the tab order of the page.
- **Legends of indicators** (name, values, the gear and the cross) are on screen all the
  time on a chart 240 px high and more, only next to the crosshair on a lower one, and
  never below 180 px — there they would cover the candles. Indicators are still managed
  from the Indicators dialog.

| `embed.…` | Default | |
|---|---|---|
| `symbol` | the saved one | The symbol of the chart |
| `interval` | the saved one | Its interval |
| `bar` | `'top'` | `'top'` — the bar is a row above the chart; `'over'` — a strip over its top left corner: the chart keeps the whole container (the CSS variable `--fc-embed-bar` on the container is how wide the strip may get, 320 px by default) |
| `search` | `false` | Symbol search on the bar |
| `intervals` | `true` | The row (drop-down) of intervals on the bar |
| `fullscreen` | `true` | The “Full screen” button |
| `zoom` | `true` | The zoom buttons |
| `tools` | `true` | The switch of the drawing toolbar |
| `legend` | `true` | The engine's own O/H/L/C line. `false` — you show the candle under the cursor yourself (below) |
| `bars` | `0` | How many candles the first frame shows across the chart (10–2000; `0` — as the engine decides) |
| `gap` | `0` | Free pixels between the last candle and the price axis in that frame |
| `pageScroll` | `true` | `false` — the chart takes every gesture, as the terminal does |

In this mode the control object has `chart.embed` (it is `null` in a regular terminal):

| Method | |
|---|---|
| `chart.embed.fit(n, { gap })` | Show `n` candles across the chart, the last one `gap` pixels from the price axis |
| `chart.embed.zoom(k)` | Zoom by a factor (`> 1` — closer); the right edge stays in place |
| `chart.embed.toLatest()` | Scroll to the last candle |
| `chart.embed.pageScroll(yes)` | `false` while you show the chart in a full window of your own (the chart then takes every gesture), `true` to give the vertical swipe and the plain wheel back to the page |
| `chart.embed.touchScroll()` | Whether a vertical swipe reaches the page. `false` means this build of the engine cannot give touches away — keep such a chart off touch screens, or the page will not scroll over it |

The candle under the cursor, when the page shows it itself (`legend: false`):

```js
on: {
  'cell:create': (cell) => cell.chart.subscribeAction('onCrosshairChange', (c) => {
    const at = c?.paneId ? [].concat(cell.chart.convertFromPixel([{ x: c.x, y: 0 }], { paneId: 'candle_pane' }))[0] : null;
    const bar = cell.chart.getDataList()[at?.dataIndex];   // undefined — the cursor has left
    …
  }),
}
```

Notes for the host page:

- Colors come from the same CSS variables (`--fc-bg`, `--fc-text`…); the layer of menus
  gets the classes of your container, so set the variables by a class rule, not by an
  id. A transparent `--fc-bg` makes the menus transparent as well.
- A feature module that does not suit a small chart is switched off as usual:
  `features: { watchlist: false, layouts: false, ranges: false }` (`layouts` and `ranges`
  have nothing to show in this mode anyway).
- The volume bars of a small chart are better drawn inside the price pane — the
  indicator `VOLP` of the built-in `volume` module — than in a pane of their own (`VOL`).
- The page scrolls through the chart thanks to a switch inside the engine build that
  ships with the library (`vendor/klinecharts.min.js`); `touchScroll()` tells whether it
  is there. The wheel rule does not depend on it.

`examples/embed.html` shows both kinds of the bar on a long page.

## Bar replay

The “Replay” button of the toolbar lets the user pick a candle (or a date): every
chart of the tab forgets what came after that moment, and the candles come back one by
one — step forward and back, play and pause at 0.5, 1, 2, 5 or 10 candles per second,
back to the start, exit to real time. Indicators, the price scale and the legend are
calculated from the shown candles only, the live refresh is held, history still loads
on a scroll to the left, drawings work as usual — except that a drawing made before the
replay and standing entirely on later candles is hidden until the replay reaches its
first point (a horizontal line or a price label has no place in time and stays; what
is drawn during the replay is always shown). The active chart drives: one step is
one of its candles; the other charts of the tab end at the same moment. A chart with a
longer interval shows its open bar rebuilt from complete bars of a shorter interval of
the same symbol (a week from days, a day from hours), so the datafeed is asked for
those too. Changing the symbol or the interval keeps the replay moment. The mode is not
saved: after a reload of the page the charts are live. The other modules follow the
same clock: comparison lines, event marks, alert lines and host levels end at the
replay moment (levels, being today's, are hidden), a snapshot shows what is on screen,
a shared link carries the ordinary state of the chart, and the watchlist — whose
prices stay current — says so under the list. Days are UTC days: a daily bar is
complete at the next UTC midnight, which fits exchanges whose session lies inside one
UTC day; where a session starts before UTC midnight (Sydney), the daily candle that
is being built misses the bars of that first hour until the day is complete.

It needs nothing from the datafeed beyond `getBars` with `before`: the bars after the
replay moment are taken from what is already loaded or requested in time windows
(`before = moment + limit × interval`, `limit` 1000).

| Method | |
|---|---|
| `chart.replay.start(timestamp)` | Start (or restart) at a moment, ms: bars complete by it stay on screen |
| `chart.replay.pick()` | Ask the user for the start: a click on a candle or a date |
| `chart.replay.step()` | One candle of the active chart forward; resolves to `false` when there are no more |
| `chart.replay.back()` | One candle back |
| `chart.replay.toStart()` | Back to the moment the replay started from |
| `chart.replay.play()`, `.pause()` | Run and hold the timer |
| `chart.replay.setSpeed(n)` | Candles per second: `0.5`, `1`, `2`, `5`, `10` |
| `chart.replay.stop()` | Exit to real time |
| `chart.replay.state()` | `{ on, until, start, playing, speed }` — `until` is the replay moment (ms, exclusive), `null` in real time |

`chart.on('replay:change', (state) => …)` reports every change of that state. Switch
the module off with `features: { replay: false }`. For module authors — how not to
show the future in your own overlay: [FEATURES.md](FEATURES.md#bar-replay-do-not-show-the-future).
## Symbol comparison

The “Compare” button (module `compare`) opens the symbol search and adds the chosen
symbol to the active chart as a line — up to 5 per chart, each with its own color, a
legend row (change in percent at the candle under the crosshair, hide, remove) and a
mark at the right edge. While a chart has comparisons its price scale is percent of
the first visible candle; the scale the user had comes back with the last comparison
removed.

| | |
|---|---|
| `chart.compare.list()` | Comparisons of the active chart: `[{ ref, c, off? }]` — symbol, color slot (0–4), hidden |
| `chart.compare.add(ref)` | Add a symbol; `false` if the chart is full, the symbol is already there or is the symbol of the chart |
| `chart.compare.remove(ref)`, `chart.compare.toggle(ref)` | Remove a line; hide or show it |
| event `compare:change` | `{ ref, list }` — the symbol of the chart and its comparisons after a change |

Data comes from your `datafeed`, nothing else is needed: `resolveSymbol(ref)` and
`getBars` on the interval of the chart (first `chunk`-sized request, older candles as
the chart is scrolled left, the last 20 candles with every refresh of the main
series). A symbol whose `tfs` does not list the interval is not requested — its legend
row says there is no data. Candles are matched to the candles of the main symbol: for
each of them the latest comparison candle that started no later (daily, weekly and
monthly candles — by calendar day, ISO week and month, so a different first trading
day does not shift anything); a closed market keeps its last value. The list is saved
with the chart (`cell.x.compare`) and restored like tabs and drawings. Switch the
module off with `features: { compare: false }`.

## Feature modules

The toolbar buttons beyond the core (range buttons, replay, snapshot, CSV) and every new
capability are feature modules: one file each in `src/features/`, listed in
`src/features/index.js`. You can switch a built-in one off (`features: { csv: false }`),
give it options, or pass a module of your own in `plugins` — it gets the same context
as the built-in ones: events, data filters, toolbar slots, a side panel, saved state,
and a way to add methods here. The format and a complete example:
[FEATURES.md](FEATURES.md), `examples/plugin.html`.

### Built-in feature modules

Eighteen modules, in the order they are set up (the order of their buttons). Each can be
switched off with `features: { <name>: false }`.

| Module | What it adds | Options (`features.<name>`) |
|---|---|---|
| `ranges` | Range buttons of the bottom bar (1D … All) | — |
| `compare` | “Compare” button: up to five other symbols as lines on the same chart, the scale in percent of the first visible candle | — See [Symbol comparison](#symbol-comparison) |
| `volume` | Volume on the price chart: the indicator `VOLP` draws the volume bars along the bottom of the price pane instead of a pane of its own | `{ height: 20 }` — percent of the pane the tallest bar takes. See [Volume on the price chart](#volume-on-the-price-chart) |
| `layouts` | Layouts of 3, 6, 8, 9, 12 and 16 charts and the links between the charts of a tab (symbol, interval, crosshair, date) | See [Layouts and links](#layouts-and-links) |
| `positions` | Drawing tools “Long position”, “Short position”, “Price range” and “Date range” | — See [Drawing tools](#drawing-tools) |
| `profile` | Volume profile: the indicator `VP` (a volume-by-price histogram of the bars on screen with the point of control and the value area) and the drawing tool “Volume profile of a range” | Defaults of a new profile: `{ rows: 28, area: 70, width: 26, left: false, va: true, poc: true }` — rows (4–200), value area % (10–100), width in % of the chart (5–80), side, value area and POC line on/off |
| `replay` | “Replay” button and its control strip: the charts of the tab forget what came after a chosen moment, the candles come back one by one | — See [Bar replay](#bar-replay) |
| `levels` | Horizontal price levels from your data with labels at the price axis and a “Levels” button | `{ on: true, max: 60, ttl: 300000 }` — shown by default, how many levels to take, how long an answer is fresh (ms). Needs `providers.levels` |
| `patterns` | Drawing tools for Elliott waves and chart patterns (ABCD, XABCD, head and shoulders…) | — See [Drawing tools](#drawing-tools) |
| `scripts` | “My indicators”: an editor of indicators written in the formula language, saved scripts as ordinary indicators of the terminal | `{ docs, compat, compatDocs, … }` — see [My indicators](#my-indicators) |
| `templates` | Indicator templates: a named set of indicators applied to one chart or to all charts of the tab, a default set for new charts | See [Indicator templates](#indicator-templates) |
| `tester` | Strategy tester: a strategy (in the formula language or in Pine Script) is run over the history of the chart — the trades on the chart, a report, the equity curve and the list of trades in a panel under the charts | `{ bars: 20000, chunk: 1000, docs, pineDocs }` — see [Strategy tester](#strategy-tester). Loads on demand |
| `alerts` | Price alerts set on the chart: the bell button, lines that can be dragged, the chart menu; with a provider — alerts on indicators and on drawings too | See [Price alerts](#price-alerts) and [Alerts by a rule](#alerts-by-a-rule). Works alone or with `providers.alerts` |
| `marks` | Event marks along the time axis: news, earnings, dividends, splits or your own kinds | See [Event marks](#event-marks). Needs `providers.marks` |
| `share` | “Share” button: a link to the chart and its picture | See [Snapshot, brand and sharing](#snapshot-brand-and-sharing). The link needs `providers.share` |
| `watchlist` | The watchlist panel next to the charts | See [Watchlist](#watchlist) |
| `snapshot` | “Snapshot” button: the chart as PNG, with your brand when `options.brand` is set | See [Snapshot, brand and sharing](#snapshot-brand-and-sharing) |
| `csv` | “Download data (CSV)” button | — |

### Volume on the price chart

The built-in `VOL` indicator takes a pane of its own. On a small chart — an
[embedded](#embedded-chart) one, a cell of a 16-chart layout — that pane costs the candles
too much height. The indicator `VOLP` (Indicators → On the price chart, module `volume`)
draws the same bars inside the price pane, under the candles: the tallest bar of the
candles on screen takes `height` percent of the pane (20 by default, 5–60), rising and
falling candles in the colors of the theme. The price scale does not see it. A candle
without volume has no bar; the legend shows the volume of the candle under the crosshair.
The height is the parameter of the indicator, so it is saved with the chart; the default
of a newly added one comes from the host:

```js
createFireChart(el, { features: { volume: { height: 25 } } });
```

The pure part is exported for reuse: `volumeBars(bars, from, to, zone)` →
`{ max, list: [{ i, h, up }] }` (heights in pixels for a zone `zone` pixels high) and
`volumeText(v)` (`1.2M`, `345K`) — `features/volume.js`.

### Volume profile

Nothing to set up: the profile is computed from the bars your datafeed returns (their
`volume`). The user switches it on in the Indicators dialog (`VP`) and changes the
settings with the gear; the settings are the indicator's parameters
(`[rows, value area %, width %, side, value area 0/1, POC 0/1]`), saved with the chart.
For a symbol without volume a short “No volume data” note is shown instead of an empty
histogram. The pure function is exported for your own use:

```js
import { volumeProfile } from './src/features/profile.js';
const p = volumeProfile(bars, { rows: 28, area: 0.7 });   // null when there is no volume
// p.total[i] — volume of row i (0 is the lowest), p.up / p.down — by the direction of the bar,
// p.pocPrice — point of control, p.val … p.vah — the value area, p.lo, p.hi, p.size — the rows
```

### Price levels (`providers.levels`)

Support and resistance, targets, option walls, your own signals — anything you can put
on a price becomes a line with a label at the price axis:

```js
createFireChart(el, {
  datafeed,
  providers: {
    // symbol — what datafeed.resolveSymbol() returned; tf — the interval of the chart
    levels: async (symbol, { ref, tf }) => {
      const rows = await fetch(`/my-api/levels?s=${symbol.ref}&tf=${tf}`).then((r) => r.json());
      return {
        levels: rows.map((r) => ({ price: r.price, label: r.name, kind: r.type, color: r.side === 'buy' ? 'up' : 'down', weight: r.score })),
        kinds: { sr: 'Support and resistance', targets: 'Targets' },   // menu titles of the groups
      };
    },
  },
});
```

| Field of a level | | |
|---|---|---|
| `price` | number, required | Where the line goes |
| `label` | string | The name on the label, next to the price (up to 48 characters) |
| `kind` | string | Group id — lower-case letters, digits, `-`, `_`. Each group has its own switch in the menu of the “Levels” button; without it the level goes to one common group |
| `color` | string | `'#rrggbb'`, `'rgb(…)'` or a theme color: `'up'`, `'down'`, `'accent'`, `'muted'`, `'text'`. The accent color by default |
| `weight` | number 0–100 | Importance: when labels meet, the heavier one keeps its place and names a merged label |

The provider may return just the array of levels. It is called when a chart opens a
symbol or an interval (one call for several charts of the same symbol) and again when
the answer is older than `ttl`. An empty answer means “this symbol has no levels”: the
button is hidden. A rejected promise keeps the lines that are already on the chart.
Whether levels are shown and which groups are hidden is saved with the state.

Host API and events: `chart.levels.refresh()` asks the provider again,
`chart.levels.show(true | false)` switches the levels; `levels:load`
(`{ ref, tf, levels }`) fires when an answer is on the chart, `levels:change`
(`{ on, hide }`) — when the user changes the switches.

## Watchlist

A panel to the right of the charts: symbols with the last price and the change for the
day. A click on a row opens the symbol in the active chart; with the focus in the list
the arrow keys walk through the symbols and open each one. Several named lists (up to
10, 100 symbols each), sections inside a list, drag to reorder (the row menu and
`Alt`+arrows do the same on a touch screen and from the keyboard). The lists live in the
state (`state.x.watchlist`), so they are saved locally and through `sync` with
everything else. On a phone the panel slides over the charts and closes once a symbol is
picked. The button is in the top bar; `features: { watchlist: false }` removes the module.

```js
createFireChart(el, {
  datafeed,
  // Prices for the whole list in one call. Asked every `poll` ms, only while
  // the panel is open and the page is visible.
  providers: {
    quotes: async (refs) => {
      const rows = await fetch(`/my-api/quotes?s=${refs.join(',')}`).then((r) => r.json());
      return Object.fromEntries(rows.map((q) => [q.symbol, { price: q.last, changePct: q.changePercent, delayed: q.delayed }]));
    },
  },
  features: {
    watchlist: {
      defaults: [{ h: 'Crypto' }, 'BTCUSDT', 'ETHUSDT', { h: 'Stocks' }, 'NASDAQ:AAPL'], // the list of a first-time user
      open: true,   // open on the first visit when the terminal is at least 900 px wide
      poll: 20000,  // ms between quote requests, not below 5000
      width: 272,   // panel width, px
      sources: [{ title: 'My portfolio', load: async () => ['NASDAQ:MSFT', 'NASDAQ:NVDA'] }], // list menu entries that add symbols in bulk
    },
  },
  on: { 'watchlist:open': (ref) => console.log('opened from the list', ref) },
});
```

**`quotes(refs)`** returns `{ [ref]: { price, changePct, change?, time?, delayed? } }`:
`price` is the last price, `changePct` — the change for the day in percent, `time` — ms,
`delayed: true` marks the row with an asterisk and a “Delayed quote” note. A symbol that
is missing in the answer — or every symbol when there is no provider — gets its price
and change from the last two daily bars of the datafeed (`getBars` with `tf: '1d'`,
`limit: 2`, one symbol at a time, at most once in five minutes each), so the panel works
with the datafeed alone. Names and tickers come from `resolveSymbol`; a symbol it does
not know stays in the list as a row marked “No data” and is not asked about again.

| Event | |
|---|---|
| `watchlist:open` | `ref` — a symbol was opened from the list |
| `watchlist:toggle` | `open` — the panel was opened or closed |
| `watchlist:change` | `lists` — the user changed a list: `[{ name, items }]`, an item is a symbol or `{ h: 'Section' }` |

| Method | |
|---|---|
| `chart.watchlist.show()`, `.hide()`, `.toggle()`, `.shown()` | The panel |
| `chart.watchlist.lists()` | A copy of all lists |
| `chart.watchlist.refs()` | Symbols of the current list |
| `chart.watchlist.add(ref)`, `.remove(ref)` | Change the current list; `add` returns `false` for a repeat, a bad reference or a full list |
| `chart.watchlist.quotes()` | The quotes on screen: `{ [ref]: { price, changePct, …, src: 'host' \| 'bars' } }` |
| `chart.watchlist.refresh()` | Ask for the quotes now |

Until the user changes something nothing is stored and the list is `defaults` — you can
change the defaults later and first-time users get the new list.

## Event marks

News, earnings, dividends, splits — or any events of your own — as small badges along
the bottom edge of the price pane (the built-in module `marks`). Give the terminal a
source and the rest is automatic: every badge stands on its candle, events of
neighbouring candles fold into one badge with a counter when you zoom out, hover or
tap opens a card with the title, text, date and an “Open” link, and a toolbar button
switches the marks on and off — all of them or by kind (saved with the rest of the
state). The badges are part of the chart canvas, so they are in the PNG snapshot too.
Without a provider the module stays off; while a symbol has no marks its button is hidden.

```js
createFireChart(el, {
  datafeed,
  providers: {
    // from, to — UTC midnights in ms, both days included; to is null for "up to the future"
    marks: (ref, from, to, symbol) => fetch(`/my-api/events?s=${ref}&from=${from}${to ? `&to=${to}` : ''}`).then((r) => r.json()),
  },
  features: {
    marks: { kinds: { news: { thin: [{ bar: 6, value: 3 }] }, buyback: { label: 'Buybacks', color: '#e5488d' } } },
  },
});
```

The provider returns an array of marks (or `{ marks: [...] }`):

| Field | | |
|---|---|---|
| `t` | number \| string | When: unix seconds (ms are accepted too) for an event that has a moment, `'YYYY-MM-DD'` for an event of a whole day — the same two forms as candle times |
| `kind` | string | `'earnings'`, `'dividend'`, `'split'`, `'news'` or your own (lower-case letters, digits, dashes) |
| `title` | string | Short caption, up to 200 characters. Required |
| `text` | string, optional | One or two lines of details, up to 600 characters |
| `href` | string, optional | Where “Open” leads (a new tab): `http(s)://…` or an address on your own site. Anything else is dropped |
| `value` | number, optional | A number of the kind: importance of a story, the surprise of an earnings report… Used by `signed` and `thin` below |
| `status` | `'planned'` \| `'forecast'`, optional | The event has not happened yet: the badge is an outline (dashed for a forecast) |
| `day` | `'YYYY-MM-DD'`, optional | For an event with a moment: its date at the exchange. On daily, weekly and monthly charts it puts the event on the right candle without knowing the time zone |
| `settled` | number \| `'YYYY-MM-DD'`, optional | When the outcome the mark tells (its `text` and `value`) became known, if that is later than `t`: unix seconds, or a date — from the start of that day. An earnings mark that carries the price reaction of the next session is the typical case. A chart held at an earlier moment (a bar replay) shows such a mark as planned, without `text` and `value` |

Title and text are shown as plain text — markup from the provider is never inserted
into the page.

**Which candle.** On daily and longer intervals an event belongs to the candle of its
day (`day`, or the date of `t`), on intraday intervals — to the candle of its time; a
whole-day event starts at UTC midnight, that is, on the first candle of that day. An
event on a weekend, a holiday or between sessions goes to the next candle. Events
older than the loaded history wait until the history is scrolled in.

**The future.** “Later than the last candle” is decided by the candles, not by the
clock. A planned event stands to the right of the last candle, as many candles away as
the average step of the loaded ones gives; when that place is off screen, everything
ahead folds into one badge at the right edge with an “Upcoming” card. An event that
has already happened (weekend news) waits in the place of the next candle. While
another module holds the refresh of the last candles (the `poll` filter — a bar replay
does), the chart shows the past, and nothing later than its last candle is drawn. A
module that knows the exact moment the shown time ends at answers the filter
`replay:until` (ms, or `null` in real time): marks later than that are hidden even
inside a candle that is still open, and a mark whose outcome was not known yet
(`settled`) is shown as it stood on the calendar — planned, title only.

**Requests.** The module asks for what is on screen plus one screen on each side,
some 350 ms after scrolling stops, in calendar-aligned windows: a quarter for
intraday intervals, a year for daily, five years for weekly and ten for monthly. The
window of the last candle is open-ended (`to` is `null`) — it brings the planned
events as well — and is asked again every 5 minutes; the others are kept for the
session. The same windows repeat for every visitor, so the answers cache well: do not
add anything that changes from request to request to the address. A failed request is
silent and is retried later.

| Option (`features.marks`) | Default | |
|---|---|---|
| `kinds` | the four built-in | `{ <kind>: { label, glyph, color, signed, thin } }` on top of `earnings`, `split`, `dividend`, `news`; `false` drops a kind. `label` — its name in the menu and on the card; `glyph` — the letter on the badge (the first letter of the label by default); `color` — a CSS color or a `--fc-*` variable; `signed: true` — color by the sign of `value` (up / down colors; `earnings` does so); `thin` — `{ bar, value }` or a list of them: “when a candle is narrower than `bar` px, show only marks with `value` or more”. The order of the kinds is their weight: a badge of several events shows the letter of the first kind in the list |
| `margin` | `1` | How many screens to load on each side of the visible one |
| `refresh` | `300000` | How often the newest window is asked again, ms; `0` — never |

| | |
|---|---|
| `chart.marks.list(cell?)` | Marks loaded for a chart (the active one by default) |
| `chart.marks.badges(cell?)` | Badges on screen: `[{ x, y, count, kind, ahead, edge, marks }]`, `x`, `y` — viewport pixels |
| `chart.marks.enabled()`, `chart.marks.enable(yes)` | The main switch |
| `chart.marks.refresh()` | Drop the loaded windows and ask the provider again |
| event `marks:open` | `(mark, ref)` — the user followed the link of a card |
| filter `marks:list` | `(marks, cell)` — a plugin may drop marks or add its own (the same fields as from the provider) before they are placed: `ctx.filter('marks:list', (list, cell) => [...list, ...myTrades(cell.st.ref)])`; call `chart.marks.refresh()` when your part changes |

## Price alerts

The `alerts` module (`src/features/alerts.js`) lets the user set a price level on the
chart: the bell button in the top bar, the chart menu (right click, or a long press on
a touch screen) or the “+” that follows the crosshair at the price axis. An alert is a
dashed line with a bell and the price at the axis. Dragging the line changes the
price; the menu of the line and the window of the bell button pause it, edit its note
and remove it. A triggered alert turns gray with a check mark.

**Without a backend** the module works on its own: alerts are kept in the state of the
terminal (`state.x.alerts`, so they follow `storage` and `sync`), compared with the
loaded bars while the page is open — charts on screen with every refresh, the other
symbols by asking the datafeed for the last bars — and a triggered one shows a
message in the chart and, if the user allowed it in the window of the bell button, a
browser notification. Up to 30 alerts per symbol, 100 in total.

**With a backend** you give a provider, and the module only draws what it returns —
storing, checking prices and delivering (push, e-mail, a messenger) is yours:

```js
createFireChart(el, {
  datafeed,
  providers: {
    alerts: {
      // alerts of the symbol; keep returning a triggered one (with `fired`) for as long as it should stay on the chart
      list: (ref) => fetch(`/my-api/alerts?symbol=${ref}`).then((r) => r.json()),
      create: ({ ref, price, direction, note }) => post('/my-api/alerts', { ref, price, direction, note }),
      update: (id, patch) => post(`/my-api/alerts/${id}`, patch),     // patch: { price?, direction?, note?, on? }
      remove: (id) => post(`/my-api/alerts/${id}/delete`),
      // optional: may this user set an alert on this symbol?
      canCreate: (ref) => (signedIn ? true : { ok: false, reason: 'signin', href: '/login' }),
    },
  },
  features: { alerts: { manageUrl: '/alerts', refresh: 120000 } },
});
```

| | |
|---|---|
| Alert | `{ id, price, direction, note?, on?, fired? }`. `direction` is the side the price comes from: `'up'` — the level is above the price and the alert waits for a rise to it, `'down'` — for a fall. `on: false` — paused. `fired` — the time (ms) it was triggered |
| `list(ref)` | `Promise<Alert[]>`. Called when a chart of the symbol is loaded, when the page becomes visible again, every `refresh` ms and on `chart.alerts.refresh()` |
| `create(alert)` | `Promise<Alert>`. `price` is rounded to the precision of the axis; `direction` is worked out from the last loaded bar — your answer wins, so a backend that knows the live price may return another side |
| `update(id, patch)` | `Promise<Alert>`. The line was dragged (`price`, `direction`), paused or resumed (`on`), or its note was edited (`note`) |
| `remove(id)` | `Promise`. Also used to dismiss a triggered alert |
| `canCreate(ref)` | `true`, or `{ ok: false, reason, text?, href? }` (may be a promise). `reason: 'signin'` — the user sees an invitation to sign in with a link to `href` instead of the form; `reason: 'unsupported'` — the bell button is dimmed and explains itself with `text` |
| Errors | Reject with an error. `error.text`, if set, is shown to the user as is (plain text) — otherwise “Could not save the alert”. The line returns to where it was |

Module options (`features: { alerts: { … } }`): `manageUrl` — the “All alerts” link in
the window; `refresh` — ms between re-reads of the provider's list (`0`, the default —
only on the occasions above); `poll` — ms between checks of local alerts (30 000 by
default, not less than 5 000). `features: { alerts: false }` switches the module off.

Events (`chart.on`): `alerts:create`, `alerts:update`, `alerts:remove` with the alert;
`alerts:fire` with the alert and the price — local alerts only (with a provider the
backend knows first). Methods: `chart.alerts.list(ref?)`,
`chart.alerts.create({ ref?, price, note? })`, `chart.alerts.remove(id)`,
`chart.alerts.refresh()` — call it when your backend tells the page that an alert was
triggered, `chart.alerts.open()` — the window.

What comes from the provider is treated as data, never as markup: text is escaped, an
`href` must start with `/` or `http(s)://`, an alert without a positive finite price
is dropped.

### Alerts by a rule

Besides a price level an alert may watch **a drawing** — the price crossed a trend
line, a ray, a horizontal line, left a channel, entered a rectangle — or **an
indicator**: its line crossed a number (“RSI above 70”), another line (the fast average
crossed the slow one, MACD crossed its signal line) or the price, or its value entered
or left a range. Such an alert fires once or every time (at most once per bar), on
complete bars only or within the bar in progress.

Someone has to check the condition while the page is closed, so these alerts exist
only with a provider — one that says so with `rules`:

```js
providers: {
  alerts: {
    // …list, create, update, remove, canCreate as above, plus:
    rules: (ref) => ({ intervals: ['1h', '4h', '1d'], max: 10, used: 3 }),   // or null — not for this symbol
  },
}
```

| | |
|---|---|
| `rules(ref)` | `{ intervals, max?, used?, test?, scripts? } \| null` (may be a promise). `intervals` — the chart intervals such alerts can be counted on; without the method the user sees price alerts only. `scripts: { langs, max?, used? }` — alerts on the user's own scripts: the languages the host counts (`'fcs'` — the formula language); without it such alerts are not offered |
| Rule alert | `{ id, tf, rule, every?, intra?, note?, on?, fired?, ended?, script?, why?, repeat? }` — no `price`. `tf` is the interval of the chart it was set on; `every` — fires every time, not once; `intra` — counts the bar in progress; `ended` — the time (ms) it was taken off without firing (its drawing is over, the rule cannot be counted) |
| `list(ref)` | Returns the rule alerts of the symbol next to the price alerts, in one array |
| `create({ ref, tf, rule, every, intra, note, script? })` | A rule alert arrives without `price` and with `rule`; a rule on the user's own script brings the copy of it — `script: { lang, id, name, src, p }` (see below) |
| `update(id, patch, alert)` | `patch`: `{ rule?, every?, intra?, note?, on?, script? }` (`script` — a new version of the script after the user edited it). A new `rule` means the drawing of the alert was moved. The third argument is the alert as the module knows it — `alert.rule` tells the two kinds apart |
| `remove(id, alert)` | The same second argument |
| `test(id, bars, alert)` | Optional, for a test backend that checks nothing by itself: “check this alert on the last `bars` bars now” → `{ fired }` — whether that check triggered it (an “every time” alert stays active afterwards, so the alert itself does not tell). Offered to the user only when `rules()` answered `test: true` |

**The rule** is plain JSON, built by the forms of the module and cleaned by
`cleanRule` — run it on your backend too, the rule comes from a browser:

```js
{ t: 'draw', op: 'up' | 'down' | 'any', fig: { n: 'segment', p: [[timestamp, price], [timestamp, price]] }, log? }
{ t: 'draw', op: 'enter' | 'exit' | 'exitUp' | 'exitDown', fig: { n: 'rect', p: […] } }          // a channel, a rectangle
{ t: 'ind', op: 'up' | 'down' | 'any', a: { k: 'ind', n: 'RSI', p: [14], l: 'rsi1' }, b: { k: 'num', v: 70 }, ha? }
{ t: 'ind', op: 'any', a: { k: 'price' }, b: { k: 'ind', n: 'EMA', p: [50], l: 'ema1' } }       // the price against a line
{ t: 'ind', op: 'enter' | 'exit', a: { k: 'ind', … }, lo: 30, hi: 70 }
```

`fig` is the saved form of a drawing; the tools an alert can follow: `segment` (watched
along its continuation to the right as well), `rayLine`, `straightLine`,
`horizontalStraightLine`, `horizontalRayLine`, `horizontalSegment`, `priceLine`,
`parallelStraightLine`, `priceChannelLine`, `rect`. `log` — the chart had a logarithmic
scale (a drawn line is then straight in log-price); `ha` — count the indicator on
Heikin Ashi bars. The indicators: the 27 of the engine and the library's own
(`EXTRA_INDICATORS`) — and the user's own scripts from the formula editor:

```js
{ t: 'ind', op: 'up', a: { k: 'fcs', l: 'p0', t: 'Fast' }, b: { k: 'num', v: 100 }, s: 'MA cross' }   // plot 0 of the script
{ t: 'ind', op: 'any', a: { k: 'fcs', l: 'p0' }, b: { k: 'fcs', l: 'h1' } }                          // against its hline 1
{ t: 'sig', i: 0, m: 'Fast crossed above slow at {value}', s: 'MA cross' }                          // its alert() number 0
```

**Alerts on a script.** The script is not part of the rule: the alert keeps a copy of
it — `{ lang, id, name, src, p }`: the language, the id in "My indicators", the title,
the text and the input values at the moment it was set — and the host counts the copy.
`list` gives the copy back without the text, with a fingerprint `f` of it
(`fingerprint` of `src/script-alerts.js`): when the user's saved script no longer
matches, the alerts window offers to update the alert to the new version (`update`
with `script`); a deleted script leaves the alert with its copy. `why` — the reason a
host paused the alert (`'heavy'`, `'bars'`, `'run'`, `'errors'`, `'engine'`,
`'feature'`, `'lost'`, `'data'` — it reads a symbol or an interval the host does not
have), shown in the row. A signal may fix how often it fires (`freq` of
the engine's `outputs.alerts`, docs/SCRIPT.md): the form then offers no choice, and the
host stores `every`/`intra`/`repeat` from `signalModes(freq)` — `repeat`: the bar in
progress fires on every check, not once per bar.

Both engines of the library fit: the formula language (`fire-charts/script`) and the
Pine Script compatible mode (`src/compat/index.js`, `lang: 'compat'`; its signals —
`alertcondition()`, all the `alert()` calls together and the fills of a strategy —
[COMPAT.md, "Alerts"](COMPAT.md#alerts)). A signal of the compatible mode may say per
hit how eager it is on a bar in progress (`freqs`: a call that waits for the close does
not fire within the bar) and what it says then (`early`); `evaluate()` honours both.
A script that reads other symbols and intervals (`requests`, see "Data of other
symbols in scripts") needs their bars: the host loads them the way its chart does and
passes them with the rest of the run options — `scriptSource(script, values, { options })`,
`options` an object or `(bars) => object` (`{ symbol, interval, session, data, live, now }`);
`scriptFacts()` says `data: true` for such a script.

```js
import { compile } from 'fire-charts/script';
import { scriptFacts, ruleFits, scriptSource, signalText, SCRIPT_ALERT_LIMITS } from 'fire-charts/script-alerts';

const script = compile(copy.src);                       // the engine of copy.lang
const facts = scriptFacts(script);                      // { ok, lines, signals, data } — or { ok: false, why: 'errors' | 'feature' | 'nothing' }
if (!facts.ok || !ruleFits(alert.rule, facts)) refuse();
const options = { symbol: 'NASDAQ:AAPL', interval: '1h', data: await loadBars(script.requests?.(copy.p, chart) || []) };
const source = scriptSource(script, copy.p, { key: hashOf(copy.src), memo, options });   // a run with budgetOf(copy.lang)
const r = evaluate({ rule: alert.rule, intra, repeat, seen, lastAt }, bars, { tf, closed, memo, script: source });
if (source.last && !source.last.ok) countFailure(source.last.error);            // over the budget: pause after a few in a row
if (r.fire?.what === 'sig') notify(signalText(r.fire.text || alert.rule.m, r.fire.x, fmt));
```

`scriptSource` keeps the run in `memo` by the key, the values and the bars: alerts of
one series with the same script and values are counted once. The budget of a run on a
host is `budgetOf(lang)` — `SCRIPT_ALERT_LIMITS.budgets`: 1,000,000 operations of the
formula language (a twentieth of the editor's), 5,000,000 of the compatible mode (a
sixth of its editor's; its operations are smaller); a script over it fails with
`E_BUDGET`, and the form says so before the alert is set, counting with the same budget.
A run of a Pine Script takes 10–150 ms on 700 bars: a server had better count it off the
main thread (a worker). A script is user text: the engine runs it
without `eval`, and its titles reach the page only as text.

**Checking it on a server.** `src/alert-rules.js` has no DOM and no engine in it and
runs in Node as it is (`import { cleanRule, evaluate } from 'fire-charts/alert-rules'`):

```js
import { toBars } from 'fire-charts/calc';
import { cleanRule, closedCount, evaluate } from 'fire-charts/alert-rules';

const bars = toBars(candles).slice(-700);              // the series of the alert's interval, oldest first
const r = evaluate({ rule: alert.rule, intra: alert.intra, seen: alert.seen, lastAt: alert.lastAt }, bars, { tf: alert.tf, closed: closedCount(bars, alert.tf) });
alert.seen = r.seen;                                    // remember for the next check
if (r.fire) notify(alert, r.fire);                      // { at, what: 'up' | 'down' | 'enter' | 'exitUp' | 'exitDown', x, y | lo, hi, intra }
if (r.fire && alert.every) alert.lastAt = r.lastAt;     // "every time": not twice on one bar
if (r.ended || !r.ok) retire(alert);                    // the drawing is over, or the rule cannot be counted
```

| | |
|---|---|
| `cleanRule(raw)` | A clean rule or `null` |
| `evaluate(alert, bars, { tf, closed, memo, script })` | `{ ok, seen, lastAt, fire, ended }`. `script` — the rows of the alert's script (`scriptSource`), for a rule on a script. The first check of a new alert (`seen` not set) fires nothing — it marks where the alert begins. `closed` — how many bars are complete (`closedCount(bars, tf)` goes by the clock; a host that knows the trading hours may count a day bar complete at the close of the session). `memo` — a `Map` shared by the alerts of one series: an indicator is counted once for all of them |
| `occurrences(rule, bars, tf)` | Where the rule came true on the series — the form shows “it would have triggered N times” with it |
| `figureAt(fig, bars, tf, log)` | A drawing as a function of the bar number: `{ kind, at(i), from, to }` |
| `indicatorRows(name, params, bars)`, `indicatorLines(name, params)` | The values and the lines of an indicator, the engine's included |
| `barIndex(bars, timestamp, tf)` | The bar a moment belongs to, the way the engine places a point of a drawing |

What makes the server and the chart agree: a drawing is a line in (bar number, price)
space — nights and weekends do not bend it — and its points are placed on bars exactly
as the engine places them; the engine's own indicators are counted by the same
formulas (`test/alert-rules.test.mjs` compares each with a series recorded from the
engine, bar by bar). Use the same bars your datafeed gives the chart and as many of
them as a fresh chart loads (`RULE_LIMITS.bars`, 700): an indicator that accumulates
from the first bar depends on where the series starts.

On the chart a rule alert is marked without being a drawing of its own: a bell on the
line and the dashed continuation of a segment, a level with a bell in the pane of the
indicator. The user's drawing was moved — the module sends `update` with the new
points; removed — `remove`. An alert whose drawing is gone (removed on another device)
is drawn whole, so it never hangs unseen. During a bar replay such alerts cannot be
created. Methods: `chart.alerts.rules(ref?)` — the rule alerts the module knows,
`chart.alerts.openRule()` — the form of an alert on an indicator of the active chart.
The forms, the marks and `alert-rules.js` itself are fetched on demand
(`alert-rules-ui.js`, `alert-rules.i18n.js`) — when the user opens such an alert or
already has one.

## Snapshot, brand and sharing

**Snapshot.** With no options the “Snapshot” button saves the bare picture of the active
chart, as the engine draws it. Nothing is added: the library does not put its own name on
your users' pictures.

**Your brand on the picture** — an option of the terminal, used by the snapshot and by the
shared picture:

```js
createFireChart(el, {
  datafeed,
  brand: { text: 'My Terminal', url: 'example.com', logo: '/logo.svg' },
});
```

| Field | |
|---|---|
| `text` | Your name, up to 40 characters |
| `url` | The address as it should be printed (a protocol and a trailing slash are dropped) |
| `logo` | An image address (same origin, a `data:` URL, or a host that sends CORS headers) or anything a canvas can draw — an `<img>`, a `<canvas>`, an `ImageBitmap`. Drawn 22 px high |

With a brand the picture is composed: a header (ticker, interval, name, date and time), the
charts, a strip at the bottom with the logo, the name and the address, and a pale mark in
the middle of each chart **under** the candles — a cropped picture still says where it is
from, and nothing covers the data. With several charts on screen the snapshot shows all of
them. Drawings, indicators and everything other modules draw through the engine are on the
picture; a module that keeps its own canvas in `cell.box` is copied too, and one that draws
with DOM elements can paint itself in the `snapshot:draw` event ([FEATURES.md](FEATURES.md)).

Options of the module, `features: { snapshot: { … } }`:

| Option | Default | |
|---|---|---|
| `header` | `true` with a brand | The header strip; `true` gives it without a brand as well |
| `all` | `true` with a brand | Every chart of the tab, or (`false`) the active one only; `true` without a brand composes all the charts with no mark |

`chart.snapshot.blob({ all?, header? })` → `Promise<Blob>` (PNG), `chart.snapshot.save()`
downloads it.

**Share.** The “Share” button opens a menu for the active chart: “Share via…” (the system
share sheet with the picture and the link, where the browser has `navigator.share`), “Copy
link”, “Copy image” (where the clipboard takes pictures), “Download image”. On a phone the
button also stands at the end of the drawing toolbar.

The picture needs nothing from you. The **link** does: the library hands your `share`
provider the chart as plain data and expects an address back.

```js
createFireChart(el, {
  datafeed,
  providers: {
    // payload: { v: 1, cell: { ref, tf, type, scale, inds, x? }, draw: [ … ], x?: { scripts: { list: [ … ] } } }
    share: async (payload) => {
      const { id } = await fetch('/my-api/charts', { method: 'POST', body: JSON.stringify(payload) }).then((r) => r.json());
      return `/c/${id}`;            // a string or { url }; relative addresses are resolved against the page
    },
  },
});
```

`cell` is the whole state of one chart — symbol, interval, type, scale, indicators and the
per-chart data of feature modules (`cell.x`) — and `draw` holds the drawings of its symbol.
Nothing else of the user's state leaves the page: no other tabs, no lists, no names —
with one exception a module makes itself: `x` holds the extras the chart needs to look
the same elsewhere. Today that is the text of the formula scripts whose indicators stand
on this chart (`x.scripts.list`, at most 48,000 bytes; a script that does not fit is left
out together with its indicator, and the menu says so). All extras together are at most
65,536 characters of JSON — make sure your backend takes a body of that size on top of
the chart itself — and you store `x` as it is: each module normalizes its own part when
the link is opened. The same chart shared twice gives the same payload, so you can answer
with the same address.
To refuse, reject; an `Error` with a string `note` is shown to the user as is
(`Object.assign(new Error('limit'), { note: 'Too many links today' })`). Without the
provider the menu has only the picture.

Showing a shared chart is up to your page. Two ways, and in both the data goes through the
same normalizers as the user's own saved state — a link is somebody else's text:

```js
import { shareState } from './src/features/share.js';

// 1. A viewer: the shared chart alone, nothing is saved anywhere
createFireChart(el, { datafeed, storage: { load: () => shareState(payload), save() {} } });

// 2. Into the user's own layout, as a new tab
chart.share.open(payload);          // false: not a chart, or the tab limit is reached
```

| Method | |
|---|---|
| `chart.share.payload()` | The active chart as shared data, or `null` |
| `chart.share.link()` | `Promise<string>` — the absolute address from your provider; asked again only when the chart changed |
| `chart.share.image()` | `Promise<Blob>` — the picture of the active chart (PNG) |
| `chart.share.open(payload)` | Add a shared chart to the user's layout as a new tab; its drawings are added to the user's own for that symbol, its formula scripts — to “My indicators” (a script the user already has is not added twice) |
| `chart.share.canLink` | Whether a `share` provider is set |

| Event | |
|---|---|
| `share:link` | `{ url, payload, notes }` — a link was made; `notes` — what the modules told the user about it (an indicator that was left out) |
| `share:image` | `{ how }` — the picture left the page: `'copy'`, `'download'` or `'system'` |
| `share:open` | `{ cell, draw }` — a shared chart was added to the layout |

Option `features: { share: { header: false } }` drops the header strip from the shared
picture; `features: { share: false }` removes the button.

## Layouts and links

The core has four layouts — 1, 2 (side by side or stacked) and 4 charts. The built-in
`layouts` module adds 3, 6, 8, 9, 12 and 16 charts as even grids and “one large chart
and several small ones” for 3, 6 and 8, and turns the layout menu into a grid of icons.
`features: { layouts: false }` leaves the four core layouts; a saved tab with a bigger
layout then opens as one chart.

**Links.** In the same menu the charts of a tab can share the symbol, the interval, the
crosshair (on by default: the cursor on one chart shows the same moment on the others,
on any interval) and the time position (scrolling or zooming the chart under the cursor
moves the others to the same date; charts with the same interval also take its zoom).
The switches are saved with the tab (`cell.x.layouts` of each of its charts), so every
tab has its own.

**Small charts.** A chart narrower than 420 px or lower than 190 px gets a compact
look: the legend shows the close and the change next to the cursor, the axis labels are
smaller, the high/low marks are hidden, the indicator panes take at most 40% of the
chart and the candles are narrowed to show about 45 of them. When a tab has more than
four charts and even the largest of them stays narrower than 300 px (or lower than
190 px) without the left drawing toolbar, the toolbar is hidden until there is room
again. On a screen up to 1024 px wide a layout of
more than six charts becomes two columns that scroll (three rows on screen), up to
640 px — one column with two charts on screen; a swipe up or down over a chart scrolls
the grid, a swipe sideways moves the chart.

**Load.** However many charts a tab has:

- the first chunks load `parallel` at a time (4), the active chart first; a load that
  hangs gives its place back after 15 seconds;
- charts that ask for the same thing — the same symbol, interval and range — get one
  call to `getBars` (a layout made of copies of one chart, charts refreshing on the same
  beat): a request joins an equal one that is on the way, and a chart that was waiting
  in the load queue takes the answer that came meanwhile. A load asked for after the
  answer came — another interval and back, `ctx.reload` of a module — always reaches the
  datafeed. Every chart gets its own copy of the bars;
- refreshes: all charts with the same period tick on a common beat. With more than four
  charts only the active one refreshes on every beat; the others take turns — every
  2nd beat with 6–8 charts, every 3rd with 9–12, every 4th with 16. Sixteen intraday
  charts make about 14 requests a minute instead of 48. A chart scrolled out of view
  and a hidden page do not refresh;
- all tabs together hold at most 160 charts (`calc.LIMITS.charts`), so the saved state
  stays small: ten tabs of 16, or forty tabs of 4. A layout that does not fit is
  disabled in the menu.

```js
createFireChart(el, {
  datafeed,
  parallel: 4,
  features: { layouts: { links: true, compact: true } },   // false switches the links or the compact look off
  on: { 'layouts:link': (links) => console.log(links) },    // { symbol, interval, crosshair, time }
});
```

| Method | |
|---|---|
| `chart.layouts.list()` | `[{ key, charts }]` — the layouts of the module: `3`, `3s`, `6`, `6s`, `8`, `8s`, `9`, `12`, `16` |
| `chart.layouts.links()` | Links of the current tab: `{ symbol, interval, crosshair, time }` |
| `chart.layouts.link(name, on)` | Switch a link; turning `symbol` or `interval` on brings the other charts to the active one at once |

A layout of your own is a module with a `layouts` field and a CSS rule —
[FEATURES.md](FEATURES.md#layouts); it gets the queue, the shared requests and the
thinned-out refreshes without any code.

## Indicator templates

A template is a named set of indicators — names, settings and where each one is drawn.
The “Templates” button of the top bar (and the entry at the top of the Indicators
dialog) saves the set of the active chart, applies a template to the active chart or to
every chart of the tab, renames, deletes and copies. Four built-in templates come with
the library — Trend (EMA 20, 50, 200), Momentum (RSI 14, MACD), Volatility (Bollinger
Bands, ATR) and Volume (Volume, VWAP); they cannot be deleted, but can be copied. A
template marked with the star is the default for new charts: a new tab and the charts a
bigger layout adds start with its set instead of a copy of the chart they were made
from. Up to 30 templates are kept in the state (`state.x.templates`), saved locally and
through `sync`.

A template stores what the chart state stores for an indicator — `{ n, p, main }` —
so indicators registered by other modules (`ctx.indicators.register`, a formula of the
user) travel like the built-in ones. An indicator that is not registered when the
template is applied is skipped; the template itself is not changed.

```js
createFireChart(el, {
  datafeed,
  features: {
    templates: {
      builtin: true,                                   // false hides the library's own templates
      presets: [{ id: 'desk', title: 'Desk default', inds: [{ n: 'EMA', p: [21], main: true }, { n: 'VOL', p: [], main: false }] }],
    },
  },
  on: { 'templates:apply': ({ name, charts }) => console.log(name, charts) },
});
```

| Event | |
|---|---|
| `templates:apply` | `{ id, name, charts }` — a template was applied to `charts` charts |
| `templates:change` | `list` — the user's list or the default changed |

| Method | |
|---|---|
| `chart.templates.list()` | `[{ id, name, builtin, inds }]` — saved ones first; a built-in id is `b:<id>` |
| `chart.templates.apply(id, { all })` | Apply to the active chart, or to every chart of the tab with `all: true`; `false` when there is no such template |
| `chart.templates.save(name)` | Save the set of the active chart; an existing name is replaced. Returns the id or `null` (empty name, 30 templates already) |
| `chart.templates.rename(id, name)`, `.remove(id)` | Change the user's list |
| `chart.templates.setDefault(id \| null)`, `.getDefault()` | The template for new charts |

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

## Drawing tools

The left toolbar, by group (the name is what a drawing is saved under in `state.draw`):

| Group | Tools |
|---|---|
| Lines | `segment` (trend line), `rayLine`, `straightLine`, `arrow`, `horizontalStraightLine`, `horizontalRayLine`, `horizontalSegment`, `verticalStraightLine`, `verticalRayLine`, `verticalSegment`, `priceLine` |
| Channels | `parallelStraightLine`, `priceChannelLine` |
| Fibonacci | `fibonacciLine` (retracement), `fibExt` (extension) |
| Shapes | `rect`, `circle`, `triangle`, `brush` |
| Text | `note`, `simpleAnnotation` (label), `simpleTag` (price label) |
| Measure | `measure` (change in price and percent, bars), `longPosition`, `shortPosition`, `priceRange`, `dateRange` |
| Waves and patterns | `elliottImpulse` (0-1-2-3-4-5), `elliottCorrection` (0-A-B-C), `elliottTriangle` (0-A-B-C-D-E), `abcdPattern`, `xabcdPattern`, `headShoulders`, `trianglePattern`, `threeDrives` |

**Long and short position** (`features/positions.js`). One click puts the entry; the
target and the stop appear at once — the stop one ATR(14) from the entry (2% of the
price when fewer than 15 bars are loaded), the target at two risks — and are dragged by
their handles: the entry on the left, the target and the stop on the right (they also
set the width). The labels show the price and the percent of the target and the stop
and the reward-to-risk ratio. The sliders button on the bar of a selected position asks
for the account size and the risk per trade in percent: the drawing then also shows the
quantity, the money at risk and the profit at the target; the values are kept with the
drawing and offered for the next one. The bars after the entry and inside the drawing
are checked on every repaint: the first of the two levels reached is marked (“Target
reached”, “Stop hit”) and the path to it is filled; a bar that covers both levels
counts as the stop, because the order inside a bar is unknown. Until then the fill
follows the last close and the entry label shows the running result in percent.

**Price range, date range.** Two clicks: the change in price and percent, or the number
of bars and the time between the points.

**Waves and patterns** (`features/patterns.js`). Zigzags put point by point with letters
or numbers at the vertices. `abcdPattern`, `xabcdPattern` and `threeDrives` write the
ratio of every leg to the leg before it on the dashed line across the turn (0.618 is a
pullback of 61.8%); `xabcdPattern` adds AD/XA and the name of the harmonic pattern —
Gartley, Bat, Butterfly, Crab — when all four ratios are within 5% of its classic
ranges. `headShoulders` draws the neckline, `trianglePattern` carries its two sides to
the apex.

The math of both modules is exported for your own use and tests: `positionStats`,
`positionSize`, `positionOutcome`, `defaultLevels`, `atrOf` (`features/positions.js`),
`legRatios`, `harmonicName`, `HARMONICS` (`features/patterns.js`). Switch a group off
with `features: { positions: false }` or `features: { patterns: false }`; add tools of
your own from a feature module with `ctx.tools.add(…)`
([FEATURES.md](FEATURES.md#drawing-tools)).

## Indicators

A hundred built-in indicators in five sections (`calc.INDICATOR_GROUPS` — the names
below are the ids kept in the chart state):

| Section | Indicators |
|---|---|
| Trend | `MA`, `EMA`, `SMA`, `WMA`, `HMA`, `VWMA`, `DEMA`, `TEMA`, `SMMA`, `KAMA`, `ALMA`, `ZLEMA`, `T3`, `MCGINLEY`, `LINREG` (regression curve), `LRC` (regression channel), `RIBBON`, `MACROSS`, `BBI`, `VWAP`, `VWAPB` (VWAP with bands by session, week, month, quarter or year), `AVWAP` (anchored VWAP), `AVP`, `ICHIMOKU`, `SUPERTREND`, `SAR`, `CHANDELIER`, `ALLIGATOR`, `DMI` (ADX), `AROON`, `VORTEX`, `CHOP`, `DMA` |
| Oscillators | `RSI`, `MACD`, `STOCH`, `STOCHRSI`, `KDJ`, `CCI`, `WR`, `MTM`, `ROC`, `TRIX`, `AO`, `AC`, `PPO`, `TSI`, `UO`, `CMO`, `CRSI`, `STC`, `FISHER`, `RVGI`, `KST`, `COPPOCK`, `DPO`, `ELDERRAY`, `BOP`, `SQUEEZE`, `BIAS`, `BRAR`, `CR`, `PSY` |
| Volume | `VOL`, `OBV`, `MFI`, `CMF`, `ADL`, `CHO`, `FORCE`, `KVO`, `VOSC`, `RVOL`, `NVI`, `PVI`, `VR`, `EMV`, `PVT` |
| Volatility | `BOLL`, `KC` (Keltner), `DC` (Donchian), `ENV` (Envelopes), `ATR`, `ATRBANDS`, `NATR`, `PCTB` (%B), `BBW`, `STDDEV`, `HV`, `RVI`, `CHV`, `MASS`, `UI` |
| Levels | `PIVOT` (classic, Fibonacci, Camarilla, Woodie), `PREVHLC` (previous day, week or month), `WEEK52`, `AUTOFIB`, `ZIGZAG`, `FRACTALS`, `SESSIONS` |

Where they come from: 27 are the engine's own (`calc.ENGINE_INDICATORS`), 18 are in
`calc.js` (`calc.EXTRA_INDICATORS`) and are there from the first frame, 55 are in
`indicators.js` — **a pack loaded on demand**. The terminal fetches it with `import()`
(together with its dictionary, `indicators.<lang>.i18n.js`: English and the language of the terminal) when the Indicators dialog opens or a chart —
from the saved state, a template or a shared link — asks for one of its indicators;
that chart is drawn at once and gets the indicator a moment later. The pack also holds
the painter of everything plain lines cannot show (the Ichimoku cloud, columns, level
strokes, marks, session bands, the part of a line beyond the last candle), the settings
of all built-in indicators (`INDICATOR_INPUTS`: label, range and step of every
parameter; a choice and a date are kept as numbers) and their descriptions. Ichimoku
and SuperTrend are calculated in `calc.js` but painted by the pack, so they wait for
it too. Formulas are the common textbook ones; where the literature differs (Wilder's
smoothing or a plain average, the seed of an adaptive average) the choice is named in
the description of the indicator and in the comment next to its formula. Nothing is
made up before an indicator has enough candles. Level lines (`PIVOT`, `PREVHLC`,
`WEEK52`, `AUTOFIB`) do not stretch the price scale: they are painted by the pack, and
their values are shown in the legend.

**The Indicators dialog**: a search field (by id, by the title in the language of the
terminal and in English, by other common names — `adx` finds `DMI`, `golden cross`
finds `MACROSS`), sections as chips (All, On this chart, Favourites, the five above,
Mine — the groups feature modules add), a star next to every indicator, the indicators
added last on top of “All”, a line with what the highlighted indicator shows and how
it is read. Keys: ↑ and ↓ move the highlight, Enter adds, Esc closes. Favourites and
the recent ones are kept in the state (`state.ind = { fav, recent }`, names only) and
go to your backend with it.

Add your own from a feature module with `ctx.indicators.register(…)`
([FEATURES.md](FEATURES.md#indicators)), or append to `calc.EXTRA_INDICATORS` before
calling `createFireChart` (`group` — the section it is listed in; without it “Trend”
for an indicator over the price and “Oscillators” for one with a pane of its own):

```js
calc.EXTRA_INDICATORS.push({
  name: 'MID',                 // id, A–Z and digits
  main: true,                  // over the price (false → its own pane)
  group: 'levels',             // section of the dialog
  params: [20],                // defaults, editable in the dialog
  lines: [['mid', 'MID']],     // [key, legend title]
  calc: (bars, [n]) => bars.map((b, i) => (i < n - 1 ? {} : { mid: (Math.max(...bars.slice(i - n + 1, i + 1).map((x) => x.high)) + Math.min(...bars.slice(i - n + 1, i + 1).map((x) => x.low))) / 2 })),
});
```

The calculations are plain functions and can be used without the terminal — in Node,
in a worker, on a server:

```js
import { EXTRA_INDICATORS } from './src/calc.js';
import { PACK_INDICATORS } from './src/indicators.js';

const kama = PACK_INDICATORS.find((x) => x.name === 'KAMA');
const rows = kama.calc(bars, [10, 2, 30]);   // one { kama } per bar; {} while there are too few bars
```

`bars` are the candles the datafeed returns (`{ timestamp, open, high, low, close,
volume }`); parameters outside their range are brought into it, so a calculation never
hangs on a number from a saved state. Some results carry extras: `rows.future` — values
for the candles to come (`ICHIMOKU`, `ALLIGATOR`), `rows.note` — why there is nothing
to show (`'history'`: `WEEK52` needs a year of candles, `AVWAP` — the candle of its
start date).

## Formula language

`src/script.js` is a separate module for indicators written as formulas
(`plot(ema(close, 12) - ema(close, 26))`): `compile(source)` checks a script and
returns its inputs and outputs, `script.run(bars, inputValues)` calculates the plots.
It has no interface and depends only on two pure files of the library (`script-data.js`,
`intervals.js`) — the terminal's editor
([My indicators](#my-indicators)) is built on it, and you can use it without the
terminal. Syntax, functions, result format and limits: [SCRIPT.md](SCRIPT.md).

```js
import { compile } from './src/script.js';

const script = compile('plot(ema(close, input(20, "Length")), "EMA", "orange")');
const { plots } = script.run(bars, [50]); // plots[0].values — one number or null per bar
```

The same language describes trading strategies — `strategy()`, the orders `long()`,
`short()`, `exit()` and the state of the position — and `src/backtest.js` tests one on
candles: a pure function, no interface, no chart.

```js
import { backtest } from './src/backtest.js';

const test = backtest('strategy(capital = 10000)\nlong(crossover(ema(close, 9), ema(close, 21)))\nexit(loss = 5, profit = 10)', bars);
test.stats.profit;   // net profit of the closed trades
test.trades;         // [{ side, qty, entryTime, entryPrice, exitTime, exitPrice, reason, profit, percent, … }]
test.equity;         // equity at the close of every candle
```

The language of strategies, the rules of order filling (a signal is filled on the next
candle, a stop and a target within one candle count as the stop, gaps, commission and
slippage) and the whole result: [SCRIPT.md, "Strategies"](SCRIPT.md#strategies).

A strategy in Pine Script (compatible with TradingView) goes through the same
`backtest()` — pass it compiled by `src/compat/index.js`; it is filled by the rules of
its own language: [COMPAT.md, "Strategies"](COMPAT.md#strategies).

### Data of other symbols in scripts

`other(close, "SPY")` and `other(sma(close, 20), interval = "1d")` read candles the chart
does not have. The engine does not load anything: it says what it needs, the host loads
it and passes it in. This contract (`src/script-data.js`) is not tied to the parser of the
language — any engine with the same `compile()` interface can use it:

```js
const script = compile(source);
const chart = { symbol: 'AAPL', interval: '1h' };
const asks = script.requests(inputValues, chart);  // [{ key: 'SPY@1h', symbol: 'SPY', interval: '1h' }, …]
const data = {};
for (const a of asks) data[a.key] = await myBars(a.symbol, a.interval);   // or null while loading, or { error }
const out = script.run(bars, inputValues, { ...chart, data });
```

- `requests(inputValues, chart)` — concrete pairs, each once (a pair may depend on the
  chart and, in an engine whose symbols come from parameters, on `inputValues`). Only a
  script that reads other series has `requests` and `requires`: the result of `compile()`
  of any other script has exactly the fields it had before.
  `script.requires` is the same list as written in the script, `null` meaning "the
  chart's"; an engine whose list cannot be known without the parameters may leave it
  `null` and answer only `requests()`.
- `data[key]`: the bars, oldest first; `null` — not loaded yet (`E_DATA_WAIT`; run again
  when they come); `{ error: 'missing' | 'interval' | 'limit' | 'failed', max? }` — why
  there are none, reported at the call that needed them.
- The alignment of a series to the chart — `alignIndex(chartTimes, chartTf, otherTimes,
  otherTf, { lookahead, gaps })` — is in the same file: by default every chart candle
  gets the latest bar that is complete by its end, so nothing comes from the future
  ([SCRIPT.md](SCRIPT.md#which-candle-goes-where-nothing-from-the-future)).
- Limits: `DATA_LIMITS.perScript` (8 pairs per script — the engine refuses more at
  compile time), `perChart` (12 — the terminal's cap for all the scripts of one chart,
  `features.scripts.series`), `max` (40 — the most a host may allow; a Pine Script
  script may ask for that many, as its language allows).
- The Pine Script engine (`src/compat/`) has the same `requests()` and `data`, with
  `requires: null` (the pairs depend on the inputs and the chart), symbols as the
  script writes them and intervals in the library's ids; it works the expression out
  over the other bars itself (`request.security`, [COMPAT.md](COMPAT.md#other-symbols-and-time-frames)).
- The terminal's loader (`src/script-feeds.js`, `createFeedStore`) does the host's part:
  one store for all its charts (two scripts or two charts on the same symbol and
  interval share one series), the first chunk of 700 bars through your `getBars`,
  history back to the chart's first candle in chunks of 1000 (at most 8 requests in a
  row, 30,000 bars), a refresh of 20 bars with the chart — every time for a series on
  the chart's interval, only when a bar of it may have closed for a longer one (a daily
  series on an hourly chart: about once a day). Equal requests that are on the way at
  the same moment are one call to `getBars` (`ctx.fetchBars`).

## Script output

What a run of a script asks the chart to draw is one format, whatever language the
script was written in: the formula engine (`src/script.js`) produces it, and so may any
other engine with the same interface — `compile(source)` → `{ ok, errors, inputs, meta,
outputs, strategy, run(bars, inputValues, options) }`. The [My indicators](#my-indicators)
module draws only what passes `normOutput()` of `src/script-output.js`, with the painter
`src/script-draw.js`; both files have no dependencies on the interface and run in Node.

```js
import { normOutput, createObjectPool, indexOfTime, formatValue, fillValue } from './src/script-output.js';
import { drawOutput, drawMode } from './src/script-draw.js';

const out = normOutput(engine.run(bars, values), bars.length);   // every part present, every value checked
```

`compile()` of such an engine describes in `outputs` what its runs will draw, before
any data: `plots` (`type`, `title`, `color`, `dynamicColor`, `width`, `style`, `join`,
`base`) and `hlines` in the order of the run's, and `fills` — one entry per fill. The
chart makes the figures of its indicator from these three lists (a line, columns or
circles per plot; a hidden figure per level and per side of a fill keeps them in the
scale); the other parts need nothing in advance.

### The parts

`n` is the number of bars the script ran on; "per bar" is an array of `n`, "per hit" — an
array as long as `at` (`at` — ascending bar indexes). Colors are `'#rgb'`, `'#rgba'`,
`'#rrggbb'` or `'#rrggbbaa'`; `null` (or a missing field) means the theme's color, a
fully transparent color (`'#00000000'`) — nothing drawn. Texts are plain text: the chart
draws them with the canvas' `fillText`, never as markup; control characters are dropped.

| Part | Entries | |
|---|---|---|
| `plots` | `{ type, title, color, colors?, width?, style?, join?, base?, values }` | `type`: `'line'`, `'step'` (a level to the next bar, then a jump), `'hist'` (columns from `base`, 0 by default), `'area'` (a line filled down to `base`), `'circles'`. `values` and `colors` — per bar, `null` — no value. A line breaks at `null`; `join: true` carries it on |
| `hlines` | `{ value, title, color, width, style }` | A level across the pane |
| `markers` | `{ shape, position, title, color, colors?, y?, at }` | `shape`: `'up'`, `'down'`, `'circle'`, `'square'`, `'diamond'`, `'cross'`, `'xcross'`, `'flag'`; `position`: `'above'` / `'below'` the bar, `'top'` / `'bottom'` edge of the pane, `'price'` — at `y` (per hit) |
| `labels` | `{ at, text, texts?, values?, y?, position, shape, size, color, colors?, textColor, digits }` | Texts by condition. `text` (or `texts` per hit) may hold `{}` / `{+}` for `values` (per hit), formatted by the chart in its language; `position`: `'above'` / `'below'` the bar or `y`; `shape`: `'callout'`, `'box'`, `'text'` or a marker shape; `size`: `'tiny'` … `'huge'` |
| `fills` | `{ a, b, color, colors?, opacity, when? }` | The area between two series (`a`, `b` per bar, or numbers); without a color — up / down color by the sign of `a − b`; `opacity` 0–1; `when` per bar |
| `backgrounds` | `{ at, color, colors?, opacity }` | The column of a bar through the pane |
| `barColors` | per bar, or `null` | The color the candle of a bar is painted in |
| `objects` | `{ labels, lines, boxes, polylines, linefills, tables }` | Drawing objects alive after the last bar, see below |
| `candles` | `{ kind, title, color, colors?, wick, wicks?, border, borders?, none?, open, high, low, close }` | Candles of the script's own (`kind`: `'candle'` — a body with its wick, `'bar'` — open to the left, close to the right); the four prices per bar, a bar with a `null` is not drawn. Without `color` — the up / down color of the theme by close and open; `colors` per bar, `null` — no candle there; `wick` and `border` — the body's color when not given; `none: true` — nothing drawn. Their highs and lows keep the scale of the pane |
| `alerts` | `{ title, text, freq, at, values, texts? }` | Signals for alerts ([SCRIPT.md, "Alerts"](SCRIPT.md#alerts)): not drawn, `normOutput()` leaves them out |

### Drawing objects

An engine that runs a script bar by bar may make an object on one bar, change it on
later bars and delete it; what the chart draws is the objects alive after the last bar
(during bar replay — after the last bar shown). `x` is a bar index: fractions and bars
beyond the data (up to 100,000) are allowed, so an object may stand in the future;
`indexOfTime(times, t)` turns a time into such an index. `y` is a value of the pane's
scale.

| Kind | Fields |
|---|---|
| `labels` | `x, y, yloc ('price' \| 'above' \| 'below' — above the high / below the low of bar x), text (up to 10 lines), shape, position ('above' \| 'below' \| 'left' \| 'right' \| 'center' — where the plate stands relative to the point, or 'above-right' \| 'above-left' \| 'below-right' \| 'below-left' — a corner of the plate at the point; a callout points at it), size, align, color, textColor, tooltip? (a hint under the pointer, up to 10 lines), mono?, bold?, italic? (the font)` |
| `lines` | `x1, y1, x2, y2, color, width (1–8), style, extend ('none' \| 'left' \| 'right' \| 'both'), arrows ('none' \| 'start' \| 'end' \| 'both')` |
| `boxes` | `left, top, right, bottom, color (border; width 0 — none), bg, width, style, extend, text, textColor, size ('tiny' … 'huge', or 'auto' — the largest font of 7–16 px that fits the box), halign, valign`; optional `wrap: 'auto'` (lines go on at the right edge, what is below the box is cut off), `mono` (a monospace font), `bold`, `italic` |
| `polylines` | `points ([[x, y], …], up to 2,000), color, width, style, closed, bg, curved? (a smooth curve through the points)` |
| `linefills` | `lines ([id1, id2] — two objects of lines), color, opacity? (0–1; without it an opaque color is drawn at the usual opacity of an area)`; gone with either line |
| `tables` | `position ('top-left' … 'bottom-right', nine places), bg, border (between cells), frame, borderWidth?, frameWidth? (0–8, 1 by default; 0 — none), cells: [{ row, col, text, value?, digits?, color, bg, align, valign?, size, muted?, cols?, rows?, w?, h?, mono?, bold?, italic? }]` — a cell with `value` shows the number in the chart's language; `text` may have several lines; `cols` / `rows` — a merged cell spanning that many columns and rows from its own (the cells it covers are not given); `w` / `h` — its own width and height in percent of the pane (0 or none — by the text; what does not fit is cut off); `valign` — `'top'`, `'middle'` (default), `'bottom'`. Cells that are not given take no room |

Every object may carry an `id`. The caps of one output: 500 objects of a kind (the
newest are kept), 20 tables, 500 cells in a table.

`createObjectPool(limits)` keeps the live objects of one run with the usual rule of
such languages: each kind has a cap — 50 by default, up to 500 (`{ labels: 200 }`;
tables up to 20) — and a new object over the cap deletes the oldest live object of its
kind first.

```js
const pool = createObjectPool({ labels: 100 });         // per run
const id = pool.add('labels', { x: i, y: high[i], text: 'Top', shape: 'callout' });
pool.set(id, { y: high[i + 1] });                        // changed on a later bar
pool.remove(id);                                         // deleted; get(id) is null, set() is false
const line = pool.add('lines', { x1: i - 10, y1: low[i - 10], x2: i, y2: low[i], extend: 'right' });
out.objects = pool.list();                               // { labels, lines, boxes, polylines, linefills, tables }
pool.dropped();                                          // objects deleted because their kind was full
pool.items('labels');                                    // the live labels as they are kept (no copies), oldest first
```

### Drawing it yourself

`drawOutput(ctx2d, env)` paints a normalized output on a canvas — what the indicator's
`draw` of the terminal does: areas behind the candles, candle colors, the bridges of
joined lines, objects, levels, marks, labels, tables. `env` is `{ out, overlay, bars,
range: { from, to }, bounding: { width, height }, xAxis, yAxis (convertToPixel),
palette: { up, down, muted, text, accent, bg, line, lineColors }, font, mode, lang, tips? }`;
`tips` — an array the painter fills with `{ x0, y0, x1, y1, text }` (pane pixels) of
the labels with a `tooltip`, for the caller to show the hint under the pointer.
`drawMode(pricePaneSize, narrowScreen)` says how much fits: `'full'`; `'compact'` (a
small chart on a phone: smaller texts); `'dots'` (a small chart of a big layout, or
any chart under 240 × 100 px: labels become dots, no texts, no tables). Labels are
drawn newest first, at most 200 with a text per paint; the rest and those that would
cover a drawn one become dots. `formatValue(v, digits, lang, sign)` and
`fillValue(text, value, digits, lang)` are the number formatting of labels and tables.

## My indicators

The `scripts` module is the editor of the formula language and the bridge between a
script and the chart. The button "My indicators" in the top bar (and the group of the
same name at the top of the Indicators dialog) opens a window with the saved scripts,
ready-made examples and the editor: line numbers, a check as you type, errors with
their line and column in the user's language (by the error codes of the engine), a
cheat sheet with every series and function. "Apply to chart" saves the script and adds
it to the active chart. On a phone the window takes the whole screen and follows the
on-screen keyboard.

A saved script is an ordinary indicator of the terminal: its engine name is
`FCS_<script id>`, its parameters are the values of the script's `input()` calls. So
it sits in `cell.st.inds` next to the built-in ones, is restored after a reload, copied
with the chart and removed with the cross in its legend; the gear in the legend opens
the script in the editor. `plot()` is a line, `hist()` — columns from zero, `hline()` —
a level across the pane, `marker()` — marks under or above the candles (at the edges of
the pane when the script has a pane of its own), `label()` — texts by condition,
`fill()` and `background()` — areas behind the candles, `barcolor()` — candle colors,
`table()` — a table of last values in a corner ([Script output](#script-output)). A script that cannot be calculated
(it no longer compiles, a length is out of range for the chosen parameter, too many
candles) keeps its place and shows the error in its legend. A script that reads other
symbols or intervals (`other()`) gets their bars from the module through your datafeed
([above](#data-of-other-symbols-in-scripts)); until they come its legend says "loading
data…", a symbol your `resolveSymbol` does not know is an error in the legend. The
strategy tester and bar replay get the same bars, cut at the replay moment.

Titles and names from a script reach the page only as text and the chart's canvas,
never as markup; the source is run only by its engine.

### Where the texts are kept

A text is a record of its own, not a part of the state: the state is synced whole on
every change, and one Pine Script alone may be longer than a whole state should be.

- **In the browser** — IndexedDB, a database named `<storageKey>-scripts`, one record
  per script `{ id, src, lang, h, size, at }` (`src/script-texts.js`). Not localStorage:
  a browser reads the whole localStorage of a site into memory before the first read on
  every page of the site, and its quota is about 5 MB for the whole site.
- **In your backend, for a signed-in user** — through the provider `scripts` (below).
- **In the state** — only what the terminal needs to know about a script:
  `state.x.scripts = { list: [{ id, name, lang, at, size, h }] }` (`lang` — `'fcs'` or
  `'compat'`, `size` — UTF-8 bytes, `h` — the fingerprint of the version of the text the
  state speaks of). About a hundred bytes per script.

An entry with the text inside the slice, `{ id, name, src, at }` (how every script was
kept before), is still valid. Such texts move to the store by themselves once it has
taken them (and, for a signed-in user, your backend too) — after the terminal is
`ready`, so a fresher state from `sync` is never overwritten. The texts stay inside the
slice, as before, when there is no store: a terminal with a `storage` of your own (a
shared chart, your own backend for the state) and no `texts` option, or a browser
without IndexedDB. Inside the slice the old limits hold: 120,000 bytes of JSON for all
texts together (the slice may be bigger than the usual 32 KB of a module, up to 128 KB —
make sure your backend accepts a state of that size).

While a text is on its way (IndexedDB, your backend) its indicator says "Loading the
script…" in the legend and the editor opens it read-only; a text that is nowhere is an
error in the legend, the indicator stays on the chart and the script can be deleted.

Limits (`TEXT_LIMITS`): 50 scripts; 20,000 characters in a formula script (the engine's
limit), 262,144 in a Pine Script (the compatible engine's limit); 256 KB of UTF-8 in any
one text; 4 MB for all the texts of a user; 10 script indicators on one chart.

```js
// The provider: the copy of the texts in your backend for a signed-in user
providers: {
  scripts: {
    list: async () => [{ id, lang, h, size, at }],            // what is there, without texts
    get: async (ids) => [{ id, src, at }],                     // the texts (lang, h and size are counted again)
    put: async (records) => ({ saved: [{ id }], refused: [{ id, error }] }),   // records: [{ id, src, at }]
    remove: async (ids) => {},
  },
},
```

A rejected promise means "no network": the copy is sent again a little later and at the
next start. A refused record stays in the browser only (the list says so). The module
calls the provider only when `sync.load()` reported a signed-in user and only in a
terminal that keeps its own state (`ctx.storageKey`, [FEATURES.md](FEATURES.md)).

```js
const chart = await createFireChart(el, {
  datafeed,
  features: { scripts: { docs: 'https://example.com/formula-language' } },   // or scripts: false
  on: { 'scripts:change': (list) => console.log('saved scripts', list.length) },
});
await chart.scripts.load();         // the editor and the formula engine load on demand, see below
const { id } = chart.scripts.save({ name: 'Fast EMA', source: 'overlay(true)\nplot(ema(close, input(9, "Length")), "EMA")' });
chart.scripts.apply(id);            // on the active chart
```

The module loads on demand: a terminal starts without the editor, its dictionary and
the formula engine (about a seventh of the library) and fetches them with `import()`
when the user opens "My indicators" or the Indicators dialog — or at once when the
saved state already has scripts. Until then the methods below load the module and
return a promise of the real result; after `await chart.scripts.load()` (or any first
call) they are the plain synchronous methods of the table.

| Option of `features.scripts` | | |
|---|---|---|
| `docs` | string | Address the cheat sheet's "Full language reference" link opens. Default: `docs/SCRIPT.md` of this repository |
| `compatDocs` | string | With `compat`: the address the cheat sheet of a script in Pine Script links to ("Pine Script: what works") — for such a text the sheet is a short one of its own instead of the formula language. Default: `docs/COMPAT.md` of this repository |
| `series` | number | Other series (`other()`: a symbol and an interval) all the scripts of one chart may read together: 12 by default, 1–40. Each is a request on every refresh of the chart (a longer interval — only when its bar closes) |
| `index` | string | The symbol the examples with another symbol compare to, as your datafeed names it. Default: `"SPY"` |
| `texts` | object | A store of texts of your own instead of IndexedDB: `{ all(), put(records), remove(ids) }`, each returning a promise (`memoryTexts()` and `idbTexts(name)` of `src/script-texts.js` have this interface). With it the texts are kept apart in any terminal, even with a `storage` of your own |
| `compat` | boolean | `true` — the editor also takes **Pine Script** (compatible with TradingView, versions 5 and 6): a text with `//@version=…`, `indicator(…)` or dotted names (`ta.sma`) is compiled by the compatible engine (`src/compat/`), which loads with `import()` at the first such script; the list gets "New Pine Script indicator" and marks such scripts. Default: `false` — only the formula language. What works — [COMPAT.md](COMPAT.md) |

| Event | |
|---|---|
| `scripts:change` | `list` — a script was saved or deleted, or a text came from the store: `[{ id, name, lang?, at, size?, h?, src }]` (`src` is `null` while the text is not here) |
| `scripts:apply` | `{ id, cell, on }` — a script was put on a chart, got other parameter values there (`on: true`) or was taken off it (`on: false`) |
| `scripts:strategy` | `cell` — a chart has a strategy on it (the strategy tester loads on this event) |
| `scripts:data` | `{ cell }` — the bars of other symbols or intervals that the scripts of a chart read came or changed; the scripts of the chart were calculated again |

| Control object | |
|---|---|
| `chart.scripts.open(target?)` | Open the window: on a saved script (`id`), on an example (`{ example: 'macd' \| 'bollinger' \| 'cross' \| 'rsi' \| 'breakout' \| 'rsiLabels' \| 'maCloud' \| 'trendBackground' \| 'relative' \| 'daily' \| 'crossStrategy' \| 'breakoutStrategy' \| 'rsiStrategy' }`), on a new script (`{ fresh: true }`), a new strategy (`{ strategy: true }`) or, with `compat`, a new Pine Script indicator (`{ compat: true }`; without the `compat` option — a new script), or where the user left it |
| `chart.scripts.list()` | A copy of the saved scripts, each with its text (`src`, `null` while it is on its way) |
| `chart.scripts.save({ id?, name, source })` | Save a new script or replace an existing one; charts that show it are redrawn. Returns `{ id }` or `{ why }`: `'empty'`, `'long'` (over the limit of its language), `'big'` (over 256 KB), `'count'`, `'full'` |
| `chart.scripts.apply(id, cell?, values?)` | Put the script on a chart (the active one by default), or change its parameter values. Returns `{ ok }` or `{ why }`: `'unknown'`, `'errors'`, `'perChart'`, `'inds'` |
| `chart.scripts.unapply(id, cell?)` | Take it off a chart |
| `chart.scripts.remove(id)` | Delete the script and take it off every chart of every tab |

In the editor: `Ctrl+S` — save, `Ctrl+Enter` — apply to chart, `Tab` — two spaces,
`Esc` — close (an unsaved text is kept until the page is closed).

## Strategy tester

A script with `strategy()` is a trading strategy ([SCRIPT.md, "Strategies"](SCRIPT.md#strategies);
in Pine Script — [COMPAT.md, "Strategies"](COMPAT.md#strategies)).
It is written, saved and put on a chart in "My indicators" like any script; the
`tester` module runs it over history and shows the result:

- **on the chart** — entries (an arrow under the candle for a buy, above it for a
  sell), exits (a hollow arrow with the result of the trade) and a dashed line from the
  entry price to the exit price; a small chart of a big layout gets the arrows only;
- **in a panel under the charts** — "Summary" (net profit, trades, winning trades,
  profit factor, maximum drawdown, the average, the best and the worst trade, commission
  paid, final equity, the open position, and the strategy against "bought and held" on
  the same candles), "Equity" (the curve of the strategy, the dashed curve of "bought
  and held", the drawdown under them; a click takes the chart to that candle) and
  "Trades" (the latest first; a click on a trade takes the chart to it);
- **under the result** — what it was tested on ("Tested from … to …, N candles"), the
  rule for a stop and a target within one candle, a link to the rules and a line that
  a test of the past promises nothing about the future.

The panel opens when the user puts a strategy on a chart; the gear in its header changes
the parameters of the strategy (the `input()` values) — the chart's lines and the test
are recalculated at once. With several strategies on a chart the report is switched
between them in the header.

**History.** The test takes the candles the chart has loaded and asks the datafeed for
older ones (`getBars` with `before`, `chunk` candles per request, at most 30 requests)
until there are no more or `bars` candles are collected, then runs again. 20,000
candles are tested in 10–15 ms on a desktop and in up to 90 ms on a slow phone, so the
test runs on the page itself, with no worker.
During a [bar replay](#bar-replay) only the candles shown so far are tested. The lines
a strategy script draws on the chart are calculated by the chart on the candles it has
loaded, so a line that depends on the position may differ from the report at the left
edge of the chart.

**Sharing.** A shared chart carries the script like any other script indicator; if the
report was open, it opens for the viewer too.

```js
const chart = await createFireChart(el, {
  datafeed,
  features: { tester: { bars: 50000, docs: 'https://example.com/how-orders-are-filled' } },   // or tester: false
  on: { 'tester:result': ({ cell, id, result }) => console.log(cell.st.ref, result.ok && result.stats.profit) },
});
const { id } = await chart.scripts.save({ name: 'Cross', source });   // a script with strategy()
await chart.scripts.apply(id);
await chart.tester.open('trades');
```

The module loads on demand, like "My indicators": with the first strategy on a chart, on
a click on its button ("Strategy tester", top bar priority 20), on a call of its
methods, or at once when the report was left open.

| Option of `features.tester` | | |
|---|---|---|
| `bars` | number | Candles in one test at most: 20,000 by default, up to 100,000 (the limit of the formula engine: 55–70 ms on a desktop, up to 0.45 s on a slow phone) |
| `chunk` | number | Candles per history request, 1000 by default |
| `docs` | string | Address the "The rules of the test" link opens. Default: `docs/SCRIPT.md#how-orders-are-filled` of this repository |
| `pineDocs` | string | The same for a strategy in Pine Script, which is filled by the rules of that language. Default: `docs/COMPAT.md#how-orders-are-filled` of this repository |

| Event | |
|---|---|
| `tester:result` | `{ cell, id, result }` — a test has been run: `id` is the script, `result` — what `backtest()` returned |
| `tester:toggle` | `open` — the panel was opened or closed (a host page may give the terminal more height while it is open) |

| Control object | |
|---|---|
| `chart.tester.open(view?)` | Open the panel, on `'summary'`, `'equity'` or `'trades'` when given |
| `chart.tester.close()` | Close it |
| `chart.tester.result(cell?)` | The last result for a chart (the active one by default), `null` before the first run |

State: `state.x.tester = { open, view }`. The panel is `ctx.ui.bottomPanel()` — a shelf
under the charts any module may use ([FEATURES.md](FEATURES.md#interface)).

## Keyboard

`Esc` — close a popup or drop the current tool · `Delete` — remove the selected drawing ·
`Ctrl+Z` / `Ctrl+Y` — undo / redo. In bar replay: `Space` — play / pause · `→` — one
candle forward · `←` — one candle back (`Shift+←` / `Shift+→` scroll the chart, as always).
With the focus in the watchlist: `↑` / `↓` — open the previous / next symbol,
`Alt+↑` / `Alt+↓` — move the row, `Enter` — open, `Delete` — remove the row.
An [embedded chart](#embedded-chart) in focus: `←` / `→` — scroll (with `Shift` — by a
screen), `+` / `−` — zoom, `Home` / `End` — the oldest loaded and the last candle; its
other shortcuts work only while the focus is inside the chart.

## Browser support

Current Chrome, Edge, Firefox and Safari (ES modules, `color-mix()`).

## Files and caching

The library is plain ES modules that import each other by relative paths:
`fire-charts.js` → `calc.js`, `i18n.js`, `plugins.js`, `features/index.js` →
`features/*.js`, and `lazy.js`, which fetches the modules that are not needed at start
(`features/scripts.js` with `script.js`, `features/tester.js` with `backtest.js`) by a
dynamic `import()`; the alerts module fetches `alert-rules-ui.js` (with `alert-rules.js`
and its dictionary) the same way. The core fetches three more files so: `kinds.js` with
`series.js` (chart kinds the engine does not draw), `tf-menu.js` (the intervals menu) and
`tf-merge.js` (custom intervals). A bundler handles
that as is (the lazy module becomes a chunk of its own). If you serve the files unbundled with a
long cache lifetime, give **every** file a version, not only the entry point — an
[import map](https://developer.mozilla.org/docs/Web/HTML/Element/script/type/importmap)
does it without touching the sources:

```html
<script type="importmap">
  { "imports": { "/lib/calc.js": "/lib/calc.js?v=3f2a", "/lib/features/index.js": "/lib/features/index.js?v=91c0" } }
</script>
```
