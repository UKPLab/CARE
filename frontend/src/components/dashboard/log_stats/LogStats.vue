<template>
  <Card
    :title="$t(spec.labels.title)"
    collapsable
  >
    <template #headerElements>
      <div class="d-flex flex-wrap align-items-center gap-2">
        <!-- One segmented control: the chosen range is filled with the accent -->
        <div
          class="log-stats-ranges"
          role="group"
          :aria-label="$t('components.logs.stats.rangeLabel')"
        >
          <BasicButton
            v-for="key in rangeKeys"
            :key="key"
            class="log-stats-range"
            :class="{ 'is-active': range === key }"
            :title="$t(`components.logs.stats.ranges.${key}`)"
            :text="$t(`components.logs.stats.ranges.${key}`)"
            :aria-pressed="String(range === key)"
            @click="onRangeClick(key)"
          />
        </div>
        <BasicButton
          class="btn-outline-secondary btn-sm"
          icon="arrow-clockwise"
          :title="$t('components.logs.stats.refresh')"
          :disabled="loading"
          @click="$emit('refresh')"
        />
      </div>
    </template>
    <template #body>
      <div
        v-if="customOpen"
        class="log-stats-custom"
      >
        <div class="row g-3 align-items-end">
          <div class="col-12 col-md-5">
            <small class="text-body-secondary">{{ $t('common.rangeFrom') }}</small>
            <DatetimePicker
              :model-value="customFrom"
              :options="{key: 'log-stats-from'}"
              @update:model-value="customFrom = $event || null"
            />
          </div>
          <div class="col-12 col-md-5">
            <small class="text-body-secondary">{{ $t('common.rangeTo') }}</small>
            <DatetimePicker
              :model-value="customTo"
              :options="{key: 'log-stats-to'}"
              @update:model-value="customTo = $event || null"
            />
          </div>
          <div class="col-12 col-md-2 d-flex gap-2 justify-content-md-end">
            <BasicButton
              class="btn-outline-secondary btn-sm"
              :title="$t('common.cancel')"
              :text="$t('common.cancel')"
              @click="customOpen = false"
            />
            <BasicButton
              class="btn-primary btn-sm"
              :title="$t('common.apply')"
              :text="$t('common.apply')"
              :disabled="!customValid"
              @click="applyCustom"
            />
          </div>
        </div>
      </div>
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
          {{ periodText }}
          <span aria-hidden="true">·</span>
          {{ totalEntriesText }}
        </p>
        <div class="row g-4">
          <div class="col-12 col-xl-7">
            <h3 class="log-stats-heading">{{ $t(spec.labels.overTime) }}</h3>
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
            <h3 class="log-stats-heading">{{ $t(spec.labels.byGroup) }}</h3>
            <BarList
              :series="barSeries"
              :rows="groupRows"
              selectable
              :hint="$t('components.logs.stats.filterHint')"
              :empty-text="$t(spec.labels.empty)"
              @select="onGroupSelect"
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
import DatetimePicker from "@/basic/form/DatetimePicker.vue";
import LineChart from "@/basic/chart/LineChart.vue";
import BarList from "@/basic/chart/BarList.vue";
import { resolveApiMessage } from "@/assets/utils";
import { logStatsSpec } from "./statsSpecs.js";

const PRESET_KEYS = ["24h", "7d", "30d", "365d"];
const RANGE_KEYS = [...PRESET_KEYS, "all", "custom"];

/**
 * Statistics of a log table, for exactly the rows its search matches (free text + chips): counts
 * with the change against the previous period of the same length, the trend over time and the
 * counts by group. Aggregated on the server over the table's scope. What is counted, charted and
 * which chips a click adds comes from `spec` (statsSpecs.js): the Logs page (default; errors and
 * warnings by service, logStatsGet) and the API logs page (requests by outcome and route,
 * apiRequestLogStatsGet).
 *
 * The table search is the only state; the page owns it (statsTablePage.js). The period buttons
 * ask the page to set or remove the time chip (`range`, `custom-range`), and clicking a count, a
 * group or a chart point asks it to add chips (`filter`). Any change of the search reloads the
 * statistics.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "LogStats",
  components: {Card, BasicButton, LoadIcon, Loading, DatetimePicker, LineChart, BarList},
  props: {
    /** Search of the table: `{search, columnFilters}`. */
    query: {
      type: Object,
      required: true,
    },
    /** Highlighted period button: a preset key, "all" or "custom". */
    range: {
      type: String,
      required: true,
    },
    /** What to count and show, see statsSpecs.js. */
    spec: {
      type: Object,
      required: false,
      default: () => logStatsSpec,
    },
  },
  emits: ["filter", "range", "custom-range", "refresh"],
  data() {
    return {
      rangeKeys: RANGE_KEYS,
      stats: null,
      loading: false,
      loadError: "",
      requestId: 0,
      customOpen: false,
      customFrom: null,
      customTo: null,
    };
  },
  computed: {
    locale() {
      return this.$i18n?.locale || undefined;
    },
    queryKey() {
      return JSON.stringify(this.query || {});
    },
    customValid() {
      return !!this.customFrom && !!this.customTo
        && new Date(this.customFrom).getTime() < new Date(this.customTo).getTime();
    },
    tiles() {
      return [
        ...this.spec.countTiles.map((tile) => this.countTile(tile)),
        ...this.spec.leaderTiles.map((tile) => this.leaderTile(tile)),
      ];
    },
    dateOptions() {
      return this.stats.bucket === "hour"
        ? {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}
        : {day: "numeric", month: "short", year: "numeric"};
    },
    /** "This period: … , compared with: …"; without a closed period only the first part. */
    periodText() {
      const from = new Date(this.stats.from);
      const to = new Date(this.stats.to);
      const format = (date) => date.toLocaleString(this.locale, this.dateOptions);
      const current = `${format(from)} – ${format(to)}`;
      if (!this.stats.previous) {
        return this.$t('components.logs.stats.periodOnly', {current});
      }
      const previousFrom = new Date(from.getTime() - (to.getTime() - from.getTime()));
      return this.$t('components.logs.stats.periodLine', {
        current,
        previous: `${format(previousFrom)} – ${format(from)}`,
      });
    },
    totalEntriesText() {
      return this.$t(this.spec.labels.totalEntries, this.spec.totalParams(this.stats.totals, this.formatNumber));
    },
    bucketDates() {
      return this.stats.series.map((point) => this.parseLocal(point.t));
    },
    bucketLabels() {
      return this.bucketDates.map((date) => {
        switch (this.stats.bucket) {
          case "month":
            return date.toLocaleDateString(this.locale, {month: "long", year: "numeric"});
          case "week":
            return this.$t('components.logs.stats.weekOf', {
              date: date.toLocaleDateString(this.locale, {day: "numeric", month: "short", year: "numeric"}),
            });
          case "day":
            return date.toLocaleDateString(this.locale, {weekday: "short", day: "numeric", month: "short"});
          default:
            return date.toLocaleString(this.locale, {
              weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
            });
        }
      });
    },
    bucketAxisLabels() {
      const span = new Date(this.stats.to).getTime() - new Date(this.stats.from).getTime();
      return this.bucketDates.map((date) => {
        if (this.stats.bucket === "hour" && span <= 26 * 60 * 60 * 1000) {
          return date.toLocaleTimeString(this.locale, {hour: "2-digit", minute: "2-digit"});
        }
        if (this.stats.bucket === "month" || this.stats.bucket === "week") {
          return date.toLocaleDateString(this.locale, {month: "short", year: "numeric"});
        }
        return date.toLocaleDateString(this.locale, {day: "numeric", month: "short"});
      });
    },
    lineSeries() {
      return this.spec.series.map((entry) => ({
        key: entry.key,
        label: this.$t(entry.label),
        color: entry.color,
        ...(entry.dashed ? {dashed: true} : {}),
        values: this.stats.series.map((point) => point[entry.key]),
      }));
    },
    lineSummary() {
      return this.$t(this.spec.labels.chartSummary, this.spec.summaryParams(this.stats.totals, this.formatNumber));
    },
    barSeries() {
      return this.spec.series.map((entry) => ({key: entry.key, label: this.$t(entry.label), color: entry.color}));
    },
    groupRows() {
      return this.stats.groups.map((row) => ({
        key: row.other ? "__other" : (row.group ?? "__none"),
        label: row.other
          ? this.$t(this.spec.labels.otherGroups, {count: row.other})
          : this.groupName(row.group),
        values: Object.fromEntries(this.spec.series.map((entry) => [entry.key, row[entry.key]])),
        other: !!row.other,
        group: row.group,
      }));
    },
  },
  watch: {
    // Every change of the table search (chips, text, period) reloads the statistics.
    queryKey() {
      this.load();
    },
  },
  mounted() {
    this.load();
  },
  methods: {
    load() {
      const requestId = ++this.requestId;
      this.loading = true;
      this.loadError = "";
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      this.$socket.emit(this.spec.event, {query: this.query, timeZone}, (res) => {
        // A newer search was asked for meanwhile; drop this answer.
        if (requestId !== this.requestId) return;
        this.loading = false;
        if (!res?.success) {
          this.loadError = resolveApiMessage(res) || this.$t(this.spec.labels.loadFailed);
          this.eventBus.emit("toast", {
            title: this.$t(this.spec.labels.loadFailed),
            message: resolveApiMessage(res),
            variant: "danger",
          });
          return;
        }
        this.stats = res.data;
      });
    },
    onRangeClick(key) {
      if (key === "custom") {
        // Start from the period on screen.
        this.customFrom = this.stats?.from || null;
        this.customTo = this.stats?.to || null;
        this.customOpen = !this.customOpen;
        return;
      }
      this.customOpen = false;
      this.$emit("range", key);
    },
    applyCustom() {
      if (!this.customValid) return;
      this.customOpen = false;
      this.$emit("custom-range", {
        from: new Date(this.customFrom).toISOString(),
        to: new Date(this.customTo).toISOString(),
      });
    },
    /** Point of the time chart: the time chip narrowed to that point (plus the spec's chips). */
    onPointSelect(index) {
      const point = this.stats.series[index];
      if (!point) return;
      this.$emit("filter", {
        ...this.spec.pointChips,
        [this.spec.timeKey]: {operator: "..", value: [point.start, point.end]},
      });
    },
    onGroupSelect(row) {
      if (row.other) {
        // The "other" row = none of the listed groups (`null` = no value).
        const listed = this.stats.groups.filter((entry) => !entry.other).map((entry) => entry.group);
        this.$emit("filter", this.spec.otherGroupChips(listed));
        return;
      }
      this.$emit("filter", this.spec.groupChips(row.group));
    },
    groupName(group) {
      return group || this.$t(this.spec.labels.noGroup);
    },
    /**
     * Tile of one total with its change against the previous period; a click adds its chips.
     * @param {Object} tile entry of spec.countTiles
     */
    countTile(tile) {
      return {
        key: tile.key,
        label: this.$t(tile.label),
        color: tile.color || null,
        value: this.formatNumber(this.stats.totals[tile.key]),
        ...this.deltaNote(tile.key),
        filter: tile.chips || null,
      };
    },
    /**
     * Change against the previous period of the same length; nothing without a closed period
     * ("all time", or a time chip open at one end).
     * @param {string} key key of totals / previous
     * @returns {{note: string, noteIcon: string|null}}
     */
    deltaNote(key) {
      if (!this.stats.previous) return {note: "", noteIcon: null};
      const current = this.stats.totals[key];
      const previous = this.stats.previous[key];
      const preset = PRESET_KEYS.includes(this.range);
      const period = preset ? this.$t(`components.logs.stats.periods.${this.range}`) : "";
      const textKey = (name) => `components.logs.stats.${name}${preset ? "" : "Any"}`;
      if (current === previous) {
        return {note: this.$t(textKey("deltaSame"), {period}), noteIcon: "dash"};
      }
      if (previous === 0) {
        return {note: this.$t(textKey("deltaNew"), {period}), noteIcon: "arrow-up-right"};
      }
      const percent = Math.round(((current - previous) / previous) * 100);
      const change = `${percent > 0 ? "+" : ""}${percent.toLocaleString(this.locale)}%`;
      return {
        note: this.$t(textKey("delta"), {change, period}),
        noteIcon: percent > 0 ? "arrow-up-right" : "arrow-down-right",
      };
    },
    /**
     * Tile of the group leading one count (e.g. the service with the most errors); a click
     * narrows the table to it.
     * @param {Object} tile entry of spec.leaderTiles; the leader is `stats.top[tile.key]`
     */
    leaderTile(tile) {
      const leader = this.stats.top?.[tile.key] || null;
      const name = leader ? this.groupName(leader.group) : "";
      return {
        key: `top-${tile.key}`,
        label: this.$t(tile.label),
        value: leader ? name : this.$t(tile.none),
        valueTitle: leader ? name : null,
        note: leader ? this.$t(tile.note, {count: this.formatNumber(leader.count)}) : "",
        filter: leader ? tile.chips(leader.group) : null,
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
.log-stats-ranges {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 2px;
  background: var(--bs-tertiary-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-pill, 50rem);
}

.log-stats-range {
  padding: 0.2rem 0.7rem;
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 1.5;
  color: var(--bs-secondary-color);
  background: transparent;
  border: 0;
  border-radius: var(--care-radius-pill, 50rem);
  box-shadow: none;
}

.log-stats-range:hover:not(.is-active),
.log-stats-range:focus-visible:not(.is-active) {
  color: var(--bs-body-color);
  background: var(--care-hover, var(--bs-secondary-bg));
}

.log-stats-range.is-active,
.log-stats-range.is-active:hover {
  font-weight: 600;
  color: var(--care-on-primary, #fff);
  background: var(--care-primary, var(--bs-primary));
}

.log-stats-range:focus-visible {
  outline: none;
  box-shadow: var(--care-focus-ring, 0 0 0 3px rgba(var(--bs-primary-rgb), 0.35));
}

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

.log-stats-custom {
  margin-bottom: 1rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--bs-border-radius);
  background: var(--bs-tertiary-bg);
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
