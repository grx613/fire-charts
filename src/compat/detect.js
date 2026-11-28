// Fire Charts — which language a script is written in: Pine Script (the
// compatible mode, compat/index.js) or the formula language of the library
// (script.js). Tiny on purpose: the editor imports it without either engine.
//
// Pine Script: a //@version=… line, a first statement indicator( / library( /
// study( / strategy("title" …, or names with dots (ta.sma, input.int) and
// ":=" — the formula language has neither.
const DOTTED = /\b(?:ta|input|math|str|array|map|matrix|color|request|strategy|barstate|syminfo|timeframe|plot|shape|location|hline|display|label|line|box|table)\.[a-z_]/;

/** 'compat' for Pine Script, 'formula' for the formula language. */
export function detectLanguage(src) {
  if (typeof src !== 'string' || !src) return 'formula';
  const head = src.length > 20000 ? src.slice(0, 20000) : src;
  if (/^[ \t]*\/\/[ \t]*@version[ \t]*=[ \t]*\d+/m.test(head)) return 'compat';
  for (const raw of head.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    if (/^(?:indicator|library|study)\s*\(/.test(line)) return 'compat';
    if (/^strategy\s*\(\s*(?:["']|title\s*=)/.test(line)) return 'compat';
    break;
  }
  const code = head.replace(/\/\/[^\n\r]*/g, '').replace(/"[^"\n\r]*"|'[^'\n\r]*'/g, '""');
  return DOTTED.test(code) || code.includes(':=') ? 'compat' : 'formula';
}
