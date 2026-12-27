"use strict";
/**
 * Records every change in every table of the test database, with the old and the new values.
 * The database does this itself with triggers, so no map can forget a table. Rolled back changes do not count.
 */
const SETUP = `
CREATE TABLE IF NOT EXISTS behaviour_log (n bigserial PRIMARY KEY, tbl text, old jsonb, new jsonb);
CREATE OR REPLACE FUNCTION behaviour_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO behaviour_log (tbl, old, new) VALUES (TG_TABLE_NAME,
        CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END, CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
    RETURN NULL;
END $$;`;

const TABLES = `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('behaviour_log', 'SequelizeMeta')`;

async function startAudit(sequelize) {
    await sequelize.query(SETUP);
    const [tables] = await sequelize.query(TABLES);
    for (const {t} of tables) {
        await sequelize.query(`DROP TRIGGER IF EXISTS behaviour_record ON "${t}";
            CREATE TRIGGER behaviour_record AFTER INSERT OR UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION behaviour_record();`);
    }
    return {
        /** All saved changes since the last call: [{table, id, old, new}], one entry for each row. */
        async take() {
            const [rows] = await sequelize.query("DELETE FROM behaviour_log RETURNING *");
            const byRow = new Map();
            for (const r of rows.sort((a, b) => Number(a.n) - Number(b.n))) {
                const id = (r.new ?? r.old).id ?? JSON.stringify(r.new ?? r.old);
                const key = `${r.tbl} ${id}`;
                const seen = byRow.get(key);
                if (seen) seen.new = r.new;
                else byRow.set(key, {table: r.tbl, id, old: r.old, new: r.new});
            }
            return [...byRow.values()].filter((r) => r.old || r.new);
        },
        async stop() {
            for (const {t} of tables) await sequelize.query(`DROP TRIGGER IF EXISTS behaviour_record ON "${t}"`);
            await sequelize.query("DROP TABLE behaviour_log; DROP FUNCTION behaviour_record()");
        },
    };
}

module.exports = {startAudit};
