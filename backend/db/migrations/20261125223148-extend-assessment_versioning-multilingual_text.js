'use strict';

/**
 * Multilingual names and descriptions: `name` and `description` of criterion, rubric and assessment and the
 * `description` of criterion_scoring_option become JSONB objects keyed by language code ({"en": "...", "de": "..."}).
 * Existing text becomes the English entry; an empty description becomes {}. A name must hold an English string.
 * The rollback keeps the English text and refuses to run while other languages are stored, so nothing is lost silently.
 *
 * @author Eyad Mohamed
 */

const NAMED_TABLES = ['criterion', 'rubric', 'assessment'];
const DESCRIBED_TABLES = ['criterion', 'rubric', 'assessment', 'criterion_scoring_option'];

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});

            for (const table of NAMED_TABLES) {
                await run(`ALTER TABLE "${table}" ALTER COLUMN "name" TYPE jsonb USING jsonb_build_object('en', "name")`);
                await run(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_name_check"
                    CHECK (jsonb_typeof("name") = 'object' AND COALESCE(jsonb_typeof("name" -> 'en') = 'string' AND btrim("name" ->> 'en') <> '', false))`);
            }
            for (const table of DESCRIBED_TABLES) {
                await run(`ALTER TABLE "${table}" ALTER COLUMN "description" TYPE jsonb
                    USING (CASE WHEN "description" = '' THEN '{}'::jsonb ELSE jsonb_build_object('en', "description") END)`);
                await run(`ALTER TABLE "${table}" ALTER COLUMN "description" SET DEFAULT '{}'::jsonb`);
                await run(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_description_check"
                    CHECK (jsonb_typeof("description") = 'object')`);
            }
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});

            for (const table of DESCRIBED_TABLES) {
                const columns = NAMED_TABLES.includes(table) ? ['name', 'description'] : ['description'];
                const condition = columns.map((column) => `EXISTS (SELECT 1 FROM jsonb_object_keys("${column}") AS k WHERE k <> 'en')`).join(' OR ');
                const [[{count}]] = await run(`SELECT count(*)::int AS count FROM "${table}" WHERE ${condition}`);
                if (count > 0) {
                    throw new Error(`${table}: ${count} row(s) hold translations other than English; remove them before rolling back.`);
                }
            }
            for (const table of NAMED_TABLES) {
                await run(`ALTER TABLE "${table}" DROP CONSTRAINT "${table}_name_check"`);
                await run(`ALTER TABLE "${table}" ALTER COLUMN "name" TYPE varchar(255) USING ("name" ->> 'en')`);
            }
            for (const table of DESCRIBED_TABLES) {
                await run(`ALTER TABLE "${table}" DROP CONSTRAINT "${table}_description_check"`);
                await run(`ALTER TABLE "${table}" ALTER COLUMN "description" DROP DEFAULT`);
                await run(`ALTER TABLE "${table}" ALTER COLUMN "description" TYPE text USING COALESCE("description" ->> 'en', '')`);
            }
        });
    },
};
