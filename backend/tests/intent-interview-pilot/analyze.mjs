#!/usr/bin/env node
// Phases 1–3 for one socket file, generic (no knowledge of CARE beyond the config file).
//   1. events: calls to the configured registration function; input = the handler's first parameter
//   2. pass 1: symbolic execution of every handler with nothing known -> what each writes and
//      which comparisons the code makes on database fields
//   3. Rule B: one region per written field; situations = the values the code tells apart
//   4. one state machine per written model; every event run in every state, Z3 deciding
//      which paths are possible; outcomes with the conditions they need
//   5. happy path (fixed rule), conditions list, other doors, crash points from inputs
// Usage: node analyze.mjs <config.json> <socket-file-name>

import fs from "node:fs";
import path from "node:path";
import { setup, z, C, strictEq, is, T, truthy } from "./engine/values.mjs";
import { Engine } from "./engine/symex.mjs";

const [cfgFile, sockName] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
const here = path.dirname(path.resolve(cfgFile));
const backend = path.resolve(here, cfg.backend);
const outDir = path.join(here, "out"); fs.mkdirSync(outDir, { recursive: true });
const base = sockName.replace(/\.js$/, "");
await setup();
const Z = z();
const eng = new Engine({ backend, registry: JSON.parse(fs.readFileSync(path.resolve(here, cfg.registryDump))), callgraph: JSON.parse(fs.readFileSync(path.resolve(here, cfg.callgraph))), config: cfg });
const sockRel = path.join(cfg.socketDir, sockName);
const sock = eng.file(sockRel);

// ---------- 1. events ----------
const events = [];
(function walk(n) {
  if (!n || typeof n.type !== "string") return;
  if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === cfg.entry.registerMethod) {
    const ev = n.arguments[cfg.entry.eventArg], fn = n.arguments[cfg.entry.handlerArg];
    if (ev?.type === "Literal" && fn?.type === "MemberExpression") {
      const h = eng.methodOfClassInFile(sock, fn.property.name);
      const flag = cfg.entry.transactionFlagArg !== undefined ? n.arguments[cfg.entry.transactionFlagArg] : undefined;
      if (h) events.push({ name: ev.value, handler: fn.property.name, node: h.node, input: h.node.params[0]?.name ?? "input", line: n.loc.start.line, tx: flag?.type === "Literal" ? flag.value === true : true });
    }
  }
  for (const k of Object.keys(n)) { if (k === "parent") continue; const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === "string") walk(v); }
})(sock.ast);
console.error(`events: ${events.map((e) => e.name).join(", ")}`);

// ---------- helpers ----------
const flatEffects = (effs) => effs;
async function classOf(v, st, values) {
  const all = [...st.facts, ...st.pc];
  const s = async (c) => eng.sat(all, c);
  const out = [];
  for (const name of values) {
    const pred = name === "empty" ? is.nullish(v) : name === "set" ? Z.Not(is.nullish(v)) : name === "0" ? Z.And(is.num(v), numOf(v).eq(0)) : Z.And(is.num(v), numOf(v).gt(0));
    if (await s(pred)) out.push(name);
  }
  return out;
}
const numOf = (v) => v.t === "sym" ? v.n : Z.Real.val(v.t === "num" ? v.v : 0);
const showV = (v) => v?.t === "sym" ? v.name : v?.t === "str" ? JSON.stringify(v.v) : v?.t === "num" ? String(v.v) : v?.t === "obj" ? "{object}" : v?.t;
function summarize(r, inputName) {
  const notes = r.st.notes;
  return {
    result: r.thr ? r.thr.label : "ok", at: r.thr?.where ?? null, crash: !!r.thr?.crash,
    unfollowed: r.thr?.unfollowed ?? notes.find((x) => x.dep)?.dep ?? (r.st.cuts?.length ? r.st.cuts.join(", ") : null),
    mode: notes.filter((x) => x.kind === "input" || x.kind === "input-crash").map((x) => `${x.v ? "" : "NOT "}${x.text}`),
    conds: notes.filter((x) => x.kind !== "input" && x.kind !== "input-crash").map((x) => ({ k: x.text, v: x.v, where: x.where, kind: x.kind })),
    effects: r.st.effects, st: r.st,
  };
}

// ---------- 2. pass 1 ----------
const pass1 = {};
for (const e of events) {
  const t0 = Date.now();
  const runs = await eng.runHandler(sockRel, e.node, null, e.input, e.tx);
  pass1[e.name] = runs.map((r) => summarize(r, e.input));
  e.inputModels = [...new Set(runs.flatMap((r) => r.st.inputModels ?? []))];
  console.error(`pass 1 ${e.name}: ${runs.length} paths, ${Date.now() - t0} ms`);
}
const writes = {}, created = new Set(), eventWrites = {};
for (const [ev, runs] of Object.entries(pass1)) for (const r of runs) for (const x of r.effects) {
  if (x.k !== "write" || x.may || !x.model) continue;
  (eventWrites[ev] ??= new Set()).add(x.model);
  if (x.op === "create") created.add(x.model);
  for (const fld of Object.keys(x.fields ?? {})) ((writes[x.model] ??= {})[fld] ??= new Set()).add(ev);
}
const inputModels = new Set(events.flatMap((e) => e.inputModels));

// ---------- 3. Rule B regions ----------
const regions = [];
for (const [model, fields] of Object.entries(writes)) for (const [field, evs] of Object.entries(fields)) {
  const tests = eng.fieldTests.filter((t) => t.model === model && t.field === field && (t.op === "truthy" || ["null", "undef", "zero", "num"].includes(t.other)));
  const numeric = tests.some((t) => ["zero", "num"].includes(t.other) && [">", ">=", "<", "<="].includes(t.op) || t.other === "zero");
  const nullish = tests.some((t) => t.op === "truthy" || ["null", "undef"].includes(t.other));
  const values = !tests.length ? ["(not told apart)"] : numeric ? (nullish ? ["empty", "0", "above 0"] : ["0", "above 0"]) : ["empty", "set"];
  regions.push({ table: model, field, values, writtenBy: [...evs].sort(), tests: [...new Set(tests.map((t) => `${t.op} ${t.other ?? ""}`))] });
}

// ---------- 4. machines ----------
const product = (rs) => rs.reduce((acc, r) => acc.flatMap((a) => r.values.map((v) => ({ ...a, [r.field]: v }))), [{}]);
// a database column that is empty is SQL NULL, which Sequelize returns as null (never undefined)
const predOf = (name, v) => name === "empty" ? (v.t === "sym" ? v.tag.eq(T.nul) : is.nullish(v)) : name === "set" ? Z.Not(is.nullish(v)) : name === "0" ? Z.And(is.num(v), numOf(v).eq(0)) : Z.And(is.num(v), numOf(v).gt(0));
const machines = [];
for (const model of Object.keys(writes)) {
  const rs = regions.filter((r) => r.table === model && r.values.length > 1);
  if (!rs.length) continue;
  const hasRow = inputModels.has(model) || created.has(model);
  const states = [];
  if (hasRow) { states.push({ row: "none", fields: {} }); if (cfg.softDeleteField && eng.reg[model].attributes.includes(cfg.softDeleteField)) states.push({ row: "deleted", fields: {} }); }
  for (const combo of product(rs)) states.push({ row: "active", fields: combo });
  const prefix = model.includes("_") ? model.split("_").map((w) => w[0]).join("").toUpperCase() : model.slice(0, 2).toUpperCase();
  states.forEach((s, i) => s.key = `${prefix}${i}`);
  machines.push({ table: model, regions: rs.map((r) => r.field), hasRow, isTarget: inputModels.has(model), states, events: events.filter((e) => eventWrites[e.name]?.has(model)).map((e) => e.name), prefix, arrows: [] });
}
function sitFor(m, s, ev) {
  return {
    model: m.table, anyRow: !ev.inputModels.includes(m.table),
    constraints: (d, fld) => {
      if (s.row === "none") return d.tag.eq(T.nul);
      const del = eng.reg[m.table].attributes.includes(cfg.softDeleteField) ? cfg.softDeleteField : null;
      if (s.row === "deleted") return Z.And(d.tag.eq(T.obj), strictEq(fld(del), C.bool(true)));
      return Z.And(d.tag.eq(T.obj), ...(del ? [strictEq(fld(del), C.bool(false))] : []), ...m.regions.map((r) => predOf(s.fields[r], fld(r))));
    },
  };
}
async function stateAfter(m, s, fieldsVals, st, isCreate) {
  // possible states after writing these values (each region's class decided by Z3)
  let options = [{}];
  for (const r of m.regions) {
    const reg = regions.find((x) => x.table === m.table && x.field === r);
    let classes;
    if (r in fieldsVals) classes = await classOf(fieldsVals[r], st, reg.values);
    else if (isCreate) classes = ["empty"].filter((x) => reg.values.includes(x)).concat(reg.values.includes("empty") ? [] : ["?"]);
    else classes = [s.fields[r]];
    options = options.flatMap((o) => classes.map((c) => ({ ...o, [r]: c })));
  }
  return options.map((w) => m.states.find((x) => x.row === "active" && m.regions.every((r) => x.fields[r] === w[r]))?.key ?? `?${JSON.stringify(w)}`);
}
for (const m of machines) for (const evName of m.events) {
  const e = events.find((x) => x.name === evName);
  const perState = {};
  for (const s of m.states) {
    const t0 = Date.now();
    const runs = await eng.runHandler(sockRel, e.node, sitFor(m, s, e), e.input, e.tx);
    perState[s.key] = [];
    for (const r of runs) {
      const sm = summarize(r, e.input);
      const target = `TARGET:${m.table}`;
      const upd = r.st.effects.filter((x) => x.k === "write" && !x.may && x.op === "update" && x.model === m.table && x.rowKey === target);
      sm.to = null;
      if (upd.length && s.row === "active") sm.to = (await stateAfter(m, s, Object.assign({}, ...upd.map((u) => u.fields)), r.st, false)).join(" or ");
      sm.made = [];
      for (const c of r.st.effects.filter((x) => x.k === "write" && !x.may && x.op === "create" && x.model === m.table)) sm.made.push((await stateAfter(m, s, c.fields, r.st, true)).join(" or "));
      delete sm.st;
      perState[s.key].push(sm);
    }
    console.error(`${m.table} ${evName} ${s.key}: ${runs.length} paths, ${Date.now() - t0} ms`);
  }
  m.arrows.push({ event: evName, perState });
}

// ---------- 5. outcomes, collapse, happy path ----------
const condIndex = new Map();
const condId = (k, where, kind) => { if (!condIndex.has(k)) condIndex.set(k, { id: `C${condIndex.size + 1}`, k, where, kind }); return condIndex.get(k).id; };
function groupRuns(runs) {
  const groups = new Map();
  for (const r of runs) {
    const key = JSON.stringify([r.mode, r.result, r.at, r.to, r.made, r.unfollowed ?? ""]);
    if (!groups.has(key)) groups.set(key, { mode: r.mode, result: r.result, at: r.at, crash: r.crash, unfollowed: r.unfollowed, to: r.to, made: r.made, runs: [] });
    groups.get(key).runs.push(r);
  }
  for (const g of groups.values()) {
    const sets = g.runs.map((r) => new Map(r.conds.map((c) => [c.k, c])));
    g.needs = [...sets[0].values()].filter((c) => sets.every((s) => s.has(c.k) && s.get(c.k).v === c.v)).map((c) => ({ ...c, id: condId(c.k, c.where, c.kind) }));
    g.alternatives = g.runs.length > 1 ? [...new Set(g.runs.map((r) => r.conds.filter((c) => !g.needs.some((n) => n.k === c.k)).map((c) => `${c.v ? "" : "NOT "}${condId(c.k, c.where, c.kind)}`).join(" and ")))].filter(Boolean) : [];
    g.effects = [...new Map(g.runs.flatMap((r) => r.effects).filter((x) => x.k === "call" || x.k === "hook").map((x) => [`${x.k}:${x.what ?? x.hook}`, x])).values()];
    // after-commit work: which external calls it makes, under which conditions
    g.after = g.runs.flatMap((r) => r.effects.filter((x) => x.k === "afterCommit")).flatMap((a) => a.runs.filter((x) => x.calls.length).flatMap((x) => {
      const base = x.notes.map((n) => `${n.v ? "" : "NOT "}${condId(n.text, n.where)}`);
      // calls made only on some paths inside the callback carry their own conditions
      const cond = (set) => set.map((n) => `${n.v ? "" : "NOT "}${condId(n.text, n.where)}`);
      const sure = [...new Set(x.calls)].filter((c) => !x.callWhen?.some((w) => w.what === c));
      const out = sure.length ? [{ calls: sure, when: base.join(" and ") || "always", failed: x.failed }] : [];
      for (const w of x.callWhen ?? []) out.push({ calls: [w.what], when: w.when.map((set) => [...base, ...cond(set)].join(" and ") || "always").join(", or "), failed: x.failed });
      return out;
    }));
    g.after = [...new Map(g.after.map((x) => [JSON.stringify(x), x])).values()];
    delete g.runs;
  }
  return [...groups.values()];
}
for (const m of machines) {
  m.flat = []; let n = 0;
  for (const a of m.arrows) {
    const outcomes = Object.fromEntries(Object.entries(a.perState).map(([k, runs]) => [k, groupRuns(runs)]));
    const modes = [...new Set(Object.values(outcomes).flatMap((gs) => gs.map((g) => JSON.stringify(g.mode))))];
    for (const mode of modes) {
      const byState = Object.fromEntries(Object.entries(outcomes).map(([k, gs]) => [k, gs.filter((g) => JSON.stringify(g.mode) === mode)]));
      if (Object.values(byState).every((gs) => !gs.length)) continue;
      const sig = (gs) => JSON.stringify(gs.map((g) => [g.result, g.made, g.needs.map((c) => c.k + c.v)]).sort());
      const sigs = new Set(Object.values(byState).filter((gs) => gs.length).map(sig));
      const changes = Object.values(byState).some((gs) => gs.some((g) => g.to));
      if (sigs.size === 1 && !changes && Object.values(byState).every((gs) => gs.length)) m.flat.push({ id: `${m.prefix}-${++n}`, event: a.event, mode: JSON.parse(mode), from: "any", groups: Object.values(byState)[0] });
      else for (const [sk, gs] of Object.entries(byState)) if (gs.length) m.flat.push({ id: `${m.prefix}-${++n}`, event: a.event, mode: JSON.parse(mode), from: sk, groups: gs });
    }
  }
  for (const f of m.flat) f.ok = f.groups.filter((g) => g.result === "ok");
  // happy path (fixed rule D15): shortest chain of allowed arrows from "no row" through a
  // create, then updates, to a state where every region changed by an update is set
  m.happy = [];
  if (m.hasRow) {
    const updRegions = m.regions.filter((r) => m.flat.some((f) => f.ok.some((g) => g.to && g.to !== f.from && (() => { const a = m.states.find((x) => x.key === f.from), b = m.states.find((x) => x.key === g.to.split(" or ")[0]); return a && b && a.fields[r] !== b.fields[r]; })())));
    const goal = (sk) => { const s = m.states.find((x) => x.key === sk); return s?.row === "active" && updRegions.length && updRegions.every((r) => ["set", "above 0"].includes(s.fields[r])); };
    const queue = m.flat.filter((f) => f.ok.some((g) => g.made.length) && (f.from === "any" || f.from === m.states[0].key)).map((f) => ({ at: f.ok.flatMap((g) => g.made)[0].split(" or ")[0], path: [f.id] }));
    const seen = new Set(); let found = null;
    while (queue.length && !found) {
      const q = queue.shift();
      if (goal(q.at)) { found = q.path; break; }
      if (seen.has(q.at)) continue; seen.add(q.at);
      for (const f of m.flat.filter((x) => x.from === q.at)) for (const g of f.ok) if (g.to && g.to.split(" or ")[0] !== q.at) queue.push({ at: g.to.split(" or ")[0], path: [...q.path, f.id] });
    }
    m.happy = found ?? [];
  }
  // what each arrow would write if it goes through (for the interview: the same whatever
  // the code allows): taken from pass 1 for this event and input mode
  for (const f of m.flat) {
    const w = pass1[f.event].filter((r) => JSON.stringify(r.mode) === JSON.stringify(f.mode)).flatMap((r) => r.effects).filter((x) => x.k === "write" && !x.may && x.model === m.table);
    const upd = Object.assign({}, ...w.filter((x) => x.op === "update").map((x) => x.fields));
    const mk = w.filter((x) => x.op === "create").map((x) => x.fields);
    const parts = [];
    const regionsIn = (flds) => Object.keys(flds).filter((k) => m.regions.includes(k)).join(", ");
    if (Object.keys(upd).length && f.from !== "any") parts.push(m.states.find((s) => s.key === f.from)?.row === "active" ? `writes ${regionsIn(upd) || "other fields"}` : "(no row to change)");
    for (const c of mk) parts.push(`creates a row${regionsIn(c) ? " (sets " + regionsIn(c) + ")" : ""}`);
    f.writes = parts;
  }
}

// ---------- events that write nothing ----------
const noWrite = [];
for (const e of events.filter((x) => !eventWrites[x.name])) noWrite.push({ event: e.name, groups: groupRuns(pass1[e.name].map((r) => ({ ...r, to: null, made: [] }))) });

// ---------- other doors: other socket files that call a write method on a model ----------
// write methods: Sequelize's own writes, plus app methods on the models whose body calls one
const LIB_WRITES = ["create", "update", "destroy", "upsert", "bulkCreate", "increment", "decrement", "save"];
const writeMethods = new Set(LIB_WRITES);
for (const m of Object.values(eng.reg)) for (const [name, loc] of Object.entries(m.statics)) {
  if (loc.library) continue;
  const t = eng.fnFromRange(loc); if (!t) continue;
  const body = t.file.src.slice(t.node.range[0], t.node.range[1]);
  if (LIB_WRITES.some((w) => new RegExp(`\\.${w}\\(`).test(body))) writeMethods.add(name);
}
const doors = [];
for (const fname of fs.readdirSync(path.join(backend, cfg.socketDir))) {
  if (fname === sockName || !fname.endsWith(".js")) continue;
  const f = eng.file(path.join(cfg.socketDir, fname)); if (!f) continue;
  (function walk(n) {
    if (!n || typeof n.type !== "string") return;
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && writeMethods.has(n.callee.property.name)) {
      const o = n.callee.object;
      if (o.type === "MemberExpression" && o.computed && cfg.registryAccess.includes(eng.text(f, o.object))) {
        const lit = o.property.type === "Literal" ? o.property.value : null;
        if (!lit || writes[lit]) doors.push({ where: `${f.rel}:${n.loc.start.line}`, table: lit ?? `${eng.text(f, o.object)}[${eng.text(f, o.property)}]`, method: n.callee.property.name, fields: lit ? "same model" : "any model, any field" });
      }
    }
    for (const k of Object.keys(n)) { if (k === "parent") continue; const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === "string") walk(v); }
  })(f.ast);
}

const analysis = {
  file: sockRel, softDeleteField: cfg.softDeleteField, engine: { depth: eng.maxDepth, solverChecks: eng.solverChecks, registry: cfg.registryDump, callgraph: cfg.callgraph },
  events: events.map((e) => ({ name: e.name, handler: e.handler, input: e.input, inputs: [...new Set(Object.values(pass1[e.name]).flatMap((r) => r.mode.concat(r.conds.map((c) => c.k))).join(" ").match(new RegExp(`\\b${e.input}\\.[\\w.]+`, "g")) ?? [])] })),
  facts: [...new Map(eng.fieldTests.filter((t) => t.where && !(eng.reg[t.model]?.props?.primaryKeyAttributes ?? ["id"]).includes(t.field)).map((t) => [`${t.model}.${t.field}`, { fact: `${t.model}.${t.field}`, where: t.where }])).values()],
  regions, machines: machines.map(({ arrows, ...m }) => ({ ...m, file: eng.reg[m.table].file })), noWrite,
  conditions: [...condIndex.values()], doors, unfollowed: [...eng.unresolved.entries()].map(([k, n]) => `${k} (${n}x)`),
};
fs.writeFileSync(path.join(outDir, `${base}.analysis.json`), JSON.stringify(analysis, null, 1));
console.error(`regions ${regions.length}; machines ${machines.map((m) => `${m.table}: ${m.states.length} states, ${m.flat.length} arrows, happy ${m.happy.length}`).join("; ")}; conditions ${condIndex.size}; doors ${doors.length}; Z3 checks ${eng.solverChecks}`);
process.exit(0);
