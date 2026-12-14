'use strict';
const MetaModel = require("../MetaModel.js");
const path = require("path");
const {promises: fs} = require("fs");
const {applyTemplateToDocument} = require("../../utils/helper/documentTemplate.js");
const TranslatableError = require("../../utils/TranslatableError");
const {Op, literal, where: sqlWhere} = require("sequelize");
const UPLOAD_PATH = `${__dirname}/../../../files`;

const stepTypes = Object.freeze({
    STEP_TYPE_ANNOTATOR: 1,
    STEP_TYPE_EDITOR: 2,
    STEP_TYPE_MODAL: 3,
    STEP_TYPE_DIALOGUE: 4,
});

module.exports = (sequelize, DataTypes) => {
    class StudyStep extends MetaModel {
        static autoTable = true;
        static stepTypes = stepTypes;
        static accessMap = [
            {
                right: "frontend.dashboard.studies.fullAccess",
                columns: StudyStep.getAttributes()
            },
            {
                table: "study",
                by: "id",
                target: "studyId",
                columns: this.getAttributes()
            }
        ];
        static fields = [
            {
                key: "documentId",
                label: "studies.fields.step.documentId.label",
                type: "select",
                options: {
                    table: "document",
                    name: "name",
                    value: "id",
                    filter: [
                        {key: "hideInFrontend", value: false},
                        {
                            type: "parentData", key: "type", value: "stepType",
                            mapping: {
                                [sequelize.models.document.docTypes.DOC_TYPE_PDF]: stepTypes.STEP_TYPE_ANNOTATOR,
                                [sequelize.models.document.docTypes.DOC_TYPE_HTML]: stepTypes.STEP_TYPE_EDITOR,
                                [sequelize.models.document.docTypes.DOC_TYPE_MODAL]: stepTypes.STEP_TYPE_MODAL,
                            }
                        },
                        {type:"byUserId", key: "userId"},
                        {type:"byProjectId", key: "projectId"}
                    ],
                    additionalOptions: [
                        {
                            type: sequelize.models.document.docTypes.DOC_TYPE_HTML,
                            name: "studies.fields.step.documentId.newEmptyDoc",
                            value: null
                        }
                    ]
                },
                required: true,
            },
        ];

        /**
         * Get the first step of a study
         * @param studyId
         * @returns {Promise<StudyStep>}
         */
        static async getFirstStep(studyId, options) {
            const firstStep = await this.findOne({
                where: {
                    studyId: studyId,
                    studyStepPrevious: null,
                    deleted: false,
                }, ...options,
            });
            if (!firstStep) {
                throw new TranslatableError("errors.studies.studyStep.notFound");
            } else {
                return firstStep;
            }

        }

        /**
         * Get all study steps associated with a specific document.
         * @param {number} documentId - The document ID to find associated study steps.
         * @returns {Promise<Array>} - List of associated study steps.
         */
        static async getStudyStepsByDocumentId(documentId) {
            return await this.findAll({where: {documentId}});
        }

        /**
         * Find an active study step belonging to a study and referencing a document.
         * @param {number} studyId - The study ID
         * @param {number} documentId - The document ID
         * @param {Object} [options={}] - Sequelize query options (e.g. transaction)
         * @returns {Promise<Object|null>} Plain `{ id }` record or null when no active step matches
         */
        static async findByStudyAndDocument(studyId, documentId, options = {}) {
            return await this.findOne({
                where: {
                    studyId,
                    documentId,
                    deleted: false,
                },
                attributes: ["id"],
                raw: true,
                ...options,
            });
        }

        /**
         * Get the study steps of a study, sorted by their order.
         *
         * A soft-deleted step breaks the studyStepPrevious chain (getAllByKey excludes it, so the
         * walk can't find the step that points past it). A corrupted chain (bad migration, manual
         * DB edit, a reordering race) could also cycle back on itself. Either way the walk stops
         * rather than looping or silently losing data: any steps left unreachable are still
         * non-deleted data and are appended at the end (id order) rather than dropped, so an
         * export or session-progression check never silently loses a live step.
         * @param studyId
         * @returns {Promise<[]>} Array of study step objects
         */
        static async getSortedStudySteps(studyId) {
            const studySteps = await sequelize.models.study_step.getAllByKey("studyId", studyId);
            const studyStepsSorted = [];
            const visitedIds = new Set();
            let current = studySteps.find(step => step.studyStepPrevious === null);

            while (current && !visitedIds.has(current.id)) {
                visitedIds.add(current.id);
                studyStepsSorted.push(current);
                current = studySteps.find(step => step.studyStepPrevious === current.id);
            }

            if (current) {
                console.warn(`getSortedStudySteps: study ${studyId} has a cycle in studyStepPrevious (step ${current.id} revisited); stopping traversal early.`);
            }

            if (studyStepsSorted.length < studySteps.length) {
                const includedIds = new Set(studyStepsSorted.map(step => step.id));
                const orphanedSteps = studySteps
                    .filter(step => !includedIds.has(step.id))
                    .sort((a, b) => a.id - b.id);
                console.warn(`getSortedStudySteps: study ${studyId} has ${orphanedSteps.length} step(s) unreachable via studyStepPrevious (likely a soft-deleted step broke the chain, or a cycle); appending them out of order instead of dropping them.`);
                studyStepsSorted.push(...orphanedSteps);
            }

            return studyStepsSorted;
        }

        /**
         * Adding a new study step
         * @param data
         * @param options - there must be a context object with the study object
         * @returns {Promise<Object|undefined>}
         */
        static async add(data, options = {}) {
            const createsHiddenDocument = [
                StudyStep.stepTypes.STEP_TYPE_EDITOR,
                StudyStep.stepTypes.STEP_TYPE_MODAL,
                StudyStep.stepTypes.STEP_TYPE_DIALOGUE,
            ].includes(data.stepType);
            if (createsHiddenDocument && (!options.doNotDuplicate && data.documentId === null ) ) {
                const study = options.context;

                const expectedDocType = data.stepType === StudyStep.stepTypes.STEP_TYPE_EDITOR
                    ? sequelize.models.document.docTypes.DOC_TYPE_HTML
                    : sequelize.models.document.docTypes.DOC_TYPE_MODAL;

                if (data.documentId === null) { // Create a new document

                    const newDocument = await sequelize.models.document.add({
                        name: `Document Study ${study.id}`,
                        type: expectedDocType,
                        userId: study.userId,
                        hideInFrontend: true
                    }, {transaction: options.transaction});

                    let documentCopied = false;

                    if (data.workflowStepId) {
                        const workflowStep = await sequelize.models.workflow_step.getById(data.workflowStepId, {transaction: options.transaction});

                        if (workflowStep && workflowStep.workflowStepDocument) {

                            // Fetch the original workflow step entry referenced by workflowStep.workflowStepDocument
                            const originalEntry = await sequelize.models.workflow_step.getById(workflowStep.workflowStepDocument, {transaction: options.transaction});
                            if (originalEntry && originalEntry.stepType === StudyStep.stepTypes.STEP_TYPE_EDITOR) {

                                const referencedStudyStep = await sequelize.models.study_step.findOne({
                                    where: {
                                        workflowStepId: originalEntry.id,
                                        studyId: study.id,
                                        deleted: false
                                    },
                                    transaction: options.transaction
                                })

                                if (!referencedStudyStep) {
                                    throw new TranslatableError("errors.studies.studyStep.referencedStepNotFound", {originalEntryId: originalEntry.id});
                                }

                                const referencedDocument = await sequelize.models.document.getById(
                                    referencedStudyStep.dataValues.documentId,
                                    {transaction: options.transaction});

                                if (!referencedDocument) {
                                    throw new TranslatableError("errors.studies.studyStep.referencedDocumentNotFound", {referencedStudyStepId: referencedStudyStep.id});
                                }

                                // Copy the delta file from the referenced document to the new document
                                const originalFilePath = path.join(UPLOAD_PATH, `${referencedDocument.hash}.delta`);
                                const newFilePath = path.join(UPLOAD_PATH, `${newDocument.hash}.delta`);
                                await fs.copyFile(originalFilePath, newFilePath);

                                const existingEdits = await sequelize.models.document_edit.findAll({
                                    where: {
                                        documentId: referencedDocument.id,
                                        deleted: false
                                    },
                                    raw: true,
                                    transaction: options.transaction
                                });

                                if (existingEdits.length > 0) {
                                    const newEdits = existingEdits.map(edit => ({
                                        ...edit,
                                        id: undefined,
                                        documentId: newDocument.id,
                                        createdAt: new Date(),
                                        updatedAt: new Date()
                                    }));

                                    await sequelize.models.document_edit.bulkCreate(newEdits, {transaction: options.transaction});
                                }

                                documentCopied = true;
                            }
                        }
                    }

                    // Resolve Type 5 template at study creation time (per-step template selection)
                    const configuredTemplateId = data.configuration && data.configuration.documentTemplateId
                        ? data.configuration.documentTemplateId
                        : null;

                    if (!documentCopied && configuredTemplateId) {
                        await applyTemplateToDocument(
                            newDocument,
                            configuredTemplateId,
                            sequelize.models,
                            {transaction: options.transaction}
                        );
                    }

                    data.documentId = newDocument.id;

                } else {
                    const document = await sequelize.models.document.getById(data.documentId, {transaction: options.transaction});

                    // Check if document exists!
                    if (!document) {
                        throw new TranslatableError("errors.studies.studyStep.documentNotFoundExact", {
                            dataDocumentId: data.documentId,
                            dataWorkflowStepId: data.workflowStepId,
                        });
                    }
                    // Check document mismatch
                    if (document.type !== expectedDocType) {
                        throw new TranslatableError("errors.studies.studyStep.documentTypeMismatch", {
                            dataWorkflowStepId: data.workflowStepId,
                            documentType: document.type,
                        });
                    }

                    const newDocument = await sequelize.models.document.add({
                        name: `${document.name}_study`,
                        type: document.type,
                        userId: study.userId,
                        parentDocumentId: document.id,
                        hideInFrontend: true
                    }, {transaction: options.transaction});

                    const originalFilePath = path.join(UPLOAD_PATH, `${document.hash}.delta`);
                    const newFilePath = path.join(UPLOAD_PATH, `${newDocument.hash}.delta`);

                    await fs.copyFile(originalFilePath, newFilePath);

                    // Copy data from `document_edit` table
                    const existingEdits = await sequelize.models.document_edit.findAll({
                        where: {documentId: document.id},
                        raw: true
                    });

                    if (existingEdits.length > 0) {
                        const newEdits = existingEdits.map(edit => ({
                            ...edit,
                            id: undefined,
                            documentId: newDocument.id,
                            updatedAt: new Date(),
                            studySessionId: null,
                            studyStepId: null,
                        }));

                        await sequelize.models.document_edit.bulkCreate(newEdits, {transaction: options.transaction});
                        console.log(`Copied ${newEdits.length} edits from document ${document.id} to new study document ${newDocument.id}`);
                    } else {
                        console.log(`No edits found for document ${document.id}, skipping edit copy.`);
                    }

                    data.documentId = newDocument.id;
                }
            }
            return await super.add(data, options);
        }

                /**
         * Recalculate and persist how many studies use a given document.
         *
         * @param {number} documentId - The document ID to recalculate usage for.
         * @param {object} options - Optional sequelize options with transaction.
         * @returns {Promise<number>} The recalculated study usage count.
         */
        static async updateDocumentStudyUsageCount(documentId, options = {}) {
            if (!documentId) {
                return 0;
            }

            const transaction = options.transaction;
            const count = await sequelize.models.study_step.count({
                distinct: true,
                col: "studyId",
                where: {
                    documentId,
                    deleted: false,
                },
                include: [{
                    model: sequelize.models.study,
                    as: "study",
                    attributes: [],
                    where: { deleted: false },
                    required: true,
                }],
                transaction,
            });

            await sequelize.models.document.updateById(documentId, { studyUsageCount: count }, { transaction });
            return count;
        }


        /**
         * Steps of these studies that run one assessment configuration, restricted to a given
         * set of (workflowId, stepNumber) pairs
         * @param {number[]} studyIds
         * @param {number} configurationId
         * @param {Array<{workflowId: number, stepNumber: number}>} steps allowed (workflowId, stepNumber) pairs
         * @returns {Promise<Array<Object>>} rows with the study's `workflowId`
         */
        static async findForAssessment(studyIds, configurationId, steps) {
            return this.findAll({
                where: {
                    [Op.and]: [
                        {studyId: {[Op.in]: studyIds}, deleted: false},
                        sqlWhere(literal(this.assessmentConfigurationSql("study_step")), String(configurationId)),
                        {
                            [Op.or]: steps.map((step) => ({
                                "$study.workflowId$": step.workflowId,
                                stepNumber: step.stepNumber,
                            })),
                        },
                    ],
                },
                include: [{model: sequelize.models.study, as: "study", attributes: [], required: true}],
                attributes: [
                    "id", "studyId", "stepNumber", "documentId", "configuration",
                    [sequelize.col("study.workflowId"), "workflowId"],
                ],
                order: [["stepNumber", "ASC"], ["id", "ASC"]],
                raw: true,
            });
        }

        /**
         * SQL for the assessment configuration a step runs. Coordinator writes it to
         * `settings.configurationId`; older rows keep it at the top level.
         * Shared by the Publish Assessment workflow list and the study_session scope filter so
         * both decide "this step belongs to that configuration" the same way.
         * @param {string} [alias] table alias of study_step in the surrounding query
         * @returns {string}
         */
        static assessmentConfigurationSql(alias = "study_step") {
            const column = `"${alias}"."configuration"`;
            return `COALESCE(${column}#>>'{settings,configurationId}', ${column}#>>'{configurationId}')`;
        }

        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            // define association here
            StudyStep.belongsTo(models["study"], {
                foreignKey: "studyId",
                as: "study",
            });

            StudyStep.belongsTo(models["workflow_step"], {
                foreignKey: "workflowStepId",
                as: "workflowStep",
            });

            StudyStep.belongsTo(models["document"], {
                foreignKey: "documentId",
                as: "document",
            });

            StudyStep.belongsTo(models["study_step"], {
                foreignKey: "studyStepPrevious",
                as: "previousStep",
            });

            StudyStep.belongsTo(models["study_step"], {
                foreignKey: "studyStepDocument",
                as: "stepDocument",
            });
        }
    }

    StudyStep.init({
            studyId: DataTypes.INTEGER,
            stepNumber: DataTypes.INTEGER,
            workflowStepId: DataTypes.INTEGER,
            stepType: DataTypes.INTEGER,
            documentId: DataTypes.INTEGER,
            studyStepPrevious: DataTypes.INTEGER,
            studyStepDocument: DataTypes.INTEGER,
            allowBackward: DataTypes.BOOLEAN,
            configuration: DataTypes.JSONB,
            deleted: DataTypes.BOOLEAN,
            deletedAt: DataTypes.DATE,
            createdAt: DataTypes.DATE,
            updatedAt: DataTypes.DATE
        }, {
            sequelize,
            modelName: 'study_step',
            tableName: 'study_step',
            hooks: {
                afterUpdate: async (studyStep, options) => {
                    // cascade deletion for documents created during study creation
                    //Note: can't not just delete the document, because it could be used in other studies!
                    /*if (studyStep._previousDataValues.deleted === false && studyStep.deleted === true) {
                        if (studyStep.stepType === StudyStep.stepTypes.STEP_TYPE_EDITOR) { // only for html documents that we created
                            const document = await sequelize.models.document.getById(studyStep.documentId);
                            if (document) {
                                await sequelize.models.document.deleteById(document.id, {transaction: options.transaction});
                            }
                        }
                    }*/
                   if(studyStep.deleted) {
                       await StudyStep.updateDocumentStudyUsageCount(studyStep.documentId, {transaction: options.transaction});
                   }

                },
                afterCreate: async (studyStep, options) => {
                    // if a new step is created with a document, we need to update the study usage count for this document
                    await StudyStep.updateDocumentStudyUsageCount(studyStep.documentId, {transaction: options.transaction});
                }
            }
        }
    );

    return StudyStep;
};

