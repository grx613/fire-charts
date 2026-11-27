// Fire Charts — the menu of intervals beyond the ready-made row: custom ones
// ("45 min", "3 hours", "2 days", a quarter, a year), second-based ones for a
// symbol whose datafeed has one-second bars, a field for any other interval
// and the star that keeps the current custom interval in the row. The core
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
 * What the menu offers for a symbol with the intervals `available`: every
 * preset the symbol can show and is not already in its own list, by group.
 */
export function choices(IV, available) {
  const own = Array.isArray(available) ? available : [];
  const out = {};
  for (const [group, list] of Object.entries(PRESETS)) {
    const ok = list.filter((tf) => (group === 's' || !own.includes(tf)) && IV.planOf(tf, available));
    if (ok.length) out[group] = ok;
  }
  return out;
}

/**
 * env: { IV, T, ui, anchor, cell, available, short(tf), title(tf),
 *        favourites() → [tf], max, pick(tf), toggle(tf) }
 */
export function openMenu(env) {
  const { IV, T, ui, cell, available } = env;
  const GROUP_TITLES = { s: T('Seconds'), min: T('Minutes'), h: T('Hours'), d: T('Days and longer') };
  const UNITS = { s: T('seconds'), min: T('minutes'), h: T('hours'), d: T('days'), w: T('weeks'), mo: T('months') };
  ui.openPop(env.anchor, 'fc-tfm', (p) => {
    const fill = () => {
      p.textContent = '';
      const now = cell.st.tf;
      const favs = env.favourites();
      const chip = (tf) => {
        const b = ui.btn(`fc-tf${tf === now ? ' on' : ''}`, ui.esc(env.short(tf)), env.title(tf));
        b.dataset.tf = tf;
        b.addEventListener('click', () => env.pick(tf));
        return b;
      };
      // The current custom interval: keep it in the row or take it out
      if (!IV.isStandard(now) || favs.includes(now)) {
        const on = favs.includes(now);
        const star = ui.btn(`fc-mi fc-tfm-star${on ? ' on' : ''}`, `${ui.icon('<path d="M10 3l2.200 4.500 4.900.700-3.550 3.450.850 4.850L10 14.200 5.600 16.500l.850-4.850L2.900 8.200l4.900-.700z"/>')}<span>${ui.esc(`${env.title(now)} — ${on ? T('remove from the row') : T('keep in the row')}`)}</span>`);
        star.disabled = !on && favs.length >= env.max;
        star.addEventListener('click', () => {
          env.toggle(now);
          fill();
        });
        p.appendChild(star);
      }
      const usable = favs.filter((tf) => IV.planOf(tf, available));
      if (usable.length) {
        p.appendChild(ui.el('div', 'fc-hint', ui.esc(T('In the row'))));
        const row = ui.el('div', 'fc-tfm-row');
        for (const tf of usable) row.appendChild(chip(tf));
        p.appendChild(row);
      }
      const groups = choices(IV, available);
      for (const [group, list] of Object.entries(groups)) {
        p.appendChild(ui.el('div', 'fc-hint', ui.esc(GROUP_TITLES[group])));
        const row = ui.el('div', 'fc-tfm-row');
        for (const tf of list) row.appendChild(chip(tf));
        p.appendChild(row);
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
