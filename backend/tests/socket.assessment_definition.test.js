const Server = require("../webserver/Server.js");
const {getSocketClient} = require("./utils.js");

/**
 * Export and import of assessment definitions (Assessments tab, JSON): the document of one version, its
 * round trip into new groups, shared references, validation before any write, and the rollback of a failed import.
 */
describe("Assessment definition export and import", () => {
    const PORT = 3114;
    const tag = `t${Date.now()}`;
    let counter = 0;
    const next = () => `${tag}-${++counter}`;

    let server;
    let admin;
    let db;
    const created = {assessment: [], rubric: [], criterion: []};

    const call = (event, data = {}) => new Promise((resolve) => admin.emit(event, data, resolve));
    const must = async (event, data) => {
        const response = await call(event, data);
        expect(response).toMatchObject({success: true});
        return response.data;
    };
    const counts = async () => Object.fromEntries(await Promise.all(
        ["criterion", "criterion_scoring_option", "rubric", "rubric_criterion", "assessment", "assessment_rubric"]
            .map(async (table) => [table, await db.models[table].count()])));

    beforeAll(async () => {
        db = require("../db/index.js");
        server = new Server();
        server.start(PORT);
        admin = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
    });

    afterAll(async () => {
        admin.connected && admin.disconnect();
        const tagged = async (table) => (await db.sequelize.query(
            `SELECT id FROM "${table}" WHERE name->>'en' LIKE :tag ORDER BY id DESC`,
            {replacements: {tag: `${tag}%`}, type: db.sequelize.QueryTypes.SELECT})).map((row) => row.id);
        for (const id of [...new Set([...created.assessment, ...await tagged("assessment")])].sort((a, b) => b - a)) {
            await db.models.assessment.destroy({where: {id}});
        }
        await db.models.rubric.destroy({where: {id: [...created.rubric, ...await tagged("rubric")]}});
        await db.models.criterion.destroy({where: {id: [...created.criterion, ...await tagged("criterion")]}});
        server.stop();
    });

    /** criterion A (used by both rubrics), criterion B; rubric 1 (A, B), rubric 2 (A); assessment (rubric 2, rubric 1) */
    const buildAssessment = async () => {
        const a = await must("criterionCreate", {
            name: {en: `${tag}-A`, de: "Sprachqualität"}, description: {en: "reads well", fr: "se lit bien"}, minPoints: -1, maxPoints: 3,
            settings: {weight: 2, mode: "auto"},
            scoringOptions: [{points: 3, description: {en: "great"}}, {points: -1, description: {en: "poor", de: "schwach"}}, {points: 0.5, description: {}}],
        });
        const b = await must("criterionCreate", {name: {en: `${tag}-B`}, scoringOptions: [{points: 1, description: {en: "yes"}}]});
        created.criterion.push(a.id, b.id);
        const r1 = await must("rubricCreate", {
            name: {en: `${tag}-R1`, fr: "Grille 1"}, minPoints: 0, maxPoints: 10, calculation: "max", defaultPoints: 5, isBonus: false,
            settings: {strict: true}, criterionIds: [a.id, b.id],
        });
        const r2 = await must("rubricCreate", {name: {en: `${tag}-R2`}, calculation: "sum", isBonus: true, criterionIds: [a.id]});
        created.rubric.push(r1.id, r2.id);
        const v1 = await must("assessmentCreate", {name: {en: `${tag}-Exam`, de: "Prüfung"}, description: {en: "Final"}, rubricIds: [r2.id, r1.id]});
        const v2 = await must("assessmentCreateVersion", {copyFromId: v1.id});
        created.assessment.push(v1.id, v2.id);
        return {a, b, r1, r2, v1, v2};
    };

    /** The logical content of a definition: everything except the informational fields */
    const logical = (document) => {
        const {exportedAt, title, assessment: {versionNumber, ...assessment}, rubrics, criteria} = document;
        return {
            assessment,
            rubrics: rubrics.map(({versionNumber: _v, ...rubric}) => rubric),
            criteria: criteria.map(({versionNumber: _v, ...criterion}) => criterion),
        };
    };

    test("export: one version with its rubric and criterion versions, in order, shared references once, no database ids", async () => {
        const {v2} = await buildAssessment();
        const document = await must("assessmentExport", {assessmentId: v2.id});
        expect(document).toMatchObject({format: "care-assessment-definition", formatVersion: 1, title: `${tag}-Exam`});
        expect(document.assessment).toMatchObject({name: {en: `${tag}-Exam`, de: "Prüfung"}, versionNumber: 2, rubrics: ["rubric-1", "rubric-2"]});
        expect(document.rubrics.map((r) => [r.ref, r.name.en, r.criteria])).toEqual([
            ["rubric-1", `${tag}-R2`, ["criterion-1"]],
            ["rubric-2", `${tag}-R1`, ["criterion-1", "criterion-2"]],
        ]);
        expect(document.rubrics[1]).toMatchObject({minPoints: 0, maxPoints: 10, calculation: "max", defaultPoints: 5, isBonus: false, settings: {strict: true}});
        expect(document.criteria).toHaveLength(2);
        expect(document.criteria[0]).toMatchObject({
            ref: "criterion-1", name: {en: `${tag}-A`, de: "Sprachqualität"}, minPoints: -1, maxPoints: 3, settings: {weight: 2, mode: "auto"},
            scoringOptions: [{points: -1, description: {en: "poor", de: "schwach"}}, {points: 0.5, description: {}}, {points: 3, description: {en: "great"}}],
        });
        const text = JSON.stringify(document);
        for (const internal of ['"id"', "GroupId", "criterionId", "rubricId", "assessmentId", "deleted", "userId", "createdAt"]) {
            expect(text).not.toContain(internal);
        }
    });

    test("import: the round trip creates new groups at version 1 with the same logical definition; nothing existing changes", async () => {
        const {v2, a} = await buildAssessment();
        const document = await must("assessmentExport", {assessmentId: v2.id});
        const before = await counts();
        const imported = await must("assessmentImport", {document: JSON.parse(JSON.stringify(document))});
        created.assessment.push(imported.id);
        expect(imported).toMatchObject({versionNumber: 1, previousAssessmentVersionId: null, name: {en: `${tag}-Exam`, de: "Prüfung"}});
        expect(imported.assessmentGroupId).not.toBe(v2.assessmentGroupId);
        const after = await counts();
        // 2 criteria (the shared one only once), 4 options, 2 rubrics, 3 criterion links, 1 assessment, 2 rubric links
        expect({
            criterion: after.criterion - before.criterion, criterion_scoring_option: after.criterion_scoring_option - before.criterion_scoring_option,
            rubric: after.rubric - before.rubric, rubric_criterion: after.rubric_criterion - before.rubric_criterion,
            assessment: after.assessment - before.assessment, assessment_rubric: after.assessment_rubric - before.assessment_rubric,
        }).toEqual({criterion: 2, criterion_scoring_option: 4, rubric: 2, rubric_criterion: 3, assessment: 1, assessment_rubric: 2});
        // the shared criterion is one new version used by both new rubrics
        const usedCriteria = imported.rubrics.map((link) => link.rubric.criteria.map((c) => c.criterionId));
        expect(usedCriteria[0][0]).toBe(usedCriteria[1][0]);
        expect(usedCriteria[0][0]).not.toBe(a.id);
        // the export of the imported version is the same definition
        const again = await must("assessmentExport", {assessmentId: imported.id});
        expect(logical(again)).toEqual(logical(document));
        // the original is untouched
        expect((await must("assessmentGet", {assessmentId: v2.id})).rubrics.map((link) => link.rubricId))
            .toEqual(document.assessment.rubrics.length === 2 ? [expect.any(Number), expect.any(Number)] : []);
    });

    describe("an invalid file is refused before anything is written", () => {
        const valid = () => ({
            format: "care-assessment-definition", formatVersion: 1,
            assessment: {name: {en: `${tag}-Imported`}, rubrics: ["r"]},
            rubrics: [{ref: "r", name: {en: `${tag}-RI`}, calculation: "sum", criteria: ["c"]}],
            criteria: [{ref: "c", name: {en: `${tag}-CI`}, minPoints: 0, maxPoints: 2, scoringOptions: [{points: 1, description: {en: "ok"}}]}],
        });
        test.each([
            ["another format", (d) => ({...d, format: "other"}), "errors.assessment.import.format", null],
            ["a newer format version", (d) => ({...d, formatVersion: 2}), "errors.assessment.import.format", null],
            ["no name in any language", (d) => ({...d, assessment: {...d.assessment, name: {de: " "}}}), "errors.assessment.import.invalidField", {path: "assessment.name"}],
            ["an unknown language", (d) => ({...d, criteria: [{...d.criteria[0], name: {en: "x", es: "y"}}]}), "errors.assessment.import.invalidField", {path: "criteria[0].name"}],
            ["a missing rubric", (d) => ({...d, assessment: {...d.assessment, rubrics: ["r", "nope"]}}), "errors.assessment.import.missingReference", {ref: "nope"}],
            ["a missing criterion", (d) => ({...d, rubrics: [{...d.rubrics[0], criteria: ["c", "x"]}]}), "errors.assessment.import.missingReference", {ref: "x"}],
            ["a rubric twice", (d) => ({...d, assessment: {...d.assessment, rubrics: ["r", "r"]}}), "errors.assessment.import.duplicateReference", null],
            ["a ref defined twice", (d) => ({...d, criteria: [d.criteria[0], d.criteria[0]]}), "errors.assessment.import.duplicateReference", null],
            ["an unknown calculation", (d) => ({...d, rubrics: [{...d.rubrics[0], calculation: "avg"}]}), "errors.assessment.import.invalidField", {path: "rubrics[0].calculation"}],
            ["min above max", (d) => ({...d, criteria: [{...d.criteria[0], minPoints: 5}]}), "errors.assessment.import.invalidField", {path: "criteria[0].maxPoints"}],
            ["an option outside the bounds", (d) => ({...d, criteria: [{...d.criteria[0], scoringOptions: [{points: 9}]}]}), "errors.assessment.import.optionOutOfRange", null],
            ["two options with the same points", (d) => ({...d, criteria: [{...d.criteria[0], scoringOptions: [{points: 1}, {points: "1.0"}]}]}), "errors.assessment.import.duplicateOption", {path: "criteria[0].scoringOptions[1].points"}],
            ["options that are not points", (d) => ({...d, criteria: [{...d.criteria[0], scoringOptions: [{points: "x"}]}]}), "errors.assessment.import.invalidField", {path: "criteria[0].scoringOptions[0].points"}],
            ["no document", () => null, "errors.assessment.import.format", null],
        ])("%s", async (_label, change, key, params) => {
            const before = await counts();
            const response = await call("assessmentImport", {document: change(valid())});
            expect(response).toMatchObject({success: false, key, ...(params ? {params: expect.objectContaining(params)} : {})});
            expect(response.message).not.toMatch(/\{\w+\}/);
            expect(await counts()).toEqual(before);
        });

        test("a valid minimal file is accepted (entries the assessment does not reach are ignored)", async () => {
            const document = {...valid(), criteria: [...valid().criteria, {ref: "unused", name: {en: `${tag}-unused`}}]};
            const before = await counts();
            const imported = await must("assessmentImport", {document});
            created.assessment.push(imported.id);
            expect((await counts()).criterion - before.criterion).toBe(1);
        });
    });

    test("a failure while writing rolls the whole import back", async () => {
        const {v2} = await buildAssessment();
        const document = await must("assessmentExport", {assessmentId: v2.id});
        const before = await counts();
        const spy = jest.spyOn(db.models.assessment, "create").mockRejectedValueOnce(new Error("disk full"));
        try {
            expect((await call("assessmentImport", {document})).success).toBe(false);
        } finally {
            spy.mockRestore();
        }
        expect(await counts()).toEqual(before);
    });

    test("an unknown or deleted version cannot be exported", async () => {
        const {v1, v2} = await buildAssessment();
        expect(await call("assessmentExport", {assessmentId: 999999999})).toMatchObject({success: false, key: "errors.assessment.assessment.notFound"});
        expect((await call("assessmentDelete", {assessmentId: v1.id})).success).toBe(true);
        expect(await call("assessmentExport", {assessmentId: v1.id})).toMatchObject({success: false, key: "errors.assessment.assessment.notFound"});
        expect((await call("assessmentExport", {assessmentId: v2.id})).success).toBe(true);
    });
});
