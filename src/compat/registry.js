// Fire Charts — Pine Script compatible mode: the table of built-in names.
// Every built-in function, variable and constant of the mode is a row here,
// filled by the files of lib/. Names are looked up only in these Maps: a name
// of a JavaScript object is just an unknown name for a script.

// name → { name, params: [{ name, opt, rest }], run(rt, state, args, node, frame), state, hook, top }
export const FUNCS = new Map();
// name → { name, get(rt, frame) } | { name, value } (a constant) | { name, bar(rt, j) } (a series by candle)
export const VARS = new Map();
// Names the mode knows but cannot run yet (stage 2–4 of docs/COMPAT.md): an error says so
export const LATER = new Set();
// Namespaces: a name before a dot that is not a variable
export const SPACES = new Set();
// Methods that do nothing and give na when the object is na (x.delete(), x.get_y1() of a drawing object not made yet)
export const NA_METHODS = new Set();

const paramsOf = (text) =>
  text
    ? text.split(',').map((raw) => {
        const s = raw.trim();
        const rest = s.startsWith('...');
        const opt = rest || s.endsWith('?');
        return { name: s.replace(/^\.\.\.|\?$/g, ''), opt, rest };
      })
    : [];
const spaceOf = (name) => {
  const dot = name.lastIndexOf('.');
  if (dot > 0) SPACES.add(name.slice(0, name.indexOf('.')));
};

/**
 * A function. params — "source, length, offset?, ...more"; opts:
 * state — keeps its own memory per place of the call (the ta.* functions),
 * hook(cc, node, args, scope) — work at compile time (inputs, outputs),
 * top — only at the top level of a script (outputs, declarations),
 * draws — the script draws something with it (label.new, line.new…): a script
 * with such a call and no plot() is not "draws nothing".
 */
export function def(name, params, run, opts = {}) {
  spaceOf(name);
  LATER.delete(name);
  FUNCS.set(name, { name, params: paramsOf(params), run, state: false, hook: null, top: false, draws: false, ...opts });
}
export function defVar(name, get) {
  spaceOf(name);
  LATER.delete(name);
  VARS.set(name, { name, get });
}
// A series by candle: history x[n] reads the candle n back
export function defBar(name, bar) {
  spaceOf(name);
  LATER.delete(name);
  VARS.set(name, { name, bar });
}
// v5 — the value in version 5 of the language when it differs (the palette changed in version 6)
export function defConst(name, value, v5) {
  spaceOf(name);
  LATER.delete(name);
  VARS.set(name, v5 === undefined ? { name, value } : { name, value, v5 });
}
// A name that is defined (in any file, before or after) is not "later": a family file does not depend on the order of imports
export function later(...names) {
  for (const n of names) {
    spaceOf(n);
    if (!FUNCS.has(n) && !VARS.has(n)) LATER.add(n);
  }
}
