'use strict';

/**
 * Names of criteria, rubrics and assessments need text in at least one content language (en, de or fr) instead of
 * always in English, so content written in one language only (such as the German legacy configurations) is stored
 * under its real language. Every given language must be text; display falls back from the requested language to
 * English, then to any other language.
 * The rollback restores "English required" and refuses to run while a name has no English text.
 * @author Eyad Mohamed
 */

const NAMED_TABLES = ['criterion', 'rubric', 'assessment'];
const LANGUAGES = ['en', 'de', 'fr'];

const anyLanguage = `jsonb_typeof("name") = 'object'
    AND ${LANGUAGES.map((language) => `("name" -> '${language}' IS NULL OR jsonb_typeof("name" -> '${language}') = 'string')`).join(' AND ')}
    AND (${LANGUAGES.map((language) => `COALESCE(btrim("name" ->> '${language}') <> '', false)`).join(' OR ')})`;
const englishRequired = `jsonb_typeof("name") = 'object' AND COALESCE(jsonb_typeof("name" -> 'en') = 'string' AND btrim("name" ->> 'en') <> '', false)`;

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});
            for (const table of NAMED_TABLES) {
                await run(`ALTER TABLE "${table}" DROP CONSTRAINT "${table}_name_check"`);
                await run(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_name_check" CHECK (${anyLanguage})`);
            }
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});
            for (const table of NAMED_TABLES) {
                const [[{count}]] = await run(`SELECT count(*)::int AS count FROM "${table}" WHERE NOT (${englishRequired})`);
                if (count > 0) {
                    throw new Error(`${table}: ${count} row(s) have no English name; add one before rolling back.`);
                }
            }
            for (const table of NAMED_TABLES) {
                await run(`ALTER TABLE "${table}" DROP CONSTRAINT "${table}_name_check"`);
                await run(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_name_check" CHECK (${englishRequired})`);
            }
        });
    },
};
