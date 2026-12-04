jest.mock("../webserver/Socket.js", () => class Socket {});

const CommentSocket = require("../webserver/sockets/comment.js");
const AnnotationSocket = require("../webserver/sockets/annotation.js");

describe("Document-scoped list handlers enforce document access", () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("users without document access receive no comments or annotations", async () => {
        const commentSocket = Object.create(CommentSocket.prototype);
        commentSocket.checkDocumentAccess = jest.fn().mockResolvedValue(false);
        commentSocket.models = {comment: {getAllByKey: jest.fn().mockResolvedValue([{id: 1}])}};
        commentSocket.emit = jest.fn();

        const annotationSocket = Object.create(AnnotationSocket.prototype);
        annotationSocket.checkDocumentAccess = jest.fn().mockResolvedValue(false);
        annotationSocket.models = {annotation: {getAllByKey: jest.fn().mockResolvedValue([{id: 2}])}};
        annotationSocket.emit = jest.fn();

        await expect(commentSocket.getCommentsByDocument({documentId: 5}, {})).rejects.toThrow();
        await expect(annotationSocket.getAnnotationsByDoc({documentId: 5}, {})).rejects.toThrow();

        expect(commentSocket.checkDocumentAccess).toHaveBeenCalledWith(5);
        expect(annotationSocket.checkDocumentAccess).toHaveBeenCalledWith(5);
        expect(commentSocket.models.comment.getAllByKey).not.toHaveBeenCalled();
        expect(annotationSocket.models.annotation.getAllByKey).not.toHaveBeenCalled();
        expect(commentSocket.emit).not.toHaveBeenCalled();
        expect(annotationSocket.emit).not.toHaveBeenCalled();
    });

    test("users with document access receive only notes visible to them by study session", async () => {
        const annotationSocket = Object.create(AnnotationSocket.prototype);
        annotationSocket.userId = 7;
        annotationSocket.checkDocumentAccess = jest.fn().mockResolvedValue(true);
        annotationSocket.getDownloadableAnnotations = jest.fn().mockResolvedValue({
            annotations: [{id: 10, userId: 7, studySessionId: 2}, {id: 11, userId: 3, studySessionId: null}],
            hasFullAccess: false,
            visibleStudySessionIds: new Set([1]),
        });
        annotationSocket.emit = jest.fn();

        const commentSocket = Object.create(CommentSocket.prototype);
        commentSocket.userId = 7;
        commentSocket.checkDocumentAccess = jest.fn().mockResolvedValue(true);
        commentSocket.getSocket = jest.fn().mockReturnValue(annotationSocket);
        commentSocket.models = {comment: {getAllByKey: jest.fn().mockResolvedValue([
            {id: 1, userId: 7, studySessionId: 2},
            {id: 2, userId: 3, studySessionId: 1},
            {id: 3, userId: 3, studySessionId: null},
            {id: 4, userId: 3, studySessionId: 2},
        ])}};
        commentSocket.emit = jest.fn();

        await commentSocket.getCommentsByDocument({documentId: 5}, {});
        await annotationSocket.getAnnotationsByDoc({documentId: 5}, {});

        expect(commentSocket.emit).toHaveBeenCalledWith("commentRefresh", [
            expect.objectContaining({id: 1}), expect.objectContaining({id: 2}), expect.objectContaining({id: 3}),
        ]);
        expect(annotationSocket.emit).toHaveBeenCalledWith("annotationRefresh", [
            expect.objectContaining({id: 10}), expect.objectContaining({id: 11}),
        ]);
    });
});
