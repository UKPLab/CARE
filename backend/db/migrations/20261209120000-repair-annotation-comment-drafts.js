'use strict';

/**
 * Repairs annotations and main comments that got out of step (issue #69).
 *
 * Saving an annotation card used to send the annotation and its main comment (the comment without a parent)
 * in two separate transactions, so one could be saved while the other stayed a draft or went missing.
 * The sockets now keep both in one transaction; this migration repairs rows written before that.
 *
 * Every rule only touches rows that are out of step, so running it again changes nothing.
 * Annotations where both rows are still drafts are left alone: they are being created right now.
 * No saved annotation is deleted.
 *
 * A: saved annotation, main comment still a draft  -> save the comment (it would reopen in edit mode on every visit)
 * B: draft annotation, main comment already saved  -> save the annotation (cancelling an edit would delete it)
 * C: annotation without a main comment            -> add an empty saved main comment, so the highlight has a card again
 * D: comments of a deleted annotation             -> delete them, as deleting an annotation does today
 */

const MAIN_COMMENT_OF = (annotation) => `
    c."annotationId" = ${annotation}.id
    AND c."parentCommentId" IS NULL
    AND c.deleted = false`;

// Order matters: C gives every annotation a main comment, B then saves annotations whose main comment is saved
// (including the ones added by C), and A runs last so a second run finds nothing to change.
const RULES = [
    // C: main comment added for an annotation without one
    `
        INSERT INTO comment ("userId", text, draft, tags, "documentId", "studySessionId", "studyStepId",
                             "annotationId", "parentCommentId", anonymous, deleted, "createdAt", "updatedAt")
        SELECT a."userId", NULL, false, '[]', a."documentId", a."studySessionId", a."studyStepId",
               a.id, NULL, COALESCE(a.anonymous, false), false, NOW(), NOW()
        FROM annotation AS a
        WHERE a.deleted = false
          AND NOT EXISTS (SELECT 1 FROM comment AS c WHERE ${MAIN_COMMENT_OF("a")})`,
    // B: annotation saved for a saved main comment
    `
        UPDATE annotation AS a
        SET draft = false, "updatedAt" = NOW()
        WHERE a.deleted = false
          AND a.draft = true
          AND EXISTS (SELECT 1 FROM comment AS c WHERE ${MAIN_COMMENT_OF("a")} AND c.draft = false)`,
    // A: main comment saved for a saved annotation
    `
        UPDATE comment AS c
        SET draft = false, "updatedAt" = NOW()
        FROM annotation AS a
        WHERE ${MAIN_COMMENT_OF("a")}
          AND c.draft = true
          AND a.deleted = false
          AND a.draft = false`,
    // D: comments of deleted annotations deleted
    `
        UPDATE comment AS c
        SET deleted = true, "deletedAt" = NOW(), "updatedAt" = NOW()
        FROM annotation AS a
        WHERE c."annotationId" = a.id
          AND c.deleted = false
          AND a.deleted = true`,
];

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const sql of RULES) {
                await queryInterface.sequelize.query(sql, {transaction});
            }
        });
    },

    async down() {
        // A repair cannot be undone: the broken state it replaced is not recorded.
    },
};
