const request = require('supertest');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3124;
const SETTING = 'system.auth.apiTokens.enabled';

describe('REST users lookup', () => {
    let server;
    let models;
    let cookie;
    let secret;
    let tokenId;
    let alice;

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

        const created = await request(server.http)
            .post('/auth/api-tokens')
            .set('Cookie', cookie)
            .send({name: 'user lookup tests', rights: await allTokenRights(server, cookie)});
        expect(created.statusCode).toBe(201);
        secret = created.body.secret;
        tokenId = created.body.token.id;

        alice = (await addResearcherUser(models)).user;
    });

    afterAll(async () => {
        await models['user'].deleteById(alice.id);
        await request(server.http).delete('/auth/api-tokens/' + tokenId).set('Cookie', cookie);
        server.stop();
    });

    function lookup(query, bearer = secret) {
        return request(server.http)
            .get('/rest/v1/users')
            .query(query)
            .set('Authorization', 'Bearer ' + bearer);
    }

    test('a request without email or extId is 400, so there is no list-all', async () => {
        const res = await lookup({});
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.rest.userLookupRequired');
    });

    test('a non-numeric extId is 400', async () => {
        const res = await lookup({extId: 'abc'});
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.rest.invalidUserLookup');
    });

    test('an extId too large for the id column is 400, not a server error', async () => {
        const res = await lookup({extId: '99999999999'});
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.rest.invalidUserLookup');
    });

    test('several emails in one request return several users', async () => {
        const res = await lookup({email: `${alice.email},nobody.at.all@example.test`});
        expect(res.statusCode).toBe(200);
        expect(res.body.users.map((user) => user.id)).toEqual([alice.id]);
    });

    test('more than 100 keys is 400', async () => {
        const emails = Array.from({length: 101}, (_, index) => `nobody${index}@example.test`).join(',');
        const res = await lookup({email: emails});
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.rest.userLookupTooMany');
    });

    test('finds a user by email and returns only id, roles, and the email asked for, no names', async () => {
        const res = await lookup({email: alice.email});
        expect(res.statusCode).toBe(200);
        expect(res.body.users).toHaveLength(1);
        const user = res.body.users[0];
        expect(Object.keys(user).sort()).toEqual(['email', 'id', 'roles']);
        expect(user.id).toBe(alice.id);
        expect(user.roles).toContain('user');
    });

    test('a role stored twice for a user is listed once', async () => {
        const role = await models['user_role'].findOne({where: {name: 'user'}, raw: true});
        const extra = await models['user_role_matching'].create({userId: alice.id, userRoleId: role.id});
        try {
            const res = await lookup({email: alice.email});
            const roles = res.body.users[0].roles;
            expect(roles.filter((name) => name === 'user')).toHaveLength(1);
        } finally {
            await models['user_role_matching'].destroy({where: {id: extra.id}});
        }
    });

    test('an unknown email returns an empty list', async () => {
        const res = await lookup({email: 'nobody.at.all@example.test'});
        expect(res.statusCode).toBe(200);
        expect(res.body.users).toEqual([]);
    });

    /**
     * Run fn with a key that carries only the given rights, then delete the key.
     *
     * @param {string[]} rights the key's rights
     * @param {Function} fn gets the key secret
     * @returns {Promise<void>}
     */
    async function withScopedKey(rights, fn) {
        const scoped = await request(server.http)
            .post('/auth/api-tokens')
            .set('Cookie', cookie)
            .send({name: 'scoped user lookup ' + rights.join(' '), rights});
        expect(scoped.statusCode).toBe(201);
        try {
            await fn(scoped.body.secret);
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + scoped.body.token.id).set('Cookie', cookie);
        }
    }

    test('a token without any user-lookup right is 403 for an email or extId lookup', async () => {
        await withScopedKey(['frontend.dashboard.submissions.view'], async (bearer) => {
            for (const query of [{email: alice.email}, {extId: '12345'}]) {
                const res = await lookup(query, bearer);
                expect(res.statusCode).toBe(403);
                expect(res.body.message).toBe('errors.rest.missingTokenRight');
            }
        });
    });

    test('the right check comes before the 400 checks', async () => {
        await withScopedKey(['frontend.dashboard.submissions.view'], async (bearer) => {
            for (const query of [{}, {extId: 'abc'}]) {
                const res = await lookup(query, bearer);
                expect(res.statusCode).toBe(403);
                expect(res.body.message).toBe('errors.rest.missingTokenRight');
            }
        });
    });

    test('a token with only getUsers.student finds students and still leaves other users out', async () => {
        const student = await models['user_role'].findOne({where: {name: 'student'}, raw: true});
        await withScopedKey(['backend.socket.user.getUsers.student'], async (bearer) => {
            // alice has only the "user" role: not listable with getUsers.student, so left out without an error.
            const hidden = await lookup({email: alice.email}, bearer);
            expect(hidden.statusCode).toBe(200);
            expect(hidden.body.users).toEqual([]);

            const extra = await models['user_role_matching'].create({userId: alice.id, userRoleId: student.id});
            try {
                const res = await lookup({email: alice.email}, bearer);
                expect(res.statusCode).toBe(200);
                expect(res.body.users.map((user) => user.id)).toEqual([alice.id]);
                expect(res.body.users[0].roles).toContain('student');

                const bad = await lookup({extId: 'abc'}, bearer);
                expect(bad.statusCode).toBe(400);
                expect(bad.body.message).toBe('errors.rest.invalidUserLookup');
            } finally {
                await models['user_role_matching'].destroy({where: {id: extra.id}});
            }
        });
    });
});
