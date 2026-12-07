"use strict";

jest.mock("sequelize", () => ({
    Op: {
        in: Symbol("in"),
        or: Symbol("or"),
        and: Symbol("and"),
        not: Symbol("not"),
    },
}));

jest.mock("../../webserver/Socket.js", () => class Socket {});

const { QUEUE_STATUS } = require("../../utils/triggerQueueStatus.js");
const triggerQueueHelper = require("../../utils/helper/trigger/queue.js");
const TriggerSocket = require("../../webserver/sockets/trigger.js");
const migration = require("../../db/migrations/20261207140000-extend-trigger_queue-submissionId.js");

describe("trigger queue submissionId persistence", () => {
    it("populates submissionId from context in createQueueItem and keeps trigger owner as userId", async () => {
        const add = jest.fn(async (payload) => ({ id: 10, ...payload }));
        const server = { db: { models: { trigger_queue: { add } } } };
        const tx = { id: "tx-1" };

        await triggerQueueHelper.createQueueItem(
            server,
            { id: 3, userId: 1, configuration: { action: { templateId: 2 } }, action: { configuration: { handler: "email" } } },
            { submissionId: "42", userId: 99, assignmentId: 7 },
            { transaction: tx }
        );

        expect(add).toHaveBeenCalledWith(
            expect.objectContaining({
                triggerId: 3,
                submissionId: 42,
                userId: 1,
                status: QUEUE_STATUS.PENDING,
            }),
            { transaction: tx }
        );
    });

    it("stores null submissionId when context has no valid positive integer submissionId", async () => {
        const add = jest.fn(async (payload) => ({ id: 11, ...payload }));
        const server = { db: { models: { trigger_queue: { add } } } };

        await triggerQueueHelper.createQueueItem(
            server,
            { id: 3, userId: 1, configuration: {} },
            { submissionId: "not-a-number" }
        );
        await triggerQueueHelper.createQueueItem(
            server,
            { id: 3, userId: 1, configuration: {} },
            {}
        );

        expect(add).toHaveBeenNthCalledWith(1, expect.objectContaining({ submissionId: null }), { transaction: undefined });
        expect(add).toHaveBeenNthCalledWith(2, expect.objectContaining({ submissionId: null }), { transaction: undefined });
    });

    it("propagates submissionId in rerunQueueItem from column or event fallback", async () => {
        const add = jest.fn(async (payload) => ({ id: 20, ...payload }));
        const getById = jest.fn()
            .mockResolvedValueOnce({
                id: 5,
                triggerId: 3,
                submissionId: 55,
                userId: 1,
                status: QUEUE_STATUS.COMPLETED,
                configuration: { event: { submissionId: 55 }, action: {}, handler: "email" },
            })
            .mockResolvedValueOnce({
                id: 6,
                triggerId: 3,
                submissionId: null,
                userId: 1,
                status: QUEUE_STATUS.COMPLETED,
                configuration: { event: { submissionId: "66" }, action: {}, handler: "email" },
            });
        const triggerFindOne = jest.fn(async () => ({ id: 3, userId: 1, deleted: false }));
        const server = {
            db: {
                models: {
                    trigger_queue: { getById, add },
                    trigger: { findOne: triggerFindOne },
                    trigger_event: {},
                    trigger_action: {},
                },
            },
        };

        await triggerQueueHelper.rerunQueueItem(server, 5);
        await triggerQueueHelper.rerunQueueItem(server, 6);

        expect(add).toHaveBeenNthCalledWith(1, expect.objectContaining({ submissionId: 55, userId: 1 }), { transaction: undefined });
        expect(add).toHaveBeenNthCalledWith(2, expect.objectContaining({ submissionId: 66, userId: 1 }), { transaction: undefined });
    });
});

describe("TriggerQueue model association and getAll submission join", () => {
    function buildTriggerQueueModel(findAllImpl) {
        jest.resetModules();
        jest.doMock("../../db/MetaModel.js", () => {
            return class MockMetaModel {
                static init(_attrs, opts) {
                    this.sequelize = opts.sequelize;
                }
                static belongsTo = jest.fn();
                static async getAll(options = {}) {
                    return await findAllImpl(options);
                }
            };
        });
        jest.doMock("../../utils/helper/trigger/adminWrite.js", () => ({
            assertTriggerAdminWrite: jest.fn(),
        }));

        const defineTriggerQueue = require("../../db/models/trigger_queue.js");
        const sequelize = { models: { submission: { name: "submission" } } };
        const DataTypes = {
            INTEGER: "INTEGER",
            JSONB: "JSONB",
            TEXT: "TEXT",
            BOOLEAN: "BOOLEAN",
            DATE: "DATE",
        };
        return defineTriggerQueue(sequelize, DataTypes);
    }

    afterEach(() => {
        jest.dontMock("../../db/MetaModel.js");
        jest.dontMock("../../utils/helper/trigger/adminWrite.js");
    });

    it("associates TriggerQueue with submission via submissionId", () => {
        const TriggerQueue = buildTriggerQueueModel(jest.fn(async () => []));
        const models = { trigger: {}, user: {}, submission: {} };

        TriggerQueue.associate(models);

        expect(TriggerQueue.belongsTo).toHaveBeenCalledWith(models.submission, {
            foreignKey: "submissionId",
            as: "submission",
        });
    });

    it("left-joins submission without a deleted filter in getAll and flattens submitter/assignment IDs", async () => {
        const findAll = jest.fn(async () => [
            {
                id: 1,
                triggerId: 2,
                submissionId: 101,
                userId: 1,
                "submission.userId": 42,
                "submission.assignmentId": 9,
            },
            {
                id: 2,
                triggerId: 2,
                submissionId: null,
                userId: 1,
                "submission.userId": null,
                "submission.assignmentId": null,
            },
        ]);
        const TriggerQueue = buildTriggerQueueModel(findAll);

        const rows = await TriggerQueue.getAll({
            where: { deleted: false },
            attributes: { exclude: ["deletedAt"] },
        });

        expect(findAll).toHaveBeenCalledWith(expect.objectContaining({
            nest: false,
            include: [
                expect.objectContaining({
                    as: "submission",
                    attributes: ["userId", "assignmentId"],
                    required: false,
                }),
            ],
        }));
        expect(findAll.mock.calls[0][0].include[0].where).toBeUndefined();
        expect(rows).toEqual([
            {
                id: 1,
                triggerId: 2,
                submissionId: 101,
                userId: 1,
                submissionUserId: 42,
                submissionAssignmentId: 9,
            },
            {
                id: 2,
                triggerId: 2,
                submissionId: null,
                userId: 1,
                submissionUserId: null,
                submissionAssignmentId: null,
            },
        ]);
    });

    it("skips submission join when attributes is an explicit column array", async () => {
        const findAll = jest.fn(async () => [{ id: 1 }]);
        const TriggerQueue = buildTriggerQueueModel(findAll);

        const rows = await TriggerQueue.getAll({ where: { id: 1, deleted: false }, attributes: ["id"] });

        expect(findAll).toHaveBeenCalledWith({ where: { id: 1, deleted: false }, attributes: ["id"] });
        expect(rows).toEqual([{ id: 1 }]);
    });
});

describe("TriggerSocket#getQueueDetails", () => {
    function createSocket({ isAdmin = true, queueItems = [], triggers = [], submissions = [], assignments = [], users = [] } = {}) {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => isAdmin);
        socket.models = {
            trigger_queue: {
                getById: jest.fn(async (id) => queueItems.find((row) => row.id === id) || null),
            },
            trigger: {
                getById: jest.fn(async (id, _opts, includeDeleted) =>
                    triggers.find((row) => row.id === id && (includeDeleted || !row.deleted)) || null
                ),
            },
            submission: {
                getById: jest.fn(async (id, _opts, includeDeleted) =>
                    submissions.find((row) => row.id === id && (includeDeleted || !row.deleted)) || null
                ),
            },
            assignment: {
                getById: jest.fn(async (id, _opts, includeDeleted) =>
                    assignments.find((row) => row.id === id && (includeDeleted || !row.deleted)) || null
                ),
            },
            user: {
                getById: jest.fn(async (id, _opts, includeDeleted) =>
                    users.find((row) => row.id === id && (includeDeleted || !row.deleted)) || null
                ),
            },
        };
        return socket;
    }

    it("rejects non-admin callers", async () => {
        const socket = createSocket({ isAdmin: false });
        await expect(socket.getQueueDetails({ id: 1 })).rejects.toMatchObject({
            key: "errors.triggers.logsViewNotAllowed",
        });
    });

    it("resolves soft-deleted submission, assignment, and allow-listed submitter fields", async () => {
        const socket = createSocket({
            queueItems: [{
                id: 7,
                triggerId: 3,
                submissionId: 101,
                userId: 1,
                status: QUEUE_STATUS.COMPLETED,
                configuration: { event: { eventType: "reuploaded" } },
            }],
            triggers: [{ id: 3, name: "Preprocess Essay", deleted: false }],
            submissions: [{
                id: 101,
                name: "draft-v1.pdf",
                assignmentId: 5,
                userId: 42,
                previousSubmissionId: 88,
                deleted: true,
                createdAt: "2026-12-07T10:00:00.000Z",
            }],
            assignments: [{ id: 5, name: "Essay 1", deleted: true }],
            users: [{
                id: 42,
                firstName: "Alice",
                lastName: "Smith",
                userName: "alice",
                email: "alice@example.org",
                passwordHash: "secret-hash",
                salt: "secret-salt",
                twoFactorSecret: "secret-2fa",
                deleted: false,
            }],
        });

        const result = await socket.getQueueDetails({ id: 7 });

        expect(socket.models.submission.getById).toHaveBeenCalledWith(101, {}, true);
        expect(socket.models.assignment.getById).toHaveBeenCalledWith(5, {}, true);
        expect(socket.models.user.getById).toHaveBeenCalledWith(42, {}, true);
        expect(result.submission).toEqual({
            id: 101,
            name: "draft-v1.pdf",
            assignmentId: 5,
            userId: 42,
            previousSubmissionId: 88,
            deleted: true,
            createdAt: "2026-12-07T10:00:00.000Z",
        });
        expect(result.assignment).toEqual({ id: 5, name: "Essay 1", deleted: true });
        expect(result.submitter).toEqual({
            id: 42,
            firstName: "Alice",
            lastName: "Smith",
            userName: "alice",
            email: "alice@example.org",
            deleted: false,
        });
        expect(result.submitter.passwordHash).toBeUndefined();
        expect(result.submitter.salt).toBeUndefined();
        expect(result.submitter.twoFactorSecret).toBeUndefined();
    });

    it("falls back to configuration.event IDs when submissionId column is null", async () => {
        const socket = createSocket({
            queueItems: [{
                id: 8,
                triggerId: 3,
                submissionId: null,
                userId: 1,
                status: QUEUE_STATUS.FAILED,
                configuration: { event: { submissionId: 202, assignmentId: 6, userId: 43 } },
            }],
            triggers: [{ id: 3, name: "Email Trigger", deleted: false }],
            submissions: [],
            assignments: [{ id: 6, name: "Lab 2", deleted: false }],
            users: [{ id: 43, firstName: "Bob", lastName: "Jones", userName: "bob", email: "bob@example.org", deleted: false }],
        });

        const result = await socket.getQueueDetails({ id: 8 });

        expect(result.submission).toBeNull();
        expect(result.assignment).toEqual({ id: 6, name: "Lab 2", deleted: false });
        expect(result.submitter).toEqual({
            id: 43,
            firstName: "Bob",
            lastName: "Jones",
            userName: "bob",
            email: "bob@example.org",
            deleted: false,
        });
    });
});

describe("trigger_queue submissionId migration", () => {
    it("adds nullable indexed FK column, backfills safely, and reverses in down", async () => {
        const tx = { id: "mig-tx" };
        const queryInterface = {
            sequelize: {
                transaction: jest.fn(async (cb) => await cb(tx)),
                query: jest.fn(async () => {}),
            },
            addColumn: jest.fn(async () => {}),
            addIndex: jest.fn(async () => {}),
            removeIndex: jest.fn(async () => {}),
            removeColumn: jest.fn(async () => {}),
        };
        const Sequelize = { INTEGER: "INTEGER" };

        await migration.up(queryInterface, Sequelize);

        expect(queryInterface.addColumn).toHaveBeenCalledWith(
            "trigger_queue",
            "submissionId",
            {
                type: "INTEGER",
                allowNull: true,
                references: { model: "submission", key: "id" },
                onDelete: "SET NULL",
                onUpdate: "CASCADE",
            },
            { transaction: tx }
        );
        expect(queryInterface.addIndex).toHaveBeenCalledWith("trigger_queue", ["submissionId"], { transaction: tx });
        expect(queryInterface.sequelize.query).toHaveBeenCalledWith(
            expect.stringMatching(/UPDATE\s+"trigger_queue"[\s\S]*FROM\s+"submission"[\s\S]*~\s*'\^\[0-9\]\+\$'/i),
            { transaction: tx }
        );

        await migration.down(queryInterface);

        expect(queryInterface.removeIndex).toHaveBeenCalledWith("trigger_queue", ["submissionId"], { transaction: tx });
        expect(queryInterface.removeColumn).toHaveBeenCalledWith("trigger_queue", "submissionId", { transaction: tx });
    });
});

describe("TriggerSocket#bulkQueueAction and TriggerManager#deleteQueueItem", () => {
    const TriggerManager = require("../../utils/helper/trigger/manager.js");

    it("rejects non-admin callers and unsupported bulk actions", async () => {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => false);
        await expect(socket.bulkQueueAction({ action: "cancel", ids: [1] })).rejects.toMatchObject({
            key: "errors.triggers.modifyNotAllowed",
        });

        socket.isAdmin = jest.fn(async () => true);
        await expect(socket.bulkQueueAction({ action: "unknown", ids: [1] })).rejects.toMatchObject({
            key: "errors.triggers.invalidBulkAction",
        });
    });

    it("deduplicates positive integer IDs and dispatches bulk actions through runBulkWithProgress", async () => {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => true);
        const cancelQueueItem = jest.fn(async () => {});
        const retryQueueItem = jest.fn(async () => {});
        const rerunQueueItem = jest.fn(async () => {});
        const deleteQueueItem = jest.fn(async () => {});
        socket.server = {
            triggers: { cancelQueueItem, retryQueueItem, rerunQueueItem, deleteQueueItem },
        };
        socket.runBulkWithProgress = jest.fn(async (ids, _progressId, fn) => {
            for (const id of ids) {
                await fn(id, { id: `tx-${id}` });
            }
            return ids.length;
        });

        const res = await socket.bulkQueueAction({
            action: "retry",
            ids: [5, "5", 7, -1, "abc"],
            progressId: "prog-1",
        });

        expect(res).toEqual({ count: 2, total: 2 });
        expect(socket.runBulkWithProgress).toHaveBeenCalledWith([5, 7], "prog-1", expect.any(Function));
        expect(retryQueueItem).toHaveBeenCalledWith(5, { transaction: { id: "tx-5" } });
        expect(retryQueueItem).toHaveBeenCalledWith(7, { transaction: { id: "tx-7" } });

        await socket.bulkQueueAction({ action: "delete", ids: [9], progressId: "prog-2" });
        expect(deleteQueueItem).toHaveBeenCalledWith(9, { transaction: { id: "tx-9" } });
    });

    it("soft-deletes via deleteById and aborts an active execution after commit", async () => {
        const deleteById = jest.fn(async () => ({ id: 4, deleted: true }));
        const getById = jest.fn(async () => ({ id: 4, status: QUEUE_STATUS.RUNNING }));
        const server = { db: { models: { trigger_queue: { getById, deleteById } } } };
        const manager = new TriggerManager(server);
        const abort = jest.fn();
        manager.executionControllers.set(4, { abort });

        let afterCommitFn = null;
        const tx = { afterCommit: (fn) => { afterCommitFn = fn; } };

        const result = await manager.deleteQueueItem(4, { transaction: tx });

        expect(deleteById).toHaveBeenCalledWith(4, { transaction: tx });
        expect(abort).not.toHaveBeenCalled();
        afterCommitFn();
        expect(abort).toHaveBeenCalledTimes(1);
        expect(result.deleted).toBe(true);
    });
});
