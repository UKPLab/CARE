const {
    calculateAssessmentScore,
    buildScoresFromState,
    withDefaultCriterionStates,
    unsavedCriterionNames,
    mergeAssessmentSources,
    persistedAssessment,
    criterionKey,
    localizedText,
    configurationFromDefinition,
    normalizeAiAssessment,
    validAiScore,
} = require("../index");

/**
 * Versioned assessments (issue #489): occurrence keys, the bonus-rubric order fix and the adapter from the relational
 * definition to the configuration shape of the calculator.
 */

/** A definition as `assessmentGetDefinition` returns it: the same criterion version twice, in two rubric occurrences */
const definition = () => ({
    id: 70,
    name: {en: "Essay", de: "Aufsatz"},
    description: {},
    rubrics: [
        {
            id: 902, rubricPositionInAssessment: 2, rubricId: 20,
            rubric: {
                id: 20, name: {en: "Bonus"}, description: {}, calculation: "sum", minPoints: 0, maxPoints: 2, defaultPoints: null, isBonus: true,
                criteria: [{id: 5003, criterionPositionInRubric: 1, criterionId: 10, criterion: clarity()}],
            },
        },
        {
            id: 901, rubricPositionInAssessment: 1, rubricId: 21,
            rubric: {
                id: 21, name: {en: "Main", fr: "Principale"}, description: {en: "core"}, calculation: "sum", minPoints: null, maxPoints: 10, isBonus: false,
                criteria: [
                    {id: 5002, criterionPositionInRubric: 2, criterionId: 11, criterion: {id: 11, name: {en: "Clarity"}, minPoints: null, maxPoints: null, scoringOptions: [{points: 4, description: {}}, {points: -1, description: {}}]}},
                    {id: 5001, criterionPositionInRubric: 1, criterionId: 10, criterion: clarity()},
                ],
            },
        },
    ],
});
function clarity() {
    return {id: 10, name: {en: "Clarity", de: "Klarheit"}, description: {en: "clear"}, minPoints: 0, maxPoints: 5, settings: {weight: 2},
        scoringOptions: [{points: 5, description: {en: "very"}}, {points: 0, description: {en: "not", de: "nicht"}}]};
}

describe("criterionKey and localizedText", () => {
    test("the occurrence key wins, a legacy criterion is identified by its name", () => {
        expect(criterionKey({key: "1:2", name: "A"})).toBe("1:2");
        expect(criterionKey({name: "A"})).toBe("A");
        expect(criterionKey(null)).toBe("");
    });
    test("multilingual text falls back to English, then to any language", () => {
        expect(localizedText({en: "a", de: "b"}, "de")).toBe("b");
        expect(localizedText({en: "a"}, "fr")).toBe("a");
        expect(localizedText({de: "b"}, "fr")).toBe("b");
        expect(localizedText("plain", "de")).toBe("plain");
        expect(localizedText(null)).toBe("");
    });
});

describe("configurationFromDefinition", () => {
    test("rubrics and criteria in their stored order with occurrence keys, localized texts and association ids", () => {
        const config = configurationFromDefinition(definition(), "de");
        expect(config.name).toBe("Aufsatz");
        expect(config.rubrics.map((r) => [r.key, r.name, r.isBonus])).toEqual([["r901", "Main", false], ["r902", "Bonus", true]]);
        expect(config.rubrics[0].criteria.map((c) => [c.key, c.name, c.assessmentRubricId, c.rubricCriterionId])).toEqual([
            ["901:5001", "Klarheit", 901, 5001], ["901:5002", "Clarity", 901, 5002],
        ]);
        expect(config.rubrics[1].criteria[0].key).toBe("902:5003", "the same criterion version in another rubric is another occurrence");
        expect(config.rubrics[0].criteria[0].scoring).toEqual([{points: 0, description: "nicht"}, {points: 5, description: "very"}]);
        expect(config.rubrics[0].criteria[0].settings).toEqual({weight: 2});
    });
    test("a criterion without bounds takes the range of its scoring options; a rubric without a minimum keeps null", () => {
        const config = configurationFromDefinition(definition());
        expect([config.rubrics[0].criteria[1].minPoints, config.rubrics[0].criteria[1].maxPoints]).toEqual([-1, 4]);
        expect(config.rubrics[0].minPoints).toBeNull();
    });
});

describe("scores of versioned assessments", () => {
    test("two occurrences of the same criterion version keep separate scores", () => {
        const config = configurationFromDefinition(definition());
        const result = calculateAssessmentScore(config, {"901:5001": 5, "902:5003": 1, "901:5002": 2});
        expect(result.rubrics.r901.score).toBe(7);
        expect(result.rubrics.r902.score).toBe(1);
        expect(result.warnings.some((w) => w.includes("unknown"))).toBe(false);
    });

    test("bonus points count, the bonus maximum does not, and the order of the rubrics does not change the result", () => {
        const config = configurationFromDefinition(definition());
        const scores = {"901:5001": 5, "901:5002": 4, "902:5003": 2};
        const bonusLast = calculateAssessmentScore({rubrics: [...config.rubrics].reverse()}, scores);
        const bonusFirst = calculateAssessmentScore(config, scores);
        expect(bonusFirst.total_max_points).toBe(10);
        expect(bonusFirst.achieved_points).toBe(10);        // 9 + 2 bonus, capped at the maximum
        expect(bonusLast.achieved_points).toBe(bonusFirst.achieved_points);
        const partial = calculateAssessmentScore(config, {"901:5001": 3, "901:5002": 2, "902:5003": 2});
        expect(partial.achieved_points).toBe(7);            // 5 + 2: the bonus rubric was cut to 0 before the fix
    });

    test("states, unsaved names and persistence are keyed by occurrence; names are only for display", () => {
        const config = configurationFromDefinition(definition());
        const state = withDefaultCriterionStates(config, {});
        expect(Object.keys(state).sort()).toEqual(["901:5001", "901:5002", "902:5003"]);
        expect(unsavedCriterionNames(config, {...state, "901:5001": {...state["901:5001"], isSaved: true}})).toEqual(["Clarity", "Clarity"]);
        state["902:5003"] = {...state["902:5003"], currentScore: 2, isSaved: true};
        expect(buildScoresFromState(state)["902:5003"]).toBe(2);
        expect(Object.keys(persistedAssessment(state)).sort()).toEqual(["901:5001", "901:5002", "902:5003"]);
    });

    test("AI answers match by occurrence key; by name only when the name is unique", () => {
        const config = configurationFromDefinition(definition());
        const merged = mergeAssessmentSources(config, {}, {
            ai: [{key: "902:5003", assessment: "bonus ok", currentScore: 1}, {name: "Clarity", assessment: "ambiguous", currentScore: 3}],
        });
        expect(merged["902:5003"]).toMatchObject({assessment: "bonus ok", currentScore: 1, isSaved: false});
        expect(merged["901:5001"].assessment).toBe("", "Clarity occurs twice: a name alone is not enough");
        expect(merged["901:5002"].assessment).toBe("");

        const legacy = {rubrics: [{name: "R", criteria: [{name: "A", minPoints: 0, maxPoints: 2}]}]};
        expect(mergeAssessmentSources(legacy, {}, {ai: [{name: "A", assessment: "x", currentScore: 2}]}).A.currentScore).toBe(2);
    });

    test("AI answers in the service shape keep their occurrence key; a key alone is enough", () => {
        const answers = normalizeAiAssessment(JSON.stringify({assessment: [
            {key: "901:5001", criterion: "Clarity", justification: "clear", score: 4},
            {key: "901:5002", score: 3},
            {criterion: "Unknown", score: 1},
        ]}));
        expect(answers[0]).toMatchObject({key: "901:5001", name: "Clarity", assessment: "clear", currentScore: 4});
        expect(answers[1]).toMatchObject({key: "901:5002", name: "901:5002", currentScore: 3});
        const merged = mergeAssessmentSources(configurationFromDefinition(definition()), {}, {ai: answers});
        expect(merged["901:5001"]).toMatchObject({assessment: "clear", currentScore: 4});
        expect(merged["901:5002"].currentScore).toBe(3);
        expect(Object.keys(merged).sort()).toEqual(["901:5001", "901:5002", "902:5003"], "answers for unknown criteria are ignored");
    });

    test("AI scores are bounded to the criterion's point range before they are shown", () => {
        const config = configurationFromDefinition(definition());
        const merged = mergeAssessmentSources(config, {}, {ai: [
            {key: "901:5001", currentScore: 9}, {key: "901:5002", currentScore: -7}, {key: "902:5003", currentScore: "abc"},
        ]});
        expect(merged["901:5001"].currentScore).toBe(5);
        expect(merged["901:5002"].currentScore).toBe(-1, "bounds taken from the scoring options");
        expect(merged["902:5003"].currentScore).toBe(0);
        expect(validAiScore({minPoints: 0, maxPoints: 5}, "3")).toBe(3);
        expect(validAiScore({minPoints: null, maxPoints: null}, 12)).toBe(12, "no range: the number is kept");
    });
});
