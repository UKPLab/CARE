"use strict";

const passport = require("passport");
const { TOTP, Secret } = require("otpauth");
const { SECRET_COLUMNS } = require("../../utils/helper/sensitiveColumns.js");
const { genPwdHash, relevantFields } = require("../../webserver/auth/utils.js");
const { registerStrategies } = require("../../webserver/auth/strategies.js");
const { createSharedHelpers } = require("../../webserver/routes/auth/shared.js");
const { registerTwoFactorLoginFlowRoutes } = require("../../webserver/routes/auth/twoFactor/loginFlow.js");

const SALT = "00112233445566778899aabbccddeeff";
const TOTP_SECRET = new Secret({ size: 20 }).base32;

/**
 * Build a user row that has a value in every secret column.
 * @param {Object} [overrides]
 * @returns {Object}
 */
function userRow(overrides = {}) {
    return {
        ...Object.fromEntries(SECRET_COLUMNS.map((column) => [column, `secret-${column}`])),
        id: 7,
        userName: "alice",
        email: "alice@example.org",
        acceptStats: true,
        rolesUpdatedAt: null,
        twoFactorMethods: ["totp", "email"],
        ...overrides,
    };
}

/**
 * Build a server stub whose user model behaves like Sequelize: columns are only
 * enumerable on the result when the query asks for a raw row.
 * @param {Object} row
 * @returns {Object}
 */
function buildServer(row) {
    const routes = {};
    return {
        routes,
        app: {
            get: jest.fn(),
            post: (path, ...handlers) => { routes[path] = handlers.at(-1); },
        },
        authProviderStatus: {},
        logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
        db: {
            models: {
                setting: { get: jest.fn(async () => null) },
                user: {
                    find: jest.fn(async (name) => (name === row.userName ? { ...row } : null)),
                    findOne: jest.fn(async ({ raw }) => (raw
                        ? { ...row }
                        : Object.assign(Object.create(row), { dataValues: row, toJSON: () => ({ ...row }) }))),
                    update: jest.fn(async () => [1]),
                    registerUserLogin: jest.fn(async () => {}),
                },
            },
        },
    };
}

/**
 * Run a 2FA verify route and return what went to the browser and into the session.
 * @param {string} path
 * @param {Object} row
 * @param {Object} body
 * @param {string} method
 * @returns {Promise<{status: number, body: Object, sessionUser: Object}>}
 */
function verify(path, row, body, method) {
    const server = buildServer(row);
    registerTwoFactorLoginFlowRoutes(server, {
        shared: createSharedHelpers(server),
        twoFactor: { resendEmailOtp: jest.fn(), handleFailedTwoFactorAttempt: jest.fn() },
    });

    return new Promise((resolve, reject) => {
        let sessionUser;
        const req = {
            body,
            session: {
                twoFactorPending: { userId: row.id, method, loginMethod: "local" },
                save: (cb) => cb(),
            },
            logIn: (user, cb) => { sessionUser = user; cb(); },
        };
        const res = {
            status(code) { this.code = code; return this; },
            json(payload) {
                resolve({ status: this.code, body: JSON.parse(JSON.stringify(payload)), sessionUser });
            },
        };
        server.routes[path](req, res, reject);
    });
}

/**
 * Expect a finished login without any secret column, but with the origin login method.
 * @param {{status: number, body: Object, sessionUser: Object}} result
 */
function expectCleanLogin({ status, body, sessionUser }) {
    expect(status).toBe(200);
    for (const user of [body.user, sessionUser]) {
        expect(user).toMatchObject({ id: 7, userName: "alice", acceptStats: true, loginMethod: "local" });
        expect(Object.keys(user).filter((key) => SECRET_COLUMNS.includes(key))).toEqual([]);
    }
}

describe("relevantFields", () => {
    it("drops every secret column and keeps the rest", () => {
        expect(relevantFields(userRow())).toEqual({
            id: 7,
            userName: "alice",
            email: "alice@example.org",
            acceptStats: true,
            rolesUpdatedAt: null,
            twoFactorMethods: ["totp", "email"],
        });
    });
});

describe("local login", () => {
    const password = " pass word ";
    let server;

    beforeAll(async () => {
        server = buildServer(userRow({ salt: SALT, passwordHash: await genPwdHash(password, SALT) }));
        await registerStrategies(server);
    });

    afterAll(() => passport.unuse("local-login"));

    /**
     * Authenticate with the registered local strategy.
     * @param {string} username
     * @param {string} pwd
     * @returns {Promise<Object|false>}
     */
    const login = (username, pwd) => new Promise((resolve, reject) => {
        passport.authenticate("local-login", (err, user) => (err ? reject(err) : resolve(user)))(
            { body: { username, password: pwd } }, {}, reject
        );
    });

    it("ignores spaces around the username", async () => {
        const user = await login("  alice ", password);
        expect(server.db.models.user.find).toHaveBeenLastCalledWith("alice");
        expect(user).toMatchObject({ id: 7 });
    });

    it("does not trim the password", async () => {
        expect(await login("alice", password)).toMatchObject({ id: 7 });
        expect(await login("alice", password.trim())).toBe(false);
    });
});

describe("2FA verification", () => {
    it("TOTP: returns and stores no secret column", async () => {
        const token = new TOTP({ secret: TOTP_SECRET, digits: 6, period: 30 }).generate();
        expectCleanLogin(await verify(
            "/auth/2fa/totp/verify", userRow({ totpSecret: TOTP_SECRET }), { token }, "totp"
        ));
    });

    it("email: returns and stores no secret column", async () => {
        const row = userRow({ twoFactorOtp: "123456", twoFactorOtpExpiresAt: new Date(Date.now() + 60000) });
        expectCleanLogin(await verify("/auth/2fa/email/verify", row, { otp: "123456" }, "email"));
    });
});
