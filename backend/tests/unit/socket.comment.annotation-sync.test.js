jest.mock("../../webserver/Socket.js", () => class Socket {});

const CommentSocket = require("../../webserver/sockets/comment.js");
const AnnotationSocket = require("../../webserver/sockets/annotation.js");

const USER_ID = 7;
const BOT_ID = 99;

/**
 * Fake transaction: collects afterCommit callbacks so a test can check nothing is sent before commit.
 * @returns {{afterCommit: jest.Mock, commit: function(): Promise<void>}} The transaction; commit() runs the collected callbacks.
 */
function createTransaction() {
    const callbacks = [];
    return {
        afterCommit: jest.fn((callback) => callbacks.push(callback)),
        commit: async () => {
            for (const callback of callbacks) {
                await callback();
            }
        },
    };
}

/**
 * Builds a comment socket and a real annotation socket that share one set of model mocks,
 * so a call from one socket to the other runs the real code of both.
 * @param {Object} [rows] The rows the model mocks start with.
 * @param {Object[]} [rows.comments] Comment rows.
 * @param {Object[]} [rows.annotations] Annotation rows; deleted ones are not found by getById.
 * @returns {{commentSocket: Object, annotationSocket: Object, models: Object}} Both sockets and the shared model mocks.
 */
function createSockets({comments = [], annotations = []} = {}) {
    const commentsById = new Map(comments.map(comment => [comment.id, comment]));
    const annotationsById = new Map(annotations.map(annotation => [annotation.id, annotation]));
    const models = {
        comment: {
            getById: jest.fn(async (id) => commentsById.get(id)),
            updateById: jest.fn(async (id, changes) => ({...commentsById.get(id), ...changes})),
            add: jest.fn(async (comment) => ({id: 500, ...comment})),
        },
        annotation: {
            // Like MetaModel#getById, a deleted annotation is not found
            getById: jest.fn(async (id) => {
                const annotation = annotationsById.get(id);
                return annotation && !annotation.deleted ? annotation : undefined;
            }),
            updateById: jest.fn(async (id, changes) => ({...annotationsById.get(id), ...changes})),
            add: jest.fn(async (annotation) => ({id: 300, ...annotation})),
        },
        user: {getUserIdByName: jest.fn().mockResolvedValue(BOT_ID)},
    };

    const annotationSocket = Object.create(AnnotationSocket.prototype);
    const commentSocket = Object.create(CommentSocket.prototype);
    for (const socket of [annotationSocket, commentSocket]) {
        socket.userId = USER_ID;
        socket.models = models;
        socket.checkUserAccess = jest.fn(async (userId) => Number(userId) === USER_ID);
        socket.emit = jest.fn();
        socket.emitDoc = jest.fn();
    }
    annotationSocket.getSocket = jest.fn((name) => (name === "CommentSocket" ? commentSocket : undefined));
    commentSocket.getSocket = jest.fn((name) => (name === "AnnotationSocket" ? annotationSocket : undefined));

    return {commentSocket, annotationSocket, models};
}

const draftAnnotation = {id: 10, userId: USER_ID, documentId: 1, draft: true, deleted: false};
const savedAnnotation = {...draftAnnotation, draft: false};
const mainComment = {id: 20, userId: USER_ID, documentId: 1, annotationId: 10, parentCommentId: null, draft: true};
const reply = {id: 21, userId: USER_ID, documentId: 1, annotationId: 10, parentCommentId: 20, draft: true};
const documentNote = {id: 22, userId: USER_ID, documentId: 1, annotationId: null, parentCommentId: null, draft: true};

describe("Saving an annotation card keeps the annotation and its main comment in step (#69)", () => {
    test("saving the main comment of a draft annotation saves the annotation in the same transaction", async () => {
        const {commentSocket, annotationSocket, models} = createSockets({comments: [mainComment], annotations: [draftAnnotation]});
        const updateAnnotation = jest.spyOn(annotationSocket, "updateAnnotation");
        const transaction = createTransaction();

        await commentSocket.updateComment({commentId: 20, text: "weak evidence", tags: "[]"}, {transaction});

        expect(updateAnnotation).toHaveBeenCalledWith({annotationId: 10}, {transaction});
        expect(models.annotation.updateById).toHaveBeenCalledWith(10, {draft: false}, {transaction});
        expect(models.comment.updateById).toHaveBeenCalledWith(20, {text: "weak evidence", tags: "[]", draft: false}, {transaction});
    });

    test("editing the main comment of a saved annotation saves the annotation again, so the card header shows the edit time", async () => {
        const {commentSocket, models} = createSockets({comments: [{...mainComment, draft: false}], annotations: [savedAnnotation]});
        const transaction = createTransaction();

        await commentSocket.updateComment({commentId: 20, text: "edited"}, {transaction});

        expect(models.annotation.updateById).toHaveBeenCalledWith(10, {draft: false}, {transaction});
        expect(models.comment.updateById).toHaveBeenCalledWith(20, {text: "edited", draft: false}, {transaction});
    });

    test.each([
        ["another user", {userId: 8}],
        ["another document", {documentId: 2}],
    ])("a main comment pointing at an annotation of %s is saved on its own", async (_, otherOwner) => {
        const {commentSocket, models} = createSockets({
            comments: [mainComment],
            annotations: [{...draftAnnotation, ...otherOwner}],
        });

        await commentSocket.updateComment({commentId: 20, text: "x"}, {transaction: createTransaction()});

        expect(models.annotation.updateById).not.toHaveBeenCalled();
        expect(models.comment.updateById).toHaveBeenCalledWith(20, {text: "x", draft: false}, expect.anything());
    });

    test("a main comment pointing at an annotation of another user cannot delete that annotation", async () => {
        const {commentSocket, models} = createSockets({
            comments: [mainComment],
            annotations: [{...savedAnnotation, userId: 8}],
        });

        await commentSocket.updateComment({commentId: 20, deleted: true}, {transaction: createTransaction()});

        expect(models.annotation.updateById).not.toHaveBeenCalled();
        expect(models.comment.updateById).toHaveBeenCalledWith(20, {deleted: true, draft: false}, expect.anything());
    });

    test.each([
        ["a reply", reply],
        ["a document note", documentNote],
    ])("saving %s does not touch any annotation", async (_, comment) => {
        const {commentSocket, models} = createSockets({comments: [comment], annotations: [draftAnnotation]});

        await commentSocket.updateComment({commentId: comment.id, text: "x"}, {transaction: createTransaction()});

        expect(models.annotation.getById).not.toHaveBeenCalled();
        expect(models.annotation.updateById).not.toHaveBeenCalled();
        expect(models.comment.updateById).toHaveBeenCalledWith(comment.id, {text: "x", draft: false}, expect.anything());
    });
});

describe("Deleting the main comment of an annotation deletes the annotation (#69)", () => {
    test("the annotation is deleted in the same transaction; its hook deletes the comments", async () => {
        const {commentSocket, annotationSocket, models} = createSockets({comments: [mainComment], annotations: [savedAnnotation]});
        const updateAnnotation = jest.spyOn(annotationSocket, "updateAnnotation");
        const transaction = createTransaction();

        await commentSocket.updateComment({commentId: 20, deleted: true}, {transaction});

        expect(updateAnnotation).toHaveBeenCalledWith({annotationId: 10, deleted: true}, {transaction});
        expect(models.annotation.updateById).toHaveBeenCalledWith(10, {deleted: true, draft: false}, {transaction});
        expect(models.comment.updateById).not.toHaveBeenCalled();
    });

    test("deleting a reply only deletes the reply", async () => {
        const {commentSocket, models} = createSockets({comments: [reply], annotations: [savedAnnotation]});

        await commentSocket.updateComment({commentId: 21, deleted: true}, {transaction: createTransaction()});

        expect(models.annotation.updateById).not.toHaveBeenCalled();
        expect(models.comment.updateById).toHaveBeenCalledWith(21, {deleted: true, draft: false}, expect.anything());
    });

    test("a main comment whose annotation is already deleted is deleted on its own", async () => {
        const {commentSocket, models} = createSockets({
            comments: [mainComment],
            annotations: [{...savedAnnotation, deleted: true}],
        });

        await commentSocket.updateComment({commentId: 20, deleted: true}, {transaction: createTransaction()});

        expect(models.annotation.updateById).not.toHaveBeenCalled();
        expect(models.comment.updateById).toHaveBeenCalledWith(20, {deleted: true, draft: false}, expect.anything());
    });
});

describe("Only allowed fields are written", () => {
    test("commentUpdate cannot move a comment to another annotation, document or owner", async () => {
        const {commentSocket, models} = createSockets({comments: [reply], annotations: [savedAnnotation]});

        await commentSocket.updateComment({
            commentId: 21, text: "x", annotationId: 99, documentId: 5, userId: 1, parentCommentId: 3, studySessionId: 4,
        }, {transaction: createTransaction()});

        expect(models.comment.updateById).toHaveBeenCalledWith(21, {text: "x", draft: false}, expect.anything());
    });

    test("annotationUpdate cannot move an annotation to another document or owner", async () => {
        const {annotationSocket, models} = createSockets({annotations: [savedAnnotation]});

        await annotationSocket.updateAnnotation({
            annotationId: 10, tagId: 2, documentId: 5, userId: 1, selectors: {}, studySessionId: 4,
        }, {transaction: createTransaction()});

        expect(models.annotation.updateById).toHaveBeenCalledWith(10, {tagId: 2}, expect.anything());
    });
});

describe("Changing the tag keeps the draft state", () => {
    test("retagging a draft annotation leaves it a draft, in step with its unsaved main comment", async () => {
        const {annotationSocket, models} = createSockets({annotations: [draftAnnotation]});

        await annotationSocket.updateAnnotation({annotationId: 10, tagId: 2}, {transaction: createTransaction()});

        expect(models.annotation.updateById).toHaveBeenCalledWith(10, {tagId: 2}, expect.anything());
    });
});

describe("Failures write nothing and send nothing", () => {
    test("editing another user's main comment is refused before anything is written", async () => {
        const {commentSocket, models} = createSockets({
            comments: [{...mainComment, userId: 8}],
            annotations: [{...draftAnnotation, userId: 8}],
        });
        const transaction = createTransaction();

        await expect(commentSocket.updateComment({commentId: 20, text: "x"}, {transaction}))
            .rejects.toThrow("errors.permission.noCommentEditPermission");

        expect(models.annotation.updateById).not.toHaveBeenCalled();
        expect(models.comment.updateById).not.toHaveBeenCalled();
        expect(transaction.afterCommit).not.toHaveBeenCalled();
    });

    test("when saving the annotation fails, the comment is not written and nothing is sent", async () => {
        const {commentSocket, models} = createSockets({comments: [mainComment], annotations: [draftAnnotation]});
        models.annotation.updateById.mockRejectedValueOnce(new Error("db down"));
        const transaction = createTransaction();

        await expect(commentSocket.updateComment({commentId: 20, text: "x"}, {transaction}))
            .rejects.toThrow("db down");

        expect(models.comment.updateById).not.toHaveBeenCalled();
        expect(transaction.afterCommit).not.toHaveBeenCalled();
    });
});

describe("Refreshes are sent only after commit", () => {
    test("commentUpdate on a main comment sends nothing until the transaction commits", async () => {
        const {commentSocket, annotationSocket} = createSockets({comments: [mainComment], annotations: [draftAnnotation]});
        const transaction = createTransaction();

        await commentSocket.updateComment({commentId: 20, text: "x"}, {transaction});

        expect(commentSocket.emitDoc).not.toHaveBeenCalled();
        expect(annotationSocket.emitDoc).not.toHaveBeenCalled();

        await transaction.commit();

        expect(annotationSocket.emitDoc).toHaveBeenCalledWith(1, "annotationRefresh", expect.objectContaining({id: 10, draft: false}));
        expect(commentSocket.emitDoc).toHaveBeenCalledWith(1, "commentRefresh", expect.objectContaining({id: 20, draft: false}));
    });

    test("creating an annotation sends the annotation and its draft comment only after commit", async () => {
        const {commentSocket, annotationSocket, models} = createSockets();
        const transaction = createTransaction();

        await annotationSocket.updateAnnotation({documentId: 1, tagId: 1}, {transaction});

        expect(models.comment.add).toHaveBeenCalledWith(expect.objectContaining({annotationId: 300, draft: true}), {transaction});
        expect(annotationSocket.emitDoc).not.toHaveBeenCalled();
        expect(commentSocket.emit).not.toHaveBeenCalled();

        await transaction.commit();

        expect(annotationSocket.emitDoc).toHaveBeenCalledWith(1, "annotationRefresh", expect.objectContaining({id: 300}));
        expect(commentSocket.emit).toHaveBeenCalledWith("commentRefresh", expect.objectContaining({id: 500, annotationId: 300}));
    });
});
