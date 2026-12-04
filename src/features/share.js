// Fire Charts feature: the "Share" button — a link to the chart and its picture.
//
// The menu: "Share via…" (the system share sheet, where the browser has one),
// "Copy link", "Copy image", "Download image". The picture is the snapshot of
// the active chart (features/snapshot.js) with a header and, if the host gave
// one, its brand (options.brand). A tab of several charts adds the choice
// "Whole tab" (on by default): the link then carries the layout with all its
// charts and the picture shows them all — as long as the tab fits the link
// (SHARE_LIMITS.tabChars); a bigger one is shared as the active chart, with a
// note in the menu.
//
// The link is made by the host: the module hands it the chart as plain data
// and gets an address back —
//   providers: { share: async (payload) => 'https://example.com/c/abc' }     // or { url: '…' }
//   payload: { v: 1, cell: <state of the chart>, draw: [<drawings of its symbol>], x?: { <module>: <its extras> },
//              tab?: { layout, on, cells: [<state of each chart, null at `on`>], draw: { <symbol>: [<drawings>] } } }
// `tab` — the whole tab: `cells[on]` is `cell` itself (null in the list, so a
// module that adjusts `cell` adjusts the tab too), `tab.draw` — the drawings of
// the other symbols of the tab. A reader that does not know `tab` shows `cell` alone.
// `cell` is the whole state of one chart: symbol, interval, type, scale,
// indicators and the slices of feature modules (cell.x), so whatever other
// modules keep per chart travels with the link. Nothing else of the user's
// state goes in, except what a module adds itself as its extras (`x`): the
// chart needs it to look the same elsewhere — the texts of the formula scripts
// that stand on it, for one. A provider may reject with an Error that has a `note`
// string: the menu shows it (your own text: a limit, a size cap).
// Without the provider the menu has only the picture.
//
// The other way round — showing what a link carries:
//   chart.share.open(payload)   adds the chart as a new tab of the user's own layout
//   shareState(payload)         a state for a separate viewer terminal:
//     createFireChart(el, { storage: { load: () => shareState(payload), save() {} } })
// Either way the data goes through the same normalizers as the user's own
// state — a link is somebody else's text.
//
// Options (features: { share: { … } }): header: false — a picture without the header strip;
// Hooks for other modules: filter 'share:payload' (payload, cell) — change or
// strip what is shared, add extras (payload.x[<module>]) and phrases for the
// user (payload.notes — shown in the menu, not sent); filter 'share:accept'
// (payload) — a shared chart is being added to the user's layout: take your
// extras in and adjust payload.cell (and payload.tab.cells) to what you kept;
// filter 'share:wait' (list) — add a promise
// the link must wait for (a module that is still loading); events 'share:link'
// ({ url, payload, notes }), 'share:open' ({ cell, draw }), 'share:image' ({ how:
// 'copy' | 'download' | 'system' }).
// Options: tab: false — "Whole tab" is off when the menu opens first.
// Host API: chart.share.payload(), .link() → Promise<url>, .image() → Promise<Blob>, .open(payload),
// .wholeTab(on?) — the "Whole tab" choice (a tab of several charts only).
import strings from './share.i18n.js';
import { LIMITS, normDrawing } from '../calc.js';
import { brandOf, captionOf, snapshotBlob } from './snapshot.js';

export const SHARE_VERSION = 1;
/**
 * Caps of the extras feature modules add to a shared chart (payload.x):
 * modules, and characters of JSON of all of them together — room for the
 * texts of "My indicators" on the chart (up to 120,000 bytes: a long Pine
 * Script goes with the link too) and a little more for the other modules.
 */
export const SHARE_LIMITS = { extras: 8, extraChars: 131072, notes: 3, note: 200, tabChars: 60000 };
const NAME_OK = /^[a-z][a-z0-9-]{1,23}$/;

/**
 * Extras of feature modules in a shared chart: { <module name>: plain JSON },
 * within SHARE_LIMITS. Anything else is dropped; nothing left → undefined.
 * What is inside an entry is its module's business — the module normalizes it.
 */
export function cleanExtras(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = {};
  let left = SHARE_LIMITS.extraChars;
  for (const [name, value] of Object.entries(raw)) {
    if (!NAME_OK.test(name) || value === undefined || value === null || Object.keys(out).length >= SHARE_LIMITS.extras) continue;
    let json;
    try {
      json = JSON.stringify(value);
    } catch {
      continue;
    }
    if (json === undefined || json.length > left) continue;
    left -= json.length;
    out[name] = JSON.parse(json);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Drawings as they are stored, cleaned and capped. */
export const cleanDrawings = (list) => (Array.isArray(list) ? list : []).map(normDrawing).filter(Boolean).slice(0, LIMITS.drawPer);

/**
 * The shared chart as plain data: a deep copy of the state of one chart and
 * the drawings of its symbol. Pure: the caller normalizes the cell.
 */
export function sharePayload(cellState, drawings) {
  return { v: SHARE_VERSION, cell: JSON.parse(JSON.stringify(cellState || null)), draw: cleanDrawings(drawings) };
}

/**
 * The tab part of a payload: { layout, on, cells, draw } for a tab of several
 * charts — `cells` are their states (the one at `on` is the payload's `cell`
 * and is left null), `draw` — the drawings of the other symbols. Pure: the
 * caller normalizes the cells.
 */
export function shareTab(layout, on, cellStates, drawOf = () => []) {
  const list = Array.isArray(cellStates) ? cellStates : [];
  if (list.length < 2 || !Number.isInteger(on) || on < 0 || on >= list.length || typeof layout !== 'string') return null;
  const draw = {};
  const own = list[on]?.ref;
  for (const st of list) {
    const ref = st?.ref;
    if (typeof ref !== 'string' || ref === own || draw[ref]) continue;
    const d = cleanDrawings(drawOf(ref));
    if (d.length) draw[ref] = d;
  }
  return { layout, on, cells: list.map((st, i) => (i === on ? null : JSON.parse(JSON.stringify(st || null)))), draw };
}
/**
 * The charts of a shared tab in their order, the payload's `cell` in its
 * place, or null when the payload is one chart (or its tab is broken).
 */
export function tabCells(payload) {
  const t = payload?.tab;
  if (!t || typeof t !== 'object' || !Array.isArray(t.cells) || t.cells.length < 2 || !Number.isInteger(t.on) || t.on < 0 || t.on >= t.cells.length) return null;
  if (!payload.cell || typeof payload.cell !== 'object') return null;
  return t.cells.map((c, i) => (i === t.on ? payload.cell : c));
}
/** Drawings of every symbol of a payload: { <ref>: [...] } — the chart's own and the tab's. */
function drawingsOf(payload) {
  const out = {};
  const t = payload?.tab;
  if (t?.draw && typeof t.draw === 'object' && !Array.isArray(t.draw)) for (const [ref, list] of Object.entries(t.draw)) out[ref] = cleanDrawings(list);
  const ref = payload?.cell?.ref;
  if (typeof ref === 'string') out[ref] = cleanDrawings(payload.draw);
  return out;
}

/**
 * A state object that shows a shared chart alone: one tab, one chart, its
 * drawings (a shared tab — the tab with its layout). Raw on purpose — createFireChart() normalizes whatever its
 * storage returns, with the normalizers of every feature module. The extras
 * of the modules (payload.x) become the slices of that viewer terminal
 * (state.x), so each passes its module's own normalizer.
 */
export function shareState(payload) {
  const cell = payload && typeof payload === 'object' ? payload.cell : null;
  const list = tabCells(payload);
  const tab = list ? { id: 'shared', layout: String(payload.tab.layout), cells: list, on: payload.tab.on } : { id: 'shared', layout: '1', cells: [cell], on: 0 };
  const state = { v: 1, at: 1, tabs: [tab], cur: 'shared', draw: {} };
  for (const [ref, d] of Object.entries(drawingsOf(list ? payload : { cell, draw: payload?.draw }))) if (d.length) state.draw[ref] = d;
  const x = cleanExtras(payload?.x);
  if (x) state.x = x;
  return state;
}

/** Drawings of the user plus the shared ones that are not there yet, within the cap. */
export function mergeDrawings(own, shared) {
  const out = cleanDrawings(own);
  const seen = new Set(out.map((d) => JSON.stringify(d)));
  for (const d of cleanDrawings(shared)) {
    const key = JSON.stringify(d);
    if (seen.has(key) || out.length >= LIMITS.drawPer) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

/** The address a provider returned (a string or { url }): an http(s) or site-relative one, else ''. */
export function linkOf(result) {
  const url = typeof result === 'string' ? result : result && typeof result === 'object' ? result.url : '';
  return typeof url === 'string' && url.length <= 2000 && /^(https?:\/\/|\/(?!\/))[^\s<>"']+$/i.test(url) ? url : '';
}

const CSS = `
.fc-share { min-width: 220px; }
.fc-share-head { padding: 6px 8px 4px; color: var(--fc-muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fc-share-head b { color: var(--fc-text); font-weight: 700; }
.fc-share-url { width: 100%; margin: 6px 0 0; padding: 7px 8px; border: 1px solid var(--fc-line); border-radius: var(--fc-radius); background: color-mix(in srgb, var(--fc-text) 5%, transparent); color: var(--fc-text); font: inherit; }
.fc-share-url[hidden], .fc-share-note[hidden] { display: none; }
.fc-share-note { padding: 6px 8px 2px; color: var(--fc-muted); font-size: 12px; white-space: normal; }
.fc-share-note.ok { color: var(--fc-up); }
.fc-share-note.bad { color: var(--fc-down); }
.fc-share .fc-mi:disabled { opacity: .5; cursor: progress; }
.fc-share .fc-mi.go { color: var(--fc-accent); font-weight: 600; }
.fc-share .fc-share-tab > .fc-share-box { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 16px; height: 16px; border: 1px solid var(--fc-muted); border-radius: 4px; color: var(--fc-bg); }
.fc-share .fc-share-tab.on > .fc-share-box { border-color: var(--fc-accent); background: var(--fc-accent); }
.fc-share .fc-share-tab.on > .fc-share-box::after { content: ''; width: 8px; height: 4px; margin-top: -2px; border-left: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); }
.fc-share .fc-share-tab > span:last-child { flex: 1 1 auto; }
.fc-share .fc-share-tab.on { color: var(--fc-text); font-weight: 400; }
.fc-share .fc-share-tab { margin-bottom: 4px; border-bottom: 1px solid var(--fc-line); border-radius: var(--fc-radius) var(--fc-radius) 0 0; }
`;

export default {
  name: 'share',
  // Before the watchlist and the snapshot: the first button of the right-hand group
  order: 780,
  strings,
  css: CSS,
  setup(ctx) {
    const { C, T, ui } = ctx;
    const cfg = ctx.config || {};
    const provider = ctx.provider('share');
    const brand = brandOf(ctx.opts.brand);
    const nav = () => globalThis.navigator || {};
    const ICON = {
      share: ui.icon(`<path d="M7.500 9l5-3M7.500 11l5 3"/><circle cx="5.500" cy="10" r="2"/><circle cx="14.500" cy="5" r="2"/><circle cx="14.500" cy="15" r="2"/>`),
      link: ui.icon('<path d="M8.500 11.500a3 3 0 004.200 0l3-3a3 3 0 00-4.200-4.200l-1 1"/><path d="M11.500 8.500a3 3 0 00-4.200 0l-3 3a3 3 0 004.200 4.200l1-1"/>'),
      copy: ui.icon('<rect x="7" y="7" width="9" height="9" rx="1.500"/><path d="M13 7V5.500A1.500 1.500 0 0011.500 4h-6A1.500 1.500 0 004 5.500v6A1.500 1.500 0 005.500 13H7"/>'),
      down: ui.icon('<path d="M10 3v9M6.500 8.500L10 12l3.500-3.500"/><path d="M4 16h12"/>'),
      send: ui.icon('<path d="M10 12V3M6.500 6.500L10 3l3.500 3.500"/><path d="M5 10v5.500h10V10"/>'),
    };

    // ---------------------------------------------------------------- data
    // "Whole tab" in the menu: on by default, for the tab of several charts only
    let whole = cfg.tab !== false;
    const many = () => ctx.cells().length > 1;
    const wholeOf = (cell) => whole && many() && ctx.cells().includes(cell);
    // → { data, notes }: `data` is what leaves the page, `notes` — phrases the modules have for the user
    function build(cell, all = wholeOf(cell)) {
      if (!cell) return null;
      const base = sharePayload(cell.st, ctx.state.draw[cell.st.ref]);
      const t = ctx.tab();
      if (all && t) {
        const tab = shareTab(t.layout, ctx.cells().indexOf(cell), ctx.cells().map((c) => c.st), (ref) => ctx.state.draw[ref]);
        if (tab) base.tab = tab;
      }
      const out = ctx.pipe('share:payload', base, cell);
      // Whatever the filters returned is cleaned again: the payload leaves the page
      const st = ctx.normCell(out?.cell);
      if (!st) return null;
      const data = { v: SHARE_VERSION, cell: st, draw: cleanDrawings(out.draw) };
      const notes = (Array.isArray(out.notes) ? out.notes : []).filter((t) => typeof t === 'string' && t.trim()).slice(0, SHARE_LIMITS.notes).map((t) => t.trim().slice(0, SHARE_LIMITS.note));
      if (base.tab) {
        const tab = cleanTab(out.tab, st.ref);
        // A tab too big for a link goes as its active chart: the user is told
        if (tab && JSON.stringify({ ...data, tab }).length <= SHARE_LIMITS.tabChars) data.tab = tab;
        else if (notes.length < SHARE_LIMITS.notes) notes.push(T('The whole tab does not fit in a link: it opens this chart only.'));
      }
      const x = cleanExtras(out.x);
      if (x) data.x = x;
      return { data, notes };
    }
    // The tab part after the filters, cleaned: every chart through the normalizers, the drawings capped
    function cleanTab(raw, ownRef) {
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cells) || !ctx.layouts.size(raw.layout) || raw.cells.length !== ctx.layouts.size(raw.layout)) return null;
      const on = raw.on;
      if (!Number.isInteger(on) || on < 0 || on >= raw.cells.length) return null;
      const cells = raw.cells.map((c, i) => (i === on ? null : ctx.normCell(c)));
      if (cells.some((c, i) => i !== on && !c)) return null;
      const draw = {};
      const refs = new Set(cells.filter(Boolean).map((c) => c.ref));
      for (const [ref, list] of Object.entries(raw.draw && typeof raw.draw === 'object' ? raw.draw : {})) {
        if (ref === ownRef || !refs.has(ref)) continue;
        const d = cleanDrawings(list);
        if (d.length) draw[ref] = d;
      }
      return { layout: raw.layout, on, cells, draw };
    }
    const payload = (cell = ctx.active()) => build(cell)?.data || null;
    const titleOf = (cell) => {
      const cap = captionOf(cell, ctx.L);
      return `${cap.name ? `${cap.name} (${cap.sym})` : cap.sym} — ${cap.tf}`;
    };
    // The link of the chart as it stands; asked again only after the chart changed
    let last = null;
    async function link(cell = ctx.active()) {
      if (!provider) throw new Error('share: no provider');
      // A module that is still loading (lazy.js) adds its part of the payload only once it is set up
      await Promise.all([].concat(ctx.pipe('share:wait', []) || []));
      const built = build(cell);
      if (!built) throw new Error('share: no chart');
      const { data, notes } = built;
      const key = JSON.stringify(data);
      if (last?.key === key) return last.url;
      const got = linkOf(await provider(data));
      if (!got) throw new Error('share: no link');
      const url = new URL(got, globalThis.location?.href || 'http://localhost/').href;
      last = { key, url, notes };
      ctx.emit('share:link', { url, payload: data, notes });
      return url;
    }
    const image = (cell = ctx.active()) => snapshotBlob(ctx, { cells: wholeOf(cell) ? ctx.cells() : [cell], brand, header: cfg.header !== false });
    const fileOf = (cell) => `${ui.fileBase(cell)}.png`;

    // Adds a shared chart (or a shared tab) to the user's own layout as a new tab
    function open(raw) {
      const first = ctx.normCell(raw && typeof raw === 'object' ? raw.cell : null);
      if (!first || ctx.state.tabs.length >= C.LIMITS.tabs) return false;
      const state = ctx.state;
      // A shared tab comes as a tab while all tabs together stay within LIMITS.charts, else as its active chart
      const charts = state.tabs.reduce((sum, t) => sum + t.cells.length, 0);
      let tab = cleanTab(raw.tab, first.ref);
      if (tab && charts + tab.cells.length > C.LIMITS.charts) tab = null;
      // The modules take their extras in (the texts of formula scripts become the
      // user's own) and may adjust the chart to what they kept — before it is added
      const got = ctx.pipe('share:accept', { v: SHARE_VERSION, cell: first, draw: cleanDrawings(raw.draw), x: cleanExtras(raw.x) || {}, ...(tab ? { tab } : {}) });
      const cell = ctx.normCell(got?.cell) || first;
      // A filter may adjust the other charts of the tab too (the ids of the scripts on them)
      const kept = tab && Array.isArray(got?.tab?.cells) && got.tab.cells.length === tab.cells.length ? { ...tab, cells: got.tab.cells.map((c, i) => (i === tab.on ? null : c)) } : tab;
      const list = tab ? tabCells({ cell, tab: kept }).map((c) => ctx.normCell(c) || cell) : [cell];
      const fresh = tab ? { id: C.newId(), layout: tab.layout, cells: list, on: tab.on } : { id: C.newId(), layout: '1', cells: [cell], on: 0 };
      state.tabs.push(fresh);
      state.cur = fresh.id;
      const draws = drawingsOf({ cell, draw: got?.draw, ...(tab ? { tab: { ...tab, draw: got?.tab?.draw || tab.draw } } : {}) });
      for (const [ref, d] of Object.entries(draws)) {
        if (d.length && (state.draw[ref] || Object.keys(state.draw).length < C.LIMITS.drawRefs)) state.draw[ref] = mergeDrawings(state.draw[ref], d);
      }
      const draw = draws[cell.ref] || [];
      ctx.save();
      ctx.rebuild();
      ctx.emit('share:open', { cell, draw });
      return true;
    }

    // ---------------------------------------------------------------- menu
    const canSystem = () => typeof nav().share === 'function';
    // Rich clipboard (ClipboardItem): pictures, and text handed over as a promise
    const canCopyImage = () => Boolean(globalThis.ClipboardItem && nav().clipboard?.write);
    function fill(box, cell, refit) {
      const cap = captionOf(cell, ctx.L);
      const head = ui.el('div', 'fc-share-head', `<b>${ui.esc(cap.sym)}</b> · ${ui.esc(cap.tf)}`);
      // A tab of several charts: share it whole (the layout and every chart) or this chart only.
      // A change makes a new link and a new picture: the menu is filled anew
      let tabRow = null;
      if (many() && ctx.cells().includes(cell)) {
        tabRow = ui.btn(`fc-mi fc-share-tab${whole ? ' on' : ''}`, `<span class="fc-share-box"></span><span>${ui.esc(T('Whole tab'))} (${ctx.cells().length})</span>`);
        tabRow.setAttribute('aria-pressed', String(whole));
        tabRow.title = T('The link and the picture carry every chart of this tab and its layout');
        tabRow.addEventListener('click', () => {
          whole = !whole;
          box.textContent = '';
          fill(box, cell, refit);
          refit();
        });
      }
      const field = ui.el('input', 'fc-share-url');
      field.type = 'text';
      field.readOnly = true;
      field.hidden = true;
      field.setAttribute('aria-label', T('Link to this chart'));
      field.addEventListener('focus', () => field.select?.());
      const noteEl = ui.el('div', 'fc-share-note');
      noteEl.setAttribute('role', 'status');
      noteEl.hidden = true;
      const note = (text, kind = '') => {
        noteEl.textContent = text || '';
        noteEl.className = `fc-share-note${kind ? ` ${kind}` : ''}`;
        noteEl.hidden = !text;
        refit();
      };
      const showUrl = (url) => {
        field.value = url;
        field.hidden = false;
        refit();
      };
      // A provider may explain a refusal in its own words (error.note)
      const why = (e, fallback) => note(typeof e?.note === 'string' && e.note ? e.note.slice(0, 200) : fallback, 'bad');
      const item = (icon, label, run) => {
        const b = ui.btn('fc-mi', `${icon}<span>${ui.esc(label)}</span>`);
        b.addEventListener('click', () => run(b));
        return b;
      };
      const busy = async (b, job) => {
        b.disabled = true;
        try {
          await job;
        } finally {
          b.disabled = false;
        }
      };

      const items = [];
      if (canSystem()) {
        // The share sheet wants a fresh click. Preparing the link and the
        // picture takes a moment, so a browser may refuse the first call —
        // then the item turns into "tap again" with everything ready
        let ready = null;
        const send = (data) =>
          nav().share(data).then(() => {
            ctx.emit('share:image', { how: 'system' });
            ui.closePop();
          });
        items.push(
          item(ICON.send, T('Share via…'), (b) => {
            if (ready) return send(ready).catch((e) => e?.name === 'AbortError' || note(T('Could not share'), 'bad'));
            note(T('Preparing…'));
            return busy(
              b,
              (async () => {
                const [url, blob] = await Promise.all([provider ? link(cell).catch(() => '') : '', image(cell).catch(() => null)]);
                const data = { title: titleOf(cell) };
                if (url) {
                  data.url = url;
                  showUrl(url);
                }
                const file = blob && typeof File === 'function' ? new File([blob], fileOf(cell), { type: 'image/png' }) : null;
                let files = false;
                try {
                  files = Boolean(file && nav().canShare?.({ files: [file] }));
                } catch {
                  files = false;
                }
                if (files) data.files = [file];
                if (!data.url && !data.files) return note(T('Could not share'), 'bad');
                try {
                  await send(data);
                } catch (e) {
                  if (e?.name === 'AbortError') return note('');
                  if (e?.name !== 'NotAllowedError') return note(T('Could not share'), 'bad');
                  ready = data;
                  b.classList.add('go');
                  note(T('Ready — tap the button once more'));
                }
              })()
            );
          })
        );
      }
      if (provider) {
        items.push(
          item(ICON.link, T('Copy link'), (b) => {
            note(T('Preparing…'));
            const job = link(cell);
            // Some browsers hand out the clipboard only inside the click:
            // give it a promise now and the text when the link is ready
            let wrote = null;
            try {
              if (canCopyImage()) wrote = nav().clipboard.write([new ClipboardItem({ 'text/plain': job.then((url) => new Blob([url], { type: 'text/plain' })) })]);
            } catch {
              wrote = null;
            }
            wrote?.catch(() => {});
            return busy(
              b,
              job.then(
                async (url) => {
                  showUrl(url);
                  let ok = false;
                  try {
                    if (wrote) {
                      await wrote;
                      ok = true;
                    }
                  } catch {
                    ok = false;
                  }
                  if (!ok) {
                    try {
                      await nav().clipboard.writeText(url);
                      ok = true;
                    } catch {
                      ok = false;
                    }
                  }
                  // What a module had to leave out of the link is said next to the result
                  const more = last?.url === url && last.notes?.length ? last.notes.join(' ') : '';
                  if (ok) note(more ? `${T('Link copied')}. ${more}` : T('Link copied'), 'ok');
                  else {
                    note(T('Copy the link from the field'));
                    field.focus?.();
                  }
                },
                (e) => why(e, T('Could not create the link'))
              )
            );
          })
        );
      }
      if (canCopyImage()) {
        items.push(
          item(ICON.copy, T('Copy image'), (b) => {
            note(T('Preparing…'));
            const job = image(cell);
            let wrote;
            try {
              wrote = nav().clipboard.write([new ClipboardItem({ 'image/png': job })]);
            } catch {
              wrote = job.then((blob) => nav().clipboard.write([new ClipboardItem({ 'image/png': blob })]));
            }
            job.catch(() => {});
            return busy(
              b,
              wrote.then(
                () => {
                  note(T('Image copied'), 'ok');
                  ctx.emit('share:image', { how: 'copy' });
                },
                () => note(T('Could not copy the image'), 'bad')
              )
            );
          })
        );
      }
      items.push(
        item(ICON.down, T('Download image'), (b) =>
          busy(
            b,
            image(cell).then(
              (blob) => {
                const url = URL.createObjectURL(blob);
                ui.download(url, fileOf(cell));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
                ctx.emit('share:image', { how: 'download' });
              },
              // The composed picture failed: the plain one from the engine still works
              () => ui.download(cell.chart.getConvertPictureUrl(true, 'png', ctx.theme.bg()), fileOf(cell))
            )
          )
        )
      );
      box.append(head, ...(tabRow ? [tabRow] : []), ...items, field, noteEl);
    }
    const menu = (anchor) => {
      const cell = ctx.active();
      if (!cell) return;
      let pop = null;
      // The menu grows when the link and the note appear, and the terminal may
      // be taller than a phone screen: keep the menu inside the terminal and in view
      const refit = () => {
        if (!pop?.getBoundingClientRect) return;
        // The menu's own parent: the terminal, or the layer above the page of an embedded chart
        const over = pop.getBoundingClientRect().bottom - ((pop.parentNode?.getBoundingClientRect ? pop.parentNode : ctx.root).getBoundingClientRect().bottom - 6);
        if (over > 0) pop.style.top = `${Math.max(6, (Number.parseFloat(pop.style.top) || 0) - over)}px`;
        pop.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      };
      pop = ui.openPop(anchor, 'fc-menu fc-share', (box) => fill(box, cell, refit));
      refit();
    };

    // On a narrow bar the shell moves the button to its "More" menu and opens the menu under it
    ui.topButton({ side: 'right', icon: ICON.share, title: T('Share'), priority: 30, onClick: (b) => menu(b) });

    // wholeTab() — is "Whole tab" chosen; wholeTab(false) — share the active chart only
    const wholeTab = (on) => {
      if (on !== undefined) whole = Boolean(on);
      return whole;
    };
    ctx.expose({ share: { payload: () => payload(), link: () => link(), image: () => image(), open, wholeTab, canLink: Boolean(provider) } });
  },
};
