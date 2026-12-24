const fs = require("fs");
const Socket = require("../Socket.js");
const Delta = require('quill-delta');
const {docTypes} = require("../../db/models/document.js");
const {inject} = require("../../utils/helper/generic");
const path = require("path");
const {getTextPositions} = require("../../utils/helper/text.js");
const {enqueueDocumentTask} = require("../../utils/helper/queue.js");
const {dbToDelta} = require("editor-delta-conversion");
const Validator = require("../../utils/Validator.js");
const {Op} = require('sequelize');
const {applyTemplateToDocument} = require("../../utils/helper/documentTemplate.js");
const {generateError} = require("../../utils/helper/generic.js");
const TranslatableError = require("../../utils/TranslatableError");
const i18n = require("../../utils/i18n.js");
const {getEmailContent} = require("../../utils/helper/email.js");
const documentQueue = require("../../utils/helper/queue.js");
const {positiveInt} = require("../../utils/helper/positiveInt.js");

const UPLOAD_PATH = `${__dirname}/../../../files`;

/**
 * Handle all document through websocket
 *
 * Loading the document through websocket
 *
 * @author Dennis Zyska, Juliane Bechert, Manu Sundar Raj Nandyal, Linyin Huang, Zheyu Zhang
 * @type {DocumentSocket}
 * @class DocumentSocket
 */
class DocumentSocket extends Socket {

    constructor(socket, server, models) {
        super(socket, server, models);
        this.validator = new Validator(this.server, this.models);
    }

    /**
     * Check if user has rights to read the document data
     *
     * The user has access to the document if:
     *
     * - The document is public
     * - The document is owned by the user
     * - The user is an admin
     * - The document is used in a study where the user is a participant
     *
     * @param documentId The ID of the document for which access is being checked.
     * @returns {Promise<boolean>} A promise that resolves with `true` if the user has access, and `false` otherwise.
     */
    async checkDocumentAccess(documentId) {
        const doc = await this.models['document'].getById(documentId);

        if (doc && (doc.public || doc.userId === this.userId || await this.isAdmin())) {
            return true;
        }

        const study_steps = await this.models['study_step'].getAllByKey('documentId', documentId);
        const study_ids = study_steps.map(step => step.studyId);
        const study_sessions = await this.models['study_session'].getAllByKey('studyId', study_ids );
        const studies = await this.models['study'].getAllByKey('id',study_ids);

        // check if the document is used in a study where the user is the owner of the study
        for (const study of studies) {
            if (study.userId === this.userId) {
                return true;
            }
        }
        
        // check if the document is used in a study where the user is a participant
        for (const session of study_sessions) {
            if (session.userId === this.userId || await this.hasAccess("frontend.dashboard.studies.fullAccess")) {
                return true;
            }
        }


        return false;
    }

    /**
     * Session ids for studies that use this document and are already closed.
     * A note with no study session stays included. A note from an open study does not.
     * @param {number} documentId
     * @returns {Promise<number[]>}
     */
    async closedStudySessionIds(documentId) {
        const studySteps = await this.models['study_step'].getAllByKey('documentId', documentId);
        const studyIds = studySteps.map(step => step.studyId);
        const closedStudies = (await this.models['study'].getAllByKeyValues('id', studyIds)).filter(study => study.closed !== null);
        const closedStudyIds = closedStudies.map(study => study.id);
        return (await this.models['study_session'].getAllByKeyValues('studyId', closedStudyIds)).map(session => session.id);
    }

    /**
     * Notes and comments with no study session, or from a closed study.
     * Used by getData() when no study session is supplied, after document access is validated.
     * Also see AnnotationSocket#getDownloadableAnnotations: PDF export additionally checks user roles.
     * Review both methods when changing visibility; their policies are not yet unified.
     *
     * @param {number} documentId The ID of the document whose notes and comments are loaded.
     * @returns {Promise<Object>} A promise that resolves with annotations, comments, and allComments.
     */
    async notesForClosedStudiesOrNoSession(documentId) {
        // These three reads do not need each other's results.
        const [annotations, allComments, closedSessionIds] = await Promise.all([
            this.models['annotation'].getAllByKey('documentId', documentId),
            this.models['comment'].getAllByKey('documentId', documentId),
            this.closedStudySessionIds(documentId),
        ]);
        const keep = (row) => row.studySessionId === null || closedSessionIds.includes(row.studySessionId);
        return {
            annotations: annotations.filter(keep),
            comments: allComments.filter(keep),
            allComments,
        };
    }

    /**
     * Validate document existence and access
     * Unified check for: 1) database record exists  2) user has access  3) file exists on disk
     * 
     * @param {number|string} identifier - documentId or documentHash
     * @param {string} identifierType - 'id' or 'hash'
     * @param {boolean} checkFile - whether to check file existence (default: true)
     * @returns {Promise<Object>} - validated document object
     * @throws {Error} - if validation fails, with error.code set to the error code
     */

    async validateDocument(identifier, identifierType = 'id', checkFile = true) {
        let document;
        let errorCode = "UNKNOWN"
        let errorMessage = ""

        if (identifierType === 'hash') {
            document = await this.models['document'].getByHash(identifier);
        } else {
            document = await this.models['document'].getById(identifier);
        }

        // Check if document exists in database (deleted or never existed)
        if (!document || document.deleted) {
            throw generateError("DOCUMENT_NOT_FOUND", "errors.documents.doesNotExistOrDeleted");
        }

        // Check user access permission
        if (!(await this.checkDocumentAccess(document.id))) {
            throw generateError("ACCESS_DENIED", "errors.documents.noAccess");
        }

        // Check if file exists on disk (optional, skip for metadata-only operations)
        if (checkFile && document.type === this.models['document'].docTypes.DOC_TYPE_PDF) {
            const filePath = `${UPLOAD_PATH}/${document.hash}.pdf`;
            const filename = filePath.split("/").pop();
            if (!fs.existsSync(filePath)) {
                throw new TranslatableError("errors.documents.fileMissingFromServer", {filename}, "FILE_MISSING");
            }
        }
        return document;
    }

    /**
     * Upload a document from the dashboard. Keep this permission check separate
     * from addDocument, which is also used by assignment and Moodle uploads.
     *
     * @param {Object} data - The document upload data (see addDocument for fields).
     * @param {Object} options - The options object containing the transaction.
     * @returns {Promise<Object>} The result of addDocument.
     * @throws {TranslatableError} If the user lacks frontend.dashboard.documents.upload access.
     */
    async uploadDocument(data, options) {
        if (!(await this.hasAccess("frontend.dashboard.documents.upload"))) {
            throw new TranslatableError("errors.documents.noUploadAccess");
        }
        // Only admins may upload a document for another user
        if (data.userId && data.userId !== this.userId && !(await this.checkUserAccess(data.userId))) {
            throw new TranslatableError("errors.documents.noUploadAccess");
        }
        return this.addDocument(data, options);
    }

    /**
     * Uploads the given data object as a document.
     *
     * Stores the given pdf file in the files path and creates an entry in the database.
     *
     * @param {Object} data - The data object containing the document details.
     * @param {string} data.name - The name of the document.
     * @param {Buffer} data.file - The binary content of the document.
     * @param {boolean} data.importAnnotations - indicates whether to import annotations from the PDF (optional).
     * @param {number} data.submissionId - The submission that the document will belong to.
     * @param {number} [data.userId] - The ID of the user who owns the document (optional).
     * @param {number} [data.projectId] - The ID of the project the document belongs to (optional).
     * @param {boolean} [data.isUploaded] - Indicates if the document is uploaded by an admin (optional).
     * @param {Object} options - The options object containing the transaction.
     * @returns {Promise<void>}
     */
    async addDocument(data, options) {
        let doc = null;
        let target = "";
        let annotations = [];
        let errors = [];

        if (!data['file']) {
            throw new TranslatableError("errors.file.noFileUploaded");
        }

        const fileType = data['name'].substring(data['name'].lastIndexOf(".")).toLowerCase();
        if (![".pdf", ".delta", ".json", ".zip"].includes(fileType)) {
            throw new TranslatableError("errors.file.invalidFileType");
        }

        if (fileType === ".delta") {
            // Handle HTML and MODAL document types
            const documentType = data.type === docTypes.DOC_TYPE_MODAL ? docTypes.DOC_TYPE_MODAL : docTypes.DOC_TYPE_HTML;

            doc = await this.models["document"].add({
                type: documentType,
                name: data.name.replace(/.delta$/, ""),
                userId: data.userId ?? this.userId,
                uploadedByUserId: this.userId,
                projectId: data.projectId,
                originalFilename: data.name,
            }, {transaction: options.transaction});

            target = path.join(UPLOAD_PATH, `${doc.hash}.delta`);
            fs.writeFileSync(target, data.file);

            const deltaContent = JSON.parse(data.file.toString());

            // Create initial database entry for document edits 
            const initialEdit = {
                documentId: doc.id,
                userId: data.userId ?? this.userId,
                studySessionId: null,
                studyStepId: null,
                draft: false,
                offset: 0,
                operationType: 0,
                span: deltaContent.ops.reduce((span, op) => span + (op.insert ? op.insert.length : 0), 0),
                text: deltaContent.ops.map(op => op.insert).join(''),
                attributes: null,
            };

            await this.models["document_edit"].add(initialEdit, {transaction: options.transaction});
        } else if (fileType === ".zip") {
            doc = await this.models["document"].add(
                {
                    type: docTypes.DOC_TYPE_ZIP,
                    name: data.name.replace(/.zip$/, ""),
                    userId: data.userId ?? this.userId,
                    uploadedByUserId: this.userId,
                    readyForReview: data.isUploaded ?? false,
                    projectId: data.projectId,
                    submissionId: data.submissionId
                },
                {transaction: options.transaction}
            );

            target = path.join(UPLOAD_PATH, `${doc.hash}.zip`);
            fs.writeFileSync(target, data.file);
        } else if (fileType === ".pdf") {
            doc = await this.models["document"].add({
                type: docTypes.DOC_TYPE_PDF,
                name: data.name.replace(/.pdf$/, ""),
                userId: data.userId ?? this.userId,
                uploadedByUserId: this.userId,
                readyForReview: data.isUploaded ?? false,
                projectId: data.projectId,
                submissionId: data.submissionId,
                originalFilename: data.name,
            }, {transaction: options.transaction});
            target = path.join(UPLOAD_PATH, `${doc.hash}.pdf`);
            try {
                const {file} = await this.server.rpcs["PDFRPC"].deleteAllAnnotations({
                    file: data.file,
                    document: doc
                });
                if (!file) {
                    // Use TranslatableError so the catch below sees `.key` and does not embed this i18n key as a plain-text param.
                    throw new TranslatableError( "errors.documents.annotationDeleteOriginalFailed");
                }

                fs.writeFileSync(target, file);
            } catch (annotationRpcErr) {
                this.logger.warn("Failed to delete annotations from PDF", annotationRpcErr);
                if (annotationRpcErr.key) {
                    errors.push({
                        message: annotationRpcErr.key,
                        params: annotationRpcErr.params,
                    });
                } else if (typeof annotationRpcErr.message === "string" && i18n.hasKey(annotationRpcErr.message)) {
                    errors.push({message: annotationRpcErr.message});
                } else {
                    errors.push({message: "errors.documents.annotationDeleteFailedGeneric"});
                }
                fs.writeFileSync(target, data.file);
            }

            if (data["importAnnotations"]) {
                try {
                    const annotationData = await this.server.rpcs["PDFRPC"].getAnnotations({
                        file: data['file'],
                        document: doc,
                        fileType: fileType,
                        wholeText: data.wholeText
                    });

                    if (annotationData.annotations.length !== 0) {
                        for (const extracted of annotationData.annotations) {
                            let textPositions;
                            try {
                                textPositions = getTextPositions(extracted.text, data.wholeText);
                            } catch (error) {
                                if (TranslatableError.is(error)) {
                                    errors.push({
                                        message: error.key,
                                        params: {text: extracted.text, ...(error.params || {})},
                                    });
                                    continue;
                                }
                                errors.push({
                                    message: "errors.documents.textPositionExtractionFailed",
                                    params: {text: extracted.text},
                                });
                                continue;
                            }

                            const selectors = {
                                target: [{
                                    selector: [
                                        {
                                            type: "TextPositionSelector",
                                            start: textPositions.start,
                                            end: textPositions.end
                                        },
                                        {
                                            type: "TextQuoteSelector",
                                            exact: extracted.text || "",
                                            prefix: textPositions.prefix || "",
                                            suffix: textPositions.suffix || ""
                                        },
                                        {
                                            type: "PagePositionSelector",
                                            number: extracted.page + 1
                                        }
                                    ]
                                }]
                            };

                            try {
                                const newAnnotation = {
                                    documentId: doc.id,
                                    selectors: selectors,
                                    tagId: 1, //always use the same tag for all annotations
                                    studySessionId: doc.studySessionId,
                                    studyStepId: doc.studyStepId,
                                    text: extracted.text || null,
                                    draft: false,
                                    userId: this.userId,
                                    anonymous: false,
                                };
                                const annotation = await this.models['annotation'].add(newAnnotation, {transaction: options.transaction});
                                annotations.push(annotation);
                                let newComment = {
                                    documentId: annotation.documentId,
                                    studySessionId: annotation.studySessionId,
                                    studyStepId: annotation.studyStepId,
                                    annotationId: annotation.id,
                                    parentCommentId: data.parentCommentId !== undefined ? data.parentCommentId : null,
                                    anonymous: false,
                                    tags: "[]",
                                    draft: false,
                                    text: extracted.comment || null,
                                    userId: this.userId
                                };
                                await this.models['comment'].add(newComment, {transaction: options.transaction});

                            } catch (annotationErr) {
                                if (annotationErr.key) {
                                    errors.push({
                                        message: annotationErr.key,
                                        params: annotationErr.params,
                                    });
                                } else if (typeof annotationErr.message === "string" && i18n.hasKey(annotationErr.message)) {
                                    errors.push({message: annotationErr.message});
                                } else {
                                    errors.push({message: "errors.documents.annotationAddFailed"});
                                }
                                continue;
                            }
                        }
                    }
                } catch (annotationRpcErr) {
                    errors.push({message: "errors.documents.automaticAnnotationExtractionFailed"});
                }
            }
        }
        options.transaction.afterCommit(() => {
            this.emit("documentRefresh", doc);
        });
        return {doc, annotations, errors};
    }

    /**
     * Updates a document's properties after verifying the current user has ownership rights.
     *
     * @param data The data object containing the new document object.
     * @param {number} data.id The ID of the document to be updated.
     * @param options The options object containing the transaction.
     * @return {Promise<void>} A promise that resolves (with no value) once the update operation is complete and the 'afterCommit' hook is registered.
     */
    async updateDocument(data, options) {
        const doc = await this.models['document'].getById(data['id']);
        if (!(await this.checkUserAccess(doc.userId))) {
            throw new TranslatableError("errors.documents.updateNotAllowed");
        }

        const newDocument = await this.models['document'].updateById(doc.id, data);
        options.transaction.afterCommit(async () => {
            this.emit("documentRefresh", await this.updateCreatorName(newDocument));
        });

    }

    /**
     * Creates a new HTML-based document record in the database.
     *
     * @param {Object} data The data for the new document.
     * @param {string} data.name The name of the new document.
     * @param {number} data.type The type identifier for the document (e.g., HTML, MODAL).
     * @param {number} [data.templateId] Optional template ID to pre-fill document content (Type 4: Document - General).
     * @param {Object} options The options object containing the transaction.
     * @returns {Promise<Object>} A promise that resolves with the newly created document's database record.
     */
    async createDocument(data, options) {
        const doc = await this.models["document"].add({
            name: data.name,
            type: data.type,
            userId: this.userId,
            projectId: data.projectId
        }, {transaction: options.transaction});

        // If templateId provided and document is HTML/MODAL type, resolve template and write content
        if (data.templateId && (doc.type === docTypes.DOC_TYPE_HTML || doc.type === docTypes.DOC_TYPE_MODAL)) {
            await applyTemplateToDocument(
                doc,
                data.templateId,
                this.models,
                {transaction: options.transaction, logger: this.server.logger}
            );
        } 

        options.transaction.afterCommit(() => {
            this.emit("documentRefresh", doc);
        });
        return doc;
    }

    /**
     * Refresh all documents. Fetches a list of documents and emits them to the client via a 'documentRefresh' event.
     * The scope of the documents sent depends on the user's administrative rights and the provided parameters.
     *
     * - Non-admins will only receive their own documents.
     * - Admins can receive all documents, or filter for a specific user's documents.
     *
     * @param {Object} data The data object containing the request parameters.
     * @param {number} [data.userId] For administrators only. If provided, fetches documents belonging to this specific user ID. If omitted, all documents are fetched.
     * @param {Object} [options] Additional configuration parameters (currently unused).
     * @returns {Promise<void>} A promise that resolves (with no value) once the document list has been successfully fetched and emitted.
     */
    async refreshAllDocuments(data, options) {
        data.userId = data.userId || null;
        if (await this.isAdmin()) {
            if (data.userId) {
                this.emit("documentRefresh", await this.models['document'].getAllByKey("userId", data.userId));
            } else {
                this.emit("documentRefresh", await this.models['document'].getAll());
            }
        } else {
            this.emit("documentRefresh", await this.models['document'].getAllByKey("userId", this.userId));
        }
    }

    /**

     * Send document by hash.
     *
     * Fetches a document by its hash, checks for user access, and then either sends the document
     * or a "toast" error message to the client.
     *
     * @socketEvent documentGetByHash
     * @param {object} data The data object containing the document hash.
     * @param {string} data.documentHash The hash of the document to send.
     * @param {object} options The options object containing the transaction.
     * @returns {Promise<void>} A promise that resolves (with no value) once the operation (either sending the document or a toast) is complete.
     */
    async sendByHash(data, options) {
        const documentHash = data.documentHash;
        const document = await this.validateDocument(documentHash, 'hash', true)
        this.emit("documentRefresh", document);
    }

    /**
     * Send merged deltas (from disk and database) to client (for HTML documents)
     *
     * @param {object} data The request data containing the document identifier.
     * @param {number} data.documentId  The ID of the document to send deltas for.
     * @param {object} options The options for the transaction.
     * @returns {Promise<void>} A promise that resolves with the final, composed Delta object representing the document's current state.
     * @throws {Error} Throws an error if:
     *  The user does not have access to the document,
     *  The document is not of a supported type (HTML or MODAL).
     */
    async sendDocumentDeltas(data, options) {
        const documentId = data.documentId;
        const doc = await this.models['document'].getById(documentId);

        if (await this.checkDocumentAccess(doc.id)) {
            if (doc.type === this.models['document'].docTypes.DOC_TYPE_HTML || doc.type === this.models['document'].docTypes.DOC_TYPE_MODAL) {
                const deltaFilePath = `${UPLOAD_PATH}/${doc.hash}.delta`;
                let delta = new Delta();

                if (fs.existsSync(deltaFilePath)) {
                    delta = await this.loadDocument(deltaFilePath);
                } else {
                    this.logger.warn("No delta file found for document: " + documentId);
                }

                const edits = await this.models['document_edit'].findAll({
                    where: {documentId: documentId, studySessionId: null, draft: true},
                    raw: true
                });

                const dbDelta = dbToDelta(edits);
                delta = delta.compose(dbDelta);

                this.socket.emit("documentFileMerged", {document: doc, deltas: delta});
                return delta;
            } else {
                throw new TranslatableError("errors.documents.nonHtmlModalUnsupported");
            }
        } else {
            throw new TranslatableError("errors.documents.noAccess");
        }

    }

    /**
     * Load document delta from disk (for HTML documents)
     * This method reads the delta file from the disk and returns it as a Delta object.
     *
     * @param {string} filePath The absolute path to the delta file to be loaded.
     * @returns {Promise<Delta>}  A promise that resolves with a new Delta object representing the file's content.
     *  @throws {Error} Throws an error if the file cannot be read (e.g., file not found, permissions error) or if the file content is not valid JSON.
     */
    async loadDocument(filePath) {
        try {
            const data = await new Promise((resolve, reject) => {
                fs.readFile(filePath, 'utf8', (err, data) => {
                    if (err) {
                        return reject(err);
                    }
                    resolve(data);
                });
            });

            try {
                const delta = new Delta(JSON.parse(data));
                return delta;
            } catch (parseErr) {
                throw parseErr;
            }
        } catch (error) {
            throw error;
        }
    }

    /**
     * Save document delta to disk and mark edits as applied (for HTML documents)
     * This method saves the combined delta of the document on the disk and updates the edits in the database to mark them as applied.
     *
     * @param {number} documentId The ID of the document to save.
     * @returns {Promise<void>} A promise that resolves (with no value) upon successful completion. Note: The function returns early without error if the document ID is not found.
     * @throws {Error} Throws an error if:
     *  The document is not of a supported type (HTML or MODAL),
     *  Reading from or writing to the filesystem fails for reasons other than the initial file not existing,
     *  Any of the underlying database operations (`getById`, `findAll`, `update`) fail.
     */
    async saveDocument(documentId) {
        // closeDocument leaves undefined slots in openComponents, so the disconnect loop can pass undefined
        if (!documentId) {
            this.logger.error(`Document with ID ${documentId} not found.`);
            return;
        }
        // One save per document at a time, in the same queue as the base document's edits (key as in editDocument).
        // Two saves can no longer read the same drafts or write over each other's file.
        // Never call this from a task that runs in that queue: it would wait for itself.
        const key = `${documentId}-null-null`;
        return documentQueue.enqueueDocumentTask(this.server.documentQueues, key, () => this.saveDocumentNow(documentId));
    }

    /**
     * Merges the draft edits of a base document into its .delta file. Call it only through saveDocument.
     *
     * @param {number} documentId The ID of the document to save.
     * @returns {Promise<void>}
     */
    async saveDocumentNow(documentId) {
        const doc = await this.models['document'].getById(documentId);
        if (!doc) {
            this.logger.error(`Document with ID ${documentId} not found.`);
            return;
        }

        if (doc.type === this.models['document'].docTypes.DOC_TYPE_HTML || doc.type === this.models['document'].docTypes.DOC_TYPE_MODAL) {

            const edits = await this.models['document_edit'].findAll({
                where: {documentId: documentId, studySessionId: null, draft: true},
                raw: true
            });

            const newDelta = new Delta(dbToDelta(edits));
            const deltaFilePath = `${UPLOAD_PATH}/${doc.hash}.delta`;

            let oldDelta = new Delta();
            try {
                const oldDeltaContent = await fs.promises.readFile(deltaFilePath, 'utf8');
                oldDelta = new Delta(JSON.parse(oldDeltaContent));
            } catch (err) {
                if (err.code !== 'ENOENT') {
                    throw err;
                }
            }

            const mergedDelta = oldDelta.compose(newDelta);

            await fs.promises.writeFile(deltaFilePath, JSON.stringify(mergedDelta, null, 2), 'utf8');

            await this.models['document_edit'].update(
                {draft: false},
                {where: {id: edits.map(edit => edit.id)}}
            );

            this.logger.info("Deltas file updated successfully.");
        } else {
            throw new TranslatableError("errors.documents.nonHtmlModalUnsupportedUppercase");
        }
    }


    /**
     * Remove the userId from rows of other users. Without it, no creator_name is added either.
     * Users with full study access get the rows unchanged.
     *
     * @param {Object[]} rows Rows with a userId, e.g. study sessions
     * @returns {Promise<Object[]>} The rows as the current user may see them
     */
    async hideOtherUsers(rows) {
        if (await this.hasAccess("frontend.dashboard.studies.fullAccess")) {
            return rows;
        }
        return rows.map((row) => {
            if (row.userId === this.userId) {
                return row;
            }
            const {userId, ...rowWithoutUser} = row;
            return rowWithoutUser;
        });
    }

    /**
     * Hide who voted on anonymous comments. Votes on other comments stay unchanged.
     *
     * @param {Object[]} votes Comment votes
     * @param {Object[]} comments The comments the votes belong to
     * @returns {Promise<Object[]>} The votes as the current user may see them
     */
    async hideAnonymousVoters(votes, comments) {
        const anonymousIds = new Set(comments.filter((comment) => comment.anonymous).map((comment) => comment.id));
        const isAnonymous = (vote) => anonymousIds.has(vote.commentId);
        return [
            ...votes.filter((vote) => !isAnonymous(vote)),
            ...await this.hideOtherUsers(votes.filter(isAnonymous)),
        ];
    }

    /**
     *  Fetches and sends a comprehensive set of data related to a document, with behavior
     * that varies significantly based on the document type and user context.
     *
     * For HTML documents, it defers to `this.getDocument`. For other types, it sends
     * annotations, comments, votes, and tags based on the following logic:
     *
     * - If a `studySessionId` is provided and the study is collaborative, it sends data from ALL participants.
     * - If a `studySessionId` is provided and the study is NOT collaborative, it sends data for the CURRENT session only.
     * - If no `studySessionId` is provided, it sends data from closed studies or data not linked to any session.
     *
     * @param {Object} data The request data specifying the context.
     * @param {number} data.documentId The ID of the document to fetch data for.
     * @param {number} data.studySessionId The ID of the current study session, if applicable.
     * @param {number} data.studyStepId The ID of the current study step, required when a `studySessionId` is provided.
     * @param {Object} options Additional configuration parameters (passed down to sub-methods).
     * @returns {Promise<void>} A promise that resolves (with no value) once all relevant data has been fetched and emitted to the client.
     */
    async getData(data, options) {
        if (!data.documentId) {
            throw new TranslatableError("errors.documents.idRequired");
        }
        
        const document = await this.validateDocument(data.documentId, 'id', true);

        // Access to the document is not enough to read a study session on it
        if (data.studySessionId) {
            const session = {studySessionId: positiveInt(data.studySessionId)};
            const readable = session.studySessionId !== null
                && (await this.filterReadableRows([session], await this.getStudySessionReaders([session]))).length > 0;
            if (!readable) {
                throw new TranslatableError("errors.documents.noAccess");
            }
        }

        if (document.type === this.models['document'].docTypes.DOC_TYPE_HTML) {
            await this.getDocument({...data, "history": true}, options);
        } else {

            if (data.studySessionId && data.studySessionId !== 0) {
                const studySession = await this.models['study_session'].getById(data.studySessionId);
                const study = await this.models['study'].getById(studySession.studyId);
                
                // Check if showAllDocumentAnnotations is enabled in study step configuration
                let showAllDocumentAnnotations = false;
                if (data.studyStepId) {
                    const studyStep = await this.models['study_step'].getById(data.studyStepId);
                    showAllDocumentAnnotations = studyStep?.configuration?.settings?.showAllDocumentAnnotations ?? true;
                }

                if (study.collab) {

                    // send studySessions
                    const studySessions = await this.models['study_session'].getAllByKey('studyId', study.id);
                    this.emit("study_sessionRefresh", study.anonymize
                        ? await this.hideOtherUsers(studySessions)
                        : studySessions);

                    // send annotations - if showAllDocumentAnnotations is true, include document annotations in OR condition
                    let annotations;
                   
                    annotations = await Promise.all(studySessions.map(async s => {
                        const whereCondition = showAllDocumentAnnotations ? {
                            [Op.or]: [
                                {'studySessionId': s.id, 'studyStepId': data.studyStepId},
                                {'documentId': data.documentId, 'studySessionId': null, 'studyStepId': null}
                            ]
                        } : {'studySessionId': s.id, 'studyStepId': data.studyStepId};
                        
                        return await this.models['annotation'].findAll({
                            where: whereCondition,
                            raw: true
                        });
                    }));
                    annotations = annotations.flat(1);
                
                    this.emit("annotationRefresh", annotations);

                    // send comments - if showAllDocumentAnnotations is true, include document comments in OR condition
                    let comments;
                    comments = await Promise.all(studySessions.map(async s => {
                        const whereCondition = showAllDocumentAnnotations ? {
                            [Op.or]: [
                                {'studySessionId': s.id, 'studyStepId': data.studyStepId},
                                {'documentId': data.documentId, 'studySessionId': null, 'studyStepId': null}
                            ]
                        } : {'studySessionId': s.id, 'studyStepId': data.studyStepId};
                        
                        return await this.models['comment'].findAll({
                            where: whereCondition,
                            raw: true
                        });
                    }));
                    comments = comments.flat(1);
                    this.emit("commentRefresh", comments);

                    // send comment votes (get votes for all comments)
                    const commentIds = Array.isArray(comments) ? comments.map(c => c.id) : [];
                    const commentVotes = await this.models['comment_vote'].getAllByKeyValues('commentId', commentIds);
                    this.emit("comment_voteRefresh", await this.hideAnonymousVoters(commentVotes, comments));

                    const tagIds = new Set(Array.isArray(annotations) ? annotations.map(a => a.tagId) : []);
                    this.emit("tagRefresh", await this.models['tag'].getAllByKeyValues('id', Array.from(tagIds)));

                } else {
                    // Non-collab study - check showAllDocumentAnnotations
                    let annotations;
                    const annotationWhereCondition = showAllDocumentAnnotations ? {
                        [Op.or]: [
                            {'studySessionId': data.studySessionId, 'studyStepId': data.studyStepId},
                            {'documentId': data.documentId, 'studySessionId': null, 'studyStepId': null}
                        ]
                    } : {'studySessionId': data.studySessionId, 'studyStepId': data.studyStepId};
                    
                    annotations = await this.models['annotation'].findAll({
                        where: annotationWhereCondition,
                        raw: true
                    });

                    this.emit("annotationRefresh", annotations);

                    let comments;
                    const commentWhereCondition = showAllDocumentAnnotations ? {
                        [Op.or]: [
                            {'studySessionId': data.studySessionId, 'studyStepId': data.studyStepId},
                            {'documentId': data.documentId, 'studySessionId': null, 'studyStepId': null}
                        ]
                    } : {'studySessionId': data.studySessionId, 'studyStepId': data.studyStepId};
                    
                    comments = await this.models['comment'].findAll({
                        where: commentWhereCondition,
                        raw: true
                    });
                    this.emit("commentRefresh", comments);

                    // send comment votes (get votes for all comments)
                    const commentIds = Array.isArray(comments) ? comments.map(c => c.id) : [];
                    const commentVotes = await this.models['comment_vote'].getAllByKeyValues('commentId', commentIds);
                    this.emit("comment_voteRefresh", await this.hideAnonymousVoters(commentVotes, comments));

                    const tagIds = new Set(Array.isArray(annotations) ? annotations.map(a => a.tagId) : []);
                    this.emit("tagRefresh", await this.models['tag'].getAllByKeyValues('id', Array.from(tagIds)));

                }
            } else {

                // send comments and annotations for closed studies and without study session
                const {annotations: closedAnnotations, comments: closedComments, allComments} = await this.notesForClosedStudiesOrNoSession(data.documentId);

                this.emit("annotationRefresh", closedAnnotations);
                this.emit("commentRefresh", closedComments);
                const commentVotes = await this.models['comment_vote'].getAllByKeyValues('commentId', allComments.map(c => c.id));
                this.emit("comment_voteRefresh", await this.hideAnonymousVoters(commentVotes, allComments), false);

                const tagIds = new Set(closedAnnotations.flat(1).map(a => a.tagId));
                this.emit("tagRefresh", await this.models['tag'].getAllByKeyValues('id', Array.from(tagIds)));
            }

        }


    }

    /**
     * Makes a document publicly accessible by setting its 'public' flag to true.
     * This operation is only permitted if the current user has access rights to the document's owner.
     * Upon success, it emits a 'documentRefresh' event with the updated document.
     *
     * @socketEvent documentPublish
     * @param {object} data The data object containing the document identifier.
     * @param {number} data.documentId The ID of the document to publish.
     * @param {object} options The options object containing the transaction.
     * @return {Promise<void>} A promise that resolves (with no value) once the document is successfully published and the event is emitted.
     * @throws {Error} Throws an error if the user does not have permission to publish the document, or if any underlying database operation fails.
     */
    async publishDocument(data, options) {
        const documentId = data.documentId;
        const doc = await this.models['document'].getById(documentId)

        if (await this.checkUserAccess(doc.userId)) {
            this.emit("documentRefresh", await this.models['document'].updateById(doc.id, {public: true}));
        } else {
            throw new TranslatableError("errors.documents.noAccess");
        }
    }

    /**
     * Edits the document based on the provided data.
     *
     * This method is called when the client requests to edit a document. It first checks if the user has access to the document,
     * and if so, it applies the edits to the document and sends the updated document to the client.
     *
     * @socketEvent documentEdit
     * @param {Object} data The data payload containing the edits and their context.
     * @param {number} data.documentId The ID of the document being edited.
     * @param {Array<Object>} data.ops An array of edit operations, where each object represents a single change (e.g., insert, delete).
     * @param {number} [data.studySessionId] If provided, associates the edits with a study session and suppresses the client-side event emission.
     * @param {number} [data.studyStepId] If provided, associates the edits with a specific study step.
     * @param {Object} options The options object containing the transaction.
     * @param {Object} options.transaction A Sequelize DB transaction object to ensure all edits are added atomically.
     * @returns {Promise<void>} A promise that resolves (with no value) once all edits have been processed and saved.
     */
    async editDocument(data, options) {
        const {documentId, studySessionId, studyStepId, ops} = data;

        // Generate queue key for this document context
        const key = `${documentId}-${studySessionId || 'null'}-${studyStepId || 'null'}`;

        return enqueueDocumentTask(this.server.documentQueues, key, async () => {
            const bulkEdits = ops.map((op, idx) => ({
                userId: this.userId,
                draft: true,
                documentId,
                studySessionId: studySessionId || null,
                studyStepId: studyStepId || null,
                order: idx + 1,
                ...op
            }));

            const savedEdits = await this.models['document_edit'].bulkCreate(
                bulkEdits,
                {
                    transaction: options.transaction
                }
            );

            const appliedEdits = savedEdits.map(se => ({
                ...se.get({plain: true}),
                applied: true,
                sender: this.socket.id
            }));

            if (studySessionId !== null) {
                this.logger.debug(`Edits for document ${documentId} with study session ${studySessionId} saved in the database only.`);
                return;
            }

            options.transaction.afterCommit(() => {
                this.emitDoc(documentId, "document_editRefresh", appliedEdits);
            });

        });
    }

    /**
     * Open the document and track it, if not already tracked
     *
     * This method adds the document to the list of open documents, being tracked by the socket.
     *
     * @param {object} data The data object containing the documentId.
     * @param {number} documentId The ID of the document to open and track.
     * @param {object} options Additional configuration parameters
     * @returns {Promise<void>} A promise that resolves (with no value) once the document is being tracked.
     */
    async openDocument(data, options) {
        if (!this.socket.openComponents.editor.includes(data.documentId)) {
            this.socket.openComponents.editor.push(data.documentId);  // Track the document
        }
    }

    /**
     * Get Moodle submissions from an assignment.
     * This function acts as a wrapper, forwarding the request to the MoodleRPC service.
     *
     * @param {Object} data The data required for fetching the submission information.
     * @param {Object} data.options The configuration object for the Moodle API connection.
     * @param {number} data.options.courseID The ID of the Moodle course.
     * @param {number} data.options.assignmentID The ID of the Moodle assignment.
     * @param {string} data.options.apiKey The Moodle API token required for authentication.
     * @param {string} data.options.apiUrl The base URL of the Moodle instance.
     * @param {Object} [options] Additional configuration parameters (currently unused).
     * @returns {Promise<Object[]>} A promise that resolves with an array of submission objects returned from the Moodle service.
     */
    async documentGetMoodleSubmissions(data, options) {
        const submissions = await this.server.rpcs["MoodleRPC"].getSubmissionInfosFromAssignment({
            options: {
                courseID: Number(data.options.courseID),
                assignmentID: Number(data.options.assignmentID),
                apiKey: data.options.apiKey,
                apiUrl: data.options.apiUrl,
            },
        });

        return await this.checkSubmissionsExist(submissions);
    }

    /**
     * Check a list of submissions if they have already existed in the database by extId
     *
     * @param data The data object containing the submissions to check at least extId key is required
     * @param options The options object
     * @returns {Promise<Array<Object>>} An array of objects containing the status of the submissions
     */
    async checkSubmissionsExist(data, options) {
        const extIds = data.map((s) => s.submissionId);
        const existingExtIds = await this.models["submission"].filterExistingExtIds(extIds);
        const duplicateExtIds = existingExtIds.map((item) => item.extId);
        return await inject(data, (extId) => duplicateExtIds.includes(extId), "exists", "submissionId");
    }

    /**
     * Downloads multiple submission files from Moodle URLs, creating a local document record for each one.
     * Each file is processed in its own database transaction to ensure atomicity. Progress is reported
     * to the client via a socket event after each file is processed.
     *
     * @author Linyin Huang, Yiwei Wang
     * @param {Object} data - The input data from the frontend
     * @param {Array<Object>} data.submissions - The submissions from Moodle
     * @param {Object} data.options - The configuration options (e.g., API key, URL) passed to the Moodle RPC service
     * @param {string} data.progressId - The unique ID used for reporting progress back to the frontend.
     * @param {number} data.group - The group number to be assigned to the submissions
     * @param {number} data.validationConfigurationId - Configuration ID referring to the validation schema
     * @param {Object} options - Additional configuration parameters
     * @param {Object} options.transaction - Sequelize DB transaction options
     * @returns {Promise<Array<T>>} - The results of the processed submissions
     * @throws {Error} - If the download fails, if the assignment ID is invalid, or if saving to server fails
     */
    async downloadMoodleSubmissions(data, options) {
        const downloadedSubmissions = [];
        const downloadedErrors = [];
        const downloadedWarnings = [];
        const submissions = data.submissions || [];
        const assignmentId = data.assignmentId || null;
        // Validate assignment once before the loop (if provided)
        let assignment = null;
        if (assignmentId) {
            assignment = await this.models["assignment"].getById(assignmentId, {});
            if (!assignment) {
                throw new TranslatableError( "errors.assignment.notFound", {assignmentId});
            }
        }

        for (const submission of submissions) {
            // Create a new transaction for each submission
            const transaction = await this.server.db.sequelize.transaction();
            let tempFiles = [];

            try {
                // 1. Download files to temporary location
                tempFiles = await this.validator.downloadFilesToTemp(submission.files, data.options);

                // 2. Validate files
                const validationResult = await this.validator.validateSubmissionFiles(tempFiles, data.validationConfigurationId? data.validationConfigurationId : (assignment ? assignment.validationConfigurationId : null));

                if (!validationResult.success) {
                    if (validationResult.params) {
                        throw new TranslatableError( validationResult.message, validationResult.params);
                    }
                    throw new TranslatableError(validationResult.message || "errors.validation.validationFailedGeneric");
                }

                // 3. Determine previousSubmissionId
                let previousSubmissionId = null;
                if (assignmentId) {
                    const assignmentSubmissions = await this.models["submission"].findAll({
                        where: { assignmentId, userId: submission.userId, deleted: false },
                        raw: true,
                        transaction,
                    });

                    // Check revision limit (-1 = unlimited)
                    if (assignment && assignment.maxRevisions !== -1 && assignmentSubmissions.length >= assignment.maxRevisions + 1) {
                        throw new TranslatableError( "errors.assignment.revisionLimitReached", {
                            userId: submission.userId,
                            submissionCount: assignmentSubmissions.length,
                            maxRevisions: assignment.maxRevisions,
                        });
                    }

                    const childByParentId = new Map();
                    for (const s of assignmentSubmissions) {
                        if (s.previousSubmissionId) {
                            childByParentId.set(s.previousSubmissionId, s.id);
                        }
                    }

                    const parentIds = new Set(assignmentSubmissions.filter((s) => s.previousSubmissionId).map((s) => s.previousSubmissionId));
                    const chainTails = assignmentSubmissions.filter((s) => !parentIds.has(s.id)).map((s) => s.id);

                    if (chainTails.length > 0) {
                        previousSubmissionId = chainTails.sort((a, b) => b - a)[0];
                    }
                } else {
                    const previousSubmission = await this.models["submission"].getParentSubmission(submission.userId, submission.projectId, true, {transaction});
                    previousSubmissionId = previousSubmission ? previousSubmission.id : null;
                }

                // 4. Only if validation passes, create submission and save documents
                const submissionEntry = await this.models["submission"].add(
                    {
                        userId: submission.userId,
                        createdByUserId: this.userId,
                        extId: submission.submissionId,
                        previousSubmissionId,
                        projectId: submission.projectId,
                        assignmentId: assignmentId || null,
                        name: submission.name ?? null,
                        description: submission.description ?? null,
                        validationConfigurationId: assignment ? assignment.validationConfigurationId : (data.validationConfigurationId || null),
                    },
                    {transaction}
                );

                const documentIds = [];
                for (const file of tempFiles) {
                    const {doc} = await this.addDocument(
                        {
                            file: file.content,
                            name: file.fileName,
                            userId: submission.userId,
                            isUploaded: true,
                            submissionId: submissionEntry.id,
                            projectId: submissionEntry.projectId
                        },
                        {transaction}
                    );
                    documentIds.push(doc.id);
                }

                let topicStatus = "missing";
                let topicMessage = "No published topic allocation found for this Moodle user.";
                const topicAllocation = submission.topicAllocation || null;
                if (topicAllocation) {
                    try {
                        const topicValue = topicAllocation.topicName ?? topicAllocation.topic ?? null;
                        await this.getSocket("DocumentMetadataSocket").attachMappedMetadataToDocuments({
                            documentIds,
                            userId: submission.userId,
                            row: { topic: topicValue },
                            mappings: [{ sourceField: "topic", metaKey: "topic" }],
                            fileName: null,
                        }, {transaction});
                        topicStatus = "attached";
                        topicMessage = `Attached topic "${topicValue}".`;
                    } catch (metadataError) {
                        topicStatus = "warning";
                        topicMessage = `Imported submission, but failed to attach topic metadata: ${metadataError.message}`;
                        downloadedWarnings.push({
                            submissionId: submission.submissionId,
                            userId: submission.userId,
                            userExtId: submission.userExtId,
                            firstName: submission.firstName,
                            lastName: submission.lastName,
                            message: topicMessage,
                        });
                    }
                } else {
                    downloadedWarnings.push({
                        submissionId: submission.submissionId,
                        userId: submission.userId,
                        userExtId: submission.userExtId,
                        firstName: submission.firstName,
                        lastName: submission.lastName,
                        message: topicMessage,
                    });
                }

                transaction.afterCommit(() => {
                    this.broadcastTransactionChanges(transaction);
                });
                await transaction.commit();

                downloadedSubmissions.push({
                    submissionId: submissionEntry.id,
                    documentIds,
                    topicStatus,
                    topicMessage,
                    topicName: topicAllocation?.topicName || null,
                });
            } catch (err) {
                this.logger.error(err.message);
                await transaction.rollback();
                downloadedErrors.push({
                    userId: submission.userId,
                    userExtId: submission.userExtId,
                    firstName: submission.firstName,
                    lastName: submission.lastName,
                    message: err.key
                        || (typeof err.message === "string" && i18n.hasKey(err.message) ? err.message : "errors.server.unknownError"),
                    params: err.params,
                });
            }

            // update frontend progress
            this.socket.emit("progressUpdate", {
                id: data.progressId,
                current: submissions.indexOf(submission) + 1,
                total: submissions.length,
            });
        }

        return {downloadedSubmissions, downloadedErrors, downloadedWarnings};
    }

    /**
     * Send submission upload/reupload notification emails to assignment owner and submitter.
     *
     * @author Mohammad Elwan
     * @param {Object} data - The input data for sending the notification
     * @param {number} data.assignmentId - Assignment ID linked to the submission
     * @param {number} data.submissionId - Submission ID that was created/replaced
     * @param {number} data.submitterUserId - User ID of the person who uploaded
     * @param {string} data.eventType - Upload event type ('first_upload' or 'reupload')
     * @returns {Promise<void>}
     */
    async sendSubmissionUploadEmail(data) {
        const {assignmentId, submissionId, submitterUserId, eventType} = data;
        const assignment = await this.models["assignment"].getById(assignmentId);
        if (!assignment) {
            this.server.logger.warn(`Cannot send submission upload email: assignment ${assignmentId} not found`);
            return;
        }

        if (assignment.notifyOnSubmissionUpload === false) {
            return;
        }

        const submission = await this.models["submission"].getById(submissionId);
        const eventLabel = eventType === "reupload" ? "Reuploaded" : "Uploaded";
        const eventLabelLower = eventType === "reupload" ? "reuploaded" : "uploaded";
        const emailContext = {
            assignmentName: assignment.name,
            assignmentId: assignment.id,
            submissionId: submission?.id ?? submissionId,
            eventType: eventLabelLower,
            eventLabel,
            eventLabelLower,
            timestamp: submission?.createdAt
                ? new Date(submission.createdAt).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                })
                : "",
        };

        const owner = await this.models["user"].getById(assignment.userId);
        if (!owner || !owner.email) {
            this.server.logger.warn(`Cannot send submission upload email: assignment owner ${assignment.userId} has no email`);
        } else {
            const ownerEmailContent = await getEmailContent(
                "email.template.submissionUpload",
                "submissionUpload",
                {
                    userId: assignment.userId,
                    ...emailContext,
                },
                this.models,
                this.logger
            );

            await this.server.sendMail(owner.email, ownerEmailContent.subject, ownerEmailContent.body, {isHtml: ownerEmailContent.isHtml});
        }

        if (!submitterUserId || submitterUserId === assignment.userId) {
            return;
        }

        const submitter = await this.models["user"].getById(submitterUserId);
        if (!submitter || !submitter.email) {
            this.server.logger.warn(`Cannot send submission upload confirmation email: submitter ${submitterUserId} has no email`);
            return;
        }

        const submitterEmailContent = await getEmailContent(
            "email.template.submissionUploadConfirmation",
            "submissionUploadConfirmation",
            {
                userId: submitterUserId,
                ...emailContext,
            },
            this.models,
            this.logger
        );

        await this.server.sendMail(submitter.email, submitterEmailContent.subject, submitterEmailContent.body, {isHtml: submitterEmailContent.isHtml});
    }

    /**
     * Upload a single submission to the DB.
     *
     * @author Linyin Huang
     * @param {Object} data - The input data from the frontend
     * @param {number} data.userId - The ID of the user who owns the submission
     * @param {Array<Object>} data.files - The submissions files
     * @param {number} data.group - The group number to be assigned to the submissions
     * @param {number} data.validationConfigurationId - Configuration ID referring to the validation schema
      * @param {string|null} [data.name] - Optional submission name.
      * @param {string|null} [data.description] - Optional submission description.
     * @param {boolean} [data.sendNotificationEmails] - Admin replacements only: send the upload emails (default false)
     * @param {Object} options - Additional configuration parameters
     * @param {Object} options.transaction - Sequelize DB transaction options
     * @returns {Promise<Array<T>>} - The result of the processed submission
     * @throws {Error} - If the upload fails, or if saving to server fails
     */
    async uploadSingleSubmission(data, options) {
        const {files, userId, group, validationConfigurationId, projectId, assignmentId, submissionId, name, description, sendNotificationEmails} = data;
        const transaction = options.transaction;
        try {
            const result = await this.validator.validateSubmissionFiles(files, validationConfigurationId);

            if (!result.success) {
                if (result.params) {
                    throw new TranslatableError( result.message, result.params);
                }
                throw new TranslatableError(result.message || "errors.validation.validationFailedGeneric");
            }

            if (assignmentId && submissionId) {
                return await this.replaceAssignmentSubmission(
                    {
                        files,
                        userId,
                        group,
                        validationConfigurationId,
                        projectId,
                        assignmentId,
                        submissionId,
                        name,
                        description,
                        sendNotificationEmails,
                    },
                    {transaction}
                );
            }

            let previousSubmissionId = null;
            let resolvedProjectId = projectId;

            if (assignmentId) {
                const assignment = await this.models["assignment"].getById(assignmentId, {transaction});
                if (!assignment) {
                    throw new TranslatableError( "errors.assignment.notFound", {assignmentId});
                }
                resolvedProjectId = resolvedProjectId ?? assignment.projectId ?? null;

                const assignmentSubmissions = await this.models["submission"].findAll({
                    where: {
                        assignmentId,
                        userId,
                        deleted: false,
                    },
                    raw: true,
                    transaction,
                });

                const submissionById = new Map(assignmentSubmissions.map((submission) => [submission.id, submission]));
                const childByParentId = new Map();
                for (const submission of assignmentSubmissions) {
                    if (submission.previousSubmissionId) {
                        childByParentId.set(submission.previousSubmissionId, submission.id);
                    }
                }

                const parentIds = new Set();
                for (const submission of assignmentSubmissions) {
                    if (submission.previousSubmissionId) {
                        parentIds.add(submission.previousSubmissionId);
                    }
                }

                const chainTails = assignmentSubmissions
                    .filter((submission) => !parentIds.has(submission.id))
                    .map((submission) => submission.id);

                if (chainTails.length > 0) {
                    previousSubmissionId = chainTails.sort((a, b) => b - a)[0];
                }

                if (assignment.maxRevisions !== null && assignment.maxRevisions !== undefined && assignment.maxRevisions !== -1 && previousSubmissionId) {
                    let chainDepth = 0;
                    let currentId = previousSubmissionId;
                    const visited = new Set();

                    while (currentId && submissionById.has(currentId) && !visited.has(currentId)) {
                        visited.add(currentId);
                        chainDepth += 1;
                        currentId = submissionById.get(currentId).previousSubmissionId;
                    }

                    if (chainDepth >= assignment.maxRevisions + 1) {
                        throw new TranslatableError( "errors.assignment.maxRevisionsReached", {
                            currentCount: chainDepth,
                            maxRevisions: assignment.maxRevisions,
                        });
                    }
                }
            } else {
                const previousSubmission = await this.models["submission"].getParentSubmission(userId, resolvedProjectId, true, {transaction});
                previousSubmissionId = previousSubmission ? previousSubmission.id : null;
            }



            const submission = await this.models["submission"].add({
                userId,
                group,
                validationConfigurationId,
                createdByUserId: this.userId,
                previousSubmissionId,
                projectId: resolvedProjectId,
                assignmentId: assignmentId || null,
                name: name ?? null,
                description: description ?? null,
            }, {transaction});
            for (const file of files) {
                await this.addDocument(
                    {
                        file: file.content,
                        name: file.fileName,
                        userId: userId,
                        isUploaded: true,
                        submissionId: submission.id,
                        projectId: resolvedProjectId,
                    },
                    {transaction}
                );
            }

            if (assignmentId) {
                // Schedule post-upload work after commit without blocking the socket ack,
                // so the upload modal can close while email/triggers run in the background.
                transaction.afterCommit(() => {
                    setImmediate(async () => {
                        try {
                            await this.sendSubmissionUploadEmail({
                                assignmentId,
                                submissionId: submission.id,
                                submitterUserId: userId,
                                eventType: "first_upload",
                            });
                        } catch (emailError) {
                            this.server.logger.error("Failed to send submission upload email:", emailError);
                        }

                        try {
                            await this.server.triggers.addEvent("submission.uploaded", {
                                assignmentId,
                                submissionId: submission.id,
                                userId,
                                projectId,
                                timestamp: submission.createdAt,
                            });
                        } catch (triggerError) {
                            this.server.logger.error("Failed to queue submission upload triggers:", triggerError);
                        }
                    });
                });
            }
        } catch (error) {
            this.logger.error(error);
            // Preserve i18n keys/params from the original error; wrapping it would turn keys into "Error: ...".
            throw error;
        }
    }

    /**
     * Replace an existing assignment submission by creating a new one,
     * deleting the old one, and reconnecting submission chain pointers.
     * Admins may replace even when the assignment is closed or past its deadline.
     *
     * @param {Object} data - The input data for the replacement
     * @param {Array<Object>} data.files - The new submission files to upload
     * @param {number} data.userId - The ID of the user who owns the submission
     * @param {number} data.group - The group number to be assigned to the submission
     * @param {number} data.validationConfigurationId - Configuration ID referring to the validation schema
     * @param {number} data.assignmentId - The ID of the assignment the submission belongs to
     * @param {number} data.submissionId - The ID of the existing submission to replace
     * @param {string|null} [data.name] - Optional submission name; falls back to the old submission's name
     * @param {string|null} [data.description] - Optional submission description; falls back to the old submission's description
     * @param {boolean} [data.sendNotificationEmails] - Admins only: send the reupload emails (default false); non-admins always send
     * @param {Object} options - Additional configuration parameters
     * @param {Object} options.transaction - Sequelize DB transaction options
     * @returns {Promise<Object>} An object containing replacedSubmissionId and newSubmissionId
     * @throws {Error} If the assignment or submission is not found, the assignment is closed or past its deadline (non-admins only), the user lacks permission, or a linked document is used in a study
     */
    async replaceAssignmentSubmission(data, options) {
        const {files, userId, group, validationConfigurationId, projectId, assignmentId, submissionId, name, description, sendNotificationEmails} = data;
        const transaction = options.transaction;
        const isAdmin = await this.isAdmin();
        // Admin replacements send emails only when explicitly requested; others always send.
        const shouldSendEmails = !isAdmin || sendNotificationEmails === true;

        const assignment = await this.models["assignment"].getById(assignmentId, {transaction});
        if (!assignment) {
            throw new TranslatableError( "errors.assignment.notFound", {assignmentId});
        }

        // Admins may replace after the assignment is closed or past its deadline (e.g. to fix
        // wrong files); the replace re-runs the submission.uploaded triggers.
        if (!isAdmin) {
            this.models["assignment"].assertSubmissionChangesAllowed(
                assignment,
                "errors.documents.replaceAssignmentClosed"
            );
        }

        const oldSubmission = await this.models["submission"].findOne({
            where: {
                id: submissionId,
                assignmentId,
                userId,
                deleted: false,
            },
            raw: true,
            transaction,
        });

        if (!oldSubmission) {
            throw new TranslatableError( "errors.submission.notFoundForAssignment", {submissionId});
        }
        const resolvedProjectId = projectId ?? oldSubmission.projectId ?? assignment.projectId ?? null;

        const isOwner = this.userId === oldSubmission.userId;
        const hasRight = await this.hasAccess('frontend.dashboard.assignments.replaceDeleteSubmissions');
        if (!isOwner && !hasRight) {
            throw new TranslatableError("errors.documents.replaceNotAllowed");
        }

        const oldSubmissionDocuments = await this.models["document"].findAll({
            where: {
                submissionId: oldSubmission.id,
                deleted: false,
            },
            raw: true,
            transaction,
        });
        const hasStudyLinkedDocument = oldSubmissionDocuments.some(
            (document) => Number(document.studyUsageCount || 0) > 0
        );
        if (hasStudyLinkedDocument) {
            throw new TranslatableError("errors.documents.replaceDocumentsUsedInStudies");
        }

        const newSubmission = await this.models["submission"].add({
            userId,
            group: group ?? oldSubmission.group,
            validationConfigurationId,
            createdByUserId: this.userId,
            previousSubmissionId: oldSubmission.previousSubmissionId || null,
            projectId: resolvedProjectId,
            assignmentId,
            name: name ?? oldSubmission.name ?? null,
            description: description ?? oldSubmission.description ?? null,
        }, {transaction});

        // Reconnect revisions that pointed to the replaced submission.
        const childRevision = await this.models["submission"].findOne({
            where: {
                previousSubmissionId: oldSubmission.id,
                assignmentId,
                userId,
                deleted: false,
            },
            raw: true,
            transaction,
        });

        if (childRevision) {
            await this.models["submission"].updateById(
                childRevision.id,
                { previousSubmissionId: newSubmission.id },
                { transaction }
            );
        }

        for (const file of files) {
            await this.addDocument(
                {
                    file: file.content,
                    name: file.fileName,
                    userId,
                    isUploaded: true,
                    submissionId: newSubmission.id,
                    projectId: resolvedProjectId,
                },
                {transaction}
            );
        }

        // Delete the old submission last: its files are removed from disk immediately,
        // so if adding the new files fails, the old files are still there.
        await this.models["submission"].deleteById(oldSubmission.id, { force: true, transaction, individualHooks: true });

        // Schedule post-reupload work after commit without blocking the socket ack,
        // so the upload modal can close while email/triggers run in the background.
        transaction.afterCommit(() => {
            setImmediate(async () => {
                if (shouldSendEmails) {
                    try {
                        await this.sendSubmissionUploadEmail({
                            assignmentId: assignment.id,
                            submissionId: newSubmission.id,
                            submitterUserId: userId,
                            eventType: "reupload",
                        });
                    } catch (emailError) {
                        this.server.logger.error("Failed to send submission reupload email:", emailError);
                    }
                }

                try {
                    await this.server.triggers.addEvent("submission.uploaded", {
                        assignmentId: assignment.id,
                        submissionId: newSubmission.id,
                        userId,
                        timestamp: newSubmission.createdAt,
                        eventType: "reupload",
                    });
                } catch (triggerError) {
                    this.server.logger.error("Failed to queue submission reupload triggers:", triggerError);
                }
            });
        });

        return {
            replacedSubmissionId: oldSubmission.id,
            newSubmissionId: newSubmission.id,
        };
    }

    /**
     * Send a document to the client
     *
     * This method checks if the user has access to the document and then retrieves and sends the document data.
     * For HTML documents, it fetches and combines draft edits with the existing content before sending.
     *
     * @param {Object} data The data required to fetch the document and its specific version.
     * @param {number} data.documentId The ID of the document to retrieve.
     * @param {number} data.studySessionId The ID of the study session, used to scope document edits.
     * @param {number} data.studyStepId The ID of the study step, used to scope document edits.
     * @param {boolean} data.history If true, emits the edit history instead of returning composed content.
     * @param {Object} options Additional configuration parameters.
     * @param {Object} options.transaction A Sequelize DB transaction object (passed to underlying functions).
     * @returns {Promise<{document: Document, deltas: Delta}|{document: Document, file: Buffer}>} A promise that resolves with an object containing the document metadata and its content, which is either a Quill Delta object for HTML types or a file Buffer for other types.
     * @throws {Error} Throws an error under the following conditions:
     *  If the user does not have access to the requested document,
     *  If the document's delta file (.delta) for an HTML document is missing from the filesystem,
     *  If the document's PDF file (.pdf) for a PDF document is missing from the filesystem.
     */
    async getDocument(data, options) {
        // Unified validation (checks db record, access, and file existence)
        const document = await this.validateDocument(data['documentId'], 'id', true);

        if (document.type === this.models['document'].docTypes.DOC_TYPE_HTML || document.type === this.models['document'].docTypes.DOC_TYPE_MODAL) {
            const deltaFilePath = `${UPLOAD_PATH}/${document.hash}.delta`;
            
            let delta = await this.loadDocument(deltaFilePath);

            if (data.history) {
                const edits = await this.models['document_edit'].findAll({
                    where: {
                        documentId: document.id,
                        studySessionId: data.studySessionId,
                        studyStepId: data.studyStepId
                    },
                    raw: true
                });

                this.emit("document_editRefresh", edits);
            } else {
                if (data['studySessionId'] == null && data['studyStepId'] == null) {
                    // Get the edits for the base document
                    const edits = await this.models['document_edit'].findAll({
                        where: {
                            documentId: document.id,
                            studySessionId: data['studySessionId'],
                            studyStepId: data['studyStepId'],
                            draft: true
                        },

                    });

                    delta = delta.compose(dbToDelta(edits));
                    return {document: document, deltas: delta};
                } else {
                    // Get the edits for the base document
                    const edits = await this.models['document_edit'].findAll({
                        where: {
                            documentId: document.id,
                        },
                        order: [['createdAt', 'ASC']]
                    });

                    return {
                        document: document,
                        deltas: delta.compose(dbToDelta(edits
                            .filter(edit => edit.draft &&
                                (edit.studySessionId === data['studySessionId'] || edit.studySessionId === null)))),
                        firstVersion: delta.compose(dbToDelta(edits
                            .filter(edit =>
                                (edit.studySessionId === data['studySessionId'] &&
                                    (edit.studyStepId === null || edit.studyStepId < data['studyStepId'])))),
                        ),
                    };
                }
            }
        } else {
            const extensionMap = {
                [docTypes.DOC_TYPE_ZIP]: ".zip",
            }

            const fileExtension = extensionMap[document.type] || ".pdf";
            const filePath = `${UPLOAD_PATH}/${document.hash}${fileExtension}`;

            if (!fs.existsSync(filePath)) {
                throw new TranslatableError( "errors.documents.fileNotFoundByName", {fileName: `${document.hash}${fileExtension}`});
            }

            let file = fs.readFileSync(filePath); // Buffer
            return {document, file};
        }
    }

    /**
     * Close the document and save it if necessary.
     *
     * This method saves the document if there is no study session and removes the document from the list of open documents.
     *
     * @param {object} data The data object containing documentId and studySessionId.
     * @param {number} data.documentId The ID of the document to close.
     * @param {number} data.studySessionId The ID of the study session.
     * @param {object} options Additional configuration parameters.
     * @returns {Promise<void>} A promise that resolves (with no value) once the document has been processed.
     */
    async closeDocument(data, options) {
        if (data.studySessionId === null) {
            await this.saveDocument(data.documentId);
        }
        const index = this.socket.openComponents.editor.indexOf(data.documentId);
        if (index > -1) {
            this.socket.openComponents.editor[index] = undefined; // Remove the document ID
        }
    }

    /**
     * Helper method to get the previous step ID for a given study step ID
     *
     * @param {number} studyStepId The ID of the study step
     * @returns {Promise<number|null>} The ID of the previous study step, or null if not found
     */
    async getPreviousStepId(studyStepId) {
        const step = await this.models['study_step'].getById(studyStepId);

        if (!step) return null;

        let previousStepId = step.studyStepPrevious;

        if (!previousStepId) return null;

        const previousStep = await this.models['study_step'].getById(previousStepId);

        if (previousStep &&
            previousStep.stepType === step.stepType &&
            previousStep.documentId === step.documentId) {
            return previousStep.id;
        }

        return null;
    }


    /**
     * Parse and validate document, optional study session, and optional study step identifiers for document_data handlers.
     *
     * @param {Object} data Incoming socket payload.
     * @param {number} data.documentId The ID of the associated document.
     * @param {number|null} [data.studySessionId] Optional ID of the associated study session.
     * @param {number|null} [data.studyStepId] Optional ID of the associated study step.
     * @returns {{documentId: number, studySessionId: number|null, studyStepId: number|null}} Normalized identifiers.
     * @throws {TranslatableError} When `documentId` is missing/invalid or optional IDs are not positive integers.
     */
    parseDocumentDataContext(data) {
        const documentId = positiveInt(data?.documentId);
        if (!documentId) {
            throw new TranslatableError("errors.documents.idRequired");
        }

        const hasStudySessionId = data?.studySessionId !== null && data?.studySessionId !== undefined;
        const studySessionId = hasStudySessionId ? positiveInt(data.studySessionId) : null;
        if (hasStudySessionId && !studySessionId) {
            throw new TranslatableError("errors.studies.studySession.notFound");
        }

        const hasStudyStepId = data?.studyStepId !== null && data?.studyStepId !== undefined;
        const studyStepId = hasStudyStepId ? positiveInt(data.studyStepId) : null;
        if (hasStudyStepId && !studyStepId) {
            throw new TranslatableError("errors.templates.resolveContextStudyStepNotFound");
        }

        return {documentId, studySessionId, studyStepId};
    }

    /**
     * Validate step existence, step-document match, and session-study consistency for document_data access.
     *
     * @param {Object} params Validation parameters.
     * @param {number} params.documentId Normalized document ID.
     * @param {Object|null} params.studySession Loaded study session record, or null.
     * @param {number|null} params.studyStepId Normalized study step ID, or null.
     * @param {boolean} [params.allowUnsteppedAnyDoc=false] Whether privileged callers may omit `studyStepId` for any accessible document.
     * @param {Object} [params.queryOptions={}] Sequelize query options (e.g. transaction).
     * @returns {Promise<void>} Resolves when the step/document/session relationship is valid.
     * @throws {TranslatableError|Error} When the step is missing/deleted, mismatches the document or session study, or an unstepped session query targets an unrelated document.
     */
    async validateDocumentDataStep({documentId, studySession, studyStepId, allowUnsteppedAnyDoc = false, queryOptions = {}}) {
        if (studyStepId !== null) {
            const studyStep = await this.models["study_step"].getById(studyStepId, queryOptions);
            if (!studyStep || studyStep.deleted) {
                throw new TranslatableError("errors.templates.resolveContextStudyStepNotFound");
            }
            if (Number(studyStep.documentId) !== documentId) {
                throw new TranslatableError("errors.templates.resolveContextStepDocumentMismatch");
            }
            if (studySession && Number(studyStep.studyId) !== Number(studySession.studyId)) {
                throw new TranslatableError("errors.templates.resolveContextSessionStepMismatch");
            }
        } else if (studySession && !allowUnsteppedAnyDoc) {
            const matchingStep = await this.models["study_step"].findByStudyAndDocument(
                studySession.studyId,
                documentId,
                queryOptions
            );
            if (!matchingStep) {
                throw generateError("ACCESS_DENIED", "errors.documents.noAccess");
            }
        }
    }

    /**
     * Retrieve document data for a particular document/study_session/study_step from the document_data table.
     *
     * Validates document access, session read permission (owner, study creator, assignment owner after
     * study closure or session finish, full-study-access reviewer, or admin), and step-document-session consistency.
     *
     * @param {Object} data The data payload containing the retrieval parameters.
     * @param {number} data.documentId The ID of the associated document.
     * @param {number|null} [data.studySessionId] The ID of the associated study session.
     * @param {number|null} [data.studyStepId] The ID of the associated study step.
     * @param {string|null} [data.key] Optional key filter for the data being retrieved (e.g., 'assessment_results').
     * @param {boolean} [data.partialMatch=false] Whether to match `key` by prefix.
     * @param {Object} [options={}] Additional configuration for the operation.
     * @param {Object} [options.transaction] A Sequelize DB transaction object to ensure atomicity.
     * @returns {Promise<Object>} A promise that resolves with a key/value map of matching `document_data` rows.
     * @throws {TranslatableError|Error} When input fields are invalid, referenced entities or files are missing, or the caller lacks read access.
     */
    async getDocumentData(data, options = {}) {
        const {documentId, studySessionId, studyStepId} = this.parseDocumentDataContext(data);

        if (data?.key !== undefined && data?.key !== null && data?.key !== "" && typeof data.key !== "string") {
            throw new TranslatableError("errors.validation.requiredFieldMissing", {fieldKey: "key"}, "VALIDATION_ERROR");
        }

        await this.validateDocument(documentId, "id", true);

        const isAdmin = await this.isAdmin();
        const hasFullStudyAccess = isAdmin || await this.hasAccess("frontend.dashboard.studies.fullAccess");
        const queryOptions = options.transaction ? {transaction: options.transaction} : {};

        let studySession = null;
        if (studySessionId !== null) {
            studySession = await this.models["study_session"].getById(studySessionId, queryOptions);
            if (!studySession || studySession.deleted) {
                throw new TranslatableError("errors.studies.studySession.notFound");
            }
            const isSessionOwner = Number(studySession.userId) === Number(this.userId);
            if (!isSessionOwner && !hasFullStudyAccess) {
                const study = await this.models["study"].getById(studySession.studyId, queryOptions);
                const isStudyCreator = Boolean(
                    study &&
                    !study.deleted &&
                    (study.createdByUserId != null
                        ? Number(study.createdByUserId) === Number(this.userId)
                        : Number(study.userId) === Number(this.userId))
                );
                // Assignment owners (students) may read TA session reviews only after closure or session finish.
                const isAssignmentOwnerAfterReview = Boolean(
                    study &&
                    !study.deleted &&
                    study.createdByUserId != null &&
                    Number(study.userId) === Number(this.userId) &&
                    (study.closed != null || studySession.end != null)
                );
                if (!isStudyCreator && !isAssignmentOwnerAfterReview) {
                    throw generateError("ACCESS_DENIED", "errors.ai.sessionAccessDenied");
                }
            }
        } else if (!hasFullStudyAccess) {
            throw generateError("ACCESS_DENIED", "errors.documents.noAccess");
        }

        await this.validateDocumentDataStep({
            documentId,
            studySession,
            studyStepId,
            allowUnsteppedAnyDoc: hasFullStudyAccess,
            queryOptions,
        });

        const documentData = await this.models["document_data"].findForContext(
            {
                documentId,
                studySessionId,
                studyStepId,
                key: data?.key || null,
                partialMatch: Boolean(data?.partialMatch),
            },
            queryOptions
        );

        return documentData.reduce((acc, item) => {
            acc[item.key] = item.value;
            return acc;
        }, {});
    }

    /**
     * Uploads review links to a Moodle assignment as feedback comments.
     *
     * @param {Object} data The data required for uploading login data.
     * @param {Object} data.options The options object containing the API key and URL of the Moodle instance.
     * @param {number} data.options.courseID The ID of the course to fetch users from.
     * @param {number} data.options.assignmentID The ID of the Moodle assignment.
     * @param {string} data.options.apiKey The API token for the Moodle instance
     * @param {string} data.options.apiUrl The URL of the Moodle instance.
     * @param {Array<Object>} data.feedback An array of objects containing the feedback to send
     * @returns {Promise<Object>} A promise that resolves when the passwords have been uploaded.
     */
    async publishReviewLinks(data) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.documents.noReviewLinkUploadPermission");
        }
        return await this.server.rpcs["MoodleRPC"].publishAssignmentTextFeedback({
            options: data.options,
            feedback: data.feedback,
        });
    }


    /**
     * Replace the PDF or ZIP file of an existing document on disk.
     *
     * Keeps the same document id and hash. Used by admins to correct a wrong
     * submission file without creating a new document. For PDFs, existing CARE
     * annotations and comments on the document are removed.
     *
     * @author Mohammad Elwan
     * @param {Object} data - The input data from the frontend
     * @param {number} data.documentId - The ID of the document to replace
     * @param {Buffer} data.file - The binary content of the replacement file
     * @param {string} data.name - The original filename (used to check the extension)
     * @param {Object} options - Additional configuration parameter
     * @param {Object} options.transaction - Sequelize DB transaction options
     * @returns {Promise<Object>}
     * @throws {Error} - If the user is not an admin or the file type does not match the document
     */
    async replaceDocumentFile(data, options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.documents.replaceFileNoPermission");
        }

        if (!data || !data.file) {
            throw new TranslatableError("errors.file.noFileUploaded");
        }

        if (!data.documentId) {
            throw new TranslatableError("errors.documents.idRequired");
        }

        if (!data.name || typeof data.name !== "string") {
            throw new TranslatableError("errors.documents.replaceFileNameRequired");
        }

        const document = await this.validateDocument(data.documentId, "id", false);
        const extensionMap = {
            [docTypes.DOC_TYPE_PDF]: ".pdf",
            [docTypes.DOC_TYPE_ZIP]: ".zip",
        };
        const expectedExtension = extensionMap[document.type];

        if (!expectedExtension) {
            throw new TranslatableError("errors.documents.replaceOnlyPdfZip");
        }

        const fileExtension = data.name.substring(data.name.lastIndexOf(".")).toLowerCase();
        if (fileExtension !== expectedExtension) {
            throw new TranslatableError("errors.documents.replaceTypeMismatch", {
                expected: expectedExtension,
                actual: fileExtension || "-",
            });
        }

        if (document.type === docTypes.DOC_TYPE_PDF) {
            await this.clearDocumentAnnotations(document.id, options);
        }

        const target = path.join(UPLOAD_PATH, `${document.hash}${expectedExtension}`);
        await this.writeReplacementFile(document, data.file, target, expectedExtension, options);

        return {
            documentId: document.id,
            hash: document.hash,
            message: i18n.translateMaybeKey("errors.documents.replaceSuccess", {
                extension: expectedExtension,
                documentId: document.id,
            }),
            key: "errors.documents.replaceSuccess",
            params: {
                extension: expectedExtension,
                documentId: document.id,
            },
        };
    }

    /**
     * Soft-delete CARE annotations and comments for a document.
     * Matches the cascade used when a PDF document is deleted.
     *
     * @author Mohammad Elwan
     * @param {number} documentId - The document whose annotations should be removed
     * @param {Object} options - Additional configuration parameter
     * @param {Object} options.transaction - Sequelize DB transaction options
     * @returns {Promise<void>}
     */
    async clearDocumentAnnotations(documentId, options) {
        const annotations = await this.models["annotation"].getAllByKey(
            "documentId",
            documentId,
            {transaction: options.transaction}
        );
        const uniqueAnnotationIds = [...new Set((annotations || []).map((annotation) => annotation.id))];
        for (const annotationId of uniqueAnnotationIds) {
            await this.models["annotation"].deleteById(annotationId, {transaction: options.transaction});
        }

        const comments = await this.models["comment"].getAllByKey(
            "documentId",
            documentId,
            {transaction: options.transaction}
        );
        const uniqueCommentIds = [...new Set((comments || []).map((comment) => comment.id))];
        for (const commentId of uniqueCommentIds) {
            await this.models["comment"].deleteById(commentId, {transaction: options.transaction});
        }
    }

    /**
     * Prepare replacement file bytes (best-effort PDFRPC strip for PDFs).
     *
     * @author Mohammad Elwan
     * @param {Object} document - The document record
     * @param {Buffer} fileData - The uploaded file content
     * @param {string} expectedExtension - The expected file extension
     * @returns {Promise<Buffer>} Bytes to write after the DB transaction commits
     */
    async prepareReplacementFileBytes(document, fileData, expectedExtension) {
        if (expectedExtension !== ".pdf") {
            return fileData;
        }

        try {
            const {file} = await this.server.rpcs["PDFRPC"].deleteAllAnnotations({
                file: fileData,
                document,
            });
            if (!file) {
                throw new TranslatableError("errors.documents.annotationDeleteOriginalFailed");
            }
            return file;
        } catch (annotationRpcErr) {
            this.logger.error(
                "Error deleting annotations during document file replace: " + annotationRpcErr.message
            );
            return fileData;
        }
    }

    /**
     * Write a replacement temp file, then rename onto the live hash path after commit.
     * Temp write happens before commit (failure rolls back annotation deletes). Only the
     * rename runs in afterCommit. If rename fails after commit, the socket callback fails
     * so the admin is notified (temp file is left for manual recovery).
     *
     * @author Mohammad Elwan
     * @param {Object} document - The document record
     * @param {Buffer} fileData - The uploaded file content
     * @param {string} target - The filesystem path to overwrite
     * @param {string} expectedExtension - The expected file extension
     * @param {Object} options - Additional configuration parameter
     * @param {Object} options.transaction - Sequelize DB transaction options
     * @returns {Promise<void>}
     * @throws {Error} - If the temp file cannot be written, or if rename fails after commit
     */
    async writeReplacementFile(document, fileData, target, expectedExtension, options) {
        const bytes = await this.prepareReplacementFileBytes(document, fileData, expectedExtension);
        const tempPath = `${target}.replace-tmp`;
        fs.writeFileSync(tempPath, bytes);

        options.transaction.afterCommit(() => {
            try {
                fs.renameSync(tempPath, target);
            } catch (err) {
                this.logger.error(
                    `Error promoting replacement file for document #${document.id}: ${err.message}`
                );
                throw new TranslatableError("errors.documents.replacePromoteFailed", {
                    documentId: document.id,
                    tempPath,
                    target,
                    error: err.message,
                });
            }
        });
    }

    /**
     * Subscribe the client's socket to a document-specific communication channel.
     *
     * @param {Object} data The data object containing the document identifier.
     * @param {number} data.documentId The ID of the document to subscribe to.
     * @param {Object} options The options object containing the transaction.
     * @returns {Promise<void>} A promise that resolves (with no value) once the subscription command has been executed.
     */
    async subscribeDocument(data, options) {
        this.socket.join("doc:" + data.documentId);
    }

    /**
     * Unsubscribe from a document
     *
     * @param {Object} data
     * @param {number} data.documentId - The ID of the document to unsubscribe from.
     * @param {Object} options - The options object containing the transaction.
     * @returns {Promise<void>}
     */
    async unsubscribeDocument(data, options) {
        this.socket.leave("doc:" + data.documentId);
    }

    /**
     * Save additional document data for a particular document/study_session/study_step like the nlpResults, links etc., to the document_data table.
     *
     * Validates document access, session ownership (or admin for document-level / cross-session writes),
     * step-document-session consistency, and row ownership before upserting.
     *
     * @param {Object} data The data payload to be saved.
     * @param {number} data.documentId The ID of the associated document.
     * @param {number|null} [data.studySessionId] The ID of the associated study session.
     * @param {number|null} [data.studyStepId] The ID of the associated study step.
     * @param {string} data.key The key for the data being stored (e.g., 'nlpResults').
     * @param {any} data.value The value to be stored, which can be any serializable type.
     * @param {Object} [options={}] Additional configuration for the operation.
     * @param {Object} [options.transaction] A Sequelize DB transaction object to ensure atomicity.
     * @returns {Promise<[Object, boolean|null]>} A promise that resolves with the upserted `document_data` record and created flag.
     * @throws {TranslatableError|Error} When input fields are invalid, referenced entities are missing/deleted/mismatched, or the caller lacks document, session, or row-overwrite permission.
     */
    async saveData(data, options = {}) {
        const {documentId, studySessionId, studyStepId} = this.parseDocumentDataContext(data);

        const key = typeof data?.key === "string" ? data.key : "";
        if (!key.trim()) {
            throw new TranslatableError("errors.validation.requiredFieldMissing", {fieldKey: "key"}, "VALIDATION_ERROR");
        }

        await this.validateDocument(documentId, "id", false);

        const isAdmin = await this.isAdmin();
        const queryOptions = options.transaction ? {transaction: options.transaction} : {};

        let studySession = null;
        if (studySessionId !== null) {
            studySession = await this.models["study_session"].getById(studySessionId, queryOptions);
            if (!studySession || studySession.deleted) {
                throw new TranslatableError("errors.studies.studySession.notFound");
            }
            const isSessionOwner = Number(studySession.userId) === Number(this.userId);
            if (!isSessionOwner && !isAdmin) {
                throw generateError("ACCESS_DENIED", "errors.ai.sessionAccessDenied");
            }
        } else if (!isAdmin) {
            // Document-level rows hold shared preprocessing/pre-grade outputs; non-admins must not write or pre-poison them even on documents they own.
            throw generateError("ACCESS_DENIED", "errors.documents.noAccess");
        }

        await this.validateDocumentDataStep({
            documentId,
            studySession,
            studyStepId,
            allowUnsteppedAnyDoc: isAdmin,
            queryOptions,
        });

        // conflict_key excludes deleted, so match all rows on the key tuple to avoid reviving/overwriting another user's row.
        const existingRow = await this.models["document_data"].findByConflictTuple(
            {
                documentId,
                studySessionId,
                studyStepId,
                key,
            },
            queryOptions
        );

        if (existingRow && existingRow.userId != null && Number(existingRow.userId) !== Number(this.userId)) {
            // studySessionCopy duplicates rows with the source reviewer's userId; let the copy's owner edit it.
            const isDuplicatedOwnSession = Boolean(
                studySession &&
                studySession.parentStudySessionId != null &&
                Number(studySession.userId) === Number(this.userId)
            );
            if (!isAdmin && !isDuplicatedOwnSession) {
                throw new TranslatableError(
                    "errors.permission.cannotUpdateOtherUserTable",
                    {dataTable: "document_data"},
                    "ACCESS_DENIED"
                );
            }
        }

        return await this.models["document_data"].upsertData({
            userId: this.userId,
            documentId,
            studySessionId,
            studyStepId,
            key,
            value: data.value,
        }, options);
    }

    init() {
        this.createSocket("documentGetByHash", this.sendByHash, {}, false);
        this.createSocket("documentPublish", this.publishDocument, {}, false);
        this.createSocket("documentEdit", this.editDocument, {}, true);
        this.createSocket("documentSubscribe", this.subscribeDocument, {}, false);
        this.createSocket("documentUnsubscribe", this.unsubscribeDocument, {}, false);
        this.createSocket("documentGetDeltas", this.sendDocumentDeltas, {}, false);
        this.createSocket("documentGetData", this.getData, {}, false);
        this.createSocket("documentGet", this.getDocument, {}, false);
        this.createSocket("documentCreate", this.createDocument, {}, true);
        this.createSocket("documentAdd", this.uploadDocument, {}, true);
        this.createSocket("documentReplaceFile", this.replaceDocumentFile, {}, true);
        this.createSocket("documentUpdate", this.updateDocument, {}, true);
        this.createSocket("documentGetMoodleSubmissions", this.documentGetMoodleSubmissions, {}, false);
        this.createSocket("documentDownloadMoodleSubmissions", this.downloadMoodleSubmissions, {}, false);
        this.createSocket("documentPublishReviewLinks", this.publishReviewLinks, {}, false);
        this.createSocket("documentDataSave", this.saveData, {}, true);
        this.createSocket("documentDataGet", this.getDocumentData, {}, false);
        this.createSocket("documentClose", this.closeDocument, {}, true);
        this.createSocket("documentOpen", this.openDocument, {}, false);
        this.createSocket("documentGetAll", this.refreshAllDocuments, {}, false);
        this.createSocket("documentUploadSingleSubmission", this.uploadSingleSubmission, {}, true);
    }
};

module.exports = DocumentSocket;
