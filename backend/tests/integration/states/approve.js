#!/usr/bin/env node
"use strict";
/**
 * Saves the developer's answers as the approved diagram (approved/<table>.json), which CI then checks.
 *
 *   STATES_KEY=... node tests/integration/states/approve.js study_session answers.json --by "Name" [--accept-refusals <event>]...
 *
 * answers.json: {"<arrow id>": "allowed" | "should not exist" | "not sure", ...} for the arrows the
 * developer answered (ids as in results/<table>.md), for example only those of one event. Answers already
 * in approved/<table>.json are kept for arrows that still exist. Every other arrow is saved as "not sure":
 * an open row that does not fail CI, and the script says how many. The file keeps only ids (HMAC with STATES_KEY) and
 * answers, no words: CARE is public. Without STATES_KEY the ids can be recomputed by anyone, so the script
 * refuses to save unless --local is given (then the file is for local use and must not be committed).
 */
const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const [table, answersFile] = args;
const by = args[args.indexOf("--by") + 1];
const local = args.includes("--local");
if (!table || !answersFile || !args.includes("--by") || !by) {
    console.error('Usage: approve.js <table> <answers.json> --by "Name" [--local]');
    process.exit(1);
}
if (!process.env.STATES_KEY && !local) {
    console.error("STATES_KEY is not set. Ask the maintainer for it, or use --local for a file that is never committed.");
    process.exit(1);
}
const d = JSON.parse(fs.readFileSync(path.join(__dirname, "results", `${table}.diagram.json`), "utf8"));
if (d.keyed !== Boolean(process.env.STATES_KEY)) {
    console.error("The results were made with a different STATES_KEY setting. Run make test-states again with the same setting.");
    process.exit(1);
}
const answers = JSON.parse(fs.readFileSync(answersFile, "utf8"));
const approvedFile = path.join(__dirname, "approved", `${table}.json`);
const prior = fs.existsSync(approvedFile) ? JSON.parse(fs.readFileSync(approvedFile, "utf8")) : null;
// --accept-refusals <event>: save that event's refusals as they are now (after checking them in the report).
const acceptRefusals = args.flatMap((a, i) => (a === "--accept-refusals" ? [args[i + 1]] : []));
const {errors, approved, unanswered} = require("./lib/approval.js").merge({...d, table}, answers, prior, by, acceptRefusals);
if (errors) {
    errors.forEach((e) => console.error(e));
    process.exit(1);
}
fs.mkdirSync(path.join(__dirname, "approved"), {recursive: true});
fs.writeFileSync(approvedFile, `${JSON.stringify(approved, null, 2)}\n`);
const count = (x) => approved.arrows.filter((a) => a.answer === x).length;
console.log(`Saved approved/${table}.json: ${approved.refusals.length} refusals as they are, ${approved.arrows.length} arrows (${count("allowed")} allowed, ${count("should not exist")} should not exist, ${count("not sure")} not sure).`);
if (unanswered) console.log(`${unanswered} arrows had no answer yet and were saved as "not sure".`);
if (!d.keyed) console.log("Made without STATES_KEY: do not commit this file.");
