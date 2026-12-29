'use strict';

/**
 * Scoring options have no manual order any more: they are read in ascending order of points (then id), so the
 * `position` column and its unique constraint are removed.
 * The rollback restores the column with that order (the manual order of older versions is not recoverable).
 * The guard trigger is disabled only while the restored column is filled, inside the rollback's transaction.
 *
 * @author Eyad Mohamed
 */

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.removeConstraint('criterion_scoring_option', 'criterion_scoring_option_position_unique', {transaction});
            await queryInterface.removeColumn('criterion_scoring_option', 'position', {transaction});
        });
    },

    async down(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});
            await queryInterface.addColumn('criterion_scoring_option', 'position', {
                type: Sequelize.INTEGER,
                allowNull: true,
            }, {transaction});
            await run('ALTER TABLE "criterion_scoring_option" DISABLE TRIGGER "criterion_scoring_option_guard_update"');
            await run(`UPDATE "criterion_scoring_option" o SET "position" = ordered.position
                FROM (SELECT id, row_number() OVER (PARTITION BY "criterionId" ORDER BY points, id)::int AS position
                      FROM "criterion_scoring_option") ordered
                WHERE ordered.id = o.id`);
            await run('ALTER TABLE "criterion_scoring_option" ENABLE TRIGGER "criterion_scoring_option_guard_update"');
            await queryInterface.changeColumn('criterion_scoring_option', 'position', {
                type: Sequelize.INTEGER,
                allowNull: false,
            }, {transaction});
            await queryInterface.addConstraint('criterion_scoring_option', {
                type: 'unique',
                fields: ['criterionId', 'position'],
                name: 'criterion_scoring_option_position_unique',
                transaction,
            });
        });
    },
};
