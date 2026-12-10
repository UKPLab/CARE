// Symbolic execution of JavaScript handlers, with the Z3 SMT solver deciding which
// branches are possible. Generic: no knowledge of any one app.
//   - parsing: espree (ESLint's parser)
//   - calls: the Jelly call graph (by call-site location), local function values,
//     and the app's ORM registry (loaded for real, see registry-dump.cjs) for computed
//     lookups like models["x"]; library calls go to library models (sequelize.mjs) or
//     return unknown values
//   - every branch: Z3 checks both sides against the path condition; impossible sides
//     are dropped, possible ones are kept (sound within the listed assumptions)
// Followed functions are summarised (returns joined, throws kept) below the handler.

import fs from "node:fs";
import path from "node:path";
import * as espree from "espree";
import { z, sym, C, truthy, strictEq, looseEq, compare, plus, tagTerm, is, wf, T } from "./values.mjs";
import { sequelizeCall, sequelizeInstanceCall } from "./sequelize.mjs";

// column types from the registry: model -> field -> JS type tag of a non-null value
let COLUMN_TAGS = {};
const TYPE_TAG = { INTEGER: T.num, BIGINT: T.num, FLOAT: T.num, DOUBLE: T.num, DECIMAL: T.num, REAL: T.num, SMALLINT: T.num, TINYINT: T.num,
  STRING: T.str, TEXT: T.str, CHAR: T.str, UUID: T.str, CITEXT: T.str, ENUM: T.str, BOOLEAN: T.bool, DATE: T.obj, DATEONLY: T.str, JSON: T.obj, JSONB: T.obj, ARRAY: T.obj };
export class Engine {
  constructor({ backend, registry, callgraph, config }) {
    this.backend = backend; this.reg = registry; this.cfg = config;
    this.files = {};
    this.maxDepth = config.depth ?? 3;
    this.fieldTests = [];         // comparisons the code makes on database fields
    this.unresolved = new Map();  // call text -> count
    this.solverChecks = 0;
    this.exploreAll = false;      // pass 1: take every branch without asking Z3
    // Jelly call graph: call-site "file:line:col" -> [function "file:line:col"]
    this.cg = new Map();
    const g = callgraph;
    const fn = (id) => { const [fi, l, c] = g.functions[id].split(":"); return `${g.files[+fi]}:${l}:${c}`; };
    const byCall = {};
    for (const [c, t] of g.call2fun) (byCall[c] ??= []).push(t);
    for (const [id, loc] of Object.entries(g.calls)) {
      const [fi, l, c] = loc.split(":");
      if (byCall[id]) this.cg.set(`${g.files[+fi]}:${l}:${c}`, byCall[id].map(fn));
    }
    // model files -> model name (class declared in that file)
    COLUMN_TAGS = Object.fromEntries(Object.entries(this.reg).map(([m, r]) => [m, Object.fromEntries(Object.entries(r.types ?? {}).map(([k, t]) => [k, TYPE_TAG[t]]).filter(([, t]) => t !== undefined))]));
    this.modelByFile = {};
    for (const [name, m] of Object.entries(this.reg)) if (m.file) this.modelByFile[m.file] = name;
  }

  file(rel) {
    if (this.files[rel] !== undefined) return this.files[rel];
    const abs = path.join(this.backend, rel);
    if (!fs.existsSync(abs)) return (this.files[rel] = null);
    const src = fs.readFileSync(abs, "utf8");
    const ast = espree.parse(src, { ecmaVersion: 2024, sourceType: "script", loc: true, range: true });
    const fns = [];
    const classes = [];
    (function walk(n, parent) {
      if (!n || typeof n.type !== "string") return;
      n.parent = parent;
      if (/Function/.test(n.type)) fns.push(n);
      if (n.type === "ClassDeclaration" || n.type === "ClassExpression") classes.push(n);
      for (const k of Object.keys(n)) {
        if (k === "parent") continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach((x) => walk(x, n)); else if (v && typeof v.type === "string") walk(v, n);
      }
    })(ast, null);
    return (this.files[rel] = { rel, src, ast, fns, classes });
  }
  text(f, n) { return f.src.slice(n.range[0], n.range[1]).replace(/\s+/g, " "); }
  // function node from a Jelly location "file:line:col" (col 1-based; methods point at the method)
  fnAt(loc) {
    const [rel, l, c] = loc.split(/:(?=\d+:\d+$)|:(?=\d+$)/);
    const f = this.file(rel); if (!f) return null;
    const line = +l, col = +c - 1;
    let best = null;
    for (const n of f.fns) {
      const host = n.parent?.type === "MethodDefinition" || n.parent?.type === "Property" ? n.parent : n;
      if (host.loc.start.line === line && host.loc.start.column === col) return { file: f, node: n };
      if (n.loc.start.line === line && n.loc.start.column === col) best = { file: f, node: n };
    }
    return best;
  }
  // function node from a registry location (exact text range)
  fnFromRange(loc) {
    const f = this.file(loc.file); if (!f) return null;
    const cands = f.fns.filter((n) => n.range[1] === loc.end);
    cands.sort((a, b) => (b.range[1] - b.range[0]) - (a.range[1] - a.range[0]));
    return cands[0] ? { file: f, node: cands[0] } : null;
  }
  methodOfClassInFile(f, name) {
    for (const cl of f.classes) for (const m of cl.body.body) {
      const k = m.key?.name ?? m.key?.value;
      if (m.type === "MethodDefinition" && k === name) return { file: f, node: m.value };
    }
    return null;
  }

  // ---------- feasibility ----------
  async sat(pc, extra) {
    if (this.exploreAll) return true;
    this.solverChecks++;
    // one solver, scoped with push/pop, so Z3 memory is released after every check
    this.solver ??= new (z().Solver)();
    const s = this.solver;
    s.push();
    for (const c of pc) s.add(c);
    if (extra) s.add(extra);
    const r = await s.check();
    s.pop();
    if (this.solverChecks % 500 === 0 && globalThis.gc) globalThis.gc();
    return r !== "unsat";
  }
  async branch(cond, st, text, where, kind = "if", tested) {
    if (tested?.input && kind !== "crash") kind = "input";
    // a condition on a known (concrete) value needs no solver
    if (tested && tested.t !== "sym" && (kind === "if" || kind === "logic" || kind === "?:" || kind === "builtin")) return [{ st, val: jsTruthy(tested) }];
    const Z = z();
    const all = [...st.facts, ...st.pc];
    const yes = await this.sat(all, cond);
    const no = await this.sat(all, Z.Not(cond));
    const out = [];
    const dep = depOf(tested);
    if (yes) { const a = yes && no ? clone(st) : st; a.pc = [...a.pc, cond]; if (no) a.notes = [...a.notes, { text, v: true, where, kind, dep }]; out.push({ st: a, val: true }); }
    if (no) { const b = yes ? clone(st) : st; b.pc = [...b.pc, Z.Not(cond)]; if (yes) b.notes = [...b.notes, { text, v: false, where, kind, dep }]; out.push({ st: b, val: false }); }
    return out;
  }
  noteField(v, op, other, where) {
    if (v?.field) this.fieldTests.push({ model: v.field.model, field: v.field.name, op, other, where });
  }

  // ---------- expressions: return [{st, v}] or [{st, thr}] ----------
  async ev(n, st, ctx) {
    const f = ctx.file, Z = z();
    switch (n.type) {
      case "Literal":
        if (n.value === null) return [{ st, v: C.nul }];
        if (typeof n.value === "number") return [{ st, v: C.num(n.value) }];
        if (typeof n.value === "boolean") return [{ st, v: C.bool(n.value) }];
        if (typeof n.value === "string") return [{ st, v: C.str(n.value) }];
        return [{ st, v: sym(this.text(f, n)) }];
      case "TemplateLiteral": {
        if (n.expressions.length === 0) return [{ st, v: C.str(n.quasis.map((q) => q.value.cooked).join("")) }];
        const s = sym(this.text(f, n)); return [{ st: addPc(st, s.tag.eq(T.str)), v: s }];
      }
      case "Identifier": {
        if (n.name === "undefined") return [{ st, v: C.undef }];
        const v = lookup(st, n.name);
        if (v !== undefined) return [{ st, v }];
        const mf = this.modelByFile[f.rel];
        if (mf && f.classes.some((c) => c.id?.name === n.name)) return [{ st, v: { t: "model", name: mf } }];
        const req = this.requireOf(f, n.name);
        if (req) return [{ st, v: req }];
        if (["Object", "Date", "Math", "JSON", "Number", "String", "Array", "Promise", "console", "Boolean", "Set", "Map"].includes(n.name)) return [{ st, v: { t: "global", name: n.name } }];
        return [{ st, v: sym(n.name) }];
      }
      case "ThisExpression": return [{ st, v: ctx.thisVal }];
      case "AwaitExpression": case "ChainExpression": return this.ev(n.expression ?? n.argument, st, ctx);
      case "ObjectExpression": {
        let outs = [{ st, v: C.obj({}) }];
        for (const p of n.properties) {
          const next = [];
          for (const o of outs) {
            if (o.thr) { next.push(o); continue; }
            if (p.type === "SpreadElement") {
              for (const r of await this.ev(p.argument, o.st, ctx)) next.push(r.thr ? r : { st: r.st, v: C.obj({ ...o.v.fields, ...(r.v.fields ?? {}) }) });
              continue;
            }
            let key;
            if (p.computed) { const kr = (await this.ev(p.key, o.st, ctx))[0]; key = keyOf(kr.v, this.text(f, p.key)); }
            else key = p.key.name ?? String(p.key.value);
            for (const r of await this.ev(p.value, o.st, ctx)) next.push(r.thr ? r : { st: r.st, v: C.obj({ ...o.v.fields, [key]: r.v }) });
          }
          outs = next;
        }
        return outs;
      }
      case "ArrayExpression": {
        let outs = [{ st, items: [] }];
        for (const e of n.elements) {
          const next = [];
          for (const o of outs) { if (o.thr) { next.push(o); continue; } for (const r of await this.ev(e, o.st, ctx)) next.push(r.thr ? r : { st: r.st, items: [...o.items, r.v] }); }
          outs = next;
        }
        return outs.map((o) => o.thr ? o : { st: o.st, v: C.obj({}, { arr: o.items }) });
      }
      case "ArrowFunctionExpression": case "FunctionExpression":
        return [{ st, v: { t: "fn", node: n, file: f, env: frame(st).env.slice(), thisVal: n.type === "ArrowFunctionExpression" ? ctx.thisVal : undefined, ctxKind: ctx } }];
      case "UnaryExpression": {
        const out = [];
        for (const r of await this.ev(n.argument, st, ctx)) {
          if (r.thr) { out.push(r); continue; }
          if (n.operator === "!") {
            this.noteField(r.v, "truthy", null, loc(f, n));
            if (r.v.t !== "sym" && r.v.t !== "obj" || r.v.t === "obj") { if (r.v.t !== "sym") { out.push({ st: r.st, v: C.bool(!jsTruthy(r.v)) }); continue; } }
            const s = sym(`!(${this.text(f, n.argument)})`, { input: !!r.v.input, from: [r.v] });
            out.push({ st: addPc(r.st, Z.And(s.tag.eq(T.bool), s.b.eq(Z.Not(truthy(r.v))))), v: s });
          } else if (n.operator === "typeof") out.push({ st: r.st, v: sym(this.text(f, n), {}) });
          else out.push({ st: r.st, v: sym(this.text(f, n)) });
        }
        return out;
      }
      case "LogicalExpression": {
        const out = [];
        for (const l of await this.ev(n.left, st, ctx)) {
          if (l.thr) { out.push(l); continue; }
          if (n.operator === "??") {
            if (l.v.t !== "sym") { if (["undef", "null"].includes(l.v.t)) out.push(...await this.ev(n.right, l.st, ctx)); else out.push({ st: l.st, v: l.v }); continue; }
            for (const b of await this.branch(is.nullish(l.v), l.st, `${this.text(f, n.left)} is null/undefined`, loc(f, n.left), "??")) {
              if (b.val) out.push(...await this.ev(n.right, b.st, ctx)); else out.push({ st: b.st, v: l.v });
            }
            continue;
          }
          this.noteField(l.v, "truthy", null, loc(f, n));
          for (const b of await this.branch(truthy(l.v), l.st, this.text(f, n.left), loc(f, n.left), "logic", l.v)) {
            if ((n.operator === "&&") === b.val) out.push(...await this.ev(n.right, b.st, ctx));
            else out.push({ st: b.st, v: l.v });
          }
        }
        return out;
      }
      case "BinaryExpression": {
        const out = [];
        for (const l of await this.ev(n.left, st, ctx)) {
          if (l.thr) { out.push(l); continue; }
          for (const r of await this.ev(n.right, l.st, ctx)) {
            if (r.thr) { out.push(r); continue; }
            const op = n.operator;
            const lit = (v) => v.t === "null" ? "null" : v.t === "undef" ? "undef" : v.t === "num" ? (v.v === 0 ? "zero" : "num") : null;
            if (op !== "+") { this.noteField(l.v, op, lit(r.v), loc(f, n)); this.noteField(r.v, op, lit(l.v), loc(f, n)); }
            const prim = (x) => ["undef", "null", "bool", "num", "str"].includes(x.t);
            if (prim(l.v) && prim(r.v) && op !== "in") {
              const a = l.v.t === "undef" ? undefined : l.v.t === "null" ? null : l.v.v, b = r.v.t === "undef" ? undefined : r.v.t === "null" ? null : r.v.v;
              const res = { "===": a === b, "!==": a !== b, "==": a == b, "!=": a != b, ">": a > b, ">=": a >= b, "<": a < b, "<=": a <= b, "+": a + b, "-": a - b, "*": a * b, "/": a / b }[op];
              if (res !== undefined) { out.push({ st: r.st, v: typeof res === "boolean" ? C.bool(res) : typeof res === "number" ? C.num(res) : C.str(String(res)) }); continue; }
            }
            let cond;
            if (op === "===") cond = strictEq(l.v, r.v);
            else if (op === "!==") cond = Z.Not(strictEq(l.v, r.v));
            else if (op === "==") cond = looseEq(l.v, r.v);
            else if (op === "!=") cond = Z.Not(looseEq(l.v, r.v));
            else if ([">", ">=", "<", "<="].includes(op)) cond = compare(op, l.v, r.v);
            else if (op === "in") {
              if (r.v.t === "obj" && !r.v.instanceOf && l.v.t === "str") { out.push({ st: r.st, v: C.bool(Object.hasOwn(r.v.fields, l.v.v)) }); continue; }
              cond = z().Bool.const(`in_${Math.random()}`);
            }
            else if (op === "+") {
              if (l.v.t === "str" || r.v.t === "str") { out.push({ st: r.st, v: sym(this.text(f, n), {}) }); continue; }
              if (l.v.t === "num" && r.v.t === "num") { out.push({ st: r.st, v: C.num(l.v.v + r.v.v) }); continue; }
              const p = plus(l.v, r.v, this.text(f, n));
              out.push({ st: addPc(r.st, p.constraint), v: p.v }); continue;
            } else { out.push({ st: r.st, v: sym(this.text(f, n)) }); continue; }
            const inp = (x) => x.t === "sym" ? !!x.input : ["undef", "null", "bool", "num", "str"].includes(x.t);
            const s = sym(this.text(f, n), { input: inp(l.v) && inp(r.v) && (l.v.input || r.v.input), from: [l.v, r.v] });
            out.push({ st: addPc(r.st, Z.And(s.tag.eq(T.bool), s.b.eq(cond))), v: s });
          }
        }
        return out;
      }
      case "ConditionalExpression": {
        const out = [];
        for (const c of await this.ev(n.test, st, ctx)) {
          if (c.thr) { out.push(c); continue; }
          for (const b of await this.branch(truthy(c.v), c.st, this.text(f, n.test), loc(f, n.test), "?:", c.v)) out.push(...await this.ev(b.val ? n.consequent : n.alternate, b.st, ctx));
        }
        return out;
      }
      case "AssignmentExpression": {
        const out = [];
        for (const r of await this.ev(n.right, st, ctx)) {
          if (r.thr) { out.push(r); continue; }
          let v = r.v;
          if (n.operator !== "=") v = sym(this.text(f, n));
          if (n.left.type === "Identifier") { assign(r.st, n.left.name, v); out.push({ st: r.st, v }); continue; }
          if (n.left.type === "MemberExpression") {
            for (const o of await this.ev(n.left.object, r.st, ctx)) {
              if (o.thr) { out.push(o); continue; }
              const key = n.left.computed ? keyOf((await this.ev(n.left.property, o.st, ctx))[0].v, this.text(f, n.left.property)) : (n.left.property.name ?? n.left.property.value);
              setField(o.st, o.v, key, v);
              out.push({ st: o.st, v });
            }
            continue;
          }
          out.push({ st: r.st, v });
        }
        return out;
      }
      case "MemberExpression": return this.member(n, st, ctx);
      case "NewExpression": {
        const out = [];
        for (const a of await this.args(n.arguments, st, ctx)) {
          if (a.thr) { out.push(a); continue; }
          const ctor = n.callee.type === "Identifier" ? n.callee.name : this.text(f, n.callee);
          if (ctor === "Date") { const s = sym("new Date()"); out.push({ st: addPc(a.st, s.tag.eq(T.obj)), v: s }); continue; }
          const first = a.args[0];
          const label = first?.t === "str" ? first.v : first?.t === "sym" ? first.name : undefined;
          out.push({ st: a.st, v: C.obj({ message: first ?? C.undef }, { error: true, ctor, label: label ?? ctor, unfollowed: depOf(first) }) });
        }
        return out;
      }
      case "CallExpression": return this.call(n, st, ctx);
      case "SequenceExpression": { let outs = [{ st }]; for (const e of n.expressions) { const nx = []; for (const o of outs) { if (o.thr) { nx.push(o); continue; } nx.push(...await this.ev(e, o.st, ctx)); } outs = nx; } return outs; }
      default: return [{ st, v: sym(this.text(f, n)) }];
    }
  }

  // static properties of a model class, read from the loaded class (registry)
  modelProp(model, key, text) {
    const m = this.reg[model];
    if (key === "options") return C.obj({ hooks: C.obj(Object.fromEntries(Object.keys(m.hooks).map((h) => [h, C.obj({})]))) });
    if (key === "sequelize") return { t: "lib", pkg: "sequelize-instance", path: [] };
    if (key === "name" || key === "tableName") return C.str(key === "name" ? model : m.table);
    if (key === "rawAttributes" || key === "tableAttributes") return C.obj(Object.fromEntries(m.attributes.map((a) => [a, C.obj({})])));
    if (Object.hasOwn(m.props, key)) return toVal(m.props[key]);
    if (key === "constructor") return { t: "global", name: "Function" };
    if (m.statics[key]) return sym(text, { env: true });
    return C.undef;   // the real class has no such property
  }
  requireOf(f, name) {
    // const X = require("pkg") / const {X} = require("pkg"): library objects keep the package name
    for (const n of f.ast.body) {
      if (n.type !== "VariableDeclaration") continue;
      for (const d of n.declarations) {
        const init = d.init;
        if (init?.type !== "CallExpression" || init.callee.name !== "require") continue;
        const pkg = init.arguments[0]?.value;
        if (d.id.type === "Identifier" && d.id.name === name) return { t: "lib", pkg, path: [] };
        if (d.id.type === "ObjectPattern" && d.id.properties.some((p) => (p.value?.name ?? p.key.name) === name)) return { t: "lib", pkg, path: [name] };
      }
    }
    return null;
  }

  async member(n, st, ctx) {
    const f = ctx.file, Z = z();
    const out = [];
    for (const o of await this.ev(n.object, st, ctx)) {
      if (o.thr) { out.push(o); continue; }
      let key;
      if (n.computed) {
        const kr = await this.ev(n.property, o.st, ctx);
        if (kr[0].thr) { out.push(kr[0]); continue; }
        key = keyOf(kr[0].v, this.text(f, n.property));
      } else key = n.property.name ?? n.property.value;
      const v = o.v;
      const text = this.text(f, n);
      // the configured access paths that evaluate to the ORM registry
      if (this.cfg.registryAccess.includes(text)) { out.push({ st: o.st, v: { t: "registry" } }); continue; }
      if (v?.t === "registry") { out.push({ st: o.st, v: this.reg[key] ? { t: "model", name: key } : sym(text) }); continue; }
      if (v?.t === "lib") { out.push({ st: o.st, v: { t: "lib", pkg: v.pkg, path: [...v.path, key] } }); continue; }
      if (v?.t === "model") { out.push({ st: o.st, v: this.modelProp(v.name, key, text) }); continue; }
      if (v?.t === "fn" || v?.t === "global") { out.push({ st: o.st, v: sym(text, { env: true }) }); continue; }
      // the handler's own object (this.x) and other environment values: assumed set up
      if (v?.t === "this") { out.push({ st: o.st, v: sym(text, { env: true }) }); continue; }
      if (v?.t === "sym" && v.env) { out.push({ st: o.st, v: getField(o.st, v, key) }); continue; }
      if (n.optional) { /* a?.b on nullish -> undefined */ }
      // reading a property of something that may be null or undefined: JS throws a TypeError
      if (v?.t === "undef" || v?.t === "null") { if (n.optional) out.push({ st: o.st, v: C.undef }); else out.push({ st: o.st, thr: crash(f, n, key) }); continue; }
      if (v?.t === "sym" && key === "length" && !n.optional) {
        // reading .length: crashes on null/undefined, otherwise a number >= 0 (assumption: strings and arrays)
        const bs = await this.branch(is.nullish(v), o.st, `${v.name} is null/undefined`, loc(f, n), v.input ? "input-crash" : "crash", v);
        for (const b of bs) {
          if (b.val) { out.push({ st: b.st, thr: { ...crash(f, n, key), unfollowed: v.unfollowed } }); continue; }
          const len = getField(b.st, v, "length");
          out.push({ st: addPc(b.st, z().And(len.tag.eq(T.num), len.n.ge(0))), v: len });
        }
        continue;
      }
      if (v?.t === "sym") {
        const branches = await this.branch(is.nullish(v), o.st, `${v.name} is null/undefined`, loc(f, n), v.input ? "input-crash" : "crash");
        for (const b of branches) {
          if (b.val) { if (n.optional) out.push({ st: b.st, v: C.undef }); else out.push({ st: b.st, thr: { ...crash(f, n, key), unfollowed: v.unfollowed } }); }
          else out.push({ st: b.st, v: getField(b.st, v, key) });
        }
        continue;
      }
      if (v?.t === "obj") {
        if (v.lengthVal && key === "length") { out.push({ st: o.st, v: v.lengthVal }); continue; }
        if (v.arr && key === "length") { out.push({ st: o.st, v: C.num(v.arr.length) }); continue; }
        if (v.arr && /^\d+$/.test(String(key))) { out.push({ st: o.st, v: v.arr[+key] ?? C.undef }); continue; }
        out.push({ st: o.st, v: getField(o.st, v, key) }); continue;
      }
      if (v?.t === "str" && key === "length") { out.push({ st: o.st, v: C.num(v.v.length) }); continue; }
      out.push({ st: o.st, v: sym(text) });
    }
    return out;
  }

  async args(nodes, st, ctx) {
    let outs = [{ st, args: [] }];
    for (const a of nodes) {
      const next = [];
      for (const o of outs) {
        if (o.thr) { next.push(o); continue; }
        if (a.type === "SpreadElement") { next.push({ st: o.st, args: [...o.args, sym("...spread")] }); continue; }
        for (const r of await this.ev(a, o.st, ctx)) next.push(r.thr ? r : { st: r.st, args: [...o.args, r.v] });
      }
      outs = next;
    }
    return outs;
  }

  async call(n, st, ctx) {
    const f = ctx.file;
    const c = n.callee;
    const where = loc(f, n);
    const out = [];
    // receiver and function value
    let recvOuts;
    if (c.type === "MemberExpression") {
      recvOuts = await this.ev(c.object, st, ctx);
    } else recvOuts = [{ st, v: undefined }];
    for (const ro of recvOuts) {
      if (ro.thr) { out.push(ro); continue; }
      let name = null, fnv;
      if (c.type === "MemberExpression") {
        name = c.computed ? keyOf((await this.ev(c.property, ro.st, ctx))[0].v, this.text(f, c.property)) : (c.property.name ?? c.property.value);
        if (c.property.type === "PrivateIdentifier") name = "#" + c.property.name;
        // method call on a nullish value throws
        if (ro.v?.t === "undef" || ro.v?.t === "null") { out.push({ st: ro.st, thr: crash(f, c, name) }); continue; }
        if (ro.v?.t === "obj" || ro.v?.t === "sym") fnv = ro.v.t === "obj" && Object.hasOwn(ro.v.fields ?? {}, name) ? ro.v.fields[name] : undefined;
      } else {
        const r = await this.ev(c, ro.st, ctx);
        fnv = r[0].v;
      }
      for (const a of await this.args(n.arguments, ro.st, ctx)) {
        if (a.thr) { out.push(a); continue; }
        out.push(...await this.dispatch(n, ro.v, name, fnv, a.args, a.st, ctx));
      }
    }
    return out;
  }

  async dispatch(n, recv, name, fnv, args, st, ctx) {
    const f = ctx.file, where = loc(f, n), Z = z();
    const text = this.text(f, n.callee);
    // fn.call(thisArg, ...) / fn.apply
    if ((name === "call" || name === "apply") && recv?.t === "fn") return this.invoke(recv, name === "call" ? args.slice(1) : [], args[0], st, `${text}`);
    // local function values (callbacks, closures)
    if (fnv?.t === "fn") return this.invoke(fnv, args, recv, st, text);
    // JavaScript built-ins on known values
    const bi = await this.builtin(n, recv, name, args, st, ctx);
    if (bi) return bi;
    // ORM models: registry statics (app code) or the library model
    if (recv?.t === "model") {
      const m = this.reg[recv.name];
      const s = m.statics[name];
      if (s && !s.library) { const target = this.fnFromRange(s); if (target) return this.invoke({ t: "fn", node: target.node, file: target.file, env: [], thisVal: recv }, args, recv, st, `${recv.name}.${name}`); }
      const lib = await sequelizeCall(this, recv.name, name, args, st, ctx, n);
      if (lib) return lib;
      this.unresolvedCall(`${recv.name}.${name}() (library, no model)`);
      return [{ st, v: sym(`${recv.name}.${name}()`) }];
    }
    // instances of models (from create / update hooks)
    if (recv?.t === "obj" && recv.instanceOf) {
      const r = await sequelizeInstanceCall(this, recv, name, args, st, ctx, n);
      if (r) return r;
    }
    // Sequelize transactions: afterCommit(fn) runs fn after the commit; its errors do not reach
    // the handler. Run it apart and record what it does, with its conditions, as an effect.
    if (recv?.tx && name === "afterCommit" && args[0]?.t === "fn") {
      const sub = clone(st); sub.effects = [];
      const pre = sub.notes.length;
      const res = await this.invoke(args[0], [], undefined, sub, "afterCommit callback");
      st.effects = [...st.effects, { k: "afterCommit", where, runs: res.map((r) => ({ failed: r.thr?.label, calls: r.st.effects.filter((e) => e.k === "call").map((e) => e.what), callWhen: r.st.effects.filter((e) => e.k === "call" && e.when).map((e) => ({ what: e.what, when: e.when.map((set) => set.map((x) => ({ text: x.text, v: x.v, where: x.where }))) })), notes: r.st.notes.slice(pre).map((x) => ({ text: x.text, v: x.v, where: x.where })) })) }];
      return [{ st, v: C.undef }];
    }
    // libraries (require("x")) and unknown external objects
    if (recv?.t === "lib" || (c(n).type === "Identifier" && fnv?.t === "lib")) {
      const lib = recv?.t === "lib" ? recv : fnv;
      this.unresolvedCall(`${lib.pkg}${lib.path.length ? "." + lib.path.join(".") : ""}${name ? "." + name : ""}() (library)`);
      st.effects = [...st.effects, { k: "call", what: `${lib.pkg}.${[...lib.path, name].filter(Boolean).join(".")}`, where }];
      return [{ st, v: sym(`${text}()`, { env: true }) }];
    }
    // the Jelly call graph, by call-site location
    const key = `${f.rel}:${n.loc.start.line}:${n.loc.start.column + 1}`;
    const targets = this.cg.get(key) ?? [];
    let target = null;
    for (const t of targets) { const x = this.fnAt(t); if (x) { target = x; break; } }
    // private methods and same-class methods Jelly may miss
    if (!target && name && recv?.t === "this") target = this.methodOfClassInFile(ctx.classFile ?? f, name) ?? this.superMethod(ctx.classFile ?? f, name);
    if (target) return this.invoke({ t: "fn", node: target.node, file: target.file, env: [], thisVal: recv }, args, recv, st, text);
    // array helpers on known arrays
    if (recv?.t === "obj" && recv.arr) {
      if (["map", "filter", "flatMap", "slice", "concat", "sort"].includes(name)) return [{ st, v: C.obj({}, { arr: [sym(`${text}() item`)] }) }];
      if (["includes", "some", "every"].includes(name)) return [{ st, v: sym(`${text}()`) }];
      if (["push", "forEach"].includes(name)) return [{ st, v: C.undef }];
    }
    // effects on unknown objects (side effects such as sending mail): recorded by name
    // Array methods that always return an array: the result is an object (not null)
    if (["map", "filter", "slice", "concat", "flat", "flatMap", "sort", "reverse", "splice"].includes(name)) {
      this.unresolvedCall(`${text}() (unknown receiver; result is an array)`);
      const r = sym(`${text}()`, { unfollowed: recv?.unfollowed ?? recv?.joinedFrom });
      return [{ st: addPc(st, r.tag.eq(T.obj)), v: r }];
    }
    this.unresolvedCall(`${text}()`);
    st.effects = [...st.effects, { k: "call", what: text, where }];
    // a call on an environment object (logger, socket, transaction...) returns an environment value
    return [{ st, v: sym(`${text}()`, { env: recv?.t === "this" || !!recv?.env || recv?.t === "global" }) }];
  }
  async builtin(n, recv, name, args, st, ctx) {
    const text = this.text(ctx.file, n.callee);
    if (recv?.t === "global") {
      const g = recv.name, a0 = args[0];
      if (g === "Date" && name === "now") { const s = sym("Date.now()"); return [{ st: addPc(st, z().And(s.tag.eq(T.num), s.n.gt(0))), v: s }]; }
      if (g === "Object" && name === "keys" && a0?.t === "obj" && !a0.instanceOf) return [{ st, v: C.obj({}, { arr: a0.arr ? a0.arr.map((_, i) => C.str(String(i))) : Object.keys(a0.fields).map((k) => C.str(k)) }) }];
      if (g === "Object" && name === "entries" && a0?.t === "obj" && !a0.instanceOf) return [{ st, v: C.obj({}, { arr: Object.entries(a0.fields).map(([k, v]) => C.obj({}, { arr: [C.str(k), v] })) }) }];
      if (g === "Object" && name === "fromEntries" && a0?.arr) {
        const fields = {};
        for (const pr of a0.arr) { if (!pr?.arr || pr.arr[0]?.t !== "str") return [{ st, v: sym(`${text}()`) }]; fields[pr.arr[0].v] = pr.arr[1]; }
        return [{ st, v: C.obj(fields) }];
      }
      if (g === "Object" && name === "assign" && a0?.t === "obj") { for (const x of args.slice(1)) if (x?.t === "obj") Object.assign(a0.fields, x.fields); return [{ st, v: a0 }]; }
      if (g === "Array" && name === "isArray") return [{ st, v: C.bool(!!a0?.arr) }];
      return [{ st, v: sym(`${text}()`, { env: true }) }];
    }
    if (recv?.t === "obj" && recv.arr) {
      const items = recv.arr, cb = args[0];
      if (name === "includes") {
        if (args[0]?.t === "str" && items.every((x) => x.t === "str")) return [{ st, v: C.bool(items.some((x) => x.v === args[0].v)) }];
        return [{ st, v: sym(`${text}()`) }];
      }
      if (["filter", "map", "some", "every", "find", "forEach"].includes(name) && cb?.t === "fn") {
        let outs = [{ st, acc: [] }];
        for (const [i, item] of items.entries()) {
          const next = [];
          for (const o of outs) {
            if (o.thr) { next.push(o); continue; }
            for (const r of await this.invoke(cb, [item, C.num(i)], undefined, o.st, `${text} callback`, { callback: true })) {
              if (r.thr) { next.push(r); continue; }
              if (name === "map") { next.push({ st: r.st, acc: [...o.acc, r.v] }); continue; }
              if (name === "forEach") { next.push({ st: r.st, acc: o.acc }); continue; }
              for (const b of await this.branch(truthy(r.v), r.st, `${text} callback on item ${i}`, loc(ctx.file, n), "builtin", r.v)) next.push({ st: b.st, acc: b.val ? [...o.acc, item] : o.acc });
            }
          }
          outs = next;
        }
        return outs.map((o) => {
          if (o.thr) return o;
          if (name === "filter" || name === "map") return { st: o.st, v: C.obj({}, { arr: o.acc }) };
          if (name === "some") return { st: o.st, v: C.bool(o.acc.length > 0) };
          if (name === "every") return { st: o.st, v: C.bool(o.acc.length === items.length) };
          if (name === "find") return { st: o.st, v: o.acc[0] ?? C.undef };
          return { st: o.st, v: C.undef };
        });
      }
      if (name === "push") { items.push(...args); return [{ st, v: C.num(items.length) }]; }
      if (name === "join") return [{ st, v: sym(`${text}()`) }];
    }
    return null;
  }
  superMethod(f, name) {
    // class X extends Y (Y required from another file): look the method up there
    for (const cl of f.classes) {
      if (!cl.superClass || cl.superClass.type !== "Identifier") continue;
      const req = this.requireOf(f, cl.superClass.name);
      if (!req || !req.pkg?.startsWith(".")) continue;
      const rel = path.normalize(path.join(path.dirname(f.rel), req.pkg.endsWith(".js") ? req.pkg : req.pkg + ".js"));
      const sf = this.file(rel);
      if (sf) { const m = this.methodOfClassInFile(sf, name); if (m) return m; }
    }
    return null;
  }
  unresolvedCall(t) { this.unresolved.set(t, (this.unresolved.get(t) ?? 0) + 1); }

  // run a function with arguments; summarise when below the handler
  async invoke(fnv, args, thisVal, st, label, opts = {}) {
    const callerDepth = st.depth;
    if (callerDepth > this.maxDepth && !opts.callback) {
      this.unresolvedCall(`${label} (depth limit ${this.maxDepth})`);
      st.cuts = [...new Set([...(st.cuts ?? []), label])];   // it may throw or write: outcomes after it are flagged
      return [{ st, v: sym(`result of ${label}`, { unfollowed: label }) }];
    }
    const node = fnv.node, file = fnv.file;
    const pre = st.pc.length, preNotes = st.notes.length, preCuts = st.cuts ?? [];
    st.depth++;
    st.frames.push({ env: [...(fnv.env ?? []), new Map()] });
    node.params.forEach((p, i) => bindPattern(st, p, args[i] ?? C.undef, this));
    const isClassMethod = node.parent?.type === "MethodDefinition";
    const ctx = { file, thisVal: fnv.thisVal !== undefined ? fnv.thisVal : thisVal, classFile: isClassMethod ? file : fnv.ctxKind?.classFile };
    let outs;
    if (node.body.type === "BlockStatement") outs = await this.exec(node.body.body, st, ctx);
    else outs = (await this.ev(node.body, st, ctx)).map((r) => r.thr ? r : { st: r.st, ret: r.v });
    const mapped = outs.map((o) => {
      o.st.frames.pop(); o.st.depth--;
      if (o.thr) return { st: o.st, thr: o.thr };
      return { st: o.st, v: o.ret ?? C.undef };
    });
    if (callerDepth === 0) return mapped;
    // summary: throws kept one by one; normal returns that give back the same value are
    // joined (only the caller's path condition is kept); returns with different values stay
    // separate, so the caller still knows which value goes with which condition
    // throws with the same error at the same place are joined too (shared conditions kept)
    const tGroups = new Map();
    for (const t of mapped.filter((m) => m.thr)) { const k = `${t.thr.label}@${t.thr.where}@${t.thr.unfollowed ?? ""}`; if (!tGroups.has(k)) tGroups.set(k, []); tGroups.get(k).push(t); }
    const throws = [];
    for (const g of tGroups.values()) {
      if (g.length === 1) { throws.push(g[0]); continue; }
      const j = clone(g[0].st);
      const shared = (arr) => arr[0].filter((c) => arr.every((a) => a.includes(c)));
      j.pc = [...shared(g.map((x) => x.st.pc)), orOfAdded(g.map((x) => x.st.pc.filter((c) => !g.every((y) => y.st.pc.includes(c)))))];
      j.notes = g[0].st.notes.filter((nt) => g.every((x) => x.st.notes.some((y) => y.text === nt.text && y.v === nt.v)));
      j.facts = [...new Set(g.flatMap((x) => x.st.facts))];
      throws.push({ st: j, thr: g[0].thr });
    }
    const rets = mapped.filter((m) => !m.thr);
    if (process.env.DBG && label.includes(process.env.DBG)) console.log("DBG", label, "rets", rets.length, rets.map((r) => r.st.pc.length - pre + ":" + r.st.notes.slice(preNotes).map((n) => (n.v ? "" : "!") + n.text).join("|")).join(" ;; ").slice(0, 1500));
    let groups = new Map();
    for (const r of rets) { const k = valKey(r.v); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    // too many different return values: join them all into one unknown value (keeps the
    // number of paths bounded; sound, but the caller no longer knows which value it got)
    if (groups.size > (this.cfg.maxReturnGroups ?? 6)) { this.unresolvedCall(`${label}: ${groups.size} different return values joined`); groups = new Map([["joined", rets.map((r) => ({ ...r, v: undefined }))]]); }
    const joined = [];
    for (const g of groups.values()) {
      if (g.length === 1) { joined.push(g[0]); continue; }
      const first = g[0];
      const keyE = (e) => JSON.stringify({ ...e, may: undefined, when: undefined, fields: e.fields ? Object.keys(e.fields) : undefined });
      const inAll = (e) => g.every((r) => r.st.effects.some((x) => keyE(x) === keyE(e)));
      const seen = new Set(), effects = [];
      for (const r of g) for (const e of r.st.effects) {
        const k = keyE(e); if (seen.has(k)) continue; seen.add(k);
        effects.push(inAll(e) ? e : { ...e, may: true, when: g.filter((x) => x.st.effects.some((y) => keyE(y) === k)).map((x) => x.st.notes.slice(preNotes)) });
      }
      const j = clone(first.st);
      // keep what the joined paths established, as an OR of their decisions (sound, precise)
      j.pc = [...first.st.pc.slice(0, pre), orOfAdded(g.map((x) => x.st.pc.slice(pre)))];
      j.notes = first.st.notes.slice(0, preNotes);
      j.effects = effects;
      // keep facts every joined path agrees on: rows found and fields written
      j.rows = first.st.rows; j.overlay = first.st.overlay;
      j.facts = [...new Set(g.flatMap((r) => r.st.facts))];
      j.inputModels = [...new Set(g.flatMap((r) => r.st.inputModels ?? []))];
      // calls cut inside this function only make its own result approximate: name them on
      // the "does not throw" condition instead of flagging everything after it
      const inner = [...new Set(g.flatMap((r) => r.st.cuts ?? []))].filter((c) => !preCuts.includes(c));
      j.cuts = preCuts;
      if (throws.length || inner.length) j.notes = [...j.notes, { text: `${label} does not throw${inner.length ? ` (approximate: ${inner.length} call${inner.length > 1 ? "s" : ""} inside not followed)` : ""}`, v: true, where: loc(file, node), kind: "passed" }];
      joined.push({ st: j, v: first.v ?? sym(`result of ${label}`, { joinedFrom: label }) });
    }
    return [...throws, ...joined];
  }

  // ---------- statements ----------
  async exec(stmts, st, ctx) {
    let outs = [{ st }];
    for (const s of stmts) {
      const next = [];
      for (const o of outs) { if (o.thr || o.ret !== undefined || o.brk) { next.push(o); continue; } next.push(...await this.stmt(s, o.st, ctx)); }
      outs = next;
    }
    return outs;
  }
  async stmt(s, st, ctx) {
    const f = ctx.file, Z = z();
    switch (s.type) {
      case "BlockStatement": {
        frame(st).env.push(new Map());
        const r = await this.exec(s.body, st, ctx);
        for (const o of r) frame(o.st).env.pop();
        return r;
      }
      case "ExpressionStatement": return (await this.ev(s.expression, st, ctx)).map((r) => r.thr ? r : { st: r.st });
      case "VariableDeclaration": {
        let outs = [{ st }];
        for (const d of s.declarations) {
          const next = [];
          for (const o of outs) {
            if (o.thr) { next.push(o); continue; }
            if (!d.init) { bindPattern(o.st, d.id, C.undef, this); next.push(o); continue; }
            for (const r of await this.ev(d.init, o.st, ctx)) { if (r.thr) { next.push(r); continue; } bindPattern(r.st, d.id, r.v, this); next.push({ st: r.st }); }
          }
          outs = next;
        }
        return outs;
      }
      case "IfStatement": {
        const out = [];
        for (const c of await this.ev(s.test, st, ctx)) {
          if (c.thr) { out.push(c); continue; }
          this.noteField(c.v, "truthy", null, loc(f, s.test));
          // forced decision (cross-check of one ESLint path): only the given side, if Z3 allows it
          const fk = this.forced?.get(`${f.rel}:${s.test.loc.start.line}`);
          let bs;
          if (fk !== undefined) {
            const cond = fk ? truthy(c.v) : z().Not(truthy(c.v));
            bs = (c.v.t !== "sym" ? jsTruthy(c.v) === fk : await this.sat([...c.st.facts, ...c.st.pc], cond)) ? [{ st: addDecision(c.st, cond), val: fk }] : [];
          } else bs = await this.branch(truthy(c.v), c.st, this.text(f, s.test), loc(f, s.test), "if", c.v);
          for (const b of bs) {
            if (b.val) out.push(...await this.stmt(s.consequent, b.st, ctx));
            else if (s.alternate) out.push(...await this.stmt(s.alternate, b.st, ctx));
            else out.push({ st: b.st });
          }
        }
        return out;
      }
      case "ReturnStatement":
        if (!s.argument) return [{ st, ret: C.undef }];
        return (await this.ev(s.argument, st, ctx)).map((r) => r.thr ? r : { st: r.st, ret: r.v });
      case "ThrowStatement":
        return (await this.ev(s.argument, st, ctx)).map((r) => r.thr ? r : { st: r.st, thr: { label: r.v?.label ?? describe(r.v), where: loc(f, s), value: r.v, unfollowed: r.v?.unfollowed ?? depOf(r.v?.fields?.message) } });
      case "ForOfStatement": case "ForInStatement": {
        // bounded: a known array is walked item by item; an unknown one runs 0 or 1 times
        const out = [];
        for (const r of await this.ev(s.right, st, ctx)) {
          if (r.thr) { out.push(r); continue; }
          if (r.v?.t === "undef" || r.v?.t === "null") { out.push({ st: r.st, thr: { label: "TypeError (not iterable)", where: loc(f, s.right), crash: true } }); continue; }
          if (r.v?.t === "sym" && !r.v.env) {
            const bs = await this.branch(is.nullish(r.v), r.st, `${r.v.name} is null/undefined`, loc(f, s.right), r.v.input ? "input-crash" : "crash");
            let cont = null;
            for (const b of bs) { if (b.val) out.push({ st: b.st, thr: { label: "TypeError (not iterable)", where: loc(f, s.right), crash: true, unfollowed: r.v.unfollowed } }); else cont = b.st; }
            if (!cont) continue;
            r.st = cont;
          }
          const items = r.v?.arr ?? null;
          const item = r.v?.rowsOf ? sym(`a ${r.v.rowsOf} row`, { model: r.v.rowsOf }) : sym(`item of ${this.text(f, s.right)}`, { unfollowed: r.v?.unfollowed });
          if (r.v?.rowsOf) r.st = addPc(r.st, item.tag.eq(T.obj));
          const runs = items ? [items] : [[], [item]];
          for (const [i, list] of runs.entries()) {
            let cur = items ? [{ st: r.st }] : [{ st: (() => { const c = clone(r.st); c.notes = [...c.notes, { text: `${this.text(f, s.right)} is empty`, v: list.length === 0, where: loc(f, s.right), kind: "loop" }]; return c; })() }];
            for (const item of list) {
              const nx = [];
              for (const o of cur) {
                if (o.thr || o.ret !== undefined) { nx.push(o); continue; }
                frame(o.st).env.push(new Map());
                const decl = s.left.type === "VariableDeclaration" ? s.left.declarations[0].id : s.left;
                bindPattern(o.st, decl, item, this, true);
                for (const b of await this.stmt(s.body, o.st, ctx)) { frame(b.st).env.pop(); nx.push(b.brk ? { st: b.st } : b); }
              }
              cur = nx;
            }
            out.push(...cur);
          }
        }
        return out;
      }
      case "WhileStatement": case "ForStatement": case "DoWhileStatement": {
        // bounded: the body runs 0 or 1 times (assumption, listed)
        this.unresolvedCall(`loop at ${loc(f, s)} (bounded to 0 or 1 runs)`);
        const zero = clone(st);
        const one = clone(st);
        const outs = [{ st: zero }];
        if (s.init) { for (const r of await (s.init.type === "VariableDeclaration" ? this.stmt(s.init, one, ctx) : this.ev(s.init, one, ctx))) if (!r.thr) outs.push(...(await this.stmt(s.body, r.st, ctx)).map((b) => b.brk ? { st: b.st } : b)); }
        else outs.push(...(await this.stmt(s.body, one, ctx)).map((b) => b.brk ? { st: b.st } : b));
        return outs;
      }
      case "TryStatement": {
        const out = [];
        for (const o of await this.stmt(s.block, st, ctx)) {
          if (o.thr && s.handler) {
            frame(o.st).env.push(new Map());
            const caught = o.thr.value ?? C.obj({ message: C.str(o.thr.label) }, { error: true, label: o.thr.label });
            if (o.thr.unfollowed) caught.unfollowed = o.thr.unfollowed;
            if (s.handler.param) bindPattern(o.st, s.handler.param, caught, this, true);
            for (const h of await this.stmt(s.handler.body, o.st, ctx)) { frame(h.st).env.pop(); out.push(h); }
          } else out.push(o);
        }
        if (s.finalizer) { const fin = []; for (const o of out) { const r = await this.stmt(s.finalizer, o.st, ctx); for (const x of r) fin.push(x.thr || x.ret !== undefined ? x : { ...o, st: x.st }); } return fin; }
        return out;
      }
      case "BreakStatement": case "ContinueStatement": return [{ st, brk: true }];
      case "EmptyStatement": return [{ st }];
      case "FunctionDeclaration": assign(st, s.id.name, { t: "fn", node: s, file: f, env: frame(st).env.slice() }, true); return [{ st }];
      case "SwitchStatement": {
        const out = [];
        for (const d of await this.ev(s.discriminant, st, ctx)) {
          if (d.thr) { out.push(d); continue; }
          let rest = [d.st];
          for (const cs of s.cases) {
            const nx = [];
            for (const r of rest) {
              if (!cs.test) { out.push(...(await this.exec(cs.consequent, r, ctx)).map((b) => b.brk ? { st: b.st } : b)); continue; }
              const t = (await this.ev(cs.test, r, ctx))[0];
              for (const b of await this.branch(strictEq(d.v, t.v), t.st, `${this.text(f, s.discriminant)} === ${this.text(f, cs.test)}`, loc(f, cs.test), "switch")) {
                if (b.val) out.push(...(await this.exec(cs.consequent, b.st, ctx)).map((x) => x.brk ? { st: x.st } : x)); else nx.push(b.st);
              }
            }
            rest = nx;
          }
          out.push(...rest.map((r) => ({ st: r })));
        }
        return out;
      }
      default:
        this.unresolvedCall(`${s.type} at ${loc(f, s)} (statement not modelled)`);
        return [{ st }];
    }
  }

  // ---------- entry ----------
  async runHandler(fileRel, fnNode, sit, inputName, withTransaction = true) {
    const f = this.file(fileRel);
    const st = newState(sit);
    const input = sym(inputName, { input: true });
    st.facts.push(wf(input));
    // second argument as the registration passes it: {transaction} only when the event is
    // registered with a transaction (config: transactionFlagArg), else an empty object
    const options = C.obj(withTransaction ? { transaction: sym("transaction", { tx: true, env: true }) } : {});
    const cls = f.classes[0];
    return this.invoke({ t: "fn", node: fnNode, file: f, env: [] }, [input, options], { t: "this", cls }, st, "handler");
  }
}

// ---------- state helpers ----------
export function newState(sit) { return { frames: [], pc: [], facts: [], notes: [], effects: [], depth: 0, sit, overlay: {}, rows: {} }; }
export function clone(st) {
  return { frames: st.frames.map((f) => ({ env: f.env.map((m) => new Map(m)) })), pc: [...st.pc], facts: [...st.facts], notes: [...st.notes], effects: [...st.effects], depth: st.depth, sit: st.sit, overlay: { ...st.overlay }, rows: { ...st.rows }, inputModels: st.inputModels, cuts: st.cuts };
}
export function addPc(st, c) { st.facts = [...st.facts, c]; return st; }   // definitions of fresh symbols
export function addDecision(st, c) { st.pc = [...st.pc, c]; return st; }
const frame = (st) => st.frames[st.frames.length - 1];
function lookup(st, name) {
  const fr = frame(st); if (!fr) return undefined;
  for (let i = fr.env.length - 1; i >= 0; i--) if (fr.env[i].has(name)) return fr.env[i].get(name);
  return undefined;
}
function assign(st, name, v, declare = false) {
  const fr = frame(st);
  if (declare) { fr.env[fr.env.length - 1].set(name, v); return; }
  for (let i = fr.env.length - 1; i >= 0; i--) if (fr.env[i].has(name)) { fr.env[i].set(name, v); return; }
  fr.env[fr.env.length - 1].set(name, v);
}
function bindPattern(st, p, v, eng, declare = true) {
  if (!p) return;
  if (p.type === "Identifier") return assign(st, p.name, v, declare);
  if (p.type === "AssignmentPattern") {
    const dflt = () => {
      const r = p.right;
      if (r.type === "Literal") return r.value === null ? C.nul : typeof r.value === "number" ? C.num(r.value) : typeof r.value === "boolean" ? C.bool(r.value) : typeof r.value === "string" ? C.str(r.value) : sym("default");
      if (r.type === "ObjectExpression" && r.properties.length === 0) return C.obj({});
      if (r.type === "ArrayExpression" && r.elements.length === 0) return C.obj({}, { arr: [] });
      if (r.type === "Identifier" && r.name === "undefined") return C.undef;
      return sym(`default ${r.type}`);
    };
    return bindPattern(st, p.left, v?.t === "undef" ? dflt() : v, eng, declare);
  }
  if (p.type === "ObjectPattern") for (const q of p.properties) {
    if (q.type === "RestElement") { bindPattern(st, q.argument, sym("rest"), eng, declare); continue; }
    const k = q.key.name ?? q.key.value;
    bindPattern(st, q.value, v?.t === "obj" || v?.t === "sym" ? getField(st, v, k) : sym(k), eng, declare);
  }
  if (p.type === "ArrayPattern") p.elements.forEach((e, i) => bindPattern(st, e, v?.arr ? (v.arr[i] ?? C.undef) : sym(`[${i}]`), eng, declare));
}
// fields of objects; a symbolic object's field is a symbol named by its access path
export function getField(st, v, key) {
  if (v.t === "obj") {
    if (v.instanceOf) {
      if (key === "_previousDataValues" && v.prev) return v.prev;
      if (Object.hasOwn(st.overlay[v.id] ?? {}, key)) return tagField(st.overlay[v.id][key], v.instanceOf, key);
      if (Object.hasOwn(v.fields, key)) return tagField(v.fields[key], v.instanceOf, key);
      if (v.base) return getField(st, v.base, key);
      return tagField(C.undef, v.instanceOf, key);
    }
    return Object.hasOwn(v.fields, key) ? v.fields[key] : C.undef;
  }
  if (v.t === "sym") {
    if (v.rowKey && st.overlay[v.rowKey] && Object.hasOwn(st.overlay[v.rowKey], key)) return tagField(st.overlay[v.rowKey][key], v.model, key);
    if (!Object.hasOwn(v.fields, key)) {
      v.fields[key] = sym(`${v.name}.${key}`, { input: v.input, env: v.env, unfollowed: v.unfollowed, field: v.model ? { model: v.model, name: key } : undefined });
      const tg = v.model ? COLUMN_TAGS[v.model]?.[key] : undefined;
      if (tg !== undefined) st.facts = [...st.facts, z().Or(v.fields[key].tag.eq(T.nul), v.fields[key].tag.eq(tg))];
    }
    return v.fields[key];
  }
  return C.undef;
}
function setField(st, v, key, val) {
  if (v.t === "obj" && v.instanceOf) { st.overlay[v.id] = { ...(st.overlay[v.id] ?? {}), [key]: val }; return; }
  if (v.t === "obj") { v.fields[key] = val; return; }
  if (v.t === "sym" && v.rowKey) st.overlay[v.rowKey] = { ...(st.overlay[v.rowKey] ?? {}), [key]: val };
}
function keyOf(v, fallback) {
  if (v?.t === "str") return v.v;
  if (v?.t === "num") return String(v.v);
  if (v?.t === "lib") return `$${v.path.join(".")}`;   // e.g. Op.in -> "$Op.in"
  return `<${fallback}>`;
}
export const loc = (f, n) => `${f.rel}:${n.loc.start.line}`;
const c = (n) => n.callee;
function orOfAdded(lists) {
  const Z = z();
  if (lists.some((l) => l.length === 0)) return Z.Bool.val(true);
  return Z.Or(...lists.map((l) => l.length === 1 ? l[0] : Z.And(...l)));
}
// the call that was not followed (or whose results were joined) a value depends on
function depOf(v, seen = 0) {
  if (!v || seen > 6) return undefined;
  if (v.unfollowed) return v.unfollowed;
  if (v.joinedFrom) return `${v.joinedFrom} (results joined)`;
  for (const x of v.from ?? []) { const d = depOf(x, seen + 1); if (d) return d; }
  return undefined;
}
function jsTruthy(v) {
  switch (v?.t) { case "undef": case "null": return false; case "bool": return v.v; case "num": return v.v !== 0 && !Number.isNaN(v.v); case "str": return v.v.length > 0; default: return true; }
}
// a primitive read from a database row or model instance remembers which field it is,
// so the comparisons the code makes on fields can be collected (Rule B situations)
function tagField(v, model, name) {
  if (!v || !model) return v;
  if (["undef", "null", "bool", "num", "str"].includes(v.t)) return { ...v, field: { model, name } };
  return v;
}
// identity of a returned value, for joining returns
let valIds = new WeakMap(), valCounter = 0;
function valKey(v) {
  if (!v || typeof v !== "object") return String(v);
  if (["undef", "null"].includes(v.t)) return v.t;
  if (["bool", "num", "str"].includes(v.t)) return `${v.t}:${v.v}`;
  if (!valIds.has(v)) valIds.set(v, ++valCounter);
  return `ref:${valIds.get(v)}`;
}
// JSON (from the registry) to a value
function toVal(j) {
  if (j === null) return C.nul;
  if (Array.isArray(j)) return C.obj({}, { arr: j.map(toVal) });
  if (typeof j === "object") return C.obj(Object.fromEntries(Object.entries(j).map(([k, v]) => [k, toVal(v)])));
  if (typeof j === "number") return C.num(j);
  if (typeof j === "boolean") return C.bool(j);
  if (typeof j === "string") return C.str(j);
  return C.undef;
}
function crash(f, n, key) { return { label: `TypeError (reading .${key} of null/undefined)`, where: loc(f, n), crash: true }; }
function describe(v) { return v?.t === "str" ? v.v : v?.t === "sym" ? v.name : v?.t ?? "?"; }
