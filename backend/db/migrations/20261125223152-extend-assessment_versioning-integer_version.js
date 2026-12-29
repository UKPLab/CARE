'use strict';

/**
 * Version numbers of criterion, rubric and assessment become positive integers. The migration refuses to run while
 * a label is not a plain positive integer (such as "1.2" or "v2"), and lists them, instead of truncating or renumbering.
 * The rollback turns the numbers back into text.
 *
 * @author Eyad Mohamed
 */

const TABLES = ['criterion', 'rubric', 'assessment'];

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});

            for (const table of TABLES) {
                const [rows] = await run(`SELECT id, "versionNumber" FROM "${table}" WHERE "versionNumber" !~ '^[1-9][0-9]{0,8}$' ORDER BY id`);
                if (rows.length) {
                    const listed = rows.slice(0, 20).map((row) => `${row.id}: "${row.versionNumber}"`).join(', ');
                    throw new Error(`${table}: ${rows.length} version number(s) are not positive integers (${listed}); convert them by hand first.`);
                }
            }
            for (const table of TABLES) {
                await run(`ALTER TABLE "${table}" ALTER COLUMN "versionNumber" TYPE integer USING "versionNumber"::integer`);
                await run(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_versionNumber_check" CHECK ("versionNumber" > 0)`);
            }
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});
            for (const table of TABLES) {
                await run(`ALTER TABLE "${table}" DROP CONSTRAINT "${table}_versionNumber_check"`);
                await run(`ALTER TABLE "${table}" ALTER COLUMN "versionNumber" TYPE varchar(255) USING "versionNumber"::text`);
            }
        });
    },
};
