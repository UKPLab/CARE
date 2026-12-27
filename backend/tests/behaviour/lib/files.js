"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {emptyAnswers} = require("./answers.js");
const DIR = path.join(__dirname, "..");

const names = () => fs.readdirSync(path.join(DIR, "maps")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3));
const answersPath = (name) => path.join(DIR, "answers", `${name}.json`);

function loadMap(name) {
    if (!names().includes(name)) throw new Error(`No map "${name}". Maps: ${names().join(", ")}`);
    return require(path.join(DIR, "maps", `${name}.js`));
}

function loadAnswers(name) {
    const file = answersPath(name);
    return {...emptyAnswers(), ...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {})};
}

function writeAnswers(name, answers) {
    fs.mkdirSync(path.dirname(answersPath(name)), {recursive: true});
    fs.writeFileSync(answersPath(name), JSON.stringify(answers, null, 2) + "\n");
}

function saveDiagram(name, text) {
    const file = path.join(DIR, "answers", `${name}.diagram.md`);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, text);
    return path.relative(path.join(DIR, "../../.."), file);
}

module.exports = {names, loadMap, loadAnswers, writeAnswers, saveDiagram};
