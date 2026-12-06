<template>
  <div class="d-flex justify-content-between align-items-center mb-3">
    <h2 class="assessment-heading mb-0">{{ $t('assessment.title') }}</h2>
    <div class="d-flex align-items-center gap-2">
      <span
          v-if="scores"
          class="badge d-inline-flex align-items-center gap-1"
          :class="complete ? 'bg-success' : 'bg-secondary'"
      >
        <LoadIcon
            v-if="complete"
            icon-name="check-lg"
            :size="12"
        />
        {{ $t('assessment.totalPoints', { points: scores.achieved_points, maxPoints: scores.total_max_points }) }}
      </span>
      <span v-if="readOnly" class="badge bg-secondary">{{ $t('common.readOnly') }}</span>
    </div>
  </div>
</template>

<script>
/**
 * Title of an assessment with its total points
 *
 * The points badge turns green once every criterion is saved (or the assessment is read-only).
 *
 * @author Akash Gundapuneni, Dennis Zyska
 */
import LoadIcon from "@/basic/Icon.vue";

export default {
  name: "AssessmentScoreSummary",
  components: {LoadIcon},
  props: {
    // Result of calculateAssessmentScore; null hides the points
    scores: {type: Object, default: null},
    complete: {type: Boolean, default: false},
    readOnly: {type: Boolean, default: false},
  },
};
</script>

<style scoped>
.assessment-heading {
  font-size: 1rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.25;
  color: var(--bs-emphasis-color);
}
</style>
