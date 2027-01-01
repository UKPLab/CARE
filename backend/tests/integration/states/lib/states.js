"use strict";
/**
 * Works out the states of one table from the code, and the events that can change them.
 *
 * Rule for a state column (decided by Ita, 1 Jan 2027): a column is a state only if
 *   a) something changes it after the row was created (an update, a delete, or a hook during an update), and
 *   b) some check reads it (an if, a ?: or a where-filter on rows of this table).
 * Columns that are only changed by the generic writer (appDataUpdate) do not count for a): it can write
 * almost every column. Only the date, yes/no and fixed-list columns are looked at.
 */
const code = require("./code.js");

const FRAMEWORK = new Set(["id", "createdAt", "updatedAt"]);
const KINDS = {DATE: ["empty", "set"], DATEONLY: ["empty", "set"], BOOLEAN: ["no", "yes"]};

let cache = null;
/** One pass over every event in every socket file. */
function scanAll() {
    if (cache) return cache;
    const writes = [];
    const checks = [];
    const dynamic = [];
    for (const e of code.events()) {
        code.reach(e.socket, e.handler, {
            onWrite: (w) => writes.push({...w, socket: e.socket, event: e.event, handler: e.handler}),
            onCheck: (c) => checks.push({...c, socket: e.socket, event: e.event}),
            onDynamic: (d) => dynamic.push({...d, socket: e.socket, event: e.event, handler: e.handler}),
        });
    }
    cache = {writes, checks, dynamic};
    return cache;
}

/** What a hook chain does when the generic writer changes a row of `table`. */
function hookWrites(table, kind) {
    const writes = [];
    const checks = [];
    code.reachHooks(table, kind, {onWrite: (w) => writes.push(w), onCheck: (c) => checks.push(c), onDynamic: () => {}});
    return {writes, checks};
}

const uniq = (list) => [...new Set(list)].sort();

/** The states of a table: which columns count, and why the others do not. */
function stateColumns(table) {
    const {writes, checks} = scanAll();
    const types = code.columnsOf(table);
    const changedBy = {};
    const readBy = {};
    for (const w of writes) {
        if (w.table !== table || w.kind !== "update" || !w.columns) continue;
        for (const col of Object.keys(w.columns)) (changedBy[col] = changedBy[col] ?? []).push(w.where);
    }
    for (const c of checks) if (c.table === table) (readBy[c.column] = readBy[c.column] ?? []).push(c.where);
    const states = [];
    const dropped = [];
    for (const [col, type] of Object.entries(types)) {
        if (FRAMEWORK.has(col) || !KINDS[type]) continue;
        const a = uniq(changedBy[col] ?? []);
        const b = uniq(readBy[col] ?? []);
        if (a.length && b.length) states.push({column: col, type, values: KINDS[type], changedAt: a, checkedAt: b});
        else dropped.push({column: col, type, reason: !a.length && !b.length ? "never changed after creation, never checked"
            : !a.length ? "never changed after creation (only set when the row is made)" : "never checked", changedAt: a, checkedAt: b});
    }
    return {states, dropped};
}

/**
 * The events that can change this table, with what the code says they write.
 * The generic writer is listed once per state column and value, and once per parent table whose hooks
 * write this table.
 */
function eventsOf(table) {
    const {writes, dynamic} = scanAll();
    const {states} = stateColumns(table);
    const byEvent = new Map();
    for (const w of writes) {
        if (w.table !== table) continue;
        const key = `${w.socket}/${w.event}`;
        if (!byEvent.has(key)) byEvent.set(key, {socket: w.socket, event: w.event, handler: w.handler, writes: []});
        byEvent.get(key).writes.push({kind: w.kind, method: w.method, columns: w.columns, where: w.where});
    }
    const list = [...byEvent.values()].sort((x, y) => `${x.socket}/${x.event}`.localeCompare(`${y.socket}/${y.event}`));

    const generic = dynamic.find((d) => d.event === "appDataUpdate");
    if (generic) {
        for (const s of states) {
            for (const value of s.values) {
                const columns = {[s.column]: value, ...(code.metaSideEffects()[s.column] ?? {})};
                list.push({socket: generic.socket, event: generic.event, handler: generic.handler, generic: {table, column: s.column, value},
                    writes: [{kind: "update", method: "generic", columns, where: generic.where}]});
            }
        }
        for (const p of code.parentsOf(table)) {
            const parent = stateColumns(p.table).states;
            for (const s of parent) {
                const hw = hookWrites(p.table, "update").writes.filter((w) => w.table === table);
                if (!hw.length) continue;
                const value = s.values[1];
                list.push({socket: generic.socket, event: generic.event, handler: generic.handler, generic: {table: p.table, column: s.column, value, parentBy: p.by},
                    writes: hw.map((w) => ({kind: w.kind, method: w.method, columns: w.columns, where: w.where}))});
            }
        }
    }
    return list;
}

module.exports = {stateColumns, eventsOf, scanAll};
