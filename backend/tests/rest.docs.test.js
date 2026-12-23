const request = require('supertest');
const {Sequelize} = require('sequelize');
const Server = require('../webserver/Server.js');
const {enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3170;
const ENABLED = 'system.auth.apiTokens.enabled';
const DOCS = 'system.auth.apiTokens.docsEnabled';

/**
 * The API description without login: GET /rest/v1/openapi.json and the Swagger UI at /rest/docs,
 * switched off by the docs setting or by the API keys switch.
 */
describe('REST API documentation', () => {
    let server;
    let models;
    let docsBefore;
    let cookie;
    let token;
    // Server start runs sequelize.sync() without awaiting it. This suite is quick, so it waits for
    // those syncs before closing the database instead of leaving them to fail after the tests.
    const syncs = [];
    const originalSync = Sequelize.prototype.sync;

    beforeAll(async () => {
        jest.spyOn(Sequelize.prototype, 'sync').mockImplementation(function (...args) {
            const run = originalSync.apply(this, args);
            syncs.push(run.catch(() => {}));
            return run;
        });
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(models);
        docsBefore = await models['setting'].get(DOCS);
        await models['setting'].set(DOCS, 'true');

        const login = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        expect(login.statusCode).toBe(200);
        cookie = login.headers['set-cookie'];
        const minted = await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'docs try it out', rights: await allTokenRights(server, cookie)});
        expect(minted.statusCode).toBe(201);
        token = minted.body;
    });

    afterAll(async () => {
        await models['setting'].set(ENABLED, 'true');
        await models['setting'].set(DOCS, docsBefore ?? 'true');
        if (token) {
            await request(server.http).delete('/auth/api-tokens/' + token.token.id).set('Cookie', cookie);
        }
        await Promise.all(syncs);
        jest.restoreAllMocks();
        await server.stop();
    });

    test('the migration adds the docs setting, on and visible to every user', async () => {
        const row = await models['setting'].findOne({where: {key: DOCS}, raw: true});
        expect(row).toMatchObject({type: 'boolean', onlyAdmin: false, displaySubsection: 'API keys'});
    });

    test('openapi.json needs no key and is not rate-limited', async () => {
        const res = await request(server.http).get('/rest/v1/openapi.json');
        expect(res.statusCode).toBe(200);
        expect(res.body.openapi).toMatch(/^3\.0\./);
        expect(res.body.paths['/rest/v1/workflows']).toBeDefined();
        expect(res.headers['ratelimit']).toBeUndefined();
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    test('a wrong key does not matter for openapi.json', async () => {
        const res = await request(server.http).get('/rest/v1/openapi.json').set('Authorization', 'Bearer nope');
        expect(res.statusCode).toBe(200);
    });

    test('/rest/docs redirects to /rest/docs/, which serves Swagger UI for the spec', async () => {
        const redirect = await request(server.http).get('/rest/docs');
        expect(redirect.statusCode).toBe(301);
        expect(redirect.headers.location).toBe('docs/');

        const page = await request(server.http).get('/rest/docs/');
        expect(page.statusCode).toBe(200);
        expect(page.headers['content-type']).toMatch(/text\/html/);
        expect(page.text).toContain('swagger-ui');

        const init = await request(server.http).get('/rest/docs/swagger-ui-init.js');
        expect(init.statusCode).toBe(200);
        expect(init.text).toContain('../v1/openapi.json');
    });

    test('both answer 404 while the docs setting is off', async () => {
        await models['setting'].set(DOCS, 'false');
        try {
            const spec = await request(server.http).get('/rest/v1/openapi.json');
            expect(spec.statusCode).toBe(404);
            expect(spec.body.message).toBe('errors.rest.routeNotFound');
            const page = await request(server.http).get('/rest/docs/');
            expect(page.statusCode).toBe(404);
        } finally {
            await models['setting'].set(DOCS, 'true');
        }
    });

    test('both answer 404 while API keys are off', async () => {
        await models['setting'].set(ENABLED, 'false');
        try {
            const spec = await request(server.http).get('/rest/v1/openapi.json');
            expect(spec.statusCode).toBe(404);
            const page = await request(server.http).get('/rest/docs/');
            expect(page.statusCode).toBe(404);
        } finally {
            await models['setting'].set(ENABLED, 'true');
        }
    });

    test('other /rest/v1 routes still need a key', async () => {
        const res = await request(server.http).get('/rest/v1/workflows');
        expect(res.statusCode).toBe(401);
    });

    test('"Try it out" calls work with a real key at the documented server URL', async () => {
        const spec = (await request(server.http).get('/rest/v1/openapi.json')).body;
        const url = spec.servers[0].url.replace(/\/$/, '') + '/rest/v1/workflows';
        const res = await request(server.http).get(url).set('Authorization', 'Bearer ' + token.secret);
        expect(res.statusCode).toBe(200);
        expect(Array.isArray(res.body.workflows)).toBe(true);
    });
});
