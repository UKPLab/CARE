const request = require('supertest');
const Server = require('../webserver/Server.js');
const {enableRestForTests, allTokenRights, addResearcherUser} = require('./utils.js');

const PORT = 3128;
const SETTING = 'system.auth.apiTokens.enabled';

describe('REST templates', () => {
    let server;
    let models;
    let cookie;
    let adminId;
    let full;
    const createdIds = [];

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
        const created = await request(server.http).post('/auth/api-tokens').set('Cookie', cookie).send({name: 'template tests', rights: await allTokenRights(server, cookie)});
        expect(created.statusCode).toBe(201);
        full = created.body;
    });

    afterAll(async () => {
        for (const id of createdIds) {
            await models['template'].deleteById(id).catch(() => {});
        }
        await request(server.http).delete('/auth/api-tokens/' + full.token.id).set('Cookie', cookie);
        server.stop();
    });

    function call(method, path, body, token = full) {
        const req = request(server.http)[method](path).set('Authorization', 'Bearer ' + token.secret);
        return body === undefined ? req : req.send(body);
    }

    const promptTemplate = (extra = {}) => ({
        name: 'REST prompt template',
        description: 'imported over REST',
        type: 8,
        defaultLanguage: 'en',
        template_content: [{language: 'en', content: {ops: [{insert: 'Summarise the text.\n'}]}}],
        ...extra,
    });

    test('import creates a private template owned by the token owner, then list and export return it', async () => {
        const imported = await call('post', '/rest/v1/templates/import', promptTemplate({public: true, userId: 999999, sourceId: 5}));
        expect(imported.statusCode).toBe(201);
        const template = imported.body.templates[0];
        createdIds.push(template.id);
        expect(template.userId).toBe(adminId);
        expect(template.public).toBe(false);
        expect(template.type).toBe(8);

        const listed = await call('get', '/rest/v1/templates');
        expect(listed.statusCode).toBe(200);
        expect(listed.body.templates.map((row) => row.id)).toContain(template.id);

        const exported = await call('get', '/rest/v1/templates/export?id=' + template.id);
        expect(exported.statusCode).toBe(200);
        expect(exported.body.templates).toHaveLength(1);
        expect(exported.body.templates[0].name).toBe('REST prompt template');
        expect(exported.body.templates[0].template_content[0].language).toBe('en');
        expect(exported.body.templates[0].template_content[0].content.ops[0].insert).toBe('Summarise the text.\n');
    });

    test('what export returns can be sent to import unchanged', async () => {
        const source = await call('post', '/rest/v1/templates/import', promptTemplate({name: 'REST round trip'}));
        createdIds.push(source.body.templates[0].id);
        const exported = await call('get', '/rest/v1/templates/export?id=' + source.body.templates[0].id);
        const imported = await call('post', '/rest/v1/templates/import', exported.body);
        expect(imported.statusCode).toBe(201);
        expect(imported.body.templates[0].name).toBe('REST round trip');
        createdIds.push(imported.body.templates[0].id);
    });

    test('import accepts an array and creates nothing when one item is invalid', async () => {
        const before = (await call('get', '/rest/v1/templates')).body.templates.length;
        const res = await call('post', '/rest/v1/templates/import', [
            promptTemplate({name: 'REST batch ok'}),
            promptTemplate({name: 'REST batch bad', template_content: [{language: '', content: {ops: []}}]}),
        ]);
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.templates.languageRequired');
        expect((await call('get', '/rest/v1/templates')).body.templates.length).toBe(before);
    });

    test('email templates cannot be created over REST, even with an admin owner and every right', async () => {
        const res = await call('post', '/rest/v1/templates/import', promptTemplate({type: 1}));
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.templates.adminOnlyEmailTemplateCreate');
    });

    test('bad import bodies and unknown export ids are rejected', async () => {
        for (const body of [[], [1]]) {
            const res = await call('post', '/rest/v1/templates/import', body);
            expect({body, status: res.statusCode}).toEqual({body, status: 400});
        }
        // Not JSON at all: refused before the route reads it.
        const text = await call('post', '/rest/v1/templates/import', 'text');
        expect(text.statusCode).toBe(415);
        expect(text.body.message).toBe('errors.rest.jsonRequired');
        const missingFields = await call('post', '/rest/v1/templates/import', {name: 'no type'});
        expect(missingFields.statusCode).toBe(400);
        expect((await call('get', '/rest/v1/templates/export?id=99999999')).statusCode).toBe(404);
        expect((await call('get', '/rest/v1/templates/export?id=abc')).statusCode).toBe(400);
    });

    /**
     * A public prompt template of another user, with text in en and de, for the copy tests.
     *
     * @returns {Promise<Object>} {owner, source}; the caller deletes both
     */
    async function publicSourceOfOtherUser() {
        const owner = await addResearcherUser(models);
        const source = await models['template'].add({
            name: 'REST public source', description: 'to copy', type: 8, defaultLanguage: 'en', public: true, userId: owner.user.id,
        });
        for (const language of ['en', 'de']) {
            await models['template_content'].add({templateId: source.id, language, content: {ops: [{insert: language + ' text\n'}]}});
        }
        return {owner, source};
    }

    /**
     * The template's updatedAt as stored, after a short wait so a later bump is a later time.
     *
     * @param {number} id the template id
     * @returns {Promise<number>} updatedAt in ms
     */
    async function storedUpdatedAt(id) {
        const row = await models['template'].findByPk(id);
        await new Promise((resolve) => setTimeout(resolve, 20));
        return new Date(row.updatedAt).getTime();
    }

    test('a linked copy cannot be edited until it is detached, as in the dashboard', async () => {
        const {owner, source} = await publicSourceOfOtherUser();
        try {
            const copied = await call('post', '/rest/v1/templates/' + source.id + '/copy');
            expect(copied.statusCode).toBe(201);
            const copy = copied.body.template;
            createdIds.push(copy.id);
            expect(copy.sourceId).toBe(source.id);

            const refused = [
                await call('patch', '/rest/v1/templates/' + copy.id, {name: 'renamed copy'}),
                await call('put', '/rest/v1/templates/' + copy.id + '/content/en', {ops: [{insert: 'changed\n'}]}),
                await call('delete', '/rest/v1/templates/' + copy.id + '/content/de'),
            ];
            for (const res of refused) {
                expect({status: res.statusCode, message: res.body.message})
                    .toEqual({status: 400, message: 'errors.templates.copiedCannotBeEdited'});
            }
            const unchanged = await models['template'].findByPk(copy.id);
            expect(unchanged.name).toBe(copy.name);
            const contents = await models['template_content'].findAll({where: {templateId: copy.id, deleted: false}, order: [['language', 'ASC']]});
            expect(contents.map((row) => [row.language, row.content.ops[0].insert])).toEqual([['de', 'de text\n'], ['en', 'en text\n']]);

            const detached = await call('post', '/rest/v1/templates/' + copy.id + '/detach');
            expect(detached.statusCode).toBe(200);
            expect(detached.body.template.id).toBe(copy.id);
            expect(detached.body.template.sourceId).toBe(null);

            const renamed = await call('patch', '/rest/v1/templates/' + copy.id, {name: 'renamed copy'});
            expect(renamed.statusCode).toBe(200);
            expect(renamed.body.template.name).toBe('renamed copy');
            expect((await call('put', '/rest/v1/templates/' + copy.id + '/content/en', {ops: [{insert: 'changed\n'}]})).statusCode).toBe(200);
            expect((await call('delete', '/rest/v1/templates/' + copy.id + '/content/de')).statusCode).toBe(200);

            const again = await call('post', '/rest/v1/templates/' + copy.id + '/detach');
            expect({status: again.statusCode, message: again.body.message}).toEqual({status: 400, message: 'errors.templates.notACopy'});
        } finally {
            await models['template'].deleteById(source.id).catch(() => {});
            await models['user'].deleteById(owner.user.id).catch(() => {});
        }
    });

    test('detach answers 403 for another user\'s template and 404 for an unknown one', async () => {
        const {owner, source} = await publicSourceOfOtherUser();
        try {
            const foreign = await call('post', '/rest/v1/templates/' + source.id + '/detach');
            expect({status: foreign.statusCode, message: foreign.body.message}).toEqual({status: 403, message: 'errors.rest.templateNoAccess'});
            expect((await call('post', '/rest/v1/templates/99999999/detach')).statusCode).toBe(404);
            expect((await models['template'].findByPk(source.id)).sourceId).toBe(null);
        } finally {
            await models['template'].deleteById(source.id).catch(() => {});
            await models['user'].deleteById(owner.user.id).catch(() => {});
        }
    });

    test('setting or removing a language bumps the template\'s updatedAt', async () => {
        const imported = await call('post', '/rest/v1/templates/import', promptTemplate({name: 'REST updatedAt'}));
        const id = imported.body.templates[0].id;
        createdIds.push(id);

        const beforeSet = await storedUpdatedAt(id);
        expect((await call('put', '/rest/v1/templates/' + id + '/content/de', {ops: [{insert: 'Fasse zusammen.\n'}]})).statusCode).toBe(200);
        const afterSet = await storedUpdatedAt(id);
        expect(afterSet).toBeGreaterThan(beforeSet);

        expect((await call('put', '/rest/v1/templates/' + id + '/content/en', {ops: [{insert: 'Summarise briefly.\n'}]})).statusCode).toBe(200);
        const afterEdit = await storedUpdatedAt(id);
        expect(afterEdit).toBeGreaterThan(afterSet);

        expect((await call('delete', '/rest/v1/templates/' + id + '/content/de')).statusCode).toBe(200);
        expect(await storedUpdatedAt(id)).toBeGreaterThan(afterEdit);
    });

    test('a NUL character in template content or a name over 255 characters is 400, not a server error', async () => {
        const imported = await call('post', '/rest/v1/templates/import', promptTemplate({name: 'REST bad values'}));
        const id = imported.body.templates[0].id;
        createdIds.push(id);
        const nul = await call('put', '/rest/v1/templates/' + id + '/content/en', {ops: [{insert: 'a\u0000b\n'}]});
        expect(nul.statusCode).toBe(400);
        expect(nul.body.message).toBe('errors.rest.invalidCharacter');
        const long = await call('post', '/rest/v1/templates/import', promptTemplate({name: 'n'.repeat(256)}));
        expect(long.statusCode).toBe(400);
        expect(long.body.message).toBe('errors.rest.valueTooLong');
    });

    test('a token without templates.view is 403', async () => {
        const scoped = (await request(server.http)
            .post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'no templates', rights: ['frontend.dashboard.api_tokens.view']})).body;
        try {
            for (const [method, path] of [['get', '/rest/v1/templates'], ['get', '/rest/v1/templates/export'], ['post', '/rest/v1/templates/import']]) {
                const res = await call(method, path, method === 'post' ? promptTemplate() : undefined, scoped);
                expect({path, status: res.statusCode}).toEqual({path, status: 403});
            }
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + scoped.token.id).set('Cookie', cookie);
        }
    });
});
