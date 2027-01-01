"use strict";
/**
 * Turns the explorer's observations into the state diagram: the final state columns (rule a) now also
 * counts columns the server was seen changing), one arrow per from, to, event and kind, the runs that
 * crashed, and the runs that were refused but still changed something. Same input, same output.
 */
const crypto = require("node:crypto");

/** Keep only the final state columns in a state name such as "start set, end empty, deleted no". */
function project(name, columns) {
    if (name === "no row yet" || name === "row removed") return name;
    const parts = Object.fromEntries(name.split(", ").map((p) => { const i = p.lastIndexOf(" "); return [p.slice(0, i), p.slice(i + 1)]; }));
    return columns.map((c) => `${c} ${parts[c]}`).join(", ") || "(no state columns)";
}

// The key includes who can do it: if another person gains an arrow, the key changes and CI asks again.
const keyOf = (a) => `${a.from} | ${a.to} | ${a.event} | ${a.kind} | ${[...a.who].sort().join(" + ")}`;
const baseKey = (a) => `${a.from} | ${a.to} | ${a.event} | ${a.kind}`;
const hashOf = (a) => crypto.createHash("sha256").update(keyOf(a)).digest("hex").slice(0, 16);

/**
 * @param {Object} result the explorer's result (results/<table>.json)
 * @returns {{columns: string[], arrows: Array, crashes: Array, refusedButChanged: Array}}
 */
function build(result) {
    const columns = result.stateColumns.map((s) => s.column);
    const arrows = new Map();
    const crashes = [];
    const refusedButChanged = [];
    for (const o of result.observations) {
        // A crash counts as the server's own only when every input was filled. Otherwise the explorer sent too little.
        if (o.crash) crashes.push({event: o.event, who: o.who, from: o.from, reply: o.reply, inputsLeftOut: o.leftOut.length > 0});
        if (o.reply !== "success") {
            if (o.changed.length || o.newRows.length || o.otherRowsChanged || o.to === "row removed") refusedButChanged.push({event: o.event, who: o.who, from: o.from, changed: o.changed, newRows: o.newRows.length});
            continue;
        }
        const from = project(o.from, columns);
        const to = project(o.to, columns);
        const rewrites = from === to && o.changed.some((c) => columns.includes(c));
        const add = (a) => {
            const k = baseKey(a);
            if (!arrows.has(k)) arrows.set(k, {...a, who: new Set()});
            arrows.get(k).who.add(o.who);
        };
        if (from !== to) add({from, to, event: o.event, kind: "moves"});
        else if (rewrites) add({from, to, event: o.event, kind: `rewrites ${o.changed.filter((c) => columns.includes(c)).join(", ")}`});
        for (const r of o.newRows) add({from, to: project(r, columns), event: o.event, kind: "makes another row"});
        if (o.otherRowsChanged) add({from, to: from, event: o.event, kind: `changes ${o.otherRowsChanged} other row(s)`});
    }
    const list = [...arrows.values()].map((a) => ({...a, who: [...a.who].sort()}))
        .sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    list.forEach((a) => { a.key = keyOf(a); a.hash = hashOf(a); });
    return {columns, arrows: list, crashes, refusedButChanged};
}

/** Mermaid text of the diagram. Arrows carry their hash as id, so ids stay the same when others change. */
function mermaid(d) {
    const ids = new Map();
    const node = (name) => { if (!ids.has(name)) ids.set(name, `s${ids.size}`); return ids.get(name); };
    const lines = [];
    for (const a of d.arrows) {
        const from = a.from === "no row yet" ? "[*]" : node(a.from);
        const to = a.to === "row removed" ? "[*]" : node(a.to);
        const kind = a.kind === "moves" ? "" : ` (${a.kind})`;
        lines.push(`    ${from} --> ${to} : ${a.hash.slice(0, 6)} ${a.event}${kind}`);
    }
    const names = [...ids].map(([name, id]) => `    ${id} : ${name}`);
    return ["stateDiagram-v2", ...names, ...lines].join("\n");
}

/**
 * Compares the diagram with the approved one (approved/<table>.json). Returns the differences that make
 * CI fail. Arrows answered "should not exist" are kept as hash only (CARE is public) and do not fail:
 * they are open rows for the code owner, like test.todo.
 */
function compare(d, approved) {
    // In CI (public logs) only the arrow id is printed. Run make test-states locally to see the arrow.
    const show = (a) => (process.env.CI ? `${a.hash.slice(0, 6)} (${a.event ?? "arrow"})` : `${a.hash.slice(0, 6)} ${a.key}`);
    const problems = [];
    if (JSON.stringify(approved.columns) !== JSON.stringify(d.columns)) {
        problems.push(`state columns changed: approved ${approved.columns.join(", ")}, now ${d.columns.join(", ")}`);
    }
    const known = new Map(approved.arrows.map((a) => [a.hash, a]));
    for (const a of d.arrows) if (!known.has(a.hash)) problems.push(`new arrow, not approved yet: ${show(a)}`);
    const now = new Set(d.arrows.map((a) => a.hash));
    for (const a of approved.arrows) {
        if (!now.has(a.hash) && a.answer !== "should not exist") problems.push(`approved arrow is gone: ${a.key ? show({...a, event: a.key.split(" | ")[2]}) : a.hash.slice(0, 6)}`);
    }
    const open = approved.arrows.filter((a) => a.answer === "should not exist" && now.has(a.hash)).length;
    return {problems, open};
}

module.exports = {build, mermaid, compare, project, hashOf};
