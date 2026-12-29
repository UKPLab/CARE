'use strict';

/**
 * After the legacy assessment configurations were migrated (20261126010406), study steps choose only assessment
 * versions: the legacy picker `configurationId` (over the `configuration` table) is removed from every workflow step,
 * and the assessment-version picker is required again and no longer part of a group.
 * Refuses to run while a study step still uses a legacy assessment configuration.
 * Each changed workflow step is recorded in `assessment_legacy_mapping` (entity `workflow_step`) with its original
 * configuration; the rollback restores it, refusing rows changed since.
 * @author Eyad Mohamed
 */

const isLegacyPicker = (field) => field?.key === 'configurationId' && field?.options?.table === 'configuration';

module.exports = {
    async up(queryInterface) {
        const {sequelize} = queryInterface;
        await sequelize.transaction(async (transaction) => {
            const query = async (sql, replacements = {}) => (await sequelize.query(sql, {replacements, transaction}))[0];
            const [{count}] = await query(
                `SELECT count(*)::int AS count FROM study_step s JOIN configuration c ON c.type = 0
                   AND c.id::text = COALESCE(s.configuration #>> '{settings,configurationId}', s.configuration #>> '{configurationId}')`);
            if (count > 0) {
                throw new Error(`${count} study step(s) still use a legacy assessment configuration; run the legacy migration first.`);
            }
            const rows = await query("SELECT id, configuration FROM workflow_step WHERE configuration #> '{settings,fields}' IS NOT NULL ORDER BY id");
            for (const row of rows) {
                const fields = row.configuration.settings.fields;
                if (!Array.isArray(fields) || !fields.some(isLegacyPicker)) continue;
                const next = fields.filter((field) => !isLegacyPicker(field)).map((field) => {
                    if (field?.key !== 'assessmentId') return field;
                    const {group, ...rest} = field;
                    return {...rest, required: true};
                });
                const configuration = {...row.configuration, settings: {...row.configuration.settings, fields: next}};
                await query('UPDATE workflow_step SET configuration = CAST(:configuration AS jsonb), "updatedAt" = now() WHERE id = :id',
                    {configuration: JSON.stringify(configuration), id: row.id});
                await query(
                    `INSERT INTO assessment_legacy_mapping (entity, "entityId", "configurationId", status, original, details)
                     VALUES ('workflow_step', :id, 0, 'migrated', CAST(:original AS jsonb), CAST(:details AS jsonb))`,
                    {id: row.id, original: JSON.stringify(row.configuration), details: JSON.stringify({written: configuration})});
            }
        });
    },

    async down(queryInterface) {
        const {sequelize} = queryInterface;
        await sequelize.transaction(async (transaction) => {
            const query = async (sql, replacements = {}) => (await sequelize.query(sql, {replacements, transaction}))[0];
            const rows = await query("SELECT m.\"entityId\", m.original, m.details, w.configuration FROM assessment_legacy_mapping m JOIN workflow_step w ON w.id = m.\"entityId\" WHERE m.entity = 'workflow_step'");
            const changed = rows.filter((row) => JSON.stringify(sortKeys(row.configuration)) !== JSON.stringify(sortKeys(row.details.written)));
            if (changed.length) {
                throw new Error(`Cannot restore the legacy assessment picker: workflow step(s) changed since: ${changed.map((row) => row.entityId).join(', ')}`);
            }
            for (const row of rows) {
                await query('UPDATE workflow_step SET configuration = CAST(:original AS jsonb), "updatedAt" = now() WHERE id = :id',
                    {original: JSON.stringify(row.original), id: row.entityId});
            }
            await query("DELETE FROM assessment_legacy_mapping WHERE entity = 'workflow_step'");
        });
    },
};

/** JSON with sorted object keys (jsonb reorders keys) */
function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
    return value;
}
