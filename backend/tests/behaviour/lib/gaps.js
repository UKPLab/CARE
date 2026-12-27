"use strict";
/** Database fields that the code names, but that no situation in the map changes. A gap can be a missing situation. */
const fs = require("node:fs");
const path = require("node:path");
const {otherWriters, ownTables} = require("./writers.js");

const BACKEND = path.join(__dirname, "../../..");
const SOCKETS = path.join(BACKEND, "webserver/sockets");
const NOISE = /^(id|hash|name|description|createdAt|updatedAt|deletedAt)$|Id$/; // identifiers and texts

function fieldGaps(map, models) {
    const known = new Set();
    for (const action of Object.values(map.actions)) {
        for (const values of Object.values(action.factors)) {
            for (const v of Object.values(values)) if (v && typeof v === "object") Object.keys(v).forEach((k) => known.add(k));
        }
    }
    const files = [map.file, ...map.tables.map((t) => `db/models/${t}.js`)];
    const code = files.map((f) => fs.readFileSync(path.join(BACKEND, f), "utf8")).join("\n");
    return map.tables.flatMap((t) => Object.keys(models[t].getAttributes())
        .filter((f) => !NOISE.test(f) && !known.has(f) && new RegExp(`\\.${f}\\b`).test(code))
        .map((f) => `${t}.${f}`));
}

/** Names of the socket events that a file registers with createSocket. */
const events = (source) => [...source.matchAll(/createSocket\(\s*["'`](\w+)["'`]/g)].map((m) => m[1]);

/** Events of the socket file that no action uses and that the map does not skip with a reason. */
function eventGaps(map) {
    const mapSource = fs.readFileSync(path.join(__dirname, "../maps", `${map.name}.js`), "utf8");
    return events(fs.readFileSync(path.join(BACKEND, map.file), "utf8"))
        .filter((e) => !map.skip?.[e] && !new RegExp(`["']${e}["']`).test(mapSource));
}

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

/** Stops with a list of everything that the map forgot. */
function checkMap(map) {
    const w = writerGaps(map);
    const problems = [
        ...eventGaps(map).map((e) => `event ${e}: add an action, or a reason in "skip"`),
        ...w.tables.map((t) => `table ${t}: ${map.file} writes it, so add it to "tables" and to the snapshot`),
        ...w.missing.map((k) => `${k} writes to the same table: add an action with "via", or a reason in "skip"`),
        ...w.outdated.map((k) => `${k} is in the map, but the code does not write there any more`),
    ];
    if (problems.length) throw new Error(`The map ${map.name} is not complete:\n  ${problems.join("\n  ")}`);
}

module.exports = {fieldGaps, checkMap, events, SOCKETS};
