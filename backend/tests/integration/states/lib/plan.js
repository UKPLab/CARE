"use strict";
/**
 * Plans the runs of the state explorer for one table: every state, every event that can change the
 * table, every person in the scene. Fills each event's inputs from the rows of the scene by fixed rules.
 * An event whose inputs cannot be filled is not run and is listed with the reason.
 *
 * Input rules (no CARE rule, only names):
 *   <table>Id, <table>.id        -> id of that row in the scene (camelCase table name)
 *   <table>Ids                   -> [id of that row]
 *   userIds                      -> [id of the owner of the explored row]
 *   the generic writer           -> {table, data: {id, <column>: <value>}}
 *   any other input              -> left out; if it names a table that is not in the scene, the event is not run
 */
const code = require("./code.js");
const states = require("./states.js");

const camel = (table) => table.replace(/_(\w)/g, (_, c) => c.toUpperCase());

/** Every combination of the state columns' values. */
function combinations(columns) {
    let out = [{}];
    for (const c of columns) out = out.flatMap((s) => c.values.map((v) => ({...s, [c.column]: v})));
    return out;
}

const stateName = (state) => (state ? Object.entries(state).map(([k, v]) => `${k} ${v}`).join(", ") : "no row yet");

/**
 * @param {string} table the table to explore
 * @param {string[]} sceneTables tables that have a row in the scene (from the seed recipe)
 */
function plan(table, sceneTables) {
    const {states: columns} = states.stateColumns(table);
    const events = states.eventsOf(table);
    const allTables = code.models();
    const fill = (inputs) => {
        const payload = {};
        const missing = [];
        for (const input of inputs) {
            const [head, tail] = input.split(".");
            const byId = sceneTables.find((t) => head === `${camel(t)}Id` || (head === camel(t) && tail === "id"));
            const byIds = sceneTables.find((t) => head === `${camel(t)}Ids`);
            if (byId) payload[input] = {row: byId};
            else if (byIds) payload[input] = {rows: byIds};
            else if (input === "userIds") payload[input] = {owner: true};
            else {
                const names = allTables.find((t) => head === `${camel(t)}Id` || head === `${camel(t)}Ids` || head === camel(t));
                if (names) missing.push(`${input} (a ${names} row, not in the scene)`);
            }
        }
        return {payload, missing};
    };

    const runs = [];
    const skipped = [];
    const stateList = [null, ...combinations(columns)];
    const seen = new Set();
    for (const e of events) {
        let payload;
        let missing = [];
        let creates = false;
        if (e.generic) {
            payload = {generic: e.generic};
        } else {
            ({payload, missing} = fill(code.inputsOf(e.socket, e.handler)));
            creates = e.writes.some((w) => w.kind === "create");
        }
        const label = e.generic ? `${e.event} (${e.generic.table}.${e.generic.column} ${e.generic.value})` : e.event;
        if (seen.has(label)) continue;
        seen.add(label);
        if (missing.length) { skipped.push({event: label, reason: `needs ${missing.join(", ")}`}); continue; }
        if (!Object.keys(payload).length) { skipped.push({event: label, reason: "no input could be filled from the scene"}); continue; }
        const predicted = {};
        for (const w of e.writes) {
            if (w.columns === null) predicted["(any column)"] = true;
            else for (const col of Object.keys(w.columns)) predicted[col] = true;
        }
        for (const state of stateList) {
            // "No row yet" only for events that can make a row. Those must not point at the explored row.
            if (!state && !(creates && !Object.values(payload).some((p) => p.row === table))) continue;
            runs.push({event: e.event, socket: e.socket, label, state, stateName: stateName(state), payload, predicted: Object.keys(predicted).sort()});
        }
        // An event that makes a row is also run without pointing at the explored row.
        if (creates && Object.values(payload).some((p) => p.row === table)) {
            const without = Object.fromEntries(Object.entries(payload).filter(([, p]) => p.row !== table));
            if (Object.values(without).some((p) => p.row)) {
                runs.push({event: e.event, socket: e.socket, label: `${e.event} (new row)`, state: null, stateName: stateName(null), payload: without, predicted: Object.keys(predicted).sort()});
            }
        }
    }
    return {table, columns, states: stateList.map(stateName), runs, skipped};
}

module.exports = {plan, stateName};
