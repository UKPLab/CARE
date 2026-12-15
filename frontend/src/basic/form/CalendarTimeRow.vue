<template>
  <div
    class="care-cal__time"
    :class="{ 'is-disabled': disabled }"
  >
    <LoadIcon class="care-cal__time-icon" icon-name="clock" :size="15" />
    <div class="care-cal__time-fields" role="group" :aria-label="$t('common.datePicker.time')">
      <input
        v-model="hourText"
        class="care-cal__time-input"
        type="text"
        inputmode="numeric"
        maxlength="2"
        autocomplete="off"
        :disabled="disabled"
        :aria-label="$t('common.datePicker.hour')"
        @keydown.up.prevent="stepTime(1, 0)"
        @keydown.down.prevent="stepTime(-1, 0)"
        @focus="$event.target.select()"
        @change="commitTime"
        @blur="commitTime"
      >
      <span class="care-cal__time-sep" aria-hidden="true">:</span>
      <input
        v-model="minuteText"
        class="care-cal__time-input"
        type="text"
        inputmode="numeric"
        maxlength="2"
        autocomplete="off"
        :disabled="disabled"
        :aria-label="$t('common.datePicker.minute')"
        @keydown.up.prevent="stepTime(0, 5)"
        @keydown.down.prevent="stepTime(0, -5)"
        @focus="$event.target.select()"
        @change="commitTime"
        @blur="commitTime"
      >
    </div>
    <!-- Quick times wrap among themselves; the edit button keeps the right end of the first line -->
    <div class="care-cal__chips">
      <div class="care-cal__presets">
        <button
          v-for="preset in presets"
          :key="preset"
          type="button"
          class="care-cal__chip"
          :class="{ 'is-active': preset === time }"
          :disabled="disabled"
          @click="$emit('update:time', preset)"
        >
          {{ preset }}
        </button>
      </div>
      <button
        ref="editPresets"
        type="button"
        class="care-cal__chip care-cal__chip--edit"
        :title="$t('common.datePicker.presets.edit')"
        :aria-label="$t('common.datePicker.presets.edit')"
        @click="$emit('edit-presets')"
      >
        <LoadIcon icon-name="pencil" :size="11" />
      </button>
    </div>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";

/**
 * Time row under the CalendarPanel days: hour and minute fields (arrow keys step 1 h / 5 min)
 * and the quick-time buttons. The pencil after them asks the panel to open the quick-time editor.
 * Holds no value; changes go out as update:time "HH:MM".
 */
const pad = (n) => String(n).padStart(2, "0");

export default {
  name: "CalendarTimeRow",
  components: {LoadIcon},
  props: {
    /** Selected time "HH:MM" or null. */
    time: {type: String, required: false, default: null},
    /** Quick-time buttons "HH:MM" in display order. */
    presets: {type: Array, required: true},
    /** No day picked yet: fields and quick times are off. */
    disabled: {type: Boolean, required: false, default: false},
  },
  emits: ["update:time", "edit-presets"],
  data() {
    return {
      hourText: "",
      minuteText: "",
    };
  },
  watch: {
    time: {
      immediate: true,
      handler(value) {
        const [h, m] = (value || "").split(":");
        this.hourText = h ?? "";
        this.minuteText = m ?? "";
      },
    },
  },
  methods: {
    /** Focus the pencil (the panel calls this when the quick-time editor closes). */
    focus(options) {
      this.$refs.editPresets?.focus(options);
    },
    /**
     * Write the hour and minute fields back onto the selected day.
     * @returns {void}
     */
    commitTime() {
      if (this.disabled) return;
      const hours = Math.min(23, Math.max(0, parseInt(this.hourText, 10) || 0));
      const minutes = Math.min(59, Math.max(0, parseInt(this.minuteText, 10) || 0));
      const value = `${pad(hours)}:${pad(minutes)}`;
      this.hourText = pad(hours);
      this.minuteText = pad(minutes);
      if (value !== this.time) this.$emit("update:time", value);
    },
    stepTime(hourDelta, minuteDelta) {
      if (this.disabled) return;
      const [h, m] = (this.time || "00:00").split(":").map(Number);
      let total = h * 60 + m + hourDelta * 60 + minuteDelta;
      total = ((total % 1440) + 1440) % 1440;
      this.$emit("update:time", `${pad(Math.floor(total / 60))}:${pad(total % 60)}`);
    },
  },
};
</script>

<style scoped>
.care-cal__chip:focus-visible {
  outline: none;
  box-shadow: var(--care-focus-ring);
}

/* ---------- Time ---------- */
.care-cal__time {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: .5rem .75rem;
  margin-top: .75rem;
  padding-top: .75rem;
  border-top: 1px solid var(--bs-border-color-translucent);
  transition: opacity 150ms ease;
}

.care-cal__time.is-disabled {
  opacity: .5;
}

.care-cal__time-icon {
  color: var(--bs-secondary-color);
}

.care-cal__time-fields {
  display: inline-flex;
  align-items: center;
  gap: .15rem;
  padding: 0 .35rem;
  background: var(--bs-body-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-md);
}

.care-cal__time-fields:focus-within {
  border-color: var(--care-primary);
  box-shadow: var(--care-focus-ring);
}

.care-cal__time-input {
  width: 2rem;
  padding: .3rem 0;
  text-align: center;
  font-size: .95rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--bs-body-color);
  background: transparent;
  border: 0;
  outline: none;
}

.care-cal__time-sep {
  font-weight: 600;
  color: var(--bs-secondary-color);
}

.care-cal__chips {
  display: flex;
  align-items: flex-start;
  flex: 1 1 100%;
  gap: .25rem;
  min-width: 0;
}

.care-cal__presets {
  display: flex;
  flex-wrap: wrap;
  flex: 1 1 auto;
  gap: .25rem;
  min-width: 0;
}

.care-cal__chip {
  padding: .15rem .4rem;
  font-size: .75rem;
  font-variant-numeric: tabular-nums;
  color: var(--bs-secondary-color);
  background: transparent;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-pill);
  cursor: pointer;
  transition: background-color var(--care-dur-fast) var(--care-ease), color var(--care-dur-fast) var(--care-ease);
}

.care-cal__chip:hover:not(:disabled) {
  color: var(--bs-body-color);
  background: var(--bs-tertiary-bg);
}

.care-cal__chip.is-active {
  color: var(--care-primary);
  border-color: var(--care-primary);
}

.care-cal__chip:disabled {
  cursor: not-allowed;
}

.care-cal__chip--edit {
  flex: 0 0 auto;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.9rem;
  padding: .15rem 0;
  border-style: dashed;
}

.care-cal__chip--edit:hover {
  color: var(--care-primary);
  border-color: var(--care-primary);
  border-style: solid;
}

@media (prefers-reduced-motion: reduce) {
  .care-cal__chip,
  .care-cal__time {
    transition: none;
  }
}
</style>
