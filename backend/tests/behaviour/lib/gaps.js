"use strict";
/** What can be checked without a run. Database fields that the code names, but that no situation in the map changes. A gap can be a missing situation. */
const fs = require("node:fs");
const path = require("node:path");
const {otherWriters, ownTables} = require("./writers.js");

const BACKEND = path.join(__dirname, "../../..");
const SOCKETS = path.join(BACKEND, "webserver/sockets");
const NOISE = /^(id|hash|name|description|createdAt|updatedAt|deletedAt)$|Id$/; // identifiers and texts

function fieldGaps(map, models) {
    const known = new Set();
    for (const action of Object.values(map.actions)) {
        const collect = (v) => {
            if (!v || typeof v !== "object" || v instanceof Date) return;
            for (const [key, inner] of Object.entries(v)) { known.add(key); collect(inner); }
        };
        Object.values(action.factors).forEach(collect);
    }
    const files = [map.file, ...map.tables.map((t) => `db/models/${t}.js`)];
    const code = files.map((f) => fs.readFileSync(path.join(BACKEND, f), "utf8")).join("\n");
    return map.tables.flatMap((t) => Object.keys(models[t].getAttributes())
        .filter((f) => !NOISE.test(f) && !known.has(f) && new RegExp(`\\.${f}\\b`).test(code))
        .map((f) => `${t}.${f}`));
}

/** Names of the socket events that a file registers with createSocket. */
const events = (source) => [...source.matchAll(/createSocket\(\s*["'`](\w+)["'`]/g)].map((m) => m[1]);

/** Other places that write to the tables of the map, but have no action ("via") and no reason in "skip". */
function writerGaps(map) {
    const via = new Set(Object.values(map.actions).flatMap((a) => a.via ?? []));
    const writers = otherWriters(map.file, map.tables).map((w) => w.key);
    return {
        missing: writers.filter((w) => !via.has(w) && !map.skip?.[w]),
        // A name that no longer exists means that the code moved and the map is old.
        outdated: [...via, ...Object.keys(map.skip ?? {})].filter((w) => w.includes(":") && !writers.includes(w)),
        tables: ownTables(map.file).filter((t) => t !== "*" && !map.tables.includes(t)),
    };
}

/**
 * The table "actions x situations". A cell is empty when one action knows a situation and another does not.
 * Example: "Start" is tried when the study has not begun, but "Copy" is not.
 */
function situationTable(map) {
    const columns = new Map(); // factor -> Set of values
    for (const action of Object.values(map.actions)) {
        for (const [factor, values] of Object.entries(action.factors)) {
            const set = columns.get(factor) ?? columns.set(factor, new Set()).get(factor);
            Object.keys(values).forEach((v) => set.add(v));
        }
    }
    const missing = []; // the action has this factor, but not all of its values: needs a situation or a reason
    const rows = Object.entries(map.actions).map(([id, action]) => {
        const cells = [...columns].map(([factor, all]) => {
            const own = action.factors[factor];
            if (!own) return "–";
            const absent = [...all].filter((v) => !(v in own));
            absent.forEach((v) => missing.push(`${id}/${factor}=${v}`));
            return absent.length ? `not: ${absent.join(", ")}` : "✓";
        });
        return [id, ...cells];
    });
    return {header: ["action", ...columns.keys()], rows, missing};
}

/** Stops with a list of everything that the map forgot. */
function checkMap(map) {
    const w = writerGaps(map);
    const problems = [
        ...(typeof map.stateOf === "function" ? [] : ["add stateOf(row): the name of the state of a row in the first table, for the diagram"]),
        ...w.tables.map((t) => `table ${t}: ${map.file} writes it, so add it to "tables"`),
        ...w.missing.map((k) => `${k} writes to the same table: add an action with "via", or a reason in "skip"`),
        ...w.outdated.map((k) => `${k} is in the map, but the code does not write there any more`),
    ];
    if (problems.length) throw new Error(`The map ${map.name} is not complete:\n  ${problems.join("\n  ")}`);
}

module.exports = {fieldGaps, situationTable, checkMap, events, SOCKETS};
