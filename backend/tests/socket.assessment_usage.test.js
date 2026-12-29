const Server = require("../webserver/Server.js");
const {getSocketClient} = require("./utils.js");

/**
 * Usage status of assessment, rubric and criterion versions (Status column of the dashboard): in use by a study
 * (directly or through the chain), referenced by a protected entity, or not in use; per version in the Versions
 * modal and per group in the main tables.
 */
describe("Assessment usage status", () => {
    const PORT = 3115;
    const tag = `t${Date.now()}`;
    let counter = 0;
    const next = () => `${tag}-${++counter}`;

    let server;
    let admin;
    let db;
    const created = {assessment: [], rubric: [], criterion: [], study: [], study_step: []};

    const call = (event, data = {}) => new Promise((resolve) => admin.emit(event, data, resolve));
    const must = async (event, data) => {
        const response = await call(event, data);
        expect(response).toMatchObject({success: true});
        return response.data;
    };
    const statusOf = async (kind, row) => {
        const group = {assessment: "assessmentGroupId", rubric: "rubricGroupId", criterion: "criterionGroupId"}[kind];
        const versions = await must(`${kind}GetVersions`, {[group]: row[group]});
        const latest = (await must(`${kind}GetLatest`)).find((r) => r[group] === row[group]);
        return {version: versions.find((v) => v.id === row.id)?.status, group: latest?.status};
    };
    const addStep = async (assessmentId, template = false) => {
        const [[study]] = await db.sequelize.query(
            'INSERT INTO study (name, hash, template, "createdAt", "updatedAt") VALUES (:name, :hash, :template, now(), now()) RETURNING id',
            {replacements: {name: next(), hash: next(), template}});
        created.study.push(study.id);
        const [[workflowStep]] = await db.sequelize.query("SELECT id FROM workflow_step ORDER BY id LIMIT 1");
        const [[step]] = await db.sequelize.query(
            `INSERT INTO study_step ("studyId", "workflowStepId", "stepType", configuration, "createdAt", "updatedAt")
             VALUES (:study, :workflowStep, 1, CAST(:configuration AS jsonb), now(), now()) RETURNING id`,
            {replacements: {study: study.id, workflowStep: workflowStep.id, configuration: JSON.stringify({settings: {assessmentId}})}});
        created.study_step.push(step.id);
        return step.id;
    };

    beforeAll(async () => {
        db = require("../db/index.js");
        server = new Server();
        server.start(PORT);
        admin = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
    });

    afterAll(async () => {
        admin.connected && admin.disconnect();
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

    const chain = async () => {
        const criterion = await must("criterionCreate", {name: {en: next()}});
        const spare = await must("criterionCreate", {name: {en: next()}});
        created.criterion.push(criterion.id, spare.id);
        const rubric = await must("rubricCreate", {name: {en: next()}, criterionIds: [criterion.id]});
        created.rubric.push(rubric.id);
        const assessment = await must("assessmentCreate", {name: {en: next()}, rubricIds: [rubric.id]});
        created.assessment.push(assessment.id);
        return {criterion, spare, rubric, assessment};
    };

    test("without a study: the chain is referenced, the assessment and an unused criterion are not in use", async () => {
        const {criterion, spare, rubric, assessment} = await chain();
        expect(await statusOf("assessment", assessment)).toEqual({version: "notInUse", group: "notInUse"});
        expect(await statusOf("rubric", rubric)).toEqual({version: "referenced", group: "referenced"});
        expect(await statusOf("criterion", criterion)).toEqual({version: "referenced", group: "referenced"});
        expect(await statusOf("criterion", spare)).toEqual({version: "notInUse", group: "notInUse"});
    });

    test("a study step makes the whole chain in use; a study template only references it", async () => {
        const used = await chain();
        await addStep(used.assessment.id);
        for (const kind of ["assessment", "rubric", "criterion"]) {
            expect([kind, await statusOf(kind, used[kind])]).toEqual([kind, {version: "inUse", group: "inUse"}]);
        }
        const templated = await chain();
        await addStep(templated.assessment.id, true);
        for (const kind of ["assessment", "rubric", "criterion"]) {
            expect([kind, await statusOf(kind, templated[kind])]).toEqual([kind, {version: "referenced", group: "referenced"}]);
        }
    });

    test("the group shows the strongest status of its versions; the Versions modal shows each exact version", async () => {
        const {rubric, assessment} = await chain();
        const v2 = await must("assessmentCreateVersion", {copyFromId: assessment.id, rubricIds: []});
        created.assessment.push(v2.id);
        await addStep(assessment.id);
        expect(await statusOf("assessment", assessment)).toEqual({version: "inUse", group: "inUse"});
        expect((await statusOf("assessment", v2)).version).toBe("notInUse");
        const rubricV2 = await must("rubricCreateVersion", {copyFromId: rubric.id});
        created.rubric.push(rubricV2.id);
        expect(await statusOf("rubric", rubricV2)).toEqual({version: "notInUse", group: "inUse"});
    });

    test("a deleted assessment version protects nothing any more", async () => {
        const {criterion, rubric, assessment} = await chain();
        const v2 = await must("assessmentCreateVersion", {copyFromId: assessment.id});
        created.assessment.push(v2.id);
        expect((await call("assessmentDelete", {assessmentId: assessment.id})).success).toBe(true);
        expect((await call("assessmentDelete", {assessmentId: v2.id})).success).toBe(true);
        expect(await statusOf("rubric", rubric)).toEqual({version: "notInUse", group: "notInUse"});
        expect(await statusOf("criterion", criterion)).toEqual({version: "referenced", group: "referenced"});
        expect((await call("rubricDelete", {rubricId: rubric.id})).success).toBe(true);
        expect(await statusOf("criterion", criterion)).toEqual({version: "notInUse", group: "notInUse"});
    });
});
