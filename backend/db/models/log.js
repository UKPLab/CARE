'use strict';
const MetaModel = require("../MetaModel.js");
const {literal} = require("sequelize");
const TranslatableError = require("../../utils/TranslatableError");
const {includesCondition} = require("../../utils/helper/queryTableSearch.js");

const LEVELS = ["error", "warn", "info", "debug"];

/**
 * User column of the Logs dashboard, as `creator_name` (UserSocket.updateCreatorName):
 * the user name, "System" when there is no (live) user.
 */
const CREATOR_NAME_SQL = 'COALESCE((SELECT "creator"."userName" FROM "user" AS "creator"'
    + ' WHERE "creator"."id" = "log"."userId" AND "creator"."deleted" = false), \'System\')';

module.exports = (sequelize, DataTypes) => {
    /**
     * Server log entries. An auto table only so the Logs dashboard can page it with queryTable;
     * only admins may read it, and nobody may write it through the client API.
     */
    class Log extends MetaModel {
        static autoTable = true;

        /**
         * Read access for everyone who is not an admin (admins bypass this filter): no rows.
         * Without it the default rule would show a user the log rows with their own userId.
         * @returns {{owned: null, shared: null}}
         */
        static getUserFilter() {
            return {owned: null, shared: null};
        }

        /**
         * Logs are written by the server logger only. appDataUpdate always sets
         * context.currentUserId; Log.createLog does not.
         * @param {Object} [options]
         */
        static rejectClientWrite(options = {}) {
            const currentUserId = Number(options?.context?.currentUserId);
            if (Number.isInteger(currentUserId) && currentUserId > 0) {
                throw new TranslatableError("errors.permission.noPermissionToAccesData");
            }
        }

        /**
         * User name attached to queryTable rows.
         * @returns {Promise<Array<Object>>}
         */
        static async getQueryTableInjects() {
            return [{type: "sql", table: "log", on: "id", fields: {creator_name: CREATOR_NAME_SQL}}];
        }

        /**
         * ORDER BY for the user name, which is not a log column.
         * @returns {Promise<Object<string, {sql: string}>>}
         */
        static async getQueryTableSortColumns() {
            return {creator_name: {sql: CREATOR_NAME_SQL}};
        }

        /**
         * Free-text keys of the Logs dashboard.
         * @returns {string[]}
         */
        static getQueryTableSearchColumns() {
            return ["level", "service", "message", "creator_name"];
        }

        /**
         * Free text on the user name.
         * @param {string} needle already lowercased and length-capped
         * @param {Object} [ctx]
         * @param {function(string): boolean} [ctx.canSearch]
         * @returns {Array<Object>}
         */
        static getQueryTableSearchConditions(needle, ctx = {}) {
            if (typeof ctx.canSearch === "function" && !ctx.canSearch("creator_name")) {
                return [];
            }
            return [includesCondition(literal(CREATOR_NAME_SQL), needle)];
        }

        /**
         * Keys the Logs search bar may filter on.
         * @returns {Promise<Object>}
         */
        static async getQueryTableFilterColumns() {
            return {
                level: {type: "enum", values: LEVELS},
                timestamp: {type: "date"},
                service: {type: "text"},
                creator_name: {type: "text", sql: CREATOR_NAME_SQL},
            };
        }

        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            Log.belongsTo(models["user"], {
                foreignKey: "userId",
                as: "user",
            });
        }

        /**
         * Get all logs with pagination
         * @param {object} data Data with limit and optional page, order and where
         * @returns {Promise<{rows: Log[]; count: number}>} Logs
         */
        static async getLogs(data) {
            return await Log.findAndCountAll({
                where: ("filter" in data && data.filter) ? data.filter : {},
                order: ('order' in data && Array.isArray(data.order))
                    ? data.order.filter(o => o[0] in this.getAttributes())
                    : [['timestamp', 'DESC']],
                limit: Number.isFinite(Number(data.limit)) ? Number(data.limit) : 10,
                offset: (Number.isFinite(Number(data.page)) && Number.isFinite(Number(data.limit)))
                    ? Number(data.page) * Number(data.limit)
                    : 0,
                raw: true
            });
        }

        /**
         * Add a log to the database
         * @param info Log info object with level, message and meta data
         * @return {Promise<object>} Log object
         */
        static async createLog(info) {
            const {level, message, ...meta} = info;

            try {
                return await this.create({
                    level: level,
                    message: message,
                    service: meta.service,
                    userId: meta.userId !== undefined ? meta.userId : null,
                    timestamp: new Date(),
                });
            } catch (e) {
                console.log("Can't put log into the database: " + e);
                console.log("Log: ", info);
            }
        }

    }

    Log.init({
        level: DataTypes.STRING,
        message: DataTypes.STRING,
        service: DataTypes.STRING,
        userId: DataTypes.INTEGER,
        timestamp: DataTypes.DATE,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE
    }, {
        sequelize,
        modelName: 'log',
        tableName: 'log',
        hooks: {
            beforeCreate: (_row, options) => {
                Log.rejectClientWrite(options);
            },
            beforeUpdate: (_row, options) => {
                Log.rejectClientWrite(options);
            },
        },
    });
    return Log;
};