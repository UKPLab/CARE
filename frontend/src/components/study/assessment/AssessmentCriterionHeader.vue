<template>
  <div
      ref="criterionHeader"
      class="d-flex justify-content-between align-items-center py-2"
      style="cursor: pointer"
      role="button"
      tabindex="0"
      :aria-expanded="isExpanded"
      :aria-controls="panelId"
      @click="$emit('toggle')"
      @keydown.enter.exact.prevent="$emit('toggle')"
      @keydown.space.exact.prevent="$emit('toggle')"
  >
    <div class="d-flex align-items-center">
      <span class="criterion-icon me-2">
        <LoadIcon
            :icon-name="isExpanded ? 'chevron-down' : 'chevron-right'"
            :size="14"
        />
      </span>
      <span class="criterion-name">
        {{ criterion.name || $t('assessment.criteria.unnamedCriterion') }}
      </span>
    </div>

    <div class="d-flex align-items-center">
      <span
          v-if="criterion.description || criterion.scoring"
          class="info-icon-wrap"
          @click.stop
      >
        <BasicButton
            class="btn-icon btn-sm info-icon"
            :aria-label="$t('assessment.criteria.infoAbout', { name: criterion.name })"
            :aria-pressed="infoPressed"
            :props="{ criterionName: criterion.name }"
            @click="$emit('toggle-info-panel-pin', criterion)"
            @mouseenter="$emit('open-info-panel', criterion)"
            @mouseleave="$emit('close-info-panel')"
        >
          <LoadIcon icon-name="info-circle" :size="14"/>
        </BasicButton>
      </span>

      <span
          class="badge d-inline-flex align-items-center gap-1"
          :class="(readOnly || isSaved) ? 'bg-success' : 'bg-secondary'"
      >
        <LoadIcon
            v-if="readOnly || isSaved"
            icon-name="check-lg"
            :size="12"
        />
        {{ displayScore }}<template v-if="scoreMax != null">/{{ scoreMax }}</template>
      </span>
    </div>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";
import BasicButton from "@/basic/Button.vue";

/**
 * Header row of a criterion: name, info button and score. A click, Enter or Space opens and closes the criterion.
 *
 * @author Akash Gundapuneni, Dennis Zyska
 */
export default {
  name: "AssessmentCriterionHeader",
  components: {LoadIcon, BasicButton},
  props: {
    criterion: {type: Object, required: true},
    isExpanded: {type: Boolean, default: false},
    panelId: {type: String, required: true},
    displayScore: {type: Number, default: 0},
    readOnly: {type: Boolean, default: false},
    isSaved: {type: Boolean, default: false},
    // The info panel is pinned to this criterion
    infoPressed: {type: Boolean, default: false},
  },
  emits: ["toggle", "toggle-info-panel-pin", "open-info-panel", "close-info-panel"],
  computed: {
    scoreMax() {
      const values = (this.criterion?.scoring || [])
        .map((option) => Number(option.score ?? option.points))
        .filter((value) => !Number.isNaN(value));
      return values.length ? Math.max(...values) : null;
    },
  },
  methods: {
    focus() {
      this.$refs.criterionHeader?.focus();
    },
  },
};
</script>

<style scoped>
.criterion-icon {
  color: var(--bs-secondary-color);
  transition: transform 0.2s ease;
}

.criterion-name {
  font-weight: 400;
  font-size: .875rem;
  color: var(--bs-body-color);
}

.info-icon-wrap {
  display: inline-flex;
}
</style>
