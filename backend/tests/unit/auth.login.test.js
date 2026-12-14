const express = require('express');
const request = require('supertest');
const {registerLoginRoutes} = require('../../webserver/routes/auth/login');
const {createSharedHelpers} = require('../../webserver/routes/auth/shared');

/**
 * Register the real auth routes with controllable guest and verification settings.
 * @param {Object} [options={}] Guest availability and account overrides.
 * @returns {Object} Server and login helpers.
 */
function fixture({enabled = 'true', guest = {id: 2, userName: 'guest', passwordHash: 'changed-hash', salt: 'private'}} = {}) {
    const server = {
        app: express(), logger: {error: jest.fn(), info: jest.fn(), debug: jest.fn()},
        db: {models: {
            setting: {get: jest.fn(async key => key === 'app.login.guest' ? enabled : 'false')},
            user: {findOne: jest.fn(async () => guest)},
        }},
    };
    server.app.use(express.json());
    const shared = {
        setPostLoginRedirectPath: jest.fn(),
        addLoginMethod: (user, method) => {user.loginMethod = method;},
        finalizeLogin: jest.fn(async (_req, res, user) => res.status(200).json({user})),
    };
    const twoFactor = {startTwoFactorLogin: jest.fn(async () => false)};
    registerLoginRoutes(server, {shared, twoFactor});
    return {server, shared, twoFactor};
}

test('guest login works with a changed password, ignores supplied identities, and omits secrets', async () => {
    const {server, shared, twoFactor} = fixture();
    const response = await request(server.app).post('/auth/login/guest')
        .send({username: 'admin', password: 'anything', redirectedFrom: '/document/example'});
    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({id: 2, userName: 'guest', loginMethod: 'local'});
    expect(server.db.models.user.findOne).toHaveBeenCalledWith({where: {userName: 'guest', deleted: false}, raw: true});
    expect(shared.setPostLoginRedirectPath).toHaveBeenCalledWith(expect.anything(), '/document/example');
    expect(twoFactor.startTwoFactorLogin).toHaveBeenCalledWith(expect.anything(), expect.anything(), 2, {mode: 'json', loginMethod: 'local'});
});

test('disabled guest login is rejected by the server before looking up an account', async () => {
    const {server, shared} = fixture({enabled: 'false'});
    expect((await request(server.app).post('/auth/login/guest').send({})).status).toBe(403);
    expect(server.db.models.user.findOne).not.toHaveBeenCalled();
    expect(shared.finalizeLogin).not.toHaveBeenCalled();
});

test('a missing guest account cannot create a session', async () => {
    const {server, shared} = fixture({guest: null});
    expect((await request(server.app).post('/auth/login/guest').send({})).status).toBe(401);
    expect(shared.finalizeLogin).not.toHaveBeenCalled();
});

test('guest login preserves the existing two-factor challenge', async () => {
    const {server, shared, twoFactor} = fixture();
    twoFactor.startTwoFactorLogin.mockImplementation(async (_req, res) => {
        res.json({requiresTwoFactor: true, method: 'totp'});
        return true;
    });
    const response = await request(server.app).post('/auth/login/guest').send({});
    expect(response.body.requiresTwoFactor).toBe(true);
    expect(shared.finalizeLogin).not.toHaveBeenCalled();
});

test('guest login preserves email verification when the administrator requires it', async () => {
    const {server, shared, twoFactor} = fixture();
    server.db.models.setting.get.mockResolvedValue('true');
    const response = await request(server.app).post('/auth/login/guest').send({});
    expect(response.status).toBe(401);
    expect(response.body.emailNotVerified).toBe(true);
    expect(twoFactor.startTwoFactorLogin).not.toHaveBeenCalled();
    expect(shared.finalizeLogin).not.toHaveBeenCalled();
});

test('guest login establishes and saves a real passport session without exposing its password hash', async () => {
    const passport = new (require('passport').Passport)();
    passport.serializeUser((user, done) => done(null, user));
    passport.deserializeUser((user, done) => done(null, user));
    const app = express();
    app.use(express.json());
    app.use(require('express-session')({secret: 'unit-test-session', resave: false, saveUninitialized: false}));
    app.use(passport.initialize());
    app.use(passport.session());
    const server = {
        app, logger: {error: jest.fn(), debug: jest.fn()},
        db: {models: {
            setting: {get: async key => key === 'app.register.emailVerification' ? 'false' : 'true'},
            user: {
                findOne: async () => ({id: 2, userName: 'guest', passwordHash: 'changed-hash', salt: 'private'}),
                registerUserLogin: jest.fn(),
                getUsersByRole: async () => [{id: 1}],
            },
        }},
    };
    registerLoginRoutes(server, {shared: createSharedHelpers(server), twoFactor: {startTwoFactorLogin: async () => false}});
    const agent = request.agent(app);
    const login = await agent.post('/auth/login/guest').send({});
    expect(login.status).toBe(200);
    expect(login.body.user).toEqual({id: 2, userName: 'guest', loginMethod: 'local'});
    expect((await agent.get('/auth/check')).body.user.id).toBe(2);
    expect((await agent.get('/auth/logout')).status).toBe(200);
    expect((await agent.get('/auth/check')).body.user).toBeNull();
    expect(server.db.models.user.registerUserLogin).toHaveBeenCalledWith(2);
});

test('logout responds only after session destruction succeeds', async () => {
    const handlers = {};
    registerLoginRoutes({app: {
        post() {}, get: (path, handler) => {handlers[path] = handler;},
    }}, {shared: {}, twoFactor: {}});
    let finishDestroy;
    const req = {logout: cb => cb(), session: {destroy: cb => {finishDestroy = cb;}}};
    const res = {clearCookie: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn()};
    const next = jest.fn();
    handlers['/auth/logout'](req, res, next);
    expect(res.status).not.toHaveBeenCalled();
    finishDestroy();
    expect(res.clearCookie).toHaveBeenCalledWith('connect.sid');
    expect(res.status).toHaveBeenCalledWith(200);

    const error = new Error('Session store unavailable');
    handlers['/auth/logout'](req, res, next);
    finishDestroy(error);
    expect(next).toHaveBeenCalledWith(error);
});
