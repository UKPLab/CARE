"use strict";
/**
 * Finds the places in the backend that write to a table, so that a map cannot forget another file.
 * This is a text search. It knows the ways CARE writes today: models["x"].add(...), models.x.update(...),
 * a variable that holds a model, and a model that changes its own table. Raw SQL is not found.
 */
const fs = require("node:fs");
const path = require("node:path");

const BACKEND = path.join(__dirname, "../../..");
const FOLDERS = ["webserver", "utils", "db/models"];
const VERBS = "(?:add|create|bulkCreate|upsert|update|delete|destroy|increment|decrement|duplicate|copy|save|restore|toggle|close|publish)\\w*";
const MODEL = "models(?:\\[[\"'`](\\w+)[\"'`]\\]|\\.(\\w+)|\\[([^\\]\"'`]+)\\])";
const NOT_A_NAME = new Set(["if", "for", "while", "switch", "catch", "return", "function", "constructor"]);

const blank = (text) => text.replace(/[^\n]/g, " ");
/** Removes comments, but keeps every character position and line number. */
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|\s)\/\/.*$/gm, blank);

function filesIn(folder) {
    return fs.readdirSync(folder, {withFileTypes: true}).flatMap((e) => {
        const full = path.join(folder, e.name);
        if (e.isDirectory()) return e.name === "node_modules" ? [] : filesIn(full);
        return e.name.endsWith(".js") ? [full] : [];
    });
}

/** Name of the function around a position: the nearest definition above with less indentation. */
function functionAt(source, index) {
    const lines = source.slice(0, index).split("\n");
    let indent = lines.at(-1).search(/\S|$/);
    for (let i = lines.length - 2; i >= 0; i--) {
        const own = lines[i].search(/\S/);
        if (own < 0 || own >= indent) continue;
        indent = own;
        const m = lines[i].match(/^\s*(?:static\s+)?(?:async\s+)?(?:function\s+)?(\w+)\s*\(/)
            || lines[i].match(/^\s*(?:module\.)?exports\.(\w+)\s*=/)
            || lines[i].match(/^\s*(?:const\s+)?(\w+)\s*[:=]\s*(?:async\s*)?(?:function\b|\()/);
        if (m && !NOT_A_NAME.has(m[1])) return m[1];
    }
    return "file";
}

/** All writes in one source text: [{table, fn, line}]. Table "*" means: the caller chooses the table. */
function writesIn(source, file) {
    const code = withoutComments(source);
    const constants = Object.fromEntries([...code.matchAll(/const (\w+)\s*=\s*["'`](\w+)["'`]/g)].map((m) => [m[1], m[2]]));
    const found = [];
    const add = (table, index) => found.push({table, fn: functionAt(code, index), line: code.slice(0, index).split("\n").length});
    const tableOf = (a, b, c) => a || b || constants[c?.trim()] || "*";

    for (const m of code.matchAll(new RegExp(`${MODEL}\\s*\\??\\.${VERBS}\\(`, "g"))) add(tableOf(m[1], m[2], m[3]), m.index);
    for (const v of code.matchAll(new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*[\\w.]*${MODEL}\\s*[;\\n]`, "g"))) {
        for (const m of code.matchAll(new RegExp(`\\b${v[1]}\\s*\\.${VERBS}\\(`, "g"))) add(tableOf(v[2], v[3], v[4]), m.index);
    }
    const own = file.match(/^db\/models\/(\w+)\.js$/)?.[1];
    if (own) {
        const className = code.match(/class (\w+) extends MetaModel/)?.[1] || "this";
        for (const m of code.matchAll(new RegExp(`\\b(?:this|${className})\\s*\\.${VERBS}\\(`, "g"))) add(own, m.index);
    }
    return found;
}

/**
 * Places outside the socket file that write to one of the tables: [{key, tables, lines}].
 * A model that changes its own table is left out, because it runs as part of whoever calls it.
 */
function otherWriters(socketFile, tables) {
    const places = new Map();
    for (const full of FOLDERS.flatMap((f) => filesIn(path.join(BACKEND, f)))) {
        const file = path.relative(BACKEND, full).split(path.sep).join("/");
        if (file === socketFile) continue;
        for (const w of writesIn(fs.readFileSync(full, "utf8"), file)) {
            if (w.table !== "*" && !tables.includes(w.table)) continue;
            if (file === `db/models/${w.table}.js`) continue;
            const key = `${file.replace(/^webserver\//, "")}:${w.fn}`;
            const place = places.get(key) ?? {key, tables: new Set(), lines: []};
            place.tables.add(w.table === "*" ? "any table" : w.table);
            place.lines.push(w.line);
            places.set(key, place);
        }
    }
    return [...places.values()].map((p) => ({...p, tables: [...p.tables]})).sort((a, b) => a.key.localeCompare(b.key));
}

/** Tables that the socket file itself writes. */
const ownTables = (socketFile) =>
    [...new Set(writesIn(fs.readFileSync(path.join(BACKEND, socketFile), "utf8"), socketFile).map((w) => w.table))];

module.exports = {otherWriters, ownTables};
