'use strict';

/**
 * Repairs annotations and main comments that got out of step (issue #69).
 *
 * Saving an annotation card used to send the annotation and its main comment (the comment without a parent)
 * in two separate transactions, so one could be saved while the other stayed a draft or went missing.
 * The sockets now keep both in one transaction; this migration repairs rows written before that.
 *
 * Only rows that are out of step are touched. Annotations where both rows are still drafts are left alone:
 * they are being created right now. No saved annotation is deleted.
 *
 * A: saved annotation, main comment still a draft  -> save the comment (it would reopen in edit mode on every visit)
 * B: draft annotation, main comment already saved  -> save the annotation (other users only see a loading card)
 * C: annotation without a main comment            -> add an empty saved main comment, so the highlight has a card again
 * D: comments of a deleted annotation             -> delete them, as deleting an annotation does today
 *
 * Backup: when there is something to repair, the old values of every repaired row (and the ids of the added
 * comments) are saved in the table annotation_comment_repair_backup, in the same transaction as the repair.
 * When nothing is out of step, no table is created and nothing changes.
 * down() restores from that table and drops it. A row changed by a user after the repair is kept as it is,
 * and an added comment is only removed while it is unchanged and has no replies, votes or states.
 * Without the table (nothing was repaired) down() does nothing.
 */

const BACKUP_TABLE = 'annotation_comment_repair_backup';

const MAIN_COMMENT_OF = (annotation) => `
    c."annotationId" = ${annotation}.id
    AND c."parentCommentId" IS NULL
    AND c.deleted = false`;

// Ids of the rows each rule repairs
const CANDIDATES = {
    C: `
        SELECT a.id FROM annotation AS a
        WHERE a.deleted = false
          AND NOT EXISTS (SELECT 1 FROM comment AS c WHERE ${MAIN_COMMENT_OF("a")})`,
    B: `
        SELECT a.id FROM annotation AS a
        WHERE a.deleted = false
          AND a.draft = true
          AND EXISTS (SELECT 1 FROM comment AS c WHERE ${MAIN_COMMENT_OF("a")} AND c.draft = false)`,
    A: `
        SELECT c.id FROM comment AS c
        JOIN annotation AS a ON ${MAIN_COMMENT_OF("a")}
        WHERE c.draft = true
          AND a.deleted = false
          AND a.draft = false`,
    D: `
        SELECT c.id FROM comment AS c
        JOIN annotation AS a ON c."annotationId" = a.id
        WHERE c.deleted = false
          AND a.deleted = true`,
};

// B only gains rows through C, so checking the four rules on the current data finds every case
const ANYTHING_TO_REPAIR = `
    SELECT (EXISTS (${CANDIDATES.C}) OR EXISTS (${CANDIDATES.B})
         OR EXISTS (${CANDIDATES.A}) OR EXISTS (${CANDIDATES.D})) AS "anythingToRepair"`;

// NOW() is the start of the transaction, so "repairedAt" equals the "updatedAt" the repair writes
const CREATE_BACKUP_TABLE = `
    CREATE TABLE ${BACKUP_TABLE} (
        id SERIAL PRIMARY KEY,
        rule CHAR(1) NOT NULL,
        "tableName" VARCHAR(16) NOT NULL,
        "rowId" INTEGER NOT NULL,
        "oldDraft" BOOLEAN,
        "oldDeleted" BOOLEAN,
        "oldDeletedAt" TIMESTAMP WITH TIME ZONE,
        "oldUpdatedAt" TIMESTAMP WITH TIME ZONE,
        "repairedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        UNIQUE ("tableName", "rowId")
    )`;

/**
 * Saves the old values of the rows a rule repairs, then repairs exactly those rows.
 * @param {string} rule The rule letter, a key of CANDIDATES.
 * @param {string} table The table the rule changes: annotation or comment.
 * @param {string} set The SET clause of the repair.
 * @returns {string[]} The backup and the repair statement.
 */
function backupAndRepair(rule, table, set) {
    return [
        `
        INSERT INTO ${BACKUP_TABLE} (rule, "tableName", "rowId", "oldDraft", "oldDeleted", "oldDeletedAt", "oldUpdatedAt", "repairedAt")
        SELECT '${rule}', '${table}', t.id, t.draft, t.deleted, t."deletedAt", t."updatedAt", NOW()
        FROM ${table} AS t
        WHERE t.id IN (${CANDIDATES[rule]})`,
        `
        UPDATE ${table} AS t
        SET ${set}, "updatedAt" = NOW()
        FROM ${BACKUP_TABLE} AS b
        WHERE b.rule = '${rule}' AND b."rowId" = t.id`,
    ];
}

// Order matters: C gives every annotation a main comment, then B saves annotations whose main comment is saved
// (including the ones added by C). No row is repaired by two rules.
const REPAIR_STEPS = [
    `
        WITH added AS (
            INSERT INTO comment ("userId", text, draft, tags, "documentId", "studySessionId", "studyStepId",
                                 "annotationId", "parentCommentId", anonymous, deleted, "createdAt", "updatedAt")
            SELECT a."userId", NULL, false, '[]', a."documentId", a."studySessionId", a."studyStepId",
                   a.id, NULL, COALESCE(a.anonymous, false), false, NOW(), NOW()
            FROM annotation AS a
            WHERE a.id IN (${CANDIDATES.C})
            RETURNING id
        )
        INSERT INTO ${BACKUP_TABLE} (rule, "tableName", "rowId", "repairedAt")
        SELECT 'C', 'comment', id, NOW() FROM added`,
    ...backupAndRepair('B', 'annotation', 'draft = false'),
    ...backupAndRepair('A', 'comment', 'draft = false'),
    ...backupAndRepair('D', 'comment', 'deleted = true, "deletedAt" = NOW()'),
];

const BACKUP_EXISTS = `SELECT to_regclass('public.${BACKUP_TABLE}') IS NOT NULL AS "backupExists"`;

/**
 * Puts back the old values of the repaired rows of a table that nobody changed since the repair.
 * @param {string} table annotation or comment.
 * @returns {string} The restore statement.
 */
function restoreUnchanged(table) {
    return `
        UPDATE ${table} AS t
        SET draft = b."oldDraft", deleted = b."oldDeleted", "deletedAt" = b."oldDeletedAt", "updatedAt" = b."oldUpdatedAt"
        FROM ${BACKUP_TABLE} AS b
        WHERE b."tableName" = '${table}'
          AND b.rule <> 'C'
          AND b."rowId" = t.id
          AND t."updatedAt" = b."repairedAt"`;
}

// Replies, votes and states would be deleted with the comment (cascade), so such a comment stays
const RESTORE_STEPS = [
    `
        DELETE FROM comment AS c
        USING ${BACKUP_TABLE} AS b
        WHERE b.rule = 'C'
          AND b."rowId" = c.id
          AND c."updatedAt" = b."repairedAt"
          AND NOT EXISTS (SELECT 1 FROM comment AS r WHERE r."parentCommentId" = c.id)
          AND NOT EXISTS (SELECT 1 FROM comment_vote AS v WHERE v."commentId" = c.id)
          AND NOT EXISTS (SELECT 1 FROM comment_state AS s WHERE s."commentId" = c.id)`,
    restoreUnchanged('annotation'),
    restoreUnchanged('comment'),
    `DROP TABLE ${BACKUP_TABLE}`,
];

module.exports = {
    async up(queryInterface, Sequelize) {
        const sequelize = queryInterface.sequelize;
        await sequelize.transaction(async (transaction) => {
            const [{anythingToRepair}] = await sequelize.query(ANYTHING_TO_REPAIR, {type: Sequelize.QueryTypes.SELECT, transaction});
            if (!anythingToRepair) {
                return;
            }
            await sequelize.query(CREATE_BACKUP_TABLE, {transaction});
            for (const sql of REPAIR_STEPS) {
                await sequelize.query(sql, {transaction});
            }
        });
    },

    async down(queryInterface, Sequelize) {
        const sequelize = queryInterface.sequelize;
        await sequelize.transaction(async (transaction) => {
            const [{backupExists}] = await sequelize.query(BACKUP_EXISTS, {type: Sequelize.QueryTypes.SELECT, transaction});
            if (!backupExists) {
                return;
            }
            for (const sql of RESTORE_STEPS) {
                await sequelize.query(sql, {transaction});
            }
        });
    },
};
