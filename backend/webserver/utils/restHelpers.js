'use strict';

/**
 * Small helpers shared by the /rest/v1 routes (routes/rest/) and the REST functions (rest/).
 * Socket classes do not use them.
 */

const {Op} = require('sequelize');

const denyAll = async () => false;

/**
 * The right check a REST route passes as `options.can`: true when the right is on the token and
 * its owner still has it. Without a checker every right is denied.
 *
 * @param {Object} [options] the REST options
 * @returns {Function} takes a right name, resolves to a boolean
 */
function canOf(options) {
    return options && typeof options.can === 'function' ? options.can : denyAll;
}

// The largest value of a database INTEGER column (ids, counts, limits).
const MAX_DB_INTEGER = 2147483647;

/**
 * Whether a value is a whole number that fits a database INTEGER column. A larger number would make
 * the database fail, which the caller would see as a server error instead of a bad request.
 *
 * @param {*} value the value
 * @returns {boolean}
 */
function isDbInteger(value) {
    return Number.isInteger(value) && value >= -MAX_DB_INTEGER - 1 && value <= MAX_DB_INTEGER;
}

/**
 * Whether a value is a non-blank string: what a required name or description of a REST request must be.
 * Shared by readFields (is.text in routes/rest/routeHelpers.js) and the REST functions that check
 * fields themselves, such as the template import.
 *
 * @param {*} value the value
 * @returns {boolean}
 */
function isText(value) {
    return typeof value === 'string' && value.trim() !== '';
}

/**
 * A whole number from a request: a JSON number, or a string of digits with an optional minus sign
 * (form fields and query values are strings). Anything else is null, so true, "", "1.5", " 5", and
 * numbers too large for the database are refused instead of read as 1, 0, 5, or a server error.
 *
 * @param {*} value the value from the request
 * @returns {number|null} the number, or null
 */
function readInteger(value) {
    // No trim: rest_api.rst promises that " 5" is a bad request, as readDigits does.
    const number = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
    return isDbInteger(number) ? number : null;
}

/**
 * A whole number of 0 or more from a request: a JSON number, or a string of digits only. Leading
 * zeros are read as usual ("007" is 7). Anything else is null: "", signs, spaces, "1.0", floats,
 * booleans, arrays, and numbers too large for a database INTEGER column. Used for type codes, where
 * 0 is a real value; ids use readId.
 *
 * @param {*} value the value from the path, query, form field, or JSON body
 * @returns {number|null} the number, or null
 */
function readDigits(value) {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return isDbInteger(number) && number >= 0 ? number : null;
}

/**
 * An id from a request (path, query, form field, or JSON body): a whole number of at least 1, given
 * as a JSON number or a string of digits, read as readDigits reads it. 0 is never an id, so an id
 * sent as 0 is refused instead of read as "no id". The result is always a number, so handlers can
 * compare it with === and pass it to queries.
 *
 * @param {*} value the value from the request
 * @returns {number|null} the id, or null when it is not one
 */
function readId(value) {
    const id = readDigits(value);
    return id !== null && id >= 1 ? id : null;
}

/**
 * "12" is an id, anything else is a hash.
 *
 * @param {string|number} idOrHash the id or hash from the path
 * @returns {Object} {identifierType: 'id' or 'hash', identifier}
 */
function parseIdOrHash(idOrHash) {
    const raw = String(idOrHash);
    // Digits too large for an id column cannot be an id; looked up as a hash they simply match nothing.
    if (/^\d+$/.test(raw) && isDbInteger(Number(raw))) {
        return {identifierType: 'id', identifier: Number(raw)};
    }
    return {identifierType: 'hash', identifier: raw};
}

/**
 * Load a row of a model with a hash column by id or by hash.
 *
 * @param {Object} model a MetaModel
 * @param {string|number} idOrHash the id or hash from the path
 * @returns {Promise<Object|undefined>} the row, or undefined when it does not exist
 */
async function loadByIdOrHash(model, idOrHash) {
    const {identifierType, identifier} = parseIdOrHash(idOrHash);
    return identifierType === 'hash' ? model.getByHash(identifier) : model.getById(identifier);
}

/**
 * Keep only the listed keys of a row, so a new database column is not sent out by accident.
 *
 * @param {Object|null} row the row or model instance
 * @param {string[]} fields the keys to keep
 * @returns {Object|null} the picked fields, or the row itself when it is empty
 */
function pickFields(row, fields) {
    if (!row) {
        return row;
    }
    const plain = typeof row.get === 'function' ? row.get({plain: true}) : row;
    return Object.fromEntries(fields.map((key) => [key, plain[key] ?? null]));
}

/**
 * The i18n key a thrown error carries, or null for an unexpected error.
 *
 * @param {Error} err the error
 * @returns {string|null} the key
 */
function errorKey(err) {
    if (!err) {
        return null;
    }
    if (typeof err.key === 'string') {
        return err.key;
    }
    if (typeof err.message === 'string' && err.message.startsWith('errors.')) {
        return err.message;
    }
    return null;
}

/**
 * The REST error key of an error: its i18n key, renamed by the route's map.
 *
 * @param {Error} err the error
 * @param {Object} [map] the route's error map (rename)
 * @returns {string|null} the key, or null for an error without one
 */
function restErrorKey(err, map = {}) {
    const key = errorKey(err);
    if (!key) {
        return null;
    }
    return (map.rename && map.rename[key]) || key;
}

/**
 * Answer a known error: 404 for keys in notFound, 403 for keys in forbidden, 400 for any other key.
 * `rename` maps a socket error key to the REST key the docs promise.
 *
 * @param {Object} res express response
 * @param {Error} err the error
 * @param {Object} [map] the error map
 * @param {Set<string>} [map.notFound] keys answered with 404
 * @param {Set<string>} [map.forbidden] keys answered with 403
 * @param {Object} [map.rename] socket error key to REST error key
 * @returns {boolean} false when the error has no key, so the caller answers 500
 */
function sendKnownError(res, err, map = {}) {
    const key = restErrorKey(err, map);
    if (!key) {
        return false;
    }
    const status = map.notFound?.has(key) ? 404 : map.forbidden?.has(key) ? 403 : 400;
    res.status(status).json(err.params ? {message: key, params: err.params} : {message: key});
    return true;
}

/**
 * A where clause that leaves out deleted rows, so no REST query can forget it. Rows whose deleted
 * flag is null count as not deleted.
 *
 * @param {Object} [where] the conditions
 * @returns {Object} the conditions plus "not deleted"
 */
function notDeleted(where = {}) {
    return {...where, deleted: {[Op.not]: true}};
}

/**
 * Rows of a model that are not deleted, for REST queries the MetaModel helpers cannot express:
 * several conditions at once, OR, or a limit. A query on one column uses the model's getAllByKey
 * or getAllByKeyValues instead.
 *
 * @param {Object} model a MetaModel
 * @param {Object} where the conditions; "not deleted" is added
 * @param {Object} [options] more Sequelize options (transaction, attributes, order, limit, raw)
 * @returns {Promise<Array<Object>>} the rows, plain objects unless options.raw is false
 */
function findActive(model, where, options = {}) {
    return model.findAll({raw: true, ...options, where: notDeleted(where)});
}

/**
 * The first row of a model that matches and is not deleted. See findActive.
 *
 * @param {Object} model a MetaModel
 * @param {Object} where the conditions; "not deleted" is added
 * @param {Object} [options] more Sequelize options (transaction, attributes, order, raw)
 * @returns {Promise<Object|null>} the row, or null
 */
function findOneActive(model, where, options = {}) {
    return model.findOne({raw: true, ...options, where: notDeleted(where)});
}

/**
 * How many rows of a model match and are not deleted. See findActive.
 *
 * @param {Object} model a MetaModel
 * @param {Object} where the conditions; "not deleted" is added
 * @param {Object} [options] more Sequelize options (transaction)
 * @returns {Promise<number>} the count
 */
function countActive(model, where, options = {}) {
    return model.count({...options, where: notDeleted(where)});
}

/**
 * Whether a request body holds a NUL character (U+0000) in any string or object key, at any depth.
 * PostgreSQL text cannot store it, and Sequelize writes it as the two characters "\0" instead of
 * failing, so REST refuses it before any handler runs. Walks with its own stack, so a deeply nested
 * body cannot overflow the call stack.
 *
 * @param {*} value the parsed body, or a list of values to check
 * @returns {boolean}
 */
function containsNulCharacter(value) {
    const pending = [value];
    while (pending.length > 0) {
        const item = pending.pop();
        if (typeof item === 'string') {
            if (item.includes('\u0000')) {
                return true;
            }
        } else if (item !== null && typeof item === 'object') {
            for (const [key, child] of Object.entries(item)) {
                if (key.includes('\u0000')) {
                    return true;
                }
                pending.push(child);
            }
        }
    }
    return false;
}

module.exports = {
    canOf, parseIdOrHash, loadByIdOrHash, pickFields, errorKey, restErrorKey, sendKnownError, isText, readInteger,
    readDigits, readId, notDeleted, findActive, findOneActive, countActive, containsNulCharacter,
};
