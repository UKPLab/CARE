<template>
  <LogStats
    ref="stats"
    class="dashboard-page mb-3"
    :spec="statsSpec"
    :query="query"
    :range="activeRange"
    @filter="addChips"
    @range="selectRange"
    @custom-range="selectCustomRange"
    @refresh="refresh"
  />
  <Card
    ref="tableCard"
    class="dashboard-page"
    :title="$t('components.apiLogs.title')"
  >
    <template #body>
      <BackendTable
        ref="table"
        table="api_request_log"
        :columns="columns"
        :options="options"
        :query-filter-schema="filterSchema"
        :enrich-row="enrichRow"
        :max-table-height="'65vh'"
        @search-change="onSearchChange"
      />
    </template>
  </Card>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import LogStats from "./log_stats/LogStats.vue";
import {apiLogStatsSpec} from "./log_stats/statsSpecs.js";
import {statsTablePage} from "./log_stats/statsTablePage.js";
import {NUMERIC_OPERATORS, NUMERIC_OPERATORS_NE} from "@/basic/table/searchTokens.js";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
const OUTCOMES = ["success", "clientError", "serverError"];
/** Badge colour by status class (2xx, 3xx, 4xx, 5xx). */
const STATUS_CLASSES = {
  2: "bg-success",
  3: "bg-secondary",
  4: "bg-warning text-dark",
  5: "bg-danger",
};

/**
 * Requests made with API keys (/rest/v1), for admins: the same page as Logs, on the
 * api_request_log table (queryTable, admins see every row) with its statistics on top
 * (apiRequestLogStatsGet). Only the route pattern, status, timing and a shortened IP are stored,
 * never the URL, query, headers or bodies (middleware/restRequestLog.js).
 */
export default {
  name: "DashboardApiLogs",
  components: {Card, BackendTable, LogStats},
  mixins: [statsTablePage("createdAt")],
  data() {
    return {
      statsSpec: apiLogStatsSpec,
      // Mutable: BackendTable writes pagination.total.
      options: {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        pagination: {
          serverSide: true,
          itemsPerPage: 10,
          itemsPerPageList: [10, 25, 50, 100],
          total: 0,
        },
        search: true,
        sort: {column: "createdAt", order: "DESC"},
      },
    };
  },
  computed: {
    columns() {
      return [
        {name: this.$t('components.apiLogs.columns.time'), key: "createdAt", type: "datetime", sortable: true, width: 2},
        {name: this.$t('common.user'), key: "creator_name", sortable: true, width: 1},
        {name: this.$t('components.apiLogs.columns.key'), key: "apiTokenId", sortable: true, width: 1},
        {name: this.$t('components.apiLogs.columns.method'), key: "method", sortable: true, width: 1},
        // Display cells are formatted copies; sort on the raw value the server sends.
        {name: this.$t('components.apiLogs.columns.route'), key: "routeText", sortable: true, sortKey: "route", width: 3},
        {name: this.$t('components.apiLogs.columns.status'), key: "statusBadge", type: "badge", sortable: true, sortKey: "status", width: 1},
        {name: this.$t('components.apiLogs.columns.duration'), key: "durationText", sortable: true, sortKey: "durationMs", width: 1},
        {name: this.$t('components.apiLogs.columns.error'), key: "errorText", width: 3, maxChars: 80},
        {name: this.$t('components.apiLogs.columns.ip'), key: "ip", width: 1},
      ];
    },
    /** Filter chips; mirrors api_request_log.getQueryTableFilterColumns (the server drops other keys). */
    filterSchema() {
      return {
        outcome: {
          label: this.$t('components.apiLogs.columns.outcome'),
          type: "enum",
          options: OUTCOMES.map((outcome) => ({value: outcome, label: this.$t(`components.apiLogs.outcomes.${outcome}`)})),
        },
        status: {label: this.$t('components.apiLogs.columns.status'), type: "numeric", operators: NUMERIC_OPERATORS_NE},
        method: {
          label: this.$t('components.apiLogs.columns.method'),
          type: "enum",
          options: METHODS.map((method) => ({value: method, label: method})),
        },
        route: {label: this.$t('components.apiLogs.columns.route'), type: "text"},
        createdAt: {label: this.$t('components.apiLogs.columns.time'), type: "datetime"},
        creator_name: {label: this.$t('common.user'), type: "text"},
        apiTokenId: {label: this.$t('components.apiLogs.columns.key'), type: "numeric", operators: NUMERIC_OPERATORS},
      };
    },
  },
  methods: {
    /**
     * Display cells of a row: route, status badge, duration, and the error message of its key.
     * @param {Object} row api_request_log row
     * @returns {Object}
     */
    enrichRow(row) {
      const status = Number(row.status);
      const ms = Number(row.durationMs) || 0;
      return {
        ...row,
        routeText: row.route || this.$t('components.apiLogs.stats.noRoute'),
        statusBadge: {
          text: String(status),
          class: STATUS_CLASSES[Math.floor(status / 100)] || "bg-secondary",
          ...(row.replayed ? {tooltip: this.$t('components.apiLogs.replayed')} : {}),
        },
        durationText: ms >= 1000
          ? this.$t('components.apiLogs.durationS', {s: (ms / 1000).toFixed(1)})
          : this.$t('components.apiLogs.durationMs', {ms}),
        errorText: row.errorKey ? (this.$te(row.errorKey) ? this.$t(row.errorKey) : row.errorKey) : "",
      };
    },
  },
};
</script>
