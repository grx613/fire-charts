// Fire Charts feature: the ends of a channel. The parallel channel and the
// price channel are drawn from their first point to the second and go on past
// them only where the user asked: to the right by default — the price moves to
// the right, and a channel is drawn to project where it may go — and to the
// left on request. Two buttons on the bar of a selected channel, next to its
// colors, switch the sides: "Extend left" and "Extend right".
//
// The engine's own templates of these two tools draw endless lines both ways.
// This module registers its templates under the same names, so a saved
// drawing, a shared chart and an alert keep the tool they had. The choice is
// kept in the text of the drawing (`t`, overlay.extendData): 'l=1' — extended
// to the left, 'r=0' — not extended to the right; an empty text is the default,
// so a channel saved before this module reads as one extended to the right.
// alert-rules.js follows the same choice: an alert on a channel watches only
// the part of it that is drawn (fig.l / fig.r of the rule, figureOf in
// alert-rules-ui.js).
//
// Host options: createFireChart(el, { features: { channels: false } }) brings
// back the engine's endless channels.
import strings from './channels.i18n.js';

/** The tools this module draws: engine names, as drawings are saved. */
export const CHANNEL_TOOLS = ['parallelStraightLine', 'priceChannelLine'];
/** How far a channel goes when its drawing says nothing: not to the left, on to the right. */
export const CHANNEL_DEFAULT = Object.freeze({ left: false, right: true });
// Lines beyond the two of a parallel channel: the price channel has one more,
// at the same distance on the other side of its main line
const EXTRA = { parallelStraightLine: 0, priceChannelLine: 1 };

/** The sides a channel goes on to, from the text of its drawing ('l=1;r=0'); anything else — the default. */
export function channelEnds(text) {
  const out = { left: CHANNEL_DEFAULT.left, right: CHANNEL_DEFAULT.right };
  if (typeof text !== 'string') return out;
  for (const part of text.split(';')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (v !== '0' && v !== '1') continue;
    if (k === 'l') out.left = v === '1';
    if (k === 'r') out.right = v === '1';
  }
  return out;
}

/** The text of a drawing for these sides: only what differs from the default ('' for the default). */
export function channelText(ends) {
  const parts = [];
  const left = Boolean(ends?.left);
  const right = ends?.right === undefined ? CHANNEL_DEFAULT.right : Boolean(ends.right);
  if (left !== CHANNEL_DEFAULT.left) parts.push(`l=${left ? 1 : 0}`);
  if (right !== CHANNEL_DEFAULT.right) parts.push(`r=${right ? 1 : 0}`);
  return parts.join(';');
}

/**
 * The lines of a channel on screen. `c` — its points in pixels (two while the
 * second click is being placed, three when it is done), `width` / `height` —
 * the pane, `extra` — lines beyond the two (1 for the price channel), `ends` —
 * { left, right }. A line runs between the first two points along x and goes
 * on to the edge of the pane on the sides that are switched on; the third
 * point only sets the distance of the parallel line. A vertical channel (both
 * points at one x) has no sides: its lines take the whole height, as the
 * engine draws them.
 */
export function channelLines(c, width, height, extra = 0, ends = CHANNEL_DEFAULT) {
  const lines = [];
  if (!Array.isArray(c) || c.length < 2) return lines;
  const ok = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
  if (!ok(c[0]) || !ok(c[1])) return lines;
  const third = c.length > 2 && ok(c[2]) ? c[2] : null;
  if (c[0].x === c[1].x) {
    const down = (x) => ({ coordinates: [{ x, y: 0 }, { x, y: height }] });
    lines.push(down(c[0].x));
    if (third) {
      lines.push(down(third.x));
      const d = c[0].x - third.x;
      for (let i = 0; i < extra; i++) lines.push(down(c[0].x + d * (i + 1)));
    }
    return lines;
  }
  const k = (c[1].y - c[0].y) / (c[1].x - c[0].x);
  const b = c[0].y - k * c[0].x;
  const lo = Math.min(c[0].x, c[1].x);
  const hi = Math.max(c[0].x, c[1].x);
  // An extended side reaches the edge of the pane (and no shorter than the point, if it is off screen)
  const x0 = ends?.left ? Math.min(0, lo) : lo;
  const x1 = ends?.right === false ? hi : Math.max(width, hi);
  const along = (shift) => ({ coordinates: [{ x: x0, y: k * x0 + shift }, { x: x1, y: k * x1 + shift }] });
  lines.push(along(b));
  if (third) {
    const b1 = third.y - k * third.x;
    lines.push(along(b1));
    const d = b - b1;
    for (let i = 0; i < extra; i++) lines.push(along(b + d * (i + 1)));
  }
  return lines;
}

// Icons of the two buttons: the channel and the side it goes on to
const ICON_LEFT = '<path d="M9.5 6.5l8-2M9.5 13.5l8-2"/><path d="M2 8.5l5.5-1.4M2 15.5l5.5-1.4" stroke-dasharray="1.4 1.6"/><circle cx="9.5" cy="6.5" r="1.5" fill="currentColor" stroke="none"/>';
const ICON_RIGHT = '<path d="M2.5 8.5l8-2M2.5 15.5l8-2"/><path d="M12.5 6l5.5-1.4M12.5 13l5.5-1.4" stroke-dasharray="1.4 1.6"/><circle cx="10.5" cy="6.5" r="1.5" fill="currentColor" stroke="none"/>';

/**
 * The two buttons "Extend left" and "Extend right" for the bar of a selected
 * drawing whose text keeps its sides the way channelEnds reads it: lit while
 * the drawing goes on to that side; a press switches it, saved with the
 * drawing and undoable like any other change of it. `ui` — ctx.ui, `titles` —
 * the two phrases translated by the module that puts the buttons;
 * features/fibchannel.js gives them to the Fibonacci channel.
 */
export function extendActions(ui, titles) {
  const side = (key, title, icon) => ({
    title,
    icon: ui.icon(icon),
    on: ({ drawing }) => channelEnds(drawing?.t)[key],
    onClick: ({ drawing, button, setText }) => {
      const ends = channelEnds(drawing?.t);
      const next = { ...ends, [key]: !ends[key] };
      setText(channelText(next));
      button?.classList?.toggle('on', next[key]);
    },
  });
  return [side('left', titles.left, ICON_LEFT), side('right', titles.right, ICON_RIGHT)];
}

export default {
  name: 'channels',
  // Before the alerts module: the sides of a channel stand next to its colors, the bell after them
  order: 305,
  strings,
  setup(ctx) {
    const { K, T, ui } = ctx;
    for (const name of CHANNEL_TOOLS) {
      K.registerOverlay({
        name,
        totalStep: 4,
        needDefaultPointFigure: true,
        needDefaultXAxisFigure: true,
        needDefaultYAxisFigure: true,
        createPointFigures: ({ coordinates, bounding, overlay }) => {
          const lines = channelLines(coordinates, bounding?.width ?? 0, bounding?.height ?? 0, EXTRA[name], channelEnds(overlay?.extendData));
          return lines.length ? [{ type: 'line', attrs: lines }] : [];
        },
      });
    }
    for (const action of extendActions(ui, { left: T('Extend left'), right: T('Extend right') })) ctx.tools.action(CHANNEL_TOOLS, action);
  },
};
