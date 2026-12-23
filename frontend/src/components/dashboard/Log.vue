<template>
  <LogStats
    ref="stats"
    class="dashboard-page mb-3"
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
    :title="$t('components.logs.title')"
  >
    <template #body>
      <BackendTable
        ref="table"
        table="log"
        :columns="columns"
        :options="options"
        :query-filter-schema="logFilterSchema"
        :enrich-row="enrichLogRow"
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
import {statsTablePage} from "./log_stats/statsTablePage.js";

const LEVELS = ["error", "warn", "info", "debug"];

/** Show the logs stored in the DB
 *
 * This component loads the logs stored in the DB to present them to admin users.
 * Rows come page by page from the server (queryTable on log, admins only); level, user,
 * service and time are search chips, long messages scroll inside their cell.
 *
 * Statistics and table are one view (statsTablePage.js): the table search is the only state,
 * LogStats counts the rows it matches, and its buttons and clicks set chips.
 *
 * @author Dennis Zyska
 */
export default {
  name: "DashboardLog",
  components: {Card, BackendTable, LogStats},
  mixins: [statsTablePage("timestamp")],
  data() {
    return {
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
        sort: {column: "timestamp", order: "DESC"},
      },
    }
  },
  computed: {
    columns() {
      return [
        {name: "", key: "icon", type: "icon", width: "auto"},
        {name: this.$t('components.logs.columns.level'), key: "level", width: "1", sortable: true},
        {name: this.$t('components.logs.columns.time'), key: "timestamp", sortable: true, width: 2},
        {name: this.$t('common.user'), key: "creator_name", sortable: true, width: 1},
        {name: this.$t('components.logs.columns.service'), key: "service", sortable: true, width: 1},
        // Fixed width: a long message scrolls inside its cell instead of widening the table.
        {name: this.$t('components.logs.columns.message'), key: "message", width: 8, maxChars: 80},
      ];
    },
    /** Filter chips; mirrors log.getQueryTableFilterColumns (the server drops other keys). */
    logFilterSchema() {
      return {
        level: {
          label: this.$t('components.logs.columns.level'),
          type: "enum",
          options: LEVELS.map((level) => ({value: level, label: this.$t(`components.logs.levels.${level}`)})),
        },
        timestamp: {label: this.$t('components.logs.columns.time'), type: "datetime"},
        creator_name: {label: this.$t('common.user'), type: "text"},
        service: {label: this.$t('components.logs.columns.service'), type: "text"},
      };
    },
  },
  methods: {
    /**
     * Adds the level icon to a row.
     * @param {Object} row log row
     * @returns {Object}
     */
    enrichLogRow(row) {
      return {
        ...row,
        icon: {
          icon: "bug",
          color: this.getBugColor(row.level),
        },
      };
    },
    getBugColor(level) {
      if (level === "error") {
        return "var(--bs-danger)";
      } else if (level === "warn") {
        return "var(--bs-warning)";
      } else if (level === "info") {
        return "var(--bs-blue)";
      } else {
        return "var(--bs-secondary-color)";
      }
    },
  }
}
</script>

<style scoped>

</style>
