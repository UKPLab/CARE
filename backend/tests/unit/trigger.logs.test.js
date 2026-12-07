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
        expect(retryQueueItem).toHaveBeenCalledWith(5, { transaction: { id: "tx-5" } });
        expect(retryQueueItem).toHaveBeenCalledWith(7, { transaction: { id: "tx-7" } });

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
});
