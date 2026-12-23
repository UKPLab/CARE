const request = require('supertest');
const Server = require('../webserver/Server.js');
const {enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3144;
const INVALID = 'errors.rest.invalidStudyDescription';

// Quill delta, the format the dashboard editor stores.
const HELLO = {ops: [{insert: 'Hello\n'}]};
const RICH = {ops: [
    {insert: 'Bold intro', attributes: {bold: true}},
    {insert: ' and plain words\n'},
    {insert: {image: 'https://example.test/picture.png'}},
    {insert: '\n'},
]};
const CHANGED = {ops: [{insert: 'Changed text\n', attributes: {italic: true}}]};

describe('REST study descriptions in editor format', () => {
    let server;
    let models;
    let cookie;
    let secret;
    let tokenId;
    let ownerId;
    let workflow;
    let template;
    const studyIds = [];

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(models);

        const login = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        expect(login.statusCode).toBe(200);
        cookie = login.headers['set-cookie'];
        ownerId = login.body.user.id;

        const created = await request(server.http)
            .post('/auth/api-tokens')
            .set('Cookie', cookie)
            .send({name: 'description tests', rights: await allTokenRights(server, cookie)});
        expect(created.statusCode).toBe(201);
        secret = created.body.secret;
        tokenId = created.body.token.id;

        workflow = await models['workflow'].add({
            name: 'REST description workflow',
            description: 'workflow for description tests',
            userId: ownerId,
        });
        // The way the dashboard saves it: a JSON string of the editor data.
        template = await models['study'].add({
            name: 'REST description template',
            description: JSON.stringify(HELLO),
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
        for (const id of studyIds) {
            await models['study'].deleteById(id).catch(() => {});
        }
        if (template) {
            await models['study'].deleteById(template.id).catch(() => {});
        }
        if (workflow) {
            await models['workflow'].deleteById(workflow.id).catch(() => {});
        }
        if (tokenId) {
            await request(server.http).delete('/auth/api-tokens/' + tokenId).set('Cookie', cookie);
        }
        server.stop();
    });

    function call(method, url) {
        return request(server.http)[method](url).set('Authorization', 'Bearer ' + secret);
    }

    async function storedDescription(id) {
        const row = await models['study'].findOne({where: {id}, raw: true});
        return row.description;
    }

    async function createStudy(name, description = HELLO) {
        const res = await call('post', '/rest/v1/studies').send({templateId: template.id, name, description});
        expect(res.statusCode).toBe(201);
        studyIds.push(res.body.study.id);
        return res.body.study;
    }

    describe('create', () => {
        test('POST with editor data is 201, stores the JSON string, and answers with the object', async () => {
            const res = await call('post', '/rest/v1/studies')
                .send({templateId: template.id, name: 'REST rich description', description: RICH});
            expect(res.statusCode).toBe(201);
            studyIds.push(res.body.study.id);
            expect(await storedDescription(res.body.study.id)).toBe(JSON.stringify(RICH));
            expect(res.body.study.description).toEqual(RICH);
            expect(typeof res.body.study.descriptionText).toBe('string');
            expect(res.body.study.descriptionText).toContain('Bold intro');
            expect(res.body.study.descriptionText).toContain('and plain words');
            expect(res.body.study.descriptionText).not.toContain('ops');
            expect(res.body.study.descriptionText).not.toContain('picture.png');
        });

        test('POST with plain text is 400 and creates nothing', async () => {
            const name = 'REST plain description ' + Date.now();
            const res = await call('post', '/rest/v1/studies')
                .send({templateId: template.id, name, description: 'Hello'});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe(INVALID);
            expect(await models['study'].count({where: {name}})).toBe(0);
        });
    });

    describe('read', () => {
        test('GET one returns description as the object and descriptionText as plain text', async () => {
            const study = await createStudy('REST get description');
            for (const key of [study.id, study.hash]) {
                const res = await call('get', '/rest/v1/studies/' + key);
                expect(res.statusCode).toBe(200);
                expect(res.body.study.description).toEqual(HELLO);
                expect(res.body.study.descriptionText).toContain('Hello');
                expect(res.body.study.descriptionText).not.toContain('{');
            }
        });

        test('GET list returns description as the object too', async () => {
            const study = await createStudy('REST list description');
            const res = await call('get', '/rest/v1/studies');
            expect(res.statusCode).toBe(200);
            const row = res.body.studies.find((item) => item.id === study.id);
            expect(row.description).toEqual(HELLO);
            expect(row.descriptionText).toContain('Hello');
        });

        test('study templates return description as the object', async () => {
            const res = await call('get', '/rest/v1/study-templates');
            expect(res.statusCode).toBe(200);
            const list = res.body.templates;
            expect(Array.isArray(list)).toBe(true);
            const row = list.find((item) => item.id === template.id);
            expect(row.description).toEqual(HELLO);
            expect(row.descriptionText).toContain('Hello');
        });
    });

    describe('patch', () => {
        test('PATCH with editor data is 200 and stores the JSON string', async () => {
            const study = await createStudy('REST patch description');
            const res = await call('patch', '/rest/v1/studies/' + study.id).send({description: CHANGED});
            expect(res.statusCode).toBe(200);
            expect(res.body.study.description).toEqual(CHANGED);
            expect(res.body.study.descriptionText).toContain('Changed text');
            expect(await storedDescription(study.id)).toBe(JSON.stringify(CHANGED));
        });

        test('PATCH with plain text is 400 and leaves the stored value unchanged', async () => {
            const study = await createStudy('REST patch plain');
            const res = await call('patch', '/rest/v1/studies/' + study.id).send({description: 'Hello'});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe(INVALID);
            expect(await storedDescription(study.id)).toBe(JSON.stringify(HELLO));
        });

        test('PATCH with malformed editor data is 400 and leaves the stored value unchanged', async () => {
            const study = await createStudy('REST patch malformed');
            const bad = [
                {ops: 'x'},
                {ops: [{insert: 5}]},
                {ops: [{}]},
                {ops: [1]},
                {ops: [{insert: 'x', attributes: 'bold'}]},
                {notOps: []},
                ['Hello'],
                42,
            ];
            for (const description of bad) {
                const res = await call('patch', '/rest/v1/studies/' + study.id).send({description});
                expect({description, status: res.statusCode}).toEqual({description, status: 400});
            }
            const x = await call('patch', '/rest/v1/studies/' + study.id).send({description: {ops: 'x'}});
            expect(x.body.message).toBe(INVALID);
            expect(await storedDescription(study.id)).toBe(JSON.stringify(HELLO));
        });

        test('PATCH with null clears the description', async () => {
            const study = await createStudy('REST patch null description');
            const res = await call('patch', '/rest/v1/studies/' + study.id).send({description: null});
            expect(res.statusCode).toBe(200);
            expect(res.body.study.description).toBeNull();
            expect(res.body.study.descriptionText).toBeNull();
            expect(await storedDescription(study.id)).toBeNull();
        });

        test('POST with a null description creates the study without one', async () => {
            const study = await createStudy('REST create null description', null);
            expect(study.description).toBeNull();
            expect(await storedDescription(study.id)).toBeNull();
        });

        test('PATCH of another field keeps the description', async () => {
            const study = await createStudy('REST patch name only');
            const res = await call('patch', '/rest/v1/studies/' + study.id).send({name: 'REST patch name only renamed'});
            expect(res.statusCode).toBe(200);
            expect(res.body.study.description).toEqual(HELLO);
            expect(await storedDescription(study.id)).toBe(JSON.stringify(HELLO));
        });
    });

    describe('export and import', () => {
        test('an exported study imports again with the same editor data', async () => {
            const study = await createStudy('REST description round trip', RICH);
            const exported = await call('get', '/rest/v1/studies/' + study.id + '/export?format=json');
            expect(exported.statusCode).toBe(200);
            expect(Array.isArray(exported.body)).toBe(true);
            // Export files carry the stored form: a JSON string of the editor data.
            expect(typeof exported.body[0].description).toBe('string');
            expect(JSON.parse(exported.body[0].description)).toEqual(RICH);

            const imported = await call('post', '/rest/v1/studies/import').send(exported.body);
            expect(imported.statusCode).toBe(201);
            const copy = imported.body.studies[0];
            studyIds.push(copy.id);
            expect(copy.template).toBe(true);
            expect(copy.description).toEqual(RICH);
            expect(JSON.parse(await storedDescription(copy.id))).toEqual(RICH);
        });

        test('the YAML export imports again with the same editor data', async () => {
            const study = await createStudy('REST description yaml round trip', RICH);
            const exported = await call('get', '/rest/v1/studies/' + study.id + '/export?format=yaml');
            expect(exported.statusCode).toBe(200);
            const imported = await call('post', '/rest/v1/studies/import').send({format: 'yaml', content: exported.text});
            expect(imported.statusCode).toBe(201);
            studyIds.push(imported.body.studies[0].id);
            expect(JSON.parse(await storedDescription(imported.body.studies[0].id))).toEqual(RICH);
        });

        test('import with a plain-text description is 400 and keeps nothing', async () => {
            const name = 'REST import plain description ' + Date.now();
            const res = await call('post', '/rest/v1/studies/import')
                .send([{name, workflowId: workflow.id, description: 'Hello'}]);
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe(INVALID);
            expect(await models['study'].count({where: {name}})).toBe(0);
        });

        test('import with a JSON string that is not editor data is 400', async () => {
            const res = await call('post', '/rest/v1/studies/import')
                .send([{name: 'REST import bad json description', workflowId: workflow.id, description: '{"ops":"x"}'}]);
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe(INVALID);
        });
    });
});
