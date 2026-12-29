<template>
  <div class="mb-3 point-bound">
    <div class="row g-3">
      <div
        v-for="bound in bounds"
        :key="bound.name"
        class="col-6"
        :class="{ 'text-end': bound.name === 'max' }"
      >
        <div
          class="form-check mb-1"
          :class="{ 'form-check-reverse': bound.name === 'max' }"
        >
          <input
            :id="`${fieldId}-${bound.name}-active`"
            type="checkbox"
            class="form-check-input"
            :checked="bound.active"
            :disabled="readonly"
            @change="emitChange({ [`${bound.name}Active`]: $event.target.checked })"
          />
          <label
            :for="`${fieldId}-${bound.name}-active`"
            class="form-check-label"
          >{{ bound.label }}</label>
        </div>
        <input
          :id="`${fieldId}-${bound.name}`"
          type="number"
          step="any"
          class="form-control point-bound-number"
          :class="{ 'is-invalid': bound.error, 'ms-auto': bound.name === 'max' }"
          :value="bound.value"
          :disabled="readonly || !bound.active"
          :aria-label="bound.label"
          :aria-invalid="bound.error ? 'true' : undefined"
          :aria-describedby="bound.error ? `${fieldId}-bounds-error` : undefined"
          @input="emitChange({ [`${bound.name}Points`]: parsePoints($event.target.value) })"
          @blur="$emit('touch', `${bound.name}Points`)"
        />
      </div>
    </div>
    <!-- one full-width area for the messages of both bounds, so a long message does not wrap under a narrow input -->
    <div
      v-if="errors.length"
      :id="`${fieldId}-bounds-error`"
      class="invalid-feedback d-block point-bound-errors"
    >
      <div
        v-for="message in errors"
        :key="message"
      >
        {{ message }}
      </div>
    </div>
    <FormSlider
      class="mt-2 point-bound-slider"
      :options="sliderOptions"
      :model-value="sliderValue"
      @update:model-value="onSlider"
    />
    <div class="d-flex justify-content-between small text-muted point-bound-range">
      <span>{{ range.min }}</span>
      <span v-if="!minActive && !maxActive">{{ $t("assessmentManagement.bounds.inactive") }}</span>
      <span>{{ range.max }}</span>
    </div>
  </div>
</template>

<script>
/**
 * The optional point bounds (minimum and maximum) of a criterion or rubric: a checkbox and a number input for
 * each bound (minimum on the left, maximum on the right), one shared slider below them (CARE's FormSlider in range
 * mode) and the ends of the slider's scale below it. Both bounds active: two thumbs; one active: one thumb; none:
 * only the track, and no bound is enforced (the form sends `null`). The inputs and the thumbs follow each other; a
 * thumb dragged past the other one makes it the other end (both inputs change). Negative and decimal values are
 * allowed; the slider range grows with the entered values (pointBounds.js) and never clamps them. A typed
 * minimum above the maximum is kept and reported by the form validation, in the message area below both inputs.
 * With `readonly` everything is disabled.
 *
 * @author Eyad Mohamed
 */
import FormSlider from "@/basic/form/Slider.vue";
import { parsePoints } from "@/components/dashboard/assessments/assessmentValidation.js";
import { sliderRange, sliderStep } from "@/components/dashboard/assessments/pointBounds.js";

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

export default {
  name: "PointBoundField",
  components: { FormSlider },
  props: {
    /** Prefix of the element ids, e.g. "criterion" gives "criterion-min", "criterion-max-active" */
    fieldId: { type: String, required: true },
    minActive: { type: Boolean, required: true },
    /** A number, or "" while the input is empty */
    minPoints: { type: [Number, String], default: 0 },
    maxActive: { type: Boolean, required: true },
    maxPoints: { type: [Number, String], default: 0 },
    readonly: { type: Boolean, default: false },
    /** Translated error messages */
    minError: { type: String, default: "" },
    maxError: { type: String, default: "" },
  },
  emits: ["update", "touch"],
  computed: {
    bounds() {
      return [
        { name: "min", label: this.$t("assessmentManagement.fields.minPoints"), active: this.minActive, value: this.minPoints, error: this.minError },
        { name: "max", label: this.$t("assessmentManagement.fields.maxPoints"), active: this.maxActive, value: this.maxPoints, error: this.maxError },
      ];
    },
    /** Messages of both bounds, each once */
    errors() {
      return [...new Set([this.minError, this.maxError].filter(Boolean))];
    },
    activeMin() {
      return this.minActive && isNumber(this.minPoints) ? this.minPoints : null;
    },
    activeMax() {
      return this.maxActive && isNumber(this.maxPoints) ? this.maxPoints : null;
    },
    range() {
      return sliderRange(this.activeMin, this.activeMax);
    },
    sliderValue() {
      return [this.activeMin, this.activeMax];
    },
    sliderOptions() {
      return {
        key: `${this.fieldId}-slider`,
        range: true,
        min: this.range.min,
        max: this.range.max,
        step: Math.min(sliderStep(this.activeMin), sliderStep(this.activeMax)),
        disabled: this.readonly,
        readOnly: this.readonly,
        thumbLabels: [this.$t("assessmentManagement.fields.minPoints"), this.$t("assessmentManagement.fields.maxPoints")],
      };
    },
  },
  methods: {
    parsePoints,
    emitChange(changes) {
      this.$emit("update", changes);
    },
    onSlider([low, high]) {
      const changes = {};
      if (this.activeMin !== null && low !== this.activeMin) changes.minPoints = low;
      if (this.activeMax !== null && high !== this.activeMax) changes.maxPoints = high;
      if (Object.keys(changes).length) this.emitChange(changes);
    },
  },
};
</script>

<style scoped>
/* the checkbox and its label are clickable, so show the pointer (not when read-only and disabled) */
.point-bound .form-check-input:not(:disabled),
.point-bound .form-check-input:not(:disabled) + .form-check-label {
  cursor: pointer;
}
.point-bound-number {
  max-width: 10rem;
}
.point-bound-range {
  margin-top: -0.25rem;
}
</style>
