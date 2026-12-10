#!/usr/bin/env node
// One command for one socket file: Phases 1–3 of the plan, no LLM.
//   1. events from init(), inputs per handler, crash points (AST)
//   2. pass 1: run every handler with nothing known -> what each writes, what the code tests
//   3. Rule B: one region per written field; situations = values the code tells apart
//   4. one state machine per written table: states = that table's regions (+ none / deleted
//      when rows are looked up by the request or created); arrows = run every event in every state
//   5. Oracle A per arrow (outcomes + the conditions they need), happy path by fixed rule,
//      conditions list, other doors
// Usage: node analyze.mjs <backend-dir> <socket-file-name> [--fingerprints]
// Output: out/<name>.analysis.json, out/<name>.machine.md (for the interview, no outcomes),
//         out/<name>.oracle-a.md (what the code does)

import fs from "node:fs";
import path from "node:path";
import * as walk from "acorn-walk";
import { Program, Interp, V } from "./interp.mjs";
import { contracts, FINGERPRINTS, fingerprint } from "./contracts.mjs";

const [backend, sockName] = process.argv.slice(2);
const here = path.dirname(new URL(import.meta.url).pathname);
const outDir = path.join(here, "..", "out");
fs.mkdirSync(outDir, { recursive: true });
const prog = new Program(backend);
const sockRel = `webserver/sockets/${sockName}`;
const base = sockName.replace(/\.js$/, "");

// ---------- fingerprints of base-method contracts ----------
const fpFile = path.join(here, "contracts.fingerprints.json");
const saved = fs.existsSync(fpFile) ? JSON.parse(fs.readFileSync(fpFile, "utf8")) : {};
const stale = [];
for (const [id, e] of Object.entries(FINGERPRINTS)) {
  const sha = fingerprint(prog, e);
  if (process.argv.includes("--fingerprints")) saved[id] = sha;
  else if (saved[id] !== sha) stale.push(`${id}: saved ${saved[id] ?? "none"}, now ${sha}`);
}
if (process.argv.includes("--fingerprints")) { fs.writeFileSync(fpFile, JSON.stringify(saved, null, 2) + "\n"); console.error("fingerprints saved"); process.exit(0); }

// ---------- 1. events, inputs, crash points ----------
const sock = prog.file(sockRel);
const events = [];
walk.full(sock.methods.init.value, (n) => {
  if (n.type === "CallExpression" && n.callee.property?.name === "createSocket") {
    const [ev, fn, , tx] = n.arguments;
    events.push({ name: ev.value, handler: fn.property.name, transaction: tx?.value === true, line: n.loc.start.line });
  }
});
function inputsOf(method, seen = new Set()) {
  if (seen.has(method)) return new Set(); seen.add(method);
  const m = sock.methods[method]; const out = new Set();
  if (!m) return out;
  walk.full(m.value, (n) => {
    if (n.type === "MemberExpression" && n.object.type === "Identifier" && n.object.name === "data" && !n.computed) out.add(n.property.name);
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "ThisExpression" && sock.methods[n.callee.property.name]) {
      // helper called with data.x: its parameter reads count as inputs of this event
      for (const i of inputsOf(n.callee.property.name, seen)) out.add(i);
    }
  });
  return out;
}
for (const e of events) e.inputs = [...inputsOf(e.handler)];
const dataFor = (e) => V.obj(Object.fromEntries(e.inputs.map((i) => [i, V.sym(`data.${i}`, { input: true })])));

// ---------- helpers on runs ----------
const isInputKey = (k) => /^data\.[\w.]+$/.test(k);
function summarizeRun(r) {
  const assume = [...r.st.assume.entries()];
  return {
    result: r.ctl ? (r.ctl.k === "throw" ? r.ctl.key : "ok") : "ok",
    why: r.ctl?.why, at: r.ctl ? `${r.ctl.file}:${r.ctl.line}` : null, crash: !!r.ctl?.crash,
    mode: assume.filter(([k]) => isInputKey(k)).map(([k, v]) => `${v ? "" : "no "}${k}`).sort(),
    conds: assume.filter(([k]) => !isInputKey(k)).map(([k, v]) => ({ k, v, where: r.st.where?.[k] })),
    effects: r.st.effects, inputTables: [...(r.st.inputTables ?? [])], unfollowed: r.st.unfollowed,
  };
}

// ---------- 2. pass 1 ----------
const I = new Interp(prog, contracts);
const pass1 = {};
for (const e of events) {
  const runs = await I.runHandler(sockRel, e.handler, dataFor(e), null);
  pass1[e.name] = runs.map(summarizeRun);
}
const writes = {};       // table -> field -> Set(events)
const created = new Set(), inputTables = new Set();
const eventWrites = {};  // event -> Set(tables)
const eventInputTables = {};
const flatEffects = (effs) => effs.flatMap((x) => x.k === "afterCommit" ? x.runs.flatMap((r) => flatEffects(r.effects)) : [x]);
for (const [ev, runs] of Object.entries(pass1)) for (const r of runs) {
  r.inputTables.forEach((t) => { inputTables.add(t); (eventInputTables[ev] ??= new Set()).add(t); });
  for (const x of flatEffects(r.effects)) {
    if (x.k !== "write" || x.may) continue;
    (eventWrites[ev] ??= new Set()).add(x.table);
    if (x.op === "create") created.add(x.table);
    for (const f of Object.keys(x.fields ?? {})) ((writes[x.table] ??= {})[f] ??= new Set()).add(ev);
  }
}

// static scan: comparisons on .field against null / undefined / numbers, and truthiness
// tests of .field, in the socket file and every file the run followed into
const staticTests = [];
for (const f of Object.values(prog.files)) {
  if (!f) continue;
  walk.full(f.ast, (n) => {
    // only reads like  study.limitSessions  or  studySession.start : the object is named
    // after a table (table name or its camelCase); the table is recorded with the test
    const camel = (t) => t.replace(/_(\w)/g, (_, c) => c.toUpperCase());
    const tableOfObj = (o) => o?.type === "Identifier" ? Object.keys(writes).find((t) => o.name === t || o.name === camel(t)) : null;
    const fieldOf = (x) => x?.type === "MemberExpression" && !x.computed && tableOfObj(x.object) ? `${tableOfObj(x.object)}.${x.property.name}` : null;
    const lit = (x) => x?.type === "Literal" ? (x.value === null ? "null" : typeof x.value === "number" ? (x.value === 0 ? "zero" : "pos") : null) : (x?.type === "Identifier" && x.name === "undefined" ? "undef" : null);
    if (n.type === "BinaryExpression" && ["===", "!==", "==", "!=", ">", ">=", "<", "<="].includes(n.operator)) {
      for (const [a, b] of [[n.left, n.right], [n.right, n.left]]) { const fl = fieldOf(a), o = lit(b); if (fl && o) staticTests.push({ field: fl, op: n.operator, other: o, at: `${f.rel}:${n.loc.start.line}` }); }
    }
    if ((n.type === "IfStatement" || n.type === "ConditionalExpression") && fieldOf(n.test)) staticTests.push({ field: fieldOf(n.test), op: "truthy", other: null, at: `${f.rel}:${n.loc.start.line}` });
    if (n.type === "UnaryExpression" && n.operator === "!" && fieldOf(n.argument)) staticTests.push({ field: fieldOf(n.argument), op: "truthy", other: null, at: `${f.rel}:${n.loc.start.line}` });
  });
}

// ---------- 3. Rule B regions ----------
const SKIP = new Set(["hash", "id", "createdAt", "updatedAt", "deletedAt"]);
const regions = [];
for (const [table, fields] of Object.entries(writes)) for (const [field, evs] of Object.entries(fields)) {
  if (SKIP.has(field)) continue;
  // dynamic tests on this table's field, plus static tests on .field in files the run loaded
  // (the model file of the table and the socket file always count)
  const tests = [
    ...I.fieldTests.filter((t) => t.table === table && t.field === field && (t.op === "truthy" || ["null", "undef", "zero", "pos"].includes(t.other))),
    ...staticTests.filter((t) => t.field === `${table}.${field}`),
  ];
  let values;
  const numeric = tests.some((t) => ["zero", "pos"].includes(t.other));
  const nullish = tests.some((t) => t.op === "truthy" || ["null", "undef"].includes(t.other));
  if (!tests.length) values = ["(not told apart)"];
  else if (numeric) values = nullish ? ["empty", "0", "above 0"] : ["0", "above 0"];
  else values = ["empty", "set"];
  regions.push({ table, field, values, writtenBy: [...evs].sort(), testedAt: [...new Set(tests.map((t) => `${t.op} ${t.other ?? ""}${t.at ? " @" + t.at : ""}`))] });
}
const valueOf = (field, v) => v === "empty" ? V.nul : v === "set" ? V.set(field) : v === "0" ? V.num("zero") : V.num("pos");

// ---------- 4. machines ----------
function product(rs) { return rs.reduce((acc, r) => acc.flatMap((a) => r.values.map((v) => ({ ...a, [r.field]: v }))), [{}]); }
const machines = [];
for (const table of Object.keys(writes)) {
  const rs = regions.filter((r) => r.table === table && r.values.length > 1);
  if (!rs.length) continue;
  const hasRow = inputTables.has(table) || created.has(table);
  const states = [];
  if (hasRow) states.push({ id: "none", row: "none", fields: {} }, { id: "deleted", row: "deleted", fields: {} });
  for (const combo of product(rs)) states.push({ id: Object.entries(combo).map(([k, v]) => `${k}:${v}`).join(", "), row: "active", fields: combo });
  const prefix = table.includes("_") ? table.split("_").map((w) => w[0]).join("").toUpperCase() : table.slice(0, 2).toUpperCase();
  states.forEach((s, i) => s.key = `${prefix}${i}`);
  const evs = events.filter((e) => eventWrites[e.name]?.has(table));
  machines.push({ table, regions: rs.map((r) => r.field), hasRow, isTarget: inputTables.has(table), states, events: evs.map((e) => e.name), arrows: [] });
}
const targetTable = machines.find((m) => m.isTarget)?.table;

function stateOfFields(m, fields, isCreate = false) {
  // returns the possible states (a written value "0 or above" can land in two)
  let options = [{}];
  for (const r of m.regions) {
    let v = fields[r];
    if (v === undefined && isCreate) v = "empty";
    if (v === undefined) return [];
    let vals;
    if (v === "empty" || v === "not set") vals = ["empty"];
    else if (v.startsWith("set")) vals = m.states.some((s) => s.fields[r] === "set") ? ["set"] : ["above 0"];
    else if (v.startsWith("0 or above")) vals = ["0", "above 0"];
    else if (v.startsWith("above 0")) vals = ["above 0"];
    else if (v === "0") vals = ["0"];
    else if (/\.id$/.test(v)) vals = m.states.some((s) => s.fields[r] === "set") ? ["set"] : ["above 0"];   // id of an existing row
    else vals = [`?${v}`];
    options = options.flatMap((o) => vals.map((x) => ({ ...o, [r]: x })));
  }
  return options.map((want) => m.states.find((s) => s.row === "active" && m.regions.every((r) => s.fields[r] === want[r]))?.key ?? `?(${JSON.stringify(want)})`);
}

for (const m of machines) {
  for (const evName of m.events) {
    const e = events.find((x) => x.name === evName);
    const perState = {};
    for (const s of m.states) {
      let sit;
      const fields = Object.fromEntries(Object.entries(s.fields).map(([k, v]) => [k, valueOf(k, v)]));
      if (m.isTarget) sit = { table: m.table, state: s.row, fields, anyRow: !eventInputTables[evName]?.has(m.table) };
      else sit = { table: targetTable, state: "active", fields: {}, others: { [m.table]: fields } };
      const runs = (await I.runHandler(sockRel, e.handler, dataFor(e), sit)).map(summarizeRun);
      perState[s.key] = runs.map((r) => {
        const effs = flatEffects(r.effects);
        let to = null;
        const upd = effs.filter((x) => x.k === "write" && !x.may && x.op === "update" && x.table === m.table && (!m.isTarget || x.target === `the ${m.table}`));
        if (upd.length) { const f = { ...s.fields }; for (const u of upd) Object.assign(f, u.fields); to = stateOfFields(m, f).join(" or "); }
        const made = effs.filter((x) => x.k === "write" && !x.may && x.op === "create" && x.table === m.table).map((x) => stateOfFields(m, x.fields, true).join(" or "));
        const emails = r.effects.filter((x) => x.k === "afterCommit");
        return { ...r, to, made, after: emails };
      });
    }
    m.arrows.push({ event: evName, perState });
  }
}

// ---------- 5. outcomes, happy path, conditions ----------
const condIndex = new Map();
const condId = (k, where) => { if (!condIndex.has(k)) condIndex.set(k, { id: `C${condIndex.size + 1}`, k, where }); return condIndex.get(k).id; };
function groupRuns(runs) {
  const groups = new Map();
  for (const r of runs) {
    const key = JSON.stringify([r.mode, r.result, r.to, r.made]);
    if (!groups.has(key)) groups.set(key, { mode: r.mode, result: r.result, at: r.at, why: r.why, to: r.to, made: r.made, runs: [] });
    groups.get(key).runs.push(r);
  }
  for (const g of groups.values()) {
    // conditions every run of this outcome needs (shared by all), the rest do not matter for it
    const sets = g.runs.map((r) => new Map(r.conds.map((c) => [c.k, c])));
    g.needs = [...sets[0].values()].filter((c) => sets.every((s) => s.has(c.k) && s.get(c.k).v === c.v)).map((c) => ({ ...c, id: condId(c.k, c.where) }));
    g.after = g.runs[0].after;
  }
  return [...groups.values()];
}
for (const m of machines) for (const a of m.arrows) {
  a.outcomes = {};
  for (const [sk, runs] of Object.entries(a.perState)) a.outcomes[sk] = groupRuns(runs);
}
// arrows per (event, mode, from); collapse to "any" when the outcome does not depend on the state
for (const m of machines) {
  m.flat = [];
  let n = 0;
  for (const a of m.arrows) {
    const modes = [...new Set(Object.values(a.outcomes).flatMap((gs) => gs.map((g) => JSON.stringify(g.mode))))];
    for (const mode of modes) {
      const byState = Object.fromEntries(Object.entries(a.outcomes).map(([sk, gs]) => [sk, gs.filter((g) => JSON.stringify(g.mode) === mode)]));
      const sig = (gs) => JSON.stringify(gs.map((g) => [g.result, g.made, g.needs.map((c) => c.k + c.v)]).sort());
      const sigs = new Set(Object.values(byState).map(sig));
      const changes = Object.values(byState).some((gs) => gs.some((g) => g.to));
      if (Object.values(byState).every((gs) => gs.length === 0)) continue;
      if (sigs.size === 1 && !changes) m.flat.push({ id: `${m.states[0].key.replace(/\d+$/, "")}-${++n}`, event: a.event, mode: JSON.parse(mode), from: "any", groups: Object.values(byState)[0] });
      else for (const [sk, gs] of Object.entries(byState)) if (gs.length) m.flat.push({ id: `${m.states[0].key.replace(/\d+$/, "")}-${++n}`, event: a.event, mode: JSON.parse(mode), from: sk, groups: gs });
    }
  }
  for (const f of m.flat) {
    f.ok = f.groups.filter((g) => g.result === "ok");
    f.targets = [...new Set(f.ok.flatMap((g) => [g.to ?? (f.from === "any" ? null : f.from), ...g.made.map((x) => "new " + x)]).filter(Boolean))];
  }
  // happy path (fixed rule): shortest chain of allowed arrows from "no row" through a create,
  // then updates, to a state where every region written by an update is set.
  m.happy = new Set();
  if (m.hasRow) {
    const updRegions = m.regions.filter((r) => m.flat.some((f) => f.ok.some((g) => g.to && g.to !== f.from)) && regions.find((x) => x.table === m.table && x.field === r).writtenBy.some((ev) => m.flat.some((f) => f.event === ev && f.ok.some((g) => g.to))));
    const goal = (sk) => { const s = m.states.find((x) => x.key === sk); return s?.row === "active" && updRegions.every((r) => ["set", "above 0"].includes(s.fields[r])); };
    const starts = m.flat.filter((f) => f.ok.some((g) => g.made.length) && (f.from === "any" || f.from === "none"));
    const queue = starts.map((f) => ({ at: f.ok.flatMap((g) => g.made)[0], path: [f.id] }));
    const seen = new Set();
    let found = null;
    while (queue.length && !found) {
      const q = queue.shift();
      if (goal(q.at)) { found = q.path; break; }
      if (seen.has(q.at)) continue; seen.add(q.at);
      for (const f of m.flat.filter((x) => x.from === q.at)) for (const g of f.ok) if (g.to && g.to !== q.at) queue.push({ at: g.to, path: [...q.path, f.id] });
    }
    (found ?? []).forEach((id) => m.happy.add(id));
  }
}

// ---------- other doors ----------
const doors = [];
const sockDir = path.join(backend, "webserver/sockets");
for (const fname of fs.readdirSync(sockDir)) {
  if (fname === sockName) continue;
  const f = prog.file(`webserver/sockets/${fname}`);
  if (!f) continue;
  walk.full(f.ast, (n) => {
    if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression") return;
    const name = n.callee.property.name;
    if (!["updateById", "add", "upsertData"].includes(name)) return;
    const o = n.callee.object;
    if (o.type === "MemberExpression" && o.object.type === "MemberExpression" && o.object.property?.name === "models") {
      const generic = o.computed && o.property.type !== "Literal";
      const table = o.property.type === "Literal" ? o.property.value : null;
      if (generic || writes[table]) {
        const payload = n.arguments[name === "add" ? 0 : 1];
        const fields = payload?.type === "ObjectExpression" ? payload.properties.map((p) => p.key?.name ?? p.key?.value) : ["<whole object>"];
        const hits = generic ? "any table, any field" : fields.filter((x) => regions.some((r) => r.table === table && (r.field === x || x === "<whole object>"))).join(", ");
        if (hits) doors.push({ where: `${f.rel}:${n.loc.start.line}`, table: table ?? `this.models[${prog.text(f, o.property)}]`, method: name, fields: hits });
      }
    }
  });
}

// ---------- crash points (inputs) ----------
const crashes = [];
for (const e of events) walk.full(sock.methods[e.handler].value, (n) => {
  if (n.type === "MemberExpression" && n.object.type === "MemberExpression" && n.object.object.type === "Identifier" && n.object.object.name === "data")
    crashes.push({ event: e.name, line: n.loc.start.line, read: prog.text(sock, n), when: `${prog.text(sock, n.object)} missing` });
});

// structural target of each arrow (what the event writes if it goes through), for the
// interview: the same for every state, so it says nothing about what the code allows
const structural = {};   // event|mode -> table -> {update: fields, create: fields}
for (const [ev, runs] of Object.entries(pass1)) for (const r of runs) for (const x of flatEffects(r.effects)) {
  if (x.k !== "write" || x.may) continue;
  const t = ((structural[ev + "|" + JSON.stringify(r.mode)] ??= {})[x.table] ??= {});
  if (x.op === "update") t.update = { ...(t.update ?? {}), ...x.fields };
  if (x.op === "create") t.create = { ...(t.create ?? {}), ...x.fields };
}
for (const m of machines) for (const f of m.flat) {
  const w = structural[f.event + "|" + JSON.stringify(f.mode)]?.[m.table] ?? {};
  const st = m.states.find((s) => s.key === f.from);
  const parts = [];
  const expr = (fields) => Object.entries(fields).filter(([k]) => m.regions.includes(k)).map(([k, v]) => `${k} = ${String(v).replace(/^\?/, "").replace(/^set \((.*)\)$/, "$1").replace(/\bpos\b/, "1")}`).join("; ");
  if (w.update && f.from !== "any") {
    if (!(st && st.row === "active")) parts.push("(no row to change)");
    else {
      const t = stateOfFields(m, { ...st.fields, ...w.update });
      parts.push(t.some((x) => x.startsWith("?")) ? `writes ${expr(w.update)}` : t.join(" or "));
    }
  }
  if (w.create) parts.push("new " + stateOfFields(m, w.create, true).join(" or "));
  f.writes = parts;
  // email and other after-commit work, with its conditions
  for (const g of f.groups) {
    g.afterRuns = (g.after ?? []).flatMap((a) => a.runs.map((r) => {
      const em = flatEffects(r.effects).find((e) => e.k === "email");
      const whenSets = em?.when ?? [[]];
      return { email: !!em, failed: r.failed, needs: r.assume.map((c) => ({ ...c, id: condId(c.k, c.where) })),
        emailWhen: em ? whenSets.map((set) => set.map((c) => ({ ...c, id: condId(c.k, c.where) }))) : [] };
    }));
  }
}
// events that write nothing: run once, list outcomes
const noWrite = [];
for (const e of events.filter((x) => !eventWrites[x.name])) {
  const runs = (await I.runHandler(sockRel, e.handler, dataFor(e), null)).map(summarizeRun).map((r) => ({ ...r, to: null, made: [], after: [] }));
  noWrite.push({ event: e.name, groups: groupRuns(runs).map((g) => ({ ...g, effects: g.runs[0].effects.map((x) => x.when ? { ...x, when: x.when.map((set) => set.map((c) => ({ ...c, id: condId(c.k, c.where) }))) } : x) })) });
}

const unfollowed = [...new Set(Object.values(pass1).flat().flatMap((r) => r.unfollowed).concat(machines.flatMap((m) => m.arrows.flatMap((a) => Object.values(a.perState).flat().flatMap((r) => r.unfollowed)))))];
const analysis = { file: sockRel, stale, noWrite, contracts: Object.keys(FINGERPRINTS), events, regions, machines: machines.map((m) => ({ ...m, happy: [...m.happy], arrows: undefined })), conditions: [...condIndex.values()], doors, crashes, unfollowed };
fs.writeFileSync(path.join(outDir, `${base}.analysis.json`), JSON.stringify(analysis, (k, v) => v instanceof Set ? [...v] : v, 2));
console.error(`events ${events.length}, regions ${regions.length}, machines ${machines.map((m) => `${m.table}: ${m.states.length} states, ${m.flat.length} arrows, happy ${m.happy.size}`).join("; ")}, conditions ${condIndex.size}, doors ${doors.length}, stale ${stale.length}`);
for (const s of stale) console.error("STALE " + s);
