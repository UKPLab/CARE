'use strict';

/**
 * Studies: visibility, list, get, create, update, and the field rules, for /rest/v1/studies.
 *
 * REST-only: the dashboard keeps using its socket methods, which these functions mirror where noted
 * ("Mirrors …"). Called by the routes in routes/rest/.
 */

const TranslatableError = require("../../utils/TranslatableError");
const {Op} = require('sequelize');
const {canOf, countActive, findActive, findOneActive, loadByIdOrHash, pickFields, readInteger} = require('../utils/restHelpers');
const {defaultProjectFor} = require('./projects');
const {userHasDocumentAccess} = require('./documents');

const STUDIES_FULL_ACCESS = 'frontend.dashboard.studies.fullAccess';
const STUDIES_MANAGE = 'frontend.dashboard.studies.canManageStudies';

// What REST returns for a study. A new column stays out of REST until it is added here.
const STUDY_PUBLIC_FIELDS = [
    'id', 'hash', 'name', 'description', 'userId', 'createdByUserId', 'projectId', 'workflowId', 'tagSetId',
    'template', 'parentStudyId', 'closed', 'start', 'end', 'timeLimit', 'limitSessions', 'limitSessionsPerUser',
    'collab', 'anonymize', 'resumable', 'multipleSubmit', 'enableEmailNotifications', 'createdAt', 'updatedAt',
];

/**
 * A stored study description as editor data. The dashboard stores the editor's {ops} as a JSON string.
 *
 * @param {string|null} stored the description column
 * @returns {Object|null} {ops}, or null when the stored value is empty or not editor data
 */
function descriptionData(stored) {
    if (typeof stored !== 'string' || !stored) {
        return null;
    }
    try {
        const data = JSON.parse(stored);
        return data && typeof data === 'object' && Array.isArray(data.ops) ? {ops: data.ops} : null;
    } catch (err) {
        return null;
    }
}

/**
 * The plain text of editor data: the string inserts joined, without the editor's closing line break.
 * Unlike extractTextFromDelta in utils/helper/templateResolver.js, the final line break is dropped.
 *
 * @param {Object|null} data editor data {ops}
 * @returns {string|null} the text, or null without editor data
 */
function descriptionText(data) {
    if (!data) {
        return null;
    }
    return data.ops
        .filter((op) => op && typeof op.insert === 'string')
        .map((op) => op.insert)
        .join('')
        .replace(/\n$/, '');
}

/**
 * The description fields REST returns for a study or template: description as editor data
 * ({ops}, or null when the stored value is not editor data) and descriptionText as plain text.
 *
 * @param {string|null} stored the description column
 * @returns {Object} {description, descriptionText}
 */
function publicDescription(stored) {
    const description = descriptionData(stored);
    return {description, descriptionText: descriptionText(description)};
}

/**
 * The study fields REST returns, with the description as editor data plus descriptionText.
 *
 * @param {Object} study the study row
 * @returns {Object} the public fields
 */
function publicStudy(study) {
    const fields = pickFields(study, STUDY_PUBLIC_FIELDS);
    return {...fields, ...publicDescription(fields.description)};
}

const STUDY_FIELDS = [
    'name',
    'workflowId',
    'tagSetId',
    'description',
    'enableEmailNotifications',
    'timeLimit',
    'limitSessions',
    'limitSessionsPerUser',
    'start',
    'end',
    'collab',
    'anonymize',
    'resumable',
    'multipleSubmit',
];

/**
 * Whether the caller may change a study: who created it (see ownsStudyRecord), or anyone with
 * studies.canManageStudies on the token (admins by default). Same as the dashboard, where any user
 * writes their own studies and only admins write other users' ones; studies.fullAccess only widens
 * what may be read. Every manage check of the REST API goes through here.
 *
 * @param {Function} can checks a right of the token
 * @param {number} userId the token owner's user id
 * @param {Object|null} study the study row
 * @returns {Promise<boolean>}
 */
async function userCanManageStudy(can, userId, study) {
    if (!study) {
        return false;
    }
    return ownsStudyRecord(userId, study) || await can(STUDIES_MANAGE);
}

/**
 * Whether the caller created the study (or owns it, for rows without createdByUserId).
 *
 * @param {number} userId the token owner's user id
 * @param {Object} study the study row
 * @returns {boolean}
 */
function ownsStudyRecord(userId, study) {
    return (study.createdByUserId == null && study.userId === userId)
        || study.createdByUserId === userId;
}

/**
 * Whether the caller may see a study or template: they created it, or have studies.fullAccess on the token.
 *
 * @param {Function} can checks a right of the token
 * @param {number} userId the token owner's user id
 * @param {Object|null} study the study row
 * @returns {Promise<boolean>}
 */
async function userCanViewStudy(can, userId, study) {
    if (!study || study.deleted) {
        return false;
    }
    if (await can(STUDIES_FULL_ACCESS)) {
        return true;
    }
    return ownsStudyRecord(userId, study);
}

/**
 * Load a study by id or hash.
 *
 * @param {Object} models the database models
 * @param {number|string} idOrHash the study id or hash
 * @returns {Promise<Object|null>} the study, or null when it does not exist
 */
async function loadStudyByIdOrHash(models, idOrHash) {
    return loadByIdOrHash(models['study'], idOrHash);
}

/**
 * The studies one caller sees in the list, as a where clause: not templates, not deleted, the
 * caller's default project, and the Studies dashboard grid's own owner rule (none with fullAccess),
 * so REST and the dashboard agree. Used for the list and for one study, so the rule exists once.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {Function} can checks a right of the token
 * @returns {Promise<Object>} the Sequelize where clause
 */
async function visibleStudiesWhere(models, userId, can) {
    const projectId = await defaultProjectFor(models, userId);
    const scope = await models['study'].getQueryTableScopeFilter({dashboard: true}, {userId, hasAccess: can});
    return {
        [Op.and]: [
            {template: {[Op.not]: true}},
            {deleted: {[Op.not]: true}},
            ...(projectId !== null ? [{projectId}] : []),
            ...(scope ? [scope] : []),
        ],
    };
}

/**
 * Whether a study is in the caller's study list.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {Object} study the study row
 * @param {Function} can checks a right of the token
 * @returns {Promise<boolean>}
 */
async function studyVisibleInList(models, userId, study, can) {
    const where = await visibleStudiesWhere(models, userId, can);
    return (await countActive(models['study'], {[Op.and]: [where, {id: study.id}]})) > 0;
}

/**
 * Throw when the caller may not change the study.
 *
 * @param {Object} options the REST options (can)
 * @param {number} userId the token owner's user id
 * @param {Object|null} study the study row
 * @param {string} errorKey the error key to throw
 * @returns {Promise<void>}
 * @throws {TranslatableError} with errorKey
 */
async function assertCanManageStudy(options, userId, study, errorKey) {
    if (!(await userCanManageStudy(canOf(options), userId, study))) {
        throw new TranslatableError(errorKey);
    }
}

/**
 * Throw when a study may not use the tag set: it must exist, not be deleted, and be the caller's own
 * or public, the same tag sets GET /rest/v1/tag-sets lists. No tag set (null) is always fine.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {number|null|undefined} tagSetId the tag set id from the request
 * @param {Object} [transaction] the Sequelize transaction
 * @returns {Promise<void>}
 * @throws {TranslatableError} errors.rest.tagSetNotFound or errors.rest.tagSetNoAccess
 */
async function assertUsableTagSet(models, userId, tagSetId, transaction) {
    if (tagSetId === null || tagSetId === undefined) {
        return;
    }
    const tagSet = await models['tag_set'].getById(tagSetId, {transaction});
    if (!tagSet || tagSet.deleted) {
        throw new TranslatableError('errors.rest.tagSetNotFound');
    }
    if (!tagSet.public && tagSet.userId !== userId) {
        throw new TranslatableError('errors.rest.tagSetNoAccess');
    }
}

/**
 * The step documents of a study, in the shape createStudy expects.
 *
 * @param {Object} models the database models
 * @param {number} studyId the study id
 * @returns {Promise<Array<Object>>} one {id, documentId, configuration} per workflow step
 */
async function stepDocumentsFromStudy(models, studyId) {
    const studySteps = await models['study_step'].getAllByKey('studyId', studyId) || [];
    const stepDocuments = [];
    for (const step of studySteps) {
        if (step.workflowStepId) {
            stepDocuments.push({
                id: step.workflowStepId,
                documentId: step.documentId,
                configuration: step.configuration,
            });
        }
    }
    return stepDocuments;
}

/**
 * A study owner can read every document in its steps, so linking a document is an access grant.
 * Keep only the three known keys and require access to each linked document.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {Array<Object>} stepDocuments the step documents from the request
 * @param {Function} can checks a right of the token
 * @returns {Promise<Array<Object>>} the checked step documents
 * @throws {TranslatableError} errors.rest.stepDocumentNotFound or errors.rest.documentNoAccess
 */
async function checkedStepDocuments(models, userId, stepDocuments, can) {
    // All linked documents in one query; each document is access-checked once.
    const ids = [...new Set(stepDocuments.map((step) => step.documentId ?? null).filter((id) => id !== null))];
    const documents = ids.length === 0 ? [] : await models['document'].getAllByKeyValues('id', ids);
    const byId = new Map((documents || []).map((document) => [document.id, document]));
    const access = new Map();
    const checked = [];
    for (const step of stepDocuments) {
        const documentId = step.documentId ?? null;
        if (documentId !== null) {
            const document = byId.get(documentId);
            if (!document) {
                throw new TranslatableError('errors.rest.stepDocumentNotFound');
            }
            if (!access.has(documentId)) {
                access.set(documentId, await userHasDocumentAccess(models, userId, documentId, can, document));
            }
            if (!access.get(documentId)) {
                throw new TranslatableError('errors.rest.documentNoAccess');
            }
        }
        checked.push({id: step.id, documentId, configuration: step.configuration ?? {}});
    }
    return checked;
}

// The dialogue plan configuration type (configuration.type); see rest/configurations.js.
const DIALOGUE_PLAN_TYPE = 2;

/**
 * The configuration ids a step names, with the type each must have (null: any). Same keys as the
 * in-use check when a configuration is deleted: settings.configurationId, else configurationId, and
 * settings.dialoguePlanConfigurationId.
 *
 * @param {Object} configuration the step configuration
 * @returns {Array<Object>} {value, type} for each named configuration
 */
function stepConfigurationRefs(configuration) {
    const config = configuration && typeof configuration === 'object' ? configuration : {};
    const settings = config.settings && typeof config.settings === 'object' ? config.settings : {};
    return [
        {value: settings.configurationId ?? config.configurationId, type: null},
        {value: settings.dialoguePlanConfigurationId, type: DIALOGUE_PLAN_TYPE},
    ].filter((ref) => ref.value !== undefined && ref.value !== null && ref.value !== '');
}

/**
 * Check what a study request points at before it is saved: the workflow exists, every step in
 * stepDocuments is a step of that workflow, and every configuration a step names exists, is visible
 * to the caller (not hidden, or their own), and a dialogue plan setting names a dialogue plan.
 * Without this a missing workflow fails in the database (500), an unknown step is silently dropped,
 * and another user's hidden configuration could be used and then never deleted by its owner.
 * Steps copied from a template are not checked: their owner chose them.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {Object} refs
 * @param {number|null} [refs.workflowId] the study's workflow
 * @param {Array<Object>} [refs.stepDocuments] the checked step documents from the request
 * @param {Object} [transaction] the write's transaction
 * @returns {Promise<void>}
 * @throws {TranslatableError} errors.rest.workflowNotFound, stepNotInWorkflow, stepConfigurationNotFound,
 *     stepConfigurationNoAccess, or stepConfigurationWrongType
 */
async function assertStudyReferences(models, userId, {workflowId, stepDocuments}, transaction) {
    const steps = Array.isArray(stepDocuments) ? stepDocuments : [];
    if (workflowId !== null && workflowId !== undefined) {
        if (!(await findOneActive(models['workflow'], {id: workflowId}, {transaction}))) {
            throw new TranslatableError('errors.rest.workflowNotFound');
        }
        if (steps.length > 0) {
            const own = await findActive(models['workflow_step'], {workflowId}, {attributes: ['id'], transaction});
            const ids = new Set(own.map((step) => step.id));
            if (steps.some((step) => !ids.has(Number(step.id)))) {
                throw new TranslatableError('errors.rest.stepNotInWorkflow');
            }
        }
    }

    const refs = steps.flatMap((step) => stepConfigurationRefs(step.configuration));
    if (refs.length === 0) {
        return;
    }
    const wanted = refs.map((ref) => readInteger(ref.value));
    if (wanted.some((id) => id === null || id < 1)) {
        throw new TranslatableError('errors.rest.stepConfigurationNotFound');
    }
    const rows = await findActive(models['configuration'], {id: [...new Set(wanted)]}, {transaction});
    const byId = new Map(rows.map((row) => [row.id, row]));
    refs.forEach((ref, index) => {
        const row = byId.get(wanted[index]);
        if (!row) {
            throw new TranslatableError('errors.rest.stepConfigurationNotFound');
        }
        if (row.hideInFrontend && row.userId !== userId) {
            throw new TranslatableError('errors.rest.stepConfigurationNoAccess');
        }
        if (ref.type !== null && row.type !== ref.type) {
            throw new TranslatableError('errors.rest.stepConfigurationWrongType');
        }
    });
}

/**
 * The study fields REST may set, taken from a body or a template row.
 *
 * @param {Object} source the request fields or a study row
 * @returns {Object} the study fields that are set
 */
function pickStudyFields(source) {
    const fields = {};
    for (const key of STUDY_FIELDS) {
        if (source && Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) {
            fields[key] = source[key];
        }
    }
    return fields;
}

/**
 * Mirrors the study table subscription in the Studies dashboard. Differs: fullAccess comes from the token.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {Object} options the REST options (models, can)
 * @returns {Promise<Array<Object>>} the studies
 */
async function listStudies({userId}, options) {
    const models = options.models;
    return findActive(models['study'], await visibleStudiesWhere(models, userId, canOf(options)), {order: [['createdAt', 'ASC']]});
}

/**
 * Study templates the caller may create studies and assignments from. Same rule createStudy applies.
 * The description is returned as editor data plus descriptionText, as in publicStudy.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {Object} options the REST options (models, can)
 * @returns {Promise<Array<Object>>} the templates
 */
async function listStudyTemplates({userId}, options) {
    const seeAll = await canOf(options)(STUDIES_FULL_ACCESS);
    const templates = await options.models['study'].getAllByKey('template', true, {
        attributes: ['id', 'hash', 'name', 'description', 'workflowId', 'userId', 'createdByUserId'],
        order: [['id', 'ASC']],
    });
    return templates
        .filter((template) => seeAll || ownsStudyRecord(userId, template))
        .map(({createdByUserId, ...template}) => ({...template, ...publicDescription(template.description)}));
}

// Study-level AI cost limits. They are not study columns: the study model stores them as ai_budget
// rows (createBudgets), read from these keys in the save context, like the dashboard's study form.
const AI_LIMIT_FIELDS = ['aiCostLimitTotal', 'aiCostLimitPerSession', 'aiCostLimitPerUser'];

/**
 * The study-level AI cost limits of some studies (a number, or null for no limit).
 *
 * @param {Object} models the database models
 * @param {number[]} studyIds the study ids
 * @param {Object} [transaction] the Sequelize transaction
 * @returns {Promise<Map>} study id to {aiCostLimitTotal, aiCostLimitPerSession, aiCostLimitPerUser}
 */
async function studyAiLimits(models, studyIds, transaction) {
    const LT = models['ai_budget'].limitTypes;
    const keyOf = {[LT.TOTAL]: 'aiCostLimitTotal', [LT.PER_SESSION]: 'aiCostLimitPerSession', [LT.PER_USER]: 'aiCostLimitPerUser'};
    const limits = new Map(studyIds.map((id) => [id, Object.fromEntries(AI_LIMIT_FIELDS.map((key) => [key, null]))]));
    if (studyIds.length === 0) {
        return limits;
    }
    const rows = await findActive(models['ai_budget'], {studyId: studyIds, studyStepId: null, aiHookId: null}, {transaction});
    for (const row of rows) {
        if (keyOf[row.limitType] && limits.has(row.studyId)) {
            limits.get(row.studyId)[keyOf[row.limitType]] = Number(row.costLimit);
        }
    }
    return limits;
}

/**
 * Public study rows with their AI cost limits added, for REST answers.
 *
 * @param {Object} models the database models
 * @param {Array<Object>} studies the study rows
 * @param {Object} [transaction] the Sequelize transaction
 * @returns {Promise<Array<Object>>} the studies as REST returns them
 */
async function publicStudiesWithLimits(models, studies, transaction) {
    const limits = await studyAiLimits(models, studies.map((study) => study.id), transaction);
    return studies.map((study) => ({...publicStudy(study), ...limits.get(study.id)}));
}

/**
 * Set study-level AI cost limits on an existing study, in place, so the money already spent still
 * counts. A number above 0 sets the limit; 0 or null removes it. Keys not given stay as they are.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {number} studyId the study id
 * @param {Object} aiLimits the limits to set (see AI_LIMIT_FIELDS)
 * @param {Object} [transaction] the Sequelize transaction
 * @returns {Promise<void>}
 */
async function applyAiLimits(models, userId, studyId, aiLimits, transaction) {
    const LT = models['ai_budget'].limitTypes;
    const typeOf = {aiCostLimitTotal: LT.TOTAL, aiCostLimitPerSession: LT.PER_SESSION, aiCostLimitPerUser: LT.PER_USER};
    const context = {currentUserId: userId};
    for (const [key, value] of Object.entries(aiLimits)) {
        const existing = await findOneActive(models['ai_budget'],
            {studyId, studyStepId: null, aiHookId: null, limitType: typeOf[key]}, {transaction});
        if (value !== null && value > 0) {
            if (existing) {
                await models['ai_budget'].updateById(existing.id, {costLimit: value}, {transaction, context});
            } else {
                await models['ai_budget'].create({studyId, limitType: typeOf[key], costLimit: value, deleted: false}, {transaction, context});
            }
        } else if (existing) {
            await models['ai_budget'].deleteById(existing.id, {transaction, context});
        }
    }
}

/**
 * Mirrors appDataUpdate on the study table (create from template). Differs: template loaded by id, field allow-list.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {number} data.templateId the template to create the study from
 * @param {Object} data.fields the study fields
 * @param {Array<Object>} [data.stepDocuments] the step documents; the template's when not given
 * @param {Object} [data.aiLimits] the AI cost limits; the template's when not given
 * @param {Object} options the REST options (models, transaction, can)
 * @returns {Promise<Object>} the new study
 * @throws {TranslatableError} when the template is missing, not visible, or not a template, the name is empty, the tag set may not be used, or a workflow, step, or configuration reference is wrong (see assertStudyReferences)
 */
async function createStudy({userId, templateId, fields, stepDocuments, aiLimits = {}}, options) {
    const models = options.models;
    const template = await models['study'].getById(templateId, {transaction: options.transaction});
    if (!template) {
        throw new TranslatableError('errors.rest.templateNotFound');
    }
    if (!(await userCanViewStudy(canOf(options), userId, template))) {
        throw new TranslatableError('errors.studies.notAllowedToSeeStudy');
    }
    if (!template.template) {
        throw new TranslatableError('errors.rest.notAStudyTemplate');
    }

    // Only the tag set the caller sends is checked; the template's own one was chosen by its owner.
    await assertUsableTagSet(models, userId, pickStudyFields(fields).tagSetId, options.transaction);
    const payload = {
        ...pickStudyFields(template),
        ...pickStudyFields(fields),
        userId,
        template: false,
    };
    if (typeof payload.name === 'string') {
        payload.name = payload.name.trim();
    }
    if (!payload.name) {
        throw new TranslatableError('errors.rest.studyNameRequired');
    }

    const steps = Array.isArray(stepDocuments)
        ? await checkedStepDocuments(models, userId, stepDocuments, canOf(options))
        : await stepDocumentsFromStudy(models, template.id);
    await assertStudyReferences(models, userId, {
        workflowId: payload.workflowId,
        stepDocuments: Array.isArray(stepDocuments) ? steps : undefined,
    }, options.transaction);

    // Without limits in the request the new study keeps the template's, like the dashboard form.
    const limits = {...(await studyAiLimits(models, [template.id], options.transaction)).get(template.id), ...aiLimits};
    return models['study'].add(payload, {
        transaction: options.transaction,
        context: {stepDocuments: steps, currentUserId: userId, ...limits},
    });
}

/**
 * Mirrors appDataUpdate on the study table (edit). Differs: field allow-list, owner or fullAccess checked.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {number} data.studyId the study id
 * @param {Object} data.fields the fields to change
 * @param {Array<Object>} [data.stepDocuments] new step documents, which make a new study version
 * @param {Object} [data.aiLimits] the AI cost limits to change
 * @param {Object} options the REST options (models, transaction, can)
 * @returns {Promise<Object|null>} the updated study (the new version when step documents changed), or null when it does not exist
 * @throws {TranslatableError} errors.studies.notAllowedToSeeStudy, errors.rest.studyNotEditable, or a tag set error (see assertUsableTagSet)
 */
async function updateStudyFields({userId, studyId, fields, stepDocuments, aiLimits = {}}, options) {
    const models = options.models;
    const study = await models['study'].getById(studyId, {transaction: options.transaction});
    if (!study) {
        return null;
    }
    await assertCanManageStudy(options, userId, study, 'errors.studies.notAllowedToSeeStudy');
    if (study.template || study.closed) {
        throw new TranslatableError('errors.rest.studyNotEditable');
    }

    const allowed = pickStudyFields(fields);
    // Checked only when it changes, so sending the study back unchanged is never refused.
    if (allowed.tagSetId !== undefined && allowed.tagSetId !== study.tagSetId) {
        await assertUsableTagSet(models, userId, allowed.tagSetId, options.transaction);
    }
    const context = {currentUserId: userId};
    if (Array.isArray(stepDocuments)) {
        context.stepDocuments = await checkedStepDocuments(models, userId, stepDocuments, canOf(options));
    }
    // The workflow is checked when it changes or new steps are sent; steps are checked against it.
    if ((allowed.workflowId !== undefined && allowed.workflowId !== study.workflowId) || context.stepDocuments) {
        await assertStudyReferences(models, userId, {
            workflowId: allowed.workflowId !== undefined ? allowed.workflowId : study.workflowId,
            stepDocuments: context.stepDocuments,
        }, options.transaction);
    }
    if (Array.isArray(stepDocuments)) {
        // New step documents make a new study version; it keeps the limits unless the request changes them.
        Object.assign(context, (await studyAiLimits(models, [study.id], options.transaction)).get(study.id), aiLimits);
    } else {
        await applyAiLimits(models, userId, study.id, aiLimits, options.transaction);
    }
    const updated = await models['study'].updateById(study.id, allowed, {
        transaction: options.transaction,
        context,
    });
    if (!Array.isArray(stepDocuments)) {
        return updated;
    }

    const children = await models['study'].getAllByKey('parentStudyId', study.id, {transaction: options.transaction});
    const newest = children.sort((a, b) => b.id - a.id)[0];
    return newest || updated;
}

module.exports = {
    AI_LIMIT_FIELDS,
    studyAiLimits,
    publicStudiesWithLimits,
    STUDY_FIELDS,
    assertCanManageStudy,
    assertStudyReferences,
    assertUsableTagSet,
    checkedStepDocuments,
    createStudy,
    listStudies,
    listStudyTemplates,
    loadStudyByIdOrHash,
    ownsStudyRecord,
    pickStudyFields,
    publicStudy,
    stepDocumentsFromStudy,
    studyVisibleInList,
    updateStudyFields,
    userCanManageStudy,
    userCanViewStudy,
};
