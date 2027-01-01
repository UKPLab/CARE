"use strict";
/**
 * Plans the runs of the state explorer for one table: every candidate state (every date or yes/no column
 * that some check reads, see states.js), plus "no row yet", times every socket event, times every person
 * in the scene. Fills each event's inputs from the rows of the scene by fixed name rules. Nothing is left
 * out silently: an event that is not run is listed with the reason, and inputs that are left out are
 * listed with the run.
 *
 * Input rules (no CARE rule, only names):
 *   <table>Id, <table>.id     -> id of that row in the scene (camelCase table name)
 *   <table>Ids                -> [id of that row]
 *   userIds                   -> [id of the owner of the explored row]
 *   userId                    -> id of the owner of the explored row
 *   any other input           -> left out (listed); if it names a table the scene has no row of, the event is not run
 * Generic writer: {table, data: {id, <column>: <value>}}; to make a row: {table, data: {<parent key>: <parent id>}}.
 */
const code = require("./code.js");
const states = require("./states.js");

const camel = (table) => table.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Every combination of the columns' values. */
function combinations(columns) {
    let out = [{}];
    for (const c of columns) out = out.flatMap((s) => c.values.map((v) => ({...s, [c.column]: v})));
    return out;
}

const stateName = (state) => (state ? Object.entries(state).map(([k, v]) => `${k} ${v}`).join(", ") || "(no state columns)" : "no row yet");

/**
 * @param {string} table the table to explore
 * @param {string[]} sceneTables tables that have a row in the scene (from the seed recipe)
 */
function plan(table, sceneTables) {
    // Explore every column that could be a state by rule b); rule a) is decided after the runs (diagram.js).
    const columns = states.candidates(table).filter((c) => c.checkedAt.length);
    const events = states.eventsOf(table);
    const allTables = code.models();
    const tableNamed = (head) => allTables.find((t) => head === `${camel(t)}Id` || head === `${camel(t)}Ids` || head === camel(t));

    const fill = (inputs) => {
        const payload = {};
        const missing = [];
        const leftOut = [];
        for (const input of inputs) {
            const [head, tail] = input.split(".");
            const byId = sceneTables.find((t) => head === `${camel(t)}Id` || (head === camel(t) && tail === "id"));
            const byIds = sceneTables.find((t) => head === `${camel(t)}Ids`);
            if (byId) payload[input] = {row: byId};
            else if (byIds) payload[input] = {rows: byIds};
            else if (input === "userIds") payload[input] = {owner: "list"};
            else if (input === "userId") payload[input] = {owner: "one"};
            else if (tableNamed(head)) missing.push(`${input} (a ${tableNamed(head)} row)`);
            else leftOut.push(input);
        }
        return {payload, missing, leftOut};
    };

    const runs = [];
    const notRun = [];
    const stateList = [null, ...combinations(columns)];
    for (const e of events) {
        let payload;
        let missing = [];
        let leftOut = [];
        let label = e.event;
        if (e.generic) {
            const gn = e.generic;
            label = gn.create ? `${e.event} (make a ${gn.table} row)` : `${e.event} (${gn.table}.${gn.column} ${gn.value})`;
            if (!sceneTables.includes(gn.table)) { notRun.push({event: label, reason: `needs a ${gn.table} row, the scene has none`}); continue; }
            payload = {generic: gn};
            if (gn.hookChecked) {
                const ref = gn.column.endsWith("Id") ? snake(gn.column.slice(0, -2)) : null;
                if (!ref || !sceneTables.includes(ref)) { notRun.push({event: label, reason: `no rule for a value of ${gn.column}`}); continue; }
                payload = {generic: {...gn, valueFrom: ref}};
            }
            if (gn.create) payload = {generic: {...gn, parents: code.parentsOf(table).filter((p) => sceneTables.includes(p.table))}};
        } else {
            ({payload, missing, leftOut} = fill(code.inputsOf(e.socket, e.handler)));
            // No inputs found at all: the handler may read them in a way the explorer does not understand.
            if (!code.inputsOf(e.socket, e.handler).length) leftOut = ["(no inputs found)"];
            if (missing.length) { notRun.push({event: label, reason: `needs ${missing.join(", ")}, the scene has none`}); continue; }
        }
        const predicted = new Set();
        for (const w of e.writes) {
            if (w.columns === null) predicted.add("(any column)");
            else for (const col of Object.keys(w.columns)) predicted.add(col);
            if (w.kind === "create") predicted.add("(makes a row)");
            if (w.kind === "destroy") predicted.add("(removes a row)");
        }
        for (const state of stateList) {
            runs.push({event: e.event, socket: e.socket, label, state, stateName: stateName(state), payload, leftOut, predicted: [...predicted].sort()});
        }
    }
    return {table, columns, states: stateList.map(stateName), runs, notRun};
}

module.exports = {plan, stateName};
