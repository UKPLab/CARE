const {
    calculateAssessmentScore,
    configurationFromDefinition,
    localizedText,
    mergeAssessmentSources,
    normalizeAiAssessment,
    pickScoresFromGradeRows,
    scoresByOccurrence,
} = require("../index");

/** Optional point bounds, the language fallback and AI answers of versioned assessments (issue #489). */

const rubric = (extra, ...criteria) => ({
    name: "R", calculation: "sum", ...extra,
    criteria: criteria.map(([minPoints, maxPoints], index) => ({name: `C${index}`, minPoints, maxPoints})),
});
const score = (config, scores) => calculateAssessmentScore({rubrics: [config]}, scores);
/** [rubric min, rubric max, rubric score] with all criteria of the first rubric set to `value` */
const outcome = (config, value) => {
    const scores = Object.fromEntries(config.criteria.map((criterion) => [criterion.name, value]));
    const {rubrics} = score(config, scores);
    return [rubrics.R.min, rubrics.R.max, rubrics.R.score];
};

describe("optional rubric bounds", () => {
    test("a configured minimum above the reachable maximum raises the derived maximum", () => {
        const config = rubric({minPoints: 2}, [0, 1]);
        expect(outcome(config, 0)).toEqual([2, 2, 2]);
        expect(outcome(config, 1)).toEqual([2, 2, 2]);
        const result = score(config, {C0: 1});
        expect([result.total_min_points, result.total_max_points, result.achieved_points]).toEqual([2, 2, 2]);
    });

    test("a configured maximum below the reachable minimum lowers the derived minimum", () => {
        expect(outcome(rubric({maxPoints: 1}, [3, 5]), 4)).toEqual([1, 1, 1]);
    });

    test("Base + Adjustments without bounds derives them from the default points", () => {
        const config = rubric({calculation: "max", defaultPoints: 5}, [-2, 0]);
        expect([-2, -1, 0].map((value) => outcome(config, value))).toEqual([[3, 5, 3], [3, 5, 4], [3, 5, 5]]);
        const result = score(config, {});
        expect([result.total_min_points, result.total_max_points, result.achieved_points]).toEqual([3, 5, 5]);
    });

    test("Base + Adjustments never goes below zero, in the score and in the derived bounds", () => {
        expect(outcome(rubric({calculation: "max", defaultPoints: 1}, [-4, 2]), -4)).toEqual([0, 3, 0]);
        expect(outcome(rubric({calculation: "max"}, [-4, -1]), -2)).toEqual([0, 0, 0]);
    });

    test.each([
        // calculation, rubric bounds, criterion value, [min, max, score] with criterion range -2..3 and default 4
        ["sum", {minPoints: 0, maxPoints: 10}, -2, [0, 10, 0]],
        ["sum", {minPoints: -1}, -2, [-1, 3, -1]],
        ["sum", {maxPoints: 1}, 3, [-2, 1, 1]],
        ["sum", {}, -2, [-2, 3, -2]],
        ["sum", {minPoints: 0, maxPoints: 0}, 3, [0, 0, 0]],
        ["sum", {minPoints: 0}, -2, [0, 3, 0]],
        ["sum", {maxPoints: 0}, 3, [-2, 0, 0]],
        ["min", {maxPoints: 2}, 3, [-2, 2, 2]],
        ["min", {}, -2, [-2, 3, -2]],
        ["max", {minPoints: 0, maxPoints: 10}, -2, [0, 10, 2]],
        ["max", {minPoints: 3}, -2, [3, 7, 3]],
        ["max", {maxPoints: 5}, 3, [2, 5, 5]],
        ["max", {}, 3, [2, 7, 7]],
        ["max", {minPoints: 9}, 0, [9, 9, 9]],
        ["max", {maxPoints: 1}, 0, [1, 1, 1]],
        ["unknown", {}, 1, [-2, 3, 1]],
    ])("%s with %j and a criterion score of %d", (calculation, bounds, value, expected) => {
        expect(outcome(rubric({calculation, defaultPoints: 4, ...bounds}, [-2, 3]), value)).toEqual(expected);
    });

    test("empty rubrics reach 0 unless a configured bound says otherwise", () => {
        for (const calculation of ["sum", "max"]) {
            expect(outcome(rubric({calculation, defaultPoints: 5}), 0)).toEqual([0, 0, 0]);
            expect(outcome(rubric({calculation, minPoints: 2}), 0)).toEqual([2, 2, 2]);
            expect(outcome(rubric({calculation, maxPoints: -1}), 0)).toEqual([-1, -1, -1]);
        }
    });

    test("contradictory stored bounds: the maximum counts, as it did for the score, and is reported for both", () => {
        const result = score(rubric({minPoints: 5, maxPoints: 2}, [0, 3]), {C0: 3});
        expect([result.rubrics.R.min, result.rubrics.R.max, result.rubrics.R.score]).toEqual([2, 2, 2]);
        expect(result.warnings.some((warning) => warning.includes("above maxPoints"))).toBe(true);
    });

    test("a bonus rubric uses its effective bounds and adds nothing to the totals", () => {
        const main = {name: "Main", calculation: "sum", criteria: [{name: "A", minPoints: 0, maxPoints: 10}]};
        const bonus = {name: "B", calculation: "max", defaultPoints: 2, isBonus: true, criteria: [{name: "X", minPoints: -1, maxPoints: 0}]};
        const result = calculateAssessmentScore({rubrics: [main, bonus]}, {A: 4});
        expect(result.rubrics.B).toMatchObject({min: 1, max: 2, score: 2});
        expect([result.total_min_points, result.total_max_points, result.achieved_points]).toEqual([0, 10, 6]);
    });

    test("a criterion with one bound is not clamped against an assumed 0 on the other side", () => {
        expect(outcome(rubric({}, [2, null]), 0)).toEqual([2, 2, 2]);
        expect(outcome(rubric({}, [null, -2]), 0)).toEqual([-2, -2, -2]);
        const criterion = {id: 1, name: {en: "C"}, minPoints: 2, maxPoints: null, scoringOptions: []};
        const config = configurationFromDefinition({rubrics: [{id: 1, rubric: {criteria: [
            {id: 1, criterion}, {id: 2, criterion: {...criterion, minPoints: null, maxPoints: -3}},
        ]}}]});
        expect(config.rubrics[0].criteria.map((entry) => [entry.minPoints, entry.maxPoints])).toEqual([[2, 2], [-3, -3]]);
    });
});

describe("language fallback", () => {
    test("the wanted language, English, then the first code in alphabetical order; blank text is missing", () => {
        expect(localizedText({en: "English", de: "Deutsch"}, "de")).toBe("Deutsch");
        expect(localizedText({en: "English", de: " "}, "de")).toBe("English");
        expect(localizedText({it: "Italiano", fr: "Français", es: "Español"}, "de")).toBe("Español");
        expect(localizedText({fr: "Français", de: "Deutsch", en: "\n"}, "es")).toBe("Deutsch");
        for (const nothing of [{}, {en: " "}, "  ", null, undefined, 3, ["a"]]) {
            expect(localizedText(nothing, "de")).toBe("");
        }
        expect(localizedText("plain", "de")).toBe("plain");
    });
});

describe("AI answers of versioned assessments", () => {
    const criterion = (id, name) => ({id, name, minPoints: 0, maxPoints: 5, scoringOptions: []});
    const definition = {
        rubrics: [{id: 9, rubric: {name: {en: "Main"}, calculation: "sum", criteria: [
            {id: 1, criterionPositionInRubric: 1, criterion: criterion(1, {en: "Clarity", de: "Klarheit"})},
            {id: 2, criterionPositionInRubric: 2, criterion: criterion(2, {en: "Twice"})},
            {id: 3, criterionPositionInRubric: 3, criterion: criterion(3, {en: "Twice"})},
        ]}}],
    };

    test("an answer with the occurrence key counts in exports, whatever its name says", () => {
        const scores = pickScoresFromGradeRows([{key: "aiHook_1", value: [{key: "9:2", criterion: "Twice", score: 4}, {name: "Plain", score: 1}]}]);
        expect(scores).toEqual({"9:2": 4, Plain: 1});
        expect(calculateAssessmentScore(configurationFromDefinition(definition), scores).achieved_points).toBe(4);
    });

    test("an answer by name counts for the one criterion of that name, also by its English name in another language", () => {
        const config = configurationFromDefinition(definition, "de");
        expect(config.rubrics[0].criteria[0]).toMatchObject({name: "Klarheit", promptName: "Clarity"});
        expect(configurationFromDefinition(definition).rubrics[0].criteria[0]).not.toHaveProperty("promptName");
        expect(scoresByOccurrence(config, {Clarity: 3, Twice: 2})).toEqual({"9:1": 3, Twice: 2});
        expect(scoresByOccurrence(config, {Klarheit: 2})).toEqual({"9:1": 2});
        expect(scoresByOccurrence(config, {"9:1": 1, Clarity: 5})).toEqual({"9:1": 1, Clarity: 5});
        const state = mergeAssessmentSources(config, {}, {ai: normalizeAiAssessment([{criterion: "Clarity", score: 3}, {criterion: "Twice", score: 2}])});
        expect([state["9:1"].currentScore, state["9:2"].currentScore, state["9:3"].currentScore]).toEqual([3, 0, 0]);
    });

    test("legacy configurations keep their name-keyed scores", () => {
        const legacy = {rubrics: [{name: "R", criteria: [{name: "A"}]}]};
        expect(scoresByOccurrence(legacy, {A: 1})).toEqual({A: 1});
    });
});
