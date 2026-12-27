"use strict";
/**
 * Runs every action of a map in every situation and compares the database before and after.
 * The engine knows nothing about a specific socket file. All of that is in the map.
 */

/** All combinations of the factors, e.g. {who:[a,b], study:[x,y]} -> 4 situations. */
function combinations(factors) {
    return Object.entries(factors).reduce(
        (list, [factor, values]) => list.flatMap((c) => Object.keys(values).map((v) => ({...c, [factor]: v}))),
        [{}]
    );
}

const plain = (v) => (v instanceof Date ? v.toISOString() : v);

/** Differences between two snapshots {table: rows}. updatedAt is noise and is left out. */
function diff(before, after) {
    const changes = [];
    for (const table of Object.keys(after)) {
        const old = new Map(before[table].map((r) => [r.id, r]));
        for (const row of after[table]) {
            const prev = old.get(row.id);
            old.delete(row.id);
            if (!prev) {
                changes.push({table, field: "new row", before: null, after: row.id});
                continue;
            }
            for (const field of Object.keys(row)) {
                if (field !== "updatedAt" && plain(row[field]) !== plain(prev[field])) {
                    changes.push({table, field, before: plain(prev[field]), after: plain(row[field])});
                }
            }
        }
        for (const id of old.keys()) changes.push({table, field: "row removed", before: id, after: null});
    }
    return changes;
}

/** What changed, with the number of rows: ["comment.deleted (2)"]. So one deleted row and two are not the same. */
function changedFields(run) {
    const count = {};
    for (const c of run.changes) count[`${c.table}.${c.field}`] = (count[`${c.table}.${c.field}`] ?? 0) + 1;
    return Object.entries(count).map(([field, rows]) => `${field} (${rows})`).sort();
}

/** Everything in this situation that is not the normal case, as "action/factor=value". */
function deviations(actionId, action, situation) {
    const list = Object.entries(situation)
        .filter(([factor, value]) => value !== action.normal[factor])
        .map(([factor, value]) => `${actionId}/${factor}=${value}`);
    return action.alwaysAsk ? [`${actionId}/always`, ...list] : list;
}

async function runMap(map, world) {
    const results = [];
    for (const [actionId, action] of Object.entries(map.actions)) {
        for (const situation of combinations(action.factors)) {
            const pick = Object.fromEntries(Object.entries(situation).map(([f, v]) => [f, action.factors[f][v]]));
            const ctx = await action.arrange(world, pick);
            const before = await map.snapshot(world, ctx);
            const reply = await action.act(world, ctx, pick);
            const after = await map.snapshot(world, ctx);
            const changes = diff(before, after);
            results.push({
                action: actionId, situation, deviations: deviations(actionId, action, situation),
                // For a write, the database decides. For a read, the received data decides.
                allowed: action.reads ? reply.received === true : changes.length > 0,
                reply, changes,
                replyDisagrees: !action.reads && reply.ok !== changes.length > 0,
            });
        }
    }
    return results;
}

/** Each deviation must belong to exactly one question, so nothing is forgotten. */
function checkQuestions(map) {
    const asked = map.batches.flatMap((b) => b.questions.flatMap((q) => q.covers));
    const all = new Set();
    for (const [id, action] of Object.entries(map.actions)) {
        for (const s of combinations(action.factors)) deviations(id, action, s).forEach((d) => all.add(d));
    }
    const problems = [...all].filter((d) => !asked.includes(d)).map((d) => `no question for ${d}`);
    problems.push(...asked.filter((d) => !all.has(d)).map((d) => `question for unknown case ${d}`));
    problems.push(...asked.filter((d, i) => asked.indexOf(d) !== i).map((d) => `two questions for ${d}`));
    if (problems.length) throw new Error(`The map is not complete:\n  ${problems.join("\n  ")}`);
}

/**
 * Answer per deviation: "yes" (must work), "no" (must never work) or "unsure".
 * If an action must never work at all ("<action>/always" is "no"), this wins over every other answer.
 */
function answersByDeviation(map, answers) {
    const out = {};
    for (const q of map.batches.flatMap((b) => b.questions)) {
        const a = answers[q.id];
        if (!a) continue;
        for (const d of q.covers) out[d] = a.split?.[d] ?? a.answer;
    }
    for (const d of Object.keys(out)) if (out[`${d.split("/")[0]}/always`] === "no") out[d] = "no";
    return out;
}

/**
 * What a combination should do: one "no" blocks it, all "yes" allows it.
 * Questions are about the normal person of an action. So a "no" for Anna does not decide
 * the same situation for Tom, unless Tom may never do the action.
 * Returns true, false, or null when the answers do not decide it.
 */
function expected(result, byDeviation) {
    const person = result.deviations.find((d) => d.includes("/who="));
    if (person && byDeviation[person] === "no") return false;
    const a = result.deviations.map((d) => byDeviation[d]);
    if (a.includes("no")) return person ? null : false;
    return a.every((x) => x === "yes") ? true : null;
}

module.exports = {runMap, changedFields, checkQuestions, combinations, diff, answersByDeviation, expected};
