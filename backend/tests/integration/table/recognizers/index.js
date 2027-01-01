"use strict";
/**
 * Loads every recognizer in this folder, in file-name order. The first recognizer that matches a
 * condition names it. Each recognizer is one small file:
 *
 *   module.exports = {
 *       kind: "who" | "input" | "row" | "file" | "outside",   // the column "kind" in the table
 *       examples: [{code, negate, ctx, situation}],             // checked by tests/unit/socketTable.test.js
 *       match(code, negate, ctx) { return "situation in plain words" or null },
 *   };
 *
 * `code` is the single condition as written, `negate` is true when the refusal happens if it is false.
 * `ctx` gives: rowVars (variable -> table), caught (error variables), origins(code) (where the values
 * come from, nearest first), typesOf(table) (field -> type), table (set inside a model file).
 */
const fs = require("node:fs");
const path = require("node:path");

const list = fs.readdirSync(__dirname).filter((f) => /^\d\d-[a-z-]+\.js$/.test(f)).sort()
    .map((f) => ({name: f.slice(0, -3), ...require(path.join(__dirname, f))}));

function first(code, negate, ctx) {
    for (const r of list) {
        const situation = r.match(code, negate, ctx);
        if (situation) return {kind: r.kind, situation, recognizer: r.name};
    }
    return null;
}

/**
 * Names one condition. If no recognizer knows the condition itself, the sources of its values are tried,
 * nearest first: `const isAdmin = await this.isAdmin(); if (!isAdmin)` is named by its source.
 */
function name(code, negate, ctx) {
    const direct = first(code, negate, ctx);
    if (direct) return direct;
    const simple = /^!?\s*[A-Za-z_]\w*$/.test(code.trim()); // only a plain variable takes the meaning of its source
    for (const origin of (ctx.origins ? ctx.origins(code) : []).slice(1)) {
        const found = first(origin.replace(/^await\s+/, ""), simple ? negate : false, ctx);
        if (found) return {...found, situation: simple ? found.situation : `${found.situation}, through ${negate ? "not: " : ""}${code}`, recognizer: `${found.recognizer} (through a variable)`};
    }
    return {kind: "unknown", situation: `${negate ? "not: " : ""}${code}`, recognizer: null};
}

module.exports = {list, name};
