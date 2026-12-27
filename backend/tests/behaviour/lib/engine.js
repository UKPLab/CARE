"use strict";
/**
 * Runs every action of a map in every situation and records what CARE did.
 * The engine knows nothing about a specific socket file. All of that is in the map.
 */
const {describe} = require("./changes.js");
const {takeFunctions} = require("./conditions.js");

const LATE = 250; // ms to wait for writes and messages that come after the reply

/** All combinations of the factors, e.g. {who:[a,b], study:[x,y]} -> 4 situations. */
function combinations(factors) {
    return Object.entries(factors).reduce(
        (list, [factor, values]) => list.flatMap((c) => Object.keys(values).map((v) => ({...c, [factor]: v}))),
        [{}]
    );
}

/** An action can follow the rules of another action: it is a second way to do the same thing. */
const ruleOf = (map, actionId) => map.actions[actionId].sameRuleAs ?? actionId;
const isBase = (d) => d.endsWith("/always");

/** Everything in this situation that is not the normal case, as "action/factor=value". */
function deviations(map, actionId, situation) {
    const action = map.actions[actionId];
    const rule = ruleOf(map, actionId);
    const list = Object.entries(situation)
        .filter(([factor, value]) => value !== action.normal[factor])
        .map(([factor, value]) => `${rule}/${factor}=${value}`);
    return map.actions[rule].alwaysAsk ? [`${rule}/always`, ...list] : list;
}

/**
 * What happened:
 *   allowed   a write changed a table of the map, or a read delivered the data
 *   refused   CARE answered with one of its own error messages
 *   ignored   CARE said OK, but nothing changed or the data was not in the answer
 *   crashed   CARE answered with an unexpected error
 *   silent    no answer within 5 seconds
 */
function outcomeOf(allowed, reply) {
    if (allowed) return "allowed";
    if (!reply || reply.ok === null) return "silent";
    if (reply.ok) return "ignored";
    return reply.key ? "refused" : "crashed";
}

async function runMap(map, world) {
    const results = [];
    const main = map.tables[0];
    await world.audit.take();
    for (const [actionId, action] of Object.entries(map.actions)) {
        for (const situation of combinations(action.factors)) {
            const pick = Object.fromEntries(Object.entries(situation).map(([f, v]) => [f, action.factors[f][v]]));
            const devs = deviations(map, actionId, situation);
            const single = devs.filter((d) => !isBase(d)).length <= 1;
            const ctx = await action.arrange(world, pick);
            const prepared = await world.audit.take();
            const actedAt = new Date();
            world.lastReply = null;
            // A combination does not wait for late messages: that would take minutes, and its single parts did wait.
            world.patient = single;
            world.mails.length = 0;
            world.moodle.length = 0;
            takeFunctions();
            const answer = await action.act(world, ctx, pick);
            if (single) await new Promise((r) => { setTimeout(r, LATE); });
            const rows = await world.audit.take();
            const reply = world.lastReply;

            const watched = (r) => !ctx.watch || (r.table === main && r.id === ctx.watch);
            // A row where only "updatedAt" is new did not really change.
            const changed = (r) => !r.old || !r.new || Object.keys(r.new).some((f) => f !== "updatedAt" && JSON.stringify(r.old[f]) !== JSON.stringify(r.new[f]));
            const own = rows.filter((r) => map.tables.includes(r.table) && watched(r) && changed(r));
            const mails = [...world.mails];
            const moodle = [...world.moodle];
            const allowed = action.happened ? action.happened({rows, mails, moodle, ctx, pick, reply, people: world.people})
                : action.reads ? answer.received === true : own.length > 0;
            const facts = {ctx, people: world.people, actedAt};
            results.push({
                action: actionId, rule: ruleOf(map, actionId), situation, deviations: devs, single,
                outcome: outcomeOf(allowed, reply), allowed, reply,
                lines: [...describe(ctx.watch ? own : rows, facts), ...mails.map((m) =>
                    `e-mail to ${Object.entries(world.people).find(([, p]) => p.email === m.to)?.[0] ?? "a person that the map does not name"}`), ...moodle.map((m) => `message to Moodle: ${m.method}`)],
                tables: [...new Set(rows.map((r) => r.table))],
                functions: takeFunctions(),
                moves: main && map.stateOf ? own.filter((r) => r.table === main && JSON.stringify(r.old) !== JSON.stringify(r.new))
                    .map((r) => ({from: r.old ? map.stateOf(r.old) : "[*]", to: r.new ? map.stateOf(r.new) : "[*]"})) : [],
                state: (() => {
                    const row = prepared.find((r) => r.table === main && r.new && (!ctx.watch || r.id === ctx.watch));
                    return row && map.stateOf ? map.stateOf(row.new) : "[*]";
                })(),
            });
        }
    }
    return results;
}

/** "edit/who=ben+comment=draft" -> ["edit/who=ben", "edit/comment=draft"]. One part stays one part. */
function partsOf(cover) {
    const [action, rest] = [cover.slice(0, cover.indexOf("/")), cover.slice(cover.indexOf("/") + 1)];
    return rest.split("+").map((r) => `${action}/${r}`);
}
const combinationKey = (parts) => [...parts].sort().join(" + ");

const questionsOf = (map) => map.batches.flatMap((b) => b.questions);
/** "covers" is a list with one situation, or an object {situation: "plain words for the developer"}. */
const coversOf = (q) => (Array.isArray(q.covers) ? q.covers : Object.keys(q.covers));

/** Name of one run: "finish/normal", "finish/who=ben", or "finish/who=ben+study=closed". */
function runName(run) {
    const parts = run.deviations.filter((d) => !isBase(d)).map((d) => d.slice(d.indexOf("/") + 1));
    const base = run.deviations.some(isBase) ? "always" : "normal";
    return `${run.action}/${parts.length ? parts.join("+") : base}`;
}

/** Each deviation must belong to exactly one question, so nothing is forgotten. */
function checkQuestions(map) {
    const asked = questionsOf(map).flatMap(coversOf);
    const all = new Set();
    for (const [id, action] of Object.entries(map.actions)) {
        for (const s of combinations(action.factors)) deviations(map, id, s).forEach((d) => all.add(d));
    }
    const problems = [...all].filter((d) => !asked.includes(d)).map((d) => `no question for ${d}`);
    problems.push(...asked.filter((c) => partsOf(c).some((d) => !all.has(d))).map((c) => `question for unknown case ${c}`));
    problems.push(...asked.filter((d, i) => asked.indexOf(d) !== i).map((d) => `two questions for ${d}`));
    problems.push(...questionsOf(map).filter((q) => Array.isArray(q.covers) && q.covers.length > 1)
        .map((q) => `question ${q.id} has more than one part: write "covers" as {situation: "plain words"}`));
    problems.push(...map.batches.filter((b) => b.questions.length > 5).map((b) => `batch "${b.title}" has more than 5 questions`));
    problems.push(...questionsOf(map).filter((q) => coversOf(q).length > 6).map((q) => `question ${q.id} has more than 6 parts`));
    if (problems.length) throw new Error(`The map is not complete:\n  ${problems.join("\n  ")}`);
}

/**
 * What a situation should do, from the answers: true (allowed), false (blocked), or null (not decided).
 *   1. An answer for exactly this combination wins.
 *   2. A "no" for the person wins over everything else.
 *   3. All "yes" means allowed.
 *   4. A "no" for a situation blocks it. But questions are about the normal person of an action, so a "no"
 *      for Anna does not decide the same situation for Tom.
 */
function expected(map, run, by) {
    const same = [combinationKey(run.deviations), combinationKey(run.deviations.filter((d) => !isBase(d)))];
    const exact = Object.keys(by).find((c) => c.includes("+") && same.includes(combinationKey(partsOf(c))));
    if (exact) return by[exact] === "unsure" ? null : by[exact] === "yes";
    const isPerson = (d) => d.startsWith(`${run.rule}/${map.personFactor ?? "who"}=`);
    const person = run.deviations.find(isPerson);
    if (person && by[person] === "no") return false;
    const a = run.deviations.map((d) => by[d]);
    if (a.includes("no")) return person ? null : false;
    return a.every((x) => x === "yes") ? true : null;
}

/** The runs where only this one thing is not normal. A second way to do the same thing gives a second run. */
const singleRuns = (results, cover) => {
    const wanted = combinationKey(partsOf(cover));
    return results.filter((r) => [r.deviations, r.deviations.filter((d) => !isBase(d))].some((list) => combinationKey(list) === wanted));
};

module.exports = {runMap, checkQuestions, combinations, deviations, expected, singleRuns, partsOf, questionsOf, coversOf, isBase, ruleOf, runName};
