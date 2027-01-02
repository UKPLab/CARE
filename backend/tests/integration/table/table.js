#!/usr/bin/env node
"use strict";
/**
 * Prints the table of a socket file: one row per situation in which the code refuses.
 * The "should" column is empty: the developer fills it in.
 *
 *   node tests/integration/table/table.js study_session                  all events
 *   node tests/integration/table/table.js study_session studySessionFinish   one event
 *   node tests/integration/table/table.js study_session studySessionFinish --json   for agents
 *   node tests/integration/table/table.js --unknown                      conditions no recognizer names, all files
 *   node tests/integration/table/table.js --update-snapshots             save the output of all files (see README.md)
 */
const fs = require("node:fs");
const path = require("node:path");
const {buildTable, socketNames} = require("./parser.js");
const {sentence} = require("./say.js");

const SNAPSHOTS = path.join(__dirname, "snapshots");
const args = process.argv.slice(2);

function markdown(table, onlyEvent) {
    const out = [`# ${table.file}`, ""];
    for (const e of table.events.filter((x) => !onlyEvent || x.event === onlyEvent)) {
        out.push(`## ${e.event}`, "", `Message fields: ${e.inputs.join(", ") || "none"}`, "");
        out.push("| id | kind | situation | should | where |", "|---|---|---|---|---|");
        out.push(`| ${e.event}.0 | normal | ${sentence({kind: "normal"})} | | |`);
        for (const r of e.rows) out.push(`| ${r.id} | ${r.kind} | ${sentence(r).replace(/\|/g, "\\|")} | | ${r.source} |`);
        out.push("");
    }
    if (table.unknown.length) {
        out.push("## Not named yet (add a recognizer, see README.md)", "");
        for (const u of table.unknown) out.push(`- ${u.event}: \`${u.code}\` (${u.source})`);
    }
    return out.join("\n");
}

if (args.includes("--update-snapshots")) {
    fs.mkdirSync(SNAPSHOTS, {recursive: true});
    for (const name of socketNames()) fs.writeFileSync(path.join(SNAPSHOTS, `${name}.json`), JSON.stringify(buildTable(name), null, 2) + "\n");
    console.log(`Saved ${socketNames().length} snapshots. Check the changes with: git diff -- ${path.relative(process.cwd(), SNAPSHOTS)}`);
} else if (args.includes("--unknown")) {
    for (const name of socketNames()) for (const u of buildTable(name).unknown) console.log(`${name}.js  ${u.event}: ${u.code}  (${u.source})`);
} else if (args[0] && args.includes("--json")) {
    const [name, onlyEvent] = args.filter((a) => !a.startsWith("--"));
    const table = buildTable(name);
    console.log(JSON.stringify({
        about: "One object per situation in which the code refuses. `sentence` is the row in plain words, made by "
            + "fixed rules (say.js): show it as it is. Only where it still holds code, reword that part, add nothing, "
            + "keep the id, and do not say what should happen.",
        file: table.file,
        events: table.events.filter((e) => !onlyEvent || e.event === onlyEvent).map((e) => ({
            event: e.event, inputs: e.inputs,
            rows: [{id: `${e.event}.0`, kind: "normal", sentence: sentence({kind: "normal"}), parts: [{kind: "normal", situation: "none of the other situations"}]},
                ...e.rows.map((r) => ({id: r.id, kind: r.kind, sentence: sentence(r), source: r.source, parts: r.parts}))],
        })),
        unknown: table.unknown,
    }, null, 2));
} else if (args[0]) {
    console.log(markdown(buildTable(args[0]), args[1]));
} else {
    console.error("Usage: node tests/integration/table/table.js <socket file name> [event]");
    process.exit(1);
}
