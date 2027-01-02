"use strict";
/**
 * Turns one run (the row before and after, the rows and tables that changed, the reply) into an
 * observation, and says what the code reading did not predict. Pure function: unit-tested.
 */
const IGNORED = new Set(["updatedAt", "createdAt"]);
const WILDCARDS = ["(any column)", "(more)", "(changed fields)"];

/** Equal values: dates by time, objects (JSON columns) by their JSON text. */
function same(a, b) {
    const norm = (v) => (v instanceof Date ? `date:${v.valueOf()}` : v !== null && typeof v === "object" ? `json:${JSON.stringify(v)}` : `v:${String(v)}`);
    return norm(a) === norm(b);
}

/**
 * What an id in a row points at, in words that stay the same across runs: a person of the scene
 * ("student"), a row of the scene ("the study"), "empty", or "another row".
 */
function refName(column, value, names) {
    if (value == null) return "empty";
    const v = String(value);
    if (/^(userId|creatorId|.*UserId)$/.test(column) && names.users[v]) return names.users[v];
    for (const [t, id] of Object.entries(names.rows)) {
        const camel = t.replace(/_(\w)/g, (_, c) => c.toUpperCase());
        if (id === v && (column === `${camel}Id` || column.endsWith(`${camel[0].toUpperCase()}${camel.slice(1)}Id`) || column === "id")) return `the ${t}`;
    }
    if (names.users[v] && /Id$/.test(column)) return names.users[v];
    return "another row";
}
const refsOf = (row, names) => Object.keys(row).filter((k) => /Id$/.test(k)).sort().map((k) => `${k}=${refName(k, row[k], names)}`).join(", ");

/**
 * Which scene rows and people a reply or a pushed message shows: an object whose id is a scene row's id
 * and that carries at least two other columns of that row ("the study_session"), or a person's user row
 * ("user of study owner"). Walks at most 6 levels and 200 objects. Same input, same output.
 */
const GENERIC = new Set(["createdAt", "updatedAt", "deletedAt", "deleted"]);

function shownIn(data, names, sceneRows) {
    const out = new Set();
    let seen = 0;
    const visit = (v, depth) => {
        if (v === null || typeof v !== "object" || depth > 6 || seen > 200) return;
        seen++;
        if (Array.isArray(v)) { v.slice(0, 50).forEach((x) => visit(x, depth + 1)); return; }
        if (v.id !== undefined) {
            const id = String(v.id);
            for (const [t, row] of Object.entries(sceneRows)) {
                if (!row || String(row.id) !== id) continue;
                // Same id is not enough (ids repeat across tables): every shared column must hold the same
                // value, and at least two of them must be the table's own (not createdAt, updatedAt, deleted).
                const shared = Object.keys(v).filter((k) => k !== "id" && k in row);
                const own = shared.filter((k) => !GENERIC.has(k));
                if (own.length >= 2 && shared.every((k) => same(v[k], row[k]))) out.add(`the ${t}`);
            }
            if (names.users[id] && ("userName" in v || "email" in v || "firstName" in v)) out.add(`user of ${names.users[id]}`);
        }
        for (const x of Object.values(v)) visit(x, depth + 1);
    };
    visit(data, 0);
    return [...out].sort();
}

const stateName = (state) => (state ? Object.entries(state).map(([k, v]) => `${k} ${v}`).join(", ") || "(no state columns)" : "no row yet");

/**
 * @param {Object} o
 * @param {Object} o.run            the planned run (label, predicted, payload, leftOut)
 * @param {string} o.who            the person who sent the event
 * @param {Function} o.stateOf      row -> {column: value} for the explored columns
 * @param {Object|null} o.before    the explored row before (null: "no row yet")
 * @param {Object|null} o.after     the explored row after (null: gone, or "no row yet")
 * @param {Object[]} o.made         rows of the explored table made by this run (other than the explored row)
 * @param {number} o.otherChanged   other rows of the explored table changed by this run
 * @param {number} o.otherRemoved   other rows of the explored table removed by this run
 * @param {Object} o.tables         other tables touched: {table: ["changed" | "made" | "removed", ...]}
 * @param {Object} o.reply          the server's reply (or {success: false, key: "(no reply in time)"})
 * @param {string} o.table          the explored table
 */
function observe({run, who, stateOf, before, after, made, otherChanged, otherRemoved, tables, reply, table, names = {users: {}, rows: {}},
    sceneRows = {}, pushed = {}, memory = []}) {
    const g = run.payload.generic;
    const changed = before && after ? Object.keys(after).filter((k) => !IGNORED.has(k) && !same(before[k], after[k])).sort() : [];
    const excused = (c) => run.predicted.includes(c) || WILDCARDS.some((x) => run.predicted.includes(x))
        || (g && g.table === table && !g.create && c === g.column);
    const unpredicted = changed.filter((c) => !excused(c));
    const makes = run.predicted.includes("(makes a row)") || (g && g.create);
    if (made.length && !makes) unpredicted.push("(made a row)");
    if (!before && after && !makes) unpredicted.push("(made the row)");
    if (before && !after && !run.predicted.includes("(removes a row)")) unpredicted.push("(removed the row)");
    const writesTable = run.predicted.length > 0 || (g && g.table === table);
    if (otherChanged && !writesTable) unpredicted.push("(changed other rows)");
    if (otherRemoved && !run.predicted.includes("(removes a row)")) unpredicted.push("(removed other rows)");
    const noInputs = run.leftOut.includes("(no inputs found)");
    const leftOut = run.leftOut.filter((x) => x !== "(no inputs found)");
    return {
        event: run.label, who,
        from: before ? stateName(stateOf(before)) : "no row yet",
        to: after ? stateName(stateOf(after)) : (before ? "row removed" : "no row yet"),
        reply: reply?.success ? "success" : (reply?.key ?? (reply?.success === false ? "refused" : "no reply")),
        crash: reply?.key === "errors.server.unexpectedError" || reply?.key === "(no reply in time)",
        changed,
        newRows: made.map((r) => `${stateName(stateOf(r))} [${refsOf(r, names)}]`).sort(),
        // Where changed ids now point, and who the row belongs to after a create.
        changedRefs: changed.filter((c) => /Id$/.test(c)).map((c) => `${c}=${refName(c, after[c], names)}`),
        madeRefs: !before && after ? refsOf(after, names) : "",
        // The event was about this row: a success without a change is still worth an arrow (reading).
        readsRow: Object.values(run.payload).some((p) => p && p.row === table),
        // Read events whose answer changed during the run: state in the server's memory changed.
        memory,
        // What the sender got back, and what every person was sent (pushed), as scene rows and people.
        shows: shownIn(reply, names, sceneRows),
        sent: Object.keys(pushed).sort().flatMap((person) => {
            const rows = [...new Set(pushed[person].flatMap((m) => shownIn(m.data, names, sceneRows).map((x) => `${m.event}: ${x}`)))].sort();
            return rows.length ? [`${person} gets ${rows.join(", ")}`] : [];
        }),
        otherRows: [otherChanged ? "changed" : null, otherRemoved ? "removed" : null].filter(Boolean),
        otherTables: Object.keys(tables).sort().map((t) => `${t} ${[...new Set(tables[t])].sort().join("+")}`),
        leftOut,
        noInputs,
        unpredicted,
    };
}

module.exports = {observe, same, stateName, refName, shownIn};
