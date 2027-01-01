#!/usr/bin/env node
"use strict";
/**
 * Saves the developer's answers as the approved diagram (approved/<table>.json), which CI then checks.
 *
 *   STATES_KEY=... node tests/integration/states/approve.js study_session answers.json --by "Name"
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
const ALLOWED = new Set(["allowed", "should not exist", "not sure"]);
const byId = new Map(d.arrows.map((a) => [a.id, a]));
const approvedFile = path.join(__dirname, "approved", `${table}.json`);
const prior = fs.existsSync(approvedFile) ? JSON.parse(fs.readFileSync(approvedFile, "utf8")) : null;
const priorAnswers = prior && prior.keyed === d.keyed ? new Map(prior.arrows.map((a) => [a.hash, a.answer])) : new Map();
const wrong = Object.entries(answers).filter(([, v]) => !ALLOWED.has(v)).map(([k]) => k);
const unknown = Object.keys(answers).filter((id) => !byId.has(id));
if (wrong.length || unknown.length) {
    if (wrong.length) console.error(`Answers must be: allowed, should not exist, not sure. Wrong: ${wrong.join(", ")}`);
    if (unknown.length) console.error(`Not an arrow of the current results: ${unknown.join(", ")}`);
    process.exit(1);
}
const approved = {
    table,
    approvedBy: by,
    keyed: d.keyed,
    columns: d.columns,
    arrows: d.arrows.map((a) => ({hash: a.hash, answer: answers[a.id] ?? priorAnswers.get(a.hash) ?? "not sure"})),
};
const unanswered = d.arrows.filter((a) => !answers[a.id] && !priorAnswers.has(a.hash)).length;
fs.mkdirSync(path.join(__dirname, "approved"), {recursive: true});
fs.writeFileSync(approvedFile, `${JSON.stringify(approved, null, 2)}\n`);
const count = (x) => approved.arrows.filter((a) => a.answer === x).length;
console.log(`Saved approved/${table}.json: ${approved.arrows.length} arrows (${count("allowed")} allowed, ${count("should not exist")} should not exist, ${count("not sure")} not sure).`);
if (unanswered) console.log(`${unanswered} arrows had no answer yet and were saved as "not sure".`);
if (!d.keyed) console.log("Made without STATES_KEY: do not commit this file.");
