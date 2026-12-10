#!/usr/bin/env node
// Renders the analysis into two files (no LLM):
//   <name>.machine.md   for the interview: situations, state machine with "?" arrows,
//                       conditions, inputs, other doors. No outcomes.
//   <name>.oracle-a.md  what the code does: every arrow's outcomes with the conditions
//                       they need and the source lines.
// Usage: node render.mjs out/<name>.analysis.json

import fs from "node:fs";
import path from "node:path";

const A = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const base = path.basename(process.argv[2]).replace(/\.analysis\.json$/, "");
const out = path.dirname(process.argv[2]);
const C = Object.fromEntries(A.conditions.map((c) => [c.id, c]));

const stateText = (m, key) => {
  if (key === "any") return "any";
  const s = m.states.find((x) => x.key === key);
  if (!s) return key;
  if (s.row !== "active") return `${key} (${s.row === "none" ? "no row" : "deleted"})`;
  return `${key} (${Object.entries(s.fields).map(([k, v]) => `${k} ${v}`).join(", ")})`;
};
const modeText = (mode) => mode.length ? mode.map((x) => x.startsWith("no ") ? `without ${x.slice(3).replace(/^data\./, "")}` : `with ${x.replace(/^data\./, "")}`).join(", ") : "any input";
const condText = (c) => `${c.v ? "" : "NOT "}${c.id}`;
const isRowExists = (k) => / row exists \(/.test(k);
const isInput = (k) => /^data\./.test(k);
const regionFields = new Set(A.regions.filter((r) => r.values.length > 1).map((r) => r.field));
const isRegion = (k) => [...regionFields].some((f) => new RegExp(`\\.${f}\\b`).test(k));
const interviewConds = A.conditions.filter((c) => !isRowExists(c.k) && !isInput(c.k) && !isRegion(c.k) && !/^result of /.test(c.k));
const plumbing = A.conditions.filter((c) => !interviewConds.includes(c));

// ---------------- machine.md (interview) ----------------
const L = [];
const w = (s = "") => L.push(s);
w(`# Parser output: \`${A.file}\``);
w();
w(`Built by the parser on ${new Date().toISOString().slice(0, 10)}, no AI. This file holds the structure only: situations, possible arrows, conditions, inputs. It says nothing about what the code allows.`);
w();
w(`## How it was made`);
w();
w(`- **Events**: read from \`init()\` (every \`createSocket\` call). **Inputs**: every \`data.x\` the handler (and helpers it calls) reads.`);
w(`- **Following calls**: a symbolic interpreter runs each handler. It follows \`this.method\`, \`this.models["t"].m\`, \`sequelize.models.t.m\`, model statics and model hooks (\`beforeCreate\`, \`beforeUpdate\`, \`afterUpdate\`) into other files, 2 levels deep. When it can't decide a condition, it keeps both branches.`);
w(`- **Base methods** (${A.contracts.join(", ")}) are summarised by small contracts. Each contract is checked against a fingerprint of its source: ${A.stale.length ? "**STALE: " + A.stale.join("; ") + "**" : "all match"}.`);
w(`- **Regions (Rule B)**: one per database field the events write. **Situations**: the values the code tells apart (tests against null, 0, or truthiness, in the code that ran or in reads named after the table).`);
w(`- **State machine**: one per written table that has a region with 2 or more situations. States are that table's region combinations, plus "no row" and "deleted" when the table's rows are looked up by the request or created. Arrows: each event from each state.`);
w(`- **Normal flow**: fixed rule, the shortest chain of working arrows from "no row" through a create to a state where every field changed by an update is set. These arrows are marked **normal** and not asked.`);
w();
w(`## Events`);
w();
w(`| Event | Inputs | Writes |`);
w(`|---|---|---|`);
for (const e of A.events) {
  const tabs = A.machines.filter((m) => m.events.includes(e.name)).map((m) => m.table);
  const writes = A.regions.filter((r) => r.writtenBy.includes(e.name)).map((r) => `${r.table}.${r.field}`);
  w(`| ${e.name} | ${e.inputs.map((i) => "`" + i + "`").join(", ") || "none"} | ${writes.length ? writes.join(", ") : "nothing"} |`);
}
w();
w(`## Regions (Rule B)`);
w();
w(`| Region | Situations | Written by |`);
w(`|---|---|---|`);
for (const r of A.regions) w(`| \`${r.table}.${r.field}\` | ${r.values.join(", ")} | ${r.writtenBy.join(", ")} |`);
w();
w(`Regions with one situation are written but never told apart by the code, so they make no states.`);
w();
for (const m of A.machines) {
  w(`## State machine: \`${m.table}\``);
  w();
  w(`States (regions: ${m.regions.join(", ")}):`);
  w();
  for (const s of m.states) w(`- ${stateText(m, s.key)}`);
  w();
  w("```mermaid");
  w("stateDiagram-v2");
  for (const s of m.states) w(`  ${s.key}: ${stateText(m, s.key).replace(/^\w+ /, "").replace(/[()]/g, "")}`);
  for (const f of m.flat) {
    const tag = m.happy.includes(f.id) ? "normal" : "?";
    const from = f.from === "any" ? "[*]" : f.from;
    for (const t of f.writes.length ? f.writes : [""]) {
      const to = t.replace(/^new /, "").split(" or ")[0];
      if (!to || to.startsWith("(")) continue;
      w(`  ${from} --> ${to}: ${f.id} ${f.event.replace("studySession", "")} ${tag}`);
    }
  }
  w("```");
  w();
  w(`| Arrow | Event | Input | From | If it goes through | Ask? |`);
  w(`|---|---|---|---|---|---|`);
  for (const f of m.flat) {
    const to = f.writes.length ? f.writes.map((x) => x.replace(/(SS|ST)\d+/g, (k) => stateText(m, k))).join("; ") : "changes nothing in this table";
    w(`| ${f.id} | ${f.event} | ${modeText(f.mode)} | ${stateText(m, f.from)} | ${to} | ${m.happy.includes(f.id) ? "no, normal flow" : "**yes**"} |`);
  }
  w();
}
const nw = A.noWrite.map((n) => n.event);
if (nw.length) {
  w(`## Events that write nothing`);
  w();
  w(`${nw.join(", ")}: no state machine. Ask about who may use them and about their inputs.`);
  w();
}
w(`## Conditions (facts outside the situations)`);
w();
w(`D14: ask each one alone, then show the pairs as one checklist. All combinations only if the developer asks.`);
w();
for (const c of interviewConds) w(`- **${c.id}**: ${c.k}`);
w();
const pairs = [];
for (let i = 0; i < interviewConds.length; i++) for (let j = i + 1; j < interviewConds.length; j++) pairs.push(`${interviewConds[i].id}+${interviewConds[j].id}`);
w(`Pairs (${pairs.length}): ${pairs.join(", ")}.`);
w();
w(`Also met while running (rows that might be missing, values used inside other steps). Ask once, as one batch: "should any of these be handled specially?"`);
w();
for (const c of plumbing) w(`- ${c.id}: ${c.k}`);
w();
w(`## Inputs to vary (category "What input")`);
w();
for (const e of A.events) if (e.inputs.length) w(`- **${e.name}**: ${e.inputs.map((i) => "`" + i + "`").join(", ")}: missing, 0, wrong type (text, list, object), an id that belongs to someone else`);
w();
w(`## Other doors (other code that writes the same tables)`);
w();
for (const d of A.doors) w(`- \`${d.where}\`: ${d.table}.${d.method} (${d.fields})`);
w();
w(`## Missing situations`);
w();
w(`The parser only sees what the code tells apart. Ask once per machine: "Is there a situation this can be in that is not in the list?"`);
fs.writeFileSync(path.join(out, `${base}.machine.md`), L.join("\n") + "\n");

// ---------------- oracle-a.md (what the code does) ----------------
const O = [];
const o = (s = "") => O.push(s);
const lineRef = (at) => at ? at.replace("webserver/sockets/", "").replace("db/models/", "models/") : "";
const groupText = (m, g) => {
  let s;
  if (g.result === "ok") {
    const tgt = [g.to && `→ ${g.to}`, ...g.made.map((x) => `creates ${x}`)].filter(Boolean).join(", ");
    s = `**works**${tgt ? " " + tgt : ""}`;
    const em = (g.afterRuns ?? []).filter((r) => r.email);
    if (em.length) s += `; email after commit if ${[...new Set(em.flatMap((r) => r.emailWhen.map((set) => set.map(condText).join(" and ") || "always")))].join(", or ")}`;
  } else s = `**${g.result}**${g.why ? ` (${g.why})` : ""} at ${lineRef(g.at)}`;
  const needs = g.needs.length ? g.needs.map(condText).join(" and ") : (g.runs.length > 1 ? "in some cases (see conditions)" : "always");
  return `${s}, when: ${needs}`;
};
o(`# Oracle A: what the code does (\`${A.file}\`)`);
o();
o(`**Open this only after the interview.**`);
o();
o(`Computed by the parser (symbolic interpreter, no AI). "when" lists the conditions an outcome needs; \`NOT C4\` means C4 is false. Nothing here has been confirmed by running CARE.`);
o();
for (const m of A.machines) {
  o(`## \`${m.table}\``);
  o();
  o("```mermaid");
  o("stateDiagram-v2");
  for (const s of m.states) o(`  ${s.key}: ${stateText(m, s.key).replace(/^\w+ /, "").replace(/[()]/g, "")}`);
  for (const f of m.flat) for (const g of f.groups.filter((x) => x.result === "ok")) {
    const from = f.from === "any" ? "[*]" : f.from;
    for (const to of [g.to, ...g.made].filter(Boolean)) o(`  ${from} --> ${to.split(" or ")[0]}: ${f.id} allowed`);
  }
  o("```");
  o();
  o(`| Arrow | Event | Input | From | What the code does |`);
  o(`|---|---|---|---|---|`);
  for (const f of m.flat) o(`| ${f.id}${m.happy.includes(f.id) ? " (normal)" : ""} | ${f.event} | ${modeText(f.mode)} | ${stateText(m, f.from)} | ${f.groups.map((g) => groupText(m, g)).join("<br>")} |`);
  o();
}
for (const n of A.noWrite) {
  o(`## ${n.event} (writes nothing)`);
  o();
  for (const g of n.groups) {
    const eff = g.effects.map((e) => `${e.k}${e.op ? " " + e.op : ""}${e.when ? " if " + e.when.map((set) => set.map(condText).join(" and ")).join(", or ") : ""}`).join("; ");
    o(`- **${g.result}**${g.at ? " at " + lineRef(g.at) : ""}, when: ${g.needs.map(condText).join(" and ") || "always"}. Effects: ${eff || "none"}`);
  }
  o();
}
o(`## Conditions`);
o();
for (const c of A.conditions) o(`- **${c.id}**: ${c.k} (${lineRef(c.where)})`);
o();
o(`## Crash points from inputs`);
o();
for (const c of A.crashes) o(`- ${c.event}: \`${c.read}\` at line ${c.line}, crashes when ${c.when}`);
o();
o(`## Other doors`);
o();
for (const d of A.doors) o(`- \`${d.where}\`: ${d.table}.${d.method} (${d.fields})`);
o();
o(`## Not followed (limits of this run)`);
o();
for (const u of A.unfollowed) o(`- ${u}`);
o();
o(`Assumptions: one socket file; calls followed 2 levels deep; unknown conditions keep both branches; requests running at the same time are not modelled; values from the frontend are not known.`);
fs.writeFileSync(path.join(out, `${base}.oracle-a.md`), O.join("\n") + "\n");
console.error(`wrote ${base}.machine.md (${interviewConds.length} conditions, ${pairs.length} pairs) and ${base}.oracle-a.md`);
