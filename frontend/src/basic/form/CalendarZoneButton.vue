<template>
  <div class="care-cal__zone-wrap">
    <button
      ref="zoneButton"
      type="button"
      class="care-cal__zone"
      :class="{ 'is-custom': !zone.isDevice }"
      :title="$t('common.datePicker.zones.change')"
      :aria-label="`${$t('common.datePicker.zones.change')}: ${[zone.name, zone.label, zone.offset].filter(Boolean).join(', ')}`"
      @click="$emit('open')"
    >
      <LoadIcon class="care-cal__zone-icon" icon-name="globe2" :size="15" />
      <span class="care-cal__zone-text">
        <span class="care-cal__zone-name">{{ zone.name || zone.label }}</span>
        <span class="care-cal__zone-meta">
          {{ [
            zone.name ? zone.label : '',
            zone.observesDst ? (zone.isDst ? $t('common.datePicker.summerTime') : $t('common.datePicker.winterTime')) : '',
            zone.isDevice ? '' : $t('common.datePicker.zones.custom'),
          ].filter(Boolean).join(' · ') }}
        </span>
      </span>
      <span
        class="care-cal__zone-offset"
        :class="{ 'is-summer': zone.observesDst && zone.isDst, 'is-winter': zone.observesDst && !zone.isDst }"
      >
        <LoadIcon
          v-if="zone.observesDst"
          class="care-cal__season-icon"
          :icon-name="zone.isDst ? 'sun' : 'snow'"
          :size="11"
        />
        {{ zone.offset }}
        <LoadIcon class="care-cal__zone-caret" icon-name="chevron-expand" :size="10" />
      </span>
    </button>

    <div
      v-if="zone.notice"
      class="care-cal__zone-note"
      role="status"
    >
      <LoadIcon class="care-cal__zone-note-icon" icon-name="arrow-repeat" :size="11" />
      <span>{{ zone.notice }}</span>
    </div>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";

/**
 * Time zone row under the CalendarPanel time row: zone name, offset with a summer/winter mark,
 * and a short note when the zone changes its clock. Clicking it asks the panel to open the zone list.
 */
export default {
  name: "CalendarZoneButton",
  components: {LoadIcon},
  props: {
    /** {id, label, name, offset, observesDst, isDst, isDevice, at, notice}, see CalendarPanel. */
    zone: {type: Object, required: true},
  },
  emits: ["open"],
  methods: {
    /** Focus the button (the panel calls this when the zone list closes). */
    focus(options) {
      this.$refs.zoneButton?.focus(options);
    },
  },
};
</script>

<style scoped>
/* ---------- Time zone ---------- */
.care-cal__zone-wrap {
  display: flex;
  flex-direction: column;
  gap: .4rem;
  margin-top: .6rem;
}

.care-cal__zone {
  display: flex;
  align-items: center;
  gap: .6rem;
  width: 100%;
  min-width: 0;
  padding: .45rem .6rem;
  font: inherit;
  text-align: left;
  color: inherit;
  background: var(--bs-tertiary-bg);
  border: 1px solid transparent;
  border-radius: var(--care-radius-md);
  cursor: pointer;
  transition: background-color var(--care-dur-fast) var(--care-ease), border-color var(--care-dur-fast) var(--care-ease);
}

.care-cal__zone:hover {
  border-color: var(--bs-border-color);
}

.care-cal__zone:hover .care-cal__zone-offset,
.care-cal__zone.is-custom .care-cal__zone-offset {
  color: var(--care-primary);
  border-color: var(--care-primary);
}

.care-cal__zone:focus-visible {
  outline: none;
  box-shadow: var(--care-focus-ring);
}

.care-cal__zone-caret {
  margin-left: -.1rem;
  opacity: .7;
}

.care-cal__zone-icon {
  flex: 0 0 auto;
  color: var(--bs-secondary-color);
}

.care-cal__zone-text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  line-height: 1.25;
}

.care-cal__zone-name,
.care-cal__zone-meta {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.care-cal__zone-name {
  font-size: .8rem;
  font-weight: 600;
  color: var(--bs-body-color);
}

.care-cal__zone-meta {
  font-size: .7rem;
  color: var(--bs-secondary-color);
}

.care-cal__zone-offset {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: .3rem;
  padding: .15rem .5rem;
  font-size: .75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--bs-body-color);
  background: var(--bs-body-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-pill);
}

.care-cal__zone-offset.is-summer .care-cal__season-icon {
  color: #e8a10c;
}

.care-cal__zone-offset.is-winter .care-cal__season-icon {
  color: #3a8bd6;
}

.care-cal__zone-note {
  display: flex;
  align-items: flex-start;
  gap: .45rem;
  padding: .4rem .6rem;
  font-size: .75rem;
  line-height: 1.35;
  color: var(--bs-body-color);
  background: color-mix(in srgb, var(--bs-warning) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--bs-warning) 40%, transparent);
  border-radius: var(--care-radius-md);
}

.care-cal__zone-note-icon {
  flex: 0 0 auto;
  margin-top: .2rem;
  color: var(--bs-warning-text-emphasis);
}

@media (prefers-reduced-motion: reduce) {
  .care-cal__zone {
    transition: none;
  }
}
</style>
