// Symbolic interpreter for one CARE socket file (Phase 1–3 engine, no LLM).
//
// Runs a handler on abstract values. When a condition cannot be decided, the run
// forks into both branches and records the assumption (sound within the listed
// assumptions: unknown = both sides kept). Calls are followed automatically:
//   this.method            -> same class, else Socket.js base method (contract)
//   this.models["t"].m     -> db/models/t.js static m, else MetaModel base method (contract)
//   sequelize.models.t.m   -> same
//   ClassName.m / this.m   -> inside a model file: that model's static m
//   add / updateById       -> the model's beforeCreate / beforeUpdate / afterUpdate hooks
// Depth limit: 2 followed levels below the handler. Deeper calls return an unknown value
// and are listed as "not followed".

import fs from "node:fs";
import path from "node:path";
import * as acorn from "acorn";
import * as walk from "acorn-walk";

const MAX_DEPTH = 2;
const MAX_FORKS = 4000;

// ---------- values ----------
export const V = {
  undef: { t: "undef" }, nul: { t: "null" },
  bool: (v) => ({ t: "bool", v }),
  num: (c, s) => ({ t: "num", c, s }),           // c: zero | pos | nonneg | any
  sym: (s, extra = {}) => ({ t: "sym", s, ...extra }),
  set: (s) => ({ t: "set", s }),                  // a value that is there (truthy, not null)
  obj: (fields = {}) => ({ t: "obj", fields }),
  row: (table, ref, fields, existKey) => ({ t: "row", table, ref, fields, existKey }),
  model: (table) => ({ t: "model", table }),
  fn: (node, ctx) => ({ t: "fn", node, ctx }),
  err: (key) => ({ t: "err", key }),
};
const show = (v) => v?.t === "sym" || v?.t === "set" || v?.t === "num" ? (v.s ?? v.c) : v?.t;

// ---------- program loading ----------
export class Program {
  constructor(backend) {
    this.backend = backend;
    this.files = {};
  }
  file(rel) {
    if (this.files[rel]) return this.files[rel];
    const abs = path.join(this.backend, rel);
    if (!fs.existsSync(abs)) return (this.files[rel] = null);
    const src = fs.readFileSync(abs, "utf8");
    const ast = acorn.parse(src, { ecmaVersion: 2023, sourceType: "script", locations: true });
    const methods = {}, hooks = {};
    let className = null;
    walk.full(ast, (n) => {
      if (n.type === "ClassDeclaration" && !className) className = n.id.name;
      if (n.type === "MethodDefinition") methods[n.key.name ?? n.key.value] = n;
      if (n.type === "Property" && n.key?.name === "hooks" && n.value.type === "ObjectExpression")
        for (const p of n.value.properties) if (/Function/.test(p.value.type)) hooks[p.key.name] = p.value;
    });
    return (this.files[rel] = { rel, src, ast, methods, hooks, className });
  }
  modelFile(table) { return this.file(`db/models/${table}.js`); }
  text(file, n) { return file.src.slice(n.start, n.end).replace(/\s+/g, " "); }
}

// ---------- state ----------
let forkCount = 0;
function newState(sit) {
  return { frames: [], assume: new Map(), facts: new Map(), effects: [], sit, depth: 0, unfollowed: [] };
}
function clone(st) {
  if (++forkCount > MAX_FORKS) throw new Error("fork limit reached");
  return {
    frames: st.frames.map((f) => ({ ...f, env: f.env.map((m) => new Map(m)) })),
    assume: new Map(st.assume), facts: new Map(st.facts), effects: [...st.effects],
    sit: st.sit, depth: st.depth, unfollowed: [...st.unfollowed],
    rows: st.rows ? Object.fromEntries(Object.entries(st.rows).map(([k, r]) => [k, { state: r.state, fields: { ...r.fields } }])) : undefined,
    inputTables: st.inputTables ? new Set(st.inputTables) : undefined,
    where: st.where ? { ...st.where } : undefined, afterCommit: st.afterCommit,
  };
}
const frame = (st) => st.frames[st.frames.length - 1];
function lookup(st, name) {
  const f = frame(st);
  for (let i = f.env.length - 1; i >= 0; i--) if (f.env[i].has(name)) return f.env[i].get(name);
  return undefined;
}
function assign(st, name, v, declare = false) {
  const f = frame(st);
  if (declare) { f.env[f.env.length - 1].set(name, v); return; }
  for (let i = f.env.length - 1; i >= 0; i--) if (f.env[i].has(name)) { f.env[i].set(name, v); return; }
  f.env[f.env.length - 1].set(name, v);
}

// ---------- truthiness and comparisons ----------
function truth(v) {
  switch (v?.t) {
    case "undef": case "null": return false;
    case "bool": return v.v;
    case "num": return v.c === "zero" ? false : v.c === "pos" ? true : null;
    case "set": case "obj": case "model": case "fn": case "err": return true;
    case "row": return v.existKey ? null : true;
    default: return null;
  }
}
const isPrim = (v) => ["undef", "null", "bool"].includes(v?.t) || (v?.t === "num" && v.c === "zero");
function same(a, b) {
  if (a.t === "sym" && b.t === "sym") return a.s === b.s ? true : null;
  if (a.t === "set" && b.t === "set" && a.s && a.s === b.s) return true;
  return null;
}
function compare(op, a, b) {
  const loose = op === "==" || op === "!=";
  const neg = op === "!==" || op === "!=";
  let eq = null;
  if (isPrim(a) && isPrim(b)) {
    if (loose && ["undef", "null"].includes(a.t) && ["undef", "null"].includes(b.t)) eq = true;
    else if (a.t !== b.t) eq = false;
    else eq = a.t === "bool" ? a.v === b.v : true;
  } else if ((["undef", "null"].includes(a.t) && ["set", "obj", "row", "model"].includes(b.t) && !b.existKey) ||
             (["undef", "null"].includes(b.t) && ["set", "obj", "row", "model"].includes(a.t) && !a.existKey)) eq = false;
  else if (a.t === "num" && b.t === "null" || a.t === "null" && b.t === "num") eq = false;
  else if (a.t === "num" && b.t === "num" && a.c !== "any" && b.c !== "any" && a.c !== "nonneg" && b.c !== "nonneg") eq = a.c === "zero" && b.c === "zero" ? true : (a.c !== b.c ? false : null);
  else eq = same(a, b);
  return eq === null ? null : (neg ? !eq : eq);
}
function order(op, a, b) {
  const n = (v) => v.t === "null" ? "zero" : v.t === "num" ? v.c : null;
  const x = n(a), y = n(b);
  if (!x || !y) return null;
  if (op === ">" && x === "zero" && (y === "zero" || y === "pos" || y === "nonneg")) return false;
  if (op === ">" && x === "pos" && y === "zero") return true;
  if (op === ">=" && x === "zero" && y === "pos") return false;
  if (op === ">=" && y === "zero" && x !== "any") return true;
  if (op === "<" && x === "zero" && y === "pos") return true;
  return null;
}
function add(a, b) {
  const n = (v) => v.t === "null" ? "zero" : v.t === "num" ? v.c : null;
  const x = n(a), y = n(b);
  if (!x || !y) return V.sym(`${show(a)} + ${show(b)}`);
  if (x === "pos" || y === "pos") return V.num(x === "any" || y === "any" ? "any" : "pos");
  if (x === "zero") return V.num(y);
  if (y === "zero") return V.num(x);
  return V.num(x === "any" || y === "any" ? "any" : "nonneg");
}

// ---------- the interpreter ----------
export class Interp {
  constructor(prog, contracts, opts = {}) {
    this.p = prog; this.contracts = contracts; this.log = opts.log ?? (() => {});
    this.fieldTests = [];    // pass 1: comparisons the code makes on fields (for situations)
  }

  // returns [{st, v}] or [{st, ctl}] where ctl = {k:"throw", key, crash?} | {k:"return", v}
  async evalE(n, st, ctx) {
    const f = ctx.file;
    switch (n.type) {
      case "Literal": return [{ st, v: n.value === null ? V.nul : typeof n.value === "number" ? V.num(n.value === 0 ? "zero" : n.value > 0 ? "pos" : "any") : typeof n.value === "boolean" ? V.bool(n.value) : V.set(JSON.stringify(n.value)) }];
      case "TemplateLiteral": return [{ st, v: V.set("`text`") }];
      case "Identifier": {
        if (n.name === "undefined") return [{ st, v: V.undef }];
        const v = lookup(st, n.name);
        if (v !== undefined) return [{ st, v }];
        if (n.name === "sequelize") return [{ st, v: { t: "sequelize" } }];
        if (ctx.modelTable && n.name === ctx.file.className) return [{ st, v: V.model(ctx.modelTable) }];
        return [{ st, v: V.sym(n.name) }];
      }
      case "ThisExpression": return [{ st, v: ctx.thisVal }];
      case "AwaitExpression": return this.evalE(n.argument, st, ctx);
      case "ParenthesizedExpression": return this.evalE(n.expression, st, ctx);
      case "ObjectExpression": {
        let outs = [{ st, v: V.obj({}) }];
        for (const p of n.properties) {
          if (p.type === "SpreadElement") continue;
          const key = p.key.name ?? p.key.value;
          const next = [];
          for (const o of outs) {
            if (o.ctl) { next.push(o); continue; }
            for (const r of await this.evalE(p.value, o.st, ctx)) {
              if (r.ctl) next.push(r); else next.push({ st: r.st, v: V.obj({ ...o.v.fields, [key]: r.v }) });
            }
          }
          outs = next;
        }
        return outs;
      }
      case "ArrayExpression": return [{ st, v: V.sym("[array]", { arr: true }) }];
      case "ArrowFunctionExpression": case "FunctionExpression": return [{ st, v: V.fn(n, ctx) }];
      case "UnaryExpression": {
        const outs = [];
        for (const r of await this.evalE(n.argument, st, ctx)) {
          if (r.ctl) { outs.push(r); continue; }
          if (n.operator === "!") { const t = truth(r.v); outs.push({ st: r.st, v: t === null ? V.sym(`!(${show(r.v)})`, { not: r.v, src: this.p.text(f, n) }) : V.bool(!t) }); }
          else outs.push({ st: r.st, v: V.sym(this.p.text(f, n)) });
        }
        return outs;
      }
      case "LogicalExpression": {
        const outs = [];
        for (const l of await this.evalE(n.left, st, ctx)) {
          if (l.ctl) { outs.push(l); continue; }
          if (n.operator === "??") {
            if (["undef", "null"].includes(l.v.t)) outs.push(...await this.evalE(n.right, l.st, ctx)); else outs.push(l);
            continue;
          }
          // a fallback value ("x || 'default'") is just a value: no fork
          if (n.operator === "||" && n.right.type === "Literal" && truth(l.v) === null) { outs.push({ st: l.st, v: V.set(this.p.text(f, n)) }); continue; }
          // decide the left side first (fork when unknown), then evaluate the right side only where JS would
          for (const b of this.branch(l.v, l.st, n.left, ctx)) {
            if (n.operator === "&&" && !b.val || n.operator === "||" && b.val) { outs.push({ st: b.st, v: truth(l.v) === null ? V.bool(b.val) : l.v }); continue; }
            outs.push(...await this.evalE(n.right, b.st, ctx));
          }
        }
        return outs;
      }
      case "BinaryExpression": {
        const outs = [];
        for (const l of await this.evalE(n.left, st, ctx)) {
          if (l.ctl) { outs.push(l); continue; }
          for (const r of await this.evalE(n.right, l.st, ctx)) {
            if (r.ctl) { outs.push(r); continue; }
            if (n.operator !== "+") { this.noteFieldTest(l.v, n.operator, r.v); this.noteFieldTest(r.v, n.operator, l.v); }
            let res;
            if (["===", "!==", "==", "!="].includes(n.operator)) {
              res = compare(n.operator, l.v, r.v);
              // an input already known to be truthy is not 0, null or undefined
              const known = (x) => x?.t === "sym" && (r.st.assume.get(x.s) === true);
              const falsy = (x) => ["undef", "null"].includes(x?.t) || (x?.t === "num" && x.c === "zero");
              if (res === null && ((known(l.v) && falsy(r.v)) || (known(r.v) && falsy(l.v)))) res = n.operator === "!==" || n.operator === "!=";
            }
            else if ([">", ">=", "<", "<="].includes(n.operator)) res = order(n.operator, l.v, r.v);
            else if (n.operator === "+") { outs.push({ st: r.st, v: add(l.v, r.v) }); continue; }
            else if (n.operator === "in") res = null;
            else { outs.push({ st: r.st, v: V.sym(this.p.text(f, n)) }); continue; }
            outs.push({ st: r.st, v: res === null ? V.sym(this.p.text(f, n), { line: n.loc.start.line, file: f.rel }) : V.bool(res) });
          }
        }
        return outs;
      }
      case "AssignmentExpression": {
        const outs = [];
        for (const r of await this.evalE(n.right, st, ctx)) {
          if (r.ctl) { outs.push(r); continue; }
          if (n.left.type === "Identifier") assign(r.st, n.left.name, r.v);
          else if (n.left.type === "MemberExpression") {
            for (const o of await this.evalE(n.left.object, r.st, ctx)) {
              if (o.ctl || !o.v?.fields) continue;
              o.v.fields[n.left.property.name] = r.v;   // instance fields (hooks set them)
            }
          }
          outs.push(r);
        }
        return outs;
      }
      case "MemberExpression": return this.member(n, st, ctx);
      case "ConditionalExpression": {
        const outs = [];
        for (const c of await this.evalE(n.test, st, ctx)) {
          if (c.ctl) { outs.push(c); continue; }
          for (const b of this.branch(c.v, c.st, n.test, ctx)) outs.push(...await this.evalE(b.val ? n.consequent : n.alternate, b.st, ctx));
        }
        return outs;
      }
      case "NewExpression": {
        if (n.callee.name === "TranslatableError" || n.callee.name === "Error") {
          const a = n.arguments[0];
          return [{ st, v: V.err(a?.type === "Literal" ? a.value : this.p.text(f, a ?? n)) }];
        }
        return [{ st, v: V.set(this.p.text(f, n)) }];
      }
      case "CallExpression": return this.call(n, st, ctx);
      default: return [{ st, v: V.sym(this.p.text(f, n)) }];
    }
  }

  noteFieldTest(v, op, other) {
    if (v?.field) this.fieldTests.push({ table: v.field.table, field: v.field.name, op, other: other?.t === "num" ? other.c : other?.t });
  }

  async member(n, st, ctx) {
    const outs = [];
    for (const o of await this.evalE(n.object, st, ctx)) {
      if (o.ctl) { outs.push(o); continue; }
      let key;
      if (n.computed) {
        if (n.property.type === "Literal") key = n.property.value;
        else { const kr = await this.evalE(n.property, o.st, ctx); key = `<${show(kr[0].v)}>`; }
      } else key = n.property.name;
      const v = o.v;
      // models and sequelize
      if (v?.t === "sequelize" && key === "models") { outs.push({ st: o.st, v: { t: "models" } }); continue; }
      if (v?.t === "models") { outs.push({ st: o.st, v: V.model(key) }); continue; }
      if (v?.t === "this" && key === "models") { outs.push({ st: o.st, v: { t: "models" } }); continue; }
      if (v?.t === "this" && ["socket", "server", "logger"].includes(key)) { outs.push({ st: o.st, v: { t: "infra", name: key } }); continue; }
      if (v?.t === "this" && key === "userId") { outs.push({ st: o.st, v: V.sym("caller.id", { caller: true }) }); continue; }
      if (v?.t === "model" && key === "userId") { outs.push({ st: o.st, v: V.undef }); continue; } // static this.userId on a model class
      // crash on missing values
      if (v?.t === "undef" || v?.t === "null") {
        outs.push({ st: o.st, ctl: { k: "throw", key: `crash (TypeError reading .${key})`, crash: true, line: n.loc.start.line, file: ctx.file.rel } });
        continue;
      }
      if (v?.t === "row" && v.existKey && !o.st.assume.has(v.existKey) && !o.st.facts.has(v.existKey)) {
        const a = clone(o.st); a.assume.set(v.existKey, false); a.where = { ...(a.where ?? {}), [v.existKey]: `${ctx.file.rel}:${n.loc.start.line}` };
        outs.push({ st: a, ctl: { k: "throw", key: `crash (TypeError reading .${key})`, crash: true, line: n.loc.start.line, file: ctx.file.rel } });
        const b = clone(o.st); b.assume.set(v.existKey, true); b.where = { ...(b.where ?? {}), [v.existKey]: `${ctx.file.rel}:${n.loc.start.line}` };
        outs.push({ st: b, v: this.field(v, key) });
        continue;
      }
      if (v?.t === "row" && v.existKey && (o.st.assume.get(v.existKey) === false || o.st.facts.get(v.existKey) === false)) {
        outs.push({ st: o.st, ctl: { k: "throw", key: `crash (TypeError reading .${key})`, crash: true, line: n.loc.start.line, file: ctx.file.rel } });
        continue;
      }
      if (v?.t === "row") { outs.push({ st: o.st, v: this.field(v, key) }); continue; }
      if (v?.t === "obj") { outs.push({ st: o.st, v: key in v.fields ? v.fields[key] : (v.input ? V.undef : V.undef) }); continue; }
      if (v?.t === "sym" && v.input && key === "length") { outs.push({ st: o.st, v: V.num("nonneg", `${v.s}.length`) }); continue; }
      if (v?.t === "sym" && v.input) { outs.push({ st: o.st, v: V.sym(`${v.s}.${key}`, { input: true }) }); continue; }
      if (v?.t === "sym" && v.arr && key === "length") { outs.push({ st: o.st, v: V.num("nonneg", `${v.s}.length`) }); continue; }
      outs.push({ st: o.st, v: V.sym(`${show(v)}.${key}`) });
    }
    return outs;
  }
  field(row, key) {
    if (key in row.fields) return row.fields[key];
    return V.sym(`${row.ref}.${key}`, { field: { table: row.table, name: key } });
  }

  // fork on an unknown truth value, recording the assumption
  branch(v, st, node, ctx) {
    if (v?.field) this.fieldTests.push({ table: v.field.table, field: v.field.name, op: "truthy", other: null });
    if (v?.not?.field) this.fieldTests.push({ table: v.not.field.table, field: v.not.field.name, op: "truthy", other: null });
    const t = truth(v);
    if (t !== null) return [{ st, val: t }];
    const key = v.existKey ?? (v.s ?? this.p.text(ctx.file, node));
    const where = `${ctx.file.rel}:${node.loc.start.line}`;
    if (st.assume.has(key)) return [{ st, val: st.assume.get(key) }];
    if (st.facts.has(key)) return [{ st, val: st.facts.get(key) }];
    // a negated unknown shares its assumption with the positive form
    if (v.not) {
      const inner = v.not.existKey ?? v.not.s;
      if (st.assume.has(inner)) return [{ st, val: !st.assume.get(inner) }];
      if (st.facts.has(inner)) return [{ st, val: !st.facts.get(inner) }];
      const a = clone(st); a.assume.set(inner, true); a.where = { ...(a.where ?? {}), [inner]: where };
      const b = clone(st); b.assume.set(inner, false); b.where = { ...(b.where ?? {}), [inner]: where };
      return [{ st: a, val: false }, { st: b, val: true }];
    }
    const a = clone(st); a.assume.set(key, true); a.where = { ...(st.where ?? {}), [key]: where };
    const b = clone(st); b.assume.set(key, false); b.where = { ...(st.where ?? {}), [key]: where };
    return [{ st: a, val: true }, { st: b, val: false }];
  }

  // ---------- statements ----------
  async exec(stmts, st, ctx) {
    let outs = [{ st }];
    for (const s of stmts) {
      const next = [];
      for (const o of outs) {
        if (o.ctl) { next.push(o); continue; }
        next.push(...await this.stmt(s, o.st, ctx));
      }
      outs = next;
    }
    return outs;
  }
  async stmt(s, st, ctx) {
    switch (s.type) {
      case "BlockStatement": {
        frame(st).env.push(new Map());
        const r = await this.exec(s.body, st, ctx);
        for (const o of r) frame(o.st).env.pop();
        return r;
      }
      case "ExpressionStatement": return (await this.evalE(s.expression, st, ctx)).map((r) => r.ctl ? r : { st: r.st });
      case "VariableDeclaration": {
        let outs = [{ st }];
        for (const d of s.declarations) {
          const next = [];
          for (const o of outs) {
            if (o.ctl) { next.push(o); continue; }
            if (!d.init) { assign(o.st, d.id.name, V.undef, true); next.push(o); continue; }
            for (const r of await this.evalE(d.init, o.st, ctx)) {
              if (r.ctl) { next.push(r); continue; }
              if (d.id.type === "Identifier") assign(r.st, d.id.name, r.v, true);
              else if (d.id.type === "ObjectPattern") for (const p of d.id.properties) if (p.key) assign(r.st, p.value?.name ?? p.key.name, V.sym(`${show(r.v)}.${p.key.name}`), true);
              next.push({ st: r.st });
            }
          }
          outs = next;
        }
        return outs;
      }
      case "IfStatement": {
        const outs = [];
        for (const c of await this.evalE(s.test, st, ctx)) {
          if (c.ctl) { outs.push(c); continue; }
          for (const b of this.branch(c.v, c.st, s.test, ctx)) {
            if (b.val) outs.push(...await this.stmt(s.consequent, b.st, ctx));
            else if (s.alternate) outs.push(...await this.stmt(s.alternate, b.st, ctx));
            else outs.push({ st: b.st });
          }
        }
        return outs;
      }
      case "ReturnStatement": {
        if (!s.argument) return [{ st, ctl: { k: "return", v: V.undef } }];
        return (await this.evalE(s.argument, st, ctx)).map((r) => r.ctl ? r : { st: r.st, ctl: { k: "return", v: r.v } });
      }
      case "ThrowStatement": {
        return (await this.evalE(s.argument, st, ctx)).map((r) => r.ctl ? r : { st: r.st, ctl: { k: "throw", key: r.v?.key ?? show(r.v), line: s.loc.start.line, file: ctx.file.rel } });
      }
      case "ForOfStatement": case "ForInStatement": {
        // abstract loop: zero iterations, or one iteration standing for "at least one"
        const outs = [];
        for (const r of await this.evalE(s.right, st, ctx)) {
          if (r.ctl) { outs.push(r); continue; }
          if (r.v?.t === "undef" || r.v?.t === "null") { outs.push({ st: r.st, ctl: { k: "throw", key: "crash (TypeError: not iterable)", crash: true, line: s.loc.start.line, file: ctx.file.rel } }); continue; }
          const lk = `${show(r.v)} is empty`, lw = `${ctx.file.rel}:${s.loc.start.line}`;
          const zero = clone(r.st); zero.assume.set(lk, true); zero.where = { ...(zero.where ?? {}), [lk]: lw };
          outs.push({ st: zero });
          const one = clone(r.st); one.assume.set(lk, false); one.where = { ...(one.where ?? {}), [lk]: lw };
          frame(one).env.push(new Map());
          const decl = s.left.type === "VariableDeclaration" ? s.left.declarations[0].id.name : s.left.name;
          assign(one, decl, V.sym(`item of ${show(r.v)}`), true);
          for (const o of await this.stmt(s.body, one, ctx)) { frame(o.st).env.pop(); outs.push(o.ctl?.k === "return" || o.ctl?.k === "throw" ? o : { st: o.st }); }
        }
        return outs;
      }
      case "WhileStatement": case "ForStatement": case "DoWhileStatement": {
        st.unfollowed.push(`loop at ${ctx.file.rel}:${s.loc.start.line} (treated as: may change the values it touches)`);
        return [{ st }];
      }
      case "TryStatement": {
        const outs = [];
        for (const o of await this.stmt(s.block, st, ctx)) {
          if (o.ctl?.k === "throw" && s.handler) {
            frame(o.st).env.push(new Map());
            if (s.handler.param) assign(o.st, s.handler.param.name, V.err(o.ctl.key), true);
            for (const h of await this.stmt(s.handler.body, o.st, ctx)) { frame(h.st).env.pop(); outs.push(h); }
          } else outs.push(o);
        }
        return outs;
      }
      case "EmptyStatement": return [{ st }];
      default:
        st.unfollowed.push(`${s.type} at ${ctx.file.rel}:${s.loc.start.line} (not modelled)`);
        return [{ st }];
    }
  }

  // ---------- functions ----------
  async callFn(fnNode, args, st, ctx, label) {
    if (st.depth >= MAX_DEPTH + 1) {
      st.unfollowed.push(`${label} (depth limit)`);
      return [{ st, v: V.sym(`result of ${label}`) }];
    }
    const callerDepth = st.depth;
    const pre = new Set(st.assume.keys());
    st.depth++;
    st.frames.push({ env: [new Map()] });
    fnNode.params.forEach((p, i) => {
      const name = p.type === "AssignmentPattern" ? p.left.name : p.name;
      if (name) assign(st, name, args[i] ?? (p.type === "AssignmentPattern" ? V.obj({}) : V.undef), true);
    });
    let outs;
    if (fnNode.body.type === "BlockStatement") outs = await this.exec(fnNode.body.body, st, ctx);
    else outs = (await this.evalE(fnNode.body, st, ctx)).map((r) => r.ctl ? r : { st: r.st, ctl: { k: "return", v: r.v } });
    const mapped = outs.map((o) => {
      o.st.frames.pop(); o.st.depth--;
      if (o.ctl?.k === "throw") return { st: o.st, ctl: o.ctl };
      return { st: o.st, v: o.ctl?.k === "return" ? o.ctl.v : V.undef };
    });
    if (callerDepth === 0) return mapped;           // the handler itself: keep every path
    // Followed function: summarise. Throwing paths are kept one by one (with their
    // conditions). Normal returns are joined into one: only the conditions shared by all
    // of them are kept, effects are joined, and the value is kept only if it is the same.
    const throws = mapped.filter((m) => m.ctl);
    const rets = mapped.filter((m) => !m.ctl);
    if (rets.length <= 1) return [...throws, ...rets];
    const first = rets[0];
    const shared = new Map([...first.st.assume].filter(([k, v]) => rets.every((r) => r.st.assume.get(k) === v)));
    const effects = [];
    const seenE = new Set();
    const before = st.effects?.length ?? 0;
    const keyOf = (e) => JSON.stringify({ ...e, may: undefined });
    const inAll = (e) => rets.every((r) => r.st.effects.some((x) => keyOf(x) === keyOf(e)));
    // an effect that only some returns have is a "may" effect; keep the conditions
    // (added inside this function) under which it happens
    const whenOf = (e) => rets.filter((r) => r.st.effects.some((x) => keyOf(x) === keyOf(e)))
      .map((r) => [...r.st.assume].filter(([k]) => !pre.has(k)).map(([k, v]) => ({ k, v, where: r.st.where?.[k] })));
    for (const r of rets) for (const e of r.st.effects) { const k = keyOf(e); if (!seenE.has(k)) { seenE.add(k); effects.push(inAll(e) ? e : { ...e, may: true, when: whenOf(e) }); } }
    const sameV = rets.every((r) => JSON.stringify(r.v) === JSON.stringify(first.v));
    first.st.assume = shared; first.st.effects = effects;
    first.st.unfollowed = [...new Set(rets.flatMap((r) => r.st.unfollowed))];
    return [...throws, { st: first.st, v: sameV ? first.v : V.sym(`result of ${label}`) }];
  }

  async evalArgs(nodes, st, ctx) {
    let outs = [{ st, args: [] }];
    for (const a of nodes) {
      const next = [];
      for (const o of outs) {
        if (o.ctl) { next.push(o); continue; }
        for (const r of await this.evalE(a, o.st, ctx)) next.push(r.ctl ? r : { st: r.st, args: [...o.args, r.v] });
      }
      outs = next;
    }
    return outs;
  }

  async call(n, st, ctx) {
    const f = ctx.file;
    const c = n.callee;
    if (c.type === "Identifier") {
      if (["require", "getEmailContent", "positiveInt", "workflowStepPairs", "assertStartBeforeEnd"].includes(c.name)) { st.unfollowed.push(`${c.name}() at ${f.rel}:${n.loc.start.line}`); return [{ st, v: V.sym(`${c.name}()`) }]; }
      return [{ st, v: V.sym(`${c.name}()`) }];
    }
    if (c.type !== "MemberExpression") return [{ st, v: V.sym(this.p.text(f, n)) }];
    const name = c.property.name ?? c.property.value;
    if (c.object.type === "Identifier" && ["Date", "Math", "JSON", "Object", "Array", "console", "Number", "String", "Promise"].includes(c.object.name)) {
      if (c.object.name === "Date" && name === "now") return [{ st, v: V.set("now") }];
      if (c.object.name === "Object" && name === "assign") {
        const outs = [];
        for (const a of await this.evalArgs(n.arguments, st, ctx)) {
          if (a.ctl) { outs.push(a); continue; }
          const [t, ...rest] = a.args;
          const merged = V.obj({ ...(t?.fields ?? {}) });
          for (const r of rest) Object.assign(merged.fields, r?.fields ?? {});
          outs.push({ st: a.st, v: merged });
        }
        return outs;
      }
      return [{ st, v: V.sym(this.p.text(f, n)) }];
    }
    const outs = [];
    for (const o of await this.evalE(c.object, st, ctx)) {
      if (o.ctl) { outs.push(o); continue; }
      for (const a of await this.evalArgs(n.arguments, o.st, ctx)) {
        if (a.ctl) { outs.push(a); continue; }
        outs.push(...await this.dispatch(o.v, name, a.args, a.st, ctx, n));
      }
    }
    return outs;
  }

  async dispatch(recv, name, args, st, ctx, n) {
    const line = n.loc.start.line, where = `${ctx.file.rel}:${line}`;
    // socket class methods and Socket.js base
    if (recv?.t === "this" && ctx.kind === "socket") {
      const own = ctx.file.methods[name];
      if (own) return this.callFn(own.value, args, st, { ...ctx }, `${ctx.file.className}.${name}`);
      const c = this.contracts.socket[name];
      if (c) return c.call(this, args, st, ctx, n);
      st.unfollowed.push(`this.${name}() at ${where} (not found)`);
      return [{ st, v: V.sym(`this.${name}()`) }];
    }
    if (recv?.t === "infra") {
      if (recv.name === "server" && name === "sendMail") { st.effects.push({ k: "email", where }); return [{ st, v: V.undef }]; }
      if (recv.name === "socket" && (name === "join" || name === "leave")) { st.effects.push({ k: "room", op: name, arg: show(args[0]), where }); return [{ st, v: V.undef }]; }
      return [{ st, v: V.sym(`${recv.name}.${name}()`) }];
    }
    if (recv?.t === "sym" && /transaction$/.test(recv.s) && name === "afterCommit") {
      // run the callback separately; its errors never reach the caller
      const fn = args[0];
      if (fn?.t === "fn") {
        const sub = clone(st); sub.effects = []; sub.afterCommit = true;
        const res = await this.callFn(fn.node, [], sub, fn.ctx, "afterCommit callback");
        st.effects.push({ k: "afterCommit", where, runs: res.map((r) => ({ assume: [...r.st.assume.entries()].filter(([k]) => !st.assume.has(k)).map(([k, v]) => ({ k, v, where: r.st.where?.[k] })), effects: r.st.effects, failed: r.ctl?.key })) });
      }
      return [{ st, v: V.undef }];
    }
    if (recv?.t === "infra" || recv?.t === "sym" && /^(this\.)?(server|logger)/.test(recv.s)) return [{ st, v: V.undef }];
    // models
    if (recv?.t === "model") {
      const mf = this.p.modelFile(recv.table);
      const own = mf?.methods[name];
      if (own && own.static) {
        return this.callFn(own.value, args, st, { kind: "model", file: mf, modelTable: recv.table, thisVal: V.model(recv.table) }, `${recv.table}.${name}`);
      }
      const c = this.contracts.model[name];
      if (c) return c.call(this, recv.table, args, st, ctx, n);
      st.unfollowed.push(`${recv.table}.${name}() at ${where} (no contract)`);
      return [{ st, v: V.sym(`${recv.table}.${name}()`) }];
    }
    if (recv?.t === "row" || recv?.t === "obj") {
      if (name === "get") return [{ st, v: recv }];
      if (name === "changed") return [{ st, v: V.sym(`${recv.ref ?? "row"}.changed(${show(args[0])})`) }];
      if (name === "setDataValue") return [{ st, v: V.undef }];
    }
    return [{ st, v: V.sym(`${show(recv)}.${name}()`) }];
  }

  // run a hook of a model with an instance
  async hook(table, hookName, inst, options, st) {
    const mf = this.p.modelFile(table);
    const h = mf?.hooks[hookName];
    if (!h) return [{ st, v: V.undef }];
    st.effects.push({ k: "hook", table, hook: hookName });
    return this.callFn(h, [inst, options], st, { kind: "model", file: mf, modelTable: table, thisVal: V.model(table) }, `${table}.${hookName}`);
  }

  // ---------- entry ----------
  async runHandler(sockRel, method, data, sit) {
    forkCount = 0;
    const file = this.p.file(sockRel);
    const m = file.methods[method];
    const st = newState(sit);
    const tx = V.sym("options.transaction");
    const ctx = { kind: "socket", file, thisVal: { t: "this" } };
    const options = V.obj({ transaction: tx });
    return this.callFn(m.value, [data, options], st, ctx, method);
  }
}
