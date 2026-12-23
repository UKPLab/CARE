'use strict';

/**
 * User lookup by email or external id, and role names, for /rest/v1/users and /rest/v1/roles.
 *
 * REST-only: the dashboard keeps using its socket methods, which these functions mirror where noted
 * ("Mirrors …"). Called by the routes in routes/rest/.
 */

const TranslatableError = require('../../utils/TranslatableError');
const {Op} = require('sequelize');
const {findActive} = require('../utils/restHelpers');

const USER_LOOKUP_LIMIT = 100;

/**
 * Role ids and names, for /rest/v1/roles and for every REST function that resolves a role.
 * Roles are a public table in the dashboard too.
 *
 * @param {Object} options the REST options (models, transaction)
 * @returns {Promise<Array<Object>>} the roles (id, name)
 */
async function listRoles(options) {
    return options.models['user_role'].getAll({
        attributes: ['id', 'name'],
        order: [['id', 'ASC']],
        transaction: options.transaction,
    });
}

/**
 * Load users by id. Each one must exist and not be deleted. Used wherever a request names users
 * (reviewers, shares, session copies).
 *
 * @param {Object} models the database models
 * @param {number[]} ids the user ids
 * @param {Object} [transaction] the Sequelize transaction
 * @param {string} [notFoundKey] the error for an id that has no user; reviewers by default
 * @returns {Promise<Array<Object>>} the users (id only; no names, which a script does not need)
 * @throws {TranslatableError} notFoundKey (errors.rest.reviewerNotFound) for the first id that has no user
 */
async function loadUsersByIds(models, ids, transaction, notFoundKey = 'errors.rest.reviewerNotFound') {
    if (ids.length === 0) {
        return [];
    }
    const users = await models['user'].getAllByKey('id', ids, {attributes: ['id'], transaction});
    for (const id of ids) {
        if (!users.some((user) => user.id === id)) {
            throw new TranslatableError(notFoundKey, {id});
        }
    }
    return users;
}

/**
 * The users the caller may list, with their role names: those with a role the caller may list users
 * of (backend.socket.user.getUsers.<role>, or .all). Same rule as the dashboard user table.
 *
 * @param {Object} models the database models
 * @param {number[]} ids the user ids
 * @param {Function} canSeeRole resolves to true when the caller may list users of that role ('all' for every role)
 * @param {Object} [transaction] the Sequelize transaction
 * @returns {Promise<Map<number, string[]>>} user id to its role names, for the listable users only
 */
async function listableUsers(models, ids, canSeeRole, transaction) {
    const listable = new Map();
    if (ids.length === 0) {
        return listable;
    }
    const roleNameById = Object.fromEntries((await listRoles({models, transaction})).map((role) => [role.id, role.name]));
    // Roles of all users in one query (same filter as user_role_matching.getUserRolesById).
    const matches = await models['user_role_matching'].getAllByKey('userId', ids,
        {attributes: ['userId', 'userRoleId'], transaction});
    const roleIdsByUser = new Map(ids.map((id) => [id, []]));
    for (const match of matches) {
        roleIdsByUser.get(match.userId)?.push(match.userRoleId);
    }
    const seeAll = await canSeeRole('all');
    const roleVisible = {};
    for (const id of ids) {
        // A role listed twice for one user is shown once.
        const roles = [...new Set(roleIdsByUser.get(id).map((roleId) => roleNameById[roleId]).filter(Boolean))];
        let visible = seeAll;
        for (const role of roles) {
            if (visible) {
                break;
            }
            if (roleVisible[role] === undefined) {
                roleVisible[role] = await canSeeRole(role);
            }
            visible = roleVisible[role];
        }
        if (visible) {
            listable.set(id, roles);
        }
    }
    return listable;
}

/**
 * Check that every id names a user who exists, is not deleted and whom the caller may list
 * (listableUsers). Used where a request names other users (reviewers, session copies).
 * Both checks are made before any error, and the error names the first failing id in input order,
 * so a hidden user is answered exactly like a missing one: checking existence first would tell
 * which hidden ids exist.
 *
 * @param {Object} models the database models
 * @param {number[]} ids the user ids
 * @param {Function} canSeeRole resolves to true when the caller may list users of that role ('all' for every role)
 * @param {Object} [transaction] the Sequelize transaction
 * @param {string} notFoundKey the error for an id that has no user or one the caller may not list
 * @returns {Promise<void>}
 * @throws {TranslatableError} notFoundKey with params.id for the first id that is missing or hidden
 */
async function requireListableUsers(models, ids, canSeeRole, transaction, notFoundKey) {
    if (ids.length === 0) {
        return;
    }
    const users = await models['user'].getAllByKey('id', ids, {attributes: ['id'], transaction});
    const existing = new Set(users.map((user) => user.id));
    const listable = await listableUsers(models, ids, canSeeRole, transaction);
    const failing = ids.find((id) => !existing.has(id) || !listable.has(id));
    if (failing !== undefined) {
        throw new TranslatableError(notFoundKey, {id: failing});
    }
}

/**
 * User lookup for /rest/v1/users only.
 * Finds users by exact email or external id and returns their id and role names. There is no
 * "list everyone" path, and a user whose roles the caller may not list is left out without an error.
 * Names are not returned: a script needs only the id, and an AI agent using a key gets no names.
 *
 * @param {Object} data
 * @param {string[]} data.emails the emails to look up
 * @param {number[]} data.extIds the external ids to look up
 * @param {Function} data.canSeeRole true when the caller may list users of that role
 * @param {Object} options the REST options (models)
 * @returns {Promise<Array<Object>>} the users (id, roles, and the email or extId asked for)
 */
async function findUsers({emails, extIds, canSeeRole}, options) {
    const models = options.models;
    const matchers = [];
    if (emails.length > 0) {
        matchers.push({email: {[Op.in]: emails}});
    }
    if (extIds.length > 0) {
        matchers.push({extId: {[Op.in]: extIds}});
    }
    if (matchers.length === 0) {
        return [];
    }
    const rows = await findActive(models['user'], {[Op.or]: matchers}, {
        attributes: ['id', 'email', 'extId'],
        order: [['id', 'ASC']],
        limit: USER_LOOKUP_LIMIT,
    });

    const listable = await listableUsers(models, rows.map((row) => row.id), canSeeRole);
    const users = [];
    for (const row of rows) {
        const roles = listable.get(row.id);
        if (!roles) {
            continue;
        }
        // Echo only the key the caller already supplied, so a lookup by external id does not reveal an email.
        const user = {id: row.id, roles};
        if (emails.includes(row.email)) {
            user.email = row.email;
        }
        if (extIds.includes(row.extId)) {
            user.extId = row.extId;
        }
        users.push(user);
    }
    return users;
}

module.exports = {
    USER_LOOKUP_LIMIT,
    findUsers,
    listableUsers,
    listRoles,
    loadUsersByIds,
    requireListableUsers,
};
