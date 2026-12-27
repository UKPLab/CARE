"use strict";
/**
 * All checks for situations and combinations that a map forgot. Each finding needs a situation in the map,
 * or a reason in "notTried" (for an event: in "skip"). Findings and reasons use the same text, so the script
 * can compare them. "action/factor=a,b" answers the values a and b. There is no "*", because it
 * would also answer a value that somebody adds later.
 */
const fs = require("node:fs");
const path = require("node:path");
const {fieldGaps, situationTable, events} = require("./gaps.js");
const {watchConditions, takeCalls, neverTogether} = require("./conditions.js");
const {startCoverage, stopCoverage} = require("./coverage.js");
const {ownTables} = require("./writers.js");
const {isShared} = require("./shared-reasons.js");

/** Functions that sort, search, and page tables. They fill the last list with noise. */
const TABLE_PAGE = /^\w*(QueryTable|IdentitySql|CompanionBroadcasts)\w*: /;

const BACKEND = path.join(__dirname, "../../..");

/** Must run before CARE is loaded. */
function startWatching() {
    watchConditions();
    startCoverage();
}

/** Other places of a map: [{action, key: "sockets/app.js:updateData", file, fn}] */
const otherWays = (map) => Object.entries(map.actions).flatMap(([action, a]) => (a.via ?? []).map((key) => {
    const [file, fn] = key.split(":");
    return {action, key, fn, file: file.startsWith("db/") || file.startsWith("utils/") ? file : `webserver/${file}`};
}));

/** Code and conditions of one file that never ran or never met. "only" limits it to one function. */
function gapsIn(file, unreached, conditions, only) {
    const inside = (key) => !only || key.startsWith(`${only}: `);
    const blocks = unreached(file).filter((b) => inside(b.key));
    return {
        blocks: blocks.map((b) => b.key),
        // A condition is left out when its answer only means that a block never ran, which is already in the list.
        conditions: conditions.filter((c) => c.file === file && inside(c.key)
            && !blocks.some((b) => c.body && b.lines[0] <= c.body && c.body <= b.lines[1])).map((c) => c.key),
    };
}

function findMissing(map, {models, unreached, calls, results, sent}) {
    const conditions = neverTogether(calls);
    const own = gapsIn(map.file, unreached, conditions);
    const ways = otherWays(map);
    const functions = [...new Map(ways.map((w) => [w.key, w])).values()].map((w) => ({key: w.key, ...gapsIn(w.file, unreached, conditions, w.fn)}));
    const wrote = new Set(results.flatMap((r) => r.tables));
    const socketEvents = events(fs.readFileSync(path.join(BACKEND, map.file), "utf8"));
    const found = {
        "Events that no situation sent": socketEvents.filter((e) => !sent.has(e)).map((e) => `event ${e}`),
        "Other places (\"via\") that did not run in their action": ways
            .filter((w) => !results.some((r) => r.action === w.action && r.functions.includes(`${w.file}:${w.fn}`))).map((w) => `${w.action} via ${w.key}`),
        "Tables that this file can write, but no situation did": [...ownTables(map.file), ...ownTables(map.file, {through: true})]
            .filter((t) => t !== "*" && !wrote.has(t)).map((t) => `table ${t}`),
        "Code that never ran": [...own.blocks, ...functions.flatMap((f) => f.blocks)],
        "Conditions that never had this answer, or never met": [...own.conditions, ...functions.flatMap((f) => f.conditions)],
        "Situations that another action has, but this action does not": situationTable(map).missing,
        "Settings and fields that no situation changes": fieldGaps(map, models),
    };
    const reasons = [...Object.keys(map.notTried ?? {}), ...Object.keys(map.skip ?? {}).filter((k) => !k.includes(":")).map((e) => `event ${e}`)];
    /** "copy/study=closed,ended" -> two names */
    const namesOf = (reason) => {
        const [, factor, values] = reason.match(/^(\w+\/\w+)=([\w,]+)$/) ?? [];
        return factor ? values.split(",").map((v) => `${factor}=${v}`) : [reason];
    };
    const known = new Set(reasons.flatMap(namesOf));
    const all = Object.values(found).flat();
    return {
        open: Object.entries(found).map(([title, list]) => ({title, list: list.filter((k) => !known.has(k) && !isShared(k, models, map.tables))}))
            .filter((s) => s.list.length),
        outdated: reasons.filter((r) => !namesOf(r).every((n) => all.includes(n))),
        elsewhere: [
            ...map.tables.flatMap((t) => unreached(`db/models/${t}.js`).filter((b) => !TABLE_PAGE.test(b.key)).map((b) => `db/models/${t}.js  never ran: ${b.key}`)),
            ...conditions.filter((c) => c.file !== map.file && !TABLE_PAGE.test(c.key) && /sockets|models/.test(c.file) && !functions.some((f) => f.conditions.includes(c.key)))
                .map((c) => `${c.file}  ${c.key}`),
        ],
    };
}

module.exports = {startWatching, takeCalls, stopCoverage, findMissing};
