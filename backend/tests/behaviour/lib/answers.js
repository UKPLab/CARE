"use strict";
/**
 * What people said, and what follows from it. One file for each map:
 *   questions     {id: {question, by, parts: {situation: yes/no/unsure}, second: {by, parts}, shown, changedAfterResult}}
 *   combinations  {"edit/who=tom+when=closed": {answer, by, second}}
 *   effects       {action: [{lines, judged: right/wrong, by, runs}]}   a change that CARE made, and if it is correct
 *   refusals      {run: error key}   why CARE refused, so that a refusal for another reason is noticed
 *   reasons       {name: {reason, by}}   reasons of the map that a person approved
 */
const {questionsOf, coversOf, partsOf, combinations, deviations, expected, isBase, ruleOf, runName, singleRuns} = require("./engine.js");

const emptyAnswers = () => ({questions: {}, combinations: {}, effects: {}, refusals: {}, reasons: {}});
const sortedKey = (name) => partsOf(name).sort().join(" + ");
const isCombination = (name) => name.includes("+");

/** An answer counts only for the wording that the person read. */
const isReworded = (q, entry) => Boolean(entry) && entry.question !== q.text;

/** The answer of the first person, without the check by a second person: cover -> yes/no/unsure */
function firstAnswers(map, saved) {
    const out = {};
    for (const q of questionsOf(map)) {
        const entry = saved.questions[q.id];
        for (const c of coversOf(q)) out[c] = entry && !isReworded(q, entry) ? entry.parts[c] ?? "unsure" : "unsure";
    }
    for (const [name, a] of Object.entries(saved.combinations)) out[name] = a.answer;
    return withoutContradictions(out).by;
}

/** "Nobody may do this action" and "it is allowed in this case" cannot both be true. */
function withoutContradictions(by) {
    const out = {...by};
    const contradictions = new Set();
    for (const c of Object.keys(by)) {
        const base = `${c.split("/")[0]}/always`;
        const exact = Object.keys(by).some((x) => isCombination(x) && sortedKey(x) === [base, c].sort().join(" + "));
        if (!isBase(c) && !isCombination(c) && by[c] === "yes" && by[base] === "no" && !exact) {
            out[c] = "unsure";
            contradictions.add(c);
        }
    }
    return {by: out, contradictions};
}

/** Only answers that count as a rule: {by: cover -> yes/no/unsure, why: cover -> why it does not count yet} */
function decided(map, saved) {
    const by = {};
    const why = {};
    const needsSecond = (entry) => (!entry.second ? "needs a second person" : null);
    for (const q of questionsOf(map)) {
        const entry = saved.questions[q.id];
        for (const c of coversOf(q)) {
            const value = entry?.parts[c];
            why[c] = !entry ? "not answered"
                : isReworded(q, entry) ? "the question has a new wording"
                : value === undefined ? "this situation is new in the question"
                : value === "unsure" ? "not sure"
                : q.risky && needsSecond(entry) ? needsSecond(entry)
                : entry.second && entry.second.parts[c] !== value ? "two people disagree"
                : null;
            by[c] = why[c] ? "unsure" : value;
        }
    }
    for (const [name, a] of Object.entries(saved.combinations)) {
        const person = `/${map.personFactor ?? "who"}=`;
        why[name] = a.answer === "unsure" ? "not sure"
            : partsOf(name).some((p) => p.includes(person)) && needsSecond(a) ? needsSecond(a)
            : a.second && a.second.answer !== a.answer ? "two people disagree" : null;
        by[name] = why[name] ? "unsure" : a.answer;
    }
    const checked = withoutContradictions(by);
    checked.contradictions.forEach((c) => { why[c] = "contradicts the answer that nobody may do this action"; });
    return {by: checked.by, why};
}

/** Combinations that the answers do not decide, although each single situation has an answer: [name] */
function undecidedCombinations(map, by) {
    const names = new Set();
    for (const [id, action] of Object.entries(map.actions)) {
        for (const situation of combinations(action.factors)) {
            const devs = deviations(map, id, situation);
            const parts = devs.filter((d) => !isBase(d));
            if (parts.length < 2 || devs.some((d) => (by[d] ?? "unsure") === "unsure")) continue;
            if (expected(map, {deviations: devs, rule: ruleOf(map, id)}, by) === null) names.add(runName({action: ruleOf(map, id), deviations: devs}));
        }
    }
    return [...names];
}

/** Has a person said that this change is correct? "right", "wrong", "changed" (it was different before), or null. */
function judgement(saved, run) {
    const list = saved.effects[run.rule] ?? [];
    const text = JSON.stringify(run.lines);
    const before = list.find((e) => e.runs.includes(runName(run)));
    if (before) return JSON.stringify(before.lines) === text ? before.judged : before.judged === "wrong" ? null : "changed";
    return list.find((e) => JSON.stringify(e.lines) === text)?.judged ?? null;
}

/** Save the judgement about a change. It is valid for every decided situation with exactly the same change. */
function judge(map, saved, results, run, judged, by) {
    const text = JSON.stringify(run.lines);
    const list = (saved.effects[run.rule] ?? []).map((e) => ({...e, runs: e.runs.filter((r) => r !== runName(run))}))
        .filter((e) => JSON.stringify(e.lines) !== text && e.runs.length);
    saved.effects[run.rule] = [...list, {lines: run.lines, judged, by, runs: [runName(run)]}];
    rememberRuns(map, saved, results);
}

/** Adds the names of decided situations to the judged changes, and saves why CARE refused. */
function rememberRuns(map, saved, results) {
    const by = firstAnswers(map, saved);
    for (const run of results.filter((r) => r.single)) {
        const wanted = expected(map, run, by);
        const name = runName(run);
        if (wanted === false && !run.allowed && run.reply?.key) saved.refusals[name] ??= run.reply.key;
        if (wanted !== true || !run.allowed) continue;
        const known = saved.effects[run.rule] ?? [];
        if (known.some((e) => e.runs.includes(name))) continue;
        known.find((e) => JSON.stringify(e.lines) === JSON.stringify(run.lines))?.runs.push(name);
    }
}

/** Runs whose change nobody judged yet, one for each different change. Only for situations that must work. */
function changesToJudge(map, saved, results, rules) {
    const by = firstAnswers(map, saved);
    const seen = new Set();
    return results.filter((r) => {
        const text = JSON.stringify([r.rule, r.lines]);
        if (!r.single || map.actions[r.action].reads || (rules && !rules.has(r.rule))) return false;
        if (!r.allowed || expected(map, r, by) !== true || seen.has(text) || ["right", "wrong"].includes(judgement(saved, r))) return false;
        seen.add(text);
        return true;
    });
}

/** Save answers: list = [[cover or combination, value]]. Returns the questions and combinations that changed. */
function saveAnswers(map, saved, list, {by, second = false}) {
    if (!by) throw new Error("Who answers? Add --by <name>. Nothing was saved.");
    const touched = new Set();
    for (const [name, value] of list) {
        const q = questionsOf(map).find((x) => coversOf(x).includes(name));
        if (!q && !isCombination(name)) throw new Error(`No question or part "${name}". Nothing was saved.`);
        if (!q) {
            partsOf(name).forEach((p) => {
                if (!questionsOf(map).some((x) => coversOf(x).includes(p))) throw new Error(`No situation "${p}". Nothing was saved.`);
            });
            const key = Object.keys(saved.combinations).find((k) => sortedKey(k) === sortedKey(name)) ?? name;
            const old = saved.combinations[key];
            if (second) {
                if (!old || old.by === by) throw new Error(`"${key}" needs an answer of another person first. Nothing was saved.`);
                old.second = {by, answer: value};
            } else {
                saved.combinations[key] = {answer: value, by, ...(old && old.answer !== value && old.answer !== "unsure" ? {changedAfterResult: true} : {})};
            }
            touched.add(key);
            continue;
        }
        const old = saved.questions[q.id];
        if (second) {
            if (!old || isReworded(q, old)) throw new Error(`"${q.id}" needs an answer of the first person first. Nothing was saved.`);
            if (old.by === by) throw new Error(`${by} is already the first person for "${q.id}". Nothing was saved.`);
            old.second = old.second?.by === by ? old.second : {by, parts: {}};
            old.second.parts[name] = value;
        } else {
            const entry = old && !isReworded(q, old) ? old : {question: q.text, by, parts: {}, shown: [], ...(old ? {earlier: old.parts} : {})};
            const before = entry.parts[name];
            if (entry.shown.includes(name) && before !== value) {
                entry.changedAfterResult = [...new Set([...(entry.changedAfterResult ?? []), name])];
            }
            if (before !== value) delete entry.second;
            entry.parts[name] = value;
            entry.by = by;
            saved.questions[q.id] = entry;
        }
        touched.add(q);
    }
    return [...touched];
}

/** From now on, a change of these answers is marked, because the person saw the result. */
function markShown(saved, q, covers) {
    const entry = saved.questions[q.id];
    entry.shown = [...new Set([...entry.shown, ...covers])];
}

/** All reasons of a map with a fixed name: {name: reason} */
const reasonsOf = (map) => ({...map.skip, ...map.notTried});

/** Reasons that nobody approved, or that changed after the approval. */
const openReasons = (map, saved) => Object.entries(reasonsOf(map))
    .filter(([name, reason]) => saved.reasons[name]?.reason !== reason).map(([name, reason]) => ({name, reason}));

function approveReasons(map, saved, names, by) {
    if (!by) throw new Error("Who approves? Add --by <name>. Nothing was saved.");
    if (Object.values(saved.questions).some((q) => q.by === by)) throw new Error(`${by} answered the questions. A second person must approve the reasons.`);
    const all = reasonsOf(map);
    for (const name of names) {
        if (!(name in all)) throw new Error(`No reason "${name}". Nothing was saved.`);
    }
    names.forEach((name) => { saved.reasons[name] = {reason: all[name], by}; });
}

/** The answer and the run of each part of a question: [{cover, answer, run}] */
const compare = (map, saved, results, q) => {
    const by = firstAnswers(map, saved);
    return coversOf(q).flatMap((cover) => singleRuns(results, cover).map((run) => ({cover, answer: by[cover], run})));
};

module.exports = {
    emptyAnswers, isReworded, firstAnswers, decided, undecidedCombinations, judgement, judge, rememberRuns, changesToJudge,
    saveAnswers, markShown, openReasons, reasonsOf, approveReasons, compare, isCombination,
};
