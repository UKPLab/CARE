const request = require('supertest');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights, getSocketClient} = require('./utils.js');

const PORT = 3151;
const DOCUMENTS_VIEW = 'frontend.dashboard.documents.view';
const TABLE = 'api_request_log';
// What a table row carries: the log columns plus the user name (never deleted/deletedAt, never an email).
const ROW_KEYS = ['apiTokenId', 'createdAt', 'creator_name', 'durationMs', 'errorKey', 'id', 'ip', 'method',
    'replayed', 'route', 'status', 'userId'];

jest.setTimeout(60000);

/**
 * Reading the REST activity log the way the Logs page reads `log`: the api_request_log table
 * through queryTable (admins see every row, a user only their own), its filter chips, client
 * writes refused, and the statistics socket apiRequestLogStatsGet (admins only). Also checks
 * that logStatsGet still answers after its helpers moved to utils/helper/queryTableStats.js.
 */
describe('REST API activity log: API logs table and statistics', () => {
    let server;
    let models;
    let admin;
    let adminToken;
    let researcher;
    let researcherToken;
    let other;
    let otherToken;
    let adminSocket;
    let researcherSocket;
    let slowRow;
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
        adminToken = await mint(admin.cookie, {name: 'logs admin'});
        researcher = await researcherSession();
        researcherToken = await mint(researcher.cookie, {name: 'logs researcher', rights: [DOCUMENTS_VIEW]});
        other = await researcherSession();
        otherToken = await mint(other.cookie, {name: 'logs other', rights: [DOCUMENTS_VIEW]});

        await bearer('get', '/rest/v1/documents', researcherToken.secret);
        await bearer('get', '/rest/v1/me', researcherToken.secret);
        await bearer('get', '/rest/v1/studies', researcherToken.secret); // 403: not on the token
        await bearer('get', '/rest/v1/documents/999999999', researcherToken.secret); // 404
        const created = await bearer('post', '/rest/v1/documents', adminToken.secret).send({name: 'REST logs bodymarker'});
        documentIds.push(created.body.document.id);
        await bearer('get', '/rest/v1/documents?q=querymarker', adminToken.secret);
        await bearer('get', '/rest/v1/me', otherToken.secret);
        await server.restRequestLog.flush();
        // One clearly slowest request, for the "slowest route" statistic.
        slowRow = await models[TABLE].findOne({where: {apiTokenId: researcherToken.token.id, route: '/rest/v1/me'}, raw: true});
        await models[TABLE].update({durationMs: 4321}, {where: {id: slowRow.id}});

        adminSocket = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
        researcherSocket = await getSocketClient(server, PORT, researcher.user.email, researcher.password);
        await Promise.all([connected(adminSocket), connected(researcherSocket)]);
    });

    afterAll(async () => {
        adminSocket?.disconnect();
        researcherSocket?.disconnect();
        await server.restRequestLog.flush();
        for (const id of documentIds) {
            await models['document'].deleteById(id).catch(() => {});
        }
        await models[TABLE].destroy({where: {apiTokenId: tokenIds}}).catch(() => {});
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
        const user = await addResearcherUser(models);
        userIds.push(user.user.id);
        return {...user, ...(await login(user.user.email, user.password))};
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

    function connected(socket) {
        return new Promise((resolve) => (socket.connected ? resolve() : socket.once('connect', resolve)));
    }

    function emit(socket, event, data) {
        return new Promise((resolve) => socket.emit(event, data, resolve));
    }

    /** The chip of one key. */
    const byToken = (token) => ({apiTokenId: {operator: '=', value: token.token.id}});

    /**
     * One queryTable page of api_request_log (newest first, up to 100 rows).
     *
     * @param {Object} socket client
     * @param {Object} [columnFilters] search chips
     * @param {Object} [query] more query fields (search, sort)
     * @returns {Promise<{items: Object[], meta: Object}>}
     */
    async function page(socket, columnFilters = {}, query = {}) {
        const res = await emit(socket, 'queryTable', {
            table: TABLE,
            query: {limit: 100, sort: {column: 'id', direction: 'DESC'}, columnFilters, ...query},
        });
        expect(res.success).toBe(true);
        return res.data;
    }

    describe('table (queryTable)', () => {
        test('an admin sees every user\'s rows: the log columns plus the user name, no email', async () => {
            expect((await page(adminSocket, byToken(researcherToken))).items).toHaveLength(4);
            expect((await page(adminSocket, byToken(adminToken))).items).toHaveLength(2);
            const others = await page(adminSocket, byToken(otherToken));
            expect(others.items).toHaveLength(1);
            expect(others.meta.total).toBe(1);

            const {items} = await page(adminSocket, byToken(researcherToken));
            for (const row of items) {
                expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
                expect(row).toMatchObject({userId: researcher.user.id, creator_name: researcher.user.userName});
            }
            const text = JSON.stringify(items);
            expect(text).not.toContain(researcher.user.email);
            expect(text).not.toContain(researcherToken.secret);
            const adminText = JSON.stringify((await page(adminSocket, byToken(adminToken))).items);
            expect(adminText).not.toContain('bodymarker');
            expect(adminText).not.toContain('querymarker');
        });

        test('a user sees only their own rows, whatever they filter on', async () => {
            const own = await page(researcherSocket);
            expect(own.items.length).toBeGreaterThanOrEqual(4);
            expect(own.items.every((row) => row.userId === researcher.user.id)).toBe(true);
            expect((await page(researcherSocket, byToken(researcherToken))).items).toHaveLength(4);
            expect((await page(researcherSocket, byToken(adminToken))).meta.total).toBe(0);
            expect((await page(researcherSocket, {creator_name: {operator: '=', value: other.user.userName}})).meta.total).toBe(0);
        });

        test('filters: outcome, status, method, route, time, user name; free text; sorting', async () => {
            const mine = byToken(researcherToken);
            const statuses = async (chips) => (await page(adminSocket, {...mine, ...chips})).items.map((row) => row.status).sort();
            expect(await statuses({outcome: {operator: '=', value: 'clientError'}})).toEqual([403, 404]);
            expect(await statuses({outcome: {operator: '=', value: 'serverError'}})).toEqual([]);
            expect(await statuses({outcome: {operator: '=', value: 'success'}})).toEqual([200, 200]);
            expect(await statuses({status: {operator: '=', value: 403}})).toEqual([403]);
            expect(await statuses({status: {operator: '>=', value: 400}})).toEqual([403, 404]);
            expect(await statuses({route: {operator: '=', value: '/rest/v1/me'}})).toEqual([200]);
            expect(await statuses({creator_name: {operator: '=', value: researcher.user.userName}})).toHaveLength(4);
            const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
            const later = new Date(Date.now() + 3600 * 1000).toISOString();
            const muchLater = new Date(Date.now() + 7200 * 1000).toISOString();
            expect(await statuses({createdAt: {operator: '>=', value: hourAgo}})).toHaveLength(4);
            expect(await statuses({createdAt: {operator: '..', value: [later, muchLater]}})).toEqual([]);
            expect((await page(adminSocket, {...byToken(adminToken), method: {operator: '=', value: 'POST'}})).items
                .map((row) => row.status)).toEqual([201]);

            const searched = await page(adminSocket, mine, {search: 'studies'});
            expect(searched.items.map((row) => row.route)).toEqual(['/rest/v1/studies']);

            const byDuration = await page(adminSocket, mine, {sort: {column: 'durationMs', direction: 'DESC'}});
            expect(byDuration.items[0].id).toBe(slowRow.id);
            const byName = await page(adminSocket, {}, {sort: {column: 'creator_name', direction: 'ASC'}, limit: 5});
            expect(byName.items.length).toBeGreaterThan(0);
        });

        test('soft-deleted rows are hidden, like in the other log tables', async () => {
            const row = await models[TABLE].findOne({where: {apiTokenId: otherToken.token.id}, raw: true});
            await models[TABLE].update({deleted: true, deletedAt: new Date()}, {where: {id: row.id}});
            try {
                expect((await page(adminSocket, byToken(otherToken))).meta.total).toBe(0);
                const stats = await emit(adminSocket, 'apiRequestLogStatsGet', {query: {columnFilters: byToken(otherToken)}});
                expect(stats.data.totals.all).toBe(0);
            } finally {
                await models[TABLE].update({deleted: false, deletedAt: null}, {where: {id: row.id}});
            }
        });

        test('nobody can write rows through the client API', async () => {
            const add = await emit(adminSocket, 'appDataUpdate', {
                table: TABLE, data: {method: 'GET', route: '/rest/v1/me', status: 200, durationMs: 1},
            });
            expect(add.success).toBe(false);
            const own = (await page(researcherSocket, byToken(researcherToken))).items[0];
            for (const socket of [adminSocket, researcherSocket]) {
                const update = await emit(socket, 'appDataUpdate', {table: TABLE, data: {id: own.id, status: 500}});
                expect(update.success).toBe(false);
                const remove = await emit(socket, 'appDataUpdate', {table: TABLE, data: {id: own.id, deleted: true}});
                expect(remove.success).toBe(false);
            }
            const stored = await models[TABLE].findByPk(own.id, {raw: true});
            expect(stored).toMatchObject({status: own.status, deleted: false});
        });

        test('logging a request broadcasts nothing to open tables', async () => {
            await new Promise((resolve) => adminSocket.emit('subscribeAppData', {table: TABLE, filter: [{key: 'apiTokenId', value: adminToken.token.id}]}, resolve));
            await new Promise((resolve) => setTimeout(resolve, 300));
            const events = [];
            const onRefresh = (payload) => events.push(payload);
            adminSocket.on(TABLE + 'Refresh', onRefresh);
            adminSocket.on(TABLE + 'Delta', onRefresh);
            try {
                await bearer('get', '/rest/v1/me', adminToken.secret);
                await server.restRequestLog.flush();
                await new Promise((resolve) => setTimeout(resolve, 500));
                expect(events).toEqual([]);
            } finally {
                adminSocket.off(TABLE + 'Refresh', onRefresh);
                adminSocket.off(TABLE + 'Delta', onRefresh);
            }
        });
    });

    describe('statistics (apiRequestLogStatsGet)', () => {
        test('totals by outcome, a series, routes and the slowest route, for the table\'s chips', async () => {
            const res = await emit(adminSocket, 'apiRequestLogStatsGet', {
                query: {columnFilters: byToken(researcherToken)},
                timeZone: 'Europe/Berlin',
            });
            expect(res.success).toBe(true);
            const stats = res.data;
            expect(stats.totals).toMatchObject({all: 4, success: 2, clientError: 2, serverError: 0});
            expect(stats.totals.avgDurationMs).toBeGreaterThanOrEqual(1000);
            expect(stats.previous).toBeNull();
            expect(stats.timeZone).toBe('Europe/Berlin');
            const sum = (key) => stats.series.reduce((total, point) => total + point[key], 0);
            expect([sum('success'), sum('clientError'), sum('serverError')]).toEqual([2, 2, 0]);
            for (const point of stats.series) {
                expect(Object.keys(point).sort()).toEqual(['clientError', 'end', 'serverError', 'start', 'success', 't']);
            }
            expect(stats.groups.map((row) => row.group).sort()).toEqual([
                '/rest/v1/documents', '/rest/v1/documents/:idOrHash', '/rest/v1/me', '/rest/v1/studies',
            ]);
            expect(stats.groups.reduce((total, row) => total + row.all, 0)).toBe(4);
            expect(stats.top.slowest).toEqual({group: '/rest/v1/me', count: 4321});
            expect(stats.top.clientError.count).toBe(1);
        });

        test('a closed time chip adds the previous period; chips narrow the counts', async () => {
            const from = new Date(Date.now() - 3600 * 1000).toISOString();
            const to = new Date(Date.now() + 60 * 1000).toISOString();
            const res = await emit(adminSocket, 'apiRequestLogStatsGet', {
                query: {columnFilters: {...byToken(researcherToken), createdAt: {operator: '..', value: [from, to]}}},
            });
            expect(res.data.bucket).toBe('hour');
            expect(res.data.totals.all).toBe(4);
            expect(res.data.previous).toEqual({all: 0, clientError: 0, serverError: 0});
            const narrowed = await emit(adminSocket, 'apiRequestLogStatsGet', {
                query: {columnFilters: {...byToken(researcherToken), outcome: {operator: '=', value: 'clientError'}}},
            });
            expect(narrowed.data.totals).toMatchObject({all: 2, clientError: 2});
            const searched = await emit(adminSocket, 'apiRequestLogStatsGet', {
                query: {search: 'studies', columnFilters: byToken(researcherToken)},
            });
            expect(searched.data.totals.all).toBe(1);
        });

        test('admins only', async () => {
            const res = await emit(researcherSocket, 'apiRequestLogStatsGet', {query: {}});
            expect(res.success).toBe(false);
        });

        test('logStatsGet still answers in its shape (shared helpers)', async () => {
            const res = await emit(adminSocket, 'logStatsGet', {query: {}, timeZone: 'UTC'});
            expect(res.success).toBe(true);
            expect(Array.isArray(res.data.series)).toBe(true);
            expect(Array.isArray(res.data.groups)).toBe(true);
            expect(typeof res.data.totals.all).toBe('number');
            expect(Object.keys(res.data.top).sort()).toEqual(['error', 'warn']);
            const window = await emit(adminSocket, 'logStatsGet', {
                query: {columnFilters: {timestamp: {operator: '..', value: [new Date(Date.now() - 86400000).toISOString(), new Date().toISOString()]}}},
            });
            expect(window.data.previous).toEqual({error: expect.any(Number), warn: expect.any(Number)});
            expect((await emit(researcherSocket, 'logStatsGet', {query: {}})).success).toBe(false);
        });
    });
});
