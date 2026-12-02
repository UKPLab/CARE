'use strict';
const MetaModel = require("../MetaModel.js");
const {literal, Op, QueryTypes} = require("sequelize");
const TranslatableError = require("../../utils/TranslatableError");
const {includesCondition} = require("../../utils/helper/queryTableSearch.js");
const {parseInstant} = require("../../utils/helper/queryTableColumnFilters.js");

const LEVELS = ["error", "warn", "info", "debug"];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Chart point size for a statistics window: hours up to a week (and a bit), days up to three
 * months, weeks up to three years, months beyond.
 * @param {number} spanMs
 * @returns {"hour"|"day"|"week"|"month"}
 */
function statsBucket(spanMs) {
    if (spanMs <= 8 * DAY_MS) return "hour";
    if (spanMs <= 92 * DAY_MS) return "day";
    if (spanMs <= 3 * 365 * DAY_MS) return "week";
    return "month";
}

/** Services listed one by one; the rest are summed into one "other" row. */
const STATS_TOP_SERVICES = 8;

/**
 * IANA time zone for grouping by local hour and day, or UTC when the name is unknown.
 * @param {*} timeZone
 * @returns {string}
 */
function statsTimeZone(timeZone) {
    if (typeof timeZone !== "string" || timeZone.length > 64) {
        return "UTC";
    }
    try {
        new Intl.DateTimeFormat("en", {timeZone});
        return timeZone;
    } catch (_err) {
        return "UTC";
    }
}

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
         * @returns {Promise<Object>}
         */
        static async getStats({where, previousWhere = null, from = null, to = null, timeZone} = {}, now = new Date()) {
            const tz = statsTimeZone(timeZone);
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
            const countSql = (level) => literal(`COUNT(*) FILTER (WHERE "log"."level" = '${level}')::int`);

            // Window of the chart: the time chip, else every matching row up to now.
            const end = to || now;
            let start = from;
            if (!start) {
                const first = await model.min("timestamp", {where});
                start = first ? new Date(first) : end;
            }
            const bucket = statsBucket(end.getTime() - start.getTime());
            const bucketSql = `date_trunc(${sequelize.escape(bucket)}, "log"."timestamp" AT TIME ZONE ${sequelize.escape(tz)})`;

            const [totals, previous, buckets, bucketRows, serviceRows] = await Promise.all([
                levelCounts(where),
                previousWhere ? levelCounts(previousWhere) : null,
                start < end
                    ? sequelize.query(`
                        SELECT to_char("b", 'YYYY-MM-DD"T"HH24:MI') AS "t", ("b" AT TIME ZONE :tz) AS "start"
                        FROM generate_series(
                            date_trunc(:bucket, CAST(:start AS timestamptz) AT TIME ZONE :tz),
                            date_trunc(:bucket, CAST(:end AS timestamptz) AT TIME ZONE :tz),
                            CAST(:step AS interval)
                        ) AS "b"
                        ORDER BY "b"`, {
                        replacements: {start, end, tz, bucket, step: `1 ${bucket}`},
                        type: QueryTypes.SELECT,
                    })
                    : [],
                model.findAll({
                    where: charted,
                    attributes: [
                        [literal(`to_char(${bucketSql}, 'YYYY-MM-DD"T"HH24:MI')`), "t"],
                        [countSql("error"), "error"],
                        [countSql("warn"), "warn"],
                    ],
                    group: [literal(bucketSql)],
                    raw: true,
                }),
                model.findAll({
                    where: charted,
                    attributes: [
                        [literal('NULLIF("log"."service", \'\')'), "service"],
                        [countSql("error"), "error"],
                        [countSql("warn"), "warn"],
                    ],
                    group: [literal('NULLIF("log"."service", \'\')')],
                    raw: true,
                }),
            ]);

            const byBucket = new Map(bucketRows.map((row) => [row.t, row]));
            const series = buckets.map((row, index) => {
                // Instants the point covers inside the window, for its `Time between` chip.
                const pointStart = Math.max(new Date(row.start).getTime(), start.getTime());
                const next = buckets[index + 1];
                const pointEnd = next ? Math.min(new Date(next.start).getTime(), end.getTime()) : end.getTime();
                const counts = byBucket.get(row.t);
                return {
                    t: row.t,
                    error: Number(counts?.error) || 0,
                    warn: Number(counts?.warn) || 0,
                    start: new Date(pointStart).toISOString(),
                    end: new Date(pointEnd).toISOString(),
                };
            });

            const sortedServices = serviceRows
                .map((row) => ({service: row.service, error: Number(row.error) || 0, warn: Number(row.warn) || 0}))
                .sort((left, right) => right.error - left.error || right.warn - left.warn);
            const services = sortedServices.slice(0, STATS_TOP_SERVICES);
            // Leaders over every service, not only the listed ones: the service with the most
            // warnings can sit in "other" when the list is ordered by errors.
            const leader = (level) => sortedServices.reduce(
                (best, row) => (row[level] > (best?.count || 0) ? {service: row.service, count: row[level]} : best),
                null
            );
            const rest = sortedServices.slice(STATS_TOP_SERVICES);
            if (rest.length > 0) {
                services.push({
                    service: null,
                    other: rest.length,
                    error: rest.reduce((sum, row) => sum + row.error, 0),
                    warn: rest.reduce((sum, row) => sum + row.warn, 0),
                });
            }

            return {
                bucket,
                timeZone: tz,
                from: start.toISOString(),
                to: end.toISOString(),
                totals: {...totals, all: LEVELS.reduce((sum, level) => sum + totals[level], 0)},
                previous: previous ? {error: previous.error, warn: previous.warn} : null,
                series,
                services,
                top: {error: leader("error"), warn: leader("warn")},
            };
        }

        /**
         * Window of a `timestamp` search chip: `..` [from, to) is a closed period (it has a
         * previous period of the same length), `>=` / `>` and `<` / `<=` are open at one end.
         * @param {Object|undefined} filter `{operator, value}` of the chip
         * @returns {{from: Date|null, to: Date|null, closed: boolean}}
         */
        static statsWindow(filter) {
            const open = {from: null, to: null, closed: false};
            if (!filter || typeof filter !== "object") {
                return open;
            }
            const {operator, value} = filter;
            if (operator === "..") {
                const [from, to] = Array.isArray(value) ? value.map(parseInstant) : [];
                return from && to && from < to ? {from, to, closed: true} : open;
            }
            const instant = Array.isArray(value) ? null : parseInstant(value);
            if (!instant) {
                return open;
            }
            if (operator === ">=" || operator === ">") {
                return {...open, from: instant};
            }
            if (operator === "<" || operator === "<=") {
                return {...open, to: instant};
            }
            return open;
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