const {Op} = require("sequelize");

jest.mock("../utils/helper/assessmentVersions.js", () => ({
    ...jest.requireActual("../utils/helper/assessmentVersions.js"),
    loadAssessments: jest.fn(),
}));
const {loadAssessments} = require("../utils/helper/assessmentVersions.js");
const {
    buildGradeRecords, buildGradeCsvRow, criterionColumnLabels, getAssessmentVersionId,
} = require("../utils/helper/exportGrades.js");
const {configurationFromDefinition} = require("assessment-score");

/**
 * Grade exports (issue #489): steps that pin an assessment version are scored with that exact version, results are
 * kept per criterion occurrence, CSV columns are readable and unique. Legacy configurations are not read any more.
 */

/** Assessment version 70: rubric Main (Clarity, Clarity again as another version with the same name), bonus rubric */
const definition = {
    id: 70, name: {en: "Essay"}, description: {},
    rubrics: [
        {id: 901, rubricPositionInAssessment: 1, rubricId: 21, rubric: {id: 21, name: {en: "Main"}, calculation: "sum", minPoints: 0, maxPoints: 10, isBonus: false,
            criteria: [
                {id: 5001, criterionPositionInRubric: 1, criterionId: 10, criterion: {id: 10, name: {en: "Clarity"}, minPoints: 0, maxPoints: 5, scoringOptions: []}},
                {id: 5002, criterionPositionInRubric: 2, criterionId: 11, criterion: {id: 11, name: {en: "Clarity"}, minPoints: 0, maxPoints: 5, scoringOptions: []}},
            ]}},
        {id: 902, rubricPositionInAssessment: 2, rubricId: 22, rubric: {id: 22, name: {en: "Bonus"}, calculation: "sum", minPoints: 0, maxPoints: 3, isBonus: true,
            criteria: [{id: 5003, criterionPositionInRubric: 1, criterionId: 10, criterion: {id: 10, name: {en: "Clarity"}, minPoints: 0, maxPoints: 3, scoringOptions: []}}]}},
    ],
};

/** A server whose models answer with fixed rows (only what buildGradeRecords reads) */
function fakeServer() {
    const rows = (list) => ({findAll: jest.fn(async () => list)});
    const document = {id: 1, userId: 7, projectId: 3, submissionId: null, submission: null};
    return {
        logger: {warn: jest.fn()},
        db: {
            Sequelize: {Op},
            models: {
                document: {}, submission: {},
                document_data: rows([
                    {documentId: 1, document, studySessionId: 11, studyStepId: 21, key: "assessment_result", createdAt: new Date("2026-11-01"),
                        value: {"901:5001": {currentScore: 5, isSaved: true}, "901:5002": {currentScore: 2, isSaved: true}, "902:5003": {currentScore: 3, isSaved: true}}},
                    {documentId: 1, document, studySessionId: 12, studyStepId: 22, key: "assessment_result", createdAt: new Date("2026-11-02"),
                        value: {A: {currentScore: 3, isSaved: true}}},
                ]),
                study_session: rows([{id: 11, studyId: 31, userId: 7, hash: "s1"}, {id: 12, studyId: 32, userId: 7, hash: "s2"}]),
                study: rows([{id: 31, name: "New", userId: 7}, {id: 32, name: "Old", userId: 7}]),
                study_step: rows([
                    {id: 21, stepType: 2, configuration: {settings: {assessmentId: 70}}},
                    {id: 22, stepType: 2, configuration: {settings: {configurationId: 4}}},
                ]),
                configuration: {findAll: jest.fn(() => { throw new Error("legacy configurations must not be read"); })},
                user: rows([{id: 7, userName: "student", extId: "e7"}]),
            },
        },
    };
}

describe("grade exports with versioned assessments", () => {
    beforeEach(() => loadAssessments.mockResolvedValue([definition]));

    test("the pinned version scores the step; each criterion occurrence keeps its own result; no legacy configuration is read", async () => {
        const server = fakeServer();
        const {records, criteriaReferences} = await buildGradeRecords(server, 3, [7], [{id: 7, userName: "student"}], false, true, {});
        expect(loadAssessments).toHaveBeenCalledWith(server.db.models, {id: [70]});
        const [pinned, unpinned] = records;
        expect(pinned).toMatchObject({assessmentId: 70, totalPoints: 10, studyName: "New"});
        expect(pinned.scores).toEqual({"901:5001": 5, "901:5002": 2, "902:5003": 3});
        expect(pinned).not.toHaveProperty("configurationId");
        expect(unpinned).toMatchObject({assessmentId: null, scoreLabels: null, scores: {A: 3}});
        expect([...criteriaReferences.keys()]).toEqual(["assessment_70"]);
        expect(criteriaReferences.get("assessment_70")).toMatchObject({assessmentId: 70, rubrics: [{key: "r901"}, {key: "r902"}]});
        expect(server.db.models.configuration.findAll).not.toHaveBeenCalled();
    });

    test("AI-only results count by occurrence key, and by name only for a criterion that name identifies", async () => {
        const server = fakeServer();
        const document = {id: 1, userId: 7, projectId: 3, submissionId: null, submission: null};
        server.db.models.document_data.findAll.mockResolvedValue([
            {documentId: 1, document, studySessionId: 11, studyStepId: 21, key: "aiHook_1", createdAt: new Date("2026-11-01"),
                value: [{key: "901:5001", criterion: "Clarity", score: 4}, {key: "901:5002", criterion: "Clarity", score: 1}, {criterion: "Clarity", score: 5}]},
        ]);
        const {records} = await buildGradeRecords(server, 3, [7], [{id: 7, userName: "student"}], false, true, {});
        expect(records[0].totalPoints).toBe(5);
        expect(records[0].scores).toMatchObject({"901:5001": 4, "901:5002": 1});
        expect(records[0].scores).not.toHaveProperty("902:5003");
    });

    test("CSV: readable and unique criterion columns for a pinned version", async () => {
        const {records} = await buildGradeRecords(fakeServer(), 3, [7], [{id: 7, userName: "student"}], false, true, {});
        const pinned = buildGradeCsvRow(records[0]);
        expect(pinned).toMatchObject({
            assessmentId: 70, totalPoints: 10,
            "Main: Clarity [901:5001]": 5, "Main: Clarity [901:5002]": 2, "Bonus: Clarity": 3,
        });
        expect(Object.keys(pinned).some((key) => key === "901:5001")).toBe(false);
        expect(buildGradeCsvRow(records[1])).toMatchObject({assessmentId: null, A: 3});
        expect(Object.keys(pinned)).not.toContain("configurationId");
    });

    test("labels and the pinned id", () => {
        const config = configurationFromDefinition(definition, "en");
        expect(criterionColumnLabels(config)).toEqual({
            "901:5001": "Main: Clarity [901:5001]", "901:5002": "Main: Clarity [901:5002]", "902:5003": "Bonus: Clarity",
        });
        expect(getAssessmentVersionId({settings: {assessmentId: "70"}})).toBe(70);
        expect(getAssessmentVersionId({settings: {configurationId: 4}})).toBeNull();
        expect(getAssessmentVersionId(null)).toBeNull();
    });
});
