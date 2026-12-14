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

const TriggerSocket = require("../../webserver/sockets/trigger.js");

describe("TriggerSocket#bulkQueueAction", () => {
    it("rejects non-admin callers and unsupported bulk actions", async () => {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => false);
        await expect(socket.bulkQueueAction({ action: "cancel", ids: [1] })).rejects.toMatchObject({
            key: "errors.triggers.modifyNotAllowed",
        });

        socket.isAdmin = jest.fn(async () => true);
        await expect(socket.bulkQueueAction({ action: "delete", ids: [1] })).rejects.toMatchObject({
            key: "errors.triggers.invalidBulkAction",
        });
    });

    it("deduplicates positive integer IDs and dispatches bulk actions through runBulkWithProgress", async () => {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => true);
        const cancelQueueItem = jest.fn(async () => {});
        const retryQueueItem = jest.fn(async () => {});
        const rerunQueueItem = jest.fn(async () => {});
        socket.server = {
            triggers: { cancelQueueItem, retryQueueItem, rerunQueueItem },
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
        expect(retryQueueItem).toHaveBeenCalledWith(5, { transaction: { id: "tx-5" }, ignoreMaxRetries: true });
        expect(retryQueueItem).toHaveBeenCalledWith(7, { transaction: { id: "tx-7" }, ignoreMaxRetries: true });

        await socket.bulkQueueAction({ action: "cancel", ids: [8], progressId: "prog-2" });
        expect(cancelQueueItem).toHaveBeenCalledWith(8, { transaction: { id: "tx-8" } });

        await socket.bulkQueueAction({ action: "rerun", ids: [9], progressId: "prog-3" });
        expect(rerunQueueItem).toHaveBeenCalledWith(9, { transaction: { id: "tx-9" } });
    });

    it("returns zero counts when no valid IDs are supplied", async () => {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => true);
        socket.runBulkWithProgress = jest.fn();

        const res = await socket.bulkQueueAction({ action: "cancel", ids: [] });

        expect(res).toEqual({ count: 0, total: 0 });
        expect(socket.runBulkWithProgress).not.toHaveBeenCalled();
    });

    it("passes ignoreMaxRetries for direct admin triggerQueueRetry calls", async () => {
        const socket = new TriggerSocket();
        socket.isAdmin = jest.fn(async () => true);
        const retryQueueItem = jest.fn(async () => ({ id: 42 }));
        socket.server = { triggers: { retryQueueItem } };

        await socket.retryQueueItem({ id: 42 }, { transaction: { id: "tx-42" } });

        expect(retryQueueItem).toHaveBeenCalledWith(42, {
            transaction: { id: "tx-42" },
            ignoreMaxRetries: true,
        });
    });
});

describe("triggerQueue attempt history", () => {
    const triggerQueue = require("../../utils/helper/trigger/queue.js");
    const { QUEUE_STATUS } = require("../../utils/triggerQueueStatus.js");

    function createMockServer(initialItem, triggerRow = { id: 1, maxRetries: 3, configuration: {} }) {
        let item = { ...initialItem };
        const queueModel = {
            getById: jest.fn(async () => ({ ...item })),
            update: jest.fn(async (data) => {
                item = { ...item, ...data };
                return [1];
            }),
            add: jest.fn(async (data) => ({ id: 99, ...data })),
        };
        const server = {
            db: {
                models: {
                    trigger_queue: queueModel,
                    trigger: {
                        getById: jest.fn(async () => triggerRow),
                        findOne: jest.fn(async () => triggerRow),
                    },
                    trigger_event: {
                        getById: jest.fn(async () => ({ id: 1, name: "submission", configuration: {} })),
                    },
                    trigger_action: {
                        getById: jest.fn(async () => ({ id: 1, name: "nlp", configuration: { handler: "nlp_preprocess" } })),
                    },
                },
            },
        };
        return { server, getItem: () => item, queueModel };
    }

    it("records each failed and completed attempt across retries without losing prior errors", async () => {
        const started1 = new Date("2026-12-07T10:00:00.000Z");
        const completed1 = new Date("2026-12-07T10:00:10.000Z");
        const started2 = new Date("2026-12-07T10:05:00.000Z");
        const completed2 = new Date("2026-12-07T10:05:12.000Z");
        const { server, getItem } = createMockServer({
            id: 10,
            triggerId: 1,
            status: QUEUE_STATUS.RUNNING,
            attemptCount: 1,
            startedAt: started1,
            completedAt: null,
            errorMessage: null,
            configuration: { event: { assignmentId: 5 }, action: {}, handler: "nlp_preprocess", attempts: [] },
        });

        await triggerQueue.finishQueueItem(server, 10, 1, {
            status: QUEUE_STATUS.FAILED,
            errorMessage: "First attempt failed",
            completedAt: completed1,
        });
        expect(getItem().configuration.attempts).toEqual([
            {
                attempt: 1,
                status: QUEUE_STATUS.FAILED,
                startedAt: started1.toISOString(),
                completedAt: completed1.toISOString(),
                errorMessage: "First attempt failed",
            },
        ]);

        await triggerQueue.retryQueueItem(server, 10);
        expect(getItem().status).toBe(QUEUE_STATUS.PENDING);
        expect(getItem().errorMessage).toBeNull();
        expect(getItem().configuration.attempts).toHaveLength(1);

        // Simulate worker claiming attempt 2 and completing it
        const { queueModel } = createMockServer(getItem());
        await server.db.models.trigger_queue.update({
            status: QUEUE_STATUS.RUNNING,
            attemptCount: 2,
            startedAt: started2,
            completedAt: null,
            errorMessage: null,
        });
        expect(queueModel).toBeDefined();

        await triggerQueue.finishQueueItem(server, 10, 2, {
            status: QUEUE_STATUS.COMPLETED,
            completedAt: completed2,
        });

        expect(getItem().configuration.attempts).toEqual([
            {
                attempt: 1,
                status: QUEUE_STATUS.FAILED,
                startedAt: started1.toISOString(),
                completedAt: completed1.toISOString(),
                errorMessage: "First attempt failed",
            },
            {
                attempt: 2,
                status: QUEUE_STATUS.COMPLETED,
                startedAt: started2.toISOString(),
                completedAt: completed2.toISOString(),
                errorMessage: null,
            },
        ]);
    });

    it("backfills legacy failed attempt on retry, records running cancellations, and re-runs in place preserving history", async () => {
        const legacyStarted = "2026-12-07T08:00:00.000Z";
        const legacyCompleted = "2026-12-07T08:00:30.000Z";
        const { server: legacyServer, getItem: getLegacy } = createMockServer({
            id: 11,
            triggerId: 1,
            status: QUEUE_STATUS.FAILED,
            attemptCount: 1,
            startedAt: legacyStarted,
            completedAt: legacyCompleted,
            errorMessage: "Legacy error",
            configuration: { event: { assignmentId: 5 }, action: {} },
        });

        await triggerQueue.retryQueueItem(legacyServer, 11);
        expect(getLegacy().configuration.attempts).toEqual([
            {
                attempt: 1,
                status: QUEUE_STATUS.FAILED,
                startedAt: legacyStarted,
                completedAt: legacyCompleted,
                errorMessage: "Legacy error",
            },
        ]);

        const { server: cancelServer, getItem: getCancelled } = createMockServer({
            id: 12,
            triggerId: 1,
            status: QUEUE_STATUS.RUNNING,
            attemptCount: 2,
            startedAt: "2026-12-07T09:00:00.000Z",
            completedAt: null,
            errorMessage: null,
            configuration: {
                event: {},
                attempts: [
                    { attempt: 1, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Timeout" },
                ],
            },
        });
        await triggerQueue.cancelQueueItem(cancelServer, 12);
        expect(getCancelled().configuration.attempts).toHaveLength(2);
        expect(getCancelled().configuration.attempts[1]).toMatchObject({
            attempt: 2,
            status: QUEUE_STATUS.CANCELLED,
            errorMessage: null,
        });

        const { server: pendingCancelServer, getItem: getPendingCancelled } = createMockServer({
            id: 13,
            triggerId: 1,
            status: QUEUE_STATUS.PENDING,
            attemptCount: 1,
            configuration: {
                event: {},
                attempts: [
                    { attempt: 1, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Err" },
                ],
            },
        });
        await triggerQueue.cancelQueueItem(pendingCancelServer, 13);
        expect(getPendingCancelled().configuration.attempts).toHaveLength(1);

        const { server: rerunServer, queueModel: rerunQueueModel, getItem: getRerun } = createMockServer({
            id: 14,
            triggerId: 1,
            userId: 1,
            status: QUEUE_STATUS.COMPLETED,
            attemptCount: 2,
            startedAt: "2026-12-07T10:00:00.000Z",
            completedAt: "2026-12-07T10:00:05.000Z",
            configuration: {
                event: { assignmentId: 5 },
                action: { foo: "bar" },
                handler: "nlp_preprocess",
                attempts: [
                    { attempt: 1, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Old" },
                ],
            },
        }, { id: 1, maxRetries: 1, configuration: {} });
        const rerun = await triggerQueue.rerunQueueItem(rerunServer, 14);
        expect(rerunQueueModel.add).not.toHaveBeenCalled();
        expect(rerun.id).toBe(14);
        expect(rerun.status).toBe(QUEUE_STATUS.PENDING);
        expect(rerun.configuration.attempts).toEqual([
            { attempt: 1, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Old" },
            {
                attempt: 2,
                status: QUEUE_STATUS.COMPLETED,
                startedAt: "2026-12-07T10:00:00.000Z",
                completedAt: "2026-12-07T10:00:05.000Z",
                errorMessage: null,
            },
        ]);

        // After rerun (attempt 3) fails, retriesUsed resets relative to the last completed attempt (2)
        await rerunServer.db.models.trigger_queue.update({
            status: QUEUE_STATUS.RUNNING,
            attemptCount: 3,
            startedAt: "2026-12-07T10:05:00.000Z",
        });
        await triggerQueue.finishQueueItem(rerunServer, 14, 3, {
            status: QUEUE_STATUS.FAILED,
            errorMessage: "Rerun failed",
            completedAt: "2026-12-07T10:05:05.000Z",
        });
        await triggerQueue.retryQueueItem(rerunServer, 14);
        expect(getRerun().status).toBe(QUEUE_STATUS.PENDING);
        expect(getRerun().configuration.attempts).toHaveLength(3);
    });

    it("enforces maxRetries by default but allows manual retries past maxRetries with ignoreMaxRetries", async () => {
        const { server, getItem } = createMockServer({
            id: 15,
            triggerId: 1,
            status: QUEUE_STATUS.FAILED,
            attemptCount: 4,
            startedAt: "2026-12-07T11:00:00.000Z",
            completedAt: "2026-12-07T11:00:05.000Z",
            errorMessage: "Attempt 4 failed",
            configuration: {
                event: { assignmentId: 5 },
                attempts: [
                    { attempt: 1, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Err 1" },
                    { attempt: 2, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Err 2" },
                    { attempt: 3, status: QUEUE_STATUS.FAILED, startedAt: null, completedAt: null, errorMessage: "Err 3" },
                    { attempt: 4, status: QUEUE_STATUS.FAILED, startedAt: "2026-12-07T11:00:00.000Z", completedAt: "2026-12-07T11:00:05.000Z", errorMessage: "Attempt 4 failed" },
                ],
            },
        }, { id: 1, maxRetries: 3, configuration: {} });

        await expect(triggerQueue.retryQueueItem(server, 15)).rejects.toMatchObject({
            key: "errors.triggers.maxRetriesReached",
        });

        await triggerQueue.retryQueueItem(server, 15, { ignoreMaxRetries: true });
        expect(getItem().status).toBe(QUEUE_STATUS.PENDING);
        expect(getItem().configuration.attempts).toHaveLength(4);
    });
});
