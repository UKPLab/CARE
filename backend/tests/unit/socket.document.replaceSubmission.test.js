/**
 * Tests for DocumentSocket#replaceAssignmentSubmission (Replace action in Inspect submissions).
 *
 * Covers the admin hotfix: admins may replace after the assignment is closed or past its
 * deadline, re-upload emails are opt-in for admins only, and the old submission is deleted
 * only after the new documents were added.
 */

jest.mock("editor-delta-conversion", () => ({
    dbToDelta: jest.fn(),
    deltaToDb: jest.fn(),
    deltaToPlainText: jest.fn(),
}));
jest.mock("sequelize", () => ({
    Op: {
        in: Symbol("in"),
        or: Symbol("or"),
        and: Symbol("and"),
        like: Symbol("like"),
        ne: Symbol("ne"),
    },
}));
jest.mock("../../db/models/document.js", () => ({
    docTypes: {
        DOC_TYPE_PDF: 0,
        DOC_TYPE_HTML: 1,
        DOC_TYPE_MODAL: 2,
        DOC_TYPE_ZIP: 4,
    },
}));
jest.mock("../../webserver/Socket.js", () => class Socket {});

const DocumentSocket = require("../../webserver/sockets/document.js");
const TranslatableError = require("../../utils/TranslatableError");

const STUDENT_ID = 3;
const ADMIN_ID = 4;
const TEACHER_ID = 9;
const OLD_SUBMISSION_ID = 10;
const NEW_SUBMISSION_ID = 11;

const OPEN = {id: 1, projectId: 1, closed: null, end: null};
const CLOSED = {...OPEN, closed: new Date("2026-01-01T00:00:00Z")};
const PAST_DEADLINE = {...OPEN, end: new Date(Date.now() - 24 * 3600 * 1000)};

async function rejectionOf(promise) {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error("Expected the promise to reject");
}

/** Lets the afterCommit -> setImmediate -> async email/trigger chain finish. */
async function flushPostCommit() {
    for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

/**
 * Builds a DocumentSocket with stubbed models and collaborators.
 *
 * @param {Object} config
 * @param {number} config.userId - The acting (logged-in) user
 * @param {boolean} config.isAdmin - Result of isAdmin() for the acting user
 * @param {boolean} config.hasReplaceRight - Result of hasAccess(replaceDeleteSubmissions)
 * @param {Object} config.assignment - The assignment row
 * @param {number} config.studyUsageCount - studyUsageCount of the old submission's documents
 * @param {Function} [config.addDocument] - Optional addDocument implementation
 * @returns {{socket: Object, calls: Array<string>, commit: Function}}
 */
function createSocket({
    userId,
    isAdmin,
    hasReplaceRight = isAdmin, // admins hold replaceDeleteSubmissions
    assignment = CLOSED,
    studyUsageCount = 0,
    addDocument,
}) {
    const calls = [];
    const afterCommitCallbacks = [];

    const socket = Object.create(DocumentSocket.prototype);
    socket.userId = userId;
    socket.isAdmin = jest.fn().mockResolvedValue(isAdmin);
    socket.hasAccess = jest.fn().mockResolvedValue(hasReplaceRight);
    socket.addDocument = jest.fn(addDocument || (async () => {
        calls.push("addDocument");
    }));
    socket.sendSubmissionUploadEmail = jest.fn().mockResolvedValue(undefined);
    socket.server = {
        triggers: {addEvent: jest.fn().mockResolvedValue([])},
        logger: {error: jest.fn()},
    };
    socket.models = {
        assignment: {
            getById: jest.fn().mockResolvedValue(assignment),
            // Same rule as the assignment model: closed or past the deadline is rejected.
            assertSubmissionChangesAllowed: jest.fn((row, errorKey) => {
                const pastDeadline = row.end && new Date() > new Date(row.end);
                if (row.closed || pastDeadline) {
                    throw new TranslatableError(errorKey);
                }
            }),
        },
        submission: {
            findOne: jest.fn(async ({where}) => (where.id === OLD_SUBMISSION_ID
                ? {id: OLD_SUBMISSION_ID, userId: STUDENT_ID, assignmentId: assignment.id, projectId: 1}
                : null)),
            add: jest.fn().mockResolvedValue({id: NEW_SUBMISSION_ID, createdAt: new Date()}),
            updateById: jest.fn(),
            deleteById: jest.fn(async () => {
                calls.push("deleteOldSubmission");
            }),
        },
        document: {
            findAll: jest.fn().mockResolvedValue([
                {id: 20, submissionId: OLD_SUBMISSION_ID, studyUsageCount},
                {id: 21, submissionId: OLD_SUBMISSION_ID, studyUsageCount: 0},
            ]),
        },
    };

    const transaction = {afterCommit: jest.fn((callback) => afterCommitCallbacks.push(callback))};
    const commit = async () => {
        afterCommitCallbacks.forEach((callback) => callback());
        await flushPostCommit();
    };

    return {socket, calls, transaction, commit};
}

function replaceData(overrides = {}) {
    return {
        userId: STUDENT_ID,
        assignmentId: 1,
        submissionId: OLD_SUBMISSION_ID,
        validationConfigurationId: 3,
        projectId: 1,
        files: [
            {content: Buffer.from("pdf"), fileName: "Expose.pdf"},
            {content: Buffer.from("zip"), fileName: "Expose.zip"},
        ],
        ...overrides,
    };
}

describe("DocumentSocket#replaceAssignmentSubmission", () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe("closed and past-deadline assignments", () => {
        test("admin can replace on a closed assignment", async () => {
            const {socket, transaction} = createSocket({userId: ADMIN_ID, isAdmin: true, assignment: CLOSED});

            const result = await socket.replaceAssignmentSubmission(replaceData(), {transaction});

            expect(result).toEqual({replacedSubmissionId: OLD_SUBMISSION_ID, newSubmissionId: NEW_SUBMISSION_ID});
            expect(socket.models.assignment.assertSubmissionChangesAllowed).not.toHaveBeenCalled();
        });

        test("admin can replace on a past-deadline assignment", async () => {
            const {socket, transaction} = createSocket({userId: ADMIN_ID, isAdmin: true, assignment: PAST_DEADLINE});

            const result = await socket.replaceAssignmentSubmission(replaceData(), {transaction});

            expect(result.newSubmissionId).toBe(NEW_SUBMISSION_ID);
        });

        test("non-admin with the replace right is rejected on a closed assignment", async () => {
            const {socket, transaction} = createSocket({
                userId: TEACHER_ID, isAdmin: false, hasReplaceRight: true, assignment: CLOSED,
            });

            const err = await rejectionOf(socket.replaceAssignmentSubmission(replaceData(), {transaction}));

            expect(err.key).toBe("errors.documents.replaceAssignmentClosed");
            expect(socket.models.submission.add).not.toHaveBeenCalled();
            expect(socket.models.submission.deleteById).not.toHaveBeenCalled();
        });

        test("student owner is rejected on a past-deadline assignment", async () => {
            const {socket, transaction} = createSocket({userId: STUDENT_ID, isAdmin: false, assignment: PAST_DEADLINE});

            const err = await rejectionOf(socket.replaceAssignmentSubmission(replaceData(), {transaction}));

            expect(err.key).toBe("errors.documents.replaceAssignmentClosed");
        });

        test("admin cannot replace a submission whose documents are used in a study", async () => {
            const {socket, transaction} = createSocket({
                userId: ADMIN_ID, isAdmin: true, assignment: CLOSED, studyUsageCount: 1,
            });

            const err = await rejectionOf(socket.replaceAssignmentSubmission(replaceData(), {transaction}));

            expect(err.key).toBe("errors.documents.replaceDocumentsUsedInStudies");
            expect(socket.models.submission.deleteById).not.toHaveBeenCalled();
        });
    });

    describe("re-upload emails and triggers", () => {
        test("admin replace without the checkbox sends no email but still queues the triggers", async () => {
            const {socket, transaction, commit} = createSocket({userId: ADMIN_ID, isAdmin: true});

            await socket.replaceAssignmentSubmission(replaceData(), {transaction});
            await commit();

            expect(socket.sendSubmissionUploadEmail).not.toHaveBeenCalled();
            expect(socket.server.triggers.addEvent).toHaveBeenCalledWith(
                "submission.uploaded",
                expect.objectContaining({submissionId: NEW_SUBMISSION_ID, eventType: "reupload"})
            );
        });

        test("admin replace with the checkbox ticked sends the re-upload email", async () => {
            const {socket, transaction, commit} = createSocket({userId: ADMIN_ID, isAdmin: true});

            await socket.replaceAssignmentSubmission(replaceData({sendNotificationEmails: true}), {transaction});
            await commit();

            expect(socket.sendSubmissionUploadEmail).toHaveBeenCalledWith(
                expect.objectContaining({submissionId: NEW_SUBMISSION_ID, submitterUserId: STUDENT_ID, eventType: "reupload"})
            );
            expect(socket.server.triggers.addEvent).toHaveBeenCalled();
        });

        test("only a real true enables admin emails", async () => {
            const {socket, transaction, commit} = createSocket({userId: ADMIN_ID, isAdmin: true});

            await socket.replaceAssignmentSubmission(replaceData({sendNotificationEmails: "true"}), {transaction});
            await commit();

            expect(socket.sendSubmissionUploadEmail).not.toHaveBeenCalled();
        });

        test("non-admin cannot suppress the email by sending sendNotificationEmails: false", async () => {
            const {socket, transaction, commit} = createSocket({userId: STUDENT_ID, isAdmin: false, assignment: OPEN});

            await socket.replaceAssignmentSubmission(replaceData({sendNotificationEmails: false}), {transaction});
            await commit();

            expect(socket.sendSubmissionUploadEmail).toHaveBeenCalledTimes(1);
        });
    });

    describe("order of writes", () => {
        test("new documents are added before the old submission is deleted", async () => {
            const {socket, calls, transaction} = createSocket({userId: ADMIN_ID, isAdmin: true});

            await socket.replaceAssignmentSubmission(replaceData(), {transaction});

            expect(calls).toEqual(["addDocument", "addDocument", "deleteOldSubmission"]);
        });

        test("when adding a new document fails, the old submission is not deleted", async () => {
            const {socket, transaction} = createSocket({
                userId: ADMIN_ID,
                isAdmin: true,
                addDocument: async () => {
                    throw new Error("disk full");
                },
            });

            const err = await rejectionOf(socket.replaceAssignmentSubmission(replaceData(), {transaction}));

            expect(err.message).toBe("disk full");
            expect(socket.models.submission.deleteById).not.toHaveBeenCalled();
            expect(transaction.afterCommit).not.toHaveBeenCalled();
        });
    });
});
