// Fire Charts — the menu of intervals beyond the ready-made row: custom ones
// ("45 min", "3 hours", "2 days", a quarter, a year), second-based ones for a
// symbol whose datafeed has one-second bars, a field for any other interval
// and a star at every interval that puts it on the top bar or takes it off. The core
// loads this file on demand (fire-charts.js, openIntervals); how a custom
// interval is built — intervals.js.
import strings from './tf-menu.i18n.js';

export { strings };

// Ready-made choices of the menu, by unit
export const PRESETS = {
  s: ['1s', '5s', '10s', '15s', '30s'],
  min: ['2min', '3min', '20min', '45min', '90min'],
  h: ['2h', '3h', '6h', '8h', '12h'],
  d: ['2d', '3d', '2w', '3mo', '6mo', '12mo'],
};

/**
 * Every interval the menu lists for a symbol with the intervals `available`, by
 * group: its own (seconds included), the ready-made ones and presets it can show, the user's added
 * ones (`extra`) and the current one — each once, by length.
 */
export function menuGroups(IV, available, extra = []) {
  const own = Array.isArray(available) ? available : [];
  const all = [...new Set([...own, ...IV.STANDARD, ...Object.values(PRESETS).flat(), ...extra])].filter((tf) => IV.okTf(tf) && (!own.length || IV.planOf(tf, available)));
  const out = {};
  for (const tf of all.sort((a, b) => IV.tfMs(a) - IV.tfMs(b))) {
    const unit = IV.parseTf(tf)?.unit;
    const group = unit === 's' ? 's' : unit === 'min' ? 'min' : unit === 'h' ? 'h' : 'd';
    (out[group] ||= []).push(tf);
  }
  return Object.fromEntries(['s', 'min', 'h', 'd'].filter((g) => out[g]).map((g) => [g, out[g]]));
}

/**
 * env: { IV, T, ui, anchor, cell, available, short(tf), title(tf),
 *        favourites() → [tf], inRow(tf), canAdd(tf), star (svg path), pick(tf), toggle(tf) }
 */
export function openMenu(env) {
  const { IV, T, ui, cell, available } = env;
  const GROUP_TITLES = { s: T('Seconds'), min: T('Minutes'), h: T('Hours'), d: T('Days and longer') };
  const UNITS = { s: T('seconds'), min: T('minutes'), h: T('hours'), d: T('days'), w: T('weeks'), mo: T('months') };
  ui.openPop(env.anchor, 'fc-tfm', (p) => {
    const fill = () => {
      p.textContent = '';
      const now = cell.st.tf;
      // Every interval with its star: the starred ones stand as buttons on the top bar
      const item = (tf) => {
        const box = ui.el('div', `fc-tfm-it${tf === now ? ' on' : ''}`);
        const b = ui.btn(`fc-tf${tf === now ? ' on' : ''}`, ui.esc(env.title(tf)), env.title(tf));
        b.dataset.tf = tf;
        b.addEventListener('click', () => env.pick(tf));
        const on = env.inRow(tf);
        const star = ui.btn(`fc-tf-star${on ? ' on' : ''}`, ui.icon(env.star || ''), on ? T('Remove from the top bar') : T('Add to the top bar'));
        star.dataset.tf = tf;
        star.setAttribute('aria-pressed', on ? 'true' : 'false');
        star.disabled = !env.canAdd(tf);
        star.addEventListener('click', () => {
          env.toggle(tf);
          fill();
        });
        box.append(b, star);
        return box;
      };
      const groups = menuGroups(IV, available, [...env.favourites(), now]);
      for (const [group, list] of Object.entries(groups)) {
        p.appendChild(ui.el('div', 'fc-hint', ui.esc(GROUP_TITLES[group])));
        const grid = ui.el('div', 'fc-tfm-grid');
        for (const tf of list) grid.appendChild(item(tf));
        p.appendChild(grid);
      }
      // Any other interval
      p.appendChild(ui.el('div', 'fc-hint', ui.esc(T('Your own interval'))));
      const form = ui.el('form', 'fc-tfm-form');
      const num = ui.el('input', 'fc-ip');
      num.type = 'number';
      num.inputMode = 'numeric';
      num.min = '1';
      num.step = '1';
      num.value = '45';
      num.setAttribute('aria-label', T('Number'));
      const unit = ui.el('select', 'fc-ip fc-tfm-unit');
      unit.setAttribute('aria-label', T('Unit'));
      for (const u of IV.TF_UNITS) {
        // A unit is offered when the symbol can show at least its smallest custom interval
        if (!IV.planOf(u === 's' ? '5s' : `2${u}`, available) && !IV.planOf(`1${u}`, available)) continue;
        const o = ui.el('option', '', ui.esc(UNITS[u]));
        o.value = u;
        unit.appendChild(o);
      }
      unit.value = unit.querySelector('option[value="min"]') ? 'min' : unit.options[0]?.value || 'd';
      const go = ui.btn('fc-tb on', ui.esc(T('Apply')));
      go.type = 'submit';
      const note = ui.el('p', 'fc-tfm-note');
      const limits = () => {
        num.max = String(IV.TF_MAX[unit.value] || 999);
        note.textContent = `${T('From 1 to')} ${num.max} ${UNITS[unit.value] || ''}`;
        note.classList.remove('bad');
      };
      unit.addEventListener('change', limits);
      limits();
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const tf = IV.makeTf(num.value, unit.value);
        if (!tf || !IV.planOf(tf, available)) {
          note.textContent = tf ? T('This symbol has no data to build such an interval from') : `${T('From 1 to')} ${num.max} ${UNITS[unit.value] || ''}`;
          note.classList.add('bad');
          return;
        }
        env.pick(tf);
      });
      form.append(num, unit, go);
      p.append(form, note);
      if (!groups.s) p.appendChild(ui.el('p', 'fc-tfm-note', ui.esc(T('Second-based intervals are shown where the exchange publishes one-second candles.'))));
    };
    fill();
  });
}
