const http = require('http');
const request = require('supertest');
const {Op} = require('sequelize');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3150;
const SETTING = 'system.auth.apiTokens.enabled';
const RATE_LIMIT = 'system.auth.apiTokens.rateLimitPerMinute';
const DOCUMENTS_VIEW = 'frontend.dashboard.documents.view';
const SUBMISSIONS_VIEW = 'frontend.dashboard.submissions.view';

jest.setTimeout(60000);

/**
 * The REST activity log (middleware/restRequestLog.js): what a request writes, and that rows are
 * kept like the other logs.
 * Reading it (the api_request_log table and its statistics sockets) is in rest.activity.admin.
 */
describe('REST API activity log', () => {
    let server;
    let models;
    let admin;
    let full;
    const tokenIds = [];
    const userIds = [];
    const documentIds = [];

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(models);
        admin = await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
        full = await mint(admin.cookie, {name: 'activity full'});
    });

    afterAll(async () => {
        await models['setting'].set(SETTING, 'true');
        await server.restRequestLog.flush();
        for (const id of documentIds) {
            await models['document'].deleteById(id).catch(() => {});
        }
        await models['api_request_log'].destroy({where: {apiTokenId: tokenIds}}).catch(() => {});
        for (const id of tokenIds) {
            await models['api_token'].deleteById(id).catch(() => {});
        }
        for (const id of userIds) {
            await models['user'].deleteById(id).catch(() => {});
        }
        await server.stop();
    });

    async function login(username, password) {
        const res = await request(server.http).post('/auth/login').send({username, password});
        expect(res.statusCode).toBe(200);
        return {cookie: res.headers['set-cookie'], userId: res.body.user.id};
    }

    async function researcherSession() {
        const researcher = await addResearcherUser(models);
        userIds.push(researcher.user.id);
        const session = await login(researcher.user.email, researcher.password);
        return {...researcher, ...session};
    }

    async function mint(cookie, body) {
        const withRights = body.rights ? body : {...body, rights: await allTokenRights(server, cookie)};
        const res = await request(server.http).post('/auth/api-tokens').set('Cookie', cookie).send(withRights);
        expect(res.statusCode).toBe(201);
        tokenIds.push(res.body.token.id);
        return res.body;
    }

    function bearer(method, url, secret) {
        return request(server.http)[method](url).set('Authorization', 'Bearer ' + secret);
    }

    async function rowsFor(apiTokenId) {
        await server.restRequestLog.flush();
        return models['api_request_log'].findAll({where: {apiTokenId}, order: [['id', 'DESC']], raw: true});
    }

    describe('what a request writes', () => {
        test('a GET writes token, user, method, route pattern, status, duration, IP, and time', async () => {
            const token = await mint(admin.cookie, {name: 'activity get'});
            expect((await bearer('get', '/rest/v1/documents', token.secret)).statusCode).toBe(200);
            const [row] = await rowsFor(token.token.id);
            expect(row).toMatchObject({
                apiTokenId: token.token.id, userId: admin.userId, method: 'GET', route: '/rest/v1/documents',
                status: 200, replayed: false, errorKey: null,
            });
            expect(typeof row.durationMs).toBe('number');
            expect(row.durationMs).toBeGreaterThanOrEqual(0);
            expect(row.createdAt).toBeTruthy();
        });

        test('a path with an id stores the pattern; a query string is never stored', async () => {
            const token = await mint(admin.cookie, {name: 'activity pattern'});
            await bearer('get', '/rest/v1/documents/999999999/file?marker=qsmarker123', token.secret);
            await bearer('get', '/rest/v1/nope/123', token.secret);
            const [unknown, missing] = await rowsFor(token.token.id);
            expect(missing).toMatchObject({route: '/rest/v1/documents/:idOrHash/file', status: 404, errorKey: 'errors.rest.documentNotFound'});
            expect(unknown).toMatchObject({route: null, status: 404, errorKey: 'errors.rest.routeNotFound'});
            for (const row of [missing, unknown]) {
                expect(JSON.stringify(row)).not.toContain('999999999');
                expect(JSON.stringify(row)).not.toContain('qsmarker123');
                expect(JSON.stringify(row)).not.toContain('?');
            }
        });

        test('the IP is stored shortened', async () => {
            const token = await mint(admin.cookie, {name: 'activity ip'});
            await bearer('get', '/rest/v1/me', token.secret);
            const [row] = await rowsFor(token.token.id);
            expect(['127.0.0.1', '::1', '::ffff:127.0.0.1']).not.toContain(row.ip);
            expect(row.ip).toMatch(/^(127\.0\.0\.0|::)$/);
        });

        test('a 403 from a route stores its error key and pattern', async () => {
            const token = await mint(admin.cookie, {name: 'activity 403', rights: [SUBMISSIONS_VIEW]});
            const res = await bearer('get', '/rest/v1/documents', token.secret);
            expect(res.statusCode).toBe(403);
            const [row] = await rowsFor(token.token.id);
            expect(row).toMatchObject({status: 403, errorKey: 'errors.rest.missingTokenRight', route: '/rest/v1/documents'});
        });

        test('middleware answers (401 expired, 415, 400 Idempotency-Key, 429) are logged with the route pattern', async () => {
            const researcher = await researcherSession();
            const token = await mint(researcher.cookie, {name: 'activity middleware', rights: [DOCUMENTS_VIEW]});
            const wrongType = await bearer('post', '/rest/v1/documents', token.secret).set('Content-Type', 'text/plain').send('hello');
            expect(wrongType.statusCode).toBe(415);
            const badKey = await bearer('post', '/rest/v1/documents', token.secret).set('Idempotency-Key', 'bad key!').send({name: 'x'});
            expect(badKey.statusCode).toBe(400);
            await models['setting'].set(RATE_LIMIT, '2');
            try {
                let limited;
                for (let i = 0; i < 5 && (!limited || limited.statusCode !== 429); i++) {
                    limited = await bearer('get', '/rest/v1/documents/12', token.secret);
                }
                expect(limited.statusCode).toBe(429);
            } finally {
                await models['setting'].set(RATE_LIMIT, '100000');
            }
            await models['api_token'].update({expiresAt: new Date(Date.now() - 1000)}, {where: {id: token.token.id}});
            const expired = await bearer('get', '/rest/v1/studies/7', token.secret);
            expect(expired.statusCode).toBe(401);

            const rows = await rowsFor(token.token.id);
            const by = (status) => rows.find((row) => row.status === status);
            expect(by(415)).toMatchObject({method: 'POST', route: '/rest/v1/documents', errorKey: 'errors.rest.jsonRequired', userId: researcher.user.id});
            expect(by(400)).toMatchObject({method: 'POST', route: '/rest/v1/documents', errorKey: 'errors.rest.invalidIdempotencyKey'});
            expect(by(429)).toMatchObject({method: 'GET', route: '/rest/v1/documents/:idOrHash'});
            expect(by(401)).toMatchObject({route: '/rest/v1/studies/:idOrHash', errorKey: 'errors.rest.expiredBearer'});
        });

        test('an Idempotency-Key replay is stored with replayed=true', async () => {
            const token = await mint(admin.cookie, {name: 'activity replay'});
            const key = 'activity-replay-' + Date.now();
            const first = await bearer('post', '/rest/v1/documents', token.secret).set('Idempotency-Key', key).send({name: 'REST activity replay'});
            expect(first.statusCode).toBe(201);
            documentIds.push(first.body.document.id);
            const again = await bearer('post', '/rest/v1/documents', token.secret).set('Idempotency-Key', key).send({name: 'REST activity replay'});
            expect(again.headers['idempotent-replayed']).toBe('true');
            const rows = await rowsFor(token.token.id);
            expect(rows.map((row) => [row.route, row.status, row.replayed])).toEqual([
                ['/rest/v1/documents', 201, true],
                ['/rest/v1/documents', 201, false],
            ]);
        });

        test('a key whose owner was deleted is still recorded', async () => {
            const researcher = await researcherSession();
            const token = await mint(researcher.cookie, {name: 'activity owner gone', rights: [DOCUMENTS_VIEW]});
            await models['user'].update({deleted: true}, {where: {id: researcher.user.id}, hooks: false});
            expect((await bearer('get', '/rest/v1/me', token.secret)).statusCode).toBe(401);
            const [row] = await rowsFor(token.token.id);
            expect(row).toMatchObject({status: 401, userId: researcher.user.id, errorKey: 'errors.rest.tokenOwnerDeleted'});
        });

        test('unknown keys create no row', async () => {
            await server.restRequestLog.flush();
            const before = (await models['api_request_log'].max('id')) || 0;
            expect((await bearer('get', '/rest/v1/documents', 'care_' + 'x'.repeat(40))).statusCode).toBe(401);
            expect((await request(server.http).get('/rest/v1/documents')).statusCode).toBe(401);
            const sentinel = await mint(admin.cookie, {name: 'activity sentinel'});
            await bearer('get', '/rest/v1/me', sentinel.secret);
            await server.restRequestLog.flush();
            const newer = await models['api_request_log'].findAll({where: {id: {[Op.gt]: before}}, raw: true});
            // Other suites never run at the same time, so only the sentinel's row is new.
            expect(newer.map((row) => row.apiTokenId)).toEqual([sentinel.token.id]);
        });

        test('no column or row holds the secret, a header, a body, or a query', async () => {
            const token = await mint(admin.cookie, {name: 'activity secrets'});
            const created = await bearer('post', '/rest/v1/documents', token.secret).send({name: 'REST activity bodymarker'});
            documentIds.push(created.body.document.id);
            await bearer('get', '/rest/v1/documents?q=querymarker', token.secret);
            await rowsFor(token.token.id);
            const attributes = Object.keys(models['api_request_log'].rawAttributes).map((name) => name.toLowerCase());
            for (const forbidden of ['body', 'query', 'authorization', 'secret', 'keyhash', 'url', 'headers']) {
                expect(attributes).not.toContain(forbidden);
            }
            const all = await models['api_request_log'].findAll({where: {apiTokenId: tokenIds}, raw: true});
            for (const row of all) {
                const text = JSON.stringify(row);
                expect(text).not.toContain(token.secret);
                expect(text).not.toContain(full.secret);
                expect(text).not.toContain('Bearer ');
                expect(text).not.toContain('bodymarker');
                expect(text).not.toContain('querymarker');
            }
        });

        test('a request is recorded once, also when the client goes away before the answer (499)', async () => {
            const token = await mint(admin.cookie, {name: 'activity aborted'});
            // A normal request: 'close' follows 'finish', still one row.
            expect((await bearer('get', '/rest/v1/roles', token.secret)).statusCode).toBe(200);
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect((await rowsFor(token.token.id)).map((row) => row.status)).toEqual([200]);

            // GET /rest/v1/roles is held in its database read until the client has gone.
            const roles = models['user_role'];
            const original = roles.getAll;
            const ownMethod = Object.prototype.hasOwnProperty.call(roles, 'getAll');
            let entered;
            const inHandler = new Promise((resolve) => { entered = resolve; });
            let release;
            const released = new Promise((resolve) => { release = resolve; });
            let handlerRead = null;
            roles.getAll = function (...args) {
                const options = args[0] || {};
                if (handlerRead || JSON.stringify(options.attributes) !== '["id","name"]') {
                    return original.apply(this, args);
                }
                handlerRead = released.then(() => original.apply(this, args));
                entered();
                return handlerRead;
            };
            try {
                const client = http.request({
                    host: '127.0.0.1', port: PORT, path: '/rest/v1/roles', method: 'GET',
                    headers: {Authorization: 'Bearer ' + token.secret},
                });
                client.on('error', () => {});
                client.end();
                await inHandler;
                client.destroy();

                let rows = [];
                for (let i = 0; i < 100 && rows.length < 2; i++) {
                    await new Promise((resolve) => setTimeout(resolve, 20));
                    rows = await rowsFor(token.token.id);
                }
                expect(rows[0]).toMatchObject({status: 499, route: '/rest/v1/roles', errorKey: null, userId: admin.userId});
            } finally {
                release();
                if (ownMethod) {
                    roles.getAll = original;
                } else {
                    delete roles.getAll;
                }
            }
            // The handler answers into the closed connection afterwards: still no second row for it.
            await handlerRead;
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect((await rowsFor(token.token.id)).map((row) => row.status)).toEqual([499, 200]);
        });

        test('a failing log write never changes the answer', async () => {
            const token = await mint(admin.cookie, {name: 'activity failing'});
            const original = models['api_request_log'].bulkCreate;
            models['api_request_log'].bulkCreate = () => Promise.reject(new Error('db down'));
            try {
                expect((await bearer('get', '/rest/v1/me', token.secret)).statusCode).toBe(200);
                await server.restRequestLog.flush();
            } finally {
                models['api_request_log'].bulkCreate = original;
            }
            expect((await bearer('get', '/rest/v1/me', token.secret)).statusCode).toBe(200);
            expect(await rowsFor(token.token.id)).toHaveLength(1);
        });
    });

    describe('keeping rows', () => {
        test('old rows stay: there is no retention cleanup', async () => {
            const token = await mint(admin.cookie, {name: 'activity old rows'});
            const [old] = await models['api_request_log'].bulkCreate([{
                apiTokenId: token.token.id, userId: admin.userId, method: 'GET', route: '/rest/v1/me',
                status: 200, durationMs: 1, replayed: false, ip: '127.0.0.0',
                createdAt: new Date(Date.now() - 400 * 24 * 3600 * 1000),
            }]);
            expect(server.restRequestLog.cleanup).toBeUndefined();
            await bearer('get', '/rest/v1/me', token.secret);
            const rows = await rowsFor(token.token.id);
            expect(rows.map((row) => Number(row.id))).toContain(Number(old.id));
            expect(rows).toHaveLength(2);
            expect(rows.every((row) => row.deleted === false && row.deletedAt === null)).toBe(true);
        });

        test('deleting a user keeps their rows, like the other logs', async () => {
            const researcher = await researcherSession();
            const token = await mint(researcher.cookie, {name: 'activity delete user', rights: [DOCUMENTS_VIEW]});
            await bearer('get', '/rest/v1/me', token.secret);
            expect(await rowsFor(token.token.id)).toHaveLength(1);
            await models['user'].deleteById(researcher.user.id);
            expect(await models['api_request_log'].count({where: {userId: researcher.user.id, deleted: false}})).toBe(1);
        });
    });
});
