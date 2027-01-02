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
 *   <table>.<column>          -> that column of the row;  <table> alone -> the whole row
 *   userIds                   -> [id of the owner of the explored row]
 *   userId                    -> id of the owner of the explored row
 *   any other input           -> left out (listed), and probed with every value the code compares it with
 *                                (data.mode === "reopen"), every value the frontend sends with it, and true;
 * Inputs are those the handler reads and those the frontend sends with the event (lib/frontend.js).
 * HTTP routes (lib/routes.js) are planned like events, after them, with {http: {method, path, params, body, query}}.
 *                                if it names a table the scene has no row of, the event is not run
 * Generic writer: {table, data: {id, <column>: <value>}}; to make a row: {table, data: {<parent key>: <parent id>}}.
 */
const code = require("./code.js");
const states = require("./states.js");
const {frontendInputs} = require("./frontend.js");
const {routes} = require("./routes.js");

const camel = (table) => table.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Every combination of the columns' values. */
function combinations(columns) {
    let out = [{}];
    for (const c of columns) out = out.flatMap((s) => c.values.map((v) => ({...s, [c.column]: v})));
    return out;
}

const {stateName} = require("./observe.js");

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

    // A bare "id" input is the explored row only when the handler uses data.id for this table: passes it to
    // the table's model, or uses it as <table>Id (getAllByKey("recordingId", data.id), {recordingId: data.id}).
    const idIsRow = (socket, handler) => {
        const text = socket && handler ? code.handlerText(socket, handler) : "";
        const id = `${camel(table)}Id`;
        return new RegExp(`models\\[["']${table}["']\\]\\.\\w+\\(\\s*data\\??\\.id\\b`).test(text)
            || new RegExp(`["']${id}["']\\s*,\\s*data\\??\\.id\\b`).test(text)
            || new RegExp(`\\b${id}\\s*:\\s*data\\??\\.id\\b`).test(text);
    };
    const fill = (inputs, socket = null, handler = null) => {
        const payload = {};
        const missing = [];
        const leftOut = [];
        for (const input of inputs) {
            const [head, tail] = input.split(".");
            const byId = sceneTables.find((t) => head === `${camel(t)}Id` || (head === camel(t) && tail === "id"));
            const byField = !byId && tail ? sceneTables.find((t) => head === camel(t)) : null; // assignment.studyId -> that row's studyId
            const whole = !tail ? sceneTables.find((t) => head === camel(t)) : null; // recording -> the whole row
            const byIds = sceneTables.find((t) => head === `${camel(t)}Ids`);
            if (byId) payload[input] = {row: byId};
            else if (byField) payload[input] = {field: byField, column: tail};
            else if (whole) payload[input] = {whole};
            else if (byIds) payload[input] = {rows: byIds};
            else if (input === "id" && idIsRow(socket, handler)) payload[input] = {row: table};
            else if (/^(\w*S|s)ocketIds$/.test(head) && !tail) payload[input] = {socket: "list"}; // the owner's open socket
            else if (/^(\w*S|s)ocketId$/.test(head) && !tail) payload[input] = {socket: "one"};
            else if (input === "userIds") payload[input] = {owner: "list"};
            else if (input === "userId") payload[input] = {owner: "one"};
            else if (tableNamed(head)) missing.push(`${input} (a ${tableNamed(head)} row)`);
            else leftOut.push(input);
        }
        return {payload, missing, leftOut};
    };

    // Scene variants: a state of a parent row (study closed, study deleted) for every event whose code checks
    // that parent column. The default scene has every parent column empty / no.
    const {checks} = states.scanAll();
    const parentVariants = [];
    for (const par of code.parentsOf(table).filter((x) => sceneTables.includes(x.table))) {
        for (const c of states.stateColumns(par.table).states) {
            const events = new Set(checks.filter((k) => k.table === par.table && k.column === c.column).map((k) => k.event));
            parentVariants.push({table: par.table, column: c.column, value: c.values[1], events});
        }
    }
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
            // Inputs: those the handler reads, plus those the frontend sends with this event (the generic
            // writer has its own runs below).
            const fe = e.event === "appDataUpdate" ? {inputs: [], values: {}} : (frontendInputs()[e.event] ?? {inputs: [], values: {}});
            const inputs = [...new Set([...code.inputsOf(e.socket, e.handler), ...fe.inputs])].sort();
            const kept = inputs.filter((i) => !inputs.some((q) => q !== i && q.startsWith(`${i}.`)));
            ({payload, missing, leftOut} = fill(kept, e.socket, e.handler));
            // No inputs found at all: the handler may read them in a way the explorer does not understand.
            if (!kept.length) leftOut = ["(no inputs found)"];
            e.frontendValues = fe.values;
            if (missing.length) { notRun.push({event: label, reason: `needs ${missing.join(", ")}, the scene has none`}); continue; }
        }
        const predicted = new Set();
        for (const w of e.writes) {
            if (w.columns === null) predicted.add("(any column)");
            else for (const col of Object.keys(w.columns)) predicted.add(col);
            if (w.kind === "create") predicted.add("(makes a row)");
            if (w.kind === "destroy") predicted.add("(removes a row)");
        }
        // Inputs without a name rule are left out, so code behind them (if (data.mode === "reopen") ...) would
        // never run. Probe each one with every value the code compares it with, and with true.
        const variants = [{label, payload, leftOut}];
        const compared = e.generic ? {} : code.inputValuesOf(e.socket, e.handler);
        for (const input of leftOut.filter((x) => x !== "(no inputs found)")) {
            // Values the code compares the input with, values the frontend sends, and true.
            const values = [...new Set([...(compared[input] ?? []), ...(e.frontendValues?.[input] ?? [])])].filter((v) => v !== true)
                .sort((a, b) => String(a).localeCompare(String(b)));
            values.push(true);
            for (const value of values) {
                variants.push({label: `${label} (with ${input} = ${JSON.stringify(value)})`, payload: {...payload, [input]: {value}}, leftOut: leftOut.filter((x) => x !== input)});
            }
        }
        // Inputs filled by a name rule may be optional: an event can do something else without them
        // (recorderDelete with traceIds deletes traces, without them the whole recording). So the event is
        // also sent once with each of them left out.
        if (!e.generic) {
            for (const input of Object.keys(payload).filter((i) => !("value" in payload[i])).sort()) {
                const {[input]: _, ...rest} = payload;
                variants.push({label: `${label} (without ${input})`, payload: rest, leftOut});
            }
        }
        // The same runs again in each parent scene variant whose column this event's code checks.
        for (const pv of parentVariants.filter((x) => x.events.has(e.event))) {
            for (const v of [...variants]) {
                if (v.parent) continue;
                variants.push({...v, label: `${v.label} [${pv.table} ${pv.column} ${pv.value}]`, parent: {[pv.table]: {[pv.column]: pv.value}}});
            }
        }
        for (const v of variants) {
            for (const state of stateList) {
                // The generic writer can only update a row that exists: no "no row yet" run for it.
                if (!state && e.generic && !e.generic.create && e.generic.table === table) continue;
                runs.push({event: e.event, socket: e.socket, label: v.label, state, stateName: stateName(state), payload: v.payload, leftOut: v.leftOut, parent: v.parent ?? null,
                    needs: [...new Set(Object.values(v.payload).flatMap((x) => [x.row, x.rows, x.field, x.whole, x.table, x.valueFrom, ...(x.parents ?? []).map((q) => q.table)]).filter(Boolean))].sort(),
                    predicted: [...predicted].sort()});
            }
        }
    }
    // HTTP routes, sent like events (after all socket events). Body and query inputs use the same name
    // rules; path parameters and inputs without a rule get the values the code compares them with, or "x".
    for (const r of routes()) {
        const label = `HTTP ${r.method} ${r.path}`;
        const all = [...r.inputs.body.map((i) => ["body", i]), ...r.inputs.query.map((i) => ["query", i])];
        const {payload, missing, leftOut} = fill(all.map(([, i]) => i));
        if (missing.length) { notRun.push({event: label, reason: `needs ${missing.join(", ")}, the scene has none`}); continue; }
        const where = Object.fromEntries(all.map(([part, input]) => [input, part])); // input -> "body" or "query"
        // Path parameters: the name rules first (:lampId -> the lamp's id), else a compared value, else "x".
        const params = Object.fromEntries(r.inputs.params.map((x) => {
            const filled = fill([x]).payload[x];
            return [x, filled ?? {value: (r.values[`params.${x}`] ?? ["x"])[0]}];
        }));
        const http = {method: r.method, path: r.path, params, body: {}, query: {}};
        for (const [input, how] of Object.entries(payload)) http[where[input] ?? "body"][input] = how;
        // Inputs without a rule: probed with the values the code compares them with, and true.
        const variants = [{label, http, leftOut}];
        for (const input of leftOut) {
            const part = where[input];
            const values = [...(r.values[`${part}.${input}`] ?? []).filter((v) => v !== true), true];
            for (const value of values) {
                variants.push({label: `${label} (with ${part}.${input} = ${JSON.stringify(value)})`,
                    http: {...http, [part]: {...http[part], [input]: {value}}}, leftOut: leftOut.filter((x) => x !== input)});
            }
        }
        for (const v of variants) {
            for (const state of stateList) {
                runs.push({event: v.label, socket: null, label: v.label, state, stateName: stateName(state), payload: {http: v.http}, leftOut: v.leftOut, parent: null,
                    needs: [...new Set(Object.values({...v.http.body, ...v.http.query, ...v.http.params}).flatMap((x) => [x.row, x.rows, x.field, x.whole]).filter(Boolean))].sort(),
                    predicted: []});
            }
        }
    }
    // Memory probes: read events (no inputs, no writes) of the socket files that write this table.
    const {writes: allWrites} = states.scanAll();
    const writers = new Set(allWrites.filter((w) => w.table === table).map((w) => w.socket));
    const writing = new Set(allWrites.map((w) => `${w.socket}/${w.event}`));
    const memoryProbes = states.scanAll().events.filter((e) => writers.has(e.socket) && e.event !== "appDataUpdate"
        && !writing.has(`${e.socket}/${e.event}`) && code.inputsOf(e.socket, e.handler).length === 0).map((e) => e.event).sort();
    return {table, columns, states: stateList.map(stateName), runs, notRun, memoryProbes};
}


/** The event a run or an arrow belongs to: its label up to the first " [" (scene variant) or " (" (input). */
const baseEvent = (label) => label.split(" [")[0].split(" (")[0];

/**
 * Splits the events into n shards of about the same number of runs, the same way every time: events
 * sorted by name, then the biggest first into the shard with the fewest runs (ties: lowest shard).
 * Returns the set of events of shard i (1-based).
 */
function shardEvents(runs, i, n) {
    const count = new Map();
    for (const r of runs) count.set(baseEvent(r.label), (count.get(baseEvent(r.label)) ?? 0) + 1);
    const events = [...count.keys()].sort().sort((a, b) => count.get(b) - count.get(a));
    const load = Array(n).fill(0), out = Array.from({length: n}, () => new Set());
    for (const e of events) {
        const k = load.indexOf(Math.min(...load));
        load[k] += count.get(e); out[k].add(e);
    }
    return out[i - 1];
}

module.exports = {plan, stateName, baseEvent, shardEvents};
