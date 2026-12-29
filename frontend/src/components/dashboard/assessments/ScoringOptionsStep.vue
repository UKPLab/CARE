<template>
  <h6 class="mb-2">
    {{ $t("assessmentManagement.criterion.scoringTitle") }}
  </h6>
  <p class="text-muted small mb-2">
    {{ $t("assessmentManagement.criterion.scoringHelp", { name: criterionName }) }}
  </p>
  <div class="d-flex gap-3 mb-3 small scoring-bounds">
    <span>
      <strong>{{ $t("assessmentManagement.fields.minPoints") }}:</strong>
      {{ bounds.min ?? $t("assessmentManagement.bounds.noLimit") }}
    </span>
    <span>
      <strong>{{ $t("assessmentManagement.fields.maxPoints") }}:</strong>
      {{ bounds.max ?? $t("assessmentManagement.bounds.noLimit") }}
    </span>
  </div>

  <div
    ref="chain"
    class="d-flex align-items-center justify-content-center gap-2 mb-2 scoring-selector"
  >
    <span class="position-relative fw-semibold small flex-shrink-0 scoring-label">{{ $t("assessmentManagement.criterion.options") }}</span>
    <div
      ref="line"
      class="scoring-line"
      role="tablist"
      :aria-label="$t('assessmentManagement.criterion.scoringTitle')"
    >
      <BasicButton
        v-for="option in sorted"
        :key="option.uid"
        class="btn-sm scoring-box"
        :class="[option.uid === selectedUid ? 'btn-primary' : 'btn-outline-secondary', { 'scoring-box--invalid': hasError(option.uid) }]"
        :data-option="option.uid"
        role="tab"
        :aria-selected="option.uid === selectedUid"
        :aria-invalid="hasError(option.uid)"
        :text="pointsLabel(option.points)"
        :title="$t('assessmentManagement.criterion.editOption', { points: pointsLabel(option.points) })"
        @click="selectedUid = option.uid"
      />
    </div>
    <BasicButton
      v-if="!readonly && !atLimit"
      class="btn-sm btn-outline-secondary position-relative flex-shrink-0 scoring-add"
      icon="plus-lg"
      text=""
      :title="$t('assessmentManagement.criterion.addOption')"
      :aria-label="$t('assessmentManagement.criterion.addOption')"
      @click="$emit('add')"
    />
  </div>
  <!-- always takes its line, so the editor below does not jump when the limit is reached or left -->
  <p
    v-if="!readonly"
    class="small text-center mb-3 scoring-limit"
    :class="[modelValue.length > limit ? 'text-danger' : 'text-muted', { invisible: !atLimit }]"
    role="status"
  >
    {{ $t("assessmentManagement.criterion.maxOptionsReached") }}
  </p>

  <p
    v-if="modelValue.length === 0"
    class="text-muted fst-italic"
  >
    {{ $t("assessmentManagement.criterion.noOptions") }}
  </p>

  <div
    v-if="selected"
    class="card scoring-editor"
  >
    <div class="card-body py-2">
      <AssessmentFormField
        class="scoring-points"
        :field-id="`option-points-${selected.uid}`"
        :label="$t('assessmentManagement.fields.points')"
        required
        :error="errorFor(selected.uid, 'points')"
      >
        <template #label-actions>
          <!-- py-0: as high as the label, so the row does not grow -->
          <BasicButton
            v-if="!readonly"
            class="btn-sm py-0 btn-outline-danger scoring-remove"
            icon="trash"
            text=""
            :title="$t('assessmentManagement.criterion.removeOption')"
            :aria-label="$t('assessmentManagement.criterion.removeOption')"
            @click="$emit('remove', selected.uid)"
          />
        </template>
        <input
          :id="`option-points-${selected.uid}`"
          :key="selected.uid"
          type="number"
          step="any"
          :min="bounds.min ?? undefined"
          :max="bounds.max ?? undefined"
          class="form-control"
          :class="{ 'is-invalid': errorFor(selected.uid, 'points') }"
          :value="selected.points"
          :disabled="readonly"
          @input="update(selected.uid, { points: parsePoints($event.target.value) })"
          @blur="touch(selected.uid, 'points')"
        />
      </AssessmentFormField>
      <MultilingualInput
        :field-id="`option-description-${selected.uid}`"
        :label="$t('assessmentManagement.fields.description')"
        :model-value="selected.description"
        :language="languages[`option-${selected.uid}`] ?? 'en'"
        multiline
        :readonly="readonly"
        @update:language="$emit('update:languages', { ...languages, [`option-${selected.uid}`]: $event })"
        @update:model-value="update(selected.uid, { description: $event })"
      />
    </div>
  </div>
</template>

<script>
/**
 * Step 2 of the criterion modal: the scoring options. A number line shows every option by its points, sorted
 * ascending (equal points keep their creation order, an option without valid points is last); the box of the
 * option being edited moves to its new place while its points change, and stays selected. `+` adds an option and
 * selects it; one editor below the line edits the selected option (points and multilingual description). The
 * options have no manual order: the backend stores none and reads them by points. A long line scrolls sideways.
 * When an integer point range has all the options it can hold, `+` gives way to a message.
 *
 * Points may be negative or decimal and must be unique; with `readonly` the boxes still select an option to
 * look at, but nothing can be changed.
 *
 * @author Eyad Mohamed
 */
import BasicButton from "@/basic/Button.vue";
import AssessmentFormField from "@/components/dashboard/assessments/AssessmentFormField.vue";
import MultilingualInput from "@/components/dashboard/assessments/MultilingualInput.vue";
import { slideFrom } from "@/components/dashboard/assessments/chainSlide.js";
import { parsePoints } from "@/components/dashboard/assessments/assessmentValidation.js";
import { pointBounds } from "@/components/dashboard/assessments/criterionForm.js";
import { maxOptionCount, sortOptions } from "@/components/dashboard/assessments/scoringOptions.js";

export default {
  name: "ScoringOptionsStep",
  components: { BasicButton, AssessmentFormField, MultilingualInput },
  props: {
    /** Options `{uid, points, description}`; `uid` is the identity of an option while the modal is open */
    modelValue: { type: Array, required: true },
    criterionName: { type: String, required: true },
    /** Option uid → field → error key, from validateOptionList */
    errors: { type: Object, required: true },
    /** Criterion minimum and maximum points from step 1 (empty: no bound) */
    min: { type: [Number, String], default: "" },
    max: { type: [Number, String], default: "" },
    readonly: { type: Boolean, default: false },
    /** Content language of each description (`option-<uid>` → code; English when not set) */
    languages: { type: Object, default: () => ({}) },
  },
  emits: ["update:modelValue", "update:languages", "add", "remove"],
  data() {
    return { touched: {}, selectedUid: null };
  },
  computed: {
    bounds() {
      return pointBounds(this.min, this.max);
    },
    sorted() {
      return sortOptions(this.modelValue);
    },
    limit() {
      return maxOptionCount(this.modelValue, this.bounds.min, this.bounds.max);
    },
    atLimit() {
      return this.limit !== null && this.modelValue.length >= this.limit;
    },
    /** Changes when the selected box changes or moves */
    selectedPlace() {
      return `${this.selectedUid}:${this.sorted.findIndex((option) => option.uid === this.selectedUid)}`;
    },
    selected() {
      return this.modelValue.find((option) => option.uid === this.selectedUid) ?? null;
    },
  },
  watch: {
    /** A new option is selected; when the selected one is removed, the first of the sorted list is. */
    modelValue: {
      handler(next, previous) {
        const known = new Set((previous ?? []).map((option) => option.uid));
        const added = next.filter((option) => !known.has(option.uid));
        const kept = next.some((option) => known.has(option.uid));
        if (kept && added.length) {
          this.selectedUid = added[added.length - 1].uid;
        } else if (!next.some((option) => option.uid === this.selectedUid)) {
          this.selectedUid = this.sorted[0]?.uid ?? null;
        }
      },
      immediate: true,
    },
    /** Runs before the list is rendered again, so the old places are still known */
    "modelValue.length"() {
      this.$nextTick(slideFrom(this.$refs.chain));
    },
    /** Keeps the selected box visible on a long line */
    selectedPlace() {
      this.$nextTick(() => {
        this.$refs.line?.querySelector(`[data-option="${this.selectedUid}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      });
    },
  },
  methods: {
    parsePoints,
    pointsLabel(points) {
      return typeof points === "number" && Number.isFinite(points) ? String(points) : "?";
    },
    update(uid, changes) {
      this.$emit("update:modelValue", this.modelValue.map((option) => (option.uid === uid ? { ...option, ...changes } : option)));
    },
    touch(uid, field) {
      this.touched = { ...this.touched, [`${uid}-${field}`]: true };
    },
    hasError(uid) {
      return !this.readonly && Boolean(this.errors[uid]);
    },
    /**
     * An empty field waits for its first blur; any other problem (not a number, outside the range) shows
     * right away, with the allowed range in the message. A read-only version shows no errors.
     */
    errorFor(uid, field) {
      const key = this.errors[uid]?.[field];
      if (this.readonly || !key || (key === "required" && !this.touched[`${uid}-${field}`])) {
        return "";
      }
      return this.$t(`assessmentManagement.errors.${key}`, { min: this.bounds.min, max: this.bounds.max });
    },
  },
};
</script>

<style scoped>
/* a number line: round point values, joined by a line, scrolling sideways when there are many */
.scoring-line {
  display: flex;
  min-width: 0;
  overflow-x: auto;
  padding: 0.35rem 0.25rem;
  /* own stacking context, so the connectors (z-index -1) stay above the modal and below every box and ring */
  isolation: isolate;
}
.scoring-box {
  position: relative;
  flex: 0 0 auto;
  min-width: 2.5rem;
  height: 2.5rem;
  border-radius: 1.25rem;
  font-weight: 600;
}
.scoring-box + .scoring-box {
  margin-left: 1.25rem;
}
.scoring-box + .scoring-box::before {
  content: "";
  position: absolute;
  top: calc(50% - 1px);
  right: calc(100% + var(--bs-border-width));
  width: 1.25rem;
  height: 2px;
  background: var(--bs-border-color);
  z-index: -1;
}
/*
 * BasicButton adds a drop shadow on hover and animates only the shadow. Here the shadow is the highlight ring of the
 * selected box, the same with and without hover, and colours and ring change together.
 */
.scoring-box.btn,
.scoring-box.btn:hover:not(:disabled) {
  box-shadow: var(--scoring-ring, none);
  transition: color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
}
.scoring-box.btn:focus-visible {
  outline: 2px solid var(--bs-primary);
  outline-offset: 2px;
}
.scoring-box.btn-primary {
  --scoring-ring: 0 0 0 0.2rem color-mix(in srgb, var(--bs-btn-bg) 35%, var(--bs-body-bg));
}
.scoring-box.btn-outline-secondary {
  --bs-btn-hover-color: var(--bs-body-color);
  --bs-btn-hover-bg: var(--bs-secondary-bg);
  --bs-btn-active-color: var(--bs-body-color);
  --bs-btn-active-bg: var(--bs-secondary-bg);
}
/* invalid wins over selected and unselected, in every button state: the two classes outrank the theme's button rules */
.scoring-box.scoring-box--invalid {
  --bs-btn-color: #fff;
  --bs-btn-bg: var(--bs-danger);
  --bs-btn-border-color: var(--bs-danger);
  --bs-btn-hover-color: #fff;
  --bs-btn-hover-bg: var(--bs-danger);
  --bs-btn-hover-border-color: var(--bs-danger);
  --bs-btn-active-color: #fff;
  --bs-btn-active-bg: var(--bs-danger);
  --bs-btn-active-border-color: var(--bs-danger);
  --bs-btn-focus-shadow-rgb: var(--bs-danger-rgb);
}
/* the selected invalid option keeps an outer highlight */
.scoring-box.scoring-box--invalid.btn-primary {
  --scoring-ring: 0 0 0 0.25rem color-mix(in srgb, var(--bs-btn-bg) 40%, var(--bs-body-bg));
}
.scoring-remove.btn {
  transition: color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease;
}
.scoring-remove.btn:hover:not(:disabled) {
  box-shadow: none;
}
/* room for one line of error text, so the fields below do not move when switching between valid and invalid */
.scoring-points {
  min-height: 6rem;
  margin-bottom: 0.25rem !important;
}
/* on phones the message can wrap to two lines */
@media (max-width: 575.98px) {
  .scoring-points {
    min-height: 7.25rem;
  }
}
</style>
