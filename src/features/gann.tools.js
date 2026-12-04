// Fire Charts — the declaration of the pack "gann" (features/gann.js): the
// Gann box, the Gann squares and the Gann fan in the group "Gann" of the left
// toolbar, before the pack's code arrives (docs/FEATURES.md, "A pack of drawing
// tools"). The module itself adds the same tools with the same fields.
import strings from './gann.i18n.js';

const on = (...vs) => vs.map((v) => [v, '', 1]);
export const GANN_DEFAULTS = Object.freeze({
  gannBox: on(0, 0.25, 0.382, 0.5, 0.618, 0.75, 1),
  // The angles of the fan as price per time: 1x8 = 0.125 … 8x1 = 8
  gannFan: on(0.125, 0.25, 1 / 3, 0.5, 1, 2, 3, 4, 8).map(([v, c, o]) => [Math.round(v * 1e6) / 1e6, c, o]),
});

export default {
  name: 'gann',
  order: 630,
  tools: [
    { group: 'gann', name: 'gannBox', title: 'Gann box', icon: '<rect x="3" y="4" width="14" height="12"/><path d="M3 8h14M3 12h14M7 4v12M12 4v12" stroke-dasharray="1.4 1.4"/>', settings: ['line', 'levels', 'fill', 'text'], levels: GANN_DEFAULTS.gannBox, bgDefault: 1 },
    { group: 'gann', name: 'gannSquareFixed', title: 'Gann square fixed', icon: '<rect x="3.5" y="3.5" width="13" height="13"/><path d="M3.5 16.5L16.5 3.5M3.5 16.5L10 3.5M3.5 16.5L16.5 10"/>', settings: ['line', 'fill', 'text'], bgDefault: 1 },
    { group: 'gann', name: 'gannSquare', title: 'Gann square', icon: '<rect x="2.5" y="5" width="15" height="11"/><path d="M2.5 16L17.5 5M2.5 16a8 8 0 017.500-6"/>', settings: ['line', 'fill', 'text'], bgDefault: 1 },
    { group: 'gann', name: 'gannFan', title: 'Gann fan', icon: '<path d="M3 17L17 3M3 17L17 10M3 17L10 3M3 17L17 14M3 17L6 3"/>', settings: ['line', 'levels', 'fill', 'text'], levels: GANN_DEFAULTS.gannFan, bgDefault: 1 },
  ],
  strings,
};
