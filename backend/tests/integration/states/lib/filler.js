"use strict";
/**
 * Makes a plain row of any table for a scene, from the database schema alone (no CARE rule):
 *   - a NOT NULL column without a default gets a simple value of its type;
 *   - a column named <table>Id (camelCase) points at that table's row in the scene, made first if needed;
 *     userId-like columns point at the owner of the scene;
 *   - afterwards, an empty <table>Id column of a scene row is set to the new row, so that the rows are linked
 *     (for example study_step.documentId -> the new document).
 * Rows are written with plain SQL (no hooks), like the other seeds. A table that cannot be filled is
 * reported, never skipped silently.
 */
const {randomUUID} = require("node:crypto");
const {QueryTypes} = require("sequelize");

const camel = (t) => t.replace(/_(\w)/g, (_, c) => c.toUpperCase());

async function schemaOf(db, table) {
    return db.query(`SELECT column_name AS name, is_nullable = 'YES' AS nullable, column_default AS def, data_type AS type, udt_name AS udt
        FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :table ORDER BY ordinal_position`,
    {replacements: {table}, type: QueryTypes.SELECT});
}

async function enumFirst(db, udt) {
    const r = await db.query(`SELECT e.enumlabel AS v FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typname = :udt ORDER BY e.enumsortorder LIMIT 1`,
        {replacements: {udt}, type: QueryTypes.SELECT});
    return r[0]?.v ?? null;
}

/**
 * @param {Object} db sequelize instance
 * @param {string[]} tables tables to add, in any order
 * @param {Object} scene {rows: {table: row}, ownerId: number}
 * @returns {Promise<{made: string[], failed: Array<{table, reason}>}>}
 */
async function fill(db, tables, scene) {
    const allTables = new Set((await db.query(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`, {type: QueryTypes.SELECT})).map((r) => r.t));
    const made = [];
    const failed = [];
    const making = new Set();

    const make = async (table) => {
        if (scene.rows[table]) return scene.rows[table];
        if (making.has(table) || !allTables.has(table)) return null;
        making.add(table);
        const cols = await schemaOf(db, table);
        const values = {};
        for (const c of cols) {
            if (c.name === "id") continue;
            const ref = [...allTables].find((t) => c.name === `${camel(t)}Id`);
            if (/^(userId|createdByUserId|uploadedByUserId|creatorId)$/.test(c.name)) { values[c.name] = scene.ownerId; continue; }
            if (ref && (!c.nullable || scene.rows[ref])) {
                const row = await make(ref);
                if (row) { values[c.name] = row.id; continue; }
            }
            if (c.nullable || c.def !== null) continue;
            if (c.name === "hash") values[c.name] = randomUUID();
            else if (/char|text/.test(c.type)) values[c.name] = `state explorer ${table}`;
            else if (/int|numeric|double|real/.test(c.type)) values[c.name] = 1;
            else if (c.type === "boolean") values[c.name] = false;
            else if (/timestamp|date/.test(c.type)) values[c.name] = new Date();
            else if (/json/.test(c.type)) values[c.name] = "{}";
            else if (c.type === "USER-DEFINED") values[c.name] = await enumFirst(db, c.udt);
        }
        for (const t of ["createdAt", "updatedAt"]) if (cols.some((c) => c.name === t) && !(t in values)) values[t] = new Date();
        if (cols.some((c) => c.name === "deleted") && !("deleted" in values)) values.deleted = false;
        const names = Object.keys(values);
        try {
            const [rows] = await db.query(`INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map((n) => `:${n}`).join(", ")}) RETURNING *`,
                {replacements: values});
            const row = rows[0];
            scene.rows[table] = row;
            made.push(table);
            // Link: an empty <table>Id column of an existing scene row now points at the new row.
            for (const [other, r] of Object.entries(scene.rows)) {
                const col = `${camel(table)}Id`;
                if (r && other !== table && col in r && r[col] == null) {
                    await db.query(`UPDATE "${other}" SET "${col}" = :id WHERE id = :rid`, {replacements: {id: row.id, rid: r.id}});
                    r[col] = row.id;
                }
            }
            return row;
        } catch (e) {
            failed.push({table, reason: e.message.split("\n")[0]});
            return null;
        } finally {
            making.delete(table);
        }
    };
    for (const t of tables) await make(t);
    return {made, failed};
}

module.exports = {fill};
