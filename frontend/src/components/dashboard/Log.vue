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
        ref="logTable"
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

const LEVELS = ["error", "warn", "info", "debug"];
const HOUR_MS = 60 * 60 * 1000;
/** Length of the preset periods; each ends now. */
const PRESET_MS = {
  "24h": 24 * HOUR_MS,
  "7d": 7 * 24 * HOUR_MS,
  "30d": 30 * 24 * HOUR_MS,
  "365d": 365 * 24 * HOUR_MS,
};

/** Show the logs stored in the DB
 *
 * This component loads the logs stored in the DB to present them to admin users.
 * Rows come page by page from the server (queryTable on log, admins only); level, user,
 * service and time are search chips, long messages scroll inside their cell.
 *
 * Statistics and table are one view: the table search (free text + chips) is the only state.
 * LogStats always counts the rows that search matches. Its period buttons set or remove the
 * `Time between` chip and start a new view (other chips are dropped); clicking a count, a
 * service or a chart point adds chips to the current search.
 *
 * @author Dennis Zyska
 */
export default {
  name: "DashboardLog",
  components: {Card, BackendTable, LogStats},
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
      // Search the table applies: `{search, columnFilters}` (BackendTable searchChange).
      query: {search: "", columnFilters: {}},
      // Preset period that wrote the current time chip: `{key, chip}`, or null.
      preset: null,
    }
  },
  computed: {
    /**
     * Highlighted period button: no time chip is "all", the chip a preset wrote is that preset,
     * any other time chip (typed, chart point, custom) is "custom".
     */
    activeRange() {
      const chip = this.query.columnFilters.timestamp;
      if (!chip) return "all";
      if (this.preset && JSON.stringify(this.preset.chip) === JSON.stringify(chip)) return this.preset.key;
      return "custom";
    },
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
    /** The table applied a new search (typed, chips edited or removed). */
    onSearchChange(query) {
      this.query = query;
    },
    /**
     * Apply a changed search to the table. The table answers with searchChange as well; setting
     * `query` here already lets the statistics load without waiting for it.
     * @param {Object} columnFilters chips to set (replaces chips with the same key)
     * @param {string[]} [remove] chip keys to drop
     */
    setChips(columnFilters, remove = []) {
      const next = {...this.query.columnFilters, ...columnFilters};
      remove.forEach((key) => delete next[key]);
      this.query = {search: this.query.search, columnFilters: next};
      this.$refs.logTable?.applySearch(this.query);
    },
    /** A count, service or chart point in the statistics: narrow the current search. */
    addChips(columnFilters) {
      this.setChips(columnFilters);
      this.scrollToTable();
    },
    /**
     * Period buttons start a new view: the other chips (a service, a level, …) are dropped,
     * because they were picked for the previous period. The typed text stays.
     * @param {Object|null} timeChip `Time between` chip, or null for "all time"
     */
    setPeriod(timeChip) {
      this.query = {search: this.query.search, columnFilters: timeChip ? {timestamp: timeChip} : {}};
      this.$refs.logTable?.applySearch(this.query);
    },
    /** `Time between <now - preset> – <now>` chip of a preset period. */
    presetChip(key) {
      const now = Date.now();
      return {
        operator: "..",
        value: [new Date(now - PRESET_MS[key]).toISOString(), new Date(now).toISOString()],
      };
    },
    /**
     * Period buttons. A preset is "the last N up to now", written as an exact `Time between`
     * chip; "all" has no time chip.
     * @param {"24h"|"7d"|"30d"|"365d"|"all"} key
     */
    selectRange(key) {
      if (key === "all") {
        this.preset = null;
        this.setPeriod(null);
        return;
      }
      const chip = this.presetChip(key);
      this.preset = {key, chip};
      this.setPeriod(chip);
    },
    /** Custom period from the statistics header: `{from, to}` ISO, `to` exclusive. */
    selectCustomRange({from, to}) {
      this.preset = null;
      this.setPeriod({operator: "..", value: [from, to]});
    },
    /**
     * Refresh keeps every chip. A preset period moves up to now (only its time chip changes);
     * anything else only reloads the statistics.
     */
    refresh() {
      const key = this.activeRange;
      if (key !== "all" && key !== "custom") {
        const chip = this.presetChip(key);
        this.preset = {key, chip};
        this.setChips({timestamp: chip});
        return;
      }
      this.$refs.stats?.load();
    },
    scrollToTable() {
      this.$refs.tableCard?.$el?.scrollIntoView?.({behavior: "smooth", block: "start"});
    },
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
