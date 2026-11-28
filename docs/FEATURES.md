# Fire Charts: writing a feature module

Everything beyond the core shell — a new button, a panel, a drawing tool, an
indicator, a data overlay — is a **feature module**: one file in `src/features/`
that the terminal picks up from a one-line list. A module never edits
`fire-charts.js`, `calc.js`, `i18n.js` or `fire-charts.css`; it gets a context object
(`ctx`) and hooks in through events, filters, slots and registries. The same format
works for a host page's own plugins (`options.plugins`).

Built-in examples to read first: `features/csv.js` (a toolbar button that uses the
loaded bars), `features/ranges.js` (controls in the bottom bar and an event),
`features/snapshot.js` (a button, options, a public method and an event other modules
draw in), `features/share.js` (a menu, a host provider, a filter of its own, reuse of
another module's exports), `features/replay.js` (data filters, keys, pointer
events on a chart, a public API and a question other modules can ask),
`features/watchlist.js` (a side panel with saved state, a host data provider,
keyboard and a public API), `features/profile.js` (an indicator that draws on the
canvas itself and has a settings window of its own, plus a drawing tool),
`features/levels.js` (data from a host provider, a menu, labels at the price axis),
`features/alerts.js` (a host provider with a fallback of its own, lines that are not
the user's drawings, the chart menu, a part of its own fetched on demand, a button on
the bar of a drawing and in the legend of an indicator), `features/scripts.js` (a dialog, indicators
registered at run time, texts in the state), `features/tester.js` (a panel under the
charts, a layer drawn on the price pane, history loaded with `ctx.fetchBars`, questions
to another module), `features/templates.js` (a window, a list
in the state, an entry added to a built-in dialog), `features/layouts.js` (layouts,
per-chart state, the `poll` filter, engine actions). A complete plugin with state, a
panel, an overlay and a public method:
`examples/plugin.html`.

## The smallest module

```js
// src/features/barcount.js
import strings from './barcount.i18n.js';

export default {
  name: 'barcount',                       // = file name; also the key of the module's state
  strings,                                // translations of the T('…') phrases below
  css: '.fc-barcount { padding: 0 6px; color: var(--fc-muted); white-space: nowrap; }',
  setup(ctx) {
    const { T, ui } = ctx;
    const out = ui.add('bottom-right', ui.el('span', 'fc-barcount'));
    const show = () => (out.textContent = `${T('Bars loaded')}: ${ctx.active()?.raw.length ?? 0}`);
    for (const event of ['cell:data', 'cell:active', 'tab:change']) ctx.on(event, show);
  },
};
```

```js
// src/features/barcount.i18n.js — the English phrase is the key
export default {
  ru: { 'Bars loaded': 'Загружено свечей' },
  es: { 'Bars loaded': 'Velas cargadas' },
  fr: { 'Bars loaded': 'Bougies chargées' },
};
```

```js
// src/features/index.js — one line, anywhere in the list
export { default as barcount } from './barcount.js';
```

That is the whole hookup. Rules that keep modules independent:

- **Two files per module**: `features/<name>.js` and, if it has phrases of its own,
  `features/<name>.i18n.js`. `<name>` is lower-case letters, digits and dashes and
  equals the `name` field.
- **No work at import time.** The file is imported in Node tests: touch `document`,
  the engine or `ctx` only inside `setup(ctx)`. Pure helpers may be exported by name
  next to the default export and tested directly.
- **Every visible phrase goes through `T('English phrase')`** with a literal string,
  and has `ru`, `es`, `fr` translations in the module's `.i18n.js`. A phrase the core
  already translates (`Delete`, `Close`, `Remove`…) needs no entry. Non-English text
  lives only in `i18n.js` and `features/*.i18n.js`; comments are in English.
- **Styles come with the module** as the `css` string; classes start with `fc-<name>`,
  colors are the `--fc-*` variables (`--fc-bg`, `--fc-text`, `--fc-muted`, `--fc-line`,
  `--fc-accent`, `--fc-up`, `--fc-down`, `--fc-radius`) so every host theme works. An
  element with `display` set in CSS needs its own `[hidden] { display: none }` rule.
- **Nothing site-specific**: no backend addresses, no host page classes. Data the
  module cannot compute itself comes from the host through a provider (below).

## The module object

| Field | | |
|---|---|---|
| `name` | string, required | Unique id, `[a-z][a-z0-9-]{1,23}` |
| `setup(ctx)` | function | Called once per terminal, after the shell is built and before the first chart. May be `async`; an error is reported and the terminal goes on without the module |
| `order` | number, default `500` | Modules are set up in this order (then by name); it is also the order of their buttons in a slot. Built-in: `ranges` 100, `layouts` 300, `replay` 300, `scripts` 310, `templates` 320, `tester` 330, `share` 780, `watchlist` 790, `snapshot` 800, `csv` 810 |
| `strings` | `{ ru: {…}, es: {…}, fr: {…} }` | Translations, English phrase → text |
| `css` | string | Injected once per page as `<style id="fc-css-<name>">` |
| `state` | `{ norm?, cell?, max? }` | Normalizers of the module's persistent data and, for a module that stores texts, a bigger size cap, see [State](#state) |
| `layouts` | `{ key: charts }` | Extra chart layouts (up to 16 charts), see [Layouts](#layouts) |
| `tools` | `string[]` | Names of the drawing tools the module adds with `ctx.tools.add`, see [Drawing tools](#drawing-tools). A host counts the tools of a build from this list without starting a browser |

## What is on `ctx`

Environment

| | |
|---|---|
| `ctx.K` | The KLineChart namespace (`registerOverlay`, `registerIndicator`, `registerFigure`, `utils`…) |
| `ctx.C` | `calc.js`: `toCsv`, `isDaily`, `heikinAshi`, `series` (sma, ema, rma, wma, highest, lowest, stdev, trueRange, rsi), `okRef`, `INTERVALS`, `RANGES`, `LIMITS`, `newId`… |
| `ctx.root` | The terminal's container element |
| `ctx.opts` | The options given to `createFireChart` |
| `ctx.lang`, `ctx.L` | Language code and the merged locale: `L.tf`, `L.tfShort`, `L.range`, `L.ind`, `L.loc` |
| `ctx.T(phrase)` | Translator of this module: host overrides → the module's `strings` → core strings → the phrase |
| `ctx.VERSION` | Library version |
| `ctx.name` | The module's name |
| `ctx.config` | The module's options from the host: `createFireChart(el, { features: { <name>: { … } } })`, `{}` by default |
| `ctx.provider(name)` | Host data source `options.providers[name]`, or `null` — see [Host data](#host-data-and-host-events) |

State and charts

| | |
|---|---|
| `ctx.state` | The current state object (tabs, drawings, options). It is **replaced** when the remote copy is loaded — read it when needed, do not keep a reference |
| `ctx.save()` | Store the state (locally and through `sync`) after you changed it |
| `ctx.store` | The module's own slice of the state, see [State](#state) |
| `ctx.signedIn()` | Whether `sync.load()` reported a signed-in user |
| `ctx.storageKey` | The `localStorage` key of the state when the terminal keeps it in the browser itself (the default storage), `null` when the host gave a `storage` of its own (a shared chart, a host's backend). A module that keeps bigger data in the browser by itself (IndexedDB — the texts of "My indicators") names it after this key, and keeps nothing there when it is `null` |
| `ctx.normCell(raw)` | A clean state of one chart from any data (a template, a shared chart, a file): unknown fields dropped, sizes capped, the slices of feature modules (`cell.x`) passed through their normalizers. `null` when there is no valid symbol. Use it before you put a chart you did not create yourself into `ctx.tab().cells` or `ctx.state.tabs` |
| `ctx.tab()` | State of the current tab: `{ id, layout, cells, on, name? }` |
| `ctx.cells()` | Live charts of the current tab (the array is rebuilt on every `tab:change`) |
| `ctx.active()` | The active chart (cell) |
| `ctx.activate(i)` | Make chart number `i` of the tab active |
| `ctx.setSymbol(cell, ref)` | Open another symbol in a chart |
| `ctx.setInterval(cell, tf)` | Switch the interval of a chart: a ready-made one (`'1h'`) or a custom one (`'45min'`, `'3h'`, `'2d'`, `'30s'` — see [Intervals and chart kinds](#intervals-and-chart-kinds)). An id the terminal does not understand is ignored; an interval the symbol cannot show gives way to its default one when the chart loads |
| `ctx.setType(cell, type)` | Switch the chart kind — one of `ctx.C.CHART_TYPES`. The code of the kinds the engine does not draw is loaded first, so the call is asynchronous |
| `ctx.intervals` | `intervals.js` and the names of the intervals: `.parseTf(id)`, `.okTf(id)`, `.tfMs(id)`, `.tfDaily(id)`, `.planOf(id, symbol.tfs)` (how the interval is got: asked as is, merged from a base interval, or `null`), `.tfBarEnd(timestamp, id)`, `.short(id)` and `.title(id)` — the texts of its button and of its menu entry |
| `ctx.openSymbol(ref)` | Open a symbol in its own tab, or focus the tab that has it |
| `ctx.reload(cell)` | Load the chart again — the way to apply a changed filter |
| `ctx.rebuild()` | Redraw the tab strip and rebuild the charts after you changed tabs or cells in the state |
| `ctx.setLayout(key)` | Switch the current tab to a layout |
| `ctx.setTool(name \| null)` | Start a drawing tool on the active chart, or drop the current one |
| `ctx.applyLook(cell)` | Re-apply chart type, scale and theme |
| `ctx.applyIndicators(cell)` | Re-create the indicators of `cell.st.inds` (after you changed that list) |
| `ctx.refreshDrawings(cell?)` | Ask the `drawing:show` filter again for every drawing of the chart (of all charts without an argument) — call it when your answer changes |

Data

| | |
|---|---|
| `ctx.symbolInfo(ref)` | `Promise<SymbolInfo \| null>` — cached `datafeed.resolveSymbol`. A symbol the datafeed does not know (it resolved to nothing) is remembered for an hour and not asked again; a call that threw is not remembered |
| `ctx.symbolMissing(ref)` | `true` when the datafeed has said there is no such symbol — tell “no data” (mark the row, the line) from “could not load” (worth another try) |
| `ctx.fetchBars(ref, tf, { before, limit })` | `Promise<{ symbol, bars, more, pending }>` — bars of any symbol straight from the datafeed, not tied to a chart and not filtered. Equal calls that are on the way at the same moment are one call to the datafeed (a comparison line and a script that read the same symbol refresh on the same beat); every caller gets its own copy of the bars |
| `ctx.pushBar(cell, bar)` | Give the chart one more bar: a newer one is appended, a bar with the time of the last one replaces it. Returns `false` before the first chunk is on the chart or for an older bar |

Hooks and registries

| | |
|---|---|
| `ctx.on(event, fn)` | Subscribe; returns the unsubscribe function. [Events](#events) |
| `ctx.emit(event, …args)` | Fire your own event — name it `<name>:<what>`; the host hears it through `chart.on` |
| `ctx.filter(name, fn)` | Take part in data loading. [Filters](#filters-changing-what-a-chart-loads) |
| `ctx.pipe(name, value, …args)` | Run a filter chain of your own (`<name>:<what>`) so that other modules can adjust your result |
| `ctx.expose(methods)` | Add methods to the control object the host gets. [Public API](#public-api) |
| `ctx.indicators` | `.register(def)`, `.title(name)`, `.defaults(name)`, `.has(name)` — whether the terminal knows an indicator with this name (a built-in one counts even while its pack is still on the way), `.ready()` — a promise of the moment all built-in indicators are registered with the engine, `.legendButton({ id, path, onClick })` — an icon in the legend of every indicator. [Indicators](#indicators) |
| `ctx.tools` | `.add(group, { name, title, icon, text, actions })`, `.action(names, { title, icon, on, onClick })` — a button on the bar of a selected drawing of tools that exist already, `.list()` → `[{ group, name, title }]` of every tool on the toolbar. [Drawing tools](#drawing-tools) |
| `ctx.layouts` | `.add(key, { title, icon })`. [Layouts](#layouts) |
| `ctx.ui` | Elements, buttons, popups, slots, the side panel. [Interface](#interface) |
| `ctx.labels` | `.place(cell, items, options)`, `.clear(cell)` — a board shared by all modules for the labels they pin to the price axis. [Labels at the price axis](#labels-at-the-price-axis) |
| `ctx.theme` | `.color(cssVar, fallback)` → computed color, `.alpha(color, a)`, `.rgba(hex, a)`, `.bg()` (chart background), `.styles(type, multi)` (engine styles of the theme), `.font`, `.lineColors` |

### A cell

`ctx.cells()` and most events give you a cell — one live chart:

| | |
|---|---|
| `cell.i` | Its place in the tab |
| `cell.st` | Its state: `{ ref, tf, type, scale, inds: [{ n, p, main }], x? }` |
| `cell.chart` | The KLineChart instance — the whole engine API |
| `cell.info` | `SymbolInfo` of the symbol (after `cell:load` resolved it), or `null` |
| `cell.raw` | Loaded bars, oldest first: `{ timestamp, open, high, low, close, volume? }`. With Heikin Ashi the chart shows converted bars, `raw` stays as loaded |
| `cell.box`, `cell.holder`, `cell.head`, `cell.msg` | Elements: the cell (it is `position: relative` — put your own absolutely positioned layer here), the chart holder, the header, the message |

Do not call `cell.chart.setSymbol()`, `setPeriod()` or `setDataLoader()`: in the engine
each of them restarts loading, and only the core's `loadCell` knows the order that does
not reload forever. Use `ctx.setSymbol`, `ctx.setInterval`, `ctx.reload` and the filters.

## Events

| Event | Arguments | When |
|---|---|---|
| `ready` | — | The terminal is built and the remote state (if any) is merged. Charts may still be loading — wait for `cell:ready` if you need bars |
| `tab:change` | `tab` | The charts on screen were rebuilt: another tab, another layout, a remote state, a symbol opened in a tab |
| `cell:create` | `cell` | A chart is created (all charts of the tab already exist), nothing is loaded yet. Subscribe to engine actions here: `cell.chart.subscribeAction('onCrosshairChange' \| 'onVisibleRangeChange' \| 'onScroll' \| 'onZoom' \| 'onCandleBarClick', fn)` |
| `cell:load` | `cell` | Loading starts: first open, another symbol or interval, Heikin Ashi on/off, `ctx.reload` |
| `cell:data` | `cell, { phase, bars }` | Bars went on the chart: `phase` is `'init'` (first chunk), `'history'` (older bars, prepended) or `'tick'` (refresh of the last candles) |
| `cell:ready` | `cell` | The first chunk is on the chart and the drawings are restored |
| `cell:indicators` | `cell` | The indicators were re-created. The engine removes **all** indicators before that — re-create the ones your module added by itself |
| `indicators:list` | `box, { cell, query, refresh, view }` | The Indicators dialog (re)built its list of indicators to add: on opening, on every keystroke in its search field and on a change of section. Add a group of your own to `box` (a `fc-hint` title and `fc-ri` buttons); `query` is the lower-case search text, `refresh()` redraws the dialog after you changed `cell.st.inds`, `view` is the section on screen — `'all'` or `'mine'` (the event is not sent for the sections of built-in indicators). A module that adds a group makes the “Mine” section appear |
| `indicators:ready` | — | The indicator pack is loaded: every built-in indicator is registered with the engine and the charts that waited for one of them were redrawn |
| `cell:look` | `cell` | Chart type, scale or theme styles were applied |
| `cell:active` | `cell` | Another chart of the tab became active |
| `cell:dispose` | `cell` | The chart is about to be destroyed |
| `sync` | `cell` | The toolbar was refreshed for the active chart — update the state of your buttons |
| `popup` | `name, box, cell` | A built-in menu or dialog was built (and built again after every change inside it): `name` is `'layout'`, `'type'` or `'indicators'`, `box` — its element. Add your own entries to `box` (`features/templates.js` puts a row into the Indicators dialog, `features/layouts.js` adds the link switches to the layout menu) |
| `drawings` | `ref, { prev, next }` | The drawings of a symbol changed (drawn, moved, removed, undo/redo). `prev` and `next` are the saved lists before and after — a module that keeps something with a drawing (an alert on a trend line) sees which one moved and which one is gone |
| `state:save` | `state` | The state is about to be stored |
| `state:load` | `state` | The state object was replaced by the remote copy — re-read your slice |
| `key` | `event, cell` | A key was pressed outside input fields, before the built-in shortcuts (Esc, Delete, Ctrl+Z/Y). `event.preventDefault()` takes the key |
| `theme` | — | The page theme changed (after every chart got `cell:look`) |
| `resize` | — | The chart area changed its size |
| `destroy` | — | The terminal is being removed: clear your timers and `document` listeners |

A handler that throws is reported (`options.onError`, or the console) and the others
still run.

## Filters: changing what a chart loads

A filter gets a value and returns the new one; returning `undefined` keeps it. Filters
run in module order.

| Filter | Value and arguments | Use |
|---|---|---|
| `request` | `{ symbol, tf, before, limit }`, `cell`, `phase` (`'init'`, `'history'`, `'poll'`) | Change the request to the datafeed, e.g. load the first chunk up to a past date |
| `bars` | `bars`, `cell`, `phase` (`'init'`, `'history'`) | Change or trim a chunk before it goes on the chart and into `cell.raw` |
| `poll` | `true`, `cell`, `beat` | Return `false` to skip one refresh of the last candles. `beat` is the number of the refresh period since the terminal started, the same for all charts with that period — it lets a module thin the refreshes out evenly (`features/layouts.js`) |
| `tick` | `bar`, `cell` | Change a refreshed bar, or return `null` to drop it |
| `scale` | `'normal'` \| `'log'` \| `'percent'`, `cell` | Force another price scale while your module needs it; the saved one (`cell.st.scale`) is untouched and comes back when the filter stops answering. Call `ctx.applyLook(cell)` when your answer changes |
| `menu` | `items`, `cell`, `point` | Add entries to the menu of a chart — a right click or a long press. See [The chart menu](#the-chart-menu) |
| `drawing:show` | `true`, `cell`, `drawing` | Return `false` to keep one of the user's drawings out of sight for now. `drawing` is the saved form: `{ n, p: [[timestamp, price]], t?, c? }`. The drawing stays in the state and comes back when the filter stops answering; call `ctx.refreshDrawings(cell)` when your answer changes. The replay module hides what was drawn on later candles this way |

Bar replay (`features/replay.js`) is built on exactly these: it remembers the replay
moment, calls `ctx.reload(cell)`, asks for the first chunk up to that moment in
`request`, cuts off the bars that are not complete yet in `bars`, holds `poll` and
`tick` while replaying, and feeds the hidden bars one by one with
`ctx.pushBar(cell, bar)`; leaving replay is `ctx.reload(cell)` again. Symbol
comparison (`features/compare.js`) does not touch the loader at all:
`ctx.fetchBars(otherRef, cell.st.tf)`, an indicator of its own that draws the other
series on the candles the chart has, and the `scale` filter for the percent scale.

A module that trims or replaces the main series needs nothing special for the
comparison lines: they are drawn only on the candles of the chart and take, for every
candle, the latest comparison candle that started no later — nothing from the future.

One more filter belongs to a built-in module, not to the loader: `csv:columns`
(`features/csv.js`) — value `[]`, argument `cell`. Return the list with your
`{ name, values }` added (one value per bar of `cell.raw`) and the CSV file gets
your column after `volume`.

Modules ask each other the same way. The strategy tester does not import the editor of
scripts: it asks `ctx.pipe('scripts:strategies', [], cell)` — the `scripts` module
answers with the strategies that stand on the chart (compiled, with their parameter
values) — sets parameters with `ctx.pipe('scripts:params', null, { id, cell, values })`
and opens the editor with `ctx.emit('scripts:open', { id })`. A strategy that reads other
symbols comes with `options(bars)` — the third argument of `backtest()` with their bars
for those candles — and `scripts:data` (`{ cell }`) says that such bars came or changed.
The alerts on scripts (`alert-rules-ui.js`) ask `ctx.pipe('scripts:alertable', [], cell)`
— the scripts on the chart: `{ id, name, lang, title, src, script, values, explain }` —
and `ctx.pipe('scripts:item', null, id)` — a saved script by id, to tell whether it was
edited after an alert was set on it. A module that is not
there simply does not answer, and the value comes back as it was sent.

A module that shows something tied to “now” can ask whether a chart is live the way the
core does: `ctx.pipe('poll', true, cell) !== false`. The built-in `marks` module does so
to keep events from the future out of a replay, and asks the replay module for the exact
moment — the next section.

### Intervals and chart kinds

`cell.st.tf` may be a custom interval — `'45min'`, `'3h'`, `'2d'`, `'30s'` — that the
datafeed never sees: the core merges its bars from a ready-made interval of the symbol
(`intervals.js`, `tf-merge.js`; docs/API.md, "Intervals"). For a module this changes
little: `cell.raw`, `ctx.fetchBars(ref, tf)`, the `bars` and `tick` filters carry
merged bars, and the `request` filter sees the interval the chart shows (in a refresh
it also carries `since` — the time the last bar opens). Do not keep a table of the ten
ready-made ids: ask `ctx.intervals` — `.tfMs(id)` for the nominal length,
`.tfDaily(id)` for "days and longer", `.tfBarEnd(timestamp, id)` for the moment a bar
is complete, `.planOf(id, info.tfs)` for "can this symbol show it" (`null` — no),
`.title(id)` and `.short(id)` for its texts.

`cell.st.type` is one of `ctx.C.CHART_TYPES`. Five of them — `ctx.C.TIMELESS_TYPES`:
Renko, line break, Kagi, point and figure, range bars — have an axis of their own: the
engine holds the bars of the kind (`cell.chart.getDataList()`), `cell.raw` stays the
candles of the interval, and a bar's time is the time of the candle it started to form
in. Position things by time, not by the index in `cell.raw`, and they land on the right
bar on any kind. `ctx.setType(cell, type)` switches the kind.

### Bar replay: do not show the future

While the user replays history, every chart of the tab ends at the replay moment, and
the bars after it come back one by one. A module that draws anything by time — a
second series, news and earnings marks, alert lines, levels from the host — must end
at the same moment, or it gives the future away. Ask where the shown time ends:

```js
const until = ctx.pipe('replay:until', null, cell);   // ms, or null in real time
const visible = until === null ? marks : marks.filter((m) => m.timestamp < until);
```

`until` is exclusive: show what happened strictly before it. The same value works for
every chart of the tab — the replay clock is one for the tab — and with the replay
module switched off the answer is always `null`.

The user's own drawings need nothing from you: the replay module hides, through the
core filter `drawing:show`, every drawing that was there before the replay and stands
entirely on later candles (all its points are at or after the moment), and shows it
again once the replay reaches its first point. A level without a place in time (a
horizontal line, a price label) and anything drawn during the replay stay visible.

Data that says more than its own time is the other trap: an earnings mark dated the
15th may carry the price reaction of the 16th. The `marks` module lets a provider say
when the outcome became known (`settled`) and shows the mark as planned, without its
text and value, to a chart held before that. If your module shows texts or numbers
that were written later than the event they belong to, do the same.

Bars are a special case: a bar that has opened before the moment but is not complete
carries a high, a low and a close from the future. Pass a series of your own (the
second symbol of a comparison) through the second question and draw what comes back:

```js
const { bars } = await ctx.fetchBars(otherRef, cell.st.tf, { before: until ?? null });
const shown = ctx.pipe('replay:bars', bars, cell);     // the same array in real time; complete bars only in replay
// an interval other than the chart's: ctx.pipe('replay:bars', bars, cell, '1d')
```

A bar's `timestamp` is the time it opens (the first day of the week or of the month
for the long intervals) — replay tells "complete" from "open" by it.

Redraw when it changes:

```js
ctx.on('replay:change', ({ on, until, start, playing, speed }) => redraw());
```

The event fires when replay starts, on every step (up to ten times a second while
playing — keep the handler cheap), on play, pause and a speed change, and when replay
ends (`on: false`, `until: null`). Charts are also reloaded on start, on a step back
and on exit, so `cell:ready` arrives as usual; bars that replay feeds are announced as
`cell:data` with phase `'tick'`, like a refresh of the last candles. A module that
already follows `cell:ready` and `cell:data` and reads `cell.raw` needs nothing else:
`cell.raw` holds the shown bars only. Data you fetch yourself (`ctx.fetchBars`, a
provider) is not cut for you — that is what `replay:until` is for.

### The chart menu

The core has no entries of its own: the menu opens only if a module returned some.

```js
ctx.filter('menu', (items, cell, point) => {
  if (point.price === null) return items;            // not over the price pane
  return [...items, { title: `${ctx.T('Mark')} ${point.price.toFixed(2)}`, icon: ctx.ui.icon('<path d="M4 10h12"/>'), onClick: (cell, point) => mark(cell, point.price) }];
});
```

`point` is `{ x, y, price, timestamp }`: the place inside the chart holder in pixels
and, over the price pane, the price and the time under it (`null` elsewhere). An
entry is `{ title, icon?, onClick(cell, point) }`. A right click on a drawing still
removes it, as before, and opens no menu. An overlay of your own must take the right
click itself, or the engine removes it: `onRightClick: (e) => e.preventDefault()` —
the menu then opens as usual, and your filter can return entries for that overlay
(compare `point.y` with `cell.chart.convertToPixel({ value }, { paneId: 'candle_pane', absolute: true }).y`).

## State

A module's data lives in the same state object as tabs and drawings, so it is saved
locally, synced to the host's backend and restored on another device with no extra
code:

- `state.x[<name>]` — one value per terminal (settings, lists);
- `cell.x[<name>]` — one value per chart (what is switched on for this chart).

Everything read from storage or the network goes through your normalizer, so a damaged
or hostile state cannot break the page:

```js
state: {
  // stored value (undefined on first run) → clean value; undefined → keep nothing
  norm: (raw, h) => ({ open: Boolean(raw?.open), list: (Array.isArray(raw?.list) ? raw.list : []).filter(h.okRef).slice(0, 50) }),
  cell: (raw) => (raw?.on ? { on: true } : undefined),
},
```

`h` has `okRef(ref)`, `num(value)` (a finite number or `null`), `newId()`, `LIMITS`,
`INTERVALS`. The result is copied as plain JSON; it is dropped if the normalizer
throws or the JSON is longer than 32 KB (`state.x`) or 2 KB (`cell.x`). Keep the slice
small and bounded: the whole state is sent to the backend on every change. A slice
whose module is not present is dropped on load.

A module that stores the user's texts may ask for a bigger `state.x` slice with
`state: { norm, max: 131072 }` — characters of JSON, up to 128 KB
(`LIMITS.extStateMax`). A slice over its cap is dropped as a whole, so the normalizer
itself must keep the size bounded: trim or skip entries (`features/scripts.js` counts
the bytes of every saved script), and tell the host — its backend has to accept the
bigger state.

Read and write through `ctx.store`:

| | |
|---|---|
| `ctx.store.get()` | `state.x[<name>]` |
| `ctx.store.set(value)` | Replace it and save; `undefined` removes it |
| `ctx.store.cell(cell)` | `cell.st.x[<name>]` |
| `ctx.store.setCell(cell, value)` | Replace it and save |

Write only values your normalizer would return unchanged. A new chart made from an
existing one (new tab, bigger layout) inherits the cell slice through the normalizer.
Transient data (caches, timers) does not belong in the state — keep it in a
`WeakMap` keyed by the cell, as `features/ranges.js` does.

## Interface

`ctx.ui` gives the same building blocks the core uses:

| | |
|---|---|
| `ui.el(tag, className?, html?)` | Create an element |
| `ui.btn(className, html, title?)` | Create a `<button type="button">` with `title` and `aria-label`. Classes: `fc-ib` (square icon button), `fc-tb` (toolbar button with text), `fc-tf` (small text button), `fc-mi` (menu item), `on` (active) |
| `ui.esc(text)` | Escape text for `innerHTML` — always, for anything that is not your own markup |
| `ui.icon(svgInner)` | A 20×20 stroke icon: pass the inner markup, `ui.icon('<path d="M4 10h12"/>')`; `ui.dot(x, y)` adds a point |
| `ui.icons` | Built-in icons: `trash`, `plus`, `search`, `lock`, `hide`, `undo`, `redo`… |
| `ui.topButton({ icon, title, label, side, priority, onClick })` | A button in the top bar; `side: 'right'` puts it next to snapshot and CSV. `onClick(button, activeCell)`. Returns the button. When the bar is short of room the `label` text is dropped and then the button moves to the “More” menu — a button needs an `icon` and a `title`; `priority` (0–100, 50 by default) says how long it stays, see [The top bar](#the-top-bar) |
| `ui.add(slot, node, { priority })` | Put your own element into a slot, see below. Returns the node. `priority` — for the two top bar slots, as for `topButton` |
| `ui.openPop(anchor, className, fill, onClose?)` | A popup under `anchor` (`fc-menu` — a menu, `fc-pop-side` — to the right of the anchor). `fill(box)` builds the content. A second call with the same anchor closes it (returns `null`). Closes on Esc and on a click outside |
| `ui.openDialog(className, fill, onClose?)` | A window in the middle of the terminal |
| `ui.closePop()` | Close the popup or dialog |
| `ui.searchSymbol(anchor, onPick)` | The symbol search box of the terminal under `anchor`. `onPick(ref)` gets the chosen symbol and the chart stays as it is (the watchlist and the comparison add symbols this way); without `onPick` the active chart opens the symbol. Returns the popup — you may put a block of your own into it — or `null` when the call closed an open one |
| `ui.sidePanel({ title, width, cls })` | A panel in the dock to the right of the charts (on a phone it slides over them). Returns `{ box, head, show(yes), toggle(), shown, onToggle }`: fill `box`, toggle from your button, `onToggle(open)` tells you when the user closes it |
| `ui.bottomPanel({ title, height, cls })` | A panel on the shelf under the charts — for something wide: a report, a table, a log. The charts give it their room (it takes `height` pixels, 260 by default, but never more than 55% of the terminal). The same object as `sidePanel` returns: `{ box, head, show(yes), toggle(), shown, onToggle }`; put your own controls into `head` before its last child, the close button. Several open panels share the shelf side by side. `features/tester.js` is the example |
| `ui.download(href, fileName)`, `ui.fileBase(cell)` | Save a file; `fileBase` is `SYMBOL-interval` for file names |

Slots for `ui.add`:

| Slot | Where |
|---|---|
| `top` | Top bar, after undo/redo |
| `top-right` | Top bar on the right, before “More” and “Full screen” |
| `bottom` | Bottom bar on the left (the range buttons are there) |
| `bottom-right` | Bottom bar on the right, before “Go to latest” |
| `tools` | The end of the left drawing toolbar |

The bottom bar scrolls horizontally on a narrow screen; the top bar never scrolls — the
next section. Check your module at 390 px. Something drawn over one chart goes into
`cell.box`.

### The top bar

The top bar always fits its width. When there is not enough room, its items give way
by importance, and the shell does it for every module at once — a module only names
the `priority` of its button:

1. **Text labels go first**, the least important button first: the icon and the tooltip
   (`title`) stay.
2. **Then buttons move to the “More” menu** (⋯, before “Full screen”), the least
   important first; of two equal ones the right one goes first. A row of the menu is
   the icon and the `title` of the button, and a click on it is a click on the button.
   A popup the button opens (`ui.openPop(button, …)`) then opens under “More” — nothing
   to do in the module.
3. **The row of intervals becomes a drop-down** when the next button to leave would be
   one with a priority of 42 or more; the buttons that left before come back while
   there is room. The core buttons (chart type, layout, undo and redo, full screen,
   “Indicators”) leave only after every module button; the symbol search and the
   intervals never do.

| Priority | Built-in buttons |
|---|---|
| 80 | watchlist |
| 70 | alerts |
| 60 | compare |
| 58 | levels |
| 55 | replay |
| 50 | templates — and any button without a `priority` |
| 45 | scripts (“My indicators”) |
| 42 | *the row of intervals turns into a drop-down* |
| 40 | marks |
| 30 | share |
| 25 | snapshot |
| 20 | tester (“Strategy tester”) |
| 15 | the link to the symbol's page |
| 10 | CSV |

Rules for a module:

- Give the button an `icon` and a `title`: without them the row in “More” is empty.
- Hide the button with the `hidden` attribute when it has nothing to offer for the
  symbol (the core hides it; no `[hidden]` rule of your own is needed in the top bar).
  A hidden button keeps its place in the count, so the set of buttons in the menu
  depends on the width only and does not change from symbol to symbol.
- Do not hide the label yourself with a media query, and do not add a second copy of
  the button elsewhere “for phones” — the menu is that copy.
- A state shown on the button (`on`, `disabled`) is repeated in its row of the menu; a
  badge inside the button is not — keep the `title` telling.

The layout is a pure function, `fitToolbar(items, width, { more })` in `plugins.js`:
items are `{ full, compact?, keep?, pin?, late?, sep?, space? }` with the widths of the
two forms; the answer is the form of every item (`'full'`, `'compact'`, `'more'`). The
shell measures the buttons and applies the classes `fc-compact` (no label) and `fc-off`
(in the menu) on every change of the width or of the bar's content.

## Drawing tools

A drawing tool is an engine overlay plus an entry in the left toolbar:

```js
setup(ctx) {
  ctx.K.registerOverlay({
    name: 'zigzag', totalStep: 4, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => (coordinates.length > 1 ? [{ type: 'line', attrs: { coordinates } }] : []),
  });
  ctx.tools.add('lines', { name: 'zigzag', title: ctx.T('Zigzag'), icon: ctx.ui.icon('<path d="M3 14l5-8 4 6 5-8"/>') });
}
```

Groups: `lines`, `channels`, `fib`, `shapes`, `text`, `measure`; an unknown key makes a
new group button. `text: true` asks the user for a text first (it arrives as
`overlay.extendData`). The overlay name is letters and digits, 2–31 characters.
Whatever the user draws with the tool is saved with the symbol (`state.draw[ref]`:
name, points as `[timestamp, price]`, text, color), restored on every chart of that
symbol and covered by undo/redo, lock, hide and “remove all” — no code needed.

List the names of the tools the module adds in its `tools` field
(`export default { name: 'zigzag', tools: ['zigzag'], setup(ctx) { … } }`): the terminal
does not need it, but a host page or a README that says “N drawing tools” counts them
from there (`toolsOf(features)` in `plugins.js`) — the toolbar itself exists only in a
browser. `ctx.tools.list()` is the same from the inside: every tool on the toolbar,
the core's and the modules'.

A drawing is saved as its name, points, color and one string — nothing else. Two
consequences for a tool that is more than a line:

- **Points the user does not click.** A tool put with one click that needs more points
  (a position with its target and stop) adds them itself while it is being placed: the
  template's `onDrawing({ chart, overlay })` runs on every move and on the click, and
  may write `overlay.points[1]`, `overlay.points[2]`… next to the point the engine
  moves — give each a `timestamp` (`chart.convertFromPixel`), only that and `value`
  are saved. Keep the points consistent afterwards in `performEventPressedMove`; the
  engine also calls it once when a saved drawing is restored.
- **Settings of one drawing** live in its text (`overlay.extendData`, a string of up
  to 200 characters — pack them as `a=10000;r=1`, parse defensively). Give the tool
  `actions` — buttons on the bar of a selected drawing, next to the colors and
  “Delete”:

  ```js
  ctx.tools.add('measure', { name: 'longPosition', title: T('Long position'), icon, actions: [
    { title: T('Position size'), icon: gear, onClick: ({ cell, overlay, button, setText }) => {
      ctx.ui.openPop(button, 'fc-positions-pop', (box) => { /* fields … */ });
      // setText(text) replaces the text of the drawing, saves it and makes the change undoable
    } },
  ] });
  ```

`features/positions.js` (long and short position, price and date range) and
`features/patterns.js` (Elliott waves, ABCD, XABCD, head and shoulders) are built this
way and are the examples to read.

A module may also put a button on the bar of drawings it did not add — the core's
lines and shapes, the tools of other modules:

```js
ctx.tools.action(['segment', 'rayLine', 'rect'], {
  title: T('Alert on this drawing'), icon: bell,
  on: ({ cell, drawing }) => hasAlert(cell, drawing),          // optional: show the button as active
  onClick: ({ cell, overlay, drawing, button }) => openForm(cell, drawing),
});
```

`drawing` is the saved form of the selected drawing (`{ n, p: [[timestamp, price]], t?, c? }`) —
what the `drawings` event will later show in its `prev` and `next` lists, so a module
can tell that "its" drawing was moved or removed (`features/alerts.js` keeps an alert
with the line it was set on this way). An overlay template is registered once per page for
all terminals on it: look up what belongs to one chart (translator, colors, the cell)
by the `chart` the engine passes — a `WeakMap` filled on `cell:create`.

Overlays your module creates **itself** (level lines, marks, alert lines) must not mix
with the user's drawings: give them your own `groupId`, re-create them on `cell:ready`
(and on `cell:data` if they depend on the bars), and keep their data in your state or
get it from a provider:

```js
cell.chart.removeOverlay({ groupId: 'levels' });
cell.chart.createOverlay({ name: 'horizontalStraightLine', groupId: 'levels', lock: true, points: [{ value: 105.5 }], styles: { line: { color: ctx.theme.color('--fc-up', '#2ebd85') } } });
```

## Indicators

```js
ctx.indicators.register({
  name: 'MID',                 // capital letters, digits, _ — up to 16
  title: ctx.T('Midpoint'),    // shown in the Indicators dialog
  main: true,                  // over the price (false → its own pane)
  params: [20],                // defaults, editable in the dialog
  lines: [['mid', 'MID']],     // [key, legend title]
  calc: (bars, [n]) => bars.map((b, i) => (i < n - 1 ? {} : { mid: (b.high + b.low) / 2 })),
});
```

The indicator appears in the dialog, is saved in `cell.st.inds` (its name and up to 16
parameter values) and restored like the built-in ones. `hidden: true` keeps it out of
the dialog (you add it to charts yourself). `label` is shown in the "On this chart"
rows of the dialog instead of `name` — for indicators whose name is a generated id.
`group` puts it into a section of the dialog — `'trend'`, `'oscillators'`, `'volume'`,
`'volatility'` or `'levels'`; without it an indicator over the price goes to “Trend”
and one with a pane of its own to “Oscillators”.

Most of the hundred built-in indicators live in a pack that the terminal fetches on
demand (`indicators.js`: when the Indicators dialog opens or a chart asks for one of
them — [API.md](API.md#indicators)). Until it arrives such an indicator is known
(`ctx.indicators.has('PIVOT')` is true, a template keeps it) but not drawn yet; the
core redraws the charts itself and then emits `indicators:ready`. A module that reads
the values of built-in indicators or creates them on a chart by itself waits for
`await ctx.indicators.ready()` first.

Parameters are numbers, and by default the dialog shows them as plain number fields.
When that is not enough (a side, a checkbox, named fields), give the indicator a
settings window of its own — `settings(cell, entry)`. It is called from the gear in the
chart legend and from the gear the dialog shows instead of the number fields; `entry`
is the indicator's item in `cell.st.inds` (`{ n, p, main }`):

```js
ctx.indicators.register({
  name: 'MYIND', title: ctx.T('My indicator'), main: true, params: [28, 70],
  settings: (cell, entry) => ctx.ui.openDialog('fc-myind-set', (box) => {
    // build the form; on a change:
    entry.p = [rows, percent];                     // numbers only, up to 16
    ctx.save();
    cell.chart.overrideIndicator({ name: 'MYIND', paneId: 'candle_pane', calcParams: entry.p });
  }),
  template: { /* figures, calc, draw … */ },
});
```

An icon of your own in the legend of every indicator the user added, between the gear
and the cross, is `ctx.indicators.legendButton({ id, path, onClick })`: `path` is a
stroke path in a 12×12 box (the legend is drawn on the canvas), `onClick(cell, entry,
indicator)` gets the chart, the indicator's item in `cell.st.inds` and the engine's
indicator object (`name`, `calcParams`, `figures`, `result`). The alerts module puts
its bell there.

For custom drawing pass `template` — a raw KLineChart indicator template
(`figures`, `calc`, `draw`…) instead of `lines` and `calc`. A template with
`main: true` gets `series: 'price'` unless it names a series itself: the indicator
then follows the price precision of the symbol. Do not give an indicator of the price
pane a `precision` of its own — the engine builds the price axis with the lowest
precision on the pane, and with a draw-only indicator at precision 0 a chart whose
prices differ by less than 1 went flat. Indicators you create on a
chart outside `cell.st.inds` (`cell.chart.createIndicator`) are wiped whenever the core
re-applies indicators: put them back on `cell:indicators`. You may call `register`
again later (for example when a user edits a formula) and then `ctx.applyIndicators(cell)`;
a registration with another `main` or `hidden` moves the indicator in the dialog.
`features/scripts.js` is a complete example: every saved formula script is an indicator
registered through a `template` with its own figures, `calc`, `draw` and legend.

## Labels at the price axis

Level lines, alert lines, marks — several modules want a label at the right edge of the
same chart. `ctx.labels` lays them out together, so labels of different modules never
cover each other:

```js
// inside your drawing code, once per frame
const spots = ctx.labels.place(cell, lines.map((l) => ({ value: l.price, size: 16, weight: l.weight })), {
  toPixel: (price) => yAxis.convertToPixel(price),   // the y axis of the main pane
  min: 0, max: bounding.height,                      // the pane, in pixels
});
lines.forEach((l, i) => spots[i] !== null && drawLabel(l, spots[i]));   // spots[i] — the center of the label
```

An item is `{ value, size?, weight? }`: the price the label belongs to, its height in
pixels (16 by default) and its importance. Labels keep their order and are moved apart
as little as possible; the heavier one moves less. A label that would have to go
farther than `reach` (4 by default) of its own heights, or does not fit at all, gets
`null` — draw the line without it. A price outside `[min, max]` gets `null` too.
Options: `toPixel` (required), `min`, `max`, `gap` (2 px), `reach`.

Weights are how modules agree on who gives way: use **0–100 for data** (levels,
marks) and **1000 and more for lines the user set by hand** (alerts, orders) — those
then stay put and the data labels step aside. Every call replaces the module's
previous list for that chart; call `ctx.labels.clear(cell)` (or pass an empty list)
when you stop drawing. The pure function behind it is `spreadLabels(items, options)` in
`plugins.js` (`items` with `pos` in pixels) — use it directly for labels that are not
tied to the price axis.

## Layouts

```js
export default {
  name: 'grid8',
  layouts: { '8': 8 },                       // key → number of charts (up to 16)
  css: '.fc-l-8 { grid-template: 1fr 1fr / repeat(4, 1fr); } @media (max-width: 640px) { .fc-l-8 { grid-template: repeat(4, 1fr) / 1fr 1fr; } }',
  setup(ctx) {
    ctx.layouts.add('8', { title: ctx.T('Eight charts'), icon: ctx.ui.icon('<rect x="3" y="4" width="14" height="12" rx="1.5"/><path d="M3 10h14M6.5 4v12M10 4v12M13.5 4v12"/>') });
  },
};
```

The key (lower-case letters and digits, up to 6) must be declared in `layouts` — the state
normalizer needs it before `setup` runs. The grid gets the class `fc-l-<key>`. A saved
tab whose layout module is missing opens as one chart. The built-in `features/layouts.js`
already has 3, 6, 8, 9, 12 and 16 charts (keys `3`, `3s`, `6`, `6s`, `8`, `8s`, `9`,
`12`, `16`) — take another key for yours.

What a layout of many charts gets from the core without any code:

- **A load queue.** `ctx.reload` and the first load of every chart go through a queue of
  `options.parallel` (4) charts at a time, the active chart first.
- **Shared requests.** Charts whose `request` (after the filters) is the same get one
  call to the datafeed when they load together; each gets its own copy of the bars, so
  a `bars` filter may change its chunk in place. `ctx.reload(cell)` after the answer
  came always reaches the datafeed. A `request` filter that must never share adds a
  field of its own to the request.
- **A common beat.** Charts with the same refresh period poll at the same moment, so
  equal polls merge, and the `poll` filter gets the number of the beat.
- **A cap.** All tabs together hold `C.LIMITS.charts` (160) charts; `ctx.setLayout`
  does nothing for a layout that does not fit, and the menu shows it disabled.

## Host data and host events

A module asks the host for data it cannot have itself — quotes for a list, news marks,
price levels, a place to store alerts:

```js
const quotes = ctx.provider('quotes');        // options.providers.quotes, or null
if (!quotes) return;                          // no source — the module stays off
const rows = await quotes(['AAPL', 'MSFT']);  // the contract is yours: describe it in the file header and in docs/API.md
```

and tells the host what happened with events named after the module:

```js
ctx.emit('alerts:create', { ref: cell.st.ref, price });
```

```js
// host page
const chart = await createFireChart(el, {
  providers: { quotes: (refs) => fetch(`/my-api/quotes?s=${refs.join(',')}`).then((r) => r.json()) },
  on: { 'alerts:create': (alert) => save(alert) },      // or later: chart.on('alerts:create', fn)
  features: { watchlist: { columns: ['last', 'change'] }, csv: false },   // module options; false switches a built-in module off
});
```

## Public API

```js
ctx.expose({ notes: { add: (ref, text) => add(ref, text), list: () => ctx.store.get()?.list || [] } });
// host: chart.notes.add('BTCUSDT', 'watch 60k')
```

The built-in replay module does it this way: `chart.replay.start(Date.UTC(2026, 0, 15))`,
`chart.replay.step()`, `chart.replay.stop()` (the full list is in [API.md](API.md#bar-replay)).

Put your methods under one key named after the module. A name that is already on the
control object throws.

## Pictures and shared charts

Two built-in modules pass your module's work on without knowing it, as long as you
follow the rules above.

**The snapshot** (`features/snapshot.js`) is the engine's picture of the chart, so
indicators and overlays you created through `cell.chart` are on it. A canvas of your
own inside `cell.box` is copied onto the composed picture as well. If you draw with DOM
elements (marks, badges), paint them yourself when a picture is taken:

```js
ctx.on('snapshot:draw', ({ cell, g, width, height }) => {
  // g — a 2D context moved to the top-left corner of the chart, CSS pixels
  for (const m of marksOf(cell)) g.fillText(m.label, m.x, m.y);
});
```

The event fires only for composed pictures (a host `brand`, or the `header` / `all`
options); the bare snapshot is the engine's picture and nothing else.

**A shared chart** (`features/share.js`) carries `cell.st` whole, so the slice you keep
in `cell.x[<name>]` travels with the link and comes back through your `state.cell`
normalizer on the other side — write it for hostile input. What must not leave the
page (something personal you keep per chart) is stripped in a filter:

```js
ctx.filter('share:payload', (payload, cell) => ({ ...payload, cell: { ...payload.cell, x: { ...payload.cell.x, [ctx.name]: undefined } } }));
```

`state.x[<name>]` (the per-terminal slice) is never shared by itself. When the chart
cannot look the same elsewhere without a part of it — `features/scripts.js`: an
indicator on the chart is a formula whose text lives in `state.x.scripts` — the module
adds that part, and only that part, as its **extras** in the same filter:

```js
ctx.filter('share:payload', (payload, cell) => ({ ...payload, x: { ...payload.x, [ctx.name]: onlyWhatThisChartNeeds(cell) } }));
```

`payload.x` is `{ <module name>: plain JSON }`: up to 8 modules and 65,536 characters
of JSON together (`SHARE_LIMITS`), so keep a cap of your own (the scripts module sends
at most 48,000 bytes of texts, drops the indicators whose script did not fit from the
shared chart and says so: strings in `payload.notes` are shown in the share menu and
are not sent). On the other side the extras arrive twice:

- a viewer terminal built with `shareState(payload)` gets them as its own
  `state.x[<name>]` — through your `state.norm`, so give the extras the shape of your
  slice;
- when the chart is added to the user's layout (`chart.share.open`), the filter
  `share:accept` runs before the tab is created: take your extras in (merge, do not
  duplicate what the user already has) and return the payload with `cell` adjusted to
  what you kept:

```js
ctx.filter('share:accept', (payload) => {
  const { ids } = mergeIntoMyStore(payload.x?.[ctx.name]);     // may give other ids than the sender had
  return { ...payload, cell: { ...payload.cell, inds: payload.cell.inds.map((x) => rename(x, ids)) } };
});
```

After that the event `share:open` gets `{ cell, draw }`. A link is made asynchronously:
before the payload is built, `chart.share.link()` waits for every promise the filter
`share:wait` collects (value `[]`; return the list with yours added) — that is how a
module that is still loading gets its part in.

## A module that loads on demand

A heavy module that most users never open does not have to be downloaded with the
terminal. Its file stays an ordinary module; only the hookup changes — instead of a
line in `features/index.js` it gets an entry in `src/lazy.js`:

```js
// src/lazy.js
export const scripts = lazyFeature({
  name: 'scripts',
  order: 310,
  strings,                                           // lazy.i18n.js: the title of the button
  load: () => import('./features/scripts.js'),       // the module itself
  max: 131072,                                       // the cap of its state.x slice, as the module asks
  keep: (raw) => (Array.isArray(raw?.list) && raw.list.length ? { list: raw.list.slice(0, 50) } : undefined),
  eager: (slice) => Array.isArray(slice?.list) && slice.list.length > 0,
  accept: (slice, extra) => mergedSlice(slice, extra), // a shared chart brings the module's extras, see below
  button: { title: 'My indicators', priority: 45, icon: '<path d="…"/>' },
  wake: { 'indicators:list': (args) => args[1]?.refresh?.() },
  methods: ['open', 'list', 'save', 'apply', 'unapply', 'remove'],
});
```

The terminal starts with a light **stand-in** under the module's name:

- **The button** (`button`) is on the top bar from the start. The module's own
  `ui.topButton()` call gets this very button instead of a new one.
- **The state slice.** Until the module is in memory the stored slice passes a shape
  check only (`keep`; the core still caps its size by `max`). When the module arrives,
  its real normalizer takes over and what is already in the state is run through it.
- **Public methods** (`methods`): before the module is loaded each of them loads it and
  returns a promise of the real result; `chart.<name>.load()` waits for the module.
  Afterwards they are the module's own methods.
- **When it loads**: on a click on the button, on an event named in `wake` (its
  function runs once the module is set up — here the Indicators dialog is redrawn with
  the module's group), on a call of a public method, or at once when `eager(slice)`
  says the saved state needs the module. After the module is set up, the charts that
  were waiting for an indicator it registers get their indicators applied again.
- **Waking by an event of another module.** An event in `wake` may carry a `retry`
  function: the tester asks for the editor with
  `ctx.emit('scripts:open', { example, retry: () => ctx.emit('scripts:open', { example }) })`,
  and the stand-in of `scripts` (`wake: { 'scripts:open': (args) => args[0]?.retry?.() }`)
  repeats the request once the module can hear it. The other way round, `tester` wakes
  up on `scripts:strategy` — the event `scripts` fires when a chart has a strategy — and
  then looks at the charts itself.
- **Shared charts.** The module's `share:payload` and `share:accept` filters exist only
  once it is set up, so the stand-in covers the gap. When a shared chart is added to
  the user's layout and carries extras of this module (`payload.x[<name>]`) while the
  module is not set up, the stand-in calls `accept(slice, extra)` and stores the slice
  it returns — the usual case: a user who never opened the module saves somebody's
  chart that needs it. The module then loads (`eager`), its normalizer cleans the
  slice, and the waiting indicators are applied. Keep `accept` as simple as `keep`: a
  bounded merge by shape. And while the module is on its way, the stand-in answers the
  filter `share:wait` with the promise of its arrival, so a link is not made without
  the module's part of the payload.
- The module's dictionary is merged into the stand-in's (give the stand-in a table for
  every language, even with one phrase), its `css` is injected, its `setup(ctx)` runs
  with the same `ctx` it would get at start — late: the charts exist already, `ready`
  has fired. A module that works when set up late needs no change at all.

A part of an eager module may be lazy in a simpler way — a plain file next to the
library's core files that the module imports with `import()` when it is first needed:
`features/alerts.js` keeps the price alerts and the buttons, and fetches
`alert-rules-ui.js` (forms, marks on the chart, its own dictionary and styles) only for
a user who opens an alert on an indicator or a drawing, or already has one. Such a file
is not a module of its own: it lives outside `features/`, gets what it needs from the
module that loads it, and translates its phrases itself.

Do not make lazy a module that registers drawing tools, adds layouts, or draws
something the first paint needs: drawings and layouts are restored before it loads. A
host that wants a lazy module at once passes it as a plugin
(`plugins: [scriptsModule]` — a plugin replaces the built-in stand-in of the same name).

## A host page's own plugin

The same object, passed by the page instead of being listed in `features/index.js`:

```js
createFireChart(el, { datafeed, plugins: [myFeature], features: { myfeature: { any: 'options' } } });
```

A plugin named like a built-in module replaces it. `examples/plugin.html` is a working
one: a panel with statistics of the loaded bars, a per-chart “average” line and a
public method.

## Where a module can go wrong

- **Caching the state.** `ctx.state` and `ctx.store.get()` return today's object; after
  `state:load` it is another one. Read, do not keep.
- **Forgetting cleanup.** Listeners on `document` or `window` and timers must be removed
  on `destroy`; anything tied to a cell — on `cell:dispose`. Listeners on your own
  elements and on `cell.chart` go away with them.
- **Stale async results.** A chart can switch symbol while you wait for data. Compare
  `cell.st.ref` / `cell.st.tf` (or keep a counter) before you draw.
- **Blocking the first paint.** `setup` runs before the first chart: start network
  requests there if you must, but do not wait for them.
- **Fixed colors.** The terminal lives in dark and light themes of many sites; take
  colors from `--fc-*` variables (`ctx.theme.color` for the canvas).
- **Assuming the whole screen.** The host may run the terminal as one small chart inside
  its page (`ctx.opts.embed`, [API.md](API.md#embedded-chart)). There the bar is short —
  give your button a `priority` and let it go to “More”; popups and dialogs
  (`ui.openPop`, `ui.openDialog`) open in a layer above the page, outside `ctx.root` — do
  not look for them inside the root and do not position them against it; a panel of
  your own inside the chart must not be taller than the chart. The page scrolls through
  the chart with a vertical swipe: a gesture of your own on `cell.holder` has to leave
  that swipe alone.

## Testing

`npm test` runs `test/*.test.mjs` with Node's built-in runner, no dependencies. Keep the
logic of a module in pure functions exported by name and test them directly;
`test/features.test.mjs` checks the contract of every listed module (name, fields, a
normalizer that survives junk, translations for each language).

## Checklist

1. `src/features/<name>.js` with `export default { name: '<name>', … }`.
2. `src/features/<name>.i18n.js` with `ru`, `es`, `fr` for every `T('…')` phrase.
3. One line in `src/features/index.js`.
4. State through `state.norm` / `state.cell` and `ctx.store`; nothing kept in `localStorage` by hand.
5. Styles in `css`, classes `fc-<name>…`, colors from `--fc-*`.
6. Works with two, four and sixteen charts on screen (a small chart is about 200×110 px), after a symbol and interval change, after a reload of the page, at 390 px, in a light theme; no errors in the console. What the module draws over the candles gets smaller with the pane: chips and legends that fit one large chart cover a small one — `features/levels.js` (`labelMode`: a chip with the name → the price only → a short mark at the axis) and `features/compare.js` (`compactLegend`: one legend row for all lines) decide by the size of the price pane, `chart.getSize('candle_pane', 'main')`.
7. A button in the top bar has an `icon`, a `title` and a `priority`; nothing of the module scrolls the top bar or needs a second button "for phones".
8. Tests pass: `npm test`.
