#!/usr/bin/env node
// Renders the analysis (no AI) into:
//   <name>.machine.md  for the interview: structure only (situations, arrows marked "?" or
//                      "normal", conditions, inputs, other doors). No outcomes.
//   <name>.oracle-a.md what the code does: each arrow's outcomes, the conditions they need,
//                      the source lines.
// Usage: node render.mjs out/<name>.analysis.json

import fs from "node:fs";
import path from "node:path";

const A = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const base = path.basename(process.argv[2]).replace(/\.analysis\.json$/, "");
const out = path.dirname(process.argv[2]);
const sockRel = A.file;

const evNo = Object.fromEntries(A.events.map((e, i) => [e.name, `E${i + 1}`]));
// interview cells: one per event and situation, whatever the input shape (input shapes are
// asked under "What input"; splitting by them would show where the code reads which input)
const cellId = (ev, from) => `${evNo[ev]}@${from}`;
// events that never update an existing row of a model share one cell for its active states
const mergedCell = (m, ev, from) => {
  const upd = m.flat.some((f) => f.event === ev && f.writes.some((x) => x.startsWith("writes")));
  const active = m.states.find((s) => s.key === from)?.row === "active";
  return !upd && active ? `${evNo[ev]}@${m.prefix}*` : cellId(ev, from);
};
const stateText = (m, key) => {
  if (key === "any") return "any";
  const s = m.states.find((x) => x.key === key);
  if (!s) return key;
  if (s.row !== "active") return `${key} (${s.row === "none" ? "no row" : "deleted"})`;
  return `${key} (${Object.entries(s.fields).map(([k, v]) => `${k} ${v}`).join(", ")})`;
};
const modeText = (mode) => mode.length ? mode.join("; ") : "any input";
const condText = (c) => `${c.v ? "" : "NOT "}${c.id}`;

// D17: the feature's own conditions (in the socket file or the model files of the written
// models) go into the interview; conditions met inside shared code (base classes, plugins)
// and "row found" checks are asked once, as one batch
const ownFiles = new Set([sockRel, ...A.machines.map((m) => m.file).filter(Boolean)]);
const isOwn = (c) => c.where && ownFiles.has(c.where.split(":")[0]) && !/ finds a row /.test(c.k) && !/ is null\/undefined$/.test(c.k);
const used = new Set();
for (const m of A.machines) for (const f of m.flat) for (const g of f.groups) for (const c of g.needs) used.add(c.id);
const interviewConds = A.conditions.filter((c) => isOwn(c));
const batchConds = A.conditions.filter((c) => !isOwn(c));

// ---------------- machine.md ----------------
const L = []; const w = (s = "") => L.push(s);
w(`# Parser output: \`${sockRel}\``);
w();
w(`Built by the parser on ${new Date().toISOString().slice(0, 10)}, no AI. Structure only: situations, possible arrows, conditions, inputs. It does not say what the code allows.`);
w();
w(`## How it was made`);
w();
w(`- **Parsing**: espree (ESLint's parser). **Events**: calls to the registration function named in the config; the input is the handler's first parameter.`);
w(`- **Following calls**: the Jelly call graph (Aarhus University), plus the app's model registry loaded for real (no database query) for lookups like \`models["x"]\`, including every model hook, also those added by plugins. Depth: ${A.engine.depth} levels below the handler; deeper calls return unknown values.`);
w(`- **Library calls**: Sequelize is described by a library model (what \`findOne\`, \`create\`, \`update\` and the hooks do in any Sequelize app). Other libraries return unknown values.`);
w(`- **Which paths are possible**: symbolic execution of the real code; the Z3 solver checks every branch against the path so far (${A.engine.solverChecks} checks in this run). Unknown values keep both branches open.`);
w(`- **Facts (D14)**: database fields the feature's own code compares, other than the regions. Listed by field name only.`);
w(`- **Regions (Rule B)**: one per database field the events write. **Situations**: the values the code tells apart in the code that ran (tests against null/undefined, 0, or truthiness).`);
w(`- **State machine**: one per written model with a region of 2 or more situations; states are that model's region combinations, plus "no row" and "deleted" when the model's rows are looked up by the request or created. Each event is run in each state.`);
w(`- **Normal flow (D15)**: the shortest chain of working arrows from "no row" through a create to a state where every region changed by an update is set. Marked **normal**, not asked.`);
w(`- **The only app-specific input** is a small config file: the registration function's name, the registry module, and the access paths that point to the registry.`);
w();
w(`## Events`);
w();
w(`| No. | Event | Input | Writes |`);
w(`|---|---|---|---|`);
for (const e of A.events) {
  const wr = A.regions.filter((r) => r.writtenBy.includes(e.name)).map((r) => `${r.table}.${r.field}`);
  w(`| ${evNo[e.name]} | ${e.name} | \`${e.input}\`${e.inputs.length ? " (" + e.inputs.map((i) => "`" + i + "`").join(", ") + ")" : ""} | ${wr.length ? wr.join(", ") : "nothing"} |`);
}
w();
w(`## Regions (Rule B)`);
w();
w(`| Region | Situations | Written by |`);
w(`|---|---|---|`);
for (const r of A.regions) w(`| \`${r.table}.${r.field}\` | ${r.values.join(", ")} | ${r.writtenBy.join(", ")} |`);
w();
w(`Regions with one situation are written but never told apart by the code that ran, so they make no states.`);
w();
for (const m of A.machines) {
  w(`## State machine: \`${m.table}\``);
  w();
  for (const s of m.states) w(`- ${stateText(m, s.key)}`);
  w();
  w("```mermaid");
  w("stateDiagram-v2");
  for (const s of m.states) w(`  ${s.key}: ${stateText(m, s.key).replace(/^\w+ /, "").replace(/[()]/g, "")}`);
  const seenCell = new Set();
  for (const f of m.flat) { const k = cellId(f.event, f.from); if (seenCell.has(k) || (f.from === "any" && !f.groups.some((g) => g.made.length))) continue; seenCell.add(k); w(`  ${f.from === "any" ? "[*]" : f.from} --> ${f.from === "any" ? "[*]" : f.from}: ${k} ${m.happy.includes(f.id) ? "normal" : "?"}`); }
  w("```");
  w();
  w(`| Cell | Event | Situation | If it goes through | Ask? |`);
  w(`|---|---|---|---|---|`);
  const cells = new Map();
  for (const f of m.flat) {
    if (f.from === "any" && !f.groups.some((g) => g.made.length)) continue;   // input shape only: asked under "What input"
    const k = cellId(f.event, f.from);
    if (!cells.has(k)) cells.set(k, { event: f.event, from: f.from, writes: new Set(), normal: false });
    const c = cells.get(k);
    f.writes.forEach((x) => c.writes.add(x));
    if (m.happy.includes(f.id)) c.normal = true;
  }
  // what an event writes is the same for every situation (so the table says nothing about
  // where the code stops): the union over the event's runs
  const evWrites = {};
  for (const f of m.flat) for (const x of f.writes) if (x !== "(no row to change)") (evWrites[f.event] ??= new Set()).add(x);
  // each cell shows what its own runs write (structural, from pass 1 for the same input shape)
  // an event that never changes an existing row of this model (it only reads it or creates
  // new rows) gets one cell for "an existing row, any values" instead of one per state
  const merged = new Map();
  for (const [k, c] of cells) {
    const onlyCreates = ![...(evWrites[c.event] ?? [])].some((x) => x.startsWith("writes"));
    const active = m.states.find((st) => st.key === c.from)?.row === "active";
    if (onlyCreates && active) {
      const mk = `${evNo[c.event]}@${m.prefix}*`;
      if (!merged.has(mk)) merged.set(mk, { ...c, from: "*" });
      if (c.normal) merged.get(mk).normal = true;
    } else merged.set(k, c);
  }
  cells.clear(); for (const [k, c] of merged) cells.set(k, c);
  for (const [k, c] of cells) w(`| ${k} | ${c.event} | ${c.from === "any" ? "any (creates a new row)" : c.from === "*" ? "an existing row, any values" : stateText(m, c.from)} | ${c.writes.size ? [...c.writes].filter((x) => x !== "(no row to change)" || c.writes.size === 1).join("; ") : "changes nothing in this model"} | ${c.normal ? "no, normal flow" : "**yes**"} |`);
  w();
}
if (A.noWrite.length) { w(`## Events that write nothing`); w(); w(`${A.noWrite.map((n) => n.event).join(", ")}: no state machine. Ask who may use them and about their input.`); w(); }
w(`## Facts the feature checks (D14)`);
w();
w(`Database fields, other than the situations above, that the feature's own code compares. Ask each one alone, then the pairs as one checklist. All combinations only if the developer asks.`);
w();
const regionKeys = new Set(A.regions.filter((r) => r.values.length > 1).map((r) => `${r.table}.${r.field}`));
const writtenModels = new Set(A.regions.map((r) => r.table));
const facts = (A.facts ?? []).filter((x) => ownFiles.has(x.where.split(":")[0]) && !regionKeys.has(x.fact) && writtenModels.has(x.fact.split(".")[0]) && x.fact !== `${x.fact.split(".")[0]}.${A.softDeleteField}`);
facts.forEach((x, i) => { x.id = `F${i + 1}`; w(`- **${x.id}**: \`${x.fact}\``); });
const pairs = [];
for (let i = 0; i < facts.length; i++) for (let j = i + 1; j < facts.length; j++) pairs.push(`${facts[i].id}+${facts[j].id}`);
w();
w(`Pairs (${pairs.length}): ${pairs.join(", ") || "none"}.`);
w();
w(`## Inputs to vary (category "What input")`);
w();
for (const e of A.events) w(`- **${e.name}**: \`${e.input}\` and its fields: missing, 0, wrong type (text, list, object), an id that belongs to someone else`);
w();
w(`## Other doors (other code that writes the same models)`);
w();
for (const d of [...new Map(A.doors.map((d) => [d.where.split(":")[0] + d.table + d.method, d])).values()]) w(`- \`${d.where.split(":")[0]}\`: ${d.table}.${d.method} (${d.fields})`);
w();
w(`## Missing situations`);
w();
w(`The parser only sees what the code tells apart. Ask once per machine: "Is there a situation this can be in that is not in the list?"`);
fs.writeFileSync(path.join(out, `${base}.machine.md`), L.join("\n") + "\n");

// ---------------- oracle-a.md ----------------
const O = []; const o = (s = "") => O.push(s);
const groupText = (g) => {
  let s = g.result === "ok" ? `**works**${[g.to && `→ ${g.to}`, ...g.made.map((x) => `creates ${x}`)].filter(Boolean).map((x) => " " + x).join(",")}` : `**${g.result}** at ${g.at}`;
  if (g.unfollowed) s += ` (possible only because \`${g.unfollowed}\` was not followed)`;
  const needs = g.needs.length ? g.needs.map(condText).join(" and ") : "always";
  // conditions named "X does not throw" are shown in words
  s += `, when: ${needs}`;
  if (g.alternatives?.length) s += `; and one of: ${g.alternatives.slice(0, 4).join(" | ")}${g.alternatives.length > 4 ? " | …" : ""}`;
  const calls = (g.effects ?? []).filter((e) => e.k === "call").map((e) => e.what);
  if (calls.length && g.result === "ok") s += `; side calls: ${[...new Set(calls)].slice(0, 6).join(", ")}`;
  for (const a of (g.after ?? []).filter((a) => a.calls.some((c) => !/logger|console/.test(c))).slice(0, 4)) s += `; after commit: ${a.calls.filter((c) => !/logger|console/.test(c)).slice(0, 3).join(", ")} when ${a.when}${a.failed ? " (then fails: " + a.failed + ")" : ""}`;
  return s;
};
o(`# Oracle A: what the code does (\`${sockRel}\`)`);
o();
o(`**Open this only after the interview.**`);
o();
o(`Computed by the parser: symbolic execution of the real code, with Z3 deciding which paths are possible. "when" lists the conditions an outcome needs on every path that leads to it; "one of" lists the extra conditions of the separate paths. \`NOT C4\` means C4 is false. Nothing here has been confirmed by running the app.`);
o();
for (const m of A.machines) {
  o(`## \`${m.table}\``);
  o();
  o(`| Cell | Arrow | Event | Input shape | From | What the code does |`);
  o(`|---|---|---|---|---|---|`);
  for (const f of m.flat) o(`| ${mergedCell(m, f.event, f.from)} | ${f.id}${m.happy.includes(f.id) ? " (normal)" : ""} | ${f.event} | ${modeText(f.mode)} | ${stateText(m, f.from)} | ${f.groups.map(groupText).join("<br>")} |`);
  o();
}
for (const n of A.noWrite) {
  o(`## ${n.event} (writes nothing)`);
  o();
  for (const g of n.groups) o(`- ${modeText(g.mode)}: ${groupText(g)}`);
  o();
}
o(`## Conditions`);
o();
for (const c of A.conditions) o(`- **${c.id}**: \`${c.k}\` (${c.where})`);
o();
o(`## Other doors`);
o();
for (const d of A.doors) o(`- \`${d.where}\`: ${d.table}.${d.method} (${d.fields})`);
o();
o(`## Limits of this run`);
o();
o(`Not followed or bounded (each line: what, and how often it was met):`);
o();
for (const u of A.unfollowed.slice(0, 80)) o(`- ${u}`);
if (A.unfollowed.length > 80) o(`- … ${A.unfollowed.length - 80} more in the analysis file`);
o();
o(`Assumptions: one socket file at a time; calls followed ${A.engine.depth} levels deep; loops of unknown length run 0 or 1 times; libraries other than Sequelize return unknown values; values of the server set-up (\`this.x\`) are assumed to exist; requests running at the same time are not modelled; what the frontend sends is not known.`);
fs.writeFileSync(path.join(out, `${base}.oracle-a.md`), O.join("\n") + "\n");
console.error(`wrote ${base}.machine.md (${facts.length} facts, ${pairs.length} pairs) and ${base}.oracle-a.md`);
