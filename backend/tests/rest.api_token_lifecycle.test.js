const {once} = require('node:events');
const request = require('supertest');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights, getSocketClient} = require('./utils.js');
const {hashSecret, generateSecret, displayPrefixFromSecret, parseExpiryWarningDays} = require('../webserver/utils/apiTokenAuth');
const apiTokenExpiry = require('../webserver/utils/apiTokenExpiry');

const PORT = 3165;
const DAY_MS = 24 * 60 * 60 * 1000;
const ENABLED = 'system.auth.apiTokens.enabled';
const API_TOKENS_VIEW = 'frontend.dashboard.api_tokens.view';
const DOCUMENTS_VIEW = 'frontend.dashboard.documents.view';
const SUBMISSIONS_VIEW = 'frontend.dashboard.submissions.view';
const FIRST_WARNING = 'system.auth.apiTokens.expiryWarningFirstDays';
const SECOND_WARNING = 'system.auth.apiTokens.expiryWarningSecondDays';

/**
 * API key lifecycle: expiry warning mails (apiTokenExpiry.runOnce), the expiresSoon flag of the
 * token list, and who may use API keys: only owners who hold frontend.dashboard.api_tokens.view
 * through a role right now (admins always), and
 * nobody while system.auth.apiTokens.enabled is off.
 */
describe('REST API token lifecycle', () => {
    let server;
    let researcher;
    let researcherCookie;
    let adminCookie;
    // Users and keys this suite makes, removed again in afterAll (as in rest.activity.test.js).
    const userIds = [];
    const tokenIds = [];

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        await enableRestForTests(server.db.models);
        await setWarnings('7', '1');
        researcher = await addResearcherUser(server.db.models);
        userIds.push(researcher.user.id);
        researcherCookie = (await login(researcher.user.email, researcher.password)).cookie;
        adminCookie = (await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PWD)).cookie;
    });

    afterAll(async () => {
        const models = server.db.models;
        await models['setting'].set(ENABLED, 'true');
        await setWarnings('7', '1');
        // The log rows of the /rest/v1/me calls first: they point at the keys.
        await server.restRequestLog?.flush();
        await models['api_request_log'].destroy({where: {apiTokenId: tokenIds}}).catch(() => {});
        for (const id of tokenIds) {
            await models['api_token'].deleteById(id).catch(() => {});
        }
        for (const id of userIds) {
            await models['user'].deleteById(id).catch(() => {});
        }
        server.stop();
    });

    async function login(username, password) {
        const res = await request(server.http).post('/auth/login').send({username, password});
        expect(res.statusCode).toBe(200);
        return {cookie: res.headers['set-cookie'], userId: res.body.user.id};
    }

    // The first and second expiry warning (days before expiry; 0 is off).
    async function setWarnings(first, second) {
        await server.db.models['setting'].set(FIRST_WARNING, first);
        await server.db.models['setting'].set(SECOND_WARNING, second);
    }

    async function mint(cookie, body = {}) {
        const res = await request(server.http)
            .post('/auth/api-tokens')
            .set('Cookie', cookie)
            .send({name: 'lifecycle', rights: await allTokenRights(server, cookie), ...body});
        expect(res.statusCode).toBe(201);
        tokenIds.push(res.body.token.id);
        return res.body;
    }

    // A token row written directly, for expiry times the create route does not allow (past, exact).
    async function insertToken(userId, expiresAt, extra = {}) {
        const secret = generateSecret();
        const token = await server.db.models['api_token'].add({
            userId,
            name: 'expiry ' + Math.random().toString(36).slice(2, 8),
            keyHash: hashSecret(secret),
            prefix: displayPrefixFromSecret(secret),
            expiresAt,
            ...extra,
        });
        tokenIds.push(token.id);
        return token;
    }

    function me(secret) {
        return request(server.http).get('/rest/v1/me').set('Authorization', 'Bearer ' + secret);
    }

    function list(cookie) {
        return request(server.http).get('/auth/api-tokens').set('Cookie', cookie);
    }

    describe('expiry warnings (runOnce)', () => {
        let sent;
        let originalSendMail;
        let originalMailer;

        beforeEach(() => {
            sent = [];
            originalSendMail = server.sendMail;
            originalMailer = server.mailer;
            server.mailer = server.mailer || {};
            server.sendMail = jest.fn(async (to, subject, body, options) => {
                sent.push({to, subject, body, isHtml: Boolean(options && options.isHtml)});
            });
        });

        afterEach(() => {
            server.sendMail = originalSendMail;
            server.mailer = originalMailer;
        });

        // Only the mails of this test's keys: other suites may leave keys that expire soon.
        const mailsFor = (token) => sent.filter((mail) => mail.subject.includes(token.name));

        test('one mail at 7 days, none on the next run, one more at 1 day, none after', async () => {
            const now = new Date();
            const token = await insertToken(researcher.user.id, new Date(now.getTime() + 6 * DAY_MS));

            await apiTokenExpiry.runOnce(server, now);
            expect(mailsFor(token)).toHaveLength(1);
            expect(mailsFor(token)[0].to).toBe(researcher.user.email);
            expect(mailsFor(token)[0].body).toContain(researcher.user.userName);
            expect(mailsFor(token)[0].body).toContain('/dashboard/api_tokens');
            // No template chosen (the default): the default email from files/email-fallbacks/apiTokenExpiry.txt.
            expect(mailsFor(token)[0].subject).toBe(`CARE - Your API key "${token.name}" expires soon`);
            expect(mailsFor(token)[0].body).toContain(`Your CARE API key "${token.name}"`);
            expect(mailsFor(token)[0].body).toContain(new Date(token.expiresAt).toUTCString());
            expect(mailsFor(token)[0].body).not.toMatch(/\{\{\w+\}\}/);
            expect(mailsFor(token)[0].isHtml).toBe(false);
            expect((await server.db.models['api_token'].getById(token.id)).expiryWarnedDays).toBe(7);

            sent = [];
            await apiTokenExpiry.runOnce(server, new Date(now.getTime() + 60 * 1000));
            expect(mailsFor(token)).toHaveLength(0);

            sent = [];
            await apiTokenExpiry.runOnce(server, new Date(now.getTime() + 5.5 * DAY_MS));
            expect(mailsFor(token)).toHaveLength(1);
            expect((await server.db.models['api_token'].getById(token.id)).expiryWarnedDays).toBe(1);

            sent = [];
            await apiTokenExpiry.runOnce(server, new Date(now.getTime() + 5.8 * DAY_MS));
            expect(mailsFor(token)).toHaveLength(0);
        });

        // Runs the 6-days-left / half-a-day-left sequence and returns the mail counts and expiryWarnedDays.
        async function warningSequence() {
            const now = new Date();
            const token = await insertToken(researcher.user.id, new Date(now.getTime() + 6 * DAY_MS));
            const steps = [];
            for (const at of [0, 60 * 1000, 5.5 * DAY_MS, 5.8 * DAY_MS]) {
                sent = [];
                await apiTokenExpiry.runOnce(server, new Date(now.getTime() + at));
                steps.push([mailsFor(token).length, (await server.db.models['api_token'].getById(token.id)).expiryWarnedDays]);
            }
            return steps;
        }

        test('the order of the two warnings does not matter (first 1, second 7)', async () => {
            await setWarnings('1', '7');
            try {
                expect(await warningSequence()).toEqual([[1, 7], [0, 7], [1, 1], [0, 1]]);
            } finally {
                await setWarnings('7', '1');
            }
        });

        test('only the second warning (first is 0): one mail at 1 day', async () => {
            await setWarnings('0', '1');
            try {
                expect(await warningSequence()).toEqual([[0, null], [0, null], [1, 1], [0, 1]]);
            } finally {
                await setWarnings('7', '1');
            }
        });

        test('only the first warning (second is 0): one mail at 7 days', async () => {
            await setWarnings('7', '0');
            try {
                expect(await warningSequence()).toEqual([[1, 7], [0, 7], [0, 7], [0, 7]]);
            } finally {
                await setWarnings('7', '1');
            }
        });

        test('the same value twice gives one warning', async () => {
            await setWarnings('7', '7');
            try {
                expect(await warningSequence()).toEqual([[1, 7], [0, 7], [0, 7], [0, 7]]);
            } finally {
                await setWarnings('7', '1');
            }
        });

        test('parseExpiryWarningDays: enabled whole days, deduplicated, smallest first; bad values are off', () => {
            expect(parseExpiryWarningDays(['7', '1'])).toEqual([1, 7]);
            expect(parseExpiryWarningDays(['1', '7'])).toEqual([1, 7]);
            expect(parseExpiryWarningDays([' 5 ', 5])).toEqual([5]);
            expect(parseExpiryWarningDays(['0', '3'])).toEqual([3]);
            expect(parseExpiryWarningDays(['0', '0'])).toEqual([]);
            expect(parseExpiryWarningDays([null, undefined])).toEqual([]);
            expect(parseExpiryWarningDays(['', '-3'])).toEqual([]);
            expect(parseExpiryWarningDays(['2.5', 'abc'])).toEqual([]);
            expect(parseExpiryWarningDays(['99999', '1'])).toEqual([1]);
        });

        test('a chosen "Email - General" template fills ~username~, ~tokenName~, ~tokenExpiry~ and ~link~', async () => {
            const models = server.db.models;
            const template = await models['template'].create({
                name: 'API key expiry test', description: 'test', type: 1, userId: researcher.user.id,
                public: false, defaultLanguage: 'en', deleted: false,
            });
            await models['template_content'].create({
                templateId: template.id,
                language: 'en',
                content: {ops: [{insert: 'Hi ~username~, key ~tokenName~ ends ~tokenExpiry~: ~link~\n'}]},
                deleted: false,
            });
            await models['setting'].set('email.template.apiTokenExpiry', String(template.id));
            try {
                const now = new Date();
                const token = await insertToken(researcher.user.id, new Date(now.getTime() + 6 * DAY_MS));
                await apiTokenExpiry.runOnce(server, now);
                expect(mailsFor(token)).toHaveLength(1);
                const mail = mailsFor(token)[0];
                expect(mail.isHtml).toBe(true);
                expect(mail.body).toContain(`Hi ${researcher.user.userName}, key ${token.name} ends ${new Date(token.expiresAt).toUTCString()}: `);
                expect(mail.body).toContain('/dashboard/api_tokens');
                expect(mail.body).not.toContain('~');
            } finally {
                await models['setting'].set('email.template.apiTokenExpiry', '');
                await models['template_content'].destroy({where: {templateId: template.id}});
                await models['template'].destroy({where: {id: template.id}});
            }
        });

        test('the tokenName placeholder is offered for "Email - General" templates', async () => {
            const row = await server.db.models['placeholder'].findOne({where: {type: 1, placeholderKey: 'tokenName'}, raw: true});
            expect(row).toMatchObject({
                placeholderLabel: 'templates.placeholders.labels.emailGeneral.tokenName',
                placeholderDescription: 'templates.placeholders.descriptions.emailGeneral.tokenName',
                deleted: false,
            });
        });

        test('revoked, expired, far-off and never-expiring keys and owners without email get no mail', async () => {
            const now = new Date();
            const revoked = await insertToken(researcher.user.id, new Date(now.getTime() + 6 * DAY_MS));
            await server.db.models['api_token'].deleteById(revoked.id);
            const expired = await insertToken(researcher.user.id, new Date(now.getTime() - DAY_MS));
            const farOff = await insertToken(researcher.user.id, new Date(now.getTime() + 30 * DAY_MS));
            const never = await insertToken(researcher.user.id, null);
            // An owner without an email address (emails are unique, so null rather than '').
            const noMail = await addResearcherUser(server.db.models);
            userIds.push(noMail.user.id);
            await server.db.models['user'].update({email: null}, {where: {id: noMail.user.id}});
            const noMailToken = await insertToken(noMail.user.id, new Date(now.getTime() + 6 * DAY_MS));

            await apiTokenExpiry.runOnce(server, now);
            for (const token of [revoked, expired, farOff, never, noMailToken]) {
                expect(mailsFor(token)).toHaveLength(0);
            }
            expect((await server.db.models['api_token'].getById(noMailToken.id)).expiryWarnedDays).toBeNull();
        });

        test('a failed send is tried again on the next run', async () => {
            const now = new Date();
            const token = await insertToken(researcher.user.id, new Date(now.getTime() + 6 * DAY_MS));
            server.sendMail = jest.fn(async () => {
                throw new Error('smtp down');
            });
            const failed = await apiTokenExpiry.runOnce(server, now);
            expect(failed.failed).toBeGreaterThanOrEqual(1);
            expect((await server.db.models['api_token'].getById(token.id)).expiryWarnedDays).toBeNull();

            server.sendMail = jest.fn(async (to, subject, body) => {
                sent.push({to, subject, body});
            });
            await apiTokenExpiry.runOnce(server, now);
            expect(mailsFor(token)).toHaveLength(1);
        });

        test('nothing is sent without thresholds, without a mail server, or while API keys are off', async () => {
            const now = new Date();
            const token = await insertToken(researcher.user.id, new Date(now.getTime() + 6 * DAY_MS));

            try {
                for (const [first, second] of [['0', '0'], ['', ''], ['-3', 'abc'], ['2.5', '-1']]) {
                    await setWarnings(first, second);
                    expect(await apiTokenExpiry.runOnce(server, now)).toEqual({skipped: 'noThresholds'});
                }
            } finally {
                await setWarnings('7', '1');
            }

            server.mailer = null;
            expect(await apiTokenExpiry.runOnce(server, now)).toEqual({skipped: 'noMailer'});
            server.mailer = {};

            await server.db.models['setting'].set('system.auth.apiTokens.enabled', 'false');
            try {
                expect(await apiTokenExpiry.runOnce(server, now)).toEqual({skipped: 'disabled'});
            } finally {
                await server.db.models['setting'].set('system.auth.apiTokens.enabled', 'true');
            }
            expect(mailsFor(token)).toHaveLength(0);
            expect((await server.db.models['api_token'].getById(token.id)).expiryWarnedDays).toBeNull();
        });

        test('the scheduler does not start under NODE_ENV=test', () => {
            const spy = jest.spyOn(global, 'setTimeout');
            apiTokenExpiry.start(server);
            expect(spy).not.toHaveBeenCalled();
            spy.mockRestore();
        });
    });

    describe('expiresSoon in the token list', () => {
        test('true within the larger enabled warning threshold, and follows a setting change at once', async () => {
            const soon = await mint(researcherCookie, {expiresAt: new Date(Date.now() + 3 * DAY_MS).toISOString()});
            const later = await mint(researcherCookie, {expiresAt: new Date(Date.now() + 60 * DAY_MS).toISOString()});
            const never = await mint(researcherCookie, {expiresAt: null});
            expect(soon.token.expiresSoon).toBe(true);
            expect(later.token.expiresSoon).toBe(false);

            const res = await list(researcherCookie);
            expect(res.statusCode).toBe(200);
            const byId = Object.fromEntries(res.body.tokens.map((token) => [token.id, token]));
            expect(byId[soon.token.id].expiresSoon).toBe(true);
            expect(byId[later.token.id].expiresSoon).toBe(false);
            expect(byId[never.token.id].expiresSoon).toBe(false);
            expect(byId[soon.token.id]).not.toHaveProperty('expiryWarnedDays');

            const flags = async () => {
                const tokens = (await list(researcherCookie)).body.tokens;
                const flag = (created) => tokens.find((token) => token.id === created.token.id).expiresSoon;
                return [flag(soon), flag(later), flag(never)];
            };
            try {
                // The larger enabled threshold counts, whichever of the two settings holds it.
                await setWarnings('90', '0');
                expect(await flags()).toEqual([true, true, false]);
                await setWarnings('1', '90');
                expect(await flags()).toEqual([true, true, false]);
                await setWarnings('2', '0');
                expect(await flags()).toEqual([false, false, false]);
                await setWarnings('0', '0');
                expect(await flags()).toEqual([false, false, false]);
            } finally {
                await setWarnings('7', '1');
            }
            for (const created of [soon, later, never]) {
                await request(server.http).delete('/auth/api-tokens/' + created.token.id).set('Cookie', researcherCookie);
            }
        });
    });

    describe('who may use API keys', () => {
        // A normal role that holds the API keys right, and one that does not; both made for this test.
        let keysRole;
        let plainRole;
        let adminSocket;
        const createdUsers = [];

        beforeAll(async () => {
            const models = server.db.models;
            const stamp = Date.now().toString(36);
            keysRole = await models['user_role'].create({name: 'rest-keys-' + stamp, deleted: false});
            plainRole = await models['user_role'].create({name: 'rest-plain-' + stamp, deleted: false});
            const now = new Date();
            await models['role_right_matching'].bulkCreate([
                ...[API_TOKENS_VIEW, DOCUMENTS_VIEW].map((name) => ({userRoleId: keysRole.id, userRightName: name})),
                ...[DOCUMENTS_VIEW, SUBMISSIONS_VIEW].map((name) => ({userRoleId: plainRole.id, userRightName: name})),
            ].map((row) => ({...row, deleted: false, createdAt: now, updatedAt: now})));
            // The role name to id map of the Edit user dialog is kept for the whole process; load it
            // again so it knows the two roles made above.
            models['user'].roleIdMap = null;
            adminSocket = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
            await once(adminSocket, 'ready', {signal: AbortSignal.timeout(5000)});
        });

        afterAll(async () => {
            const models = server.db.models;
            adminSocket?.disconnect();
            await server.db.models['setting'].set(ENABLED, 'true');
            for (const user of createdUsers) {
                await models['user'].deleteById(user.id);
            }
            for (const role of [keysRole, plainRole].filter(Boolean)) {
                await models['user_role_matching'].destroy({where: {userRoleId: role.id}, force: true});
                await models['role_right_matching'].destroy({where: {userRoleId: role.id}, force: true});
                await models['user_role'].destroy({where: {id: role.id}, force: true});
            }
            models['user'].roleIdMap = null;
        });

        // A fresh user whose only roles are the given ones, logged in.
        async function userWithRoles(roles) {
            const models = server.db.models;
            const created = await addResearcherUser(models);
            createdUsers.push(created.user);
            const matching = models['user_role_matching'];
            await matching.deleteUserRoles(created.user.id, await matching.getUserRolesById(created.user.id));
            for (const role of roles) {
                await matching.create({userId: created.user.id, userRoleId: role.id, deleted: false});
            }
            const {cookie} = await login(created.user.email, created.password);
            return {...created, cookie};
        }

        // What an admin does on the Users page, over the same socket events.
        async function adminEmit(event, data) {
            const result = await adminSocket.timeout(5000).emitWithAck(event, data);
            expect(result.success).toBe(true);
            return result;
        }

        // Users › Rights Management: add or take away rights of a role.
        function changeRoleRights(role, changes) {
            return adminEmit('userAssignRoleRights', {roleId: role.id, ...changes});
        }

        // Users › Edit user: the role pills that are switched on.
        function setRolePills(owner, roleNames) {
            return adminEmit('userUpdateDetails', {
                userId: owner.user.id,
                userData: {firstName: 'Rest', lastName: 'User', email: owner.user.email, roles: roleNames},
            });
        }

        async function expectBearer(secret, status, message) {
            const res = await me(secret);
            expect({status: res.statusCode, message: res.body.message}).toEqual({status, message});
            return res;
        }

        async function expectCookie(cookie, status, message) {
            for (const res of [
                await list(cookie),
                await request(server.http).get('/auth/api-tokens/rights').set('Cookie', cookie),
            ]) {
                expect({status: res.statusCode, message: res.body.message}).toEqual({status, message});
            }
        }

        test('a key stops at once when its owner\'s role loses the API keys right, and works again when it is back', async () => {
            const owner = await userWithRoles([keysRole]);
            const key = await mint(owner.cookie, {rights: [DOCUMENTS_VIEW]});
            await expectBearer(key.secret, 200, undefined);
            expect((await request(server.http).get('/rest/v1/documents').set('Authorization', 'Bearer ' + key.secret)).statusCode).toBe(200);

            await changeRoleRights(keysRole, {deletedRights: [API_TOKENS_VIEW]});
            try {
                // The next request, without a restart or a new login.
                await expectBearer(key.secret, 403, 'errors.rest.apiTokensNotAllowed');
                const documents = await request(server.http).get('/rest/v1/documents').set('Authorization', 'Bearer ' + key.secret);
                expect(documents.statusCode).toBe(403);
                expect(documents.body.message).toBe('errors.rest.apiTokensNotAllowed');
                // The API keys page and its cookie routes refuse as well.
                await expectCookie(owner.cookie, 403, 'errors.rest.apiTokensNoAccess');
            } finally {
                await changeRoleRights(keysRole, {newRights: [API_TOKENS_VIEW]});
            }
            await expectBearer(key.secret, 200, undefined);
            await expectCookie(owner.cookie, 200, undefined);
        });

        test('a key stops at once when the role is switched off for its owner', async () => {
            const owner = await userWithRoles([keysRole, plainRole]);
            const key = await mint(owner.cookie, {rights: [DOCUMENTS_VIEW]});
            await expectBearer(key.secret, 200, undefined);
            await setRolePills(owner, [plainRole.name]);
            await expectBearer(key.secret, 403, 'errors.rest.apiTokensNotAllowed');
            await expectCookie(owner.cookie, 403, 'errors.rest.apiTokensNoAccess');
            await setRolePills(owner, [plainRole.name, keysRole.name]);
            await expectBearer(key.secret, 200, undefined);
        });

        test('expiry warnings go only to owners who may use API keys', async () => {
            const originalSendMail = server.sendMail;
            const originalMailer = server.mailer;
            const sent = [];
            server.mailer = server.mailer || {};
            server.sendMail = jest.fn(async (to, subject) => {
                sent.push({to, subject});
            });
            try {
                const now = new Date();
                const without = await userWithRoles([plainRole]);
                const withKeys = await userWithRoles([plainRole, keysRole]);
                const withoutToken = await insertToken(without.user.id, new Date(now.getTime() + 6 * DAY_MS));
                const withToken = await insertToken(withKeys.user.id, new Date(now.getTime() + 6 * DAY_MS));
                await apiTokenExpiry.runOnce(server, now);
                expect(sent.filter((mail) => mail.subject.includes(withoutToken.name))).toHaveLength(0);
                expect((await server.db.models['api_token'].getById(withoutToken.id)).expiryWarnedDays).toBeNull();
                expect(sent.filter((mail) => mail.subject.includes(withToken.name))).toHaveLength(1);
                expect(sent.find((mail) => mail.subject.includes(withToken.name)).to).toBe(withKeys.user.email);
            } finally {
                server.sendMail = originalSendMail;
                server.mailer = originalMailer;
            }
        });

        test('with API keys switched off nobody may use them: a user whose role holds the right, or an admin', async () => {
            const normal = await userWithRoles([keysRole]);
            const adminCookieNow = (await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PWD)).cookie;
            const keys = [
                {cookie: normal.cookie, key: await mint(normal.cookie, {rights: [DOCUMENTS_VIEW]})},
                {cookie: adminCookieNow, key: await mint(adminCookieNow, {rights: [DOCUMENTS_VIEW]})},
            ];
            const expiring = await insertToken(normal.user.id, new Date(Date.now() + 6 * DAY_MS));
            // What the dashboard reads to show the API keys page and its menu entry.
            const settingFor = async (owner) => {
                const socket = await getSocketClient(server, PORT, owner.user.email, owner.password);
                try {
                    const settings = new Promise((resolve) => socket.once('appSettings', resolve));
                    socket.emit('appInit', {});
                    return (await Promise.race([settings, new Promise((resolve, reject) => setTimeout(() => reject(new Error('no appSettings')), 5000))]))[ENABLED];
                } finally {
                    socket.disconnect();
                }
            };
            for (const {key} of keys) {
                await expectBearer(key.secret, 200, undefined);
            }

            await server.db.models['setting'].set(ENABLED, 'false');
            try {
                for (const {cookie, key} of keys) {
                    await expectBearer(key.secret, 403, 'errors.rest.apiTokensDisabled');
                    await expectCookie(cookie, 403, 'errors.rest.apiTokensDisabled');
                    const created = await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
                        .send({name: 'while off', rights: [DOCUMENTS_VIEW]});
                    expect(created.statusCode).toBe(403);
                    expect(created.body.message).toBe('errors.rest.apiTokensDisabled');
                }
                expect(await settingFor(normal)).toBe('false');
                const originalMailer = server.mailer;
                server.mailer = server.mailer || {};
                try {
                    expect(await apiTokenExpiry.runOnce(server, new Date())).toEqual({skipped: 'disabled'});
                } finally {
                    server.mailer = originalMailer;
                }
                expect((await server.db.models['api_token'].getById(expiring.id)).expiryWarnedDays).toBeNull();
            } finally {
                await server.db.models['setting'].set(ENABLED, 'true');
            }

            // Back on: the same keys work again.
            for (const {cookie, key} of keys) {
                await expectBearer(key.secret, 200, undefined);
                await expectCookie(cookie, 200, undefined);
            }
            expect(await settingFor(normal)).toBe('true');
            for (const {cookie, key} of keys) {
                await request(server.http).delete('/auth/api-tokens/' + key.token.id).set('Cookie', cookie);
            }
            await server.db.models['api_token'].deleteById(expiring.id);
        });
    });
});
