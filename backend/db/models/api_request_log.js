'use strict';
const MetaModel = require('../MetaModel.js');
const {literal} = require('sequelize');
const TranslatableError = require('../../utils/TranslatableError');
const {includesCondition} = require('../../utils/helper/queryTableSearch.js');
const {statsTimeline, rankGroups, groupLeader, userNameSql} = require('../../utils/helper/queryTableStats.js');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];

/** Outcome of a request by its status: the `outcome` chip and the statistics series. */
const OUTCOMES = ['success', 'clientError', 'serverError'];
const OUTCOME_SQL = {
    success: '"api_request_log"."status" < 400',
    clientError: '"api_request_log"."status" >= 400 AND "api_request_log"."status" < 500',
    serverError: '"api_request_log"."status" >= 500',
};
const OUTCOME_CASE_SQL = `(CASE WHEN ${OUTCOME_SQL.serverError} THEN 'serverError'`
    + ` WHEN "api_request_log"."status" >= 400 THEN 'clientError' ELSE 'success' END)`;

/** Routes listed one by one in the statistics; the rest are summed into one "other" row. */
const STATS_TOP_ROUTES = 8;

/** User column of the API logs table, as `creator_name` like the Logs table; no fallback. */
const CREATOR_NAME_SQL = userNameSql('api_request_log');

module.exports = (sequelize, DataTypes) => {
    /**
     * REST API activity: one row per answered request made with a known API key. Written in batches
     * by middleware/restRequestLog.js (no transaction, so nothing is broadcast, like `log`) and
     * read with queryTable by the API logs dashboard. Append-only; like the other logs, rows are
     * kept (also of deleted users and keys) and have the usual soft-delete columns, so a
     * `deleted` row is hidden from the table and its statistics.
     */
    class ApiRequestLog extends MetaModel {
        static autoTable = true;

        /**
         * Read access for everyone who is not an admin (admins bypass this filter): their own
         * requests only. Nothing is shared.
         * @param {number} userId
         * @returns {{owned: Object, shared: null}}
         */
        static getUserFilter(userId) {
            return {owned: {userId}, shared: null};
        }

        /**
         * Rows are written by the REST middleware only. appDataUpdate always sets
         * context.currentUserId; the middleware does not.
         * @param {Object} [options]
         */
        static rejectClientWrite(options = {}) {
            const currentUserId = Number(options?.context?.currentUserId);
            if (Number.isInteger(currentUserId) && currentUserId > 0) {
                throw new TranslatableError('errors.permission.noPermissionToAccesData');
            }
        }

        /**
         * Aggregates for the API logs dashboard over the rows the table shows (same contract as
         * Log.getStats): requests by outcome (success < 400, client error 4xx, server error 5xx),
         * the average duration, a time series, and requests by route with the slowest route.
         *
         * @param {Object} params
         * @param {Object} params.where WHERE of the table query (Socket#resolveQueryTableScope)
         * @param {Object|null} [params.previousWhere] same query for the previous period, or null
         * @param {Date|null} [params.from] start of the window; null = first matching row
         * @param {Date|null} [params.to] end of the window (exclusive); null = now
         * @param {string} [params.timeZone] IANA zone of the viewer, for hour and day buckets
         * @param {Date} [now]
         * @returns {Promise<Object>} {bucket, timeZone, from, to, series, totals: {all, success,
         *   clientError, serverError, avgDurationMs}, previous, groups (routes), top: {all,
         *   clientError, serverError, slowest}}
         */
        static async getStats({where, previousWhere = null, from = null, to = null, timeZone} = {}, now = new Date()) {
            // Rows are written all the time; never answer from a model cache.
            const model = typeof ApiRequestLog.noCache === 'function' ? ApiRequestLog.noCache() : ApiRequestLog;
            const countAttributes = [
                [literal('COUNT(*)::int'), 'all'],
                ...OUTCOMES.map((key) => [literal(`COUNT(*) FILTER (WHERE ${OUTCOME_SQL[key]})::int`), key]),
                [literal('COALESCE(ROUND(AVG("api_request_log"."durationMs")), 0)::int'), 'avgDurationMs'],
            ];
            const numbers = (row) => Object.fromEntries(
                ['all', ...OUTCOMES, 'avgDurationMs'].map((key) => [key, Number(row?.[key]) || 0])
            );
            const totalsOf = async (scope) => numbers(await model.findOne({where: scope, attributes: countAttributes, raw: true}));

            const [totals, previous, timeline, routeRows] = await Promise.all([
                totalsOf(where),
                previousWhere ? totalsOf(previousWhere) : null,
                statsTimeline({model, where, timeColumn: 'createdAt', counts: OUTCOME_SQL, from, to, timeZone, now}),
                model.findAll({
                    where,
                    attributes: [['route', 'group'], ...countAttributes],
                    group: ['route'],
                    raw: true,
                }),
            ]);

            const routes = routeRows.map((row) => ({group: row.group, ...numbers(row)}));
            const slowest = groupLeader(
                routes.map((row) => ({group: row.group, count: row.avgDurationMs})),
                'count'
            );

            return {
                ...timeline,
                totals,
                previous: previous ? {all: previous.all, clientError: previous.clientError, serverError: previous.serverError} : null,
                groups: rankGroups(routes, {
                    keys: ['all', ...OUTCOMES],
                    compare: (left, right) => right.all - left.all || right.serverError - left.serverError,
                    limit: STATS_TOP_ROUTES,
                }),
                top: {
                    all: groupLeader(routes, 'all'),
                    clientError: groupLeader(routes, 'clientError'),
                    serverError: groupLeader(routes, 'serverError'),
                    slowest,
                },
            };
        }

        /**
         * User name attached to queryTable rows (the name only, never the email).
         * @returns {Promise<Array<Object>>}
         */
        static async getQueryTableInjects() {
            return [{type: 'sql', table: 'api_request_log', on: 'id', fields: {creator_name: CREATOR_NAME_SQL}}];
        }

        /**
         * ORDER BY for the user name, which is not a column.
         * @returns {Promise<Object<string, {sql: string}>>}
         */
        static async getQueryTableSortColumns() {
            return {creator_name: {sql: CREATOR_NAME_SQL}};
        }

        /**
         * Free-text keys of the API logs dashboard.
         * @returns {string[]}
         */
        static getQueryTableSearchColumns() {
            return ['method', 'route', 'errorKey', 'creator_name'];
        }

        /**
         * Free text on the user name.
         * @param {string} needle already lowercased and length-capped
         * @param {Object} [ctx]
         * @param {function(string): boolean} [ctx.canSearch]
         * @returns {Array<Object>}
         */
        static getQueryTableSearchConditions(needle, ctx = {}) {
            if (typeof ctx.canSearch === 'function' && !ctx.canSearch('creator_name')) {
                return [];
            }
            return [includesCondition(literal(CREATOR_NAME_SQL), needle)];
        }

        /**
         * Keys the API logs search bar may filter on.
         * @returns {Promise<Object>}
         */
        static async getQueryTableFilterColumns() {
            return {
                outcome: {type: 'enum', values: OUTCOMES, sql: OUTCOME_CASE_SQL},
                status: {type: 'numeric'},
                method: {type: 'enum', values: METHODS},
                route: {type: 'text'},
                // Exact instants; `..` [from, to) is one chip for a chart point or a period.
                createdAt: {type: 'datetime', operators: ['..', '>=', '>', '<', '<=']},
                creator_name: {type: 'text', sql: CREATOR_NAME_SQL},
                apiTokenId: {type: 'numeric'},
            };
        }

        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            ApiRequestLog.belongsTo(models['api_token'], {
                foreignKey: 'apiTokenId',
                as: 'apiToken',
            });
            ApiRequestLog.belongsTo(models['user'], {
                foreignKey: 'userId',
                as: 'user',
            });
        }
    }

    ApiRequestLog.init({
        id: {type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true},
        apiTokenId: {type: DataTypes.INTEGER, allowNull: true},
        userId: {type: DataTypes.INTEGER, allowNull: true},
        method: {type: DataTypes.STRING(7), allowNull: false},
        route: {type: DataTypes.STRING(255), allowNull: true},
        status: {type: DataTypes.SMALLINT, allowNull: false},
        durationMs: {type: DataTypes.INTEGER, allowNull: false},
        replayed: {type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false},
        errorKey: {type: DataTypes.STRING(128), allowNull: true},
        ip: {type: DataTypes.STRING(45), allowNull: true},
        deleted: {type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false},
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: 'api_request_log',
        tableName: 'api_request_log',
        updatedAt: false,
        hooks: {
            beforeCreate: (_row, options) => {
                ApiRequestLog.rejectClientWrite(options);
            },
            beforeUpdate: (_row, options) => {
                ApiRequestLog.rejectClientWrite(options);
            },
        },
    });

    return ApiRequestLog;
};
