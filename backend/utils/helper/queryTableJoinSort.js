"use strict";

const {Op, literal, where: sqlWhere} = require("sequelize");

const SORT_ALIAS = "dashboardSort";

function nestedViewKey(field) {
    return `$${SORT_ALIAS}.${field}$`;
}

/**
 * INNER JOIN onto study_dashboard_sort. Empty attributes still join for WHERE.
 * @param {import("sequelize").Model} sortModel
 * @param {string[]} [attributes]
 * @returns {Object}
 */
function dashboardSortInclude(sortModel, attributes = []) {
    return {
        model: sortModel,
        as: SORT_ALIAS,
        required: true,
        attributes,
    };
}

function serializeCursor(payload) {
    return Buffer.from(JSON.stringify(payload)).toString("base64");
}

function parseCursor(cursor) {
    if (!cursor) {
        return null;
    }
    try {
        return JSON.parse(Buffer.from(cursor, "base64").toString("utf8"));
    } catch (_err) {
        return null;
    }
}

function reverseDir(direction) {
    return direction === "DESC" ? "ASC" : "DESC";
}

/**
 * Keyset for JOIN sort, same shape as sequelize-cursor-pagination (value, id).
 * `direction` is the ORDER BY used for this fetch (already reversed when walking backward).
 */
function joinKeysetWhere(viewField, direction, cursorValues) {
    const currentOp = direction === "DESC" ? Op.lt : Op.gt;
    const nested = nestedViewKey(viewField);
    return {
        [Op.or]: [
            {[nested]: {[currentOp]: cursorValues[0]}},
            {[nested]: cursorValues[0], id: {[currentOp]: cursorValues[1]}},
        ],
    };
}

/**
 * Cursor-paginate study rows ordered by a column on study_dashboard_sort.
 *
 * @param {Object} params
 * @param {import("sequelize").Model} params.model study model
 * @param {import("sequelize").Model} params.sortModel study_dashboard_sort
 * @param {Object} params.where
 * @param {Object|Array} params.attributes
 * @param {string} params.viewField stateRank | sessions
 * @param {string} params.sortDirection ASC | DESC
 * @param {string|null} params.after
 * @param {string|null} params.before
 * @param {boolean} params.fromEnd
 * @param {number} [params.offset] absolute row index; only honoured without a cursor
 * @param {number} params.limit fetch this many rows (caller adds +1 for overflow)
 * @returns {Promise<{edges: Array<{node: Object, cursor: string}>, total: number}>}
 */
async function paginateJoinSort({
    model,
    sortModel,
    where,
    attributes,
    viewField,
    sortDirection,
    after,
    before,
    fromEnd,
    offset = 0,
    limit,
}) {
    const displayDir = sortDirection === "DESC" ? "DESC" : "ASC";
    const travelBack = !!before || fromEnd;
    const fetchDir = travelBack ? reverseDir(displayDir) : displayDir;
    const seekOffset = (!after && !before && !fromEnd && offset > 0) ? Math.floor(offset) : 0;

    const db = typeof model.noCache === "function" ? model.noCache() : model;

    const include = [dashboardSortInclude(sortModel, [viewField])];

    const order = [
        [{model: sortModel, as: SORT_ALIAS}, viewField, fetchDir],
        ["id", fetchDir],
    ];

    let paginationWhere = where;
    const cursorToken = fromEnd ? null : (after || before || null);
    if (cursorToken) {
        const cursorValues = parseCursor(cursorToken);
        if (cursorValues && cursorValues.length >= 2) {
            paginationWhere = {
                [Op.and]: [where, joinKeysetWhere(viewField, fetchDir, cursorValues)],
            };
        }
    }

    const [rows, total] = await Promise.all([
        db.findAll({
            where: paginationWhere,
            attributes,
            include,
            order,
            limit,
            ...(seekOffset > 0 ? {offset: seekOffset} : {}),
            subQuery: false,
        }),
        db.count({
            where,
            include: [{model: sortModel, as: SORT_ALIAS, required: true}],
            distinct: true,
            col: "id",
        }),
    ]);

    // Copy: never reverse the array findAll returned in place (it may be a cached
    // reference if the model passed in is cached elsewhere).
    const ordered = travelBack ? rows.slice().reverse() : rows;

    const edges = ordered.map((node) => {
        const sortVal = node[SORT_ALIAS] ? node[SORT_ALIAS][viewField] : null;
        return {
            node,
            cursor: serializeCursor([sortVal, node.get("id")]),
        };
    });

    return {edges, total};
}

/** Row alias that carries the sort value of an expression sort; callers drop it from the payload. */
const EXPRESSION_SORT_ALIAS = "__querySortValue";

/**
 * Keyset for an SQL expression sort, same shape as joinKeysetWhere: (value, id).
 * @param {string} sql model-owned expression, must never be NULL (wrap it in COALESCE)
 * @param {string} direction ORDER BY of this fetch
 * @param {Array} cursorValues [value, id]
 * @returns {Object}
 */
function expressionKeysetWhere(sql, direction, cursorValues) {
    const currentOp = direction === "DESC" ? Op.lt : Op.gt;
    const expression = literal(`(${sql})`);
    return {
        [Op.or]: [
            sqlWhere(expression, {[currentOp]: cursorValues[0]}),
            {[Op.and]: [sqlWhere(expression, {[Op.eq]: cursorValues[0]}), {id: {[currentOp]: cursorValues[1]}}]},
        ],
    };
}

/**
 * Cursor-paginate rows ordered by a model-owned SQL expression (correlated subquery or CASE),
 * for derived columns that have no materialized view behind them.
 *
 * The expression must not yield NULL: a NULL cursor value would make the keyset compare unknown
 * and drop rows. Model specs wrap nullable values in COALESCE.
 *
 * @param {Object} params
 * @param {import("sequelize").Model} params.model
 * @param {Object} params.where
 * @param {Object|Array} params.attributes
 * @param {string} params.sql sort expression
 * @param {string} params.sortDirection ASC | DESC
 * @param {string|null} params.after
 * @param {string|null} params.before
 * @param {boolean} params.fromEnd
 * @param {number} [params.offset] absolute row index; only honoured without a cursor
 * @param {number} params.limit fetch this many rows (caller adds +1 for overflow)
 * @param {Object|null} [params.join] `{include, subQuery}` from applyViewJoin, when the WHERE reads the view
 * @returns {Promise<{edges: Array<{node: Object, cursor: string}>, total: number}>}
 */
async function paginateExpressionSort({
    model,
    where,
    attributes,
    sql,
    sortDirection,
    after,
    before,
    fromEnd,
    offset = 0,
    limit,
    join = null,
}) {
    const displayDir = sortDirection === "DESC" ? "DESC" : "ASC";
    const travelBack = !!before || fromEnd;
    const fetchDir = travelBack ? reverseDir(displayDir) : displayDir;
    const seekOffset = (!after && !before && !fromEnd && offset > 0) ? Math.floor(offset) : 0;
    const expression = literal(`(${sql})`);
    // Sidecar-view join when a search chip / free text also reads the view.
    const countOptions = join ? {include: join.include, distinct: true, col: "id"} : {};

    const sortAttribute = [expression, EXPRESSION_SORT_ALIAS];
    let selectAttributes;
    if (Array.isArray(attributes)) {
        selectAttributes = [...attributes, sortAttribute];
    } else {
        selectAttributes = {...(attributes || {}), include: [...((attributes && attributes.include) || []), sortAttribute]};
    }

    let paginationWhere = where;
    const cursorToken = fromEnd ? null : (after || before || null);
    if (cursorToken) {
        const cursorValues = parseCursor(cursorToken);
        if (cursorValues && cursorValues.length >= 2) {
            paginationWhere = {[Op.and]: [where, expressionKeysetWhere(sql, fetchDir, cursorValues)]};
        }
    }

    const [rows, total] = await Promise.all([
        model.findAll({
            where: paginationWhere,
            attributes: selectAttributes,
            order: [[expression, fetchDir], ["id", fetchDir]],
            limit,
            ...(seekOffset > 0 ? {offset: seekOffset} : {}),
            ...(join || {}),
        }),
        model.count({where, ...countOptions}),
    ]);

    const ordered = travelBack ? rows.slice().reverse() : rows;
    const edges = ordered.map((node) => ({
        node,
        cursor: serializeCursor([node.get(EXPRESSION_SORT_ALIAS), node.get("id")]),
    }));
    return {edges, total};
}

/**
 * Paginator calls findAll and may reverse the array in place (`before` / fromEnd).
 * sequelize-simple-cache returns that same array on the next hit, so a second
 * reverse flips the page and the overflow slice shifts it by one row.
 * @param {import("sequelize").Model} model
 * @returns {import("sequelize").Model}
 */
function withCopiedFindAll(model) {
    return new Proxy(model, {
        get(target, prop, receiver) {
            if (prop === "findAll") {
                return async (...args) => {
                    const rows = await target.findAll(...args);
                    return Array.isArray(rows) ? rows.slice() : rows;
                };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
}

module.exports = {
    paginateJoinSort,
    paginateExpressionSort,
    expressionKeysetWhere,
    EXPRESSION_SORT_ALIAS,
    serializeCursor,
    parseCursor,
    joinKeysetWhere,
    dashboardSortInclude,
    nestedViewKey,
    withCopiedFindAll,
    SORT_ALIAS,
};
