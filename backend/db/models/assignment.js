'use strict';
const MetaModel = require("../MetaModel.js");
const { Op, literal } = require("sequelize");
const TranslatableError = require("../../utils/TranslatableError");
const { positiveInt } = require("../../utils/helper/positiveInt.js");
const { NUMERIC_OPERATORS } = require("../../utils/helper/queryTableColumnFilters.js");
const { assertStartBeforeEnd } = require("../../utils/helper/assertStartBeforeEnd.js");

module.exports = (sequelize, DataTypes) => {
	class Assignment extends MetaModel {
		static autoTable = true;
		static accessMap = [
			{
				right: "frontend.dashboard.assignments.viewAll",
				columns: this.getAttributes(),
			},
		];
		static fields = [
			{
				key: "name",
				label: "assignments.fields.name.label",
				placeholder: "assignments.fields.name.placeholder",
				type: "text",
				required: true,
				default: "",
			},
			{
				key: "description",
				label: "assignments.fields.description.label",
				help: "assignments.fields.description.help",
				type: "textarea",
				required: false,
			},
			{
				key: "maxRevisions",
				label: "assignments.fields.maxRevisions.label",
				type: "slider",
				class: "custom-slider-class",
				min: 0,
				max: 20,
				step: 1,
				unit: "assignments.fields.maxRevisions.unit",
				unlimitedAtMax: true,
				unlimitedLabel: "assignments.fields.maxRevisions.unlimitedLabel",
				unlimitedStoredValue: -1,
				required: true,
				default: 0,
				help: "assignments.fields.maxRevisions.help",
			},
			{
				key: "start",
				label: "assignments.fields.start.label",
				type: "datetime",
				size: 6,
				default: null,
				required: false,
				disablePast: true,
				invalidText: "errors.element.pastDate",
			},
			{
				key: "end",
				label: "assignments.fields.end.label",
				type: "datetime",
				size: 6,
				default: null,
				required: false,
				disablePast: true,
				invalidText: "errors.element.pastDate",
			},
			{
				key: "validationConfigurationId",
				label: "assignments.fields.validationConfigurationId.label",
				type: "select",
				options: {
					table: "configuration",
					name: "name",
					value: "id",
					filter: [
						{ key: "type", value: 1 },
					],
				},
				required: true,
				help: "assignments.fields.validationConfigurationId.help",
			},
			{
				key: "allowReUpload",
				label: "assignments.fields.allowReUpload.label",
				type: "switch",
				default: false,
				required: false,
				help: "assignments.fields.allowReUpload.help",
			},
			{
				key: "notifyOnSubmissionUpload",
				label: "assignments.fields.notifyOnSubmissionUpload.label",
				type: "switch",
				default: false,
				required: false,
				help: "assignments.fields.notifyOnSubmissionUpload.help",
			},
			{
				key: "submissionWarning",
				label: "assignments.fields.submissionWarning.label",
				placeholder: "assignments.fields.submissionWarning.placeholder",
				type: "textarea",
				required: false,
				default: "",
				help: "assignments.fields.submissionWarning.help",
			},
		];

		/**
		 * Apply visibility filter for assignments based on assignment_share.
		 * A user can see an assignment if they are the owner (userId), or if the
		 * assignment's assignment_share entry has their userId or one of their roleIds.
		 *
		 * @param {number} userId - The ID of the user to build the filter for.
		 * @returns {Promise<{owned: object, shared: object|null}>} Shared rows are read-only.
		 */
		static async getUserFilter(userId) {
			const roleIds = await sequelize.models.user_role_matching.getUserRolesById(userId);

			// Step 1: build the assignment_share query — rows belonging to this user directly or via role
			const roleOrConditions = [{ userId }];
			if (Array.isArray(roleIds) && roleIds.length > 0) {
				roleOrConditions.push({ roleId: { [Op.in]: roleIds } });
			}
			// Step 2: find all assignmentIds this user is linked to
			const matchingEntries = await sequelize.models.assignment_share.findAll({
				attributes: ['assignmentId'],
				where: {
					deleted: { [Op.not]: true },
					[Op.or]: roleOrConditions,
				},
				raw: true,
			});
			const assignedIds = [...new Set(matchingEntries.map(e => e.assignmentId))];

			// Step 3: owned = the user's own assignments; shared = assignments shared with them
			return {
				owned: { userId },
				shared: assignedIds.length > 0 ? { id: { [Op.in]: assignedIds } } : null,
			};
		}

		/**
		 * Assignments the submissions dashboard lists: the viewer's own, and the others while
		 * not disabled. Narrows the read ACL. Same rule as `isListedAssignment` in
		 * frontend/src/assets/utils.js (`!disable` there also lists a NULL flag).
		 *
		 * @param {number} userId
		 * @returns {Object} WHERE fragment
		 */
		static listedFilter(userId) {
			return {
				[Op.or]: [
					{ userId },
					{ disable: { [Op.not]: true } },
				],
			};
		}

		/**
		 * User name columns the viewer may read: the same rights as the user table's accessMap,
		 * so the "Assigned to" cell shows what the user rows in Vuex used to show.
		 * @param {Object} [ctx]
		 * @param {function(string): Promise<boolean>} [ctx.hasAccess]
		 * @returns {Promise<{userName: boolean, fullName: boolean}>}
		 */
		static async shareNameRights(ctx = {}) {
			const hasAccess = typeof ctx.hasAccess === "function" ? ctx.hasAccess : async () => false;
			return {
				userName: await hasAccess("frontend.dashboard.studies.view.userPublicInfo"),
				fullName: await hasAccess("frontend.dashboard.studies.view.userPrivateInfo"),
			};
		}

		/**
		 * The live shares of the row's assignment, oldest first, as JSON:
		 * `[{roleName, userId, userName, firstName, lastName}]`. The client builds the
		 * "Assigned to" text from it as before. User entries need a user read right: without one
		 * the user row was not readable, so the share was not shown.
		 * @param {{userName: boolean, fullName: boolean}} rights from shareNameRights
		 * @returns {string} SQL expression on "assignment"
		 */
		static sharesSql(rights) {
			const readUsers = rights.userName || rights.fullName;
			const userColumn = (column, allowed) => (allowed ? `"u"."${column}"` : "NULL");
			return "(SELECT COALESCE(json_agg(json_build_object("
				+ `'roleName', "r"."name", 'userId', "u"."id",`
				+ ` 'userName', ${userColumn("userName", rights.userName)},`
				+ ` 'firstName', ${userColumn("firstName", rights.fullName)},`
				+ ` 'lastName', ${userColumn("lastName", rights.fullName)}`
				+ `) ORDER BY "s"."id"), '[]'::json)`
				+ ' FROM "assignment_share" AS "s"'
				+ ' LEFT JOIN "user_role" AS "r" ON "r"."id" = "s"."roleId" AND "r"."deleted" = false'
				+ ` LEFT JOIN "user" AS "u" ON "u"."id" = "s"."userId" AND "u"."deleted" = false AND ${readUsers}`
				+ ' WHERE "s"."assignmentId" = "assignment"."id" AND "s"."deleted" = false)';
		}

		/**
		 * The "Assigned to" text the dashboard shows, comma-separated, for the list chip:
		 * per live share the role name, else the user name the viewer may read. Users without
		 * a readable name are left out (the client shows a "User #id" label for them).
		 * @param {{userName: boolean, fullName: boolean}} rights from shareNameRights
		 * @returns {string} SQL expression on "assignment"
		 */
		static assignedNamesSql(rights) {
			const label = [`NULLIF("r"."name", '')`];
			if (rights.userName) label.push(`NULLIF("u"."userName", '')`);
			if (rights.fullName) {
				label.push(`NULLIF(TRIM(COALESCE("u"."firstName", '') || ' ' || COALESCE("u"."lastName", '')), '')`);
			}
			return `(SELECT COALESCE(string_agg(COALESCE(${label.join(", ")}), ', ' ORDER BY "s"."id"), '')`
				+ ' FROM "assignment_share" AS "s"'
				+ ' LEFT JOIN "user_role" AS "r" ON "r"."id" = "s"."roleId" AND "r"."deleted" = false'
				+ ' LEFT JOIN "user" AS "u" ON "u"."id" = "s"."userId" AND "u"."deleted" = false'
				+ ' WHERE "s"."assignmentId" = "assignment"."id" AND "s"."deleted" = false)';
		}

		/**
		 * The dashboard's submission status: closed when `closed` is set or `end` has passed,
		 * notStarted before `start`, else open (Assignments.vue getSubmissionStatus).
		 * @returns {string} SQL expression on "assignment"
		 */
		static submissionStatusSql() {
			return "(CASE"
				+ ' WHEN "assignment"."closed" IS NOT NULL THEN \'closed\''
				+ ' WHEN "assignment"."start" IS NOT NULL AND NOW() < "assignment"."start" THEN \'notStarted\''
				+ ' WHEN "assignment"."end" IS NOT NULL AND NOW() > "assignment"."end" THEN \'closed\''
				+ " ELSE 'open' END)";
		}

		/**
		 * Does any live share of the row's assignment match the needle in the given SQL text?
		 * @param {string} textSql SQL text over "r" (user_role) and "u" (user)
		 * @param {string} needle lower-cased search text
		 * @returns {Object} Sequelize condition
		 */
		static shareSearchCondition(textSql, needle) {
			return literal('EXISTS (SELECT 1 FROM "assignment_share" AS "s"'
				+ ' LEFT JOIN "user_role" AS "r" ON "r"."id" = "s"."roleId" AND "r"."deleted" = false'
				+ ' LEFT JOIN "user" AS "u" ON "u"."id" = "s"."userId" AND "u"."deleted" = false'
				+ ' WHERE "s"."assignmentId" = "assignment"."id" AND "s"."deleted" = false'
				+ ` AND STRPOS(LOWER(${textSql}), ${sequelize.escape(needle)}) > 0)`);
		}

		/**
		 * Rows of a scoped assignment queryTable. Narrows the read ACL, never widens it.
		 *
		 * - `listed: true`: the Assignments dashboard. With `admin.viewAll` every readable
		 *   assignment, otherwise listedFilter (same as the dashboard's Vuex list on dev).
		 *
		 * @param {Object} scope
		 * @param {Object} [ctx]
		 * @returns {Promise<Object|null>} WHERE fragment, or null when no known scope is set
		 * @throws {TranslatableError} when a known scope key is present but unusable
		 */
		static async getQueryTableScopeFilter(scope, ctx = {}) {
			if (scope?.listed === undefined) {
				return null;
			}
			const userId = positiveInt(ctx.userId);
			if (scope.listed !== true || !userId || typeof ctx.hasAccess !== "function") {
				throw new TranslatableError("errors.queryTable.scopeInvalid");
			}
			if (await ctx.hasAccess("frontend.dashboard.assignments.admin.viewAll")) {
				return null;
			}
			return Assignment.listedFilter(userId);
		}

		/**
		 * `shares` for the "Assigned to" column, with the user names the viewer may read.
		 * @param {Object} ctx
		 * @returns {Promise<Array<Object>>}
		 */
		static async getQueryTableInjects(ctx = {}) {
			return [{
				type: "sql",
				table: "assignment",
				on: "id",
				fields: {shares: Assignment.sharesSql(await Assignment.shareNameRights(ctx))},
			}];
		}

		/**
		 * Free-text keys: id, name and the "Assigned to" names (role names; user names with the
		 * user read rights).
		 * @param {Object} ctx
		 * @returns {Promise<string[]>}
		 */
		static async getQueryTableSearchColumns(ctx = {}) {
			const rights = await Assignment.shareNameRights(ctx);
			const columns = ["id", "name", "assignedRoleNames"];
			if (rights.userName) columns.push("assignedUserNames");
			if (rights.fullName) columns.push("assignedUserFullNames");
			return columns;
		}

		/**
		 * Search the "Assigned to" names. Which keys are allowed comes from
		 * getQueryTableSearchColumns (rights-aware), checked here through canSearch.
		 * @param {string} needle lower-cased search text
		 * @param {Object} ctx
		 * @param {function(string): boolean} ctx.canSearch
		 * @returns {Object[]} Sequelize conditions
		 */
		static getQueryTableSearchConditions(needle, ctx = {}) {
			const canSearch = typeof ctx.canSearch === "function" ? ctx.canSearch : () => false;
			const conditions = [];
			if (canSearch("assignedRoleNames")) {
				conditions.push(Assignment.shareSearchCondition('"r"."name"', needle));
			}
			if (canSearch("assignedUserNames")) {
				conditions.push(Assignment.shareSearchCondition('"u"."userName"', needle));
			}
			if (canSearch("assignedUserFullNames")) {
				conditions.push(Assignment.shareSearchCondition(
					`TRIM(COALESCE("u"."firstName", '') || ' ' || COALESCE("u"."lastName", ''))`, needle));
			}
			return conditions;
		}

		/**
		 * Keys the Assignments search bar may filter on. Status and "Assigned to" are computed
		 * like the cells; the names follow the user read rights.
		 * @param {Object} [ctx]
		 * @returns {Promise<Object>}
		 */
		static async getQueryTableFilterColumns(ctx = {}) {
			return {
				submissionStatus: {
					type: "enum",
					values: ["notStarted", "open", "closed"],
					sql: Assignment.submissionStatusSql(),
				},
				assignedRoles: {
					type: "text",
					list: true,
					sql: Assignment.assignedNamesSql(await Assignment.shareNameRights(ctx)),
				},
				id: {type: "numeric", operators: NUMERIC_OPERATORS},
				maxRevisions: {type: "numeric", operators: NUMERIC_OPERATORS},
				parentAssignmentId: {type: "numeric", operators: NUMERIC_OPERATORS},
				disable: {type: "boolean"},
				allowReUpload: {type: "boolean"},
			};
		}

		/**
		 * Refuse replace and delete once the assignment is closed or its end time has passed.
		 * Same comparison the submissions dashboard uses for a closed assignment: a set `closed`
		 * timestamp, or `end` strictly before now. A missing assignment is ignored.
		 *
		 * @param {object|null} assignment - Assignment row already loaded by the caller.
		 * @param {string} errorKey - Caller-specific i18n key, the same one used for an explicit close.
		 * @returns {void}
		 * @throws {TranslatableError} When the assignment is closed or past `end`.
		 */
		static assertSubmissionChangesAllowed(assignment, errorKey) {
			if (!assignment) {
				return;
			}
			const pastDeadline = assignment.end && new Date() > new Date(assignment.end);
			if (assignment.closed || pastDeadline) {
				throw new TranslatableError(errorKey);
			}
		}

		static associate(models) {

			Assignment.belongsTo(models["configuration"], {
				foreignKey: "validationConfigurationId",
				as: "validationConfiguration",
			});

			Assignment.belongsTo(models["assignment"], {
				foreignKey: "parentAssignmentId",
				as: "parentAssignment",
			});
		}
	}

	Assignment.init(
		{
			name: DataTypes.STRING,
			description: DataTypes.TEXT,
			projectId: DataTypes.INTEGER,
			userId: DataTypes.INTEGER,
			disable: DataTypes.BOOLEAN,
			maxRevisions: DataTypes.INTEGER,
			start: DataTypes.DATE,
			end: DataTypes.DATE,
			validationConfigurationId: DataTypes.INTEGER,
			parentAssignmentId: DataTypes.INTEGER,
			allowReUpload: DataTypes.BOOLEAN,
			notifyOnSubmissionUpload: DataTypes.BOOLEAN,
			submissionWarning: DataTypes.TEXT,
			closed: DataTypes.DATE,
			deleted: DataTypes.BOOLEAN,
			deletedAt: DataTypes.DATE,
			createdAt: DataTypes.DATE,
			updatedAt: DataTypes.DATE,
		},
		{
			sequelize,
			modelName: 'assignment',
			tableName: 'assignment',
			hooks: {
				beforeCreate: (assignment) => {
					assertStartBeforeEnd(assignment, "errors.assignment.startAfterEnd");
				},
				beforeUpdate: (assignment) => {
					// Close/disable/delete omit start/end; skip so existing inverted rows can still be closed.
					if (assignment.changed("start") || assignment.changed("end")) {
						assertStartBeforeEnd(assignment, "errors.assignment.startAfterEnd");
					}
				},
			},
		}
	);

	return Assignment;
};
