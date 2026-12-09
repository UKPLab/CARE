const TranslatableError = require("../../utils/TranslatableError");
const Socket = require("../Socket.js");
const {pickObjectAttributeSubset} = require("../../utils/helper/generic");
const {positiveInt} = require("../../utils/helper/positiveInt");
const {TAG_COLORS} = require("tag-colors");
const fs = require("fs");
const path = require("path");

const UPLOAD_PATH = `${__dirname}/../../../files`;

/**
 * Handle all annotation through websocket
 *
 * @author Dennis Zyska, Nils Dycke
 * @type {CollabSocket}
 * @class AnnotationSocket
 */
class AnnotationSocket extends Socket {

    /**
     * Get the annotations permitted in a PDF download after document access is validated.
     * Users with full study access receive all annotations. Other users receive their own and no-session annotations,
     * plus all annotations from a study when they participate in a collaborative study or when the
     * study is closed and they are either a participant or its owner.
     * Also see DocumentSocket#notesForClosedStudiesOrNoSession for the no-session document view.
     * That view filters by study closure only; PDF export also checks user roles. Review both when changing visibility.
     *
     * @param {number} documentId The document whose annotations should be exported.
     * @returns {Promise<{annotations: Array<Object>, hasFullAccess: boolean, visibleStudySessionIds: Set<number>}>}
     * Visible annotations and the permissions reused to filter each comment.
     */
    async getDownloadableAnnotations(documentId) {
        const [annotations, visibility] = await Promise.all([
            this.models['annotation'].getAllByKey("documentId", documentId),
            this.getNoteVisibility(documentId),
        ]);

        return {
            annotations: annotations.filter(annotation => this.canDownloadNote(annotation, visibility)),
            ...visibility,
        };
    }

    /**
     * Compute which notes of a document the current user may see, without loading the notes themselves.
     * Used by getDownloadableAnnotations and by the comment list handler, which share the same rule.
     *
     * @param {number} documentId The document whose notes are being filtered.
     * @returns {Promise<{hasFullAccess: boolean, visibleStudySessionIds: Set<number>}>} Permissions for canDownloadNote.
     */
    async getNoteVisibility(documentId) {
        const visibility = {
            hasFullAccess: await this.hasAccess("frontend.dashboard.studies.fullAccess"),
            visibleStudySessionIds: new Set(),
        };
        if (visibility.hasFullAccess) {
            return visibility;
        }

        const isCurrentUser = (userId) => Number(userId) === Number(this.userId);
        const studySteps = await this.models['study_step'].getAllByKey('documentId', documentId);
        const studyIds = [...new Set(studySteps.map(step => step.studyId).filter(id => id != null))];

        if (studyIds.length === 0) {
            return visibility;
        }

        const [studies, studySessions] = await Promise.all([
            this.models['study'].getAllByKeyValues('id', studyIds),
            this.models['study_session'].getAllByKeyValues('studyId', studyIds),
        ]);
        const participantStudyIds = new Set(
            studySessions
                .filter(session => isCurrentUser(session.userId))
                .map(session => Number(session.studyId))
        );
        const visibleStudyIds = new Set(
            studies
                .filter(study => {
                    const isParticipant = participantStudyIds.has(Number(study.id));
                    const isOwner = isCurrentUser(study.userId);

                    return (study.collab && isParticipant) || (study.closed != null && (isParticipant || isOwner));
                })
                .map(study => Number(study.id))
        );
        visibility.visibleStudySessionIds = new Set(
            studySessions
                .filter(session => visibleStudyIds.has(Number(session.studyId)))
                .map(session => Number(session.id))
        );

        return visibility;
    }

    /**
     * Apply the same PDF visibility rule to an annotation or comment after document access is validated.
     * No-session notes are shared document content, regardless of their author.
     * @param {Object} item The annotation or comment to check.
     * @param {{hasFullAccess: boolean, visibleStudySessionIds: Set<number>}} visibility Download permissions.
     * @returns {boolean} Whether the item may be exported.
     */
    canDownloadNote(item, visibility) {
        return visibility.hasFullAccess ||
            Number(item.userId) === Number(this.userId) ||
            item.studySessionId === null ||
            (item.studySessionId != null && visibility.visibleStudySessionIds.has(Number(item.studySessionId)));
    }

    /**
     * Select permitted root comments attached to downloadable annotations and their permitted replies.
     * Document-level comment threads are intentionally excluded because they have no PDF position.
     * Hidden comments and their descendants are excluded, even if a descendant would otherwise be visible.
     *
     * @param {Array<Object>} comments All comments for the document.
     * @param {Array<Object>} annotations The annotations permitted in the downloaded PDF.
     * @param {{hasFullAccess: boolean, visibleStudySessionIds: Set<number>}} visibility Download permissions.
     * @returns {Map<number, Array<Object>>} Comments grouped by annotation ID.
     */
    getDownloadableCommentsByAnnotation(comments, annotations, visibility) {
        const childrenByParentId = new Map();
        const rootCommentsByAnnotationId = new Map();

        for (const comment of comments) {
            // Only start at roots, so a reply with an annotationId cannot bypass a hidden parent.
            if (comment.annotationId != null && comment.parentCommentId == null) {
                const annotationId = Number(comment.annotationId);
                const rootComments = rootCommentsByAnnotationId.get(annotationId) || [];
                rootComments.push(comment);
                rootCommentsByAnnotationId.set(annotationId, rootComments);
            }

            if (comment.parentCommentId != null) {
                const parentId = Number(comment.parentCommentId);
                const children = childrenByParentId.get(parentId) || [];
                children.push(comment);
                childrenByParentId.set(parentId, children);
            }
        }

        const collectThread = (rootComment) => {
            const thread = [];
            const visitedCommentIds = new Set();

            const visit = (comment) => {
                const commentId = Number(comment.id);
                if (visitedCommentIds.has(commentId) || !this.canDownloadNote(comment, visibility)) {
                    return;
                }

                visitedCommentIds.add(commentId);
                thread.push(comment);
                for (const child of childrenByParentId.get(commentId) || []) {
                    visit(child);
                }
            };

            visit(rootComment);
            return thread;
        };

        return new Map(annotations.map(annotation => {
            const annotationId = Number(annotation.id);
            const rootComments = rootCommentsByAnnotationId.get(annotationId) || [];

            return [annotationId, rootComments.flatMap(collectThread)];
        }));
    }

    /**
     * Add tag names, author names, and permitted comment threads to downloadable annotations.
     * Tag and user records are loaded in batches so the query count does not grow per annotation.
     *
     * @param {Array<Object>} annotations The annotations permitted in the downloaded PDF.
     * @param {Map<number, Array<Object>>} commentsByAnnotation Permitted comments grouped by annotation ID.
     * @returns {Promise<Array<Object>>} Annotations enriched for the PDF service.
     */
    async addAnnotationMetadata(annotations, commentsByAnnotation) {
        const downloadableComments = annotations.flatMap(annotation =>
            commentsByAnnotation.get(Number(annotation.id)) || []
        );
        const tagIds = [...new Set(
            annotations.map(annotation => annotation.tagId).filter(id => id != null)
        )];
        const userIds = [...new Set(
            [...annotations, ...downloadableComments]
                .filter(item => !item.anonymous && item.userId != null)
                .map(item => item.userId)
        )];

        // Resolve metadata in two batch queries instead of querying once per annotation or comment.
        const [tags, users] = await Promise.all([
            tagIds.length > 0 ? this.models['tag'].getAllByKeyValues('id', tagIds) : [],
            userIds.length > 0 ? this.models['user'].getAllByKeyValues('id', userIds) : [],
        ]);
        const tagsById = new Map(tags.map(tag => [Number(tag.id), tag]));
        const usersById = new Map(users.map(user => [Number(user.id), user]));

        const getDisplayName = (item, itemType) => {
            if (item.anonymous) {
                return "Anonymous";
            }

            const user = usersById.get(Number(item.userId));
            if (!user) {
                console.warn(`User with ID ${item.userId} not found for ${itemType} ${item.id}`);
                return "Unknown user";
            }
            return user.userName;
        };

        return annotations.map(annotation => {
            const tag = annotation.tagId != null ? tagsById.get(Number(annotation.tagId)) : null;
            if (annotation.tagId != null && !tag) {
                console.warn(`Tag with ID ${annotation.tagId} not found for annotation ${annotation.id}`);
            }

            const comments = (commentsByAnnotation.get(Number(annotation.id)) || []).map(comment => ({
                ...comment,
                username: getDisplayName(comment, "comment"),
            }));

            return {
                ...annotation,
                tag: tag ? tag.name : null,
                tagColor: tag ? TAG_COLORS[tag.colorCode] ?? null : null,
                username: getDisplayName(annotation, "annotation"),
                comments,
            };
        });
    }

    /**
     * Send an annotation to the client by id.
     * A permission check is performed to ensure the user has access to the document containing the annotation.
     *
     * @socketEvent annotationGet
     * @param {Object} data the input data from the frontend
     * @param {Object} options Additional configuration parameters (currently unused).
     * @param {number} data.annotationId the id of the annotation
     * @return {Promise<*>} A promise that resolves (with no value) once the annotation and its comments have been processed and sent.
     * @throws {Error} Throws an error if the user does not have permission to access the document associated with the annotation.
     */
    async sendAnnotation(data, options) {
        const anno = await this.models['annotation'].getById(data.annotationId);

        if (!(await this.checkDocumentAccess(anno.documentId))) {
            throw new TranslatableError("errors.permission.noAnnotationChangePermission");
        }

        await this.loadCommentsByAnnotation(anno.id);
        this.emit("annotationRefresh", anno);
    }

    /**
     * Load all comments for a document by annotation.
     * Errors during the database operation are caught and handled internally by logging the error and sending a toast notification to the client.
     *
     * @param {number} annotationId The ID of the annotation whose comments are to be loaded.
     * @return {Promise<void>} A promise that resolves (with no value) once the comments have been sent or an error has been handled.
     */
    async loadCommentsByAnnotation(annotationId) {
        try {
            const comment = await this.models['comment'].getByKey("annotationId", annotationId);
            this.emitDoc(comment.documentId, "commentRefresh", comment);
        } catch (e) {
            this.logger.error("Error during loading of comments: " + e);
            this.sendToast("errors.annotator.commentsLoadFailedInternal", "errors.server.internalServerError", "danger");
        }
    }

    /**
     * Updates the annotations in the database. If the provided annotation is a new annotation, it will be created
     * together with its main comment in the same transaction; otherwise only the tag and the deleted flag of the
     * existing entry can change. A tag change keeps the draft state; saving or deleting the annotation ends the draft.
     * Also called by CommentSocket#updateComment, in its transaction, when the main comment of an annotation is saved or deleted.
     * The annotation is sent to everyone on the document only after the transaction commits, so a rolled back change is never shown.
     *
     * @socketEvent annotationUpdate
     * @param {Object} data the input data from the frontend
     * @param {Object} options containing transactions
     * @param options.transaction the DB transaction
     * @param {number} data.annotationId the id of the annotation to update
     * @param {number} data.documentId the id of the document (new annotations only)
     * @param {number} data.studySessionId the id of the study session (new annotations only)
     * @param {number} data.studyStepId the id of the study step (new annotations only)
     * @param {number} data.tagId the id of the tag
     * @param {string} data.selectors the selectors of the annotation (new annotations only)
     * @param {boolean} data.deleted indicates if the data is deleted (existing annotations only)
     * @param {boolean} data.anonymous indicates if the data is anonymous (new annotations only)
     * @returns {Promise<void>} A promise that resolves (with no value) once the annotation has been saved; the refresh is sent after commit.
     * @throws {Error} Throws an error if a user attempts to modify an annotation they do not have access to.
     */
    async updateAnnotation(data, options) {
        if (data.annotationId && data.annotationId !== 0) { //modify
            const origAnnotation = await this.models['annotation'].getById(data.annotationId, {transaction: options.transaction});

            if (!(await this.checkUserAccess(origAnnotation.userId))) {
                throw Error("errors.permission.noAnnotationChangePermission");
            }

            // Only these fields may change, so a client cannot move the annotation to another document, owner or session
            const changes = pickObjectAttributeSubset(data, ['tagId', 'deleted']);
            // A tag change alone keeps a draft a draft, so it stays in step with its unsaved main comment
            if (!('tagId' in changes)) {
                changes.draft = false;
            }
            const newAnno = await this.models['annotation'].updateById(data.annotationId, changes, {transaction: options.transaction});
            options.transaction.afterCommit(async () => {
                await this.emitDoc(newAnno.documentId, "annotationRefresh", newAnno);
            });
        } else { //create new
            const newAnnotation = {
                documentId: data.documentId,
                selectors: data.selectors,
                tagId: data.tagId,
                studySessionId: data.studySessionId,
                studyStepId: data.studyStepId,
                text: (data.selectors && data.selectors.target) ? data.selectors.target[0].selector[1].exact : null,
                draft: data.draft !== undefined ? data.draft : true,
                userId: this.userId,
                anonymous: data.anonymous !== undefined ? data.anonymous : false,
            };

        const annotation = await this.models['annotation'].add(newAnnotation, {transaction: options.transaction});
        await this.getSocket("CommentSocket").addComment({
            documentId: annotation.documentId,
            studySessionId: annotation.studySessionId,
            studyStepId: annotation.studyStepId,
            annotationId: annotation.id,
            anonymous: annotation.anonymous !== undefined ? data.anonymous : false,
        }, options);

            options.transaction.afterCommit(async () => {
                await this.emitDoc(annotation.documentId, "annotationRefresh", annotation);
            });
        }
    }

    /**
     * Returns the annotations of a document that the current user may see, filtered by study/session visibility,
     * and sends them to the client via an 'annotationRefresh' event. Document access is checked first; nothing is queried or sent when it fails.
     * Visibility follows the PDF export rule: own annotations, annotations without a study session, and annotations from
     * study sessions the user can see. Users with full study access receive all annotations.
     *
     * @socketEvent annotationGetByDocument
     * @param data The request data containing the document identifier.
     * @param {number} data.documentId the id of the document to retrieve the annotations for; must be a positive integer
     * @param options Additional configuration parameters (currently unused).
     * @returns {Promise<void>} A promise that resolves (with no value) once the permitted annotations have been fetched and sent to the client.
     * @throws {TranslatableError} `errors.documents.idRequired` if `data.documentId` is not a single positive integer,
     * or `errors.permission.noAnnotationChangePermission` if the user does not have access to the document.
     */
    async getAnnotationsByDoc(data, options) {
        // Validate to one id before any query: an array where-value would be read by Sequelize as IN (...).
        const documentId = positiveInt(data?.documentId);
        if (documentId === null) {
            throw new TranslatableError("errors.documents.idRequired");
        }
        if (!(await this.checkDocumentAccess(documentId))) {
            throw new TranslatableError("errors.permission.noAnnotationChangePermission");
        }
        // Apply study/session visibility on top of document access, using the same rule as PDF export.
        const {annotations} = await this.getDownloadableAnnotations(documentId);
        this.emit("annotationRefresh", annotations);
    }

    /**
     * Embed permitted annotations and comment threads into the PDF after validating document access.
     *
     * @socketEvent annotationEmbed
     * @param {Object} data - The data containing the document ID and other parameters.
     * @param {Object} options - Additional options for the embedding process.
     * @param {number} data.documentId - The ID of the document to embed annotations into.
     * @returns {Promise<Object>} The response from the PDFRPC embedAnnotations call.
     */
    async embedAnnotationsForDocument(data, options) {
        const documentSocket = this.getSocket("DocumentSocket");

        if (!documentSocket) {
            throw new TranslatableError("errors.documents.noAccess");
        }

        // Sequelize reads an array where-value as IN.
        if (!Number.isInteger(data.documentId) || data.documentId <= 0) {
            throw new TranslatableError("errors.documents.idRequired");
        }

        const document = await documentSocket.validateDocument(data.documentId, "id", true);

        // Compute study permissions once and reuse them for annotations and every comment in a thread.
        const [download, comments] = await Promise.all([
            this.getDownloadableAnnotations(document.id),
            this.models['comment'].getAllByKey("documentId", document.id),
        ]);
        const commentsByAnnotation = this.getDownloadableCommentsByAnnotation(comments, download.annotations, download);
        const annotationsWithMetadata = await this.addAnnotationMetadata(download.annotations, commentsByAnnotation);
        const filePath = path.join(UPLOAD_PATH, `${document.hash}.pdf`);

        if (!fs.existsSync(filePath)) {
            throw new TranslatableError("errors.file.pdfNotFound");
        }
        const file = fs.readFileSync(filePath);

        // Call PDFRPC to embed the annotations
        const response = await this.server.rpcs["PDFRPC"].embeddAnnotations({
            file,
            annotations: annotationsWithMetadata,
            document: document,
        });

        return {
            documentId: document.id,
            file: response,
            hash: document.hash,
        };
    }
    init() {
        this.createSocket("annotationGet", this.sendAnnotation, {}, false);
        this.createSocket("annotationUpdate", this.updateAnnotation, {}, true);
        this.createSocket("annotationGetByDocument", this.getAnnotationsByDoc, {}, false);
        this.createSocket("annotationEmbed", this.embedAnnotationsForDocument, {}, false);
    }

}

module.exports = AnnotationSocket;
