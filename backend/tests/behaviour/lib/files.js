"use strict";
const fs = require("node:fs");
const path = require("node:path");
const DIR = path.join(__dirname, "..");

const names = () => fs.readdirSync(path.join(DIR, "maps")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3));
const answersPath = (name) => path.join(DIR, "answers", `${name}.json`);

function loadMap(name) {
    if (!names().includes(name)) throw new Error(`No map "${name}". Maps: ${names().join(", ")}`);
    return require(path.join(DIR, "maps", `${name}.js`));
}

function loadAnswers(name) {
    return fs.existsSync(answersPath(name)) ? JSON.parse(fs.readFileSync(answersPath(name), "utf8")) : {};
}

function saveAnswers(name, answers) {
    fs.mkdirSync(path.dirname(answersPath(name)), {recursive: true});
    fs.writeFileSync(answersPath(name), JSON.stringify(answers, null, 2) + "\n");
}

/** An answer counts only for the wording that the person read. After a new wording it must be asked or kept again. */
const isReworded = (q, answer) => Boolean(answer?.question) && answer.question !== q.text;

/** The answers without those whose question has a new wording. */
function currentAnswers(map, answers) {
    const questions = map.batches.flatMap((b) => b.questions);
    return Object.fromEntries(questions.filter((q) => answers[q.id] && !isReworded(q, answers[q.id])).map((q) => [q.id, answers[q.id]]));
}

module.exports = {names, loadMap, loadAnswers, saveAnswers, isReworded, currentAnswers};
