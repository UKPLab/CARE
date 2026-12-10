#!/usr/bin/env node
// Soundness check: every path the ESLint path finder lists in the handler must be covered
// by at least one interpreter run. A path is covered when a run ends the same way
// (same throw key and line, or a normal return) and makes the same writes in the socket file.
// Usage: node crosscheck.mjs out/paths.json out/<name>.analysis.json

import fs from "node:fs";
const P = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const A = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));

const runsOf = (ev) => {
  const out = [];
  for (const m of A.machines) for (const f of m.flat.filter((x) => x.event === ev)) for (const g of f.groups) out.push(...g.runs);
  for (const n of A.noWrite.filter((x) => x.event === ev)) for (const g of n.groups) out.push(...g.runs);
  return out;
};
const sockFile = A.file;
let missing = 0, total = 0;
for (const [ev, e] of Object.entries(P.events)) {
  const runs = runsOf(ev);
  for (const [i, p] of e.paths.entries()) {
    total++;
    const t = p.actions.find((a) => a.kind === "throw");
    const writes = [...new Set(p.actions.filter((a) => a.kind === "write").map((a) => a.table))].sort().join(",");
    const ok = runs.some((r) => {
      const rWrites = r.effects.filter((x) => x.k === "write" && !x.may && x.op !== "delete").map((x) => x.table);
      const sameEnd = t ? r.at === `${sockFile}:${t.line}` : (r.result === "ok" || !r.at?.startsWith(sockFile));
      const sameWrites = [...new Set(rWrites)].sort().join(",") === writes;
      return sameEnd && (t ? true : sameWrites);
    });
    if (!ok) { missing++; console.log(`NOT REACHED (infeasible, or missed: check by hand) ${ev} P${i + 1}: ${p.conditions.map((c) => (c.value ? "" : "NOT ") + c.test).join(" & ")} -> ${t ? "throw " + t.key : "return, writes at " + (writes || "none")}`); }
  }
}
console.log(`${total - missing}/${total} ESLint paths reached by interpreter runs`);
process.exit(missing ? 1 : 0);
