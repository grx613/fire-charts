// Fire Charts — Pine Script compatible mode: the log of a script and the
// errors it raises itself. docs/COMPAT.md, "The log and runtime.error()".
//
// log.info(), log.warning(), log.error() take a text, or a pattern and its
// values (the text str.format() makes of them). An entry goes to `logs` of the
// run — { level, bar, time, text }: the bar index and its time as the language
// sees it. A run keeps the newest LIMITS.logs entries, a text is cut at
// LIMITS.logText characters; control characters other than a line break
// become spaces. The editor shows the entries as text, never as markup.
//
// runtime.error(message) stops the run: the result has the E_RUNTIME error
// with the script's own text (cut and cleaned the same way) and the log
// written before it.
import { def, FUNCS } from '../registry.js';
import { fail, LIMITS } from '../errors.js';
import { textOf, spend } from '../values.js';
import { langTimes } from './time.js';

const clean = (s) => {
  const t = String(s).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ');
  return t.length > LIMITS.logText ? `${t.slice(0, LIMITS.logText - 1)}…` : t;
};
// The text of a message: a pattern with values goes through str.format (the "{0}" of the language)
function messageOf(rt, msg, rest, node) {
  const values = rest.filter((x) => x !== undefined);
  if (!values.length) return textOf(msg);
  return textOf(FUNCS.get('str.format').run(rt, null, [msg, ...values], node));
}
for (const level of ['info', 'warning', 'error']) {
  def(`log.${level}`, 'message, ...args', (rt, st, [msg, ...rest], node) => {
    const text = clean(messageOf(rt, msg, rest, node));
    spend(rt, text.length + 1, node);
    const log = rt.logs || (rt.logs = { list: [], total: 0 });
    log.total++;
    log.list.push({ level, bar: rt.i, time: langTimes(rt).t[rt.i], text });
    // The newest entries are kept: the oldest go in a batch, not one by one
    if (log.list.length >= LIMITS.logs * 2) log.list.splice(0, log.list.length - LIMITS.logs);
  });
}
def('runtime.error', 'message', (rt, st, [m], node) => {
  throw fail('E_RUNTIME', node, { text: clean(textOf(m)) });
});
/** The log of a run for its result: the newest entries, as plain data. */
export function logsOf(rt) {
  const log = rt && rt.logs;
  if (!log) return [];
  return log.list.slice(-LIMITS.logs).map((e) => ({ level: e.level, bar: e.bar, time: e.time - e.time === 0 ? e.time : null, text: e.text }));
}
