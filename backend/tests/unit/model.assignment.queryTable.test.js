/**
 * Unit tests for the queryTable hooks of the assignment model (Assignments dashboard).
 *
 * The rows, the "Assigned to" names and their search follow the rules of the Vuex list on
 * dev: `listed` narrows the read ACL unless the viewer has admin.viewAll, and user names
 * need the same rights as the user table's accessMap.
 */

// Jest cannot load the real sequelize here (ESM dependency); the hooks only build WHERE
// fragments and SQL text, so a small stand-in is enough.
jest.mock("sequelize", () => {
    class Model {
        static init() {}
        static getAttributes() { return {}; }
    }
    const Op = {or: Symbol("or"), and: Symbol("and"), not: Symbol("not"), in: Symbol("in"), gte: Symbol("gte"), lte: Symbol("lte"), gt: Symbol("gt"), lt: Symbol("lt"), eq: Symbol("eq"), ne: Symbol("ne")};
    return {Model, Op, literal: (val) => ({val}), col: (val) => ({col: val}), cast: (val) => val, fn: () => ({}), where: () => ({})};
});

jest.mock("uuid", () => ({v4: () => "uuid"}));

const {Op} = require("sequelize");

const sequelize = {
    escape: (value) => `'${String(value).replace(/'/g, "''")}'`,
    models: {},
};
const DataTypes = new Proxy({}, {get: () => "TYPE"});
const Assignment = require("../../db/models/assignment.js")(sequelize, DataTypes);

const PUBLIC_INFO = "frontend.dashboard.studies.view.userPublicInfo";
const PRIVATE_INFO = "frontend.dashboard.studies.view.userPrivateInfo";
const VIEW_ALL = "frontend.dashboard.assignments.admin.viewAll";

const ctxWith = (rights, userId = 7) => ({userId, hasAccess: async (right) => rights.includes(right)});

describe("Assignment.getQueryTableScopeFilter", () => {
    test("without a listed scope, nothing is narrowed", async () => {
        expect(await Assignment.getQueryTableScopeFilter({}, ctxWith([]))).toBeNull();
        expect(await Assignment.getQueryTableScopeFilter(null, ctxWith([]))).toBeNull();
    });

    test("admin.viewAll lists every readable assignment", async () => {
        expect(await Assignment.getQueryTableScopeFilter({listed: true}, ctxWith([VIEW_ALL]))).toBeNull();
    });

    test("other viewers get their own and the enabled assignments", async () => {
        const where = await Assignment.getQueryTableScopeFilter({listed: true}, ctxWith([], 7));
        expect(where).toEqual({[Op.or]: [{userId: 7}, {disable: {[Op.not]: true}}]});
    });

    test("an unusable scope throws instead of listing everything", async () => {
        await expect(Assignment.getQueryTableScopeFilter({listed: "yes"}, ctxWith([])))
            .rejects.toMatchObject({key: "errors.queryTable.scopeInvalid"});
        await expect(Assignment.getQueryTableScopeFilter({listed: true}, {hasAccess: async () => false}))
            .rejects.toMatchObject({key: "errors.queryTable.scopeInvalid"});
    });
});

describe("Assignment shares inject", () => {
    const sharesSql = async (rights) => (await Assignment.getQueryTableInjects(ctxWith(rights)))[0].fields.shares;

    test("without a user read right no user names and no user entries", async () => {
        const sql = await sharesSql([]);
        expect(sql).toContain("'userName', NULL");
        expect(sql).toContain("'firstName', NULL");
        expect(sql).toMatch(/"u"\."deleted" = false AND false/);
    });

    test("userPublicInfo reads the user name only", async () => {
        const sql = await sharesSql([PUBLIC_INFO]);
        expect(sql).toContain(`'userName', "u"."userName"`);
        expect(sql).toContain("'firstName', NULL");
        expect(sql).toContain("'lastName', NULL");
    });

    test("userPrivateInfo adds first and last name", async () => {
        const sql = await sharesSql([PUBLIC_INFO, PRIVATE_INFO]);
        expect(sql).toContain(`'firstName', "u"."firstName"`);
        expect(sql).toContain(`'lastName', "u"."lastName"`);
    });

    test("only live shares, oldest first", async () => {
        const sql = await sharesSql([PUBLIC_INFO]);
        expect(sql).toContain(`"s"."deleted" = false`);
        expect(sql).toContain(`ORDER BY "s"."id"`);
    });
});

describe("Assignment search", () => {
    test("name keys follow the user read rights", async () => {
        expect(await Assignment.getQueryTableSearchColumns(ctxWith([])))
            .toEqual(["id", "name", "assignedRoleNames"]);
        expect(await Assignment.getQueryTableSearchColumns(ctxWith([PUBLIC_INFO, PRIVATE_INFO])))
            .toEqual(["id", "name", "assignedRoleNames", "assignedUserNames", "assignedUserFullNames"]);
    });

    test("conditions only for the keys the search may use", () => {
        const onlyRoles = Assignment.getQueryTableSearchConditions("tutor", {canSearch: (key) => key === "assignedRoleNames"});
        expect(onlyRoles).toHaveLength(1);
        expect(onlyRoles[0].val).toContain(`"r"."name"`);
        expect(Assignment.getQueryTableSearchConditions("tutor", {})).toEqual([]);
    });

    test("the search text is escaped", () => {
        const [condition] = Assignment.getQueryTableSearchConditions("o'brien", {canSearch: () => true});
        expect(condition.val).toContain("'o''brien'");
    });
});

describe("Assignment filter chips", () => {
    test("status chip computes the badge rule in SQL", async () => {
        const {submissionStatus} = await Assignment.getQueryTableFilterColumns(ctxWith([]));
        expect(submissionStatus.values).toEqual(["notStarted", "open", "closed"]);
        expect(submissionStatus.sql).toContain(`"assignment"."closed" IS NOT NULL THEN 'closed'`);
        expect(submissionStatus.sql).toContain(`NOW() < "assignment"."start" THEN 'notStarted'`);
        expect(submissionStatus.sql).toContain(`NOW() > "assignment"."end" THEN 'closed'`);
    });

    test("assigned-to chip reads user names only with the user read rights", async () => {
        const none = (await Assignment.getQueryTableFilterColumns(ctxWith([]))).assignedRoles;
        expect(none.list).toBe(true);
        expect(none.sql).toContain(`"r"."name"`);
        expect(none.sql).not.toContain(`"u"."userName"`);
        expect(none.sql).not.toContain(`"u"."firstName"`);
        const all = (await Assignment.getQueryTableFilterColumns(ctxWith([PUBLIC_INFO, PRIVATE_INFO]))).assignedRoles;
        expect(all.sql).toContain(`"u"."userName"`);
        expect(all.sql).toContain(`"u"."firstName"`);
    });
});
