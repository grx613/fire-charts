// Fire Charts — the settings window of a drawing and the list of drawings of a
// chart. Not a feature module: the core (fire-charts.js) fetches this file with
// import() the first time somebody opens one of them and passes a kit — its own
// helpers (elements, dialogs, the drawing state, restyle, undo). What the
// settings are — docs/API.md, "Drawing settings"; how a tool declares which of
// them it has — docs/FEATURES.md, "Settings of a drawing".
import strings from './draw-ui.i18n.js';

const IV_TITLES = ['Seconds', 'Minutes', 'Hours', 'Days', 'Weeks', 'Months'];
// The sides a line tool goes on to when its drawing says nothing (the core's templates)
const ENDS = { segment: [0, 0], rayLine: [0, 1], straightLine: [1, 1], fibonacciLine: [1, 1], fibExt: [0, 1] };

/** The ends a tool starts with: its meta (`ends`), the core's table, or none. */
export const endsOf = (name, meta) => (Array.isArray(meta?.ends) ? meta.ends : ENDS[name] || [0, 0]);

/** A date-time field value (local time, 'YYYY-MM-DDTHH:MM') of a timestamp, and back. */
export function localInput(ts) {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(v || ''));
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime();
  return Number.isFinite(t) ? t : null;
}

/** Levels after an edit: a value is a number within ±1000, up to 24 rows; bad rows are left out. */
export function cleanLevels(rows, max = 24) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const v = Number(String(r?.[0] ?? '').replace(',', '.'));
    if (!Number.isFinite(v) || Math.abs(v) > 1000 || out.length >= max) continue;
    out.push([v, /^#[0-9a-f]{6}$/i.test(r?.[1] || '') ? r[1].toLowerCase() : '', r?.[2] === 0 ? 0 : 1]);
  }
  return out;
}

const translator = (kit) => (phrase) => strings[kit.lang]?.[phrase] || kit.T(phrase);

/** The settings window of one drawing: style, text, points, visibility; changes are seen at once and saved as one step on close. */
/**
 * The fill of a tool by default (docs/FEATURES.md, "Settings of a drawing"): its own `bgDefault`
 * (1 — on, 0 — off), else as the tools always were — off for a tool with levels (Fibonacci), on
 * for the others (shapes, channels). A drawing saved before keeps its look.
 */
export const fillDefault = (meta) => (meta?.bgDefault === 0 || meta?.bgDefault === 1 ? meta.bgDefault : (meta?.settings || ['line']).includes('levels') ? 0 : 1);
/** Is the fill of a drawing on: its own `bg` (0 / 1) first, else the tool's default — what the box "Fill" / "Background" shows and what the tool draws. */
export const backgroundOn = (meta, s) => (s?.bg ?? fillDefault(meta)) === 1;

export function openSettings(kit, cell, overlay) {
  const t = translator(kit);
  const { el, btn, esc } = kit;
  const name = overlay.name;
  const meta = kit.meta(name);
  const has = (k) => (meta.settings || ['line']).includes(k);
  const id = overlay.id;
  let s = { ...(cell.styles.get(id) || {}) };
  let c = cell.colors.get(id) || '';
  let changed = false;
  const apply = () => {
    changed = true;
    kit.restyle(cell, overlay, { c, s }, false);
  };
  const set = (patch) => {
    s = { ...s, ...patch };
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete s[k];
    apply();
  };
  kit.openDialog('fc-draw-set', (box) => {
    const head = el('div', 'fc-draw-set-h');
    head.appendChild(el('b', '', esc(kit.title(name))));
    box.appendChild(head);
    const tabs = el('div', 'fc-draw-tabs');
    const body = el('div', 'fc-draw-body');
    box.append(tabs, body);
    const pages = [];
    const page = (title, fill) => {
      const b = btn('fc-tf', esc(title));
      b.addEventListener('click', () => show(pages.findIndex((p) => p.b === b)));
      tabs.appendChild(b);
      pages.push({ b, fill });
    };
    const row = (label, ...nodes) => {
      const r = el('label', 'fc-draw-row');
      r.appendChild(el('span', 'fc-draw-l', esc(label)));
      r.append(...nodes);
      body.appendChild(r);
      return r;
    };
    const check = (on, onChange) => {
      const x = el('input');
      x.type = 'checkbox';
      x.checked = Boolean(on);
      x.addEventListener('change', () => onChange(x.checked));
      return x;
    };
    const colorInput = (value, onChange) => {
      const x = el('input', 'fc-draw-color');
      x.type = 'color';
      x.value = /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#2f81f7';
      x.addEventListener('input', () => onChange(x.value.toLowerCase()));
      return x;
    };
    const numInput = (value, min, max, step, onChange) => {
      const x = el('input', 'fc-draw-num');
      x.type = 'number';
      x.min = String(min);
      x.max = String(max);
      x.step = String(step);
      x.value = value === undefined || value === null ? '' : String(value);
      x.addEventListener('change', () => onChange(x.value));
      return x;
    };
    const choice = (options, now, onPick) => {
      const wrap = el('span', 'fc-draw-choice');
      for (const [v, label] of options) {
        const b = btn(`fc-tf${v === now ? ' on' : ''}`, label);
        b.addEventListener('click', (e) => {
          e.preventDefault();
          for (const x of wrap.children) x.classList.remove('on');
          b.classList.add('on');
          onPick(v);
        });
        wrap.appendChild(b);
      }
      return wrap;
    };

    page(t('Style'), () => {
      const sws = el('span', 'fc-draw-sws');
      for (const col of kit.colors) {
        const b = btn(`fc-sw${c === col ? ' on' : ''}`, '', col || kit.T('Theme color'));
        b.style.setProperty('--sw', col || 'var(--fc-accent)');
        b.addEventListener('click', (e) => {
          e.preventDefault();
          c = col;
          apply();
          show(0);
        });
        sws.appendChild(b);
      }
      sws.appendChild(colorInput(c, (v) => {
        c = v;
        apply();
      }));
      row(t('Color'), sws);
      if (has('line') || has('levels')) {
        row(t('Width'), choice([1, 2, 3, 4].map((w) => [w, `${w}`]), s.w || 1, (w) => set({ w: w === 1 ? undefined : w })));
        row(t('Line'), choice([[0, t('Solid')], [1, t('Dashed')], [2, t('Dotted')]], s.d || 0, (d) => set({ d: d || undefined })));
      }
      if (has('extend')) {
        const [l0, r0] = endsOf(name, meta);
        row(t('Extend left'), check((s.l ?? l0) === 1, (on) => set({ l: on ? 1 : 0 })));
        row(t('Extend right'), check((s.r ?? r0) === 1, (on) => set({ r: on ? 1 : 0 })));
      }
      if (has('fill') || has('levels')) {
        const bgDefault = fillDefault(meta);
        row(has('levels') ? t('Background') : t('Fill'), check(backgroundOn(meta, s), (on) => set({ bg: on === (bgDefault === 1) ? undefined : on ? 1 : 0 })));
        row(t('Fill color'), colorInput(s.f || c, (v) => set({ f: v })));
        const range = el('input', 'fc-draw-range');
        range.type = 'range';
        range.min = '0';
        range.max = '100';
        range.value = String(s.a ?? (has('levels') ? 12 : 14));
        range.addEventListener('input', () => set({ a: Number(range.value) }));
        row(t('Opacity'), range);
      }
      if (has('levels')) levelsBlock();
    });
    const levelsBlock = () => {
      const list = (Array.isArray(s.lv) ? s.lv : meta.levels || []).map((x) => [...x]);
      const box2 = el('div', 'fc-draw-levels');
      body.appendChild(el('div', 'fc-hint', esc(t('Levels'))));
      body.appendChild(box2);
      const commit = () => set({ lv: cleanLevels(list) });
      const draw = () => {
        box2.textContent = '';
        list.forEach((lv, i) => {
          const r = el('div', 'fc-draw-lv');
          r.appendChild(check(lv[2] !== 0, (on) => {
            lv[2] = on ? 1 : 0;
            commit();
          }));
          r.appendChild(numInput(lv[0], -1000, 1000, 0.001, (v) => {
            lv[0] = v;
            commit();
          }));
          r.appendChild(colorInput(lv[1] || c, (v) => {
            lv[1] = v;
            commit();
          }));
          const del = btn('fc-ib', kit.icons.trash, kit.T('Delete'));
          del.addEventListener('click', (e) => {
            e.preventDefault();
            list.splice(i, 1);
            commit();
            draw();
          });
          r.appendChild(del);
          box2.appendChild(r);
        });
        if (list.length < kit.C.DRAW_STYLE.levels) {
          const add = btn('fc-tf', `+ ${esc(t('Add level'))}`);
          add.addEventListener('click', (e) => {
            e.preventDefault();
            list.push([list.length ? Math.round((list[list.length - 1][0] + 0.5) * 1000) / 1000 : 0, '', 1]);
            commit();
            draw();
          });
          box2.appendChild(add);
        }
      };
      draw();
      row(t('Reverse'), check(s.rv === 1, (on) => set({ rv: on ? 1 : undefined })));
      row(t('Labels'), check(s.lb !== 0, (on) => set({ lb: on ? undefined : 0 })));
      const reset = btn('fc-tf', esc(t('Default levels')));
      reset.addEventListener('click', (e) => {
        e.preventDefault();
        set({ lv: undefined, rv: undefined });
        show(0);
      });
      body.appendChild(reset);
    };

    if (kit.textTool(name) || has('text') || has('font')) {
      page(t('Text'), () => {
        const area = el('textarea', 'fc-draw-text');
        area.maxLength = kit.C.DRAW_STYLE.text;
        const saved = kit.savedOf(cell, overlay);
        area.value = kit.textTool(name) ? saved?.t || '' : s.tx || '';
        area.addEventListener('change', () => {
          if (kit.textTool(name)) {
            if (area.value.trim()) kit.setDrawingText(cell, overlay, area.value);
          } else set({ tx: area.value.trim() || undefined });
        });
        row(t('Text'), area);
        row(t('Size'), numInput(s.ts ?? 12, kit.C.DRAW_STYLE.fontMin, kit.C.DRAW_STYLE.fontMax, 1, (v) => {
          const n = Math.round(Number(v));
          set({ ts: Number.isFinite(n) && n !== 12 ? n : undefined });
        }));
        row(t('Bold'), check(s.bo === 1, (on) => set({ bo: on ? 1 : undefined })));
        if (has('font')) {
          row(t('Italic'), check(s.it === 1, (on) => set({ it: on ? 1 : undefined })));
          row(t('Frame'), check(s.fr === 1, (on) => set({ fr: on ? 1 : undefined })));
          row(t('Background'), check(Boolean(s.f), (on) => set({ f: on ? s.f || '#2f81f7' : undefined, a: on ? s.a ?? 20 : undefined })));
          row(t('Fill color'), colorInput(s.f || '#2f81f7', (v) => set({ f: v })));
        }
        if (has('text') && !kit.textTool(name)) {
          row(t('Place'), choice([['l', t('Start')], ['c', t('Middle')], ['r', t('End')]], s.ta || 'c', (v) => set({ ta: v === 'c' ? undefined : v })));
          row(t('Side'), choice([['t', t('Above')], ['m', t('On the line')], ['b', t('Below')]], s.tb || 't', (v) => set({ tb: v === 't' ? undefined : v })));
        }
      });
    }

    page(t('Coordinates'), () => {
      const points = kit.pointsOf(cell, overlay);
      const screen = meta.anchor === 'screen';
      points.forEach((p, i) => {
        if (screen) {
          const sp = kit.screen.fromPoints(cell, [p])[0] || [null, null, 0, 0];
          const put = (k, v) => {
            const n = Number(v);
            if (!Number.isFinite(n)) return;
            sp[k] = Math.max(0, Math.min(1, n / 100));
            const next = kit.pointsOf(cell, overlay).map((x, j) => (j === i ? kit.screen.toPoint(cell, sp) : x));
            kit.setPoints(cell, overlay, next);
          };
          row(`${t('Point')} ${i + 1}, x %`, numInput(Math.round(sp[2] * 1000) / 10, 0, 100, 0.1, (v) => put(2, v)));
          row(`${t('Point')} ${i + 1}, y %`, numInput(Math.round(sp[3] * 1000) / 10, 0, 100, 0.1, (v) => put(3, v)));
          return;
        }
        const price = numInput(Number.isFinite(p.value) ? Number(kit.priceText(cell, p.value)) : '', -1e15, 1e15, 'any', (v) => {
          const n = Number(String(v).replace(',', '.'));
          if (!Number.isFinite(n)) return;
          kit.setPoints(cell, overlay, kit.pointsOf(cell, overlay).map((x, j) => (j === i ? { timestamp: x.timestamp, value: n } : { timestamp: x.timestamp, value: x.value })));
        });
        row(`${t('Point')} ${i + 1}: ${t('price')}`, price);
        const when = el('input', 'fc-draw-when');
        when.type = 'datetime-local';
        when.value = localInput(p.timestamp);
        when.addEventListener('change', () => {
          const ts = fromLocalInput(when.value);
          if (ts === null) return;
          kit.setPoints(cell, overlay, kit.pointsOf(cell, overlay).map((x, j) => (j === i ? { timestamp: ts, value: x.value } : { timestamp: x.timestamp, value: x.value })));
        });
        row(`${t('Point')} ${i + 1}: ${t('time')}`, when);
      });
    });

    page(t('Visibility'), () => {
      const mask = s.iv ?? kit.C.DRAW_IV_ALL;
      IV_TITLES.forEach((title, bit) => {
        row(t(title), check((mask & (1 << bit)) !== 0, (on) => {
          const now = s.iv ?? kit.C.DRAW_IV_ALL;
          const next = on ? now | (1 << bit) : now & ~(1 << bit);
          set({ iv: next === kit.C.DRAW_IV_ALL ? undefined : next });
        }));
      });
      row(t('Hide this drawing'), check(s.h === 1, (on) => set({ h: on ? 1 : undefined })));
    });

    const foot = el('div', 'fc-draw-foot');
    const asDefault = btn('fc-tf', esc(t('Save as default')));
    asDefault.title = t('New drawings of this tool will look like this one');
    asDefault.addEventListener('click', () => {
      const st = kit.state();
      // The look only: not whether it is hidden, its intervals or its text
      const look = Object.fromEntries(Object.entries(s).filter(([k]) => !['h', 'iv', 'tx'].includes(k)));
      const dt = { ...(st.dt || {}) };
      dt[name] = { ...look, ...(c ? { c } : {}) };
      if (!Object.keys(dt[name]).length) delete dt[name];
      if (Object.keys(dt).length) st.dt = dt;
      else delete st.dt;
      kit.save();
      asDefault.textContent = t('Saved');
    });
    const reset = btn('fc-tf', esc(t('Reset')));
    reset.addEventListener('click', () => {
      s = {};
      c = '';
      apply();
      show(cur);
    });
    const close = btn('fc-tf fc-draw-ok', esc(kit.T('Close')));
    close.addEventListener('click', () => kit.closePop());
    foot.append(asDefault, reset, close);
    box.appendChild(foot);
    let cur = 0;
    function show(i) {
      cur = Math.max(0, Math.min(pages.length - 1, i));
      pages.forEach((p, j) => p.b.classList.toggle('on', j === cur));
      body.textContent = '';
      pages[cur].fill();
    }
    show(0);
  }, () => {
    // One step of undo for everything changed in the window
    if (changed) kit.commit(cell);
  });
}

/** The list of drawings of the active chart's symbol: name, show/hide, lock, delete, go to. */
export function fillTree(kit, panel) {
  const t = translator(kit);
  const { el, btn, esc } = kit;
  const box = panel.box;
  box.textContent = '';
  const cell = kit.active();
  if (!cell) return;
  const slots = cell.slots || [];
  if (!slots.length) {
    box.appendChild(el('div', 'fc-hint', esc(t('No drawings on this chart'))));
    return;
  }
  slots.forEach((slot, at) => {
    const r = el('div', 'fc-draw-item');
    if (slot.pending) {
      // A drawing of a tool this version does not have: only its removal is offered, its text is not shown
      r.classList.add('off');
      r.appendChild(el('span', 'fc-draw-name', esc(t('Tool not available in this version'))));
      const del = btn('fc-ib', kit.icons.trash, kit.T('Delete'));
      del.addEventListener('click', () => {
        const list = kit.state().draw[cell.st.ref] || [];
        const idx = list.indexOf(slot.pending);
        const next = idx >= 0 ? list.filter((_, i) => i !== idx) : list.filter((_, i) => i !== at);
        kit.setDrawList(cell.st.ref, next);
      });
      r.appendChild(del);
      box.appendChild(r);
      return;
    }
    const o = cell.chart.getOverlays({ id: slot.id })[0];
    if (!o) return;
    const st = cell.styles.get(slot.id) || {};
    const label = el('button', 'fc-draw-name', esc(kit.title(o.name)));
    label.type = 'button';
    label.title = t('Go to the drawing');
    label.addEventListener('click', () => {
      kit.goTo(cell, o);
      kit.select(cell, slot.id);
    });
    r.appendChild(label);
    const eye = btn(`fc-ib${st.h === 1 ? '' : ' on'}`, st.h === 1 ? kit.icons.hide : kit.icons.eye, st.h === 1 ? t('Show') : kit.T('Hide'));
    eye.addEventListener('click', () => kit.restyle(cell, o, { s: { ...st, h: st.h === 1 ? undefined : 1 } }));
    const locked = cell.locks.has(slot.id);
    const lock = btn(`fc-ib${locked ? ' on' : ''}`, kit.icons.lock, locked ? kit.T('Unlock') : kit.T('Lock'));
    lock.addEventListener('click', () => {
      kit.restyle(cell, o, { lock: !locked });
      fillTree(kit, panel);
    });
    const del = btn('fc-ib', kit.icons.trash, kit.T('Delete'));
    del.addEventListener('click', () => cell.chart.removeOverlay({ id: slot.id }));
    r.append(eye, lock, del);
    box.appendChild(r);
  });
}
