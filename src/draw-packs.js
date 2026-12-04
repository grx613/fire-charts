// Fire Charts — packs of drawing tools that load on demand. A pack's tools
// stand on the left toolbar from the start (their names, titles, icons and
// groups come from a small declaration file); the code that draws them is
// fetched with import() only when the user picks one of them, opens their
// group, or a chart already has such a drawing. One line per pack:
//
//   export const pitchforks = drawPack({ ...pitchforksDecl, load: () => import('./features/pitchforks.js') });
//
// with `import pitchforksDecl from './features/pitchforks.tools.js';` above it.
// How to write a pack — docs/FEATURES.md, "A pack of drawing tools". A host
// switches a pack off like any module: features: { pitchforks: false }.
import { drawPack } from './plugins.js';
import trendtoolsDecl from './features/trendtools.tools.js';
import pitchforksDecl from './features/pitchforks.tools.js';
import notesDecl from './features/notes.tools.js';
import forecastDecl from './features/forecast.tools.js';

// Lines and channels: info line, trend angle, cross line, arrow marker, regression trend, flat top/bottom, disjoint channel
export const trendtools = drawPack({ ...trendtoolsDecl, load: () => import('./features/trendtools.js') });
// Pitchforks: Andrews, Schiff, modified Schiff, inside, pitchfan
export const pitchforks = drawPack({ ...pitchforksDecl, load: () => import('./features/pitchforks.js') });

import drawShapesDecl from './features/draw-shapes.tools.js';
import drawPatternsDecl from './features/draw-patterns.tools.js';
// Shapes, curves, polyline and path, highlighter; the brush it takes over (thinning, the freehand budget)
export const drawShapes = drawPack({ ...drawShapesDecl, load: () => import('./features/draw-shapes.js') });
// Cypher, Elliott combinations, cyclic lines, time cycles, sine line
export const drawPatterns = drawPack({ ...drawPatternsDecl, load: () => import('./features/draw-patterns.js') });

// Fibonacci: time zones, trend-based time, the speed resistance fan and arcs, circles, the spiral, the wedge
import fibtoolsDecl from './features/fibtools.tools.js';
export const fibtools = drawPack({ ...fibtoolsDecl, load: () => import('./features/fibtools.js') });

// Gann: the box, the square, the fixed square, the fan
import gannDecl from './features/gann.tools.js';
export const gann = drawPack({ ...gannDecl, load: () => import('./features/gann.js') });

// Annotations: notes, callouts, comments, price tags and notes, signposts, pins, flags, arrow marks, icons, emoji, tables (some pinned to the screen)
export const notes = drawPack({ ...notesDecl, load: () => import('./features/notes.js') });
// Forecast and measurement: anchored VWAP and volume profile, forecast, bars pattern, ghost feed, sector, date and price range
export const forecast = drawPack({ ...forecastDecl, load: () => import('./features/forecast.js') });
