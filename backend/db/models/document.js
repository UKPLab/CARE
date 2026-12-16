'use strict';
const MetaModel = require("../MetaModel.js");
const path = require("path");
const fs = require('fs')
const JSZip = require("jszip");
const SequelizeSimpleCache = require("sequelize-simple-cache");
const TranslatableError = require("../../utils/TranslatableError");
const {Op} = require("sequelize");
const {positiveInt} = require("../../utils/helper/positiveInt.js");
const {NUMERIC_OPERATORS} = require("../../utils/helper/queryTableColumnFilters.js");
const UPLOAD_PATH = `${__dirname}/../../../files`;


const docTypes = Object.freeze({
    DOC_TYPE_PDF: 0,
    DOC_TYPE_HTML: 1,
    DOC_TYPE_MODAL: 2,
    // DOC_TYPE_CONFIG: 3, Unused due to table change
    DOC_TYPE_ZIP: 4,
});

module.exports = (sequelize, DataTypes) => {
    class Document extends MetaModel {
        static docTypes = docTypes;

        static autoTable = true;

        static accessMap = [
			{
				right: "frontend.dashboard.assignments.viewAll",
				columns: this.getAttributes(),
			},
		];

        static fields = [
            {
                key: "name",
                label: "documents.fields.name.label",
                placeholder: "documents.fields.name.placeholder",
                type: "text",
                required: true,
                default: "",
            },
            {
                key: "hash",
                label: "documents.fields.hash.label",
                placeholder: "#",
                type: "text",
                required: false,
                default: "",
            },
            {
                key: "userId",
                label: "documents.fields.userId.label",
                placeholder: "#",
                type: "text",
                required: false,
                default: "",
            },
            {
                key: "public",
                label: "documents.fields.public.label",
                type: "switch",
                required: false,
                default: false
            },
        ]

        /**
         * The viewer's own documents as the documents dashboard lists them: top-level, not
         * hidden, in the given project, without config (3) and zip (4) rows. Same rule as
         * `isOwnListedDocument` in frontend/src/assets/utils.js.
         *
         * @param {number} userId
         * @param {number} projectId
         * @returns {Object} WHERE fragment
         */
        static ownListedFilter(userId, projectId) {
            return {
                [Op.and]: [
                    {userId, projectId, parentDocumentId: null, hideInFrontend: false},
                    // `type !== 3 && type !== 4` in JS keeps a NULL type, NOT IN would drop it.
                    {[Op.or]: [{type: null}, {type: {[Op.notIn]: [3, docTypes.DOC_TYPE_ZIP]}}]},
                ],
            };
        }

        /**
         * Documents the Assignment wizard offers on its document path: PDFs ready for review.
         * @returns {Object} WHERE fragment
         */
        static assignmentDocumentFilter() {
            return {readyForReview: true, type: docTypes.DOC_TYPE_PDF};
        }

        /**
         * Owner name columns a document picker may show, with the same rights as the
         * submission picker of the Assignment wizard.
         * @param {Object} [ctx]
         * @param {function(string): Promise<boolean>} [ctx.hasAccess]
         * @returns {Promise<string[]>}
         */
        static async ownerNameFields(ctx = {}) {
            if (typeof ctx.hasAccess !== "function") {
                return [];
            }
            const fields = [];
            if (await ctx.hasAccess("frontend.dashboard.studies.view.userPublicInfo")) {
                fields.push("userName");
            }
            if (await ctx.hasAccess("frontend.dashboard.studies.view.userPrivateInfo")) {
                fields.push("firstName", "lastName");
            }
            return fields;
        }

        /**
         * A submission row shows how often its documents are used in studies (studyUsageCount,
         * summed by the server). When documents change, their submissions are re-sent so an open
         * submissions table updates its replace / delete buttons, as the Vuex tables did.
         * @param {Object[]} rows changed document rows
         * @returns {Array<{table: string, rows: Object[], operation: string}>}
         */
        static getCompanionBroadcasts(rows) {
            const submissionIds = [...new Set(rows.map((row) => row.submissionId).filter((id) => id != null))];
            if (!submissionIds.length) {
                return [];
            }
            return [{
                table: "submission",
                rows: submissionIds.map((id) => ({id})),
                operation: "update",
            }];
        }

        /**
         * Rows of a scoped document queryTable. Narrows the read ACL, never widens it.
         *
         * - `ownListed: {projectId}`: the Documents dashboard, i.e. the viewer's own listed
         *   documents of that project (ownListedFilter).
         * - `assignmentDocuments: true`: the document path of the Assignment wizard.
         *
         * @param {Object} scope
         * @param {Object} [ctx]
         * @param {number} [ctx.userId]
         * @returns {Promise<Object|null>} WHERE fragment, or null when no known scope is set
         * @throws {TranslatableError} when a known scope key is present but unusable
         */
        static async getQueryTableScopeFilter(scope, ctx = {}) {
            if (scope?.ownListed) {
                const userId = positiveInt(ctx.userId);
                if (!userId || typeof scope.ownListed !== "object") {
                    throw new TranslatableError("errors.queryTable.scopeInvalid");
                }
                const projectId = positiveInt(scope.ownListed.projectId);
                // No project selected: the client rule (`doc.projectId === projectId`) lists nothing.
                return projectId ? Document.ownListedFilter(userId, projectId) : {id: null};
            }
            if (scope?.assignmentDocuments) {
                if (scope.assignmentDocuments !== true) {
                    throw new TranslatableError("errors.queryTable.scopeInvalid");
                }
                return Document.assignmentDocumentFilter();
            }
            return null;
        }

        /**
         * Owner names attached to queryTable rows (Assignment wizard document picker).
         * @param {Object} ctx
         * @returns {Promise<Array<Object>>}
         */
        static async getQueryTableInjects(ctx = {}) {
            const fields = await Document.ownerNameFields(ctx);
            return fields.length > 0
                ? [{type: "parent", table: "user", by: "userId", fields}]
                : [];
        }

        /**
         * Free-text keys: id, name and the owner names the viewer may read.
         * @param {Object} ctx
         * @returns {Promise<string[]>}
         */
        static async getQueryTableSearchColumns(ctx = {}) {
            return ["id", "name", ...await Document.ownerNameFields(ctx)];
        }

        /**
         * Keys the document search bars may filter on. Owner names are subqueries on user,
         * with the same rights as the inject.
         * @param {Object} [ctx]
         * @returns {Promise<Object>}
         */
        static async getQueryTableFilterColumns(ctx = {}) {
            const spec = {
                id: {type: "numeric", operators: NUMERIC_OPERATORS},
                createdAt: {type: "date"},
                type: {
                    type: "enum",
                    values: [docTypes.DOC_TYPE_PDF, docTypes.DOC_TYPE_HTML, docTypes.DOC_TYPE_MODAL],
                },
                public: {type: "boolean"},
            };
            const userColumn = (column) =>
                `(SELECT "user"."${column}" FROM "user"`
                + ` WHERE "user"."id" = "document"."userId" AND "user"."deleted" = false)`;
            for (const column of await Document.ownerNameFields(ctx)) {
                spec[column] = {type: "text", sql: userColumn(column)};
            }
            return spec;
        }

        /**
         * Columns a client may ask distinct values for.
         * `assignmentSource` is `<assignmentId>:<type>` of documents that belong to a live
         * submission, for the source options of the Assignment wizard (WorkflowMappingStep).
         * @returns {Array<string|{key: string, sql: string}>}
         */
        static getQueryTableDistinctColumns() {
            return [{
                key: "assignmentSource",
                sql: '(SELECT "submission"."assignmentId" FROM "submission"'
                    + ' WHERE "submission"."id" = "document"."submissionId"'
                    + ' AND "submission"."deleted" = false)::text'
                    + ' || \':\' || "document"."type"::text',
            }];
        }

        /**
         * Add a new document (and create a delta file for HTML/MODAL documents)
         * @param data
         * @param options
         * @returns {Promise<Object|undefined>}
         */
        static async add(data, options = {}) {
            const newDocument = await super.add(data, options);

            // Create a new delta file on disk for HTML or MODAL documents
            if (newDocument.type === this.docTypes.DOC_TYPE_HTML || newDocument.type === this.docTypes.DOC_TYPE_MODAL) {
                fs.writeFileSync(path.join(UPLOAD_PATH, `${newDocument.hash}.delta`), JSON.stringify({}));
            }
            // TODO: what if transaction fails? --> need to delete the file again

            return newDocument;
        }

        /**
         * Duplicate a document and optionally associate it with a new submission
         *
         * @param {number} documentId - The ID of the document to duplicate
         * @param {Object} overrides - Optional properties to override (e.g., { submissionId: 123 })
         * @param {Object} filters - Optional filters for extra associations (e.g., { studySessionId: 45 }) duplicate filters data that include studySessionId
         * @param {Object} options - Database options including transaction
         * @returns {Promise<Object>} The duplicated document
         */
        static async duplicateDocument(documentId, overrides = {}, filters = {}, options = {}) {

            const originalDoc = await Document.findByPk(documentId, {transaction: options.transaction});
            if (!originalDoc) {
                throw new TranslatableError("errors.documents.withIdNotFound", {documentId});
            }

            // Create base document data
            const baseData = {
                name: `${originalDoc.name}_copy`,
                userId: originalDoc.userId,
                readyForReview: originalDoc.readyForReview || false,
                public: originalDoc.public || false,
                type: originalDoc.type,
                parentDocumentId: originalDoc.id,
                uploadedByUserId: originalDoc.uploadedByUserId || null,
                hideInFrontend: originalDoc.hideInFrontend || false,
                projectId: originalDoc.projectId || null,
                originalFilename: originalDoc.originalFilename || null
            };

            // Apply overrides using Object.assign
            const duplicateData = Object.assign(baseData, overrides);

            const duplicatedDoc = await this.add(duplicateData, {transaction: options.transaction});

            // Copy document files based on type
            await this.duplicateDocumentFiles(originalDoc, duplicatedDoc, options);

            await this.duplicateDocumentData(
                originalDoc,
                duplicatedDoc,
                filters,
                null,
                null,
                options
            );

            await sequelize.models.document_metadata.duplicateDocumentMetadata(
                originalDoc.id,
                duplicatedDoc.id,
                options
            );

            return duplicatedDoc;
        }

        /**
         * Duplicate all data related to a document (document_data, annotations, document_edit, comments, comment votes)
         *
         * @param {Object} originalDocument - The original document object
         * @param {Object} targetDocument - The target document to copy data to
         * @param {Object} filters - Optional filters for extra associations (e.g., { studySessionId: 45 })
         * @param {number|null} targetStudySessionId - Optional study session ID to add the document related data to
         * @param {number|null} targetStudyStepId - Optional study step ID to add the document related data to
         * @param {Object} options - Database options including transaction
         * @returns {Promise<void>}
         */
        static async duplicateDocumentData(originalDocument, targetDocument, filters = {}, targetStudySessionId = null, targetStudyStepId = null, options) {
            // Copy document_data
            await sequelize.models.document_data.duplicateDocumentData(
                originalDocument.id, 
                targetDocument.id, 
                filters, 
                targetStudySessionId, 
                targetStudyStepId, 
                options
            );

            // Copy annotations for PDF documents
            if (originalDocument.type === Document.docTypes.DOC_TYPE_PDF) {
                await sequelize.models.annotation.duplicateAnnotations(
                    originalDocument.id, 
                    targetDocument.id, 
                    filters, 
                    targetStudySessionId, 
                    targetStudyStepId, 
                    options
                );
            }
            // Copy document edits for HTML/MODAL documents
            else if (originalDocument.type === Document.docTypes.DOC_TYPE_HTML || originalDocument.type === Document.docTypes.DOC_TYPE_MODAL) {
                await sequelize.models.document_edit.duplicateEditsByDocument(
                    originalDocument.id, 
                    targetDocument.id, 
                    filters, 
                    targetStudySessionId, 
                    targetStudyStepId, 
                    options
                );
            }
        }

        /**
         * Copy document files from original to duplicated document
         *
         * @param {Object} originalDoc - The original document
         * @param {Object} duplicatedDoc - The duplicated document
         * @param {Object} options - Database options including transaction
         */
        static async duplicateDocumentFiles(originalDoc, duplicatedDoc, options) {
            if ([Document.docTypes.DOC_TYPE_PDF, Document.docTypes.DOC_TYPE_ZIP].includes(originalDoc.type)) {
                const docType = originalDoc.type;
                const docTypeKey = Object.keys(Document.docTypes)
                    .find(type => Document.docTypes[type] === docType);

                let fileExtension = '';
                if (docTypeKey) {
                    fileExtension = '.' + docTypeKey.replace('DOC_TYPE_', '').toLowerCase();
                }

                const originalFilePath = path.join(UPLOAD_PATH, `${originalDoc.hash}${fileExtension}`);
                const duplicatedFilePath = path.join(UPLOAD_PATH, `${duplicatedDoc.hash}${fileExtension}`);

                if (fs.existsSync(originalFilePath)) {
                    await fs.promises.copyFile(originalFilePath, duplicatedFilePath);
                }
            } else if (originalDoc.type === Document.docTypes.DOC_TYPE_HTML || originalDoc.type === Document.docTypes.DOC_TYPE_MODAL) {
                // Copy delta file for HTML/MODAL documents
                const originalDeltaPath = path.join(UPLOAD_PATH, `${originalDoc.hash}.delta`);
                const duplicatedDeltaPath = path.join(UPLOAD_PATH, `${duplicatedDoc.hash}.delta`);

                if (fs.existsSync(originalDeltaPath)) {
                    await fs.promises.copyFile(originalDeltaPath, duplicatedDeltaPath);
                }
            }
        }

        /**
         * Delete the physical file associated with a document from disk.
         * @param {Object} document - The document record (must have hash and type).
         * @returns {Promise<void>}
         */
        static async deleteDocumentFile(document) {
            const extensions = {
                [Document.docTypes.DOC_TYPE_PDF]:   '.pdf',
                [Document.docTypes.DOC_TYPE_HTML]:  '.delta',
                [Document.docTypes.DOC_TYPE_MODAL]: '.delta',
                [Document.docTypes.DOC_TYPE_ZIP]:   '.zip',
            };
            const ext = extensions[document.type];
            if (!ext) return;
            const filePath = path.join(UPLOAD_PATH, `${document.hash}${ext}`);
            try {
                await fs.promises.unlink(filePath);
            } catch (err) {
                if (err.code !== 'ENOENT') throw err;
            }
        }

        /**
         * Cascade delete study steps and sessions for a document.
         * Deletes all study steps with the given documentId and related study sessions.
         * @param {number} documentId
         * @param {Object} options
         * @returns {Promise<void>}
         */
        static async cascadeDeletionByDocument(documentId, options) {
            const transaction = options.transaction;

            const studySteps = await sequelize.models.study_step.getStudyStepsByDocumentId(documentId);

            for (const step of studySteps) {
                const studyId = step.studyId;

                // Delete the study using this documentId and all corresponding sessions and study_steps for the studyId
                const study = await sequelize.models.study.findByPk(studyId, {transaction});
                if (study) {
                    await sequelize.models.study.deleteById(study.id, {transaction});
                    await await sequelize.models.study.deleteStudySessions(study, options);
                    await await sequelize.models.study.deleteStudySteps(study, options);
                }
            }
        }

        /**
         * Load and process a single document by its id.
         *
         * @param {number} documentId - The id of the document.
         * @returns {Promise<string|null>} Base64 encoded file content or null if not found/error.
         */
        async loadDocumentForNlpRequest(documentId) {

            try {
                const doc = await Document.findByPk(documentId, {raw: true});

                if (!doc) {
                    throw new TranslatableError("errors.documents.byIdNotFound", {documentId});
                }

                return await Document.encodeDocumentFileToBase64(doc);
            } catch (err) {
                if (TranslatableError.is(err)) {
                    throw err;
                }
                throw new TranslatableError("errors.documents.processingError", {documentId, message: err.message})
            }
        }

        /**
         * Reads a document's backing file from disk by hash and extension.
         *
         * @param {object} doc - The document record (must include `hash`).
         * @param {string} extension - File extension including the dot (e.g. ".pdf").
         * @returns {Promise<Buffer|null>} File buffer, or null if the file is missing.
         */
        static async readDocumentFile(doc, extension) {
            const filePath = path.join(UPLOAD_PATH, `${doc.hash}${extension}`);
            try {
                return await fs.promises.readFile(filePath);
            } catch {
                return null;
            }
        }

        /**
         * Extracts specific files from a zip buffer by regex pattern.
         * Each spec carries a logical `name` (used as the result key) and a `pattern`
         * (the validation-config regex that matches the actual filename inside the zip,
         * e.g. "Expose\\.tex$"). Falls back to exact/basename match when pattern is absent.
         *
         * @param {Buffer} buffer - Raw zip bytes.
         * @param {{name: string, pattern: string|null}[]} fileSpecs - Files to extract.
         * @returns {Promise<Object>} Map of spec.name → text content for each found file.
         */
        static async extractZipFiles(buffer, fileSpecs) {
            const zip = await JSZip.loadAsync(buffer);
            const result = {};
            for (const {name, pattern} of fileSpecs) {
                //If pattern exists, turn it into a regular expression.
                const regex = pattern ? new RegExp(pattern) : null;
                const entry = Object.values(zip.files).find(f =>
                    !f.dir && (regex ? regex.test(f.name) : (f.name === name || f.name.split("/").pop() === name))
                );
                if (entry) {
                    //entry is a JSZip file object. JSZip gives each file entry methods  (e.g. async)
                    result[name] = await entry.async("string");
                }
            }
            return result;
        }

        /**
         * Resolve the file path for a document and return its content as base64.
         *
         * @param {object} doc - The document record from the database.
         * @returns {Promise<string>} Base64-encoded file content.
         * @throws {Error} If the document is invalid, missing, or cannot be read.
         */
        static async encodeDocumentFileToBase64(doc) {

            const docTypeKey = Object.entries(Document.docTypes).find(
                ([, value]) => value === doc.type
            )?.[0];

            const fileExtension = docTypeKey
                ? `.${docTypeKey.replace(/^DOC_TYPE_/, '').toLowerCase()}`
                : '';

            const docFilePath = path.join(UPLOAD_PATH, `${doc.hash}${fileExtension}`);

            try {
                await fs.promises.access(docFilePath, fs.constants.F_OK);
            } catch {
                throw new TranslatableError("errors.documents.fileNotFound", {documentId: doc.id, filePath: docFilePath});
            }

            try {
                const fileBuffer = await fs.promises.readFile(docFilePath);
                return fileBuffer.toString('base64');
            } catch (err) {
                throw new TranslatableError("errors.documents.readError", {documentId: doc.id, message: err.message});
            }
        }


        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            // define association here
            Document.belongsTo(models["document"], {
                foreignKey: "parentDocumentId",
                as: "parentDocument",
            });

            Document.hasMany(models["study_step"], {
                foreignKey: "documentId",
                as: "studySteps",
            });

            Document.belongsTo(models["project"], {
                foreignKey: 'projectId',
                as: 'project',
            });

            // A document belongs to exactly one submission (may be NULL for legacy docs)
            Document.belongsTo(models["submission"], {
                foreignKey: "submissionId",
                as: "submission",
            });

            Document.belongsTo(models["user"], {
                foreignKey: "userId",
                as: "user",
            });
        }
    }

    Document.init({
            name: DataTypes.STRING,
            hash: DataTypes.STRING,
            userId: DataTypes.INTEGER,
            public: DataTypes.BOOLEAN,
            readyForReview: DataTypes.BOOLEAN,
            uploadedByUserId: DataTypes.INTEGER,
            updatedAt: DataTypes.DATE,
            deleted: DataTypes.BOOLEAN,
            deletedAt: DataTypes.DATE,
            createdAt: DataTypes.DATE,
            type: DataTypes.INTEGER, // 0 is for pdf, 1 is for html, 2 is for modal, 3 is for configuration, 4 is for zip
            parentDocumentId: DataTypes.INTEGER,
            hideInFrontend: DataTypes.BOOLEAN,
            projectId: DataTypes.INTEGER,
            submissionId: DataTypes.INTEGER,
            originalFilename: DataTypes.STRING,
            studyUsageCount: DataTypes.INTEGER
        }, {
            sequelize: sequelize,
            modelName: 'document',
            tableName: 'document',
            hooks: {
                beforeUpdate: (document, options) => {
                    // User updates copy the payload into context and always set currentUserId.
                    // Only a cascade context, which has the flag and no currentUserId, may delete.
                    if (options.context?.allowSubmissionDocumentDelete && options.context.currentUserId == null) {
                        return;
                    }
                    const previousSubmissionId = document._previousDataValues.submissionId;
                    const becomingDeleted = document.deleted && !document._previousDataValues.deleted;
                    const submissionId = previousSubmissionId != null ? previousSubmissionId : document.submissionId;
                    const unlinkingSubmission = previousSubmissionId != null && document.submissionId !== previousSubmissionId;
                    // A plain Documents delete has no flag. Clearing submissionId first would
                    // make the next delete look like a normal document.
                    if ((becomingDeleted && submissionId != null) || unlinkingSubmission) {
                        throw new TranslatableError("errors.documents.submissionFileNotDeletable");
                    }
                },
                afterDestroy: async (document, options) => {
                    await Document.deleteDocumentFile(document);
                },
                afterUpdate: async (document, options) => {
                    // If the document is deleted, we should also delete the associated db columns
                    if (document.deleted && !document._previousDataValues.deleted) {
                        const txn = {transaction: options.transaction};

                        // delete associated studies
                        const study_steps = await sequelize.models.study_step.getAllByKey("documentId", document.id, txn);
                        const uniqueStudyIds = [...new Set(study_steps.map(study => study.studyId))];

                        for (const studyId of uniqueStudyIds) {
                            await sequelize.models["study"].deleteById(studyId, txn);
                        }

                        // delete associated document_data
                        const documentDataRows = await sequelize.models.document_data.getAllByKey("documentId", document.id, txn);
                        for (const documentDataRow of documentDataRows) {
                            await sequelize.models["document_data"].deleteById(documentDataRow.id, txn);
                        }

                        // delete associated annotations and comments
                        if (document.type === Document.docTypes.DOC_TYPE_HTML || document.type === Document.docTypes.DOC_TYPE_MODAL) {
                            // get document edits
                            const documentEdits = await sequelize.models.document_edit.getAllByKey(
                                "documentId",
                                document.id,
                                txn
                            );
                            const uniqueDocumentEditIds = [
                                ...new Set(documentEdits.map((documentEdit) => documentEdit.id)),
                            ];
                            for (const documentEditId of uniqueDocumentEditIds) {
                                await sequelize.models["document_edit"].deleteById(documentEditId, txn);
                            }
                        } else if (document.type === Document.docTypes.DOC_TYPE_PDF) {
                            // get unique annotations and comments ids
                            const annotations = await sequelize.models.annotation.getAllByKey(
                                "documentId",
                                document.id,
                                txn
                            );
                            const uniqueAnnotationIds = [...new Set(annotations.map((annotation) => annotation.id))];
                            for (const annotationId of uniqueAnnotationIds) {
                                await sequelize.models["annotation"].deleteById(annotationId, txn);
                            }

                            const comments = await sequelize.models["comment"].getAllByKey("documentId", document.id, txn);
                            const uniqueCommentIds = [...new Set(comments.map((comment) => comment.id))];
                            for (const commentId of uniqueCommentIds) {
                                await sequelize.models["comment"].deleteById(commentId, txn);
                            }
                        }
                    }
                },
            },
            indexes: [
                {
                    unique: false,
                    fields: ["readyForReview", "userId"]
                }
            ]
        }
    );
    Document.cache = new SequelizeSimpleCache({document: {limit: 50, ttl: false}});
    return Document.cache.init(Document);
};

module.exports.docTypes = docTypes;
