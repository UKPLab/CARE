/**
 * When the repair migration of issue #69 writes and when it does not, with a fake database.
 * What the SQL does is tested against Postgres in tests/migration.repair-annotation-comment-drafts.test.js.
 */
const migration = require("../../db/migrations/20261209120000-repair-annotation-comment-drafts.js");

const Sequelize = {QueryTypes: {SELECT: "SELECT"}};

/**
 * Fake queryInterface: answers the migration's check with the given value and records every statement.
 * @param {boolean} checkResult What the first SELECT (anything to repair / backup exists) answers.
 * @returns {{queryInterface: Object, statements: string[], transaction: Object}} The fake and what it recorded.
 */
function createQueryInterface(checkResult) {
    const transaction = {};
    const statements = [];
    const sequelize = {
        transaction: jest.fn(async (callback) => callback(transaction)),
        query: jest.fn(async (sql, options) => {
            expect(options.transaction).toBe(transaction);
            statements.push(sql.replace(/\s+/g, " ").trim());
            return options.type === "SELECT" ? [{anythingToRepair: checkResult, backupExists: checkResult}] : [];
        }),
    };
    return {queryInterface: {sequelize}, statements, transaction};
}

describe("Repair migration (#69): up", () => {
    test("with nothing out of step, only the check runs: no backup table, no change", async () => {
        const {queryInterface, statements} = createQueryInterface(false);

        await migration.up(queryInterface, Sequelize);

        expect(statements).toHaveLength(1);
        expect(statements[0]).toMatch(/^SELECT/);
    });

    test("with rows out of step, the backup table is created before any repair, all in one transaction", async () => {
        const {queryInterface, statements} = createQueryInterface(true);

        await migration.up(queryInterface, Sequelize);

        expect(queryInterface.sequelize.transaction).toHaveBeenCalledTimes(1);
        expect(statements[1]).toMatch(/^CREATE TABLE annotation_comment_repair_backup /);
        const writes = statements.slice(2);
        // Every repair statement saves into or reads from the backup
        for (const sql of writes) {
            expect(sql).toContain("annotation_comment_repair_backup");
        }
        // Each UPDATE is preceded by the INSERT that saves the old values of the same rows
        writes.forEach((sql, index) => {
            if (sql.startsWith("UPDATE")) {
                expect(writes[index - 1]).toMatch(/^INSERT INTO annotation_comment_repair_backup/);
            }
        });
    });
});

describe("Repair migration (#69): down", () => {
    test("without a backup table, nothing is restored", async () => {
        const {queryInterface, statements} = createQueryInterface(false);

        await migration.down(queryInterface, Sequelize);

        expect(statements).toHaveLength(1);
    });

    test("with a backup table, rows are restored and the table is dropped last, in one transaction", async () => {
        const {queryInterface, statements} = createQueryInterface(true);

        await migration.down(queryInterface, Sequelize);

        expect(queryInterface.sequelize.transaction).toHaveBeenCalledTimes(1);
        expect(statements.at(-1)).toBe("DROP TABLE annotation_comment_repair_backup");
        const restores = statements.slice(1, -1);
        expect(restores.length).toBeGreaterThan(0);
        // Only rows nobody changed since the repair are put back
        for (const sql of restores) {
            expect(sql).toContain(`"updatedAt" = b."repairedAt"`);
        }
    });
});
