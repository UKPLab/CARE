"use strict";
/** Database fields that the code names, but that no situation in the map changes. A gap can be a missing situation. */
const fs = require("node:fs");
const path = require("node:path");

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

module.exports = {fieldGaps, eventGaps, events, SOCKETS};
