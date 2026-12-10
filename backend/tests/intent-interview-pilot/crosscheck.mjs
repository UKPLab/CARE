#!/usr/bin/env node
// Soundness check: every path the ESLint code path analysis finds in a handler must be
// reached by the symbolic execution. A path that is not reached is run again with its
// decisions forced; if Z3 finds no state and input for it, it is proven impossible
// (dead code) under the stated assumptions, otherwise it is reported as missed.
// Usage: node crosscheck.mjs <config.json> out/paths.json out/<name>.analysis.json
import fs from "node:fs";
import path from "node:path";
import { setup } from "./engine/values.mjs";
import { Engine } from "./engine/symex.mjs";
const [cfgFile, pathsFile, anaFile] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
const P = JSON.parse(fs.readFileSync(pathsFile, "utf8"));
const A = JSON.parse(fs.readFileSync(anaFile, "utf8"));
await setup();
const here = path.dirname(path.resolve(cfgFile));
const eng = new Engine({ backend: path.resolve(here, cfg.backend), registry: JSON.parse(fs.readFileSync(path.resolve(here, cfg.registryDump))), callgraph: JSON.parse(fs.readFileSync(path.resolve(here, cfg.callgraph))), config: cfg });
const groupsOf = (ev) => [...A.machines.flatMap((m) => m.flat.filter((f) => f.event === ev).flatMap((f) => f.groups)), ...A.noWrite.filter((n) => n.event === ev).flatMap((n) => n.groups)];
let reached = 0, impossible = 0, missed = 0, total = 0;
const f = eng.file(A.file);
for (const [ev, e] of Object.entries(P.events)) {
  const gs = groupsOf(ev);
  const evInfo = A.events.find((x) => x.name === ev);
  for (const [i, p] of e.paths.entries()) {
    total++;
    const t = p.actions.find((a) => a.kind === "throw");
    const hit = t ? gs.some((g) => g.at === `${A.file}:${t.line}`) : gs.some((g) => g.result === "ok");
    if (hit) { reached++; continue; }
    // run again with this path's decisions forced (state and input left open)
    eng.forced = new Map(p.conditions.map((c) => [`${A.file}:${c.line}`, c.value]));
    const h = eng.methodOfClassInFile(f, e.handler);
    const runs = await eng.runHandler(A.file, h.node, null, evInfo?.input ?? "input", true);
    const ok = runs.some((r) => t ? r.thr?.where === `${A.file}:${t.line}` : !r.thr);
    const desc = `${ev} P${i + 1}: ${p.conditions.map((c) => (c.value ? "" : "NOT ") + c.test).join(" & ")} -> ${t ? "throw " + t.key + " (line " + t.line + ")" : "normal return"}`;
    if (ok) { missed++; console.log(`NOT REACHED in any situation run; the forced run with open state finds it possible (may be an over-approximation from joined paths: check by hand): ${desc}`); }
    else { impossible++; console.log(`NOT REACHABLE under the stated bounds (Z3 finds no state or input; calls cut by the depth limit not included): ${desc}`); }
  }
}
eng.forced = null;
console.log(`${total} ESLint paths: ${reached} reached in the situation runs, ${impossible} not reachable under the stated bounds, ${missed} not reached but not proven impossible. Assumption: database errors are not modelled (a library call that fails is not followed).`);
process.exit(0);
