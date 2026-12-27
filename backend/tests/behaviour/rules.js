"use strict";
/**
 * Runs the saved answers as tests (Node's test runner, like the frontend tests).
 *   make behaviour-test            all maps, each one in its own process, so that they cannot affect each other
 *   make behaviour-test MAP=study_session    one map
 * Everything that no person decided is a todo: visible, but not a failure.
 */
const {spawnSync} = require("node:child_process");
const {names, loadMap, loadAnswers} = require("./lib/files.js");

const name = process.env.BEHAVIOUR_MAP;
if (!name) {
    const failed = (process.env.MAP ? [process.env.MAP] : names()).filter((n) => {
        console.log(`\n═══ ${n} ═══`);
        return spawnSync(process.execPath, ["--test", "--test-reporter=spec", __filename], {stdio: "inherit", env: {...process.env, BEHAVIOUR_MAP: n}}).status !== 0;
    });
    console.log(failed.length ? `\nFAILED: ${failed.join(", ")}` : "\nNothing failed.");
    process.exit(failed.length ? 1 : 0);
}

const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const {startWorld} = require("./lib/world.js");
const {runMap, checkQuestions, expected, singleRuns, questionsOf, coversOf, runName} = require("./lib/engine.js");
const {decided, undecidedCombinations, judgement, openReasons} = require("./lib/answers.js");
const {checkMap} = require("./lib/gaps.js");
const {startWatching, takeCalls, stopCoverage, findMissing} = require("./lib/missing.js");

console.log = () => {}; // CARE prints every refused request
const map = loadMap(name);
const saved = loadAnswers(name);
const {by, why} = decided(map, saved);
const reads = (run) => map.actions[run.action].reads;
const show = (run) => JSON.stringify({situation: run.situation, outcome: run.outcome, reply: run.reply, changes: run.lines}, null, 1);
const list = (runs) => runs.map((r) => runName(r));
let world;
let results = [];
let missing;

before(async () => {
    checkQuestions(map);
    startWatching();
    world = await startWorld();
    takeCalls();
    results = await runMap(map, world);
    missing = findMissing(map, {models: world.models, unreached: stopCoverage(), calls: takeCalls(), results, sent: world.sent});
});
after(async () => {
    await world?.stop();
    setTimeout(() => process.exit(), 200).unref(); // CARE leaves timers open, like jest --forceExit
});

/** An allowed write must make the change that a person confirmed. */
function checkChange(t, run) {
    const judged = judgement(saved, run);
    if (judged === null) return t.todo(`${runName(run)}: nobody confirmed the change that CARE makes`);
    assert.equal(judged, "right", `${judged === "wrong" ? "a person said that this change is wrong" : "the change is not the one that a person confirmed"}\n${show(run)}`);
}

test("every other place that writes to the tables is in the map", () => checkMap(map));

test("every situation, combination, and event is tried, or has a reason", () => {
    assert.deepEqual({open: missing.open, outdated: missing.outdated}, {open: [], outdated: []}, `see: make behaviour-ask MAP=${name} ARGS=--missing`);
});

const unchecked = openReasons(map, saved).length;
if (unchecked) test.todo(`${unchecked} reasons why something is not tested: a second person must check them (ARGS=--reasons)`);

test("CARE answers every message without an unexpected error", () => {
    assert.deepEqual(list(results.filter((r) => ["silent", "crashed"].includes(r.outcome))), []);
});

test("a refused message, or a read, changes nothing in any table", () => {
    assert.deepEqual(results.filter((r) => (reads(r) || r.reply?.ok === false) && r.lines.length).map((r) => [runName(r), r.lines]), []);
});

for (const [id, action] of Object.entries(map.actions).filter(([, a]) => !a.alwaysAsk && !map.actions[a.sameRuleAs]?.alwaysAsk)) {
    if (Object.keys(action.factors).some((f) => !(f in action.normal))) continue; // every case of this action is a question
    test(`${id}: the normal case works`, (t) => {
        const run = results.find((r) => r.action === id && !r.deviations.length);
        assert.ok(run.allowed, show(run));
        if (!action.reads) checkChange(t, run);
    });
}

const covers = [...questionsOf(map).flatMap(coversOf), ...Object.keys(saved.combinations)];
for (const cover of new Set(covers)) {
    if (by[cover] === "unsure") {
        test.todo(`${cover}: ${why[cover]}`);
        continue;
    }
    test(`${cover} must be ${by[cover] === "yes" ? "allowed" : "blocked"}`, (t) => {
        const runs = singleRuns(results, cover);
        assert.ok(runs.length, "no run has this combination");
        for (const run of runs) {
            assert.equal(run.allowed, by[cover] === "yes", show(run));
            if (reads(run)) continue;
            if (run.allowed) {
                checkChange(t, run);
            } else if (run.outcome === "refused") {
                const before = saved.refusals[runName(run)];
                if (before) assert.equal(run.reply.key, before, `CARE now refuses this for another reason\n${show(run)}`);
            } else {
                assert.equal(run.outcome, "ignored", show(run));
            }
        }
    });
}

test("combinations follow the same rules", () => {
    const wrong = results.filter((r) => !r.single && expected(map, r, by) !== null && r.allowed !== expected(map, r, by));
    assert.deepEqual(list(wrong), []);
    const changes = results.filter((r) => !r.single && r.allowed && !reads(r) && expected(map, r, by) === true
        && (saved.effects[r.rule] ?? []).some((e) => e.judged === "wrong" && JSON.stringify(e.lines) === JSON.stringify(r.lines)));
    assert.deepEqual(list(changes), [], "a person said that this change is wrong");
});

for (const combination of undecidedCombinations(map, by)) test.todo(`${combination}: the answers do not decide this combination`);
