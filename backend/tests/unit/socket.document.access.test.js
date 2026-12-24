jest.mock("../../webserver/Socket.js", () => class Socket {});

const CommentSocket = require("../../webserver/sockets/comment.js");
const AnnotationSocket = require("../../webserver/sockets/annotation.js");
const TranslatableError = require("../../utils/TranslatableError");

async function rejectionOf(promise) {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error("Expected the promise to reject");
}

/**
 * Builds a comment socket and an annotation socket that share the same document access result.
 * The annotation socket is real (not stubbed), so getNoteVisibility and getDownloadableAnnotations run.
 */
function createSockets({
    userId = 7,
    fullAccess = false,
    documentAccess = true,
    annotations = [],
    comments = [],
    studySteps = [],
    studies = [],
    studySessions = [],
    includeAnnotationSocket = true,
} = {}) {
    const annotationSocket = Object.create(AnnotationSocket.prototype);
    annotationSocket.userId = userId;
    annotationSocket.hasAccess = jest.fn().mockResolvedValue(fullAccess);
    annotationSocket.checkDocumentAccess = jest.fn().mockResolvedValue(documentAccess);
    annotationSocket.emit = jest.fn();
    annotationSocket.models = {
        annotation: {getAllByKey: jest.fn().mockResolvedValue(annotations)},
        study_step: {getAllByKey: jest.fn().mockResolvedValue(studySteps)},
        study: {getAllByKeyValues: jest.fn().mockResolvedValue(studies)},
        study_session: {getAllByKeyValues: jest.fn().mockResolvedValue(studySessions)},
    };

    const commentSocket = Object.create(CommentSocket.prototype);
    commentSocket.userId = userId;
    commentSocket.checkDocumentAccess = jest.fn().mockResolvedValue(documentAccess);
    commentSocket.emit = jest.fn();
    commentSocket.getSocket = jest.fn((name) => (name === "AnnotationSocket" && includeAnnotationSocket ? annotationSocket : undefined));
    commentSocket.models = {comment: {getAllByKey: jest.fn().mockResolvedValue(comments)}};

    return {commentSocket, annotationSocket};
}

describe("Document-scoped list handlers enforce document access", () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe("access denied", () => {
        test("comment list rejects with noCommentAccess and queries nothing", async () => {
            const {commentSocket} = createSockets({documentAccess: false, comments: [{id: 1}]});

            const err = await rejectionOf(commentSocket.getCommentsByDocument({documentId: 5}, {}));

            expect(err).toBeInstanceOf(TranslatableError);
            expect(err.key).toBe("errors.permission.noCommentAccess");
            expect(commentSocket.checkDocumentAccess).toHaveBeenCalledWith(5);
            expect(commentSocket.models.comment.getAllByKey).not.toHaveBeenCalled();
            expect(commentSocket.emit).not.toHaveBeenCalled();
        });

        test("annotation list rejects with noAnnotationChangePermission and queries nothing", async () => {
            const {annotationSocket} = createSockets({documentAccess: false, annotations: [{id: 2}]});

            const err = await rejectionOf(annotationSocket.getAnnotationsByDoc({documentId: 5}, {}));

            expect(err).toBeInstanceOf(TranslatableError);
            expect(err.key).toBe("errors.permission.noAnnotationChangePermission");
            expect(annotationSocket.checkDocumentAccess).toHaveBeenCalledWith(5);
            expect(annotationSocket.models.annotation.getAllByKey).not.toHaveBeenCalled();
            expect(annotationSocket.emit).not.toHaveBeenCalled();
        });
    });

    describe("invalid documentId is rejected before access check or queries", () => {
        const invalidIds = [
            ["missing", {}],
            ["undefined data", undefined],
            ["non-numeric string", {documentId: "abc"}],
            ["zero", {documentId: 0}],
            ["negative", {documentId: -1}],
            ["fractional", {documentId: 1.5}],
            ["array of ids (IN bypass)", {documentId: [5, 9]}],
            ["empty array", {documentId: []}],
        ];

        test.each(invalidIds)("comment list: %s", async (_label, data) => {
            const {commentSocket} = createSockets({comments: [{id: 1}]});

            const err = await rejectionOf(commentSocket.getCommentsByDocument(data, {}));

            expect(err).toBeInstanceOf(TranslatableError);
            expect(err.key).toBe("errors.documents.idRequired");
            expect(commentSocket.checkDocumentAccess).not.toHaveBeenCalled();
            expect(commentSocket.models.comment.getAllByKey).not.toHaveBeenCalled();
            expect(commentSocket.emit).not.toHaveBeenCalled();
        });

        test.each(invalidIds)("annotation list: %s", async (_label, data) => {
            const {annotationSocket} = createSockets({annotations: [{id: 2}]});

            const err = await rejectionOf(annotationSocket.getAnnotationsByDoc(data, {}));

            expect(err).toBeInstanceOf(TranslatableError);
            expect(err.key).toBe("errors.documents.idRequired");
            expect(annotationSocket.checkDocumentAccess).not.toHaveBeenCalled();
            expect(annotationSocket.models.annotation.getAllByKey).not.toHaveBeenCalled();
            expect(annotationSocket.emit).not.toHaveBeenCalled();
        });
    });

    test("comment list rejects with noCommentAccess when the AnnotationSocket is not registered", async () => {
        const {commentSocket} = createSockets({includeAnnotationSocket: false, comments: [{id: 1, userId: 7, studySessionId: null}]});

        const err = await rejectionOf(commentSocket.getCommentsByDocument({documentId: 5}, {}));

        expect(err).toBeInstanceOf(TranslatableError);
        expect(err.key).toBe("errors.permission.noCommentAccess");
        expect(commentSocket.models.comment.getAllByKey).not.toHaveBeenCalled();
        expect(commentSocket.emit).not.toHaveBeenCalled();
    });

    describe("authorized user with real visibility rules (getDownloadableAnnotations is not stubbed)", () => {
        // User 7 participates in study 1 (closed, so its sessions are visible) and not in study 2 (open, not collaborative).
        const fixture = () => ({
            userId: 7,
            studySteps: [{documentId: 5, studyId: 1}, {documentId: 5, studyId: 2}],
            studies: [
                {id: 1, collab: false, closed: "2026-01-01", userId: 99},
                {id: 2, collab: false, closed: null, userId: 99},
            ],
            studySessions: [
                {id: 100, studyId: 1, userId: 7},
                {id: 101, studyId: 1, userId: 3},
                {id: 200, studyId: 2, userId: 3},
            ],
            annotations: [
                {id: 1, userId: 7, studySessionId: 100},
                {id: 2, userId: 3, studySessionId: 101},
                {id: 3, userId: 3, studySessionId: null},
                {id: 4, userId: 3, studySessionId: 200},
            ],
            comments: [
                {id: 1, userId: 3, studySessionId: 200},
                {id: 2, userId: 3, studySessionId: 101},
                {id: 3, userId: 7, studySessionId: 200},
            ],
        });

        test("annotation list emits only notes visible to the user", async () => {
            const {annotationSocket} = createSockets(fixture());

            await annotationSocket.getAnnotationsByDoc({documentId: 5}, {});

            expect(annotationSocket.models.annotation.getAllByKey).toHaveBeenCalledWith("documentId", 5);
            expect(annotationSocket.emit).toHaveBeenCalledWith("annotationRefresh", [
                expect.objectContaining({id: 1}),
                expect.objectContaining({id: 2}),
                expect.objectContaining({id: 3}),
            ]);
        });

        test("comment list emits only comments visible to the user", async () => {
            const {commentSocket} = createSockets(fixture());

            await commentSocket.getCommentsByDocument({documentId: 5}, {});

            expect(commentSocket.models.comment.getAllByKey).toHaveBeenCalledWith("documentId", 5);
            expect(commentSocket.emit).toHaveBeenCalledWith("commentRefresh", [
                expect.objectContaining({id: 2}),
                expect.objectContaining({id: 3}),
            ]);
        });

        test("a numeric string documentId is accepted and passed to queries as a number", async () => {
            const {commentSocket, annotationSocket} = createSockets(fixture());

            await commentSocket.getCommentsByDocument({documentId: "5"}, {});
            await annotationSocket.getAnnotationsByDoc({documentId: "5"}, {});

            expect(commentSocket.checkDocumentAccess).toHaveBeenCalledWith(5);
            expect(commentSocket.models.comment.getAllByKey).toHaveBeenCalledWith("documentId", 5);
            expect(annotationSocket.models.annotation.getAllByKey).toHaveBeenCalledWith("documentId", 5);
        });
    });

    test("a user with full study access receives every comment and annotation", async () => {
        const {commentSocket, annotationSocket} = createSockets({
            fullAccess: true,
            annotations: [{id: 1, userId: 3, studySessionId: 200}],
            comments: [{id: 2, userId: 3, studySessionId: 200}],
            studySteps: [{documentId: 5, studyId: 2}],
        });

        await commentSocket.getCommentsByDocument({documentId: 5}, {});
        await annotationSocket.getAnnotationsByDoc({documentId: 5}, {});

        expect(commentSocket.emit).toHaveBeenCalledWith("commentRefresh", [expect.objectContaining({id: 2})]);
        expect(annotationSocket.emit).toHaveBeenCalledWith("annotationRefresh", [expect.objectContaining({id: 1})]);
        expect(annotationSocket.models.study_step.getAllByKey).not.toHaveBeenCalled();
    });
});
