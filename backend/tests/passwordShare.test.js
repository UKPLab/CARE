const { decodeToken, generateToken } = require("../webserver/auth/utils.js");
const {
    formatExpiryDate,
    formatLinkValidity,
    isValidSetupLinkHours,
    resolveLinkExpiry,
    sendPasswordLinkMail,
} = require("../webserver/utils/passwordShare.js");
const UserSocket = require("../webserver/sockets/user.js");

/**
 * Minimal server stand-in: no DB, no mailer transport, setting lookups return no template.
 *
 * @param {Object[]} [users] Rows returned by user.getAllByKeyValues
 */
function createServer(users = []) {
    const calls = [];
    return {
        calls,
        mailer: {},
        logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
        db: {
            models: {
                user: {
                    updateById: jest.fn(async (id, data) => calls.push(["updateById", id, data])),
                    getAllByKeyValues: jest.fn(async (key, ids) => users.filter((u) => ids.includes(u.id))),
                    getById: jest.fn(async (id) => users.find((u) => u.id === id) || null),
                },
                setting: {
                    get: jest.fn(async (key) => (key === "system.baseUrl" ? "care.test" : "")),
                },
            },
        },
        sendMail: jest.fn(async (to, subject, body) => calls.push(["sendMail", to, subject, body])),
        rpcs: {
            MoodleRPC: {
                publishAssignmentTextFeedback: jest.fn(async (data) => calls.push(["moodle", data])),
            },
        },
    };
}

/**
 * Run UserSocket.sendPasswordMail against a fake socket instance.
 */
function createSocket(server, { admin = true } = {}) {
    return {
        server,
        models: server.db.models,
        logger: server.logger,
        socket: { emit: jest.fn() },
        isAdmin: jest.fn(async () => admin),
        getLinkUser: UserSocket.prototype.getLinkUser,
    };
}

const sendPasswordMail = (ctx, data) => UserSocket.prototype.sendPasswordMail.call(ctx, data, {});
const shareLoginMoodle = (ctx, data) => UserSocket.prototype.shareLoginMoodle.call(ctx, data, {});
const createPasswordLink = (ctx, data) => UserSocket.prototype.createPasswordLink.call(ctx, data, {});
const sendPasswordLink = (ctx, data) => UserSocket.prototype.sendPasswordLink.call(ctx, data, {});

describe("passwordShare helpers", () => {
    test("accepts whole hours from 1 hour to 180 days only", () => {
        expect(isValidSetupLinkHours(1)).toBe(true);
        expect(isValidSetupLinkHours(48)).toBe(true);
        expect(isValidSetupLinkHours(14 * 24)).toBe(true);
        expect(isValidSetupLinkHours(180 * 24)).toBe(true);
        expect(isValidSetupLinkHours(0)).toBe(false);
        expect(isValidSetupLinkHours(180 * 24 + 1)).toBe(false);
        expect(isValidSetupLinkHours(1.5)).toBe(false);
        expect(isValidSetupLinkHours("24")).toBe(false);
        expect(isValidSetupLinkHours(undefined)).toBe(false);
    });

    test("formats preset durations like the preset buttons", () => {
        expect(formatLinkValidity(1)).toBe("1 hour");
        expect(formatLinkValidity(22)).toBe("22 hours");
        expect(formatLinkValidity(24)).toBe("1 day");
        expect(formatLinkValidity(48)).toBe("2 days");
        expect(formatLinkValidity(14 * 24)).toBe("14 days");
        expect(formatLinkValidity(180 * 24)).toBe("6 months");
    });

    test("formats the expiry as yyyy/mm/dd HH:mm in server time with the zone name", () => {
        const time = new Date(2026, 11, 3, 14, 5).getTime();
        expect(formatExpiryDate(time)).toMatch(/^2026\/12\/03 14:05 \(.+\)$/);
    });

    test("a preset reads as a duration", () => {
        const now = new Date(2026, 11, 1, 10, 0).getTime();
        expect(resolveLinkExpiry({ expiryHours: 48 }, now)).toEqual({ hours: 48, validity: "for 2 days" });
        expect(resolveLinkExpiry({ expiryHours: 0 }, now)).toBeNull();
        expect(resolveLinkExpiry({}, now)).toBeNull();
    });

    test("resolves an exact expiry date, which wins over a preset", () => {
        const now = new Date(2026, 11, 1, 10, 0).getTime();
        const expiresAt = new Date(2026, 11, 24, 18, 30).toISOString();
        const expiry = resolveLinkExpiry({ expiresAt, expiryHours: 1 }, now);
        expect(expiry.hours).toBeCloseTo(23 * 24 + 8.5);
        expect(expiry.validity).toMatch(/^until 2026\/12\/24 18:30 \(.+\)$/);
    });

    test("rejects exact dates in the past, under 1 hour away, over 180 days away, or unreadable", () => {
        const now = new Date(2026, 11, 1, 10, 0).getTime();
        const at = (ms) => new Date(now + ms).toISOString();
        expect(resolveLinkExpiry({ expiresAt: at(-3600000) }, now)).toBeNull();
        expect(resolveLinkExpiry({ expiresAt: at(30 * 60000) }, now)).toBeNull();
        expect(resolveLinkExpiry({ expiresAt: at(3600000) }, now)).not.toBeNull();
        expect(resolveLinkExpiry({ expiresAt: at(180 * 24 * 3600000) }, now)).not.toBeNull();
        expect(resolveLinkExpiry({ expiresAt: at(180 * 24 * 3600000 + 60000) }, now)).toBeNull();
        expect(resolveLinkExpiry({ expiresAt: "not a date" }, now)).toBeNull();
    });

    test("stores the token before sending a mail that links to it", async () => {
        const server = createServer();
        const user = { id: 7, email: "student@example.com", userName: "student" };

        await sendPasswordLinkMail(server, user, {
            expiryHours: 72,
            settingKey: "email.template.accountSetup",
            fallbackKey: "accountSetup",
            context: { validity: "for 3 days" },
        });

        expect(server.calls.map((c) => c[0])).toEqual(["updateById", "sendMail"]);
        const [, id, stored] = server.calls[0];
        expect(id).toBe(7);
        expect(stored.lastPasswordResetEmailSent).toBeInstanceOf(Date);

        const decoded = decodeToken(stored.resetToken);
        expect(decoded.isValid).toBe(true);
        expect(decoded.expired).toBe(false);
        const hoursLeft = (decoded.expiryTime - Date.now()) / 3600000;
        expect(hoursLeft).toBeGreaterThan(71.9);
        expect(hoursLeft).toBeLessThanOrEqual(72);

        const [, to, subject, body] = server.calls[1];
        expect(to).toBe("student@example.com");
        expect(subject).toBe("CARE - Set up your password");
        expect(body).toContain(`http://care.test/reset-password?token=${stored.resetToken}`);
        expect(body).toContain("Hello student,");
        expect(body).toContain("This link is valid for 3 days.");
        expect(body).not.toMatch(/\{\{\w+\}\}/);
    });

    test("a second mail replaces the token", async () => {
        const server = createServer();
        const user = { id: 7, email: "student@example.com", userName: "student" };
        const opts = { expiryHours: 1, settingKey: "email.template.accountSetup", fallbackKey: "accountSetup" };

        await sendPasswordLinkMail(server, user, opts);
        await sendPasswordLinkMail(server, user, opts);

        const tokens = server.calls.filter((c) => c[0] === "updateById").map((c) => c[2].resetToken);
        expect(tokens).toHaveLength(2);
        expect(tokens[0]).not.toBe(tokens[1]);
    });

    test("password reset mail still uses its own template and expiry", async () => {
        const server = createServer();
        await sendPasswordLinkMail(server, { id: 1, email: "a@example.com", userName: "a" }, {
            expiryHours: 1, settingKey: "email.template.passwordReset", fallbackKey: "passwordReset",
        });
        const body = server.calls[1][3];
        expect(server.calls[1][2]).toBe("CARE - Password Reset Request");
        expect(body).toContain("expire in 1 hours");
    });
});

describe("UserSocket.sendPasswordMail", () => {
    const users = [
        { id: 1, email: "one@example.com", userName: "one", initialPassword: "pw-one" },
        { id: 2, email: null, userName: "two", initialPassword: "pw-two" },
        { id: 3, email: "three@example.com", userName: "three", initialPassword: null },
    ];

    test("rejects non-admins without touching any user", async () => {
        const server = createServer(users);
        const ctx = createSocket(server, { admin: false });
        await expect(sendPasswordMail(ctx, { userIds: [1], mode: "link", expiryHours: 48 }))
            .rejects.toMatchObject({ message: "errors.users.adminAccessRequired" });
        expect(server.calls).toHaveLength(0);
    });

    test.each([
        [{ userIds: [], mode: "link", expiryHours: 48 }, "errors.users.invalidUserSelection"],
        [{ userIds: ["1"], mode: "link", expiryHours: 48 }, "errors.users.invalidUserSelection"],
        [{ mode: "link", expiryHours: 48 }, "errors.users.invalidUserSelection"],
        [{ userIds: [1], expiryHours: 48 }, "errors.users.invalidShareMode"],
        [{ userIds: [1], mode: "link", expiryHours: 0 }, "errors.users.invalidLinkValidity"],
        [{ userIds: [1], mode: "link", expiryHours: 181 * 24 }, "errors.users.invalidLinkValidity"],
        [{ userIds: [1], mode: "link" }, "errors.users.invalidLinkValidity"],
    ])("rejects invalid input %j", async (data, key) => {
        const server = createServer(users);
        await expect(sendPasswordMail(createSocket(server), data)).rejects.toMatchObject({ message: key });
        expect(server.calls).toHaveLength(0);
    });

    test("refuses when no mail service is configured", async () => {
        const server = createServer(users);
        server.mailer = null;
        await expect(sendPasswordMail(createSocket(server), { userIds: [1], mode: "link", expiryHours: 48 }))
            .rejects.toMatchObject({ message: "errors.users.mailServiceDisabled" });
        expect(server.calls).toHaveLength(0);
    });

    test("sends to valid users and reports the rest without stopping", async () => {
        const server = createServer(users);
        server.sendMail.mockImplementation(async (to) => {
            if (to === "three@example.com") {
                throw new Error("SMTP down");
            }
        });
        const ctx = createSocket(server);

        const result = await sendPasswordMail(ctx, { userIds: [1, 2, 3, 99, 1], mode: "link", expiryHours: 48, progressId: "p" });

        expect(result.sent).toEqual([1]);
        expect(result.failed).toEqual([
            { userId: 2, message: "errors.users.userHasNoEmail" },
            { userId: 3, message: "errors.users.failedToSendPasswordMail" },
            { userId: 99, message: "errors.users.userNotFound" },
        ]);
        expect(ctx.socket.emit).toHaveBeenCalledTimes(4);
        expect(ctx.socket.emit).toHaveBeenLastCalledWith("progressUpdate", { id: "p", current: 4, total: 4 });
    });
    test("password mode emails the stored initial password, no token", async () => {
        const server = createServer(users);
        const result = await sendPasswordMail(createSocket(server), { userIds: [1, 2, 3], mode: "password" });

        expect(result.sent).toEqual([1]);
        expect(result.failed).toEqual([
            { userId: 2, message: "errors.users.userHasNoEmail" },
            { userId: 3, message: "errors.users.userHasNoInitialPassword" },
        ]);
        expect(server.calls.map((c) => c[0])).toEqual(["sendMail"]);
        const [, to, subject, body] = server.calls[0];
        expect(to).toBe("one@example.com");
        expect(subject).toBe("CARE - Your login details");
        expect(body).toContain("Username: one");
        expect(body).toContain("Password: pw-one");
        expect(body).toContain("http://care.test/login");
        expect(body).not.toMatch(/\{\{\w+\}\}/);
    });
});


describe("UserSocket.shareLoginMoodle", () => {
    const moodleOptions = { courseID: 1, assignmentID: 2, apiKey: "k", apiUrl: "https://moodle.test" };
    const users = [
        { id: 1, extId: "101", userName: "one", initialPassword: "pw-one" },
        { id: 2, extId: null, userName: "two", initialPassword: "pw-two" },
        { id: 3, extId: "103", userName: "three", initialPassword: null },
    ];

    test("rejects non-admins without touching anything", async () => {
        const server = createServer(users);
        await expect(shareLoginMoodle(createSocket(server, { admin: false }), { userIds: [1], mode: "password", options: moodleOptions }))
            .rejects.toMatchObject({ message: "errors.users.adminAccessRequired" });
        expect(server.calls).toHaveLength(0);
    });

    test.each([
        [{ userIds: [], mode: "password" }, "errors.users.invalidUserSelection"],
        [{ userIds: [1], mode: "plaintext" }, "errors.users.invalidShareMode"],
        [{ userIds: [1], mode: "link" }, "errors.users.invalidLinkValidity"],
        [{ userIds: [1], mode: "link", expiryHours: 181 * 24 }, "errors.users.invalidLinkValidity"],
    ])("rejects invalid input %j", async (data, key) => {
        const server = createServer(users);
        await expect(shareLoginMoodle(createSocket(server), { ...data, options: moodleOptions }))
            .rejects.toMatchObject({ message: key });
        expect(server.calls).toHaveLength(0);
    });

    test("password mode posts stored initial passwords and reports the rest", async () => {
        const server = createServer(users);
        const result = await shareLoginMoodle(createSocket(server), { userIds: [1, 2, 3, 99], mode: "password", options: moodleOptions });

        expect(result.sent).toEqual([1]);
        expect(result.failed).toEqual([
            { userId: 2, message: "errors.users.userHasNoExternalId" },
            { userId: 3, message: "errors.users.userHasNoInitialPassword" },
            { userId: 99, message: "errors.users.userNotFound" },
        ]);
        expect(server.calls).toEqual([["moodle", {
            options: moodleOptions,
            feedback: [{ extId: "101", text: "Username: one\nPassword: pw-one" }],
        }]]);
    });

    test("link mode stores a new token per user and posts the link, no password", async () => {
        const server = createServer(users);
        const result = await shareLoginMoodle(createSocket(server), { userIds: [1, 3], mode: "link", expiryHours: 48, options: moodleOptions });

        expect(result).toEqual({ sent: [1, 3], failed: [] });
        const tokens = server.calls.filter((c) => c[0] === "updateById").map((c) => c[2].resetToken);
        expect(tokens).toHaveLength(2);
        const [, data] = server.calls.find((c) => c[0] === "moodle");
        expect(data.feedback.map((f) => f.extId)).toEqual(["101", "103"]);
        expect(data.feedback[0].text).toContain(`http://care.test/reset-password?token=${tokens[0]}`);
        expect(data.feedback[0].text).toContain("\nThis link is valid for 2 days.");
        expect(data.feedback[0].text).not.toContain("pw-one");
        expect(decodeToken(tokens[0]).isValid).toBe(true);
    });

    test("does not call Moodle when nobody can be posted", async () => {
        const server = createServer(users);
        const result = await shareLoginMoodle(createSocket(server), { userIds: [2], mode: "password", options: moodleOptions });
        expect(result.sent).toEqual([]);
        expect(server.calls).toHaveLength(0);
    });
});

describe("exact expiry dates in the socket events", () => {
    const users = [{ id: 1, email: "one@example.com", userName: "one", extId: "101" }];

    test("email accepts expiresAt and the token expires then", async () => {
        const server = createServer(users);
        const expiresAt = new Date(Date.now() + 5 * 24 * 3600000).toISOString();
        const result = await sendPasswordMail(createSocket(server), { userIds: [1], mode: "link", expiresAt });
        expect(result.sent).toEqual([1]);
        const token = server.calls.find((c) => c[0] === "updateById")[2].resetToken;
        expect(Math.abs(decodeToken(token).expiryTime - new Date(expiresAt).getTime())).toBeLessThan(5000);
    });

    test.each(["userSendPasswordMail", "userShareLoginMoodle"])("%s rejects an expiry date in the past", async (event) => {
        const server = createServer(users);
        const handler = event === "userSendPasswordMail" ? sendPasswordMail : shareLoginMoodle;
        const expiresAt = new Date(Date.now() - 3600000).toISOString();
        await expect(handler(createSocket(server), { userIds: [1], mode: "link", expiresAt, options: {} }))
            .rejects.toMatchObject({ message: "errors.users.invalidLinkValidity" });
        expect(server.calls).toHaveLength(0);
    });
});

describe("UserSocket.createPasswordLink", () => {
    const users = [{ id: 1, email: "one@example.com", userName: "one" }];

    test("returns a working link for the admin to copy or send, no mail", async () => {
        const server = createServer(users);
        const result = await createPasswordLink(createSocket(server), { userId: 1, expiryHours: 48 });

        const token = server.calls.find((c) => c[0] === "updateById")[2].resetToken;
        expect(result).toEqual({ link: `http://care.test/reset-password?token=${token}`, validity: "for 2 days" });
        expect(decodeToken(token).isValid).toBe(true);
        expect(server.sendMail).not.toHaveBeenCalled();
    });

    test.each([
        [{ admin: false }, { userId: 1, expiryHours: 48 }, "errors.users.adminAccessRequired"],
        [{}, { userId: 1 }, "errors.users.invalidLinkValidity"],
        [{}, { userId: 99, expiryHours: 48 }, "errors.users.userNotFound"],
    ])("rejects %j %j", async (socketOpts, data, key) => {
        const server = createServer(users);
        await expect(createPasswordLink(createSocket(server, socketOpts), data)).rejects.toMatchObject({ message: key });
        expect(server.calls).toHaveLength(0);
    });
});

describe("UserSocket.sendPasswordLink", () => {
    const linkFor = (hours) => ({ id: 1, email: "one@example.com", userName: "one", resetToken: generateToken(hours) });

    test("emails the link already created, without replacing it", async () => {
        const user = linkFor(24);
        const server = createServer([user]);
        const result = await sendPasswordLink(createSocket(server), { userId: 1 });

        const validity = `until ${formatExpiryDate(decodeToken(user.resetToken).expiryTime)}`;
        expect(result).toEqual({ validity });
        expect(server.calls.filter((c) => c[0] === "updateById")).toHaveLength(0);
        const [, to, subject, body] = server.calls.find((c) => c[0] === "sendMail");
        expect(to).toBe("one@example.com");
        expect(subject).toBe("CARE - Set a new password");
        expect(body).toContain(`http://care.test/reset-password?token=${user.resetToken}`);
        expect(body).toContain(`This link is valid ${validity}.`);
        expect(body).not.toMatch(/\{\{\w+\}\}/);
    });

    test.each([
        [{ admin: false }, linkFor(24), "errors.users.adminAccessRequired"],
        [{}, { ...linkFor(24), id: 2 }, "errors.users.userNotFound"],
        [{}, { ...linkFor(24), email: null }, "errors.users.userHasNoEmail"],
        [{}, { ...linkFor(24), resetToken: null }, "errors.users.passwordLinkExpired"],
        [{}, linkFor(-1), "errors.users.passwordLinkExpired"],
    ])("rejects %j %j", async (socketOpts, user, key) => {
        const server = createServer([user]);
        await expect(sendPasswordLink(createSocket(server, socketOpts), { userId: 1 })).rejects.toMatchObject({ message: key });
        expect(server.calls).toHaveLength(0);
    });

    test("refuses without a mail service", async () => {
        const server = createServer([linkFor(24)]);
        server.mailer = null;
        await expect(sendPasswordLink(createSocket(server), { userId: 1 }))
            .rejects.toMatchObject({ message: "errors.users.mailServiceDisabled" });
        expect(server.calls).toHaveLength(0);
    });
});
