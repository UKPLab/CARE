/**
 * What the statistics card (LogStats.vue) shows for one log table: the socket event, the time
 * chip key, the charted series, the tiles, the chips a click adds, and the i18n keys of the
 * texts. The server answers in one shape for every table (Log.getStats, ApiRequestLog.getStats):
 * `{bucket, from, to, totals, previous, series, groups, top}`.
 *
 * Tiles: `countTiles` show `totals[key]` with the change against the previous period;
 * `leaderTiles` show the group in `top[key]`. Chips are search-bar filters of the table
 * (`{key: {operator, value}}`), matching the model's getQueryTableFilterColumns.
 */

const ERROR_COLOR = "var(--chart-error)";
const WARN_COLOR = "var(--chart-warn)";
const PRIMARY_COLOR = "var(--care-primary, var(--bs-primary))";

const ERROR_OR_WARN = {operator: "%", value: ["error", "warn"]};

/**
 * Chip of one group, `null` meaning rows without a value (`[null]` in a list).
 *
 * @param {string|null} group the group's value (e.g. a service name), or null for rows without one
 * @returns {{operator: string, value: (string|Array<null>)}} the filter chip for that group
 */
function groupChip(group) {
  return group === null ? {operator: "=", value: [null]} : {operator: "=", value: group};
}

/** Logs page: errors and warnings by service (logStatsGet). */
export const logStatsSpec = Object.freeze({
  event: "logStatsGet",
  timeKey: "timestamp",
  labels: {
    title: "components.logs.stats.title",
    loadFailed: "components.logs.stats.loadFailed",
    overTime: "components.logs.stats.overTime",
    byGroup: "components.logs.stats.byService",
    otherGroups: "components.logs.stats.otherServices",
    noGroup: "components.logs.stats.noService",
    empty: "components.logs.stats.empty",
    totalEntries: "components.logs.stats.totalEntries",
    chartSummary: "components.logs.stats.chartSummary",
  },
  series: [
    {key: "error", label: "components.logs.stats.errors", color: ERROR_COLOR},
    // Dashed as a second cue next to colour.
    {key: "warn", label: "components.logs.stats.warnings", color: WARN_COLOR, dashed: true},
  ],
  countTiles: [
    {key: "error", label: "components.logs.stats.errors", color: ERROR_COLOR, chips: {level: {operator: "=", value: "error"}}},
    {key: "warn", label: "components.logs.stats.warnings", color: WARN_COLOR, chips: {level: {operator: "=", value: "warn"}}},
  ],
  leaderTiles: [
    {
      key: "error",
      label: "components.logs.stats.topService",
      note: "components.logs.stats.topServiceNote",
      none: "components.logs.stats.noErrors",
      chips: (group) => ({service: groupChip(group), level: {operator: "=", value: "error"}}),
    },
    {
      key: "warn",
      label: "components.logs.stats.topWarnService",
      note: "components.logs.stats.topWarnServiceNote",
      none: "components.logs.stats.noWarnings",
      chips: (group) => ({service: groupChip(group), level: {operator: "=", value: "warn"}}),
    },
  ],
  // Only errors and warnings are charted, so a chart point or a service shows those.
  pointChips: {level: ERROR_OR_WARN},
  groupChips: (group) => ({service: groupChip(group), level: ERROR_OR_WARN}),
  // "Other services" = none of the listed ones (`null` = no service).
  otherGroupChips: (listed) => ({service: {operator: "!=", value: listed}, level: ERROR_OR_WARN}),
  totalParams: (totals, format) => ({
    count: format(totals.all),
    info: format(totals.info),
    debug: format(totals.debug),
  }),
  summaryParams: (totals, format) => ({
    errors: format(totals.error),
    warnings: format(totals.warn),
  }),
});

/** API logs page: requests made with API keys by outcome and route (apiRequestLogStatsGet). */
export const apiLogStatsSpec = Object.freeze({
  event: "apiRequestLogStatsGet",
  timeKey: "createdAt",
  labels: {
    title: "components.logs.stats.title",
    loadFailed: "components.apiLogs.stats.loadFailed",
    overTime: "components.apiLogs.stats.overTime",
    byGroup: "components.apiLogs.stats.byRoute",
    otherGroups: "components.apiLogs.stats.otherRoutes",
    noGroup: "components.apiLogs.stats.noRoute",
    empty: "components.apiLogs.stats.empty",
    totalEntries: "components.apiLogs.stats.totalEntries",
    chartSummary: "components.apiLogs.stats.chartSummary",
  },
  series: [
    {key: "success", label: "components.apiLogs.outcomes.success", color: PRIMARY_COLOR},
    {key: "clientError", label: "components.apiLogs.outcomes.clientError", color: WARN_COLOR, dashed: true},
    {key: "serverError", label: "components.apiLogs.outcomes.serverError", color: ERROR_COLOR},
  ],
  countTiles: [
    {key: "all", label: "components.apiLogs.stats.requests"},
    {
      key: "serverError",
      label: "components.apiLogs.outcomes.serverError",
      color: ERROR_COLOR,
      chips: {outcome: {operator: "=", value: "serverError"}},
    },
    {
      key: "clientError",
      label: "components.apiLogs.outcomes.clientError",
      color: WARN_COLOR,
      chips: {outcome: {operator: "=", value: "clientError"}},
    },
  ],
  leaderTiles: [
    {
      key: "slowest",
      label: "components.apiLogs.stats.slowestRoute",
      note: "components.apiLogs.stats.slowestRouteNote",
      none: "components.apiLogs.stats.noRequests",
      chips: (group) => ({route: groupChip(group)}),
    },
  ],
  pointChips: {},
  groupChips: (group) => ({route: groupChip(group)}),
  otherGroupChips: (listed) => ({route: {operator: "!=", value: listed}}),
  totalParams: (totals, format) => ({
    count: format(totals.all),
    avg: format(totals.avgDurationMs),
  }),
  summaryParams: (totals, format) => ({
    requests: format(totals.all),
    clientErrors: format(totals.clientError),
    serverErrors: format(totals.serverError),
  }),
});
