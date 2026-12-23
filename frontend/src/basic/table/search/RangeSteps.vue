<template>
  <!-- mousedown is cancelled so the search input keeps focus -->
  <div
    class="token-range-head"
    @mousedown.prevent
  >
    <!-- On the TO step: the start picked before, above the TO title; click to pick it again -->
    <button
      v-if="step === 'to'"
      type="button"
      class="token-range-from"
      :title="$t('common.change')"
      @click="$emit('edit-from')"
    >
      <span class="token-range-from-label">{{ $t('common.rangeFrom') }}</span>
      {{ fromLabel }}
      <LoadIcon
        icon-name="pencil"
        :size="10"
      />
    </button>
    <span class="token-range-step">{{ step === 'from' ? $t('common.rangeFrom') : $t('common.rangeTo') }}</span>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";

/**
 * Step of a time range in the table search: a clear FROM or TO title, so it is obvious which end
 * is being picked. On the TO step the picked start is shown and can be clicked to pick it again.
 */
export default {
  name: "TableSearchRangeSteps",
  components: {LoadIcon},
  props: {
    /** "from" or "to" */
    step: {
      type: String,
      required: true,
    },
    /** The picked start, shown while the end is picked. */
    fromLabel: {
      type: String,
      required: false,
      default: "",
    },
  },
  emits: ["edit-from"],
};
</script>

<style scoped>
.token-range-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.4rem;
  margin-bottom: 0.6rem;
}

/* The end being picked: filled accent pill, hard to miss */
.token-range-step {
  padding: 0.15rem 0.65rem;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--care-on-primary, #fff);
  background: var(--care-primary);
  border-radius: var(--care-radius-pill);
}

.token-range-from {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.1rem 0.55rem;
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--bs-body-color);
  background: color-mix(in srgb, var(--care-primary) 12%, transparent);
  border: 0;
  border-radius: var(--care-radius-pill);
  cursor: pointer;
}

.token-range-from:hover {
  background: color-mix(in srgb, var(--care-primary) 20%, transparent);
}

.token-range-from-label {
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bs-secondary-color);
}
</style>
