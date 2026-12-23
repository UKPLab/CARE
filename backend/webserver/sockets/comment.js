const TranslatableError = require("../../utils/TranslatableError");
const Socket = require("../Socket.js");
const {pickObjectAttributeSubset} = require("../../utils/helper/generic");
const {positiveInt} = require("../../utils/helper/positiveInt");

/**
 * Loading the comments through websocket
 *
 * @author Dennis Zyska, Nils Dycke
 * @type {CommentSocket}
 * @class CommentSocket
 */
class CommentSocket extends Socket {

    /**
     * Update comments in the database after verifying the user has permission to edit it.
     * Only the text, the tags and the deleted flag can change, and the comment is no longer a draft.
     *
     * The main comment of an annotation (no parent comment, same author and document) is kept in step with its annotation
     * in the same transaction: saving it also saves the annotation (no longer a draft, new updatedAt for the card header),
     * and deleting it deletes the annotation, which deletes all of its comments.
     * The comment is sent to everyone on the document only after the transaction commits.
     *
     * @param {Object} data containing the inputs
     * @param {number} data.commentId the id of the comment
     * @param {string} data.text the new text of the comment
     * @param {string} data.tags the tags of the comment as a JSON string
     * @param {boolean} data.deleted whether the comment is deleted
     * @param {object} options containing transaction
     * @return {Promise<void>} A promise that resolves once the comment has been updated; the refresh is sent after commit.
     * @throws {Error} Throws an error if the user is not allowed to edit the comment, or if any database operation fails.
     */
    async updateComment(data, options) {
        const origComment = await this.models['comment'].getById(data.commentId, {transaction: options.transaction});

        if (origComment.userId === await this.models['user'].getUserIdByName("Bot")) {
            const parentComment = await this.models['comment'].getById(origComment.parentCommentId, {transaction: options.transaction});
            if (!(await this.checkUserAccess(parentComment.userId))) {
                throw Error("errors.permission.noCommentEditPermission");
            }
        } else if (!(await this.checkUserAccess(origComment.userId))) {
            throw Error("errors.permission.noCommentEditPermission");
        }

        const isMainCommentOfAnnotation = origComment.annotationId != null && origComment.parentCommentId == null;
        // Not found when the annotation is already deleted: then the comment is updated on its own
        const annotation = isMainCommentOfAnnotation
            ? await this.models['annotation'].getById(origComment.annotationId, {transaction: options.transaction})
            : null;
        // A comment that only points at the annotation's id, e.g. from another user or document, is updated on its own
        const belongsToAnnotation = !!annotation
            && Number(annotation.userId) === Number(origComment.userId)
            && Number(annotation.documentId) === Number(origComment.documentId);
        if (belongsToAnnotation) {
            const annotationSocket = this.getSocket("AnnotationSocket");
            if (data.deleted) {
                // A card without its annotation would leave a highlight nobody can edit or delete
                await annotationSocket.updateAnnotation({annotationId: annotation.id, deleted: true}, options);
                return;
            }
            await annotationSocket.updateAnnotation({annotationId: annotation.id}, options);
        }

        // Only these fields may change, so a client cannot move the comment to another annotation, document or owner
        const changes = {...pickObjectAttributeSubset(data, ['text', 'tags', 'deleted']), draft: false};
        const newComment = await this.models['comment'].updateById(data.commentId, changes, {transaction: options.transaction});
        options.transaction.afterCommit(async () => {
            await this.emitDoc(newComment.documentId, "commentRefresh", newComment);
        });
    }
    /**
     * Adds a new comment to the database after verifying user permissions.
     * 
     * @param {Object} data The data required to create the new comment.
     * @param {number} data.documentId The ID of the document the comment belongs to.
     * @param {number} data.studySessionId The ID of the study session associated with the comment.
     * @param {number} data.studyStepId The ID of the study step associated with the comment.
     * @param {string} data.text The content of the comment.
     * @param {number|string} data.userId The ID or name of the user creating the comment. Defaults to the current user if omitted.
     * @param {boolean} data.draft Whether the comment is a draft (defaults to true if not provided).
     * @param {number} data.annotationId The ID of the associated annotation, if any.
     * @param {number} data.parentCommentId The ID of the parent comment, if this is a reply.
     * @param {boolean} data.anonymous Whether the comment should be anonymous (defaults to false).
     * @param {Object} options Additional configuration parameters.
     * @returns {Promise<void>} A promise that resolves (with no value) once the comment is successfully added and the event is emitted.
     * @throws {Error} Throws an error if the user is not authorized to add the comment (permission check failure), or if any database operation fails.
     */
    async addComment(data, options) {
        if (data.userId !== undefined) {
            if (data.userId === 'Bot') {
                const parentComment = await this.models['comment'].getById(data.parentCommentId);
                if (!(await this.checkUserAccess(parentComment.userId))) {
                    throw Error("errors.permission.noCommentPermission");
                } else {
                    data.userId = await this.models['user'].getUserIdByName("Bot");
                    data.draft = false;
                }
            } else if (!(await this.checkUserAccess(data.userId))) {
                throw Error("errors.permission.noCommentPermission");
            }
        } else {
            data.userId = this.userId;
        }

        let newComment = {
            tags: "[]",
            draft: data.draft !== undefined ? data.draft : true,
            text: data.text !== undefined ? data.text : null,
            userId: data.userId,
            documentId: data.documentId,
            studySessionId: data.studySessionId,
            studyStepId: data.studyStepId,
            annotationId: data.annotationId !== undefined ? data.annotationId : null,
            parentCommentId: data.parentCommentId !== undefined ? data.parentCommentId : null,
            anonymous: data.anonymous !== undefined ? data.anonymous : false
        };
        const comment = await this.models['comment'].add(newComment, {transaction: options.transaction});

        // Sent after commit, so a rolled back comment (or annotation, when called from AnnotationSocket) is never shown
        options.transaction.afterCommit(async () => {
            await this.emit("commentRefresh", comment);
        });
    }

    /**
     * Send a comment to the client. 
     * 
     * Fetches a single comment by its ID and sends it to the client after verifying access rights.
     * 
     * @socketEvent commentGet
     * @param {object} data The input data from the frontend
     * @param {number} data.commentId The id of the comment
     * @param {object} options not used
     * @return {Promise<void>} A promise that resolves after the comment has been successfully sent to the client.
     * @throws {Error} Throws an error if the user does not have access to the document the comment is on, or if the comment ID does not exist in the database.
     */
    async sendComment(data, options) {
        const comment = await this.models['comment'].getById(data.commentId);
        if (!(await this.checkDocumentAccess(comment.documentId))) {
            throw new TranslatableError("errors.permission.noCommentAccess");
        }
        this.emit("commentRefresh", comment);
    }

    /**
     * Add or update a comment if it has already existed.
     * 
     * Calls either `addComment` or `updateComment` based on the presence of `commentId`.
     * 
     * @socketEvent commentUpdate
     * @param {object} data The input data from the frontend
     * @param {number} data.commentId The id of the comment
     * @param {object} options holds the transaction
     * @return {Promise<void>} A promise that resolves (with no value) once the underlying add or update operation is complete.
     * @throws {Error} Throws an error if the underlying `updateComment` or `addComment` function fails. This can be due to permission violations or database-level errors.
     */
    async addOrUpdateComment(data, options) {
        if (data.commentId) {
            await this.updateComment(data, options);
        } else {
            await this.addComment(data, options);
        }
    }

    /**
     * Retrieve the comments of a specific document that the current user may see, and send them to the client.
     * Document access is checked first; nothing is queried or emitted when it fails.
     * Study/session visibility uses the same rule as PDF export (see AnnotationSocket#canDownloadNote):
     * own comments, comments without a study session, and comments from study sessions the user can see.
     * Users with full study access receive all comments.
     *
     * @socketEvent commentGetByDocument
     * @param {object} data The input data from the frontend
     * @param {number} data.documentId The ID of the document whose comments are to be fetched; must be a positive integer.
     * @param {object} options Additional configuration parameters, not used
     * @return {Promise<void>} A promise that resolves (with no value) once the permitted comments have been sent to the client as a 'commentRefresh' event.
     * @throws {TranslatableError} `errors.documents.idRequired` if `data.documentId` is not a single positive integer;
     * `errors.permission.noCommentAccess` if the user does not have access to the document or the AnnotationSocket is not available.
     */
    async getCommentsByDocument(data, options) {
        // Validate to one id before any query: an array where-value would be read by Sequelize as IN (...).
        const documentId = positiveInt(data?.documentId);
        if (documentId === null) {
            throw new TranslatableError("errors.documents.idRequired");
        }
        if (!(await this.checkDocumentAccess(documentId))) {
            throw new TranslatableError("errors.permission.noCommentAccess");
        }
        // Apply study/session visibility on top of document access, using the same rule as PDF export.
        const annotationSocket = this.getSocket("AnnotationSocket");
        if (!annotationSocket) {
            throw new TranslatableError("errors.permission.noCommentAccess");
        }
        const [visibility, comments] = await Promise.all([
            annotationSocket.getNoteVisibility(documentId),
            this.models['comment'].getAllByKey('documentId', documentId),
        ]);
        this.emit("commentRefresh", comments.filter(comment => annotationSocket.canDownloadNote(comment, visibility)));
    }

    init() {
        this.createSocket("commentGet", this.sendComment, {}, false);
        this.createSocket("commentUpdate", this.addOrUpdateComment, {}, true);
        this.createSocket("commentGetByDocument", this.getCommentsByDocument, {}, false);
    }

}

module.exports = CommentSocket;