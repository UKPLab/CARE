'use strict';

/**
 * The "Key rights" line added to every operation's description when the spec is bundled.
 * Swagger UI hides the x-care-rights extension, so this line is what readers see. It is built from
 * x-care-rights (the list the route test checks), with the feature names of the "Create API key"
 * form, so it matches what the key owner ticked.
 */

const {GROUP_DEFINITIONS, UNGROUPED_DEFINITIONS} = require('../../utils/apiTokenRightGroups');
const {translateMaybeKey} = require('../../../utils/i18n');

const LABELS = 'dashboard.apiTokens.groups.';
const DASHBOARD_PREFIX = 'frontend.dashboard.';

/**
 * The form's name of a feature.
 *
 * @param {Object} group a feature of GROUP_DEFINITIONS
 * @returns {string} its translated name, e.g. "Documents"
 */
const groupName = (group) => translateMaybeKey(`${LABELS}${group.key}.name`);
/**
 * The form's name of a feature's extra.
 *
 * @param {Object} group a feature of GROUP_DEFINITIONS
 * @param {Object} extra one of its extras
 * @returns {string} the extra's translated name, e.g. "Upload files"
 */
const extraName = (group, extra) => translateMaybeKey(`${LABELS}${group.key}.extras.${extra.key}`);

/**
 * The form's name for one right, as listed on a route.
 *
 * @param {string} right the right name
 * @param {string[]} listed every right the route lists
 * @param {boolean} anyOf whether the route needs one of the rights (x-care-rights-mode: any)
 * @returns {string} e.g. "Documents", "Upload files", "Documents: Upload files"
 */
function rightLabel(right, listed, anyOf) {
    const own = GROUP_DEFINITIONS.find((group) => group.rights.includes(right));
    if (own) {
        return groupName(own);
    }
    const withExtra = GROUP_DEFINITIONS.filter((group) => group.extras.some((extra) => extra.rights.includes(right)));
    // A right that is an extra of two features: take the feature whose own right the route also lists.
    const group = withExtra.find((g) => g.rights.every((r) => listed.includes(r))) || withExtra[0];
    if (group) {
        const extra = group.extras.find((e) => e.rights.includes(right));
        const ownListed = group.rights.every((r) => listed.includes(r));
        // "Documents + Upload files" reads well; in a "one of" list the extra needs its feature name.
        return ownListed && !anyOf ? extraName(group, extra) : `${groupName(group)}: ${extraName(group, extra)}`;
    }
    const ungrouped = UNGROUPED_DEFINITIONS.find((entry) => entry.right === right);
    return ungrouped ? translateMaybeKey(ungrouped.label) : right;
}

/**
 * A right name without the common dashboard prefix, for the list in brackets.
 *
 * @param {string} right the right name
 * @returns {string} e.g. "documents.view" for "frontend.dashboard.documents.view"
 */
const shortName = (right) => (right.startsWith(DASHBOARD_PREFIX) ? right.slice(DASHBOARD_PREFIX.length) : right);

/**
 * The Markdown "Key rights" line of one operation.
 *
 * @param {Object} op the OpenAPI operation
 * @returns {string|null} the line, or null when the operation has no x-care-rights
 */
function keyRightsLine(op) {
    const rights = op['x-care-rights'];
    if (!Array.isArray(rights)) {
        return null;
    }
    if (Array.isArray(op.security) && op.security.length === 0) {
        return '**Key rights:** none, no key needed.';
    }
    if (rights.length === 0) {
        return '**Key rights:** none, any valid key works.';
    }
    const anyOf = op['x-care-rights-mode'] === 'any' && rights.length > 1;
    const labels = rights.map((right) => rightLabel(right, rights, anyOf));
    const names = rights.map((right) => `\`${shortName(right)}\``).join(', ');
    const text = anyOf ? `one of ${labels.join(', ')}` : labels.join(' + ');
    return `**Key rights:** ${text} (${names})`;
}

/**
 * Add the "Key rights" line at the end of every operation's description.
 *
 * @param {Object} paths the bundled `paths` object; changed in place
 */
function addKeyRightsLines(paths) {
    for (const item of Object.values(paths)) {
        for (const op of Object.values(item || {})) {
            if (!op || typeof op !== 'object' || Array.isArray(op)) {
                continue;
            }
            const line = keyRightsLine(op);
            if (line) {
                op.description = op.description ? `${op.description.trimEnd()}\n\n${line}` : line;
            }
        }
    }
}

module.exports = {addKeyRightsLines, keyRightsLine};
