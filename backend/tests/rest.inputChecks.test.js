const fs = require('fs');
const path = require('path');
const request = require('supertest');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3177;
const FILES = path.join(__dirname, '..', '..', 'files');

// Input checks: .delta uploads, template and study import, session copy limits.
describe('REST input checks', () => {
    let server;
    let models;
    let cookie;
    let adminId;
    let full;
    let other;
    let workflow;
    let step;
    let study;
    const documentIds = [];
    const templateIds = [];

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(server.db.models);

        const login = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        expect(login.statusCode).toBe(200);
        cookie = login.headers['set-cookie'];
        adminId = login.body.user.id;
        const created = await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'input check tests', rights: await allTokenRights(server, cookie)});
        expect(created.statusCode).toBe(201);
        full = created.body;

        other = (await addResearcherUser(models)).user;
        workflow = await models['workflow'].add({name: 'REST input check workflow', description: 'for input checks'});
        step = await models['workflow_step'].add({
            name: 'only step',
            workflowId: workflow.id,
            stepType: 1,
            workflowStepPrevious: null,
            allowBackward: false,
            configuration: {},
        });
        study = await models['study'].add({
            name: 'REST input check study',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            multipleSubmit: true,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
    });

    afterAll(async () => {
        for (const id of documentIds) {
            const doc = await models['document'].getById(id);
            if (doc) {
                fs.rmSync(path.join(FILES, doc.hash + '.delta'), {force: true});
            }
            await models['document'].deleteById(id).catch(() => {});
        }
        for (const id of templateIds) {
            await models['template'].deleteById(id).catch(() => {});
        }
        const sessions = await models['study_session'].getAllByKey('studyId', study.id);
        for (const session of sessions) {
            await models['study_session'].deleteById(session.id);
        }
        await models['study'].deleteById(study.id);
        await models['workflow_step'].deleteById(step.id);
        await models['workflow'].deleteById(workflow.id);
        await models['user'].deleteById(other.id);
        await request(server.http).delete('/auth/api-tokens/' + full.token.id).set('Cookie', cookie);
        server.stop();
    });

    function call(method, url, body) {
        const req = request(server.http)[method](url).set('Authorization', 'Bearer ' + full.secret);
        return body === undefined ? req : req.send(body);
    }

    function upload(content, name) {
        return request(server.http)
            .post('/rest/v1/documents/upload')
            .set('Authorization', 'Bearer ' + full.secret)
            .attach('file', Buffer.from(content), name);
    }

    describe('.delta upload', () => {
        test('JSON that is not a document delta is 400 and stores no document', async () => {
            const cases = [
                ['{}', 'no ops'],
                ['[]', 'array'],
                ['null', 'null'],
                ['"text"', 'string'],
                ['{"ops": 5}', 'ops number'],
                ['{"ops": {"insert": "x"}}', 'ops object'],
                ['{"ops": [null]}', 'null op'],
                ['{"ops": ["abc"]}', 'string op'],
                ['{"ops": [[]]}', 'array op'],
                ['{"ops": [{}]}', 'op without insert'],
                ['{"ops": [{"retain": 3}]}', 'retain op'],
                ['{"ops": [{"delete": 1}]}', 'delete op'],
                ['{"ops": [{"insert": 5}]}', 'number insert'],
                ['{"ops": [{"insert": null}]}', 'null insert'],
                ['{"ops": [{"insert": ["x"]}]}', 'array insert'],
                ['{"ops": [{"insert": "x", "attributes": "bold"}]}', 'string attributes'],
            ];
            for (const [content, label] of cases) {
                const name = `REST input check ${label}`;
                const res = await upload(content, name + '.delta');
                expect({label, status: res.statusCode, message: res.body.message, params: res.body.params})
                    .toEqual({label, status: 400, message: 'errors.rest.fileContentMismatch', params: {type: '.delta'}});
                expect({label, rows: await models['document'].count({where: {name}})}).toEqual({label, rows: 0});
            }
        });

        test('a delta with an embed is stored; the embed counts 1 like in the editor', async () => {
            const delta = {ops: [
                {insert: 'ab', attributes: {bold: true}},
                {insert: {image: 'https://example.org/x.png'}},
                {insert: 'c\n'},
            ]};
            const res = await upload(JSON.stringify(delta), 'REST input check embed.delta');
            expect(res.statusCode).toBe(201);
            const id = res.body.document.id;
            documentIds.push(id);

            const edits = await models['document_edit'].findAll({where: {documentId: id}, raw: true});
            expect(edits).toHaveLength(1);
            expect(edits[0].span).toBe(5);
            expect(edits[0].text).toBe('abc\n');

            const content = await request(server.http)
                .get(`/rest/v1/documents/${id}/content`)
                .set('Authorization', 'Bearer ' + full.secret);
            expect(content.statusCode).toBe(200);
            expect(content.body.delta.ops).toEqual(delta.ops);
            expect(content.body.text).toBe('abc\n');
        });

        test('an empty document delta is still accepted', async () => {
            const res = await upload('{"ops": []}', 'REST input check empty.delta');
            expect(res.statusCode).toBe(201);
            documentIds.push(res.body.document.id);
            const edits = await models['document_edit'].findAll({where: {documentId: res.body.document.id}, raw: true});
            expect(edits.map((row) => [row.span, row.text])).toEqual([[0, '']]);
        });
    });

    describe('template import', () => {
        const promptTemplate = (extra = {}) => ({
            name: 'REST input check template',
            description: 'imported over REST',
            type: 8,
            defaultLanguage: 'en',
            template_content: [{language: 'en', content: {ops: [{insert: 'Hello\n'}]}}],
            ...extra,
        });

        async function importAndCount(body, name) {
            const res = await call('post', '/rest/v1/templates/import', body);
            return {status: res.statusCode, message: res.body.message, rows: await models['template'].count({where: {name}})};
        }

        test('a language code PUT would refuse is 400 and creates nothing', async () => {
            const cases = [
                ['bad defaultLanguage', {defaultLanguage: 'English', template_content: [{language: 'English', content: {ops: []}}]}],
                ['bad content language', {defaultLanguage: 'en', template_content: [
                    {language: 'en', content: {ops: []}}, {language: 'Deutsch', content: {ops: []}},
                ]}],
                ['defaultLanguage not a string', {defaultLanguage: 5}],
                ['upper-case code', {defaultLanguage: 'EN', template_content: [{language: 'EN', content: {ops: []}}]}],
            ];
            for (const [label, extra] of cases) {
                const name = `REST input check ${label}`;
                expect({label, ...(await importAndCount(promptTemplate({name, ...extra}), name))})
                    .toEqual({label, status: 400, message: 'errors.rest.invalidTemplateField', rows: 0});
            }
        });

        test('a regional code like de-CH is accepted and the imported language can be edited with PUT', async () => {
            const res = await call('post', '/rest/v1/templates/import', promptTemplate({
                name: 'REST input check regional',
                defaultLanguage: 'de-CH',
                template_content: [{language: 'de-CH', content: {ops: [{insert: 'Grüezi\n'}]}}],
            }));
            expect(res.statusCode).toBe(201);
            const template = res.body.templates[0];
            templateIds.push(template.id);
            expect(template.defaultLanguage).toBe('de-CH');
            const put = await call('put', `/rest/v1/templates/${template.id}/content/de-CH`, {ops: [{insert: 'Hoi\n'}]});
            expect(put.statusCode).toBe(200);
        });

        test('name and description must be non-blank strings like on POST; nothing is created', async () => {
            const name = 'REST input check typed batch';
            for (const [label, extra] of [
                ['number name', {name: 5}],
                ['object name', {name: {text: 'x'}}],
                ['blank name', {name: '   '}],
                ['number description', {description: 7}],
            ]) {
                // A valid first item: the bad second one must undo it.
                const res = await call('post', '/rest/v1/templates/import', [promptTemplate({name}), promptTemplate(extra)]);
                expect({label, status: res.statusCode, message: res.body.message})
                    .toEqual({label, status: 400, message: 'errors.rest.invalidTemplateField'});
                expect(await models['template'].count({where: {name}})).toBe(0);
            }
            // Missing is still the old key.
            const missing = await call('post', '/rest/v1/templates/import', promptTemplate({name: undefined}));
            expect(missing.statusCode).toBe(400);
            expect(missing.body.message).toBe('errors.templates.missingCreateFields');
        });
    });

    describe('study import', () => {
        test('an entry without a usable name is 400 and nothing of the file is created', async () => {
            const first = 'REST input check study import first';
            for (const [label, second, message] of [
                ['missing', {workflowId: workflow.id}, 'errors.rest.studyNameRequired'],
                ['null', {name: null, workflowId: workflow.id}, 'errors.rest.studyNameRequired'],
                ['blank', {name: '   ', workflowId: workflow.id}, 'errors.rest.studyNameRequired'],
                ['number', {name: 5, workflowId: workflow.id}, 'errors.rest.invalidStudyField'],
                ['too long', {name: 'x'.repeat(256), workflowId: workflow.id}, 'errors.rest.valueTooLong'],
            ]) {
                const res = await call('post', '/rest/v1/studies/import', [{name: first, workflowId: workflow.id}, second]);
                expect({label, status: res.statusCode, message: res.body.message})
                    .toEqual({label, status: 400, message});
                expect({label, rows: await models['study'].count({where: {name: first}})}).toEqual({label, rows: 0});
            }
            const before = await models['study'].count({where: {name: null}});
            await call('post', '/rest/v1/studies/import', [{workflowId: workflow.id}]);
            expect(await models['study'].count({where: {name: null}})).toBe(before);
        });

        test('a name of exactly 255 characters is imported', async () => {
            const name = 'y'.repeat(255);
            const res = await call('post', '/rest/v1/studies/import', [{name, workflowId: workflow.id}]);
            expect(res.statusCode).toBe(201);
            expect(res.body.studies[0].name).toBe(name);
            await models['study'].deleteById(res.body.studies[0].id);
        });
    });

    describe('session copy', () => {
        test('more than 100 user ids is 400 and copies nothing; 100 is accepted', async () => {
            const source = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
            expect(source).toBeTruthy();
            const countCopies = () => models['study_session'].count({where: {studyId: study.id, userId: other.id}});
            const before = await countCopies();

            const tooMany = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: Array(101).fill(other.id)});
            expect(tooMany.statusCode).toBe(400);
            expect(tooMany.body.message).toBe('errors.rest.tooManySessionUserIds');
            expect(tooMany.body.params).toEqual({max: 100});
            expect(await countCopies()).toBe(before);

            // At the limit: duplicates count towards it but give one copy each user.
            const atLimit = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: Array(100).fill(String(other.id))});
            expect(atLimit.statusCode).toBe(201);
            expect(atLimit.body.sessions.map((row) => row.userId)).toEqual([other.id]);
            expect(await countCopies()).toBe(before + 1);
        });
    });
});
