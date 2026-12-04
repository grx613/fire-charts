// Fire Charts — the declaration of the pack "fibtools" (features/fibtools.js):
// the Fibonacci tools beyond the retracement, the extension and the channel.
// Loaded with the terminal: names, titles, icons and settings of the tools, so
// they stand in the group "Fibonacci" of the left toolbar before the pack's
// code arrives (docs/FEATURES.md, "A pack of drawing tools"). The module itself
// adds the same tools with the same fields.
import strings from './fibtools.i18n.js';

// Default levels: [value, color ('' — the palette of the tool), 1 shown / 0 not]
const on = (...vs) => vs.map((v) => [v, '', 1]);
const off = (...vs) => vs.map((v) => [v, '', 0]);
export const FIB_TOOL_DEFAULTS = Object.freeze({
  fibTimeZone: [...on(0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89), ...off(144)],
  fibTrendTime: [...on(0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618, 3, 3.618, 4.236)],
  fibSpeedFan: [...on(0, 0.25, 0.382, 0.5, 0.618, 0.75, 1)],
  fibSpeedArcs: [...on(0.236, 0.382, 0.5, 0.618, 0.786, 1), ...off(1.618, 2.618, 3.618, 4.236)],
  fibCircles: [...on(0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236)],
  fibWedge: [...on(0.236, 0.382, 0.5, 0.618, 0.786, 1)],
});

// Fill: bgDefault 1 — the bands are on by default (the arcs have none until the user switches it on)
const LEVELED = ['line', 'levels', 'fill', 'text'];

export default {
  name: 'fibtools',
  order: 625,
  tools: [
    { group: 'fib', sub: 'Time', name: 'fibTimeZone', title: 'Fibonacci time zones', icon: '<path d="M3 3v14M6 3v14M9 3v14M13 3v14M18 3v14"/>', settings: LEVELED, levels: FIB_TOOL_DEFAULTS.fibTimeZone, bgDefault: 1 },
    { group: 'fib', sub: 'Time', name: 'fibTrendTime', title: 'Trend-based Fibonacci time', icon: '<path d="M2 15l4-8 4 5" stroke-dasharray="1.6 1.6"/><path d="M10 3v14M13 3v14M17 3v14"/>', settings: LEVELED, levels: FIB_TOOL_DEFAULTS.fibTrendTime, bgDefault: 1 },
    { group: 'fib', sub: 'Fans and arcs', name: 'fibSpeedFan', title: 'Fibonacci speed resistance fan', icon: '<path d="M3 17L17 3M3 17L17 8M3 17L17 13M3 17L8 3M3 17L13 3"/>', settings: LEVELED, levels: FIB_TOOL_DEFAULTS.fibSpeedFan, bgDefault: 1 },
    { group: 'fib', sub: 'Fans and arcs', name: 'fibSpeedArcs', title: 'Fibonacci speed resistance arcs', icon: '<path d="M3 16a3 3 0 016 0M3 16a6 6 0 0112 0"/><path d="M3 16L15 4" stroke-dasharray="1.6 1.6"/>', settings: LEVELED, levels: FIB_TOOL_DEFAULTS.fibSpeedArcs },
    { group: 'fib', sub: 'Fans and arcs', name: 'fibCircles', title: 'Fibonacci circles', icon: '<circle cx="10" cy="10" r="2.5"/><circle cx="10" cy="10" r="5"/><circle cx="10" cy="10" r="7.5"/>', settings: ['line', 'levels', 'text'], levels: FIB_TOOL_DEFAULTS.fibCircles },
    { group: 'fib', sub: 'Fans and arcs', name: 'fibSpiral', title: 'Fibonacci spiral', icon: '<path d="M10 10a1 1 0 011 1 2 2 0 01-2 2 3 3 0 01-3-3 5 5 0 015-5 7 7 0 017 7"/>', settings: ['line', 'text'] },
    { group: 'fib', sub: 'Fans and arcs', name: 'fibWedge', title: 'Fibonacci wedge', icon: '<path d="M3 16L17 4M3 16h14"/><path d="M8 16a5 5 0 00-.8-3M13 16a10 10 0 00-1.6-6"/>', settings: LEVELED, levels: FIB_TOOL_DEFAULTS.fibWedge, bgDefault: 1 },
  ],
  strings,
};
