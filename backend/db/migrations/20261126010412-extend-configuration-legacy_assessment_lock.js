'use strict';

/**
 * Legacy assessment configurations (`configuration`, type 0) are replaced by versioned assessments:
 * - every type-0 configuration is hidden (`hideInFrontend`); the rows stay as a historical backup. The previous
 *   value is kept in `assessment_legacy_mapping.details.hideInFrontendBefore` and restored by the rollback.
 * - a trigger refuses, for every write path (sockets, generic table updates, imports, raw SQL), a new type-0 row, a
 *   change to type 0, and a change of the name, description or content of a type-0 row. Hiding, soft deletion and
 *   the owner (`userId`) may still change. Validation (type 1) and dialogue-plan (type 2) configurations are not
 *   affected.
 * @author Eyad Mohamed
 */

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});
            await run(`UPDATE assessment_legacy_mapping m SET details = jsonb_set(m.details, '{hideInFrontendBefore}', to_jsonb(c."hideInFrontend"))
                       FROM configuration c WHERE m.entity = 'configuration' AND m."entityId" = c.id`);
            await run(`UPDATE configuration SET "hideInFrontend" = true, "updatedAt" = now() WHERE type = 0 AND "hideInFrontend" = false`);
            await run(`
                CREATE FUNCTION configuration_reject_legacy_assessment() RETURNS trigger AS $$
                BEGIN
                    IF NEW.type = 0 AND (TG_OP = 'INSERT' OR OLD.type IS DISTINCT FROM 0
                        OR NEW.name IS DISTINCT FROM OLD.name OR NEW.description IS DISTINCT FROM OLD.description
                        OR NEW.content IS DISTINCT FROM OLD.content) THEN
                        RAISE EXCEPTION 'Legacy assessment configurations (type 0) can no longer be created or edited; use the Assessments dashboard.'
                            USING ERRCODE = 'check_violation';
                    END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;`);
            await run(`CREATE TRIGGER configuration_reject_legacy_assessment BEFORE INSERT OR UPDATE ON configuration
                       FOR EACH ROW EXECUTE FUNCTION configuration_reject_legacy_assessment()`);
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const run = (sql) => queryInterface.sequelize.query(sql, {transaction});
            await run('DROP TRIGGER configuration_reject_legacy_assessment ON configuration');
            await run('DROP FUNCTION configuration_reject_legacy_assessment()');
            await run(`UPDATE configuration c SET "hideInFrontend" = (m.details ->> 'hideInFrontendBefore')::boolean, "updatedAt" = now()
                       FROM assessment_legacy_mapping m
                       WHERE m.entity = 'configuration' AND m."entityId" = c.id AND m.details ? 'hideInFrontendBefore'`);
            await run(`UPDATE assessment_legacy_mapping SET details = details - 'hideInFrontendBefore' WHERE entity = 'configuration'`);
        });
    },
};
