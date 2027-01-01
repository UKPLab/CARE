#!/usr/bin/env node
"use strict";
/**
 * Saves the developer's answers as the approved diagram (approved/<table>.json), which CI then checks.
 *
 *   node tests/integration/states/approve.js study_session answers.json --by "Name"
 *
 * answers.json: {"<arrow id>": "allowed" | "should not exist" | "not sure", ...} for EVERY arrow.
 * An arrow answered "should not exist" is saved as a hash only, with no words (CARE is public). It stays
 * an open row for the code owner and does not fail CI. An arrow answered "not sure" must be answered
 * later: it is saved, but the approval says so.
 */
const fs = require("node:fs");
const path = require("node:path");

const [table, answersFile, byFlag, by] = process.argv.slice(2);
if (!table || !answersFile || byFlag !== "--by" || !by) {
    console.error('Usage: approve.js <table> <answers.json> --by "Name"');
    process.exit(1);
}
const d = JSON.parse(fs.readFileSync(path.join(__dirname, "results", `${table}.diagram.json`), "utf8"));
const answers = JSON.parse(fs.readFileSync(answersFile, "utf8"));
const ALLOWED = new Set(["allowed", "should not exist", "not sure"]);

const missing = d.arrows.filter((a) => !answers[a.hash.slice(0, 6)]);
const wrong = Object.entries(answers).filter(([, v]) => !ALLOWED.has(v));
const unknown = Object.keys(answers).filter((id) => !d.arrows.some((a) => a.hash.slice(0, 6) === id));
if (missing.length || wrong.length || unknown.length) {
    if (missing.length) console.error(`No answer for: ${missing.map((a) => a.hash.slice(0, 6)).join(", ")}`);
    if (wrong.length) console.error(`Answers must be: allowed, should not exist, not sure. Wrong: ${wrong.map(([k]) => k).join(", ")}`);
    if (unknown.length) console.error(`Not an arrow of the current diagram: ${unknown.join(", ")}`);
    process.exit(1);
}
const approved = {
    table,
    approvedBy: by,
    columns: d.columns,
    arrows: d.arrows.map((a) => {
        const answer = answers[a.hash.slice(0, 6)];
        return answer === "should not exist" ? {hash: a.hash, answer} : {hash: a.hash, key: a.key, answer};
    }),
    notSure: d.arrows.filter((a) => answers[a.hash.slice(0, 6)] === "not sure").length,
};
fs.mkdirSync(path.join(__dirname, "approved"), {recursive: true});
fs.writeFileSync(path.join(__dirname, "approved", `${table}.json`), `${JSON.stringify(approved, null, 2)}\n`);
console.log(`Saved approved/${table}.json: ${approved.arrows.length} arrows, ${approved.arrows.filter((a) => a.answer === "should not exist").length} should not exist, ${approved.notSure} not sure.`);
