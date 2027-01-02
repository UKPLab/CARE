"use strict";
/**
 * Works out the states of one table from the code, and lists every event to try on it.
 *
 * Rule for a state column (decided by Ita, 1 Jan 2027; text columns added 2 Jan 2027): a date or yes/no
 * column, or a text column whose allowed values the model declares, is a state only if
 *   a) something changes it after the row was made (seen in the code, or seen when the server ran), and
 *   b) some check reads it (an if, ?:, while, switch, comparison, && / || / !, or a where-filter).
 * Writes by the generic writer (appDataUpdate) do not count for a): it can write almost every column.
 */
const code = require("./code.js");

const FRAMEWORK = new Set(["id", "createdAt", "updatedAt"]);
const KINDS = {DATE: ["empty", "set"], DATEONLY: ["empty", "set"], BOOLEAN: ["no", "yes"]};
const uniq = (list) => [...new Set(list)].sort();

let cache = null;
/** One pass over every event in every socket file. */
function scanAll() {
    if (cache) return cache;
    const writes = [];
    const checks = [];
    const dynamic = [];
    const gaps = [];
    const all = code.events();
    for (const e of all) {
        code.reach(e.socket, e.handler, {
            onWrite: (w) => writes.push({...w, socket: e.socket, event: e.event}),
            onCheck: (c) => checks.push({...c, socket: e.socket, event: e.event}),
            onDynamic: (d) => dynamic.push({...d, socket: e.socket, event: e.event, handler: e.handler}),
            onGap: (g) => gaps.push({...g, event: e.event}),
        });
    }
    cache = {events: all, writes, checks, dynamic, gaps};
    return cache;
}

/** What the hooks of `table` reach when the generic writer changes a row of it. */
function hookReach(table, kind) {
    const writes = [];
    const checks = [];
    code.reachHooks(table, kind, {onWrite: (w) => writes.push(w), onCheck: (c) => checks.push(c), onDynamic: () => {}});
    return {writes, checks};
}

/**
 * Columns that can become states: date and yes/no columns that some check reads, and text columns whose
 * allowed values the model declares (ENUM or isIn). A declared list of values counts as a check: the model
 * itself says which states the column has. Their states are those values.
 */
const candidatesCache = new Map();
function candidates(table) {
    if (!candidatesCache.has(table)) candidatesCache.set(table, candidatesOf(table));
    return candidatesCache.get(table);
}

function candidatesOf(table) {
    const {checks} = scanAll();
    const hooks = ["create", "update", "destroy"].flatMap((k) => hookReach(table, k).checks);
    const readBy = {};
    const compared = {};
    for (const c of [...checks, ...hooks]) {
        if (c.table !== table) continue;
        (readBy[c.column] = readBy[c.column] ?? []).push(c.where);
        if (c.value !== undefined) {
            // A named constant is shown by its name (DOC_TYPE_PDF), and written as its value (0).
            const v = typeof c.value === "object" ? c.value : {value: c.value, name: String(c.value)};
            (compared[c.column] = compared[c.column] ?? new Map()).set(v.name, v.value);
        }
    }
    // Ids are never states, even when the code compares them with a number.
    for (const col of Object.keys(compared)) if (/(^id|Id)$/.test(col)) delete compared[col];
    // Declared values first; else the texts, numbers or named constants the code compares the column with,
    // plus "(other value)" and "empty" (no value).
    const rawOf = {};
    const allowed = {...Object.fromEntries(Object.entries(compared).map(([col, m]) => {
        // A plain number that a named constant also has (0 and DOC_TYPE_PDF) is shown once, by its name.
        for (const [name, v] of [...m]) if (name === String(v) && [...m].some(([n2, v2]) => n2 !== name && v2 === v)) m.delete(name);
        const numbers = [...m.values()].every((v) => typeof v === "number");
        // "(other value)" is written as a value none of the checks compares with.
        rawOf[col] = {...Object.fromEntries(m), "(other value)": numbers ? Math.max(...m.values()) + 1 : "state explorer other value", empty: null};
        return [col, [...[...m.keys()].sort(), "(other value)", "empty"]];
    })), ...code.allowedValuesOf(table)};
    return Object.entries(code.columnsOf(table))
        .filter(([col, type]) => !FRAMEWORK.has(col) && (KINDS[type] || allowed[col]))
        .map(([col, type]) => (KINDS[type]
            ? {column: col, type, values: KINDS[type], checkedAt: uniq(readBy[col] ?? [])}
            : {column: col, type: "TEXT", values: allowed[col], ...(rawOf[col] && !code.allowedValuesOf(table)[col] ? {raw: rawOf[col]} : {}),
                checkedAt: uniq([...(readBy[col] ?? []), ...(code.allowedValuesOf(table)[col] ? [`db/models/${table}.js (allowed values)`] : [])])}));
}

/**
 * The states of a table. `observed` lists columns the server was seen changing (from the first pass of
 * the explorer); they count for rule a) like writes found in the code.
 */
function stateColumns(table, observed = []) {
    const {writes} = scanAll();
    const changedBy = {};
    const hookWrites = ["update"].flatMap((k) => hookReach(table, k).writes);
    for (const w of [...writes, ...hookWrites]) {
        if (w.table !== table || w.kind !== "update" || !w.columns) continue;
        for (const col of Object.keys(w.columns)) (changedBy[col] = changedBy[col] ?? []).push(w.where);
    }
    for (const col of observed) (changedBy[col] = changedBy[col] ?? []).push("(seen when the server ran)");
    const states = [];
    const dropped = [];
    for (const c of candidates(table)) {
        const a = uniq(changedBy[c.column] ?? []);
        if (a.length && c.checkedAt.length) states.push({...c, changedAt: a});
        else dropped.push({column: c.column, type: c.type, changedAt: a, checkedAt: c.checkedAt,
            reason: !a.length && !c.checkedAt.length ? "no change after creation and no check found"
                : !a.length ? "no change after creation found (only set when the row is made)" : "no check found"});
    }
    for (const [col, type] of Object.entries(code.columnsOf(table))) {
        if (!FRAMEWORK.has(col) && !KINDS[type] && !candidates(table).some((c) => c.column === col)) dropped.push({column: col, type, changedAt: [], checkedAt: [], reason: `not looked at (type ${type})`});
    }
    return {states, dropped};
}

/**
 * Every event to try on this table: every socket event (not only those the code reading links to the
 * table), each with the writes to this table that the code reading predicts. Plus the generic writer:
 * once per state column and value, once per column that the table's hooks check, once to make a row, and
 * once per state column and value of every table whose hooks write this table.
 */
function eventsOf(table, observed = []) {
    const {events: all, writes, dynamic} = scanAll();
    const {states} = stateColumns(table, observed);
    const predicted = new Map();
    for (const w of writes) {
        if (w.table !== table) continue;
        const key = `${w.socket}/${w.event}`;
        if (!predicted.has(key)) predicted.set(key, []);
        predicted.get(key).push({kind: w.kind, method: w.method, columns: w.columns, where: w.where});
    }
    const list = all.map((e) => ({socket: e.socket, event: e.event, handler: e.handler, writes: predicted.get(`${e.socket}/${e.event}`) ?? []}))
        .sort((x, y) => `${x.socket}/${x.event}`.localeCompare(`${y.socket}/${y.event}`));

    const generic = dynamic.filter((d) => d.event === "appDataUpdate");
    const genericUpdate = generic.find((d) => d.kinds.includes("update"));
    const genericCreate = generic.find((d) => d.kinds.includes("create"));
    if (!genericUpdate) return list;
    const g = (target, column, value, extra = {}) => ({socket: genericUpdate.socket, event: genericUpdate.event, handler: genericUpdate.handler,
        generic: {table: target, column, value, ...extra}});
    const sideEffects = (column) => code.metaModel().sideEffects[column] ?? {};

    // 1. The state columns themselves.
    for (const s of states) {
        for (const value of s.values) {
            const hw = hookReach(table, "update").writes.filter((w) => w.table === table);
            list.push({...g(table, s.column, value), writes: [{kind: "update", method: "generic", columns: {[s.column]: value, ...(value === "empty" || value === "no" ? {} : sideEffects(s.column))}, where: genericUpdate.where}, ...hw]});
        }
    }
    // 2. Other columns that this table's update hooks check (for example studyStepId): changing them runs the hook.
    const hookChecked = uniq(hookReach(table, "update").checks.filter((c) => c.table === table).map((c) => c.column))
        .filter((col) => !FRAMEWORK.has(col) && !states.some((s) => s.column === col) && col in code.columnsOf(table));
    for (const col of hookChecked) {
        const hw = hookReach(table, "update").writes.filter((w) => w.table === table);
        list.push({...g(table, col, "another value", {hookChecked: true}), writes: [{kind: "update", method: "generic", columns: {[col]: "any"}, where: genericUpdate.where}, ...hw]});
    }
    // 3. Making a row through the generic writer.
    if (genericCreate) {
        const hw = hookReach(table, "create").writes.filter((w) => w.table === table);
        list.push({socket: genericCreate.socket, event: genericCreate.event, handler: genericCreate.handler, generic: {table, create: true},
            writes: [{kind: "create", method: "generic", columns: null, where: genericCreate.where}, ...hw]});
    }
    // 4. Other tables whose hooks write this table (cascades), for each of their state columns and values.
    for (const other of code.models()) {
        if (other === table) continue;
        const hw = hookReach(other, "update").writes.filter((w) => w.table === table);
        if (!hw.length) continue;
        const otherStates = stateColumns(other).states;
        for (const s of otherStates) {
            for (const value of s.values) {
                list.push({...g(other, s.column, value, {cascade: true}), writes: hw.map((w) => ({kind: w.kind, method: w.method, columns: w.columns, where: w.where}))});
            }
        }
    }
    return list;
}

/**
 * The value to write for a state value of a column: a named constant's number (DOC_TYPE_PDF -> 0), the
 * value for "(other value)", or the value itself (set, empty, yes, no and declared texts stay as they are).
 */
function rawValue(table, column, value) {
    const c = candidates(table).find((x) => x.column === column);
    return c?.raw && value in c.raw ? c.raw[value] : value;
}

/** A whole state with raw values, for writing rows: {type: "DOC_TYPE_PDF"} -> {type: 0}. */
const rawState = (table, state) => (state ? Object.fromEntries(Object.entries(state).map(([c, v]) => [c, rawValue(table, c, v)])) : state);

module.exports = {candidates, stateColumns, eventsOf, scanAll, rawValue, rawState};
