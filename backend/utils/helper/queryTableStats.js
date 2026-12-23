'use strict';

const {literal, QueryTypes} = require("sequelize");
const {parseInstant} = require("./queryTableColumnFilters.js");

/**
 * Shared parts of the statistics cards above a dashboard log table (Logs, API logs): the window
 * of the time chip, the chart buckets, and the ranked group list. Each model keeps its own
 * counts (getStats); the socket handler resolves the table scope (sockets/log.js).
 */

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
 * Window of a time search chip: `..` [from, to) is a closed period (it has a previous period of
 * the same length), `>=` / `>` and `<` / `<=` are open at one end.
 * @param {Object|undefined} filter `{operator, value}` of the chip
 * @returns {{from: Date|null, to: Date|null, closed: boolean}}
 */
function statsWindow(filter) {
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
 * Chart series of a statistics card: one point per hour, day, week, or month of the window, in
 * the viewer's zone, with a count per key. Points without rows are zero.
 *
 * @param {Object} params
 * @param {import("sequelize").ModelStatic} params.model model to count (already past any cache)
 * @param {Object} params.where row scope of the table (sets the window start without a chip)
 * @param {Object} [params.chartWhere] narrower scope for the counted rows; default `where`
 * @param {string} params.timeColumn attribute holding the row time, e.g. "timestamp"
 * @param {Object<string, string>} params.counts SQL condition per key, e.g. {error: `"log"."level" = 'error'`}
 * @param {Date|null} [params.from] start of the window; null = first matching row
 * @param {Date|null} [params.to] end of the window (exclusive); null = now
 * @param {string} [params.timeZone] IANA zone of the viewer
 * @param {Date} [params.now]
 * @returns {Promise<{bucket: string, timeZone: string, from: string, to: string, series: Object[]}>}
 *   each point: {t, [key]: count, start, end}; start / end are the instants the point covers
 *   inside the window, for its time chip
 */
async function statsTimeline({model, where, chartWhere = null, timeColumn, counts, from = null, to = null, timeZone, now = new Date()}) {
    const sequelize = model.sequelize;
    const tz = statsTimeZone(timeZone);
    const end = to || now;
    let start = from;
    if (!start) {
        const first = await model.min(timeColumn, {where});
        start = first ? new Date(first) : end;
    }
    const bucket = statsBucket(end.getTime() - start.getTime());
    const column = `"${model.name}"."${timeColumn}"`;
    const bucketSql = `date_trunc(${sequelize.escape(bucket)}, ${column} AT TIME ZONE ${sequelize.escape(tz)})`;
    const keys = Object.keys(counts);

    const [buckets, bucketRows] = await Promise.all([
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
            where: chartWhere || where,
            attributes: [
                [literal(`to_char(${bucketSql}, 'YYYY-MM-DD"T"HH24:MI')`), "t"],
                ...keys.map((key) => [literal(`COUNT(*) FILTER (WHERE ${counts[key]})::int`), key]),
            ],
            group: [literal(bucketSql)],
            raw: true,
        }),
    ]);

    const byBucket = new Map(bucketRows.map((row) => [row.t, row]));
    const series = buckets.map((row, index) => {
        const pointStart = Math.max(new Date(row.start).getTime(), start.getTime());
        const next = buckets[index + 1];
        const pointEnd = next ? Math.min(new Date(next.start).getTime(), end.getTime()) : end.getTime();
        const found = byBucket.get(row.t);
        return {
            t: row.t,
            ...Object.fromEntries(keys.map((key) => [key, Number(found?.[key]) || 0])),
            start: new Date(pointStart).toISOString(),
            end: new Date(pointEnd).toISOString(),
        };
    });

    return {bucket, timeZone: tz, from: start.toISOString(), to: end.toISOString(), series};
}

/**
 * Groups of a statistics card (services, routes) in the order given, the first `limit` listed
 * one by one and the rest summed into one row `{group: null, other: <count>, ...sums}`.
 *
 * @param {Object[]} rows `{group, ...counts}`
 * @param {Object} params
 * @param {string[]} params.keys count keys summed into the "other" row
 * @param {Function} params.compare sort order of the rows
 * @param {number} params.limit groups listed one by one
 * @returns {Object[]}
 */
function rankGroups(rows, {keys, compare, limit}) {
    const sorted = [...rows].sort(compare);
    const groups = sorted.slice(0, limit);
    const rest = sorted.slice(limit);
    if (rest.length > 0) {
        groups.push({
            group: null,
            other: rest.length,
            ...Object.fromEntries(keys.map((key) => [key, rest.reduce((sum, row) => sum + (row[key] || 0), 0)])),
        });
    }
    return groups;
}

/**
 * The group with the highest value of one key over every group (also those summed into
 * "other"), or null when no group has more than zero.
 *
 * @param {Object[]} rows `{group, ...counts}`
 * @param {string} key
 * @returns {{group: string|null, count: number}|null}
 */
function groupLeader(rows, key) {
    return rows.reduce(
        (best, row) => ((row[key] || 0) > (best?.count || 0) ? {group: row.group, count: row[key]} : best),
        null
    );
}

/**
 * User name of a log row's userId as a SQL expression (queryTable inject, sort, search, chip).
 * @param {string} table table name of the row, e.g. "log"
 * @param {string|null} fallback SQL literal when there is no live user, e.g. `'System'`; null keeps NULL
 * @returns {string}
 */
function userNameSql(table, fallback = null) {
    const lookup = `(SELECT "creator"."userName" FROM "user" AS "creator"`
        + ` WHERE "creator"."id" = "${table}"."userId" AND "creator"."deleted" = false)`;
    return fallback === null ? lookup : `COALESCE(${lookup}, ${fallback})`;
}

module.exports = {
    statsBucket,
    statsTimeZone,
    statsWindow,
    statsTimeline,
    rankGroups,
    groupLeader,
    userNameSql,
};
