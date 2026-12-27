"use strict";
/**
 * Runs the saved answers as tests (Node's test runner, like the frontend tests).
 *   npm run behaviour:test
 * An answer "not sure", or two people who disagree, becomes a todo: visible, but not a failure.
 */
const {test, describe, before, after} = require("node:test");
const assert = require("node:assert/strict");
const {startWorld} = require("./lib/world.js");
const {runMap, checkQuestions, answersByDeviation, expected} = require("./lib/engine.js");
const {eventGaps} = require("./lib/gaps.js");
const {names, loadMap, loadAnswers} = require("./lib/files.js");

console.log = () => {}; // CARE prints every refused request

describe("behaviour rules", () => {
    let world;
    before(async () => { world = await startWorld(); });
    after(async () => {
        await world?.stop();
        setTimeout(() => process.exit(), 200).unref(); // CARE leaves timers open, like jest --forceExit
    });

    for (const name of names()) {
        const map = loadMap(name);
        const answers = loadAnswers(name);
        const undecided = (q) => !answers[q.id] || answers[q.id].second === "differs";
        const decidedAnswers = Object.fromEntries(Object.entries(answers).filter(([, a]) => a.second !== "differs"));
        const by = answersByDeviation(map, decidedAnswers);

        describe(name, () => {
            let results;
            before(async () => { results = await runMap(map, world); });

            test("every situation has a question", () => checkQuestions(map));

            test("every event of the socket file is in the map", () => assert.deepEqual(eventGaps(map), []));

            test("the normal cases work", () => {
                const broken = results.filter((r) => r.deviations.length === 0 && !r.allowed);
                assert.deepEqual(broken.map((r) => r.action), []);
            });

            for (const q of map.batches.flatMap((b) => b.questions)) {
                for (const d of q.covers) {
                    const answer = undecided(q) ? "unsure" : by[d];
                    if (answer === "unsure") {
                        test.todo(`${d}: ${q.text}`);
                        continue;
                    }
                    test(`${d} must be ${answer === "yes" ? "allowed" : "blocked"}`, () => {
                        const run = results.find((r) => r.deviations.includes(d)
                            && r.deviations.filter((x) => x !== d && !x.endsWith("/always")).length === 0);
                        assert.equal(run.allowed, answer === "yes", JSON.stringify({situation: run.situation, changes: run.changes}));
                        const effect = answers[q.id].effects?.[d];
                        const changed = [...new Set(run.changes.map((c) => `${c.table}.${c.field}`))].sort();
                        if (Array.isArray(effect)) assert.deepEqual(changed, effect);
                        if (effect?.wrong) assert.notDeepEqual(changed, effect.wrong, "allowed, but it changes the wrong fields");
                    });
                    const reads = map.actions[d.split("/")[0]].reads;
                    if (answer === "yes" && !reads && typeof (answers[q.id].effects?.[d] ?? "unsure") === "string") test.todo(`${d}: is allowed, but the change is not confirmed`);
                }
            }

            test("combinations follow the same rules", () => {
                const wrong = results.filter((r) => r.deviations.filter((d) => !d.endsWith("/always")).length > 1
                    && expected(r, by) !== null && r.allowed !== expected(r, by));
                assert.deepEqual(wrong.map((r) => r.deviations.join(" + ")), []);
            });
        });
    }
});
