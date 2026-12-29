const Server = require("../webserver/Server.js");
const {getSocketClient} = require("./utils.js");
const {configurationFromDefinition, calculateAssessmentScore, buildScoresFromState, mergeAssessmentSources, persistedAssessment} =
    require("assessment-score");

/**
 * Stages 4 and 5 of issue #489: study steps pin an assessment version (`settings.assessmentId`) next to the legacy
 * configuration, and grading uses the relational definition with one result per criterion occurrence.
 */
describe("Assessments in studies", () => {
    const PORT = 3116;
    const tag = `t${Date.now()}`;
    let counter = 0;
    const next = () => `${tag}-${++counter}`;

    let server;
    let admin;
    let plain;
    let db;
    const created = {assessment: [], rubric: [], criterion: [], study: [], study_step: [], users: []};

    const call = (socket, event, data = {}) => new Promise((resolve) => socket.emit(event, data, resolve));
    const must = async (event, data, socket = admin) => {
        const response = await call(socket, event, data);
        expect(response).toMatchObject({success: true});
        return response.data;
    };
    const query = async (sql, replacements) => (await db.sequelize.query(sql, {replacements, type: db.sequelize.QueryTypes.SELECT}));

    beforeAll(async () => {
        db = require("../db/index.js");
        server = new Server();
        server.start(PORT);
        admin = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
        const {genSalt, genPwdHash} = require("../webserver/auth/utils.js");
        const salt = genSalt();
        const user = await db.models.user.create({
            userName: `${tag}plain`, email: `${tag}plain@test.de`, firstName: "t", lastName: "u",
            passwordHash: await genPwdHash("testuser", salt), salt, acceptTerms: true, acceptStats: false, emailVerified: true,
        });
        created.users.push(user.id);
        plain = await getSocketClient(server, PORT, `${tag}plain`, "testuser");
    });

    afterAll(async () => {
        [admin, plain].forEach((socket) => socket?.connected && socket.disconnect());
        const remove = (sql, ids) => (ids.length ? db.sequelize.query(sql, {replacements: {ids}}) : null);
        await remove("DELETE FROM study_step WHERE id IN (:ids)", created.study_step);
        await remove("DELETE FROM study WHERE id IN (:ids)", created.study);
        for (const id of [...created.assessment].sort((a, b) => b - a)) {
            await db.models.assessment.destroy({where: {id}});
        }
        await db.models.rubric.destroy({where: {id: created.rubric}});
        await db.models.criterion.destroy({where: {id: created.criterion}});
        await new Promise((resolve) => setTimeout(resolve, 500));
        await remove('DELETE FROM "log" WHERE "userId" IN (:ids)', created.users);
        await remove('DELETE FROM "user_role_matching" WHERE "userId" IN (:ids)', created.users);
        await remove('DELETE FROM "user" WHERE id IN (:ids)', created.users);
        server.stop();
    });

    /** criterion C used twice: in rubric Main and in the bonus rubric; assessment = [Bonus, Main] (bonus first) */
    const buildAssessment = async () => {
        const c = await must("criterionCreate", {name: {en: `${tag}-Clarity`, de: "Klarheit"}, minPoints: 0, maxPoints: 5,
            scoringOptions: [{points: 0, description: {en: "no"}}, {points: 5, description: {en: "yes"}}]});
        const d = await must("criterionCreate", {name: {en: `${tag}-Depth`}, minPoints: 0, maxPoints: 5});
        created.criterion.push(c.id, d.id);
        const main = await must("rubricCreate", {name: {en: `${tag}-Main`}, minPoints: 0, maxPoints: 10, calculation: "sum", criterionIds: [c.id, d.id]});
        const bonus = await must("rubricCreate", {name: {en: `${tag}-Bonus`}, minPoints: 0, maxPoints: 5, calculation: "sum", isBonus: true, criterionIds: [c.id]});
        created.rubric.push(main.id, bonus.id);
        const assessment = await must("assessmentCreate", {name: {en: `${tag}-Essay`}, rubricIds: [bonus.id, main.id]});
        created.assessment.push(assessment.id);
        return {c, d, main, bonus, assessment};
    };
    const addStep = async (settings) => {
        const [study] = await query(
            'INSERT INTO study (name, hash, template, "createdAt", "updatedAt") VALUES (:name, :hash, false, now(), now()) RETURNING id',
            {name: next(), hash: next()});
        created.study.push(study.id);
        const [workflowStep] = await query("SELECT id FROM workflow_step ORDER BY id LIMIT 1");
        const [step] = await query(
            `INSERT INTO study_step ("studyId", "workflowStepId", "stepType", configuration, "createdAt", "updatedAt")
             VALUES (:study, :workflowStep, 2, CAST(:configuration AS jsonb), now(), now()) RETURNING id`,
            {study: study.id, workflowStep: workflowStep.id, configuration: JSON.stringify({settings})});
        created.study_step.push(step.id);
        return step.id;
    };

    test("study configuration: the assessment picker lists live versions, latest first, for users without the dashboard right", async () => {
        const {assessment} = await buildAssessment();
        const v2 = await must("assessmentCreateVersion", {copyFromId: assessment.id});
        created.assessment.push(v2.id);
        const listed = (await must("assessmentGetSelectable", {}, plain)).filter((row) => row.assessmentGroupId === assessment.assessmentGroupId);
        expect(listed.map((row) => [row.id, row.versionNumber, row.isLatest])).toEqual([[v2.id, 2, true], [assessment.id, 1, false]]);
        expect(listed[0].name).toEqual({en: `${tag}-Essay`});
        expect((await call(plain, "assessmentGetLatest")).key).toBe("errors.assessment.accessDenied", "the dashboard events stay protected");
    });

    test("assessment workflow steps offer only the assessment-version picker, required; the legacy picker is gone", async () => {
        const steps = await query("SELECT configuration FROM workflow_step WHERE configuration::text LIKE '%assessmentVersions%'");
        expect(steps.length).toBeGreaterThan(0);
        for (const {configuration} of steps) {
            const fields = configuration.settings.fields;
            const version = fields.find((f) => f.key === "assessmentId");
            expect(version).toMatchObject({type: "select", required: true, options: {source: "assessmentVersions"}});
            expect(version.group).toBeUndefined();
            expect(fields.some((f) => f.key === "configurationId")).toBe(false);
        }
        const legacyPickers = await query("SELECT id FROM workflow_step WHERE configuration #> '{settings,fields}' @> '[{\"key\": \"configurationId\"}]'");
        expect(legacyPickers).toEqual([]);
    });

    test("a study step holds a version or a legacy configuration, never both", async () => {
        const {assessment} = await buildAssessment();
        await expect(addStep({assessmentId: assessment.id, configurationId: 1})).rejects.toThrow(/study_step_assessment_source_check/);
        const stepId = await addStep({assessmentId: assessment.id, forcedAssessment: true});
        await expect(db.sequelize.query(
            "UPDATE study_step SET configuration = jsonb_set(configuration, '{settings,configurationId}', '3') WHERE id = :stepId",
            {replacements: {stepId}})).rejects.toThrow(/study_step_assessment_source_check/);
        expect((await query("SELECT configuration FROM study_step WHERE id = :stepId", {stepId}))[0].configuration.settings).toEqual({assessmentId: assessment.id, forcedAssessment: true});
    });

    test("the pinned version is read for grading by anyone; a newer version does not change the step", async () => {
        const {assessment, main} = await buildAssessment();
        await addStep({assessmentId: assessment.id});
        const v2 = await must("assessmentCreateVersion", {copyFromId: assessment.id, rubricIds: [main.id]});
        created.assessment.push(v2.id);
        const definition = await must("assessmentGetDefinition", {assessmentId: assessment.id}, plain);
        expect(definition.id).toBe(assessment.id);
        expect(definition.rubrics.map((link) => link.rubric.name.en)).toEqual([`${tag}-Bonus`, `${tag}-Main`]);
        expect(await call(plain, "assessmentGetDefinition", {assessmentId: 999999999})).toMatchObject({success: false, key: "errors.assessment.assessment.notFound"});
        // referenced by the study: the version cannot be deleted
        expect(await call(admin, "assessmentDelete", {assessmentId: assessment.id})).toMatchObject({success: false, key: "errors.assessment.assessment.inUse"});
    });

    test("grading: every occurrence of a criterion has its own result; the bonus rubric listed first counts", async () => {
        const {assessment} = await buildAssessment();
        const definition = await must("assessmentGetDefinition", {assessmentId: assessment.id});
        const config = configurationFromDefinition(definition, "de");
        const [bonus, main] = config.rubrics;
        expect(bonus.isBonus).toBe(true);
        expect(main.criteria.map((c) => c.name)).toEqual(["Klarheit", `${tag}-Depth`]);
        const clarityInMain = main.criteria[0].key;
        const clarityInBonus = bonus.criteria[0].key;
        expect(clarityInMain).not.toBe(clarityInBonus);
        expect(clarityInMain).toBe(`${definition.rubrics[1].id}:${definition.rubrics[1].rubric.criteria[0].id}`);

        // what the study view stores in document_data (assessment_result), keyed by occurrence
        let state = mergeAssessmentSources(config, {}, {});
        state = {...state, [clarityInMain]: {...state[clarityInMain], currentScore: 5, isSaved: true},
            [main.criteria[1].key]: {...state[main.criteria[1].key], currentScore: 4, isSaved: true},
            [clarityInBonus]: {...state[clarityInBonus], currentScore: 2, isSaved: true}};
        const stored = persistedAssessment(state);
        expect(Object.keys(stored).sort()).toEqual([clarityInBonus, clarityInMain, main.criteria[1].key].sort());
        const result = calculateAssessmentScore(config, buildScoresFromState(stored));
        expect(result.rubrics[main.key].score).toBe(9);
        expect(result.rubrics[bonus.key].score).toBe(2);
        expect(result.total_max_points).toBe(10);
        expect(result.achieved_points).toBe(10);
    });

    test("publishing: a pinned version finds its workflow steps and closed sessions with scores keyed by occurrence", async () => {
        const {assessment} = await buildAssessment();
        const [workflowStep] = await query('SELECT id, "workflowId" FROM workflow_step ORDER BY id LIMIT 1');
        const [study] = await query(
            `INSERT INTO study (name, hash, template, "workflowId", closed, "createdAt", "updatedAt")
             VALUES (:name, :hash, false, :workflowId, now(), now(), now()) RETURNING id`,
            {name: next(), hash: next(), workflowId: workflowStep.workflowId});
        created.study.push(study.id);
        const [step] = await query(
            `INSERT INTO study_step ("studyId", "workflowStepId", "stepType", "stepNumber", configuration, "createdAt", "updatedAt")
             VALUES (:study, :workflowStep, 2, 7, CAST(:configuration AS jsonb), now(), now()) RETURNING id`,
            {study: study.id, workflowStep: workflowStep.id, configuration: JSON.stringify({settings: {assessmentId: assessment.id}})});
        created.study_step.push(step.id);
        const [session] = await query(
            `INSERT INTO study_session ("studyId", "userId", hash, start, "createdAt", "updatedAt")
             VALUES (:study, :user, :hash, now(), now(), now()) RETURNING id`,
            {study: study.id, user: created.users[0], hash: next()});
        const definition = await must("assessmentGetDefinition", {assessmentId: assessment.id});
        const key = configurationFromDefinition(definition, "en").rubrics[1].criteria[0].key;
        const [data] = await query(
            `INSERT INTO document_data ("studySessionId", "studyStepId", key, value, "createdAt", "updatedAt")
             VALUES (:session, :step, 'assessment_result', CAST(:value AS jsonb), now(), now()) RETURNING id`,
            {session: session.id, step: step.id, value: JSON.stringify({[key]: {currentScore: 4, isSaved: true}})});
        try {
            const {workflows} = await must("publishAssessmentWorkflows", {assessmentId: assessment.id});
            expect(workflows).toEqual([{workflowId: workflowStep.workflowId, stepNumber: 7, openSessions: 0, closedSessions: 1}]);
            expect(await call(admin, "publishAssessmentWorkflows", {configurationId: 1}))
                .toMatchObject({success: false, key: "errors.validation.requiredFieldMissing"});

            const scope = {assessment: {assessmentId: assessment.id, steps: [{workflowId: workflowStep.workflowId, stepNumber: 7}]}};
            const {sessions} = await must("publishAssessmentData", {selection: {scope, allMatching: true}});
            expect(sessions.map((row) => [row.id, row.studyStepId, row.scores])).toEqual([[session.id, step.id, {[key]: 4}]]);
            const legacyScope = {assessment: {configurationId: 1, steps: scope.assessment.steps}};
            expect(await call(admin, "publishAssessmentData", {selection: {scope: legacyScope, allMatching: true}})).toMatchObject({success: false});
        } finally {
            await db.sequelize.query("DELETE FROM document_data WHERE id = :id", {replacements: {id: data.id}});
            await db.sequelize.query("DELETE FROM study_session WHERE id = :id", {replacements: {id: session.id}});
        }
    });
});
