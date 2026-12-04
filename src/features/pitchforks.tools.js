// Fire Charts — the declaration of the pack "pitchforks" (draw-packs.js;
// docs/FEATURES.md, "A pack of drawing tools"): Andrews' pitchfork, Schiff,
// modified Schiff, the inside pitchfork and the pitchfan. Loaded with the
// terminal — names, titles, icons, settings and default levels only; the code
// that draws them is features/pitchforks.js.
import strings from './pitchforks.i18n.js';

// A pitchfork as one reads it: a handle to the middle of a crossbar and three parallel tines from the
// crossbar (until 03.12.2026 the three "tines" spread like a fan — a reader saw a broken icon on the toolbar)
export const PITCHFORK_ICONS = {
  pitchfork: '<path d="M3 17l5-5"/><path d="M6 9l4 6"/><path d="M6 9l8-4.500M8 12l8-4.500M10 15l8-4.500"/>',
  schiffPitchfork: '<path d="M3 17v-4.500L8 12"/><path d="M6 9l4 6"/><path d="M6 9l8-4.500M8 12l8-4.500M10 15l8-4.500"/>',
  modSchiffPitchfork: '<path d="M3 17l2.500-4.500L8 12"/><path d="M6 9l4 6"/><path d="M6 9l8-4.500M8 12l8-4.500M10 15l8-4.500"/>',
  insidePitchfork: '<path d="M3 17l5-5"/><path d="M6 9l4 6"/><path d="M8 12l8-4.500"/><path d="M6 9l8-4.500M10 15l8-4.500" stroke-dasharray="1.600 1.600"/>',
  pitchfan: '<path d="M3 16L17 3M3 16l14-6M3 16l14 1"/><path d="M11 5l2 11"/>',
};
/**
 * Default levels of the window "Levels": shares of the half-width P2–P3 on
 * each side of the median — [value, color ('' — the drawing's), shown].
 * Shown: 0.5 and 1 (the tines through P2 and P3).
 */
export const PITCHFORK_DEFAULT_LEVELS = [[0.25, '', 0], [0.382, '', 0], [0.5, '', 1], [0.618, '', 0], [0.75, '', 0], [1, '', 1], [1.5, '', 0], [1.75, '', 0], [2, '', 0]];
export const PITCHFORK_DECL = [
  { name: 'pitchfork', title: 'Pitchfork' },
  { name: 'schiffPitchfork', title: 'Schiff pitchfork' },
  { name: 'modSchiffPitchfork', title: 'Modified Schiff pitchfork' },
  { name: 'insidePitchfork', title: 'Inside pitchfork' },
  { name: 'pitchfan', title: 'Pitchfan' },
].map((t) => ({ group: 'pitchforks', ...t, settings: ['line', 'fill', 'levels', 'text'], levels: PITCHFORK_DEFAULT_LEVELS, bgDefault: 1 }));

export default {
  name: 'pitchforks',
  order: 612,
  tools: PITCHFORK_DECL.map((t) => ({ ...t, icon: PITCHFORK_ICONS[t.name] })),
  // The titles come from the module's dictionary — the same phrases, no second copy to keep in step
  strings,
};
