'use strict';

/**
 * Reading and checking study request bodies for routes/rest/studies.js: study fields, step documents,
 * bulk ids, and import content, plus the error map, the bulk failure list, and two loaders the study routes share.
 */

const TranslatableError = require('../../../utils/TranslatableError');
const {sendKnownError, errorKey, restErrorKey, readInteger, readId} = require('../../utils/restHelpers');
const {restErrorBody} = require('../../middleware/restErrorText');
const {is} = require('./routeHelpers');
const {AI_LIMIT_FIELDS, STUDY_FIELDS, loadStudyByIdOrHash, studyVisibleInList} = require('../../rest/studies');
const {parseStudyImport} = require('../../rest/studyTransfer');
const {stepDocumentsFromStudySteps} = require('../../sockets/study');

// Socket error keys mapped to the REST keys the docs promise.
const STUDY_ERRORS = {
    rename: {
        'errors.studies.studyNotFound': 'errors.rest.studyNotFound',
        'errors.studies.noPermissionCloseStudy': 'errors.rest.studyNoAccess',
        'errors.studies.noPermissionSaveAsTemplate': 'errors.rest.studyNoAccess',
        'errors.studies.noPermissionManageStudies': 'errors.rest.studyNoAccess',
        'errors.studies.notAllowedToSeeStudy': 'errors.rest.studyNoAccess',
        'errors.studies.studyAlreadyClosed': 'errors.rest.studyAlreadyClosed',
        'errors.studies.studyIdRequired': 'errors.rest.studyIdsRequired',
    },
    notFound: new Set(['errors.rest.studyNotFound', 'errors.rest.templateNotFound']),
    forbidden: new Set([
        'errors.rest.studyNoAccess', 'errors.rest.documentNoAccess', 'errors.rest.tagSetNoAccess',
        'errors.rest.stepConfigurationNoAccess',
    ]),
};

const BOOLEAN_FIELDS = new Set([
    'enableEmailNotifications',
    'collab',
    'anonymize',
    'resumable',
    'multipleSubmit',
]);
// Integer fields and the smallest value each takes: ids start at 1, limits at 0 (0 means no limit).
const INTEGER_FIELDS = new Map([
    ['workflowId', 1],
    ['tagSetId', 1],
    ['timeLimit', 0],
    ['limitSessions', 0],
    ['limitSessionsPerUser', 0],
]);
const DATE_FIELDS = new Set(['start', 'end']);
// Bulk open, close, and delete take at most this many ids per request.
const MAX_BULK_STUDY_IDS = 100;

/**
 * Answer a known study error with its REST key and status.
 *
 * @param {Object} res express response
 * @param {Error} err the error thrown by a study function
 * @returns {boolean} true when the error was known and answered
 */
function sendRestError(res, err) {
    return sendKnownError(res, err, STUDY_ERRORS);
}

/**
 * The studies a bulk action could not change, for its answer: the id with the error key and its
 * English text, as a single-study request would answer it. An error without a key is unknownError.
 *
 * @param {Array<Object>} failed {id, error} for each failed study
 * @returns {Array<Object>} {id, message, error, params} for each failed study
 */
function failedStudies(failed) {
    return failed.map(({id, error}) => {
        const key = restErrorKey(error, STUDY_ERRORS);
        return key ? {id, ...restErrorBody(key, error.params)} : {id, ...restErrorBody('errors.server.unknownError')};
    });
}

/**
 * Load a study the caller may see in the study list.
 *
 * @param {number} userId the token owner's user id
 * @param {number|string} idOrHash the study id or hash from the path
 * @param {Object} options the REST options (models, can)
 * @returns {Promise<Object>} the study
 * @throws {TranslatableError} errors.rest.studyNotFound (404) or errors.rest.studyNoAccess (403)
 */
async function listedStudy(userId, idOrHash, options) {
    const study = await existingStudy(idOrHash, options);
    if (!(await studyVisibleInList(options.models, userId, study, options.can))) {
        throw new TranslatableError('errors.rest.studyNoAccess');
    }
    return study;
}

/**
 * Load a study by id or hash, without checking access.
 *
 * @param {number|string} idOrHash the study id or hash from the path
 * @param {Object} options the REST options (models)
 * @returns {Promise<Object>} the study
 * @throws {TranslatableError} errors.rest.studyNotFound (404)
 */
async function existingStudy(idOrHash, options) {
    const study = await loadStudyByIdOrHash(options.models, idOrHash);
    if (!study) {
        throw new TranslatableError('errors.rest.studyNotFound');
    }
    return study;
}

/**
 * Read the study ids of a bulk open, close, or delete request.
 *
 * @param {Object} body request body with ids: a list of 1 to MAX_BULK_STUDY_IDS ids (numbers or strings of digits)
 * @returns {Object} {ids}, or {error} with the error key to answer with 400
 */
function readStudyIds(body) {
    if (!body || !Array.isArray(body.ids) || body.ids.length === 0) {
        return {error: 'errors.rest.studyIdsRequired'};
    }
    if (body.ids.length > MAX_BULK_STUDY_IDS) {
        return {error: 'errors.rest.tooManyStudyIds'};
    }
    const ids = [];
    for (const raw of body.ids) {
        const id = readId(raw);
        if (id === null) {
            return {error: 'errors.rest.invalidStudyIds'};
        }
        ids.push(id);
    }
    return {ids};
}

/**
 * Read a study description as editor data, the format the dashboard's rich-text editor saves:
 * {ops: [{insert, attributes?}, ...]}, where insert is a string or an object (an embed) and
 * attributes an object. Other op keys and top-level keys are dropped. Plain text is rejected,
 * because the dashboard editor shows it as an empty field.
 *
 * @param {*} value the description from the body
 * @param {boolean} allowJsonString also accept a JSON string of editor data (study exports store it so)
 * @returns {string|null} the editor data as a JSON string, the way the dashboard stores it, or null when invalid
 */
function readStudyDescription(value, allowJsonString) {
    let data = value;
    if (allowJsonString && typeof value === 'string') {
        try {
            data = JSON.parse(value);
        } catch (err) {
            return null;
        }
    }
    if (!is.object(data) || !Array.isArray(data.ops)) {
        return null;
    }
    const ops = [];
    for (const op of data.ops) {
        if (!is.object(op) || !(typeof op.insert === 'string' || is.object(op.insert))) {
            return null;
        }
        if (op.attributes !== undefined && !is.object(op.attributes)) {
            return null;
        }
        ops.push(op.attributes === undefined ? {insert: op.insert} : {insert: op.insert, attributes: op.attributes});
    }
    return JSON.stringify({ops});
}

/**
 * Read and type-check the study fields, AI cost limits, and step documents of a create or update.
 * Keys that are not study fields are ignored. The description must be editor data (see readStudyDescription)
 * or null. workflowId and tagSetId must be at least 1, the time and session limits at least 0, or null.
 *
 * @param {Object} body request body
 * @param {boolean} [descriptionAsJsonString] also accept the description as a JSON string of editor data (import)
 * @returns {Object} {fields, stepDocuments, aiLimits}, or {error} with the error key to answer with 400
 */
function readStudyFields(body, descriptionAsJsonString = false) {
    const fields = {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        // Answered like an empty body: no fields (callers also read aiLimits).
        return {fields, aiLimits: {}};
    }
    for (const key of STUDY_FIELDS) {
        if (body[key] === undefined) {
            continue;
        }
        if (key === 'name') {
            if (typeof body[key] !== 'string') {
                return {error: 'errors.rest.invalidStudyField'};
            }
            fields[key] = body[key].trim();
            if (!fields[key]) {
                return {error: 'errors.rest.studyNameRequired'};
            }
            continue;
        }
        if (key === 'description') {
            // null clears the description, like the other optional fields. The dashboard shows a
            // study without a description as "click to start" and its form editor as empty.
            if (body[key] === null) {
                fields[key] = null;
                continue;
            }
            fields[key] = readStudyDescription(body[key], descriptionAsJsonString);
            if (fields[key] === null) {
                return {error: 'errors.rest.invalidStudyDescription'};
            }
            continue;
        }
        if (BOOLEAN_FIELDS.has(key)) {
            if (typeof body[key] !== 'boolean') {
                return {error: 'errors.rest.invalidStudyField'};
            }
            fields[key] = body[key];
            continue;
        }
        if (INTEGER_FIELDS.has(key)) {
            if (body[key] === null) {
                fields[key] = null;
                continue;
            }
            const parsed = readInteger(body[key]);
            if (parsed === null || parsed < INTEGER_FIELDS.get(key)) {
                return {error: 'errors.rest.invalidStudyField'};
            }
            fields[key] = parsed;
            continue;
        }
        if (DATE_FIELDS.has(key)) {
            if (!is.dateOrNull(body[key])) {
                return {error: 'errors.rest.invalidStudyField'};
            }
            fields[key] = body[key];
        }
    }
    // AI cost limits: a number of at least 0, or null; 0 and null mean no limit.
    const aiLimits = {};
    for (const key of AI_LIMIT_FIELDS) {
        if (body[key] === undefined) {
            continue;
        }
        if (body[key] !== null && !(typeof body[key] === 'number' && Number.isFinite(body[key]) && body[key] >= 0)) {
            return {error: 'errors.rest.invalidStudyField'};
        }
        aiLimits[key] = body[key];
    }
    let stepDocuments;
    if (body.stepDocuments !== undefined) {
        stepDocuments = readStepDocuments(body.stepDocuments);
        if (!stepDocuments) {
            return {error: 'errors.rest.invalidStudyField'};
        }
    }
    return {fields, stepDocuments, aiLimits};
}

/**
 * Read the step documents of a study. Each entry is { id: workflowStepId, documentId?, configuration? }.
 * Ids may be numbers or strings of digits and come back as numbers. Other keys are dropped.
 *
 * @param {*} raw the stepDocuments value from the body
 * @returns {Array<Object>|null} the step documents, or null when the shape is wrong
 */
function readStepDocuments(raw) {
    if (!Array.isArray(raw)) {
        return null;
    }
    const steps = [];
    for (const step of raw) {
        const id = is.object(step) ? readId(step.id) : null;
        if (id === null) {
            return null;
        }
        const documentId = step.documentId === undefined || step.documentId === null ? null : readId(step.documentId);
        if (documentId === null && step.documentId !== undefined && step.documentId !== null) {
            return null;
        }
        const configuration = step.configuration ?? {};
        if (typeof configuration !== 'object' || Array.isArray(configuration)) {
            return null;
        }
        steps.push({id, documentId, configuration});
    }
    return steps;
}

/**
 * Type-check each imported study the same way POST and PATCH do. Null values are treated as not set.
 * The description may also be a JSON string of editor data, as study exports (REST and dashboard) store it.
 *
 * @param {Array} items the parsed import entries
 * @returns {Object} {items} with the studies to create, or {error} with the error key to answer with 400
 */
function readImportStudies(items) {
    const studies = [];
    for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return {error: 'errors.rest.importContentRequired'};
        }
        // YAML parses timestamps into Date objects. The field check expects ISO strings.
        const present = Object.fromEntries(Object.entries(item)
            .filter(([, value]) => value !== null)
            .map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]));
        const parsed = readStudyFields(present, true);
        if (parsed.error) {
            return {error: parsed.error};
        }
        let stepDocuments = parsed.stepDocuments;
        if (!stepDocuments && Array.isArray(item.study_step)) {
            // An export carries study_step rows; use them the way the dashboard import does.
            stepDocuments = readStepDocuments(stepDocumentsFromStudySteps(item.study_step.filter(is.object)));
            if (!stepDocuments) {
                return {error: 'errors.rest.invalidStudyField'};
            }
        }
        studies.push({...parsed.fields, stepDocuments, aiLimits: parsed.aiLimits});
    }
    return {items: studies};
}

/**
 * Read the export format from the query string. JSON when none is given.
 *
 * @param {Object} query express request query
 * @returns {string|null} 'json' or 'yaml', or null for an unsupported format
 */
function exportFormat(query) {
    const raw = typeof query?.format === 'string' ? query.format.toLowerCase() : 'json';
    if (raw === 'json') {
        return 'json';
    }
    if (raw === 'yaml' || raw === 'yml') {
        return 'yaml';
    }
    return null;
}

/**
 * Read the studies of an import: a JSON list, or {content, format} with JSON or YAML text.
 *
 * @param {Object|Array} body request body
 * @returns {Object} {items} with the parsed entries, or {error} with the error key to answer with 400
 */
function readImportItems(body) {
    if (Array.isArray(body)) {
        return {items: body};
    }
    if (!body || typeof body.content !== 'string' || !body.content.trim()) {
        return {error: 'errors.rest.importContentRequired'};
    }
    const format = body.format === 'yaml' || body.format === 'yml' ? 'yaml' : 'json';
    if (body.format !== undefined && format === 'json' && body.format !== 'json') {
        return {error: 'errors.rest.unsupportedExportFormat'};
    }
    try {
        return {items: parseStudyImport(body.content, format)};
    } catch (err) {
        if (errorKey(err) === 'errors.rest.importContentRequired') {
            return {error: 'errors.rest.importContentRequired'};
        }
        return {error: 'errors.rest.importParseFailed'};
    }
}

module.exports = {
    STUDY_ERRORS,
    failedStudies,
    sendRestError,
    listedStudy,
    existingStudy,
    readStudyIds,
    readStudyFields,
    readImportStudies,
    exportFormat,
    readImportItems,
};
