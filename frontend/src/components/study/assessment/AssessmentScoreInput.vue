<template>
  <select
      v-model.number="scoreProxy"
      class="form-select form-select-sm criterion-score"
      :title="$t('assessment.criteria.changeScore')"
  >
    <option
        v-for="point in pointsDescending"
        :key="point"
        :value="point"
    >
      {{ point }} P
    </option>
  </select>
</template>

<script>
/**
 * Score of a criterion: a list of its points. v-model is the state of the criterion; a new score marks it unsaved.
 *
 * @author Akash Gundapuneni, Dennis Zyska
 */
export default {
  name: "AssessmentScoreInput",
  props: {
    criterion: {type: Object, required: true},
    modelValue: {type: Object, required: true},
  },
  emits: ["update:modelValue"],
  computed: {
    state: {
      get() {
        return this.modelValue || {};
      },
      set(value) {
        this.$emit("update:modelValue", value);
      },
    },
    hasScoringList() {
      return Array.isArray(this.criterion.scoring) && this.criterion.scoring.length > 0;
    },
    availablePoints() {
      // Use scoring list if present
      if (this.hasScoringList) {
        return this.criterion.scoring.map((opt) =>
            opt.points !== undefined ? opt.points : opt.score
        );
      }

      // Fallback: build range from min/max
      const min =
          this.criterion.minPoints !== undefined
              ? this.criterion.minPoints
              : 0;
      const max =
          this.criterion.maxPoints !== undefined
              ? this.criterion.maxPoints
              : this.criterion.maxScore;
      if (max === undefined) return [0];

      const values = [];
      for (let i = min; i <= max; i++) values.push(i);
      return values;
    },
    // Highest first, so the native ArrowUp moves to a higher score
    pointsDescending() {
      return [...this.availablePoints].sort((a, b) => b - a);
    },
    scoreProxy: {
      get() {
        const s = this.state.currentScore;
        if (typeof s === "number") return s;

        // Prefer first scoring option if list exists
        if (this.hasScoringList) {
          const first = this.criterion.scoring[0];
          return first.points !== undefined ? first.points : first.score;
        }

        // Otherwise, fall back to availablePoints
        const pts = this.availablePoints;
        return pts.length ? pts[0] : 0;
      },
      set(val) {
        const num = typeof val === "number" ? val : Number(val);
        this.state = {
          ...this.state,
          currentScore: isNaN(num) ? 0 : num,
          isSaved: false,
        };
      },
    }
  },
};
</script>

<style scoped>
.criterion-score {
  white-space: nowrap;
  width: auto;
  min-width: 4.5rem;
}
</style>
