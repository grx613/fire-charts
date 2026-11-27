// Fire Charts feature: the "Download data (CSV)" button — the loaded candles
// of the active chart as a CSV file. Other modules may add columns of their
// own through the 'csv:columns' filter (docs/FEATURES.md).
import strings from './csv.i18n.js';

export default {
  name: 'csv',
  order: 810,
  strings,
  setup(ctx) {
    const { C, T, ui } = ctx;
    ui.topButton({
      side: 'right',
      icon: ui.icon('<path d="M10 3v9M6.500 8.500L10 12l3.500-3.500"/><path d="M4 15h12"/>'),
      title: T('Download data (CSV)'),
      priority: 10,
      onClick: (button, cell) => {
        if (!cell?.raw?.length) return;
        // Other modules add their columns: [{ name, values }], one value per candle (filter 'csv:columns')
        const columns = ctx.pipe('csv:columns', [], cell);
        const url = URL.createObjectURL(new Blob([C.toCsv(cell.raw, C.isDaily(cell.st.tf), columns)], { type: 'text/csv' }));
        ui.download(url, `${ui.fileBase(cell)}.csv`);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      },
    });
  },
};
