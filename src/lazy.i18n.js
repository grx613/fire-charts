// Translations of the phrases the stand-ins of lazy.js show before their
// modules are loaded (the titles of their buttons). The modules bring their
// own dictionaries with them.
export default {
  ru: {
    'My indicators': 'Мои индикаторы',
  },
  es: {
    'My indicators': 'Mis indicadores',
  },
  fr: {
    'My indicators': 'Mes indicateurs',
  },
};

// The strategy tester (features/tester.js)
export const tester = {
  ru: {
    'Strategy tester': 'Тестер стратегий',
  },
  es: {
    'Strategy tester': 'Probador de estrategias',
  },
  fr: {
    'Strategy tester': 'Testeur de stratégies',
  },
};

// Paper trading (features/paper.js)
export const paper = {
  ru: {
    'Paper trading': 'Учебный счёт',
  },
  es: {
    'Paper trading': 'Cuenta de práctica',
  },
  fr: {
    'Paper trading': "Compte d'entraînement",
  },
};

// Open interest (features/open-interest.js): the stand-in has no button; its
// tables take the module's own dictionary when the module arrives
export const openInterest = {
  ru: { 'Open interest': 'Открытый интерес' },
  es: { 'Open interest': 'Interés abierto' },
  fr: { 'Open interest': 'Intérêt ouvert' },
};

// The labels of indicator values on the price scale (features/values.js) and the unfolding of a pane by a
// double click (features/maximize.js): their phrases, the modules bring the rest
export const values = {
  ru: { 'Value on the price scale': 'Значение на шкале цены' },
  es: { 'Value on the price scale': 'Valor en la escala de precios' },
  fr: { 'Value on the price scale': "Valeur sur l'échelle des prix" },
};
export const maximize = {
  ru: { 'Restore the view': 'Вернуть вид' },
  es: { 'Restore the view': 'Restaurar la vista' },
  fr: { 'Restore the view': 'Rétablir la vue' },
};
// A click on a line of an indicator (features/pick.js): the words of its little menu
export const pick = {
  ru: { Indicator: 'Индикатор', Settings: 'Настройки', Hide: 'Скрыть', Remove: 'Удалить' },
  es: { Indicator: 'Indicador', Settings: 'Ajustes', Hide: 'Ocultar', Remove: 'Eliminar' },
  fr: { Indicator: 'Indicateur', Settings: 'Réglages', Hide: 'Masquer', Remove: 'Supprimer' },
};

// Signals of an indicator (features/signals.js): no button — the module's own phrases are poured in here
export const signals = {
  ru: { 'Show signals': 'Сигналы' },
  es: { 'Show signals': 'Señales' },
  fr: { 'Show signals': 'Signaux' },
};

// The order book (features/orderbook.js): the title of its button
export const orderbook = {
  ru: { 'Order book': 'Стакан' },
  es: { 'Order book': 'Libro de órdenes' },
  fr: { 'Order book': 'Carnet d’ordres' },
};
