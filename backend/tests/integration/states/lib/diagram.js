"use strict";
/**
 * Turns the explorer's observations into the state diagram, and compares it with the approved one.
 *
 * An arrow is one thing CARE does: from a state, an event, as a set of people, with what happened. Arrows
 * are made for every run that changed anything, also when the server refused, and for crashes with every
 * input filled. What happened includes changes to columns that are not states, new rows, other rows and
 * other tables, so nothing the server did is left out of the approval.
 *
 * Arrow ids: HMAC-SHA256 of the arrow with the secret STATES_KEY (a CI secret). Without the key the ids
 * are plain SHA-256, which anyone can recompute from the public code: fine for local use, never for
 * committed files or public logs. Same input, same output.
 */

/** Keep only the final state columns in a state name such as "start set, end empty, deleted no". */
function project(name, columns) {
    if (name === "no row yet" || name === "row removed" || name === "(every state)") return name;
    // "<column> <value>" parts; a value may contain spaces ("status (other value)"), a column name cannot.
    const parts = Object.fromEntries(name.split(", ").map((p) => { const i = p.indexOf(" "); return [p.slice(0, i), p.slice(i + 1)]; }));
    return columns.map((c) => `${c} ${parts[c]}`).join(", ") || "(no state columns)";
}

const keyOf = (a) => `${a.from} | ${a.to} | ${a.event} | ${a.kind} | ${a.who.join(" + ")}`;
const {hashOf} = require("./hash.js");

/** What one observation did, as the arrow's kind, or null when it did nothing worth an arrow. */
function kindOf(o, columns) {
    const parts = [];
    const from = project(o.from, columns);
    const to = project(o.to, columns);
    const stateCols = o.changed.filter((c) => columns.includes(c));
    const otherCols = o.changed.filter((c) => !columns.includes(c));
    if (from === to && stateCols.length) parts.push(`rewrites ${stateCols.join(", ")}`);
    if (otherCols.length) parts.push(`also changes ${otherCols.join(", ")}`);
    if (o.changedRefs?.length) parts.push(`now ${o.changedRefs.join(", ")}`);
    if (o.madeRefs) parts.push(`belongs to ${o.madeRefs}`);
    const rowText = (r) => { const i = r.indexOf(" ["); return i < 0 ? project(r, columns) : `${project(r.slice(0, i), columns)}${r.slice(i)}`; };
    if (o.newRows.length) parts.push(`makes another row (${[...new Set(o.newRows.map(rowText))].join("; ")})`);
    if (o.otherRows.length) parts.push(`${o.otherRows.join(" and ")} other rows`);
    if (o.otherTables.length) parts.push(`touches ${o.otherTables.join(", ")}`);
    if (o.memory?.length) parts.push(`changes memory (${o.memory.join("; ")})`);
    const did = from !== to || parts.length > 0 || Boolean(o.madeRefs);
    // Reading: what the sender got back, and what others were sent. Who may see what is approved too.
    const reads = [];
    if (o.shows?.length) reads.push(`shows ${o.shows.join(", ")}`);
    for (const x of o.sent ?? []) reads.push(`sends: ${x}`);
    if (o.late) return ["writes later than the reply", ...parts].join("; ");
    if (o.reply === "success") {
        if (did) return ["done", ...parts, ...reads].join("; ");
        if (reads.length) return ["answers", ...reads].join("; ");
        return o.readsRow ? "answers, no change" : null;
    }
    if (o.crash && !o.leftOut.length) return [o.noInputs ? "crash (the explorer found no inputs)" : "crash", ...parts, ...reads].join("; ");
    if (did) return ["REFUSED BUT CHANGED", ...parts, ...reads].join("; ");
    if (reads.length) return ["REFUSED BUT SHOWED", ...reads].join("; ");
    return null;
}

/**
 * @param {Object} result the explorer's result (results/<table>.json)
 */
function build(result) {
    const columns = result.stateColumns.map((s) => s.column);
    const arrows = new Map();
    const explorerCrashes = [];
    // Who is refused, per run label: a success of someone else is worth an arrow even when nothing changed
    // and the reply shows no row (who may read what, for example a list of online sessions).
    const refused = new Map();
    for (const o of result.observations) {
        if (o.reply !== "success" && !o.crash) (refused.get(o.event) ?? refused.set(o.event, new Set()).get(o.event)).add(o.who);
    }
    // Pair runs ("X [after Y]"): writes that the same run without Y did not make come from Y, which is still
    // running (for example the recorder writing a trace of every event), not from X. If X answered the same
    // as without Y, they are shown as "while Y is active", and do not make X "REFUSED BUT CHANGED".
    const plain = new Map();
    for (const o of result.observations) if (!o.event.includes(" [after ")) plain.set(`${o.event}|${o.from}|${o.who}`, o);
    for (const o0 of result.observations) {
        let o = o0;
        let whileActive = "";
        const pair = o0.event.match(/^(.*) \[after ([^\]]+)\]$/);
        const alone = pair && plain.get(`${pair[1]}|${o0.from}|${o0.who}`);
        if (alone && alone.reply === o0.reply) {
            const extra = o0.otherTables.filter((t) => !alone.otherTables.includes(t));
            if (extra.length) {
                o = {...o0, otherTables: o0.otherTables.filter((t) => alone.otherTables.includes(t))};
                whileActive = `while ${pair[2]} is active: touches ${extra.join(", ")}`;
            }
        }
        if (o.crash && o.leftOut.length) explorerCrashes.push({event: o.event, who: o.who, from: o.from, reply: o.reply, leftOut: o.leftOut});
        let kind = kindOf(o, columns);
        if (whileActive) kind = `${kind ?? (o.reply === "success" ? "answers" : "refused")}; ${whileActive}`;
        if (!kind && o.reply === "success" && [...(refused.get(o.event) ?? [])].some((w) => w !== o.who)) kind = "answers (others are refused)";
        if (!kind) continue;
        const a = {from: project(o.from, columns), to: project(o.to, columns), event: o.event, kind};
        const k = `${a.from} | ${a.to} | ${a.event} | ${a.kind}`;
        if (!arrows.has(k)) arrows.set(k, {...a, who: new Set()});
        arrows.get(k).who.add(o.who);
    }
    let list = [...arrows.values()].map((a) => ({...a, who: [...a.who].sort()}));
    // An arrow that leaves the state as it is, and happens the same way from every state the event was
    // run from, is drawn once, from "(every state)". The states it covers are still all checked.
    const fromsOf = new Map();
    for (const o of result.observations.filter((x) => !x.late)) {
        const f = project(o.from, columns);
        if (!fromsOf.has(o.event)) fromsOf.set(o.event, new Set());
        fromsOf.get(o.event).add(f);
    }
    const groups = new Map();
    for (const a of list) {
        if (a.from !== a.to) continue;
        const k = `${a.event} | ${a.kind} | ${a.who.join(" + ")}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(a);
    }
    for (const g of groups.values()) {
        const all = fromsOf.get(g[0].event);
        if (g.length > 1 && g.length === all.size && g.every((a) => all.has(a.from))) {
            list = list.filter((a) => !g.includes(a));
            list.push({...g[0], from: "(every state)", to: "(every state)"});
        }
    }
    list.sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    for (const a of list) { a.key = keyOf(a); a.hash = hashOf(a.key); }
    // Short ids: at least 8 characters, longer where two arrows would share one.
    let len = 8;
    while (new Set(list.map((a) => a.hash.slice(0, len))).size < list.length) len++;
    for (const a of list) a.id = a.hash.slice(0, len);
    // Refusals: how each person is refused, per event and state. Not asked about (a refusal grants
    // nothing), but saved with the approval: a change (a person no longer refused, another reason) fails CI.
    const refusalMap = new Map();
    for (const o of result.observations) {
        if (o.reply === "success") continue;
        const k = `${o.event} | ${o.who} | ${o.reply}`;
        if (!refusalMap.has(k)) refusalMap.set(k, new Set());
        refusalMap.get(k).add(project(o.from, columns));
    }
    const refusals = [...refusalMap].map(([k, froms]) => {
        const all = fromsOf.get(k.split(" | ")[0]);
        const where = froms.size === all.size ? "(every state)" : [...froms].sort().join(" / ");
        const key = `${k} | ${where}`;
        return {key, hash: hashOf(key)};
    }).sort((a, b) => a.key.localeCompare(b.key));
    return {columns, arrows: list, refusals, explorerCrashes, keyed: Boolean(process.env.STATES_KEY)};
}

/** Mermaid text of the diagram. */
function mermaid(d) {
    const ids = new Map();
    const node = (name) => { if (!ids.has(name)) ids.set(name, `s${ids.size}`); return ids.get(name); };
    const lines = [];
    for (const a of d.arrows) {
        const from = a.from === "no row yet" ? "[*]" : node(a.from === "(every state)" ? "(every state)" : a.from);
        const to = a.to === "row removed" || a.to === "no row yet" ? "[*]" : node(a.to);
        lines.push(`    ${from} --> ${to} : ${a.id} ${a.event}${a.kind === "done" ? "" : ` (${a.kind})`}`);
    }
    const names = [...ids].map(([name, id]) => `    ${id} : ${name}`);
    return ["stateDiagram-v2", ...names, ...lines].join("\n");
}

/**
 * Compares the diagram with approved/<table>.json. Every difference is a problem: a new arrow, an
 * approved arrow that is gone, changed state columns. Arrows answered "should not exist" or "not sure"
 * that still happen are open rows (like test.todo): counted, not failing.
 */
const events_ = require("./events.js");

/**
 * Compares the current diagram with the approved one. With `events` (a part of the run, see STATES_SHARD),
 * only arrows and refusals of those events are compared, and the state columns are not (the full run does).
 */
function compare(d, approved, events = null) {
    const problems = [];
    if (events) {
        // Only arrows and refusals whose events all ran here: a pair "X [after Y]" needs both X and Y.
        const ranKeys = new Set([...events].map(events_.eventKey));
        approved = {...approved, columns: d.columns,
            arrows: approved.arrows.filter((a) => events_.ranAllKeys(a.events, ranKeys)),
            refusals: approved.refusals?.filter((r) => events_.ranAllKeys(r.events, ranKeys))};
        d = {...d, arrows: d.arrows.filter((a) => events_.ranAll(a.event, events)),
            refusals: (d.refusals ?? []).filter((r) => events_.ranAll(r.key.split(" | ")[0], events))};
    }
    if (approved.keyed !== d.keyed) {
        problems.push(approved.keyed ? "the approval was made with STATES_KEY, but it is not set here (it is a CI secret)" : "the approval was made without STATES_KEY: approve again with the key");
        return {problems, open: 0, fixed: 0, notSure: 0};
    }
    if (JSON.stringify(approved.columns) !== JSON.stringify(d.columns)) {
        problems.push(`state columns changed: approved ${approved.columns.join(", ") || "(none)"}, now ${d.columns.join(", ") || "(none)"}`);
    }
    // In CI (public logs) only ids are printed. Locally the arrow is printed too.
    const show = (a) => (process.env.CI ? a.hash.slice(0, 12) : `${a.hash.slice(0, 12)} ${a.key}`);
    const known = new Map(approved.arrows.map((a) => [a.hash, a]));
    for (const a of d.arrows) if (!known.has(a.hash)) problems.push(`new arrow, not approved yet: ${show(a)}`);
    const now = new Set(d.arrows.map((a) => a.hash));
    for (const a of approved.arrows) if (!now.has(a.hash) && a.answer === "allowed") problems.push(`approved arrow is gone: ${a.hash.slice(0, 12)}`);
    if (approved.refusals) {
        const knownRefusals = new Set(approved.refusals.map((r) => r.hash));
        const nowRefusals = new Set((d.refusals ?? []).map((r) => r.hash));
        for (const r of d.refusals ?? []) if (!knownRefusals.has(r.hash)) problems.push(`refusal changed (new): ${process.env.CI ? r.hash.slice(0, 12) : `${r.hash.slice(0, 12)} ${r.key}`}`);
        for (const h of knownRefusals) if (!nowRefusals.has(h)) problems.push(`refusal changed (gone): ${h.slice(0, 12)}`);
    }
    const open = approved.arrows.filter((a) => a.answer === "should not exist" && now.has(a.hash)).length;
    const fixed = approved.arrows.filter((a) => a.answer === "should not exist" && !now.has(a.hash)).length;
    const notSure = approved.arrows.filter((a) => a.answer === "not sure" && now.has(a.hash)).length;
    return {problems, open, fixed, notSure};
}

module.exports = {build, mermaid, compare, project, hashOf, kindOf};
