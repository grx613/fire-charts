// Fire Charts — Pine Script compatible mode: the parser. Recursive descent
// over the tokens of lexer.js into a tree of plain objects; nothing is
// executed here. docs/COMPAT.md, "Syntax".
//
// Statements:
//   [var|varip] [const|simple|series] [Type] name = value     declaration
//   [a, b] = value                                             tuple
//   target := value, target += value …                        change
//   if / for / for … in / while / switch blocks, break, continue
//   name(params) => expression | block                        function
//   method name(Type self, …) => …, type Name …, enum Name …, export …
//   expression                                                 call
// A value may be a block expression: x = if …, x = switch …, x = for …
// Expressions, lowest priority first: ?:, or, and, == !=, < <= > >=, + -,
// * / %, unary - + not, then calls f(…), fields a.b, history x[n] and
// generic calls array.new<float>(…).
import { LIMITS, fail, fatal, ScriptError } from './errors.js';

const QUALIFIERS = new Set(['const', 'simple', 'series']);
// Words that never name a type
const NOT_TYPES = new Set(['not', 'and', 'or', 'if', 'else', 'for', 'while', 'switch', 'true', 'false', 'na', 'var', 'varip', 'return']);
const ASSIGN_OPS = new Set([':=', '+=', '-=', '*=', '/=', '%=']);
const clip = (s) => (s.length > 24 ? `${s.slice(0, 24)}…` : s);

export function parse(toks, errors) {
  let pos = 0;
  let count = 0;
  let depth = 0;
  let blocks = 0;
  let comma = false; // the statement just read ended with a comma: another one follows on the line
  const peek = (k = 0) => toks[Math.min(pos + k, toks.length - 1)];
  const isOp = (t, v) => t.k === 'op' && t.v === v;
  const isWord = (t, v) => t.k === 'id' && t.v === v;
  const unexpected = (t) => (t.joined ? fail('E_INDENT', t) : t.k === 'nl' || t.k === 'eof' || t.k === 'de' ? fail('E_UNEXPECTED_END', t) : t.k === 'in' ? fail('E_INDENT', t) : fail('E_UNEXPECTED', t, { text: clip(t.text) }));
  const node = (t, at, extra) => {
    if (++count > LIMITS.nodes) throw fatal('E_NODES', at);
    return { t, line: at.line, col: at.col, ...extra };
  };
  const enter = (at) => {
    if (++depth > LIMITS.depth) throw fatal('E_DEPTH', at);
  };
  const expectOp = (v, open) => {
    const t = peek();
    if (isOp(t, v)) {
      pos++;
      return t;
    }
    if (open && (t.k === 'nl' || t.k === 'eof' || t.k === 'de' || t.k === 'in')) throw fail('E_CLOSE', open, { text: v });
    throw t.k === 'nl' || t.k === 'eof' ? fail('E_CLOSE', t, { text: v }) : unexpected(t);
  };
  const name = () => {
    const t = peek();
    if (t.k !== 'id') throw unexpected(t);
    pos++;
    return t;
  };

  // ------------------------------------------------------------ types
  // Type := Name(.Name)* [<Type, …>] [[]]
  function typeRef() {
    if (peek().k === 'id' && NOT_TYPES.has(peek().v)) throw unexpected(peek());
    const at = name();
    let full = at.v;
    while (isOp(peek(), '.') && peek(1).k === 'id') {
      pos += 2;
      full += `.${toks[pos - 1].v}`;
    }
    const args = [];
    if (isOp(peek(), '<')) {
      pos++;
      for (;;) {
        args.push(typeRef());
        if (isOp(peek(), ',')) {
          pos++;
          continue;
        }
        break;
      }
      expectOp('>');
    }
    let array = false;
    if (isOp(peek(), '[') && isOp(peek(1), ']')) {
      pos += 2;
      array = true;
    }
    return { name: full, args, array, line: at.line, col: at.col };
  }
  // A type here, followed by a name? Restores the position when not
  function tryTypedName() {
    const save = pos;
    const saveCount = count;
    try {
      let qualifier = '';
      if (peek().k === 'id' && QUALIFIERS.has(peek().v) && peek(1).k === 'id') {
        qualifier = peek().v;
        pos++;
        // const NAME = …: a qualifier without a type
        if (isOp(peek(1), '=') || isOp(peek(1), ',') || isOp(peek(1), ')')) {
          const id = peek();
          pos++;
          return { qualifier, type: null, id };
        }
      }
      const type = typeRef();
      if (peek().k === 'id') {
        const id = peek();
        pos++;
        return { qualifier, type, id };
      }
    } catch (e) {
      if (!(e instanceof ScriptError) || e.fatal) throw e;
    }
    pos = save;
    count = saveCount;
    return null;
  }

  // ------------------------------------------------------------ expressions
  function expr() {
    enter(peek());
    const c = or();
    let out = c;
    if (isOp(peek(), '?')) {
      const at = toks[pos++];
      const a = expr();
      expectOp(':');
      const b = expr();
      out = node('ter', at, { c, a, b });
    }
    depth--;
    return out;
  }
  function or() {
    let a = and();
    while (isWord(peek(), 'or')) {
      const at = toks[pos++];
      a = node('bin', at, { op: 'or', a, b: and() });
    }
    return a;
  }
  function and() {
    let a = equality();
    while (isWord(peek(), 'and')) {
      const at = toks[pos++];
      a = node('bin', at, { op: 'and', a, b: equality() });
    }
    return a;
  }
  function equality() {
    let a = relation();
    while (isOp(peek(), '==') || isOp(peek(), '!=')) {
      const at = toks[pos++];
      a = node('bin', at, { op: at.v, a, b: relation() });
    }
    return a;
  }
  function relation() {
    let a = sum();
    while (isOp(peek(), '<') || isOp(peek(), '<=') || isOp(peek(), '>') || isOp(peek(), '>=')) {
      const at = toks[pos++];
      a = node('bin', at, { op: at.v, a, b: sum() });
    }
    return a;
  }
  function sum() {
    let a = product();
    while (isOp(peek(), '+') || isOp(peek(), '-')) {
      const at = toks[pos++];
      a = node('bin', at, { op: at.v, a, b: product() });
    }
    return a;
  }
  function product() {
    let a = unary();
    while (isOp(peek(), '*') || isOp(peek(), '/') || isOp(peek(), '%')) {
      const at = toks[pos++];
      a = node('bin', at, { op: at.v, a, b: unary() });
    }
    return a;
  }
  function unary() {
    const t = peek();
    if (isOp(t, '-') || isOp(t, '+') || isWord(t, 'not')) {
      pos++;
      enter(t);
      const a = unary();
      depth--;
      return node('un', t, { op: t.v, a });
    }
    return postfix();
  }
  // array.new<float>(…): a generic call, or a comparison? Only a type list closed by > and followed by ( is a call
  function tryGeneric() {
    const save = pos;
    const saveCount = count;
    try {
      pos++;
      const args = [typeRef()];
      while (isOp(peek(), ',')) {
        pos++;
        args.push(typeRef());
      }
      if (isOp(peek(), '>') && isOp(peek(1), '(')) {
        pos++;
        return args;
      }
    } catch (e) {
      if (!(e instanceof ScriptError) || e.fatal) throw e;
    }
    pos = save;
    count = saveCount;
    return null;
  }
  function postfix() {
    let a = primary();
    for (;;) {
      const t = peek();
      if (isOp(t, '.') && peek(1).k === 'id') {
        pos += 2;
        a = node('member', toks[pos - 1], { obj: a, name: toks[pos - 1].v });
        continue;
      }
      if (isOp(t, '(')) {
        a = call(a, null);
        continue;
      }
      if (isOp(t, '<') && (a.t === 'id' || a.t === 'member')) {
        const generic = tryGeneric();
        if (generic) {
          a = call(a, generic);
          continue;
        }
        break;
      }
      if (isOp(t, '[')) {
        pos++;
        enter(t);
        const n = expr();
        depth--;
        expectOp(']', t);
        a = node('idx', t, { a, n });
        continue;
      }
      break;
    }
    return a;
  }
  function call(callee, generic) {
    const open = toks[pos++];
    const list = [];
    const named = [];
    while (!isOp(peek(), ')')) {
      if (list.length + named.length > 0) {
        if (!isOp(peek(), ',')) throw peek().k === 'nl' || peek().k === 'eof' ? fail('E_CLOSE', open, { text: ')' }) : unexpected(peek());
        pos++;
        if (isOp(peek(), ')')) break; // a comma before the bracket
      }
      const t = peek();
      if (t.k === 'id' && isOp(peek(1), '=')) {
        pos += 2;
        named.push({ name: t.v, value: expr(), line: t.line, col: t.col });
      } else {
        if (named.length) throw fail('E_ARG_ORDER', t);
        list.push(expr());
      }
    }
    pos++;
    // The place of a call is where its name starts: ta.sma(…) — at "ta"
    let start = callee;
    while (start.t === 'member' || start.t === 'call' || start.t === 'idx') start = start.t === 'member' ? start.obj : start.t === 'call' ? start.callee : start.a;
    return node('call', start, { callee, list, named, generic: generic || null, at: callee, open });
  }
  function primary() {
    const t = peek();
    switch (t.k) {
      case 'num':
        pos++;
        return node('num', t, { v: t.v, int: t.int });
      case 'str':
        pos++;
        return node('str', t, { v: t.v });
      case 'color':
        pos++;
        return node('color', t, { v: t.v });
      case 'id':
        if (t.v === 'true' || t.v === 'false') {
          pos++;
          return node('bool', t, { v: t.v === 'true' });
        }
        if (t.v === 'and' || t.v === 'or') throw unexpected(t);
        pos++;
        return node('id', t, { name: t.v });
      case 'op':
        if (t.v === '(') {
          pos++;
          enter(t);
          const e = expr();
          depth--;
          expectOp(')', t);
          return e;
        }
        if (t.v === '[') {
          pos++;
          const items = [];
          while (!isOp(peek(), ']')) {
            if (items.length) expectOp(',', t);
            items.push(expr());
          }
          pos++;
          return node('tuple', t, { items });
        }
        break;
      default:
        break;
    }
    throw unexpected(t);
  }
  // The value of a declaration or a change: a formula or a block expression
  function value() {
    const t = peek();
    if (isWord(t, 'if') || isWord(t, 'switch') || isWord(t, 'while') || (isWord(t, 'for') && (peek(1).k === 'id' || isOp(peek(1), '[')))) return statement(true);
    return expr();
  }

  // ------------------------------------------------------------ blocks
  function block(owner) {
    const t = peek();
    if (t.k !== 'nl') throw unexpected(t);
    pos++;
    if (peek().k !== 'in') throw fail('E_BLOCK', peek().k === 'eof' ? owner : peek());
    const open = toks[pos++];
    if (++blocks > LIMITS.blocks) throw fatal('E_DEPTH', open);
    const list = statements(true);
    blocks--;
    return list;
  }
  // One statement and those that follow it on the same line after commas
  function inline() {
    const out = [];
    do {
      comma = false;
      depth = 0;
      out.push(statement(false));
    } while (comma);
    return out;
  }
  // A statement list until the end of the block (inside) or of the script
  function statements(inside) {
    const list = [];
    for (;;) {
      const t = peek();
      if (t.k === 'eof') return list;
      if (t.k === 'de') {
        if (inside) {
          pos++;
          return list;
        }
        pos++;
        continue;
      }
      if (t.k === 'nl') {
        pos++;
        continue;
      }
      if (errors.length >= LIMITS.errors) return list;
      try {
        depth = 0;
        for (const st of inline()) if (st) list.push(st);
      } catch (e) {
        if (!(e instanceof ScriptError)) throw e;
        if (errors.length < LIMITS.errors) errors.push(e);
        if (e.fatal) throw e;
        recover();
      }
    }
  }
  // After an error: skip to the end of the line and over a block that belongs to it
  function recover() {
    let level = 0;
    for (;;) {
      const t = peek();
      if (t.k === 'eof') return;
      if (t.k === 'in') level++;
      else if (t.k === 'de') {
        if (level === 0) return;
        level--;
        pos++;
        if (level === 0 && peek().k !== 'in' && !isWord(peek(), 'else')) return;
        continue;
      } else if (t.k === 'nl' && level === 0) {
        pos++;
        if (peek().k !== 'in') return;
        continue;
      }
      pos++;
    }
  }
  // End of a simple statement: the line ends (a block statement has already eaten its end)
  function done() {
    if (toks[pos - 1] && toks[pos - 1].k === 'de') return;
    const t = peek();
    // a = 1, b = 2: several statements on one line (the caller reads the next one, inline())
    if (isOp(t, ',') && peek(1).k !== 'nl') {
      pos++;
      comma = true;
      return;
    }
    if (t.k === 'nl') {
      pos++;
      return;
    }
    if (t.k === 'eof' || t.k === 'de') return;
    if (isOp(t, '=')) throw fail('E_UNEXPECTED', t, { text: '=' });
    throw unexpected(t);
  }

  // ------------------------------------------------------------ statements
  // asValue: the statement is the value of a declaration (if, switch, for, while)
  function statement(asValue) {
    const t = peek();
    if (t.k === 'id') {
      const next = peek(1);
      switch (t.v) {
        case 'if':
          return ifStatement();
        case 'for':
          if (next.k === 'id' || isOp(next, '[')) return forStatement();
          break;
        case 'while':
          return whileStatement();
        case 'switch':
          return switchStatement();
        case 'break':
        case 'continue':
          if (next.k === 'nl' || next.k === 'eof' || next.k === 'de') {
            pos++;
            const st = node(t.v, t, {});
            done();
            return st;
          }
          break;
        case 'import':
          if (next.k === 'id') {
            const st = node('import', t, {});
            while (peek().k !== 'nl' && peek().k !== 'eof') pos++;
            done();
            return st;
          }
          break;
        case 'export':
          if (next.k === 'id') {
            pos++;
            const st = statement(false);
            if (st && (st.t === 'fn' || st.t === 'type' || st.t === 'enum')) st.export = true;
            return st;
          }
          break;
        case 'method':
          if (next.k === 'id' && isOp(peek(2), '(')) {
            pos++;
            return functionDef(true);
          }
          break;
        case 'type':
          if (next.k === 'id' && peek(2).k === 'nl') return typeDef();
          break;
        case 'enum':
          if (next.k === 'id' && peek(2).k === 'nl') return enumDef();
          break;
        case 'var':
        case 'varip':
          if (next.k === 'id' || isOp(next, '[')) {
            pos++;
            return declaration(t.v, t);
          }
          break;
        default:
          break;
      }
      if (isOp(next, '(') && isFunctionHead()) return functionDef(false);
    }
    if (asValue) throw unexpected(t);
    if (isOp(t, '[') && isTupleHead()) return tupleDeclaration(t);
    if (t.k === 'id') {
      const st = declaration('', t);
      if (st) return st;
    }
    // A change of a variable or a field, or a call
    const target = expr();
    const op = peek();
    if (op.k === 'op' && ASSIGN_OPS.has(op.v)) {
      pos++;
      if (target.t !== 'id' && target.t !== 'member') throw fail('E_UNEXPECTED', op, { text: op.v });
      const st = node('assign', op, { op: op.v, target, value: value() });
      done();
      return st;
    }
    const st = node('expr', t, { value: target });
    done();
    return st;
  }
  // [var|varip] [qualifier] [Type] name = value; null when it is not a declaration
  function declaration(mode, at) {
    if (mode && isOp(peek(), '[') && isTupleHead()) return tupleDeclaration(at, mode);
    let qualifier = '';
    let type = null;
    let id = null;
    if (peek().k === 'id' && isOp(peek(1), '=')) {
      id = toks[pos++];
    } else {
      const save = pos;
      const typed = tryTypedName();
      if (typed && isOp(peek(), '=')) {
        ({ qualifier, type, id } = typed);
      } else if (mode) {
        throw unexpected(peek());
      } else {
        // Not a declaration after all ("not na(x)", "a.b(c)"): the statement is read again as an expression
        pos = save;
        return null;
      }
    }
    pos++; // =
    const st = node('decl', id, { mode, qualifier, type, name: id.v, value: value(), at });
    done();
    return st;
  }
  function isTupleHead() {
    let k = pos + 1;
    for (;;) {
      if (toks[k].k !== 'id') return false;
      k++;
      if (isOp(toks[k], ',')) {
        k++;
        continue;
      }
      if (isOp(toks[k], ']')) return isOp(toks[k + 1], '=');
      return false;
    }
  }
  function tupleDeclaration(at, mode = '') {
    pos++;
    const names = [];
    while (!isOp(peek(), ']')) {
      if (names.length) expectOp(',');
      const t = name();
      names.push({ name: t.v, line: t.line, col: t.col });
    }
    pos += 2; // ] =
    const st = node('tdecl', at, { mode, names, value: value() });
    done();
    return st;
  }
  // name(…) => at the start of a statement: a function definition
  function isFunctionHead() {
    let k = pos + 2;
    let level = 1;
    while (level > 0) {
      const t = toks[k];
      if (t.k === 'eof' || t.k === 'nl') return false;
      if (isOp(t, '(')) level++;
      else if (isOp(t, ')')) level--;
      k++;
    }
    return isOp(toks[k], '=>');
  }
  function functionDef(method) {
    const id = name();
    const open = expectOp('(');
    const params = [];
    while (!isOp(peek(), ')')) {
      if (params.length) expectOp(',', open);
      let qualifier = '';
      let type = null;
      let pid = null;
      if (peek().k === 'id' && (isOp(peek(1), ',') || isOp(peek(1), ')') || isOp(peek(1), '='))) pid = name();
      else {
        const typed = tryTypedName();
        if (!typed) throw unexpected(peek());
        ({ qualifier, type, id: pid } = typed);
      }
      let def = null;
      if (isOp(peek(), '=')) {
        pos++;
        def = expr();
      }
      params.push({ name: pid.v, qualifier, type, def, line: pid.line, col: pid.col });
    }
    pos++;
    expectOp('=>');
    const fn = node('fn', id, { name: id.v, params, method, body: null });
    if (peek().k === 'nl') fn.body = block(id);
    else fn.body = inline().filter(Boolean);
    return fn;
  }
  function ifStatement() {
    const at = toks[pos++];
    const cond = expr();
    const then = block(at);
    let els = null;
    if (isWord(peek(), 'else')) {
      const e = toks[pos++];
      if (isWord(peek(), 'if')) {
        depth = 0;
        els = [ifStatement()];
      } else els = block(e);
    }
    return node('if', at, { cond, then, els });
  }
  function forStatement() {
    const at = toks[pos++];
    if (isOp(peek(), '[')) {
      const open = toks[pos++];
      const names = [];
      while (!isOp(peek(), ']')) {
        if (names.length) expectOp(',', open);
        const t = name();
        names.push({ name: t.v, line: t.line, col: t.col });
      }
      pos++;
      if (!isWord(peek(), 'in')) throw unexpected(peek());
      pos++;
      const src = expr();
      return node('forin', at, { names, src, body: block(at) });
    }
    if (peek().k === 'id' && peek(1).k === 'id' && !isWord(peek(1), 'in')) pos++; // for int i = …
    const id = name();
    if (isWord(peek(), 'in')) {
      pos++;
      const src = expr();
      return node('forin', at, { names: [{ name: id.v, line: id.line, col: id.col }], src, body: block(at) });
    }
    expectOp('=');
    const from = expr();
    if (!isWord(peek(), 'to')) throw peek().k === 'nl' ? fail('E_CLOSE', peek(), { text: 'to' }) : unexpected(peek());
    pos++;
    const to = expr();
    let by = null;
    if (isWord(peek(), 'by')) {
      pos++;
      by = expr();
    }
    return node('for', at, { name: id.v, nameAt: id, from, to, by, body: block(at) });
  }
  function whileStatement() {
    const at = toks[pos++];
    const cond = expr();
    return node('while', at, { cond, body: block(at) });
  }
  function switchStatement() {
    const at = toks[pos++];
    const subject = peek().k === 'nl' ? null : expr();
    if (peek().k !== 'nl') throw unexpected(peek());
    pos++;
    if (peek().k !== 'in') throw fail('E_BLOCK', peek());
    pos++;
    if (++blocks > LIMITS.blocks) throw fatal('E_DEPTH', at);
    const cases = [];
    for (;;) {
      const t = peek();
      if (t.k === 'de') {
        pos++;
        break;
      }
      if (t.k === 'eof') break;
      if (t.k === 'nl') {
        pos++;
        continue;
      }
      depth = 0;
      let when = null;
      if (isOp(t, '=>')) pos++;
      else {
        when = expr();
        expectOp('=>');
      }
      const body = peek().k === 'nl' ? block(t) : inline().filter(Boolean);
      cases.push({ when, body, line: t.line, col: t.col });
    }
    blocks--;
    return node('switch', at, { subject, cases });
  }
  function typeDef() {
    const at = toks[pos++];
    const id = name();
    const fields = [];
    if (peek().k !== 'nl') throw unexpected(peek());
    pos++;
    if (peek().k !== 'in') throw fail('E_BLOCK', peek());
    pos++;
    for (;;) {
      const t = peek();
      if (t.k === 'de') {
        pos++;
        break;
      }
      if (t.k === 'eof') break;
      if (t.k === 'nl') {
        pos++;
        continue;
      }
      if (isWord(t, 'varip')) pos++;
      const typed = tryTypedName();
      if (!typed) throw unexpected(peek());
      let def = null;
      if (isOp(peek(), '=')) {
        pos++;
        def = expr();
      }
      fields.push({ name: typed.id.v, type: typed.type, def, line: typed.id.line, col: typed.id.col });
      done();
    }
    return node('type', id, { name: id.v, fields, at });
  }
  function enumDef() {
    pos++;
    const id = name();
    pos++; // nl
    if (peek().k !== 'in') throw fail('E_BLOCK', peek());
    pos++;
    const members = [];
    for (;;) {
      const t = peek();
      if (t.k === 'de') {
        pos++;
        break;
      }
      if (t.k === 'eof') break;
      if (t.k === 'nl') {
        pos++;
        continue;
      }
      const m = name();
      let title = m.v;
      if (isOp(peek(), '=')) {
        pos++;
        const s = peek();
        if (s.k !== 'str') throw unexpected(s);
        pos++;
        title = s.v;
      }
      members.push({ name: m.v, title });
      done();
    }
    return node('enum', id, { name: id.v, members });
  }

  let body = [];
  try {
    body = statements(false);
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    if (!errors.includes(e) && errors.length < LIMITS.errors) errors.push(e);
  }
  return body;
}
