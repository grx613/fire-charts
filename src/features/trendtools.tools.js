// Fire Charts — the declaration of the pack "trendtools" (draw-packs.js;
// docs/FEATURES.md, "A pack of drawing tools"): the info line, the trend
// angle, the cross line, the arrow marker, the regression trend, flat top /
// bottom and the disjoint channel. Loaded with the terminal — names, titles,
// icons and settings only; the code that draws them is features/trendtools.js.
import strings from './trendtools.i18n.js';

export const TREND_ICONS = {
  infoLine: '<path d="M3 16L15 6"/><circle cx="3" cy="16" r="1.5" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.5" fill="currentColor" stroke="none"/><path d="M11 13h6M11 16h4"/>',
  trendAngle: '<path d="M3 16L15 5"/><path d="M3 16h14" stroke-dasharray="1.6 1.6"/><path d="M10 16a7 7 0 00-1.900-4.800"/>',
  crossLine: '<path d="M10 2v16M2 10h16"/><circle cx="10" cy="10" r="1.6" fill="currentColor" stroke="none"/>',
  arrowMarker: '<path d="M3 15.500l8-8-2.200-2.200H16v7.200l-2.200-2.200-8 8z" fill="currentColor" fill-opacity=".25"/>',
  regressionTrend: '<path d="M3 13l14-6M3 9.500l14-6M3 16.500l14-6"/>',
  flatChannel: '<path d="M3 15L17 8"/><path d="M3 4h14"/><path d="M3 4v11M17 4v4" stroke-dasharray="1.4 1.6"/>',
  disjointChannel: '<path d="M3 9l14-5M3 12l14 5"/>',
};
/** Tools of the pack: group, name, English title, settings of the drawing window, default sides. */
export const TREND_DECL = [
  { group: 'lines', name: 'infoLine', title: 'Info line', settings: ['line', 'extend', 'text'], ends: [0, 0] },
  { group: 'lines', name: 'trendAngle', title: 'Trend angle', settings: ['line', 'extend', 'text'], ends: [0, 0] },
  { group: 'lines', name: 'crossLine', title: 'Cross line', settings: ['line'] },
  { group: 'lines', name: 'arrowMarker', title: 'Arrow marker', settings: ['line', 'fill', 'text'], bgDefault: 1 },
  { group: 'channels', name: 'regressionTrend', title: 'Regression trend', settings: ['line', 'fill', 'extend', 'text'], ends: [0, 0], bgDefault: 1 },
  { group: 'channels', name: 'flatChannel', title: 'Flat top/bottom', settings: ['line', 'fill', 'extend', 'text'], ends: [0, 1], bgDefault: 1 },
  { group: 'channels', name: 'disjointChannel', title: 'Disjoint channel', settings: ['line', 'fill', 'extend', 'text'], ends: [0, 1], bgDefault: 1 },
];

export default {
  name: 'trendtools',
  order: 611,
  tools: TREND_DECL.map((t) => ({ ...t, icon: TREND_ICONS[t.name] })),
  // The titles come from the module's dictionary — the same phrases, no second copy to keep in step
  strings,
};
