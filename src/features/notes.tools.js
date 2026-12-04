// Fire Charts — the declaration of the pack "notes" (draw-packs.js;
// docs/FEATURES.md, "A pack of drawing tools"): notes, callouts, comments,
// price tags and notes, signposts, pins, flags, arrow marks, icons, emoji and
// tables, some of them pinned to the screen. Loaded with the terminal — names,
// titles, icons and settings only; the code that draws them is features/notes.js.
import strings from './notes.i18n.js';

export const NOTE_ICONS = {
  noteCard: '<path d="M4 3h12v10l-4 4H4z"/><path d="M12 17v-4h4"/>',
  anchoredNote: '<path d="M3 3h10v8l-3 3H3z"/><path d="M15 9v8M12 17h6"/>',
  anchoredText: '<path d="M4 5h9M8.5 5v10"/><path d="M15 9v8M12 17h6"/>',
  callout: '<path d="M8 3h9v7H8z"/><path d="M8 10L3 17"/>',
  commentBubble: '<path d="M3 4h14v9H9l-4 4v-4H3z"/>',
  priceTag: '<path d="M3 4h14v8h-5l-2 4-2-4H3z"/><path d="M7 8h6"/>',
  priceNote: '<path d="M9 4h8v6H9z"/><path d="M9 7L3 14"/><circle cx="3" cy="14" r="1.5"/>',
  signpost: '<path d="M10 9v9"/><path d="M4 3h12v6H4z"/>',
  pinMark: '<path d="M10 18v-7"/><circle cx="10" cy="6.5" r="4.5"/>',
  tableNote: '<rect x="3" y="4" width="14" height="12"/><path d="M3 8h14M3 12h14M8 4v12M13 4v12"/>',
  anchoredTable: '<rect x="2" y="3" width="11" height="10"/><path d="M2 6.5h11M2 10h11M6 3v10"/><path d="M16 9v8M13 17h6"/>',
  flagMark: '<path d="M5 18V3"/><path d="M5 3l11 3.5L5 10z" fill="currentColor" fill-opacity=".3"/>',
  arrowMarkUp: '<path d="M10 3l6 7h-4v7H8v-7H4z"/>',
  arrowMarkDown: '<path d="M10 17l6-7h-4V3H8v7H4z"/>',
  arrowMarkLeft: '<path d="M3 10l7-6v4h7v4h-7v4z"/>',
  arrowMarkRight: '<path d="M17 10l-7-6v4H3v4h7v4z"/>',
  iconMark: '<path d="M10 2.5l2.2 4.6 5 .7-3.6 3.5.9 5L10 14l-4.5 2.3.9-5L2.8 7.8l5-.7z"/>',
  emojiMark: '<circle cx="10" cy="10" r="7"/><path d="M7 12q3 3 6 0"/><path d="M7.5 8h.1M12.5 8h.1"/>',
};

// Cards and tables: color, width of the frame, fill of the card, size and boldness of the text
const CARD = ['line', 'fill', 'font'];
/**
 * Tools of the pack: group, section of the group menu, name, English title,
 * settings of the drawing window; `text: true` — the text is asked for before
 * the first click; `anchor: 'screen'` — the point is held at the screen.
 */
export const NOTE_DECL = [
  { group: 'text', sub: 'Notes', name: 'noteCard', title: 'Note', settings: CARD, text: true },
  { group: 'text', sub: 'Notes', name: 'anchoredNote', title: 'Anchored note', settings: CARD, text: true, anchor: 'screen' },
  { group: 'text', sub: 'Notes', name: 'anchoredText', title: 'Anchored text', settings: CARD, text: true, anchor: 'screen' },
  { group: 'text', sub: 'Notes', name: 'callout', title: 'Callout', settings: CARD, text: true },
  { group: 'text', sub: 'Notes', name: 'commentBubble', title: 'Comment', settings: CARD, text: true },
  { group: 'text', sub: 'Notes', name: 'priceTag', title: 'Price tag', settings: ['line', 'font'] },
  { group: 'text', sub: 'Notes', name: 'priceNote', title: 'Price note', settings: CARD },
  { group: 'text', sub: 'Notes', name: 'signpost', title: 'Signpost', settings: CARD, text: true },
  { group: 'text', sub: 'Notes', name: 'pinMark', title: 'Pin', settings: CARD },
  { group: 'text', sub: 'Notes', name: 'tableNote', title: 'Table', settings: CARD },
  { group: 'text', sub: 'Notes', name: 'anchoredTable', title: 'Anchored table', settings: CARD, anchor: 'screen' },
  { group: 'text', sub: 'Marks', name: 'flagMark', title: 'Flag mark', settings: ['line'] },
  { group: 'text', sub: 'Marks', name: 'arrowMarkUp', title: 'Arrow mark up', settings: ['line', 'font'] },
  { group: 'text', sub: 'Marks', name: 'arrowMarkDown', title: 'Arrow mark down', settings: ['line', 'font'] },
  { group: 'text', sub: 'Marks', name: 'arrowMarkLeft', title: 'Arrow mark left', settings: ['line', 'font'] },
  { group: 'text', sub: 'Marks', name: 'arrowMarkRight', title: 'Arrow mark right', settings: ['line', 'font'] },
  { group: 'text', sub: 'Marks', name: 'iconMark', title: 'Icon', settings: ['line'] },
  { group: 'text', sub: 'Marks', name: 'emojiMark', title: 'Emoji', settings: [] },
];

export default {
  name: 'notes',
  order: 614,
  tools: NOTE_DECL.map((t) => ({ ...t, icon: NOTE_ICONS[t.name] })),
  // The titles and sections come from the module's dictionary — the same phrases, no second copy to keep in step
  strings,
};
