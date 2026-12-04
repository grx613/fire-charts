// Fire Charts — drawings from a screenshot (experimental). The user gives a
// picture of a chart from any terminal; the host reads it (provider `markup`:
// Blob → the geometry in pixels, see markup-ui.js) and the module lays the
// drawings onto the active chart: a preview first, then real drawings through
// ctx.addDrawings. Without the provider the module does nothing. The panel and
// the geometry load on the first click (markup-ui.js, markup-geo.js).
import strings from './markup.i18n.js';

const ICON = '<rect x="2.5" y="4" width="15" height="12" rx="1.5"/><path d="M5 13l3.500-3.500 2.500 2 4-4.500"/><path d="M13 4V1.500M11.500 3l1.500-1.500L14.500 3"/>';

export const CSS = `.fc-markup .fc-panel-b { padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; overflow: auto; }
.fc-markup p { margin: 0; line-height: 1.35; }
.fc-markup-exp { align-self: flex-start; font-size: 11px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--fc-accent); color: var(--fc-accent); }
.fc-markup-warn { color: var(--fc-muted); font-size: 12px; }
.fc-markup-drop { border: 1px dashed var(--fc-line); border-radius: var(--fc-radius, 6px); padding: 14px 10px; text-align: center; color: var(--fc-muted); font-size: 12px; display: flex; flex-direction: column; gap: 8px; align-items: center; }
.fc-markup-drop.on { border-color: var(--fc-accent); color: var(--fc-text); }
.fc-markup-list { display: flex; flex-direction: column; gap: 2px; }
.fc-markup-list label { display: flex; gap: 6px; align-items: flex-start; font-size: 12px; padding: 3px 2px; cursor: pointer; }
.fc-markup-list label.off { color: var(--fc-muted); cursor: default; }
.fc-markup-row { display: flex; gap: 6px; flex-wrap: wrap; }
.fc-markup .fc-markup-row .fc-tb, .fc-markup-drop .fc-tb, .fc-markup a.fc-tb { border: 1px solid var(--fc-line); border-radius: var(--fc-radius, 6px); padding: 4px 10px; text-decoration: none; }
.fc-markup .fc-tb.on, .fc-markup-drop .fc-tb { border-color: var(--fc-accent); color: var(--fc-accent); }
.fc-markup .fc-tb:disabled { opacity: .5; }
.fc-markup-err { color: var(--fc-down); }
.fc-markup-file { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.fc-side.fc-markup-solo > .fc-panel:not(.fc-markup) { display: none; }
@media (max-width: 640px) {
  .fc-side.fc-markup-solo { top: auto; left: 0; right: 0; bottom: 0; width: auto; height: 46%; border-left: 0; border-top: 1px solid var(--fc-line); box-shadow: 0 -12px 32px rgba(0, 0, 0, .4); }
}`;

export default {
  name: 'markup',
  order: 560,
  strings,
  css: CSS,
  setup(ctx) {
    const send = ctx.provider('markup');
    if (typeof send !== 'function') return;
    let panel = null;
    const load = () =>
      (panel ||= import('../markup-ui.js')
        .then((m) => m.createMarkupPanel(ctx, send))
        .catch((e) => {
          panel = null;
          throw e;
        }));
    const open = (cell) => load().then((p) => p.open(cell || ctx.active()));
    ctx.ui.topButton({
      icon: ctx.ui.icon(ICON),
      title: ctx.T('Drawings from a screenshot'),
      label: ctx.T('Screenshot'),
      priority: 35,
      onClick: (button, cell) => void open(cell).catch((e) => ctx.opts.onError?.(e, 'markup')),
    });
    ctx.expose({ markup: { open: () => open(ctx.active()) } });
  },
};
