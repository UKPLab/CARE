const TranslatableError = require("../../utils/TranslatableError");
const Socket = require("../Socket.js");
const {v4: uuidv4} = require("uuid");
const {inject} = require("../../utils/helper/generic");
const _ = require("lodash");
const {Op} = require("sequelize");
const { genPwdHash, genSalt } = require("../auth/utils.js");
const {hiddenColumns} = require("../../utils/helper/sensitiveColumns.js");

const MONITOR_USERS_ROOM = "room:monitor:users";
const ADMIN_ROLE_NAME = "admin";

/**
 * Handle user through websocket
 *
 * @author Dennis Zyska, Nils Dycke, Linyin Huang
 * @type {UserSocket}
 * @class UserSocket
 */
class UserSocket extends Socket {

    /**
     * Resolves a display name from cache or DB.
     * @param {number} userId
     * @returns {Promise<string>}
     */
    async resolveUserName(userId) {
        if (userId in this.server.cache["userName"]) {
            return this.server.cache["userName"][userId];
        }
        const userName = await this.models["user"].getUserName(userId);
        this.server.cache["userName"][userId] = userName;
        return userName;
    }

    /**
     * Adds the username as creator_name of a database entry with column creator
     *
     * Accepts data as a list of objects or a single object
     * Note: Always returns a list of objects
     *
     * @param {object|object[]} data The data to update
     * @param {string} key The key of the user ID field
     * @param {string} targetName The name of the target field
     * @returns {Promise<Awaited<*&{creator_name: string|*|undefined}>[]>} A promise that resolves with an array of the input objects, each changed with a new field containing the creator's username.
     */
    async updateCreatorName(data, key = "userId", targetName = "creator_name") {
        return await inject(data, async (userId) => {
            return await this.resolveUserName(userId);
        }, targetName, key);
    }

    /**
     * Filters a user object to include only a predefined set of essential fields.
     * This is useful for sending minimal, non-sensitive user information to clients.
     * 
     * @param {object} user The user object
     * @return {Object} A new object containing only the allowed fields (e.g., 'id', 'userName') from the original user object.
     */
    minimalFields(user) {
        let include = ["id", "userName"];
        const entries = Object.entries(user);
        const filtered = entries.filter(([k, v]) => include.indexOf(k) !== -1);
        return Object.fromEntries(filtered);
    }

    /**
     * Adds a new user to the database.
     * This operation is restricted to users with administrator privileges.
     * 
     * @socketEvent userCreate
     * @param data An object containing the properties for the new user record
     * @param options Configuration for the database operation.
     * @returns {Promise<*>}A promise that resolves with the newly created user object from the database.
     * @throws {Error} Throws an error if the requesting user is not an administrator.
     */
    async createUser(data, options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.userRightsArgumentMismatch");
        }
        const user = await this.models["user"].add(data, {transaction: options.transaction});
        // TODO: update frontend user data, don't overwrite it was is currently done (see also refreshState in store/utils.js)
        //this.socket.emit("userData", {success: true, users: [user]});
        return user;
    }

    /**
     * Retrieves detailed information for a user.
     * Restricted to admins.
     *
     * @socketEvent userGetDetails
     * @param {number} data - The ID of the user to load
     * @param {Object} options 
     * @returns {Promise<Object>}
     * @throws {Error}
     */
    async getUserDetails(data, options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.userRightsArgumentMismatch");
        }
        const userId = Number(data);
        if (!Number.isInteger(userId) || userId <= 0) {
            throw new TranslatableError("errors.users.userNotFound");
        }
        return await this.models["user"].getUserDetails(userId);
    }

    /**
     * The user ids behind a user BackendTable selection (select-all included), for a dialog that
     * saves its picks itself (e.g. sharing an assignment with users). Read only: the ids are
     * resolved through the caller's user read scope, so only users it may list come back.
     *
     * @socketEvent userSelectionIds
     * @param {Object} data
     * @param {Object} data.selection { allMatching, excludeIds, ids, filter, query, scope }
     * @returns {Promise<number[]>}
     * @throws {TranslatableError} when no selection is sent
     */
    async getUserSelectionIds(data) {
        if (!data?.selection || typeof data.selection !== "object") {
            throw new TranslatableError("errors.users.userNotFound");
        }
        return await this.resolveUserSelectionIds({selection: data.selection});
    }

    /**
     * The users for the CSV download of the Users dashboard: the same rows and columns the
     * dashboard used to receive in its Vuex user table (sendTable), so the download is unchanged
     * now that the table is paged on the server. The user read rights decide (an admin gets
     * everyone); roles come as role ids, like before.
     *
     * @socketEvent userExport
     * @returns {Promise<Object[]>}
     * @throws {TranslatableError} when the viewer may not read the user table
     */
    async exportUsers() {
        const {filter, attributes, accessAllowed} = await this.getReadFilter(
            this.userId, {deleted: false}, {exclude: hiddenColumns()}, "user", this.rolesUpdatedAt
        );
        if (!accessAllowed) {
            throw new TranslatableError("errors.permission.noPermissionToAccesData");
        }
        return await this.models["user"].getAll({where: filter, attributes});
    }

    /**
     * Updates a user's profile and roles.
     * Restricted to adminis.
     *
     * @socketEvent userUpdateDetails
     * @param {Object} data - The input data from the frontend
     * @param {number} data.userId - The ID of the user to update
     * @param {Object} data.userData - firstName, lastName, email, roles
     * @param {Object} options 
     * @param {Object} options.transaction 
     * @returns {Promise<void>}
     * @throws {Error}
     */
    async updateUserDetails(data, options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.userRightsArgumentMismatch");
        }
        return await this.models["user"].updateUserDetails(data, options);
    }

    /**
     * Get users by their role.status === "duplicate"
     * 
     * @param {string} role The role of the users to fetch. Possible values: "student", "mentor", "all"
     * @returns {Promise<Object[] | void>} A promise that resolves with an array of user objects if successful, or with no value if the user lacks permission or an error occurs.
     */
    async getUsers(role) {
        try {
            const rightToFetch = `backend.socket.user.getUsers.${role}`;
            if (!(await this.hasAccess(rightToFetch))) {
                const key = "errors.users.noRightToLoadUsersByRole";
                this.logger.error(key);
                throw new TranslatableError(key);
            }
            return role === "all" ? await this.models["user"].getAll() : await this.models["user"].getUsersByRole(role);
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }

    /**
     * Retrieves a list of users from a Moodle course via an RPC call.
     * The returned user data is then augmented with an external ID and checked for local existence in the database.
     * The external moodle API is called here through Moodle RPC
     * 
     * @socketEvent userMoodleUserGetAll
     * @param {Object} options The data object containing the course ID, Moodle URL and the API token.
     * @param {number} options.courseID The ID of the course to fetch users from.
     * @param {string} options.options.apiKey The API token for the Moodle instance
     * @param {string} options.options.apiUrl The URL of the Moodle instance.
     * @returns {Promise<*>} The response from the RPC service
     */
    async getUsersFromCourse(options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.adminAccessRequired");
        }

        let userTable = await this.server.rpcs["MoodleRPC"].getUsersFromCourse(
            {
                options: {
                    courseID: Number(options.courseID),
                    apiKey: options.apiKey,
                    apiUrl: options.apiUrl,
                }
            }
        );
        userTable = await inject(userTable, (user) => user.id, "extId");
        userTable = await this.checkUsersExists(userTable);

        return userTable;
    }

    /**
     * Check a list of users if they already exist in the database by email
     * 
     * @socketEvent userCheckExistsByMail
     * @param data The data object containing the users to check at least email key is required
     * @param options The options object
     * @returns {Promise<Awaited<_.LoDashFp.T|*>[]>} An array of objects containing the status of the users
     */
    async checkUsersExists(data, options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.adminAccessRequired");
        }
        const emails = data.map((user) => user.email);
        const existingEmails = await this.models["user"].filterExistingEmails(emails);
        const duplicateEmails = existingEmails.map((item) => item.email);
        return await inject(data, (email) => duplicateEmails.includes(email), "exists", "email");
    }

    /**
     * Uploads login data to a Moodle assignment as feedback comments through Moodle RPC.
     * 
     * @socketEvent userPublishMoodle
     * @param {Object} data The data required for uploading login data.
     * @param {Object} data.options The options object containing the API key and URL of the Moodle instance.
     * @param {number} data.options.courseID The ID of the course to fetch users from.
     * @param {number} data.options.assignmentID The ID of the Moodle assignment.
     * @param {string} data.options.apiKey The API token for the Moodle instance
     * @param {string} data.options.apiUrl The URL of the Moodle instance.
     * @param {Array<Object>} data.users An array of objects containing the uploaded users.
     * @returns {Promise<Object>} A promise that resolves when the passwords have been uploaded.
     */
    async userPublishMoodle(data) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.adminAccessRequired");
        }
        const feedback = data['users'].map((user) => ({
            extId: user.extId,
            text: "Username: " + user.userName + "\nPassword: " + user.password,
        }));

        return await this.server.rpcs["MoodleRPC"].publishAssignmentTextFeedback({
            options: data.options,
            feedback: feedback,
        });
    }

    /**
     * Load roles that the bulk import flow may assign from client-provided mappings.
     * Admin is intentionally excluded because the import UI also hides it.
     *
     * @returns {Promise<Set<string>>}
     */
    async getAllowedBulkCreateRoleNames() {
        const roles = await this.models["user_role"].findAll({
            where: {
                deleted: false,
                name: {[Op.ne]: ADMIN_ROLE_NAME},
            },
            attributes: ["name"],
            raw: true,
        });
        return new Set(roles.map((role) => role.name).filter(Boolean));
    }

    /**
     * Keep only client role mappings whose target CARE role is allowed for bulk import.
     *
     * @param {Object<string, string>} roleMap Raw client-provided external-role to CARE-role map
     * @param {Set<string>} allowedRoleNames Backend-authoritative assignable role names
     * @returns {Object<string, string>}
     */
    sanitizeBulkCreateRoleMap(roleMap, allowedRoleNames) {
        if (!roleMap || typeof roleMap !== "object" || Array.isArray(roleMap)) {
            return {};
        }

        return Object.fromEntries(
            Object.entries(roleMap)
                .map(([externalRole, careRole]) => [
                    externalRole,
                    typeof careRole === "string" ? careRole.trim() : "",
                ])
                .filter(([externalRole, careRole]) =>
                    externalRole && careRole && allowedRoleNames.has(careRole)
                )
        );
    }

    /**
     * Creates or updates a list of users in bulk.
     * Each user is processed in an isolated database transaction. Errors for individual users are caught,
     * logged, and added to an error array without halting the entire process. Progress is reported to the client.
     * 
     * @socketEvent userBulkCreate
     * @param {Object} data The data object containing the users and role map
     * @param {*} users Users to be created or updated
     * @param {Object} roleMap A role map that maps an external platform roles to CARE roles
     * @returns {Promise<{createdUsers: Array, errors: Array}>} An object containing the created users and errors
     */
    async bulkCreateUsers(data) {
        if (!(await this.isAdmin())) {
            throw new Error("User rights and argument mismatch");
        }

        const users = data["users"];
        const roleMap = this.sanitizeBulkCreateRoleMap(
            data["roleMap"],
            await this.getAllowedBulkCreateRoleNames()
        );

        const createdUsers = [];
        const errors = [];
        for (const user of users) {
            // Create transaction for every user, so each creation process could be isolated
            const transaction = await this.server.db.sequelize.transaction();

            try {
                let createdUser;
                if (!user.exists) {
                    createdUser = await this.models["user"].add(user, {
                        transaction, context: {
                            userRoles: user.roles, roleMap,
                        },
                    })

                } else {
                    const currentUserId = await this.models["user"].getUserIdByEmail(user.email);
                    if (currentUserId) {
                        createdUser = await this.models["user"].updateById(currentUserId, {
                            firstName: user.firstName, lastName: user.lastName, extId: user.extId, emailVerified: true,
                        }, {
                            transaction, context: {
                                userRoles: user.roles, roleMap,
                            }
                        });
                    } else {
                        errors.push({
                            email: user.email,
                            message: "errors.users.userWithMailNotFound",
                            params: {email: user.email},
                        });
                    }
                }

                if (!createdUser) {
                    await transaction.rollback();
                } else {
                    await transaction.commit();
                    createdUsers.push({...createdUser, roles: user.roles, exists: user.exists});
                }

            } catch (error) {
                try {
                    if (error.name === "SequelizeUniqueConstraintError" && error.errors[0].path === "email") {
                        errors.push({
                            extId: user.extId,
                            message: "errors.users.duplicateEmail",
                        });
                    } else {
                        errors.push({
                            extId: user.extId,
                            message: "errors.users.bulkCreateValidationFailed",
                            params: {message: error.errors[0].message},
                        });
                    }
                } catch (e) {
                    errors.push({
                        extId: user.extId,
                        message: "errors.users.bulkCreateValidationFailed",
                        params: {message: e.message},
                    });
                }
                this.logger.error("Failed to bulk create user: " + user.email);
                await transaction.rollback();
            }

            // update frontend progress
            this.socket.emit("progressUpdate", {
                id: data["progressId"], current: users.indexOf(user) + 1, total: users.length,
            });
        }

        // Push created/updated users to subscribed clients once at the end
        // so the Users table updates without a full page reload.
        const userIds = createdUsers.map((u) => u.id).filter(Boolean);
        if (userIds.length > 0) {
            try {
                const freshUsers = await this.models["user"].getAll({
                    where: {id: {[Op.in]: userIds}, deleted: false},
                });
                await this.broadcastTable("user", freshUsers);
            } catch (e) {
                this.logger.error("Failed to broadcast bulk-created users: " + e.message);
            }
        }

        return {createdUsers, errors};
    }

    /**
     * Update user's consent data
     * It first verifies the user exists before proceeding with the update.
     * 
     * @socketEvent userConsentUpdate
     * @param {Object} data The consent data object
     * @param {boolean} data.acceptTerms Indicates whether the user has consented to the terms of service
     * @param {boolean} data.acceptStats Indicates whether the user has agreed to tracking
     * @param {boolean} data.acceptDataSharing Indicates whether the user has agreed to donate their annotation data
     * @param {string} data.acceptedAt Time when the user made the consent
     * @param {Object} options Sequelize transaction options
     * @param {Object} options.transaction A Sequelize DB transaction object.
     * @returns {Promise<Object>} A promise that resolves with the updated user object, excluding sensitive and timestamp fields.
     * @throws {Error} Throws an error if the current user cannot be found in the database.
     */
    async updateUserConsent(data, options) {
        const user = await this.models['user'].getById(this.userId);
        if (!user) {
            throw new TranslatableError("errors.users.failedToUpdateUser");
        }

        const consent = {
            acceptStats: data.acceptStats,
            acceptDataSharing: data.acceptDataSharing,
            acceptTerms: data.acceptTerms,
            acceptedAt: (user.acceptedAt === null) ? new Date() : user.acceptedAt,
        };
        const updatedUser = await this.models["user"].updateById(user.id, consent, {transaction: options.transaction});

        // Each connection loads its own copy of the session (with the login-time user) once at connect,
        // and every socket reads it as this.user (e.g. StatisticSocket checks acceptStats).
        // Refresh the copy on all of this user's live connections so consent applies everywhere without re-login.
        options.transaction.afterCommit(() => {
            const storedSessionIds = new Set();
            for (const [socketId, sockets] of Object.entries(this.server.availSockets)) {
                try {
                    // availSockets can keep entries of disconnected sockets, so also require a live socket
                    if (sockets["UserSocket"]?.userId !== this.userId || !this.io.sockets.sockets.get(socketId)) {
                        continue;
                    }
                    const request = sockets["UserSocket"].socket.request;
                    Object.assign(request.session.passport.user, consent);

                    // Don't save the socket's copy: it can be older than the stored session (e.g. totpSetupPending
                    // written over HTTP after connect). Merge into the stored session once per session id instead.
                    const sid = request.session.id;
                    if (!storedSessionIds.has(sid)) {
                        storedSessionIds.add(sid);
                        request.sessionStore.get(sid, (err, stored) => {
                            if (err || !stored?.passport?.user) return;
                            Object.assign(stored.passport.user, consent);
                            request.sessionStore.set(sid, stored, (setErr) => {
                                if (setErr) this.logger.warn("Failed to store consent in session: " + setErr);
                            });
                        });
                    }

                    if (socketId !== this.socket.id) {
                        // Updates the frontend store, which starts/stops the behavior logger in that tab
                        sockets["AppSocket"]?.sendUser();
                    }
                } catch (e) {
                    // The consent is already committed; don't turn a failed refresh into an error response
                    this.logger.warn("Failed to refresh consent on socket " + socketId + ": " + e);
                }
            }
        });

        return _.omit(updatedUser,
            ['passwordHash', 'salt', 'initialPassword', 'createdAt', 'updatedAt', 'deletedAt', 'deleted']);
    }

    /**
     * Reset user's password
     * A user can only reset their own password unless they are an administrator.
     * 
     * @socketEvent userResetPwd
     * @param {Object} data The input data from the frontend
     * @param {number} data.userId The ID of the user
     * @param {string} data.password The new password
     * @param {Object} options Additional configuration parameter
     * @param {Object} options.transaction Sequelize DB transaction options
     * @returns {Promise<void>} A promise that resolves (with no value) once the password has been successfully reset.
     * @throws {Error} If the user is not an admin or the user tries to reset other's password
     */
    async resetUserPwd(data, options) {
        const {userId, password, oldPassword} = data;
        if (!(await this.isAdmin()) || this.userId === userId) {
            if (userId !== this.userId) {
                throw new TranslatableError("errors.users.userRightsArgumentMismatch");
            }
            const user = await this.models["user"].findOne({where:{
                id: userId
            }});
            const hashedOldPassword = await genPwdHash(oldPassword, user.salt);
            const iscorrectPassword = user.passwordHash === hashedOldPassword;
            if(!iscorrectPassword){
                throw new TranslatableError("errors.users.incorrectPassword")
            }
        } 
        await this.models["user"].resetUserPwd(userId, password);
    }

    /**
     * Get users by their role
     * 
     * @socketEvent userGetByRole
     * @param {Object} data The input data from the frontend
     * @param {string} data.role The role of the user
     * @param {Object} options Additional configuration parameter
     * @param {Object} options.transaction Sequelize DB transaction options
     * @returns {Promise<void>} A promise that resolves (with no value) once the data or an error message has been emitted.
     * @throws {Error} If the user does not have right 
     */
    async getUsersByRole(data, options) {
        const users = await this.getUsers(data.role);
        this.socket.emit("userByRole", {
            success: true, users,
        });
        // Keep table/user store in sync so Submissions (and other components using table/user) see the same list
        await this.emit("userRefresh", users, true);
        return users;
    }

    /***
     * Emits rights associated with a user
     * 
     * @socketEvent userGetRight
     * @param {Object} data The data object containing the user identifier.
     * @param {number} data.userId the user ID
     * @param {Object} options Sequelize transaction options.
     * @returns {Promise<void>} A promise that resolves (with no value) once the user rights or an error message have been emitted.
     */
    async getUserRights(data, options) {
        if (!(await this.checkUserAccess(data.userId))) {
            throw new TranslatableError("errors.users.userRightsArgumentMismatch");
        }
        const userRight = await this.models["user"].getUserRights(data.userId);
        this.socket.emit("userRight", {
            success: true, userRight,
        });
        return userRight;
    }

    async getRoleRights(data, options) {
        if(!(await this.isAdmin())){
            throw new TranslatableError("errors.users.noPermissionGetRoleRights");
        }
        const rights = await this.models["role_right_matching"].findAll({
                            where: {userRoleId: data.roleId, deleted: false},
                            raw: true,
                        });

        return rights;
    }
    async getAllRights(data, options) {
        if(!(await this.isAdmin())){
            throw new TranslatableError("errors.users.noPermissionGetAllRights");
        }
        const rights = await this.models["user_right"].findAll({
                            where: {deleted: false},
                            raw: true,
                        });

        return rights;
    }
    /**
     * Change a role's rights and refresh its members' open sessions after commit.
     * @param {Object} data
     * @param {number} data.roleId Role to update
     * @param {string[]} [data.newRights] Right names to grant
     * @param {string[]} [data.deletedRights] Right names to revoke
     * @param {Object} options
     * @param {Object} options.transaction Transaction for the role and member updates
     * @returns {Promise<{newRights: string[], deletedRights: string[]}>} Requested changes
     */
    async assignRoleRights(data, options) {
        if(!(await this.isAdmin())){
            throw new TranslatableError("errors.users.noPermissionAssignRoleRights");
        }
        const roleId = data.roleId;
        const newRights = data.newRights || []; // array of right names to add
        const deletedRights = data.deletedRights || []; // array of right names to remove
        
        // Permanently delete removed rights
        if (deletedRights.length > 0) {
            await this.models["role_right_matching"].deleteRoleRights(
                roleId,
                deletedRights,
                { transaction: options.transaction }
            );
        }
        // Add new rights
        if (newRights.length > 0) {
            const newRoleRights = newRights.map((rightName) => ({
                userRoleId: roleId,
                userRightName: rightName,
                createdAt: new Date(),
                updatedAt: new Date(),
                deleted: false,
            }));
            await this.models["role_right_matching"].bulkCreate(newRoleRights, {
                transaction: options.transaction,
            });
        }
               
        if (newRights.length || deletedRights.length) {
            const {transaction} = options;
            const members = await this.models.user_role_matching.findAll({
                attributes: ["userId"],
                where: {userRoleId: roleId, deleted: false},
                raw: true,
                transaction,
            });
            const userIds = new Set(members.map(member => member.userId));
            if (userIds.size) {
                await this.models.user.touchRolesUpdatedAt([...userIds], {transaction});
                transaction.afterCommit(async () => {
                    const refreshes = [];
                    for (const socketId of this.io.sockets.sockets.keys()) {
                        const app = this.server.availSockets[socketId]?.AppSocket;
                        if (app && userIds.has(app.userId)) {
                            refreshes.push(app.sendUser());
                        }
                    }
                    await Promise.all(refreshes);
                });
            }
        }
        return { newRights, deletedRights };
    }


    // Active-user monitoring 

    

    /**
     * Broadcasts a fresh stats snapshot to all admins currently subscribed to the monitor room.
     * @param {string|null} excludeSocketId exclude this socket from the stats, because it reaches this function before the socket is removed
     */
    async broadcastStats(excludeSocketId = null) {
        try {
            const stats = await this.buildStats(excludeSocketId);
            this.io.to(MONITOR_USERS_ROOM).emit("monitorStatsUpdate", {success: true, data: stats});
        } catch (error) {
            this.logger.error("Error broadcasting monitor stats: " + error);
        }
    }

    /**
     * Admin subscribes to the monitor room and receives the current snapshot immediately.
     * @socketEvent userMonitorSubscribe
     * @param {Object} data The data object containing the user identifier.
     * @param {Object} options Additional configuration parameters.
     */
    async subscribeToUserMonitor(data, options) {
        if (!(await this.isAdmin())) throw new TranslatableError("errors.users.adminAccessRequired");
        this.socket.join(MONITOR_USERS_ROOM);
        return await this.buildStats();
    }

    /**
     * Admin unsubscribes from the monitor room.
     * @param {Object} data The data object containing the user identifier.
     * @param {Object} options Additional configuration parameters.
     * @socketEvent userMonitorUnsubscribe
     */
    async unsubscribeFromUserMonitor(data, options) {
        if (!(await this.isAdmin())) throw new TranslatableError("errors.users.adminAccessRequired");
        this.socket.leave(MONITOR_USERS_ROOM);
    }


    init() {
        
        // broadcast user monitor stats on connection
        this.broadcastStats();
        this.createSocket("userGetByRole", this.getUsersByRole, {}, false);
        this.createSocket("userGetRight", this.getUserRights, {}, false);
        this.createSocket("userUpdateDetails", this.updateUserDetails, {}, true);
        this.createSocket("userResetPwd", this.resetUserPwd, {}, false);
        this.createSocket("userGetDetails", this.getUserDetails, {}, false);
        this.createSocket("userExport", this.exportUsers, {}, false);
        this.createSocket("userSelectionIds", this.getUserSelectionIds, {}, false);
        this.createSocket("userConsentUpdate", this.updateUserConsent, {}, true);
        this.createSocket("userBulkCreate", this.bulkCreateUsers, {}, false);
        this.createSocket("userMoodleUserGetAll", this.getUsersFromCourse, {}, false);
        this.createSocket("userCheckExistsByMail", this.checkUsersExists, {}, false);
        this.createSocket("userCreate", this.createUser, {}, true);
        this.createSocket("userPublishMoodle", this.userPublishMoodle, {}, false);
        this.createSocket("userGetRoleBasedRights", this.getRoleRights, {}, false);
        this.createSocket("userGetAllRights", this.getAllRights, {}, false);
        this.createSocket("userAssignRoleRights", this.assignRoleRights, {}, true);
        this.createSocket("userMonitorSubscribe", this.subscribeToUserMonitor, {}, false);
        this.createSocket("userMonitorUnsubscribe", this.unsubscribeFromUserMonitor, {}, false);
    }
};

module.exports = UserSocket;
