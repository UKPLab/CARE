'use strict';
const MetaModel = require("../MetaModel.js");
const {literal, Op} = require("sequelize");
const TranslatableError = require("../../utils/TranslatableError");
const {includesCondition} = require("../../utils/helper/queryTableSearch.js");
const {statsTimeline, rankGroups, groupLeader, userNameSql} = require("../../utils/helper/queryTableStats.js");

const LEVELS = ["error", "warn", "info", "debug"];

/** Services listed one by one; the rest are summed into one "other" row. */
const STATS_TOP_SERVICES = 8;

/**
 * User column of the Logs dashboard, as `creator_name` (UserSocket.updateCreatorName):
 * the user name, "System" when there is no (live) user.
 */
const CREATOR_NAME_SQL = userNameSql("log", "'System'");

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
         * Aggregates for the Logs dashboard over the rows the table shows: error / warning counts,
         * a time series, errors by service. `where` is the table's row scope (ACL + search chips +
         * free text, Socket#resolveQueryTableScope), so the statistics follow every chip.
         * Only error and warn rows are charted; totals cover every level.
         *
         * @param {Object} params
         * @param {Object} params.where WHERE of the table query
         * @param {Object|null} [params.previousWhere] same query for the previous period, or null
         * @param {Date|null} [params.from] start of the window; null = first matching row
         * @param {Date|null} [params.to] end of the window (exclusive); null = now
         * @param {string} [params.timeZone] IANA zone of the viewer, for hour and day buckets
         * @param {Date} [now]
         * @returns {Promise<Object>} {bucket, timeZone, from, to, series (statsTimeline), totals per
         *   level and `all`, previous, groups (services: {group, error, warn}, rankGroups), top}
         */
        static async getStats({where, previousWhere = null, from = null, to = null, timeZone} = {}, now = new Date()) {
            // Rows are written all the time; never answer from a model cache.
            const model = typeof Log.noCache === "function" ? Log.noCache() : Log;
            const levelCounts = async (scope) => {
                const rows = await model.findAll({
                    where: scope,
                    attributes: ["level", [literal("COUNT(*)::int"), "count"]],
                    group: ["level"],
                    raw: true,
                });
                return Object.fromEntries(LEVELS.map((level) => [
                    level,
                    Number(rows.find((row) => row.level === level)?.count) || 0,
                ]));
            };
            const charted = {[Op.and]: [where, {level: {[Op.in]: ["error", "warn"]}}]};
            const counts = {error: `"log"."level" = 'error'`, warn: `"log"."level" = 'warn'`};
            const countSql = (key) => literal(`COUNT(*) FILTER (WHERE ${counts[key]})::int`);

            const [totals, previous, timeline, serviceRows] = await Promise.all([
                levelCounts(where),
                previousWhere ? levelCounts(previousWhere) : null,
                // Window of the chart: the time chip, else every matching row up to now.
                statsTimeline({model, where, chartWhere: charted, timeColumn: "timestamp", counts, from, to, timeZone, now}),
                model.findAll({
                    where: charted,
                    attributes: [
                        [literal('NULLIF("log"."service", \'\')'), "group"],
                        [countSql("error"), "error"],
                        [countSql("warn"), "warn"],
                    ],
                    group: [literal('NULLIF("log"."service", \'\')')],
                    raw: true,
                }),
            ]);

            const services = serviceRows.map((row) => ({
                group: row.group,
                error: Number(row.error) || 0,
                warn: Number(row.warn) || 0,
            }));

            return {
                ...timeline,
                totals: {...totals, all: LEVELS.reduce((sum, level) => sum + totals[level], 0)},
                previous: previous ? {error: previous.error, warn: previous.warn} : null,
                groups: rankGroups(services, {
                    keys: ["error", "warn"],
                    compare: (left, right) => right.error - left.error || right.warn - left.warn,
                    limit: STATS_TOP_SERVICES,
                }),
                // Leaders over every service, not only the listed ones: the service with the most
                // warnings can sit in "other" when the list is ordered by errors.
                top: {error: groupLeader(services, "error"), warn: groupLeader(services, "warn")},
            };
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
                // Exact instants; `..` [from, to) is one chip for a chart point or a period.
                timestamp: {type: "datetime", operators: ["..", ">=", ">", "<", "<="]},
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