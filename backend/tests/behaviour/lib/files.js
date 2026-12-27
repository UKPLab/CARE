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

module.exports = {names, loadMap, loadAnswers, saveAnswers};
