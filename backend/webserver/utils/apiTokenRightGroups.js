'use strict';

/**
 * How the "Create API key" form groups the rights a key can carry. Every entry only names rights
 * that exist; nothing here grants anything. The form gets these through GET /auth/api-tokens/rights
 * (listTokenRightChoices), cut down to what the owner may attach.
 *
 * Labels are i18n keys of the frontend (dashboard.apiTokens.groups...).
 */

const D = 'frontend.dashboard.';
const LABELS = 'dashboard.apiTokens.groups.';

/**
 * Rights that no /rest/v1 route checks (dashboard pages, AI pages, socket-only actions). A key
 * cannot be given them: the form does not offer them and POST /auth/api-tokens refuses them like a
 * right the owner does not hold. Keys that already carry one keep it; it does nothing over the API.
 */
const NO_API_EFFECT_RIGHTS = Object.freeze([
    D + 'ai_budget.view',
    D + 'ai_hooks.view',
    D + 'ai_log.view',
    D + 'ai_models.view',
    D + 'api_tokens.view',
    D + 'home.view',
    D + 'home.guestView',
    D + 'triggers.view',
    D + 'trigger_logs.view',
    D + 'users.view',
    D + 'studies.view.readOnly',
    D + 'studies.view.userPrivateInfo',
    D + 'studies.view.userPublicInfo',
    'frontend.preferences.disableLanguageSelection',
    'study.template.edit',
    'study.template.delete',
]);

/**
 * One group per feature: `rights` is the feature's own right (read and write: the API has no
 * read-only right for these), `extras` widen it. `note` marks groups with a hint line.
 * A right may be an extra of two features (assignments.viewAll, assignments.replaceDeleteSubmissions).
 */
const GROUP_DEFINITIONS = [
    {key: 'documents', rights: [D + 'documents.view'], extras: [
        {key: 'upload', rights: [D + 'documents.upload']},
        {key: 'replace', rights: [D + 'assignments.replaceDeleteSubmissions']},
        {key: 'all', rights: [D + 'assignments.viewAll']},
    ]},
    {key: 'projects', rights: [D + 'projects.view'], note: true, extras: []},
    {key: 'studies', rights: [D + 'studies.view'], note: true, extras: [
        {key: 'seeAll', rights: [D + 'studies.fullAccess']},
        {key: 'manage', rights: [D + 'studies.canManageStudies']},
    ]},
    {key: 'sessions', rights: [D + 'my_sessions.view'], extras: []},
    {key: 'review', rights: [D + 'studies.addSingleAssignments'], note: true, extras: [
        {key: 'bulk', rights: [D + 'studies.addBulkAssignments']},
    ]},
    {key: 'assignments', rights: [D + 'assignments.view'], extras: [
        {key: 'all', rights: [D + 'assignments.viewAll']},
        {key: 'edit', rights: [D + 'assignments.edit']},
    ]},
    {key: 'submissions', rights: [D + 'submissions.view'], extras: [
        {key: 'forOthers', rights: [D + 'assignments.uploadForOthers']},
        {key: 'replace', rights: [D + 'assignments.replaceDeleteSubmissions']},
    ]},
    {key: 'templates', rights: [D + 'templates.view'], note: true, extras: []},
    {key: 'workflows', rights: [D + 'workflows.view'], extras: []},
    {key: 'tags', rights: [D + 'tags.view'], extras: []},
    {key: 'configurations', rights: [D + 'configurations.manage'], note: true, extras: []},
    {key: 'users', rights: ['backend.socket.user.getUsers.student'], extras: [
        {key: 'mentors', rights: ['backend.socket.user.getUsers.mentor']},
        {key: 'all', rights: ['backend.socket.user.getUsers.all']},
    ]},
];

/**
 * Rights that do something over the API but belong to no group: offered only in the per-right
 * list, with a label for its "Used by" column.
 */
const UNGROUPED_DEFINITIONS = [
    {right: D + 'session_overview.view', label: LABELS + 'ungrouped.sessionsReadOnly'},
];

/**
 * The groups as the form shows them: with their label keys, and only what the owner may attach.
 * A group is left out when its own right is not attachable, an extra when its right is not.
 *
 * @param {Set<string>} attachable right names the owner may attach (listAttachableRights)
 * @returns {{groups: Object[], ungrouped: Object[]}} groups: [{key, label, description, note, rights,
 *   extras: [{key, label, rights}]}], ungrouped: [{right, label}]
 */
function tokenRightGroupsFor(attachable) {
    const allAttachable = (rights) => rights.every((right) => attachable.has(right));
    const groups = GROUP_DEFINITIONS
        .filter((group) => allAttachable(group.rights))
        .map((group) => ({
            key: group.key,
            label: `${LABELS}${group.key}.name`,
            description: `${LABELS}${group.key}.allows`,
            note: group.note ? `${LABELS}${group.key}.note` : null,
            rights: [...group.rights],
            extras: group.extras
                .filter((extra) => allAttachable(extra.rights))
                .map((extra) => ({
                    key: extra.key,
                    label: `${LABELS}${group.key}.extras.${extra.key}`,
                    rights: [...extra.rights],
                })),
        }));
    const ungrouped = UNGROUPED_DEFINITIONS
        .filter((entry) => attachable.has(entry.right))
        .map((entry) => ({...entry}));
    return {groups, ungrouped};
}

module.exports = {
    NO_API_EFFECT_RIGHTS,
    GROUP_DEFINITIONS,
    UNGROUPED_DEFINITIONS,
    tokenRightGroupsFor,
};
