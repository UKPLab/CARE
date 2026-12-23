const request = require('supertest');
const yaml = require('js-yaml');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3122;
const SETTING = 'system.auth.apiTokens.enabled';
const STUDIES_VIEW = 'frontend.dashboard.studies.view';

describe('REST studies', () => {
    let server;
    let cookie;
    let secret;
    let tokenId;
    let ownerId;
    let workflow;
    let template;

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        await enableRestForTests(server.db.models);

        const login = await request(server.http)
            .post('/auth/login')
            .send({
                username: process.env.ADMIN_EMAIL,
                password: process.env.ADMIN_PWD,
            });
        expect(login.statusCode).toBe(200);
        cookie = login.headers['set-cookie'];
        ownerId = login.body.user.id;

        const created = await request(server.http)
            .post('/auth/api-tokens')
            .set('Cookie', cookie)
            .send({name: 'studies tests', rights: await allTokenRights(server, cookie)});
        expect(created.statusCode).toBe(201);
        secret = created.body.secret;
        tokenId = created.body.token.id;

        workflow = await server.db.models['workflow'].add({
            name: 'REST study workflow',
            description: 'workflow for rest studies',
            userId: ownerId,
        });
        template = await server.db.models['study'].add({
            name: 'REST source template',
            description: JSON.stringify({ops: [{insert: 'template description\n'}]}),
            workflowId: workflow.id,
            userId: ownerId,
            template: true,
            collab: false,
            resumable: false,
            multipleSubmit: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
    });

    afterAll(async () => {
        if (template) {
            await server.db.models['study'].deleteById(template.id);
        }
        if (workflow) {
            await server.db.models['workflow'].deleteById(workflow.id);
        }
        if (cookie && tokenId) {
            await request(server.http)
                .delete('/auth/api-tokens/' + tokenId)
                .set('Cookie', cookie);
        }
        server.stop();
    });

    function auth() {
        return {'Authorization': 'Bearer ' + secret};
    }

    function bearerPost(body) {
        return request(server.http)
            .post('/rest/v1/studies')
            .set(auth())
            .send(body);
    }

    async function createStudy(name, extra = {}) {
        const res = await bearerPost({
            templateId: template.id,
            name,
            description: {ops: [{insert: 'created from template\n'}]},
            ...extra,
        });
        expect(res.statusCode).toBe(201);
        return res.body.study;
    }

    describe('list and create', () => {
        test('POST creates a study from a template for the token owner', async () => {
            const study = await createStudy('REST from template');
            expect(study.name).toBe('REST from template');
            expect(study.userId).toBe(ownerId);
            expect(study.template).toBe(false);
            expect(study.id).toBeTruthy();
            expect(study.hash).toBeTruthy();
            await server.db.models['study'].deleteById(study.id);
        });

        test('POST ignores userId in the body', async () => {
            const study = await createStudy('REST ignore user', {userId: 999999});
            expect(study.userId).toBe(ownerId);
            expect(study.userId).not.toBe(999999);
            await server.db.models['study'].deleteById(study.id);
        });

        test('GET lists studies with id and hash, and omits templates', async () => {
            const study = await createStudy('REST list me');
            const res = await request(server.http)
                .get('/rest/v1/studies')
                .set(auth());
            expect(res.statusCode).toBe(200);
            expect(Array.isArray(res.body.studies)).toBe(true);
            const row = res.body.studies.find((item) => item.id === study.id);
            expect(row).toBeTruthy();
            expect(row.hash).toBe(study.hash);
            expect(res.body.studies.some((item) => item.id === template.id)).toBe(false);
            await server.db.models['study'].deleteById(study.id);
        });

        test('POST without templateId is 400', async () => {
            const res = await bearerPost({name: 'REST no template'});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.templateIdRequired');
        });

        test('POST with a bad templateId is 400', async () => {
            const res = await bearerPost({templateId: 'nope', name: 'REST bad template'});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.invalidTemplateId');
        });

        test('POST with a missing template is 404', async () => {
            const res = await bearerPost({templateId: 99999999, name: 'REST missing template'});
            expect(res.statusCode).toBe(404);
            expect(res.body.message).toBe('errors.rest.templateNotFound');
        });

        test('POST from a study that is not a template is 400', async () => {
            const study = await createStudy('REST not a template');
            const res = await bearerPost({templateId: study.id, name: 'REST from study'});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.notAStudyTemplate');
            await server.db.models['study'].deleteById(study.id);
        });
    });

    describe('get one', () => {
        test('GET one by id and hash', async () => {
            const study = await createStudy('REST get one');
            const byId = await request(server.http)
                .get('/rest/v1/studies/' + study.id)
                .set(auth());
            expect(byId.statusCode).toBe(200);
            expect(byId.body.study.id).toBe(study.id);
            const byHash = await request(server.http)
                .get('/rest/v1/studies/' + study.hash)
                .set(auth());
            expect(byHash.statusCode).toBe(200);
            expect(byHash.body.study.hash).toBe(study.hash);
            await server.db.models['study'].deleteById(study.id);
        });

        test('GET missing id is 404', async () => {
            const res = await request(server.http)
                .get('/rest/v1/studies/99999999')
                .set(auth());
            expect(res.statusCode).toBe(404);
            expect(res.body.message).toBe('errors.rest.studyNotFound');
        });

        test('GET without a bearer token is 401', async () => {
            const res = await request(server.http).get('/rest/v1/studies');
            expect(res.statusCode).toBe(401);
            expect(res.body.message).toBe('errors.rest.missingBearer');
        });
    });

    describe('patch, open, close, delete', () => {
        test('PATCH name and ignores userId', async () => {
            const study = await createStudy('REST patch me');
            const renamed = await request(server.http)
                .patch('/rest/v1/studies/' + study.id)
                .set(auth())
                .send({name: 'REST patched', userId: 999999});
            expect(renamed.statusCode).toBe(200);
            expect(renamed.body.study.name).toBe('REST patched');
            expect(renamed.body.study.userId).toBe(ownerId);
            await server.db.models['study'].deleteById(study.id);
        });

        test('PATCH empty body is 400', async () => {
            const study = await createStudy('REST empty patch');
            const res = await request(server.http)
                .patch('/rest/v1/studies/' + study.id)
                .set(auth())
                .send({});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.noStudyFields');
            await server.db.models['study'].deleteById(study.id);
        });

        test('PATCH rejects badly typed fields', async () => {
            const study = await createStudy('REST bad fields');
            const cases = [
                [{name: 5}, 'errors.rest.invalidStudyField'],
                [{name: '  '}, 'errors.rest.studyNameRequired'],
                [{collab: 'yes'}, 'errors.rest.invalidStudyField'],
                [{timeLimit: 'soon'}, 'errors.rest.invalidStudyField'],
                [{start: 5}, 'errors.rest.invalidStudyField'],
                [{stepDocuments: 'all'}, 'errors.rest.invalidStudyField'],
                [{stepDocuments: [{documentId: 1}]}, 'errors.rest.invalidStudyField'],
                [{stepDocuments: [{id: 1, documentId: 'x'}]}, 'errors.rest.invalidStudyField'],
                [{stepDocuments: [{id: 1, documentId: 99999999}]}, 'errors.rest.stepDocumentNotFound'],
            ];
            for (const [body, message] of cases) {
                const res = await request(server.http)
                    .patch('/rest/v1/studies/' + study.id)
                    .set(auth())
                    .send(body);
                expect({body, status: res.statusCode, message: res.body.message})
                    .toEqual({body, status: 400, message});
            }
            await server.db.models['study'].deleteById(study.id);
        });

        test('limits below 0 and ids below 1 are 400, a limit of 0 (no limit) is kept', async () => {
            const study = await createStudy('REST limit bounds');
            try {
                const cases = [
                    {timeLimit: -1},
                    {limitSessions: -1},
                    {limitSessionsPerUser: -1},
                    {limitSessionsPerUser: '-2'},
                    {workflowId: 0},
                    {workflowId: -1},
                    {tagSetId: 0},
                    {tagSetId: -1},
                ];
                for (const body of cases) {
                    const res = await request(server.http)
                        .patch('/rest/v1/studies/' + study.id)
                        .set(auth())
                        .send(body);
                    expect({body, status: res.statusCode, message: res.body.message})
                        .toEqual({body, status: 400, message: 'errors.rest.invalidStudyField'});
                }
                const name = 'REST negative limit ' + Date.now();
                const created = await bearerPost({templateId: template.id, name, limitSessions: -1});
                expect(created.statusCode).toBe(400);
                expect(created.body.message).toBe('errors.rest.invalidStudyField');
                expect(await server.db.models['study'].count({where: {name}})).toBe(0);

                const zero = await request(server.http)
                    .patch('/rest/v1/studies/' + study.id)
                    .set(auth())
                    .send({timeLimit: 0, limitSessions: 0, limitSessionsPerUser: 0});
                expect(zero.statusCode).toBe(200);
                expect(zero.body.study).toMatchObject({timeLimit: 0, limitSessions: 0, limitSessionsPerUser: 0});
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('PATCH a closed study is 400', async () => {
            const study = await createStudy('REST closed patch');
            await request(server.http)
                .post('/rest/v1/studies/' + study.id + '/close')
                .set(auth())
                .send({});
            const res = await request(server.http)
                .patch('/rest/v1/studies/' + study.id)
                .set(auth())
                .send({name: 'REST too late'});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.studyNotEditable');
            await server.db.models['study'].deleteById(study.id);
        });

        test('item routes on a missing id are 404', async () => {
            const missing = '/rest/v1/studies/99999999';
            const calls = [
                request(server.http).patch(missing).set(auth()).send({name: 'x'}),
                request(server.http).delete(missing).set(auth()),
                request(server.http).post(missing + '/close').set(auth()).send({}),
                request(server.http).post(missing + '/open').set(auth()).send({}),
                request(server.http).post(missing + '/template').set(auth()).send({}),
                request(server.http).get(missing + '/export').set(auth()),
            ];
            for (const res of await Promise.all(calls)) {
                expect(res.statusCode).toBe(404);
                expect(res.body.message).toBe('errors.rest.studyNotFound');
            }
        });

        test('item close, item open, and bulk open share one closed flag', async () => {
            const study = await createStudy('REST close open');
            const closed = await request(server.http)
                .post('/rest/v1/studies/' + study.id + '/close')
                .set(auth())
                .send({notifySessions: false});
            expect(closed.statusCode).toBe(200);
            expect(closed.body.study.closed).toBeTruthy();

            const again = await request(server.http)
                .post('/rest/v1/studies/' + study.id + '/close')
                .set(auth())
                .send({notifySessions: false});
            expect(again.statusCode).toBe(400);
            expect(again.body.message).toBe('errors.rest.studyAlreadyClosed');

            const itemOpened = await request(server.http)
                .post('/rest/v1/studies/' + study.hash + '/open')
                .set(auth())
                .send({});
            expect(itemOpened.statusCode).toBe(200);
            expect(itemOpened.body.study.closed).toBeNull();

            await request(server.http)
                .post('/rest/v1/studies/' + study.id + '/close')
                .set(auth())
                .send({notifySessions: false});
            const opened = await request(server.http)
                .post('/rest/v1/studies/open')
                .set(auth())
                .send({ids: [study.id]});
            expect(opened.statusCode).toBe(200);
            expect(opened.body.openedCount).toBe(1);
            expect(opened.body.studies[0].closed).toBeNull();
            await server.db.models['study'].deleteById(study.id);
        });

        test('bulk close and item delete', async () => {
            const first = await createStudy('REST bulk a');
            const second = await createStudy('REST bulk b');
            const closed = await request(server.http)
                .post('/rest/v1/studies/close')
                .set(auth())
                .send({ids: [first.id, second.id], notifySessions: false});
            expect(closed.statusCode).toBe(200);
            expect(closed.body.closedCount).toBe(2);

            const deleted = await request(server.http)
                .delete('/rest/v1/studies/' + first.hash)
                .set(auth());
            expect(deleted.statusCode).toBe(200);
            expect(deleted.body.success).toBe(true);
            const missing = await request(server.http)
                .get('/rest/v1/studies/' + first.id)
                .set(auth());
            expect(missing.statusCode).toBe(404);

            const bulkDeleted = await request(server.http)
                .post('/rest/v1/studies/delete')
                .set(auth())
                .send({ids: [second.id]});
            expect(bulkDeleted.statusCode).toBe(200);
            expect(bulkDeleted.body.deletedCount).toBe(1);
            const alsoMissing = await request(server.http)
                .get('/rest/v1/studies/' + second.id)
                .set(auth());
            expect(alsoMissing.statusCode).toBe(404);
        });

        test('bulk routes need a list of integer ids', async () => {
            for (const action of ['close', 'open', 'delete']) {
                const empty = await request(server.http)
                    .post('/rest/v1/studies/' + action)
                    .set(auth())
                    .send({});
                expect(empty.statusCode).toBe(400);
                expect(empty.body.message).toBe('errors.rest.studyIdsRequired');
                const bad = await request(server.http)
                    .post('/rest/v1/studies/' + action)
                    .set(auth())
                    .send({ids: ['abc']});
                expect(bad.statusCode).toBe(400);
                expect(bad.body.message).toBe('errors.rest.invalidStudyIds');
            }
        });

        test('bulk close skips a missing id and closes the rest', async () => {
            const study = await createStudy('REST bulk partial');
            const res = await request(server.http)
                .post('/rest/v1/studies/close')
                .set(auth())
                .send({ids: [study.id, 99999999]});
            expect(res.statusCode).toBe(200);
            expect(res.body.closedCount).toBe(1);
            expect(res.body.studies[0].id).toBe(study.id);
            await server.db.models['study'].deleteById(study.id);
        });
        test('a bulk route with one id answers like a bulk with many: 200 with the failed list', async () => {
            const missing = 99999999;
            const counts = {close: 'closedCount', open: 'openedCount', delete: 'deletedCount'};
            for (const [action, count] of Object.entries(counts)) {
                const res = await request(server.http)
                    .post('/rest/v1/studies/' + action)
                    .set(auth())
                    .send({ids: [missing]});
                expect({action, status: res.statusCode, count: res.body[count]}).toEqual({action, status: 200, count: 0});
                expect(res.body.failed).toEqual([{id: missing, message: 'errors.rest.studyNotFound', error: expect.any(String)}]);
                if (action !== 'delete') {
                    expect(res.body.studies).toEqual([]);
                }
            }

            const study = await createStudy('REST bulk one already closed');
            try {
                await request(server.http).post('/rest/v1/studies/' + study.id + '/close').set(auth()).send({});
                const again = await request(server.http)
                    .post('/rest/v1/studies/close')
                    .set(auth())
                    .send({ids: [study.id]});
                expect(again.statusCode).toBe(200);
                expect(again.body.closedCount).toBe(0);
                expect(again.body.failed).toEqual([{id: study.id, message: 'errors.rest.studyAlreadyClosed', error: expect.any(String)}]);

                // The item routes still answer the error itself.
                const item = await request(server.http).post('/rest/v1/studies/' + study.id + '/close').set(auth()).send({});
                expect(item.statusCode).toBe(400);
                expect(item.body.message).toBe('errors.rest.studyAlreadyClosed');
                const itemMissing = await request(server.http).post('/rest/v1/studies/' + missing + '/close').set(auth()).send({});
                expect(itemMissing.statusCode).toBe(404);
                expect(itemMissing.body.message).toBe('errors.rest.studyNotFound');
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });
    });

    describe('template, export, import', () => {
        test('POST template saves the study as a template', async () => {
            const study = await createStudy('REST save template');
            const saved = await request(server.http)
                .post('/rest/v1/studies/' + study.id + '/template')
                .set(auth())
                .send({});
            expect(saved.statusCode).toBe(201);
            expect(saved.body.study.template).toBe(true);
            expect(saved.body.study.id).not.toBe(study.id);
            expect(saved.body.study.name).toBe(study.name);
            await server.db.models['study'].deleteById(saved.body.study.id);
            await server.db.models['study'].deleteById(study.id);
        });

        test('a template saved from a closed study version is open and has no parent study', async () => {
            const parent = await createStudy('REST template parent');
            const study = await createStudy('REST template from closed');
            const models = server.db.models;
            let templateId;
            try {
                // As versioning leaves an old version: closed, with a parent study.
                await models['study'].update({parentStudyId: parent.id}, {where: {id: study.id}, hooks: false});
                const closed = await request(server.http).post('/rest/v1/studies/' + study.id + '/close').set(auth()).send({});
                expect(closed.statusCode).toBe(200);

                const saved = await request(server.http)
                    .post('/rest/v1/studies/' + study.id + '/template')
                    .set(auth())
                    .send({});
                expect(saved.statusCode).toBe(201);
                templateId = saved.body.study.id;
                expect(saved.body.study.template).toBe(true);
                expect(saved.body.study.closed).toBeNull();
                expect(saved.body.study.parentStudyId).toBeNull();
                const row = await models['study'].findOne({where: {id: templateId}, raw: true});
                expect(row).toMatchObject({closed: null, userIdClosed: null, parentStudyId: null});

                // The study itself is unchanged.
                const source = await models['study'].findOne({where: {id: study.id}, raw: true});
                expect(source.closed).not.toBeNull();
                expect(source.userIdClosed).toBe(ownerId);
                expect(source.parentStudyId).toBe(parent.id);
            } finally {
                if (templateId) {
                    await models['study'].deleteById(templateId);
                }
                await models['study'].deleteById(study.id);
                await models['study'].deleteById(parent.id);
            }
        });

        test('GET export json and yaml, then POST import creates a template', async () => {
            const study = await createStudy('REST export me');
            const jsonExport = await request(server.http)
                .get('/rest/v1/studies/' + study.id + '/export?format=json')
                .set(auth());
            expect(jsonExport.statusCode).toBe(200);
            expect(Array.isArray(jsonExport.body)).toBe(true);
            expect(jsonExport.body[0].name).toBe('REST export me');
            expect(jsonExport.body[0].id).toBeUndefined();
            expect(Array.isArray(jsonExport.body[0].study_step)).toBe(true);

            const yamlExport = await request(server.http)
                .get('/rest/v1/studies/' + study.hash + '/export?format=yaml')
                .set(auth());
            expect(yamlExport.statusCode).toBe(200);
            const parsedYaml = yaml.load(yamlExport.text);
            expect(parsedYaml[0].name).toBe('REST export me');
            expect(Array.isArray(parsedYaml[0].study_step)).toBe(true);

            const imported = await request(server.http)
                .post('/rest/v1/studies/import')
                .set(auth())
                .send(jsonExport.body);
            expect(imported.statusCode).toBe(201);
            expect(imported.body.studies[0].template).toBe(true);
            expect(imported.body.studies[0].userId).toBe(ownerId);
            expect(imported.body.studies[0].name).toBe('REST export me');

            const importedYaml = await request(server.http)
                .post('/rest/v1/studies/import')
                .set(auth())
                .send({format: 'yaml', content: yamlExport.text});
            expect(importedYaml.statusCode).toBe(201);
            expect(importedYaml.body.studies[0].template).toBe(true);

            await server.db.models['study'].deleteById(imported.body.studies[0].id);
            await server.db.models['study'].deleteById(importedYaml.body.studies[0].id);
            await server.db.models['study'].deleteById(study.id);
        });

        test('GET export defaults to json, accepts yml, and rejects other formats', async () => {
            const study = await createStudy('REST export formats');
            const plain = await request(server.http)
                .get('/rest/v1/studies/' + study.id + '/export')
                .set(auth());
            expect(plain.statusCode).toBe(200);
            expect(plain.headers['content-type']).toMatch(/^application\/json/);
            const yml = await request(server.http)
                .get('/rest/v1/studies/' + study.id + '/export?format=yml')
                .set(auth());
            expect(yml.statusCode).toBe(200);
            expect(yml.headers['content-type']).toMatch(/^application\/yaml/);
            const csv = await request(server.http)
                .get('/rest/v1/studies/' + study.id + '/export?format=csv')
                .set(auth());
            expect(csv.statusCode).toBe(400);
            expect(csv.body.message).toBe('errors.rest.unsupportedExportFormat');
            await server.db.models['study'].deleteById(study.id);
        });

        test('POST import keeps only study fields and ignores owner and state columns', async () => {
            const res = await request(server.http)
                .post('/rest/v1/studies/import')
                .set(auth())
                .send([{
                    name: 'REST import allow-list',
                    workflowId: workflow.id,
                    userId: 999999,
                    createdByUserId: 999999,
                    closed: '2020-01-01T00:00:00.000Z',
                    template: false,
                }]);
            expect(res.statusCode).toBe(201);
            const imported = res.body.studies[0];
            expect(imported.userId).toBe(ownerId);
            expect(imported.template).toBe(true);
            expect(imported.closed == null).toBe(true);
            expect(imported.createdByUserId).not.toBe(999999);
            await server.db.models['study'].deleteById(imported.id);
        });

        test('POST import that fails on the second study keeps nothing of the first', async () => {
            const res = await request(server.http)
                .post('/rest/v1/studies/import')
                .set(auth())
                .send([
                    {name: 'REST import halfway first', workflowId: workflow.id},
                    {name: 'REST import halfway second', workflowId: workflow.id, stepDocuments: [{id: 1, documentId: 99999999}]},
                ]);
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.stepDocumentNotFound');
            // Rolled back, not soft-deleted: no row at all.
            expect(await server.db.models['study'].count({where: {name: 'REST import halfway first'}})).toBe(0);
        });

        test('export then import keeps the steps with their documents', async () => {
            const models = server.db.models;
            const stepWorkflow = await models['workflow'].add({name: 'REST step workflow', description: 'one step', userId: ownerId});
            const step = await models['workflow_step'].add({
                workflowId: stepWorkflow.id, stepType: 1, workflowStepPrevious: null, allowBackward: true,
            });
            const doc = await models['document'].add({name: 'REST step document', type: 1, userId: ownerId});
            const created = [];
            try {
                // The shape export returns: study fields plus study_step rows.
                const first = await request(server.http)
                    .post('/rest/v1/studies/import')
                    .set(auth())
                    .send([{name: 'REST import with steps', workflowId: stepWorkflow.id,
                        study_step: [{workflowStepId: step.id, documentId: doc.id, configuration: {}}]}]);
                expect(first.statusCode).toBe(201);
                created.push(first.body.studies[0].id);
                const stepsOf = (studyId) => models['study_step'].findAll({where: {studyId, deleted: false}, raw: true});
                expect((await stepsOf(created[0])).map((row) => row.documentId)).toEqual([doc.id]);

                const exported = await request(server.http)
                    .get('/rest/v1/studies/' + created[0] + '/export?format=json')
                    .set(auth());
                expect(exported.statusCode).toBe(200);
                const again = await request(server.http)
                    .post('/rest/v1/studies/import')
                    .set(auth())
                    .send(exported.body);
                expect(again.statusCode).toBe(201);
                created.push(again.body.studies[0].id);
                expect((await stepsOf(created[1])).map((row) => row.documentId)).toEqual([doc.id]);
            } finally {
                for (const id of created) {
                    await models['study'].deleteById(id);
                }
                await models['document'].deleteById(doc.id);
                await models['workflow_step'].deleteById(step.id);
                await models['workflow'].deleteById(stepWorkflow.id);
            }
        });

        test('export carries only allow-listed study fields, and the file imports back to the same settings', async () => {
            const models = server.db.models;
            const study = await createStudy('REST export allow-list', {
                timeLimit: 30, limitSessions: 5, limitSessionsPerUser: 2, collab: false, resumable: true,
                multipleSubmit: true, anonymize: true, enableEmailNotifications: false,
                start: '2030-01-01T00:00:00.000Z', end: '2030-02-01T00:00:00.000Z', aiCostLimitTotal: 3,
            });
            let importedId;
            try {
                // Columns an export must not carry, set on the row so a leak would show.
                await models['study'].update({userIdClosed: ownerId, closed: new Date()}, {where: {id: study.id}, hooks: false});
                const exported = await request(server.http).get('/rest/v1/studies/' + study.id + '/export?format=json').set(auth());
                expect(exported.statusCode).toBe(200);
                const record = exported.body[0];
                expect(Object.keys(record).sort()).toEqual([
                    'aiCostLimitPerSession', 'aiCostLimitPerUser', 'aiCostLimitTotal', 'anonymize', 'collab',
                    'description', 'enableEmailNotifications', 'end', 'limitSessions', 'limitSessionsPerUser',
                    'multipleSubmit', 'name', 'resumable', 'start', 'study_step', 'tagSetId', 'template', 'timeLimit',
                    'workflowId',
                ]);
                for (const key of ['id', 'hash', 'userId', 'createdByUserId', 'userIdClosed', 'projectId', 'closed',
                    'parentStudyId', 'deleted', 'deletedAt', 'createdAt', 'updatedAt']) {
                    expect(record).not.toHaveProperty(key);
                }

                const imported = await request(server.http).post('/rest/v1/studies/import').set(auth()).send(exported.body);
                expect(imported.statusCode).toBe(201);
                const copy = imported.body.studies[0];
                importedId = copy.id;
                expect(copy).toMatchObject({
                    name: 'REST export allow-list', workflowId: study.workflowId, template: true, userId: ownerId,
                    timeLimit: 30, limitSessions: 5, limitSessionsPerUser: 2, collab: false, resumable: true,
                    multipleSubmit: true, anonymize: true, enableEmailNotifications: false,
                    start: '2030-01-01T00:00:00.000Z', end: '2030-02-01T00:00:00.000Z', aiCostLimitTotal: 3,
                    closed: null, parentStudyId: null,
                });
                expect(copy.description).toEqual(study.description);
                const stepsOf = async (studyId) => (await models['study_step'].findAll({where: {studyId, deleted: false}, raw: true}))
                    .map((row) => [row.workflowStepId, row.documentId]).sort();
                expect(await stepsOf(importedId)).toEqual(await stepsOf(study.id));
            } finally {
                if (importedId) {
                    await models['study'].deleteById(importedId);
                }
                await models['study'].deleteById(study.id);
            }
        });

        test('POST import rejects a badly typed study field', async () => {
            const res = await request(server.http)
                .post('/rest/v1/studies/import')
                .set(auth())
                .send([{name: 'REST import bad type', workflowId: workflow.id, collab: 'yes'}]);
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.invalidStudyField');
        });

        test('POST import rejects empty, unparsable, and unknown-format content', async () => {
            const cases = [
                [{}, 'errors.rest.importContentRequired'],
                [[], 'errors.rest.importContentRequired'],
                [[1], 'errors.rest.importContentRequired'],
                [{content: '{}'}, 'errors.rest.importContentRequired'],
                [{content: '[{'}, 'errors.rest.importParseFailed'],
                [{format: 'csv', content: '[]'}, 'errors.rest.unsupportedExportFormat'],
            ];
            for (const [body, message] of cases) {
                const res = await request(server.http)
                    .post('/rest/v1/studies/import')
                    .set(auth())
                    .send(body);
                expect({body, status: res.statusCode, message: res.body.message})
                    .toEqual({body, status: 400, message});
            }
        });
    });

    describe('token rights', () => {
        test('token without studies.view is 403', async () => {
            const scoped = await request(server.http)
                .post('/auth/api-tokens')
                .set('Cookie', cookie)
                .send({
                    name: 'studies denied',
                    rights: ['frontend.dashboard.submissions.view'],
                });
            expect(scoped.statusCode).toBe(201);
            try {
                const denied = await request(server.http)
                    .get('/rest/v1/studies')
                    .set('Authorization', 'Bearer ' + scoped.body.secret);
                expect(denied.statusCode).toBe(403);
                expect(denied.body.message).toBe('errors.rest.missingTokenRight');
            } finally {
                await request(server.http)
                    .delete('/auth/api-tokens/' + scoped.body.token.id)
                    .set('Cookie', cookie);
            }
        });

        test('a token with only studies.view lists, creates its own study, and cannot use the bulk routes', async () => {
            const scoped = await request(server.http)
                .post('/auth/api-tokens')
                .set('Cookie', cookie)
                .send({
                    name: 'studies view only',
                    rights: [STUDIES_VIEW],
                });
            expect(scoped.statusCode).toBe(201);
            try {
                const listed = await request(server.http)
                    .get('/rest/v1/studies')
                    .set('Authorization', 'Bearer ' + scoped.body.secret);
                expect(listed.statusCode).toBe(200);
                // As in the dashboard, creating and changing own studies needs only the Studies page.
                const created = await request(server.http)
                    .post('/rest/v1/studies')
                    .set('Authorization', 'Bearer ' + scoped.body.secret)
                    .send({templateId: template.id, name: 'own study, view key'});
                expect(created.statusCode).toBe(201);
                const removed = await request(server.http)
                    .delete('/rest/v1/studies/' + created.body.study.id)
                    .set('Authorization', 'Bearer ' + scoped.body.secret);
                expect(removed.statusCode).toBe(200);
                const bulk = await request(server.http)
                    .post('/rest/v1/studies/close')
                    .set('Authorization', 'Bearer ' + scoped.body.secret)
                    .send({ids: [created.body.study.id]});
                expect(bulk.statusCode).toBe(403);
                expect(bulk.body.message).toBe('errors.rest.missingTokenRight');
            } finally {
                await request(server.http)
                    .delete('/auth/api-tokens/' + scoped.body.token.id)
                    .set('Cookie', cookie);
            }
        });
    });

    describe('non-admin access', () => {
        let researcher;
        let researcherSecret;
        let researcherTokenId;
        let researcherCookie;
        let researcherUserId;

        beforeAll(async () => {
            researcher = await addResearcherUser(server.db.models);
            const login = await request(server.http)
                .post('/auth/login')
                .send({
                    username: researcher.user.email,
                    password: researcher.password,
                });
            expect(login.statusCode).toBe(200);
            researcherCookie = login.headers['set-cookie'];
            researcherUserId = login.body.user.id;

            const created = await request(server.http)
                .post('/auth/api-tokens')
                .set('Cookie', researcherCookie)
                .send({
                    name: 'researcher studies',
                    rights: [STUDIES_VIEW],
                });
            expect(created.statusCode).toBe(201);
            researcherSecret = created.body.secret;
            researcherTokenId = created.body.token.id;
        });

        afterAll(async () => {
            if (researcherCookie && researcherTokenId) {
                await request(server.http)
                    .delete('/auth/api-tokens/' + researcherTokenId)
                    .set('Cookie', researcherCookie);
            }
            if (researcher && researcher.user.id) {
                await server.db.models['user'].deleteById(researcher.user.id);
            }
        });

        function researcherAuth() {
            return {'Authorization': 'Bearer ' + researcherSecret};
        }

        test('GET another user study is 403 not 404', async () => {
            const study = await createStudy('admin hidden study');
            try {
                const res = await request(server.http)
                    .get('/rest/v1/studies/' + study.id)
                    .set(researcherAuth());
                expect(res.statusCode).toBe(403);
                expect(res.body.message).toBe('errors.rest.studyNoAccess');
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('non-admin list is own studies only', async () => {
            const adminStudy = await createStudy('admin not in researcher list');
            const own = await server.db.models['study'].add({
                name: 'researcher own study',
                description: 'own',
                workflowId: workflow.id,
                userId: researcherUserId,
                template: false,
                collab: false,
                resumable: false,
                multipleSubmit: false,
                enableEmailNotifications: false,
            }, {context: {stepDocuments: []}});
            try {
                const listed = await request(server.http)
                    .get('/rest/v1/studies')
                    .set(researcherAuth());
                expect(listed.statusCode).toBe(200);
                expect(listed.body.studies.some((row) => row.id === own.id)).toBe(true);
                expect(listed.body.studies.some((row) => row.id === adminStudy.id)).toBe(false);
                const one = await request(server.http)
                    .get('/rest/v1/studies/' + own.hash)
                    .set(researcherAuth());
                expect(one.statusCode).toBe(200);
                expect(one.body.study.id).toBe(own.id);
            } finally {
                await server.db.models['study'].deleteById(own.id);
                await server.db.models['study'].deleteById(adminStudy.id);
            }
        });

        test('non-admin cannot create from another user\'s private template', async () => {
            const res = await request(server.http)
                .post('/rest/v1/studies')
                .set(researcherAuth())
                .send({templateId: template.id, name: 'researcher create'});
            expect(res.statusCode).toBe(403);
            expect(res.body.message).toBe('errors.rest.studyNoAccess');
        });
    });

    describe('admin owner with a narrow token', () => {
        let other;
        let otherStudy;
        let narrow;

        beforeAll(async () => {
            other = (await addResearcherUser(server.db.models)).user;
            otherStudy = await server.db.models['study'].add({
                name: 'someone else study',
                workflowId: workflow.id,
                userId: other.id,
                template: false,
            }, {context: {stepDocuments: []}});
            const created = await request(server.http)
                .post('/auth/api-tokens')
                .set('Cookie', cookie)
                .send({name: 'admin narrow studies', rights: [STUDIES_VIEW]});
            expect(created.statusCode).toBe(201);
            narrow = created.body;
        });

        afterAll(async () => {
            await request(server.http).delete('/auth/api-tokens/' + narrow.token.id).set('Cookie', cookie);
            await server.db.models['study'].deleteById(otherStudy.id);
            await server.db.models['user'].deleteById(other.id);
        });

        test('without studies.fullAccess and canManageStudies on the token another user study is hidden and cannot be changed', async () => {
            const bearer = {'Authorization': 'Bearer ' + narrow.secret};
            const listed = await request(server.http).get('/rest/v1/studies').set(bearer);
            expect(listed.statusCode).toBe(200);
            expect(listed.body.studies.some((study) => study.id === otherStudy.id)).toBe(false);
            const got = await request(server.http).get('/rest/v1/studies/' + otherStudy.id).set(bearer);
            expect(got.statusCode).toBe(403);
            const patched = await request(server.http)
                .patch('/rest/v1/studies/' + otherStudy.id)
                .set(bearer)
                .send({name: 'taken over'});
            expect(patched.statusCode).toBe(403);
            const deleted = await request(server.http).delete('/rest/v1/studies/' + otherStudy.id).set(bearer);
            expect(deleted.statusCode).toBe(403);
        });

        test('the full admin token still reaches that study', async () => {
            const got = await request(server.http).get('/rest/v1/studies/' + otherStudy.id).set(auth());
            expect(got.statusCode).toBe(200);
        });
    });
    describe('review fixes', () => {
        test('a study date that is not a date is 400, not a server error', async () => {
            const study = await createStudy('REST bad date');
            try {
                const res = await request(server.http)
                    .patch('/rest/v1/studies/' + study.id)
                    .set(auth())
                    .send({start: 'next week'});
                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe('errors.rest.invalidStudyField');
                const ok = await request(server.http)
                    .patch('/rest/v1/studies/' + study.id)
                    .set(auth())
                    .send({start: '2030-01-01T00:00:00.000Z', end: null});
                expect(ok.statusCode).toBe(200);
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('a bulk close sends its emails one study at a time, after answering', async () => {
            const models = server.db.models;
            const reader = await addResearcherUser(models);
            const studies = [];
            for (const name of ['REST mail one', 'REST mail two', 'REST mail three']) {
                const study = await createStudy(name);
                // Only an open session is needed; without hooks, so the template needs no steps.
                await models['study_session'].create({studyId: study.id, userId: reader.user.id, hash: require('crypto').randomUUID(), deleted: false}, {hooks: false});
                studies.push(study);
            }
            const original = server.sendMail;
            let active = 0;
            let maxActive = 0;
            let sent = 0;
            server.sendMail = async () => {
                active += 1;
                maxActive = Math.max(maxActive, active);
                await new Promise((resolve) => setTimeout(resolve, 50));
                active -= 1;
                sent += 1;
            };
            try {
                const res = await request(server.http)
                    .post('/rest/v1/studies/close')
                    .set(auth())
                    .send({ids: studies.map((study) => study.id), notifySessions: true});
                expect(res.statusCode).toBe(200);
                expect(res.body.closedCount).toBe(3);
                const end = Date.now() + 5000;
                while (sent < 3 && Date.now() < end) {
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
                expect(sent).toBe(3);
                expect(maxActive).toBe(1);
            } finally {
                server.sendMail = original;
                for (const study of studies) {
                    await models['study'].deleteById(study.id);
                }
                await models['user'].deleteById(reader.user.id);
            }
        });

        test('a bulk close whose request died is taken over only after the 10-minute lease', async () => {
            const models = server.db.models;
            const studies = [];
            for (const name of ['REST lease one', 'REST lease two', 'REST lease three']) {
                studies.push(await createStudy(name));
            }
            const ids = studies.map((study) => study.id);
            const key = 'lease-' + Date.now();
            const close = () => request(server.http).post('/rest/v1/studies/close').set(auth())
                .set('Idempotency-Key', key).send({ids});
            const ageKey = (minutes) => server.db.sequelize.query(
                `UPDATE "api_idempotency_key" SET "updatedAt" = NOW() - INTERVAL '${minutes} minutes' WHERE "idempotencyKey" = :key`,
                {replacements: {key}});
            try {
                const first = await close();
                expect(first.statusCode).toBe(200);
                expect(first.body.closedCount).toBe(3);
                // Pretend the request died after closing two studies, before storing its answer.
                await models['api_idempotency_key'].update({statusCode: null, responseBody: null}, {where: {idempotencyKey: key}});
                const reopened = await request(server.http).post(`/rest/v1/studies/${ids[2]}/open`).set(auth()).send({});
                expect(reopened.statusCode).toBe(200);

                await ageKey(2);
                const tooSoon = await close();
                expect(tooSoon.statusCode).toBe(409);
                expect(tooSoon.body.message).toBe('errors.rest.idempotencyKeyInProgress');

                await ageKey(11);
                const retry = await close();
                expect(retry.statusCode).toBe(200);
                // Only the study the "crash" left open is closed again; the others are skipped.
                expect(retry.body.closedCount).toBe(1);
                for (const id of ids) {
                    expect((await models['study'].getById(id)).closed).toBeTruthy();
                }
                // The retry stored its answer, so a further retry replays it.
                const replay = await close();
                expect(replay.headers['idempotent-replayed']).toBe('true');
                expect(replay.body.closedCount).toBe(1);
            } finally {
                for (const id of ids) {
                    await models['study'].deleteById(id);
                }
            }
        });

        test('AI cost limits: set on create, returned, changed in place, removed, and checked', async () => {
            const models = server.db.models;
            const study = await createStudy('REST AI limits', {aiCostLimitTotal: 5, aiCostLimitPerUser: 1.5});
            try {
                expect(study.aiCostLimitTotal).toBe(5);
                expect(study.aiCostLimitPerUser).toBe(1.5);
                expect(study.aiCostLimitPerSession).toBeNull();
                const got = await request(server.http).get('/rest/v1/studies/' + study.id).set(auth());
                expect(got.body.study.aiCostLimitTotal).toBe(5);
                const before = await models['ai_budget'].findOne({where: {studyId: study.id, limitType: 0, deleted: false}, raw: true});

                const changed = await request(server.http).patch('/rest/v1/studies/' + study.id).set(auth())
                    .send({aiCostLimitTotal: 7, aiCostLimitPerUser: null});
                expect(changed.statusCode).toBe(200);
                expect(changed.body.study.aiCostLimitTotal).toBe(7);
                expect(changed.body.study.aiCostLimitPerUser).toBeNull();
                // Changed in place, so what was already spent still counts against the limit.
                const after = await models['ai_budget'].findOne({where: {studyId: study.id, limitType: 0, deleted: false}, raw: true});
                expect(after.id).toBe(before.id);

                for (const bad of [-1, 'five']) {
                    const res = await request(server.http).patch('/rest/v1/studies/' + study.id).set(auth())
                        .send({aiCostLimitTotal: bad});
                    expect({bad, status: res.statusCode}).toEqual({bad, status: 400});
                }
            } finally {
                await models['study'].deleteById(study.id);
            }
        });

        test('a study created from a template keeps the template\'s AI cost limits unless it sets its own', async () => {
            const models = server.db.models;
            const cap = await models['ai_budget'].create({studyId: template.id, limitType: 0, costLimit: 3, deleted: false},
                {context: {currentUserId: ownerId}});
            const created = [];
            try {
                created.push(await createStudy('REST inherits limit'));
                expect(created[0].aiCostLimitTotal).toBe(3);
                created.push(await createStudy('REST own limit', {aiCostLimitTotal: 9}));
                expect(created[1].aiCostLimitTotal).toBe(9);
            } finally {
                for (const study of created) {
                    await models['study'].deleteById(study.id);
                }
                await models['ai_budget'].destroy({where: {id: cap.id}, force: true});
            }
        });

        test('bulk routes take at most 100 ids', async () => {
            const ids = Array.from({length: 101}, (_, i) => i + 1);
            for (const route of ['close', 'open', 'delete']) {
                const res = await request(server.http)
                    .post('/rest/v1/studies/' + route)
                    .set(auth())
                    .send({ids});
                expect({route, status: res.statusCode, message: res.body.message})
                    .toEqual({route, status: 400, message: 'errors.rest.tooManyStudyIds'});
            }
        });

        test('the list uses the system default project when the user has none of their own', async () => {
            const models = server.db.models;
            const systemDefault = parseInt(await models['setting'].get('projects.default'), 10);
            const own = await models['user_setting'].get('projects.default', ownerId);
            const project = await models['project'].add({name: 'REST other project', userId: ownerId});
            const study = await models['study'].add({
                name: 'REST study in other project', workflowId: workflow.id, userId: ownerId,
                projectId: project.id, template: false,
            }, {context: {stepDocuments: []}});
            const listedIds = async () => (await request(server.http).get('/rest/v1/studies').set(auth()))
                .body.studies.map((row) => row.id);
            // Plain SQL: user_setting has no id column, and removing the row restores "no own setting" exactly.
            const dropOwnSetting = () => server.db.sequelize.query(
                'DELETE FROM "user_setting" WHERE "userId" = :userId AND "key" = \'projects.default\'',
                {replacements: {userId: ownerId}});
            try {
                expect(project.id).not.toBe(systemDefault);
                await dropOwnSetting();
                expect(await listedIds()).not.toContain(study.id);
                await models['user_setting'].set('projects.default', String(project.id), ownerId);
                expect(await listedIds()).toContain(study.id);
            } finally {
                await dropOwnSetting();
                if (own !== null) {
                    await models['user_setting'].set('projects.default', own, ownerId);
                }
                await models['study'].deleteById(study.id);
                await models['project'].deleteById(project.id);
            }
        });
    });

    describe('second review: who may change a study', () => {
        let other;
        let narrow;
        let manager;

        beforeAll(async () => {
            other = (await addResearcherUser(server.db.models)).user;
            // No studies.fullAccess or canManageStudies: only the creator rule decides.
            const created = await request(server.http)
                .post('/auth/api-tokens')
                .set('Cookie', cookie)
                .send({name: 'creator rule studies', rights: [STUDIES_VIEW]});
            expect(created.statusCode).toBe(201);
            narrow = created.body;
            // canManageStudies: the bulk routes, and other users' studies (admins by default).
            const managing = await request(server.http)
                .post('/auth/api-tokens')
                .set('Cookie', cookie)
                .send({name: 'manage studies', rights: [STUDIES_VIEW, 'frontend.dashboard.studies.canManageStudies']});
            expect(managing.statusCode).toBe(201);
            manager = managing.body;
        });

        afterAll(async () => {
            await request(server.http).delete('/auth/api-tokens/' + narrow.token.id).set('Cookie', cookie);
            await request(server.http).delete('/auth/api-tokens/' + manager.token.id).set('Cookie', cookie);
            await server.db.models['user'].deleteById(other.id);
        });

        function narrowCall(method, path, body, token = narrow) {
            const req = request(server.http)[method](path).set('Authorization', 'Bearer ' + token.secret);
            return body === undefined ? req : req.send(body);
        }

        function addStudy(name, userId, createdByUserId) {
            return server.db.models['study'].add({
                name, workflowId: workflow.id, userId, createdByUserId, template: false,
            }, {context: {stepDocuments: []}});
        }

        test('the creator of an assignment study may change it, though userId is someone else', async () => {
            // Like a review study: the teacher (token owner) created it, userId is the assignment user.
            const study = await addStudy('REST created by me', other.id, ownerId);
            const templates = [];
            try {
                expect((await narrowCall('patch', '/rest/v1/studies/' + study.id, {name: 'renamed by creator'})).statusCode).toBe(200);
                expect((await narrowCall('post', '/rest/v1/studies/' + study.id + '/close', {})).statusCode).toBe(200);
                expect((await narrowCall('post', '/rest/v1/studies/' + study.id + '/open', {})).statusCode).toBe(200);
                const saved = await narrowCall('post', '/rest/v1/studies/' + study.id + '/template', {});
                expect(saved.statusCode).toBe(201);
                templates.push(saved.body.study.id);
                expect((await narrowCall('delete', '/rest/v1/studies/' + study.id)).statusCode).toBe(200);
            } finally {
                for (const id of templates) {
                    await server.db.models['study'].deleteById(id);
                }
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('bulk close, open, and delete need canManageStudies and list each study that failed, with its error', async () => {
            const mine = await addStudy('REST bulk mine', ownerId, null);
            const theirs = await addStudy('REST bulk theirs', other.id, null);
            const ids = [mine.id, theirs.id, 99999999];
            const expectFailed = (failed) => {
                expect(failed).toEqual([
                    {id: 99999999, message: 'errors.rest.studyNotFound', error: expect.any(String)},
                ]);
            };
            try {
                const refused = await narrowCall('post', '/rest/v1/studies/close', {ids});
                expect(refused.statusCode).toBe(403);
                expect(refused.body.message).toBe('errors.rest.missingTokenRight');

                // canManageStudies reaches other users' studies too, like an admin in the dashboard.
                const closed = await narrowCall('post', '/rest/v1/studies/close', {ids}, manager);
                expect(closed.statusCode).toBe(200);
                expect(closed.body.closedCount).toBe(2);
                expect(closed.body.studies.map((study) => study.id)).toEqual([mine.id, theirs.id]);
                expectFailed(closed.body.failed);

                const opened = await narrowCall('post', '/rest/v1/studies/open', {ids}, manager);
                expect(opened.body.openedCount).toBe(2);
                expectFailed(opened.body.failed);

                const deleted = await narrowCall('post', '/rest/v1/studies/delete', {ids}, manager);
                expect(deleted.body.deletedCount).toBe(2);
                expectFailed(deleted.body.failed);

                // Nothing failed: the list is there, and empty.
                const fine = await addStudy('REST bulk fine', ownerId, null);
                const allGood = await narrowCall('post', '/rest/v1/studies/close', {ids: [fine.id]}, manager);
                expect(allGood.body.failed).toEqual([]);
                await server.db.models['study'].deleteById(fine.id);
            } finally {
                await server.db.models['study'].deleteById(mine.id);
                await server.db.models['study'].deleteById(theirs.id);
            }
        });

        test('the userId person of a study someone else created may not change it', async () => {
            const study = await addStudy('REST created by other', ownerId, other.id);
            try {
                expect((await narrowCall('patch', '/rest/v1/studies/' + study.id, {name: 'taken over'})).statusCode).toBe(403);
                expect((await narrowCall('post', '/rest/v1/studies/' + study.id + '/close', {})).statusCode).toBe(403);
                expect((await narrowCall('post', '/rest/v1/studies/' + study.id + '/open', {})).statusCode).toBe(403);
                expect((await narrowCall('post', '/rest/v1/studies/' + study.id + '/template', {})).statusCode).toBe(403);
                expect((await narrowCall('delete', '/rest/v1/studies/' + study.id)).statusCode).toBe(403);
                const unchanged = await server.db.models['study'].getById(study.id);
                expect(unchanged.name).toBe('REST created by other');
                expect(unchanged.deleted).toBe(false);
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });
    });

    describe('second review: tag sets a study may use', () => {
        let other;
        const sets = {};

        beforeAll(async () => {
            const models = server.db.models;
            other = (await addResearcherUser(models)).user;
            sets.own = await models['tag_set'].add({name: 'REST own tag set', userId: ownerId, public: false});
            sets.otherPublic = await models['tag_set'].add({name: 'REST other public tag set', userId: other.id, public: true});
            sets.otherPrivate = await models['tag_set'].add({name: 'REST other private tag set', userId: other.id, public: false});
            sets.deleted = await models['tag_set'].add({name: 'REST deleted tag set', userId: ownerId, public: false});
            await models['tag_set'].deleteById(sets.deleted.id);
        });

        afterAll(async () => {
            for (const set of Object.values(sets)) {
                await server.db.models['tag_set'].deleteById(set.id);
            }
            await server.db.models['user'].deleteById(other.id);
        });

        test('create accepts an own or public tag set, refuses a private, deleted, or unknown one', async () => {
            const made = [];
            try {
                for (const set of [sets.own, sets.otherPublic]) {
                    const ok = await bearerPost({templateId: template.id, name: 'REST tag set ok', tagSetId: set.id});
                    expect(ok.statusCode).toBe(201);
                    expect(ok.body.study.tagSetId).toBe(set.id);
                    made.push(ok.body.study.id);
                }
                const foreign = await bearerPost({templateId: template.id, name: 'REST tag set foreign', tagSetId: sets.otherPrivate.id});
                expect(foreign.statusCode).toBe(403);
                expect(foreign.body.message).toBe('errors.rest.tagSetNoAccess');
                for (const id of [sets.deleted.id, 99999999]) {
                    const missing = await bearerPost({templateId: template.id, name: 'REST tag set missing', tagSetId: id});
                    expect(missing.statusCode).toBe(400);
                    expect(missing.body.message).toBe('errors.rest.tagSetNotFound');
                }
            } finally {
                for (const id of made) {
                    await server.db.models['study'].deleteById(id);
                }
            }
        });

        test('edit checks the tag set only when it changes', async () => {
            // Another user's study with their private tag set; the admin key has studies.fullAccess.
            const theirs = await server.db.models['study'].add({
                name: 'REST their tag set study', workflowId: workflow.id, userId: other.id, template: false, tagSetId: sets.otherPrivate.id,
            }, {context: {stepDocuments: []}});
            const patch = (body) => request(server.http).patch('/rest/v1/studies/' + theirs.id).set(auth()).send(body);
            try {
                const same = await patch({name: 'REST renamed, same tag set', tagSetId: sets.otherPrivate.id});
                expect(same.statusCode).toBe(200);
                expect(same.body.study.tagSetId).toBe(sets.otherPrivate.id);
                const own = await createStudy('REST switch tag set');
                try {
                    const switched = await request(server.http).patch('/rest/v1/studies/' + own.id).set(auth())
                        .send({tagSetId: sets.otherPrivate.id});
                    expect(switched.statusCode).toBe(403);
                    expect(switched.body.message).toBe('errors.rest.tagSetNoAccess');
                    const toPublic = await request(server.http).patch('/rest/v1/studies/' + own.id).set(auth())
                        .send({tagSetId: sets.otherPublic.id});
                    expect(toPublic.statusCode).toBe(200);
                } finally {
                    await server.db.models['study'].deleteById(own.id);
                }
                const removed = await patch({tagSetId: null});
                expect(removed.statusCode).toBe(200);
                expect(removed.body.study.tagSetId).toBe(null);
            } finally {
                await server.db.models['study'].deleteById(theirs.id);
            }
        });

        test('import refuses another user private tag set', async () => {
            const res = await request(server.http)
                .post('/rest/v1/studies/import')
                .set(auth())
                .send([{name: 'REST import foreign tag set', workflowId: workflow.id, tagSetId: sets.otherPrivate.id}]);
            expect(res.statusCode).toBe(403);
            expect(res.body.message).toBe('errors.rest.tagSetNoAccess');
        });
    });

    describe('third review: what a study points at', () => {
        let stepped;
        let step;
        let other;
        const configs = {};

        beforeAll(async () => {
            const models = server.db.models;
            other = (await addResearcherUser(models)).user;
            stepped = await models['workflow'].add({name: 'REST stepped workflow', description: 'one step', userId: ownerId});
            step = await models['workflow_step'].add({
                name: 'only step', workflowId: stepped.id, stepType: 1, workflowStepPrevious: null,
                allowBackward: false, configuration: {},
            });
            const add = (name, type, userId, hideInFrontend) =>
                models['configuration'].add({name, type, userId, hideInFrontend, content: {}});
            configs.hiddenPlan = await add('REST hidden plan', 2, other.id, true);
            configs.ownHiddenPlan = await add('REST own hidden plan', 2, ownerId, true);
            configs.visibleAssessment = await add('REST visible assessment', 0, other.id, false);
        });

        afterAll(async () => {
            const models = server.db.models;
            for (const config of Object.values(configs)) {
                await models['configuration'].deleteById(config.id);
            }
            await models['workflow_step'].deleteById(step.id);
            await models['workflow'].deleteById(stepped.id);
            await models['user'].deleteById(other.id);
        });

        const patch = (id, body) => request(server.http).patch('/rest/v1/studies/' + id).set(auth()).send(body);
        const importOne = (item) => request(server.http).post('/rest/v1/studies/import').set(auth()).send([item]);
        const withSettings = (settings) => [{id: step.id, documentId: null, configuration: {settings}}];

        test('a workflow that does not exist is 400 on create, import, and PATCH, not a server error', async () => {
            const created = await bearerPost({templateId: template.id, name: 'REST missing workflow', workflowId: 99999999});
            expect(created.statusCode).toBe(400);
            expect(created.body.message).toBe('errors.rest.workflowNotFound');
            const imported = await importOne({name: 'REST missing workflow', workflowId: 99999999});
            expect(imported.statusCode).toBe(400);
            expect(imported.body.message).toBe('errors.rest.workflowNotFound');
            const study = await createStudy('REST patch workflow');
            try {
                const patched = await patch(study.id, {workflowId: 99999999});
                expect(patched.statusCode).toBe(400);
                expect(patched.body.message).toBe('errors.rest.workflowNotFound');
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('templateId 0 or -1 is 400 invalidTemplateId, like the document routes', async () => {
            for (const templateId of [0, -1, '0']) {
                const res = await bearerPost({templateId, name: 'REST zero template'});
                expect({templateId, status: res.statusCode, message: res.body.message})
                    .toEqual({templateId, status: 400, message: 'errors.rest.invalidTemplateId'});
            }
        });

        test('step ids and document ids may be strings of digits; 0 and other forms are refused', async () => {
            const own = await importOne({
                name: 'REST string step ids', workflowId: String(stepped.id),
                stepDocuments: [{id: String(step.id), documentId: null, configuration: {}}],
            });
            expect(own.statusCode).toBe(201);
            const studyId = own.body.studies[0].id;
            try {
                const rows = await server.db.models['study_step'].getAllByKey('studyId', studyId);
                expect(rows.map((row) => row.workflowStepId)).toEqual([step.id]);
                // A string document id is read and looked up, not refused for its type.
                const missing = await importOne({
                    name: 'REST string document id', workflowId: stepped.id,
                    stepDocuments: [{id: String(step.id), documentId: '99999999'}],
                });
                expect(missing.statusCode).toBe(400);
                expect(missing.body.message).toBe('errors.rest.stepDocumentNotFound');
                for (const bad of [0, '0', -1, '-1', '', '1.0', 1.5, true, '2147483648']) {
                    for (const entry of [{id: bad}, {id: step.id, documentId: bad}]) {
                        const res = await importOne({name: 'REST bad step ids', workflowId: stepped.id, stepDocuments: [entry]});
                        expect({entry, status: res.statusCode, message: res.body.message})
                            .toEqual({entry, status: 400, message: 'errors.rest.invalidStudyField'});
                    }
                }
                // AI cost limits are amounts, not ids: they stay JSON numbers.
                const limit = await patch(studyId, {aiCostLimitTotal: '5'});
                expect(limit.statusCode).toBe(400);
                expect(limit.body.message).toBe('errors.rest.invalidStudyField');
                const bulk = await request(server.http).post('/rest/v1/studies/close').set(auth()).send({ids: [String(studyId), '0']});
                expect(bulk.statusCode).toBe(400);
                expect(bulk.body.message).toBe('errors.rest.invalidStudyIds');
            } finally {
                await server.db.models['study'].deleteById(studyId);
            }
        });

        test('a step of another workflow is refused instead of silently dropped', async () => {
            const res = await importOne({
                name: 'REST foreign step', workflowId: workflow.id,
                stepDocuments: [{id: step.id, documentId: null, configuration: {}}],
            });
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.stepNotInWorkflow');
            const own = await importOne({
                name: 'REST own step', workflowId: stepped.id,
                stepDocuments: [{id: step.id, documentId: null, configuration: {}}],
            });
            expect(own.statusCode).toBe(201);
            await server.db.models['study'].deleteById(own.body.studies[0].id);
        });

        test('a step may not name a hidden configuration of another user, or one that does not exist', async () => {
            const cases = [
                [{dialoguePlanConfigurationId: configs.hiddenPlan.id}, 403, 'errors.rest.stepConfigurationNoAccess'],
                [{dialoguePlanConfigurationId: String(configs.hiddenPlan.id)}, 403, 'errors.rest.stepConfigurationNoAccess'],
                [{dialoguePlanConfigurationId: 99999999}, 400, 'errors.rest.stepConfigurationNotFound'],
                [{configurationId: 'abc'}, 400, 'errors.rest.stepConfigurationNotFound'],
                [{dialoguePlanConfigurationId: configs.visibleAssessment.id}, 400, 'errors.rest.stepConfigurationWrongType'],
            ];
            for (const [settings, status, message] of cases) {
                const res = await importOne({name: 'REST config ref', workflowId: stepped.id, stepDocuments: withSettings(settings)});
                expect({settings, status: res.statusCode, message: res.body.message}).toEqual({settings, status, message});
            }
            // The owner of the hidden plan can still delete it: nothing points at it.
            const usable = await server.db.models['configuration'].getById(configs.hiddenPlan.id);
            expect(usable.deleted).toBeFalsy();

            for (const settings of [
                {dialoguePlanConfigurationId: configs.ownHiddenPlan.id},
                {configurationId: configs.visibleAssessment.id},
            ]) {
                const res = await importOne({name: 'REST config ok', workflowId: stepped.id, stepDocuments: withSettings(settings)});
                expect({settings, status: res.statusCode}).toEqual({settings, status: 201});
                await server.db.models['study'].deleteById(res.body.studies[0].id);
            }
        });

        test('a name over 255 characters is 400, not a server error', async () => {
            const study = await createStudy('REST long name');
            try {
                const long = await patch(study.id, {name: 'x'.repeat(256)});
                expect(long.statusCode).toBe(400);
                expect(long.body.message).toBe('errors.rest.valueTooLong');
                expect((await patch(study.id, {name: 'y'.repeat(255)})).statusCode).toBe(200);
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('export carries the AI cost limits, so an import keeps them', async () => {
            const study = await createStudy('REST export limits', {aiCostLimitTotal: 2.5, aiCostLimitPerUser: 1});
            try {
                const exported = await request(server.http).get('/rest/v1/studies/' + study.id + '/export?format=json').set(auth());
                expect(exported.body[0]).toMatchObject({aiCostLimitTotal: 2.5, aiCostLimitPerUser: 1, aiCostLimitPerSession: null});
                const imported = await request(server.http).post('/rest/v1/studies/import').set(auth()).send(exported.body);
                expect(imported.statusCode).toBe(201);
                expect(imported.body.studies[0]).toMatchObject({aiCostLimitTotal: 2.5, aiCostLimitPerUser: 1});
                await server.db.models['study'].deleteById(imported.body.studies[0].id);
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('a study whose AI budget belongs to another user can be deleted by whoever may delete the study', async () => {
            const models = server.db.models;
            // Like a review study: created by the admin, owned by the student, the budget is the student's.
            const review = await models['study'].add({
                name: 'REST review with budget', workflowId: workflow.id, userId: other.id, createdByUserId: ownerId,
                template: false, enableEmailNotifications: false,
            }, {context: {stepDocuments: []}});
            const budget = await models['ai_budget'].create({
                studyId: review.id, userId: other.id, limitType: models['ai_budget'].limitTypes.TOTAL, costLimit: 10, deleted: false,
            });
            const removed = await request(server.http).delete('/rest/v1/studies/' + review.id).set(auth());
            expect(removed.statusCode).toBe(200);
            expect((await models['ai_budget'].findByPk(budget.id)).deleted).toBe(true);
        });
    });

    describe('number checks', () => {
        const TOO_BIG = 99999999999;

        test('templateId must be a whole number that fits an id: true and too large are 400', async () => {
            for (const templateId of [true, TOO_BIG, '1.5']) {
                const res = await bearerPost({templateId, name: 'REST bad template id'});
                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe('errors.rest.invalidTemplateId');
            }
        });

        test('a number field refuses true, an empty string, and too large; a string of digits is fine', async () => {
            const study = await createStudy('REST number fields');
            const patch = (body) => request(server.http).patch('/rest/v1/studies/' + study.id).set(auth()).send(body);
            try {
                for (const limitSessions of [true, '', TOO_BIG, ' 3', '3 ']) {
                    const res = await patch({limitSessions});
                    expect(res.statusCode).toBe(400);
                    expect(res.body.message).toBe('errors.rest.invalidStudyField');
                }
                const ok = await patch({limitSessions: '3'});
                expect(ok.statusCode).toBe(200);
                expect(ok.body.study.limitSessions).toBe(3);
            } finally {
                await server.db.models['study'].deleteById(study.id);
            }
        });

        test('an id too large for the column is 404 in a path and 400 in a bulk list, not a server error', async () => {
            const got = await request(server.http).get('/rest/v1/studies/' + TOO_BIG).set(auth());
            expect(got.statusCode).toBe(404);
            const bulk = await request(server.http).post('/rest/v1/studies/close').set(auth()).send({ids: [TOO_BIG]});
            expect(bulk.statusCode).toBe(400);
            expect(bulk.body.message).toBe('errors.rest.invalidStudyIds');
        });
    });
});
