#!/usr/bin/env node
"use strict";
/**
 * Works out the combinations of situations for one event, so that nobody has to do it by hand.
 * Each situation alone is already a row of table.js. This script lists every PAIR of situations
 * (two things unusual at the same time). The developer marks the pairs that need their own rule;
 * all other pairs follow from the single rows.
 *
 *   node tests/integration/table/combinations.js study_session studySessionStart
 *   node tests/integration/table/combinations.js study_session studySessionStart --all   every combination (can be large)
 *
 * Same input, same output.
 */
const {buildTable} = require("./parser.js");

const [socket, event] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const all = process.argv.includes("--all");
if (!socket || !event) {
    console.error("Usage: node tests/integration/table/combinations.js <socket file name> <event> [--all]");
    process.exit(1);
}
const e = buildTable(socket).events.find((x) => x.event === event);
if (!e) {
    console.error(`No event ${event} in ${socket}.js`);
    process.exit(1);
}

const rows = e.rows;
const sets = [];
if (all) {
    for (let mask = 1; mask < 2 ** rows.length; mask++) {
        const pick = rows.filter((_, i) => mask & (1 << i));
        if (pick.length >= 2) sets.push(pick);
    }
    if (rows.length > 16) console.error(`Warning: ${rows.length} situations give ${sets.length} combinations.`);
} else {
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) sets.push([rows[i], rows[j]]);
}

console.log(`# ${socket}.js ${event}: ${all ? "all combinations" : "pairs"} (${sets.length})\n`);
console.log("| combination | situations | should |\n|---|---|---|");
for (const s of sets) console.log(`| ${s.map((r) => r.id.split(".").pop()).join(" + ")} | ${s.map((r) => r.situation.replace(/\|/g, "\\|")).join(" **and** ")} | |`);
