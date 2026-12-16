"use strict";

const TranslatableError = require("../../utils/TranslatableError");
const MetaModel = require("../MetaModel.js");
const {Op, literal, where, cast} = require("sequelize");
const {genSalt, genPwdHash, genPwd} = require("../../webserver/auth/utils.js");
const {generateAnimalUsername} = require("../../utils/helper/generator");
const SequelizeSimpleCache = require("sequelize-simple-cache");
const {includesCondition} = require("../../utils/helper/queryTableSearch.js");
const {NUMERIC_OPERATORS} = require("../../utils/helper/queryTableColumnFilters.js");
const {uniquePositiveInts} = require("../../utils/helper/positiveInt.js");
const {SECRET_COLUMNS} = require("../../utils/helper/sensitiveColumns.js");

/** Consent and verification flags of the Users dashboard; NULL reads as "no". */
const USER_FLAG_COLUMNS = ["acceptTerms", "acceptStats", "acceptDataSharing", "emailVerified"];

/** NULL-free SQL of a flag, so "no" chips and keyset sorting also cover rows never set. */
const flagSql = (column) => `COALESCE("user"."${column}", false)`;

module.exports = (sequelize, DataTypes) => {
    class User extends MetaModel {
        static roleIdMap = null;
        static autoTable = true;
        static accessMap = [
            {
                right: "frontend.dashboard.studies.view.userPrivateInfo",
                columns: ["firstName", "lastName", "email", "extId"]
            },
            {
                right: "frontend.dashboard.studies.view.userPublicInfo",
                columns:["id", "userName"]
            }
        ];

        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        /**
         * The Assignments dashboard shows the names of users an assignment is shared with
         * ("Assigned to", built by the server). When such a user changes (rename, delete), the
         * assignments are re-sent so an open table updates, as the Vuex user rows did.
         * @param {Object[]} rows changed user rows
         * @returns {Promise<Array<{table: string, rows: Object[], operation: string}>>}
         */
        static async getCompanionBroadcasts(rows) {
            const userIds = uniquePositiveInts(rows.map((row) => row.id));
            if (!userIds.length) {
                return [];
            }
            const shares = await sequelize.models.assignment_share.findAll({
                attributes: ["assignmentId"],
                where: {userId: {[Op.in]: userIds}, deleted: false},
                raw: true,
            });
            const assignmentIds = [...new Set(shares.map((share) => share.assignmentId).filter((id) => id != null))];
            if (!assignmentIds.length) {
                return [];
            }
            return [{
                table: "assignment",
                rows: assignmentIds.map((id) => ({id})),
                operation: "update",
            }];
        }

        static associate(models) {
            // define association here
            User.hasMany(models["user_role_matching"], {
                foreignKey: "userId",
                as: "roles",
            });
        }

        /**
         * Adds a new user to the database.
         * @param data
         * @param options
         * @returns {Promise<{password: string}>}
         */
        static async add(data, options) {
            if (!data.salt) {
                data.salt = genSalt();
            }
            if (!data.password) {
                data.password = genPwd(10, true);
                data.initialPassword = data.password;
            } else {
                User.validatePasswordContent(data.password);
            }
            data.passwordHash = await genPwdHash(data.password, data.salt);
            if (!data.userName) {
                data.userName = generateAnimalUsername();
            }

            return await super.add(data, options);
        }

        /**
         * Retrieves or creates a map of role names to role Ids.
         * @returns {Promise<Object>} - an object that maps role names to role Ids.
         */
        static async getRoleIdMap() {
            if (!this.roleIdMap) {
                const roles = await User.sequelize.models["user_role"].findAll({
                    attributes: ["id", "name"],
                    raw: true,
                });
                this.roleIdMap = roles.reduce((acc, role) => {
                    acc[role.name] = role.id;
                    return acc;
                }, {});
            }
            return this.roleIdMap;
        }

        /**
         * Find a user by username or email
         * @param {string} userName username or email
         * @returns {Promise<object>} user
         */
        static async find(userName) {
            try {
                return await this.findOne({
                    where: {
                        [Op.or]: [
                            {
                                userName: userName,
                            },
                            {
                                email: userName,
                            },
                        ],
                    },
                    raw: true,
                });
            } catch (err) {
                console.log("Error in User.find: " + err);
            }
        }

        /**
         * Get user id by username or email
         * @param {string} userName username or email
         * @returns {Promise<Number>} user id
         */
        static async getUserIdByName(userName) {
            const user = await User.find(userName);
            if (user) {
                return user.id;
            } else {
                return 0;
            }
        }

        /**
         * Get user name by id
         * @param {number} userId user id
         * @returns {Promise<string>} user name
         */
        static async getUserName(userId) {
            try {
                const user = await User.getById(userId);
                if (user) {
                    return user.userName;
                } else {
                    return "System";
                }
            } catch (e) {
                console.log(e);
            }
        }

        /**
         * Get user id by email
         * @param {string} email email
         * @returns {Promise<Number>}} user id
         */
        static async getUserIdByEmail(email) {
            const user = await User.getByKey("email", email);
            if (user) {
                return user.id;
            } else {
                return 0;
            }
        }

        /**
         * Filter and return existing emails from a given list
         * @param {string[]} emails a list of emails to check
         * @returns {Promise<array>} a list of emails
         */
        static async filterExistingEmails(emails) {
            return await User.findAll({
                where: {
                    email: {
                        [Op.in]: emails,
                    },
                    deleted: false,
                },
                attributes: ["email"],
                raw: true,
            });
        }

        /**
         * Register a new login
         * @param {string} userId user id
         * @param {object} options sequelize transaction
         */
        static async registerUserLogin(userId, options) {
            const updatedObject = await this.update(
                {lastLoginAt: Date.now()},
                {
                    where: {
                        id: userId,
                    },
                    returning: true,
                    plain: true,
                }
            );
        }

        /**
         * Get all users
         * @param {Object} options - Sequelize query options
         * @returns {string[]} An array of all users.
         */
        static async getAll(options = {}) {
            // make sure passwordHash and salt are excluded
            if (options.attributes) {
                if (!options.attributes.exclude) {
                    options.attributes['exclude'] = ["passwordHash", "salt"];
                } else {
                    options.attributes.exclude.push("passwordHash", "salt");
                }
            } else {
                options['attributes'] = {
                    exclude: ["passwordHash", "salt"],
                }
            }

            // includes role matching as roles (ids)
            const include =
                [{
                    model: User.sequelize.models["user_role_matching"],
                    as: "roles",
                    attributes: ["userRoleId"],
                    where: {
                        deleted: false,
                    },
                    required: false, // Ensures we get the user even if they have no roles
                }];
            if (options.include) {
                options.include = options.include.concat(include);
            } else {
                options.include = include;
            }            
            options.plain = false;
            options.nest = false;
            
            return await super.getAll(options).then((users) => {
                const result = users.reduce((acc, item) => {
                    if (!acc[item.id]) {
                        // Extract user roles from the result
                        let extractedRoles = [];
                        
                        if (item['roles.userRoleId'] !== undefined && item['roles.userRoleId'] !== null) {
                            // Flattened format (expected)
                            extractedRoles.push(item['roles.userRoleId']);
                            // { id: 1, firstName: "admin", "roles.userRoleId": 2 }
                        } else if (Array.isArray(item.roles)) {
                            // Nested format from cache - array of numbers
                            extractedRoles = item.roles.filter(r => typeof r === 'number');
                            // { id: 1, firstName: "admin", roles: [2] }
                        }
                        
                        acc[item.id] = item;
                        acc[item.id].roles = extractedRoles;
                    } else {
                        // User already exists, add role if not already present
                        const roleId = item['roles.userRoleId'] || (Array.isArray(item.roles) ? item.roles[0] : null);
                        if (roleId !== null && roleId !== undefined && !acc[item.id].roles.includes(roleId)) {
                            acc[item.id].roles.push(roleId);
                        }
                    }
                    return acc;
                }, {});
                // return only list of values
                const finalUsers = Object.values(result).map((item) => {
                    // delete key roles.userRoleId
                    delete item['roles.userRoleId'];
                    if (item.roles && !Array.isArray(item.roles)) { 
                        delete item.roles;
                    }
                    if (!item.roles) {
                        item.roles = [];
                    }
                    return item;
                });

                return finalUsers; 
            });
        }

        /**
         * Get users by their role
         * @param {string} roleName - The role of the users to fetch.
         * @returns {string[]} An array of users with the specified role.
         */
        static async getUsersByRole(roleName) {
            try {
                const roleIdMap = await User.getRoleIdMap();
                const roleId = roleIdMap[roleName];

                if (!roleId) {
                    console.error(`Role not found: ${roleName}`);
                    return [];
                }

                const matchedUsers = await User.sequelize.models["user_role_matching"].findAll({
                    where: {userRoleId: roleId},
                    attributes: ["userId"],
                    raw: true,
                });
                const userIds = matchedUsers.map((user) => user.userId);
                return await User.findAll({
                    attributes: {
                        exclude: ["passwordHash", "salt"],
                    },
                    where: {
                        id: {[Op.in]: userIds},
                    },
                    raw: true,
                });
            } catch (error) {
                console.error(error);
            }
        }


        /**
         * Gets the rights associated with the user
         * @param {number} userId - The ID of the user
         * @returns {Object<string, array>}
         */
        static async getUserRights(userId) {
            try {
                let roles = await User.sequelize.models["user_role_matching"].findAll({
                    where: {userId},
                    raw: true,
                });
                if (roles.length === 0) {
                    return {};
                }
                roles = roles.map((role) => role.userRoleId);
                let userRight = {};
                await Promise.all(
                    roles.map(async (role) => {
                        const matchedRoles = await User.sequelize.models["role_right_matching"].findAll({
                            where: {userRoleId: role},
                            raw: true,
                        });

                        userRight[role] = matchedRoles.map((role) => role.userRightName);
                    })
                );
                return userRight;
            } catch (error) {
                console.error(error);
            }
        }

        /**
         * Get specific user's details
         * @param {number} userId - The ID of the user
         * @returns {Object}
         */
        static async getUserDetails(userId) {
            try {
                const roleIdMap = await User.getRoleIdMap();
                const user = await User.findOne({
                    where: {
                        id: userId,
                        deleted: false,
                    },
                    attributes: {
                        // Secrets (password, tokens, TOTP) never leave the server.
                        exclude: [...SECRET_COLUMNS, "deleted"],
                    },
                    include: [
                        {
                            model: sequelize.models["user_role_matching"],
                            as: "roles",
                            attributes: ["userRoleId"],
                            where: {
                                deleted: false,
                            },
                            // Ensures we get the user even if they have no roles
                            required: false,
                        },
                    ],
                });

                if (!user) {
                    throw new TranslatableError("errors.users.userNotFound");
                }
                const userDetails = user.get({plain: true});
                userDetails.roles = userDetails.roles.map((role) => {
                    const roleName = Object.keys(roleIdMap).find((key) => roleIdMap[key] === role.userRoleId);
                    return roleName;
                });
                return userDetails;
            } catch (error) {
                throw error;
            }
        }

        /**
         * Updates user's details
         * @param {Object} data the input to the function
         * @param {number} data.userId - The ID of the user
         * @param {Object} data.userData - Includes firstName, lastName, email, roles
         * @param {Object} options including the transaction
         * @returns {Promise<void>}
         */
        static async updateUserDetails(data, options) {
            const {userId, userData} = data;

            const UserRoleMatching = User.sequelize.models["user_role_matching"];

            const existingUser = await User.getById(userId, options);
            if (!existingUser) {
                throw new Error("User not found");
            }

            const roleIdMap = await User.getRoleIdMap();
            // Profile fields may be unchanged; Sequelize then reports 0 updated rows.
            // Still continue so role matching runs.
            await User.update(
                {
                    firstName: userData.firstName,
                    lastName: userData.lastName,
                    email: userData.email,
                },
                {
                    where: {id: userId},
                    returning: true,
                    individualHooks: true,
                    transaction: options.transaction,
                }
            );

            // Get current roles
            const currentRoles = await UserRoleMatching.findAll({
                where: {userId},
                transaction: options.transaction,
            });

            // Determine roles to add and remove
            const currentRoleIds = currentRoles.map((role) => role.userRoleId);
            const currentRoleNames = currentRoleIds.map((id) =>
                Object.keys(roleIdMap).find((key) => roleIdMap[key] === id)
            );

            const rolesToAdd = userData.roles.filter((roleName) => !currentRoleNames.includes(roleName));
            const rolesToRemove = currentRoleIds.filter(
                (roleId) => !userData.roles.includes(Object.keys(roleIdMap).find((key) => roleIdMap[key] === roleId))
            );

            // Add new roles
            await Promise.all(
                rolesToAdd.map((roleName) =>
                    UserRoleMatching.create({
                        userId,
                        userRoleId: roleIdMap[roleName]
                    }, {transaction: options.transaction})
                )
            );

            // Remove roles
            await UserRoleMatching.destroy({
                where: {
                    userId,
                    userRoleId: rolesToRemove,
                },
                individualHooks: true,
                transaction: options.transaction,
            });

            // Rebuild role ids and force a user broadcast that includes `roles`,
            // so Vuex table/user (and the edit modal checkboxes) stay in sync.
            const updatedRoleRows = await UserRoleMatching.findAll({
                where: {userId, deleted: false},
                attributes: ["userRoleId"],
                transaction: options.transaction,
                raw: true,
            });
            const roleIds = updatedRoleRows.map((row) => row.userRoleId);

            // individualHooks so this update is queued on transaction.changes (for roles below).
            await User.touchRolesUpdatedAt([userId], {
                individualHooks: true,
                transaction: options.transaction,
            });

            if (options.transaction && Array.isArray(options.transaction.changes)) {
                for (const entry of options.transaction.changes) {
                    if (entry.constructor?.tableName === "user" && Number(entry.id) === Number(userId)) {
                        entry.dataValues.roles = roleIds;
                    }
                }
            }
        }

        /**
         * Sets rolesUpdatedAt for the given users, so their cached permissions are loaded again.
         * The user cache is cleared after the transaction commits, or right away without a transaction.
         *
         * @param {number[]} userIds IDs of the users whose roles changed
         * @param {Object} [options] Options passed on to User.update (e.g. transaction, individualHooks)
         * @returns {Promise<void>}
         */
        static async touchRolesUpdatedAt(userIds, options = {}) {
            await User.update({rolesUpdatedAt: new Date()}, {...options, where: {id: userIds}});
            const clearCache = () => User.cache?.clear();
            if (options.transaction) {
                options.transaction.afterCommit(clearCache);
            } else {
                clearCache();
            }
        }

        /**
         * Validates that a password is acceptable (printable, no emojis, not whitespace-only).
         * @param {string} pwd - The password to validate
         * @throws {Error} If the password is invalid
         */
        static validatePasswordContent(pwd) {
            if (typeof pwd !== "string" || pwd.length < 8) {
                throw new TranslatableError("errors.validation.auth.passwordMinLengthNoLong");
            }
            if (/^\s*$/.test(pwd)) {
                throw new TranslatableError("errors.validation.auth.passwordWhitespaceOnly");
            }
            if (/[\x00-\x1F\x7F]/.test(pwd)) {
                throw new TranslatableError("errors.validation.auth.passwordControlChars");
            }
            if ([...pwd].some((c) => (c.codePointAt(0) || 0) > 0xFFFF)) {
                throw new TranslatableError("errors.validation.auth.passwordUnsupportedCharacters");
            }
        }

        /**
         * Resets user's password
         * @param {number} userId - The ID of the user
         * @param {string} pwd - The new password
         * @returns {Promise<void>}
         */
        static async resetUserPwd(userId, pwd) {
            try {
                User.validatePasswordContent(pwd);
                const salt = genSalt();
                const passwordHash = await genPwdHash(pwd, salt);
                const [updatedRowsCount] = await User.update(
                    {passwordHash, salt},
                    {
                        where: {id: userId},
                        returning: true,
                    }
                );

                if (updatedRowsCount === 0) {
                    throw new TranslatableError("errors.users.failedToUpdateUser");
                }
                // clear the user cache so the updated pwd is loaded immediately
                if (User.cache){
                    User.cache.clear();
                }
            } catch (error) {
                throw error;
            }
        }

        /**
         * @param {Object} [ctx]
         * @returns {Promise<boolean>}
         */
        static async canReadReviewerCounts(ctx = {}) {
            if (typeof ctx.hasAccess !== "function") return false;
            return await ctx.hasAccess("frontend.dashboard.studies.addBulkAssignments")
                || await ctx.hasAccess("frontend.dashboard.studies.addSingleAssignments");
        }

        /**
         * Extra columns on the reviewer picker: how many open study sessions,
         * how many ready-for-review documents, and role names joined with ", ".
         * @returns {Object<string, string>} alias → SQL
         */
        static assignmentReviewerColumnSql() {
            return {
                studySessions:
                    '(SELECT COUNT(*)::int FROM "study_session" AS "ss"'
                    + ' INNER JOIN "study" AS "s" ON "s"."id" = "ss"."studyId"'
                    + ' AND "s"."deleted" = false AND "s"."closed" IS NULL'
                    + ' WHERE "ss"."userId" = "user"."id" AND "ss"."deleted" = false)',
                documents:
                    '(SELECT COUNT(*)::int FROM "document" AS "d"'
                    + ' WHERE "d"."userId" = "user"."id" AND "d"."deleted" = false'
                    + ' AND "d"."readyForReview" = true)',
                rolesNames:
                    '(SELECT COALESCE(STRING_AGG("ur"."name", \', \' ORDER BY "ur"."name"), \'\')'
                    + ' FROM "user_role_matching" AS "urm"'
                    + ' INNER JOIN "user_role" AS "ur" ON "ur"."id" = "urm"."userRoleId"'
                    + ' AND "ur"."deleted" = false'
                    + ' WHERE "urm"."userId" = "user"."id" AND "urm"."deleted" = false)',
            };
        }

        /**
         * WHERE fragment for "users behind these rows": resolves a BackendTable selection of
         * `table` through the caller's row scope, then maps each non-deleted row to a user id.
         * An empty selection matches no user.
         *
         * @param {Object} ctx needs `resolveQueryTableIds`
         * @param {"study_session"|"submission"} table selection table
         * @param {Object} sel { filter, query, scope, excludeIds, ids, allMatching }
         * @param {string} userExpr SQL for the row's user id, evaluated per `table` row
         * @returns {Promise<Object>}
         */
        static async usersBehindSelection(ctx, table, sel, userExpr) {
            const rowIds = await ctx.resolveQueryTableIds({
                table,
                filter: sel.filter || [],
                query: sel.query || {},
                scope: sel.scope || null,
                excludeIds: sel.excludeIds || [],
                includeIds: sel.allMatching ? null : (sel.ids || []),
            });
            if (rowIds.length === 0) {
                return {id: {[Op.in]: [-1]}};
            }
            return {
                id: {
                    [Op.in]: sequelize.literal(
                        `(SELECT DISTINCT ${userExpr} FROM "${table}"`
                        + ` WHERE "${table}"."id" IN (${rowIds.join(",")})`
                        + ` AND "${table}"."deleted" = false)`
                    ),
                },
            };
        }

        /**
         * Reviewer picker scope: optionally restrict to users behind a session, submission or
         * document selection ("from previous selected") or an explicit id list.
         *
         * @param {Object} scope
         * @param {Object} [scope.assignmentReviewer]
         * @param {Object} [ctx]
         * @param {function(Object): Promise<number[]>} [ctx.resolveQueryTableIds]
         * @returns {Promise<Object|null>}
         */
        static async getQueryTableScopeFilter(scope, ctx = {}) {
            const reviewer = scope?.assignmentReviewer;
            if (!reviewer) {
                return null;
            }

            const conditions = [];

            if (reviewer.hasDocuments && await User.canReadReviewerCounts(ctx)) {
                const columns = User.assignmentReviewerColumnSql();
                conditions.push(where(literal(columns.documents), {[Op.gte]: 1}));
            }

            if (Array.isArray(reviewer.userIds)) {
                const ids = uniquePositiveInts(reviewer.userIds);
                if (ids.length === 0) {
                    conditions.push({id: {[Op.in]: [-1]}});
                } else {
                    conditions.push({id: {[Op.in]: ids}});
                }
            } else if (reviewer.fromSessions && typeof ctx.resolveQueryTableIds === "function") {
                // A session belongs to its study's owner, not to study_session.userId.
                conditions.push(await User.usersBehindSelection(
                    ctx, "study_session", reviewer.fromSessions,
                    '(SELECT "study"."userId" FROM "study" WHERE "study"."id" = "study_session"."studyId")'
                ));
            } else if (reviewer.fromSubmissions && typeof ctx.resolveQueryTableIds === "function") {
                conditions.push(await User.usersBehindSelection(
                    ctx, "submission", reviewer.fromSubmissions, '"submission"."userId"'
                ));
            } else if (reviewer.fromDocuments && typeof ctx.resolveQueryTableIds === "function") {
                conditions.push(await User.usersBehindSelection(
                    ctx, "document", reviewer.fromDocuments, '"document"."userId"'
                ));
            }

            if (conditions.length === 0) {
                // Empty assignmentReviewer object: still a known consumer, no extra WHERE.
                return null;
            }
            if (conditions.length === 1) {
                return conditions[0];
            }
            return {[Op.and]: conditions};
        }

        /**
         * Whether a queryTable viewer is an administrator. Users dashboard chips and sorts on
         * presence and consent are admin-only, so they cannot be used to probe those values.
         * @param {Object} [ctx]
         * @returns {Promise<boolean>}
         */
        static async isAdminViewer(ctx = {}) {
            return typeof ctx.isAdmin === "function" && !!(await ctx.isAdmin());
        }

        /**
         * "Is connected right now" as SQL over the given user ids (sockets of this server).
         * @param {Object} [ctx]
         * @param {function(): number[]} [ctx.connectedUserIds]
         * @returns {string} boolean SQL expression
         */
        static isActiveSql(ctx = {}) {
            const ids = typeof ctx.connectedUserIds === "function"
                ? uniquePositiveInts(ctx.connectedUserIds())
                : [];
            return ids.length ? `("user"."id" IN (${ids.join(",")}))` : "(false)";
        }

        /**
         * ORDER BY for the Users dashboard (admins): NULL-free flags and last login, and the
         * live "active" state, so keyset paging stays stable.
         * @param {Object} [ctx]
         * @returns {Promise<Object<string, {sql: string}>>}
         */
        static async getQueryTableSortColumns(ctx = {}) {
            if (!(await User.isAdminViewer(ctx))) {
                return {};
            }
            const columns = {
                isActive: {sql: User.isActiveSql(ctx)},
                lastLoginAt: {
                    sql: 'COALESCE(date_trunc(\'milliseconds\', "user"."lastLoginAt"), \'epoch\'::timestamptz)',
                },
            };
            for (const column of USER_FLAG_COLUMNS) {
                columns[column] = {sql: flagSql(column)};
            }
            return columns;
        }

        /**
         * @returns {Promise<Array<Object>>}
         */
        static async getQueryTableInjects(ctx = {}) {
            const columns = User.assignmentReviewerColumnSql();
            const fields = {rolesNames: columns.rolesNames};
            if (await User.canReadReviewerCounts(ctx)) {
                fields.studySessions = columns.studySessions;
                fields.documents = columns.documents;
            }
            return [{
                type: "sql",
                table: "user",
                on: "id",
                fields,
            }];
        }

        /**
         * @param {Object} ctx
         * @returns {Promise<string[]>}
         */
        static async getQueryTableSearchColumns(ctx = {}) {
            const columns = ["id", "rolesNames"];
            if (await User.canReadReviewerCounts(ctx)) {
                columns.push("studySessions", "documents");
            }
            const admin = await User.isAdminViewer(ctx);
            if (admin || (typeof ctx.hasAccess === "function"
                && await ctx.hasAccess("frontend.dashboard.studies.view.userPublicInfo"))) {
                columns.push("userName");
            }
            const privateInfo = admin || (typeof ctx.hasAccess === "function"
                && await ctx.hasAccess("frontend.dashboard.studies.view.userPrivateInfo"));
            if (privateInfo) {
                columns.push("extId", "firstName", "lastName", "email");
            }
            return columns;
        }

        static getQueryTableSearchConditions(needle, ctx = {}) {
            const canSearch = typeof ctx.canSearch === "function" ? ctx.canSearch : () => false;
            return Object.entries(User.assignmentReviewerColumnSql())
                .filter(([key]) => canSearch(key))
                .map(([, sql]) => includesCondition(cast(literal(sql), "TEXT"), needle));
        }

        /**
         * @returns {Promise<Object>}
         */
        static async getQueryTableFilterColumns(ctx = {}) {
            const columns = User.assignmentReviewerColumnSql();
            const privateInfo = typeof ctx.hasAccess === "function"
                && await ctx.hasAccess("frontend.dashboard.studies.view.userPrivateInfo");
            const spec = {
                id: {type: "numeric", operators: NUMERIC_OPERATORS},
                // "student, user": `Roles is not student` = the user does not have that role at all.
                rolesNames: {type: "text", list: true, sql: columns.rolesNames},
            };
            if (await User.canReadReviewerCounts(ctx)) {
                spec.studySessions = {
                    type: "numeric",
                    operators: NUMERIC_OPERATORS,
                    sql: columns.studySessions,
                };
                spec.documents = {
                    type: "numeric",
                    operators: NUMERIC_OPERATORS,
                    sql: columns.documents,
                };
            }
            if (privateInfo) {
                spec.extId = {type: "numeric", operators: NUMERIC_OPERATORS};
            }
            // Users dashboard. Plain columns are also checked against the viewer's readable
            // columns; the SQL ones (flags, presence) are admin-only.
            Object.assign(spec, {
                firstName: {type: "text"},
                lastName: {type: "text"},
                userName: {type: "text"},
                email: {type: "text"},
                lastLoginAt: {type: "date"},
                createdAt: {type: "date"},
            });
            if (await User.isAdminViewer(ctx)) {
                spec.isActive = {type: "boolean", sql: User.isActiveSql(ctx)};
                for (const column of USER_FLAG_COLUMNS) {
                    spec[column] = {type: "boolean", sql: flagSql(column)};
                }
            }
            return spec;
        }
    }

    /**
     * Assigns roles to a user, either default user role ('user') or other specific roles
     * @param {Object} user Sequelize user model instance
     * @param {string|undefined} roles A string list of user roles with each role separated by a comma
     * @param {Object|undefined} roleMap A role map of external roles to CARE system roles
     * @param {boolean} isUpdated Whether the operation is to update the existing user
     * @param {Object} transaction Sequelize transaction
     * @returns {Promise<void>}
     */
    async function assignUserRoles(user, roles, roleMap, isUpdated = false, transaction) {
        try {
            const roleModel = user.sequelize.models["user_role"];
            const roleMatchingModel = user.sequelize.models["user_role_matching"];

            // User updated via import procedure
            // To ensure user roles are consistent across different platforms, delete the existing roles first.
            if (isUpdated) {
                await roleMatchingModel.destroy({
                    where: {userId: user.id},
                    transaction,
                });
            }

            const addedRoleNames = new Set(["user"]);

            if (roles) {
                const userRoles = roles.split(",").map((role) => role.trim()).filter(Boolean);
                for (let roleName of userRoles) {
                    const mappedRoleName = roleMap ? roleMap[roleName] : roleName;
                    if (mappedRoleName) {
                        addedRoleNames.add(mappedRoleName);
                    }
                }
            }

            for (let roleName of addedRoleNames) {
                const userRole = await roleModel.findOne({
                    where: {name: roleName},
                    transaction,
                });

                if (userRole) {
                    await roleMatchingModel.create(
                        {
                            userId: user.id,
                            userRoleId: userRole.id,
                        },
                        {transaction}
                    );
                }
            }
        } catch (error) {
            throw error;
        }
    }

    /**
     * Collect stored problem report attachment metadata before DB ON DELETE CASCADE removes the rows.
     *
     * @param {number|number[]} userIds User id(s) being destroyed
     * @param {import("sequelize").Transaction} [transaction]
     * @returns {Promise<Object[]>}
     */
    async function collectProblemReportAttachments(userIds, transaction) {
        const reportModel = sequelize.models.problem_report;
        if (!reportModel) return [];
        const reports = await reportModel.findAll({
            where: {userId: userIds},
            attributes: ["attachments"],
            raw: true,
            transaction,
        });
        return reports.flatMap((row) => row.attachments || []);
    }

    /**
     * Remove collected problem report attachment files after commit (or immediately outside a transaction).
     *
     * @param {Object[]|undefined} attachments Collected attachment metadata
     * @param {Object} [options] Sequelize destroy options
     * @returns {Promise<void>}
     */
    async function scheduleProblemReportAttachmentCleanup(attachments, options) {
        if (!attachments || attachments.length === 0) return;
        const reportModel = sequelize.models.problem_report;
        if (!reportModel) return;
        const cleanup = () => reportModel.deleteAttachmentFiles(attachments);
        if (options?.transaction) {
            options.transaction.afterCommit(cleanup);
        } else {
            await cleanup();
        }
    }

    // NOTE: unique fields (email, userName, extId, orcidId, samlNameId) are unique
    // only among non-deleted users, via a partial unique index, not a plain
    // `unique: true` here. After adding a new unique column (and its migration
    // that adds `unique: true`), add a follow-up migration that calls
    // addPartialUniqueIndexes(queryInterface, "user", transaction) from
    // utils/helper/softDeleteUniqueIndex.js (removePartialUniqueIndexes for its
    // down()) — otherwise the field stays globally unique and can't be reused
    // once its owner is soft-deleted.
    User.init(
        {
            firstName: DataTypes.STRING,
            lastName: DataTypes.STRING,
            userName: DataTypes.STRING,
            email: DataTypes.STRING,
            passwordHash: DataTypes.STRING,
            acceptTerms: DataTypes.BOOLEAN,
            acceptStats: DataTypes.BOOLEAN,
            acceptDataSharing: DataTypes.BOOLEAN,
            salt: DataTypes.STRING,
            deleted: DataTypes.BOOLEAN,
            lastLoginAt: DataTypes.DATE,
            deletedAt: DataTypes.DATE,
            createdAt: DataTypes.DATE,
            updatedAt: DataTypes.DATE,
            acceptedAt: DataTypes.DATE,
            rolesUpdatedAt: DataTypes.DATE,
            extId: DataTypes.INTEGER,
            initialPassword: DataTypes.STRING,
            emailVerified: {
                type: DataTypes.BOOLEAN,
                defaultValue: false
            },
            resetToken: DataTypes.STRING,
            emailVerificationToken: DataTypes.STRING,
            lastPasswordResetEmailSent: DataTypes.DATE,
            lastVerificationEmailSent: DataTypes.DATE,
            // Email OTP for 2FA
            twoFactorOtp: DataTypes.STRING,
            twoFactorOtpExpiresAt: DataTypes.DATE,
            // Multi-method 2FA configuration
            twoFactorMethods: {
                type: DataTypes.JSON,
                defaultValue: [],
            },
            // TOTP for 2FA
            totpSecret: DataTypes.STRING,
            // External login method identifiers
            orcidId: DataTypes.STRING,
            ldapUsername: DataTypes.STRING,
            samlNameId: DataTypes.STRING,
        },
        {
            sequelize,
            modelName: "user",
            tableName: "user",
            hooks: {
                afterCreate: async (user, options) => {
                    const {context, transaction} = options;
                    const {userRoles, roleMap} = context || {};
                    await assignUserRoles(user, userRoles, roleMap, false, transaction);
                },
                afterUpdate: async (user, options) => {
                    const {context, transaction} = options;
                    const {userRoles, roleMap} = context || {};
                    if (userRoles) {
                        await assignUserRoles(user, userRoles, roleMap, true, transaction);
                    }
                },
                // Problem reports cascade-delete at the DB level; collect their files before
                // the rows disappear and remove them once the delete commits.
                beforeDestroy: async (user, options) => {
                    user._pendingProblemReportAttachments = await collectProblemReportAttachments(user.id, options.transaction);
                },
                afterDestroy: async (user, options) => {
                    const attachments = user._pendingProblemReportAttachments;
                    delete user._pendingProblemReportAttachments;
                    await scheduleProblemReportAttachmentCleanup(attachments, options);
                },
                beforeBulkDestroy: async (options) => {
                    if (options?.individualHooks) return;
                    const users = await User.findAll({
                        where: options.where,
                        attributes: ["id"],
                        raw: true,
                        transaction: options.transaction,
                    });
                    const userIds = users.map((u) => u.id);
                    options._pendingProblemReportAttachments = userIds.length > 0
                        ? await collectProblemReportAttachments(userIds, options.transaction)
                        : [];
                },
                afterBulkDestroy: async (options) => {
                    if (options?.individualHooks) return;
                    const attachments = options?._pendingProblemReportAttachments;
                    if (options) delete options._pendingProblemReportAttachments;
                    await scheduleProblemReportAttachmentCleanup(attachments, options);
                },
            },
            indexes: [
                {
                unique: true,
                using: 'BTREE',
                fields: ["id"]
                }
            ]
        }
    );

    // To debug the cache, pass additional parameter: {debug: true}
    User.cache = new SequelizeSimpleCache({user: {limit: 50, ttl: false}});
    return User.cache.init(User);
};
