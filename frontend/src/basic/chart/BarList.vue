<template>
  <div class="bar-list">
    <ul
      v-if="series.length > 1"
      class="chart-legend"
    >
      <li
        v-for="entry in series"
        :key="entry.key"
      >
        <span
          class="chart-swatch"
          :style="{ background: entry.color }"
        />
        {{ entry.label }}
      </li>
    </ul>
    <p
      v-if="rows.length === 0"
      class="chart-empty-note"
    >
      {{ emptyText }}
    </p>
    <ol
      v-else
      class="bar-list-rows"
    >
      <li
        v-for="row in measured"
        :key="row.key"
        class="bar-list-row"
        @mouseenter="hoverKey = row.key"
        @mouseleave="hoverKey = null"
      >
        <component
          :is="selectable && row.selectable !== false ? 'button' : 'div'"
          :type="selectable && row.selectable !== false ? 'button' : null"
          class="bar-list-hit"
          :class="{ 'is-selectable': selectable && row.selectable !== false }"
          :aria-label="row.summary"
          @click="selectable && row.selectable !== false && $emit('select', row.source)"
          @focus="hoverKey = row.key"
          @blur="hoverKey = null"
        >
          <span
            class="bar-list-label"
            :title="row.label"
          >{{ row.label }}</span>
          <span class="bar-list-track">
            <span
              v-for="segment in row.segments"
              :key="segment.key"
              class="bar-list-segment"
              :style="{ width: segment.width, background: segment.color }"
            />
          </span>
          <span class="bar-list-total">{{ formatNumber(row.total) }}</span>
        </component>
        <div
          v-if="hoverKey === row.key"
          class="chart-tooltip bar-list-tooltip"
        >
          <span class="chart-tooltip-title">{{ row.label }}</span>
          <span
            v-for="segment in row.segments"
            :key="segment.key"
            class="chart-tooltip-row"
          >
            <span
              class="chart-swatch"
              :style="{ background: segment.color }"
            />
            <strong>{{ formatNumber(segment.value) }}</strong> {{ segment.label }}
          </span>
          <span
            v-if="hint && selectable && row.selectable !== false"
            class="chart-tooltip-title mt-1"
          >{{ hint }}</span>
        </div>
      </li>
    </ol>
  </div>
</template>

<script>
import "./chart.css";

/**
 * Horizontal bars for a few categories, optionally stacked from several series.
 *
 * All bars share one scale (the largest row total). Segments are separated by a 2px gap, the
 * total is written after the bar in text colour, and hovering a row lists every segment.
 * Rows can be made clickable (`selectable`), e.g. to filter a table by that category.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "BasicBarList",
  props: {
    /** Stack order and colours: `{ key, label, color }`. */
    series: {
      type: Array,
      required: true,
    },
    /**
     * Categories, in display order: `{ key, label, values: { [seriesKey]: number }, selectable? }`.
     * Sort them yourself; the component does not reorder.
     */
    rows: {
      type: Array,
      required: true,
    },
    /** Emit `select(row)` when a row is clicked. */
    selectable: {
      type: Boolean,
      required: false,
      default: false,
    },
    /** Extra line in the tooltip of selectable rows, e.g. "Click to filter the table". */
    hint: {
      type: String,
      required: false,
      default: "",
    },
    emptyText: {
      type: String,
      required: false,
      default: "",
    },
  },
  emits: ["select"],
  data() {
    return {hoverKey: null};
  },
  computed: {
    totals() {
      return this.rows.map((row) => this.series.reduce((sum, entry) => sum + (row.values?.[entry.key] || 0), 0));
    },
    max() {
      return Math.max(1, ...this.totals);
    },
    measured() {
      return this.rows.map((row, index) => {
        const total = this.totals[index];
        const segments = this.series
          .map((entry) => ({
            key: entry.key,
            label: entry.label,
            color: entry.color,
            value: row.values?.[entry.key] || 0,
          }))
          .filter((segment) => segment.value > 0)
          .map((segment) => ({...segment, width: `${(segment.value / this.max) * 100}%`}));
        const parts = segments.map((segment) => `${this.formatNumber(segment.value)} ${segment.label}`);
        return {
          key: row.key,
          label: row.label,
          selectable: row.selectable,
          source: row,
          total,
          segments,
          summary: `${row.label}: ${parts.join(", ") || this.formatNumber(0)}`,
        };
      });
    },
  },
  methods: {
    formatNumber(value) {
      return Number(value).toLocaleString(this.$i18n?.locale || undefined);
    },
  },
};
</script>

<style scoped>
.bar-list-rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.bar-list-row {
  position: relative;
}

.bar-list-hit {
  display: grid;
  grid-template-columns: minmax(6rem, 38%) 1fr auto;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.3rem 0.25rem;
  border: 0;
  border-radius: var(--bs-border-radius-sm);
  background: transparent;
  color: var(--bs-body-color);
  font-size: 0.8125rem;
  text-align: left;
}

.bar-list-hit.is-selectable {
  cursor: pointer;
}

.bar-list-hit.is-selectable:hover,
.bar-list-hit.is-selectable:focus-visible {
  background: var(--bs-tertiary-bg);
}

.bar-list-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar-list-track {
  display: flex;
  gap: 2px;
  height: 0.75rem;
  min-width: 0;
}

.bar-list-segment {
  min-width: 2px;
  height: 100%;
}

.bar-list-segment:last-child {
  border-radius: 0 4px 4px 0;
}

.bar-list-total {
  min-width: 3rem;
  color: var(--bs-secondary-color);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.bar-list-tooltip {
  top: 100%;
  left: 38%;
  margin-top: 2px;
}
</style>
