// Fire Charts — the declaration of the pack "draw-patterns" (docs/FEATURES.md, "A pack of
// drawing tools"): the Cypher, two more Elliott waves and the cycle tools. The code that
// draws them (features/draw-patterns.js) comes with import() when one is picked, the group
// "Patterns" is opened or a chart has such a drawing. The module adds the same tools from this list.
import strings from './draw-patterns.i18n.js';

export default {
  name: 'draw-patterns',
  order: 621,
  tools: [
    { group: 'patterns', sub: 'Harmonic patterns', name: 'cypherPattern', title: 'Cypher pattern', icon: '<path d="M2 15l4-11 4 6 4-9 4 9"/><path d="M2 15l8-5M2 15l12-14" stroke-dasharray="2 2"/>', settings: ['line', 'fill'] },
    { group: 'patterns', sub: 'Elliott waves', name: 'elliottDoubleCombo', title: 'Elliott double combination (W-X-Y)', icon: '<path d="M2 5l5 9 4-5 6 8"/>', settings: ['line'] },
    { group: 'patterns', sub: 'Elliott waves', name: 'elliottTripleCombo', title: 'Elliott triple combination (W-X-Y-X-Z)', icon: '<path d="M2 4l4 8 3-4 3 7 3-4 3 6"/>', settings: ['line'] },
    { group: 'patterns', sub: 'Cycles', name: 'cyclicLines', title: 'Cyclic lines', icon: '<path d="M3 3v14M8 3v14M13 3v14M18 3v14"/>', settings: ['line'] },
    { group: 'patterns', sub: 'Cycles', name: 'timeCycles', title: 'Time cycles', icon: '<path d="M2 15a3 3 0 016 0a3 3 0 016 0a3 3 0 016 0"/>', settings: ['line'] },
    { group: 'patterns', sub: 'Cycles', name: 'sineLine', title: 'Sine line', icon: '<path d="M2 10c2-7 4-7 6 0s4 7 6 0 4-7 6 0"/>', settings: ['line'] },
  ],
  strings,
};
