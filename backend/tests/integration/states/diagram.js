#!/usr/bin/env node
"use strict";
/**
 * Draws the state diagram of a table from the explorer's results (results/<table>.json), as Mermaid,
 * and lists one question per arrow for the developer.
 *
 *   node tests/integration/states/diagram.js study_session            -> writes results/study_session.md
 *   node tests/integration/states/diagram.js study_session --json     -> prints the arrows as JSON for agents
 *
 * Same input, same output.
 */
const fs = require("node:fs");
const path = require("node:path");

const [table, flag] = process.argv.slice(2);
if (!table) { console.error("Usage: diagram.js <table> [--json]"); process.exit(1); }
const file = path.join(__dirname, "results", `${table}.json`);
if (!fs.existsSync(file)) { console.error(`No results for ${table}. Run: make test-integration`); process.exit(1); }
const result = JSON.parse(fs.readFileSync(file, "utf8"));

// One arrow per from, to, event and changed columns. The people who can do it are listed together.
const arrows = new Map();
for (const o of result.observations) {
    if (o.reply !== "success") continue;
    const moves = o.from !== o.to;
    const rewrites = !moves && o.changed.some((c) => result.stateColumns.some((s) => s.column === c));
    for (const to of [...(moves || rewrites ? [o.to] : []), ...o.newRows.map((r) => `new row: ${r}`)]) {
        const key = `${o.from}|${to}|${o.event}|${to === o.to ? o.changed.join(",") : ""}`;
        if (!arrows.has(key)) arrows.set(key, {from: o.from, to, event: o.event, who: [], changed: to === o.to ? o.changed : []});
        arrows.get(key).who.push(o.who);
    }
}
const list = [...arrows.values()].map((a) => ({...a, who: [...new Set(a.who)].sort()}))
    .sort((a, b) => `${a.from}|${a.event}|${a.to}`.localeCompare(`${b.from}|${b.event}|${b.to}`));
list.forEach((a, i) => { a.id = `S${i + 1}`; });

const ids = new Map();
const node = (name) => { if (!ids.has(name)) ids.set(name, `s${ids.size}`); return ids.get(name); };
const lines = ["stateDiagram-v2"];
for (const a of list) {
    const from = a.from === "no row yet" ? "[*]" : node(a.from);
    const to = a.to.startsWith("new row: ") ? node(a.to.slice(9)) : node(a.to);
    const same = a.from === a.to;
    lines.push(`    ${from} --> ${to} : ${a.id} ${a.event}${same ? " (rewrites " + a.changed.filter((c) => result.stateColumns.some((s) => s.column === c)).join(", ") + ")" : ""}${a.to.startsWith("new row: ") ? " (makes another row)" : ""}`);
}
for (const [name, id] of ids) lines.splice(1, 0, `    ${id} : ${name}`);

if (flag === "--json") {
    console.log(JSON.stringify({
        table,
        about: "Each arrow is something CARE does today, found by running it. Ask the developer for each arrow: "
            + "Allowed, Should not exist, or Not sure. Do not say which is right.",
        arrows: list.map((a) => ({id: a.id, from: a.from, to: a.to, event: a.event, who: a.who})),
        notRun: result.notRun,
    }, null, 2));
} else {
    const md = [
        `# States of ${table}`,
        "",
        "What CARE does today, found by running it. Not what it should do.",
        "",
        `State columns: ${result.stateColumns.map((s) => s.column).join(", ")}.`,
        "",
        "```mermaid", ...lines, "```",
        "",
        "| id | from | to | event | who |",
        "|---|---|---|---|---|",
        ...list.map((a) => `| ${a.id} | ${a.from} | ${a.to} | ${a.event} | ${a.who.join(", ")} |`),
        "",
        "Not run (the scene has no row for their inputs):",
        ...result.notRun.map((s) => `- ${s.event}: ${s.reason}`),
        "",
    ].join("\n");
    fs.writeFileSync(path.join(__dirname, "results", `${table}.md`), md);
    console.log(md);
}
