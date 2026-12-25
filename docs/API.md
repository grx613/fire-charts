# FiRe Charts API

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
| `loginUrl` | string \| function | — | Shows a “Sign in to keep it” link next to “Saved in this browser” |
| `urlParam` | string | — | Query parameter that opens a symbol and follows the active chart, e.g. `'symbol'` → `?symbol=BTCUSDT` |
| `embed` | `true` \| object | — | One chart inside a page of yours instead of the whole terminal, see [Embedded chart](#embedded-chart) |
| `poll` | `{ second, intraday, daily }` ms | `2000`, `20000`, `60000` | How often the last candles are refreshed (only while the page is visible): intervals of seconds, of minutes and hours, of days and longer. Charts with the same period refresh on a common beat; with more than four charts in a tab the built-in `layouts` module refreshes the inactive ones less often ([below](#layouts-and-links)) |
| `parallel` | number | `4` | How many charts load their first chunk at the same time; the rest wait in a queue, the active chart first |
| `chunk`, `historyChunk` | number | `700`, `1000` | Candles in the first request and in each history request |
| `maxBars` | number | `1000` | The most bars your `getBars` gives at once. Custom intervals are merged from the bars of a ready-made one, so a chunk needs several times more of them — the library never asks for more than this at once and makes a few more requests instead ([Intervals](#intervals-ready-made-custom-second-based)) |
| `loadKinds`, `loadIntervals`, `loadMerge` | function | `import()` of the file | How the parts that load on demand are fetched: `kinds.js` (chart kinds the engine does not draw), `tf-menu.js` (the intervals menu), `tf-merge.js` (merging of custom intervals). Give `() => import('…')` of your own if your bundler needs it |
| `klinecharts` | object | `window.klinecharts` | The engine namespace, if you import it as a module |
| `features` | object | — | Options of feature modules by name; `false` switches a built-in one off: `{ csv: false }`. Built-in: `ranges` (range buttons), `replay` ([bar replay](#bar-replay)), `compare` ([symbol comparison](#symbol-comparison)), `snapshot` and `share` ([below](#snapshot-brand-and-sharing)), `csv`, `watchlist` ([below](#watchlist)), `profile` (volume profile), `levels` (price levels from your data), `channels` (the ends of the channels), `fibchannel` (the Fibonacci channel), `ratio` ([expressions](#expressions)) — see [Built-in feature modules](#built-in-feature-modules), `alerts` ([price alerts](#price-alerts)), `scripts` ([my indicators](#my-indicators)), `layouts` ([layouts and links](#layouts-and-links)), `templates` ([indicator templates](#indicator-templates)) |
| `plugins` | object[] | — | Your own feature modules, see [FEATURES.md](FEATURES.md) |
| `providers` | object | — | Data sources feature modules may ask for, by name: `{ quotes: (refs) => … }` (the watchlist's prices), `{ levels: (symbol, { tf }) => … }` ([price levels](#price-levels-providerslevels)), `{ alerts: { list, create, update, remove } }` ([price alerts](#price-alerts)), `{ share: (payload) => url }` ([links to a chart](#snapshot-brand-and-sharing)), `{ openInterest: ({ ref, tf, intraday }) => … }` ([open interest](#open-interest-providersopeninterest)), `{ live: (keys, onQuotes) => unsubscribe }` ([live last candle](#live-last-candle-providerslive)) |
| `brand` | `{ text?, url?, logo? }` | — | Your name, address and logo on snapshots and shared pictures, see [below](#snapshot-brand-and-sharing). Without it pictures carry no mark at all |
| `on` | object | — | Event handlers set before the first chart is built: `{ 'cell:ready': (cell) => … }` (a function or an array of functions per event) |
| `onError` | `(error, where)` | console | Called when a feature module fails; the terminal keeps working without it |
| `nonce` | string | — | CSP nonce for the `<style>` elements of feature modules |

## Datafeed

```ts
interface Datafeed {
  resolveSymbol(ref: string): Promise<SymbolInfo | null>;
  getBars(req: { symbol: SymbolInfo; tf: Interval; before: number | null; limit: number }): Promise<{ bars: Bar[]; more?: boolean; pending?: boolean }>;
  // a row with only `hint` (no `ref`) is a line of text above the results, not a choice
  searchSymbols?(query: string): Promise<Array<{ ref: string; name?: string; sym?: string; tag?: string } | { hint: string }>>;
  // shown as "Popular" above the open charts while the search box is empty
  popularSymbols?(): Promise<Array<{ ref: string; name?: string; sym?: string; tag?: string }>>;
}
```

**`popularSymbols`** (optional) — the rows of an empty symbol search, in your order: up
to 20 are shown under "Popular", the open charts under "Recent" below them (without
the popular ones). It is asked once and kept for ten minutes; a failed call is asked
again next time. Without it an empty search shows the open charts and `defaults`.

**`ref`** is your identifier of an instrument — any string of letters, digits and
`. : - _ ^ = /` up to 60 characters: `BTCUSDT`, `NASDAQ:AAPL`, `ES=F`.
A reference that starts with `=` is not yours: it is an expression of your symbols
(`=NASDAQ:AAPL/NASDAQ:MSFT`, [Expressions](#expressions)); with the `ratio` module on,
your datafeed is asked only for the symbols inside it.

**`SymbolInfo`**

| Field | | |
|---|---|---|
| `ref` | string | The same identifier |
| `sym` | string | Short ticker shown in bold (`AAPL`) |
| `name` | string | Full name (`Apple`) |
| `label` | string, optional | Legend title; defaults to `ref` |
| `tfs` | Interval[] | Ready-made intervals your `getBars` answers for this symbol, in toolbar order. Custom intervals are built from them; list `'1s'` only if you have one-second bars |
| `session` | `{ tz, open, hours?, extended?, off?, early? }`, optional | The trading day of the symbol's exchange for the grid of custom intraday intervals: an IANA time zone and the time the first bar of the day opens (`'09:30'` or minutes). Without it the grid starts at midnight UTC — right for a market that never closes. `hours` and `extended` — the regular and the extended trading hours as session strings of Pine Script (`'0930-1600:23456'`, days 1 — Sunday … 7 — Saturday): Pine Script indicators read the zone and the hours from here (`time()`, `session.*`, the hour and the day of a daily bar — [COMPAT.md, "Time and sessions"](COMPAT.md#time-and-sessions)). `off` — the dates the exchange does not trade (`['2026-11-26', …]`), `early` — short days: a date → the close of the regular session (`{ '2026-11-27': '1300' }`); with them the close of a week with a holiday and of a short day is right |
| `tf` | Interval | Default interval |
| `href` | string, optional | Link “Symbol page” in the toolbar |
| `tag` | string, optional | Small note in search results (exchange, asset class) |
| `tab` | string, optional | Short name for the tab (up to 24 characters) when the ref is a long code: an ISIN reads badly on a tab. Without it the tab shows the ref without its market |
| `precision` | integer 0–10, optional | Decimals of the price scale and of the price labels (`0` for a step of `1`). Without it the decimals are guessed from the last price |
| `tick` | number, optional | The step of the price (`0.01`): `syminfo.mintick` of Pine Script scripts. Without it the step is guessed from the decimals of the last prices |
| `lot` | number, optional | The smallest quantity (a lot of the exchange, `0.000001` of a coin): `syminfo.mincontract` — strategies round their quantity to it. Without it — 1 |
| `pointValue` | number, optional | The value of one point of the price (a futures multiplier): `syminfo.pointvalue`. Without it — 1 |
| `ccy` | string, optional | The currency of the price (`USD`): `syminfo.currency` |
| `live` | `{ key, tz }`, optional | The key of the symbol's live price for `providers.live` and the time zone of its trading day ([Live last candle](#live-last-candle-providerslive)). Without it the chart lives on the refreshes of `getBars` |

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
1–23 hours, 2–365 days, 2–52 weeks, 2–12 months, 1–59 seconds).

**Favourite intervals.** The row on the top bar shows the symbol's `tfs` by default. Every
interval in both menus (the arrow and the drop-down the row turns into on a narrow bar)
has a star: a starred interval stands in the row as a button, an unstarred one leaves it —
a ready-made one too. Kept in the state: `opts.tfs` — intervals put into the row (up to 12;
custom ones and ready-made ones a symbol does not list, built from a shorter one), `opts.tfx`
— ready-made ones taken out of it. An interval the symbol cannot show stays out of its row;
the chosen one is there while it is chosen. The row never scrolls: on a narrow bar it
becomes the drop-down (`intervals.tfRow`, `toggleRow` — pure functions). Its id is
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

### Crosshair under a finger

On a phone or a tablet a long press (`touch.TOUCH_RULES.hold`, 400 ms; the finger may
tremble up to 10 px) shows the crosshair, and from then on the finger moves the
crosshair, not the history; let go — the crosshair stays until the next touch of the
chart (a touch on it picks it up again, anywhere else takes it away and scrolls). A drag
that starts at once scrolls the history; on an embedded chart a vertical swipe scrolls
the page. The chart menu of a touch screen opens on a finger held still for a second
(`TOUCH_RULES.menu`), so a press to read the values does not open it. The engine's own
long press waits 500 ms and gives up after 5 px; the terminal counts the press itself and
hands it to the engine's handler (`touch.js`).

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
line next to the tabs then says where the state is instead of “Saved to your
account”: “Saved only in this browser: the layout is too large…” or, calmly, “Saved
in this browser, goes to your account once online”. Nothing is lost in either case:
the state is in the browser storage before it is sent. A failed save is tried again
after 30 s, 1, 2, 4 and then every 5 minutes, at once on the browser's `online`
event, and when the page is hidden or closed; anything else counts as saved. A save
still waiting when the page is hidden, closed or the chart is destroyed goes out at
once — use `keepalive` in your `fetch` for small bodies so it survives the page.
Two more answers stop the sending until the page is reloaded, the state staying in
the browser: `{ ok: false, reason: 'login' }` — the sign-in has expired (the line asks
to sign in again, with the `loginUrl` link); `{ ok: false, reason: 'stale', at }` —
the backend already has a state as of `at`. When `at` is newer than the state sent
(changed on another device) the line says the account has a newer version and asks to
reload; on that reload the account's state wins over this browser's later edits (a
mark next to the default storage key). The same `at` is a repeat after a lost answer
and counts as saved.
A custom `storage.save` may return `false` when it could not keep the state: the
line then says “Not saved…”. The state can grow well past a few kilobytes — formula scripts alone may take
120 KB — so mind two limits of your own: the body size your backend accepts, and
`keepalive: true` on `fetch`, which browsers refuse for bodies over 64 KB.

`state.at` is the time of the last change; the fresher of local and remote wins, so
store the object as is and refuse writes older than what you have. One exception:
a state edited signed out (a guest's) never goes over a state the account already
has, however fresh — on sign-in the account's opens; into an account with no state
yet the guest's goes up. With the default storage the library keeps a mark next to
its key (`<key>-owner`: `acct` or `guest`); a custom `storage` keeps the plain
fresher-wins rule. The state is plain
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
  finger then moves it in any direction (see “Crosshair under a finger” below). While the user draws (a tool is armed or a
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
prices stay current — says so under the list. Days are the exchange's days: bars of
days, weeks and months carry their date (midnight UTC of it), so with a `session.tz`
in the symbol info the replay reads its moment on the exchange's clock — a daily bar
opens at the exchange's midnight and is complete at the next one, and the daily candle
being built takes the shorter bars from that midnight (Sydney's day, which opens at
23:00 UTC of the day before, keeps its first hour). A date typed into the start field
is the exchange's midnight too. Without `session.tz` (crypto) days are UTC days.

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

## Expressions

A chart of an expression of up to three symbols (module `ratio`): a ratio
(`SBER/IMOEX`, `BTC/ETH`), a spread (`SBER-SBERP`), a weighted spread (`2*GAZP-LKOH`),
a product (`BTC*USDRUB`). Operations `+ - * /`, numbers, brackets. It is an ordinary
chart for everything else: indicators, drawings, intervals (custom ones too), chart
kinds, comparison, bar replay, the watchlist and shared links work on it as on any symbol.

- **Typing it.** The user types the expression into the symbol search. Every name in it
  is looked up with your `searchSymbols` (the result whose `sym` or reference is that
  name, otherwise the first result; a full reference with a market, `NASDAQ:AAPL`, is
  taken as it is when the search does not find it), and the search shows one more row —
  the expression, tagged “Expression”. A bare `-` is the operation: a symbol with a dash
  in it is written in quotes (`"BRK-B"/AAPL`) or with its market (`US:BRK-B-US:AAPL` —
  the dash is kept while what follows does not start a new `MARKET:`, a number with `*`
  or a bracket). A query that is also a ticker of its own (`BRK-B`) lists that symbol
  first and the expression after it. Without `searchSymbols` the user cannot type
  expressions; the host can still open one by its reference.
- **Other signs.** What the user types is read with `exprInput`: `\`, `÷` and `∕` are
  division, `×` is multiplication, `−` and `–` are minus, a `:` with a space on either
  side is division (`SBER : IMOEX`). A `:` with no space is the market of a reference
  (`NASDAQ:AAPL`), so `DOGE:BTC` is a reference, not a ratio. The reference of the chart
  always has `/`. A query that looks like a formula but is not one (`DOGE|BTC`, `SBER/`)
  gets a hint row (`{ hint }`) above the results of your search.
- **The reference** is the canonical text after `=`: no spaces, as few brackets as
  needed, numbers without trailing zeros, a symbol with a dash or that looks like a
  number in single quotes: `=RU:SBER/VIZ:IMOEX`, `=2*RU:GAZP-RU:LKOH`,
  `='US:BRK-B'/US:AAPL`. Up to 120 characters. It is what the state, the drawings
  (`draw[ref]`), the address (`urlParam`) and a shared chart keep; `calc.okRef`
  accepts only this exact form, so junk does not pass the normalizers. `expr.js`
  exports `parseExpr`, `exprInput`, `parseExprRef`, `exprRef`, `exprText`, `exprValue`, `okExprRef`
  and `isExprRef` for a host's server that checks shared charts.
- **Its info** comes from the infos of its symbols: `sym` and `label` — the expression
  of their tickers (`SBER/IMOEX`), `name` — of their names, `tfs` — the intervals all of
  them have (none in common — no chart, “No data”), `tf` — the default of the first
  symbol if all have it, `session` — of the first symbol, `kind: 'expr'`, `tag` —
  “Expression”. A symbol your `resolveSymbol` does not know makes the expression unknown.
- **Its bars** are asked from your `getBars`: one request per symbol with the interval,
  `before` and `limit` of the chart's request — two symbols, two requests, nothing new.
  `more` — while every symbol has older bars; `pending` — if any of them is pending.
- **The rule of a bar.** Times are those of the first symbol of the expression. Every
  other symbol gives its bar of the same time (daily, weekly and monthly bars — the same
  calendar day, ISO week and month, as in [symbol comparison](#symbol-comparison)) or,
  without one, its last close before as a flat bar: a closed market (a holiday, the night
  of another exchange, bars of a different grid such as hourly bars at :00 and at :30)
  holds its last price, nothing is taken from a later bar. Before the first bar of any
  symbol there are no bars. Open — the expression of the opens, close — of the closes;
  high and low — the largest and the smallest of the open, the close, the expression of
  the highs and the expression of the lows: as if the symbols reached their extremes at
  the same moment (the true extremes of a ratio inside a bar cannot be known from
  bars, and the bounds of every combination would turn a narrow spread into long
  wicks). A bar whose value is not a number (division by zero) is left out. No volume.
- **Which symbol a name takes.** First a search result whose ticker or reference is
  that name, letters and digits compared (`USDRUB`, `usd-rub` and `USD-RUB` are one
  name); then the references `features.ratio.candidates(name)` suggests (a host's codes
  of instruments its search finds by title only — the site gives `USDRUB` →
  `VIZ:USD-RUB`) and a full reference with a market, if `resolveSymbol` knows them;
  only then the first search result. The row of the expression names the references it
  took (`CRYPTO:BTC * VIZ:USD-RUB`), so a wrong pick shows before it opens. A query
  without an expression gets your search results as they are.
- **Volume.** An expression has none. A chart that becomes an expression drops the
  volume indicators (`VOL`, `VOLP`) it inherited, once (remembered in `cell.x.ratio`);
  volume the user puts back stays, and its pane says “An expression has no volume”.
- **In the watchlist** the change of an expression for the day is in percent only while
  it reads like a price — both closes above zero and the move within 20% of the
  previous close (`EXPR_PCT_MAX` of `features/watchlist.js`); otherwise it is the change
  in the units of the expression, with a sign (`2*GAZP-LKOH`: −12.00), whichever of
  “% / ±” is picked.
- **Price alerts on an expression** — only when your alerts provider says
  `expressions: true` (your backend then checks a value of the expression, the same
  `exprValue` of `expr.js`); otherwise the `alerts` module says on its button that they
  are not set there, instead of asking your provider. Other providers that take a
  reference (`marks`, `levels`, `quotes`) still get it — answer with nothing for a
  reference that starts with `=`.

## Feature modules

The toolbar buttons beyond the core (range buttons, replay, snapshot, CSV) and every new
capability are feature modules: one file each in `src/features/`, listed in
`src/features/index.js`. You can switch a built-in one off (`features: { csv: false }`),
give it options, or pass a module of your own in `plugins` — it gets the same context
as the built-in ones: events, data filters, toolbar slots, a side panel, saved state,
and a way to add methods here. The format and a complete example:
[FEATURES.md](FEATURES.md), `examples/plugin.html`.

### Built-in feature modules

44 modules, in the order they are set up (the order of their buttons). Each can be
switched off with `features: { <name>: false }`.

| Module | What it adds | Options (`features.<name>`) |
|---|---|---|
| `ratio` | Charts of an expression of symbols: `SBER/IMOEX`, `SBER-SBERP`, `2*GAZP-LKOH` typed in the symbol search; stands between the terminal and your datafeed | `{ candidates(name) }` — references to try for a typed name before the first search result. See [Expressions](#expressions). Off — the search takes no expressions
| `ranges` | Range buttons of the bottom bar (1D … All) | — |
| `compare` | “Compare” button: up to five other symbols as lines on the same chart, the scale in percent of the first visible candle | — See [Symbol comparison](#symbol-comparison) |
| `volume` | Volume on the price chart: the indicator `VOLP` draws the volume bars along the bottom of the price pane instead of a pane of its own; the settings window of the built-in `VOL` gets a checkbox “Moving averages” (off — `s.ma: 0`, the columns only) | `{ height: 20 }` — percent of the pane the tallest bar takes. See [Volume on the price chart](#volume-on-the-price-chart) |
| `layouts` | Layouts of 3, 6, 8, 9, 12 and 16 charts and the links between the charts of a tab (symbol, interval, crosshair, date) | See [Layouts and links](#layouts-and-links) |
| `positions` | Drawing tools “Long position”, “Short position”, “Price range” and “Date range” | — See [Drawing tools](#drawing-tools) |
| `profile` | Volume profile: the indicator `VP` (a volume-by-price histogram of the bars on screen with the point of control and the value area) and the drawing tool “Volume profile of a range” | Defaults of a new profile: `{ rows: 28, area: 70, width: 26, left: false, va: true, poc: true }` — rows (4–200), value area % (10–100), width in % of the chart (5–80), side, value area and POC line on/off |
| `replay` | “Replay” button and its control strip: the charts of the tab forget what came after a chosen moment, the candles come back one by one | — See [Bar replay](#bar-replay) |
| `channels` | The ends of the parallel and the price channel: drawn from the first point to the second, extended to the right by default, “Extend left” and “Extend right” on the bar of a selected channel | — See [Drawing tools](#drawing-tools). Off — the endless channels of the engine |
| `fibchannel` | Drawing tool “Fibonacci channel”: sloped levels 0–1 between the base line and a third point, with the same “Extend left” / “Extend right” buttons as the channels | — See [Drawing tools](#drawing-tools). Off — no such tool |
| `levels` | Horizontal price levels from your data with labels at the price axis and a “Levels” button | `{ on: true, max: 60, ttl: 300000 }` — shown by default, how many levels to take, how long an answer is fresh (ms). Needs `providers.levels` |
| `patterns` | Drawing tools for Elliott waves and chart patterns (ABCD, XABCD, head and shoulders…) | — See [Drawing tools](#drawing-tools) |
| `scripts` | “My indicators”: an editor of indicators written in the formula language, saved scripts as ordinary indicators of the terminal | `{ docs, compat, compatDocs, … }` — see [My indicators](#my-indicators) |
| `templates` | Indicator templates: a named set of indicators applied to one chart or to all charts of the tab, a default set for new charts | See [Indicator templates](#indicator-templates) |
| `tester` | Strategy tester: a strategy (in the formula language or in Pine Script) is run over the history of the chart — the trades on the chart, a report, the equity curve and the list of trades in a panel under the charts | `{ bars: 20000, chunk: 1000, docs, pineDocs }` — see [Strategy tester](#strategy-tester). Loads on demand |
| `paper` | Paper trading: a practice account with no real money — orders at market, limit and stop orders, a stop loss and a take profit, “Buy” and “Sell” on the chart, lines of the orders that can be dragged, arrows of the fills and a panel with the positions, the orders, the history and the figures | See [Paper trading](#paper-trading). Needs `providers.paper`. Loads on demand |
| `orderbook` | Order book of the active chart's symbol in a side panel: up to 50 levels of bids and asks, bars of the amounts, the price and the spread in the middle, large orders picked out; asks only while the panel is open and the page is seen | — See [Order book](#order-book-providersorderbook). Needs `providers.orderbook`. Loads on demand |
| `alerts` | Price alerts set on the chart: the bell button, lines that can be dragged, the chart menu; with a provider — alerts on indicators and on drawings too | See [Price alerts](#price-alerts) and [Alerts by a rule](#alerts-by-a-rule). Works alone or with `providers.alerts` |
| `live` | The live last candle: between the refreshes of the bars your live prices move the last candle at once and open the next one by the time of the price | `{ maxRefs: 16, alignMs: 60000 }` — see [Live last candle](#live-last-candle-providerslive). Needs `providers.live` and `live` in the symbol info |
| `osc-levels` | Levels and zones of oscillators: RSI 70 / 50 / 30, Stochastic and MFI 80 / 50 / 20, Williams %R −20 / −50 / −80, CCI ±100 — dashed levels, a light band between them, a fill between the line and the level only where the line is beyond it (overbought — the up color, oversold — the down color), a scale that follows the line with the levels always inside (0–100, −100–0), an optional moving average of RSI; all of it in the settings window of the indicator, none of the fills on a small chart | — See [Indicators on a chart](#indicators-on-a-chart). Off — plain lines, as before |
| `open-interest` | Open interest in a pane under the chart: the indicator `OI` draws the numbers your source gives as lines, a view per group of traders | — See [Open interest](#open-interest-providersopeninterest). Needs `providers.openInterest`. Loads on demand |
| `mood` | Mentions and tone under a daily chart: the indicator `MOOD` draws how often people wrote about the symbol and the tone of the posts | — See [Mentions and tone](#mentions-and-tone-providersmood). Needs `providers.mood` |
| `values` | The last values of indicator lines on the price scale of their pane, a label in the color of the line; the labels step aside from each other and from the label of the price, none on a small chart | — See [Indicators on a chart](#indicators-on-a-chart). Off — no labels. Loads on demand, right after the first chart |
| `maximize` | A double click (double tap) on a pane unfolds it — an indicator pane over the whole chart, the price pane over the panes of indicators, a chart of a layout over the whole layout; the same again folds it back | — See [Indicators on a chart](#indicators-on-a-chart). Loads on demand, right after the first chart |
| `pick` | A click (a tap) on a line of an indicator — over the price or in its pane, with the legends folded too — picks the indicator: marks along the line and a little menu “Settings · Hide · Remove” next to the pointer; a double click opens the settings window; Esc lets it go, Delete removes it. A drawing under the pointer wins | — See [Indicators on a chart](#indicators-on-a-chart). Loads on demand, right after the first chart |
| `keys` | Keyboard shortcuts and their cheat sheet (`?` or the keyboard button): a letter opens the symbol search with it, digits set the interval (`15` — 15 minutes, `4h`, `1d`, `2w`, `1M`; Enter or a pause), Alt+I inverts the price scale, Alt+H / Alt+V put a horizontal / vertical line at the crosshair, Alt+L / Alt+R start a trend line / a Fibonacci retracement (not Alt+T / Alt+F: on Windows the browser takes those for its menu), Alt+1…9 — the layout with that many charts, Alt+0 — “one symbol on four intervals”. Plain keys work while the focus is on the charts; a focused panel keeps its keys. The inverted scale is kept with the chart (`cell.x.keys = { inv: 1 }`, engine flag `reverse` of the y axis), switched by Alt+I or the button next to the scales | — Methods `chart.keys.help()`, `chart.keys.inverted(on?)`. Other modules add rows to the cheat sheet with the filter `keys:list` (value `[{ group, rows: [[keys, title]] }]`). An embedded chart takes the Alt shortcuts only |
| `atr-daily` | Daily bars for the ATR range probability (`ATRPROB`) on an intraday chart: the indicator counts the ATR and the shares of past days from the daily bars of the same symbol (one more series through `ctx.fetchBars`, the loader of `other()` in scripts), the levels stay on the intraday chart; today's daily bar gives its open only, a replay gets the days complete by its moment; until the daily bars come — from the bars of the chart | — Loads on demand when a chart has `ATRPROB`. Off — the indicator counts from the bars of the chart only (on 5 and 15 minutes it then needs the chart scrolled back) |
| `price-line` | The line of the last price across the chart on or off (“Price line”, a checkbox in the menu of the chart type), for every chart of the terminal; the label of the last price on the price scale stays either way. Engine style `candle.priceMark.last.line.show` | — State `state.x['price-line'] = { off: 1 }` (nothing — the line is drawn, as before); goes into a shared chart (`share:payload`), the viewer’s own switch does not change when it is added to a layout. Methods `chart.priceLine.shown()`, `chart.priceLine.show(on)`. Event `price-line:change` |
| `windows` | A workspace across browser windows and monitors: “This chart / the whole tab in a new window” (with the browser’s Window Management permission — on the next monitor, filling it), color link groups (a window follows the symbol — and, if the group says so, the interval — opened in another window of its group), drawings the same in all windows; and “One symbol on four intervals” (layout menu, Alt+0): a new tab of four charts of the active symbol — week, day, 4 hours and the current interval — linked by symbol | `providers.window(id)` → the address of the page that shows window `id`; in that window `features.windows.child = id`, and the host gives it `storage: windowStorage(storageKey, id)` and a `sync` that does not save — a window never writes the state of the main terminal. State `state.x.windows = { g, tf? }`. Methods `chart.windows.open({ whole })`, `group(g, interval?)`, `station()`. Talks through `BroadcastChannel('fc-windows')`. A terminal without its own browser storage (a shared chart) or an embedded one does not take part |
| `signals` | “Signals” of a built-in indicator in one click — from the menu of a picked indicator line or its settings window: arrows of buys and sells on the candles (MACD and KDJ: the line across the signal line; RSI 30 / 70, stochastic 20 / 80, CCI ±100; the price across an average or the fast average across the slow one; the price out of the Bollinger Bands) and a counter at the bottom of the price pane — signals in view and how many of them were in profit K bars later (3, 5, 10, 20). The signals are rules of `alert-rules.js` counted on complete bars only (`occurrences`), so a replay and the last bar in progress add nothing. From the counter: “Create an alert on the signal” (the alert form filled with the rule — event `alerts:rule`), “Check on history” (a strategy in the formula language, event `scripts:add`, then `tester:show`) | — State `cell.x.signals = { on: [names], k? }`. Methods `chart.signals.list()`, `show(name, on)`. The counting part (`signals.js`) loads on demand |
| `markup` | “Drawings from a screenshot” (experimental): the user gives a picture of a chart from any terminal, a reader behind your provider finds the axis labels and the drawings on it in pixels, the module maps them onto the active chart by its bars, shows a preview and adds the ticked ones as ordinary drawings | — See [Drawings from a screenshot](#drawings-from-a-screenshot). Needs `providers.markup`; without it the module adds nothing |
| `tab-drag` | The order of the tabs by dragging their labels: a mouse drags a tab once it moved 6 px with the button held (a click still switches the tab, a double click renames it), a finger — after holding the tab for 0.4 s, so a quick swipe still scrolls the strip; a line on the side of a neighbour shows the place, the strip scrolls by itself near its edges, Esc puts it back. The order is the order of `state.tabs` — nothing else is stored | — Event `tab-drag:move` (`{ tab, index }`) after a drop. Off on an embedded chart (it has no tab strip) |
| `trendtools` | Drawing tools “Info line” (the change in price and percent, bars, time and angle next to the line), “Trend angle”, “Cross line”, “Arrow marker”, “Regression trend” (least squares line of the closes between two bars with a band of two standard deviations and Pearson's R), “Flat top/bottom” and “Disjoint channel” | — See [Drawing tools](#drawing-tools). A pack: loads on demand |
| `pitchforks` | Drawing tools “Pitchfork” (Andrews), “Schiff pitchfork”, “Modified Schiff pitchfork”, “Inside pitchfork” and “Pitchfan”, with their levels in the settings of the drawing | — See [Drawing tools](#drawing-tools). A pack: loads on demand |
| `notes` | Annotation tools: “Note”, “Anchored note”, “Anchored text” and “Anchored table” (held at a place of the pane, not at a price and a time), “Callout”, “Comment”, “Price tag” (a bubble with the price of its point), “Price note”, “Signpost”, “Pin” (its text shows while it is selected), “Flag mark”, four arrow marks, “Icon” and “Emoji” (from a built-in set only), “Table” (up to 8 × 5 short cells). The text goes to the canvas only, never into markup; size, boldness and frame of the text are the common settings | — See [Drawing tools](#drawing-tools). A pack: loads on demand |
| `forecast` | Forecast and measurement tools: “Anchored VWAP” and “Anchored volume profile” (a click on a bar: from it to the last bar — the formulas of the VWAP indicator and of the volume profile), “Forecast” (success when a bar up to the target time reached the target), “Bars pattern” (a copy of a span of bars, as candles or a line of closes, mirrored or flipped), “Ghost feed” (candles along a path of four clicks), “Sector”, “Date and price range” (change, percent, bars, time and volume) | — See [Drawing tools](#drawing-tools). A pack: loads on demand |
| `draw-shapes` | Drawing tools “Ellipse”, “Rotated rectangle”, “Polyline”, “Path”, “Arc”, “Curve”, “Double curve”, and “Highlighter”; the brush and the highlighter keep a stroke within 200 points and all freehand strokes within 5000 points | — See [Drawing tools](#drawing-tools). A pack: its code comes when one of its tools is picked, the group is opened or a chart has such a drawing |
| `draw-patterns` | Drawing tools “Cypher pattern”, Elliott double (W-X-Y) and triple (W-X-Y-X-Z) combinations, “Cyclic lines”, “Time cycles” and “Sine line” | — See [Drawing tools](#drawing-tools). A pack, as `draw-shapes` |
| `fibtools` | Pack of drawing tools (loads on demand): Fibonacci time zones, trend-based Fibonacci time, speed resistance fan and arcs, Fibonacci circles, spiral and wedge | — See [Drawing tools](#drawing-tools). Off — no such tools, saved drawings kept |
| `gann` | Pack of drawing tools (loads on demand): Gann box, Gann square, fixed Gann square, Gann fan | — See [Drawing tools](#drawing-tools). Off — no such tools, saved drawings kept |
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

### Live last candle (`providers.live`)

The bars of a chart are refreshed from your `getBars` on a beat (`options.poll`: every
20 s inside the day, every minute for days). With a stream of live prices the last
candle does not have to wait for the next beat — the module `live` moves it as soon as
a price comes:

```js
createFireChart(el, {
  providers: {
    // keys — the live keys of the charts on screen (`live.key` of their symbol info,
    // the active chart first, at most maxRefs); a new call replaces the subscription
    live: (keys, onQuotes) => {
      const off = myStream.subscribe(keys, (key, q) => onQuotes({ [key]: { price: q.price, time: q.time } }));
      return off; // called when there is nothing to watch any more
    },
  },
  features: { live: { maxRefs: 16, alignMs: 60000 } },
});
```

A quote is `{ price, time, settled?, closed? }`: `time` — when the price was, in ms, by
your clock or the exchange's (the browser's clock is never used: a delayed price comes
with its own old time and lands in its own old candle); `settled` — a settlement price
of a closed session (moves a daily candle only); `closed` — the official close outside
the session (moves the last candle and never opens one). The symbol info names the key
and the zone of its trading day: `live: { key: 'NASDAQ:AAPL', tz: 'America/New_York' }`
(the zone decides the date of a price for daily candles).

Where a price goes: inside the last candle — close, high and low; in the very next
interval, when the last two bars are adjacent — a new candle opened at the end of the
last one, with no volume until the refresh; anything later (a gap, a new trading day,
a tab back from the background) — the last bars are asked from `getBars` once, as a
refresh does. A new candle is opened only after that request too: once a newer bar is
on the chart an older one cannot change, so the candle that just closed gets its final
values (and volume) from your datafeed first. Days, weeks and months move the last
candle only. Second-based intervals are not touched. During a [bar replay](#bar-replay)
live prices are not applied. While prices move a chart's candle, its refresh is skipped
until `alignMs` have passed since its bars last came from `getBars` (a refresh, the
request above or a load) — a time per chart, so a layout that already spreads the
refreshes of its charts over the beats is not thinned further; a chart whose prices do
not land is refreshed as usual. The request asks as many bars as a refresh (20), so the
two merge when they meet on a beat. A moved candle is announced with the event `live:bar`
(`cell, bar`). The pure part is exported: `liveStep(bars, quote, tf, tz)` →
`{ kind: 'update' | 'open' | 'realign', bar? } | null` — `features/live.js`.

### Open interest (`providers.openInterest`)

The indicator `OI` (Indicators → Volume, module `open-interest`) draws open interest in a
pane of its own, under the candles, like volume. The terminal cannot compute it from the
bars, so the numbers come from your source:

```js
createFireChart(el, {
  providers: {
    // ref and interval of the chart; intraday — the chart shows minutes or hours;
    // tfMs — the length of a candle; from — the time of the first loaded candle;
    // since — the chart already has rows up to this moment (answer only newer ones)
    openInterest: async ({ ref, tf, intraday, tfMs, from, since }) => ({
      unit: 'contracts',            // or 'usd' — the values are written with $
      every: 'day',                 // 'day' | 'week' | 'hour'; 'week' — the legend says "weekly report"
      cols: ['total', 'retailLong', 'retailShort'],
      rows: [[Date.UTC(2026, 10, 30, 20, 50), 5488825, 1324218, 130490]],   // [t, …values], oldest first
      views: [
        { title: 'Total', lines: [['total', 'Open interest']] },
        { title: 'Retail', lines: [['retailLong', 'Longs', 'up'], ['retailShort', 'Shorts', 'down']] },
      ],
    }),                             // or null — the symbol has no open interest
  },
});
```

`t` of a row is the moment the value became known (a daily report — the end of its day). A
candle gets the last row known before it ended — the start of the next candle; the last
candle gets the latest row — so a daily or weekly report holds until the next one and never
appears before it existed; an empty cell (`null`) keeps the last known value of its column; in a [bar replay](#bar-replay) rows after the replay moment are not used.
The last candle takes rows up to its own end by the interval (and up to the replay moment),
so a replay held at midnight does not show tomorrow's report under yesterday's candle.
Optional fields of the answer add notes to the legend and to the settings window:
`whole: true` — the numbers are the total of every contract of the asset (all expiries);
`step` (ms) — intraday values come this often, and on shorter candles the legend says
"a value every 5 min" (a value holds as a step); an answer with `every: 'week'` on an
intraday chart says "no intraday data", with `every: 'day'` and no `step` — "end-of-day values";
`delay` (minutes) — the intraday values of this viewer are that late (live after sign-in);
`twoSided: true` — "total" counts long and short positions together, as some exchanges do.
An answer with `since` (ms) holds only the rows after it: they continue the rows the chart
already has; `step`, `delay` and `twoSided` it leaves out keep the values of the previous
answer. The module asks so on refreshes once it has rows (`since` — its last row), and
asks again in full with a new `from` when older candles are loaded. The module loads on demand ([lazy.js](FEATURES.md#a-module-that-loads-on-demand)):
when a chart has the indicator or the Indicators dialog is opened.
Up to four lines a view, `tone` `'up'` and `'down'` take the colors of rising and falling
candles. The gear in the legend picks the view (the first parameter of the indicator, saved
with the chart). An answer with `pending: true` is asked again in 15 seconds, others — in
five minutes (30 seconds on intraday charts); `chart.openInterest.refresh()` (once the module is
loaded; `chart['open-interest'].load()` loads it) asks at once.
Pure helpers: `normOi(answer)`, `mergeOi(prev, next)`, `alignRows(bars, rows, until)`, `oiText(v, unit)`, `oiNotes`, `oiExplain` —
`features/open-interest.js`.

### Mentions and tone (`providers.mood`)

The indicator `MOOD` (Indicators → Volume, module `mood`) draws a pane under a **1D** chart:
bars — how often people wrote about the symbol that day, a line — the tone of those posts on
its own scale from 0 (bottom) to 100 (top), the dashed line is 50. The numbers come from your
source:

```js
createFireChart(el, {
  providers: {
    // ref of the chart and what datafeed.resolveSymbol() returned for it
    mood: async ({ ref, info }) => ({
      mentions: [{ date: '2026-03-09', value: 420 }],   // UTC days
      tone: [{ date: '2026-03-09', value: null }],      // 0…100; null — not known
    }),                                                 // or null — nothing for this symbol
  },
});
```

A daily candle gets the values of the day it covers. A chart
without weekend candles (stocks) does not show the weekend days. A `null` and a day that is missing are
"not known": no bar, a break in the line, never a zero. Away from the crosshair the legend
shows the newest day there is, with its date, so a source that is a day or two behind reads
right. In a [bar replay](#bar-replay) a day shows only once it is over. Other intervals are not
asked for. An answer is asked again after an hour, after a failure — in five minutes. When the
provider throws an error with a string `userMessage`, the legend shows that text.
`chart.mood.show()` puts the pane on the active chart, `chart.mood.refresh()` asks at once.

`examples/mood.html` is a complete source: candles from a public exchange API, mentions and
tone from the [AssetFeed Market Data API](https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=fire-charts) through
`examples/mood-server.mjs`, which keeps your key off the page and asks for the last 7 days (`ASSETFEED_DAYS` changes that:
3, 7, 14, 30, 90, 180 or 365, as far as your key covers them):

```sh
ASSETFEED_API_KEY=... node examples/mood-server.mjs
# http://localhost:8080/examples/mood.html
```

Pure helpers: `normMood(answer)`, `alignMood(bars, days, until)`, `dayOf(timestamp)` —
`features/mood.js`.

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
picked. The change column shows percent or the change in the units of the price — the
“% / ±” switch next to the tabs; the choice is one for all lists and is kept in the state
(`units: 'abs'`). The button is in the top bar; `features: { watchlist: false }` removes the module.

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
      logo: (ref) => `/my-logos/${encodeURIComponent(ref)}.png`, // a small logo for a row; '' — the first letter only
    },
  },
  on: { 'watchlist:open': (ref) => console.log('opened from the list', ref) },
});
```

**`quotes(refs)`** returns `{ [ref]: { price, changePct, change?, time?, delayed? } }`:
`price` is the last price, `changePct` — the change for the day in percent, `change` —
the same change in the units of the price (shown by “±”; without it the panel derives it
from `price` and `changePct`), `time` — ms,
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
| `watchlist:fav` | `fav` — the user starred or unstarred a symbol: the favorites in order |

| Method | |
|---|---|
| `chart.watchlist.show()`, `.hide()`, `.toggle()`, `.shown()` | The panel |
| `chart.watchlist.lists()` | A copy of all lists |
| `chart.watchlist.refs()` | Symbols of the current list |
| `chart.watchlist.add(ref)`, `.remove(ref)` | Change the current list; `add` returns `false` for a repeat, a bad reference or a full list |
| `chart.watchlist.quotes()` | The quotes on screen: `{ [ref]: { price, changePct, …, src: 'host' \| 'bars' } }` |
| `chart.watchlist.refresh()` | Ask for the quotes now |
| `chart.watchlist.favorites()` | Starred symbols, in order |
| `chart.watchlist.favorite(ref, on?)` | Star (`on` omitted or `true`) or unstar a symbol; returns `false` for a bad reference or full favorites |
| `chart.watchlist.units(u?)` | The change column: `'pct'` or `'abs'` (units of the price); with `u` switches it. Returns the current one |

Until the user changes something nothing is stored and the list is `defaults` — you can
change the defaults later and first-time users get the new list.

**Favorites.** Each symbol row has a star: one tap stars the symbol, another one unstars
it (the row is not opened). Starred symbols of the current list stand at the top, above a
line, in the order they were starred; the tabs “All” and “Favorites” sit above the list,
and “Favorites” shows every starred symbol, from any list. Favorites are one set for all
lists (`state.x.watchlist.fav`, up to 100 symbols); reordering works inside a block only.

**Logos.** A 20 px circle before the ticker shows the first letter at once; the picture
from `logo(ref)` is laid over it when it has loaded (`loading=lazy`, the place is taken
beforehand, so nothing moves). An error or a 1×1 picture keeps the letter, and that
address is not asked again. The backing color is `--fc-logo-bg` (white by default — most
logos are drawn for a light background).

## Drawings from a screenshot

Experimental. The built-in module `markup` puts on the chart the drawings seen on a
picture of a chart from any terminal: horizontal levels and rays, trend lines, rays and
extended lines, parallel channels, rectangles, Fibonacci retracements and channels,
vertical lines and text notes. The library does not read pictures itself — your provider does, with any
reader you like (a vision model, your own code):

```js
createFireChart(el, {
  datafeed,
  providers: {
    // blob — PNG or JPEG, already made smaller in the browser (at most 1568 px on the
    // long side and 1.15 megapixels); answer — { ok: true, … } or { ok: false, error }
    markup: (blob) => fetch('/my-api/read-chart', { method: 'POST', body: blob }).then((r) => r.json()),
  },
});
```

The answer gives pixels of the picture, not prices — the module maps them itself:

| Field | |
|---|---|
| `chart` | `false` when there is no chart on the picture |
| `width`, `height` | Size of the picture the pixels are counted in |
| `symbol`, `interval` | As written on the picture (`"MOEX:SBER"`, `"1D"`), `""` if not seen; `found: { ref, name, session? }` — your symbol for it, if you know one: the panel offers to open it; `session` — its trading hours, a kind (`"24x7"`, `"cme"`, `"fx"`, `"nyse"`, `"moex"`) or `{ tz, hours, off, early }` as in the `session` of symbol info |
| `scale` | `"linear"`, `"log"` or `"unknown"` |
| `priceTicks` | `[{ y, price }]` — labels of the price axis |
| `timeTicks` | `[{ x, time }]` — labels of the time axis, `time` as ISO `"YYYY-MM-DD"` or `"YYYY-MM-DDTHH:MM"` (in the viewer's time zone) |
| `candleStep`, `lastCandleX` | Pixels between two candles and the x of the rightmost one — used when the time axis has one label or none |
| `drawings` | `[{ kind, points: [{ x, y }], price?, text?, color?, levels? }]`, `kind` — `hline`, `hray`, `trend`, `ray`, `extended`, `vline`, `channel`, `rect`, `fib`, `fibchannel`, `text`; `levels` — for `fib` and `fibchannel`, the level labels read: `[{ ratio, x, y }]` (the ratio written and the left end of that line); with two or more the module turns the drawing the right way round by them (where 0 and 1 are), whatever order the points came in |

Prices come from a line through the price labels (a logarithmic one when the labels say
so); times — from the time labels laid onto bars, label to label, so nights and
weekends count as the screenshot's terminal counts them, by candles. The bars are the
chart's own, or the grid of the screenshot's exchange when the chart trades other hours
(an exchange named on the picture — CME, NASDAQ, MOEX, a crypto exchange — or
`found.session`) and the labels fit that grid clearly better; the time is marked
approximate when the hours are not known and the labels do not confirm the chart's bars.
When the picture's price scale (logarithmic or regular) differs from the chart's, the
panel offers one button to switch it. A level whose own
price is written next to it takes that price. A wrong year of a label without one is
put right by the bars. The user sees a dashed preview and a list with check boxes;
“Add to chart” adds the ticked ones through `ctx.addDrawings` — one undo removes them
all. `error` codes the panel explains: `login`, `user-day`, `day`, `rate`, `type`,
`size`, `dims`, `off`; anything else is “could not recognize”. The pure functions are
in `src/markup-geo.js` and `src/markup-sessions.js` (trading hours).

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
chart: the bell button in the top bar, the chart menu (right click, or a finger held
still for a second on a touch screen) or the “+” that follows the crosshair at the price axis. An alert is a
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
      create: ({ ref, price, direction, note, autoDelete }) => post('/my-api/alerts', { ref, price, direction, note, autoDelete }),
      update: (id, patch) => post(`/my-api/alerts/${id}`, patch),     // patch: { price?, direction?, note?, on?, autoDelete? }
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
| Alert | `{ id, price, direction, note?, on?, fired?, autoDelete? }`. `direction` is the side the price comes from: `'up'` — the level is above the price and the alert waits for a rise to it, `'down'` — for a fall. `on: false` — paused. `fired` — the time (ms) it was triggered |
| `list(ref)` | `Promise<Alert[]>`. Called when a chart of the symbol is loaded, when the page becomes visible again, every `refresh` ms and on `chart.alerts.refresh()` |
| `create(alert)` | `Promise<Alert>`. `price` is rounded to the precision of the axis; `direction` is worked out from the last loaded bar — your answer wins, so a backend that knows the live price may return another side |
| `update(id, patch)` | `Promise<Alert>`. The line was dragged (`price`, `direction`), paused or resumed (`on`), or its note was edited (`note`) |
| `remove(id)` | `Promise`. Also used to dismiss a triggered alert |
| `autoDelete` | `true` — “Delete after it triggers”: the user wants the alert gone once it fires. Your backend sends the notification, then deletes the alert, so `list` stops returning it and the line leaves the chart. It is a checkbox in the window of the bell button and in the form of a rule alert (only for “Once”), on by default; the choice is kept by the browser (`localStorage`, key `fc-alert-autodelete`, `'0'` — off) and shared by both forms. Without a backend a local alert with it is removed from the state when it fires |
| `canCreate(ref)` | `true`, or `{ ok: false, reason, text?, href? }` (may be a promise). `reason: 'signin'` — the user sees an invitation to sign in with a link to `href` instead of the form; `reason: 'unsupported'` — the bell button is dimmed and explains itself with `text` |
| `expressions` | Optional `true`: the backend checks price alerts on a chart of an expression (`'=RU:SBER/VIZ:IMOEX'`, see "Expressions") — the level is a value of the expression. Without it such a chart keeps an honest refusal and the provider is not asked |
| Errors | Reject with an error. `error.text`, if set, is shown to the user as is (plain text) — otherwise “Could not save the alert”. The line returns to where it was |

Module options (`features: { alerts: { … } }`): `manageUrl` — the “All alerts” link in
the window; `refresh` — ms between re-reads of the provider's list (`0`, the default —
only on the occasions above); `poll` — ms between checks of local alerts (30 000 by
default, not less than 5 000). `features: { alerts: false }` switches the module off.

Events (`chart.on`): `alerts:create`, `alerts:update`, `alerts:remove` with the alert;
`alerts:fire` with the alert and the price — local alerts only (with a provider the
backend knows first). Methods: `chart.alerts.list(ref?)`,
`chart.alerts.create({ ref?, price, note?, autoDelete? })` (`autoDelete` left out — the choice of the browser), `chart.alerts.remove(id)`,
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
or left a range. Such an alert fires once, every time (at most once per bar) or every
minute while the rule holds until the bar closes (`repeat`), on complete bars only or
within the bar in progress.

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
| Rule alert | `{ id, tf, rule, every?, intra?, note?, on?, fired?, ended?, script?, why?, repeat? }` — no `price`. `tf` is the interval of the chart it was set on; `every` — fires every time, not once; `intra` — counts the bar in progress; `repeat` — with both, the bar in progress fires again while the rule holds, until it closes (how often is the host's business: the site checks once a minute); `ended` — the time (ms) it was taken off without firing (its drawing is over, the rule cannot be counted) |
| `list(ref)` | Returns the rule alerts of the symbol next to the price alerts, in one array |
| `create({ ref, tf, rule, every, intra, repeat?, note, script? })` | A rule alert arrives without `price` and with `rule`; a rule on the user's own script brings the copy of it — `script: { lang, id, name, src, p }` (see below) |
| `update(id, patch, alert)` | `patch`: `{ rule?, every?, intra?, repeat?, note?, on?, script? }` (`script` — a new version of the script after the user edited it). A new `rule` means the drawing of the alert was moved. The third argument is the alert as the module knows it — `alert.rule` tells the two kinds apart |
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
`parallelStraightLine`, `priceChannelLine`, `rect`. A channel is watched as far as it is
drawn: `fig.l: 1` — extended to the left, `fig.r: 0` — not extended to the right
(without them — from its first point on, to the right: the default of a channel;
`figureOf` builds them from the text of the drawing, `reachOf(fig)` tells how far it
goes). A rectangle is watched the same way, but by default between its points only:
`fig.l: 1` / `fig.r: 1` — extended to that side (its settings "Extend left / right",
`s.l` / `s.r`; `endsDefault` gives the default of a tool). `log` — the chart had a logarithmic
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
progress fires on every check, not once per bar (the same flag as the user's "every
minute" choice).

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
link”, “Copy image” (where the clipboard takes pictures), “Download image”. In a tab of
several charts the menu starts with “Whole tab (N)” — on by default (`features: { share:
{ tab: false } }` turns the default off): the link carries the layout and every chart of
the tab, the picture shows them all. On a phone the
button also stands at the end of the drawing toolbar.

The picture needs nothing from you. The **link** does: the library hands your `share`
provider the chart as plain data and expects an address back.

```js
createFireChart(el, {
  datafeed,
  providers: {
    // payload: { v: 1, cell: { ref, tf, type, scale, inds, x? }, draw: [ … ], x?: { scripts: { list: [ … ] } },
    //            tab?: { layout, on, cells: [ …, null, … ], draw: { <ref>: [ … ] } } }
    share: async (payload) => {
      const { id } = await fetch('/my-api/charts', { method: 'POST', body: JSON.stringify(payload) }).then((r) => r.json());
      return `/c/${id}`;            // a string or { url }; relative addresses are resolved against the page
    },
  },
});
```

`cell` is the whole state of one chart — symbol, interval, type, scale, indicators and the
per-chart data of feature modules (`cell.x`) — and `draw` holds the drawings of its symbol.
`tab` comes with “Whole tab”: the layout key, the index of the active chart (`on`), the
states of all charts of the tab in their order (the one at `on` is `cell` and is `null`
in the list) and the drawings of the other symbols of the tab. A tab that would make
the chart part longer than 60,000 characters of JSON (`SHARE_LIMITS.tabChars`) is sent
as the active chart alone, and the menu says so. A reader that does not know `tab`
(an older page) shows `cell` alone — store `tab` as it is.
Nothing else of the user's state leaves the page: no other tabs, no lists, no names —
with one exception a module makes itself: `x` holds the extras the chart needs to look
the same elsewhere. Today that is the text of the formula scripts whose indicators stand
on the shared charts (`x.scripts.list`, at most 120,000 bytes; a script that does not fit
is left out together with its indicator, and the menu says so). All extras together are
at most 131,072 characters of JSON — make sure your backend takes a body of that size on
top of the charts themselves — and you store `x` as it is: each module normalizes its own
part when the link is opened. The same chart shared twice gives the same payload, so you can answer
with the same address.
To refuse, reject; an `Error` with a string `note` is shown to the user as is
(`Object.assign(new Error('limit'), { note: 'Too many links today' })`). Without the
provider the menu has only the picture.

Showing a shared chart is up to your page. Two ways, and in both the data goes through the
same normalizers as the user's own saved state — a link is somebody else's text:

```js
import { shareState } from './src/features/share.js';

// 1. A viewer: the shared chart (or the shared tab) alone, nothing is saved anywhere
createFireChart(el, { datafeed, storage: { load: () => shareState(payload), save() {} } });

// 2. Into the user's own layout, as a new tab
chart.share.open(payload);          // false: not a chart, or the tab limit is reached
                                    // (a shared tab that would pass the chart limit comes as its active chart)
```

| Method | |
|---|---|
| `chart.share.payload()` | The active chart (with “Whole tab” — the tab) as shared data, or `null` |
| `chart.share.link()` | `Promise<string>` — the absolute address from your provider; asked again only when the chart changed |
| `chart.share.image()` | `Promise<Blob>` — the picture of the active chart (with “Whole tab” — of every chart of the tab), PNG |
| `chart.share.wholeTab(on?)` | The “Whole tab” choice: `true`/`false`; with an argument sets it (it matters only in a tab of several charts) |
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

The chart repaints by itself when `class`, `data-theme` or `style` changes on `<html>`
and one of these variables (except `--fc-radius`) changed with it — a class the page
sets for its own reasons (an idle mark, a busy flag) does not repaint the charts;
call `chart.refreshTheme()` in other cases.

**A price scale set by hand stays.** Dragging or wheeling the price axis fixes its
range: new candles, a theme change, a narrower box, a reload of the same chart do not
fit it to the candles again. A double click on the axis or a scale button (“Auto”,
“Log”, “%”) fits it again.

**The view of a chart outlives the chart.** A tab of the terminal builds its charts
anew each time it is opened, and a browser may drop a hidden page and load it again.
The width of the candles, the place in the history and a price range set by hand are
written down when a chart goes (another tab, the page hidden or closed) and put back
on the next chart of the same symbol, interval, chart type, scale type and layout
(`chart-view.js`). The view is kept in memory and in the session storage of the
browser tab (key `<storageKey>-view`; none with a `storage` of your own or `null`),
not in the state: another device or a shared link opens with the default view. An
embedded chart keeps none.

## Drawing tools

The left toolbar, by group (the name is what a drawing is saved under in `state.draw`):

Groups in their order: lines, channels, pitchforks, Fibonacci, Gann, patterns, shapes,
annotations, forecast and measurement. A group without tools has no button; packs of
tools loaded on demand (`draw-packs.js`) fill the groups as they are added. Every row
of a group menu has a star: the favourite tools float in a bar over the charts (it can
be switched off), the star button of the toolbar lists the favourites and the tools used
last. The list button opens the drawings of the active chart's symbol — name, show,
lock, delete, a click goes to the drawing.

| Group | Tools |
|---|---|
| Lines | `segment` (trend line), `rayLine`, `straightLine`, `arrow`, `horizontalStraightLine`, `horizontalRayLine`, `horizontalSegment`, `verticalStraightLine`, `verticalRayLine`, `verticalSegment`, `priceLine`, `infoLine`, `trendAngle`, `crossLine`, `arrowMarker` (pack `trendtools`) |
| Channels | `parallelStraightLine`, `priceChannelLine` — drawn from the first point to the second; see below; `regressionTrend`, `flatChannel`, `disjointChannel` (pack `trendtools`, see below) |
| Pitchforks | `pitchfork`, `schiffPitchfork`, `modSchiffPitchfork`, `insidePitchfork`, `pitchfan` (pack `pitchforks`, see below) |
| Fibonacci | `fibonacciLine` (retracement), `fibExt` (extension), `fibChannel` (channel — see below) |
| Fibonacci, pack `fibtools` | `fibTimeZone`, `fibTrendTime`, `fibSpeedFan`, `fibSpeedArcs`, `fibCircles`, `fibSpiral`, `fibWedge` — see below |
| Gann, pack `gann` | `gannBox`, `gannSquare`, `gannSquareFixed`, `gannFan` — see below |
| Shapes | `rect`, `circle`, `triangle`, `brush` |
| Text | `note`, `simpleAnnotation` (label), `simpleTag` (price label); `noteCard`, `anchoredNote`, `anchoredText`, `callout`, `commentBubble`, `priceTag`, `priceNote`, `signpost`, `pinMark`, `tableNote`, `anchoredTable`, `flagMark`, `arrowMarkUp`, `arrowMarkDown`, `arrowMarkLeft`, `arrowMarkRight`, `iconMark`, `emojiMark` (pack `notes`) |
| Measure | `measure` (change in price and percent, bars), `longPosition`, `shortPosition`, `priceRange`, `dateRange`; `anchoredVwap`, `anchoredProfile`, `forecastLine`, `barsPattern`, `ghostFeed`, `sectorTool`, `datePriceRange` (pack `forecast`) |
| Waves and patterns | `elliottImpulse` (0-1-2-3-4-5), `elliottCorrection` (0-A-B-C), `elliottTriangle` (0-A-B-C-D-E), `abcdPattern`, `xabcdPattern`, `headShoulders`, `trianglePattern`, `threeDrives` |

**Parallel and price channel** (`features/channels.js`). The channel runs from its first
point to the second; the third point sets its width (the price channel has one more line
at the same distance on the other side). It is extended to the right by default — the
price moves to the right, and a channel is drawn to project where it may go — and not to
the left. Two buttons on the bar of a selected channel, “Extend left” and “Extend
right”, switch the sides; the choice is kept in the text of the drawing (`t`: `l=1` —
extended to the left, `r=0` — not to the right; no text — the default, so a channel
saved by an earlier version opens extended to the right only). An alert on a channel watches the
part that is drawn ([Alerts by a rule](#alerts-by-a-rule)). The module replaces the
engine's templates of these two tools under the same names; `features: { channels:
false }` brings back the engine's endless lines.

**Fibonacci channel** (`features/fibchannel.js`, tool `fibChannel`). Three clicks: the
first two put the base line (level 0), the third — the start of level 1, which sets the
width. Levels 0, 0.236, 0.382, 0.5, 0.618, 0.786 and 1 are copies of the base line moved
towards the third point in that share of the way, each signed “level (price)” at its left
end (the price is the one of the price axis there, so a log scale reads right), the bands
between them filled faintly — in the colors of the theme, or in the drawing's color once
the user picks one. Like the channels it ends where the base line ends and is extended to
the right by default; the same buttons “Extend left” / “Extend right” switch the sides,
kept in the text of the drawing (`l=1`, `r=0`). On a narrow pane (below 480 px) the labels
show the level only, on a small one (below 260 × 150 px — layouts of 6–16 charts) there
are no labels; labels closer than a line of text give way (0 and 1 first, then from the
middle out), with “Extend left” a label stands where its line comes into sight, and the
price is written with the separators of the terminal's language. An alert cannot follow it yet: the bell on its bar is dimmed and says so.
`features: { fibchannel: false }` removes the tool; saved Fibonacci channels stay in
the state.

**Lines, channels and pitchforks** (packs `trendtools` and `pitchforks`, loaded on demand;
geometry in `linegeo.js`, shared with alerts). *Info line* — a segment with a box next to its
end: the change in price and percent, bars and time between the points, the angle on screen.
*Trend angle* — a segment, a dashed horizontal from its first point, an arc and the angle in
degrees (on screen: it changes with the scale). *Cross line* — a horizontal and a vertical
line through one point. *Arrow marker* — a broad filled arrow from the first point to the
second. *Regression trend* — the least squares line of the closes of the bars between its two
points, a band of two standard deviations (over n, as the indicator `LRC` counts them) and
Pearson's R under it; it reads only the bars on the chart, so in bar replay it never counts the
future. *Flat top/bottom* — a slanted line and a horizontal one at the price of the third point;
*disjoint channel* — a line and a second one from the third point with the opposite slope. The
channels go on to the right by default (the sides — `s.l`, `s.r` of the settings). *Pitchforks*:
three points — the start of the move and the two ends of the reaction; the median runs from its
origin through the middle of P2–P3 (Andrews — from P1; Schiff — the time of P1 and the price
halfway to P2; modified Schiff — the middle of P1–P2; inside — from P1, its 0.5 tines start at the
middles of P1–P2 and P1–P3), the tines are parallel to it at the levels of the settings window
(shares of the half-width; 0.5 and 1 by default), the bands between them filled faintly. The
pitchfan — rays from P1 through P2, P3 and the points of the levels between them. On a narrow
pane the numbers are short, on a small one (below 260 × 150 px) there are none. Alerts: the info
line and the trend angle as a trend line, the cross line as a horizontal line, the two channels
and the pitchforks (between the outer tines) as a band; the arrow marker, the regression trend
and the pitchfan have a dimmed bell.
**Fibonacci and Gann packs** (`features/fibtools.js`, `features/gann.js`; they load on
demand — the tools stand on the toolbar from the start, their code comes with the first pick
or a saved drawing). Everything is computed in pixels of the price pane from the points of
the drawing; nothing reads the bars, so bar replay has nothing to hide. Round figures are
round on the screen: an arc of level k crosses the trend line at k of its length whatever
the zoom. The levels, their colors, “Reverse”, labels, fill, width and line kind are the
[settings of the drawing](#drawing-settings).

| Tool | Points | What is drawn |
|---|---|---|
| `fibTimeZone` | 2 | Vertical lines at x0 + k × (x1 − x0), k = 0, 1, 2, 3, 5, 8 … 89; Reverse — from the second point back |
| `fibTrendTime` | 3 | Vertical lines at x2 + k × (x1 − x0), k = 0, 0.382 … 4.236; Reverse — back in time from the third point |
| `fibSpeedFan` | 2 | Rays from the first point through (x1, y0 + k·dy) (price) and (x0 + k·dx, y1) (time), the grid of the box; Reverse — levels from the other side |
| `fibSpeedArcs` | 2 | Half circles around the first point (Reverse — the second) with radius k × the trend line, on the side of the other point |
| `fibCircles` | 2 | Circles around the middle of the trend line, radius k × half of it: level 1 goes through both points |
| `fibSpiral` | 2 | A golden spiral around the first point through the second, φ times wider every quarter turn, clockwise |
| `fibWedge` | 3 | Arcs of radius k × the distance from the apex to the second point, between the rays to the second and the third point |
| `gannBox` | 2 | Price and time levels 0, 0.25, 0.382, 0.5, 0.618, 0.75, 1 across the box, labels on its sides |
| `gannSquare` | 2 | 5 × 5 units: the grid, fans 8x1 … 1x8 from the first corner, quarter arcs N×M of radius √(N² + M²) units; the price range, bars and price per bar at the far corner |
| `gannSquareFixed` | 2 | The same square that keeps the price per bar it got when drawn (square on the screen then, kept in its text as `pb=…`); a restored drawing gets the bar numbers of its points from their times on the first drag |
| `gannFan` | 2 | Rays 1x8 … 8x1 (price × time) from the first point; the second point is the end of 1x1. Its levels are the angles as price per time (0.5 = 1x2); Reverse mirrors the fan across the horizontal through the first point |

All of them carry a dimmed alert bell: there is no single line to cross. `features:
{ fibtools: false }` / `{ gann: false }` removes the tools; saved drawings stay in the state.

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

### Drawing settings

Every drawing has, besides its color, settings of its own: the bar of a selected
drawing has the color (seven and any other), the width and kind of line, the settings
window, a lock of this drawing, duplicate, “More” and the buttons of its module; a right
click on a drawing — or a long press with a finger — opens the same menu as “More”:
settings, edit text, color…, line… (width 1–4 px and solid, dashed or dotted), lock or
unlock (a locked drawing does not move under a mouse or a finger, but is selected,
restyled and deleted as any other), duplicate (a copy a little aside, with the same look,
not locked even when the original is), copy (Ctrl+C), paste
(Ctrl+V — on another tab and another symbol too; on the same symbol the copy moves a
little aside), the buttons of its module (`ctx.tools.action`, the same `onClick`), hide, bring to front, send to back, the list of drawings, remove all of
this kind, delete. The window has four pages: **Style** (color, width, line, fill and its
opacity, sides, levels with their values, colors and visibility, reverse, labels),
**Text** (a text on a line, channel or shape and its place; size, bold, italic, frame
and background of a text tool), **Coordinates** (every point as a price and a date and
time) and **Visibility** (the interval groups the drawing shows on — seconds, minutes,
hours, days, weeks, months — and “hide this drawing”). “Save as default” makes the look
the one new drawings of the tool start with (`state.dt`). Everything changed in the window
is one step of undo.

A saved drawing is `{ n, p, t?, c?, lock?, s? }`; `s` holds only what differs from the
tool's look (`calc.normDrawStyle`):

| Field | Meaning |
|---|---|
| `w` | line width 2–4 px (1 is not stored) |
| `d` | `1` dashed, `2` dotted |
| `f`, `a` | fill color `#rrggbb`, its opacity 0–100 |
| `bg` | `0` no fill, `1` a fill on a tool without one by default (between Fibonacci levels) |
| `l`, `r` | `1`/`0` — goes on to the left / right edge (trend line, ray, extended line, Fibonacci; the rectangle — not by default, `rectCorners` in `draw-style.js`) |
| `tx`, `ta`, `tb` | text on the drawing; along: `l`, `c`, `r`; side: `t`, `m`, `b` |
| `ts`, `bo`, `it`, `fr` | text size 10–28, bold, italic, frame |
| `lv` | levels `[[value, color or '', 1 shown / 0 hidden]]`, up to 24 |
| `rv`, `lb` | `1` — levels counted from the other end; `0` — no labels |
| `iv` | mask of the interval groups it shows on (`calc.DRAW_IV`); absent — all |
| `h`, `z` | `1` hidden; layer −9 … 9 |

A point is `[timestamp, price]`, or `[null, null, x, y]` for a tool tied to the screen
(x, y — shares 0…1 of the price pane). `calc.normDrawing` keeps the drawing of a tool
the terminal does not know by the same rules, and drops one whose `s` is bigger than
4 KB of JSON. Fibonacci retracement and extension take their levels from `s.lv`: the
default lists (`FIB_LEVELS`, `FIB_EXT_LEVELS` in `draw-style.js`) hold the seven levels
the tools always showed, switched on, and the usual others (1.272, 1.618, 2, 2.618,
3.618, 4.236), switched off.

## Indicators

107 built-in indicators in five sections (`calc.INDICATOR_GROUPS` — the names
below are the ids kept in the chart state):

| Section | Indicators |
|---|---|
| Trend | `MA`, `EMA`, `SMA`, `WMA`, `HMA`, `VWMA`, `DEMA`, `TEMA`, `SMMA`, `KAMA`, `ALMA`, `ZLEMA`, `T3`, `MCGINLEY`, `LINREG` (regression curve), `LRC` (regression channel), `RIBBON`, `MACROSS`, `BBI`, `VWAP`, `VWAPB` (VWAP with bands by session, week, month, quarter or year), `AVWAP` (anchored VWAP), `AVP`, `ICHIMOKU`, `SUPERTREND`, `SAR`, `CHANDELIER`, `ALLIGATOR`, `DMI` (ADX), `AROON`, `VORTEX`, `CHOP`, `DMA` |
| Oscillators | `RSI`, `MACD`, `STOCH`, `STOCHRSI`, `KDJ`, `CCI`, `WR`, `MTM`, `ROC`, `TRIX`, `AO`, `AC`, `PPO`, `TSI`, `UO`, `CMO`, `CRSI`, `HARSI` (Heikin Ashi candles of RSI around zero), `STC`, `FISHER`, `RVGI`, `KST`, `COPPOCK`, `DPO`, `ELDERRAY`, `BOP`, `SQUEEZE`, `BIAS`, `BRAR`, `CR`, `PSY` |
| Volume | `VOL`, `OBV`, `MFI`, `CMF`, `ADL`, `CHO`, `FORCE`, `KVO`, `VOSC`, `RVOL`, `NVI`, `PVI`, `VR`, `EMV`, `PVT` |
| Volatility | `BOLL`, `KC` (Keltner), `DC` (Donchian), `ENV` (Envelopes), `NWE` (Nadaraya-Watson envelope, causal: no repainting), `ATR`, `ATRBANDS`, `NATR`, `PCTB` (%B), `BBW`, `STDDEV`, `HV`, `RVI`, `CHV`, `MASS`, `UI` |
| Levels | `PIVOT` (classic, Fibonacci, Camarilla, Woodie), `PREVHLC` (previous day, week or month), `ATRPROB` (levels k × ATR from the previous close or the open of a period, with the share of past periods that reached each), `WEEK52`, `AUTOFIB`, `ZIGZAG`, `FRACTALS`, `SESSIONS` |

Where they come from: 27 are the engine's own (`calc.ENGINE_INDICATORS`), 18 are in
`calc.js` (`calc.EXTRA_INDICATORS`) and are there from the first frame, 62 are in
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
`ATRPROB`, `WEEK52`, `AUTOFIB`) do not stretch the price scale: they are painted by the pack, and
their values are shown in the legend. Their colors are set by the indicator (`ATRPROB` —
by its “Colors” parameter), not in the settings window of the lines.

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
for the candles to come (`ICHIMOKU`, `ALLIGATOR`, the levels of the current period of
`ATRPROB`), `rows.note` — why there is nothing to show (`'history'`: `WEEK52` needs a
year of candles, `AVWAP` — the candle of its start date, `ATRPROB` — n whole periods
before the current one), `rows.tags` — texts of level lines by the period number
`seq` of a row (`ATRPROB`: `"+50% · 41%"` — the level in ATRs and the share of past
periods that reached it).

### Indicators on a chart

An indicator on a chart is an item of `cell.inds` in the state: `{ n, p, main }` — its
name, its parameters and whether it is over the price — and, only when the user set them:

| Field | |
|---|---|
| `h: 1` | Hidden: it stays on the chart and in its legend (the eye shows it again), but it is neither calculated nor drawn; its own pane shrinks to the row of the legend |
| `s: { l?, v?, z?, ma? }` | Its look. `l` — `{ <figure key>: { c?, w?, k?, d? } }`: the color (`'#rrggbb'`), the width of a line (2–4 px; 1 is the default and is not kept), the kind (`k: 1` — dots, `k: 2` — columns from zero, only in a pane of its own) and the dash (`d: 1` — dashed, `d: 2` — dotted) of one line of the indicator. `v: 0` — no label of its values on the price scale. `z` — the levels and zones of an oscillator (module `osc-levels`): `u`, `m`, `d` — the upper, middle and lower level (`m: null` — no middle line), `cu`, `cd`, `cb` — the colors of the zone above, the zone below and the band between, `f: 0` — no fills, `b: 0` — no band, `a` — the length of the moving average of RSI (0 or none — off), `ac` — its color. `ma: 0` — an indicator whose parameters are only the lengths of its moving averages (`VOL`) is drawn without them: the engine gets no lengths, `p` stays, so the averages come back as they were (a checkbox “Moving averages” in the settings window of `VOL`, module `volume`) |

A chart may have `fold: 1` — the legends of the indicators over the price folded into
one row “Indicators (N)”. Everything is optional and checked by the normalizer
(`calc.normIndEntry`, `normIndLook`): a state saved before these fields existed is read
as it is, and a saved chart, a template or a shared link with them opens the same in a
build that does not know them (the indicator is there, the look is the default one).
The name and the parameters never change for the look — the alerts, templates and links
that stand on them keep working. A template keeps the look of its indicators but not
whether they are hidden.

**The legend of an indicator.** Its buttons stand right after the name and the
parameters, so they do not move while the values change: the settings (three sliders),
the eye, the icons modules add (`ctx.indicators.legendButton`, the bell of alerts; on a
phone or a tablet — the «unfold the pane» of the maximize module, «back» on the unfolded
one) and the cross. A hidden indicator's own pane is one legend row with no ticks and no
decimals, so it never widens the price axis. The first legend over the price has an arrow that folds the legends of the
price pane into one row and unfolds them again. The first legend of a chart with two
indicators or more (over the price, or the first pane without any there) has two eyes
before its name: they hide every indicator of the chart at once (each gets `h: 1`) and,
when all are hidden, show them all again. The Indicators dialog has the same as “Hide
all” / “Show all” in the heading of “On this chart”, next to the switch of the values on
the price scale (event `indicators:on`).

**The settings window of an indicator** (the settings button in its legend, “Style and
settings” in the Indicators dialog): its parameters (the same fields as in the dialog),
a row per line — color, kind (line, dots, columns), width and dash — “Show on the
chart”, and what modules add (the `values` module: the label on the price scale for
this indicator and for all of them). Changes are seen at once; a color dragged across
the picker is stored when it is let go. For an indicator of a module the look goes over
its own figures (a script of “My indicators” — over the lines of its `plot()`, and its
`input()` parameters are the fields), and “More settings…” opens the module's own window
(at a script it is “Code” — the editor). The window
is `ui.openWindow` ([FEATURES.md](FEATURES.md#interface)): it does not close on a click
outside, it is moved by its header and resized by its corner, and its place is kept in
the state (`opts.wins[key]` — `[left, top, width, height]` in shares of the terminal).
The code of the window comes on demand (`ind-ui.js`).

**Values on the price scale** (module `values`): a label with the last value of every
line of an indicator on the price scale of its pane, in the color of the line. They
step aside from each other and from the label of the price; a label with no room is left
out; a small chart (narrower than 420 px or lower than 150 px, a pane lower than 56 px)
has none. Switches: for one indicator (`s.v`) and for all (`state.x.values = { off: 1 }`),
both in the settings window, the one for all also in the Indicators dialog (“Values on the
price scale”, heading of “On this chart”); `chart.values.shown()` and `chart.values.show(on)`.

**Levels and zones of oscillators** (module `osc-levels`): RSI (70 / 50 / 30), Stochastic
and MFI (80 / 50 / 20), Williams %R (−20 / −50 / −80) and CCI (+100 / 0 / −100) get dashed
lines at their levels, a light band between the upper and the lower one and a fill between
the main line (the first one: RSI1 of a three-length RSI) and the level only where the line
is beyond it — above in the up color (overbought), below in the down color (oversold).
RSI, Stochastic, MFI and %R scale to the visible line but always keep their levels inside,
within 0–100 (−100–0): 0 and 100 show only when the line gets there, a small chart shows the
whole 0–100; the axis is labelled at the levels, with room for half a label and 3 px above and below so a
level at the edge keeps its label (1 px on a small chart); two decimals. RSI may
show a simple moving average of its line (off by default, 14). A new RSI or Williams %R from
the Indicators dialog is one line of 14 (`calc.NEW_PARAMS`), not the engine's three lengths; an
item with `p: []` still means the engine's defaults, so saved charts open as they were. The levels, the colors, the
fills, the band and the average are rows of the settings window (`s.z`); a small chart (the
price pane narrower than 240 or lower than 100 px, an indicator pane lower than 48 px) keeps
the levels without fills. The zones are painted by the `draw` of the engine indicator,
before its lines; the shapes are a pure function (`zonePolygons`).

**A double click on a pane** (module `maximize`) unfolds it: a pane of an indicator over
the whole chart, the price pane over the panes of indicators; in a layout of several
charts the chart takes the whole layout (from its price pane — with its indicators).
The same again folds it back. The double click stays with the drawing tools (a polyline
ends with it), a selected drawing, the buttons of a legend, a line of a module (an alert)
and the price axis. It is a view of the moment: not kept in the state, gone with another
tab, layout or a change of indicators. `chart.maximize.state()`, `.open(cellIndex,
paneId)`, `.close()`.

**A click on a line of an indicator** (module `pick`) picks the indicator: small marks
along its lines and a little menu next to the pointer — “Settings” (the settings window
above), “Hide” (as the eye), “Remove” (as the cross); a double click on the line opens
the settings window at once (and does not unfold the pane). A mouse picks a line within
6 px, a finger within 14; a column of a histogram is picked inside it, a dot near it.
It works over the price and in a pane of the indicator's own, and with the legends
folded. The click belongs to a drawing tool in work, a drawing under the pointer (the
drawing wins), a button of a legend, a line of a module (an alert) and the axes first.
Esc lets the line go, Delete removes the indicator. Not kept in the state.
`chart.pick.state()` → `{ ref, name }` or `null`, `.at(cellIndex, x, y, touch)` — the item
of `cell.st.inds` whose line is at that point, `.clear()`.

**Indicators of a module in the settings window.** An indicator registered with
`fields(cell, entry, box, refresh)` shows the fields this function builds — in the
settings window and in the “On this chart” rows of the Indicators dialog — and its
`settings` window opens from a button in the foot of the settings window named by
`settingsTitle`. The scripts of “My indicators” show their `input()` parameters there and
the button “Code” opens the editor; the gear of their legend opens the same window.

**The whole browser window.** Besides “Full screen” (the Fullscreen API) the top bar has
“Fill the browser window”: the terminal over the whole page of the tab — the browser's
own tabs and address bar stay, the page under it does not scroll; Esc (when no drawing
tool and no window takes it) or the same button leaves it. Not on an embedded chart.
“Hide drawings and indicators” on the left toolbar (after “Hide drawings”) hides the
drawings and every indicator of the charts of the tab at once; the second press brings
back what was hidden before the first (the drawings and each indicator as they were).

**The wheel over the price scale** works the way traders expect: turned down it squeezes
the candles (the price range gets wider), up — stretches them; a touchpad pinch the same way
(`wheel.js`). The engine alone does the opposite there; over the candles its wheel is the usual
one (down — zoom out) and is left as it is.

**Touch.** A finger moves the border between two panes from a strip of 14 px on each side
(`TOUCH_RULES.grab`, `touchPanes` in `touch.js`; the engine's own strip is 7 px — fine for
a mouse); the press goes to the engine's separator, so the limits of the heights are the
engine's. A free window ([ui.openWindow](FEATURES.md#interface)) has a corner a finger can
take on a touch screen, and the edge of a pinned window is 24 px wide there.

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
ready-made examples (their titles, inputs, lines and alert texts in the user's language) and the editor: line numbers, a check as you type, errors with
their line and column in the user's language (by the error codes of the engine), a
cheat sheet with every series and function. "Apply to chart" saves the script and adds
it to the active chart. The editor is a window (`ui.openWindow`), not a popup: a click on
the chart does not close it, so the chart stays in sight and in use while the script is
edited; it is moved by its header and resized by its corner, and its place and size are
kept in the state (`opts.wins.scripts`). The pin in its header (“Pin to the right”) makes it
a column to the right of the charts: they narrow and stay in use, the left edge of the
column changes its width, and the editor opens pinned next time (`opts.dock`, the option
`dock` of `ui.openWindow`). “Expand” in its header puts it over the whole browser window
(the terminal goes there too, as “Fill the browser window” does), the same button brings
its size back; “Open in a separate window” moves it into a small window of the browser —
to keep the code on a second monitor: it is the same editor, “Save” and “Apply to chart”
work on the chart of this page, closing that window closes the editor, and “Back to the
terminal” brings it back (options `expand` and `popout` of `ui.openWindow`; neither on a
phone, no separate window on a touch screen). On a phone the window takes the whole screen and
follows the on-screen keyboard.

A saved script is an ordinary indicator of the terminal: its engine name is
`FCS_<script id>`, its parameters are the values of the script's `input()` calls. So
it sits in `cell.st.inds` next to the built-in ones, is restored after a reload, copied
with the chart and removed with the cross in its legend; the settings button in the
legend opens the settings window of the indicator — the colors, widths and kinds of the
lines of its `plot()` and `hist()` over the script's own ([Indicators on a
chart](#indicators-on-a-chart)) and the fields of the script's `input()` parameters —
and its button "Code" opens the script in the editor. `plot()` is a line, `hist()` — columns from zero, `hline()` —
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

## Paper trading

The `paper` module trades on a practice account with no real money. The account and
the filling of the orders live with the host (`providers.paper`): the module shows,
asks and draws, and never decides by itself that an order is filled — so an order
works with the page closed too, if the host fills it on its server.

- **On the chart** — “Buy” and “Sell” at the top of a chart (not on a small chart of a
  big layout, not in an embedded chart) open the order
  ticket: at market, limit or stop, the quantity, an optional stop loss and take
  profit. The chart menu (right click, long press) puts a limit or a stop order at the
  price under the pointer. Open orders, the position (its average price and result),
  its stop loss and take profit are lines on the chart; an order and a stop or target
  line can be dragged — the host gets the new price. The fills of the symbol are
  arrows: up under the candle for a buy, down above it for a sell. “Hide Buy and Sell
  buttons” in the chart menu takes the two buttons off every chart (orders from the menu
  and the panel keep working); “Show Buy and Sell buttons” there brings them back.
- **In a panel under the charts** — the equity and the return in its header;
  “Positions” (the result, a stop loss and take profit, “Close” at market),
  “Orders” (“Cancel”), “History” (the fills, the commission, the result of a closing
  fill) and “Statistics” (equity, return, cash, money in positions, closed trades,
  winning trades, profit factor, maximum drawdown, the best and the worst trade,
  commission paid). The gear starts the account again or changes the commission.
- **Under the panel** — the rules of filling as the host states them and the line that
  the account is a practice one, not investment advice.

**Trading on history.** During a bar replay the host's account steps aside, and the
same buttons, lines and panel work with a separate account “on history” that the
module keeps by itself — the host gets no order from it and sends no message about it.
The user opens it once (currency, starting amount, commission); it lives in the
module's slice of the state (`state.x.paper.hist`: `{ ccy, start, fee, cash, res }`,
the results of up to 20 sessions), so it is saved wherever the state is. A session is
one replay: the browser fills its orders on the candles the replay has shown
(`src/paper-sim.js`), with the rules of the strategy tester — an order placed at the
replay moment is filled only by a candle that opens at that moment or later and is
complete; at market — at that candle's open; a limit and a stop — at their price, after
a gap at the open; a stop loss and a take profit in one candle — the stop; no partial
fills, no leverage, no shorts where the host says `short: false`, symbols of the
account's currency only. A symbol on several charts is read on its shortest interval. A
step back drops every order, change and fill made after the new moment. Leaving the
replay ends the session: open positions are valued at the last shown close, the result
goes to the list and the account keeps that money. The panel's last view is “Session
result” with the past sessions under it; the line under the panel says that trading on
history does not promise the same result in the future. The host's provider is asked
only `get(ref, null)` — for `me`, `rules` and `symbol` (with `ccy`); a past close is never
sent to it as a price.

```js
const chart = await createFireChart(el, {
  datafeed,
  providers: {
    paper: {
      get: (ref, last) => fetch(`/my-api/paper?ref=${ref}`).then((r) => r.json()),
      setup: ({ ccy, start, fee }) => post('/my-api/paper/account', { ccy, start, fee }),
      fee: (fee) => post('/my-api/paper/fee', { fee }),
      place: (order) => post('/my-api/paper/order', order),          // { ref, side, type, qty, price?, tp?, sl?, last }
      update: (id, patch) => post('/my-api/paper/order/update', { id, ...patch }),
      cancel: (id) => post('/my-api/paper/order/cancel', { id }),
      brackets: (ref, { tp, sl }) => post('/my-api/paper/position', { ref, tp, sl }),
      close: (ref, last) => post('/my-api/paper/position/close', { ref, last }),
      subscribe: (fn) => myServer.onFill(fn),                          // optional: refresh at once after a fill
    },
  },
});
await chart.paper.open();
```

`get` answers `{ me, rules, symbol, account, positions, orders, fills, marks, trades,
stats, login? }`: `me` — whether the user is signed in (`login` — where to sign in),
`symbol` — `{ supported, short, frac, delay, text? }` of the symbol asked for,
`account` — `{ ccy, start, cash, equity, invested, profit, percent, fee }` or `null`
before the account is opened, `positions` — `[{ ref, label, qty, avg, last, pnl,
percent, tp, sl, delay, digits }]` (a short position has a negative `qty`), `orders`
— `[{ id, ref, label, side, type, qty, price, tp, sl, created }]`, `fills` — the
latest fills of the account, `marks` — the fills of the asked symbol for the arrows
(`{ side, qty, price, at }`), `stats` — the figures of the closed trades (`trades`,
`winRate`, `profitFactor`, `maxDrawdownPercent`, `best`, `worst`, `fees`). A refusal
is a rejected promise with an error whose `text` is shown as is. `last` is the close of
the last candle on the chart, for a host that has no live prices of its own (a test
server). Without the provider the button says the account is not available.

The module loads on demand: on a click on its button (“Paper trading”, top bar
priority 35), on a call of its methods, or at once for a user who has opened the
account before.

| Control object | |
|---|---|
| `chart.paper.open()` / `close()` | Open or close the panel |
| `chart.paper.refresh()` | Read the account again and redraw |
| `chart.paper.snapshot()` | The last answer of `get` |

State: `state.x.paper = { on, open, view, btns? }` — whether the user has opened the
account panel, whether it is open and on which tab; `btns: false` — “Buy” and “Sell” are
hidden from the charts (absent — shown). The account itself is never in the state
and never in a shared chart.

## Order book (`providers.orderbook`)

The `orderbook` module shows the order book of the active chart's symbol in a panel at the
right of the charts (the “Order book” button). The terminal has no book of its own: it
comes from your source, so the button is there only with the provider.

```js
createFireChart(el, {
  providers: {
    // ref — the symbol of the active chart; depth — levels per side wanted (50)
    orderbook: async ({ ref, depth }) => ({
      bids: [[51750.88, 0.24783], [51750.5, 1.2]],   // best (highest) first
      asks: [[51750.89, 0.23628], [51751.2, 0.5]],   // best (lowest) first
      at: Date.now(),          // when the exchange gave the book, ms
      source: 'binance',       // who gave it
      title: 'Binance',        // the name under the panel: “Order book data from Binance”
      unit: 'coin',            // 'coin' | 'lot' | 'contract' — the head of the amount column
      every: 1500,             // ask again after this long, ms (1 000–60 000)
    }),
    // or { none: true, reason } — no book now; null — the symbol has none
  },
});
```

`reason` picks the line the panel shows instead of the book: `'none'` — no order book for
this symbol (it is not asked again until the symbol changes), `'login'` — available after
sign-in (with a link to `options.loginUrl` when it is set), `'closed'` — the exchange is
closed, `'empty'` — no orders right now, `'busy'`, `'paused'`, `'error'` — the book will be
asked again after `every` (5 s by default). A rejected promise is an error too.

The panel asks only while it is open, the page is visible and no [bar replay](#bar-replay)
holds the charts in the past (a live book under candles of the past would show the
future: the panel says it is hidden instead). It asks at once on a new symbol, another
chart or another tab. Up to 50 levels a side are shown, asks above the middle row and bids
below it; a level whose amount is at least three times the median of the book (of at least
six levels) is marked as a large order. The panel keeps the scroll by the middle row and
does not move while the user scrolls it. On a screen narrower than 1 100 px the panel
covers the charts, so it is not reopened by itself there.

| Control object | |
|---|---|
| `chart.orderbook.open()` / `close()` | Open or close the panel |
| `chart.orderbook.shown()` | Whether it is open (a promise until the module is loaded) |

State: `state.x.orderbook = { open: true }` while the panel is open. The book itself is
never stored and never shared.
Pure helpers: `normBook(answer)`, `bookView(book)` (rows with the width of their bar, the
mid price, the spread), `qtyText(v)`, `priceDigits(rows)` — `features/orderbook.js`.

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
