'use strict';
const MetaModel = require("../MetaModel.js");
const {literal, QueryTypes} = require("sequelize");
const TranslatableError = require("../../utils/TranslatableError");
const {includesCondition} = require("../../utils/helper/queryTableSearch.js");

const LEVELS = ["error", "warn", "info", "debug"];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Time ranges of the Logs statistics. `bucket` is the date_trunc unit of one chart point.
 */
const STATS_RANGES = Object.freeze({
    "24h": {ms: DAY_MS, bucket: "hour"},
    "7d": {ms: 7 * DAY_MS, bucket: "hour"},
    "30d": {ms: 30 * DAY_MS, bucket: "day"},
    "365d": {ms: 365 * DAY_MS, bucket: "week"},
});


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
         * Aggregates for the Logs dashboard: error / warning counts, a time series and errors by
         * service. Only error and warn rows are charted; totals
         * cover every level. Reads use the (timestamp, id) index through the time window.
         *
         * @param {Object} [params]
         * @param {string} [params.range] key of STATS_RANGES, default "7d"
         * @param {string} [params.timeZone] IANA zone of the viewer, for hour and day buckets
         * @param {Date} [now] end of the window (tests)
         * @returns {Promise<Object>}
         */
        static async getStats({range = "7d", timeZone} = {}, now = new Date()) {
            const rangeKey = Object.hasOwn(STATS_RANGES, range) ? range : "7d";
            const {ms, bucket} = STATS_RANGES[rangeKey];
            const tz = statsTimeZone(timeZone);
            const to = now;
            const from = new Date(to.getTime() - ms);
            const previousFrom = new Date(from.getTime() - ms);
            const select = (sql, replacements) => sequelize.query(sql, {
                replacements: {...replacements, tz},
                type: QueryTypes.SELECT,
            });

            const totalsSql = 'SELECT "level", COUNT(*)::int AS "count" FROM "log"'
                + ' WHERE "deleted" = false AND "timestamp" >= :from AND "timestamp" < :to'
                + ' GROUP BY "level"';
            const [totalRows, previousRows, seriesRows, serviceRows] = await Promise.all([
                select(totalsSql, {from, to}),
                select(totalsSql, {from: previousFrom, to: from}),
                select(`
                    WITH "buckets" AS (
                        SELECT generate_series(
                            date_trunc(:bucket, CAST(:from AS timestamptz) AT TIME ZONE :tz),
                            date_trunc(:bucket, CAST(:to AS timestamptz) AT TIME ZONE :tz),
                            CAST(:step AS interval)
                        ) AS "b"
                    ), "agg" AS (
                        SELECT date_trunc(:bucket, "timestamp" AT TIME ZONE :tz) AS "b",
                            COUNT(*) FILTER (WHERE "level" = 'error')::int AS "error",
                            COUNT(*) FILTER (WHERE "level" = 'warn')::int AS "warn"
                        FROM "log"
                        WHERE "deleted" = false AND "level" IN ('error', 'warn')
                            AND "timestamp" >= :from AND "timestamp" < :to
                        GROUP BY 1
                    )
                    SELECT to_char("buckets"."b", 'YYYY-MM-DD"T"HH24:MI') AS "t",
                        ("buckets"."b" AT TIME ZONE :tz) AS "start",
                        COALESCE("agg"."error", 0) AS "error",
                        COALESCE("agg"."warn", 0) AS "warn"
                    FROM "buckets" LEFT JOIN "agg" ON "agg"."b" = "buckets"."b"
                    ORDER BY "buckets"."b"`, {from, to, bucket, step: `1 ${bucket}`}),
                select(`
                    SELECT NULLIF("service", '') AS "service",
                        COUNT(*) FILTER (WHERE "level" = 'error')::int AS "error",
                        COUNT(*) FILTER (WHERE "level" = 'warn')::int AS "warn"
                    FROM "log"
                    WHERE "deleted" = false AND "level" IN ('error', 'warn')
                        AND "timestamp" >= :from AND "timestamp" < :to
                    GROUP BY 1
                    ORDER BY 2 DESC, 3 DESC`, {from, to}),
            ]);

            const byLevel = (rows) => Object.fromEntries(LEVELS.map((level) => [
                level,
                rows.find((row) => row.level === level)?.count || 0,
            ]));
            const totals = byLevel(totalRows);
            const previous = byLevel(previousRows);
            const services = serviceRows.slice(0, STATS_TOP_SERVICES).map((row) => ({
                service: row.service,
                error: row.error,
                warn: row.warn,
            }));
            // Leaders over every service, not only the listed ones: the service with the most
            // warnings can sit in "other" when the list is ordered by errors.
            const leader = (level) => serviceRows.reduce(
                (best, row) => (row[level] > (best?.count || 0) ? {service: row.service, count: row[level]} : best),
                null
            );
            const rest = serviceRows.slice(STATS_TOP_SERVICES);
            if (rest.length > 0) {
                services.push({
                    service: null,
                    other: rest.length,
                    error: rest.reduce((sum, row) => sum + row.error, 0),
                    warn: rest.reduce((sum, row) => sum + row.warn, 0),
                });
            }

            return {
                range: rangeKey,
                bucket,
                timeZone: tz,
                from: from.toISOString(),
                to: to.toISOString(),
                totals: {...totals, all: LEVELS.reduce((sum, level) => sum + totals[level], 0)},
                previous: {error: previous.error, warn: previous.warn},
                // start / end: the instants a bucket covers inside the window, so a click on a
                // point can show exactly the rows that point counts (one `timestamp:..` chip).
                series: seriesRows.map((row, index) => {
                    const start = Math.max(new Date(row.start).getTime(), from.getTime());
                    const next = seriesRows[index + 1];
                    const end = next ? Math.min(new Date(next.start).getTime(), to.getTime()) : to.getTime();
                    return {
                        t: row.t,
                        error: row.error,
                        warn: row.warn,
                        start: new Date(start).toISOString(),
                        end: new Date(end).toISOString(),
                    };
                }),
                services,
                top: {error: leader("error"), warn: leader("warn")},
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