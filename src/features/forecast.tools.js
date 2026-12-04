// Fire Charts — the declaration of the pack "forecast" (draw-packs.js;
// docs/FEATURES.md, "A pack of drawing tools"): anchored VWAP and volume
// profile, forecast, bars pattern, ghost feed, sector, date and price range.
// Loaded with the terminal — names, titles, icons and settings only; the code
// that draws them is features/forecast.js.
import strings from './forecast.i18n.js';

export const FORECAST_ICONS = {
  anchoredVwap: '<path d="M4 4v13"/><path d="M4 12q4-6 7-3t6-4"/>',
  anchoredProfile: '<path d="M4 3v14" stroke-dasharray="2 2"/><path d="M4 6h7M4 9h11M4 12h8M4 15h4"/>',
  forecastLine: '<path d="M3 15l8-5 6-6"/><circle cx="3" cy="15" r="1.5"/><path d="M13 4h4v4"/>',
  barsPattern: '<path d="M4 4v10M8 7v8M12 3v8M16 6v9" stroke-dasharray="2 1.5"/>',
  ghostFeed: '<path d="M3 15l5-4 4 2 5-8" stroke-dasharray="2 2"/><path d="M6 9v5M10 10v5M14 6v6"/>',
  sectorTool: '<path d="M4 16L16 8A9 9 0 0 1 13 17Z"/>',
  datePriceRange: '<rect x="3" y="4" width="14" height="12"/><path d="M10 6v8M5 10h10"/>',
};
/** Tools of the pack: group, section of the group menu, name, English title, settings of the drawing window. */
export const FORECAST_DECL = [
  { group: 'measure', sub: 'Volume', name: 'anchoredVwap', title: 'Anchored VWAP', settings: ['line'] },
  { group: 'measure', sub: 'Volume', name: 'anchoredProfile', title: 'Anchored volume profile', settings: ['line'] },
  { group: 'measure', sub: 'Forecasting', name: 'forecastLine', title: 'Forecast', settings: ['line'] },
  { group: 'measure', sub: 'Forecasting', name: 'barsPattern', title: 'Bars pattern', settings: ['line'] },
  { group: 'measure', sub: 'Forecasting', name: 'ghostFeed', title: 'Ghost feed', settings: ['line'] },
  { group: 'measure', sub: 'Forecasting', name: 'sectorTool', title: 'Sector', settings: ['line', 'fill'] },
  { group: 'measure', sub: 'Measurers', name: 'datePriceRange', title: 'Date and price range', settings: ['line', 'fill'] },
];

export default {
  name: 'forecast',
  order: 615,
  tools: FORECAST_DECL.map((t) => ({ ...t, icon: FORECAST_ICONS[t.name] })),
  strings,
};
