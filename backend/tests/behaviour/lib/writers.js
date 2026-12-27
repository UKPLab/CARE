"use strict";
/**
 * Finds the places in the backend that write to a table, so that a map cannot forget another file.
 * It finds: models["x"].add(...), models.x.update(...), a variable that holds a model, a model that changes
 * its own table, and a model that is given to another function, such as saveSettings(models["setting"], ...).
 * The list of methods that write is not fixed. It comes from the code of the models (see methodsThatWrite).
 * It does not find raw SQL outside the models, and a loaded row that is changed with row.save() or row.update().
 */
const fs = require("node:fs");
const path = require("node:path");

const BACKEND = path.join(__dirname, "../../..");
const FOLDERS = ["webserver", "utils", "db/models"];
const SEQUELIZE = ["create", "bulkCreate", "upsert", "update", "destroy", "increment", "decrement", "restore", "truncate", "findOrCreate", "findCreateFind"];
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

let methods; // table -> Map(method -> Set of tables that it writes)

/**
 * Every method of every model that writes, also when it writes through another method.
 * MetaModel.add calls create, so "add" writes. A new helper that calls "add" writes too.
 */
function methodsThatWrite() {
    if (methods) return methods;
    const {parse} = require("@babel/parser"); // comes with Jest
    const bodies = []; // {table, name, code}
    const read = (file, table) => {
        const source = withoutComments(fs.readFileSync(file, "utf8"));
        const visit = (node) => {
            if (!node || typeof node !== "object") return;
            if (["ClassMethod", "ClassPrivateMethod"].includes(node.type)) {
                bodies.push({table, name: node.key.name, code: source.slice(node.body.start, node.body.end)});
            }
            Object.values(node).forEach((v) => (Array.isArray(v) ? v.forEach(visit) : v?.type && visit(v)));
        };
        visit(parse(source, {sourceType: "script"}).program);
    };
    const folder = path.join(BACKEND, "db/models");
    const tables = fs.readdirSync(folder).filter((f) => f.endsWith(".js") && f !== "index.js").map((f) => f.slice(0, -3));
    tables.forEach((t) => read(path.join(folder, `${t}.js`), t));
    read(path.join(BACKEND, "db/MetaModel.js"), null); // null: inherited by every table
    methods = new Map([null, ...tables].map((t) => [t, new Map(SEQUELIZE.map((m) => [m, new Set(t ? [t] : ["self"])]))]));
    for (let grew = true; grew;) {
        grew = false;
        for (const {table, name, code} of bodies) {
            const own = methods.get(table);
            const writes = own.get(name) ?? new Set();
            const size = writes.size;
            const add = (t, method) => (methods.get(t)?.get(method) ?? inherited(t, method))?.forEach((x) => writes.add(x === "self" ? t ?? "self" : x));
            for (const m of code.matchAll(/\b(?:this|super|[A-Z]\w*)\s*\.(\w+)\(/g)) add(table, m[1]);
            for (const m of code.matchAll(new RegExp(`${MODEL}\\s*\\??\\.(\\w+)\\(`, "g"))) if (m[1] || m[2]) add(m[1] || m[2], m[4]);
            if (/\b(?!hash|hmac)\w+\.(?:destroy|save|update)\(/.test(code.replace(/\b(?:this|super)\./g, "."))) writes.add(table ?? "self"); // a loaded row
            if (table && /\.query\(\s*[`"'\w]/.test(code) && /\b(INSERT INTO|UPDATE\s+"?\w+"?\s+SET|DELETE FROM)\b/i.test(code)) writes.add(table);
            if (writes.size > size) { own.set(name, writes); grew = true; }
        }
    }
    return methods;
}

/** What an inherited method of MetaModel writes when table t calls it. */
const inherited = (t, method) => {
    const found = methods.get(null).get(method);
    return found && t ? new Set([...found].map((x) => (x === "self" ? t : x))) : found;
};

/** Tables that models[table].method(...) writes. An unknown table ("*") writes any table. */
function tablesWritten(table, method) {
    const all = methodsThatWrite();
    if (table === "*") return [...all.values()].some((m) => m.has(method)) ? ["*"] : [];
    return [...(all.get(table)?.get(method) ?? inherited(table, method) ?? [])];
}

/**
 * All writes in one source text: [{table, through, fn, line}]. Table "*" means: the caller chooses the table.
 * "through" means: a method of another model writes this table, for example a copied session copies its comments.
 */
function writesIn(source, file) {
    const code = withoutComments(source);
    const constants = Object.fromEntries([...code.matchAll(/const (\w+)\s*=\s*["'`](\w+)["'`]/g)].map((m) => [m[1], m[2]]));
    const found = [];
    const add = (tables, index, named) => tables.forEach((table) =>
        found.push({table, through: table !== named, fn: functionAt(code, index), line: code.slice(0, index).split("\n").length}));
    const tableOf = (a, b, c) => a || b || constants[c?.trim()] || "*";
    // f(models.x, ...): the other function can write. Not "if (models.x)" and not the links between models.
    const given = (index) => {
        const text = code.slice(Math.max(0, index - 80), index);
        return /[(,]\s*(?:\w+\.)*$/.test(text) && !/\b(?:if|while|return|belongsTo|belongsToMany|hasMany|hasOne|isArray|Boolean)\s*\(\s*(?:\w+\.)*$/.test(text);
    };

    for (const m of code.matchAll(new RegExp(`${MODEL}\\s*(?:\\??\\.(\\w+)\\(|(?=[,)]))`, "g"))) {
        const table = tableOf(m[1], m[2], m[3]);
        if (m[4]) add(tablesWritten(table, m[4]), m.index, table);
        else if (table !== "*" && given(m.index)) add([table], m.index, table);
    }
    for (const v of code.matchAll(new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*[\\w.]*${MODEL}\\s*[;\\n]`, "g"))) {
        const table = tableOf(v[2], v[3], v[4]);
        for (const m of code.matchAll(new RegExp(`\\b${v[1]}\\s*\\.(\\w+)\\(`, "g"))) add(tablesWritten(table, m[1]), m.index, table);
        for (const m of code.matchAll(new RegExp(`[(,]\\s*(?=${v[1]}\\s*[,)])`, "g"))) if (table !== "*") add([table], m.index + m[0].length, table);
    }
    const own = file.match(/^db\/models\/(\w+)\.js$/)?.[1];
    if (own) {
        const className = code.match(/class (\w+) extends MetaModel/)?.[1] || "this";
        for (const m of code.matchAll(new RegExp(`\\b(?:this|${className})\\s*\\.(\\w+)\\(`, "g"))) add(tablesWritten(own, m[1]), m.index, own);
    }
    return found;
}

/**
 * Places outside the socket file that write to one of the tables: [{key, tables, lines}].
 * A model that changes its own table is left out, because it runs as part of whoever calls it.
 * "Any table" is a writer too: the message chooses the table.
 */
function otherWriters(socketFile, tables) {
    const places = new Map();
    for (const full of FOLDERS.flatMap((f) => filesIn(path.join(BACKEND, f)))) {
        const file = path.relative(BACKEND, full).split(path.sep).join("/");
        if (file === socketFile) continue;
        for (const w of writesIn(fs.readFileSync(full, "utf8"), file)) {
            if (w.table !== "*" && !tables.includes(w.table)) continue;
            if (file === `db/models/${w.table}.js`) continue;
            if (w.through && file.startsWith("db/models/")) continue; // the place that calls this model is in the list
            const key = `${file.replace(/^webserver\//, "")}:${w.fn}`;
            const place = places.get(key) ?? {key, tables: new Set(), lines: []};
            place.tables.add(w.table === "*" ? "any table" : w.table);
            place.lines.push(w.line);
            places.set(key, place);
        }
    }
    return [...places.values()].map((p) => ({...p, tables: [...p.tables]})).sort((a, b) => a.key.localeCompare(b.key));
}

/** Tables that the socket file itself writes: with their own model, or (through) inside a method of another model. */
function ownTables(socketFile, {through = false} = {}) {
    const all = writesIn(fs.readFileSync(path.join(BACKEND, socketFile), "utf8"), socketFile);
    const direct = new Set(all.filter((w) => !w.through).map((w) => w.table));
    return through ? [...new Set(all.map((w) => w.table))].filter((t) => !direct.has(t)) : [...direct];
}

module.exports = {otherWriters, ownTables, methodsThatWrite, withoutComments, functionAt};
