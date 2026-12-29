const Server = require("../webserver/Server.js");
const {getSocketClient} = require("./utils.js");

/**
 * Stage 9 of issue #489: legacy assessment configurations (type 0) are read-only and hidden, on every write path
 * (sockets, generic writes, raw SQL); other configuration types are not affected. Names need text in at least one
 * content language (migrated German-only content is stored under "de").
 */
describe("Legacy assessment configurations and content languages", () => {
    const PORT = 3118;
    const tag = `lg${Date.now()}`;
    let server;
    let admin;
    let db;
    const created = {criterion: [], configuration: []};

    const call = (event, data = {}) => new Promise((resolve) => admin.emit(event, data, resolve));
    const query = async (sql, replacements) => (await db.sequelize.query(sql, {replacements, type: db.sequelize.QueryTypes.SELECT}));
    const rejected = async (sql, replacements) => {
        const transaction = await db.sequelize.transaction();
        try {
            await db.sequelize.query(sql, {replacements, transaction});
            return null;
        } catch (e) {
            return e.message;
        } finally {
            await transaction.rollback();
        }
    };

    beforeAll(async () => {
        db = require("../db/index.js");
        server = new Server();
        server.start(PORT);
        admin = await getSocketClient(server, PORT, process.env.ADMIN_EMAIL, process.env.ADMIN_PWD);
    });

    afterAll(async () => {
        admin?.connected && admin.disconnect();
        await db.models.criterion.destroy({where: {id: created.criterion}});
        if (created.configuration.length) {
            await db.sequelize.query("DELETE FROM configuration WHERE id IN (:ids)", {replacements: {ids: created.configuration}});
        }
        server.stop();
    });

    test("type 0 cannot be created or edited through the configuration sockets", async () => {
        expect(await call("configurationAdd", {name: `${tag}-legacy`, type: 0, content: {rubrics: []}}))
            .toMatchObject({success: false, key: "errors.configuration.legacyAssessment"});
        const [legacy] = await query("SELECT id FROM configuration WHERE type = 0 ORDER BY id LIMIT 1");
        if (legacy) {
            expect(await call("configurationUpdate", {configurationId: legacy.id, content: {rubrics: []}}))
                .toMatchObject({success: false, key: "errors.configuration.legacyAssessment"});
        }
        const validator = await call("configurationAdd", {name: `${tag}-validator`, type: 1, content: {rules: []}});
        expect(validator).toMatchObject({success: true});
        created.configuration.push(validator.data.id);
        expect(await call("configurationUpdate", {configurationId: validator.data.id, content: {rules: [1]}})).toMatchObject({success: true});
    });

    test("the database refuses type 0 on every write path; hiding, deleting and the owner may change", async () => {
        const [user] = await query('SELECT id FROM "user" ORDER BY id LIMIT 1');
        expect(await rejected(`INSERT INTO configuration (name, type, content, "userId", "createdAt", "updatedAt") VALUES ('x', 0, '{}', :user, now(), now())`, {user: user.id}))
            .toMatch(/Legacy assessment configurations/);
        const [legacy] = await query("SELECT id FROM configuration WHERE type = 0 ORDER BY id LIMIT 1");
        const [other] = await query("SELECT id FROM configuration WHERE type <> 0 ORDER BY id LIMIT 1");
        if (legacy) {
            expect(await rejected("UPDATE configuration SET content = '{}' WHERE id = :id", {id: legacy.id})).toMatch(/Legacy assessment configurations/);
            expect(await rejected("UPDATE configuration SET name = 'renamed' WHERE id = :id", {id: legacy.id})).toMatch(/Legacy assessment configurations/);
            expect(await rejected(`UPDATE configuration SET "hideInFrontend" = false, deleted = true, "userId" = "userId" WHERE id = :id`, {id: legacy.id})).toBeNull();
            const hidden = await query('SELECT count(*)::int AS n FROM configuration WHERE type = 0 AND NOT "hideInFrontend"');
            expect(hidden[0].n).toBe(0);
        }
        if (other) {
            expect(await rejected("UPDATE configuration SET type = 0 WHERE id = :id", {id: other.id})).toMatch(/Legacy assessment configurations/);
        }
    });

    test("the model offers type 0 only as a disabled option (for the names of existing rows)", () => {
        const typeField = db.models.configuration.fields.find((field) => field.key === "type");
        expect(typeField.options.find((option) => option.value === 0)).toMatchObject({disabled: true});
        expect(typeField.options.filter((option) => option.value !== 0).every((option) => !option.disabled)).toBe(true);
    });

    test("a name needs text in at least one content language; German-only content is stored under de", async () => {
        const german = await call("criterionCreate", {name: {de: `${tag}-Sprachqualität`}, minPoints: 0, maxPoints: 2});
        expect(german).toMatchObject({success: true});
        created.criterion.push(german.data.id);
        expect(german.data.name).toEqual({de: `${tag}-Sprachqualität`});
        expect(await call("criterionCreate", {name: {en: " ", de: ""}, minPoints: 0, maxPoints: 2})).toMatchObject({success: false});
        expect(await rejected(`INSERT INTO criterion ("versionNumber", name) VALUES (1, '{"en": " "}')`)).toMatch(/criterion_name_check/);
        expect(await rejected(`INSERT INTO criterion ("versionNumber", name) VALUES (1, '{"de": 5}')`)).toMatch(/criterion_name_check/);
    });
});
