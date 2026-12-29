"use strict";

const {QUEUE_STATUS} = require("../triggerQueueStatus.js");

/**
 * Usage status of assessment, rubric and criterion versions, for the Status column of the dashboard.
 *
 * - `inUse`: used by a study, directly (a study step references the assessment version) or through the chain
 *   study step → assessment version → rubric version → criterion version;
 * - `referenced`: not used by a study, but referenced by something that protects it from deletion (an assessment
 *   used by a study template, a trigger, a trigger action or a pending run; a rubric used by a live assessment
 *   version; a criterion used by a live rubric version);
 * - `notInUse`: nothing protects it.
 * Soft-deleted study steps and studies still count (results and exports use them), as in the delete check. The
 * status is computed from the stored relationships on every request, with a fixed number of queries; it is for
 * display only, the delete events check again in their transaction.
 *
 * The JSON references are read with the database function of the reference guard (`assessment_json_reference_ids`,
 * migration 20261116120000), so the status and the guard read the same shapes.
 */

const STATUS = Object.freeze({inUse: "inUse", referenced: "referenced", notInUse: "notInUse"});

/** Stronger status of two */
const stronger = (a, b) => (a === STATUS.inUse || b === STATUS.inUse ? STATUS.inUse
    : a === STATUS.referenced || b === STATUS.referenced ? STATUS.referenced : STATUS.notInUse);

/**
 * Status of every live version of the three kinds.
 * @param {import("sequelize").Sequelize} sequelize
 * @param {Object} [options] Sequelize options (transaction)
 * @returns {Promise<{assessment: Map<number, string>, rubric: Map<number, string>, criterion: Map<number, string>}>}
 *   version id → status; a version that is missing from a map is `notInUse`
 */
async function usageStatuses(sequelize, options = {}) {
    const select = (sql, replacements = {}) => sequelize.query(sql, {replacements, transaction: options.transaction, type: sequelize.QueryTypes.SELECT});

    const studyRefs = await select(
        `SELECT DISTINCT r.id::int AS id, st.template AS template
         FROM study_step ss JOIN study st ON st.id = ss."studyId"
         CROSS JOIN LATERAL assessment_json_reference_ids(ss.configuration) AS r(id)`);
    const otherRefs = await select(
        `SELECT DISTINCT r.id::int AS id FROM "trigger" t CROSS JOIN LATERAL assessment_json_reference_ids(t.configuration) AS r(id) WHERE t.deleted = false
         UNION
         SELECT DISTINCT r.id::int FROM trigger_action a CROSS JOIN LATERAL assessment_json_reference_ids(a.configuration) AS r(id) WHERE a.deleted = false
         UNION
         SELECT DISTINCT r.id::int FROM trigger_queue q CROSS JOIN LATERAL assessment_json_reference_ids(q.configuration) AS r(id)
         WHERE q.deleted = false AND q.status IN (:active)`,
        {active: [QUEUE_STATUS.PENDING, QUEUE_STATUS.RUNNING]});

    const assessment = new Map();
    for (const {id, template} of studyRefs) {
        assessment.set(id, stronger(assessment.get(id), template ? STATUS.referenced : STATUS.inUse));
    }
    for (const {id} of otherRefs) {
        assessment.set(id, stronger(assessment.get(id), STATUS.referenced));
    }

    // links of live versions only: a deleted version protects nothing
    const rubricLinks = await select(
        `SELECT ar."assessmentId" AS parent, ar."rubricId" AS child FROM assessment_rubric ar
         JOIN assessment a ON a.id = ar."assessmentId" WHERE ar.deleted = false AND a.deleted = false`);
    const criterionLinks = await select(
        `SELECT rc."rubricId" AS parent, rc."criterionId" AS child FROM rubric_criterion rc
         JOIN rubric r ON r.id = rc."rubricId" WHERE rc.deleted = false AND r.deleted = false`);

    const inherit = (links, parents) => {
        const children = new Map();
        for (const {parent, child} of links) {
            const status = parents.get(parent) === STATUS.inUse ? STATUS.inUse : STATUS.referenced;
            children.set(child, stronger(children.get(child), status));
        }
        return children;
    };
    const rubric = inherit(rubricLinks, assessment);
    const criterion = inherit(criterionLinks, rubric);
    return {assessment, rubric, criterion};
}

/**
 * Adds `status` to version rows (`id`) or, with `groupKey`, the strongest status of the live versions of each row's
 * group (the latest-version rows of the dashboard tables).
 * @param {Object[]} rows
 * @param {Map<number, string>} statuses version id → status
 * @param {Object} [groups] for group status: `{key: "criterionGroupId", versions: [{id, groupId}]}` (all live versions)
 * @returns {Object[]} new rows
 */
function withStatus(rows, statuses, groups = null) {
    if (!groups) {
        return rows.map((row) => ({...row, status: statuses.get(row.id) ?? STATUS.notInUse}));
    }
    const byGroup = new Map();
    for (const {id, groupId} of groups.versions) {
        byGroup.set(groupId, stronger(byGroup.get(groupId), statuses.get(id) ?? STATUS.notInUse));
    }
    return rows.map((row) => ({...row, status: byGroup.get(row[groups.key]) ?? STATUS.notInUse}));
}


const GROUP_KEYS = Object.freeze({assessment: "assessmentGroupId", rubric: "rubricGroupId", criterion: "criterionGroupId"});

/**
 * Latest-version rows of one kind with the status of their whole group (any live version used gives `inUse`).
 * @param {import("sequelize").Sequelize} sequelize
 * @param {"assessment"|"rubric"|"criterion"} kind
 * @param {Object[]} rows rows of queryLatestVersions
 * @returns {Promise<Object[]>}
 */
async function latestRowsWithStatus(sequelize, kind, rows) {
    const statuses = await usageStatuses(sequelize);
    const versions = await sequelize.query(
        `SELECT id, "${GROUP_KEYS[kind]}" AS "groupId" FROM "${kind}" WHERE deleted = false`,
        {type: sequelize.QueryTypes.SELECT});
    return withStatus(rows, statuses[kind], {key: GROUP_KEYS[kind], versions});
}

/**
 * Version rows (`id`) of one kind with the status of each exact version.
 * @param {import("sequelize").Sequelize} sequelize
 * @param {"assessment"|"rubric"|"criterion"} kind
 * @param {Object[]} rows
 * @returns {Promise<Object[]>}
 */
async function versionRowsWithStatus(sequelize, kind, rows) {
    return withStatus(rows, (await usageStatuses(sequelize))[kind]);
}

module.exports = {STATUS, usageStatuses, withStatus, latestRowsWithStatus, versionRowsWithStatus};
