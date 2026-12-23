const HOUR_MS = 60 * 60 * 1000;
/** Length of the preset periods; each ends now. */
const PRESET_MS = {
  "24h": 24 * HOUR_MS,
  "7d": 7 * 24 * HOUR_MS,
  "30d": 30 * 24 * HOUR_MS,
  "365d": 365 * 24 * HOUR_MS,
};

/**
 * Page state of a log page with a statistics card (LogStats) above a BackendTable: the Logs and
 * the API logs pages.
 *
 * Statistics and table are one view: the table search (free text + chips) is the only state.
 * LogStats always counts the rows that search matches. Its period buttons set or remove the
 * `Time between` chip and start a new view (other chips are dropped); clicking a count, a group
 * or a chart point adds chips to the current search.
 *
 * The page names its parts with refs: `stats` (LogStats), `table` (BackendTable), `tableCard`
 * (the card around the table), and binds `query`, `activeRange`, and the handlers below.
 *
 * @param {string} timeKey filter key of the table's time chip (e.g. "timestamp")
 * @returns {Object} Vue mixin
 */
export function statsTablePage(timeKey) {
  return {
    data() {
      return {
        // Search the table applies: `{search, columnFilters}` (BackendTable searchChange).
        query: {search: "", columnFilters: {}},
        // Preset period that wrote the current time chip: `{key, chip}`, or null.
        preset: null,
      };
    },
    computed: {
      /**
       * Highlighted period button: no time chip is "all", the chip a preset wrote is that preset,
       * any other time chip (typed, chart point, custom) is "custom".
       */
      activeRange() {
        const chip = this.query.columnFilters[timeKey];
        if (!chip) return "all";
        if (this.preset && JSON.stringify(this.preset.chip) === JSON.stringify(chip)) return this.preset.key;
        return "custom";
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
        this.$refs.table?.applySearch(this.query);
      },
      /** A count, group or chart point in the statistics: narrow the current search. */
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
        this.query = {search: this.query.search, columnFilters: timeChip ? {[timeKey]: timeChip} : {}};
        this.$refs.table?.applySearch(this.query);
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
          this.setChips({[timeKey]: chip});
          return;
        }
        this.$refs.stats?.load();
      },
      scrollToTable() {
        this.$refs.tableCard?.$el?.scrollIntoView?.({behavior: "smooth", block: "start"});
      },
    },
  };
}
