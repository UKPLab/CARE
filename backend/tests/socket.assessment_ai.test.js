const Server = require("../webserver/Server.js");
const {getSocketClient} = require("./utils.js");
const {normalizeAiAssessment, mergeAssessmentSources} = require("assessment-score");
const {assessmentVersionContent} = require("../utils/helper/assessmentPromptContent.js");
const {buildPromptPlaceholderValues} = require("../utils/helper/templatePromptValues.js");
const {buildPromptValues} = require("../webserver/services/aiAssistant/core.js");
const NLPService = require("../webserver/services/nlp.js");
const BackgroundTaskService = require("../webserver/services/backgroundTask.js");

/**
 * Stage 7 of issue #489: AI hooks, NLP skills, trigger runs and the ~assessmentConfiguration~ placeholder receive a
 * pinned assessment version with the occurrence key of every criterion, and AI answers are matched back by that key.
 * No AI service is called: the tests stop at the content the services would receive.
 */
describe("Assessments in AI and NLP requests", () => {
    const PORT = 3117;
    const tag = `ai${Date.now()}`;
    let server;
    let admin;
    let db;
    const created = {assessment: [], rubric: [], criterion: [], study: [], study_step: []};

    const call = (socket, event, data = {}) => new Promise((resolve) => socket.emit(event, data, resolve));
    const must = async (event, data) => {
        const response = await call(admin, event, data);
        expect(response).toMatchObject({success: true});
        return response.data;
    };
    const query = async (sql, replacements) => (await db.sequelize.query(sql, {replacements, type: db.sequelize.QueryTypes.SELECT}));

    beforeAll(async () => {
        db = require("../db/index.js");
        server = new Server();
        server.start(PORT);
        admin = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
    });

    afterAll(async () => {
        admin?.connected && admin.disconnect();
        const remove = (sql, ids) => (ids.length ? db.sequelize.query(sql, {replacements: {ids}}) : null);
        await remove("DELETE FROM study_step WHERE id IN (:ids)", created.study_step);
        await remove("DELETE FROM study WHERE id IN (:ids)", created.study);
        for (const id of [...created.assessment].sort((a, b) => b - a)) {
            await db.models.assessment.destroy({where: {id}});
        }
        await db.models.rubric.destroy({where: {id: created.rubric}});
        await db.models.criterion.destroy({where: {id: created.criterion}});
        server.stop();
    });

    /** criterion Clarity in rubric Main and in the bonus rubric: the same name twice */
    const buildAssessment = async () => {
        const clarity = await must("criterionCreate", {name: {en: `${tag}-Clarity`, de: "Klarheit"}, minPoints: 0, maxPoints: 5});
        created.criterion.push(clarity.id);
        const main = await must("rubricCreate", {name: {en: `${tag}-Main`}, minPoints: 0, maxPoints: 5, calculation: "sum", criterionIds: [clarity.id]});
        const bonus = await must("rubricCreate", {name: {en: `${tag}-Bonus`}, minPoints: 0, maxPoints: 5, calculation: "sum", isBonus: true, criterionIds: [clarity.id]});
        created.rubric.push(main.id, bonus.id);
        const assessment = await must("assessmentCreate", {name: {en: `${tag}-Essay`, de: "Aufsatz"}, rubricIds: [main.id, bonus.id]});
        created.assessment.push(assessment.id);
        return assessment;
    };
    const addStep = async (configuration) => {
        const [study] = await query(
            'INSERT INTO study (name, hash, template, "createdAt", "updatedAt") VALUES (:name, :hash, false, now(), now()) RETURNING id',
            {name: `${tag}-${created.study.length}`, hash: `${tag}-${created.study.length}`});
        created.study.push(study.id);
        const [workflowStep] = await query("SELECT id FROM workflow_step ORDER BY id LIMIT 1");
        const [step] = await query(
            `INSERT INTO study_step ("studyId", "workflowStepId", "stepType", configuration, "createdAt", "updatedAt")
             VALUES (:study, :workflowStep, 2, CAST(:configuration AS jsonb), now(), now()) RETURNING id`,
            {study: study.id, workflowStep: workflowStep.id, configuration: JSON.stringify(configuration)});
        created.study_step.push(step.id);
        return step.id;
    };

    test("services receive the pinned version in English with an occurrence key per criterion", async () => {
        const assessment = await buildAssessment();
        const content = await assessmentVersionContent(db.models, assessment.id);
        expect(content).toMatchObject({name: `${tag}-Essay`, assessmentId: assessment.id});
        const [main, bonus] = content.rubrics;
        expect(bonus.isBonus).toBe(true);
        const keys = [main.criteria[0].key, bonus.criteria[0].key];
        expect(keys[0]).not.toBe(keys[1]);
        keys.forEach((key) => expect(key).toMatch(/^\d+:\d+$/));
        expect(main.criteria[0]).toMatchObject({name: `${tag}-Clarity`, minPoints: 0, maxPoints: 5});
        expect(await assessmentVersionContent(db.models, 999999999)).toBeNull();
        expect(await assessmentVersionContent(db.models, "x")).toBeNull();
    });

    test("NLP skills, AI assistants and trigger runs resolve an assessmentVersion input to the same content", async () => {
        const assessment = await buildAssessment();
        const expected = await assessmentVersionContent(db.models, assessment.id);
        const nlp = Object.create(NLPService.prototype);
        nlp.server = {db};
        nlp.logger = {error: jest.fn()};
        expect(await nlp.serviceReplacement({type: "assessmentVersion", assessmentId: assessment.id})).toEqual(expected);

        const mapping = {type: "assessmentVersion", assessmentId: assessment.id, table: "assessment"};
        expect(buildPromptValues({rubric: mapping}, {rubric: {type: "serviceReplacement", input: {assessmentId: 1}}}))
            .toEqual({rubric: {type: "serviceReplacement", input: mapping}}, "built from the stored mapping, never from the client");

        const background = Object.create(BackgroundTaskService.prototype);
        background.server = {logger: {warn: jest.fn()}};
        expect(await background.prepareNlpInput({combination: [{paramName: "rubric", fileId: assessment.id, table: "assessment"}]}))
            .toEqual({rubric: {type: "serviceReplacement", input: {assessmentId: assessment.id, type: "assessmentVersion"}}});
    });

    test("~assessmentConfiguration~ of a step pinning a version is that version; other steps keep the dev fallback", async () => {
        const assessment = await buildAssessment();
        const stepId = await addStep({settings: {assessmentId: assessment.id}});
        const allow = (key) => key === "assessmentConfiguration";
        const values = await buildPromptPlaceholderValues({studyStepId: stepId}, db.models, allow);
        expect(values["~assessmentConfiguration~"]).toEqual(await assessmentVersionContent(db.models, assessment.id));

        // a step without an assessment gives its own configuration, as in dev (no legacy configuration is read)
        const plainStep = await addStep({settings: {configurationId: 1}});
        const plainValues = await buildPromptPlaceholderValues({studyStepId: plainStep}, db.models, allow);
        expect(plainValues["~assessmentConfiguration~"]).toEqual({settings: {configurationId: 1}});
    });

    test("an AI input mapping protects the version from deletion", async () => {
        const assessment = await buildAssessment();
        await addStep({services: [{name: "ai", hookId: 1, inputs: {rubric: {type: "assessmentVersion", assessmentId: assessment.id, table: "assessment"}}}]});
        expect(await call(admin, "assessmentDelete", {assessmentId: assessment.id}))
            .toMatchObject({success: false, key: "errors.assessment.assessment.inUse"});
    });

    test("AI answers come back per occurrence: by key, never mixed up by the shared name; scores bounded", async () => {
        const assessment = await buildAssessment();
        const content = await assessmentVersionContent(db.models, assessment.id);
        const [main, bonus] = content.rubrics.map((rubric) => rubric.criteria[0].key);
        const answer = JSON.stringify({assessment: [
            {key: bonus, criterion: `${tag}-Clarity`, justification: "bonus", score: 9},
            {key: main, criterion: `${tag}-Clarity`, justification: "main", score: 3},
        ]});
        const state = mergeAssessmentSources(content, {}, {ai: normalizeAiAssessment(answer)});
        expect(state[main]).toMatchObject({assessment: "main", currentScore: 3, isSaved: false});
        expect(state[bonus]).toMatchObject({assessment: "bonus", currentScore: 5});
        const byNameOnly = mergeAssessmentSources(content, {}, {ai: normalizeAiAssessment([{criterion: `${tag}-Clarity`, score: 2}])});
        expect([byNameOnly[main].currentScore, byNameOnly[bonus].currentScore]).toEqual([0, 0]);
    });
});
