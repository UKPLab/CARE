<template>
  <Card
    :title="$t('components.logs.stats.title')"
    collapsable
  >
    <template #headerElements>
      <div class="d-flex align-items-center gap-2">
        <div
          class="btn-group btn-group-sm"
          role="group"
          :aria-label="$t('components.logs.stats.rangeLabel')"
        >
          <BasicButton
            v-for="key in rangeKeys"
            :key="key"
            :class="range === key ? 'btn-secondary' : 'btn-outline-secondary'"
            :title="$t(`components.logs.stats.ranges.${key}`)"
            :text="$t(`components.logs.stats.ranges.${key}`)"
            :aria-pressed="String(range === key)"
            @click="setRange(key)"
          />
        </div>
        <BasicButton
          class="btn-outline-secondary btn-sm"
          icon="arrow-clockwise"
          :title="$t('components.logs.stats.refresh')"
          :disabled="loading"
          @click="load"
        />
      </div>
    </template>
    <template #body>
      <Loading
        v-if="loading && !stats"
        :text="$t('common.loading')"
      />
      <p
        v-else-if="loadError && !stats"
        class="text-body-secondary mb-0"
      >
        {{ loadError }}
      </p>
      <div
        v-else-if="stats"
        :class="{ 'log-stats-stale': loading }"
      >
        <div class="row g-3 mb-3">
          <div
            v-for="tile in tiles"
            :key="tile.key"
            class="col-6 col-xl-3"
          >
            <component
              :is="tile.filter ? 'button' : 'div'"
              :type="tile.filter ? 'button' : null"
              class="log-stats-tile"
              :class="{ 'is-clickable': !!tile.filter }"
              :title="tile.filter ? $t('components.logs.stats.filterHint') : null"
              @click="tile.filter && $emit('filter', tile.filter)"
            >
              <span class="log-stats-tile-label">
                <span
                  v-if="tile.color"
                  class="chart-swatch"
                  :style="{ background: tile.color }"
                />
                {{ tile.label }}
              </span>
              <b
                class="log-stats-tile-value"
                :title="tile.valueTitle || null"
              >{{ tile.value }}</b>
              <small class="log-stats-tile-note">
                <LoadIcon
                  v-if="tile.noteIcon"
                  :icon-name="tile.noteIcon"
                  :size="12"
                />
                {{ tile.note }}
              </small>
            </component>
          </div>
        </div>
        <p class="log-stats-period">
          <LoadIcon
            icon-name="calendar3"
            :size="12"
          />
          {{ $t('components.logs.stats.periodLine', periodRanges) }}
          <span aria-hidden="true">·</span>
          <BasicButton
            class="btn-link btn-sm p-0 align-baseline log-stats-total"
            :title="$t('components.logs.stats.filterHint')"
            :text="totalEntriesText"
            @click="$emit('filter', chips({}))"
          />
        </p>
        <div class="row g-4">
          <div class="col-12 col-xl-7">
            <h3 class="log-stats-heading">{{ $t('components.logs.stats.overTime') }}</h3>
            <LineChart
              :series="lineSeries"
              :labels="bucketLabels"
              :axis-labels="bucketAxisLabels"
              :aria-label="lineSummary"
              :height="190"
              selectable
              :hint="$t('components.logs.stats.filterHint')"
              @select="onPointSelect"
            />
          </div>
          <div class="col-12 col-xl-5">
            <h3 class="log-stats-heading">{{ $t('components.logs.stats.byService') }}</h3>
            <BarList
              :series="barSeries"
              :rows="serviceRows"
              selectable
              :hint="$t('components.logs.stats.filterHint')"
              :empty-text="$t('components.logs.stats.empty')"
              @select="onServiceSelect"
            />
          </div>
        </div>
      </div>
    </template>
  </Card>
</template>

<script>
import Card from "@/basic/dashboard/card/Card.vue";
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";
import Loading from "@/basic/Loading.vue";
import LineChart from "@/basic/chart/LineChart.vue";
import BarList from "@/basic/chart/BarList.vue";
import { resolveApiMessage } from "@/assets/utils";

const RANGE_KEYS = ["24h", "7d", "30d", "365d"];
const ERROR_COLOR = "var(--chart-error)";
const WARN_COLOR = "var(--chart-warn)";

/**
 * Statistics above the log table: error and warning counts against the previous period, the
 * trend over time and errors by service.
 *
 * Everything is aggregated on the server (logStatsGet, Log.getStats), so this works on a large
 * log table. Clicking a count, a service or a point of the chart emits `filter` with search chips
 * for the log table, limited to the exact time they count (one `timestamp` range chip).
 *
 * @author Andrii Nikitin
 */
export default {
  name: "LogStats",
  components: {Card, BasicButton, LoadIcon, Loading, LineChart, BarList},
  emits: ["filter"],
  data() {
    return {
      rangeKeys: RANGE_KEYS,
      range: "7d",
      stats: null,
      loading: false,
      loadError: "",
      requestId: 0,
    };
  },
  computed: {
    locale() {
      return this.$i18n?.locale || undefined;
    },
    tiles() {
      const {totals, previous, top} = this.stats;
      return [
        {
          key: "error",
          label: this.$t('components.logs.stats.errors'),
          color: ERROR_COLOR,
          value: this.formatNumber(totals.error),
          ...this.deltaNote(totals.error, previous.error),
          filter: this.chips({level: {operator: "=", value: "error"}}),
        },
        {
          key: "warn",
          label: this.$t('components.logs.stats.warnings'),
          color: WARN_COLOR,
          value: this.formatNumber(totals.warn),
          ...this.deltaNote(totals.warn, previous.warn),
          filter: this.chips({level: {operator: "=", value: "warn"}}),
        },
        this.leaderTile("error", top?.error),
        this.leaderTile("warn", top?.warn),
      ];
    },
    /** `{ current, previous }` of the period as readable ranges ("24 Nov, 11:48 – 1 Dec, 11:48"). */
    periodRanges() {
      const from = new Date(this.stats.from);
      const to = new Date(this.stats.to);
      const previousFrom = new Date(from.getTime() - (to.getTime() - from.getTime()));
      const options = {
        "24h": {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"},
        "7d": {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"},
        "30d": {day: "numeric", month: "short"},
        "365d": {day: "numeric", month: "short", year: "numeric"},
      }[this.stats.range];
      const format = (date) => date.toLocaleString(this.locale, options);
      return {
        current: `${format(from)} – ${format(to)}`,
        previous: `${format(previousFrom)} – ${format(from)}`,
      };
    },
    totalEntriesText() {
      const {totals} = this.stats;
      return this.$t('components.logs.stats.totalEntries', {
        count: this.formatNumber(totals.all),
        info: this.formatNumber(totals.info),
        debug: this.formatNumber(totals.debug),
      });
    },
    bucketDates() {
      return this.stats.series.map((point) => this.parseLocal(point.t));
    },
    bucketLabels() {
      const bucket = this.stats.bucket;
      return this.bucketDates.map((date) => {
        if (bucket === "week") {
          return this.$t('components.logs.stats.weekOf', {
            date: date.toLocaleDateString(this.locale, {day: "numeric", month: "short", year: "numeric"}),
          });
        }
        if (bucket === "day") {
          return date.toLocaleDateString(this.locale, {weekday: "short", day: "numeric", month: "short"});
        }
        return date.toLocaleString(this.locale, {
          weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
        });
      });
    },
    bucketAxisLabels() {
      const options = this.range === "24h"
        ? {hour: "2-digit", minute: "2-digit"}
        : this.range === "365d"
          ? {month: "short", year: "numeric"}
          : {day: "numeric", month: "short"};
      return this.bucketDates.map((date) => (this.range === "24h"
        ? date.toLocaleTimeString(this.locale, options)
        : date.toLocaleDateString(this.locale, options)));
    },
    lineSeries() {
      return [
        {
          key: "error",
          label: this.$t('components.logs.stats.errors'),
          color: ERROR_COLOR,
          values: this.stats.series.map((point) => point.error),
        },
        {
          key: "warn",
          label: this.$t('components.logs.stats.warnings'),
          color: WARN_COLOR,
          // Dashed as a second cue next to colour.
          dashed: true,
          values: this.stats.series.map((point) => point.warn),
        },
      ];
    },
    lineSummary() {
      return this.$t('components.logs.stats.chartSummary', {
        errors: this.formatNumber(this.stats.totals.error),
        warnings: this.formatNumber(this.stats.totals.warn),
      });
    },
    barSeries() {
      return [
        {key: "error", label: this.$t('components.logs.stats.errors'), color: ERROR_COLOR},
        {key: "warn", label: this.$t('components.logs.stats.warnings'), color: WARN_COLOR},
      ];
    },
    serviceRows() {
      return this.stats.services.map((row) => ({
        key: row.other ? "__other" : (row.service ?? "__none"),
        label: row.other
          ? this.$t('components.logs.stats.otherServices', {count: row.other})
          : this.serviceName(row.service),
        values: {error: row.error, warn: row.warn},
        other: !!row.other,
        service: row.service,
      }));
    },
  },
  mounted() {
    this.load();
  },
  methods: {
    setRange(key) {
      if (this.range === key) return;
      this.range = key;
      this.load();
    },
    load() {
      const requestId = ++this.requestId;
      this.loading = true;
      this.loadError = "";
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      this.$socket.emit("logStatsGet", {range: this.range, timeZone}, (res) => {
        // A newer range was asked for meanwhile; drop this answer.
        if (requestId !== this.requestId) return;
        this.loading = false;
        if (!res?.success) {
          this.loadError = resolveApiMessage(res) || this.$t('components.logs.stats.loadFailed');
          this.eventBus.emit("toast", {
            title: this.$t('components.logs.stats.loadFailed'),
            message: resolveApiMessage(res),
            variant: "danger",
          });
          return;
        }
        this.stats = res.data;
      });
    },
    /** Search chips for the log table, limited to the exact period of the statistics. */
    chips(columnFilters) {
      return {...columnFilters, ...this.timeChips(this.stats.from, this.stats.to)};
    },
    /** `Time between` chip (Log.vue schema) for an exact time window, `to` exclusive. */
    timeChips(from, to) {
      return {timestamp: {operator: "..", value: [from, to]}};
    },
    serviceChips(service, level = null) {
      return this.chips({
        // `null` in a list matches rows without a service.
        service: service === null ? {operator: "=", value: [null]} : {operator: "=", value: service},
        level: level ? {operator: "=", value: level} : {operator: "%", value: ["error", "warn"]},
      });
    },
    /** Point of the time chart: its errors and warnings, limited to the time it covers. */
    onPointSelect(index) {
      const point = this.stats.series[index];
      if (!point) return;
      this.$emit("filter", {
        level: {operator: "%", value: ["error", "warn"]},
        ...this.timeChips(point.start, point.end),
      });
    },
    onServiceSelect(row) {
      if (row.other) {
        // "Other services" = none of the listed ones: `!=` with the list (`null` = no service).
        const listed = this.stats.services.filter((entry) => !entry.other).map((entry) => entry.service);
        this.$emit("filter", this.chips({
          service: {operator: "!=", value: listed},
          level: {operator: "%", value: ["error", "warn"]},
        }));
        return;
      }
      this.$emit("filter", this.serviceChips(row.service));
    },
    serviceName(service) {
      return service || this.$t('components.logs.stats.noService');
    },
    /**
     * Change against the previous period of the same length.
     * @returns {{note: string, noteIcon: string|null}}
     */
    deltaNote(current, previous) {
      const period = this.$t(`components.logs.stats.periods.${this.stats.range}`);
      if (current === previous) {
        return {note: this.$t('components.logs.stats.deltaSame', {period}), noteIcon: "dash"};
      }
      if (previous === 0) {
        return {note: this.$t('components.logs.stats.deltaNew', {period}), noteIcon: "arrow-up-right"};
      }
      const percent = Math.round(((current - previous) / previous) * 100);
      const change = `${percent > 0 ? "+" : ""}${percent.toLocaleString(this.locale)}%`;
      return {
        note: this.$t('components.logs.stats.delta', {change, period}),
        noteIcon: percent > 0 ? "arrow-up-right" : "arrow-down-right",
      };
    },
    /**
     * Tile of the service with the most errors or warnings; a click shows its rows of that level.
     * @param {"error"|"warn"} level
     * @param {{service: string|null, count: number}|null} leader from the server (all services)
     */
    leaderTile(level, leader) {
      const isError = level === "error";
      const name = leader ? this.serviceName(leader.service) : "";
      return {
        key: `top-${level}`,
        label: this.$t(isError ? 'components.logs.stats.topService' : 'components.logs.stats.topWarnService'),
        value: leader ? name : this.$t(isError ? 'components.logs.stats.noErrors' : 'components.logs.stats.noWarnings'),
        valueTitle: leader ? name : null,
        note: leader
          ? this.$t(isError ? 'components.logs.stats.topServiceNote' : 'components.logs.stats.topWarnServiceNote', {
            count: this.formatNumber(leader.count),
          })
          : "",
        filter: leader ? this.serviceChips(leader.service, level) : null,
      };
    },
    /** `YYYY-MM-DDTHH:MM` in the viewer's zone (server buckets) as a local Date. */
    parseLocal(text) {
      const [day, time = "00:00"] = String(text).split("T");
      const [year, month, date] = day.split("-").map(Number);
      const [hour, minute] = time.split(":").map(Number);
      return new Date(year, month - 1, date, hour, minute);
    },
    formatNumber(value) {
      return Number(value || 0).toLocaleString(this.locale);
    },
  },
};
</script>

<style scoped>
.log-stats-stale {
  opacity: 0.6;
  transition: opacity 0.2s;
}

.log-stats-tile {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  width: 100%;
  height: 100%;
  padding: 0.75rem 1rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--bs-border-radius);
  background: var(--bs-body-bg);
  color: var(--bs-body-color);
  text-align: left;
}

.log-stats-tile.is-clickable {
  cursor: pointer;
}

.log-stats-tile.is-clickable:hover,
.log-stats-tile.is-clickable:focus-visible {
  background: var(--bs-tertiary-bg);
}

.log-stats-tile-label {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  color: var(--bs-secondary-color);
  font-size: 0.8125rem;
}

.log-stats-tile-value {
  overflow: hidden;
  font-size: 1.5rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-stats-tile-note {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--bs-secondary-color);
}

.log-stats-period {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  margin: -0.25rem 0 1rem;
  color: var(--bs-secondary-color);
  font-size: 0.8125rem;
}

.log-stats-total {
  font-size: inherit;
}

.log-stats-heading {
  margin-bottom: 0.5rem;
  font-size: 0.9375rem;
  font-weight: 600;
}

.log-stats-hint {
  margin-bottom: 0.5rem;
  color: var(--bs-secondary-color);
  font-size: 0.8125rem;
}
</style>
