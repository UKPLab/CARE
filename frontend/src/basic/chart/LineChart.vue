<template>
  <div class="line-chart">
    <ul
      v-if="series.length > 1"
      class="chart-legend"
    >
      <li
        v-for="entry in series"
        :key="entry.key"
      >
        <span
          class="chart-swatch chart-swatch-line"
          :class="{ 'is-dashed': entry.dashed }"
          :style="{ color: entry.color }"
        />
        {{ entry.label }}
      </li>
    </ul>
    <div class="line-chart-body">
      <div
        class="line-chart-yaxis"
        aria-hidden="true"
      >
        <small
          v-for="tick in ticks"
          :key="tick.value"
          :style="{ top: tick.top }"
        >{{ formatNumber(tick.value) }}</small>
      </div>
      <div
        class="line-chart-plot"
        role="img"
        :aria-label="ariaLabel"
        :class="{ 'is-selectable': selectable }"
        :style="{ height: `${height}px` }"
        @click="onClick"
        @mousemove="onMove"
        @mouseleave="hoverIndex = null"
      >
        <svg
          :viewBox="`0 0 ${width} ${height}`"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line
            v-for="tick in ticks"
            :key="`grid-${tick.value}`"
            class="line-chart-grid"
            :class="{ 'is-base': tick.value === 0 }"
            x1="0"
            :x2="width"
            :y1="tick.y"
            :y2="tick.y"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            v-for="line in lines"
            :key="line.key"
            class="line-chart-line"
            :class="{ 'is-dashed': line.dashed }"
            :points="line.points"
            :style="{ stroke: line.color }"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <!-- HTML, not SVG: the SVG is stretched, a circle in it would be an ellipse. -->
        <template v-if="hover">
          <i
            class="line-chart-guide"
            :style="{ left: hover.left }"
          />
          <i
            v-for="row in hover.rows"
            :key="row.key"
            class="line-chart-dot"
            :style="{ left: hover.left, top: row.top, background: row.color }"
          />
          <div
            class="chart-tooltip line-chart-tooltip"
            :class="`is-${hover.align}`"
            :style="{ left: hover.left }"
          >
            <span class="chart-tooltip-title">{{ hover.title }}</span>
            <span
              v-for="row in hover.rows"
              :key="row.key"
              class="chart-tooltip-row"
            >
              <span
                class="chart-swatch"
                :style="{ background: row.color }"
              />
              <strong>{{ formatNumber(row.value) }}</strong> {{ row.label }}
            </span>
            <span
              v-if="selectable && hint"
              class="chart-tooltip-title mt-1 mb-0"
            >{{ hint }}</span>
          </div>
        </template>
      </div>
    </div>
    <div
      class="line-chart-xaxis"
      aria-hidden="true"
    >
      <small
        v-for="tick in xTicks"
        :key="tick.index"
        :style="{ left: tick.left }"
        :class="`is-${tick.align}`"
      >{{ tick.label }}</small>
    </div>
  </div>
</template>

<script>
import "./chart.css";

/**
 * Line chart for counts over equal time buckets (one value per bucket and series).
 *
 * The data is already bucketed by the caller (usually on the server). One shared linear y-axis
 * starting at zero, recessive grid, 2px lines, a crosshair tooltip with every series' value for
 * the hovered bucket, and a legend when there is more than one series.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "BasicLineChart",
  props: {
    /**
     * Series to draw, first on top: `{ key, label, color, values, dashed? }`. `color` is any CSS
     * colour (use a token, e.g. `var(--chart-error)`); `values` has one number per bucket.
     */
    series: {
      type: Array,
      required: true,
    },
    /** Tooltip title of every bucket, e.g. "Mon, 3 Mar, 14:00". */
    labels: {
      type: Array,
      required: true,
    },
    /** Short axis label of every bucket; the first, middle and last are shown. */
    axisLabels: {
      type: Array,
      required: false,
      default: null,
    },
    /** Plot height in px. */
    height: {
      type: Number,
      required: false,
      default: 200,
    },
    /** Emit `select(index)` when a bucket is clicked (the one under the crosshair). */
    selectable: {
      type: Boolean,
      required: false,
      default: false,
    },
    /** Extra tooltip line when `selectable`, e.g. "Click to show them in the table". */
    hint: {
      type: String,
      required: false,
      default: "",
    },
    /** Text alternative of the chart. */
    ariaLabel: {
      type: String,
      required: false,
      default: "",
    },
  },
  emits: ["select"],
  data() {
    // SVG user units on x; the SVG is stretched to the plot box.
    return {width: 1000, padding: 6, hoverIndex: null};
  },
  computed: {
    count() {
      return this.labels.length;
    },
    max() {
      return Math.max(0, ...this.series.flatMap((entry) => entry.values || []));
    },
    /** Round top of the y-axis: 1, 2 or 5 times a power of ten. */
    niceMax() {
      if (this.max <= 0) return 1;
      const power = 10 ** Math.floor(Math.log10(this.max));
      const step = [1, 2, 5, 10].find((factor) => factor * power >= this.max);
      return step * power;
    },
    ticks() {
      return [0, this.niceMax / 2, this.niceMax].map((value) => {
        const y = this.yFor(value);
        return {value, y, top: `${(y / this.height) * 100}%`};
      });
    },
    lines() {
      const last = Math.max(1, this.count - 1);
      return this.series.map((entry) => ({
        ...entry,
        coords: (entry.values || []).map((value, i) => [(i / last) * this.width, this.yFor(value)]),
      })).map((entry) => ({
        ...entry,
        points: entry.coords.map(([x, y]) => `${x},${y}`).join(" "),
      }));
    },
    xTicks() {
      const labels = this.axisLabels || this.labels;
      if (this.count === 0) return [];
      const indexes = [...new Set([0, Math.floor((this.count - 1) / 2), this.count - 1])];
      const last = Math.max(1, this.count - 1);
      return indexes.map((index) => ({
        index,
        label: labels[index],
        left: `${(index / last) * 100}%`,
        align: index === 0 ? "start" : index === this.count - 1 ? "end" : "center",
      }));
    },
    hover() {
      if (this.hoverIndex === null || this.count === 0) return null;
      const i = this.hoverIndex;
      const ratio = this.count > 1 ? i / (this.count - 1) : 0;
      return {
        left: `${ratio * 100}%`,
        align: ratio < 0.25 ? "start" : ratio > 0.75 ? "end" : "center",
        title: this.labels[i],
        rows: this.series.map((entry) => ({
          key: entry.key,
          label: entry.label,
          color: entry.color,
          value: entry.values?.[i] ?? 0,
          top: `${(this.yFor(entry.values?.[i] ?? 0) / this.height) * 100}%`,
        })),
      };
    },
  },
  methods: {
    yFor(value) {
      const span = this.height - 2 * this.padding;
      return this.height - this.padding - (value / this.niceMax) * span;
    },
    formatNumber(value) {
      return Number(value).toLocaleString(this.$i18n?.locale || undefined);
    },
    onClick(event) {
      if (!this.selectable) return;
      this.onMove(event);
      if (this.hoverIndex !== null) this.$emit("select", this.hoverIndex);
    },
    onMove(event) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width === 0 || this.count === 0) return;
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      this.hoverIndex = Math.round(ratio * (this.count - 1));
    },
  },
};
</script>

<style scoped>
.line-chart-body {
  display: flex;
  gap: 0.5rem;
}

.line-chart-yaxis {
  position: relative;
  flex: 0 0 2.5rem;
}

.line-chart-yaxis small {
  position: absolute;
  right: 0;
  transform: translateY(-50%);
  color: var(--bs-secondary-color);
  font-variant-numeric: tabular-nums;
}

.line-chart-plot {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  cursor: crosshair;
}

.line-chart-plot.is-selectable {
  cursor: pointer;
}

.line-chart-plot svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.line-chart-grid {
  stroke: var(--chart-grid);
  stroke-width: 1px;
}

.line-chart-grid.is-base {
  stroke: var(--bs-border-color);
}

.line-chart-line {
  fill: none;
  stroke-width: 2px;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.line-chart-line.is-dashed {
  stroke-dasharray: 5 4;
}

.line-chart-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 1px solid var(--bs-border-color);
}

.line-chart-dot {
  position: absolute;
  width: 8px;
  height: 8px;
  margin: -4px 0 0 -4px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--bs-body-bg);
}

.line-chart-tooltip {
  top: 0;
  transform: translate(-50%, calc(-100% - 6px));
}

.line-chart-tooltip.is-start {
  transform: translate(0, calc(-100% - 6px));
}

.line-chart-tooltip.is-end {
  transform: translate(-100%, calc(-100% - 6px));
}

.line-chart-xaxis {
  position: relative;
  height: 1.25rem;
  margin: 0.25rem 0 0 3rem;
}

.line-chart-xaxis small {
  position: absolute;
  transform: translateX(-50%);
  color: var(--bs-secondary-color);
  white-space: nowrap;
}

.line-chart-xaxis small.is-start {
  transform: none;
}

.line-chart-xaxis small.is-end {
  transform: translateX(-100%);
}
</style>
