/**
 * Runs the repair migration of issue #69 against the test database: what it repairs, what it backs up,
 * and that its down() puts back exactly what it changed, without losing anything users changed since.
 *
 * Needs a migrated test database with at least one user, document and tag, as `npm test` sets up.
 * Every test removes the rows it created and the backup table.
 */
const {Sequelize} = require("sequelize");
const config = require("../db/config/config.js").test;
const migration = require("../db/migrations/20261209120000-repair-annotation-comment-drafts.js");

const BACKUP_TABLE = "annotation_comment_repair_backup";
// Fixtures are written at a fixed time in the past, so a restored "updatedAt" can be compared exactly
const WRITTEN_AT = new Date("2026-01-01T00:00:00.000Z");

const sequelize = new Sequelize(config.database, config.username, config.password, {...config, logging: false});
const queryInterface = sequelize.getQueryInterface();

let userId, documentId, tagId;
const created = {annotation: [], comment: []};

/**
 * Runs one SQL statement.
 * @param {string} sql The statement, with :name replacements.
 * @param {Object} [replacements] Values for the replacements.
 * @returns {Promise<Object[]>} The returned rows.
 */
async function select(sql, replacements = {}) {
    return sequelize.query(sql, {type: Sequelize.QueryTypes.SELECT, replacements});
}

/**
 * Adds an annotation of the test user.
 * @param {Object} values draft and deleted flags.
 * @returns {Promise<Object>} The new row.
 */
async function addAnnotation({draft, deleted = false}) {
    const [row] = await select(`
        INSERT INTO annotation ("userId", "tagId", "documentId", text, draft, deleted, "deletedAt", "createdAt", "updatedAt")
        VALUES (:userId, :tagId, :documentId, 'highlight', :draft, :deleted, :deletedAt, :writtenAt, :writtenAt)
        RETURNING *`, {userId, tagId, documentId, draft, deleted, deletedAt: deleted ? WRITTEN_AT : null, writtenAt: WRITTEN_AT});
    created.annotation.push(row.id);
    return row;
}

/**
 * Adds a comment of the test user.
 * @param {Object} values annotationId, parentCommentId, draft and deleted.
 * @returns {Promise<Object>} The new row.
 */
async function addComment({annotationId = null, parentCommentId = null, draft, deleted = false}) {
    const [row] = await select(`
        INSERT INTO comment ("userId", "documentId", "annotationId", "parentCommentId", text, tags, draft, deleted, "deletedAt", "createdAt", "updatedAt")
        VALUES (:userId, :documentId, :annotationId, :parentCommentId, 'text', '[]', :draft, :deleted, :deletedAt, :writtenAt, :writtenAt)
        RETURNING *`, {userId, documentId, annotationId, parentCommentId, draft, deleted, deletedAt: deleted ? WRITTEN_AT : null, writtenAt: WRITTEN_AT});
    created.comment.push(row.id);
    return row;
}

/**
 * Reads a row.
 * @param {string} table annotation or comment.
 * @param {number} id The row id.
 * @returns {Promise<Object|undefined>} The row, undefined when it does not exist.
 */
async function getRow(table, id) {
    const [row] = await select(`SELECT * FROM ${table} WHERE id = :id`, {id});
    return row;
}

/**
 * Reads the main comments of an annotation that the test did not create itself.
 * @param {number} annotationId The annotation id.
 * @returns {Promise<Object[]>} The added main comments.
 */
async function addedMainComments(annotationId) {
    const rows = await select(`SELECT * FROM comment WHERE "annotationId" = :annotationId AND "parentCommentId" IS NULL`, {annotationId});
    const added = rows.filter(row => !created.comment.includes(row.id));
    created.comment.push(...added.map(row => row.id));
    return added;
}

/**
 * Whether the backup table exists.
 * @returns {Promise<boolean>} True when it exists.
 */
async function backupExists() {
    const [{exists}] = await select(`SELECT to_regclass('public.${BACKUP_TABLE}') IS NOT NULL AS exists`);
    return exists;
}

/**
 * Snapshot of the given rows, to compare after the migration.
 * @param {Object<string, Object>} rows Rows by name.
 * @returns {Promise<Object<string, Object>>} The rows as they are in the database now.
 */
async function snapshot(rows) {
    const result = {};
    for (const [name, row] of Object.entries(rows)) {
        result[name] = await getRow(row.tableName, row.id);
    }
    return result;
}

const up = () => migration.up(queryInterface, Sequelize);
const down = () => migration.down(queryInterface, Sequelize);

/**
 * Tags a row with its table, so snapshot() can read it again.
 * @param {string} tableName annotation or comment.
 * @param {Object} row The row.
 * @returns {Object} The row with its table name.
 */
const inTable = (tableName, row) => ({...row, tableName});

/**
 * Adds rows that are in step and must never change: a saved pair with a reply,
 * a highlight being written (both drafts) and a document note.
 * @returns {Promise<Object<string, Object>>} The rows by name.
 */
async function addHealthyRows() {
    const savedAnnotation = inTable("annotation", await addAnnotation({draft: false}));
    const savedComment = inTable("comment", await addComment({annotationId: savedAnnotation.id, draft: false}));
    const savedReply = inTable("comment", await addComment({annotationId: savedAnnotation.id, parentCommentId: savedComment.id, draft: true}));
    const draftAnnotation = inTable("annotation", await addAnnotation({draft: true}));
    const draftComment = inTable("comment", await addComment({annotationId: draftAnnotation.id, draft: true}));
    const note = inTable("comment", await addComment({draft: true}));
    return {savedAnnotation, savedComment, savedReply, draftAnnotation, draftComment, note};
}

/**
 * Adds one example of every broken case.
 * @returns {Promise<Object<string, Object>>} The rows by name.
 */
async function addBrokenCases() {
    // A: saved annotation, draft main comment
    const aAnnotation = inTable("annotation", await addAnnotation({draft: false}));
    const aComment = inTable("comment", await addComment({annotationId: aAnnotation.id, draft: true}));
    // B: draft annotation, saved main comment
    const bAnnotation = inTable("annotation", await addAnnotation({draft: true}));
    const bComment = inTable("comment", await addComment({annotationId: bAnnotation.id, draft: false}));
    // C: saved annotation without a main comment
    const cAnnotation = inTable("annotation", await addAnnotation({draft: false}));
    // C, then B: draft annotation without a main comment
    const cbAnnotation = inTable("annotation", await addAnnotation({draft: true}));
    // D: deleted annotation with a live main comment and a live reply
    const dAnnotation = inTable("annotation", await addAnnotation({draft: false, deleted: true}));
    const dComment = inTable("comment", await addComment({annotationId: dAnnotation.id, draft: false}));
    const dReply = inTable("comment", await addComment({annotationId: dAnnotation.id, parentCommentId: dComment.id, draft: false}));
    return {aAnnotation, aComment, bAnnotation, bComment, cAnnotation, cbAnnotation, dAnnotation, dComment, dReply};
}

beforeAll(async () => {
    [{id: userId}] = await select(`SELECT id FROM "user" ORDER BY id LIMIT 1`);
    [{id: documentId}] = await select(`SELECT id FROM document ORDER BY id LIMIT 1`);
    [{id: tagId}] = await select(`SELECT id FROM tag ORDER BY id LIMIT 1`);
    if (await backupExists()) {
        throw new Error(`${BACKUP_TABLE} already exists in the test database; remove it before running this test`);
    }
});

afterEach(async () => {
    await sequelize.query(`DROP TABLE IF EXISTS ${BACKUP_TABLE}`);
    if (created.comment.length > 0) {
        await sequelize.query(`DELETE FROM comment_vote WHERE "commentId" IN (:ids)`, {replacements: {ids: created.comment}});
        await sequelize.query(`DELETE FROM comment_state WHERE "commentId" IN (:ids)`, {replacements: {ids: created.comment}});
        await sequelize.query(`DELETE FROM comment WHERE "parentCommentId" IN (:ids)`, {replacements: {ids: created.comment}});
        await sequelize.query(`DELETE FROM comment WHERE id IN (:ids)`, {replacements: {ids: created.comment}});
    }
    if (created.annotation.length > 0) {
        await sequelize.query(`DELETE FROM comment WHERE "annotationId" IN (:ids)`, {replacements: {ids: created.annotation}});
        await sequelize.query(`DELETE FROM annotation WHERE id IN (:ids)`, {replacements: {ids: created.annotation}});
    }
    created.annotation = [];
    created.comment = [];
});

afterAll(async () => {
    await sequelize.close();
});

describe("Repair migration of annotations and comments (#69)", () => {
    test("with nothing out of step, up creates no backup and changes no row, and down does nothing", async () => {
        const healthy = await addHealthyRows();
        const before = await snapshot(healthy);

        await up();

        expect(await backupExists()).toBe(false);
        expect(await snapshot(healthy)).toEqual(before);

        await down();

        expect(await snapshot(healthy)).toEqual(before);
    });

    test("up repairs every case and keeps the healthy rows as they are", async () => {
        const healthy = await addHealthyRows();
        const cases = await addBrokenCases();
        const healthyBefore = await snapshot(healthy);

        await up();

        expect(await backupExists()).toBe(true);
        // A
        expect((await getRow("comment", cases.aComment.id)).draft).toBe(false);
        // B
        expect((await getRow("annotation", cases.bAnnotation.id)).draft).toBe(false);
        // C: an empty saved main comment of the annotation's owner
        const [cComment] = await addedMainComments(cases.cAnnotation.id);
        expect(cComment).toEqual(expect.objectContaining({
            userId, documentId: cases.cAnnotation.documentId, text: null, tags: "[]", draft: false, deleted: false,
        }));
        // C, then B
        expect(await addedMainComments(cases.cbAnnotation.id)).toHaveLength(1);
        expect((await getRow("annotation", cases.cbAnnotation.id)).draft).toBe(false);
        // D: main comment and reply deleted, the annotation stays deleted
        for (const comment of [cases.dComment, cases.dReply]) {
            const row = await getRow("comment", comment.id);
            expect(row.deleted).toBe(true);
            expect(row.deletedAt).not.toBeNull();
        }
        expect(await snapshot(healthy)).toEqual(healthyBefore);

        const backup = await select(`SELECT rule, "tableName", "rowId" FROM ${BACKUP_TABLE} ORDER BY id`);
        expect(backup).toEqual(expect.arrayContaining([
            {rule: "C", tableName: "comment", rowId: cComment.id},
            {rule: "B", tableName: "annotation", rowId: cases.bAnnotation.id},
            {rule: "B", tableName: "annotation", rowId: cases.cbAnnotation.id},
            {rule: "A", tableName: "comment", rowId: cases.aComment.id},
            {rule: "D", tableName: "comment", rowId: cases.dComment.id},
            {rule: "D", tableName: "comment", rowId: cases.dReply.id},
        ]));
        expect(backup).toHaveLength(7);
    });

    test("down puts every repaired row back exactly, removes the added comments and drops the backup", async () => {
        const healthy = await addHealthyRows();
        const cases = await addBrokenCases();
        const before = await snapshot({...cases, ...healthy});

        await up();
        const added = [...await addedMainComments(cases.cAnnotation.id), ...await addedMainComments(cases.cbAnnotation.id)];
        await down();

        expect(await snapshot({...cases, ...healthy})).toEqual(before);
        for (const comment of added) {
            expect(await getRow("comment", comment.id)).toBeUndefined();
        }
        expect(await backupExists()).toBe(false);
    });

    test("down keeps what users changed after the repair", async () => {
        const cases = await addBrokenCases();
        await up();
        const [cComment] = await addedMainComments(cases.cAnnotation.id);
        const [cbComment] = await addedMainComments(cases.cbAnnotation.id);

        // Edits through the app give the row a new "updatedAt"
        await sequelize.query(`UPDATE comment SET text = 'edited', "updatedAt" = NOW() + interval '1 second' WHERE id = :id`, {replacements: {id: cases.aComment.id}});
        await sequelize.query(`UPDATE annotation SET "tagId" = :tagId, "updatedAt" = NOW() + interval '1 second' WHERE id = :id`, {replacements: {id: cases.bAnnotation.id, tagId}});
        // Someone replied to one added comment and voted on the other
        const reply = await addComment({annotationId: cases.cAnnotation.id, parentCommentId: cComment.id, draft: false});
        await sequelize.query(`
            INSERT INTO comment_vote ("userId", "commentId", vote, "createdAt", "updatedAt")
            VALUES (:userId, :commentId, 1, NOW(), NOW())`, {replacements: {userId, commentId: cbComment.id}});

        await down();

        expect(await getRow("comment", cases.aComment.id)).toEqual(expect.objectContaining({text: "edited", draft: false}));
        expect((await getRow("annotation", cases.bAnnotation.id)).draft).toBe(false);
        expect(await getRow("comment", cComment.id)).toBeDefined();
        expect(await getRow("comment", reply.id)).toBeDefined();
        expect(await getRow("comment", cbComment.id)).toBeDefined();
        const [{votes}] = await select(`SELECT count(*)::int AS votes FROM comment_vote WHERE "commentId" = :id`, {id: cbComment.id});
        expect(votes).toBe(1);
        // Rows nobody touched are still put back
        expect((await getRow("comment", cases.dComment.id)).deleted).toBe(false);
        expect((await getRow("annotation", cases.cbAnnotation.id)).draft).toBe(true);
        expect(await backupExists()).toBe(false);
    });

    test("up can run again after down, and down without a backup does nothing", async () => {
        const cases = await addBrokenCases();

        await up();
        await down();
        await down();
        await up();

        expect(await backupExists()).toBe(true);
        expect((await getRow("comment", cases.aComment.id)).draft).toBe(false);
        expect((await getRow("annotation", cases.bAnnotation.id)).draft).toBe(false);
    });

    test("an existing backup is never overwritten: up fails and changes nothing", async () => {
        const cases = await addBrokenCases();
        await sequelize.query(`CREATE TABLE ${BACKUP_TABLE} (id SERIAL PRIMARY KEY, marker TEXT)`);
        await sequelize.query(`INSERT INTO ${BACKUP_TABLE} (marker) VALUES ('earlier backup')`);
        const before = await snapshot(cases);

        await expect(up()).rejects.toThrow();

        expect(await snapshot(cases)).toEqual(before);
        expect(await addedMainComments(cases.cAnnotation.id)).toHaveLength(0);
        expect(await select(`SELECT marker FROM ${BACKUP_TABLE}`)).toEqual([{marker: "earlier backup"}]);
    });
});
