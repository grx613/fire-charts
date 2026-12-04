// Fire Charts — the crosshair under a finger (phones and tablets), the way charts
// do it: a long press (TOUCH_RULES.hold, the finger moved less than `slop`) shows
// the crosshair, and from then on the finger moves the crosshair, not the history;
// let go — the crosshair stays where it is until the next touch of the chart (a
// touch on it picks it up again, anywhere else takes it away and scrolls). A drag
// that starts at once scrolls the history as before; on an embedded chart a
// vertical swipe still scrolls the page (embed.js, pageScroll).
//
// The engine has a long press of its own, but it waits 500 ms and gives up after
// 5 px of the finger's tremble — on a real phone the press mostly became a scroll.
// Here the press is counted by the terminal and handed to the engine's own handler,
// so everything after it (the crosshair, its moves, the legends) is the engine's.
// The chart menu of a long press (fire-charts.js, chartMenu) waits longer than the
// crosshair — `menu` — so that a press to read the values does not open it.

export const TOUCH_RULES = Object.freeze({ hold: 400, slop: 10, menu: 1000, grab: 14 });

/**
 * Starts counting long presses over `holder` (the box of the chart). `busy()` — the
 * touch is somebody else's now (a drawing tool is armed, a drawing is selected).
 * Returns { touch, off() }: `touch` is false when this build of the engine has no
 * long-press handler to hand the press to (its own 500 ms press still works then).
 */
export function touchCrosshair(chart, holder, busy = () => false, rules = TOUCH_RULES) {
  const ev = chart?._chartEvent?._event || null;
  const can = Boolean(holder?.addEventListener && ev && typeof ev._longTapHandler === 'function');
  if (!can) return { touch: false, off() {} };
  let timer = 0;
  let start = null;
  let last = null;
  const stop = () => {
    clearTimeout(timer);
    timer = 0;
    start = null;
    last = null;
  };
  const fire = () => {
    timer = 0;
    const e = last;
    start = null;
    last = null;
    // Taken for the page (a vertical swipe of an embedded chart), a pinch, a press the engine already counted, a drawing
    if (!e || busy() || ev._preventTouchDragProcess || ev._longTapActive || ev._startPinchMiddleCoordinate) return;
    try {
      ev._clearLongTapTimeout?.();
      ev._longTapHandler(e);
    } catch {
      // the engine's own long press is still there
    }
  };
  const onStart = (e) => {
    stop();
    const t = e.touches?.[0];
    if (!t || e.touches.length !== 1) return;
    start = { x: t.clientX, y: t.clientY };
    last = e;
    timer = setTimeout(fire, rules.hold);
  };
  const onMove = (e) => {
    if (!start) return;
    const t = e.touches?.[0];
    if (!t || e.touches.length !== 1 || Math.hypot(t.clientX - start.x, t.clientY - start.y) > rules.slop) return stop();
    last = e;
  };
  const opt = { capture: true, passive: true };
  holder.addEventListener('touchstart', onStart, opt);
  holder.addEventListener('touchmove', onMove, opt);
  for (const type of ['touchend', 'touchcancel']) holder.addEventListener(type, stop, opt);
  return {
    touch: true,
    /** Whether a finger is down and the press is being counted. */
    pending: () => Boolean(timer),
    off() {
      stop();
      holder.removeEventListener?.('touchstart', onStart, opt);
      holder.removeEventListener?.('touchmove', onMove, opt);
      for (const type of ['touchend', 'touchcancel']) holder.removeEventListener?.(type, stop, opt);
    },
  };
}

// The border between two panes (the price and an indicator, two indicators) is the
// engine's: 7 px a mouse takes easily and a finger misses. A finger that lands
// within `grab` px of a border (TOUCH_RULES.grab, each side) moves it — the press is
// handed to the engine's own separator, so the heights, their limits and the
// redraw stay the engine's. A mouse and a pen keep the engine's 7 px.

/**
 * The separator nearest to `y` (px from the top of the chart) within `grab` px:
 * `list` — [{ id, top, left, width }] (`top` — where its line is). `x` must be over it.
 * Returns the id or null.
 */
export function separatorNear(list, x, y, grab = TOUCH_RULES.grab) {
  let best = null;
  let gap = Infinity;
  for (const s of Array.isArray(list) ? list : []) {
    if (!s || !Number.isFinite(s.top)) continue;
    if (Number.isFinite(s.left) && Number.isFinite(s.width) && (x < s.left || x > s.left + s.width)) continue;
    const d = Math.abs(y - s.top);
    if (d <= grab && d < gap) {
      gap = d;
      best = s.id;
    }
  }
  return best;
}

/**
 * Lets a finger move the borders between the panes of `chart` over `holder`.
 * `busy()` — the touch is somebody else's (a drawing tool, a selected drawing).
 * Returns { active() — a border is being moved now, off() }.
 */
export function touchPanes(chart, holder, busy = () => false, rules = TOUCH_RULES) {
  if (!holder?.addEventListener || typeof chart?.getSeparatorPanes !== 'function') return { active: () => false, off() {} };
  let drag = null;
  const seps = () => {
    const out = [];
    try {
      for (const [id, pane] of chart.getSeparatorPanes()) {
        const b = pane?.getBounding?.();
        const w = pane?.getWidget?.();
        if (b && w && typeof w._mouseDownEvent === 'function' && typeof w._pressedTouchMouseMoveEvent === 'function') out.push({ id, top: b.top, left: b.left, width: b.width, widget: w });
      }
    } catch {
      // a build of the engine without separators of its own: the 7 px of the engine are all there is
    }
    return out;
  };
  const stopAll = (e) => {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  };
  const onStart = (e) => {
    drag = null;
    const t = e.touches?.[0];
    if (!t || e.touches.length !== 1 || busy()) return;
    const r = holder.getBoundingClientRect();
    const list = seps();
    const id = separatorNear(list, t.clientX - r.left, t.clientY - r.top, rules.grab);
    const sep = id === null ? null : list.find((s) => s.id === id);
    if (!sep) return;
    let ok = false;
    try {
      ok = sep.widget._mouseDownEvent({ pageY: t.pageY, y: t.clientY - r.top }) !== false && Boolean(sep.widget._topPane && sep.widget._bottomPane);
    } catch {
      ok = false;
    }
    if (!ok) return;
    drag = sep.widget;
    stopAll(e);
  };
  const onMove = (e) => {
    if (!drag) return;
    const t = e.touches?.[0];
    if (t) {
      try {
        drag._pressedTouchMouseMoveEvent({ pageY: t.pageY });
      } catch {
        drag = null;
      }
    }
    stopAll(e);
  };
  const onEnd = (e) => {
    if (!drag) return;
    try {
      drag._mouseUpEvent?.();
    } catch {
      // the panes are as the last move left them
    }
    drag = null;
    stopAll(e);
  };
  const opt = { capture: true, passive: false };
  holder.addEventListener('touchstart', onStart, opt);
  holder.addEventListener('touchmove', onMove, opt);
  for (const type of ['touchend', 'touchcancel']) holder.addEventListener(type, onEnd, opt);
  return {
    active: () => Boolean(drag),
    off() {
      drag = null;
      holder.removeEventListener?.('touchstart', onStart, opt);
      holder.removeEventListener?.('touchmove', onMove, opt);
      for (const type of ['touchend', 'touchcancel']) holder.removeEventListener?.(type, onEnd, opt);
    },
  };
}
