// Fire Charts — the declaration of the pack "draw-shapes" (docs/FEATURES.md, "A pack of
// drawing tools"): its tools stand on the toolbar from the start, the code that draws them
// (features/draw-shapes.js) comes with import() when one is picked, the group "Shapes" is
// opened or a chart has such a drawing. Titles and sections only — the module adds the
// same tools from this list, so the two cannot disagree.
import strings from './draw-shapes.i18n.js';

export default {
  name: 'draw-shapes',
  order: 620,
  // The brush of the core is drawn by this pack (thinning, the freehand budget): it waits for the pack too
  takes: ['brush'],
  tools: [
    { group: 'shapes', sub: 'More shapes', name: 'ellipse', title: 'Ellipse', icon: '<ellipse cx="10" cy="10" rx="7.5" ry="4.5" transform="rotate(-20 10 10)"/>', settings: ['line', 'fill', 'text'] },
    { group: 'shapes', sub: 'More shapes', name: 'rotatedRect', title: 'Rotated rectangle', icon: '<path d="M3 12l9-7 5 6-9 7z"/>', settings: ['line', 'fill', 'text'] },
    { group: 'shapes', sub: 'Lines and curves', name: 'polyline', title: 'Polyline', icon: '<path d="M3 15l4-9 5 6 5-8"/>', settings: ['line', 'fill'] },
    { group: 'shapes', sub: 'Lines and curves', name: 'pathLine', title: 'Path', icon: '<path d="M3 15l4-9 5 6 4-7"/><path d="M13 4.5l3 .5.3 3"/>', settings: ['line'] },
    { group: 'shapes', sub: 'Lines and curves', name: 'arcLine', title: 'Arc', icon: '<path d="M3 15a8 8 0 0114 0"/>', settings: ['line', 'text'] },
    { group: 'shapes', sub: 'Lines and curves', name: 'curveLine', title: 'Curve', icon: '<path d="M3 15Q8 2 17 13"/>', settings: ['line', 'text'] },
    { group: 'shapes', sub: 'Lines and curves', name: 'doubleCurve', title: 'Double curve', icon: '<path d="M2 13C6 0 12 22 18 7"/>', settings: ['line', 'text'] },
    { group: 'shapes', sub: 'Freehand', name: 'highlighter', title: 'Highlighter', icon: '<path d="M3 14c3-2 5-6 8-6s3 4 6 2"/><path d="M3 17h14" stroke-width="3" opacity=".45"/>', settings: ['line'] },
  ],
  strings,
};
