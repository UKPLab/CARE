'use strict';

const crypto = require('crypto');
const {NO_API_EFFECT_RIGHTS, tokenRightGroupsFor} = require('./apiTokenRightGroups');

const PREFIX = 'care_';
const TOKEN_BYTES = 32;
const DISPLAY_PREFIX_HEX_LEN = 8;
// The right that lets a user use API keys at all: the API keys page, the cookie token routes, and
// every Bearer request (the owner must hold it right now; admins always do). Given to a role in
// Users › Rights Management. Never attachable to a key (NO_API_EFFECT_RIGHTS).
const API_TOKENS_VIEW_RIGHT = 'frontend.dashboard.api_tokens.view';

/**
 * Random CARE API secret. Prefix is for leak scanners; bytes are not derived from user data (P23).
 *
 * @returns {string} the secret
 */
function generateSecret() {
    return PREFIX + crypto.randomBytes(TOKEN_BYTES).toString('hex');
}

/**
 * One-way lookup hash. High-entropy secret, so SHA-256 is enough (not password PBKDF2).
 *
 * @param {string} secret the token secret
 * @returns {string} the sha256 hex hash
 */
function hashSecret(secret) {
    return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

/**
 * Stable list label. Never the full secret.
 *
 * @param {string} secret the token secret
 * @returns {string} the prefix shown in the token list
 */
function displayPrefixFromSecret(secret) {
    const hex = secret.slice(PREFIX.length, PREFIX.length + DISPLAY_PREFIX_HEX_LEN);
    return PREFIX + hex;
}

/**
 * Whether the system.auth.apiTokens.enabled setting is on.
 *
 * @param {string|null} value the setting value
 * @returns {boolean}
 */
function isApiTokensEnabled(value) {
    return String(value) === 'true';
}

// Days in milliseconds, for the expiry warnings.
const DAY_MS = 24 * 60 * 60 * 1000;

// The two expiry warning settings (days before expiry; 0 turns that warning off).
const EXPIRY_WARNING_SETTINGS = [
    'system.auth.apiTokens.expiryWarningFirstDays',
    'system.auth.apiTokens.expiryWarningSecondDays',
];
// Larger thresholds (100 years) count as off, so the date arithmetic stays in range.
const MAX_EXPIRY_WARNING_DAYS = 36500;

/**
 * The expiry warning thresholds from the two expiry warning settings: whole days above zero,
 * without repeats, smallest first, so the order the admin entered them in does not matter. A value
 * that is 0, empty, missing, negative, or not a whole number turns that warning off (sending no
 * mail is safer than guessing a value the admin did not set).
 *
 * @param {Array<string|number|null>} values the setting values, e.g. ["7", "1"]
 * @returns {number[]} the thresholds in days, e.g. [1, 7]; empty when both are off
 */
function parseExpiryWarningDays(values) {
    const days = values
        .map((value) => String(value ?? '').trim())
        .filter((value) => /^\d+$/.test(value))
        .map(Number)
        .filter((day) => day > 0 && day <= MAX_EXPIRY_WARNING_DAYS);
    return [...new Set(days)].sort((a, b) => a - b);
}

/**
 * Read the expiry warning thresholds (see parseExpiryWarningDays).
 *
 * @param {Object} models the database models
 * @param {boolean} [cached] read through the short-lived settings copy (for request handlers)
 * @returns {Promise<number[]>} the thresholds in days, smallest first
 */
async function loadExpiryWarningDays(models, cached = false) {
    const read = (key) => (cached ? models['setting'].getCached(key) : models['setting'].get(key));
    return parseExpiryWarningDays(await Promise.all(EXPIRY_WARNING_SETTINGS.map(read)));
}

/**
 * Whether a key expires within the largest enabled warning threshold (and has not expired yet).
 * For the expiresSoon flag of the token list; always false when both warnings are off.
 *
 * @param {Object} token the api_token row
 * @param {number[]} thresholds from parseExpiryWarningDays
 * @param {Date} [now] the current time
 * @returns {boolean}
 */
function tokenExpiresSoon(token, thresholds, now = new Date()) {
    if (!token.expiresAt || thresholds.length === 0) {
        return false;
    }
    const left = new Date(token.expiresAt).getTime() - now.getTime();
    return left > 0 && left <= thresholds[thresholds.length - 1] * DAY_MS;
}

/**
 * Blocked when the user has exactly one role and that role is guest.
 *
 * @param {Object} models the database models
 * @param {number} userId the user id
 * @returns {Promise<boolean>}
 */
async function hasOnlyGuestRole(models, userId) {
    const roleIds = await models['user_role_matching'].getUserRolesById(userId);
    if (roleIds.length !== 1) {
        return false;
    }
    const guestRole = await models['user_role'].findOne({
        where: {id: roleIds[0], name: 'guest'},
        attributes: ['id'],
        raw: true,
    });
    return Boolean(guestRole);
}

/**
 * All right names of a user, from the per-role lists of user.getUserRights.
 *
 * @param {Object} userRightsByRole role name to its right names
 * @returns {string[]} the unique right names
 */
function flattenOwnerRights(userRightsByRole) {
    return [...new Set(Object.values(userRightsByRole || {}).flat())];
}

/**
 * Whether the user has the admin role.
 *
 * @param {Object} models the database models
 * @param {number} userId the user id
 * @returns {Promise<boolean>}
 */
async function ownerIsAdmin(models, userId) {
    const roleIds = await models['user_role_matching'].getUserRolesById(userId);
    return models['user_role_matching'].isAdminInUserRoles(roleIds);
}

/**
 * Whether a logged-in user holds a right through their roles (admins hold every right). Used by
 * the cookie routes that manage tokens, which need the same right as the API tokens page.
 *
 * @param {Object} models the database models
 * @param {number} userId the user id
 * @param {string} right the right name
 * @returns {Promise<boolean>}
 */
async function userHasRight(models, userId, right) {
    if (await ownerIsAdmin(models, userId)) {
        return true;
    }
    const roleIds = await models['user_role_matching'].getUserRolesById(userId);
    return roleIds.length > 0 && models['user_role_matching'].hasAccessByUserRoles(roleIds, right);
}

/**
 * Rights the owner may attach to a token. Admin is treated as every defined user_right. Rights no
 * REST route checks (NO_API_EFFECT_RIGHTS) are never attachable, so the form does not offer them and
 * create refuses them.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @returns {Promise<string[]>} the right names
 */
async function listAttachableRights(models, userId) {
    let names;
    if (await ownerIsAdmin(models, userId)) {
        const rows = await models['user_right'].findAll({
            attributes: ['name', 'deleted'],
            raw: true,
        });
        names = rows.filter((row) => row.deleted !== true).map((row) => row.name);
    } else {
        names = flattenOwnerRights(await models['user'].getUserRights(userId));
    }
    return names.filter((name) => !NO_API_EFFECT_RIGHTS.includes(name));
}

/**
 * What the create form offers: every right the owner may attach, with its description, and one
 * preset per role. A preset is the role's rights cut down to what the owner may attach, so
 * choosing it can never widen a token. Admins see every role, other users their own roles.
 * The admin role has no rights of its own (it bypasses checks), so it is not a preset.
 * `groups` and `ungrouped` (apiTokenRightGroups.tokenRightGroupsFor) are the form's per-feature
 * checkboxes over the same rights, also cut down to what the owner may attach.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @returns {Promise<Object>} {rights: [{name, description}], roles: [{id, name, rights}], groups, ungrouped}
 */
async function listTokenRightChoices(models, userId) {
    const attachable = new Set(await listAttachableRights(models, userId));
    const rightRows = await models['user_right'].findAll({
        attributes: ['name', 'description', 'deleted'],
        order: [['name', 'ASC']],
        raw: true,
    });
    const rights = rightRows
        .filter((row) => row.deleted !== true && attachable.has(row.name))
        .map((row) => ({name: row.name, description: row.description}));

    const ownRoleIds = await models['user_role_matching'].getUserRolesById(userId);
    const admin = await models['user_role_matching'].isAdminInUserRoles(ownRoleIds);
    const roleRows = await models['user_role'].findAll({attributes: ['id', 'name', 'deleted'], raw: true});
    const roles = [];
    for (const role of roleRows) {
        if (role.deleted === true || role.name === 'admin' || !(admin || ownRoleIds.includes(role.id))) {
            continue;
        }
        const matches = await models['role_right_matching'].findAll({
            where: {userRoleId: role.id, deleted: false},
            attributes: ['userRightName'],
            raw: true,
        });
        roles.push({
            id: role.id,
            name: role.name,
            rights: [...new Set(matches.map((row) => row.userRightName))].filter((name) => attachable.has(name)),
        });
    }
    return {rights, roles, ...tokenRightGroupsFor(attachable)};
}

/**
 * What a token is and may do right now, for GET /rest/v1/me. Uses the access bearerAuth loaded for
 * this request (loadTokenAccess), so the rights listed are exactly the ones the request checks use.
 *
 * @param {Object} models the database models
 * @param {Object} token the api_token row
 * @param {Object} access req.apiAccess from loadTokenAccess
 * @returns {Promise<Object>} {token, user, rights}
 */
async function describeToken(models, token, access) {
    const user = await models['user'].findOne({
        where: {id: token.userId},
        attributes: ['id', 'userName', 'firstName', 'lastName'],
        raw: true,
    });
    return {
        token: {
            id: token.id,
            name: token.name,
            prefix: token.prefix,
            createdAt: token.createdAt,
            lastUsedAt: token.lastUsedAt,
            expiresAt: token.expiresAt ?? null,
        },
        user: {...user, roles: access.roleNames},
        rights: [...access.rights].sort(),
    };
}

/**
 * Everything a REST request needs to know about its token, loaded once: whether the owner still
 * exists, whether they are guest-only, whether they may use API keys at all (they hold
 * API_TOKENS_VIEW_RIGHT through a role, or are an admin), and which of the token's rights the owner
 * still holds (all of them for an admin owner). Same rule as hasOnlyGuestRole for guests, and the right check every
 * route uses, in five reads (three of them in parallel).
 *
 * @param {Object} models the database models
 * @param {Object} token the api_token row
 * @returns {Promise<Object|null>} {guestOnly, mayUseApiKeys, rights (a Set of right names), roleNames, roles ([{id, name}])}, or null when the owner is gone or deleted
 */
async function loadTokenAccess(models, token) {
    // Independent reads in parallel: the owner row, their roles, and the rights stored on the token.
    const [owner, roleIds, stored] = await Promise.all([
        models['user'].findOne({where: {id: token.userId}, attributes: ['id', 'deleted'], raw: true}),
        models['user_role_matching'].getUserRolesById(token.userId),
        models['api_token_right'].findAll({
            where: {apiTokenId: token.id, deleted: false},
            attributes: ['userRightName'],
            raw: true,
        }),
    ]);
    if (!owner || owner.deleted) {
        return null;
    }
    const [roles, held] = roleIds.length === 0 ? [[], []] : await Promise.all([
        models['user_role'].findAll({where: {id: roleIds}, attributes: ['id', 'name'], raw: true}),
        // Same lookup as user_role_matching.hasAccessByUserRoles, for all the owner's roles at once.
        models['role_right_matching'].findAll({where: {userRoleId: roleIds}, attributes: ['userRightName'], raw: true}),
    ]);
    const guestOnly = roleIds.length === 1 && roles.some((role) => role.id === roleIds[0] && role.name === 'guest');
    const isAdmin = roles.some((role) => role.name === 'admin');
    const heldNames = new Set(held.map((row) => row.userRightName));
    let rights = stored.map((row) => row.userRightName);
    if (!isAdmin) {
        rights = rights.filter((name) => heldNames.has(name));
    }
    // Read from the database on every request (role rights and role matchings are not cached), so
    // taking the right from a role, or a role from the user, stops the key on its next request.
    const mayUseApiKeys = isAdmin || heldNames.has(API_TOKENS_VIEW_RIGHT);
    return {guestOnly, mayUseApiKeys, rights: new Set(rights), roleNames: roles.map((role) => role.name), roles};
}

module.exports = {
    PREFIX,
    API_TOKENS_VIEW_RIGHT,
    generateSecret,
    hashSecret,
    displayPrefixFromSecret,
    isApiTokensEnabled,
    parseExpiryWarningDays,
    loadExpiryWarningDays,
    tokenExpiresSoon,
    hasOnlyGuestRole,
    flattenOwnerRights,
    ownerIsAdmin,
    userHasRight,
    listAttachableRights,
    listTokenRightChoices,
    describeToken,
    loadTokenAccess,
};
