// sequelize and uuid are ESM-only under jest; the handlers only need the class shape and injected models.
jest.mock("../../webserver/Socket.js", () => class Socket {});
jest.mock("sequelize", () => ({Op: {}}));
jest.mock("uuid", () => ({v4: () => "00000000-0000-4000-8000-000000000000"}));

const UserSocket = require("../../webserver/sockets/user.js");

const ADMINS_ROOM = "admins";
const MONITOR_ROOM = "room:monitor:users";

const ACTING_ADMIN = 1;
const REMOVED_ADMIN = 2;
const OTHER_USER = 3;

/**
 * Fake transaction that runs its afterCommit hooks in order on commit, like Sequelize.
 * @returns {{afterCommit: jest.Mock, commit: jest.Mock, rollback: jest.Mock}}
 */
function createTransaction() {
    const hooks = [];
    return {
        afterCommit: jest.fn((hook) => hooks.push(hook)),
        commit: jest.fn(async () => {
            for (const hook of hooks) {
                await hook();
            }
        }),
        rollback: jest.fn(async () => {}),
    };
}

/**
 * Builds the acting admin's UserSocket and one open tab per entry of `tabs`.
 * @param {Object<string, number>} tabs User id by socket id
 * @param {number[]} adminIds Users that are admin at the start
 * @returns {{userSocket: Object, apps: Object, admins: Set<number>, models: Object, transactions: Object[]}}
 *   `admins` is what the sockets read as the current roles; tests change it where the cache clearing would.
 */
function createServer(tabs, adminIds) {
    const admins = new Set(adminIds);
    const apps = {};
    for (const [socketId, userId] of Object.entries(tabs)) {
        const rooms = new Set(admins.has(userId) ? [ADMINS_ROOM, MONITOR_ROOM] : []);
        apps[socketId] = {
            userId,
            rooms,
            socket: {join: jest.fn((room) => rooms.add(room)), leave: jest.fn((room) => rooms.delete(room))},
            isAdmin: jest.fn(async () => admins.has(userId)),
            sendUser: jest.fn(async () => {}),
        };
    }
    const transactions = [];
    const models = {
        user: {
            updateUserDetails: jest.fn(async () => {}),
            touchRolesUpdatedAt: jest.fn(async () => {}),
            getUserIdByEmail: jest.fn(),
            updateById: jest.fn(),
            getAll: jest.fn(async () => []),
        },
        user_role: {findAll: jest.fn(async () => [{name: "user"}])},
        user_role_matching: {findAll: jest.fn(async () => [])},
        role_right_matching: {bulkCreate: jest.fn(async () => {})},
    };
    const userSocket = Object.assign(Object.create(UserSocket.prototype), {
        userId: ACTING_ADMIN,
        models,
        isAdmin: jest.fn(async () => true),
        broadcastTable: jest.fn(async () => {}),
        logger: {warn: jest.fn(), error: jest.fn()},
        socket: {emit: jest.fn()},
        io: {sockets: {sockets: new Map(Object.keys(tabs).map((socketId) => [socketId, {}]))}},
        server: {
            availSockets: Object.fromEntries(Object.entries(apps).map(([socketId, app]) => [socketId, {AppSocket: app}])),
            db: {
                sequelize: {
                    transaction: async () => {
                        transactions.push(createTransaction());
                        return transactions[transactions.length - 1];
                    },
                },
            },
        },
    });
    return {userSocket, apps, admins, models, transactions};
}

const TABS = {own: ACTING_ADMIN, tabA: REMOVED_ADMIN, tabB: REMOVED_ADMIN, other: OTHER_USER};
const details = {userId: REMOVED_ADMIN, userData: {roles: ["user"]}};

describe("Changing a user's roles in the details dialog", () => {
    test("refreshes all open tabs of that user, only after commit and after the model's own hooks", async () => {
        const {userSocket, apps, admins, models} = createServer(TABS, [ACTING_ADMIN, REMOVED_ADMIN]);
        const transaction = createTransaction();
        // The new roles become readable in the model's afterCommit (it clears the user cache there)
        models.user.updateUserDetails.mockImplementation(async (_data, options) => {
            options.transaction.afterCommit(() => admins.delete(REMOVED_ADMIN));
        });

        await userSocket.updateUserDetails(details, {transaction});

        expect(apps.tabA.sendUser).not.toHaveBeenCalled();
        expect(apps.tabA.rooms).toEqual(new Set([ADMINS_ROOM, MONITOR_ROOM]));

        await transaction.commit();

        for (const tab of [apps.tabA, apps.tabB]) {
            expect(tab.sendUser).toHaveBeenCalledTimes(1);
            expect(tab.rooms).toEqual(new Set());
        }
    });

    test("does not touch or query the sockets of other users", async () => {
        const {userSocket, apps} = createServer(TABS, [ACTING_ADMIN]);
        const transaction = createTransaction();

        await userSocket.updateUserDetails(details, {transaction});
        await transaction.commit();

        for (const tab of [apps.own, apps.other]) {
            expect(tab.isAdmin).not.toHaveBeenCalled();
            expect(tab.sendUser).not.toHaveBeenCalled();
            expect(tab.socket.leave).not.toHaveBeenCalled();
        }
        expect(apps.own.rooms).toEqual(new Set([ADMINS_ROOM, MONITOR_ROOM]));
    });

    test("a user who is still admin stays in both rooms", async () => {
        const {userSocket, apps} = createServer(TABS, [REMOVED_ADMIN]);
        const transaction = createTransaction();

        await userSocket.updateUserDetails(details, {transaction});
        await transaction.commit();

        expect(apps.tabA.sendUser).toHaveBeenCalledTimes(1);
        expect(apps.tabA.socket.leave).not.toHaveBeenCalled();
        expect(apps.tabA.rooms).toEqual(new Set([ADMINS_ROOM, MONITOR_ROOM]));
    });

    test("a new admin joins the admins room, but not the monitor room they did not subscribe to", async () => {
        const {userSocket, apps, admins} = createServer(TABS, []);
        const transaction = createTransaction();

        await userSocket.updateUserDetails(details, {transaction});
        admins.add(REMOVED_ADMIN);
        await transaction.commit();

        expect(apps.tabA.rooms).toEqual(new Set([ADMINS_ROOM]));
    });

    test("a failed update registers no refresh", async () => {
        const {userSocket, models} = createServer(TABS, [REMOVED_ADMIN]);
        models.user.updateUserDetails.mockRejectedValueOnce(new Error("db down"));
        const transaction = createTransaction();

        await expect(userSocket.updateUserDetails(details, {transaction})).rejects.toThrow("db down");

        expect(transaction.afterCommit).not.toHaveBeenCalled();
    });

    test("one failing tab breaks neither the other tabs nor the commit", async () => {
        const {userSocket, apps} = createServer({...TABS, gone: REMOVED_ADMIN}, []);
        apps.tabA.isAdmin.mockRejectedValueOnce(new Error("query failed"));
        // A live socket whose handlers are not there (yet)
        delete userSocket.server.availSockets.gone;
        const transaction = createTransaction();

        await userSocket.updateUserDetails(details, {transaction});
        await expect(transaction.commit()).resolves.toBeUndefined();

        expect(apps.tabB.sendUser).toHaveBeenCalledTimes(1);
        expect(userSocket.logger.warn).toHaveBeenCalledTimes(1);
    });
});

test("changing the rights of a role still refreshes its members after commit", async () => {
    const {userSocket, apps, models} = createServer(TABS, [ACTING_ADMIN]);
    models.user_role_matching.findAll.mockResolvedValue([{userId: REMOVED_ADMIN}, {userId: OTHER_USER}]);
    const transaction = createTransaction();

    await userSocket.assignRoleRights({roleId: 5, newRights: ["some.right"]}, {transaction});
    expect(apps.tabA.sendUser).not.toHaveBeenCalled();
    await transaction.commit();

    for (const tab of [apps.tabA, apps.tabB, apps.other]) {
        expect(tab.sendUser).toHaveBeenCalledTimes(1);
    }
    expect(apps.own.sendUser).not.toHaveBeenCalled();
});

test("a re-import refreshes only the users that were saved, once all of them are committed", async () => {
    const {userSocket, apps, admins, models, transactions} = createServer(TABS, [ACTING_ADMIN, REMOVED_ADMIN, OTHER_USER]);
    models.user.getUserIdByEmail.mockImplementation(async (email) => (
        {"removed@x": REMOVED_ADMIN, "own@x": ACTING_ADMIN}[email] || OTHER_USER
    ));
    models.user.updateById.mockImplementation(async (id, _data, {transaction}) => {
        if (id === OTHER_USER) {
            throw new Error("update failed");
        }
        transaction.afterCommit(() => admins.delete(id));
        return {id};
    });
    apps.tabA.sendUser.mockImplementation(async () => {
        expect(transactions).toHaveLength(3);
        expect(transactions[0].commit).toHaveBeenCalled();
        expect(transactions[1].rollback).toHaveBeenCalled();
    });

    const result = await userSocket.bulkCreateUsers({
        users: [
            {email: "removed@x", extId: 1, roles: "user", exists: true},
            {email: "other@x", extId: 2, roles: "user", exists: true},
            {email: "own@x", extId: 3, roles: "user", exists: true},
        ],
        roleMap: {user: "user"},
    });

    expect(result.createdUsers.map((user) => user.id)).toEqual([REMOVED_ADMIN, ACTING_ADMIN]);
    expect(apps.tabA.sendUser).toHaveBeenCalledTimes(1);
    expect(apps.tabA.rooms).toEqual(new Set());
    // The importing admin still has to see the result
    expect(apps.own.sendUser).not.toHaveBeenCalled();
    expect(userSocket.logger.warn).not.toHaveBeenCalled();
    expect(apps.other.sendUser).not.toHaveBeenCalled();
    expect(apps.other.rooms).toEqual(new Set([ADMINS_ROOM, MONITOR_ROOM]));
});
