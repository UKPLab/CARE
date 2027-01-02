#!/usr/bin/env node
"use strict";
/**
 * Shows the state diagram that the explorer made (run `make test-states` first).
 *
 *   node tests/integration/states/diagram.js study_session          -> prints results/study_session.md
 *   node tests/integration/states/diagram.js study_session --json   -> the arrows as JSON, for agents
 */
const fs = require("node:fs");
const path = require("node:path");

const [table, flag] = process.argv.slice(2);
if (!table) { console.error("Usage: diagram.js <table> [--json]"); process.exit(1); }
const file = path.join(__dirname, "results", `${table}.diagram.json`);
if (!fs.existsSync(file)) { console.error(`No results for ${table}. Run: make test-states`); process.exit(1); }
const d = JSON.parse(fs.readFileSync(file, "utf8"));

if (flag === "--json") {
    console.log(JSON.stringify({
        table,
        about: "Each arrow is something CARE does today, found by running it. For each arrow ask the developer: "
            + "Allowed, Should not exist, or Not sure. Do not say which is right. Show results/" + table + ".md first.",
        columns: d.columns,
        // The same ids as in results/<table>.md: approve.js takes them.
        arrows: d.arrows.map((a) => ({id: a.id, from: a.from, to: a.to, event: a.event, what: a.kind, who: a.who})),
        explorerCrashes: d.explorerCrashes.length,
        refusedButChanged: d.arrows.filter((a) => a.kind.startsWith("REFUSED BUT")).length,
    }, null, 2));
} else {
    console.log(fs.readFileSync(path.join(__dirname, "results", `${table}.md`), "utf8"));
}
